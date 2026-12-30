import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import { startNewsScheduler } from '../apps/api/src/scheduler.js';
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
    newsEnabled: true,
    newsCron: '30 5 * * *; 1 15 * * *',
    newsMaxClustersPerRun: 8,
    videoMaxPerRun: 4,
    ...overrides,
  };
}

describe('Chặng 5A-lite Bước 3: News Settings & Scheduler', () => {
  it('validates NEWS_CRON, NEWS_MAX_CLUSTERS_PER_RUN, VIDEO_MAX_PER_RUN and persists in app_settings', () => {
    expect(UpdateSettingsSchema.safeParse({ NEWS_CRON: 'not-a-cron' }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ NEWS_CRON: '30 5 * * *; invalid' }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ NEWS_MAX_CLUSTERS_PER_RUN: 0 }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ NEWS_MAX_CLUSTERS_PER_RUN: 61 }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ VIDEO_MAX_PER_RUN: -1 }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ VIDEO_MAX_PER_RUN: 31 }).success).toBe(false);

    const good = UpdateSettingsSchema.safeParse({
      NEWS_ENABLED: false,
      NEWS_CRON: '30 5 * * *; 1 15 * * *',
      NEWS_MAX_CLUSTERS_PER_RUN: 10,
      VIDEO_MAX_PER_RUN: 3,
    });
    expect(good.success).toBe(true);

    const db = openDatabase(':memory:');
    const base = makeTestConfig();
    expect(getPublicSettings(db, base).values.NEWS_ENABLED).toBe(true);
    expect(getPublicSettings(db, base).values.NEWS_MAX_CLUSTERS_PER_RUN).toBe(8);
    expect(getPublicSettings(db, base).values.VIDEO_MAX_PER_RUN).toBe(4);

    const updated = updateSettings(db, base, {
      NEWS_ENABLED: false,
      NEWS_CRON: '0 6 * * *; 0 18 * * *',
      NEWS_MAX_CLUSTERS_PER_RUN: 12,
      VIDEO_MAX_PER_RUN: 2,
    });
    expect(updated.values.NEWS_ENABLED).toBe(false);
    expect(updated.values.NEWS_CRON).toBe('0 6 * * *; 0 18 * * *');
    expect(updated.values.NEWS_MAX_CLUSTERS_PER_RUN).toBe(12);
    expect(updated.values.VIDEO_MAX_PER_RUN).toBe(2);

    const effective = getEffectiveConfig(db, base);
    expect(effective.newsEnabled).toBe(false);
    expect(effective.newsCron).toBe('0 6 * * *; 0 18 * * *');
    expect(effective.newsMaxClustersPerRun).toBe(12);
    expect(effective.videoMaxPerRun).toBe(2);

    // Disabled scheduler returns 0 tasks
    expect(startNewsScheduler(db, base)).toHaveLength(0);

    updateSettings(db, base, { NEWS_ENABLED: true });
    const tasks = startNewsScheduler(db, base);
    expect(tasks).toHaveLength(2);
    for (const t of tasks) t.stop();

    db.close();
  });
});

