import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import cron, { type ScheduledTask } from 'node-cron';
import { GitHubClient } from '../../../worker/github/client.js';
import { sendDigestNotification } from '../../../worker/notify.js';
import {
  executeLiveAnalysisForRepo,
  type SyncPipelineConfig,
} from '../../../worker/pipeline/sync.js';
import type { AnalysisEngine, AnalysisMode } from '../../../worker/schemas.js';
import type { AppConfig } from './config.js';
import { refreshDigestImages } from './digest-images.js';
import { refreshDirectoryFromLive, trackDirectoryRepo } from './directory.js';
import { runMockSync } from './mock-bridge.js';
import {
  buildPublicDigestSnapshot,
  publishSnapshotToVercel,
} from '../../../worker/publish/exporter.js';
import { getEffectiveConfig, formatCronScheduleTimes, parseCronExpressions } from './settings.js';

export function toSyncPipelineConfig(config: AppConfig): SyncPipelineConfig {
  return {
    chain: config.analyzerChain,
    bridgeMode: config.bridgeMode,
    strataBaseUrl: config.strataBaseUrl,
    strataModel: config.strataModel,
    strataMaxConcurrency: config.strataMaxConcurrency,
    strataMaxTokens: config.strataMaxTokens,
    strataConnectTimeoutMs: config.strataConnectTimeoutMs,
    strataReadTimeoutMs: config.strataReadTimeoutMs,
    agentBridgeUrl: config.agentBridgeUrl,
    agentBridgeToken: config.agentBridgeToken,
    githubToken: config.githubToken,
    goodailistMaxPages: config.goodailistMaxPages,
    goodailistIncludeNewOnly: config.goodailistIncludeNewOnly,
    goodailistMinRepos: config.goodailistMinRepos,
    checkTagsIfNoRelease: config.checkTagsIfNoRelease,
    enableHermesNotify: config.enableHermesNotify,
    webhookUrl: config.webhookUrl,
  };
}

let syncInFlight = false;
let activeTasks: ScheduledTask[] = [];

interface CandidateItem {
  fullName: string;
  repoId: string | null;
  mode: AnalysisMode;
  kind: 'new' | 'new_release';
  priorityGroup: 'watchlist' | 'top10' | 'new_trending';
}

