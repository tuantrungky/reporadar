import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import cron, { type ScheduledTask } from 'node-cron';
import { GitHubClient } from '../../../worker/github/client.js';
import {
  runNewsSyncPipeline,
  type NewsSyncPipelineOptions,
  type NewsSyncPipelineResult,
  type NewsSyncProgress,
} from '../../../worker/news/pipeline.js';
import { sendDigestNotification } from '../../../worker/notify.js';
import type { AnalysisEngine, AnalysisMode } from '../../../worker/schemas.js';
import type { AppConfig } from './config.js';
import { refreshDigestImages } from './digest-images.js';
import { refreshDirectoryFromLive, trackDirectoryRepo } from './directory.js';
import { runMockSync } from './mock-bridge.js';
import { enqueueAnalysisJob } from './queue.js';
import {
  buildPublicDigestSnapshot,
  publishSnapshotToVercel,
} from '../../../worker/publish/exporter.js';
import {
  buildPublicNewsSnapshot,
  publishNewsSnapshotToVercel,
} from '../../../worker/publish/news.js';
import { buildWeeklyDigest } from '../../../worker/publish/weekly.js';
import {
  enrichWeeklyInfographicWithStrata,
  publishWeeklySnapshotToVercel,
  type WeeklyInfographicSnapshot,
} from '../../../worker/publish/weekly-editorial.js';
import {
  buildUiPolicyFromConfig,
  formatCronScheduleTimes,
  getEffectiveConfig,
  maybeSendTelegramBroadcast,
  maybeSendTelegramNewsBroadcast,
  parseCronExpressions,
  toSyncPipelineConfig,
} from './settings.js';

export { toSyncPipelineConfig };

let syncInFlight = false;
let activeTasks: ScheduledTask[] = [];
let newsSyncInFlight = false;
let activeNewsTasks: ScheduledTask[] = [];
let weeklyAiInFlight = false;
let activeWeeklyTasks: ScheduledTask[] = [];
let newsSyncAbortController: AbortController | null = null;
let repoSyncAbortController: AbortController | null = null;

export function requestNewsSyncStop(): { ok: boolean; wasRunning: boolean } {
  if (!newsSyncInFlight || !newsSyncAbortController) {
    return { ok: true, wasRunning: false };
  }
  newsSyncAbortController.abort('user_stop');
  newsSyncStatus = {
    ...newsSyncStatus,
    cancelled: true,
    recentLogs: [...newsSyncStatus.recentLogs, 'Đang gửi yêu cầu dừng quét tin…'].slice(-12),
  };
  return { ok: true, wasRunning: true };
}

export function requestRepoSyncStop(): { ok: boolean; wasRunning: boolean } {
  if (!syncInFlight || !repoSyncAbortController) {
    return { ok: true, wasRunning: false };
  }
  repoSyncAbortController.abort('user_stop');
  return { ok: true, wasRunning: true };
}

export function isRepoSyncRunning(): boolean {
  return syncInFlight;
}

export function recoverStaleSyncRuns(db: Database.Database): number {
  const now = new Date().toISOString();
  let recovered = 0;

  const rows = db
    .prepare(`SELECT id, notes FROM sync_runs WHERE status = 'running'`)
    .all() as Array<{ id: string; notes: string }>;
  const stmt = db.prepare(`
    UPDATE sync_runs
    SET status = 'failed', notes = ?, finished_at = ?
    WHERE id = ? AND status = 'running'
  `);
  for (const row of rows) {
    const prefix = (row.notes || '').trim();
    const msg = prefix
      ? `${prefix}; Gián đoạn do khởi động lại/redeploy`
      : 'Gián đoạn do khởi động lại/redeploy (tự động dọn dẹp)';
    stmt.run(msg.slice(0, 1000), now, row.id);
    recovered += 1;
  }

  try {
    const newsRows = db
      .prepare(`SELECT id, notes FROM news_sync_runs WHERE status = 'running'`)
      .all() as Array<{ id: string; notes: string }>;
    const newsStmt = db.prepare(`
      UPDATE news_sync_runs
      SET status = 'failed', notes = ?, finished_at = ?
      WHERE id = ? AND status = 'running'
    `);
    for (const row of newsRows) {
      const prefix = (row.notes || '').trim();
      const msg = prefix
        ? `${prefix}; Gián đoạn do khởi động lại/redeploy`
        : 'Gián đoạn do khởi động lại/redeploy (tự động dọn dẹp)';
      newsStmt.run(msg.slice(0, 1000), now, row.id);
      recovered += 1;
    }
  } catch {
    // Ignore on legacy databases before migration v11
  }

  return recovered;
}

const INITIAL_NEWS_SYNC_STATUS: NewsSyncProgress = {
  running: false,
  phase: 'idle',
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
  startedAt: null,
  finishedAt: null,
  lastError: null,
  recentLogs: [],
};

