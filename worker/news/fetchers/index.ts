/**
 * GoodAIList Daily Radar — news fetcher dispatcher.
 *
 * Routes a `NewsSourceRecord` to the matching fetch/parse strategy based on
 * `source.kind`. Every network request goes through `safeFetchText` so SSRF
 * validation, redirect checks, timeouts, and byte limits are always enforced.
 */

import type { NewsSourceRecord, NormalizedNewsItem } from '../types.js';
import { safeFetchText, SafeFetchError, type SafeFetchOptions } from '../safe-fetch.js';
import { canonicalizeNewsUrl, parseFeedXml } from './rss.js';
import { fetchHnNews, isAiRelatedHnTitle, parseHnStoryToNewsItem } from './hn.js';

export interface DispatchFetchOptions extends SafeFetchOptions {
  /** Upper bound on HN item ids inspected before stopping (HN fetcher only). */
  maxHnIdsToInspect?: number;
  /** Upper bound on normalized items returned by the HN fetcher. */
  maxHnItems?: number;
  /** Admin-configured internal RSSHub base URL (e.g. http://rsshub:1200). */
  rsshubBaseUrl?: string;
  /** Optional YouTube Data API v3 key for fast, tiny-JSON @handle -> UC... resolution. */
  youtubeApiKey?: string;
}

const FEED_KINDS: ReadonlySet<NewsSourceRecord['kind']> = new Set([
  'rss',
  'vn_rss',
  'reddit',
  'youtube',
]);

export const DEFAULT_NEWS_USER_AGENT = 'GoodAIListRadar/1.0 (+rss-aggregator)';
export const REDDIT_USER_AGENT = 'linux:reporadar:v1.0 (rss-aggregator)';

const RSSHUB_TIMEOUT_MS = 15_000;
const RSSHUB_MAX_BYTES = 2 * 1024 * 1024;
const YOUTUBE_CHANNEL_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const YOUTUBE_HANDLE_PATH_RE = /^\/(@[^/?#]+|c\/[^/?#]+|user\/[^/?#]+)/i;
const YOUTUBE_HTML_RESOLVE_MAX_BYTES = 6 * 1024 * 1024;
const REDDIT_SUBREDDIT_RE = /\/r\/([A-Za-z0-9_]{2,40})(?:\/|\.rss|$)/i;

function normalizeRsshubBaseUrl(raw: string | undefined | null): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export function extractYoutubeChannelId(
  source: Pick<NewsSourceRecord, 'channel_id' | 'url'>,
): string | null {
  const direct = typeof source.channel_id === 'string' ? source.channel_id.trim() : '';
  if (direct && YOUTUBE_CHANNEL_ID_RE.test(direct)) return direct;

  const rawUrl = typeof source.url === 'string' ? source.url.trim() : '';
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    const param = (parsed.searchParams.get('channel_id') ?? '').trim();
    if (param && YOUTUBE_CHANNEL_ID_RE.test(param)) return param;
    const pathMatch = /^\/channel\/(UC[A-Za-z0-9_-]{18,62})/i.exec(parsed.pathname);
    if (pathMatch?.[1] && YOUTUBE_CHANNEL_ID_RE.test(pathMatch[1])) return pathMatch[1];
  } catch {
    const m = /[?&]channel_id=([A-Za-z0-9_-]{6,64})/.exec(rawUrl);
    if (m?.[1]) return m[1];
    const pm = /\/channel\/(UC[A-Za-z0-9_-]{18,62})/i.exec(rawUrl);
    if (pm?.[1]) return pm[1];
  }
  return null;
}

const YT_ID_HTML_PATTERNS: readonly RegExp[] = [
  /feeds\/videos\.xml\?channel_id=(UC[A-Za-z0-9_-]{20,28})/i,
  /"externalId"\s*:\s*"(UC[A-Za-z0-9_-]{20,28})"/,
  /"channelId"\s*:\s*"(UC[A-Za-z0-9_-]{20,28})"/,
  /itemprop=["']identifier["']\s+content=["'](UC[A-Za-z0-9_-]{20,28})["']/i,
  /rel=["']canonical["'][^>]+href=["']https?:\/\/(?:www\.)?youtube\.com\/channel\/(UC[A-Za-z0-9_-]{20,28})["']/i,
];

export function extractYoutubeChannelIdFromHtml(html: string): string | null {
  const source = String(html ?? '');
  for (const re of YT_ID_HTML_PATTERNS) {
    const match = re.exec(source);
    if (match?.[1]) return match[1];
  }
  return null;
}

export function isYoutubeHandlePageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl ?? '').trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'youtube.com' && host !== 'm.youtube.com') return false;
    return YOUTUBE_HANDLE_PATH_RE.test(parsed.pathname);
  } catch {
    return false;
  }
}

