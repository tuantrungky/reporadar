import { z } from 'zod';
import { decodeXmlEntities } from '../../../worker/news/fetchers/rss.js';
import type { ManualIngestDeps } from '../../../worker/news/ingest.js';
import {
  NewsDeepAnalysisSchema,
  type NewsDeepAnalysis,
  type runNewsDeepDive,
} from '../../../worker/news/deep-dive.js';
import {
  NewsCommentSchema,
  NewsCommentsDiscussionSchema,
} from '../../../worker/news/comments.js';
import { SafeFetchError } from '../../../worker/news/safe-fetch.js';
import type {
  NewsClusterStatus,
  NewsMediaType,
  NewsRegion,
  NewsSourceKind,
  NewsTrustLevel,
} from '../../../worker/news/types.js';

export interface NewsRouterDeps {
  fetchImpl?: typeof fetch;
  dnsLookup?: (hostname: string) => Promise<string[]>;
  clusterSummarizer?: ManualIngestDeps['clusterSummarizer'];
  deepDiveRunner?: typeof runNewsDeepDive;
}

export type Row = Record<string, unknown>;

export const CLUSTER_STATUS_VALUES = ['published', 'pending', 'hidden'] as const;
export const SOURCE_KIND_VALUES = ['rss', 'hn', 'reddit', 'youtube', 'vn_rss', 'manual'] as const;
export const REGION_VALUES = ['intl', 'vn'] as const;

export const clusterStatusSchema = z.enum(CLUSTER_STATUS_VALUES);
export const sourceKindSchema = z.enum(SOURCE_KIND_VALUES);
export const regionSchema = z.enum(REGION_VALUES);
export const enabledSchema = z.union([z.boolean(), z.number().int().min(0).max(1)]);

export const createSourceSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: sourceKindSchema,
  url: z.string().trim().min(1).max(1000),
  channel_id: z.string().trim().max(120).nullable().optional(),
  weight: z.number().min(0.1).max(5).optional(),
  sort_order: z.number().int().min(0).max(10000).optional(),
  max_items_per_run: z.number().int().min(0).max(100).optional(),
  enabled: enabledSchema.optional(),
  region: regionSchema,
});

export const updateSourceSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  kind: sourceKindSchema.optional(),
  url: z.string().trim().min(1).max(1000).optional(),
  channel_id: z.string().trim().max(120).nullable().optional(),
  weight: z.number().min(0.1).max(5).optional(),
  sort_order: z.number().int().min(0).max(10000).optional(),
  max_items_per_run: z.number().int().min(0).max(100).optional(),
  enabled: enabledSchema.optional(),
  region: regionSchema.optional(),
});

export const reorderSourcesSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
});

export const promoteRawItemsSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(60),
});

export const manualIngestSchema = z.object({
  url: z.string().trim().url().max(2000),
  pastedText: z.string().max(8000).optional(),
  titleHint: z.string().max(300).optional(),
});

export const bulkClusterStatusSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(500),
  status: clusterStatusSchema,
});

export function toBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === '1' || normalized === 'true' || normalized === 'yes';
  }
  return false;
}

export function normalizeEnabled(value: boolean | number | undefined): number {
  if (value === undefined) return 1;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value;
}

export function parseSourceLinks(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function parseDeepAnalysis(raw: unknown): NewsDeepAnalysis | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const checked = NewsDeepAnalysisSchema.safeParse(parsed);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}

export function parseSafeJsonArray<T = string>(raw: unknown): T[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function parseCommentsDiscussion(raw: unknown) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const checked = NewsCommentsDiscussionSchema.safeParse(parsed);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}

