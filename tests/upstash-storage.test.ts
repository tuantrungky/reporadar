import { beforeEach, describe, expect, it } from 'vitest';
import {
  docRedisKey,
  readStorageText,
  resetStorageCacheForTests,
  resolveUpstashConfig,
} from '../apps/vercel-digest/api/_lib/storage.js';
import { resetEngagementRateLimitsForTests } from '../apps/vercel-digest/api/_lib/engagement.js';
import { handlePublishRequest } from '../apps/vercel-digest/api/publish.js';
import { handleNewsGetRequest } from '../apps/vercel-digest/api/news.js';
import { handleSeoRequest } from '../apps/vercel-digest/api/seo.js';
import { handleShareRequest } from '../apps/vercel-digest/api/share.js';
import { handleNewsShareRequest } from '../apps/vercel-digest/api/news-share.js';
import {
  handleShoutoutGet,
  handleShoutoutRoutePost,
} from '../apps/vercel-digest/api/shoutout.js';

function createMockUpstashFetch() {
  const strings = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();
  const sets = new Map<string, Set<string>>();
  const ttls = new Map<string, number>();
  const legacyBlob = new Map<string, string>();
  let commandCalls = 0;
  let pipelineCalls = 0;
  let blobFetchCalls = 0;

  const exec = (cmd: Array<string | number>): unknown => {
    commandCalls += 1;
    const op = String(cmd[0] ?? '').toUpperCase();
    const key = String(cmd[1] ?? '');

    switch (op) {
      case 'GET':
        return strings.has(key) ? strings.get(key)! : null;
      case 'SET': {
        strings.set(key, String(cmd[2] ?? ''));
        if (String(cmd[3] ?? '').toUpperCase() === 'EX' && cmd[4] !== undefined) {
          ttls.set(key, Number(cmd[4]));
        }
        return 'OK';
      }
      case 'HSET': {
        let h = hashes.get(key);
        if (!h) {
          h = new Map();
          hashes.set(key, h);
        }
        for (let i = 2; i + 1 < cmd.length; i += 2) {
          h.set(String(cmd[i]), String(cmd[i + 1]));
        }
        return h.size;
      }
      case 'HINCRBY': {
        let h = hashes.get(key);
        if (!h) {
          h = new Map();
          hashes.set(key, h);
        }
        const field = String(cmd[2]);
        const delta = Number(cmd[3]);
        const cur = Number.parseInt(h.get(field) ?? '0', 10) || 0;
        const next = cur + delta;
        h.set(field, String(next));
        return next;
      }
      case 'HGETALL': {
        const h = hashes.get(key);
        if (!h) return [];
        const flat: string[] = [];
        for (const [k, v] of h.entries()) {
          flat.push(k, v);
        }
        return flat;
      }
      case 'SADD': {
        let s = sets.get(key);
        if (!s) {
          s = new Set();
          sets.set(key, s);
        }
        let added = 0;
        for (let i = 2; i < cmd.length; i += 1) {
          const val = String(cmd[i]);
          if (!s.has(val)) {
            s.add(val);
            added += 1;
          }
        }
        return added;
      }
      case 'SMEMBERS': {
        const s = sets.get(key);
        return s ? Array.from(s) : [];
      }
      default:
        throw new Error(`Unsupported mock Redis op: ${op}`);
    }
  };

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('https://mock-upstash.upstash.io/pipeline')) {
      pipelineCalls += 1;
      const cmds = JSON.parse(String(init?.body ?? '[]')) as Array<Array<string | number>>;
      const out = cmds.map((c) => ({ result: exec(c) }));
      return new Response(JSON.stringify(out), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.startsWith('https://mock-upstash.upstash.io')) {
      const cmd = JSON.parse(String(init?.body ?? '[]')) as Array<string | number>;
      return new Response(JSON.stringify({ result: exec(cmd) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.startsWith('https://legacy.public.blob.vercel-storage.com/')) {
      blobFetchCalls += 1;
      const pathname = url.slice('https://legacy.public.blob.vercel-storage.com/'.length);
      const val = legacyBlob.get(pathname);
      if (val === undefined) return new Response('Not Found', { status: 404 });
      return new Response(val, { status: 200 });
    }
    return new Response('ok', { status: 200 });
  }) as typeof fetch;

  const env = {
    UPSTASH_REDIS_REST_URL: 'https://mock-upstash.upstash.io',
    UPSTASH_REDIS_REST_TOKEN: 'mock-upstash-token',
    PUBLISH_TOKEN: 'secret-pub-token-123456',
    SHOUTOUT_TELEGRAM_ENABLED: 'false',
  };

  return {
    strings,
    hashes,
    sets,
    ttls,
    legacyBlob,
    env,
    fetchImpl,
    getStats: () => ({ commandCalls, pipelineCalls, blobFetchCalls }),
  };
}

describe('Upstash Redis storage backend (Option A)', () => {
  beforeEach(() => {
    resetStorageCacheForTests();
    resetEngagementRateLimitsForTests();
  });

  it('resolves both UPSTASH_REDIS_REST_* and KV_REST_API_* env pairs', () => {
    expect(
      resolveUpstashConfig({
        UPSTASH_REDIS_REST_URL: 'https://a.upstash.io/',
        UPSTASH_REDIS_REST_TOKEN: 'tok1',
      }),
    ).toEqual({ url: 'https://a.upstash.io', token: 'tok1' });

    expect(
      resolveUpstashConfig({
        KV_REST_API_URL: 'https://b.upstash.io///',
        KV_REST_API_TOKEN: 'tok2',
      }),
    ).toEqual({ url: 'https://b.upstash.io', token: 'tok2' });

    expect(resolveUpstashConfig({})).toBeNull();
  });

  it('publishes digest, news, ui_policy, and weekly directly to Upstash with 90d archive TTL', async () => {
    const mock = createMockUpstashFetch();

    const digestPayload = {
      schema_version: 1,
      edition_date: '2026-12-31',
      published_at: '2026-12-31T03:00:00.000Z',
      schedule_times: ['05:30'],
      source_summary: 'Test',
      stats: {
        watchlist_count: 1,
        top10_analyzed_count: 1,
        fit_high_count: 1,
        new_count: 1,
        carried_over_count: 0,
      },
      facets: { artifact_types: ['tool'], layers: ['app'] },
      watchlist_items: [
        {
          full_name: 'openai/codex',
          owner: 'openai',
          name: 'codex',
          github_url: 'https://github.com/openai/codex',
          description: 'CLI agent',
          artifact_type: 'tool',
          layer: 'app',
          category: 'AI',
          rank: 1,
          stars: 1000,
          stars_1d: 50,
          stars_7d: 200,
          forks: 40,
          release_status: null,
          latest_release_tag: null,
          user_status: null,
          has_analysis: true,
          fit_score: 90,
          tldr: 'Agent CLI gọn nhẹ',
          risk_flags: [],
          compatibility_tags: [],
          engine: 'strata',
          analyzed_date: '2026-12-31',
          created_at: '2026-12-31T02:00:00.000Z',
          preview_image_url: '',
          is_hero_image: false,
          owner_avatar_url: '',
          novelty: 'new',
          streak_days: 1,
        },
      ],
      top10_goodailist: [],
      featured_analyzed: [],
      ui_flags: {
        widget_utility: true,
        widget_ticker: true,
        footer_donate: true,
        footer_shoutout: true,
      },
    };

    const pubDigest = await handlePublishRequest(
      new Request('https://rradarr.vercel.app/api/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${mock.env.PUBLISH_TOKEN}`,
        },
        body: JSON.stringify(digestPayload),
      }),
      { env: mock.env, fetchImpl: mock.fetchImpl },
    );
    expect(pubDigest.status).toBe(200);
    const pubDigestBody = (await pubDigest.json()) as {
      ok: boolean;
      storage: string;
      archive_url: string;
    };
    expect(pubDigestBody.ok).toBe(true);
    expect(pubDigestBody.storage).toBe('upstash');
    expect(pubDigestBody.archive_url).toBe('https://rradarr.vercel.app/api/edition?date=2026-12-31');
    expect(mock.ttls.get(docRedisKey('digest/archive/2026-12-31.json'))).toBe(90 * 24 * 60 * 60);
    expect(mock.strings.has(docRedisKey('digest/latest.json'))).toBe(true);
    expect(mock.strings.has(docRedisKey('config/ui-policy.json'))).toBe(true);

    // Publish news snapshot
    const newsPayload = {
      kind: 'news',
      snapshot: {
        schema_version: 1,
        edition_date: '2026-12-31',
        published_at: '2026-12-31T03:05:00.000Z',
        schedule_times: ['05:30'],
        stats: { total: 1, articles: 1, videos: 0, official_count: 1 },
        clusters: [
          {
            id: 'cluster-upstash-1',
            region: 'intl',
            headline_vi: 'Upstash thay thế Blob hoàn toàn',
            summary_vi: 'Không còn lo chạm ngưỡng 2000 ops/tháng.',
            takeaway_vi: '500k lệnh miễn phí/tháng.',
            category: 'AI',
            trust_level: 'official',
            importance_score: 85,
            vn_gap_estimate: 60,
            primary_media_type: 'article',
            hero_image_url: null,
            video_embed_url: null,
            source_links: [
              {
                title: 'Docs',
                url: 'https://upstash.com',
                source_id: 'src-upstash',
                kind: 'rss',
                source_name: 'Upstash',
              },
            ],
            updated_at: '2026-12-31T03:05:00.000Z',
            expires_at: '2027-01-07T03:05:00.000Z',
          },
        ],
      },
    };
    const pubNews = await handlePublishRequest(
      new Request('https://rradarr.vercel.app/api/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${mock.env.PUBLISH_TOKEN}`,
        },
        body: JSON.stringify(newsPayload),
      }),
      { env: mock.env, fetchImpl: mock.fetchImpl },
    );
    expect(pubNews.status).toBe(200);
    expect(((await pubNews.json()) as { storage: string }).storage).toBe('upstash');

    // Read back via news, seo, share, and news-share with 0 Blob calls
    const newsRes = await handleNewsGetRequest(
      new Request('https://rradarr.vercel.app/api/news?date=latest'),
      { env: mock.env, fetchImpl: mock.fetchImpl },
    );
    expect(newsRes.status).toBe(200);
    expect(((await newsRes.json()) as { empty: boolean }).empty).toBe(false);

    const seoRes = await handleSeoRequest(
      new Request('https://rradarr.vercel.app/api/seo?type=sitemap'),
      { env: mock.env, fetchImpl: mock.fetchImpl },
    );
    expect(seoRes.status).toBe(200);
    expect(await seoRes.text()).toContain('cluster-upstash-1');

    const shareRes = await handleShareRequest(
      new Request('https://rradarr.vercel.app/api/share?repo=openai/codex'),
      { env: mock.env, fetchImpl: mock.fetchImpl },
    );
    expect(shareRes.status).toBe(200);
    expect(await shareRes.text()).toContain('openai/codex');

    const newsShareRes = await handleNewsShareRequest(
      new Request('https://rradarr.vercel.app/api/news-share?id=cluster-upstash-1'),
      { env: mock.env, fetchImpl: mock.fetchImpl },
    );
    expect(newsShareRes.status).toBe(200);
    expect(await newsShareRes.text()).toContain('Upstash thay thế Blob');

    expect(mock.getStats().blobFetchCalls).toBe(0);
  });

  it('performs one-time read-through backfill from legacy Blob URL into Upstash', async () => {
    const mock = createMockUpstashFetch();
    mock.legacyBlob.set('digest/index.json', JSON.stringify({ updated_at: '2026-12-30T00:00:00Z', editions: [] }));

    const envWithFallback = {
      ...mock.env,
      BLOB_PUBLIC_BASE_URL: 'https://legacy.public.blob.vercel-storage.com',
    };

    const first = await readStorageText('digest/index.json', {
      env: envWithFallback,
      fetchImpl: mock.fetchImpl,
    });
    expect(first).toContain('2026-12-30');
    expect(mock.getStats().blobFetchCalls).toBe(1);
    expect(mock.strings.has(docRedisKey('digest/index.json'))).toBe(true);

    // Second read hits Upstash directly — 0 extra Blob fetches
    const second = await readStorageText('digest/index.json', {
      env: envWithFallback,
      fetchImpl: mock.fetchImpl,
    });
    expect(second).toBe(first);
    expect(mock.getStats().blobFetchCalls).toBe(1);
  });

  it('supports atomic Upstash engagement counters, comments, moderation, and admin-sync', async () => {
    const mock = createMockUpstashFetch();
    const fixedNow = Date.parse('2026-12-31T04:00:00.000Z');

    const engage = (action: string) =>
      handleShoutoutRoutePost(
        new Request('https://rradarr.vercel.app/api/shoutout?kind=engage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '8.8.8.8' },
          body: JSON.stringify({
            item_id: 'news-redis-1',
            item_type: 'news',
            action,
            title: 'Upstash Atomic Counters',
            category: 'Infra',
          }),
        }),
        { env: mock.env, fetchImpl: mock.fetchImpl, nowMs: fixedNow },
      );

    await engage('view');
    await engage('view');
    await engage('like');
    await engage('share');
    await engage('save');
    await engage('unlike');
    const clampedRes = await engage('unlike');
    const clampedBody = (await clampedRes.json()) as {
      storage: string;
      counts: { views: number; likes: number; shares: number; saves: number };
    };
    expect(clampedBody.storage).toBe('upstash');
    expect(clampedBody.counts).toMatchObject({ views: 2, likes: 0, shares: 1, saves: 1 });

    // Submit shoutout via Upstash
    const shRes = await handleShoutoutRoutePost(
      new Request('https://rradarr.vercel.app/api/shoutout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '8.8.8.9' },
        body: JSON.stringify({ message: 'Chạy mượt lắm!', author: 'Tuấn' }),
      }),
      { env: mock.env, fetchImpl: mock.fetchImpl, skipRateLimit: true },
    );
    expect(shRes.status).toBe(201);
    expect(mock.strings.has(docRedisKey('shoutouts/latest.json'))).toBe(true);

    // Submit comment + verify admin-sync returns exact MonthlyEngagementFile shape
    const cRes = await handleShoutoutRoutePost(
      new Request('https://rradarr.vercel.app/api/shoutout?kind=comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '8.8.8.10' },
        body: JSON.stringify({
          item_id: 'news-redis-1',
          item_type: 'news',
          item_title: 'Upstash Atomic Counters',
          author: 'An',
          message: 'Quá nhanh, không lo limit Blob nữa!',
        }),
      }),
      { env: mock.env, fetchImpl: mock.fetchImpl, nowMs: fixedNow },
    );
    expect(cRes.status).toBe(201);
    const createdComment = (await cRes.json()) as { id: string };

    const syncRes = await handleShoutoutGet(
      new Request('https://rradarr.vercel.app/api/shoutout?kind=admin-sync&period=2026-12', {
        headers: { Authorization: `Bearer ${mock.env.PUBLISH_TOKEN}` },
      }),
      { env: mock.env, fetchImpl: mock.fetchImpl, nowMs: fixedNow },
    );
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as {
      period: string;
      periods: string[];
      engagement: { items: Record<string, { views: number; comments_count: number; title: string }> };
      comments: Array<{ id: string; status: string }>;
    };
    expect(syncBody.period).toBe('2026-12');
    expect(syncBody.periods).toContain('2026-12');
    expect(syncBody.engagement.items['news:news-redis-1']).toMatchObject({
      views: 2,
      comments_count: 1,
      title: 'Upstash Atomic Counters',
    });
    expect(syncBody.comments).toHaveLength(1);

    // Moderate comment to hidden and verify public GET excludes it
    const modRes = await handleShoutoutRoutePost(
      new Request('https://rradarr.vercel.app/api/shoutout?kind=moderate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${mock.env.PUBLISH_TOKEN}`,
        },
        body: JSON.stringify({ comment_id: createdComment.id, status: 'hidden' }),
      }),
      { env: mock.env, fetchImpl: mock.fetchImpl, nowMs: fixedNow },
    );
    expect(modRes.status).toBe(200);

    const pubRes = await handleShoutoutGet(
      new Request('https://rradarr.vercel.app/api/shoutout?kind=engage&id=news-redis-1&item_type=news'),
      { env: mock.env, fetchImpl: mock.fetchImpl, nowMs: fixedNow },
    );
    expect(pubRes.status).toBe(200);
    const pubBody = (await pubRes.json()) as {
      counts: { views: number; comments_count: number };
      comments: unknown[];
    };
    expect(pubBody.counts.views).toBe(2);
    expect(pubBody.counts.comments_count).toBe(0);
    expect(pubBody.comments).toHaveLength(0);
    expect(mock.getStats().blobFetchCalls).toBe(0);
  });
});