export interface ResolveYoutubeOptions extends SafeFetchOptions {
  youtubeApiKey?: string;
}

export async function resolveYoutubeChannelFeedUrl(
  rawUrl: string,
  channelId: string | null | undefined,
  options: ResolveYoutubeOptions = {},
): Promise<{ channelId: string | null; feedUrl: string }> {
  const directId = extractYoutubeChannelId({ channel_id: channelId ?? null, url: rawUrl });
  if (directId) {
    return {
      channelId: directId,
      feedUrl: `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(directId)}`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl ?? '').trim());
  } catch {
    return { channelId: null, feedUrl: rawUrl };
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 'youtube.com' && host !== 'm.youtube.com') {
    return { channelId: null, feedUrl: rawUrl };
  }
  const pathMatch = YOUTUBE_HANDLE_PATH_RE.exec(parsed.pathname);
  if (!pathMatch?.[1]) {
    return { channelId: null, feedUrl: rawUrl };
  }

  // Fast path: if YouTube Data API v3 key is configured and URL is /@handle, resolve via tiny JSON.
  const apiKey = typeof options.youtubeApiKey === 'string' ? options.youtubeApiKey.trim() : '';
  if (apiKey && pathMatch[1].startsWith('@')) {
    const handle = decodeURIComponent(pathMatch[1].slice(1)).trim();
    if (handle) {
      try {
        const apiUrl = `https://www.googleapis.com/youtube/v3/channels?part=id&forHandle=${encodeURIComponent(handle)}&key=${encodeURIComponent(apiKey)}`;
        const apiRes = await safeFetchText(apiUrl, {
          timeoutMs: Math.min(options.timeoutMs ?? 8_000, 8_000),
          maxBytes: 256_000,
          fetchImpl: options.fetchImpl,
          dnsLookup: options.dnsLookup,
          skipDnsCheck: options.skipDnsCheck,
        });
        const data = JSON.parse(apiRes.text) as { items?: Array<{ id?: unknown }> };
        const id = typeof data.items?.[0]?.id === 'string' ? data.items[0].id.trim() : '';
        if (id && YOUTUBE_CHANNEL_ID_RE.test(id)) {
          return {
            channelId: id,
            feedUrl: `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(id)}`,
          };
        }
      } catch {
        // Fall through to HTML lookup without leaking API key in errors
      }
    }
  }

  // HTML fallback: YouTube channel pages routinely exceed 2 MB due to embedded ytInitialData/JS.
  const channelPageUrl = `https://www.youtube.com/${pathMatch[1]}`;
  try {
    const res = await safeFetchText(channelPageUrl, {
      timeoutMs: options.timeoutMs ?? 10_000,
      maxBytes: Math.max(options.maxBytes ?? 0, YOUTUBE_HTML_RESOLVE_MAX_BYTES),
      fetchImpl: options.fetchImpl,
      dnsLookup: options.dnsLookup,
      skipDnsCheck: options.skipDnsCheck,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; GoodAIListRadar/1.0)',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(options.headers ?? {}),
      },
    });
    const foundId = extractYoutubeChannelIdFromHtml(res.text);
    if (foundId) {
      return {
        channelId: foundId,
        feedUrl: `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(foundId)}`,
      };
    }
  } catch {
    // Let caller surface a clear Vietnamese error instead of falling through to fetchText(htmlUrl)
  }

  return { channelId: null, feedUrl: rawUrl };
}