describe('Chặng 5A-lite Bước 3: News Sources CRUD & SSRF Protection', () => {
  it('rejects SSRF URLs on POST and PATCH with 400 and supports full CRUD', async () => {
    const db = openDatabase(':memory:');
    const cfg = makeTestConfig();
    const router = createApiRouter(db, cfg);

    // Reject SSRF targets
    for (const badUrl of [
      'http://127.0.0.1/feed',
      'http://10.0.0.5/rss',
      'http://169.254.169.254/latest/meta-data/',
      'file:///etc/passwd',
    ]) {
      const badRes = await router.request('/news/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Bad Source',
          kind: 'rss',
          url: badUrl,
          region: 'intl',
        }),
      });
      expect(badRes.status, `Expected 400 for ${badUrl}`).toBe(400);
    }

    // Create valid source
    const createRes = await router.request('/news/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Anthropic Mirror',
        kind: 'rss',
        url: 'https://example.com/anthropic.xml',
        weight: 1.4,
        region: 'intl',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      item: { id: string; name: string; enabled: boolean; weight: number };
    };
    expect(created.item.name).toBe('Anthropic Mirror');
    expect(created.item.enabled).toBe(true);
    expect(created.item.weight).toBe(1.4);

    // List sources
    const listRes = await router.request('/news/sources');
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { items: Array<{ id: string }> };
    expect(listed.items.some((i) => i.id === created.item.id)).toBe(true);

    // PATCH rejects SSRF URL
    const badPatch = await router.request(`/news/sources/${created.item.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://192.168.1.1/feed.xml' }),
    });
    expect(badPatch.status).toBe(400);

    // PATCH updates valid fields
    const patchRes = await router.request(`/news/sources/${created.item.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false, weight: 1.8 }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      item: { enabled: boolean; weight: number };
    };
    expect(patched.item.enabled).toBe(false);
    expect(patched.item.weight).toBe(1.8);

    // DELETE removes source
    const delRes = await router.request(`/news/sources/${created.item.id}`, {
      method: 'DELETE',
    });
    expect(delRes.status).toBe(200);

    const delMissing = await router.request(`/news/sources/${created.item.id}`, {
      method: 'DELETE',
    });
    expect(delMissing.status).toBe(404);

    db.close();
  });

  it('tests a news source via POST /api/news/sources/:id/test with mocked fetchImpl', async () => {
    const db = openDatabase(':memory:');
    const cfg = makeTestConfig();

    const sampleRss = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0">
        <channel>
          <title>Sample AI Feed</title>
          <item>
            <title>First AI Release</title>
            <link>https://example.com/posts/1</link>
          </item>
          <item>
            <title>Second MCP Update</title>
            <link>https://example.com/posts/2</link>
          </item>
        </channel>
      </rss>`;

    const router = createApiRouter(db, cfg, {
      news: {
        fetchImpl: async () => new Response(sampleRss, { status: 200 }),
        dnsLookup: async () => ['93.184.216.34'],
      },
    });

    const createRes = await router.request('/news/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sample AI',
        kind: 'rss',
        url: 'https://example.com/rss.xml',
        region: 'intl',
      }),
    });
    const { item } = (await createRes.json()) as { item: { id: string } };

    const testRes = await router.request(`/news/sources/${item.id}/test`, {
      method: 'POST',
    });
    expect(testRes.status).toBe(200);
    const body = (await testRes.json()) as {
      ok: boolean;
      count: number;
      sampleTitles: string[];
      latencyMs: number;
    };
    expect(body.ok).toBe(true);
    expect(body.count).toBe(2);
    expect(body.sampleTitles).toEqual(['First AI Release', 'Second MCP Update']);
    expect(body.latencyMs).toBeGreaterThanOrEqual(0);

    db.close();
  });
});

describe('Chặng 5A-lite Bước 3: News Clusters Filtering & Status Transitions', () => {
  it('filters expired clusters by default, filters status/media/trust, and transitions pending -> published -> hidden', async () => {
    const db = openDatabase(':memory:');
    const cfg = makeTestConfig();
    const router = createApiRouter(db, cfg);

    const nowMs = Date.now();
    const futureIso = new Date(nowMs + 5 * 86_400_000).toISOString();
    const pastIso = new Date(nowMs - 86_400_000).toISOString();
    const nowIso = new Date(nowMs).toISOString();

    const insertCluster = db.prepare(`
      INSERT INTO news_clusters (
        id, headline_vi, summary_vi, takeaway_vi, category, trust_level,
        importance_score, vn_gap_estimate, safety_ok, is_ai_slop_media,
        primary_media_type, hero_image_url, video_embed_url, source_links_json,
        status, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, NULL, NULL, ?, ?, ?, ?, ?)
    `);

    insertCluster.run(
      'clu-pending',
      'Tin chờ duyệt từ Reddit',
      'Tóm tắt bài viết về LLM.',
      'Theo dõi thêm.',
      'Model',
      'rumor',
      75,
      80,
      'article',
      JSON.stringify([{ title: 'Source', url: 'https://example.com/1', source_id: 's1', kind: 'reddit' }]),
      'pending',
      futureIso,
      nowIso,
      nowIso,
    );

    insertCluster.run(
      'clu-video-pub',
      'Video phân tích kiến trúc Transformer',
      'Video kỹ thuật chuyên sâu.',
      'Nên xem.',
      'Video',
      'official',
      88,
      40,
      'video',
      '[]',
      'published',
      futureIso,
      nowIso,
      nowIso,
    );

    insertCluster.run(
      'clu-expired',
      'Tin đã hết hạn 7 ngày',
      'Nội dung cũ.',
      'Bỏ qua.',
      'AI',
      'official',
      90,
      10,
      'article',
      '[]',
      'published',
      pastIso,
      pastIso,
      pastIso,
    );

    // Default excludes expired
    const listDefault = await router.request('/news/clusters');
    expect(listDefault.status).toBe(200);
    const dataDefault = (await listDefault.json()) as {
      items: Array<{ id: string; source_links: unknown[] }>;
      counts: { published: number; pending: number; hidden: number };
    };
    expect(dataDefault.items.map((i) => i.id).sort()).toEqual(['clu-pending', 'clu-video-pub']);
    expect(dataDefault.counts).toEqual({ published: 1, pending: 1, hidden: 0, archived: 0 });
    expect(dataDefault.items.find((i) => i.id === 'clu-pending')?.source_links).toHaveLength(1);

    // Filter media=video & trust=official
    const listVideo = await router.request('/news/clusters?media=video&trust=official');
    const dataVideo = (await listVideo.json()) as { items: Array<{ id: string }> };
    expect(dataVideo.items.map((i) => i.id)).toEqual(['clu-video-pub']);

    // Transition pending -> published -> hidden
    const pubRes = await router.request('/news/clusters/clu-pending/status', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'published' }),
    });
    expect(pubRes.status).toBe(200);
    expect(((await pubRes.json()) as { status: string }).status).toBe('published');

    const hideRes = await router.request('/news/clusters/clu-pending/status', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'hidden' }),
    });
    expect(hideRes.status).toBe(200);
    expect(((await hideRes.json()) as { status: string }).status).toBe('hidden');

    const listPublished = await router.request('/news/clusters?status=published');
    const dataPublished = (await listPublished.json()) as {
      items: Array<{ id: string }>;
      counts: { published: number; pending: number; hidden: number };
    };
    expect(dataPublished.items.map((i) => i.id)).toEqual(['clu-video-pub']);
    expect(dataPublished.counts).toEqual({ published: 1, pending: 0, hidden: 1, archived: 0 });

    // 404 on unknown cluster
    const missingRes = await router.request('/news/clusters/clu-unknown/status', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'hidden' }),
    });
    expect(missingRes.status).toBe(404);

    db.close();
  });
});
