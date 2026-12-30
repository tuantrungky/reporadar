import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import { UpdateSettingsSchema, updateSettings } from '../apps/api/src/settings.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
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
    strataConnectTimeoutMs: 100,
    strataReadTimeoutMs: 500,
    bridgeMode: 'mock',
    agentBridgeUrl: 'http://127.0.0.1:8991',
    agentBridgeToken: '',
    enableHermesNotify: false,
    webhookUrl: '',
    vercelPublishUrl: '',
    vercelPublishToken: '',
    vercelAutoPublish: false,
    newsEnabled: true,
    newsCron: '30 5 * * *; 1 15 * * *',
    newsMaxClustersPerRun: 8,
    videoMaxPerRun: 4,
    ...overrides,
  };
}

const JSON_HEADERS = { 'content-type': 'application/json' };

describe('Stage 1: Expanded Limits & Real Health Status', () => {
  it('validates expanded UpdateSettingsSchema bounds', () => {
    expect(
      UpdateSettingsSchema.safeParse({
        MAX_ANALYSES_PER_RUN: 60,
        IDLE_BACKFILL_COUNT: 40,
        NEWS_MAX_CLUSTERS_PER_RUN: 60,
        VIDEO_MAX_PER_RUN: 30,
      }).success,
    ).toBe(true);

    expect(UpdateSettingsSchema.safeParse({ MAX_ANALYSES_PER_RUN: 61 }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ IDLE_BACKFILL_COUNT: 41 }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ NEWS_MAX_CLUSTERS_PER_RUN: 61 }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ VIDEO_MAX_PER_RUN: 31 }).success).toBe(false);
  });

  it('accepts max_items_per_run up to 100 and rejects 101 on news sources API', async () => {
    const db = openDatabase(':memory:');
    try {
      const api = createApiRouter(db, makeConfig());

      const okRes = await api.request('/news/sources', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          name: 'Test RSS',
          kind: 'rss',
          url: 'https://example.com/feed.xml',
          region: 'intl',
          max_items_per_run: 100,
        }),
      });
      expect(okRes.status).toBe(201);

      const badRes = await api.request('/news/sources', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          name: 'Test RSS 2',
          kind: 'rss',
          url: 'https://example.com/feed2.xml',
          region: 'intl',
          max_items_per_run: 101,
        }),
      });
      expect(badRes.status).toBe(400);
    } finally {
      db.close();
    }
  });

  it('accepts up to 60 ids on /news/raw-items/promote and rejects 61; supports /news/raw-items?limit=400', async () => {
    const db = openDatabase(':memory:');
    try {
      const api = createApiRouter(db, makeConfig());

      const okRes = await api.request('/news/raw-items/promote', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          ids: Array.from({ length: 60 }, (_, i) => `missing-${i}`),
        }),
      });
      expect(okRes.status).toBe(200);
      const okBody = (await okRes.json()) as { skipped: number; promoted: number };
      expect(okBody.skipped).toBe(60);
      expect(okBody.promoted).toBe(0);

      const badRes = await api.request('/news/raw-items/promote', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          ids: Array.from({ length: 61 }, (_, i) => `missing-${i}`),
        }),
      });
      expect(badRes.status).toBe(400);

      const listRes = await api.request('/news/raw-items?limit=400');
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as { items: unknown[] };
      expect(Array.isArray(listBody.items)).toBe(true);
    } finally {
      db.close();
    }
  });

  it('accepts up to 500 ids on /news/clusters/bulk-status and rejects 501', async () => {
    const db = openDatabase(':memory:');
    try {
      const api = createApiRouter(db, makeConfig());

      const okRes = await api.request('/news/clusters/bulk-status', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          ids: Array.from({ length: 500 }, (_, i) => `c-${i}`),
          status: 'published',
        }),
      });
      expect(okRes.status).toBe(200);

      const badRes = await api.request('/news/clusters/bulk-status', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          ids: Array.from({ length: 501 }, (_, i) => `c-${i}`),
          status: 'published',
        }),
      });
      expect(badRes.status).toBe(400);
    } finally {
      db.close();
    }
  });

  it('returns real goodailist health status and integrations summary on GET /health', async () => {
    const db = openDatabase(':memory:');
    try {
      const base = makeConfig({
        vercelPublishUrl: 'https://example.vercel.app/api/publish',
        vercelPublishToken: 'tok-1234',
        vercelAutoPublish: true,
        mcpEnabled: true,
      });
      const api = createApiRouter(db, base);

      type HealthBody = {
        services: Array<{ key: string; status: string; detail: string; latency_ms?: number }>;
        integrations: Array<{ key: string; enabled: boolean; configured: boolean; detail: string }>;
      };

      // Case A: default enabled endpoint
      const resA = await api.request('/health');
      expect(resA.status).toBe(200);
      const bodyA = (await resA.json()) as HealthBody;
      const goodA = bodyA.services.find((s) => s.key === 'goodailist');
      expect(goodA?.status).toBe('mock');
      expect(goodA?.latency_ms).toBeUndefined();
      expect(goodA?.detail).toContain('endpoint bật');

      const keys = bodyA.integrations.map((i) => i.key);
      expect(keys).toEqual(expect.arrayContaining(['vercel', 'telegram', 'obsidian', 'rsshub', 'mcp']));
      const vercel = bodyA.integrations.find((i) => i.key === 'vercel');
      expect(vercel?.enabled).toBe(true);
      expect(vercel?.configured).toBe(true);
      const mcp = bodyA.integrations.find((i) => i.key === 'mcp');
      expect(mcp?.enabled).toBe(true);

      // Case B: all directory endpoints disabled
      updateSettings(db, base, {
        DIRECTORY_ENDPOINTS: [
          {
            id: 'ep1',
            name: 'Disabled',
            url: 'https://goodaistack.com/repos',
            kind: 'goodaistack_html',
            enabled: false,
          },
        ],
      });
      const resB = await api.request('/health');
      const bodyB = (await resB.json()) as HealthBody;
      const goodB = bodyB.services.find((s) => s.key === 'goodailist');
      expect(goodB?.status).toBe('degraded');
      expect(goodB?.detail).toContain('Chưa bật endpoint');

      // Case C: re-enable endpoint, latest sync run failed
      updateSettings(db, base, {
        DIRECTORY_ENDPOINTS: [
          {
            id: 'ep1',
            name: 'Primary',
            url: 'https://goodaistack.com/repos',
            kind: 'goodaistack_html',
            enabled: true,
          },
        ],
      });
      db.prepare(
        `INSERT INTO sync_runs (id, trigger, status, scanned_count, new_count, new_release_count, unchanged_count, error_count, notes, started_at, finished_at)
         VALUES ('s1', 'manual', 'failed', 0, 0, 0, 0, 1, 'boom', '2026-12-30T00:00:00.000Z', '2026-12-30T00:01:00.000Z')`,
      ).run();
      const resC = await api.request('/health');
      const bodyC = (await resC.json()) as HealthBody;
      const goodC = bodyC.services.find((s) => s.key === 'goodailist');
      expect(goodC?.status).toBe('degraded');
      expect(goodC?.detail).toContain('gần nhất lỗi');
    } finally {
      db.close();
    }
  });
});
