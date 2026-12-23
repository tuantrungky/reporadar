import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import {
  enqueueAnalysisJob,
  getActiveQueueSnapshot,
  recoverStaleQueueJobs,
  setQueueExecutorForTest,
} from '../apps/api/src/queue.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import { renderSafeMarkdown } from '../worker/sanitize.js';

function makeTestConfig(): AppConfig {
  return {
    webBindIp: '127.0.0.1',
    webPort: 8088,
    authMode: 'none',
    authUser: 'admin',
    authPass: '',
    tz: 'Asia/Ho_Chi_Minh',
    syncCron: '30 5 * * *; 1 12 * * *; 1 15 * * *',
    maxAnalysesPerRun: 10,
    databasePath: ':memory:',
    githubToken: '',
    goodailistMaxPages: 2,
    goodailistIncludeNewOnly: true,
    goodailistMinRepos: 10,
    checkTagsIfNoRelease: false,
    analyzerChain: ['mock'],
    strataBaseUrl: 'http://127.0.0.1:8889/v1',
    strataModel: 'qwen4-35b-a3b-gsq-rco-q3_k_xl',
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
  };
}

function insertDummyRepo(db: ReturnType<typeof openDatabase>, id: string, fullName: string) {
  const [owner, name] = fullName.split('/');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO repos (
      id, full_name, owner, name, github_url, description,
      artifact_type, layer, category, country, license,
      latest_release_tag, release_status, etag_repo, etag_release,
      user_status, rank, rank_delta, stars, stars_1d, stars_1d_pct,
      stars_7d, stars_7d_pct, forks, is_new_badge, first_seen_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, 'Dummy', 'MCP server', 'Application', 'AI Tools', '', 'MIT', NULL, 'new', NULL, NULL, 'unread', 1, 0, 100, 10, 10, 20, 20, 5, 1, ?, ?)
  `).run(id, fullName, owner, name, `https://github.com/${fullName}`, now, now);
}

describe('Durable SQLite FIFO Analysis Queue', () => {
  it('runs jobs sequentially (concurrency=1) in FIFO order and deduplicates active repo_id', async () => {
    const db = openDatabase(':memory:');
    const cfg = makeTestConfig();
    insertDummyRepo(db, 'repo-q1', 'demo/repo-q1');
    insertDummyRepo(db, 'repo-q2', 'demo/repo-q2');
    insertDummyRepo(db, 'repo-q3', 'demo/repo-q3');

    const events: string[] = [];
    setQueueExecutorForTest(db, async (database, _effective, job) => {
      events.push(`start:${job.repo_id}`);
      database
        .prepare(`UPDATE analysis_jobs SET status = 'running', updated_at = ? WHERE id = ?`)
        .run(new Date().toISOString(), job.id);
      await new Promise((r) => setTimeout(r, 25));
      database
        .prepare(`UPDATE analysis_jobs SET status = 'done', updated_at = ? WHERE id = ?`)
        .run(new Date().toISOString(), job.id);
      events.push(`end:${job.repo_id}`);
    });

    const q1 = enqueueAnalysisJob(db, cfg, 'repo-q1');
    const q1Dup = enqueueAnalysisJob(db, cfg, 'repo-q1');
    const q2 = enqueueAnalysisJob(db, cfg, 'repo-q2');
    const q3 = enqueueAnalysisJob(db, cfg, 'repo-q3');

    expect(q1.already_queued).toBe(false);
    expect(q1Dup.already_queued).toBe(true);
    expect(q1Dup.job.id).toBe(q1.job.id);
    expect(q2.position).toBe(2);
    expect(q3.position).toBe(3);

    // Wait for all 3 sequential jobs (~75ms)
    for (let i = 0; i < 40; i++) {
      if (getActiveQueueSnapshot(db).active_count === 0) break;
      await new Promise((r) => setTimeout(r, 20));
    }

    expect(events).toEqual([
      'start:repo-q1',
      'end:repo-q1',
      'start:repo-q2',
      'end:repo-q2',
      'start:repo-q3',
      'end:repo-q3',
    ]);
    db.close();
  });

  it('recovers stale running jobs back to queued on startup', async () => {
    const db = openDatabase(':memory:');
    const cfg = makeTestConfig();
    insertDummyRepo(db, 'repo-stale', 'demo/repo-stale');

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO analysis_jobs (id, repo_id, engine, mode, status, error, created_at, updated_at)
      VALUES ('job-stale-1', 'repo-stale', 'mock', 'full', 'running', NULL, ?, ?)
    `).run(now, now);

    setQueueExecutorForTest(db, async (database, _effective, job) => {
      database
        .prepare(`UPDATE analysis_jobs SET status = 'done', updated_at = ? WHERE id = ?`)
        .run(new Date().toISOString(), job.id);
    });

    const recoveredCount = recoverStaleQueueJobs(db, cfg);
    expect(recoveredCount).toBe(1);

    for (let i = 0; i < 30; i++) {
      if (getActiveQueueSnapshot(db).active_count === 0) break;
      await new Promise((r) => setTimeout(r, 15));
    }

    const row = db.prepare(`SELECT status FROM analysis_jobs WHERE id = 'job-stale-1'`).get() as {
      status: string;
    };
    expect(row.status).toBe('done');
    db.close();
  });
});

describe('Watchlist Auto-Enqueue & Table Scroll Wrapper', () => {
  it('auto-enqueues unanalyzed repo on Watchlist without duplicating', async () => {
    const db = openDatabase(':memory:');
    const cfg = makeTestConfig();
    insertDummyRepo(db, 'repo-unanalyzed', 'demo/unanalyzed-mcp');

    let executed = 0;
    setQueueExecutorForTest(db, async (database, _effective, job) => {
      executed += 1;
      await new Promise((r) => setTimeout(r, 30));
      database
        .prepare(`UPDATE analysis_jobs SET status = 'done', updated_at = ? WHERE id = ?`)
        .run(new Date().toISOString(), job.id);
    });

    const router = createApiRouter(db, cfg);

    // First watchlist toggle -> queues job
    const res1 = await router.request('/repos/repo-unanalyzed/status', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'watchlist' }),
    });
    expect(res1.status).toBe(200);
    const json1 = (await res1.json()) as { ok: boolean; queued_job: { id: string } | null; queue_position: number | null };
    expect(json1.ok).toBe(true);
    expect(json1.queued_job?.id).toBeTruthy();
    expect(json1.queue_position).toBe(1);

    // Repeated watchlist toggle while active -> returns same queued job, does NOT double-execute
    const res2 = await router.request('/repos/repo-unanalyzed/status', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'watchlist' }),
    });
    const json2 = (await res2.json()) as { queued_job: { id: string } | null };
    expect(json2.queued_job?.id).toBe(json1.queued_job?.id);

    // Active snapshot reports repo_full_name
    const snapRes = await router.request('/jobs?active=true');
    expect(snapRes.status).toBe(200);

    for (let i = 0; i < 30; i++) {
      if (getActiveQueueSnapshot(db).active_count === 0) break;
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(executed).toBe(1);

    db.close();
  });

  it('wraps Markdown tables inside div.table-scroll while stripping XSS', () => {
    const md = [
      '| Cột A | Cột B |',
      '| --- | --- |',
      '| Giá trị 1 | `code` |',
      '',
      '<script>alert(1)</script>',
    ].join('\n');

    const html = renderSafeMarkdown(md);
    expect(html).toContain('<div class="table-scroll"><table>');
    expect(html).toContain('</table></div>');
    expect(html).not.toContain('<script');
  });
});
