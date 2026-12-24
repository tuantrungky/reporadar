import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  fetchNewsSource,
  type DispatchFetchOptions,
} from '../../../worker/news/fetchers/index.js';
import { ingestManualNewsLink, type ManualIngestDeps } from '../../../worker/news/ingest.js';
import {
  NewsDeepAnalysisSchema,
  runNewsDeepDive,
  type NewsDeepAnalysis,
} from '../../../worker/news/deep-dive.js';
import type {
  NewsSyncPipelineOptions,
  NewsSyncPipelineResult,
} from '../../../worker/news/pipeline.js';
import { assertPublicHttpUrl, SafeFetchError } from '../../../worker/news/safe-fetch.js';
import {
  buildPublicNewsSnapshot,
  publishNewsSnapshotToVercel,
} from '../../../worker/publish/news.js';
import type {
  NewsClusterStatus,
  NewsMediaType,
  NewsRegion,
  NewsSourceKind,
  NewsSourceRecord,
  NewsTrustLevel,
} from '../../../worker/news/types.js';
import type { AppConfig } from './config.js';
import { executeNewsSyncRun, getNewsSyncStatus } from './scheduler.js';
import { formatCronScheduleTimes, getEffectiveConfig } from './settings.js';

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
  enabled: enabledSchema.optional(),
  region: regionSchema,
});

const updateSourceSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  kind: sourceKindSchema.optional(),
  url: z.string().trim().min(1).max(1000).optional(),
  channel_id: z.string().trim().max(120).nullable().optional(),
  weight: z.number().min(0.1).max(5).optional(),
  enabled: enabledSchema.optional(),
  region: regionSchema.optional(),
});

const manualIngestSchema = z.object({
  url: z.string().trim().url().max(2000),
  pastedText: z.string().max(8000).optional(),
  titleHint: z.string().max(300).optional(),
});

const bulkClusterStatusSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
  status: clusterStatusSchema,
});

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

function mapClusterRow(row: Row | undefined) {
  if (!row) return null;
  const deepEngine =
    row.deep_engine === 'strata' || row.deep_engine === 'fallback' ? row.deep_engine : null;
  return {
    id: String(row.id),
    headline_vi: String(row.headline_vi ?? ''),
    summary_vi: String(row.summary_vi ?? ''),
    detail_vi: String(row.detail_vi ?? ''),
    takeaway_vi: String(row.takeaway_vi ?? ''),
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

      const now = new Date().toISOString();

      const countWhere: string[] = [];
      const countParams: unknown[] = [];
      if (!includeExpired) {
        countWhere.push('(expires_at IS NULL OR expires_at >= ?)');
        countParams.push(now);
      }
      const countSql = `SELECT status, COUNT(*) AS count FROM news_clusters${
        countWhere.length > 0 ? ` WHERE ${countWhere.join(' AND ')}` : ''
      } GROUP BY status`;
      const countRows = db.prepare(countSql).all(...countParams) as Array<{
        status: string | null;
        count: number;
      }>;
      const counts = { published: 0, pending: 0, hidden: 0 };
      for (const row of countRows) {
        if (row.status === 'published') counts.published += Number(row.count ?? 0);
        else if (row.status === 'pending') counts.pending += Number(row.count ?? 0);
        else if (row.status === 'hidden') counts.hidden += Number(row.count ?? 0);
      }

      const where: string[] = [];
      const params: unknown[] = [];
      if (!includeExpired) {
        where.push('(expires_at IS NULL OR expires_at >= ?)');
        params.push(now);
      }
      if (status) {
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
      if (q) {
        where.push(
          "(LOWER(COALESCE(headline_vi, '')) LIKE ? OR LOWER(COALESCE(summary_vi, '')) LIKE ? OR LOWER(COALESCE(takeaway_vi, '')) LIKE ?)",
        );
        const like = `%${q.toLowerCase()}%`;
        params.push(like, like, like);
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

  router.post('/sync', async (c) => {
    try {
      let options: NewsSyncPipelineOptions | undefined;
      if (deps.fetchImpl || deps.dnsLookup) {
        const fetchOptions: DispatchFetchOptions = {};
        if (deps.fetchImpl) fetchOptions.fetchImpl = deps.fetchImpl;
        if (deps.dnsLookup) fetchOptions.dnsLookup = deps.dnsLookup;
        options = { fetchOptions };
      }

      const result: NewsSyncPipelineResult = await executeNewsSyncRun(db, config, options);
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
      return c.json({ ok: true, ...result }, 201);
    } catch (err) {
      if (err instanceof SafeFetchError) {
        return c.json({ ok: false, error: err.message, code: err.code }, 400);
      }
      return c.json({ ok: false, error: errorMessage(err) }, 500);
    }
  });

  router.get('/sources', (c) => {
    try {
      const rows = db
        .prepare(
          `SELECT ns.*, (SELECT COUNT(*) FROM news_items ni WHERE ni.source_id = ns.id) AS item_count
           FROM news_sources ns
           ORDER BY ns.region ASC, ns.weight DESC, ns.name ASC`,
        )
        .all() as Row[];
      const items = rows.map((row) => mapSourceRow(row));
      return c.json({ items });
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

    if (data.kind !== 'manual') {
      try {
        assertPublicHttpUrl(data.url);
      } catch (err) {
        return c.json({ ok: false, error: errorMessage(err), code: urlErrorCode(err) }, 400);
      }
    }

    try {
      const id = `src-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, enabled, region, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        data.name,
        data.kind,
        data.url,
        data.channel_id ?? null,
        data.weight ?? 1.0,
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
      const nextUrl = (data.url ?? existing.url) as string;

      if (nextKind !== 'manual' && (data.url !== undefined || data.kind !== undefined)) {
        try {
          assertPublicHttpUrl(nextUrl);
        } catch (err) {
          return c.json({ ok: false, error: errorMessage(err), code: urlErrorCode(err) }, 400);
        }
      }

      const columns: Array<keyof typeof data> = [
        'name',
        'kind',
        'url',
        'channel_id',
        'weight',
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
      };
      if (deps.fetchImpl) options.fetchImpl = deps.fetchImpl;
      if (deps.dnsLookup) options.dnsLookup = deps.dnsLookup;

      const items = await fetchNewsSource(source, options);
      return c.json({
        ok: true,
        count: items.length,
        sampleTitles: items.slice(0, 5).map((item) => item.title),
        latencyMs: Date.now() - start,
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

  return router;
}
