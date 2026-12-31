import type Database from 'better-sqlite3';
import { z } from 'zod';
import { NewsDeepAnalysisSchema, type NewsDeepAnalysis } from '../news/deep-dive.js';
import { decodeXmlEntities } from '../news/fetchers/rss.js';
import { getPublishDetailCapForContent } from '../news/profiles.js';
import { findRelatedNewsClusters } from '../news/related.js';
import { scrubPublicText } from './exporter.js';
import { escapeXml } from './rss.js';

export const PublicNewsSourceLinkSchema = z.object({
  title: z.string(),
  url: z.string().url(),
  source_id: z.string(),
  kind: z.string(),
  source_name: z.string().optional(),
  region: z.enum(['intl', 'vn']).optional(),
  author: z.string().nullable().optional(),
});

export const PublicNewsDeepAnalysisSchema = NewsDeepAnalysisSchema;
export type PublicNewsDeepAnalysis = NewsDeepAnalysis;

export const PublicNewsClusterSchema = z.object({
  id: z.string().min(1),
  region: z.enum(['intl', 'vn']).optional().default('intl'),
  is_interest: z.boolean().optional(),
  submitted_via: z.string().nullable().optional(),
  headline_vi: z.string().min(1),
  summary_vi: z.string().min(1),
  detail_vi: z.string().optional().default(''),
  key_points: z.array(z.string()).optional(),
  opportunities: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  media_images: z.array(z.string()).optional(),
  media_videos: z
    .array(
      z.object({
        url: z.string(),
        title: z.string().optional(),
        platform: z.string().optional(),
      }),
    )
    .optional(),
  editorial_profile: z.string().nullable().optional(),
  related_articles: z
    .array(
      z.object({
        id: z.string(),
        headline_vi: z.string(),
        category: z.string(),
        region: z.enum(['intl', 'vn']),
        updated_at: z.string(),
        tags: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  takeaway_vi: z.string(),
  category: z.string(),
  trust_level: z.enum(['official', 'multi_source', 'rumor']),
  importance_score: z.number().int().min(0).max(100),
  vn_gap_estimate: z.number().int().min(0).max(100).nullable(),
  primary_media_type: z.enum(['article', 'video', 'social_link']),
  hero_image_url: z.string().nullable(),
  video_embed_url: z.string().nullable(),
  source_links: z.array(PublicNewsSourceLinkSchema),
  deep_analysis: PublicNewsDeepAnalysisSchema.nullable().optional().default(null),
  updated_at: z.string(),
  expires_at: z.string(),
});

export const PublicNewsSnapshotSchema = z.object({
  schema_version: z.literal(1).default(1),
  edition_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  published_at: z.string(),
  schedule_times: z.array(z.string()),
  stats: z.object({
    total: z.number().int().nonnegative(),
    articles: z.number().int().nonnegative(),
    videos: z.number().int().nonnegative(),
    official_count: z.number().int().nonnegative(),
  }),
  clusters: z.array(PublicNewsClusterSchema),
});

export type PublicNewsSourceLink = z.infer<typeof PublicNewsSourceLinkSchema>;
export type PublicNewsCluster = z.infer<typeof PublicNewsClusterSchema>;
export type PublicNewsSnapshot = z.infer<typeof PublicNewsSnapshotSchema>;

export const NEWS_SCHEMA_VERSION = 1 as const;
export const NEWS_RSS_ITEM_LIMIT = 30;
export const NEWS_PUBLISH_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_NEWS_PUBLISH_BYTES = 3_400_000; // ~3.24 MiB safe under Vercel 4MB limit
export const DEFAULT_NEWS_TZ = 'Asia/Ho_Chi_Minh';
export const DEFAULT_NEWS_SCHEDULE_TIMES = ['05:30', '15:01'];

const XML_ILLEGAL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function stripXmlIllegalChars(value: unknown): string {
  return String(value ?? '').replace(XML_ILLEGAL_CHARS, '');
}

function toIsoOrNull(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function toRfc822(raw: unknown): string {
  const iso = toIsoOrNull(raw);
  if (!iso) return new Date().toUTCString();
  return new Date(iso).toUTCString();
}

function cleanBaseUrl(baseUrl: string): string {
  const raw = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  if (!raw) return 'https://reporadar.vercel.app';
  return raw.replace(/\/+$/, '');
}

export function safeHttpsUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !/^https:\/\//i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.hostname.length < 3) return null;
  if (parsed.username || parsed.password) return null;
  return parsed.toString();
}

export function safeYoutubeNocookieEmbedUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.hostname.toLowerCase() !== 'www.youtube-nocookie.com') return null;
  if (parsed.username || parsed.password) return null;
  const match = /^\/embed\/([A-Za-z0-9_-]{6,20})\/?$/.exec(parsed.pathname);
  if (!match) return null;
  return `https://www.youtube-nocookie.com/embed/${match[1]}`;
}

function normalizeTrustLevel(raw: unknown): 'official' | 'multi_source' | 'rumor' {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (value === 'official') return 'official';
  if (value === 'multi_source' || value === 'multisource' || value === 'multi-source') {
    return 'multi_source';
  }
  return 'rumor';
}

function normalizeMediaType(raw: unknown): 'article' | 'video' | 'social_link' {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (value === 'video') return 'video';
  if (value === 'social_link' || value === 'sociallink' || value === 'social') return 'social_link';
  return 'article';
}

function clampScore(raw: unknown): number {
  const numeric = typeof raw === 'number' ? raw : Number(raw ?? 0);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

function formatEditionDate(now: Date, tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
    const month = parts.find((p) => p.type === 'month')?.value ?? '01';
    const day = parts.find((p) => p.type === 'day')?.value ?? '01';
    const iso = `${year}-${month}-${day}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  } catch {
    // fallback
  }
  return now.toISOString().slice(0, 10);
}

interface NewsClusterRow {
  id: string;
  region?: string | null;
  is_interest?: number | null;
  submitted_via?: string | null;
  headline_vi: string | null;
  summary_vi: string | null;
  detail_vi: string | null;
  key_points_json?: string | null;
  opportunities_json?: string | null;
  tags_json?: string | null;
  media_images_json?: string | null;
  media_videos_json?: string | null;
  editorial_profile?: string | null;
  takeaway_vi: string | null;
  category: string | null;
  trust_level: string | null;
  importance_score: number | null;
  vn_gap_estimate: number | null;
  primary_media_type: string | null;
  hero_image_url: string | null;
  video_embed_url: string | null;
  source_links_json: string | null;
  deep_analysis_json: string | null;
  updated_at: string | null;
  expires_at: string | null;
}

function scrubDeepText(value: string, extraSecrets: string[]): string {
  return scrubPublicText(stripXmlIllegalChars(value), extraSecrets).trim();
}

function parsePublicDeepAnalysis(
  raw: string | null,
  extraSecrets: string[],
): PublicNewsDeepAnalysis | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const checked = NewsDeepAnalysisSchema.safeParse(parsed);
  if (!checked.success) return null;

  const da = checked.data;
  const scrubList = (items: string[]): string[] =>
    items.map((item) => scrubDeepText(item, extraSecrets)).filter(Boolean);

  const scrubbed = {
    tom_tat_sau: scrubDeepText(da.tom_tat_sau, extraSecrets) || 'Đã lược bớt nội dung nhạy cảm.',
    boi_canh_va_tac_dong:
      scrubDeepText(da.boi_canh_va_tac_dong, extraSecrets) || 'Đã lược bớt nội dung nhạy cảm.',
    diem_then_chot: scrubList(da.diem_then_chot),
    muc_do_lien_quan: da.muc_do_lien_quan,
    ly_do_lien_quan:
      scrubDeepText(da.ly_do_lien_quan, extraSecrets) || 'Đã lược bớt nội dung nhạy cảm.',
    swot: {
      strengths: scrubList(da.swot.strengths),
      weaknesses: scrubList(da.swot.weaknesses),
      opportunities: scrubList(da.swot.opportunities),
      threats: scrubList(da.swot.threats),
    },
    hanh_dong_de_xuat: da.hanh_dong_de_xuat.map((action) => ({
      buoc: scrubDeepText(action.buoc, extraSecrets) || '-',
      muc_uu_tien: action.muc_uu_tien,
      ly_do: scrubDeepText(action.ly_do, extraSecrets) || '-',
    })),
    cau_hoi_mo: scrubList(da.cau_hoi_mo),
    do_tin_cay_nguon:
      scrubDeepText(da.do_tin_cay_nguon, extraSecrets) || 'Dựa trên các nguồn công khai.',
    fetched_sources: da.fetched_sources.map((src) => ({
      url: safeHttpsUrl(src.url) ?? scrubDeepText(src.url, extraSecrets),
      title: scrubDeepText(src.title, extraSecrets) || 'Nguồn tham khảo',
      chars: src.chars,
    })),
    engine: da.engine,
    analyzed_at: toIsoOrNull(da.analyzed_at) ?? da.analyzed_at,
  };

  const revalidated = PublicNewsDeepAnalysisSchema.safeParse(scrubbed);
  return revalidated.success ? revalidated.data : null;
}

function parseSourceLinks(raw: unknown, extraSecrets: string[]): PublicNewsSourceLink[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const out: PublicNewsSourceLink[] = [];
  const seen = new Set<string>();
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const url = safeHttpsUrl(typeof record.url === 'string' ? record.url : null);
    if (!url || seen.has(url)) continue;
    seen.add(url);

    let fallbackTitle = url;
    try {
      fallbackTitle = new URL(url).hostname;
    } catch {
      // keep url
    }
    const rawTitle = typeof record.title === 'string' ? record.title.trim() : '';
    const scrubbed = scrubPublicText(rawTitle || fallbackTitle, extraSecrets).trim();
    const rawSourceName = typeof record.source_name === 'string' ? record.source_name.trim() : '';
    const rawAuthor = typeof record.author === 'string' ? record.author.trim() : '';
    const rawRegion = record.region === 'vn' ? 'vn' : record.region === 'intl' ? 'intl' : undefined;
    out.push({
      title: (scrubbed || fallbackTitle).slice(0, 300),
      url,
      source_id:
        typeof record.source_id === 'string' ? record.source_id.trim().slice(0, 120) : '',
      kind:
        typeof record.kind === 'string' && record.kind.trim()
          ? record.kind.trim().slice(0, 40)
          : 'rss',
      ...(rawSourceName
        ? { source_name: scrubPublicText(rawSourceName, extraSecrets).trim().slice(0, 120) }
        : {}),
      ...(rawRegion ? { region: rawRegion } : {}),
      ...(rawAuthor
        ? { author: scrubPublicText(rawAuthor, extraSecrets).trim().slice(0, 120) }
        : {}),
    });
  }
  return out;
}

export interface BuildPublicNewsSnapshotOptions {
  tz?: string;
  scheduleTimes?: string[];
  extraSecrets?: string[];
  now?: Date;
  maxBytes?: number;
}

function measureNewsPayloadBytes(snapshot: PublicNewsSnapshot): number {
  return Buffer.byteLength(JSON.stringify({ kind: 'news', snapshot }), 'utf8');
}

function rebuildNewsStats(clusters: PublicNewsCluster[]): PublicNewsSnapshot['stats'] {
  let articles = 0;
  let videos = 0;
  let official_count = 0;
  for (const c of clusters) {
    if (c.primary_media_type === 'video') videos += 1;
    else articles += 1;
    if (c.trust_level === 'official') official_count += 1;
  }
  return { total: clusters.length, articles, videos, official_count };
}

export function trimMarkdownAtBoundary(text: string, maxChars: number): string {
  const src = String(text ?? '');
  if (src.length <= maxChars) return src;
  const limit = Math.max(0, maxChars);
  const window = src.slice(0, limit);

  const paraIdx = window.lastIndexOf('\n\n');
  if (paraIdx >= Math.floor(limit * 0.45)) {
    const candidate = window.slice(0, paraIdx).trim();
    if ((candidate.match(/```/g) ?? []).length % 2 === 0) return candidate;
  }

  const lineIdx = window.lastIndexOf('\n');
  if (lineIdx >= Math.floor(limit * 0.5)) {
    const candidate = window.slice(0, lineIdx).trim();
    if ((candidate.match(/```/g) ?? []).length % 2 === 0) return candidate;
  }

  const sentenceMatch = [...window.matchAll(/[.!?…](?=\s|$)/g)];
  if (sentenceMatch.length > 0) {
    const lastEnd = (sentenceMatch[sentenceMatch.length - 1]!.index ?? 0) + 1;
    if (lastEnd >= Math.floor(limit * 0.45)) {
      return window.slice(0, lastEnd).trim();
    }
  }

  const lastSpace = window.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(limit * 0.55) ? window.slice(0, lastSpace) : window;
  return `${cut.replace(/[\s,;:\-]+$/, '').trim()}…`;
}

function fitNewsSnapshotWithinByteLimit(
  snapshot: PublicNewsSnapshot,
  maxBytes: number,
): PublicNewsSnapshot {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) return snapshot;
  if (measureNewsPayloadBytes(snapshot) <= maxBytes) return snapshot;

  // Stage 1: soft trim keeping all clusters & clean Markdown boundaries
  const stage1Clusters = snapshot.clusters.map((c) => {
    const cap = getPublishDetailCapForContent(c.detail_vi);
    return {
      ...c,
      detail_vi: c.detail_vi.length > cap ? trimMarkdownAtBoundary(c.detail_vi, cap) : c.detail_vi,
      media_images: c.media_images ? c.media_images.slice(0, 4) : undefined,
      media_videos: c.media_videos ? c.media_videos.slice(0, 4) : undefined,
      related_articles: c.related_articles ? c.related_articles.slice(0, 3) : undefined,
      source_links: c.source_links.slice(0, 4),
    };
  });
  let current: PublicNewsSnapshot = {
    ...snapshot,
    stats: rebuildNewsStats(stage1Clusters),
    clusters: stage1Clusters,
  };
  if (measureNewsPayloadBytes(current) <= maxBytes) return current;

  // Priority order for stages 2-4: newest updated_at first, then importance_score DESC
  const rankedIds = [...current.clusters]
    .sort((a, b) => {
      const cmp = b.updated_at.localeCompare(a.updated_at);
      return cmp !== 0 ? cmp : b.importance_score - a.importance_score;
    })
    .map((c) => c.id);
  const rankOf = new Map<string, number>();
  rankedIds.forEach((id, idx) => rankOf.set(id, idx));

  // Stage 2: trim older tail beyond top 80 at clean paragraph/sentence boundaries
  const stage2Clusters = current.clusters.map((c) => {
    const rank = rankOf.get(c.id) ?? 9999;
    if (rank < 80) return c;
    return {
      ...c,
      deep_analysis: null,
      detail_vi: c.detail_vi.length > 3600 ? trimMarkdownAtBoundary(c.detail_vi, 3600) : c.detail_vi,
      media_images: c.media_images ? c.media_images.slice(0, 2) : undefined,
      related_articles: c.related_articles ? c.related_articles.slice(0, 2) : undefined,
    };
  });
  current = {
    ...snapshot,
    stats: rebuildNewsStats(stage2Clusters),
    clusters: stage2Clusters,
  };
  if (measureNewsPayloadBytes(current) <= maxBytes) return current;

  // Stage 3: drop deep_analysis and tighten detail_vi beyond top 40 at clean boundaries
  const stage3Clusters = current.clusters.map((c) => {
    const rank = rankOf.get(c.id) ?? 9999;
    if (rank < 40) return c;
    return {
      ...c,
      deep_analysis: null,
      detail_vi: c.detail_vi.length > 2400 ? trimMarkdownAtBoundary(c.detail_vi, 2400) : c.detail_vi,
      media_images: c.media_images ? c.media_images.slice(0, 2) : undefined,
      related_articles: c.related_articles ? c.related_articles.slice(0, 2) : undefined,
    };
  });
  current = {
    ...snapshot,
    stats: rebuildNewsStats(stage3Clusters),
    clusters: stage3Clusters,
  };
  if (measureNewsPayloadBytes(current) <= maxBytes) return current;

  // Stage 4: progressively drop oldest/lowest-priority tail clusters (keep at least 1 if any)
  const ordered = [...current.clusters].sort((a, b) => {
    const cmp = b.updated_at.localeCompare(a.updated_at);
    return cmp !== 0 ? cmp : b.importance_score - a.importance_score;
  });
  while (ordered.length > 1 && measureNewsPayloadBytes({
    ...snapshot,
    stats: rebuildNewsStats(ordered),
    clusters: ordered,
  }) > maxBytes) {
    ordered.pop();
  }
  if (ordered.length === 1 && measureNewsPayloadBytes({
    ...snapshot,
    stats: rebuildNewsStats(ordered),
    clusters: ordered,
  }) > maxBytes) {
    ordered[0] = {
      ...ordered[0]!,
      deep_analysis: null,
      detail_vi: trimMarkdownAtBoundary(ordered[0]!.detail_vi, 1600),
      media_images: ordered[0]!.media_images?.slice(0, 2),
      related_articles: [],
    };
  }
  return {
    ...snapshot,
    stats: rebuildNewsStats(ordered),
    clusters: ordered,
  };
}

export function buildPublicNewsSnapshot(
  db: Database.Database,
  options: BuildPublicNewsSnapshotOptions = {},
): PublicNewsSnapshot {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const tz = options.tz ?? DEFAULT_NEWS_TZ;
  const extraSecrets = options.extraSecrets ?? [];
  const scheduleTimes =
    Array.isArray(options.scheduleTimes) && options.scheduleTimes.length > 0
      ? options.scheduleTimes
          .map((t) => String(t ?? '').trim())
          .filter((t) => /^\d{2}:\d{2}$/.test(t))
      : [...DEFAULT_NEWS_SCHEDULE_TIMES];

  const rows = db
    .prepare(
      `SELECT id, region, is_interest, submitted_via, headline_vi, summary_vi, detail_vi,
              key_points_json, opportunities_json, tags_json, media_images_json,
              media_videos_json, editorial_profile, takeaway_vi, category, trust_level,
              importance_score, vn_gap_estimate, primary_media_type,
              hero_image_url, video_embed_url, source_links_json, deep_analysis_json,
              updated_at, expires_at
         FROM news_clusters
        WHERE status = 'published'
          AND safety_ok = 1
          AND is_ai_slop_media = 0
          AND expires_at >= ?
        ORDER BY importance_score DESC, updated_at DESC`,
    )
    .all(nowIso) as NewsClusterRow[];

  const clusters: PublicNewsCluster[] = [];
  let articles = 0;
  let videos = 0;
  let officialCount = 0;

  for (const row of rows ?? []) {
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    if (!id) continue;

    const headline = scrubPublicText(stripXmlIllegalChars(decodeXmlEntities(row.headline_vi ?? '')), extraSecrets).trim();
    const summary = scrubPublicText(stripXmlIllegalChars(decodeXmlEntities(row.summary_vi ?? '')), extraSecrets).trim();
    if (!headline || !summary) continue;

    const takeaway = scrubPublicText(stripXmlIllegalChars(decodeXmlEntities(row.takeaway_vi ?? '')), extraSecrets).trim();
    const detail = scrubPublicText(stripXmlIllegalChars(decodeXmlEntities(row.detail_vi ?? '')), extraSecrets).trim();
    const category = scrubPublicText(stripXmlIllegalChars(row.category ?? ''), extraSecrets).trim() || 'AI';
    const trustLevel = normalizeTrustLevel(row.trust_level);
    const mediaType = normalizeMediaType(row.primary_media_type);
    const sourceLinks = parseSourceLinks(row.source_links_json, extraSecrets);

    if (mediaType === 'video') videos += 1;
    else articles += 1;
    if (trustLevel === 'official') officialCount += 1;

    const parseStringList = (raw: string | null | undefined): string[] => {
      if (!raw || !raw.trim()) return [];
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
          .map((item) => scrubPublicText(stripXmlIllegalChars(String(item ?? '')), extraSecrets).trim())
          .filter(Boolean)
          .slice(0, 8);
      } catch {
        return [];
      }
    };

    const parseMediaImages = (raw: string | null | undefined): string[] => {
      if (!raw || !raw.trim()) return [];
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const out: string[] = [];
        for (const item of parsed) {
          const safe = safeHttpsUrl(typeof item === 'string' ? item : null);
          if (safe && !out.includes(safe)) out.push(safe);
          if (out.length >= 12) break;
        }
        return out;
      } catch {
        return [];
      }
    };

    const parseMediaVideos = (
      raw: string | null | undefined,
    ): Array<{ url: string; title?: string; platform?: string }> => {
      if (!raw || !raw.trim()) return [];
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const out: Array<{ url: string; title?: string; platform?: string }> = [];
        for (const entry of parsed) {
          if (!entry || typeof entry !== 'object') continue;
          const rec = entry as Record<string, unknown>;
          const safeUrl = safeHttpsUrl(typeof rec.url === 'string' ? rec.url : null);
          if (!safeUrl) continue;
          out.push({
            url: safeUrl,
            ...(typeof rec.title === 'string' && rec.title.trim()
              ? { title: scrubPublicText(rec.title.trim(), extraSecrets).slice(0, 140) }
              : {}),
            ...(typeof rec.platform === 'string' && rec.platform.trim()
              ? { platform: rec.platform.trim().slice(0, 32) }
              : {}),
          });
          if (out.length >= 8) break;
        }
        return out;
      } catch {
        return [];
      }
    };

    clusters.push({
      id,
      region: row.region === 'vn' ? 'vn' : 'intl',
      is_interest: Boolean(row.is_interest),
      submitted_via: row.submitted_via ? String(row.submitted_via) : null,
      headline_vi: headline.slice(0, 300),
      summary_vi: summary.slice(0, 1200),
      detail_vi: detail.slice(0, 12000),
      key_points: parseStringList(row.key_points_json),
      opportunities: parseStringList(row.opportunities_json),
      tags: parseStringList(row.tags_json),
      media_images: parseMediaImages(row.media_images_json),
      media_videos: parseMediaVideos(row.media_videos_json),
      editorial_profile: row.editorial_profile ? String(row.editorial_profile) : null,
      takeaway_vi: takeaway.slice(0, 600),
      category: category.slice(0, 80),
      trust_level: trustLevel,
      importance_score: clampScore(row.importance_score),
      vn_gap_estimate:
        row.vn_gap_estimate === null || row.vn_gap_estimate === undefined
          ? null
          : clampScore(row.vn_gap_estimate),
      primary_media_type: mediaType,
      hero_image_url: safeHttpsUrl(row.hero_image_url),
      video_embed_url: safeYoutubeNocookieEmbedUrl(row.video_embed_url),
      source_links: sourceLinks,
      deep_analysis: parsePublicDeepAnalysis(row.deep_analysis_json, extraSecrets),
      updated_at: toIsoOrNull(row.updated_at) ?? nowIso,
      expires_at: toIsoOrNull(row.expires_at) ?? nowIso,
    });
  }

  // Compute related articles (top 4) across published snapshot clusters — zero LLM tokens
  const candidates = clusters.map((c) => ({
    id: c.id,
    headline_vi: c.headline_vi,
    category: c.category,
    region: c.region ?? 'intl',
    status: 'published',
    updated_at: c.updated_at,
    tags: c.tags ?? [],
  }));
  const clustersWithRelated = clusters.map((c, idx) => ({
    ...c,
    related_articles: findRelatedNewsClusters(candidates[idx]!, candidates, 4).map((r) => ({
      id: r.id,
      headline_vi: r.headline_vi,
      category: r.category,
      region: r.region,
      updated_at: r.updated_at,
      tags: r.tags,
    })),
  }));

  const rawSnapshot = PublicNewsSnapshotSchema.parse({
    schema_version: NEWS_SCHEMA_VERSION,
    edition_date: formatEditionDate(now, tz),
    published_at: nowIso,
    schedule_times: scheduleTimes,
    stats: {
      total: clustersWithRelated.length,
      articles,
      videos,
      official_count: officialCount,
    },
    clusters: clustersWithRelated,
  });

  return fitNewsSnapshotWithinByteLimit(
    rawSnapshot,
    options.maxBytes ?? DEFAULT_MAX_NEWS_PUBLISH_BYTES,
  );
}

export function renderNewsRssFeedXml(snapshot: PublicNewsSnapshot, publicBaseUrl: string): string {
  const cleanBase = cleanBaseUrl(publicBaseUrl);
  const items = snapshot.clusters.slice(0, NEWS_RSS_ITEM_LIMIT);
  const publishedAt = toIsoOrNull(snapshot.published_at) ?? new Date().toISOString();

  const itemXml = items
    .map((cluster) => {
      const link = `${cleanBase}/tin/${encodeURIComponent(cluster.id)}`;
      const title = stripXmlIllegalChars(cluster.headline_vi || cluster.id).trim() || cluster.id;
      const summary = stripXmlIllegalChars(cluster.summary_vi || '').trim();
      const takeaway = stripXmlIllegalChars(cluster.takeaway_vi || '').trim();
      const description = takeaway ? `${summary}\n\nĐiểm nhanh: ${takeaway}` : summary;
      const primary = cluster.source_links[0];

      return [
        '    <item>',
        `      <title>${escapeXml(title)}</title>`,
        `      <link>${escapeXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        `      <pubDate>${escapeXml(toRfc822(cluster.updated_at))}</pubDate>`,
        `      <description>${escapeXml(description)}</description>`,
        cluster.category ? `      <category>${escapeXml(cluster.category)}</category>` : null,
        primary?.url
          ? `      <source url="${escapeXml(primary.url)}">${escapeXml(primary.title || primary.url)}</source>`
          : null,
        '    </item>',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${escapeXml(`Báo sáng Công nghệ · Tin tức AI ${snapshot.edition_date}`)}</title>`,
    `    <link>${escapeXml(`${cleanBase}/?view=news`)}</link>`,
    `    <description>${escapeXml('Bản tin AI tổng hợp, đối chiếu đa nguồn cho kỹ sư.')}</description>`,
    `    <atom:link href="${escapeXml(`${cleanBase}/news-feed.xml`)}" rel="self" type="application/rss+xml" />`,
    '    <language>vi</language>',
    `    <lastBuildDate>${escapeXml(toRfc822(publishedAt))}</lastBuildDate>`,
    itemXml,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

export interface PublishNewsResult {
  ok: boolean;
  count: number;
  edition_date: string;
  added?: number;
  updated?: number;
  unchanged?: number;
  removed?: number;
  skipped?: boolean;
  error?: string;
}

export async function publishNewsSnapshotToVercel(
  snapshot: PublicNewsSnapshot,
  publishUrl: string,
  publishToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PublishNewsResult> {
  const count = snapshot.clusters.length;
  const editionDate = snapshot.edition_date;
  const cleanUrl = publishUrl.trim();
  const cleanToken = publishToken.trim();
  const secrets = cleanToken ? [cleanToken] : [];

  if (!cleanUrl || !cleanToken) {
    return { ok: false, count, edition_date: editionDate, error: 'Chưa cấu hình VERCEL_PUBLISH_URL hoặc VERCEL_PUBLISH_TOKEN.' };
  }

  try {
    const response = await fetchImpl(cleanUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanToken}`,
      },
      body: JSON.stringify({ kind: 'news', snapshot }),
      signal: AbortSignal.timeout(NEWS_PUBLISH_TIMEOUT_MS),
    });

    if (!response.ok) {
      const bodyText = await response.text().catch(() => '');
      return {
        ok: false,
        count,
        edition_date: editionDate,
        error: scrubPublicText(
          `Vercel HTTP ${response.status}: ${bodyText.slice(0, 200)}`,
          secrets,
        ),
      };
    }

    let payload: Record<string, unknown> = {};
    try {
      const json = (await response.json()) as unknown;
      if (json && typeof json === 'object' && !Array.isArray(json)) {
        payload = json as Record<string, unknown>;
      }
    } catch {
      // Optional JSON body — treat OK response as published.
    }

    const numOrUndef = (v: unknown) =>
      typeof v === 'number' && Number.isFinite(v) ? v : undefined;

    return {
      ok: true,
      count: numOrUndef(payload.count) ?? count,
      edition_date:
        typeof payload.edition_date === 'string' && payload.edition_date.trim()
          ? payload.edition_date
          : editionDate,
      added: numOrUndef(payload.added),
      updated: numOrUndef(payload.updated),
      unchanged: numOrUndef(payload.unchanged),
      removed: numOrUndef(payload.removed),
      skipped: typeof payload.skipped === 'boolean' ? payload.skipped : undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'News publish failed';
    return {
      ok: false,
      count,
      edition_date: editionDate,
      error: scrubPublicText(msg, secrets),
    };
  }
}
