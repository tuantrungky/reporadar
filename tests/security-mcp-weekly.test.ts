import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase, runMigrations } from '../apps/api/src/db.js';
import {
  createAuthMiddleware,
  createSessionToken,
  defaultLoginRateLimiter,
  LoginRateLimiter,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from '../apps/api/src/middleware/auth.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import { getEffectiveConfig, updateSettings } from '../apps/api/src/settings.js';
import { processTelegramUpdate } from '../apps/api/src/telegram-bot.js';
import { decideClusterStatus } from '../worker/news/publish-gate.js';
import { buildWeeklyDigest } from '../worker/publish/weekly.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    webBindIp: '127.0.0.1',
    webPort: 8088,
    authMode: 'basic',
    authUser: 'admin',
    authPass: 'super-secret-pass',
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
    agentBridgeToken: 'mcp-bridge-token',
    enableHermesNotify: false,
    webhookUrl: '',
    vercelPublishUrl: '',
    vercelPublishToken: '',
    vercelAutoPublish: false,
    telegramBotToken: '123:SECRET_TOK',
    telegramAllowedUserId: '12345',
    ...overrides,
  };
}

function seedSampleData(db: ReturnType<typeof openDatabase>) {
  const now = new Date();
  const nowIso = now.toISOString();
  const expIso = new Date(now.getTime() + 7 * 86_400_000).toISOString();

  db.prepare(
    `INSERT INTO news_clusters (
      id, region, is_interest, headline_vi, summary_vi, detail_vi, takeaway_vi,
      category, trust_level, importance_score, safety_ok, is_ai_slop_media,
      primary_media_type, source_links_json, tags_json, status, expires_at, created_at, updated_at
    ) VALUES
      ('clu-wk-intl-1', 'intl', 0, 'MCP Protocol v2 ra mắt', 'Chuẩn kết nối agent mới nhanh hơn.', 'Chi tiết MCP v2.', 'Nên cập nhật SDK.', 'MCP', 'official', 92, 1, 0, 'article', '[{"title":"MCP","url":"https://example.com/mcp"}]', '["mcp","agent"]', 'published', ?, ?, ?),
      ('clu-wk-vn-1', 'vn', 0, 'Việt Nam thử nghiệm trung tâm AI', 'Hạ tầng GPU mới cho doanh nghiệp.', 'Chi tiết trung tâm AI.', '', 'AI', 'multi_source', 78, 1, 0, 'article', '[{"title":"VTV","url":"https://vtv.vn/ai"}]', '["vietnam","ai"]', 'published', ?, ?, ?)`,
  ).run(expIso, nowIso, nowIso, expIso, nowIso, nowIso);

  db.prepare(
    `INSERT INTO repos (
      id, full_name, owner, name, github_url, description, artifact_type, layer,
      category, country, license, latest_release_tag, release_status, user_status,
      rank, rank_delta, stars, stars_1d, stars_1d_pct, stars_7d, stars_7d_pct,
      forks, is_new_badge, first_seen_at, last_seen_at
    ) VALUES (
      'repo-wk-1', 'modelcontextprotocol/servers', 'modelcontextprotocol', 'servers',
      'https://github.com/modelcontextprotocol/servers', 'Official MCP reference servers',
      'MCP server', 'tooling', 'MCP', 'US', 'MIT', 'v2.0.0', 'new_release', 'watchlist',
      1, 2, 18000, 420, 2.4, 2100, 13.2, 1500, 1, ?, ?
    )`,
  ).run(nowIso, nowIso);
}

