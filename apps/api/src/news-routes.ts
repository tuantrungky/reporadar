import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  extractYoutubeChannelId,
  fetchNewsSource,
  isYoutubeHandlePageUrl,
  normalizeRedditTopOrHotUrl,
  resolveYoutubeChannelFeedUrl,
  type DispatchFetchOptions,
} from '../../../worker/news/fetchers/index.js';
import { decodeXmlEntities } from '../../../worker/news/fetchers/rss.js';
import { ingestManualNewsLink, type ManualIngestDeps } from '../../../worker/news/ingest.js';
import {
  NewsDeepAnalysisSchema,
  runNewsDeepDive,
  type NewsDeepAnalysis,
} from '../../../worker/news/deep-dive.js';
import {
  buildNewsChatDocument,
  DeepChatRequestSchema,
  runDeepChatWithStrata,
} from '../../../worker/news/chat.js';
import {
  discussCommentsWithStrata,
  fetchTopCommentsForUrl,
  NewsCommentSchema,
  NewsCommentsDiscussionSchema,
} from '../../../worker/news/comments.js';
import {
  buildNewsObsidianNote,
  putObsidianVaultNote,
} from '../../../worker/obsidian/export.js';
import { detectEditorialProfile, normalizeNewsTags } from '../../../worker/news/profiles.js';
import { findRelatedNewsClusters } from '../../../worker/news/related.js';
import { buildCineticNewsBrief } from '../../../worker/video/cinetic-brief.js';
import {
  enrichClusterDraftFromWeb,
  type NewsSyncPipelineOptions,
  type NewsSyncPipelineResult,
} from '../../../worker/news/pipeline.js';
import { assertPublicHttpUrl, SafeFetchError } from '../../../worker/news/safe-fetch.js';
import {
  buildPublicNewsSnapshot,
  publishNewsSnapshotToVercel,
} from '../../../worker/publish/news.js';
import {
  summarizeNewsClusterWithStrata,
  type NewsClusterSummary,
} from '../../../worker/news/summarizer.js';
import {
  estimateRawItemHeatScore,
  type NewsClusterDraft,
} from '../../../worker/news/clustering.js';
import { evaluateAiSlopMedia } from '../../../worker/news/slop-filter.js';
import type {
  NewsClusterStatus,
  NewsMediaType,
  NewsRegion,
  NewsSourceKind,
  NewsSourceRecord,
  NewsTrustLevel,
} from '../../../worker/news/types.js';
import type { AppConfig } from './config.js';
import {
  executeNewsSyncRun,
  getNewsSyncStatus,
  requestNewsSyncStop,
} from './scheduler.js';
import { formatCronScheduleTimes, getEffectiveConfig } from './settings.js';
import { buildSafeFtsQuery } from './knowledge-search.js';

export interface NewsRouterDeps {
  fetchImpl?: typeof fetch;
  dnsLookup?: (hostname: string) => Promise<string[]>;
  clusterSummarizer?: ManualIngestDeps['clusterSummarizer'];
  deepDiveRunner?: typeof runNewsDeepDive;
}

type Row = Record<string, unknown>;

const CLUSTER_STATUS_VALUES = ['published', 'pending', 'hidden'] as const;
const SOURCE_KIND_VALUES = ['rss', 'hn', 'reddit', 'youtube', 'vn_rss', 'manual'] as const;
const REGION_VALUES = ['intl', 'vn'] as const;

const clusterStatusSchema = z.enum(CLUSTER_STATUS_VALUES);
const sourceKindSchema = z.enum(SOURCE_KIND_VALUES);
const regionSchema = z.enum(REGION_VALUES);
const enabledSchema = z.union([z.boolean(), z.number().int().min(0).max(1)]);

const createSourceSchema = z.object({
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

const updateSourceSchema = z.object({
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

const reorderSourcesSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
});

const promoteRawItemsSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(60),
});

const manualIngestSchema = z.object({
  url: z.string().trim().url().max(2000),
  pastedText: z.string().max(8000).optional(),
  titleHint: z.string().max(300).optional(),
});

const bulkClusterStatusSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(500),
  status: clusterStatusSchema,
});

const startBulkTaskSchema = z
  .object({
    kind: z.enum(['resummarize', 'deep_dive']),
    ids: z.array(z.string().min(1)).min(1).max(500).optional(),
    target: z.enum(['youtube', 'reddit', 'weak']).optional(),
    region: z.enum(['intl', 'vn', 'all']).optional(),
    refreshComments: z.boolean().optional(),
    forceRefreshMedia: z.boolean().optional(),
    includeHidden: z.boolean().optional(),
  })
  .refine((d) => Boolean((d.ids && d.ids.length > 0) || d.target), {
    message: 'Cần truyền ids hoặc target ("youtube" | "reddit" | "weak")',
  });

export interface NewsBulkTaskStatus {
  running: boolean;
  kind: 'idle' | 'resummarize' | 'deep_dive';
  currentIndex: number;
  total: number;
  currentClusterId: string;
  currentTitle: string;
  succeeded: number;
  fallbackCount: number;
  failed: number;
  skipped: number;
  cancelled: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  recentLogs: string[];
}

const INITIAL_BULK_TASK_STATUS: NewsBulkTaskStatus = {
  running: false,
  kind: 'idle',
  currentIndex: 0,
  total: 0,
  currentClusterId: '',
  currentTitle: '',
  succeeded: 0,
  fallbackCount: 0,
  failed: 0,
  skipped: 0,
  cancelled: false,
  startedAt: null,
  finishedAt: null,
  lastError: null,
  recentLogs: [],
};

let bulkTaskStatus: NewsBulkTaskStatus = { ...INITIAL_BULK_TASK_STATUS, recentLogs: [] };
let bulkTaskAbortController: AbortController | null = null;

export function getNewsBulkTaskStatus(): NewsBulkTaskStatus {
  return {
    ...bulkTaskStatus,
    recentLogs: [...bulkTaskStatus.recentLogs],
  };
}

export function requestNewsBulkTaskStop(): { ok: boolean; wasRunning: boolean } {
  if (!bulkTaskStatus.running || !bulkTaskAbortController) {
    return { ok: true, wasRunning: false };
  }
  bulkTaskAbortController.abort('user_stop');
  bulkTaskStatus = {
    ...bulkTaskStatus,
    cancelled: true,
    recentLogs: [...bulkTaskStatus.recentLogs, 'Đang gửi yêu cầu dừng tác vụ hàng loạt…'].slice(-15),
  };
  return { ok: true, wasRunning: true };
}

function toBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === '1' || normalized === 'true' || normalized === 'yes';
  }
  return false;
}

function normalizeEnabled(value: boolean | number | undefined): number {
  if (value === undefined) return 1;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value;
}

function parseSourceLinks(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseDeepAnalysis(raw: unknown): NewsDeepAnalysis | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const checked = NewsDeepAnalysisSchema.safeParse(parsed);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}

function parseSafeJsonArray<T = string>(raw: unknown): T[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function parseCommentsDiscussion(raw: unknown) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const checked = NewsCommentsDiscussionSchema.safeParse(parsed);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}

function mapClusterRow(row: Row | undefined) {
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

function mapSourceRow(row: Row | undefined) {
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

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err);
}

function urlErrorCode(err: unknown): string {
  return err instanceof SafeFetchError ? err.code : 'INVALID_URL';
}

