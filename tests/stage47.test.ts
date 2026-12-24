import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import { cancelQueuedJob } from '../apps/api/src/queue.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import { isStaticUnchangedRepo, selectIdleBackfillCandidates } from '../apps/api/src/scheduler.js';
import {
  getEffectiveConfig,
  getPublicSettings,
  updateSettings,
  UpdateSettingsSchema,
} from '../apps/api/src/settings.js';

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    webBindIp: '127.0.0.1',
    webPort: 8088,
    authMode: 'none',
    authUser: 'admin',
    authPass: '',
    tz: 'Asia/Ho_Chi_Minh',
    syncCron: '30 5 * * *; 1 12 * * *; 1 15 * * *',
    maxAnalysesPerRun: 10,
    idleBackfillCount: 5,
    databasePath: ':memory:',
    githubToken: '',
    goodailistMaxPages: 2,
    goodailistIncludeNewOnly: true,
    goodailistMinRepos: 10,
    checkTagsIfNoRelease: false,
    analyzerChain: ['mock'],
    strataBaseUrl: 'http://127.0.0.1:8889/v1',
    strataModel: 'test-local-model',
    strataMaxConcurrency: 1,
    strataMaxTokens: 16384,
    strataConnectTimeoutMs: 3000,
    strataReadTimeoutMs: 240000,
    bridgeMode: 'mock',
    agentBridgeUrl: 'http://127.0.0.1:8991',
    agentBridgeToken: '',
    enableHermesNotify: false,
    webhookUrl: '',
    vercelPublishUrl: '',
    vercelPublishToken: '',
    vercelAutoPublish: false,
    ...overrides,
  };
}

function insertRepo(
  db: ReturnType<typeof openDatabase>,
  id: string,
  fullName: string,
  userStatus = 'unread',
) {
  const [owner, name] = fullName.split('/');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO repos (
      id, full_name, owner, name, github_url, description,
      artifact_type, layer, category, country, license,
      latest_release_tag, release_status, etag_repo, etag_release,
      user_status, rank, rank_delta, stars, stars_1d, stars_1d_pct,
      stars_7d, stars_7d_pct, forks, is_new_badge, first_seen_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, 'Demo', 'MCP server', 'Application', 'AI Tools', '', 'MIT', NULL, 'unchanged', NULL, NULL, ?, 1, 0, 100, 10, 10, 20, 20, 5, 0, ?, ?)
  `).run(id, fullName, owner, name, `https://github.com/${fullName}`, userStatus, now, now);
}

function insertAnalysis(db: ReturnType<typeof openDatabase>, id: string, repoId: string) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO repo_analyses (
      id, repo_id, mode, engine, release_tag, relevance_score, tldr,
      compatibility_tags_json, risk_flags_json, structured_json, markdown_vi, created_at
    ) VALUES (?, ?, 'full', 'mock', NULL, 80, 'Demo tldr', '[]', '[]', '{}', 'Demo', ?)
  `).run(id, repoId, now);
}

function insertCacheRow(
  db: ReturnType<typeof openDatabase>,
  fullName: string,
  rank: number,
) {
  const [owner, name] = fullName.split('/');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO goodailist_cache (
      full_name, owner, name, github_url, rank, stars, stars_1d, stars_1d_pct,
      stars_7d, stars_7d_pct, forks, description, artifact_type, layer, category,
      country, created_date, updated_date, is_new_badge, source, fetched_at
    ) VALUES (?, ?, ?, ?, ?, 500, 20, 4, 80, 16, 15, 'Demo', 'MCP server', 'Application', 'AI Tools', '', '2026-12-01', '2026-12-20', 0, 'goodailist', ?)
  `).run(fullName, owner, name, `https://github.com/${fullName}`, rank, now);
}

