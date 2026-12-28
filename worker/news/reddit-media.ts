/**
 * Reddit post media/text enrichment + SSRF-safe image-to-data-URL helper for Strata Vision.
 * Zero browser dependencies. Strict SSRF validation via assertPublicHttpUrl & safeFetchText.
 */

import { isIP } from 'node:net';
import { lookup as dnsLookup } from 'node:dns/promises';
import { assertPublicHttpUrl, isPrivateOrReservedIp, safeFetchText } from './safe-fetch.js';
import { isRedditUrl } from './comments.js';
import { decodeXmlEntities } from './fetchers/rss.js';

export interface RedditPostEnrichment {
  postUrl: string;
  externalUrl: string | null;
  imageUrl: string | null;
  imageUrls: string[];
  videoUrl: string | null;
  videoLinks: Array<{ url: string; title?: string; platform?: string }>;
  youtubeEmbedUrl: string | null;
  isVideo: boolean;
  selftext: string;
  flair: string | null;
  score: number;
  numComments: number;
  topCommentSnippets: string[];
  summaryText: string;
}

const REDDIT_UA = 'linux:reporadar:v1.0 (media-enricher)';
const MAX_IMAGE_BYTES = 2.5 * 1024 * 1024;
const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const DIRECT_IMAGE_EXT_RE = /\.(?:jpe?g|png|webp|gif)(?:$|\?)/i;
const YT_ID_RE = /^[A-Za-z0-9_-]{6,24}$/;

