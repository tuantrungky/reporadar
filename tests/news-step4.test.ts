import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import { handleNewsGetRequest } from '../apps/vercel-digest/api/news.js';
import { handleNewsShareRequest } from '../apps/vercel-digest/api/news-share.js';
import { handlePublishRequest, type PublishHandlerDeps } from '../apps/vercel-digest/api/publish.js';
import {
  buildPublicNewsSnapshot,
  publishNewsSnapshotToVercel,
  renderNewsRssFeedXml,
  safeHttpsUrl,
  safeYoutubeNocookieEmbedUrl,
} from '../worker/publish/news.js';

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
    vercelPublishUrl: 'https://bao-sang.example.vercel.app/api/publish',
    vercelPublishToken: 'pub_secret_token_9999',
    vercelAutoPublish: false,
    newsEnabled: true,
    newsCron: '30 5 * * *; 1 15 * * *',
    newsMaxClustersPerRun: 8,
    videoMaxPerRun: 4,
    ...overrides,
  };
}

describe('Chặng 5A-lite Bước 4: Public News Snapshot, Filtering & Scrubbing', () => {
  it('includes only published, safety_ok, non-slop, unexpired clusters and scrubs secrets/IPs/unsafe embeds', async () => {
    const db = openDatabase(':memory:');
    const now = new Date('2026-12-24T04:00:00.000Z');
    const futureIso = '2026-12-30T04:00:00.000Z';
    const pastIso = '2026-12-23T04:00:00.000Z';

    const insert = db.prepare(`
      INSERT INTO news_clusters (
        id, headline_vi, summary_vi, takeaway_vi, category, trust_level,
        importance_score, vn_gap_estimate, safety_ok, is_ai_slop_media,
        primary_media_type, hero_image_url, video_embed_url, source_links_json,
        status, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // 1. Valid published article with private IP + secret + unsafe http image
    insert.run(
      'clu-good-art',
      'OpenAI công bố GPT-5 tại 192.168.1.10',
      'Chi tiết chạy tại http://10.0.0.5:8889/v1 với token secret_tok_abc.',
      'Thử nghiệm trên D:\\Temp\\secret\\test.ts',
      'Model',
      'official',
      88,
      75,
      1,
      0,
      'article',
      'http://insecure.example.com/img.png',
      'https://www.youtube.com/embed/badHost123',
      JSON.stringify([
        { title: 'OpenAI News', url: 'https://openai.com/index/gpt-5', source_id: 's1', kind: 'rss' },
        { title: 'HTTP link', url: 'http://insecure.example.com/x', source_id: 's2', kind: 'rss' },
      ]),
      'published',
      futureIso,
      now.toISOString(),
      now.toISOString(),
    );

    // 2. Valid published YouTube video with safe youtube-nocookie embed
    insert.run(
      'clu-good-vid',
      'Phân tích kiến trúc Transformer',
      'Video giải thích kỹ thuật chi tiết.',
      'Xem phần KV cache.',
      'Video',
      'multi_source',
      74,
      60,
      1,
      0,
      'video',
      'https://i.ytimg.com/vi/abc123XYZ99/hqdefault.jpg',
      'https://www.youtube-nocookie.com/embed/abc123XYZ99',
      JSON.stringify([
        { title: 'YouTube', url: 'https://www.youtube.com/watch?v=abc123XYZ99', source_id: 'yt', kind: 'youtube' },
      ]),
      'published',
      futureIso,
      now.toISOString(),
      now.toISOString(),
    );

    // 3. Pending cluster (must NOT publish)
    insert.run(
      'clu-pending',
      'Tin đồn chờ duyệt',
      'Chưa kiểm chứng.',
      '',
      'AI',
      'rumor',
      95,
      90,
      1,
      0,
      'article',
      null,
      null,
      '[]',
      'pending',
      futureIso,
      now.toISOString(),
      now.toISOString(),
    );

    // 4. Hidden cluster
    insert.run(
      'clu-hidden',
      'Tin đã ẩn',
      'Ẩn.',
      '',
      'AI',
      'official',
      95,
      90,
      1,
      0,
      'article',
      null,
      null,
      '[]',
      'hidden',
      futureIso,
      now.toISOString(),
      now.toISOString(),
    );

    // 5. Unsafe cluster (safety_ok=0)
    insert.run(
      'clu-unsafe',
      'Tin không an toàn',
      'Nội dung bị chặn.',
      '',
      'AI',
      'official',
      95,
      90,
      0,
      0,
      'article',
      null,
      null,
      '[]',
      'published',
      futureIso,
      now.toISOString(),
      now.toISOString(),
    );

    // 6. AI slop cluster (is_ai_slop_media=1)
    insert.run(
      'clu-slop',
      'AI Short Film trailer',
      'Slop.',
      '',
      'Video',
      'official',
      95,
      90,
      1,
      1,
      'video',
      null,
      null,
      '[]',
      'published',
      futureIso,
      now.toISOString(),
      now.toISOString(),
    );

    // 7. Expired cluster
    insert.run(
      'clu-expired',
      'Tin hết hạn',
      'Quá 7 ngày.',
      '',
      'AI',
      'official',
      95,
      90,
      1,
      0,
      'article',
      null,
      null,
      '[]',
      'published',
      pastIso,
      pastIso,
      pastIso,
    );

    const snapshot = buildPublicNewsSnapshot(db, {
      now,
      tz: 'Asia/Ho_Chi_Minh',
      scheduleTimes: ['05:30', '15:01'],
      extraSecrets: ['secret_tok_abc'],
    });

    expect(snapshot.edition_date).toBe('2026-12-24');
    expect(snapshot.stats).toEqual({
      total: 2,
      articles: 1,
      videos: 1,
      official_count: 1,
    });
    expect(snapshot.clusters.map((c) => c.id)).toEqual(['clu-good-art', 'clu-good-vid']);

    const art = snapshot.clusters[0];
    expect(art.headline_vi).not.toContain('192.168.1.10');
    expect(art.summary_vi).not.toContain('10.0.0.5');
    expect(art.summary_vi).not.toContain('secret_tok_abc');
    expect(art.takeaway_vi).not.toContain('D:\\Temp');
    expect(art.hero_image_url).toBeNull(); // http:// stripped
    expect(art.video_embed_url).toBeNull(); // non-youtube-nocookie stripped
    expect(art.source_links).toHaveLength(1); // http:// link stripped

    const vid = snapshot.clusters[1];
    expect(vid.video_embed_url).toBe('https://www.youtube-nocookie.com/embed/abc123XYZ99');
    expect(vid.hero_image_url).toBe('https://i.ytimg.com/vi/abc123XYZ99/hqdefault.jpg');

    expect(safeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(safeYoutubeNocookieEmbedUrl('https://youtube.com/embed/abc123XYZ99')).toBeNull();
    expect(safeYoutubeNocookieEmbedUrl('https://www.youtube-nocookie.com/embed/abc123XYZ99?rel=0')).toBe(
      'https://www.youtube-nocookie.com/embed/abc123XYZ99',
    );

    const rss = renderNewsRssFeedXml(snapshot, 'https://bao-sang.vercel.app');
    expect(rss).toContain('https://bao-sang.vercel.app/tin/clu-good-art');
    expect(rss).toContain('https://bao-sang.vercel.app/news-feed.xml');

    // Error scrubbing on publishNewsSnapshotToVercel
    const errRes = await publishNewsSnapshotToVercel(
      snapshot,
      'https://bao-sang.vercel.app/api/publish',
      'tok_super_secret_1234',
      async () => {
        throw new Error('Failed using tok_super_secret_1234');
      },
    );
    expect(errRes.ok).toBe(false);
    expect(errRes.error).not.toContain('tok_super_secret_1234');
    expect(errRes.error).toContain('[REDACTED]');

    // Also test POST /api/news/publish route
    const cfg = makeTestConfig();
    let capturedBody: unknown = null;
    const router = createApiRouter(db, cfg, {
      news: {
        fetchImpl: async (_input, init) => {
          capturedBody = JSON.parse(String(init?.body ?? '{}'));
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
      },
    });
    const pubRouteRes = await router.request('/news/publish', { method: 'POST' });
    expect(pubRouteRes.status).toBe(200);
    expect((capturedBody as { kind: string }).kind).toBe('news');

    db.close();
  });
});

describe('Chặng 5A-lite Bước 4: Vercel Publish, News GET & OG Share Security', () => {
  it('accepts kind=news on /api/publish, writes only whitelisted news/* paths, and rejects 401 unauth', async () => {
    const db = openDatabase(':memory:');
    const now = new Date('2026-12-24T04:00:00.000Z');
    db.prepare(`
      INSERT INTO news_clusters (
        id, headline_vi, summary_vi, takeaway_vi, category, trust_level,
        importance_score, vn_gap_estimate, safety_ok, is_ai_slop_media,
        primary_media_type, hero_image_url, video_embed_url, source_links_json,
        status, expires_at, created_at, updated_at
      ) VALUES (
        'clu-xss-test', 'Tin <script>alert(1)</script> mới', 'Mô tả "trích dẫn" & XSS <img onerror=alert(1)>',
        'Điểm nhanh.', 'AI', 'official', 85, 70, 1, 0, 'article',
        'https://example.com/hero.png', NULL, '[]', 'published',
        '2026-12-30T04:00:00.000Z', ?, ?
      )
    `).run(now.toISOString(), now.toISOString());

    const snapshot = buildPublicNewsSnapshot(db, { now });
    const storedBlobs = new Map<string, { url: string; body: string; contentType: string }>();

    const mockPut = (async (pathname: string, body: string, opts: { contentType?: string }) => {
      const url = `https://blob.example.test/${pathname}`;
      storedBlobs.set(pathname, { url, body, contentType: opts?.contentType ?? 'application/json' });
      return { url, pathname };
    }) as unknown as PublishHandlerDeps['putBlob'];

    const mockList = (async (opts?: { prefix?: string }) => {
      const prefix = opts?.prefix ?? '';
      const blobs = Array.from(storedBlobs.entries())
        .filter(([p]) => p.startsWith(prefix))
        .map(([pathname, v]) => ({ pathname, url: v.url }));
      return { blobs };
    }) as unknown as PublishHandlerDeps['listBlobs'];

    const mockFetch: typeof fetch = async (input) => {
      const targetUrl = String(input);
      const found = Array.from(storedBlobs.values()).find((v) => v.url === targetUrl);
      if (!found) return new Response('Not Found', { status: 404 });
      return new Response(found.body, {
        status: 200,
        headers: { 'content-type': found.contentType },
      });
    };

    // Unauthenticated rejected
    const unauth = await handlePublishRequest(
      new Request('https://bao-sang.vercel.app/api/publish', {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong' },
        body: JSON.stringify({ kind: 'news', snapshot }),
      }),
      { publishToken: 'good-token-123', putBlob: mockPut, listBlobs: mockList, fetchImpl: mockFetch },
    );
    expect(unauth.status).toBe(401);

    // Valid news publish
    const okRes = await handlePublishRequest(
      new Request('https://bao-sang.vercel.app/api/publish', {
        method: 'POST',
        headers: { Authorization: 'Bearer good-token-123' },
        body: JSON.stringify({ kind: 'news', snapshot }),
      }),
      { publishToken: 'good-token-123', putBlob: mockPut, listBlobs: mockList, fetchImpl: mockFetch },
    );
    expect(okRes.status).toBe(200);

    const writtenPaths = Array.from(storedBlobs.keys()).sort();
    expect(writtenPaths).toEqual([
      'news/archive/2026-12-24.json',
      'news/feed.xml',
      'news/index.json',
      'news/latest.json',
    ]);

    // GET /api/news returns published snapshot
    const getNewsRes = await handleNewsGetRequest(
      new Request('https://bao-sang.vercel.app/api/news'),
      { listBlobs: mockList, fetchImpl: mockFetch },
    );
    expect(getNewsRes.status).toBe(200);
    const getNewsJson = (await getNewsRes.json()) as { empty: boolean; news: { clusters: unknown[] } };
    expect(getNewsJson.empty).toBe(false);
    expect(getNewsJson.news.clusters).toHaveLength(1);

    // GET /api/news?format=rss returns XML
    const getRssRes = await handleNewsGetRequest(
      new Request('https://bao-sang.vercel.app/api/news?format=rss'),
      { listBlobs: mockList, fetchImpl: mockFetch },
    );
    expect(getRssRes.status).toBe(200);
    expect(await getRssRes.text()).toContain('https://bao-sang.vercel.app/tin/clu-xss-test');

    // GET /api/news-share?id=clu-xss-test escapes XSS & sets OG tags + redirect
    const shareRes = await handleNewsShareRequest(
      new Request('https://bao-sang.vercel.app/api/news-share?id=clu-xss-test'),
      { listBlobs: mockList, fetchImpl: mockFetch },
    );
    expect(shareRes.status).toBe(200);
    const html = await shareRes.text();
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('property="og:image" content="https://example.com/hero.png"');
    expect(html).toContain('/?view=news&amp;tin=clu-xss-test');

    db.close();
  });
});
