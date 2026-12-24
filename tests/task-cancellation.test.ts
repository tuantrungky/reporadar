import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import { createNewsRouter } from '../apps/api/src/news-routes.js';
import { cancelAllActiveJobs, cancelQueuedJob } from '../apps/api/src/queue.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import { recoverStaleSyncRuns } from '../apps/api/src/scheduler.js';
import { runNewsSyncPipeline, type NewsSyncProgress } from '../worker/news/pipeline.js';
import { buildFallbackClusterSummary } from '../worker/news/summarizer.js';
import type { NewsSourceRecord, NormalizedNewsItem } from '../worker/news/types.js';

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

function insertRepo(db: ReturnType<typeof openDatabase>, id: string, fullName: string) {
  const [owner, name] = fullName.split('/');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO repos (
      id, full_name, owner, name, github_url, description,
      artifact_type, layer, category, country, license,
      latest_release_tag, release_status, etag_repo, etag_release,
      user_status, rank, rank_delta, stars, stars_1d, stars_1d_pct,
      stars_7d, stars_7d_pct, forks, is_new_badge, first_seen_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, 'Demo', 'MCP server', 'Application', 'AI Tools', '', 'MIT', NULL, 'unchanged', NULL, NULL, 'unread', 1, 0, 100, 10, 10, 20, 20, 5, 0, ?, ?)
  `).run(id, fullName, owner, name, `https://github.com/${fullName}`, now, now);
}

function insertJob(
  db: ReturnType<typeof openDatabase>,
  id: string,
  repoId: string,
  status: 'queued' | 'running' | 'done' | 'failed',
) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO analysis_jobs (id, repo_id, engine, mode, status, priority, error, created_at, updated_at)
    VALUES (?, ?, 'strata', 'deep', ?, 1, NULL, ?, ?)
  `).run(id, repoId, status, now, now);
}

function makeItem(sourceId: string, idx: number, nowIso: string): NormalizedNewsItem {
  return {
    source_id: sourceId,
    external_id: `${sourceId}-${idx}`,
    url: `https://example.com/${sourceId}/${idx}`,
    canonical_url: `https://example.com/${sourceId}/${idx}`,
    title: `Major AI Architecture Update ${idx} Release Benchmark`,
    summary_raw: `Engineering announcement details for item ${idx}.`,
    media_type: 'article',
    thumbnail_url: null,
    embed_url: null,
    engagement_score: 100 + idx,
    region: 'intl',
    published_at: nowIso,
  };
}