export function stripRedditRssBoilerplate(text: string): string {
  return String(text ?? '')
    .replace(/submitted\s+by\s+\/?u\/[A-Za-z0-9_-]+/gi, '')
    .replace(/\[\s*link\s*\]/gi, '')
    .replace(/\[\s*comments\s*\]/gi, '')
    .replace(/[ \t\u00A0]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function unescapeRedditUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = decodeXmlEntities(String(raw)).replace(/&amp;/g, '&').trim();
  if (!/^https:\/\//i.test(cleaned)) return null;
  return cleaned;
}

function extractYoutubeEmbed(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    let id = '';
    if (host === 'youtu.be') {
      id = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
    } else if (host === 'youtube.com' || host === 'm.youtube.com') {
      id =
        parsed.searchParams.get('v') ??
        (/^\/(?:shorts|embed|live)\/([^/?#]+)/i.exec(parsed.pathname)?.[1] ?? '');
    }
    return id && YT_ID_RE.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
  } catch {
    return null;
  }
}

function extractRedditCleanPath(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^(?:www\.|old\.|new\.|np\.|m\.)/, '');
    if (host !== 'reddit.com' || !/\/comments\/[a-z0-9]+/i.test(parsed.pathname)) return null;
    return parsed.pathname.replace(/\/+$/, '').replace(/\.(?:json|rss)$/i, '');
  } catch {
    return null;
  }
}

function pickHighResRedditImage(post: Record<string, unknown>): string | null {
  // 1. Direct image link (i.redd.it / i.imgur.com / .jpg/.png/.webp/.gif)
  const dest = unescapeRedditUrl(typeof post.url_overridden_by_dest === 'string' ? post.url_overridden_by_dest : null);
  if (dest) {
    try {
      const h = new URL(dest).hostname.toLowerCase();
      if (h === 'i.redd.it' || DIRECT_IMAGE_EXT_RE.test(dest)) {
        return dest;
      }
    } catch {
      // ignore
    }
  }

  // 2. Reddit preview.images[0].source.url (full resolution)
  const preview = post.preview as {
    images?: Array<{ source?: { url?: string } }>;
  } | undefined;
  const previewUrl = unescapeRedditUrl(preview?.images?.[0]?.source?.url);
  if (previewUrl) return previewUrl;

  // 3. Reddit gallery media_metadata first valid image
  const mediaMeta = post.media_metadata as Record<string, {
    status?: string;
    e?: string;
    s?: { u?: string; gif?: string };
  }> | undefined;
  if (mediaMeta && typeof mediaMeta === 'object') {
    for (const entry of Object.values(mediaMeta)) {
      if (!entry || entry.status !== 'valid') continue;
      const u = unescapeRedditUrl(entry.s?.u ?? entry.s?.gif);
      if (u) return u;
    }
  }

  // 4. oEmbed thumbnail (videos/embeds)
  const media = post.media as { oembed?: { thumbnail_url?: string } } | undefined;
  const secureMedia = post.secure_media as { oembed?: { thumbnail_url?: string } } | undefined;
  const oembedThumb = unescapeRedditUrl(
    secureMedia?.oembed?.thumbnail_url ?? media?.oembed?.thumbnail_url,
  );
  if (oembedThumb) return oembedThumb;

  // 5. Fallback thumbnail (skip placeholder words like 'self', 'default', 'nsfw', 'spoiler')
  const thumb = typeof post.thumbnail === 'string' ? post.thumbnail.trim() : '';
  if (/^https:\/\//i.test(thumb)) return unescapeRedditUrl(thumb);

  return null;
}

function pickAllRedditImages(post: Record<string, unknown>, primary: string | null): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string | null | undefined) => {
    if (!raw || out.length >= 12) return;
    const clean = unescapeRedditUrl(raw);
    if (!clean) return;
    const key = clean.split('#')[0]!.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  const dest = unescapeRedditUrl(
    typeof post.url_overridden_by_dest === 'string' ? post.url_overridden_by_dest : null,
  );
  if (dest) {
    try {
      const h = new URL(dest).hostname.toLowerCase();
      if (h === 'i.redd.it' || DIRECT_IMAGE_EXT_RE.test(dest)) push(dest);
    } catch {
      // ignore
    }
  }

  // Gallery items preserve exact Reddit carousel order (push BEFORE fallback primary!)
  const gallery = post.gallery_data as { items?: Array<{ media_id?: string }> } | undefined;
  const mediaMeta = post.media_metadata as Record<
    string,
    { status?: string; s?: { u?: string; gif?: string } }
  > | undefined;
  if (gallery?.items && Array.isArray(gallery.items) && mediaMeta && typeof mediaMeta === 'object') {
    for (const item of gallery.items) {
      const mid = item?.media_id;
      if (!mid) continue;
      const entry = mediaMeta[mid];
      if (entry && entry.status === 'valid') {
        push(entry.s?.u ?? entry.s?.gif);
      }
    }
  }
  if (primary) push(primary);
  if (mediaMeta && typeof mediaMeta === 'object') {
    for (const entry of Object.values(mediaMeta)) {
      if (entry && entry.status === 'valid') {
        push(entry.s?.u ?? entry.s?.gif);
      }
    }
  }

  const preview = post.preview as { images?: Array<{ source?: { url?: string } }> } | undefined;
  if (Array.isArray(preview?.images)) {
    for (const img of preview.images) {
      push(img?.source?.url);
    }
  }

  return out;
}

export async function fetchRedditPostEnrichment(
  postUrl: string,
  options: {
    fetchImpl?: typeof fetch;
    dnsLookup?: (hostname: string) => Promise<string[]>;
    skipDnsCheck?: boolean;
    signal?: AbortSignal;
  } = {},
): Promise<RedditPostEnrichment | null> {
  if (!isRedditUrl(postUrl)) return null;
  const cleanPath = extractRedditCleanPath(postUrl);
  if (!cleanPath) return null;

  const candidates = [
    `https://www.reddit.com${cleanPath}.json?sort=top&limit=6&raw_json=1`,
    `https://old.reddit.com${cleanPath}.json?sort=top&limit=6&raw_json=1`,
  ];

  for (const candidate of candidates) {
    if (options.signal?.aborted) return null;
    try {
      const res = await safeFetchText(candidate, {
        timeoutMs: 9_000,
        maxBytes: 2 * 1024 * 1024,
        fetchImpl: options.fetchImpl,
        dnsLookup: options.dnsLookup,
        skipDnsCheck: options.skipDnsCheck,
        headers: {
          'User-Agent': REDDIT_UA,
          Accept: 'application/json',
        },
      });
      const payload = JSON.parse(res.text) as unknown;
      if (!Array.isArray(payload) || payload.length === 0) continue;

      const postListing = payload[0] as { data?: { children?: Array<{ data?: Record<string, unknown> }> } };
      const post = postListing?.data?.children?.[0]?.data;
      if (!post || typeof post !== 'object') continue;

      const selftext = stripRedditRssBoilerplate(
        typeof post.selftext === 'string' ? post.selftext : '',
      ).slice(0, 2200);
      const rawDest = unescapeRedditUrl(
        typeof post.url_overridden_by_dest === 'string' ? post.url_overridden_by_dest : null,
      );
      const externalUrl = rawDest && !isRedditUrl(rawDest) ? rawDest : null;
      const imageUrl = pickHighResRedditImage(post);
      const imageUrls = pickAllRedditImages(post, imageUrl);

      const secureMedia = post.secure_media as { reddit_video?: { fallback_url?: string } } | undefined;
      const media = post.media as { reddit_video?: { fallback_url?: string } } | undefined;
      const nativeVideoUrl = unescapeRedditUrl(
        secureMedia?.reddit_video?.fallback_url ?? media?.reddit_video?.fallback_url,
      );
      const youtubeEmbedUrl = extractYoutubeEmbed(externalUrl);
      const isVideo = Boolean(post.is_video || nativeVideoUrl || youtubeEmbedUrl);
      const videoUrl = nativeVideoUrl ?? (youtubeEmbedUrl ? externalUrl : null);
      const videoLinks: Array<{ url: string; title?: string; platform?: string }> = [];
      if (nativeVideoUrl) {
        videoLinks.push({ url: nativeVideoUrl, title: 'Video Reddit', platform: 'reddit' });
      }
      if (youtubeEmbedUrl && externalUrl) {
        videoLinks.push({ url: externalUrl, title: 'Video YouTube đính kèm', platform: 'youtube' });
      }

      const flair = typeof post.link_flair_text === 'string' && post.link_flair_text.trim()
        ? post.link_flair_text.trim()
        : null;
      const score = typeof post.score === 'number' && Number.isFinite(post.score) ? Math.round(post.score) : 0;
      const numComments =
        typeof post.num_comments === 'number' && Number.isFinite(post.num_comments)
          ? Math.round(post.num_comments)
          : 0;

      // Top 3 comments give unique context even for image-only/video-only Reddit posts
      const topCommentSnippets: string[] = [];
      const commentListing = payload[1] as {
        data?: { children?: Array<{ kind?: string; data?: { author?: string; body?: string; score?: number; stickied?: boolean } }> };
      } | undefined;
      for (const child of commentListing?.data?.children ?? []) {
        if (child?.kind !== 't1' || !child.data) continue;
        const c = child.data;
        if (c.stickied || c.author === 'AutoModerator' || c.author === '[deleted]') continue;
        const body = String(c.body ?? '').replace(/\s+/g, ' ').trim();
        if (!body || body === '[deleted]' || body === '[removed]') continue;
        topCommentSnippets.push(
          `${c.author ?? 'user'} (${c.score ?? 0}đ): ${body.slice(0, 320)}`,
        );
        if (topCommentSnippets.length >= 3) break;
      }

      const subName = typeof post.subreddit_name_prefixed === 'string'
        ? post.subreddit_name_prefixed
        : '';
      const metaParts = [
        subName,
        flair ? `Flair: ${flair}` : '',
        `${score} upvotes`,
        `${numComments} comments`,
        isVideo ? 'Có video đính kèm' : '',
        imageUrl ? 'Có hình ảnh minh họa' : '',
      ].filter(Boolean);

      const summaryParts: string[] = [];
      if (metaParts.length > 0) summaryParts.push(`[Reddit ${metaParts.join(' | ')}]`);
      if (selftext) summaryParts.push(selftext);
      if (externalUrl) summaryParts.push(`Liên kết đính kèm: ${externalUrl}`);
      if (topCommentSnippets.length > 0) {
        summaryParts.push(`Bình luận nổi bật:\n- ${topCommentSnippets.join('\n- ')}`);
      }

      return {
        postUrl,
        externalUrl,
        imageUrl,
        imageUrls,
        videoUrl,
        videoLinks,
        youtubeEmbedUrl,
        isVideo,
        selftext,
        flair,
        score,
        numComments,
        topCommentSnippets,
        summaryText: summaryParts.join('\n\n').slice(0, 3500),
      };
    } catch {
      continue;
    }
  }

  return null;
}

export async function fetchSafeImageAsDataUrl(
  imageUrl: string,
  options: {
    fetchImpl?: typeof fetch;
    dnsLookup?: (hostname: string) => Promise<string[]>;
    skipDnsCheck?: boolean;
    timeoutMs?: number;
    maxBytes?: number;
  } = {},
): Promise<string | null> {
  const raw = String(imageUrl ?? '').trim();
  if (!raw || !/^https?:\/\//i.test(raw)) return null;

  const fetchImpl = options.fetchImpl ?? fetch;
  const maxBytes = options.maxBytes ?? MAX_IMAGE_BYTES;
  const timeoutMs = options.timeoutMs ?? 8_000;

  let currentUrl: URL;
  try {
    currentUrl = assertPublicHttpUrl(raw);
  } catch {
    return null;
  }

  const checkDns = async (u: URL): Promise<boolean> => {
    if (options.skipDnsCheck) return true;
    if (isIP(u.hostname) !== 0) return !isPrivateOrReservedIp(u.hostname);
    try {
      const lookupFn = options.dnsLookup ?? (async (h: string) => (await dnsLookup(h, { all: true })).map((r) => r.address));
      const addrs = await lookupFn(u.hostname);
      return addrs.length > 0 && addrs.every((a) => !isPrivateOrReservedIp(a));
    } catch {
      return false;
    }
  };

  if (!(await checkDns(currentUrl))) return null;

  try {
    for (let hop = 0; hop < 3; hop += 1) {
      const res = await fetchImpl(currentUrl.toString(), {
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent': REDDIT_UA,
          Accept: 'image/jpeg,image/png,image/webp,image/gif',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) return null;
        currentUrl = assertPublicHttpUrl(new URL(loc, currentUrl).toString());
        if (!(await checkDns(currentUrl))) return null;
        continue;
      }
      if (!res.ok) return null;

      const contentType = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      if (!ALLOWED_IMAGE_MIME.has(contentType)) return null;
      const mime = contentType === 'image/jpg' ? 'image/jpeg' : contentType;

      const declaredLen = Number(res.headers.get('content-length') ?? '0');
      if (Number.isFinite(declaredLen) && declaredLen > maxBytes) return null;

      const buf = await res.arrayBuffer();
      if (buf.byteLength === 0 || buf.byteLength > maxBytes) return null;
      const b64 = Buffer.from(buf).toString('base64');
      return `data:${mime};base64,${b64}`;
    }
    return null;
  } catch {
    return null;
  }
}
