import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ClusterableNewsItem, NewsClusterDraft } from './clustering.js';
import { extractArticleFromHtml } from './article-extract.js';
import { canonicalizeNewsUrl, decodeXmlEntities } from './fetchers/rss.js';
import { detectNewsRegionFromUrl, resolveContentFormat } from './profiles.js';
import { decideClusterStatus } from './publish-gate.js';
import { isUnreadablePlaceholderContent } from './text-utils.js';
import {
  assertPublicHttpUrl,
  safeFetchText,
  SafeFetchError,
  type SafeFetchOptions,
} from './safe-fetch.js';
import {
  summarizeNewsClusterWithStrata,
  truncatePreservingStructure,
  type SummarizeNewsClusterResult,
  type SummarizeNewsOptions,
} from './summarizer.js';
import { fetchYoutubeTranscript } from './youtube-transcript.js';
import type { NewsMediaType } from './types.js';

export type IngestPlatform = 'facebook' | 'x' | 'reddit' | 'youtube' | 'web';

export interface ManualIngestInput {
  url: string;
  pastedText?: string;
  titleHint?: string;
  submittedBy?: string;
  submittedVia?: 'telegram' | 'web_manual';
}

export interface ManualIngestDeps {
  now?: Date;
  ttlDays?: number;
  fetchOptions?: SafeFetchOptions;
  summarizeOptions?: SummarizeNewsOptions;
  clusterSummarizer?: (
    cluster: NewsClusterDraft,
    options?: SummarizeNewsOptions,
  ) => Promise<SummarizeNewsClusterResult>;
}

export interface ManualIngestResult {
  itemId: string;
  clusterId: string;
  platform: IngestPlatform;
  status: 'published' | 'pending' | 'hidden';
  headlineVi: string;
  summaryVi: string;
  usedFallback: boolean;
  warning?: string;
}

const MANUAL_SOURCE_ID = 'src-manual-ingest';
const MANUAL_SOURCE_NAME = 'Liên kết nạp tay';
const MANUAL_SOURCE_URL = 'manual://ingest';
const MAX_SUMMARY_RAW_CHARS = 14000;
const MAX_BODY_EXCERPT_CHARS = 9000;
const DEFAULT_TTL_DAYS = 7;
const FETCH_TIMEOUT_MS = 10_000;
const FETCH_MAX_BYTES = 2 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

