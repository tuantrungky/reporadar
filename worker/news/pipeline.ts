import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { fetchAndExtractArticle } from './article-extract.js';
import { extractYoutubeVideoIdFromUrl, isRedditUrl } from './comments.js';
import {
  clusterNewsItems,
  clusterVnNewsItems,
  type ClusterableNewsItem,
  type NewsClusterDraft,
} from './clustering.js';
import {
  extractRedditTopPeriod,
  fetchNewsSource,
  type DispatchFetchOptions,
} from './fetchers/index.js';
import { decideClusterStatus } from './publish-gate.js';
import { fetchRedditPostEnrichment } from './reddit-media.js';
import { SafeFetchError } from './safe-fetch.js';
import { evaluateAiSlopMedia } from './slop-filter.js';
import { fetchYoutubeTranscript } from './youtube-transcript.js';
import { detectEditorialProfile } from './profiles.js';
import { findRelatedNewsClusters, type RelatedNewsCandidate } from './related.js';
import {
  applyHybridImportanceScore,
  buildFallbackClusterSummary,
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
  cancelled?: boolean;
}

export interface NewsSyncPipelineOptions {
  now?: Date;
  maxClusters?: number;
  maxVideos?: number;
  maxItemAgeHours?: number;
  regions?: NewsRegion[];
  similarityThreshold?: number;
  vnWindowHours?: number;
  ttlDays?: number;
  rawPruneDays?: number;
  publishThresholds?: { intl?: number; vn?: number; reddit?: number };
  rateLimitMs?: number;
  retryDelayMs?: number;
  maxRetries?: number;
  enrichArticles?: boolean;
  signal?: AbortSignal;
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
  author: string | null;
  media_type: NewsMediaType;
  thumbnail_url: string | null;
  embed_url: string | null;
  engagement_score: number;
  region: NewsRegion;
  published_at: string | null;
  fetched_at: string;
  cluster_id: string | null;
  is_manual: number;
  source_name: string | null;
  source_kind: NewsSourceKind | null;
  source_weight: number | null;
  source_sort_order: number | null;
}

const DEFAULT_MAX_CLUSTERS = 8;
const DEFAULT_MAX_VIDEOS = 4;
const DEFAULT_MAX_ITEM_AGE_HOURS = 72;
const DEFAULT_VN_WINDOW_HOURS = 72;
const DEFAULT_TTL_DAYS = 7;
const DEFAULT_RAW_PRUNE_DAYS = 14;
const DEFAULT_POLITE_DELAY_MS = 5_000;
const MAX_RECENT_LOGS = 12;

/**
 * Selects up to `maxArticles` articles + `maxVideos` videos using round-robin
 * across sources ordered by priority (`source_sort_order`), falling back to
 * `intl_heat_score DESC` within each source so noisy feeds cannot monopolize
 * the Strata summarization budget.
 */
function selectFairClustersForRun(
  clusters: NewsClusterDraft[],
  options: { maxClusters: number; maxVideos: number },
): NewsClusterDraft[] {
  const maxArticles = Math.max(0, options.maxClusters);
  const maxVideos = Math.max(0, options.maxVideos);

  const pickRoundRobin = (pool: NewsClusterDraft[], limit: number): NewsClusterDraft[] => {
    if (limit <= 0 || pool.length === 0) return [];
    const bySource = new Map<string, { order: number; items: NewsClusterDraft[] }>();
    for (const draft of pool) {
      const primary = draft.items[0];
      const key = primary?.source_id ?? draft.id;
      const order = primary?.source_sort_order ?? 100;
      const bucket = bySource.get(key) ?? { order, items: [] };
      bucket.order = Math.min(bucket.order, order);
      bucket.items.push(draft);
      bySource.set(key, bucket);
    }

    const orderedBuckets = [...bySource.values()].sort((a, b) => a.order - b.order);
    for (const bucket of orderedBuckets) {
      bucket.items.sort((a, b) => b.intl_heat_score - a.intl_heat_score);
    }

    const picked: NewsClusterDraft[] = [];
    let round = 0;
    while (picked.length < limit) {
      let addedInRound = false;
      for (const bucket of orderedBuckets) {
        const candidate = bucket.items[round];
        if (!candidate) continue;
        picked.push(candidate);
        addedInRound = true;
        if (picked.length >= limit) break;
      }
      if (!addedInRound) break;
      round += 1;
    }
    return picked;
  };

  const videos = pickRoundRobin(
    clusters.filter((c) => c.primary_media_type === 'video' && !c.is_ai_slop_media),
    maxVideos,
  );
  const articles = pickRoundRobin(
    clusters.filter((c) => c.primary_media_type !== 'video'),
    maxArticles,
  );

  const seen = new Map<string, NewsClusterDraft>();
  for (const draft of [...articles, ...videos]) {
    if (!seen.has(draft.id)) seen.set(draft.id, draft);
  }
  return [...seen.values()].sort((a, b) => b.intl_heat_score - a.intl_heat_score);
}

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