let newsSyncStatus: NewsSyncProgress = { ...INITIAL_NEWS_SYNC_STATUS, recentLogs: [] };

export function getNewsSyncStatus(): NewsSyncProgress {
  return {
    ...newsSyncStatus,
    recentLogs: [...newsSyncStatus.recentLogs],
  };
}

interface CandidateItem {
  fullName: string;
  repoId: string | null;
  mode: AnalysisMode;
  kind: 'new' | 'new_release';
  priorityGroup: 'watchlist' | 'top10' | 'new_trending' | 'backfill';
}

export interface TrackedRepoCheckRow {
  id: string;
  full_name: string;
  latest_release_tag: string | null;
  etag_release: string | null;
  release_status: string;
  analysis_count: number;
  rank_delta?: number | null;
  rank?: number | null;
  cache_rank?: number | null;
  last_seen_at?: string | null;
  latest_analysis_at?: string | null;
}

export function isStaticUnchangedRepo(row: TrackedRepoCheckRow, nowMs = Date.now()): boolean {
  if (row.analysis_count < 1) return false;
  if (row.release_status === 'new_release') return false;
  if ((row.rank_delta ?? 0) !== 0) return false;
  if (
    typeof row.cache_rank === 'number' &&
    typeof row.rank === 'number' &&
    row.rank > 0 &&
    row.cache_rank !== row.rank
  ) {
    return false;
  }

  const timestamps = [row.last_seen_at, row.latest_analysis_at]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => Date.parse(v))
    .filter((ms) => Number.isFinite(ms));

  if (timestamps.length === 0) return false;
  const latestMs = Math.max(...timestamps);
  return nowMs - latestMs < 24 * 3600_000;
}

export interface IdleBackfillCandidate {
  fullName: string;
  repoId: string | null;
  rank: number;
}

export function selectIdleBackfillCandidates(
  db: Database.Database,
  limit: number,
  excludeFullNames: Set<string> = new Set(),
): IdleBackfillCandidate[] {
  if (limit <= 0) return [];
  const rows = db
    .prepare(`
      SELECT c.full_name, c.rank, r.id AS repo_id, r.user_status,
        COALESCE((SELECT COUNT(*) FROM repo_analyses ra WHERE ra.repo_id = r.id), 0) AS analysis_count
      FROM goodailist_cache c
      LEFT JOIN repos r ON r.full_name = c.full_name
      WHERE (r.user_status IS NULL OR r.user_status != 'ignored')
        AND COALESCE((SELECT COUNT(*) FROM repo_analyses ra WHERE ra.repo_id = r.id), 0) = 0
      ORDER BY c.rank ASC
    `)
    .all() as Array<{
    full_name: string;
    rank: number;
    repo_id: string | null;
    user_status: string | null;
    analysis_count: number;
  }>;

  const picked: IdleBackfillCandidate[] = [];
  for (const row of rows) {
    if (excludeFullNames.has(row.full_name)) continue;
    picked.push({
      fullName: row.full_name,
      repoId: row.repo_id,
      rank: row.rank,
    });
    if (picked.length >= limit) break;
  }
  return picked;
}