describe('Security hardening: HMAC sessions, rate limit & CSRF', () => {
  it('signs, verifies, rejects tampered and expired session tokens', () => {
    const now = Date.now();
    const token = createSessionToken('admin', 'my-secret', 60, now);
    expect(verifySessionToken(token, 'my-secret', now)).toEqual({ valid: true, user: 'admin' });
    expect(verifySessionToken(token, 'wrong-secret', now).valid).toBe(false);
    expect(verifySessionToken(`${token}x`, 'my-secret', now).valid).toBe(false);
    expect(verifySessionToken(token, 'my-secret', now + 61_000).valid).toBe(false);
  });

  it('locks out an IP after 5 failed attempts', () => {
    const limiter = new LoginRateLimiter({ maxAttempts: 5, windowMs: 60_000, lockMs: 30_000 });
    const now = 1_000_000;
    for (let i = 0; i < 4; i += 1) {
      expect(limiter.recordFailure('10.0.0.5', now + i).locked).toBe(false);
      expect(limiter.check('10.0.0.5', now + i).allowed).toBe(true);
    }
    expect(limiter.recordFailure('10.0.0.5', now + 10).locked).toBe(true);
    expect(limiter.check('10.0.0.5', now + 100).allowed).toBe(false);
    expect(limiter.check('10.0.0.5', now + 31_000).allowed).toBe(true);
  });

  it('enforces HttpOnly cookie login, CSRF Origin check, logout, and rate limiting', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    defaultLoginRateLimiter.reset('198.51.100.7');
    const cfg = makeConfig({ authMode: 'basic', authUser: 'admin', authPass: 'super-secret-pass' });
    const app = new Hono();
    app.use('*', createAuthMiddleware({ mode: cfg.authMode, user: cfg.authUser, pass: cfg.authPass }));
    app.route('/api', createApiRouter(db, cfg));

    // Unauthenticated API blocked
    const denied = await app.request('http://nas.local/api/repos');
    expect(denied.status).toBe(401);

    // Wrong login -> 401
    const badLogin = await app.request('http://nas.local/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.7' },
      body: JSON.stringify({ username: 'admin', password: 'wrong' }),
    });
    expect(badLogin.status).toBe(401);

    // Valid login -> sets HttpOnly SameSite=Strict cookie
    const okLogin = await app.request('http://nas.local/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.7' },
      body: JSON.stringify({ username: 'admin', password: 'super-secret-pass' }),
    });
    expect(okLogin.status).toBe(200);
    const setCookie = okLogin.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    const cookiePair = setCookie.split(';')[0]!;

    // /api/auth/me reports authenticated
    const meRes = await app.request('http://nas.local/api/auth/me', {
      headers: { Cookie: cookiePair },
    });
    const meJson = (await meRes.json()) as { authenticated: boolean; user: string };
    expect(meJson.authenticated).toBe(true);
    expect(meJson.user).toBe('admin');

    // Cross-origin mutating request with cookie -> 403 CSRF
    const csrfRes = await app.request('http://nas.local/api/settings', {
      method: 'PATCH',
      headers: {
        Cookie: cookiePair,
        Host: 'nas.local',
        Origin: 'https://evil.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    expect(csrfRes.status).toBe(403);

    // Same-origin GET succeeds
    const reposRes = await app.request('http://nas.local/api/repos', {
      headers: { Cookie: cookiePair, Host: 'nas.local' },
    });
    expect(reposRes.status).toBe(200);

    // Logout clears cookie
    const logoutRes = await app.request('http://nas.local/api/auth/logout', { method: 'POST' });
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0');
    db.close();
  });
});