export async function enrichClusterDraftFromWeb(
  db: Database.Database,
  draft: NewsClusterDraft,
  options: {
    fetchImpl?: typeof fetch;
    dnsLookup?: DispatchFetchOptions['dnsLookup'];
    skipDnsCheck?: boolean;
    signal?: AbortSignal;
    maxArticles?: number;
    forceRefreshMedia?: boolean;
  } = {},
): Promise<{ enrichedTextCount: number; foundHeroImage: boolean; youtubeTranscriptFound: boolean }> {
  const maxArticles = Math.max(1, Math.min(3, options.maxArticles ?? (draft.region === 'vn' ? 1 : 2)));
  const targets = draft.items.slice(0, maxArticles);
  let enrichedTextCount = 0;
  let foundHeroImage = false;
  let youtubeTranscriptFound = false;

  const collectedImages: string[] = [...(draft.media_images ?? [])];
  const seenImages = new Set(collectedImages.map((u) => u.toLowerCase()));
  const pushImage = (url: string | null | undefined) => {
    const clean = (url ?? '').trim();
    if (!clean || !/^https?:\/\//i.test(clean) || collectedImages.length >= 12) return;
    const key = clean.split('#')[0]!.toLowerCase();
    if (seenImages.has(key)) return;
    seenImages.add(key);
    collectedImages.push(clean);
  };
  if (draft.hero_image_url) pushImage(draft.hero_image_url);

  const collectedVideos: Array<{ url: string; title?: string; platform?: string }> = [
    ...(draft.media_videos ?? []),
  ];
  const seenVideos = new Set(collectedVideos.map((v) => v.url.toLowerCase()));
  const pushVideo = (v: { url: string; title?: string; platform?: string } | null | undefined) => {
    if (!v || !v.url || !/^https?:\/\//i.test(v.url) || collectedVideos.length >= 8) return;
    const key = v.url.toLowerCase();
    if (seenVideos.has(key)) return;
    seenVideos.add(key);
    collectedVideos.push(v);
  };

  const updateItemStmt = db.prepare(`
    UPDATE news_items
    SET summary_raw = CASE WHEN LENGTH(?) > LENGTH(COALESCE(summary_raw, '')) THEN ? ELSE summary_raw END,
        thumbnail_url = COALESCE(thumbnail_url, ?)
    WHERE id = ?
  `);
  const forceUpdateItemMediaStmt = db.prepare(`
    UPDATE news_items
    SET summary_raw = CASE WHEN ? != '' THEN ? ELSE summary_raw END,
        thumbnail_url = COALESCE(?, thumbnail_url),
        embed_url = COALESCE(?, embed_url),
        media_type = COALESCE(?, media_type)
    WHERE id = ?
  `);

  for (const item of targets) {
    if (options.signal?.aborted) break;

    // YouTube-specific enrichment: pull video transcript/captions instead of relying on empty Atom descriptions
    const ytVideoId = extractYoutubeVideoIdFromUrl(item.url);
    if (item.source_kind === 'youtube' || ytVideoId) {
      const yt = await fetchYoutubeTranscript(item.url, {
        fetchImpl: options.fetchImpl,
        dnsLookup: options.dnsLookup,
        skipDnsCheck: options.skipDnsCheck,
        signal: options.signal,
      }).catch(() => null);

      if (yt) {
        item.media_type = 'video';
        item.embed_url = yt.embedUrl;
        draft.primary_media_type = 'video';
        if (!draft.video_embed_url) draft.video_embed_url = yt.embedUrl;
        if (!item.thumbnail_url) item.thumbnail_url = yt.thumbnailUrl;
        if (!draft.hero_image_url) {
          draft.hero_image_url = yt.thumbnailUrl;
          foundHeroImage = true;
        }
        pushImage(yt.thumbnailUrl);
        pushVideo({ url: yt.videoUrl, title: yt.title ?? item.title, platform: 'youtube' });

        const shouldReplaceSummary =
          Boolean(yt.transcript) ||
          Boolean(options.forceRefreshMedia) ||
          yt.summaryText.length > (item.summary_raw ?? '').trim().length;
        if (shouldReplaceSummary && yt.summaryText) {
          item.summary_raw = yt.summaryText;
          enrichedTextCount += 1;
        }
        if (yt.transcript) {
          youtubeTranscriptFound = true;
        }
        if (item.id) {
          try {
            forceUpdateItemMediaStmt.run(
              shouldReplaceSummary ? yt.summaryText : '',
              shouldReplaceSummary ? yt.summaryText : '',
              item.thumbnail_url,
              yt.embedUrl,
              'video',
              item.id,
            );
          } catch {
            // Ignore non-fatal cache update errors
          }
        }
        continue;
      }
    }

    // Reddit-specific enrichment: pull full selftext, high-res i.redd.it/preview image, video embed, and top 3 comments
    if (item.source_kind === 'reddit' || isRedditUrl(item.url)) {
      const redditData = await fetchRedditPostEnrichment(item.url, {
        fetchImpl: options.fetchImpl,
        dnsLookup: options.dnsLookup,
        skipDnsCheck: options.skipDnsCheck,
        signal: options.signal,
      }).catch(() => null);

      if (redditData) {
        if (redditData.imageUrl) {
          item.thumbnail_url = redditData.imageUrl;
          draft.hero_image_url = redditData.imageUrl;
          foundHeroImage = true;
        }
        for (const img of redditData.imageUrls ?? []) pushImage(img);
        for (const vid of redditData.videoLinks ?? []) pushVideo(vid);
        if (redditData.youtubeEmbedUrl && !draft.video_embed_url) {
          item.embed_url = redditData.youtubeEmbedUrl;
          draft.video_embed_url = redditData.youtubeEmbedUrl;
          draft.primary_media_type = 'video';
        }
        let combinedText = redditData.summaryText;
        if (redditData.externalUrl && !redditData.youtubeEmbedUrl) {
          const extArticle = await fetchAndExtractArticle(redditData.externalUrl, {
            fetchImpl: options.fetchImpl,
            dnsLookup: options.dnsLookup,
            skipDnsCheck: options.skipDnsCheck,
            signal: options.signal,
            maxChars: 2500,
          }).catch(() => null);
          if (extArticle?.text) {
            combinedText = `${combinedText}\n\nNội dung bài gốc (${redditData.externalUrl}):\n${extArticle.text}`.slice(0, 4500);
          }
          for (const img of extArticle?.imageUrls ?? []) pushImage(img);
          for (const vid of extArticle?.videoLinks ?? []) pushVideo(vid);
          if (!draft.hero_image_url && extArticle?.imageUrl) {
            item.thumbnail_url = extArticle.imageUrl;
            draft.hero_image_url = extArticle.imageUrl;
            foundHeroImage = true;
          }
        }
        const shouldReplaceReddit =
          Boolean(combinedText) &&
          (Boolean(options.forceRefreshMedia) ||
            combinedText.length > (item.summary_raw ?? '').trim().length);
        if (shouldReplaceReddit) {
          item.summary_raw = combinedText;
          enrichedTextCount += 1;
        }
        if (item.id) {
          try {
            if (options.forceRefreshMedia) {
              forceUpdateItemMediaStmt.run(
                shouldReplaceReddit ? item.summary_raw : '',
                shouldReplaceReddit ? item.summary_raw : '',
                redditData.imageUrl,
                redditData.youtubeEmbedUrl,
                redditData.youtubeEmbedUrl ? 'video' : null,
                item.id,
              );
            } else {
              updateItemStmt.run(item.summary_raw, item.summary_raw, item.thumbnail_url, item.id);
            }
          } catch {
            // Ignore non-fatal cache update errors
          }
        }
        continue;
      }
    }

    const needsText =
      Boolean(options.forceRefreshMedia) || (item.summary_raw ?? '').trim().length < 1200;
    const needsImage = !item.thumbnail_url || !draft.hero_image_url;
    if (!needsText && !needsImage) continue;

    const extracted = await fetchAndExtractArticle(item.url, {
      fetchImpl: options.fetchImpl,
      dnsLookup: options.dnsLookup,
      signal: options.signal,
      maxChars: 9000,
    });
    if (!extracted) continue;

    const prevTextLen = (item.summary_raw ?? '').trim().length;
    const nextText =
      extracted.text &&
      (extracted.text.length > prevTextLen ||
        (Boolean(options.forceRefreshMedia) && extracted.text.length >= 300))
        ? extracted.text
        : '';
    if (nextText) {
      item.summary_raw = nextText;
      enrichedTextCount += 1;
    }
    if (extracted.imageUrl) {
      if (!item.thumbnail_url) item.thumbnail_url = extracted.imageUrl;
      if (!draft.hero_image_url) {
        draft.hero_image_url = extracted.imageUrl;
        foundHeroImage = true;
      }
    }
    for (const img of extracted.imageUrls ?? []) pushImage(img);
    for (const vid of extracted.videoLinks ?? []) pushVideo(vid);
    if (item.id && (nextText || extracted.imageUrl)) {
      try {
        if (options.forceRefreshMedia && nextText) {
          forceUpdateItemMediaStmt.run(nextText, nextText, extracted.imageUrl, null, null, item.id);
        } else {
          updateItemStmt.run(nextText, nextText, extracted.imageUrl, item.id);
        }
      } catch {
        // Ignore non-fatal cache update errors
      }
    }
  }

  if (collectedImages.length > 0) draft.media_images = collectedImages;
  if (collectedVideos.length > 0) draft.media_videos = collectedVideos;
  return { enrichedTextCount, foundHeroImage, youtubeTranscriptFound };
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
  const rawSleepFn = options.sleepFn ?? defaultSleep;
  const signal = options.signal;
  const sleepFn = (ms: number) => {
    if (!signal) return rawSleepFn(ms);
    if (signal.aborted) return Promise.resolve();
    if (options.sleepFn) return rawSleepFn(ms);
    return new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(t);
        resolve();
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  };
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

  // 1. Archive expired published clusters (preserving is_interest=1 permanently) & prune stale unclustered raw items (>14 days)
  const archivedRes = db
    .prepare(
      `UPDATE news_clusters
       SET archived_at = COALESCE(archived_at, ?),
           status = 'hidden',
           updated_at = ?
       WHERE expires_at < ? AND status = 'published' AND COALESCE(is_interest, 0) = 0`,
    )
    .run(nowIso, nowIso, nowIso);
  const expiredPendingRes = db
    .prepare(
      `UPDATE news_clusters
       SET status = 'hidden', updated_at = ?
       WHERE expires_at < ? AND status = 'pending' AND COALESCE(is_interest, 0) = 0`,
    )
    .run(nowIso, nowIso);
  const expiredCount = archivedRes.changes + expiredPendingRes.changes;

  const rawPruneDays = Math.max(3, options.rawPruneDays ?? DEFAULT_RAW_PRUNE_DAYS);
  const pruneCutoffIso = new Date(now.getTime() - rawPruneDays * 86_400_000).toISOString();
  const prunedRes = db
    .prepare(
      `DELETE FROM news_items WHERE cluster_id IS NULL AND is_manual = 0 AND fetched_at < ?`,
    )
    .run(pruneCutoffIso);
  if (prunedRes.changes > 0) {
    pushLog(`Đã dọn ${prunedRes.changes} tin thô quá ${rawPruneDays} ngày`);
  }

  // 2. Poll enabled news_sources ordered by priority across parallel kind lanes
  const rawSources = db
    .prepare(
      `SELECT * FROM news_sources
       WHERE enabled = 1
       ORDER BY COALESCE(sort_order, 100) ASC, weight DESC, id ASC`,
    )
    .all() as NewsSourceRecord[];
  const sources = rawSources.filter((s) => {
    if (s.kind === 'manual') return false;
    if (s.max_items_per_run !== undefined && s.max_items_per_run <= 0) return false;
    if (options.regions && options.regions.length > 0 && !options.regions.includes(s.region)) {
      return false;
    }
    return true;
  });
  if (options.regions && options.regions.length > 0) {
    const labels = options.regions.map((r) => (r === 'vn' ? 'Việt Nam' : 'Quốc tế')).join(', ');
    pushLog(`Lọc khu vực quét: ${labels} (${sources.length} nguồn)`);
  }
  progress.sourceTotal = sources.length;
  emitProgress();

  const findExistingItem = db.prepare(`SELECT id FROM news_items WHERE url = ?`);
  const insertOrUpdateItem = db.prepare(`
    INSERT INTO news_items (
      id, source_id, external_id, url, canonical_url, title, summary_raw, author,
      media_type, thumbnail_url, embed_url, engagement_score, region,
      published_at, fetched_at, cluster_id, is_manual
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)
    ON CONFLICT(url) DO UPDATE SET
      engagement_score = MAX(news_items.engagement_score, excluded.engagement_score),
      summary_raw = CASE
        WHEN LENGTH(COALESCE(excluded.summary_raw, '')) > LENGTH(COALESCE(news_items.summary_raw, ''))
        THEN excluded.summary_raw
        ELSE news_items.summary_raw
      END,
      author = COALESCE(news_items.author, excluded.author),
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
  let completedSources = 0;

  const pollOneSource = async (source: NewsSourceRecord): Promise<void> => {
    if (signal?.aborted) return;
    sourcesScanned += 1;
    progress.phase = 'fetching';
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
      const sourceCap =
        typeof source.max_items_per_run === 'number' && source.max_items_per_run > 0
          ? Math.floor(source.max_items_per_run)
          : Infinity;
      let sourceMaxAgeHours = maxItemAgeHours;
      if (source.kind === 'reddit') {
        const period = extractRedditTopPeriod(source);
        if (period === 'month') sourceMaxAgeHours = Math.max(maxItemAgeHours, 720);
        else if (period === 'week') sourceMaxAgeHours = Math.max(maxItemAgeHours, 168);
      }
      const sourceCutoffMs = now.getTime() - sourceMaxAgeHours * 3_600_000;
      let keptForSource = 0;
      let skippedForSource = 0;

      const freshItems = fetched.filter((item) => {
        if (isItemTooOld(item, sourceCutoffMs)) {
          skippedForSource += 1;
          return false;
        }
        return true;
      });
      freshItems.sort((a, b) => (b.published_at ?? '').localeCompare(a.published_at ?? ''));
      const cappedItems = freshItems.slice(0, sourceCap);

      const tx = db.transaction(() => {
        itemsSkippedOld += skippedForSource;
        for (const item of cappedItems) {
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
            item.author ?? null,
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

      completedSources += 1;
      progress.sourceIndex = completedSources;
      progress.sourcesOk += 1;
      progress.itemsKept += keptForSource;
      progress.itemsSkippedOld = itemsSkippedOld;
      pushLog(`${source.name}: giữ ${keptForSource} tin (bỏ ${skippedForSource} cũ)`);
      emitProgress();
    } catch (err) {
      completedSources += 1;
      progress.sourceIndex = completedSources;
      sourcesFailed += 1;
      progress.sourcesFailed = sourcesFailed;
      const errMsg = (err instanceof Error ? err.message : String(err)).slice(0, 400);
      progress.lastError = `${source.name}: ${errMsg}`;
      markSourceErr.run(errMsg, source.id);
      notes.push(`${source.id}: ${errMsg}`);
      pushLog(`Lỗi ${source.name}: ${errMsg.slice(0, 80)}`);
      emitProgress();
    }
  };

  // Run independent kind lanes in parallel while strictly preserving 5s spacing inside YouTube and Reddit.
  const youtubeLane = sources.filter((s) => s.kind === 'youtube');
  const redditLane = sources.filter((s) => s.kind === 'reddit');
  const webLane = sources.filter((s) => s.kind !== 'youtube' && s.kind !== 'reddit');

  const runLane = async (lane: NewsSourceRecord[]) => {
    for (const source of lane) {
      if (signal?.aborted) break;
      await pollOneSource(source);
    }
  };

  await Promise.all([runLane(youtubeLane), runLane(redditLane), runLane(webLane)]);

  if (signal?.aborted) {
    progress.running = false;
    progress.phase = 'done';
    progress.cancelled = true;
    progress.finishedAt = new Date().toISOString();
    pushLog(`Đã dừng khi đang tải nguồn (${completedSources}/${sources.length} nguồn).`);
    emitProgress();
    return {
      sourcesScanned,
      sourcesFailed,
      itemsIngested,
      itemsSkippedOld,
      clustersCreated: 0,
      publishedCount: 0,
      pendingCount: 0,
      hiddenCount: 0,
      slopFilteredCount: 0,
      expiredCount,
      notes: [...notes, 'cancelled=true'],
    };
  }

  // 3. Load unclustered fresh intl items + recent VN items (within vnWindowHours) from DB
  progress.phase = 'clustering';
  emitProgress();

  const intlCutoffIso = new Date(itemCutoffMs).toISOString();
  const redditCutoffIso = new Date(
    now.getTime() - Math.max(maxItemAgeHours, 720) * 3_600_000,
  ).toISOString();
  const vnCutoffIso = new Date(now.getTime() - vnWindowHours * 3_600_000).toISOString();
  const includeIntl = !options.regions?.length || options.regions.includes('intl');
  const includeVn = !options.regions?.length || options.regions.includes('vn');
  const dbRows = db
    .prepare(`
      SELECT
        i.*,
        s.name AS source_name,
        s.kind AS source_kind,
        s.weight AS source_weight,
        COALESCE(s.sort_order, 100) AS source_sort_order
      FROM news_items i
      LEFT JOIN news_sources s ON s.id = i.source_id
      WHERE (i.is_manual = 1 OR COALESCE(s.enabled, 0) = 1)
        AND (
          (
            ? = 1
            AND i.region != 'vn'
            AND i.cluster_id IS NULL
            AND (
              i.published_at IS NULL
              OR i.published_at >= ?
              OR (s.kind = 'reddit' AND i.published_at >= ?)
            )
          )
          OR (
            ? = 1
            AND i.region = 'vn'
            AND (i.published_at IS NULL OR i.published_at >= ? OR i.fetched_at >= ?)
          )
        )
    `)
    .all(
      includeIntl ? 1 : 0,
      intlCutoffIso,
      redditCutoffIso,
      includeVn ? 1 : 0,
      vnCutoffIso,
      vnCutoffIso,
    ) as DbNewsItemWithSource[];

  let slopFilteredCount = 0;
  const clusterable: Array<ClusterableNewsItem & { cluster_id_present?: boolean }> = dbRows.map((row) => {
    const baseItem: NormalizedNewsItem = {
      source_id: row.source_id,
      external_id: row.external_id,
      url: row.url,
      canonical_url: row.canonical_url,
      title: row.title,
      summary_raw: row.summary_raw,
      author: row.author ?? null,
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
      source_name: row.source_name ?? row.source_id,
      source_kind: row.source_kind ?? (row.is_manual ? 'manual' : 'rss'),
      source_weight: row.source_weight ?? 1.0,
      source_sort_order: row.source_sort_order ?? 100,
      is_ai_slop: isSlop,
      is_manual: row.is_manual === 1,
      cluster_id_present: Boolean(row.cluster_id),
    };
  });

  // 4. Cluster intl + vn separately & select fair capped candidates
  const intlDrafts = clusterNewsItems(clusterable, {
    similarityThreshold: options.similarityThreshold,
    vnWindowHours,
    now,
  });
  const vnDrafts = clusterVnNewsItems(
    clusterable.filter((i) => i.region === 'vn'),
    { now },
  );

  const existingClusterRows = db
    .prepare(`SELECT id FROM news_clusters WHERE status != 'hidden' OR expires_at >= ?`)
    .all(nowIso) as Array<{ id: string }>;
  const existingClusterIds = new Set(existingClusterRows.map((r) => r.id));

  const freshIntlDrafts = intlDrafts.filter((d) => !existingClusterIds.has(d.id));
  const freshVnDrafts = vnDrafts.filter((d) => !existingClusterIds.has(d.id));

  const selectedIntl = selectFairClustersForRun(freshIntlDrafts, { maxClusters, maxVideos });
  const vnCap = Math.max(2, Math.floor(maxClusters / 2));
  const vnVideoCap = maxVideos > 0 ? Math.max(2, Math.floor(maxVideos / 2)) : 0;
  const selectedVn = selectFairClustersForRun(freshVnDrafts, { maxClusters: vnCap, maxVideos: vnVideoCap });
  const selected = [...selectedIntl, ...selectedVn];
  const slopVideos = freshIntlDrafts.filter(
    (d) => d.primary_media_type === 'video' && d.is_ai_slop_media,
  );

  let clustersCreated = 0;
  let publishedCount = 0;
  let pendingCount = 0;
  let hiddenCount = 0;
  const expiresAtIso = new Date(now.getTime() + ttlDays * 86_400_000).toISOString();

  const upsertCluster = db.prepare(`
    INSERT INTO news_clusters (
      id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level,
      importance_score, vn_gap_estimate, safety_ok, is_ai_slop_media,
      primary_media_type, hero_image_url, video_embed_url, source_links_json,
      key_points_json, opportunities_json, tags_json, media_images_json, media_videos_json, editorial_profile,
      status, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      region = excluded.region,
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
      key_points_json = COALESCE(excluded.key_points_json, news_clusters.key_points_json),
      opportunities_json = COALESCE(excluded.opportunities_json, news_clusters.opportunities_json),
      tags_json = COALESCE(excluded.tags_json, news_clusters.tags_json),
      media_images_json = COALESCE(excluded.media_images_json, news_clusters.media_images_json),
      media_videos_json = COALESCE(excluded.media_videos_json, news_clusters.media_videos_json),
      editorial_profile = COALESCE(excluded.editorial_profile, news_clusters.editorial_profile),
      status = excluded.status,
      expires_at = excluded.expires_at,
      updated_at = excluded.updated_at
  `);
  const linkItemToCluster = db.prepare(`UPDATE news_items SET cluster_id = ? WHERE id = ?`);

  const persistCluster = (
    draft: NewsClusterDraft,
    summary: NewsClusterSummary,
    trustLevel: NewsTrustLevel,
    usedFallback = false,
  ) => {
    const finalScore =
      summary.dang === false
        ? 0
        : applyHybridImportanceScore(summary.importance_score, draft, trustLevel);
    const status =
      usedFallback && !draft.has_manual_item
        ? summary.safety_ok && !draft.is_ai_slop_media && summary.dang !== false
          ? 'pending'
          : 'hidden'
        : decideClusterStatus({
            safety_ok: summary.safety_ok,
            is_ai_slop_media: draft.is_ai_slop_media,
            importance_score: finalScore,
            trust_level: trustLevel,
            has_manual_item: draft.has_manual_item,
            region: draft.region ?? 'intl',
            dang: summary.dang,
            source_weight: draft.items[0]?.source_weight ?? 1.0,
            source_kind: draft.items[0]?.source_kind,
            thresholds: options.publishThresholds,
          });

    db.transaction(() => {
      upsertCluster.run(
        draft.id,
        draft.region ?? 'intl',
        summary.headline_vi,
        summary.summary_vi,
        draft.region === 'vn' ? summary.detail_vi : summary.detail_vi || summary.summary_vi,
        summary.takeaway_vi,
        summary.category,
        trustLevel,
        finalScore,
        draft.vn_gap_estimate,
        summary.safety_ok ? 1 : 0,
        draft.is_ai_slop_media ? 1 : 0,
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
  const shouldEnrich =
    options.enrichArticles === true ||
    (options.enrichArticles !== false && !options.sourceFetcher);

  // Load recent published clusters from the last 14 days once per run for Horizon-style cross-day context
  const recentCutoffIso = new Date(now.getTime() - 14 * 86_400_000).toISOString();
  let recentPublishedCandidates: Array<RelatedNewsCandidate & { summary_vi: string }> = [];
  try {
    const recentRows = db
      .prepare(
        `SELECT id, headline_vi, summary_vi, category, region, status, updated_at, tags_json
           FROM news_clusters
          WHERE status = 'published' AND COALESCE(is_interest, 0) = 0 AND updated_at >= ?
          ORDER BY updated_at DESC
          LIMIT 200`,
      )
      .all(recentCutoffIso) as Array<{
      id: string;
      headline_vi: string;
      summary_vi: string;
      category: string;
      region: 'intl' | 'vn';
      status: string;
      updated_at: string;
      tags_json: string | null;
    }>;
    recentPublishedCandidates = recentRows.map((row) => {
      let tags: string[] = [];
      try {
        const parsed = row.tags_json ? JSON.parse(row.tags_json) : [];
        if (Array.isArray(parsed)) tags = parsed.map(String);
      } catch {
        tags = [];
      }
      return {
        id: row.id,
        headline_vi: row.headline_vi,
        summary_vi: row.summary_vi,
        category: row.category || 'AI',
        region: row.region === 'vn' ? 'vn' : 'intl',
        status: row.status,
        updated_at: row.updated_at,
        tags,
      };
    });
  } catch {
    recentPublishedCandidates = [];
  }
  const summaryById = new Map(recentPublishedCandidates.map((r) => [r.id, r.summary_vi]));

  for (let i = 0; i < selected.length; i += 1) {
    if (signal?.aborted) {
      pushLog(`Đã dừng khi đang tóm tắt AI (${i}/${selected.length} cụm).`);
      emitProgress();
      break;
    }
    const draft = selected[i]!;
    progress.clusterIndex = i + 1;
    progress.currentClusterTitle = draft.primary_title;
    emitProgress();

    if (shouldEnrich && !draft.is_ai_slop_media) {
      await enrichClusterDraftFromWeb(db, draft, {
        fetchImpl: options.fetchOptions?.fetchImpl,
        dnsLookup: options.fetchOptions?.dnsLookup,
        signal,
      }).catch(() => {});
      if (signal?.aborted) {
        pushLog(`Đã dừng khi đang tải nội dung bài gốc (${i}/${selected.length} cụm).`);
        emitProgress();
        break;
      }
    }

    let summary: NewsClusterSummary;
    let usedFallback = false;
    if (draft.is_ai_slop_media) {
      summary = buildFallbackClusterSummary(draft);
      usedFallback = true;
    } else {
      const recentContext =
        draft.region !== 'vn' && recentPublishedCandidates.length > 0
          ? findRelatedNewsClusters(
              {
                id: draft.id,
                headline_vi: draft.primary_title,
                category: draft.primary_media_type === 'video' ? 'Video' : 'AI',
                region: 'intl',
                status: 'published',
                updated_at: nowIso,
                tags: [],
              },
              recentPublishedCandidates,
              3,
            ).map((rel) => ({
              headline_vi: rel.headline_vi,
              summary_vi: summaryById.get(rel.id) ?? '',
              updated_at: rel.updated_at,
            }))
          : undefined;

      const res = await clusterSummarizer(draft, {
        ...(options.summarizeOptions ?? {}),
        ...(recentContext && recentContext.length > 0 ? { recentContext } : {}),
        signal,
      });
      if (signal?.aborted) {
        pushLog(`Đã dừng khi đang tóm tắt AI (${i}/${selected.length} cụm).`);
        emitProgress();
        break;
      }
      summary = res.summary;
      usedFallback = res.usedFallback;
      if (res.usedFallback) {
        fallbackCount += 1;
        const reason = (res.error ?? 'lỗi không rõ').slice(0, 120);
        notes.push(`strata(${draft.id}): ${res.error ?? reason}`);
        pushLog(`Strata dự phòng (${i + 1}/${selected.length}): ${reason}`);
        emitProgress();
      }
    }

    // Preserve verified official/multi_source trust levels instead of letting LLM wrongly downgrade them to rumor
    const finalTrust: NewsTrustLevel =
      draft.trust_level === 'official' || draft.trust_level === 'multi_source'
        ? draft.trust_level
        : summary.trust_level === 'rumor'
          ? 'rumor'
          : draft.trust_level;

    persistCluster(draft, summary, finalTrust, usedFallback);
  }

  for (const draft of slopVideos) {
    if (signal?.aborted) break;
    const summary = buildFallbackClusterSummary(draft);
    persistCluster(draft, summary, draft.trust_level, true);
  }

  if (signal?.aborted && !notes.includes('cancelled=true')) {
    notes.push('cancelled=true');
  }
  progress.running = false;
  progress.phase = 'done';
  progress.cancelled = Boolean(signal?.aborted);
  progress.finishedAt = new Date().toISOString();
  const fallbackNote = fallbackCount > 0 ? `, ${fallbackCount} dự phòng` : '';
  pushLog(
    signal?.aborted
      ? `Đã dừng theo yêu cầu: ${clustersCreated} cụm đã lưu (${publishedCount} đã đăng, ${pendingCount} chờ duyệt)`
      : `Hoàn tất: ${clustersCreated} cụm (${publishedCount} đã đăng, ${pendingCount} chờ duyệt${fallbackNote})`,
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
