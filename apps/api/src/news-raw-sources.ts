import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { Hono } from 'hono';
import {
  extractYoutubeChannelId,
  fetchNewsSource,
  isYoutubeHandlePageUrl,
  normalizeRedditTopOrHotUrl,
  resolveYoutubeChannelFeedUrl,
  type DispatchFetchOptions,
} from '../../../worker/news/fetchers/index.js';
import { detectEditorialProfile } from '../../../worker/news/profiles.js';
import { enrichClusterDraftFromWeb } from '../../../worker/news/pipeline.js';
import { assertPublicHttpUrl } from '../../../worker/news/safe-fetch.js';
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
} from '../../../worker/news/types.js';
import type { AppConfig } from './config.js';
import {
  buildScrubSecretsFromConfig,
  buildSummarizeOptionsFromConfig,
  getEffectiveConfig,
} from './settings.js';
import {
  createSourceSchema,
  errorMessage,
  mapSourceRow,
  normalizeEnabled,
  promoteRawItemsSchema,
  reorderSourcesSchema,
  updateSourceSchema,
  urlErrorCode,
  type NewsRouterDeps,
  type Row,
} from './news-helpers.js';

export function registerNewsRawAndSourceRoutes(
  router: Hono,
  db: Database.Database,
  config: AppConfig,
  deps: NewsRouterDeps = {},
): void {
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
        const sumRes = await summarizer(
          draft,
          buildSummarizeOptionsFromConfig(effective, { signal: c.req.raw.signal }),
        );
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
}
