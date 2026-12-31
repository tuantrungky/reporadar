import type Database from 'better-sqlite3';
import { Hono } from 'hono';
import { z } from 'zod';
import type { DispatchFetchOptions } from '../../../worker/news/fetchers/index.js';
import { decodeXmlEntities } from '../../../worker/news/fetchers/rss.js';
import { ingestManualNewsLink } from '../../../worker/news/ingest.js';
import {
  buildNewsChatDocument,
  DeepChatRequestSchema,
  runDeepChatWithStrata,
} from '../../../worker/news/chat.js';
import { NewsCommentSchema } from '../../../worker/news/comments.js';
import { normalizeNewsTags } from '../../../worker/news/profiles.js';
import {
  buildNewsObsidianNote,
  putObsidianVaultNote,
} from '../../../worker/obsidian/export.js';
import { findRelatedNewsClusters } from '../../../worker/news/related.js';
import { buildCineticNewsBrief } from '../../../worker/video/cinetic-brief.js';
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
  NewsRegion,
  NewsTrustLevel,
} from '../../../worker/news/types.js';
import type { AppConfig } from './config.js';
import {
  executeNewsSyncRun,
  getNewsSyncStatus,
  requestNewsSyncStop,
} from './scheduler.js';
import {
  buildScrubSecretsFromConfig,
  buildSummarizeOptionsFromConfig,
  formatCronScheduleTimes,
  getEffectiveConfig,
} from './settings.js';
import { buildSafeFtsQuery } from './knowledge-search.js';
import {
  bulkClusterStatusSchema,
  CLUSTER_STATUS_VALUES,
  clusterStatusSchema,
  errorMessage,
  manualIngestSchema,
  mapClusterRow,
  parseCommentsDiscussion,
  parseDeepAnalysis,
  parseSafeJsonArray,
  parseSourceLinks,
  toBoolean,
  urlErrorCode,
  type NewsRouterDeps,
  type Row,
} from './news-helpers.js';
import { registerNewsBulkRoutes } from './news-bulk.js';
import { registerNewsRawAndSourceRoutes } from './news-raw-sources.js';

export type { NewsRouterDeps } from './news-helpers.js';
export {
  getNewsBulkTaskStatus,
  requestNewsBulkTaskStop,
  type NewsBulkTaskStatus,
} from './news-bulk.js';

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
      extraSecrets: buildScrubSecretsFromConfig(effective),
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
          summarizeOptions: buildSummarizeOptionsFromConfig(effective),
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
            extraSecrets: buildScrubSecretsFromConfig(effective),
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

  registerNewsBulkRoutes(router, db, config, deps);
  registerNewsRawAndSourceRoutes(router, db, config, deps);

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
