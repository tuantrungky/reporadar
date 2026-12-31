import { describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../apps/api/src/db.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import type { AppConfig } from '../apps/api/src/config.js';
import { runNewsSyncPipeline } from '../worker/news/pipeline.js';
import {
  buildDeterministicWeeklyInfographic,
  enrichWeeklyInfographicWithStrata,
} from '../worker/publish/weekly-editorial.js';
import { buildWeeklyDigest } from '../worker/publish/weekly.js';

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    webBindIp: '127.0.0.1',
    webPort: 8088,
    databasePath: ':memory:',
    authMode: 'none',
    authUser: '',
    authPass: '',
    tz: 'Asia/Ho_Chi_Minh',
    syncCron: '30 5 * * *',
    maxAnalysesPerRun: 5,
    idleBackfillCount: 0,
    githubToken: '',
    goodailistMaxPages: 1,
    goodailistIncludeNewOnly: false,
    goodailistMinRepos: 1,
    checkTagsIfNoRelease: false,
    analyzerChain: ['strata'],
    strataBaseUrl: 'http://127.0.0.1:8889/v1',
    strataModel: 'qwen4-35b-a3b-balanced',
    strataMaxConcurrency: 1,
    strataMaxTokens: 2048,
    strataConnectTimeoutMs: 2000,
    strataReadTimeoutMs: 5000,
    enableAiFactcheck: false,
    bridgeMode: 'mock',
    agentBridgeUrl: '',
    agentBridgeToken: '',
    enableHermesNotify: false,
    webhookUrl: '',
    vercelPublishUrl: 'https://rradarr.vercel.app/api/publish',
    vercelPublishToken: 'test-vercel-token-123456',
    vercelAutoPublish: false,
    ...overrides,
  } as AppConfig;
}

describe('Unified Operations Center (Sync, Publish & Weekly AI by region/target)', () => {
  it('filters news sync pipeline strictly by selected regions (vn vs intl)', async () => {
    const db = openDatabase(':memory:');
    // Disable all seeded sources then add exactly 1 intl + 1 vn source
    db.prepare(`UPDATE news_sources SET enabled = 0`).run();
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, region, enabled, created_at)
       VALUES
         ('s-intl', 'Intl Feed', 'rss', 'https://intl.example.com/rss', 'intl', 1, '2026-12-01T00:00:00Z'),
         ('s-vn', 'VN Feed', 'vn_rss', 'https://vn.example.com/rss', 'vn', 1, '2026-12-01T00:00:00Z')`,
    ).run();

    const polled: string[] = [];
    const sourceFetcher = async (source: { id: string }) => {
      polled.push(source.id);
      return [];
    };

    await runNewsSyncPipeline(db, {
      regions: ['vn'],
      sourceFetcher: sourceFetcher as never,
      enrichArticles: false,
      rateLimitMs: 0,
    });
    expect(polled).toEqual(['s-vn']);

    polled.length = 0;
    await runNewsSyncPipeline(db, {
      regions: ['intl'],
      sourceFetcher: sourceFetcher as never,
      enrichArticles: false,
      rateLimitMs: 0,
    });
    expect(polled).toEqual(['s-intl']);

    db.close();
  });

  it('preserves previous AI headlines on unselected tabs in enrichWeeklyInfographicWithStrata', async () => {
    const db = openDatabase(':memory:');
    const digest = buildWeeklyDigest(db, { days: 7, tz: 'Asia/Ho_Chi_Minh' });
    const previous = buildDeterministicWeeklyInfographic(digest);
    previous.editions.repo.headline = 'GIỮ NGUYÊN TIÊU ĐỀ REPO CŨ';
    previous.editions.intl.headline = 'GIỮ NGUYÊN TIÊU ĐỀ QUỐC TẾ CŨ';

    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  vn: {
                    headline: 'Tiêu đề VN mới do AI biên tập',
                    lead: 'Đoạn dẫn tiếng Việt mới hoàn toàn được cập nhật.',
                    editor_note: 'Ghi chú biên tập riêng cho mục Việt Nam.',
                  },
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const updated = await enrichWeeklyInfographicWithStrata(
        digest,
        {
          strataBaseUrl: 'http://mock-strata.local/v1',
          strataModel: 'mock-model',
          strataReadTimeoutMs: 5000,
        },
        { tabs: ['vn'], previousSnapshot: previous },
      );

      expect(updated.editions.repo.headline).toBe('GIỮ NGUYÊN TIÊU ĐỀ REPO CŨ');
      expect(updated.editions.intl.headline).toBe('GIỮ NGUYÊN TIÊU ĐỀ QUỐC TẾ CŨ');
      expect(updated.editions.vn.headline).toBe('Tiêu đề VN mới do AI biên tập');
      expect(updated.generated_by).toBe('strata');
    } finally {
      globalThis.fetch = origFetch;
      db.close();
    }
  });

  it('dispatches only selected targets in POST /api/publish/unified (and all when requested)', async () => {
    const db = openDatabase(':memory:');
    const publishedKinds: string[] = [];

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { kind?: string };
      publishedKinds.push(body.kind ?? 'repo');
      return new Response(
        JSON.stringify({ ok: true, edition_date: '2026-12-31', count: 0, added: 0, updated: 0, skipped: false }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const api = createApiRouter(db, makeTestConfig(), { news: { fetchImpl: mockFetch } });

    // 1. Subset: repo + ui_policy only
    const subRes = await api.request('/publish/unified', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targets: ['repo', 'ui_policy'] }),
    });
    expect(subRes.status).toBe(200);
    const subJson = (await subRes.json()) as { ok: boolean; targets: string[] };
    expect(subJson.ok).toBe(true);
    expect(publishedKinds).toEqual(['repo', 'ui_policy']);

    // 2. All targets
    publishedKinds.length = 0;
    const allRes = await api.request('/publish/unified', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targets: 'all' }),
    });
    expect(allRes.status).toBe(200);
    expect(publishedKinds).toEqual(['repo', 'news', 'weekly', 'ui_policy']);

    db.close();
  });
});
