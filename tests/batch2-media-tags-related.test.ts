import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase, runMigrations } from '../apps/api/src/db.js';
import { createNewsRouter } from '../apps/api/src/news-routes.js';
import { extractArticleFromHtml } from '../worker/news/article-extract.js';
import {
  buildProfileUserHint,
  detectEditorialProfile,
  normalizeNewsTags,
} from '../worker/news/profiles.js';
import { fetchRedditPostEnrichment } from '../worker/news/reddit-media.js';
import { findRelatedNewsClusters } from '../worker/news/related.js';
import { buildPublicNewsSnapshot } from '../worker/publish/news.js';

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
    analyzerChain: ['strata'],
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

describe('Batch 2: multi-media, Horizon profiles, tags, and related articles', () => {
  it('extracts multiple unique images (skipping icons/avatars) and video links from HTML', () => {
    const html = `
      <html>
        <head><meta property="og:image" content="https://cdn.example.com/cover.jpg" /></head>
        <body>
          <article>
            <img src="https://cdn.example.com/avatar-user.png" width="32" height="32" />
            <img src="https://cdn.example.com/photo-1.jpg" width="800" height="500" />
            <img data-src="https://cdn.example.com/photo-2.webp" width="900" height="600" />
            <img src="https://cdn.example.com/photo-1.jpg" />
            <iframe src="https://www.youtube.com/embed/abc12345678" title="Demo 1"></iframe>
            <a href="https://vimeo.com/987654321" title="Demo Vimeo">Vimeo</a>
            <video src="https://cdn.example.com/clip.mp4"></video>
            <p>This is a meaningful paragraph explaining the new benchmark and architecture in detail.</p>
          </article>
        </body>
      </html>
    `;
    const out = extractArticleFromHtml(html, 'https://example.com/post');
    expect(out.imageUrls).toEqual([
      'https://cdn.example.com/cover.jpg',
      'https://cdn.example.com/photo-1.jpg',
      'https://cdn.example.com/photo-2.webp',
    ]);
    expect(out.videoLinks).toEqual([
      { url: 'https://www.youtube.com/watch?v=abc12345678', title: 'Demo 1', platform: 'youtube' },
      { url: 'https://cdn.example.com/clip.mp4', title: undefined, platform: 'video' },
      { url: 'https://vimeo.com/987654321', title: 'Demo Vimeo', platform: 'vimeo' },
    ]);
  });

  it('extracts ordered Reddit gallery images and video links', async () => {
    const payload = [
      {
        data: {
          children: [
            {
              data: {
                subreddit_name_prefixed: 'r/LocalLLaMA',
                selftext: 'Gallery post testing quant levels.',
                score: 150,
                num_comments: 20,
                url_overridden_by_dest: 'https://www.youtube.com/watch?v=vid12345678',
                gallery_data: { items: [{ media_id: 'm2' }, { media_id: 'm1' }] },
                media_metadata: {
                  m1: { status: 'valid', s: { u: 'https://preview.redd.it/one.png' } },
                  m2: { status: 'valid', s: { u: 'https://preview.redd.it/two.png' } },
                },
                secure_media: {
                  reddit_video: { fallback_url: 'https://v.redd.it/abc/DASH_720.mp4' },
                },
              },
            },
          ],
        },
      },
      { data: { children: [] } },
    ];
    const out = await fetchRedditPostEnrichment(
      'https://www.reddit.com/r/LocalLLaMA/comments/gal123/test/',
      {
        skipDnsCheck: true,
        fetchImpl: (async () =>
          new Response(JSON.stringify(payload), { status: 200 })) as typeof fetch,
      },
    );
    expect(out?.imageUrls).toEqual([
      'https://preview.redd.it/two.png',
      'https://preview.redd.it/one.png',
    ]);
    expect(out?.videoLinks.map((v) => v.platform)).toEqual(['reddit', 'youtube']);
  });

  it('classifies Horizon editorial profiles and normalizes/falls back tags', () => {
    const base = {
      id: 'c1',
      primary_title: 'Breaking launch',
      primary_media_type: 'article' as const,
      hero_image_url: null,
      video_embed_url: null,
      items: [
        {
          source_id: 'src-the-verge',
          source_kind: 'rss' as const,
          source_weight: 1.2,
          external_id: null,
          url: 'https://theverge.com/1',
          canonical_url: 'https://theverge.com/1',
          title: 'Breaking launch',
          summary_raw: '',
          media_type: 'article' as const,
          thumbnail_url: null,
          embed_url: null,
          engagement_score: 0,
          region: 'intl' as const,
          published_at: null,
        },
      ],
      vn_matches: [],
      vn_match_count: 0,
      intl_heat_score: 70,
      vn_gap_estimate: 50,
      trust_level: 'official' as const,
      is_ai_slop_media: false,
      has_manual_item: false,
      source_links: [],
    };
    expect(detectEditorialProfile(base)).toBe('tech_news');
    expect(detectEditorialProfile({ ...base, primary_media_type: 'video' })).toBe('video');
    expect(detectEditorialProfile({ ...base, region: 'vn' })).toBe('vn_casual');
    expect(
      detectEditorialProfile({ ...base, primary_title: 'Deep dive into CUDA kernel benchmarks' }),
    ).toBe('tech_blog');
    expect(buildProfileUserHint('tech_blog')).toContain('tech_blog');

    expect(normalizeNewsTags(['#LLM', ' Open Source ', 'llm', 'Agent'])).toEqual([
      'llm',
      'open-source',
      'agent',
    ]);
    const fallback = normalizeNewsTags([], {
      category: 'Agent',
      title: 'OpenAI releases new MCP coding agent',
    });
    expect(fallback).toContain('agent');
    expect(fallback).toContain('mcp');
    expect(fallback).toContain('openai');
  });

  it('finds related clusters by tags + keywords, serves /clusters?tag & /related, and exports in Vercel snapshot', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const now = new Date().toISOString();
    const exp = new Date(Date.now() + 7 * 86_400_000).toISOString();

    const insert = db.prepare(
      `INSERT INTO news_clusters (id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level, importance_score, safety_ok, is_ai_slop_media, primary_media_type, hero_image_url, media_images_json, media_videos_json, tags_json, editorial_profile, source_links_json, status, expires_at, created_at, updated_at)
       VALUES (?, 'intl', ?, 'Tóm tắt ngắn', 'Chi tiết', 'Ghi chú', ?, 'official', 80, 1, 0, 'article', ?, ?, ?, ?, 'tech_blog', '[]', ?, ?, ?, ?)`,
    );
    insert.run(
      'c-main',
      'Anthropic ra mắt chuẩn MCP cho coding agent',
      'MCP',
      'https://cdn.example.com/1.jpg',
      JSON.stringify(['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg']),
      JSON.stringify([{ url: 'https://www.youtube.com/watch?v=abc12345678', title: 'Demo', platform: 'youtube' }]),
      JSON.stringify(['mcp', 'agent', 'anthropic']),
      'published',
      exp,
      now,
      now,
    );
    insert.run(
      'c-rel-1',
      'Hướng dẫn xây dựng MCP server với Claude',
      'MCP',
      null,
      null,
      null,
      JSON.stringify(['mcp', 'coding', 'anthropic']),
      'published',
      exp,
      now,
      now,
    );
    insert.run(
      'c-rel-2',
      'Khảo sát các framework AI agent mã nguồn mở',
      'Agent',
      null,
      null,
      null,
      JSON.stringify(['agent', 'open-source']),
      'published',
      exp,
      now,
      now,
    );
    insert.run(
      'c-hidden',
      'Bài bị ẩn về MCP agent',
      'MCP',
      null,
      null,
      null,
      JSON.stringify(['mcp', 'agent']),
      'hidden',
      exp,
      now,
      now,
    );

    const directRel = findRelatedNewsClusters(
      { id: 'c-main', headline_vi: 'Anthropic MCP coding agent', category: 'MCP', region: 'intl', updated_at: now, tags: ['mcp', 'agent', 'anthropic'] },
      [
        { id: 'c-rel-1', headline_vi: 'MCP server Claude', category: 'MCP', region: 'intl', status: 'published', updated_at: now, tags: ['mcp', 'anthropic'] },
        { id: 'c-hidden', headline_vi: 'Hidden MCP', category: 'MCP', region: 'intl', status: 'hidden', updated_at: now, tags: ['mcp', 'agent'] },
      ],
      5,
    );
    expect(directRel.map((r) => r.id)).toEqual(['c-rel-1']);

    const router = createNewsRouter(db, makeConfig());
    const tagRes = await router.request('/clusters?status=published&tag=mcp');
    const tagJson = (await tagRes.json()) as { items: Array<{ id: string }> };
    expect(tagJson.items.map((i) => i.id).sort()).toEqual(['c-main', 'c-rel-1']);

    const patchRes = await router.request('/clusters/c-rel-2', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tags: ['Agent', '#MCP'] }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as { item: { tags: string[] } };
    expect(patchJson.item.tags).toEqual(['agent', 'mcp']);

    const relRes = await router.request('/clusters/c-main/related');
    const relJson = (await relRes.json()) as { items: Array<{ id: string }> };
    // c-rel-2 was patched to ['agent', 'mcp'] -> 2/2 overlap with c-main ranks above c-rel-1 (2/3 overlap)
    expect(relJson.items.map((i) => i.id)).toEqual(['c-rel-2', 'c-rel-1']);

    const snapshot = buildPublicNewsSnapshot(db);
    const mainSnap = snapshot.clusters.find((c) => c.id === 'c-main');
    expect(mainSnap?.tags).toEqual(['mcp', 'agent', 'anthropic']);
    expect(mainSnap?.media_images).toHaveLength(2);
    expect(mainSnap?.media_videos).toHaveLength(1);
    expect(mainSnap?.related_articles?.map((r) => r.id)).toEqual(['c-rel-2', 'c-rel-1']);
  });
});
