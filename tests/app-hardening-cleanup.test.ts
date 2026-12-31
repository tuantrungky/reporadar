import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleWidgetsRequest } from '../apps/vercel-digest/api/widgets.js';
import { GET as handleFeedGet } from '../apps/vercel-digest/api/feed.js';
import {
  checkBoundedRateLimit,
  handleModeratePost,
  type StoredReaderComment,
} from '../apps/vercel-digest/api/_lib/engagement.js';
import {
  readStorageText,
  resetStorageCacheForTests,
  writeStorageText,
} from '../apps/vercel-digest/api/_lib/storage.js';
import { isPublicIp, resetWeatherCache } from '../apps/vercel-digest/api/_lib/weather.js';
import { loadConfig } from '../apps/api/src/config.js';
import { buildScrubSecretsFromConfig } from '../apps/api/src/settings.js';

describe('app hardening & cleanup regressions', () => {
  beforeEach(() => {
    resetStorageCacheForTests();
    resetWeatherCache();
  });

  it('widgets.ts always returns private Cache-Control for weather to prevent CDN cache poisoning', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          current: {
            temperature_2m: 29,
            apparent_temperature: 31,
            relative_humidity_2m: 70,
            weather_code: 1,
            wind_speed_10m: 8,
            is_day: 1,
          },
          daily: { temperature_2m_max: [32], temperature_2m_min: [24] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    const geoRes = await handleWidgetsRequest(
      new Request('https://rradarr.vercel.app/api/widgets?type=weather', {
        headers: {
          'x-vercel-ip-latitude': '10.8231',
          'x-vercel-ip-longitude': '106.6297',
          'x-vercel-ip-city': 'Ho%20Chi%20Minh',
          'x-vercel-ip-country': 'VN',
        },
      }),
      { fetchImpl },
    );
    expect(geoRes.status).toBe(200);
    expect(geoRes.headers.get('cache-control')).toBe('private, max-age=300');
    expect(geoRes.headers.get('cache-control')).not.toContain('s-maxage');

    const ipRes = await handleWidgetsRequest(
      new Request('https://rradarr.vercel.app/api/widgets?type=weather'),
      { fetchImpl },
    );
    expect(ipRes.status).toBe(200);
    expect(ipRes.headers.get('cache-control')).toBe('private, max-age=300');
  });

  it('widgets.ts keeps public CDN Cache-Control for market data', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;
    const marketRes = await handleWidgetsRequest(
      new Request('https://rradarr.vercel.app/api/widgets?type=market'),
      { fetchImpl },
    );
    expect(marketRes.status).toBe(200);
    expect(marketRes.headers.get('cache-control')).toContain('public, s-maxage=600');
  });

  it('weather.ts isPublicIp blocks CGNAT (100.64.0.0/10) and multicast (>=224)', () => {
    expect(isPublicIp('100.64.1.1')).toBe(false);
    expect(isPublicIp('100.127.255.254')).toBe(false);
    expect(isPublicIp('224.0.0.1')).toBe(false);
    expect(isPublicIp('240.0.0.1')).toBe(false);
    expect(isPublicIp('100.63.255.255')).toBe(true);
    expect(isPublicIp('1.1.1.1')).toBe(true);
  });

  it('storage.ts negative-caches Blob misses and clears cache on writeStorageText', async () => {
    let blobDirectCalls = 0;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://upstash.test')) {
        return new Response(JSON.stringify({ result: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('https://blob.test/')) {
        blobDirectCalls += 1;
        return new Response('not found', { status: 404 });
      }
      return new Response(JSON.stringify({ result: 'OK' }), { status: 200 });
    }) as unknown as typeof fetch;

    const env = {
      UPSTASH_REDIS_REST_URL: 'https://upstash.test',
      UPSTASH_REDIS_REST_TOKEN: 'tok',
      BLOB_PUBLIC_BASE_URL: 'https://blob.test',
    };

    expect(await readStorageText('digest/archive/missing.json', { env, fetchImpl })).toBeNull();
    expect(await readStorageText('digest/archive/missing.json', { env, fetchImpl })).toBeNull();
    expect(blobDirectCalls).toBe(1);

    // Write clears the negative cache entry
    await writeStorageText('digest/archive/missing.json', '{"ok":true}', {}, { env, fetchImpl });
    expect(await readStorageText('digest/archive/missing.json', { env, fetchImpl })).toBeNull();
    expect(blobDirectCalls).toBe(2);
  });

  it('storage.ts trips Blob circuit breaker after unexpected Blob error', async () => {
    let blobCalls = 0;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://upstash.test')) {
        return new Response(JSON.stringify({ result: null }), { status: 200 });
      }
      blobCalls += 1;
      throw new Error('Blob quota exceeded');
    }) as unknown as typeof fetch;

    const env = {
      UPSTASH_REDIS_REST_URL: 'https://upstash.test',
      UPSTASH_REDIS_REST_TOKEN: 'tok',
      BLOB_PUBLIC_BASE_URL: 'https://blob.test',
    };

    expect(await readStorageText('a.json', { env, fetchImpl })).toBeNull();
    expect(await readStorageText('b.json', { env, fetchImpl })).toBeNull();
    expect(blobCalls).toBe(1);
  });

  it('feed.ts ignores untrusted X-Forwarded-Host header via resolveSafeOrigin', async () => {
    const prevFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response(null, { status: 404 })) as unknown as typeof fetch;
    try {
      const req = new Request('https://rradarr.vercel.app/api/feed', {
        headers: {
          'x-forwarded-host': 'evil.example',
          host: 'evil.example',
        },
      });
      const res = await handleFeedGet(req);
      expect(res.status).toBe(200);
      const xml = await res.text();
      expect(xml).not.toContain('evil.example');
      expect(xml).toContain('rradarr.vercel.app');
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('engagement.ts handleModeratePost syncs comments_count delta on approve/hide', async () => {
    const store = new Map<string, string>();
    const initialComment: StoredReaderComment = {
      id: 'cmt-mod-1',
      item_id: 'clu-1',
      item_type: 'news',
      item_title: 'Bài test',
      author: 'Reader',
      message: 'Rất hay',
      source: 'vercel',
      status: 'approved',
      created_at: '2026-12-15T05:00:00.000Z',
      updated_at: '2026-12-15T05:00:00.000Z',
    };
    store.set('comments/latest.json', JSON.stringify([initialComment]));
    store.set(
      'stats/engagement-2026-12.json',
      JSON.stringify({
        period: '2026-12',
        updated_at: '2026-12-15T05:00:00.000Z',
        items: {
          'news:clu-1': {
            item_id: 'clu-1',
            item_type: 'news',
            title: 'Bài test',
            category: 'AI',
            views: 10,
            likes: 2,
            shares: 0,
            saves: 0,
            comments_count: 1,
            updated_at: '2026-12-15T05:00:00.000Z',
          },
        },
      }),
    );

    const deps = {
      env: { PUBLISH_TOKEN: 'secret-token' },
      listBlobs: async ({ prefix }: { prefix?: string }) => ({
        blobs: Array.from(store.keys())
          .filter((k) => !prefix || k.startsWith(prefix))
          .map((pathname) => ({
            pathname,
            url: `https://mock.blob/${pathname}`,
            size: 10,
            uploadedAt: new Date(),
            etag: '1',
            downloadUrl: `https://mock.blob/${pathname}`,
          })),
        hasMore: false,
      }),
      putBlob: async (pathname: string, body: unknown) => {
        store.set(pathname, String(body));
        return {
          pathname,
          url: `https://mock.blob/${pathname}`,
          downloadUrl: `https://mock.blob/${pathname}`,
          contentType: 'application/json',
          contentDisposition: 'inline',
          etag: '1',
        };
      },
      fetchImpl: (async (url: RequestInfo | URL) => {
        const key = String(url).replace('https://mock.blob/', '');
        const val = store.get(key);
        if (!val) return new Response('missing', { status: 404 });
        return new Response(val, { status: 200 });
      }) as unknown as typeof fetch,
      nowMs: Date.parse('2026-12-16T05:00:00.000Z'),
    };

    // approved -> hidden decrements comments_count from 1 -> 0
    const hideRes = await handleModeratePost(
      new Request('https://rradarr.vercel.app/api/shoutout?kind=moderate', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer secret-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ comment_id: 'cmt-mod-1', status: 'hidden' }),
      }),
      deps as never,
    );
    expect(hideRes.status).toBe(200);
    const afterHide = JSON.parse(store.get('stats/engagement-2026-12.json')!);
    expect(afterHide.items['news:clu-1'].comments_count).toBe(0);

    // hidden -> approved increments comments_count back 0 -> 1
    const approveRes = await handleModeratePost(
      new Request('https://rradarr.vercel.app/api/shoutout?kind=moderate', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer secret-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ comment_id: 'cmt-mod-1', status: 'approved' }),
      }),
      deps as never,
    );
    expect(approveRes.status).toBe(200);
    const afterApprove = JSON.parse(store.get('stats/engagement-2026-12.json')!);
    expect(afterApprove.items['news:clu-1'].comments_count).toBe(1);
  });

  it('checkBoundedRateLimit enforces maxEntries cap without leaking memory', () => {
    const map = new Map<string, number[]>();
    const now = 1_000_000;
    for (let i = 0; i < 50; i += 1) {
      expect(checkBoundedRateLimit(map, `ip-${i}`, 60_000, 3, now, 10)).toBe(true);
    }
    expect(map.size).toBe(10);
  });

  it('buildScrubSecretsFromConfig includes all 9 secrets including yt/obsidian/mcp', () => {
    const cfg = loadConfig();
    cfg.githubToken = 'ghp_1';
    cfg.agentBridgeToken = 'ab_2';
    cfg.webhookUrl = 'https://hook_3';
    cfg.authPass = 'pw_4';
    cfg.vercelPublishToken = 'vp_5';
    cfg.telegramBotToken = 'tg_6';
    cfg.youtubeApiKey = 'yt_7';
    cfg.obsidianApiKey = 'ob_8';
    cfg.mcpApiToken = 'mcp_9';

    const list = buildScrubSecretsFromConfig(cfg);
    expect(list).toEqual([
      'ghp_1',
      'ab_2',
      'https://hook_3',
      'pw_4',
      'vp_5',
      'tg_6',
      'yt_7',
      'ob_8',
      'mcp_9',
    ]);
  });
});