async function runPrioritySyncRun(
  db: Database.Database,
  effective: AppConfig,
  trigger: 'cron' | 'manual',
  signal?: AbortSignal,
) {
  const syncId = `sync-${crypto.randomUUID().slice(0, 8)}`;
  const startedAt = new Date().toISOString();

  db.prepare(`
    INSERT INTO sync_runs (
      id, trigger, status, scanned_count, new_count, new_release_count,
      unchanged_count, error_count, github_quota_remaining, notes, started_at, finished_at
    ) VALUES (?, ?, 'running', 0, 0, 0, 0, 0, NULL, '', ?, NULL)
  `).run(syncId, trigger, startedAt);

  const notes: string[] = [];
  let scannedCount = 0;
  let newCount = 0;
  let newReleaseCount = 0;
  let unchangedCount = 0;
  let errorCount = 0;
  const github = new GitHubClient({
    token: effective.githubToken,
    checkTagsIfNoRelease: effective.checkTagsIfNoRelease,
  });
  let quotaRemaining: number | null = null;
  const highlights: Array<{ fullName: string; score: number; status: string }> = [];

  const flushRunProgress = (phaseHint?: string) => {
    try {
      const displayNotes = phaseHint ? [...notes, phaseHint] : notes;
      db.prepare(`
        UPDATE sync_runs
        SET scanned_count = ?, new_count = ?, new_release_count = ?,
            unchanged_count = ?, error_count = ?, github_quota_remaining = ?,
            notes = ?
        WHERE id = ? AND status = 'running'
      `).run(
        scannedCount,
        newCount,
        newReleaseCount,
        unchangedCount,
        errorCount,
        quotaRemaining,
        displayNotes.join('; ').slice(0, 1000),
        syncId,
      );
    } catch {
      // Never abort sync due to diagnostic progress update error
    }
  };

  try {
    flushRunProgress('step=directory');
    // 1. Refresh Kho GoodAIList live (falls back safely to existing cache when offline)
    const dirRes = await refreshDirectoryFromLive(db, effective);
    notes.push(dirRes.ok ? `dir=live(${dirRes.count})` : `dir=cache(${dirRes.error ?? 'offline'})`);
    flushRunProgress('step=images');

    if (signal?.aborted) {
      notes.push('cancelled=true');
    }

    // 2. Refresh README hero images for Top 10 & Watchlist (zero GitHub API quota)
    const imgRes = signal?.aborted
      ? { processed: 0, heroesFound: 0 }
      : await refreshDigestImages(db, { limit: 15 }).catch(() => ({
          processed: 0,
          heroesFound: 0,
        }));
    if (!signal?.aborted) {
      notes.push(`imgs=${imgRes.heroesFound}/${imgRes.processed}`);
    }
    flushRunProgress('step=checking');

    const candidates: CandidateItem[] = [];
    const seen = new Set<string>();

    const checkTrackedDeltaOrMissing = async (
      row: TrackedRepoCheckRow,
    ): Promise<{ action: 'full' | 'delta' | 'unchanged' }> => {
      if (row.analysis_count === 0) {
        return { action: 'full' };
      }
      if (row.release_status === 'new_release') {
        return { action: 'delta' };
      }
      if (isStaticUnchangedRepo(row)) {
        return { action: 'unchanged' };
      }
      try {
        const rel = await github.fetchLatestRelease(row.full_name, row.etag_release);
        quotaRemaining = github.quotaRemaining ?? quotaRemaining;
        if (rel.status === 'ok' && rel.tag && rel.tag !== row.latest_release_tag) {
          db.prepare(
            `UPDATE repos SET latest_release_tag = ?, release_status = 'new_release', etag_release = ? WHERE id = ?`,
          ).run(rel.tag, rel.etag, row.id);
          return { action: 'delta' };
        }
        if (rel.etag && rel.etag !== row.etag_release) {
          db.prepare(`UPDATE repos SET etag_release = ? WHERE id = ?`).run(rel.etag, row.id);
        }
      } catch {
        // Keep unchanged on transient GitHub release check errors
      }
      return { action: 'unchanged' };
    };

    // Priority 1: Watchlist repos missing analysis or with a new release
    const watchlistRows = db
      .prepare(`
        SELECT r.id, r.full_name, r.latest_release_tag, r.etag_release, r.release_status,
          r.rank_delta, r.rank, r.last_seen_at,
          c.rank AS cache_rank,
          (SELECT ra.created_at FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1) AS latest_analysis_at,
          (SELECT COUNT(*) FROM repo_analyses ra WHERE ra.repo_id = r.id) AS analysis_count
        FROM repos r
        LEFT JOIN goodailist_cache c ON c.full_name = r.full_name
        WHERE r.user_status = 'watchlist'
        ORDER BY r.stars_1d DESC, r.rank ASC
      `)
      .all() as TrackedRepoCheckRow[];

    for (const r of watchlistRows) {
      if (signal?.aborted) break;
      if (seen.has(r.full_name)) continue;
      seen.add(r.full_name);
      scannedCount += 1;
      const check = await checkTrackedDeltaOrMissing(r);
      if (check.action === 'unchanged') {
        unchangedCount += 1;
      } else {
        candidates.push({
          fullName: r.full_name,
          repoId: r.id,
          mode: check.action,
          kind: check.action === 'delta' ? 'new_release' : 'new',
          priorityGroup: 'watchlist',
        });
      }
    }

    // Priority 2: Top 10 GoodAIList trending repos missing analysis or with a new release
    const top10Rows = db
      .prepare(`
        SELECT c.full_name, c.rank AS cache_rank, r.id AS repo_id, r.latest_release_tag, r.etag_release,
          r.release_status, r.user_status, r.rank_delta, r.rank AS repo_rank, r.last_seen_at,
          (SELECT ra.created_at FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1) AS latest_analysis_at,
          COALESCE((SELECT COUNT(*) FROM repo_analyses ra WHERE ra.repo_id = r.id), 0) AS analysis_count
        FROM goodailist_cache c
        LEFT JOIN repos r ON r.full_name = c.full_name
        ORDER BY c.rank ASC
        LIMIT 10
      `)
      .all() as Array<{
      full_name: string;
      cache_rank: number;
      repo_id: string | null;
      latest_release_tag: string | null;
      etag_release: string | null;
      release_status: string | null;
      user_status: string | null;
      rank_delta: number | null;
      repo_rank: number | null;
      last_seen_at: string | null;
      latest_analysis_at: string | null;
      analysis_count: number;
    }>;

    for (const row of top10Rows) {
      if (signal?.aborted) break;
      if (seen.has(row.full_name) || row.user_status === 'ignored') continue;
      seen.add(row.full_name);
      scannedCount += 1;

      if (!row.repo_id) {
        candidates.push({
          fullName: row.full_name,
          repoId: null,
          mode: 'full',
          kind: 'new',
          priorityGroup: 'top10',
        });
      } else {
        const check = await checkTrackedDeltaOrMissing({
          id: row.repo_id,
          full_name: row.full_name,
          latest_release_tag: row.latest_release_tag,
          etag_release: row.etag_release,
          release_status: row.release_status ?? 'unchanged',
          analysis_count: row.analysis_count,
          rank_delta: row.rank_delta,
          rank: row.repo_rank,
          cache_rank: row.cache_rank,
          last_seen_at: row.last_seen_at,
          latest_analysis_at: row.latest_analysis_at,
        });
        if (check.action === 'unchanged') {
          unchangedCount += 1;
        } else {
          candidates.push({
            fullName: row.full_name,
            repoId: row.repo_id,
            mode: check.action,
            kind: check.action === 'delta' ? 'new_release' : 'new',
            priorityGroup: 'top10',
          });
        }
      }
    }

    // Priority 3: Notable NEW trending repos missing analysis
    const newTrendingRows = db
      .prepare(`
        SELECT c.full_name, r.id AS repo_id, r.user_status,
          COALESCE((SELECT COUNT(*) FROM repo_analyses ra WHERE ra.repo_id = r.id), 0) AS analysis_count
        FROM goodailist_cache c
        LEFT JOIN repos r ON r.full_name = c.full_name
        WHERE c.is_new_badge = 1
        ORDER BY c.rank ASC, c.stars_1d DESC
        LIMIT 20
      `)
      .all() as Array<{
      full_name: string;
      repo_id: string | null;
      user_status: string | null;
      analysis_count: number;
    }>;

    for (const row of newTrendingRows) {
      if (seen.has(row.full_name) || row.user_status === 'ignored') continue;
      seen.add(row.full_name);
      scannedCount += 1;

      if (!row.repo_id || row.analysis_count === 0) {
        candidates.push({
          fullName: row.full_name,
          repoId: row.repo_id,
          mode: 'full',
          kind: 'new',
          priorityGroup: 'new_trending',
        });
      } else {
        unchangedCount += 1;
      }
    }

    // Priority 4 (Idle Backfill): when no Watchlist / Top 10 / NEW candidates exist,
    // backfill highest-ranked unanalyzed repos from goodailist_cache.
    const idleLimit = Math.max(0, Math.min(20, effective.idleBackfillCount ?? 5));
    if (candidates.length === 0 && idleLimit > 0) {
      const backfillItems = selectIdleBackfillCandidates(db, idleLimit, seen);
      for (const item of backfillItems) {
        seen.add(item.fullName);
        scannedCount += 1;
        candidates.push({
          fullName: item.fullName,
          repoId: item.repoId,
          mode: 'full',
          kind: 'new',
          priorityGroup: 'backfill',
        });
      }
      if (backfillItems.length > 0) {
        notes.push(`backfill=${backfillItems.length}`);
      }
    }

    // Enqueue up to MAX_ANALYSES_PER_RUN sequential pre-analyses into the single FIFO SQLite queue
    const cap = Math.max(1, Math.min(30, effective.maxAnalysesPerRun));
    const toAnalyze = candidates.slice(0, cap);
    if (candidates.length > cap) {
      notes.push(`capped=${cap}/${candidates.length}`);
    }
    flushRunProgress('step=enqueue');

    const preferredEngine = (effective.analyzerChain[0] as AnalysisEngine | undefined) ?? 'strata';
    let queuedCount = 0;

    for (const item of toAnalyze) {
      if (signal?.aborted) {
        notes.push('cancelled=true');
        break;
      }
      try {
        let targetRepoId = item.repoId;
        if (!targetRepoId) {
          const tracked = await trackDirectoryRepo(db, effective, item.fullName, { analyze: false });
          targetRepoId = tracked.repo_id;
        }
        const qRes = enqueueAnalysisJob(db, effective, targetRepoId, {
          engine: preferredEngine,
          mode: item.mode,
          priority: 2,
        });
        queuedCount += 1;
        if (item.kind === 'new_release') {
          newReleaseCount += 1;
          highlights.push({ fullName: item.fullName, score: 0, status: 'Release mới (đã xếp hàng)' });
        } else {
          newCount += 1;
          highlights.push({
            fullName: item.fullName,
            score: 0,
            status: qRes.already_queued ? 'Đang chờ phân tích' : 'Mới (đã xếp hàng)',
          });
        }
      } catch (err) {
        errorCount += 1;
        notes.push(`${item.fullName}: ${err instanceof Error ? err.message : 'error'}`);
      }
    }
    if (queuedCount > 0) {
      notes.push(`queued=${queuedCount}`);
    }
    flushRunProgress('step=finalize');

    const wasCancelled = Boolean(signal?.aborted);
    if (!wasCancelled && effective.enableHermesNotify && effective.webhookUrl && (newCount > 0 || newReleaseCount > 0)) {
      const notifyRes = await sendDigestNotification({
        webhookUrl: effective.webhookUrl,
        scannedCount,
        newCount,
        newReleaseCount,
        highlights,
      });
      if (!notifyRes.ok && notifyRes.error) {
        notes.push(`notify: ${notifyRes.error}`);
      }
    }

    // If no AI jobs were queued (e.g. all unchanged), publish refreshed rankings immediately;
    // otherwise queue.ts will auto-publish once all queued jobs drain cleanly.
    if (
      !wasCancelled &&
      queuedCount === 0 &&
      effective.vercelAutoPublish &&
      effective.vercelPublishUrl &&
      effective.vercelPublishToken
    ) {
      try {
        const snapshot = buildPublicDigestSnapshot(db, {
          tz: effective.tz,
          scheduleTimes: formatCronScheduleTimes(effective.syncCron),
          uiFlags: buildUiPolicyFromConfig(effective),
          extraSecrets: [
            effective.githubToken,
            effective.agentBridgeToken,
            effective.webhookUrl,
            effective.authPass,
            effective.vercelPublishToken,
            effective.telegramBotToken ?? '',
          ],
        });
        const totalDigestItems =
          snapshot.watchlist_items.length +
          snapshot.top10_goodailist.length +
          snapshot.featured_analyzed.length;
        if (totalDigestItems === 0) {
          notes.push('vercel=skipped(empty_snapshot)');
        } else {
          const pubRes = await publishSnapshotToVercel(
            snapshot,
            effective.vercelPublishUrl,
            effective.vercelPublishToken,
          );
          notes.push(pubRes.ok ? `vercel=ok(${pubRes.edition_date})` : `vercel=err(${pubRes.error ?? 'failed'})`);
          if (pubRes.ok) {
            const tgRes = await maybeSendTelegramBroadcast(db, effective, snapshot);
            if (tgRes.attempted) {
              notes.push(tgRes.ok ? 'tg=ok' : `tg=err(${tgRes.error ?? 'failed'})`);
            }
          }
        }
      } catch (pubErr) {
        notes.push(`vercel=err(${pubErr instanceof Error ? pubErr.message : 'failed'})`);
      }
    }

    const finalStatus = wasCancelled
      ? 'partial'
      : errorCount === 0
        ? 'ok'
        : newCount + newReleaseCount > 0
          ? 'partial'
          : 'failed';
    db.prepare(`
      UPDATE sync_runs
      SET status = ?, scanned_count = ?, new_count = ?, new_release_count = ?,
          unchanged_count = ?, error_count = ?, github_quota_remaining = ?,
          notes = ?, finished_at = ?
      WHERE id = ?
    `).run(
      finalStatus,
      scannedCount,
      newCount,
      newReleaseCount,
      unchangedCount,
      errorCount,
      quotaRemaining,
      notes.join('; ').slice(0, 1000),
      new Date().toISOString(),
      syncId,
    );
  } catch (err) {
    db.prepare(`
      UPDATE sync_runs
      SET status = 'failed', scanned_count = ?, error_count = error_count + 1,
          github_quota_remaining = ?, notes = ?, finished_at = ?
      WHERE id = ?
    `).run(
      scannedCount,
      quotaRemaining,
      (err instanceof Error ? err.message : 'Sync failed').slice(0, 1000),
      new Date().toISOString(),
      syncId,
    );
  }

  return db.prepare('SELECT * FROM sync_runs WHERE id = ?').get(syncId);
}