describe('universal task cancellation', () => {
  it('aborts runNewsSyncPipeline during source fetch and keeps fetched items', async () => {
    const db = openDatabase(':memory:');
    db.prepare('DELETE FROM news_sources').run();
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, sort_order, max_items_per_run, enabled, region, created_at)
       VALUES
         ('src-a', 'Source A', 'rss', 'https://a.example.com/feed.xml', NULL, 1, 10, 5, 1, 'intl', ?),
         ('src-b', 'Source B', 'rss', 'https://b.example.com/feed.xml', NULL, 1, 20, 5, 1, 'intl', ?)`,
    ).run(nowIso, nowIso);

    const ac = new AbortController();
    const fetchedSources: string[] = [];
    const progressEvents: NewsSyncProgress[] = [];

    const res = await runNewsSyncPipeline(db, {
      now: new Date(nowIso),
      signal: ac.signal,
      rateLimitMs: 0,
      sleepFn: async () => {},
      onProgress: (p) => progressEvents.push(p),
      sourceFetcher: async (source: NewsSourceRecord) => {
        fetchedSources.push(source.id);
        ac.abort('user_stop');
        return [makeItem(source.id, 1, nowIso)];
      },
      clusterSummarizer: async (draft) => ({
        summary: buildFallbackClusterSummary(draft),
        usedFallback: true,
        error: 'should not summarize after abort',
      }),
    });

    expect(fetchedSources).toEqual(['src-a']);
    expect(res.itemsIngested).toBe(1);
    expect(res.clustersCreated).toBe(0);
    expect(res.notes.some((n) => n.includes('cancelled=true'))).toBe(true);
    expect(progressEvents.at(-1)?.cancelled).toBe(true);
    expect(progressEvents.at(-1)?.running).toBe(false);
    db.close();
  });

  it('aborts runNewsSyncPipeline mid-summarization after first cluster', async () => {
    const db = openDatabase(':memory:');
    db.prepare('DELETE FROM news_sources').run();
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, sort_order, max_items_per_run, enabled, region, created_at)
       VALUES ('src-a', 'Source A', 'rss', 'https://a.example.com/feed.xml', NULL, 1, 10, 5, 1, 'intl', ?)`,
    ).run(nowIso);

    const ac = new AbortController();
    let summarizeCalls = 0;

    const res = await runNewsSyncPipeline(db, {
      now: new Date(nowIso),
      signal: ac.signal,
      rateLimitMs: 0,
      sleepFn: async () => {},
      sourceFetcher: async (source: NewsSourceRecord) => [
        {
          ...makeItem(source.id, 1, nowIso),
          title: 'OpenAI ships new coding model reasoning engine',
        },
        {
          ...makeItem(source.id, 2, nowIso),
          title: 'Anthropic releases database connector protocol update',
        },
      ],
      clusterSummarizer: async (draft) => {
        summarizeCalls += 1;
        if (summarizeCalls === 2) {
          ac.abort('user_stop');
        }
        return {
          summary: {
            headline_vi: `Đã tóm tắt: ${draft.items[0]?.title ?? 'Tin'}`,
            summary_vi: 'Tóm tắt kiểm thử.',
            detail_vi: 'Chi tiết kiểm thử.',
            takeaway_vi: 'Điểm chính.',
            category: 'Model',
            trust_level: 'multi_source',
            importance_score: 75,
            safety_ok: true,
          },
          usedFallback: false,
        };
      },
    });

    expect(summarizeCalls).toBe(2);
    expect(res.itemsIngested).toBe(2);
    expect(res.clustersCreated).toBe(1);
    expect(res.notes.some((n) => n.includes('cancelled=true'))).toBe(true);
    db.close();
  });

  it('cancelAllActiveJobs cancels both queued and running jobs while preserving done jobs', () => {
    const db = openDatabase(':memory:');
    insertRepo(db, 'r1', 'org/one');
    insertRepo(db, 'r2', 'org/two');
    insertRepo(db, 'r3', 'org/three');
    insertJob(db, 'j-run', 'r1', 'running');
    insertJob(db, 'j-q', 'r2', 'queued');
    insertJob(db, 'j-done', 'r3', 'done');

    // Legacy single cancel still refuses running job
    expect(cancelQueuedJob(db, 'j-run').reason).toBe('already_running');

    const res = cancelAllActiveJobs(db);
    expect(res).toEqual({ ok: true, cancelled: 2 });

    const rows = db
      .prepare('SELECT id, status, error FROM analysis_jobs ORDER BY id ASC')
      .all() as Array<{ id: string; status: string; error: string | null }>;

    expect(rows).toEqual([
      { id: 'j-done', status: 'done', error: null },
      { id: 'j-q', status: 'failed', error: 'Đã dừng tất cả bởi người dùng' },
      { id: 'j-run', status: 'failed', error: 'Đã dừng tất cả bởi người dùng' },
    ]);
    db.close();
  });

  it('exposes POST /jobs/stop-all, POST /sync/stop, and POST /news/sync/stop', async () => {
    const db = openDatabase(':memory:');
    const cfg = makeTestConfig();
    insertRepo(db, 'r1', 'org/one');
    insertJob(db, 'j-q', 'r1', 'queued');

    const api = createApiRouter(db, cfg);
    const newsApi = createNewsRouter(db, cfg);

    const stopAllRes = await api.request('/jobs/stop-all', { method: 'POST' });
    expect(stopAllRes.status).toBe(200);
    expect(await stopAllRes.json()).toEqual({ ok: true, cancelled: 1 });

    const stopRepoSyncRes = await api.request('/sync/stop', { method: 'POST' });
    expect(stopRepoSyncRes.status).toBe(200);
    expect(await stopRepoSyncRes.json()).toEqual({ ok: true, wasRunning: false });

    const stopNewsSyncRes = await newsApi.request('/sync/stop', { method: 'POST' });
    expect(stopNewsSyncRes.status).toBe(200);
    expect(await stopNewsSyncRes.json()).toEqual({ ok: true, wasRunning: false });

    db.close();
  });

  it('recoverStaleSyncRuns marks interrupted running sync_runs as failed on startup', () => {
    const db = openDatabase(':memory:');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO sync_runs (
        id, trigger, status, scanned_count, new_count, new_release_count,
        unchanged_count, error_count, github_quota_remaining, notes, started_at, finished_at
      ) VALUES
        ('sync-stuck', 'cron', 'running', 0, 0, 0, 0, 0, NULL, '', ?, NULL),
        ('sync-ok', 'cron', 'ok', 10, 2, 0, 8, 0, 4900, 'ok', ?, ?)
    `).run(now, now, now);

    expect(recoverStaleSyncRuns(db)).toBe(1);

    const rows = db
      .prepare('SELECT id, status, notes, finished_at FROM sync_runs ORDER BY id ASC')
      .all() as Array<{ id: string; status: string; notes: string; finished_at: string | null }>;

    expect(rows[0]?.status).toBe('ok');
    expect(rows[1]?.status).toBe('failed');
    expect(rows[1]?.notes).toContain('Gián đoạn');
    expect(rows[1]?.finished_at).toBeTruthy();
    db.close();
  });
});