async function runPrioritySyncRun(
  db: Database.Database,
  effective: AppConfig,
  trigger: 'cron' | 'manual',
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

  try {
    // 1. Refresh Kho GoodAIList live (falls back safely to existing cache when offline)
    const dirRes = await refreshDirectoryFromLive(db, effective);
    notes.push(dirRes.ok ? `dir=live(${dirRes.count})` : `dir=cache(${dirRes.error ?? 'offline'})`);

    // 2. Refresh README hero images for Top 10 & Watchlist (zero GitHub API quota)
    const imgRes = await refreshDigestImages(db, { limit: 15 }).catch(() => ({
      processed: 0,
      heroesFound: 0,
    }));
    notes.push(`imgs=${imgRes.heroesFound}/${imgRes.processed}`);

    const candidates: CandidateItem[] = [];
    const seen = new Set<string>();

    const checkTrackedDeltaOrMissing = async (row: {
      id: string;
      full_name: string;
      latest_release_tag: string | null;
      etag_release: string | null;
      release_status: string;
      analysis_count: number;
    }): Promise<{ action: 'full' | 'delta' | 'unchanged' }> => {
      if (row.analysis_count === 0) {
        return { action: 'full' };
      }
      if (row.release_status === 'new_release') {
        return { action: 'delta' };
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
          (SELECT COUNT(*) FROM repo_analyses ra WHERE ra.repo_id = r.id) AS analysis_count
        FROM repos r
        WHERE r.user_status = 'watchlist'
        ORDER BY r.stars_1d DESC, r.rank ASC
      `)
      .all() as Array<{
      id: string;
      full_name: string;
      latest_release_tag: string | null;
      etag_release: string | null;
      release_status: string;
      analysis_count: number;
    }>;

    for (const r of watchlistRows) {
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
        SELECT c.full_name, r.id AS repo_id, r.latest_release_tag, r.etag_release, r.release_status, r.user_status,
          COALESCE((SELECT COUNT(*) FROM repo_analyses ra WHERE ra.repo_id = r.id), 0) AS analysis_count
        FROM goodailist_cache c
        LEFT JOIN repos r ON r.full_name = c.full_name
        ORDER BY c.rank ASC
        LIMIT 10
      `)
      .all() as Array<{
      full_name: string;
      repo_id: string | null;
      latest_release_tag: string | null;
      etag_release: string | null;
      release_status: string | null;
      user_status: string | null;
      analysis_count: number;
    }>;

    for (const row of top10Rows) {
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

    // Execute up to MAX_ANALYSES_PER_RUN sequential pre-analyses
    const cap = Math.max(1, Math.min(30, effective.maxAnalysesPerRun));
    const toAnalyze = candidates.slice(0, cap);
    if (candidates.length > cap) {
      notes.push(`capped=${cap}/${candidates.length}`);
    }

    const pipelineCfg = toSyncPipelineConfig(effective);
    const preferredEngine = (effective.analyzerChain[0] as AnalysisEngine | undefined) ?? 'strata';

    for (const item of toAnalyze) {
      try {
        let targetRepoId = item.repoId;
        if (!targetRepoId) {
          const tracked = await trackDirectoryRepo(db, effective, item.fullName, { analyze: false });
          targetRepoId = tracked.repo_id;
        }
        const res = await executeLiveAnalysisForRepo(
          db,
          pipelineCfg,
          targetRepoId,
          preferredEngine,
          item.mode,
        );
        quotaRemaining = res.quotaRemaining ?? quotaRemaining;
        if (item.kind === 'new_release') {
          newReleaseCount += 1;
          highlights.push({ fullName: item.fullName, score: res.score, status: 'Release mới' });
        } else {
          newCount += 1;
          highlights.push({ fullName: item.fullName, score: res.score, status: 'Mới' });
        }
      } catch (err) {
        errorCount += 1;
        notes.push(`${item.fullName}: ${err instanceof Error ? err.message : 'error'}`);
      }
    }

    if (effective.enableHermesNotify && effective.webhookUrl && (newCount > 0 || newReleaseCount > 0)) {
      const notifyRes = await sendDigestNotification({
        webhookUrl: effective.webhookUrl,
        scannedCount,
        newCount,
        newReleaseCount,
        highlights: highlights.sort((a, b) => b.score - a.score),
      });
      if (!notifyRes.ok && notifyRes.error) {
        notes.push(`notify: ${notifyRes.error}`);
      }
    }

    if (effective.vercelAutoPublish && effective.vercelPublishUrl && effective.vercelPublishToken) {
      try {
        const snapshot = buildPublicDigestSnapshot(db, {
          tz: effective.tz,
          scheduleTimes: formatCronScheduleTimes(effective.syncCron),
          extraSecrets: [
            effective.githubToken,
            effective.agentBridgeToken,
            effective.webhookUrl,
            effective.authPass,
            effective.vercelPublishToken,
          ],
        });
        const pubRes = await publishSnapshotToVercel(
          snapshot,
          effective.vercelPublishUrl,
          effective.vercelPublishToken,
        );
        notes.push(pubRes.ok ? `vercel=ok(${pubRes.edition_date})` : `vercel=err(${pubRes.error ?? 'failed'})`);
      } catch (pubErr) {
        notes.push(`vercel=err(${pubErr instanceof Error ? pubErr.message : 'failed'})`);
      }
    }

    const finalStatus = errorCount === 0 ? 'ok' : newCount + newReleaseCount > 0 ? 'partial' : 'failed';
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
  try {
    const effective = getEffectiveConfig(db, baseConfig);
    const hasStrata = effective.analyzerChain.some((e) => e.trim().toLowerCase() === 'strata');
    if (effective.bridgeMode === 'mock' && !hasStrata) {
      return runMockSync(db, trigger);
    }
    return await runPrioritySyncRun(db, effective, trigger);
  } finally {
    syncInFlight = false;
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