export function mapClusterRow(row: Row | undefined) {
  if (!row) return null;
  const deepEngine =
    row.deep_engine === 'strata' || row.deep_engine === 'fallback' ? row.deep_engine : null;
  const rawComments = parseSafeJsonArray<unknown>(row.comments_json);
  const comments = rawComments
    .map((c) => NewsCommentSchema.safeParse(c))
    .filter((r): r is { success: true; data: z.infer<typeof NewsCommentSchema> } => r.success)
    .map((r) => r.data);
  return {
    id: String(row.id),
    region: (row.region === 'vn' ? 'vn' : 'intl') as NewsRegion,
    is_interest: toBoolean(row.is_interest),
    submitted_via: row.submitted_via ? String(row.submitted_via) : null,
    headline_vi: decodeXmlEntities(String(row.headline_vi ?? '')),
    summary_vi: decodeXmlEntities(String(row.summary_vi ?? '')),
    detail_vi: decodeXmlEntities(String(row.detail_vi ?? '')),
    key_points: parseSafeJsonArray<string>(row.key_points_json).map((s) => String(s)),
    opportunities: parseSafeJsonArray<string>(row.opportunities_json).map((s) => String(s)),
    tags: parseSafeJsonArray<string>(row.tags_json).map((s) => String(s)),
    media_images: parseSafeJsonArray<string>(row.media_images_json).map((s) => String(s)),
    media_videos: parseSafeJsonArray<{ url: string; title?: string; platform?: string }>(
      row.media_videos_json,
    ).filter((v) => Boolean(v && typeof v.url === 'string')),
    editorial_profile: row.editorial_profile ? String(row.editorial_profile) : null,
    takeaway_vi: decodeXmlEntities(String(row.takeaway_vi ?? '')),
    category: String(row.category ?? 'AI'),
    trust_level: (row.trust_level ?? 'multi_source') as NewsTrustLevel,
    importance_score: Number(row.importance_score ?? 0),
    vn_gap_estimate: row.vn_gap_estimate == null ? null : Number(row.vn_gap_estimate),
    safety_ok: toBoolean(row.safety_ok),
    is_ai_slop_media: toBoolean(row.is_ai_slop_media),
    primary_media_type: (row.primary_media_type ?? 'article') as NewsMediaType,
    hero_image_url: row.hero_image_url ? String(row.hero_image_url) : null,
    video_embed_url: row.video_embed_url ? String(row.video_embed_url) : null,
    source_links: parseSourceLinks(row.source_links_json),
    deep_analysis: parseDeepAnalysis(row.deep_analysis_json),
    deep_analyzed_at: row.deep_analyzed_at ? String(row.deep_analyzed_at) : null,
    deep_engine: deepEngine,
    comments,
    comments_discussion: parseCommentsDiscussion(row.comments_discussion_json),
    comments_fetched_at: row.comments_fetched_at ? String(row.comments_fetched_at) : null,
    status: (row.status ?? 'pending') as NewsClusterStatus,
    expires_at: String(row.expires_at ?? ''),
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
  };
}

export function mapSourceRow(row: Row | undefined) {
  if (!row) return null;
  const weight = typeof row.weight === 'number' ? row.weight : Number(row.weight ?? 1);
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    kind: (row.kind ?? 'rss') as NewsSourceKind,
    url: String(row.url ?? ''),
    channel_id: row.channel_id ? String(row.channel_id) : null,
    weight: Number.isFinite(weight) ? weight : 1,
    sort_order: Number.isFinite(Number(row.sort_order)) ? Number(row.sort_order) : 100,
    max_items_per_run: Number.isFinite(Number(row.max_items_per_run))
      ? Number(row.max_items_per_run)
      : 10,
    enabled: toBoolean(row.enabled),
    region: (row.region ?? 'intl') as NewsRegion,
    last_fetched_at: row.last_fetched_at ? String(row.last_fetched_at) : null,
    last_error: row.last_error ? String(row.last_error) : null,
    created_at: String(row.created_at ?? ''),
    ...(row.item_count !== undefined ? { item_count: Number(row.item_count ?? 0) } : {}),
  };
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err);
}

export function urlErrorCode(err: unknown): string {
  return err instanceof SafeFetchError ? err.code : 'INVALID_URL';
}