describe('MCP Server API & Weekly Digest', () => {
  it('supports MCP initialize, tools/list, tools/call with Bearer auth', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    seedSampleData(db);
    const cfg = makeConfig();
    const api = createApiRouter(db, cfg);

    // Unauthorized MCP request blocked
    const unauth = await api.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(unauth.status).toBe(401);

    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer mcp-bridge-token',
    };

    const initRes = await api.request('/mcp', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    });
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as { result: { serverInfo: { name: string } } };
    expect(initJson.result.serverInfo.name).toBe('reporadar-mcp');

    const listRes = await api.request('/mcp', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listJson.result.tools).toHaveLength(6);

    const searchRes = await api.request('/mcp', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'reporadar_search_news', arguments: { q: 'mcp' } },
      }),
    });
    const searchJson = (await searchRes.json()) as { result: { content: Array<{ text: string }> } };
    expect(searchJson.result.content[0]?.text).toContain('MCP Protocol v2 ra mắt');

    const getNewsRes = await api.request('/mcp', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'reporadar_get_news', arguments: { id: 'intl-1' } },
      }),
    });
    const getNewsJson = (await getNewsRes.json()) as { result: { content: Array<{ text: string }> } };
    expect(getNewsJson.result.content[0]?.text).toContain('Chi tiết MCP v2.');

    const reposRes = await api.request('/mcp', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'reporadar_list_repos', arguments: { tab: 'watchlist' } },
      }),
    });
    const reposJson = (await reposRes.json()) as { result: { content: Array<{ text: string }> } };
    expect(reposJson.result.content[0]?.text).toContain('modelcontextprotocol/servers');

    const briefRes = await api.request('/mcp', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: {
          name: 'reporadar_build_video_brief',
          arguments: { cluster_ids: ['clu-wk-intl-1', 'clu-wk-vn-1'] },
        },
      }),
    });
    const briefJson = (await briefRes.json()) as { result: { content: Array<{ text: string }> } };
    expect(briefJson.result.content[0]?.text).toContain('Điểm tin AI sáng nay (2 tin nóng)');

    const weeklyRes = await api.request('/mcp', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'reporadar_weekly_digest', arguments: { days: 7 } },
      }),
    });
    const weeklyJson = (await weeklyRes.json()) as { result: { content: Array<{ text: string }> } };
    expect(weeklyJson.result.content[0]?.text).toContain('MCP Protocol v2 ra mắt');
    db.close();
  });

  it('builds Weekly Digest JSON/Markdown and handles Telegram /tuan command', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    seedSampleData(db);
    const cfg = makeConfig({ authMode: 'none' });

    const digest = buildWeeklyDigest(db, { days: 7 });
    expect(digest.health_metrics.total_published_news).toBe(2);
    expect(digest.health_metrics.intl_count).toBe(1);
    expect(digest.health_metrics.vn_count).toBe(1);
    expect(digest.health_metrics.repos_seen_count).toBe(1);
    expect(digest.trending_tags.map((t) => t.tag)).toContain('mcp');
    expect(digest.markdown_vi).toContain('# Tổng kết 7 ngày RepoRadar');

    const api = createApiRouter(db, cfg);
    const mdRes = await api.request('/digest/weekly?days=7&format=md');
    expect(mdRes.status).toBe(200);
    expect(mdRes.headers.get('content-type')).toContain('text/markdown');
    expect(await mdRes.text()).toContain('Top Tin Quốc Tế');

    const replies: string[] = [];
    const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
      if (body.text) replies.push(body.text);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    await processTelegramUpdate(
      db,
      cfg,
      { update_id: 1, message: { message_id: 1, from: { id: 12345 }, chat: { id: 12345 }, text: '/tuan 7' } },
      new Set([12345]),
      '123:SECRET_TOK',
      { fetchImpl },
    );
    expect(replies[0]).toContain('Tổng kết 7 ngày');
    expect(replies[0]).toContain('MCP Protocol v2 ra mắt');
    expect(replies[0]).toContain('modelcontextprotocol/servers');
    db.close();
  });

  it('supports runtime AUTH_MODE/AUTH_PASS updates, dedicated MCP_API_TOKEN, MCP_ENABLED=false, and custom publishThresholds', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const cfg = makeConfig({ authMode: 'none', authPass: '', agentBridgeToken: '' });

    // Reject enabling auth without >= 6 char password
    expect(() => updateSettings(db, cfg, { AUTH_MODE: 'passcode' })).toThrow(
      /tối thiểu 6 ký tự/,
    );

    // Enable runtime passcode auth immediately
    updateSettings(db, cfg, {
      AUTH_MODE: 'passcode',
      AUTH_PASS: { value: 'runtime-pass-99' },
      MCP_ENABLED: true,
      MCP_API_TOKEN: { value: 'rr_mcp_custom_123' },
    });

    const app = new Hono();
    app.use(
      '*',
      createAuthMiddleware(() => {
        const eff = getEffectiveConfig(db, cfg);
        return { mode: eff.authMode, user: eff.authUser, pass: eff.authPass };
      }),
    );
    app.route('/api', createApiRouter(db, cfg));

    // Unauthenticated API blocked immediately
    expect((await app.request('http://nas.local/api/repos')).status).toBe(401);
    // New runtime passcode accepted
    expect(
      (
        await app.request('http://nas.local/api/repos', {
          headers: { 'x-radar-passcode': 'runtime-pass-99' },
        })
      ).status,
    ).toBe(200);

    // Dedicated MCP token works
    expect(
      (
        await app.request('http://nas.local/api/mcp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer rr_mcp_custom_123',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
        })
      ).status,
    ).toBe(200);

    // Disabling MCP returns 403 immediately
    updateSettings(db, cfg, { MCP_ENABLED: false });
    expect(
      (
        await app.request('http://nas.local/api/mcp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer rr_mcp_custom_123',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
        })
      ).status,
    ).toBe(403);

    // Custom publishThresholds override defaults
    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: 55,
        trust_level: 'official',
        has_manual_item: false,
        region: 'intl',
        thresholds: { intl: 50 },
      }),
    ).toBe('published');
    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: 65,
        trust_level: 'rumor',
        has_manual_item: false,
        region: 'intl',
        source_weight: 1.1,
        source_kind: 'reddit',
        thresholds: { reddit: 60 },
      }),
    ).toBe('published');
    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: 55,
        trust_level: 'multi_source',
        has_manual_item: false,
        region: 'vn',
        thresholds: { vn: 65 },
      }),
    ).toBe('pending');

    db.close();
  });
});