export async function executeSyncRun(
  db: Database.Database,
  baseConfig: AppConfig,
  trigger: 'cron' | 'manual',
) {
  if (syncInFlight) {
    throw new Error('Sync already in progress');
  }
  syncInFlight = true;
  repoSyncAbortController = new AbortController();
  try {
    const effective = getEffectiveConfig(db, baseConfig);
    const hasStrata = effective.analyzerChain.some((e) => e.trim().toLowerCase() === 'strata');
    if (effective.bridgeMode === 'mock' && !hasStrata) {
      return runMockSync(db, trigger);
    }
    return await runPrioritySyncRun(db, effective, trigger, repoSyncAbortController.signal);
  } finally {
    syncInFlight = false;
    repoSyncAbortController = null;
  }
}

export function startSyncScheduler(
  db: Database.Database,
  baseConfig: AppConfig,
): ScheduledTask[] {
  for (const t of activeTasks) {
    t.stop();
  }
  activeTasks = [];

  const effective = getEffectiveConfig(db, baseConfig);
  const exprs = parseCronExpressions(effective.syncCron);
  const validExprs = exprs.filter((e) => cron.validate(e));

  if (validExprs.length === 0) {
    console.warn(`Invalid SYNC_CRON "${effective.syncCron}", scheduler disabled.`);
    return [];
  }

  for (const expr of validExprs) {
    const task = cron.schedule(
      expr,
      () => {
        void executeSyncRun(db, baseConfig, 'cron').catch((err) => {
          console.error('Scheduled sync failed:', err instanceof Error ? err.message : err);
        });
      },
      {
        timezone: effective.tz,
      },
    );
    activeTasks.push(task);
  }

  return activeTasks;
}