const FACEBOOK_HOST_ROOTS = ['facebook.com', 'fb.com', 'fb.watch', 'fb.me', 'facebook.net'];
const X_HOST_ROOTS = ['x.com', 'twitter.com', 't.co'];
const REDDIT_HOST_ROOTS = ['reddit.com', 'redd.it'];
const YOUTUBE_HOST_ROOTS = ['youtube.com', 'youtu.be', 'youtube-nocookie.com'];

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>()"]+/g;
const TRAILING_PUNCTUATION_RE = /[.,;:!?)\]}›»]+$/;
const META_TAG_RE = /<meta\b[^>]*>/gi;
const META_ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
const TITLE_TAG_RE = /<title\b[^>]*>([\s\S]*?)<\/title>/i;
const BLOCK_RE = /<(script|style|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi;
const UNCLOSED_BLOCK_RE = /<(script|style|noscript|svg)\b[^>]*>[\s\S]*$/gi;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const HTML_TAG_RE = /<[^>]*>/g;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{6,24}$/;

function collapseWhitespace(text: string): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function capText(text: string, max: number): string {
  const value = collapseWhitespace(text);
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  const trimmed = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut;
  return trimmed.replace(/[\s.,;:!?…-]+$/, '');
}

function normalizeHost(rawUrl: string): string {
  const source = String(rawUrl ?? '').trim();
  if (!source) return '';
  try {
    return new URL(source).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    const match = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@]*@)?([^/?#\s:]+)/i.exec(source);
    return (match?.[1] ?? '').toLowerCase().replace(/^www\./, '');
  }
}

function matchesHostRoot(host: string, roots: string[]): boolean {
  if (!host) return false;
  return roots.some((root) => host === root || host.endsWith(`.${root}`));
}

export function detectUrlPlatform(rawUrl: string): IngestPlatform {
  const host = normalizeHost(rawUrl);
  if (matchesHostRoot(host, FACEBOOK_HOST_ROOTS)) return 'facebook';
  if (matchesHostRoot(host, X_HOST_ROOTS)) return 'x';
  if (matchesHostRoot(host, REDDIT_HOST_ROOTS)) return 'reddit';
  if (matchesHostRoot(host, YOUTUBE_HOST_ROOTS)) return 'youtube';
  return 'web';
}

export function extractUrlFromText(text: string): { url: string | null; remainingText: string } {
  const source = String(text ?? '');
  URL_IN_TEXT_RE.lastIndex = 0;
  const match = URL_IN_TEXT_RE.exec(source);
  if (!match) {
    return { url: null, remainingText: collapseWhitespace(source) };
  }
  const raw = match[0];
  const trimmed = raw.replace(TRAILING_PUNCTUATION_RE, '');
  const remainingText = collapseWhitespace(
    `${source.slice(0, match.index)} ${source.slice(match.index + raw.length)}`,
  );
  return { url: trimmed || null, remainingText };
}

function parseMetaAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  META_ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = META_ATTR_RE.exec(tag)) !== null) {
    const name = String(match[1] ?? '').toLowerCase();
    if (!name || name in attrs) continue;
    attrs[name] = String(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function stripHtmlTags(html: string): string {
  return String(html ?? '').replace(HTML_TAG_RE, ' ');
}

function decodeText(text: string): string {
  try {
    return decodeXmlEntities(String(text ?? ''));
  } catch {
    return String(text ?? '');
  }
}

function resolveAllowedImageUrl(rawImage: string, pageUrl: string): string | null {
  const value = String(rawImage ?? '').trim();
  if (!value) return null;
  const base = /^https?:\/\//i.test(String(pageUrl ?? '')) ? String(pageUrl) : undefined;
  try {
    const resolved = new URL(value, base);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

export function extractHtmlMeta(
  html: string,
  pageUrl: string,
): { title: string; description: string; imageUrl: string | null; bodyExcerpt: string } {
  const source = String(html ?? '');

  let ogTitle = '';
  let twitterTitle = '';
  let ogDescription = '';
  let metaDescription = '';
  let ogImage = '';

  META_TAG_RE.lastIndex = 0;
  let metaMatch: RegExpExecArray | null;
  while ((metaMatch = META_TAG_RE.exec(source)) !== null) {
    const attrs = parseMetaAttributes(metaMatch[0]);
    const key = String(attrs['property'] ?? attrs['name'] ?? '').trim().toLowerCase();
    const content = String(attrs['content'] ?? '').trim();
    if (!key || !content) continue;
    if (key === 'og:title' && !ogTitle) ogTitle = content;
    else if (key === 'twitter:title' && !twitterTitle) twitterTitle = content;
    else if (key === 'og:description' && !ogDescription) ogDescription = content;
    else if (key === 'description' && !metaDescription) metaDescription = content;
    else if (key === 'og:image' && !ogImage) ogImage = content;
  }

  let docTitle = '';
  const titleMatch = TITLE_TAG_RE.exec(source);
  if (titleMatch) {
    docTitle = collapseWhitespace(decodeText(stripHtmlTags(titleMatch[1] ?? '')));
  }

  const title =
    collapseWhitespace(decodeText(ogTitle)) ||
    collapseWhitespace(decodeText(twitterTitle)) ||
    docTitle ||
    '';

  const description =
    collapseWhitespace(decodeText(ogDescription)) ||
    collapseWhitespace(decodeText(metaDescription)) ||
    '';

  const imageUrl = resolveAllowedImageUrl(ogImage, pageUrl);

  const stripped = source
    .replace(BLOCK_RE, ' ')
    .replace(UNCLOSED_BLOCK_RE, ' ')
    .replace(HTML_COMMENT_RE, ' ');
  const bodyExcerpt = capText(decodeText(stripHtmlTags(stripped)), MAX_BODY_EXCERPT_CHARS);

  return { title, description, imageUrl, bodyExcerpt };
}

function extractYouTubeVideoId(rawUrl: string): string | null {
  const source = String(rawUrl ?? '').trim();
  if (!source) return null;
  let parsed: URL;
  try {
    parsed = new URL(source);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const isYouTube =
    host === 'youtu.be' ||
    matchesHostRoot(host, ['youtube.com', 'youtube-nocookie.com']);
  if (!isYouTube) return null;

  const queryId = parsed.searchParams.get('v');
  if (queryId && VIDEO_ID_RE.test(queryId)) return queryId;

  const path = parsed.pathname ?? '';
  const patterns = [
    /^\/shorts\/([^/?#]+)/i,
    /^\/embed\/([^/?#]+)/i,
    /^\/live\/([^/?#]+)/i,
    /^\/v\/([^/?#]+)/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(path);
    const candidate = match?.[1] ?? '';
    if (candidate && VIDEO_ID_RE.test(candidate)) return candidate;
  }

  if (host === 'youtu.be') {
    const segment = path.split('/').filter(Boolean)[0] ?? '';
    if (segment && VIDEO_ID_RE.test(segment)) return segment;
  }
  return null;
}

function isBlockingFetchError(err: unknown): boolean {
  if (err instanceof SafeFetchError) {
    return err.code === 'BLOCKED_PRIVATE_HOST' || err.code === 'BLOCKED_PROTOCOL';
  }
  return false;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function fallbackTitleFor(platform: IngestPlatform, canonicalUrl: string): string {
  const host = normalizeHost(canonicalUrl) || canonicalUrl;
  switch (platform) {
    case 'facebook':
      return `Bài viết Facebook ${host}`;
    case 'x':
      return `Bài đăng X ${host}`;
    case 'reddit':
      return `Bài thảo luận Reddit ${host}`;
    case 'youtube':
      return `Video YouTube ${host}`;
    default:
      return `Bài viết từ ${host}`;
  }
}

function deriveTitleFromText(text: string, maxLen = 140): string {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => collapseWhitespace(line))
    .filter(Boolean);
  return capText(lines[0] ?? '', maxLen);
}

export function ensureManualNewsSource(db: Database.Database): string {
  const nowIso = new Date().toISOString();
  db.prepare(`
    INSERT OR IGNORE INTO news_sources (
      id, name, kind, url, channel_id, weight, enabled, region, last_fetched_at, last_error, created_at
    ) VALUES (?, ?, 'manual', ?, NULL, 1.0, 1, 'intl', NULL, NULL, ?)
  `).run(MANUAL_SOURCE_ID, MANUAL_SOURCE_NAME, MANUAL_SOURCE_URL, nowIso);
  return MANUAL_SOURCE_ID;
}

export async function ingestManualNewsLink(
  db: Database.Database,
  input: ManualIngestInput,
  deps: ManualIngestDeps = {},
): Promise<ManualIngestResult> {
  assertPublicHttpUrl(input.url);

  const canonicalUrl = canonicalizeNewsUrl(input.url);
  const platform = detectUrlPlatform(canonicalUrl);
  const now = deps.now instanceof Date ? deps.now : new Date();
  const nowIso = now.toISOString();
  const ttlDays =
    typeof deps.ttlDays === 'number' && Number.isFinite(deps.ttlDays)
      ? Math.max(1, deps.ttlDays)
      : DEFAULT_TTL_DAYS;
  const expiresAtIso = new Date(now.getTime() + ttlDays * DAY_MS).toISOString();

  const pastedText = collapseWhitespace(input.pastedText ?? '');
  const titleHint = collapseWhitespace(input.titleHint ?? '');

  let warning: string | undefined;
  let mediaType: NewsMediaType = 'article';
  let thumbnailUrl: string | null = null;
  let embedUrl: string | null = null;
  let description = '';
  let bodyExcerpt = '';
  let extractedImages: string[] = [];
  let extractedVideos: Array<{ url: string; title?: string; platform?: string }> = [];
  let title = titleHint;
  const detectedRegion = detectNewsRegionFromUrl(canonicalUrl);

  const fetchOptions: SafeFetchOptions = {
    timeoutMs: FETCH_TIMEOUT_MS,
    maxBytes: FETCH_MAX_BYTES,
    ...(deps.fetchOptions ?? {}),
  };

  if (platform === 'facebook' || platform === 'x') {
    // Social walls block anonymous scraping: never touch the network for FB/X.
    mediaType = 'social_link';
    if (!pastedText && !titleHint) {
      warning =
        platform === 'facebook'
          ? 'Liên kết Facebook cần dán thêm đoạn trích hoặc tiêu đề để tóm tắt chính xác.'
          : 'Liên kết X cần dán thêm nội dung bài đăng để tóm tắt chính xác.';
      title = fallbackTitleFor(platform, canonicalUrl);
    } else {
      title = titleHint || deriveTitleFromText(pastedText);
    }
  } else if (platform === 'youtube') {
    mediaType = 'video';
    const videoId = extractYouTubeVideoId(canonicalUrl) ?? extractYouTubeVideoId(input.url);
    if (videoId) {
      thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}`;
    }
    try {
      const fetched = await safeFetchText(canonicalUrl, fetchOptions);
      const meta = extractHtmlMeta(fetched.text, fetched.url);
      if (!title) title = meta.title;
      description = meta.description;
      bodyExcerpt = meta.bodyExcerpt;
      if (!thumbnailUrl && meta.imageUrl) thumbnailUrl = meta.imageUrl;
    } catch (err) {
      if (isBlockingFetchError(err)) throw err;
    }
    if (videoId && deps.fetchOptions?.fetchImpl) {
      try {
        const transcript = await fetchYoutubeTranscript(videoId, {
          fetchImpl: deps.fetchOptions.fetchImpl,
          dnsLookup: deps.fetchOptions.dnsLookup,
        });
        if (transcript?.transcript) {
          bodyExcerpt = [
            `[Transcript YouTube (${transcript.languageCode || 'auto'})]`,
            transcript.transcript,
            bodyExcerpt,
          ]
            .filter(Boolean)
            .join('\n\n');
        }
      } catch {
        // Best-effort transcript enrichment only
      }
    }
  } else {
    mediaType = 'article';
    try {
      const fetched = await safeFetchText(canonicalUrl, fetchOptions);
      const meta = extractHtmlMeta(fetched.text, fetched.url);
      const article = extractArticleFromHtml(fetched.text, fetched.url, MAX_BODY_EXCERPT_CHARS);
      if (!title) title = meta.title;
      description = meta.description;
      bodyExcerpt = article.text.length >= 120 ? article.text : meta.bodyExcerpt;
      if (!thumbnailUrl) thumbnailUrl = article.imageUrl || meta.imageUrl;
      extractedImages = article.imageUrls ?? [];
      extractedVideos = article.videoLinks ?? [];
    } catch (err) {
      if (isBlockingFetchError(err)) throw err;
      warning =
        'Không tải được nội dung trang (có thể bị chặn), đã dùng nội dung bạn dán hoặc tiêu đề.';
    }
  }

  if (!title) {
    title = titleHint || deriveTitleFromText(pastedText) || fallbackTitleFor(platform, canonicalUrl);
  }

  // Build readable fallback description for sparse SPA/web bookmarks (e.g. xemph.im, Rive, GitHub Pages)
  const hostLabel = normalizeHost(canonicalUrl) || canonicalUrl;
  const bookmarkContext =
    platform === 'web' && !pastedText && !description && bodyExcerpt.length < 40
      ? `Trang web đã lưu từ ${hostLabel} (${canonicalUrl}). Tiêu đề trang: ${title}. Hãy tóm tắt 3-4 dòng trang này là gì dựa trên tiêu đề, đường dẫn và tên miền.`
      : '';

  const rawCombined =
    bodyExcerpt.includes('**Bài đặc thù (') || /(?:^|\n)#{2,4}\s+/.test(bodyExcerpt)
      ? [pastedText, bodyExcerpt, bookmarkContext].filter(Boolean).join('\n\n')
      : [pastedText, description, bodyExcerpt, bookmarkContext].filter(Boolean).join('\n\n');
  const summaryRaw = truncatePreservingStructure(rawCombined, MAX_SUMMARY_RAW_CHARS);

  const sourceId = ensureManualNewsSource(db);
  const urlHash = sha256Hex(canonicalUrl).slice(0, 12);
  const clusterId = `clu-${urlHash}`;
  const itemId = `ni-man-${urlHash}`;

  const clusterItem: ClusterableNewsItem = {
    id: itemId,
    source_id: sourceId,
    external_id: canonicalUrl,
    url: canonicalUrl,
    canonical_url: canonicalUrl,
    title,
    summary_raw: summaryRaw,
    media_type: mediaType,
    thumbnail_url: thumbnailUrl,
    embed_url: embedUrl,
    engagement_score: 0,
    region: detectedRegion,
    published_at: nowIso,
    source_kind: 'manual',
    source_weight: 1.0,
    is_ai_slop: false,
    is_manual: true,
  };

  const clusterDraft: NewsClusterDraft = {
    id: clusterId,
    region: detectedRegion,
    primary_title: title,
    primary_media_type: mediaType,
    hero_image_url: thumbnailUrl,
    video_embed_url: embedUrl,
    media_images: extractedImages.length > 0 ? extractedImages : undefined,
    media_videos: extractedVideos.length > 0 ? extractedVideos : undefined,
    items: [clusterItem],
    vn_matches: [],
    vn_match_count: 0,
    intl_heat_score: 65,
    vn_gap_estimate: detectedRegion === 'vn' ? 0 : 65,
    trust_level: 'rumor',
    is_ai_slop_media: false,
    has_manual_item: true,
    source_links: [
      {
        title,
        url: canonicalUrl,
        source_id: sourceId,
        kind: 'manual',
        region: detectedRegion,
      },
    ],
  };
  const resolvedFormat = resolveContentFormat(clusterDraft);

  const isSocialEmpty =
    (platform === 'facebook' || platform === 'x') && !pastedText && !titleHint;
  const isWebBookmark = platform !== 'facebook' && platform !== 'x';

  const summarizer = deps.clusterSummarizer ?? summarizeNewsClusterWithStrata;
  const sumRes = isSocialEmpty
    ? {
        summary: {
          dang: false,
          ly_do:
            warning ||
            'Liên kết mạng xã hội không có nội dung trích dẫn để tóm tắt.',
          headline_vi: title,
          summary_vi:
            warning ||
            'Liên kết mạng xã hội không có nội dung trích dẫn để tóm tắt.',
          detail_vi:
            warning ||
            'Liên kết mạng xã hội không có nội dung trích dẫn để tóm tắt.',
          diem_chinh: [],
          co_hoi_vi: [],
          takeaway_vi: '',
          category: 'AI' as const,
          trust_level: 'rumor' as const,
          importance_score: 0,
          safety_ok: true,
        },
        usedFallback: false,
      }
    : await summarizer(clusterDraft, deps.summarizeOptions);
  const summary = sumRes.summary;

  // Empty FB/X walls stay hidden; user-submitted web/YT/Reddit bookmarks always stay saved in Quan tâm
  const finalStatus = isSocialEmpty
    ? 'hidden'
    : !isWebBookmark && (isUnreadablePlaceholderContent(title, summaryRaw).unreadable || summary.dang === false)
      ? 'hidden'
      : decideClusterStatus({
          safety_ok: summary.safety_ok,
          is_ai_slop_media: false,
          importance_score: Math.max(60, summary.importance_score),
          trust_level: 'rumor',
          has_manual_item: true,
          dang: isWebBookmark ? true : summary.dang,
        });
  const submittedVia = input.submittedVia ?? 'web_manual';

  db.transaction(() => {
    db.prepare(`
      INSERT INTO news_items (
        id, source_id, external_id, url, canonical_url, title, summary_raw,
        media_type, thumbnail_url, embed_url, engagement_score, region,
        published_at, fetched_at, cluster_id, is_manual
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 1)
      ON CONFLICT(url) DO UPDATE SET
        title = excluded.title,
        summary_raw = excluded.summary_raw,
        media_type = excluded.media_type,
        region = excluded.region,
        thumbnail_url = COALESCE(excluded.thumbnail_url, news_items.thumbnail_url),
        embed_url = COALESCE(excluded.embed_url, news_items.embed_url),
        fetched_at = excluded.fetched_at,
        cluster_id = excluded.cluster_id,
        is_manual = 1
    `).run(
      itemId,
      sourceId,
      canonicalUrl,
      canonicalUrl,
      canonicalUrl,
      title,
      summaryRaw,
      mediaType,
      thumbnailUrl,
      embedUrl,
      detectedRegion,
      nowIso,
      nowIso,
      clusterId,
    );

    db.prepare(`
      INSERT INTO news_clusters (
        id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level,
        importance_score, vn_gap_estimate, safety_ok, is_ai_slop_media,
        primary_media_type, hero_image_url, video_embed_url, source_links_json,
        status, is_interest, submitted_via, key_points_json, opportunities_json,
        tags_json, media_images_json, media_videos_json, editorial_profile,
        expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'rumor', ?, ?, ?, 0, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        region = excluded.region,
        headline_vi = excluded.headline_vi,
        summary_vi = excluded.summary_vi,
        detail_vi = excluded.detail_vi,
        takeaway_vi = excluded.takeaway_vi,
        category = excluded.category,
        importance_score = excluded.importance_score,
        safety_ok = excluded.safety_ok,
        primary_media_type = excluded.primary_media_type,
        hero_image_url = COALESCE(excluded.hero_image_url, news_clusters.hero_image_url),
        video_embed_url = COALESCE(excluded.video_embed_url, news_clusters.video_embed_url),
        source_links_json = excluded.source_links_json,
        status = excluded.status,
        is_interest = 1,
        submitted_via = COALESCE(excluded.submitted_via, news_clusters.submitted_via),
        key_points_json = COALESCE(excluded.key_points_json, news_clusters.key_points_json),
        opportunities_json = COALESCE(excluded.opportunities_json, news_clusters.opportunities_json),
        tags_json = COALESCE(excluded.tags_json, news_clusters.tags_json),
        media_images_json = COALESCE(excluded.media_images_json, news_clusters.media_images_json),
        media_videos_json = COALESCE(excluded.media_videos_json, news_clusters.media_videos_json),
        editorial_profile = COALESCE(excluded.editorial_profile, news_clusters.editorial_profile),
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at
    `).run(
      clusterId,
      detectedRegion,
      summary.headline_vi,
      summary.summary_vi,
      summary.detail_vi || summary.summary_vi,
      summary.takeaway_vi,
      summary.category,
      summary.importance_score,
      detectedRegion === 'vn' ? 0 : 65,
      summary.safety_ok ? 1 : 0,
      mediaType,
      thumbnailUrl,
      embedUrl,
      JSON.stringify(clusterDraft.source_links),
      finalStatus,
      submittedVia,
      summary.diem_chinh?.length ? JSON.stringify(summary.diem_chinh) : null,
      summary.co_hoi_vi?.length ? JSON.stringify(summary.co_hoi_vi) : null,
      summary.tags?.length ? JSON.stringify(summary.tags) : null,
      extractedImages.length ? JSON.stringify(extractedImages) : null,
      extractedVideos.length ? JSON.stringify(extractedVideos) : null,
      resolvedFormat.editorialProfile,
      expiresAtIso,
      nowIso,
      nowIso,
    );
  })();

  return {
    itemId,
    clusterId,
    platform,
    status: finalStatus,
    headlineVi: summary.headline_vi,
    summaryVi: summary.summary_vi,
    usedFallback: sumRes.usedFallback,
    ...(warning ? { warning } : {}),
  };
}
