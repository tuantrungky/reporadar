import type Database from 'better-sqlite3';
import type { Hono } from 'hono';
import { z } from 'zod';
import type { DispatchFetchOptions } from '../../../worker/news/fetchers/index.js';
import { decodeXmlEntities } from '../../../worker/news/fetchers/rss.js';
import { runNewsDeepDive } from '../../../worker/news/deep-dive.js';
import {
  discussCommentsWithStrata,
  fetchTopCommentsForUrl,
  NewsCommentSchema,
} from '../../../worker/news/comments.js';
import { detectEditorialProfile } from '../../../worker/news/profiles.js';
import {
  enrichClusterDraftFromWeb,
} from '../../../worker/news/pipeline.js';
import {
  summarizeNewsClusterWithStrata,
  type NewsClusterSummary,
} from '../../../worker/news/summarizer.js';
import type { NewsClusterDraft } from '../../../worker/news/clustering.js';
import type {
  NewsMediaType,
  NewsRegion,
  NewsSourceKind,
  NewsTrustLevel,
} from '../../../worker/news/types.js';
import type { AppConfig } from './config.js';
import {
  buildSummarizeOptionsFromConfig,
  getEffectiveConfig,
} from './settings.js';
import {
  errorMessage,
  mapClusterRow,
  parseSourceLinks,
  toBoolean,
  type NewsRouterDeps,
  type Row,
} from './news-helpers.js';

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

export function registerNewsBulkRoutes(
  router: Hono,
  db: Database.Database,
  config: AppConfig,
  deps: NewsRouterDeps = {},
): void {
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
    const sumRes = await summarizer(draft, buildSummarizeOptionsFromConfig(effective, { signal }));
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
}