export function extractRedditSubreddit(source: Pick<NewsSourceRecord, 'url'>): string | null {
  const rawUrl = typeof source.url === 'string' ? source.url.trim() : '';
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    const match = REDDIT_SUBREDDIT_RE.exec(parsed.pathname);
    return match?.[1] ?? null;
  } catch {
    const match = REDDIT_SUBREDDIT_RE.exec(rawUrl);
    return match?.[1] ?? null;
  }
}

export type RedditTopPeriod = 'day' | 'week' | 'month';

export function extractRedditTopPeriod(
  source: Pick<NewsSourceRecord, 'url'>,
): RedditTopPeriod | null {
  const rawUrl = typeof source.url === 'string' ? source.url.trim() : '';
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (!/\/top(?:\/|\.rss|$)/i.test(parsed.pathname)) return null;
    const t = (parsed.searchParams.get('t') ?? 'week').trim().toLowerCase();
    if (t === 'day' || t === 'week' || t === 'month') return t;
    return 'week';
  } catch {
    if (!/\/top(?:\/|\.rss|$)/i.test(rawUrl)) return null;
    const m = /[?&]t=(day|week|month)\b/i.exec(rawUrl);
    return (m?.[1]?.toLowerCase() as RedditTopPeriod | undefined) ?? 'week';
  }
}

export function normalizeRedditTopOrHotUrl(rawUrl: string): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return trimmed;
  const sub = extractRedditSubreddit({ url: trimmed });
  if (!sub) return trimmed;
  const period = extractRedditTopPeriod({ url: trimmed });
  if (period) {
    return `https://www.reddit.com/r/${encodeURIComponent(sub)}/top/.rss?t=${period}&limit=15`;
  }
  if (/\/hot(?:\/|\.rss|$)/i.test(trimmed)) {
    return trimmed;
  }
  // Plain /.rss, /new.rss, /rising.rss, or bare subreddit URL -> rewrite to top week to avoid spam
  return `https://www.reddit.com/r/${encodeURIComponent(sub)}/top/.rss?t=week&limit=15`;
}

export function buildRsshubFeedUrl(
  source: Pick<NewsSourceRecord, 'kind' | 'channel_id' | 'url'>,
  rsshubBaseUrl: string | undefined | null,
): string | null {
  const base = normalizeRsshubBaseUrl(rsshubBaseUrl);
  if (!base) return null;

  if (source.kind === 'youtube') {
    const channelId = extractYoutubeChannelId(source);
    return channelId ? `${base}/youtube/channel/${encodeURIComponent(channelId)}` : null;
  }

  if (source.kind === 'reddit') {
    const subreddit = extractRedditSubreddit(source);
    if (!subreddit) return null;
    const topPeriod = extractRedditTopPeriod(source);
    if (topPeriod) {
      return `${base}/reddit/subreddit/${encodeURIComponent(subreddit)}/top/${topPeriod}`;
    }
    return `${base}/reddit/subreddit/${encodeURIComponent(subreddit)}/hot`;
  }

  return null;
}

const FEED_XML_RE = /<(?:rss|feed|rdf:rdf)\b/i;

function assertFeedXml(xml: string, label: string): string {
  if (!xml.trim() || !FEED_XML_RE.test(xml)) {
    throw new Error(`${label} returned empty or non-feed HTML/XML`);
  }
  return xml;
}