export function createNewsRouter(
  db: Database.Database,
  config: AppConfig,
  deps: NewsRouterDeps = {},
): Hono {
  const router = new Hono();

  router.get('/status', (c) => {
    return c.json(getNewsSyncStatus());
  });

  router.get('/runs', (c) => {
    try {
      const limit = Math.max(1, Math.min(100, Number(c.req.query('limit') ?? 25) || 25));
      const rows = db
        .prepare(
          `SELECT * FROM news_sync_runs ORDER BY started_at DESC LIMIT ?`,
        )
        .all(limit) as Array<Record<string, unknown>>;
      const items = rows.map((row) => ({
        id: String(row.id),
        trigger: String(row.trigger ?? 'manual'),
        status: String(row.status ?? 'ok'),
        sources_scanned: Number(row.sources_scanned ?? 0),
        sources_failed: Number(row.sources_failed ?? 0),
        items_ingested: Number(row.items_ingested ?? 0),
        items_skipped_old: Number(row.items_skipped_old ?? 0),
        clusters_created: Number(row.clusters_created ?? 0),
        published_count: Number(row.published_count ?? 0),
        pending_count: Number(row.pending_count ?? 0),
        hidden_count: Number(row.hidden_count ?? 0),
        logs: parseSafeJsonArray<string>(row.logs_json).map(String),
        notes: String(row.notes ?? ''),
        started_at: String(row.started_at ?? ''),
        finished_at: row.finished_at ? String(row.finished_at) : null,
      }));
      return c.json({ items });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err), items: [] }, 500);
    }
  });

  router.post('/clusters/bulk-status', async (c) => {
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body', code: 'INVALID_BODY' }, 400);
    }

    const parsed = bulkClusterStatusSchema.safeParse(payload);
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          error:
            parsed.error.issues.map((issue) => issue.message).join(', ') ||
            'Invalid bulk status payload',
          code: 'INVALID_BODY',
        },
        400,
      );
    }

    try {
      const uniqueIds = Array.from(new Set(parsed.data.ids));
      const placeholders = uniqueIds.map(() => '?').join(', ');
      const now = new Date().toISOString();
      const updated = db.transaction(() => {
        const res = db
          .prepare(
            `UPDATE news_clusters SET status = ?, updated_at = ? WHERE id IN (${placeholders})`,
          )
          .run(parsed.data.status, now, ...uniqueIds);
        return res.changes;
      })();

      return c.json({ ok: true, updated });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.get('/clusters', (c) => {
    try {
      const statusParam = c.req.query('status') ?? 'all';
      const mediaParam = c.req.query('media') ?? 'all';
      const trustParam = c.req.query('trust') ?? 'all';
      const regionParam = c.req.query('region') ?? 'all';
      const interestOnly = c.req.query('interest') === 'true';
      const sourceIdParam = (c.req.query('source_id') ?? '').trim();
      const sourceKindParam = (c.req.query('kind') ?? '').trim();
      const tagParam = (c.req.query('tag') ?? '').trim().toLowerCase().replace(/^#+/, '');
      const q = (c.req.query('q') ?? '').trim();
      const sortParam = c.req.query('sort') ?? 'recent';
      const includeExpired = c.req.query('include_expired') === 'true';

      const status = (CLUSTER_STATUS_VALUES as readonly string[]).includes(statusParam)
        ? (statusParam as NewsClusterStatus)
        : null;
      const media = mediaParam === 'article' || mediaParam === 'video' ? mediaParam : null;
      const trust = (['official', 'multi_source', 'rumor'] as const).includes(
        trustParam as NewsTrustLevel,
      )
        ? (trustParam as NewsTrustLevel)
        : null;
      const region = regionParam === 'intl' || regionParam === 'vn' ? regionParam : null;

      const now = new Date().toISOString();

      const countWhere: string[] = [];
      const countParams: unknown[] = [];
      if (!includeExpired) {
        countWhere.push('(expires_at IS NULL OR expires_at >= ?)');
        countParams.push(now);
      }
      if (region) {
        countWhere.push('COALESCE(region, \'intl\') = ?');
        countParams.push(region);
      }
      if (interestOnly) {
        countWhere.push("COALESCE(is_interest, 0) = 1");
      } else {
        countWhere.push("COALESCE(is_interest, 0) = 0 AND COALESCE(submitted_via, '') != 'telegram'");
      }
      const countSql = `SELECT status, COUNT(*) AS count FROM news_clusters${
        countWhere.length > 0 ? ` WHERE ${countWhere.join(' AND ')}` : ''
      } GROUP BY status`;
      const countRows = db.prepare(countSql).all(...countParams) as Array<{
        status: string | null;
        count: number;
      }>;
      const counts = { published: 0, pending: 0, hidden: 0, archived: 0 };
      for (const row of countRows) {
        if (row.status === 'published') counts.published += Number(row.count ?? 0);
        else if (row.status === 'pending') counts.pending += Number(row.count ?? 0);
        else if (row.status === 'hidden') counts.hidden += Number(row.count ?? 0);
      }

      const archivedCountWhere: string[] = ['archived_at IS NOT NULL'];
      const archivedCountParams: unknown[] = [];
      if (region) {
        archivedCountWhere.push("COALESCE(region, 'intl') = ?");
        archivedCountParams.push(region);
      }
      if (interestOnly) {
        archivedCountWhere.push('COALESCE(is_interest, 0) = 1');
      } else {
        archivedCountWhere.push("COALESCE(is_interest, 0) = 0 AND COALESCE(submitted_via, '') != 'telegram'");
      }
      const archivedRow = db
        .prepare(`SELECT COUNT(*) AS count FROM news_clusters WHERE ${archivedCountWhere.join(' AND ')}`)
        .get(...archivedCountParams) as { count: number } | undefined;
      counts.archived = Number(archivedRow?.count ?? 0);

      const isArchivedTab = statusParam === 'archived';
      const where: string[] = [];
      const params: unknown[] = [];
      if (isArchivedTab) {
        where.push('archived_at IS NOT NULL');
      } else if (!includeExpired) {
        where.push('(expires_at IS NULL OR expires_at >= ?)');
        params.push(now);
      }
      if (region) {
        where.push('COALESCE(region, \'intl\') = ?');
        params.push(region);
      }
      if (interestOnly) {
        where.push('COALESCE(is_interest, 0) = 1');
      } else {
        where.push("COALESCE(is_interest, 0) = 0 AND COALESCE(submitted_via, '') != 'telegram'");
      }
      if (status && !isArchivedTab) {
        where.push('status = ?');
        params.push(status);
      }
      if (media) {
        where.push('primary_media_type = ?');
        params.push(media);
      }
      if (trust) {
        where.push('trust_level = ?');
        params.push(trust);
      }
      if (sourceIdParam && sourceIdParam !== 'all') {
        where.push('source_links_json LIKE ?');
        params.push(`%"source_id":"${sourceIdParam.replace(/[%_\\"]/g, '')}"%`);
      }
      if (sourceKindParam && sourceKindParam !== 'all') {
        where.push('source_links_json LIKE ?');
        params.push(`%"kind":"${sourceKindParam.replace(/[%_\\"]/g, '')}"%`);
      }
      if (tagParam) {
        where.push("LOWER(COALESCE(tags_json, '')) LIKE ?");
        params.push(`%"${tagParam.replace(/[%_\\"]/g, '')}"%`);
      }
      if (q) {
        const ftsQ = buildSafeFtsQuery(q);
        if (ftsQ) {
          where.push('id IN (SELECT cluster_id FROM news_clusters_fts WHERE news_clusters_fts MATCH ?)');
          params.push(ftsQ);
        } else {
          where.push(
            "(LOWER(COALESCE(headline_vi, '')) LIKE ? OR LOWER(COALESCE(summary_vi, '')) LIKE ? OR LOWER(COALESCE(takeaway_vi, '')) LIKE ?)",
          );
          const like = `%${q.toLowerCase()}%`;
          params.push(like, like, like);
        }
      }

      const orderBy =
        sortParam === 'vn_gap'
          ? 'COALESCE(vn_gap_estimate, 0) DESC, importance_score DESC, updated_at DESC'
          : sortParam === 'importance'
            ? 'importance_score DESC, updated_at DESC'
            : 'updated_at DESC, created_at DESC';

      const sql = `SELECT * FROM news_clusters${
        where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''
      } ORDER BY ${orderBy}`;
      const rows = db.prepare(sql).all(...params) as Row[];
      const items = rows.map((row) => mapClusterRow(row));

      return c.json({ items, counts });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.post('/clusters/backfill-metadata', (c) => {
    try {
      const clusters = db
        .prepare('SELECT id, region, source_links_json, updated_at FROM news_clusters')
        .all() as Array<{
        id: string;
        region: string | null;
        source_links_json: string | null;
        updated_at: string;
      }>;

      const sourceRows = db
        .prepare('SELECT id, name, kind, region FROM news_sources')
        .all() as Array<{
        id: string;
        name: string;
        kind: NewsSourceKind;
        region: NewsRegion;
      }>;
      const sourceById = new Map(sourceRows.map((s) => [s.id, s]));

      const itemRows = db
        .prepare(
          `SELECT cluster_id, source_id, url, canonical_url, author, region
             FROM news_items
            WHERE cluster_id IS NOT NULL`,
        )
        .all() as Array<{
        cluster_id: string;
        source_id: string;
        url: string;
        canonical_url: string;
        author: string | null;
        region: NewsRegion;
      }>;
      const itemsByCluster = new Map<string, typeof itemRows>();
      for (const row of itemRows) {
        const list = itemsByCluster.get(row.cluster_id) ?? [];
        list.push(row);
        itemsByCluster.set(row.cluster_id, list);
      }

      const updateStmt = db.prepare(
        'UPDATE news_clusters SET region = ?, source_links_json = ?, updated_at = ? WHERE id = ?',
      );
      const nowIso = new Date().toISOString();
      let updated = 0;

      db.transaction(() => {
        for (const clu of clusters) {
          const linked = itemsByCluster.get(clu.id) ?? [];
          const links = parseSourceLinks(clu.source_links_json);
          let nextLinksChanged = false;

          const enrichedLinks = links.map((rawEntry) => {
            if (!rawEntry || typeof rawEntry !== 'object') return rawEntry;
            const entry = { ...(rawEntry as Record<string, unknown>) };
            const srcId = typeof entry.source_id === 'string' ? entry.source_id : '';
            const srcMeta = srcId ? sourceById.get(srcId) : undefined;
            const linkUrl = typeof entry.url === 'string' ? entry.url.trim().replace(/\/+$/, '') : '';
            const matchedItem = linked.find((it) => {
              const u1 = it.url.trim().replace(/\/+$/, '');
              const u2 = it.canonical_url.trim().replace(/\/+$/, '');
              return (linkUrl && (u1 === linkUrl || u2 === linkUrl)) || (srcId && it.source_id === srcId);
            });

            if (srcMeta && entry.source_name !== srcMeta.name) {
              entry.source_name = srcMeta.name;
              nextLinksChanged = true;
            }
            if (srcMeta && !entry.kind) {
              entry.kind = srcMeta.kind;
              nextLinksChanged = true;
            }
            const resolvedRegion = srcMeta?.region ?? matchedItem?.region;
            if (resolvedRegion && entry.region !== resolvedRegion) {
              entry.region = resolvedRegion;
              nextLinksChanged = true;
            }
            if (!entry.author && matchedItem?.author) {
              entry.author = matchedItem.author;
              nextLinksChanged = true;
            }
            return entry;
          });

          const inferredRegion: NewsRegion =
            clu.id.startsWith('clu-vn-') ||
            (linked.length > 0 && linked.every((it) => it.region === 'vn')) ||
            (enrichedLinks.length > 0 &&
              enrichedLinks.every(
                (l) => l && typeof l === 'object' && (l as Record<string, unknown>).region === 'vn',
              ))
              ? 'vn'
              : 'intl';
          const prevRegion = clu.region === 'vn' ? 'vn' : 'intl';
          const regionChanged = prevRegion !== inferredRegion;

          if (nextLinksChanged || regionChanged) {
            updateStmt.run(
              inferredRegion,
              JSON.stringify(enrichedLinks),
              nowIso,
              clu.id,
            );
            updated += 1;
          }
        }
      })();

      return c.json({ ok: true, scanned: clusters.length, updated });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  const resolveClusterIdsForTarget = (
    target: 'youtube' | 'reddit' | 'weak',
    opts: { region?: 'intl' | 'vn' | 'all'; includeHidden?: boolean } = {},
  ): string[] => {
    const nowIso = new Date().toISOString();
    const where: string[] = ['(nc.expires_at IS NULL OR nc.expires_at >= ?)'];
    const params: unknown[] = [nowIso];

    if (!opts.includeHidden) {
      where.push("nc.status != 'hidden'");
    }
    if (opts.region === 'intl' || opts.region === 'vn') {
      where.push("COALESCE(nc.region, 'intl') = ?");
      params.push(opts.region);
    }

    if (target === 'youtube') {
      where.push(`(
        nc.primary_media_type = 'video'
        OR LOWER(COALESCE(nc.video_embed_url, '')) LIKE '%youtube%'
        OR LOWER(COALESCE(nc.source_links_json, '')) LIKE '%youtube.com%'
        OR LOWER(COALESCE(nc.source_links_json, '')) LIKE '%youtu.be%'
        OR EXISTS (
          SELECT 1 FROM news_items ni
          LEFT JOIN news_sources ns ON ns.id = ni.source_id
          WHERE ni.cluster_id = nc.id
            AND (ns.kind = 'youtube' OR LOWER(ni.url) LIKE '%youtube.com%' OR LOWER(ni.url) LIKE '%youtu.be%')
        )
      )`);
    } else if (target === 'reddit') {
      where.push(`(
        LOWER(COALESCE(nc.source_links_json, '')) LIKE '%reddit.com%'
        OR LOWER(COALESCE(nc.source_links_json, '')) LIKE '%redd.it%'
        OR EXISTS (
          SELECT 1 FROM news_items ni
          LEFT JOIN news_sources ns ON ns.id = ni.source_id
          WHERE ni.cluster_id = nc.id
            AND (ns.kind = 'reddit' OR LOWER(ni.url) LIKE '%reddit.com%' OR LOWER(ni.url) LIKE '%redd.it%')
        )
      )`);
    } else {
      // target === 'weak': missing key_points on intl OR too short OR plain-text dump without Markdown structure on long articles
      where.push(`(
        (
          COALESCE(nc.region, 'intl') = 'intl'
          AND (
            TRIM(COALESCE(nc.key_points_json, '')) IN ('', '[]')
            OR LENGTH(TRIM(COALESCE(nc.detail_vi, ''))) < 600
          )
        )
        OR (
          COALESCE(nc.region, 'intl') = 'vn'
          AND (
            LENGTH(TRIM(COALESCE(nc.detail_vi, ''))) < 300
            OR (
              LENGTH(TRIM(COALESCE(nc.detail_vi, ''))) < 1400
              AND (
                COALESCE(nc.detail_vi, '') LIKE '%## %' || char(10) || char(10) || '## %'
                OR LOWER(COALESCE(nc.detail_vi, '')) LIKE '%nổi bật trang chủ%'
              )
            )
          )
        )
        OR (
          LENGTH(TRIM(COALESCE(nc.detail_vi, ''))) >= 1200
          AND COALESCE(nc.detail_vi, '') NOT LIKE '%### %'
          AND COALESCE(nc.detail_vi, '') NOT LIKE '%## %'
          AND COALESCE(nc.detail_vi, '') NOT LIKE '%| --- |%'
          AND COALESCE(nc.detail_vi, '') NOT LIKE '%](http%'
        )
      )`);
    }

    const rows = db
      .prepare(
        `SELECT nc.id FROM news_clusters nc WHERE ${where.join(' AND ')} ORDER BY nc.created_at DESC LIMIT 500`,
      )
      .all(...params) as Array<{ id: string }>;
    return rows.map((r) => String(r.id));
  };

  const executeClusterCommentsFetch = async (id: string) => {
    const row = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(id) as Row | undefined;
    if (!row) return { notFound: true as const };

    const links = parseSourceLinks(row.source_links_json) as Array<{ url?: string; kind?: string }>;
    const rawItemRows = db
      .prepare('SELECT url, canonical_url FROM news_items WHERE cluster_id = ?')
      .all(id) as Array<{ url?: string | null; canonical_url?: string | null }>;
    const allUrls = [
      ...links.map((l) => String(l.url ?? '')),
      ...rawItemRows.map((r) => String(r.url ?? '')),
      ...rawItemRows.map((r) => String(r.canonical_url ?? '')),
    ];
    const seenUrls = new Set<string>();
    const candidateUrls = allUrls.filter((u) => {
      const clean = u.trim();
      if (!clean || seenUrls.has(clean)) return false;
      if (!/reddit\.com|redd\.it|youtube\.com|youtu\.be/i.test(clean)) return false;
      seenUrls.add(clean);
      return true;
    });

    if (candidateUrls.length === 0) {
      return {
        notFound: false as const,
        platform: null as 'reddit' | 'youtube' | null,
        comments: [] as Array<z.infer<typeof NewsCommentSchema>>,
        comments_discussion: null,
        comments_fetched_at: null as string | null,
        note: 'Bài viết này không có liên kết Reddit hoặc YouTube.',
      };
    }

    const effective = getEffectiveConfig(db, config);
    let fetched = {
      platform: null as 'reddit' | 'youtube' | null,
      comments: [] as Array<z.infer<typeof NewsCommentSchema>>,
      note: undefined as string | undefined,
    };
    for (const targetUrl of candidateUrls) {
      const res = await fetchTopCommentsForUrl(targetUrl, {
        fetchImpl: deps.fetchImpl,
        dnsLookup: deps.dnsLookup,
        youtubeApiKey: effective.youtubeApiKey || undefined,
        rsshubBaseUrl: effective.rsshubBaseUrl || undefined,
        limit: 5,
      });
      if (res.platform) {
        fetched = { platform: res.platform, comments: res.comments, note: res.note };
        if (res.comments.length > 0) break;
      }
    }

    let discussion = null;
    if (fetched.comments.length > 0) {
      discussion = await discussCommentsWithStrata(
        {
          headline: String(row.headline_vi ?? ''),
          summary: String(row.summary_vi ?? ''),
          comments: fetched.comments,
        },
        {
          baseUrl: effective.strataBaseUrl,
          model: effective.strataModel,
          maxTokens: Math.min(effective.strataMaxTokens, 6144),
          readTimeoutMs: effective.strataReadTimeoutMs,
          fetchImpl: deps.fetchImpl,
        },
      );
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE news_clusters
       SET comments_json = ?,
           comments_discussion_json = ?,
           comments_fetched_at = ?,
           updated_at = updated_at
       WHERE id = ?`,
    ).run(
      JSON.stringify(fetched.comments),
      discussion ? JSON.stringify(discussion) : null,
      nowIso,
      id,
    );

    return {
      notFound: false as const,
      platform: fetched.platform,
      comments: fetched.comments,
      comments_discussion: discussion,
      comments_fetched_at: nowIso,
      note: fetched.note,
    };
  };

  const executeClusterResummarize = async (
    id: string,
    signal?: AbortSignal,
    opts?: { forceRefreshMedia?: boolean; refreshComments?: boolean },
  ) => {
    const clusterRow = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(id) as
      | Row
      | undefined;
    if (!clusterRow) {
      return { notFound: true as const };
    }

    const itemRows = db
      .prepare(
        `SELECT ni.*, COALESCE(ns.name, ni.source_id) AS source_name,
                COALESCE(ns.kind, 'rss') AS source_kind,
                COALESCE(ns.weight, 1.0) AS source_weight
           FROM news_items ni
           LEFT JOIN news_sources ns ON ns.id = ni.source_id
          WHERE ni.cluster_id = ?
          ORDER BY ni.engagement_score DESC, ni.published_at DESC`,
      )
      .all(id) as Row[];

    const existingLinks = parseSourceLinks(clusterRow.source_links_json)
      .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'));

    const sourceRows = db
      .prepare('SELECT id, name, kind, region FROM news_sources')
      .all() as Array<{ id: string; name: string; kind: NewsSourceKind; region: NewsRegion }>;
    const sourceById = new Map(sourceRows.map((s) => [s.id, s]));

    const enrichedLinks = existingLinks.map((entry) => {
      const srcId = String(entry.source_id ?? '');
      const srcMeta = sourceById.get(srcId);
      const linkUrl = String(entry.url ?? '').trim().replace(/\/+$/, '');
      const matched = itemRows.find((it) => {
        const u1 = String(it.url ?? '').trim().replace(/\/+$/, '');
        const u2 = String(it.canonical_url ?? '').trim().replace(/\/+$/, '');
        return (linkUrl && (u1 === linkUrl || u2 === linkUrl)) || (srcId && String(it.source_id) === srcId);
      });
      return {
        title: String(entry.title ?? matched?.title ?? srcMeta?.name ?? 'Nguồn'),
        url: String(entry.url ?? matched?.url ?? ''),
        source_id: srcId,
        kind: String(entry.kind ?? srcMeta?.kind ?? matched?.source_kind ?? 'rss') as NewsSourceKind,
        ...(srcMeta?.name || matched?.source_name
          ? { source_name: String(srcMeta?.name ?? matched?.source_name) }
          : {}),
        region: (srcMeta?.region ?? matched?.region ?? (clusterRow.region === 'vn' ? 'vn' : 'intl')) as NewsRegion,
        ...(entry.author || matched?.author
          ? { author: String(entry.author ?? matched?.author) }
          : {}),
      };
    });

    const region: NewsRegion =
      clusterRow.region === 'vn' ||
      id.startsWith('clu-vn-') ||
      (itemRows.length > 0 && itemRows.every((r) => r.region === 'vn'))
        ? 'vn'
        : 'intl';

    const draftItems =
      itemRows.length > 0
        ? itemRows.map((r) => ({
            id: String(r.id),
            source_id: String(r.source_id),
            source_name: String(r.source_name ?? r.source_id),
            source_kind: String(r.source_kind ?? 'rss') as NewsSourceKind,
            source_weight: Number(r.source_weight ?? 1),
            external_id: r.external_id ? String(r.external_id) : null,
            url: String(r.url),
            canonical_url: String(r.canonical_url || r.url),
            title: String(r.title),
            summary_raw: String(r.summary_raw ?? ''),
            author: r.author ? String(r.author) : null,
            media_type: (r.media_type ?? 'article') as NewsMediaType,
            thumbnail_url: r.thumbnail_url ? String(r.thumbnail_url) : null,
            embed_url: r.embed_url ? String(r.embed_url) : null,
            engagement_score: Number(r.engagement_score ?? 0),
            region: (r.region === 'vn' ? 'vn' : 'intl') as NewsRegion,
            published_at: r.published_at ? String(r.published_at) : null,
          }))
        : enrichedLinks.map((link, idx) => ({
            source_id: link.source_id || `src-${idx}`,
            source_name: link.source_name,
            source_kind: link.kind,
            source_weight: 1,
            external_id: null,
            url: link.url,
            canonical_url: link.url,
            title: link.title || String(clusterRow.headline_vi ?? ''),
            summary_raw: String(clusterRow.summary_vi ?? ''),
            author: link.author ?? null,
            media_type: (clusterRow.primary_media_type ?? 'article') as NewsMediaType,
            thumbnail_url: null,
            embed_url: null,
            engagement_score: Number(clusterRow.importance_score ?? 0),
            region,
            published_at: null,
          }));

    const primaryTitle = String(draftItems[0]?.title ?? clusterRow.headline_vi ?? 'Cập nhật AI');
    const draft: NewsClusterDraft = {
      id,
      region,
      primary_title: primaryTitle,
      primary_media_type: (clusterRow.primary_media_type ?? 'article') as NewsMediaType,
      hero_image_url: clusterRow.hero_image_url ? String(clusterRow.hero_image_url) : null,
      video_embed_url: clusterRow.video_embed_url ? String(clusterRow.video_embed_url) : null,
      items: draftItems,
      vn_matches: [],
      vn_match_count: 0,
      intl_heat_score: Number(clusterRow.importance_score ?? 50),
      vn_gap_estimate: clusterRow.vn_gap_estimate == null ? 0 : Number(clusterRow.vn_gap_estimate),
      trust_level: (clusterRow.trust_level ?? 'multi_source') as NewsTrustLevel,
      is_ai_slop_media: toBoolean(clusterRow.is_ai_slop_media),
      has_manual_item: itemRows.some((r) => Number(r.is_manual ?? 0) === 1),
      source_links: enrichedLinks,
    };

    const effective = getEffectiveConfig(db, config);
    const shouldForceRefresh = Boolean(opts?.forceRefreshMedia);
    let youtubeTranscriptFound = false;
    if (!deps.clusterSummarizer || deps.fetchImpl || shouldForceRefresh) {
      const enrichRes = await enrichClusterDraftFromWeb(db, draft, {
        fetchImpl: deps.fetchImpl,
        dnsLookup: deps.dnsLookup,
        signal,
        forceRefreshMedia: shouldForceRefresh,
      }).catch(() => null);
      youtubeTranscriptFound = Boolean(enrichRes?.youtubeTranscriptFound);
    }
    const summarizer = deps.clusterSummarizer ?? summarizeNewsClusterWithStrata;
    const sumRes = await summarizer(draft, {
      baseUrl: effective.strataBaseUrl,
      model: effective.strataModel,
      readTimeoutMs: effective.strataReadTimeoutMs,
      maxTokens: effective.strataMaxTokens,
      signal,
    });
    if (signal?.aborted) {
      return { notFound: false as const, cancelled: true as const };
    }
    const summary: NewsClusterSummary = sumRes.summary;
    const nowIso = new Date().toISOString();

    db.prepare(
      `UPDATE news_clusters
       SET region = ?,
           headline_vi = ?,
           summary_vi = ?,
           detail_vi = ?,
           takeaway_vi = ?,
           category = ?,
           trust_level = ?,
           importance_score = ?,
           safety_ok = ?,
           primary_media_type = ?,
           hero_image_url = COALESCE(?, hero_image_url),
           video_embed_url = COALESCE(?, video_embed_url),
           source_links_json = ?,
           key_points_json = COALESCE(?, key_points_json),
           opportunities_json = COALESCE(?, opportunities_json),
           tags_json = COALESCE(?, tags_json),
           media_images_json = COALESCE(?, media_images_json),
           media_videos_json = COALESCE(?, media_videos_json),
           editorial_profile = COALESCE(?, editorial_profile),
           updated_at = ?
       WHERE id = ?`,
    ).run(
      region,
      summary.headline_vi,
      summary.summary_vi,
      region === 'vn' ? summary.detail_vi : summary.detail_vi || summary.summary_vi,
      summary.takeaway_vi,
      summary.category,
      summary.trust_level,
      summary.importance_score,
      summary.safety_ok ? 1 : 0,
      draft.primary_media_type,
      draft.hero_image_url,
      draft.video_embed_url,
      JSON.stringify(enrichedLinks),
      summary.diem_chinh?.length ? JSON.stringify(summary.diem_chinh) : null,
      summary.co_hoi_vi?.length ? JSON.stringify(summary.co_hoi_vi) : null,
      summary.tags?.length ? JSON.stringify(summary.tags) : null,
      draft.media_images?.length ? JSON.stringify(draft.media_images) : null,
      draft.media_videos?.length ? JSON.stringify(draft.media_videos) : null,
      detectEditorialProfile(draft),
      nowIso,
      id,
    );

    let commentsCount: number | undefined;
    if (opts?.refreshComments && !signal?.aborted) {
      const commRes = await executeClusterCommentsFetch(id).catch(() => null);
      if (commRes && !commRes.notFound) {
        commentsCount = commRes.comments.length;
      }
    }

    const updatedRow = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(id) as Row | undefined;
    return {
      notFound: false as const,
      cancelled: false as const,
      usedFallback: sumRes.usedFallback,
      error: sumRes.error,
      youtubeTranscriptFound,
      commentsCount,
      item: mapClusterRow(updatedRow),
    };
  };

  const executeClusterDeepDive = async (id: string) => {
    const clusterRow = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(id) as
      | Row
      | undefined;
    if (!clusterRow) {
      return { notFound: true as const };
    }

    const itemRows = db
      .prepare(
        `SELECT title, url, summary_raw, media_type, source_id, published_at
         FROM news_items
         WHERE cluster_id = ?
         ORDER BY engagement_score DESC, published_at DESC`,
      )
      .all(id) as Array<{
      title: string;
      url: string;
      summary_raw: string;
      media_type: string;
      source_id: string;
      published_at: string | null;
    }>;

    const sourceLinks = parseSourceLinks(clusterRow.source_links_json)
      .filter((entry): entry is Record<string, unknown> =>
        Boolean(entry && typeof entry === 'object'),
      )
      .map((entry) => ({
        title: String(entry.title ?? ''),
        url: String(entry.url ?? ''),
        source_id: entry.source_id ? String(entry.source_id) : undefined,
        kind: entry.kind ? String(entry.kind) : undefined,
      }))
      .filter((entry) => entry.url.length > 0);

    const effective = getEffectiveConfig(db, config);
    const runner = deps.deepDiveRunner ?? runNewsDeepDive;
    const fetchOptions: DispatchFetchOptions = {};
    if (deps.fetchImpl) fetchOptions.fetchImpl = deps.fetchImpl;
    if (deps.dnsLookup) fetchOptions.dnsLookup = deps.dnsLookup;

    const deepAnalysis = await runner(
      {
        cluster: {
          id,
          headline_vi: String(clusterRow.headline_vi ?? ''),
          summary_vi: String(clusterRow.summary_vi ?? ''),
          detail_vi: String(clusterRow.detail_vi ?? ''),
          takeaway_vi: String(clusterRow.takeaway_vi ?? ''),
          category: String(clusterRow.category ?? 'AI'),
          trust_level: (clusterRow.trust_level ?? 'multi_source') as NewsTrustLevel,
          importance_score: Number(clusterRow.importance_score ?? 0),
          vn_gap_estimate:
            clusterRow.vn_gap_estimate == null ? null : Number(clusterRow.vn_gap_estimate),
          primary_media_type: String(clusterRow.primary_media_type ?? 'article'),
          source_links: sourceLinks,
        },
        items: itemRows,
        readerProfile: effective.readerProfile ?? '',
      },
      {
        baseUrl: effective.strataBaseUrl,
        model: effective.strataModel,
        maxTokens: effective.strataMaxTokens,
        readTimeoutMs: effective.strataReadTimeoutMs,
        fetchImpl: deps.fetchImpl,
        fetchOptions,
      },
    );

    db.prepare(
      `UPDATE news_clusters
       SET deep_analysis_json = ?, deep_analyzed_at = ?, deep_engine = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      JSON.stringify(deepAnalysis),
      deepAnalysis.analyzed_at,
      deepAnalysis.engine,
      deepAnalysis.analyzed_at,
      id,
    );

    return {
      notFound: false as const,
      deepAnalysis,
    };
  };

  router.get('/bulk-task/status', (c) => {
    return c.json(getNewsBulkTaskStatus());
  });

  router.get('/bulk-task/targets', (c) => {
    const regionParam = c.req.query('region');
    const region =
      regionParam === 'intl' || regionParam === 'vn' ? regionParam : 'all';
    const includeHidden = c.req.query('include_hidden') === 'true';
    const youtube = resolveClusterIdsForTarget('youtube', { region, includeHidden });
    const reddit = resolveClusterIdsForTarget('reddit', { region, includeHidden });
    const weak = resolveClusterIdsForTarget('weak', { region, includeHidden });
    return c.json({
      youtubeCount: youtube.length,
      redditCount: reddit.length,
      weakCount: weak.length,
    });
  });

  router.post('/bulk-task/stop', (c) => {
    return c.json(requestNewsBulkTaskStop());
  });

  router.post('/bulk-task/start', async (c) => {
    if (bulkTaskStatus.running) {
      return c.json(
        {
          ok: false,
          error: 'Đang có tác vụ hàng loạt khác đang chạy trên server. Vui lòng đợi hoặc bấm Dừng ngay.',
          status: getNewsBulkTaskStatus(),
        },
        409,
      );
    }

    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body', code: 'INVALID_BODY' }, 400);
    }

    const parsed = startBulkTaskSchema.safeParse(payload);
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          error:
            parsed.error.issues.map((i) => i.message).join(', ') || 'Invalid bulk task payload',
          code: 'INVALID_BODY',
        },
        400,
      );
    }

    const target = parsed.data.target;
    const rawIds =
      parsed.data.ids && parsed.data.ids.length > 0
        ? parsed.data.ids
        : target
          ? resolveClusterIdsForTarget(target, {
              region: parsed.data.region ?? 'all',
              includeHidden: parsed.data.includeHidden ?? false,
            })
          : [];
    const uniqueIds = Array.from(new Set(rawIds));
    if (uniqueIds.length === 0) {
      return c.json({
        ok: true,
        empty: true,
        status: getNewsBulkTaskStatus(),
        message:
          target === 'youtube'
            ? 'Không tìm thấy tin YouTube nào cần chạy lại.'
            : target === 'reddit'
              ? 'Không tìm thấy tin Reddit nào cần chạy lại.'
              : target === 'weak'
                ? 'Không tìm thấy tin yếu hoặc thiếu cấu trúc nào cần làm lại.'
                : 'Không có bài nào được chọn.',
      });
    }

    const kind = parsed.data.kind;
    const forceRefreshMedia =
      parsed.data.forceRefreshMedia ??
      (target === 'youtube' || target === 'reddit' || target === 'weak');
    const refreshComments =
      parsed.data.refreshComments ?? (target === 'reddit' || target === 'youtube');
    const targetLabel =
      target === 'youtube'
        ? 'YouTube (transcript + tóm tắt)'
        : target === 'reddit'
          ? 'Reddit (nội dung + ảnh + comment)'
          : target === 'weak'
            ? 'Làm lại tin yếu (HTML→Markdown + tóm tắt AI)'
            : kind === 'resummarize'
              ? 'Tóm tắt lại AI'
              : 'Tìm hiểu sâu';

    const ac = new AbortController();
    bulkTaskAbortController = ac;
    const startedAt = new Date().toISOString();
    bulkTaskStatus = {
      ...INITIAL_BULK_TASK_STATUS,
      running: true,
      kind,
      total: uniqueIds.length,
      startedAt,
      recentLogs: [
        `Bắt đầu ${targetLabel} ${uniqueIds.length} bài (tuần tự FIFO trên server).`,
      ],
    };

    const pushBulkLog = (line: string) => {
      bulkTaskStatus = {
        ...bulkTaskStatus,
        recentLogs: [...bulkTaskStatus.recentLogs, line].slice(-15),
      };
    };

    void (async () => {
      try {
        for (let i = 0; i < uniqueIds.length; i += 1) {
          if (ac.signal.aborted) break;
          const clusterId = uniqueIds[i]!;
          let headline = clusterId;
          try {
            const titleRow = db
              .prepare('SELECT headline_vi FROM news_clusters WHERE id = ?')
              .get(clusterId) as { headline_vi?: string } | undefined;
            if (titleRow?.headline_vi) headline = decodeXmlEntities(titleRow.headline_vi);
          } catch {
            // DB may have closed during tests
            break;
          }

          bulkTaskStatus = {
            ...bulkTaskStatus,
            currentIndex: i + 1,
            currentClusterId: clusterId,
            currentTitle: headline,
          };

          try {
            if (kind === 'resummarize') {
              const res = await executeClusterResummarize(clusterId, ac.signal, {
                forceRefreshMedia,
                refreshComments,
              });
              if (res.notFound) {
                bulkTaskStatus = { ...bulkTaskStatus, skipped: bulkTaskStatus.skipped + 1 };
              } else if (res.cancelled || ac.signal.aborted) {
                break;
              } else {
                const extras: string[] = [];
                if (res.youtubeTranscriptFound) extras.push('transcript');
                if (typeof res.commentsCount === 'number') extras.push(`${res.commentsCount} cmt`);
                const suffix = extras.length > 0 ? ` [${extras.join(', ')}]` : '';
                if (res.usedFallback) {
                  bulkTaskStatus = {
                    ...bulkTaskStatus,
                    fallbackCount: bulkTaskStatus.fallbackCount + 1,
                    lastError: res.error ?? null,
                  };
                  pushBulkLog(`Dự phòng (${i + 1}/${uniqueIds.length})${suffix}: ${headline.slice(0, 52)}`);
                } else {
                  bulkTaskStatus = { ...bulkTaskStatus, succeeded: bulkTaskStatus.succeeded + 1 };
                  pushBulkLog(`Xong (${i + 1}/${uniqueIds.length})${suffix}: ${headline.slice(0, 52)}`);
                }
              }
            } else {
              const res = await executeClusterDeepDive(clusterId);
              if (res.notFound) {
                bulkTaskStatus = { ...bulkTaskStatus, skipped: bulkTaskStatus.skipped + 1 };
              } else if (ac.signal.aborted) {
                break;
              } else if (res.deepAnalysis.engine === 'fallback') {
                bulkTaskStatus = {
                  ...bulkTaskStatus,
                  fallbackCount: bulkTaskStatus.fallbackCount + 1,
                };
                pushBulkLog(`Dự phòng SWOT (${i + 1}/${uniqueIds.length}): ${headline.slice(0, 60)}`);
              } else {
                bulkTaskStatus = { ...bulkTaskStatus, succeeded: bulkTaskStatus.succeeded + 1 };
                pushBulkLog(`Xong SWOT (${i + 1}/${uniqueIds.length}): ${headline.slice(0, 60)}`);
              }
            }
          } catch (err) {
            if (ac.signal.aborted) break;
            const msg = errorMessage(err);
            bulkTaskStatus = {
              ...bulkTaskStatus,
              failed: bulkTaskStatus.failed + 1,
              lastError: msg,
            };
            pushBulkLog(`Lỗi (${i + 1}/${uniqueIds.length}): ${msg.slice(0, 80)}`);
          }
        }
      } finally {
        const wasCancelled = ac.signal.aborted;
        pushBulkLog(
          wasCancelled
            ? `Đã dừng: ${bulkTaskStatus.succeeded}/${bulkTaskStatus.total} bài xong.`
            : `Hoàn tất: ${bulkTaskStatus.succeeded}/${bulkTaskStatus.total} thành công, ${bulkTaskStatus.fallbackCount} dự phòng, ${bulkTaskStatus.failed} lỗi.`,
        );
        bulkTaskStatus = {
          ...bulkTaskStatus,
          running: false,
          cancelled: wasCancelled,
          currentClusterId: '',
          currentTitle: '',
          finishedAt: new Date().toISOString(),
        };
        if (bulkTaskAbortController === ac) {
          bulkTaskAbortController = null;
        }
      }
    })();

    return c.json({ ok: true, status: getNewsBulkTaskStatus() }, 202);
  });

  router.post('/clusters/:id/resummarize', async (c) => {
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => null)) as
      | { forceRefreshMedia?: boolean; refreshComments?: boolean }
      | null;
    try {
      const res = await executeClusterResummarize(id, c.req.raw.signal, {
        forceRefreshMedia: body?.forceRefreshMedia ?? true,
        refreshComments: Boolean(body?.refreshComments),
      });
      if (res.notFound) {
        return c.json({ ok: false, error: 'Cluster not found' }, 404);
      }
      if (res.cancelled) {
        return c.json({ ok: false, error: 'Đã dừng bởi người dùng', cancelled: true }, 409);
      }
      return c.json({
        ok: true,
        usedFallback: res.usedFallback,
        youtubeTranscriptFound: res.youtubeTranscriptFound,
        ...(typeof res.commentsCount === 'number' ? { commentsCount: res.commentsCount } : {}),
        ...(res.error ? { error: res.error } : {}),
        item: res.item,
      });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.patch('/clusters/:id/status', async (c) => {
    const id = c.req.param('id');
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body', code: 'INVALID_BODY' }, 400);
    }

    const parsed = clusterStatusSchema.safeParse(
      payload && typeof payload === 'object' ? (payload as Row).status : undefined,
    );
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          error: parsed.error.issues.map((issue) => issue.message).join(', ') || 'Invalid status',
          code: 'INVALID_BODY',
        },
        400,
      );
    }

    try {
      const existing = db.prepare('SELECT id FROM news_clusters WHERE id = ?').get(id);
      if (!existing) {
        return c.json({ ok: false, error: 'Cluster not found' }, 404);
      }

      const now = new Date().toISOString();
      db.prepare('UPDATE news_clusters SET status = ?, updated_at = ? WHERE id = ?').run(
        parsed.data,
        now,
        id,
      );

      const row = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(id) as Row | undefined;
      return c.json({ ok: true, id, status: parsed.data, item: mapClusterRow(row) });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.post('/clusters/:id/deep-dive', async (c) => {
    const id = c.req.param('id');
    try {
      const clusterRow = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(id) as
        | Row
        | undefined;
      if (!clusterRow) {
        return c.json({ ok: false, error: 'Cluster not found' }, 404);
      }

      const itemRows = db
        .prepare(
          `SELECT title, url, summary_raw, media_type, source_id, published_at
           FROM news_items
           WHERE cluster_id = ?
           ORDER BY engagement_score DESC, published_at DESC`,
        )
        .all(id) as Array<{
        title: string;
        url: string;
        summary_raw: string;
        media_type: string;
        source_id: string;
        published_at: string | null;
      }>;

      const sourceLinks = parseSourceLinks(clusterRow.source_links_json)
        .filter((entry): entry is Record<string, unknown> =>
          Boolean(entry && typeof entry === 'object'),
        )
        .map((entry) => ({
          title: String(entry.title ?? ''),
          url: String(entry.url ?? ''),
          source_id: entry.source_id ? String(entry.source_id) : undefined,
          kind: entry.kind ? String(entry.kind) : undefined,
        }))
        .filter((entry) => entry.url.length > 0);

      const effective = getEffectiveConfig(db, config);
      const runner = deps.deepDiveRunner ?? runNewsDeepDive;
      const fetchOptions: DispatchFetchOptions = {};
      if (deps.fetchImpl) fetchOptions.fetchImpl = deps.fetchImpl;
      if (deps.dnsLookup) fetchOptions.dnsLookup = deps.dnsLookup;

      const deepAnalysis = await runner(
        {
          cluster: {
            id,
            headline_vi: String(clusterRow.headline_vi ?? ''),
            summary_vi: String(clusterRow.summary_vi ?? ''),
            detail_vi: String(clusterRow.detail_vi ?? ''),
            takeaway_vi: String(clusterRow.takeaway_vi ?? ''),
            category: String(clusterRow.category ?? 'AI'),
            trust_level: (clusterRow.trust_level ?? 'multi_source') as NewsTrustLevel,
            importance_score: Number(clusterRow.importance_score ?? 0),
            vn_gap_estimate:
              clusterRow.vn_gap_estimate == null ? null : Number(clusterRow.vn_gap_estimate),
            primary_media_type: String(clusterRow.primary_media_type ?? 'article'),
            source_links: sourceLinks,
          },
          items: itemRows,
          readerProfile: effective.readerProfile ?? '',
        },
        {
          baseUrl: effective.strataBaseUrl,
          model: effective.strataModel,
          maxTokens: effective.strataMaxTokens,
          readTimeoutMs: effective.strataReadTimeoutMs,
          fetchImpl: deps.fetchImpl,
          fetchOptions,
        },
      );

      db.prepare(
        `UPDATE news_clusters
         SET deep_analysis_json = ?, deep_analyzed_at = ?, deep_engine = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        JSON.stringify(deepAnalysis),
        deepAnalysis.analyzed_at,
        deepAnalysis.engine,
        deepAnalysis.analyzed_at,
        id,
      );

      return c.json({
        ok: true,
        cluster_id: id,
        deep_analysis: deepAnalysis,
        deep_engine: deepAnalysis.engine,
        deep_analyzed_at: deepAnalysis.analyzed_at,
      });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.post('/sync/stop', (c) => {
    return c.json(requestNewsSyncStop());
  });

  router.post('/sync', async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}));
      const rawRegions = Array.isArray((body as { regions?: unknown })?.regions)
        ? ((body as { regions: unknown[] }).regions.filter(
            (r): r is 'intl' | 'vn' => r === 'intl' || r === 'vn',
          ))
        : [];
      const options: NewsSyncPipelineOptions = {};
      if (rawRegions.length > 0) {
        options.regions = Array.from(new Set(rawRegions));
      }
      if (deps.fetchImpl || deps.dnsLookup) {
        const fetchOptions: DispatchFetchOptions = {};
        if (deps.fetchImpl) fetchOptions.fetchImpl = deps.fetchImpl;
        if (deps.dnsLookup) fetchOptions.dnsLookup = deps.dnsLookup;
        options.fetchOptions = fetchOptions;
      }

      const result: NewsSyncPipelineResult = await executeNewsSyncRun(
        db,
        config,
        Object.keys(options).length > 0 ? options : undefined,
      );
      return c.json({ ok: true, ...result });
    } catch (err) {
      const message = errorMessage(err);
      if (message.toLowerCase().includes('in progress')) {
        return c.json({ ok: false, error: message }, 409);
      }
      return c.json({ ok: false, error: message }, 500);
    }
  });

  router.post('/publish', async (c) => {
    const effective = getEffectiveConfig(db, config);
    if (!effective.vercelPublishUrl || !effective.vercelPublishToken) {
      return c.json(
        {
          ok: false,
          count: 0,
          edition_date: new Date().toISOString().slice(0, 10),
          error: 'Chưa cấu hình VERCEL_PUBLISH_URL và VERCEL_PUBLISH_TOKEN trong Cài đặt.',
        },
        400,
      );
    }

    const snapshot = buildPublicNewsSnapshot(db, {
      tz: effective.tz,
      scheduleTimes: formatCronScheduleTimes(effective.newsCron ?? '30 5 * * *; 1 15 * * *'),
      extraSecrets: [
        effective.githubToken,
        effective.agentBridgeToken,
        effective.webhookUrl,
        effective.authPass,
        effective.vercelPublishToken,
        effective.telegramBotToken ?? '',
      ],
    });

    const pubRes = await publishNewsSnapshotToVercel(
      snapshot,
      effective.vercelPublishUrl,
      effective.vercelPublishToken,
      deps.fetchImpl,
    );
    return c.json(pubRes, pubRes.ok ? 200 : 502);
  });

  router.post('/ingest', async (c) => {
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body', code: 'INVALID_BODY' }, 400);
    }

    const parsed = manualIngestSchema.safeParse(payload);
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          error:
            parsed.error.issues.map((issue) => issue.message).join(', ') || 'Invalid ingest payload',
          code: 'INVALID_BODY',
        },
        400,
      );
    }

    try {
      assertPublicHttpUrl(parsed.data.url);
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err), code: urlErrorCode(err) }, 400);
    }

    try {
      const effective = getEffectiveConfig(db, config);
      const fetchOptions: DispatchFetchOptions = {};
      if (deps.fetchImpl) fetchOptions.fetchImpl = deps.fetchImpl;
      if (deps.dnsLookup) fetchOptions.dnsLookup = deps.dnsLookup;

      const result = await ingestManualNewsLink(
        db,
        {
          url: parsed.data.url,
          pastedText: parsed.data.pastedText,
          titleHint: parsed.data.titleHint,
        },
        {
          fetchOptions,
          clusterSummarizer: deps.clusterSummarizer,
          summarizeOptions: {
            baseUrl: effective.strataBaseUrl,
            model: effective.strataModel,
            readTimeoutMs: effective.strataReadTimeoutMs,
            maxTokens: effective.strataMaxTokens,
          },
        },
      );

      let publishedToVercel = false;
      if (
        result.status === 'published' &&
        effective.vercelAutoPublish &&
        effective.vercelPublishUrl &&
        effective.vercelPublishToken
      ) {
        try {
          const snapshot = buildPublicNewsSnapshot(db, {
            tz: effective.tz,
            scheduleTimes: [],
            extraSecrets: [
              effective.githubToken,
              effective.agentBridgeToken,
              effective.webhookUrl,
              effective.authPass,
              effective.vercelPublishToken,
              effective.telegramBotToken ?? '',
            ],
          });
          const pubRes = await publishNewsSnapshotToVercel(
            snapshot,
            effective.vercelPublishUrl,
            effective.vercelPublishToken,
            deps.fetchImpl,
          );
          publishedToVercel = Boolean(pubRes.ok);
        } catch {
          publishedToVercel = false;
        }
      }

      return c.json({ ok: true, ...result, publishedToVercel }, 201);
    } catch (err) {
      if (err instanceof SafeFetchError) {
        return c.json({ ok: false, error: err.message, code: err.code }, 400);
      }
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.get('/raw-items', (c) => {
    try {
      const sourceId = (c.req.query('source_id') ?? '').trim();
      const regionParam = (c.req.query('region') ?? 'all').trim();
      const kindParam = (c.req.query('kind') ?? 'all').trim();
      const mediaParam = (c.req.query('media_type') ?? 'all').trim();
      const sortParamRaw = (c.req.query('sort') ?? 'newest').trim();
      const sortParam: 'newest' | 'heat' | 'engagement' =
        sortParamRaw === 'heat' || sortParamRaw === 'engagement' ? sortParamRaw : 'newest';
      const reasonParamRaw = (c.req.query('reason') ?? 'all').trim();
      const reasonParam: 'all' | 'cap_waiting' | 'expired_window' | 'ai_slop' =
        reasonParamRaw === 'cap_waiting' ||
        reasonParamRaw === 'expired_window' ||
        reasonParamRaw === 'ai_slop'
          ? reasonParamRaw
          : 'all';
      const q = (c.req.query('q') ?? '').trim().toLowerCase();
      const limitRaw = Number.parseInt(c.req.query('limit') ?? '200', 10);
      const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, limitRaw)) : 200;
      const fetchLimit = Math.max(limit, 500);

      const sourceCounts = db
        .prepare(
          `SELECT ni.source_id,
                  COALESCE(ns.name, ni.source_id) AS source_name,
                  COALESCE(ns.kind, 'rss') AS kind,
                  ni.region,
                  COUNT(*) AS count
             FROM news_items ni
             LEFT JOIN news_sources ns ON ns.id = ni.source_id
            WHERE ni.cluster_id IS NULL
              AND (ni.is_manual = 1 OR COALESCE(ns.enabled, 0) = 1)
            GROUP BY ni.source_id, ns.name, ns.kind, ni.region
            ORDER BY COALESCE(ns.sort_order, 100) ASC, count DESC`,
        )
        .all() as Array<{
        source_id: string;
        source_name: string;
        kind: NewsSourceKind;
        region: NewsRegion;
        count: number;
      }>;

      const where: string[] = [
        'ni.cluster_id IS NULL',
        '(ni.is_manual = 1 OR COALESCE(ns.enabled, 0) = 1)',
      ];
      const params: unknown[] = [];
      if (sourceId && sourceId !== 'all') {
        where.push('ni.source_id = ?');
        params.push(sourceId);
      }
      if (regionParam === 'intl' || regionParam === 'vn') {
        where.push('ni.region = ?');
        params.push(regionParam);
      }
      if (kindParam && kindParam !== 'all') {
        where.push("COALESCE(ns.kind, 'rss') = ?");
        params.push(kindParam);
      }
      if (mediaParam === 'article' || mediaParam === 'video') {
        where.push('ni.media_type = ?');
        params.push(mediaParam);
      }
      if (q) {
        where.push("(LOWER(ni.title) LIKE ? OR LOWER(COALESCE(ni.summary_raw, '')) LIKE ?)");
        const like = `%${q}%`;
        params.push(like, like);
      }

      const rawRows = db
        .prepare(
          `SELECT ni.id, ni.source_id, COALESCE(ns.name, ni.source_id) AS source_name,
                  COALESCE(ns.kind, 'rss') AS source_kind,
                  COALESCE(ns.weight, 1.0) AS source_weight,
                  ni.region, ni.title, ni.summary_raw,
                  ni.author, ni.url, ni.media_type, ni.thumbnail_url, ni.engagement_score,
                  ni.published_at, ni.fetched_at
             FROM news_items ni
             LEFT JOIN news_sources ns ON ns.id = ni.source_id
            WHERE ${where.join(' AND ')}
            ORDER BY COALESCE(ni.published_at, ni.fetched_at) DESC
            LIMIT ?`,
        )
        .all(...params, fetchLimit) as Row[];

      const nowMs = Date.now();
      const annotated = rawRows.map((row) => {
        const region: 'intl' | 'vn' = row.region === 'vn' ? 'vn' : 'intl';
        const sourceKind = String(row.source_kind ?? 'rss') as NewsSourceKind;
        const sourceWeight = Number.isFinite(Number(row.source_weight))
          ? Number(row.source_weight)
          : 1.0;
        const engagementScore = Number.isFinite(Number(row.engagement_score))
          ? Number(row.engagement_score)
          : 0;
        const publishedAt =
          typeof row.published_at === 'string' && row.published_at.trim()
            ? row.published_at
            : null;
        const fetchedAt = String(row.fetched_at ?? '');
        const title = String(row.title ?? '');
        const summaryRaw = String(row.summary_raw ?? '');
        const heatScore = estimateRawItemHeatScore(
          {
            region,
            source_kind: sourceKind,
            source_weight: sourceWeight,
            engagement_score: engagementScore,
            published_at: publishedAt,
          },
          nowMs,
        );

        let rawReason: 'cap_waiting' | 'expired_window' | 'ai_slop' = 'cap_waiting';
        if (
          region !== 'vn' &&
          evaluateAiSlopMedia({
            source_id: String(row.source_id ?? ''),
            external_id: null,
            url: String(row.url ?? ''),
            canonical_url: String(row.url ?? ''),
            title,
            summary_raw: summaryRaw,
            media_type: String(row.media_type ?? 'article') as NewsMediaType,
            thumbnail_url: typeof row.thumbnail_url === 'string' ? row.thumbnail_url : null,
            embed_url: null,
            engagement_score: engagementScore,
            region,
            published_at: publishedAt,
          }).isAiSlop
        ) {
          rawReason = 'ai_slop';
        } else if (publishedAt) {
          const pubMs = Date.parse(publishedAt);
          const windowHours = sourceKind === 'reddit' ? 720 : 72;
          if (Number.isFinite(pubMs) && nowMs - pubMs > windowHours * 3_600_000) {
            rawReason = 'expired_window';
          }
        }

        const rawReasonLabel =
          rawReason === 'ai_slop'
            ? 'Nghi AI slop'
            : rawReason === 'expired_window'
              ? 'Quá hạn'
              : 'Chờ suất';

        const sortTime = Date.parse(publishedAt ?? fetchedAt);
        return {
          row: {
            ...row,
            source_weight: sourceWeight,
            engagement_score: engagementScore,
            heat_score: heatScore,
            raw_reason: rawReason,
            raw_reason_label: rawReasonLabel,
          },
          heatScore,
          engagementScore,
          sortTime: Number.isFinite(sortTime) ? sortTime : 0,
        };
      });

      const filtered =
        reasonParam === 'all'
          ? annotated
          : annotated.filter((entry) => entry.row.raw_reason === reasonParam);

      filtered.sort((a, b) => {
        if (sortParam === 'heat') {
          if (b.heatScore !== a.heatScore) return b.heatScore - a.heatScore;
          if (b.engagementScore !== a.engagementScore) return b.engagementScore - a.engagementScore;
          return b.sortTime - a.sortTime;
        }
        if (sortParam === 'engagement') {
          if (b.engagementScore !== a.engagementScore) return b.engagementScore - a.engagementScore;
          if (b.heatScore !== a.heatScore) return b.heatScore - a.heatScore;
          return b.sortTime - a.sortTime;
        }
        return b.sortTime - a.sortTime;
      });

      const items = filtered.slice(0, limit).map((entry) => entry.row);
      const total = sourceCounts.reduce((acc, row) => acc + Number(row.count ?? 0), 0);
      return c.json({ items, source_counts: sourceCounts, total });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.post('/raw-items/promote', async (c) => {
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body', code: 'INVALID_BODY' }, 400);
    }

    const parsed = promoteRawItemsSchema.safeParse(payload);
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          error: parsed.error.issues.map((i) => i.message).join(', ') || 'Invalid ids',
          code: 'INVALID_BODY',
        },
        400,
      );
    }

    const effective = getEffectiveConfig(db, config);
    const summarizer = deps.clusterSummarizer ?? summarizeNewsClusterWithStrata;
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAtIso = new Date(now.getTime() + 7 * 86_400_000).toISOString();

    const uniqueIds = Array.from(new Set(parsed.data.ids));
    let promoted = 0;
    let skipped = 0;
    let failed = 0;
    const clusterIds: string[] = [];

    for (const rawId of uniqueIds) {
      if (c.req.raw.signal.aborted) break;
      const row = db
        .prepare(
          `SELECT ni.*, COALESCE(ns.name, ni.source_id) AS source_name,
                  COALESCE(ns.kind, 'rss') AS source_kind,
                  COALESCE(ns.weight, 1.0) AS source_weight
             FROM news_items ni
             LEFT JOIN news_sources ns ON ns.id = ni.source_id
            WHERE ni.id = ?`,
        )
        .get(rawId) as Row | undefined;

      if (!row || row.cluster_id) {
        skipped += 1;
        continue;
      }

      const region: NewsRegion = row.region === 'vn' ? 'vn' : 'intl';
      const url = String(row.canonical_url || row.url || '');
      const hash = crypto.createHash('sha256').update(url || rawId, 'utf8').digest('hex').slice(0, 12);
      const clusterId = region === 'vn' ? `clu-vn-${hash}` : `clu-${hash}`;
      const sourceKind = String(row.source_kind ?? 'rss') as NewsSourceKind;
      const sourceName = String(row.source_name ?? row.source_id ?? '');
      const author = row.author ? String(row.author) : null;

      const draft: NewsClusterDraft = {
        id: clusterId,
        region,
        primary_title: String(row.title ?? 'Tin tức'),
        primary_media_type: (row.media_type ?? 'article') as NewsMediaType,
        hero_image_url: row.thumbnail_url ? String(row.thumbnail_url) : null,
        video_embed_url: row.embed_url ? String(row.embed_url) : null,
        items: [
          {
            id: rawId,
            source_id: String(row.source_id),
            source_name: sourceName,
            source_kind: sourceKind,
            source_weight: Number(row.source_weight ?? 1),
            external_id: row.external_id ? String(row.external_id) : null,
            url: String(row.url),
            canonical_url: url,
            title: String(row.title),
            summary_raw: String(row.summary_raw ?? ''),
            author,
            media_type: (row.media_type ?? 'article') as NewsMediaType,
            thumbnail_url: row.thumbnail_url ? String(row.thumbnail_url) : null,
            embed_url: row.embed_url ? String(row.embed_url) : null,
            engagement_score: Number(row.engagement_score ?? 0),
            region,
            published_at: row.published_at ? String(row.published_at) : null,
            // Promoted from raw-items pool: NOT a personal web bookmark; run full journalistic prompt
            is_manual: false,
          },
        ],
        vn_matches: [],
        vn_match_count: 0,
        intl_heat_score: Math.min(100, Math.round(45 + Number(row.source_weight ?? 1) * 15)),
        vn_gap_estimate: region === 'vn' ? 0 : 50,
        trust_level: 'multi_source',
        is_ai_slop_media: false,
        has_manual_item: false,
        source_links: [
          {
            title: String(row.title ?? sourceName),
            url: String(row.url),
            source_id: String(row.source_id),
            kind: sourceKind,
            source_name: sourceName,
            region,
            ...(author ? { author } : {}),
          },
        ],
      };

      try {
        if (!deps.clusterSummarizer || deps.fetchImpl) {
          await enrichClusterDraftFromWeb(db, draft, {
            fetchImpl: deps.fetchImpl,
            dnsLookup: deps.dnsLookup,
            signal: c.req.raw.signal,
            forceRefreshMedia: true,
          }).catch(() => {});
        }
        const sumRes = await summarizer(draft, {
          baseUrl: effective.strataBaseUrl,
          model: effective.strataModel,
          readTimeoutMs: effective.strataReadTimeoutMs,
          maxTokens: effective.strataMaxTokens,
          signal: c.req.raw.signal,
        });
        const summary: NewsClusterSummary = sumRes.summary;
        const promotedStatus: NewsClusterStatus = summary.safety_ok ? 'published' : 'hidden';

        db.transaction(() => {
          db.prepare(
            `INSERT INTO news_clusters (
              id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level,
              importance_score, vn_gap_estimate, safety_ok, is_ai_slop_media,
              primary_media_type, hero_image_url, video_embed_url, source_links_json,
              key_points_json, opportunities_json, tags_json,
              media_images_json, media_videos_json, editorial_profile,
              status, expires_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              region = excluded.region,
              headline_vi = excluded.headline_vi,
              summary_vi = excluded.summary_vi,
              detail_vi = excluded.detail_vi,
              takeaway_vi = excluded.takeaway_vi,
              category = excluded.category,
              trust_level = excluded.trust_level,
              importance_score = excluded.importance_score,
              hero_image_url = COALESCE(excluded.hero_image_url, news_clusters.hero_image_url),
              video_embed_url = COALESCE(excluded.video_embed_url, news_clusters.video_embed_url),
              source_links_json = excluded.source_links_json,
              key_points_json = COALESCE(excluded.key_points_json, news_clusters.key_points_json),
              opportunities_json = COALESCE(excluded.opportunities_json, news_clusters.opportunities_json),
              tags_json = COALESCE(excluded.tags_json, news_clusters.tags_json),
              media_images_json = COALESCE(excluded.media_images_json, news_clusters.media_images_json),
              media_videos_json = COALESCE(excluded.media_videos_json, news_clusters.media_videos_json),
              editorial_profile = COALESCE(excluded.editorial_profile, news_clusters.editorial_profile),
              status = excluded.status,
              expires_at = excluded.expires_at,
              updated_at = excluded.updated_at`,
          ).run(
            clusterId,
            region,
            summary.headline_vi,
            summary.summary_vi,
            region === 'vn' ? summary.detail_vi : summary.detail_vi || summary.summary_vi,
            summary.takeaway_vi,
            summary.category,
            summary.trust_level,
            summary.importance_score,
            draft.vn_gap_estimate,
            summary.safety_ok ? 1 : 0,
            draft.primary_media_type,
            draft.hero_image_url,
            draft.video_embed_url,
            JSON.stringify(draft.source_links),
            summary.diem_chinh?.length ? JSON.stringify(summary.diem_chinh) : null,
            summary.co_hoi_vi?.length ? JSON.stringify(summary.co_hoi_vi) : null,
            summary.tags?.length ? JSON.stringify(summary.tags) : null,
            draft.media_images?.length ? JSON.stringify(draft.media_images) : null,
            draft.media_videos?.length ? JSON.stringify(draft.media_videos) : null,
            detectEditorialProfile(draft),
            promotedStatus,
            expiresAtIso,
            nowIso,
            nowIso,
          );
          db.prepare('UPDATE news_items SET cluster_id = ? WHERE id = ?').run(clusterId, rawId);
        })();

        promoted += 1;
        clusterIds.push(clusterId);
      } catch {
        if (c.req.raw.signal.aborted) {
          break;
        }
        failed += 1;
      }
    }

    let publishedToVercel = false;
    if (
      promoted > 0 &&
      !c.req.raw.signal.aborted &&
      effective.vercelAutoPublish &&
      effective.vercelPublishUrl &&
      effective.vercelPublishToken
    ) {
      try {
        const snapshot = buildPublicNewsSnapshot(db, {
          tz: effective.tz,
          scheduleTimes: [],
          extraSecrets: [
            effective.githubToken,
            effective.agentBridgeToken,
            effective.webhookUrl,
            effective.authPass,
            effective.vercelPublishToken,
            effective.telegramBotToken ?? '',
          ],
        });
        const pubRes = await publishNewsSnapshotToVercel(
          snapshot,
          effective.vercelPublishUrl,
          effective.vercelPublishToken,
          deps.fetchImpl,
        );
        publishedToVercel = Boolean(pubRes.ok);
      } catch {
        publishedToVercel = false;
      }
    }

    return c.json({
      ok: true,
      promoted,
      skipped,
      failed,
      cancelled: c.req.raw.signal.aborted,
      publishedToVercel,
      clusterIds,
    });
  });

  router.get('/sources', (c) => {
    try {
      const rows = db
        .prepare(
          `SELECT ns.*, (SELECT COUNT(*) FROM news_items ni WHERE ni.source_id = ns.id) AS item_count
           FROM news_sources ns
           ORDER BY COALESCE(ns.sort_order, 100) ASC, ns.weight DESC, ns.name ASC`,
        )
        .all() as Row[];
      const items = rows.map((row) => mapSourceRow(row));
      return c.json({ items });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.patch('/sources/reorder', async (c) => {
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body', code: 'INVALID_BODY' }, 400);
    }

    const parsed = reorderSourcesSchema.safeParse(payload);
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          error: parsed.error.issues.map((i) => i.message).join(', ') || 'Invalid reorder payload',
          code: 'INVALID_BODY',
        },
        400,
      );
    }

    try {
      const uniqueIds = Array.from(new Set(parsed.data.ids));
      const updateStmt = db.prepare('UPDATE news_sources SET sort_order = ? WHERE id = ?');
      db.transaction(() => {
        uniqueIds.forEach((srcId, idx) => {
          updateStmt.run((idx + 1) * 10, srcId);
        });
      })();

      const rows = db
        .prepare(
          `SELECT ns.*, (SELECT COUNT(*) FROM news_items ni WHERE ni.source_id = ns.id) AS item_count
           FROM news_sources ns
           ORDER BY COALESCE(ns.sort_order, 100) ASC, ns.weight DESC, ns.name ASC`,
        )
        .all() as Row[];
      return c.json({ ok: true, items: rows.map((row) => mapSourceRow(row)) });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.post('/sources', async (c) => {
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body', code: 'INVALID_BODY' }, 400);
    }

    const parsed = createSourceSchema.safeParse(payload);
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          error:
            parsed.error.issues.map((issue) => issue.message).join(', ') || 'Invalid source payload',
          code: 'INVALID_BODY',
        },
        400,
      );
    }

    const data = parsed.data;

    let finalUrl = data.url;
    let finalChannelId = data.channel_id ?? null;

    if (data.kind !== 'manual') {
      try {
        assertPublicHttpUrl(finalUrl);
      } catch (err) {
        return c.json({ ok: false, error: errorMessage(err), code: urlErrorCode(err) }, 400);
      }
    }

    if (data.kind === 'youtube') {
      const effective = getEffectiveConfig(db, config);
      const resolved = await resolveYoutubeChannelFeedUrl(finalUrl, finalChannelId, {
        fetchImpl: deps.fetchImpl,
        dnsLookup: deps.dnsLookup,
        youtubeApiKey: effective.youtubeApiKey || undefined,
      });
      finalUrl = resolved.feedUrl;
      finalChannelId = resolved.channelId ?? finalChannelId;
    } else if (data.kind === 'reddit') {
      finalUrl = normalizeRedditTopOrHotUrl(finalUrl);
    }

    try {
      const id = `src-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      const maxOrder = (
        db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM news_sources').get() as {
          max_order: number;
        }
      ).max_order;
      db.prepare(
        `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, sort_order, max_items_per_run, enabled, region, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        data.name,
        data.kind,
        finalUrl,
        finalChannelId,
        data.weight ?? 1.0,
        data.sort_order ?? maxOrder + 10,
        data.max_items_per_run ?? 10,
        normalizeEnabled(data.enabled),
        data.region,
        now,
      );

      const row = db
        .prepare(
          `SELECT ns.*, 0 AS item_count FROM news_sources ns WHERE ns.id = ?`,
        )
        .get(id) as Row | undefined;
      return c.json({ item: mapSourceRow(row) }, 201);
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.patch('/sources/:id', async (c) => {
    const id = c.req.param('id');
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body', code: 'INVALID_BODY' }, 400);
    }

    const parsed = updateSourceSchema.safeParse(payload);
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          error:
            parsed.error.issues.map((issue) => issue.message).join(', ') || 'Invalid source payload',
          code: 'INVALID_BODY',
        },
        400,
      );
    }

    const data = parsed.data;
    if (Object.keys(data).length === 0) {
      return c.json({ ok: false, error: 'No fields to update', code: 'INVALID_BODY' }, 400);
    }

    try {
      const existing = db
        .prepare('SELECT * FROM news_sources WHERE id = ?')
        .get(id) as (NewsSourceRecord & Row) | undefined;
      if (!existing) {
        return c.json({ ok: false, error: 'Source not found' }, 404);
      }

      const nextKind = (data.kind ?? existing.kind) as NewsSourceKind;
      let nextUrl = (data.url ?? existing.url) as string;
      let nextChannelId = (data.channel_id !== undefined ? data.channel_id : existing.channel_id) as string | null;

      if (nextKind !== 'manual' && (data.url !== undefined || data.kind !== undefined)) {
        try {
          assertPublicHttpUrl(nextUrl);
        } catch (err) {
          return c.json({ ok: false, error: errorMessage(err), code: urlErrorCode(err) }, 400);
        }
        if (nextKind === 'youtube') {
          const effective = getEffectiveConfig(db, config);
          const resolved = await resolveYoutubeChannelFeedUrl(nextUrl, nextChannelId, {
            fetchImpl: deps.fetchImpl,
            dnsLookup: deps.dnsLookup,
            youtubeApiKey: effective.youtubeApiKey || undefined,
          });
          nextUrl = resolved.feedUrl;
          nextChannelId = resolved.channelId ?? nextChannelId;
          data.url = nextUrl;
          data.channel_id = nextChannelId;
        } else if (nextKind === 'reddit') {
          nextUrl = normalizeRedditTopOrHotUrl(nextUrl);
          data.url = nextUrl;
        }
      }

      const columns: Array<keyof typeof data> = [
        'name',
        'kind',
        'url',
        'channel_id',
        'weight',
        'sort_order',
        'max_items_per_run',
        'enabled',
        'region',
      ];
      const sets: string[] = [];
      const params: unknown[] = [];
      for (const column of columns) {
        const value = data[column];
        if (value === undefined) continue;
        sets.push(`${column} = ?`);
        params.push(column === 'enabled' ? normalizeEnabled(value as boolean | number) : value);
      }

      if (sets.length > 0) {
        db.prepare(`UPDATE news_sources SET ${sets.join(', ')} WHERE id = ?`).run(...params, id);
      }

      const row = db
        .prepare(
          `SELECT ns.*, (SELECT COUNT(*) FROM news_items ni WHERE ni.source_id = ns.id) AS item_count
           FROM news_sources ns WHERE ns.id = ?`,
        )
        .get(id) as Row | undefined;
      return c.json({ item: mapSourceRow(row) });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.delete('/sources/:id', (c) => {
    const id = c.req.param('id');
    try {
      const result = db.prepare('DELETE FROM news_sources WHERE id = ?').run(id);
      if (result.changes === 0) {
        return c.json({ ok: false, error: 'Source not found' }, 404);
      }
      return c.json({ ok: true, id });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.post('/sources/:id/test', async (c) => {
    const id = c.req.param('id');
    let source: NewsSourceRecord | undefined;
    try {
      source = db.prepare('SELECT * FROM news_sources WHERE id = ?').get(id) as
        | NewsSourceRecord
        | undefined;
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }

    if (!source) {
      return c.json({ ok: false, error: 'Source not found' }, 404);
    }

    if (source.kind === 'manual') {
      return c.json({ ok: true, count: 0, sampleTitles: [], latencyMs: 0 });
    }

    const start = Date.now();
    try {
      const effective = getEffectiveConfig(db, config);
      const options: DispatchFetchOptions = {
        timeoutMs: 10000,
        maxBytes: 2 * 1024 * 1024,
        rsshubBaseUrl: effective.rsshubBaseUrl,
        youtubeApiKey: effective.youtubeApiKey || undefined,
      };
      if (deps.fetchImpl) options.fetchImpl = deps.fetchImpl;
      if (deps.dnsLookup) options.dnsLookup = deps.dnsLookup;

      let effectiveSource = source;
      if (source.kind === 'youtube' && !extractYoutubeChannelId(source)) {
        const resolved = await resolveYoutubeChannelFeedUrl(source.url, source.channel_id, options);
        if (resolved.channelId) {
          db.prepare('UPDATE news_sources SET url = ?, channel_id = ? WHERE id = ?').run(
            resolved.feedUrl,
            resolved.channelId,
            source.id,
          );
          effectiveSource = { ...source, url: resolved.feedUrl, channel_id: resolved.channelId };
        } else if (isYoutubeHandlePageUrl(source.url)) {
          throw new Error(
            `Không giải được mã kênh YouTube (UC...) từ URL ${source.url} — hãy thử nhập URL dạng /channel/UC... hoặc điền channel_id (UC...) thủ công.`,
          );
        }
      }

      const items = await fetchNewsSource(effectiveSource, options);
      return c.json({
        ok: true,
        count: items.length,
        sampleTitles: items.slice(0, 5).map((item) => item.title),
        latencyMs: Date.now() - start,
        ...(effectiveSource.url !== source.url
          ? { resolvedUrl: effectiveSource.url, channel_id: effectiveSource.channel_id }
          : {}),
      });
    } catch (err) {
      return c.json({
        ok: false,
        count: 0,
        sampleTitles: [],
        latencyMs: Date.now() - start,
        error: errorMessage(err),
      });
    }
  });

  router.patch('/clusters/:id', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const updateClusterSchema = z.object({
      headline_vi: z.string().trim().min(1).max(300).optional(),
      summary_vi: z.string().trim().min(1).max(1200).optional(),
      detail_vi: z.string().max(15000).optional(),
      takeaway_vi: z.string().max(600).optional(),
      category: z.string().trim().min(1).max(80).optional(),
      region: z.enum(['intl', 'vn']).optional(),
      trust_level: z.enum(['official', 'multi_source', 'rumor']).optional(),
      importance_score: z.number().int().min(0).max(100).optional(),
      hero_image_url: z.union([z.string().trim().url().max(1000), z.literal(''), z.null()]).optional(),
      video_embed_url: z.union([z.string().trim().url().max(1000), z.literal(''), z.null()]).optional(),
      key_points: z.array(z.string().trim().min(1).max(400)).max(10).optional(),
      opportunities: z.array(z.string().trim().min(1).max(400)).max(10).optional(),
      tags: z.array(z.string().trim().min(1).max(32)).max(8).optional(),
      is_interest: z.boolean().optional(),
      status: z.enum(['published', 'pending', 'hidden']).optional(),
    });
    const parsed = updateClusterSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          error: parsed.error.issues.map((i) => i.message).join(', ') || 'Invalid cluster update payload',
        },
        400,
      );
    }

    const d = parsed.data;
    if (Object.keys(d).length === 0) {
      return c.json({ ok: false, error: 'No fields to update' }, 400);
    }

    const existing = db.prepare('SELECT id FROM news_clusters WHERE id = ?').get(id);
    if (!existing) {
      return c.json({ ok: false, error: 'Cluster not found' }, 404);
    }

    const sets: string[] = [];
    const params: unknown[] = [];
    const push = (col: string, val: unknown) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };

    if (d.headline_vi !== undefined) push('headline_vi', d.headline_vi);
    if (d.summary_vi !== undefined) push('summary_vi', d.summary_vi);
    if (d.detail_vi !== undefined) push('detail_vi', d.detail_vi);
    if (d.takeaway_vi !== undefined) push('takeaway_vi', d.takeaway_vi);
    if (d.category !== undefined) push('category', d.category);
    if (d.region !== undefined) push('region', d.region);
    if (d.trust_level !== undefined) push('trust_level', d.trust_level);
    if (d.importance_score !== undefined) push('importance_score', d.importance_score);
    if (d.hero_image_url !== undefined) push('hero_image_url', d.hero_image_url ? d.hero_image_url : null);
    if (d.video_embed_url !== undefined) push('video_embed_url', d.video_embed_url ? d.video_embed_url : null);
    if (d.key_points !== undefined) push('key_points_json', JSON.stringify(d.key_points));
    if (d.opportunities !== undefined) push('opportunities_json', JSON.stringify(d.opportunities));
    if (d.tags !== undefined) {
      push('tags_json', JSON.stringify(normalizeNewsTags(d.tags)));
    }
    if (d.is_interest !== undefined) push('is_interest', d.is_interest ? 1 : 0);
    if (d.status !== undefined) push('status', d.status);
    push('updated_at', new Date().toISOString());

    db.prepare(`UPDATE news_clusters SET ${sets.join(', ')} WHERE id = ?`).run(...params, id);
    const row = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(id) as Row | undefined;
    return c.json({ ok: true, id, item: mapClusterRow(row) });
  });

  router.get('/clusters/:id', (c) => {
    const id = c.req.param('id');
    const row = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(id) as Row | undefined;
    if (!row) {
      return c.json({ ok: false, error: 'Cluster not found' }, 404);
    }
    return c.json({ ok: true, item: mapClusterRow(row) });
  });

  router.get('/clusters/:id/related', (c) => {
    const id = c.req.param('id');
    const targetRow = db
      .prepare(
        `SELECT id, headline_vi, category, region, status, updated_at, tags_json
           FROM news_clusters WHERE id = ?`,
      )
      .get(id) as Row | undefined;
    if (!targetRow) {
      return c.json({ ok: false, error: 'Cluster not found', items: [] }, 404);
    }

    const candidateRows = db
      .prepare(
        `SELECT id, headline_vi, category, region, status, updated_at, tags_json
           FROM news_clusters
          WHERE status != 'hidden' AND id != ?
          ORDER BY updated_at DESC
          LIMIT 250`,
      )
      .all(id) as Row[];

    const toCandidate = (r: Row) => ({
      id: String(r.id),
      headline_vi: decodeXmlEntities(String(r.headline_vi ?? '')),
      category: String(r.category ?? 'AI'),
      region: (r.region === 'vn' ? 'vn' : 'intl') as NewsRegion,
      status: String(r.status ?? 'published'),
      updated_at: String(r.updated_at ?? ''),
      tags: parseSafeJsonArray<string>(r.tags_json).map(String),
    });

    const items = findRelatedNewsClusters(
      toCandidate(targetRow),
      candidateRows.map(toCandidate),
      5,
    );
    return c.json({ ok: true, items });
  });

  router.patch('/clusters/:id/interest', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = z.object({ is_interest: z.boolean() }).safeParse(body);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'is_interest boolean is required' }, 400);
    }
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE news_clusters
         SET is_interest = ?,
             submitted_via = CASE WHEN ? = 1 THEN COALESCE(submitted_via, 'user_bookmark') ELSE submitted_via END,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(parsed.data.is_interest ? 1 : 0, parsed.data.is_interest ? 1 : 0, now, id);
    if (res.changes === 0) {
      return c.json({ ok: false, error: 'Cluster not found' }, 404);
    }
    const row = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(id) as Row | undefined;
    return c.json({ ok: true, id, is_interest: parsed.data.is_interest, item: mapClusterRow(row) });
  });

  router.post('/interest/backfill', (c) => {
    const info = db
      .prepare(
        `UPDATE news_clusters
         SET is_interest = 1,
             submitted_via = COALESCE(submitted_via, 'telegram')
         WHERE (COALESCE(is_interest, 0) = 0 OR submitted_via IS NULL)
           AND (
             id IN (
               SELECT DISTINCT cluster_id FROM news_items
               WHERE is_manual = 1 AND cluster_id IS NOT NULL
             )
             OR source_links_json LIKE '%"src-manual-ingest"%'
             OR source_links_json LIKE '%"kind":"manual"%'
           )`,
      )
      .run();
    return c.json({ ok: true, updated: info.changes });
  });

  router.delete('/clusters/:id', (c) => {
    const id = c.req.param('id');
    try {
      const deleted = db.transaction(() => {
        db.prepare('UPDATE news_items SET cluster_id = NULL WHERE cluster_id = ?').run(id);
        return db.prepare('DELETE FROM news_clusters WHERE id = ?').run(id).changes;
      })();
      if (deleted === 0) {
        return c.json({ ok: false, error: 'Cluster not found' }, 404);
      }
      return c.json({ ok: true, id });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.post('/clusters/:id/comments/fetch', async (c) => {
    const id = c.req.param('id');
    const res = await executeClusterCommentsFetch(id);
    if (res.notFound) {
      return c.json({ ok: false, error: 'Cluster not found' }, 404);
    }
    return c.json({
      ok: true,
      platform: res.platform,
      comments: res.comments,
      comments_discussion: res.comments_discussion,
      ...(res.comments_fetched_at ? { comments_fetched_at: res.comments_fetched_at } : {}),
      ...(res.note ? { note: res.note } : {}),
    });
  });

  router.post('/clusters/:id/chat', async (c) => {
    const id = c.req.param('id');
    const row = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(id) as Row | undefined;
    if (!row) return c.json({ ok: false, error: 'Cluster not found' }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = DeepChatRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'Invalid chat payload' }, 400);
    }

    const messages = [...parsed.data.messages];
    if (parsed.data.question) {
      messages.push({ role: 'user', content: parsed.data.question });
    }
    if (messages.length === 0) {
      return c.json({ ok: false, error: 'Cần nhập câu hỏi để bắt đầu thảo luận.' }, 400);
    }

    const rawItems = db
      .prepare('SELECT title, url, summary_raw, author FROM news_items WHERE cluster_id = ? LIMIT 5')
      .all(id) as Array<{ title: string; url: string; summary_raw: string; author?: string | null }>;

    const sourceLinks = parseSourceLinks(row.source_links_json) as Array<{
      title: string;
      url: string;
      source_name?: string;
    }>;
    const rawComments = parseSafeJsonArray<unknown>(row.comments_json)
      .map((item) => NewsCommentSchema.safeParse(item))
      .filter((r): r is { success: true; data: z.infer<typeof NewsCommentSchema> } => r.success)
      .map((r) => r.data);

    const doc = buildNewsChatDocument({
      id,
      title: String(row.headline_vi ?? ''),
      summary: String(row.summary_vi ?? ''),
      detail: String(row.detail_vi ?? ''),
      takeaway: String(row.takeaway_vi ?? ''),
      sourceLinks,
      rawItems,
      deepAnalysis: parseDeepAnalysis(row.deep_analysis_json),
      comments: rawComments,
      commentsDiscussion: parseCommentsDiscussion(row.comments_discussion_json),
    });

    const effective = getEffectiveConfig(db, config);
    const chatRes = await runDeepChatWithStrata(
      {
        document: doc,
        documentLabel: String(row.headline_vi ?? id),
        messages,
      },
      {
        baseUrl: effective.strataBaseUrl,
        model: effective.strataModel,
        maxTokens: Math.min(effective.strataMaxTokens, 6144),
        readTimeoutMs: effective.strataReadTimeoutMs,
        fetchImpl: deps.fetchImpl,
      },
    );

    return c.json(chatRes, chatRes.ok ? 200 : 502);
  });

  router.post('/clusters/:id/video-brief', (c) => {
    const id = c.req.param('id');
    const row = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(id) as Row | undefined;
    if (!row) return c.json({ ok: false, error: 'Cluster not found' }, 404);
    const brief = buildCineticNewsBrief({
      id,
      headline_vi: decodeXmlEntities(String(row.headline_vi ?? '')),
      summary_vi: decodeXmlEntities(String(row.summary_vi ?? '')),
      key_points: parseSafeJsonArray<string>(row.key_points_json).map((s) => String(s)),
      opportunities: parseSafeJsonArray<string>(row.opportunities_json).map((s) => String(s)),
      takeaway_vi: decodeXmlEntities(String(row.takeaway_vi ?? '')),
      hero_image_url: row.hero_image_url ? String(row.hero_image_url) : null,
      source_links: parseSourceLinks(row.source_links_json) as Array<{
        title: string;
        url: string;
        source_name?: string;
      }>,
      comments_discussion: parseCommentsDiscussion(row.comments_discussion_json),
    });
    return c.json({ ok: true, brief });
  });

  router.post('/clusters/:id/obsidian', async (c) => {
    const id = c.req.param('id');
    const row = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(id) as Row | undefined;
    if (!row) return c.json({ ok: false, error: 'Cluster not found' }, 404);
    const effective = getEffectiveConfig(db, config);
    const note = buildNewsObsidianNote(
      {
        id,
        region: row.region === 'vn' ? 'vn' : 'intl',
        is_interest: toBoolean(row.is_interest),
        submitted_via: row.submitted_via ? String(row.submitted_via) : null,
        headline_vi: decodeXmlEntities(String(row.headline_vi ?? '')),
        summary_vi: decodeXmlEntities(String(row.summary_vi ?? '')),
        detail_vi: decodeXmlEntities(String(row.detail_vi ?? '')),
        key_points: parseSafeJsonArray<string>(row.key_points_json).map((s) => String(s)),
        opportunities: parseSafeJsonArray<string>(row.opportunities_json).map((s) => String(s)),
        takeaway_vi: decodeXmlEntities(String(row.takeaway_vi ?? '')),
        category: String(row.category ?? 'AI'),
        trust_level: String(row.trust_level ?? 'multi_source'),
        importance_score: Number(row.importance_score ?? 0),
        source_links: parseSourceLinks(row.source_links_json) as Array<{
          title: string;
          url: string;
          source_name?: string;
          kind?: string;
        }>,
        comments_discussion: parseCommentsDiscussion(row.comments_discussion_json),
        created_at: row.created_at ? String(row.created_at) : undefined,
        updated_at: row.updated_at ? String(row.updated_at) : undefined,
      },
      effective.obsidianVaultFolder ?? 'RepoRadar',
    );
    const res = await putObsidianVaultNote(
      {
        apiUrl: effective.obsidianApiUrl ?? '',
        apiKey: effective.obsidianApiKey ?? '',
        vaultFolder: effective.obsidianVaultFolder ?? 'RepoRadar',
        fetchImpl: deps.fetchImpl,
      },
      note.path,
      note.markdown,
    );
    return c.json({ ...res, entities: note.entities }, res.ok ? 200 : 502);
  });

  return router;
}
