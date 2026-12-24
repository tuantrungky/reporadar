import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { clusterNewsItems, type ClusterableNewsItem, type NewsClusterDraft } from './clustering.js';
import { fetchNewsSource, type DispatchFetchOptions } from './fetchers/index.js';
import { decideClusterStatus } from './publish-gate.js';
import { SafeFetchError } from './safe-fetch.js';
import { evaluateAiSlopMedia } from './slop-filter.js';
import {
  buildFallbackClusterSummary,
  selectClustersForRun,
  summarizeNewsClusterWithStrata,
  type NewsClusterSummary,
  type SummarizeNewsClusterResult,
  type SummarizeNewsOptions,
} from './summarizer.js';
import type {
  NewsMediaType,
  NewsRegion,
  NewsSourceKind,
  NewsSourceRecord,
  NewsTrustLevel,
  NormalizedNewsItem,
} from './types.js';

export type NewsSyncPhase =
  | 'idle'
  | 'fetching'
  | 'clustering'
  | 'summarizing'
  | 'publishing'
  | 'done'
  | 'error';

export interface NewsSyncProgress {
  running: boolean;
  phase: NewsSyncPhase;
  sourceIndex: number;
  sourceTotal: number;
  currentSourceName: string;
  currentSourceKind: string;
  clusterIndex: number;
  clusterTotal: number;
  currentClusterTitle: string;
  sourcesOk: number;
  sourcesFailed: number;
  itemsKept: number;
  itemsSkippedOld: number;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  recentLogs: string[];
}

export interface NewsSyncPipelineOptions {
  now?: Date;
  maxClusters?: number;
  maxVideos?: number;
  maxItemAgeHours?: number;
  similarityThreshold?: number;
  vnWindowHours?: number;
  ttlDays?: number;
  rateLimitMs?: number;
  retryDelayMs?: number;
  maxRetries?: number;
  sleepFn?: (ms: number) => Promise<void>;
  onProgress?: (progress: NewsSyncProgress) => void;
  fetchOptions?: DispatchFetchOptions;
  summarizeOptions?: SummarizeNewsOptions;
  sourceFetcher?: (
    source: NewsSourceRecord,
    options?: DispatchFetchOptions,
  ) => Promise<NormalizedNewsItem[]>;
  clusterSummarizer?: (
    cluster: NewsClusterDraft,
    options?: SummarizeNewsOptions,
  ) => Promise<SummarizeNewsClusterResult>;
}

export interface NewsSyncPipelineResult {
  sourcesScanned: number;
  sourcesFailed: number;
  itemsIngested: number;
  itemsSkippedOld: number;
  clustersCreated: number;
  publishedCount: number;
  pendingCount: number;
  hiddenCount: number;
  slopFilteredCount: number;
  expiredCount: number;
  notes: string[];
}

interface DbNewsItemWithSource {
  id: string;
  source_id: string;
  external_id: string | null;
  url: string;
  canonical_url: string;
  title: string;
  summary_raw: string;
  media_type: NewsMediaType;
  thumbnail_url: string | null;
  embed_url: string | null;
  engagement_score: number;
  region: NewsRegion;
  published_at: string | null;
  fetched_at: string;
  cluster_id: string | null;
  is_manual: number;
  source_kind: NewsSourceKind | null;
  source_weight: number | null;
}

const DEFAULT_MAX_CLUSTERS = 8;
const DEFAULT_MAX_VIDEOS = 4;
const DEFAULT_MAX_ITEM_AGE_HOURS = 72;
const DEFAULT_VN_WINDOW_HOURS = 72;
const DEFAULT_TTL_DAYS = 7;
const DEFAULT_POLITE_DELAY_MS = 5_000;
const MAX_RECENT_LOGS = 12;

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