export function buildDirectRedditFallbackUrl(
  source: Pick<NewsSourceRecord, 'kind' | 'url'>,
): string | null {
  if (source.kind !== 'reddit') return null;
  const subreddit = extractRedditSubreddit(source);
  if (!subreddit) return null;
  const topPeriod = extractRedditTopPeriod(source);
  if (topPeriod) {
    return `https://old.reddit.com/r/${encodeURIComponent(subreddit)}/top.rss?t=${topPeriod}&limit=15`;
  }
  return `https://old.reddit.com/r/${encodeURIComponent(subreddit)}/hot.rss?limit=15`;
}

export function buildGoogleNewsRedditFallbackUrl(
  source: Pick<NewsSourceRecord, 'kind' | 'url'>,
): string | null {
  if (source.kind !== 'reddit') return null;
  const subreddit = extractRedditSubreddit(source);
  return subreddit
    ? `https://news.google.com/rss/search?q=site%3Areddit.com%2Fr%2F${encodeURIComponent(subreddit)}+when%3A3d&hl=en-US&gl=US&ceid=US:en`
    : null;
}

async function fetchInternalRsshubText(
  targetUrl: string,
  expectedBaseUrl: string,
  fetchImpl: typeof fetch,
): Promise<string> {
  const base = normalizeRsshubBaseUrl(expectedBaseUrl);
  if (!base) {
    throw new SafeFetchError('INVALID_URL', 'Invalid RSSHUB_BASE_URL');
  }
  const baseParsed = new URL(base);
  const targetParsed = new URL(targetUrl);
  if (
    targetParsed.origin !== baseParsed.origin ||
    !targetUrl.startsWith(`${base}/`)
  ) {
    throw new SafeFetchError('BLOCKED_PRIVATE_HOST', 'RSSHub target URL mismatch');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RSSHUB_TIMEOUT_MS);

  try {
    const res = await fetchImpl(targetUrl, {
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': DEFAULT_NEWS_USER_AGENT,
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      },
    });

    if (res.status >= 300 && res.status < 400) {
      throw new SafeFetchError('HTTP_ERROR', `RSSHub redirect rejected (${res.status})`, res.status);
    }
    if (!res.ok) {
      throw new SafeFetchError('HTTP_ERROR', `RSSHub HTTP ${res.status}`, res.status);
    }

    const contentLength = res.headers.get('content-length');
    if (contentLength !== null) {
      const declared = Number(contentLength);
      if (Number.isFinite(declared) && declared > RSSHUB_MAX_BYTES) {
        throw new SafeFetchError('RESPONSE_TOO_LARGE', 'RSSHub response exceeds 2MB cap', res.status);
      }
    }

    const buffer = await res.arrayBuffer();
    if (buffer.byteLength > RSSHUB_MAX_BYTES) {
      throw new SafeFetchError('RESPONSE_TOO_LARGE', 'RSSHub response exceeds 2MB cap', res.status);
    }
    const text = new TextDecoder('utf-8').decode(buffer);
    return assertFeedXml(text, 'RSSHub');
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchNewsSource(
  source: NewsSourceRecord,
  options: DispatchFetchOptions = {},
): Promise<NormalizedNewsItem[]> {
  const defaultUa = source.kind === 'reddit' ? REDDIT_USER_AGENT : DEFAULT_NEWS_USER_AGENT;
  const mergedHeaders: Record<string, string> = {
    'User-Agent': defaultUa,
    Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
    ...(options.headers ?? {}),
  };
  const fetchOptions: DispatchFetchOptions = {
    ...options,
    headers: mergedHeaders,
  };
  const fetchText = async (url: string): Promise<string> => {
    const response = await safeFetchText(url, fetchOptions);
    return response.text;
  };

  switch (source.kind) {
    case 'hn':
      return await fetchHnNews(source, fetchText, {
        maxIdsToInspect: options.maxHnIdsToInspect,
        maxItems: options.maxHnItems,
      });

    case 'reddit':
    case 'youtube': {
      const rsshubUrl = buildRsshubFeedUrl(source, options.rsshubBaseUrl);
      let lastError: unknown = null;
      if (rsshubUrl && options.rsshubBaseUrl) {
        try {
          const xml = await fetchInternalRsshubText(
            rsshubUrl,
            options.rsshubBaseUrl,
            options.fetchImpl ?? globalThis.fetch,
          );
          const items = parseFeedXml(xml, source);
          if (items.length > 0 || source.kind !== 'reddit') {
            return items;
          }
          lastError = new Error('RSSHub returned 0 items for Reddit source');
        } catch (err) {
          lastError = err;
          // RSSHub failed, timed out, or returned non-feed XML: fall back gracefully.
        }
      }

      if (source.kind === 'reddit') {
        const directFallback = buildDirectRedditFallbackUrl(source);
        const normalizedPrimary = normalizeRedditTopOrHotUrl(source.url);
        const googleNewsFallback = buildGoogleNewsRedditFallbackUrl(source);
        const candidates: string[] = [];
        const pushUnique = (u: string | null) => {
          if (u && !candidates.includes(u)) candidates.push(u);
        };
        if (rsshubUrl) {
          pushUnique(directFallback);
          pushUnique(normalizedPrimary);
        } else {
          pushUnique(normalizedPrimary);
          pushUnique(directFallback);
        }
        pushUnique(googleNewsFallback);

        let sawEmptyValidFeed = false;
        for (const candidateUrl of candidates) {
          try {
            const xml = assertFeedXml(await fetchText(candidateUrl), candidateUrl);
            const items = parseFeedXml(xml, source);
            if (items.length > 0) {
              return items;
            }
            sawEmptyValidFeed = true;
          } catch (err) {
            lastError = err;
          }
        }
        if (sawEmptyValidFeed) {
          return [];
        }
        throw lastError ?? new Error(`All Reddit feed candidates failed for ${source.id}`);
      }

      let effectiveYoutubeUrl = source.url;
      if (source.kind === 'youtube') {
        const resolved = await resolveYoutubeChannelFeedUrl(source.url, source.channel_id, options);
        effectiveYoutubeUrl = resolved.feedUrl;
        if (!source.channel_id && resolved.channelId) {
          source = { ...source, channel_id: resolved.channelId, url: resolved.feedUrl };
        } else if (!resolved.channelId && isYoutubeHandlePageUrl(effectiveYoutubeUrl)) {
          throw new Error(
            `Không giải được mã kênh YouTube (UC...) từ URL ${effectiveYoutubeUrl} — hãy thử nhập URL dạng /channel/UC... hoặc điền channel_id (UC...) thủ công.`,
          );
        }
      }

      const xml = assertFeedXml(await fetchText(effectiveYoutubeUrl), effectiveYoutubeUrl);
      return parseFeedXml(xml, source);
    }

    case 'rss':
    case 'vn_rss': {
      const xml = assertFeedXml(await fetchText(source.url), source.url);
      return parseFeedXml(xml, source);
    }

    case 'manual':
      return [];

    default: {
      const exhaustive: never = source.kind;
      throw new Error(
        `fetchNewsSource: unsupported news source kind "${String(exhaustive)}" for source "${source.id}"`,
      );
    }
  }
}

export function isPollableNewsKind(kind: NewsSourceRecord['kind']): boolean {
  if (kind === 'manual') return false;
  return FEED_KINDS.has(kind) || kind === 'hn';
}

export { parseFeedXml, canonicalizeNewsUrl };
export { fetchHnNews, isAiRelatedHnTitle, parseHnStoryToNewsItem };
export { safeFetchText };
export type { SafeFetchOptions };
export type {
  NewsSourceRecord,
  NewsSourceKind,
  NewsRegion,
  NewsMediaType,
  NormalizedNewsItem,
} from '../types.js';