export async function executeNewsSyncRun(
  db: Database.Database,
  baseConfig: AppConfig,
  options: NewsSyncPipelineOptions & { trigger?: 'cron' | 'manual' } = {},
): Promise<NewsSyncPipelineResult> {
  if (newsSyncInFlight) {
    throw new Error('News sync already in progress');
  }
  newsSyncInFlight = true;
  newsSyncAbortController = new AbortController();
  const runSignal = newsSyncAbortController.signal;
  const startedAt = new Date().toISOString();
  const runId = `nsync-${crypto.randomUUID().slice(0, 8)}`;
  const trigger = options.trigger ?? 'manual';
  const persistedLogs: string[] = [];

  const appendLog = (line: string) => {
    const clean = String(line ?? '').trim();
    if (!clean) return;
    if (persistedLogs[persistedLogs.length - 1] === clean) return;
    persistedLogs.push(clean);
    if (persistedLogs.length > 60) persistedLogs.shift();
  };

  const insertRunSafe = () => {
    try {
      db.prepare(`
        INSERT INTO news_sync_runs (
          id, trigger, status, sources_scanned, sources_failed, items_ingested,
          items_skipped_old, clusters_created, published_count, pending_count,
          hidden_count, logs_json, notes, started_at, finished_at
        ) VALUES (?, ?, 'running', 0, 0, 0, 0, 0, 0, 0, 0, '[]', '', ?, NULL)
      `).run(runId, trigger, startedAt);
    } catch {
      // Ignore if table unavailable in minimal test fixtures
    }
  };

  const flushRunLogsSafe = () => {
    try {
      db.prepare(`UPDATE news_sync_runs SET logs_json = ? WHERE id = ? AND status = 'running'`).run(
        JSON.stringify(persistedLogs),
        runId,
      );
    } catch {
      // Ignore
    }
  };

  insertRunSafe();
  newsSyncStatus = {
    ...INITIAL_NEWS_SYNC_STATUS,
    running: true,
    phase: 'fetching',
    startedAt,
    recentLogs: [],
  };

  try {
    const effective = getEffectiveConfig(db, baseConfig);
    const willAutoPublish = Boolean(
      effective.vercelAutoPublish &&
        effective.vercelPublishUrl &&
        effective.vercelPublishToken,
    );

    const result = await runNewsSyncPipeline(db, {
      maxClusters: effective.newsMaxClustersPerRun ?? 8,
      maxVideos: effective.videoMaxPerRun ?? 4,
      maxItemAgeHours: effective.newsMaxItemAgeHours ?? 72,
      signal: runSignal,
      ...options,
      fetchOptions: {
        rsshubBaseUrl: effective.rsshubBaseUrl,
        youtubeApiKey: effective.youtubeApiKey || undefined,
        ...(options.fetchOptions ?? {}),
      },
      onProgress: (progress) => {
        for (const line of progress.recentLogs) appendLog(line);
        flushRunLogsSafe();
        if (willAutoPublish && !runSignal.aborted && !progress.running && progress.phase === 'done') {
          newsSyncStatus = {
            ...progress,
            running: true,
            phase: 'publishing',
            finishedAt: null,
            recentLogs: [...progress.recentLogs],
          };
        } else {
          newsSyncStatus = {
            ...progress,
            recentLogs: [...progress.recentLogs],
          };
        }
        options.onProgress?.(progress);
      },
      ttlDays: effective.newsTtlDays,
      rawPruneDays: effective.newsRawPruneDays,
      publishThresholds: {
        intl: effective.newsPublishScoreIntl,
        vn: effective.newsPublishScoreVn,
        reddit: effective.newsPublishScoreReddit,
      },
      summarizeOptions: {
        baseUrl: effective.strataBaseUrl,
        model: effective.strataModel,
        readTimeoutMs: effective.strataReadTimeoutMs,
        maxTokens: effective.strataMaxTokens,
        enableVision: effective.strataVisionEnabled,
        editorialRulesMd: effective.editorialRulesMd,
        ...options.summarizeOptions,
      },
    });

    if (willAutoPublish && !runSignal.aborted) {
      newsSyncStatus = {
        ...newsSyncStatus,
        running: true,
        phase: 'publishing',
        recentLogs: [...newsSyncStatus.recentLogs, 'Đang xuất bản bản tin lên Vercel...'].slice(-12),
      };
      try {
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
        if (snapshot.clusters.length === 0) {
          result.notes.push('news_vercel=skipped(empty_snapshot)');
          newsSyncStatus = {
            ...newsSyncStatus,
            recentLogs: [
              ...newsSyncStatus.recentLogs,
              'Bỏ qua xuất bản Vercel vì không có cụm tin đã duyệt (giữ nguyên số báo cũ).',
            ].slice(-12),
          };
        } else {
          const pubRes = await publishNewsSnapshotToVercel(
            snapshot,
            effective.vercelPublishUrl,
            effective.vercelPublishToken,
          );
          result.notes.push(
            pubRes.ok
              ? `news_vercel=ok(${pubRes.count})`
              : `news_vercel=err(${pubRes.error ?? 'failed'})`,
          );
          newsSyncStatus = {
            ...newsSyncStatus,
            recentLogs: [
              ...newsSyncStatus.recentLogs,
              pubRes.ok
                ? `Đã xuất bản ${pubRes.count} cụm tin lên Vercel`
                : `Lỗi xuất bản Vercel: ${pubRes.error ?? 'failed'}`,
            ].slice(-12),
          };
        }
      } catch (pubErr) {
        const msg = pubErr instanceof Error ? pubErr.message : 'failed';
        result.notes.push(`news_vercel=err(${msg})`);
        newsSyncStatus = {
          ...newsSyncStatus,
          recentLogs: [...newsSyncStatus.recentLogs, `Lỗi xuất bản Vercel: ${msg}`].slice(-12),
        };
      }
    }

    // Send up to 5 unseen Quốc Tế + 5 unseen Việt Nam news bulletins to Telegram each cronjob run
    if (!runSignal.aborted) {
      const tgNews = await maybeSendTelegramNewsBroadcast(db, effective, { limitPerRegion: 5 });
      if (tgNews.attempted) {
        result.notes.push(
          tgNews.ok
            ? `tg_news=ok(intl=${tgNews.intlSent},vn=${tgNews.vnSent})`
            : `tg_news=err(${tgNews.error ?? 'failed'})`,
        );
        newsSyncStatus = {
          ...newsSyncStatus,
          recentLogs: [
            ...newsSyncStatus.recentLogs,
            tgNews.ok
              ? `Đã gửi Telegram ${tgNews.intlSent} tin Quốc Tế + ${tgNews.vnSent} tin Việt Nam mới`
              : `Lỗi gửi tin Telegram: ${tgNews.error ?? 'failed'}`,
          ].slice(-12),
        };
      }
    }

    const finishedAt = new Date().toISOString();
    for (const line of newsSyncStatus.recentLogs) appendLog(line);
    const finalStatus = runSignal.aborted
      ? 'partial'
      : result.sourcesFailed > 0 && result.clustersCreated === 0
        ? 'failed'
        : result.sourcesFailed > 0
          ? 'partial'
          : 'ok';
    try {
      db.prepare(`
        UPDATE news_sync_runs
        SET status = ?, sources_scanned = ?, sources_failed = ?, items_ingested = ?,
            items_skipped_old = ?, clusters_created = ?, published_count = ?,
            pending_count = ?, hidden_count = ?, logs_json = ?, notes = ?, finished_at = ?
        WHERE id = ?
      `).run(
        finalStatus,
        result.sourcesScanned,
        result.sourcesFailed,
        result.itemsIngested,
        result.itemsSkippedOld,
        result.clustersCreated,
        result.publishedCount,
        result.pendingCount,
        result.hiddenCount,
        JSON.stringify(persistedLogs),
        result.notes.join('; ').slice(0, 1500),
        finishedAt,
        runId,
      );
    } catch {
      // Ignore
    }

    newsSyncStatus = {
      ...newsSyncStatus,
      running: false,
      phase: 'done',
      finishedAt,
    };
    return result;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const finishedAt = new Date().toISOString();
    appendLog(`Lỗi quét tin: ${errMsg.slice(0, 160)}`);
    try {
      db.prepare(`
        UPDATE news_sync_runs
        SET status = 'failed', logs_json = ?, notes = ?, finished_at = ?
        WHERE id = ?
      `).run(JSON.stringify(persistedLogs), errMsg.slice(0, 1500), finishedAt, runId);
    } catch {
      // Ignore
    }
    newsSyncStatus = {
      ...newsSyncStatus,
      running: false,
      phase: 'error',
      finishedAt,
      lastError: errMsg,
      recentLogs: [...newsSyncStatus.recentLogs, `Lỗi quét tin: ${errMsg.slice(0, 120)}`].slice(-12),
    };
    throw err;
  } finally {
    newsSyncInFlight = false;
    newsSyncAbortController = null;
  }
}