function isTransientFetchError(err: unknown): boolean {
  if (err instanceof SafeFetchError) {
    if (err.code === 'TIMEOUT') return true;
    if (
      err.code === 'HTTP_ERROR' &&
      (err.status === 429 || err.status === 502 || err.status === 503 || err.status === 504)
    ) {
      return true;
    }
    return false;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /\b(?:429|502|503|504|timeout|aborted|ECONNRESET|ETIMEDOUT)\b/i.test(msg);
}

function isPoliteGroupKind(kind: NewsSourceKind): kind is 'youtube' | 'reddit' {
  return kind === 'youtube' || kind === 'reddit';
}

function isItemTooOld(
  item: NormalizedNewsItem,
  cutoffMs: number,
): boolean {
  if (!item.published_at) return false;
  const parsed = Date.parse(item.published_at);
  if (!Number.isFinite(parsed)) return false;
  return parsed < cutoffMs;
}

export async function runNewsSyncPipeline(
  db: Database.Database,
  options: NewsSyncPipelineOptions = {},
): Promise<NewsSyncPipelineResult> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const maxClusters =
    options.maxClusters ?? options.summarizeOptions?.maxClusters ?? DEFAULT_MAX_CLUSTERS;
  const maxVideos = options.maxVideos ?? options.summarizeOptions?.maxVideos ?? DEFAULT_MAX_VIDEOS;
  const maxItemAgeHours = Math.max(1, options.maxItemAgeHours ?? DEFAULT_MAX_ITEM_AGE_HOURS);
  const vnWindowHours = options.vnWindowHours ?? DEFAULT_VN_WINDOW_HOURS;
  const ttlDays = options.ttlDays ?? DEFAULT_TTL_DAYS;
  const rateLimitMs = options.rateLimitMs ?? DEFAULT_POLITE_DELAY_MS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_POLITE_DELAY_MS;
  const sleepFn = options.sleepFn ?? defaultSleep;
  const sourceFetcher = options.sourceFetcher ?? fetchNewsSource;
  const clusterSummarizer = options.clusterSummarizer ?? summarizeNewsClusterWithStrata;

  const progress: NewsSyncProgress = {
    running: true,
    phase: 'fetching',
    sourceIndex: 0,
    sourceTotal: 0,
    currentSourceName: '',
    currentSourceKind: '',
    clusterIndex: 0,
    clusterTotal: 0,
    currentClusterTitle: '',
    sourcesOk: 0,
    sourcesFailed: 0,
    itemsKept: 0,
    itemsSkippedOld: 0,
    startedAt: nowIso,
    finishedAt: null,
    lastError: null,
    recentLogs: [],
  };

  const pushLog = (line: string) => {
    progress.recentLogs = [...progress.recentLogs, line].slice(-MAX_RECENT_LOGS);
  };
  const emitProgress = () => {
    options.onProgress?.({
      ...progress,
      recentLogs: [...progress.recentLogs],
    });
  };

  const notes: string[] = [];
  let sourcesScanned = 0;
  let sourcesFailed = 0;
  let itemsIngested = 0;
  let itemsSkippedOld = 0;

  // 1. Mark expired clusters hidden
  const expiredRes = db
    .prepare(
      `UPDATE news_clusters SET status = 'hidden', updated_at = ? WHERE expires_at < ? AND status != 'hidden'`,
    )
    .run(nowIso, nowIso);
  const expiredCount = expiredRes.changes;

  // 2. Poll enabled news_sources with polite per-kind delays, 1 transient retry & error isolation
  const rawSources = db
    .prepare(`SELECT * FROM news_sources WHERE enabled = 1 ORDER BY weight DESC, id ASC`)
    .all() as NewsSourceRecord[];
  const sources = rawSources.filter((s) => s.kind !== 'manual');
  progress.sourceTotal = sources.length;
  emitProgress();

  const findExistingItem = db.prepare(`SELECT id FROM news_items WHERE url = ?`);
  const insertOrUpdateItem = db.prepare(`
    INSERT INTO news_items (
      id, source_id, external_id, url, canonical_url, title, summary_raw,
      media_type, thumbnail_url, embed_url, engagement_score, region,
      published_at, fetched_at, cluster_id, is_manual
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)
    ON CONFLICT(url) DO UPDATE SET
      engagement_score = MAX(news_items.engagement_score, excluded.engagement_score),
      thumbnail_url = COALESCE(news_items.thumbnail_url, excluded.thumbnail_url),
      embed_url = COALESCE(news_items.embed_url, excluded.embed_url),
      fetched_at = excluded.fetched_at
  `);
  const markSourceOk = db.prepare(
    `UPDATE news_sources SET last_fetched_at = ?, last_error = NULL WHERE id = ?`,
  );
  const markSourceErr = db.prepare(`UPDATE news_sources SET last_error = ? WHERE id = ?`);

  const lastPolledAtByKind: Partial<Record<'youtube' | 'reddit', number>> = {};
  const itemCutoffMs = now.getTime() - maxItemAgeHours * 3_600_000;

  for (let i = 0; i < sources.length; i += 1) {
    const source = sources[i]!;
    sourcesScanned += 1;
    progress.phase = 'fetching';
    progress.sourceIndex = i + 1;
    progress.currentSourceName = source.name;
    progress.currentSourceKind = source.kind;
    emitProgress();

    if (isPoliteGroupKind(source.kind) && rateLimitMs > 0) {
      const prevAt = lastPolledAtByKind[source.kind];
      if (prevAt !== undefined) {
        const elapsed = Date.now() - prevAt;
        const waitMs = rateLimitMs - elapsed;
        if (waitMs > 0) {
          pushLog(`Chờ ${Math.ceil(waitMs / 1000)}s trước khi đọc ${source.name}`);
          emitProgress();
          await sleepFn(waitMs);
        }
      }
      lastPolledAtByKind[source.kind] = Date.now();
    }

    const maxRetries =
      options.maxRetries ?? (source.kind === 'youtube' ? 2 : 1);
    const fetchWithOneRetry = async (): Promise<NormalizedNewsItem[]> => {
      let attempt = 0;
      while (true) {
        try {
          return await sourceFetcher(source, options.fetchOptions);
        } catch (err) {
          if (attempt >= maxRetries || !isTransientFetchError(err)) {
            throw err;
          }
          attempt += 1;
          pushLog(
            `${source.name}: gặp lỗi tạm thời, thử lại lần ${attempt}/${maxRetries} sau ${Math.ceil(retryDelayMs / 1000)}s`,
          );
          emitProgress();
          if (retryDelayMs > 0) {
            await sleepFn(retryDelayMs);
          }
          if (isPoliteGroupKind(source.kind)) {
            lastPolledAtByKind[source.kind] = Date.now();
          }
        }
      }
    };

    try {
      const fetched = await fetchWithOneRetry();
      let keptForSource = 0;
      let skippedForSource = 0;

      const tx = db.transaction(() => {
        for (const item of fetched) {
          if (isItemTooOld(item, itemCutoffMs)) {
            itemsSkippedOld += 1;
            skippedForSource += 1;
            continue;
          }
          keptForSource += 1;
          const existing = findExistingItem.get(item.url) as { id: string } | undefined;
          const itemId = existing?.id ?? `ni-${crypto.randomUUID().slice(0, 12)}`;
          insertOrUpdateItem.run(
            itemId,
            item.source_id,
            item.external_id,
            item.url,
            item.canonical_url,
            item.title,
            item.summary_raw,
            item.media_type,
            item.thumbnail_url,
            item.embed_url,
            item.engagement_score,
            item.region,
            item.published_at,
            nowIso,
          );
          if (!existing) {
            itemsIngested += 1;
          }
        }
        markSourceOk.run(nowIso, source.id);
      });
      tx();

      progress.sourcesOk += 1;
      progress.itemsKept += keptForSource;
      progress.itemsSkippedOld = itemsSkippedOld;
      pushLog(`${source.name}: giữ ${keptForSource} tin (bỏ ${skippedForSource} cũ)`);
      emitProgress();
    } catch (err) {
      sourcesFailed += 1;
      progress.sourcesFailed = sourcesFailed;
      const errMsg = (err instanceof Error ? err.message : String(err)).slice(0, 400);
      progress.lastError = `${source.name}: ${errMsg}`;
      markSourceErr.run(errMsg, source.id);
      notes.push(`${source.id}: ${errMsg}`);
      pushLog(`Lỗi ${source.name}: ${errMsg.slice(0, 80)}`);
      emitProgress();
    }
  }

  // 3. Load unclustered fresh intl items + recent VN items (within vnWindowHours) from DB
  progress.phase = 'clustering';
  emitProgress();

  const intlCutoffIso = new Date(itemCutoffMs).toISOString();
  const vnCutoffIso = new Date(now.getTime() - vnWindowHours * 3_600_000).toISOString();
  const dbRows = db
    .prepare(`
      SELECT
        i.*,
        s.kind AS source_kind,
        s.weight AS source_weight
      FROM news_items i
      LEFT JOIN news_sources s ON s.id = i.source_id
      WHERE (
        i.region != 'vn'
        AND i.cluster_id IS NULL
        AND (i.published_at IS NULL OR i.published_at >= ?)
      )
      OR (
        i.region = 'vn'
        AND (i.published_at IS NULL OR i.published_at >= ? OR i.fetched_at >= ?)
      )
    `)
    .all(intlCutoffIso, vnCutoffIso, vnCutoffIso) as DbNewsItemWithSource[];

  let slopFilteredCount = 0;
  const clusterable: ClusterableNewsItem[] = dbRows.map((row) => {
    const baseItem: NormalizedNewsItem = {
      source_id: row.source_id,
      external_id: row.external_id,
      url: row.url,
      canonical_url: row.canonical_url,
      title: row.title,
      summary_raw: row.summary_raw,
      media_type: row.media_type,
      thumbnail_url: row.thumbnail_url,
      embed_url: row.embed_url,
      engagement_score: row.engagement_score,
      region: row.region,
      published_at: row.published_at,
    };
    const isSlop = row.region !== 'vn' && evaluateAiSlopMedia(baseItem).isAiSlop;
    if (isSlop) slopFilteredCount += 1;

    return {
      ...baseItem,
      id: row.id,
      source_kind: row.source_kind ?? (row.is_manual ? 'manual' : 'rss'),
      source_weight: row.source_weight ?? 1.0,
      is_ai_slop: isSlop,
      is_manual: row.is_manual === 1,
    };
  });

  // 4. Cluster & select capped candidates
  const drafts = clusterNewsItems(clusterable, {
    similarityThreshold: options.similarityThreshold,
    vnWindowHours,
    now,
  });

  const existingClusterRows = db
    .prepare(`SELECT id FROM news_clusters`)
    .all() as Array<{ id: string }>;
  const existingClusterIds = new Set(existingClusterRows.map((r) => r.id));

  const freshDrafts = drafts.filter((d) => !existingClusterIds.has(d.id));
  const selected = selectClustersForRun(freshDrafts, { maxClusters, maxVideos });
  const slopVideos = freshDrafts.filter(
    (d) => d.primary_media_type === 'video' && d.is_ai_slop_media,
  );

  let clustersCreated = 0;
  let publishedCount = 0;
  let pendingCount = 0;
  let hiddenCount = 0;
  const expiresAtIso = new Date(now.getTime() + ttlDays * 86_400_000).toISOString();

  const upsertCluster = db.prepare(`
    INSERT INTO news_clusters (
      id, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level,
      importance_score, vn_gap_estimate, safety_ok, is_ai_slop_media,
      primary_media_type, hero_image_url, video_embed_url, source_links_json,
      status, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      headline_vi = excluded.headline_vi,
      summary_vi = excluded.summary_vi,
      detail_vi = excluded.detail_vi,
      takeaway_vi = excluded.takeaway_vi,
      category = excluded.category,
      trust_level = excluded.trust_level,
      importance_score = excluded.importance_score,
      vn_gap_estimate = excluded.vn_gap_estimate,
      safety_ok = excluded.safety_ok,
      is_ai_slop_media = excluded.is_ai_slop_media,
      hero_image_url = COALESCE(excluded.hero_image_url, news_clusters.hero_image_url),
      video_embed_url = COALESCE(excluded.video_embed_url, news_clusters.video_embed_url),
      source_links_json = excluded.source_links_json,
      status = excluded.status,
      expires_at = excluded.expires_at,
      updated_at = excluded.updated_at
  `);
  const linkItemToCluster = db.prepare(`UPDATE news_items SET cluster_id = ? WHERE id = ?`);

  const persistCluster = (
    draft: NewsClusterDraft,
    summary: NewsClusterSummary,
    trustLevel: NewsTrustLevel,
  ) => {
    const status = decideClusterStatus({
      safety_ok: summary.safety_ok,
      is_ai_slop_media: draft.is_ai_slop_media,
      importance_score: summary.importance_score,
      trust_level: trustLevel,
      has_manual_item: draft.has_manual_item,
    });

    db.transaction(() => {
      upsertCluster.run(
        draft.id,
        summary.headline_vi,
        summary.summary_vi,
        summary.detail_vi || summary.summary_vi,
        summary.takeaway_vi,
        summary.category,
        trustLevel,
        summary.importance_score,
        draft.vn_gap_estimate,
        summary.safety_ok ? 1 : 0,
        draft.is_ai_slop_media ? 1 : 0,
        draft.primary_media_type,
        draft.hero_image_url,
        draft.video_embed_url,
        JSON.stringify(draft.source_links),
        status,
        expiresAtIso,
        nowIso,
        nowIso,
      );
      for (const item of draft.items) {
        if (item.id) {
          linkItemToCluster.run(draft.id, item.id);
        }
      }
    })();

    clustersCreated += 1;
    if (status === 'published') publishedCount += 1;
    else if (status === 'pending') pendingCount += 1;
    else hiddenCount += 1;
  };

  progress.phase = 'summarizing';
  progress.clusterTotal = selected.length;
  emitProgress();

  let fallbackCount = 0;
  for (let i = 0; i < selected.length; i += 1) {
    const draft = selected[i]!;
    progress.clusterIndex = i + 1;
    progress.currentClusterTitle = draft.primary_title;
    emitProgress();

    let summary: NewsClusterSummary;
    if (draft.is_ai_slop_media) {
      summary = buildFallbackClusterSummary(draft);
    } else {
      const res = await clusterSummarizer(draft, options.summarizeOptions);
      summary = res.summary;
      if (res.usedFallback) {
        fallbackCount += 1;
        const reason = (res.error ?? 'lỗi không rõ').slice(0, 120);
        notes.push(`strata(${draft.id}): ${res.error ?? reason}`);
        pushLog(`Strata dự phòng (${i + 1}/${selected.length}): ${reason}`);
        emitProgress();
      }
    }

    const finalTrust: NewsTrustLevel =
      draft.trust_level === 'rumor' || summary.trust_level === 'rumor'
        ? 'rumor'
        : draft.trust_level;

    persistCluster(draft, summary, finalTrust);
  }

  for (const draft of slopVideos) {
    const summary = buildFallbackClusterSummary(draft);
    persistCluster(draft, summary, draft.trust_level);
  }

  progress.running = false;
  progress.phase = 'done';
  progress.finishedAt = new Date().toISOString();
  const fallbackNote = fallbackCount > 0 ? `, ${fallbackCount} dự phòng` : '';
  pushLog(
    `Hoàn tất: ${clustersCreated} cụm (${publishedCount} đã đăng, ${pendingCount} chờ duyệt${fallbackNote})`,
  );
  emitProgress();

  return {
    sourcesScanned,
    sourcesFailed,
    itemsIngested,
    itemsSkippedOld,
    clustersCreated,
    publishedCount,
    pendingCount,
    hiddenCount,
    slopFilteredCount,
    expiredCount,
    notes,
  };
}