function insertJob(
  db: ReturnType<typeof openDatabase>,
  id: string,
  repoId: string,
  status: 'queued' | 'running' | 'done' | 'failed',
) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO analysis_jobs (id, repo_id, engine, mode, status, error, created_at, updated_at)
    VALUES (?, ?, 'strata', 'deep', ?, NULL, ?, ?)
  `).run(id, repoId, status, now, now);
}

describe('Chặng 4.7: Cancel Queued Jobs', () => {
  it('cancels queued jobs, refuses running/done jobs, and returns 404 for unknown IDs', async () => {
    const db = openDatabase(':memory:');
    const cfg = makeTestConfig();
    insertRepo(db, 'repo-c1', 'demo/cancel-1');
    insertJob(db, 'job-queued-1', 'repo-c1', 'queued');
    insertJob(db, 'job-queued-2', 'repo-c1', 'queued');
    insertJob(db, 'job-running-1', 'repo-c1', 'running');
    insertJob(db, 'job-done-1', 'repo-c1', 'done');

    const directOk = cancelQueuedJob(db, 'job-queued-1');
    expect(directOk.ok).toBe(true);
    expect(directOk.job?.status).toBe('failed');
    expect(directOk.job?.error).toBe('Đã hủy bởi người dùng');

    const directRun = cancelQueuedJob(db, 'job-running-1');
    expect(directRun).toMatchObject({ ok: false, reason: 'already_running' });

    const directDone = cancelQueuedJob(db, 'job-done-1');
    expect(directDone).toMatchObject({ ok: false, reason: 'already_finished' });

    const directMissing = cancelQueuedJob(db, 'job-missing');
    expect(directMissing).toMatchObject({ ok: false, reason: 'not_found' });

    const router = createApiRouter(db, cfg);

    const resOk = await router.request('/jobs/job-queued-2', { method: 'DELETE' });
    expect(resOk.status).toBe(200);
    const jsonOk = (await resOk.json()) as { ok: boolean; job: { status: string } };
    expect(jsonOk.ok).toBe(true);
    expect(jsonOk.job.status).toBe('failed');

    const resRun = await router.request('/jobs/job-running-1', { method: 'DELETE' });
    expect(resRun.status).toBe(409);

    const resDone = await router.request('/jobs/job-done-1', { method: 'DELETE' });
    expect(resDone.status).toBe(409);

    const resMissing = await router.request('/jobs/no-such-job', { method: 'DELETE' });
    expect(resMissing.status).toBe(404);

    db.close();
  });
});

describe('Chặng 4.7: IDLE_BACKFILL_COUNT validation & persistence', () => {
  it('validates 0..20 and persists in app_settings', () => {
    expect(UpdateSettingsSchema.safeParse({ IDLE_BACKFILL_COUNT: -1 }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ IDLE_BACKFILL_COUNT: 21 }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ IDLE_BACKFILL_COUNT: 0 }).success).toBe(true);
    expect(UpdateSettingsSchema.safeParse({ IDLE_BACKFILL_COUNT: 5 }).success).toBe(true);
    expect(UpdateSettingsSchema.safeParse({ IDLE_BACKFILL_COUNT: 20 }).success).toBe(true);

    const db = openDatabase(':memory:');
    const base = makeTestConfig();

    expect(getPublicSettings(db, base).values.IDLE_BACKFILL_COUNT).toBe(5);
    expect(getEffectiveConfig(db, base).idleBackfillCount).toBe(5);

    const updated = updateSettings(db, base, { IDLE_BACKFILL_COUNT: 8 });
    expect(updated.values.IDLE_BACKFILL_COUNT).toBe(8);
    expect(updated.sources.IDLE_BACKFILL_COUNT).toBe('db');
    expect(getEffectiveConfig(db, base).idleBackfillCount).toBe(8);

    const zeroed = updateSettings(db, base, { IDLE_BACKFILL_COUNT: 0 });
    expect(zeroed.values.IDLE_BACKFILL_COUNT).toBe(0);
    expect(getEffectiveConfig(db, base).idleBackfillCount).toBe(0);

    db.close();
  });
});

describe('Chặng 4.7: Idle Backfill & Static Unchanged Repo Skip', () => {
  it('picks highest-ranked unanalyzed repos skipping already-analyzed and ignored repos', () => {
    const db = openDatabase(':memory:');
    insertCacheRow(db, 'org/rank1-analyzed', 1);
    insertCacheRow(db, 'org/rank2-ignored', 2);
    insertCacheRow(db, 'org/rank3-tracked-unanalyzed', 3);
    insertCacheRow(db, 'org/rank4-fresh', 4);
    insertCacheRow(db, 'org/rank5-excluded', 5);
    insertCacheRow(db, 'org/rank6-fresh', 6);

    insertRepo(db, 'r1', 'org/rank1-analyzed', 'unread');
    insertAnalysis(db, 'a1', 'r1');

    insertRepo(db, 'r2', 'org/rank2-ignored', 'ignored');
    insertRepo(db, 'r3', 'org/rank3-tracked-unanalyzed', 'unread');

    const picked = selectIdleBackfillCandidates(db, 5, new Set(['org/rank5-excluded']));
    expect(picked.map((p) => p.fullName)).toEqual([
      'org/rank3-tracked-unanalyzed',
      'org/rank4-fresh',
      'org/rank6-fresh',
    ]);
    expect(picked[0].repoId).toBe('r3');
    expect(picked[1].repoId).toBeNull();

    const capped = selectIdleBackfillCandidates(db, 2);
    expect(capped.map((p) => p.fullName)).toEqual([
      'org/rank3-tracked-unanalyzed',
      'org/rank4-fresh',
    ]);

    expect(selectIdleBackfillCandidates(db, 0)).toEqual([]);
    db.close();
  });

  it('skips GitHub release check when repo is analyzed, unchanged rank, no new_release, and checked <24h', () => {
    const now = Date.now();
    const recentIso = new Date(now - 2 * 3600_000).toISOString();
    const staleIso = new Date(now - 26 * 3600_000).toISOString();

    const baseRow = {
      id: 'r1',
      full_name: 'demo/static',
      latest_release_tag: 'v1.0.0',
      etag_release: '"etag-1"',
      release_status: 'unchanged',
      analysis_count: 1,
      rank_delta: 0,
      rank: 4,
      cache_rank: 4,
      last_seen_at: recentIso,
      latest_analysis_at: recentIso,
    };

    expect(isStaticUnchangedRepo(baseRow, now)).toBe(true);
    expect(isStaticUnchangedRepo({ ...baseRow, analysis_count: 0 }, now)).toBe(false);
    expect(isStaticUnchangedRepo({ ...baseRow, release_status: 'new_release' }, now)).toBe(false);
    expect(isStaticUnchangedRepo({ ...baseRow, rank_delta: 2 }, now)).toBe(false);
    expect(isStaticUnchangedRepo({ ...baseRow, cache_rank: 5 }, now)).toBe(false);
    expect(
      isStaticUnchangedRepo({ ...baseRow, last_seen_at: staleIso, latest_analysis_at: staleIso }, now),
    ).toBe(false);
    expect(
      isStaticUnchangedRepo({ ...baseRow, last_seen_at: staleIso, latest_analysis_at: recentIso }, now),
    ).toBe(true);
  });

  it('exposes storage stats on GET /api/health without leaking absolute paths', async () => {
    const db = openDatabase(':memory:');
    const cfg = makeTestConfig();
    const router = createApiRouter(db, cfg);

    const res = await router.request('/health');
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      storage?: {
        db_bytes: number;
        db_wal_bytes: number;
        backup_count: number;
        latest_backup_date: string | null;
      };
    };

    expect(json.storage).toEqual({
      db_bytes: 0,
      db_wal_bytes: 0,
      backup_count: 0,
      latest_backup_date: null,
    });

    db.close();
  });
});