export function startNewsScheduler(
  db: Database.Database,
  baseConfig: AppConfig,
): ScheduledTask[] {
  for (const t of activeNewsTasks) {
    t.stop();
  }
  activeNewsTasks = [];

  const effective = getEffectiveConfig(db, baseConfig);
  if (effective.newsEnabled === false) {
    return [];
  }

  const newsCron = effective.newsCron ?? '30 5 * * *; 1 15 * * *';
  const exprs = parseCronExpressions(newsCron);
  const validExprs = exprs.filter((e) => cron.validate(e));

  if (validExprs.length === 0) {
    console.warn(`Invalid NEWS_CRON "${newsCron}", news scheduler disabled.`);
    return [];
  }

  for (const expr of validExprs) {
    const task = cron.schedule(
      expr,
      () => {
        void executeNewsSyncRun(db, baseConfig, { trigger: 'cron' }).catch((err) => {
          console.error('Scheduled news sync failed:', err instanceof Error ? err.message : err);
        });
      },
      {
        timezone: effective.tz,
      },
    );
    activeNewsTasks.push(task);
  }

  return activeNewsTasks;
}

export async function executeWeeklyInfographicRun(
  db: Database.Database,
  baseConfig: AppConfig,
  options: {
    days?: number;
    publish?: boolean;
    trigger?: 'cron' | 'manual';
    tabs?: Array<'repo' | 'intl' | 'vn' | 'interests'>;
  } = {},
): Promise<{
  ok: boolean;
  skipped?: boolean;
  snapshot?: WeeklyInfographicSnapshot;
  published?: { ok: boolean; error?: string };
  error?: string;
}> {
  if (weeklyAiInFlight) {
    return {
      ok: false,
      skipped: true,
      error: 'Đang chạy Biên tập AI Infographic Tuần, vui lòng đợi lượt hiện tại hoàn tất.',
    };
  }

  weeklyAiInFlight = true;
  try {
    const effective = getEffectiveConfig(db, baseConfig);
    const days = Number.isFinite(options.days)
      ? Math.max(1, Math.min(30, Number(options.days)))
      : 7;

    let previousSnapshot: WeeklyInfographicSnapshot | null = null;
    if (options.tabs && options.tabs.length > 0 && options.tabs.length < 4) {
      try {
        const cachedRow = db
          .prepare(`SELECT value FROM app_settings WHERE key = 'WEEKLY_INFOGRAPHIC_SNAPSHOT_JSON' LIMIT 1`)
          .get() as { value: string } | undefined;
        if (cachedRow?.value) {
          previousSnapshot = JSON.parse(cachedRow.value) as WeeklyInfographicSnapshot;
        }
      } catch {
        previousSnapshot = null;
      }
    }

    const digest = buildWeeklyDigest(db, { days, tz: effective.tz });
    const snapshot = await enrichWeeklyInfographicWithStrata(digest, effective, {
      tabs: options.tabs,
      previousSnapshot,
    });

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ('WEEKLY_INFOGRAPHIC_SNAPSHOT_JSON', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(JSON.stringify(snapshot), nowIso);

    let published: { ok: boolean; error?: string } | undefined;
    const wantPublish = options.publish ?? (effective.weeklyAiAutoPublish ?? true);
    if (wantPublish && effective.vercelPublishUrl && effective.vercelPublishToken) {
      published = await publishWeeklySnapshotToVercel(
        snapshot,
        effective.vercelPublishUrl,
        effective.vercelPublishToken,
      );
    }

    return { ok: true, snapshot, ...(published ? { published } : {}) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    weeklyAiInFlight = false;
  }
}

export function startWeeklyInfographicScheduler(
  db: Database.Database,
  baseConfig: AppConfig,
): ScheduledTask[] {
  for (const t of activeWeeklyTasks) {
    t.stop();
  }
  activeWeeklyTasks = [];

  const effective = getEffectiveConfig(db, baseConfig);
  if (!effective.weeklyAiAutoEnabled) {
    return [];
  }

  const weeklyCron = effective.weeklyAiCron ?? '0 7 * * 0';
  const exprs = parseCronExpressions(weeklyCron);
  const validExprs = exprs.filter((e) => cron.validate(e));

  if (validExprs.length === 0) {
    console.warn(`Invalid WEEKLY_AI_CRON "${weeklyCron}", weekly AI scheduler disabled.`);
    return [];
  }

  for (const expr of validExprs) {
    const task = cron.schedule(
      expr,
      () => {
        void executeWeeklyInfographicRun(db, baseConfig, { trigger: 'cron' }).catch((err) => {
          console.error(
            'Scheduled weekly AI infographic run failed:',
            err instanceof Error ? err.message : err,
          );
        });
      },
      {
        timezone: effective.tz,
      },
    );
    activeWeeklyTasks.push(task);
  }

  return activeWeeklyTasks;
}
