import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import { createNewsRouter } from '../apps/api/src/news-routes.js';
import { createApiRouter } from '../apps/api/src/routes.js';

function makeConfig(): AppConfig {
  return {
    webBindIp: '127.0.0.1',
    webPort: 8088,
    authMode: 'none',
    authUser: 'admin',
    authPass: '',
    tz: 'Asia/Ho_Chi_Minh',
    syncCron: '30 5 * * *',
    maxAnalysesPerRun: 10,
    databasePath: ':memory:',
    githubToken: '',
    goodailistMaxPages: 2,
    goodailistIncludeNewOnly: true,
    goodailistMinRepos: 10,
    checkTagsIfNoRelease: false,
    analyzerChain: ['mock'],
    strataBaseUrl: 'http://127.0.0.1:8889/v1',
    strataModel: 'qwen4-strata',
    strataMaxConcurrency: 1,
    strataMaxTokens: 16384,
    strataConnectTimeoutMs: 3000,
    strataReadTimeoutMs: 120000,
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

describe('Full manual Edit PATCH endpoints', () => {
  it('updates news_clusters fields via PATCH /api/news/clusters/:id', async () => {
    const db = openDatabase(':memory:');
    const app = new Hono();
    app.route('/api/news', createNewsRouter(db, makeConfig()));
    const now = new Date().toISOString();
    const exp = new Date(Date.now() + 86_400_000 * 7).toISOString();

    db.prepare(`
      INSERT INTO news_clusters (
        id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category,
        trust_level, importance_score, safety_ok, is_ai_slop_media,
        primary_media_type, source_links_json, status, is_interest, expires_at, created_at, updated_at
      ) VALUES ('c-edit-1', 'intl', 'Old Title', 'Old Summary', 'Old detail', '', 'AI', 'official', 70, 1, 0, 'article', '[]', 'published', 0, ?, ?, ?)
    `).run(exp, now, now);

    const res = await app.request('/api/news/clusters/c-edit-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        headline_vi: 'New Edited Title',
        summary_vi: 'New Edited Summary',
        key_points: ['Point A', 'Point B'],
        opportunities: ['Opp 1'],
        region: 'vn',
        importance_score: 88,
      }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      item: {
        headline_vi: string;
        summary_vi: string;
        region: string;
        importance_score: number;
        key_points: string[];
        opportunities: string[];
      };
    };
    expect(json.ok).toBe(true);
    expect(json.item.headline_vi).toBe('New Edited Title');
    expect(json.item.region).toBe('vn');
    expect(json.item.importance_score).toBe(88);
    expect(json.item.key_points).toEqual(['Point A', 'Point B']);
    expect(json.item.opportunities).toEqual(['Opp 1']);
    db.close();
  });

  it('updates repo metadata and latest analysis via PATCH /api/repos/:id', async () => {
    const db = openDatabase(':memory:');
    const app = new Hono();
    app.route('/api', createApiRouter(db, makeConfig()));
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO repos (
        id, full_name, owner, name, github_url, description, artifact_type, layer, category,
        country, license, release_status, user_status, rank, rank_delta, stars, stars_1d, stars_1d_pct,
        stars_7d, stars_7d_pct, forks, is_new_badge, first_seen_at, last_seen_at
      ) VALUES ('r-1', 'acme/tool', 'acme', 'tool', 'https://github.com/acme/tool', 'Old desc', 'Skill', 'AI', 'Tools', 'US', 'MIT', 'new', 'unread', 1, 0, 100, 10, 10, 20, 20, 5, 1, ?, ?)
    `).run(now, now);

    db.prepare(`
      INSERT INTO repo_analyses (
        id, repo_id, mode, engine, relevance_score, tldr, compatibility_tags_json,
        risk_flags_json, structured_json, markdown_vi, created_at
      ) VALUES ('a-1', 'r-1', 'full', 'mock', 60, 'Old TLDR', '[]', '[]', '{}', 'Old MD', ?)
    `).run(now);

    const res = await app.request('/api/repos/r-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        description: 'New desc',
        category: 'Automation',
        tldr: 'Updated TLDR',
        markdown_vi: '### Updated report',
        relevance_score: 92,
      }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      repo: { description: string; category: string };
      latest_analysis: { tldr: string; markdown_vi: string; relevance_score: number };
    };
    expect(json.ok).toBe(true);
    expect(json.repo.description).toBe('New desc');
    expect(json.repo.category).toBe('Automation');
    expect(json.latest_analysis.tldr).toBe('Updated TLDR');
    expect(json.latest_analysis.markdown_vi).toBe('### Updated report');
    expect(json.latest_analysis.relevance_score).toBe(92);
    db.close();
  });
});
