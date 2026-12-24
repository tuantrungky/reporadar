import { describe, expect, it } from 'vitest';
import { openDatabase } from '../apps/api/src/db.js';
import { loadConfig } from '../apps/api/src/config.js';
import { createNewsRouter } from '../apps/api/src/news-routes.js';
import { parseFeedXml } from '../worker/news/fetchers/rss.js';
import { parseHnStoryToNewsItem } from '../worker/news/fetchers/hn.js';
import { runNewsSyncPipeline } from '../worker/news/pipeline.js';
import { buildPublicNewsSnapshot } from '../worker/publish/news.js';
import type { NormalizedNewsItem } from '../worker/news/types.js';

describe('Migration v8: source priority, max_items_per_run, author, region', () => {
  it('adds new columns cleanly on fresh DB', () => {
    const db = openDatabase(':memory:');
    const srcCols = (db.prepare('PRAGMA table_info(news_sources)').all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    const itemCols = (db.prepare('PRAGMA table_info(news_items)').all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    const clusterCols = (
      db.prepare('PRAGMA table_info(news_clusters)').all() as Array<{ name: string }>
    ).map((c) => c.name);

    expect(srcCols).toContain('sort_order');
    expect(srcCols).toContain('max_items_per_run');
    expect(itemCols).toContain('author');
    expect(clusterCols).toContain('region');
    db.close();
  });
});

describe('Author extraction in RSS/Atom and Hacker News', () => {
  it('extracts dc:creator and Atom author name while ignoring raw email-only author', () => {
    const rss = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>
        <item>
          <title>RSS Post</title>
          <link>https://example.com/rss-post</link>
          <dc:creator>Nguyen Van A</dc:creator>
        </item>
        <item>
          <title>Email Author Post</title>
          <link>https://example.com/email-post</link>
          <author>noreply@example.com (Jane Doe)</author>
        </item>
        <item>
          <title>Bare Email Post</title>
          <link>https://example.com/bare-email</link>
          <author>bot@example.com</author>
        </item>
      </channel></rss>`;

    const items = parseFeedXml(rss, {
      id: 'src-rss',
      kind: 'rss',
      region: 'intl',
      url: 'https://example.com/feed.xml',
    });

    expect(items[0]?.author).toBe('Nguyen Van A');
    expect(items[1]?.author).toBe('Jane Doe');
    expect(items[2]?.author).toBeNull();

    const atom = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>Atom Video</title>
          <link href="https://www.youtube.com/watch?v=abc123def45"/>
          <author><name>Andrej Karpathy</name></author>
        </entry>
      </feed>`;
    const ytItems = parseFeedXml(atom, {
      id: 'src-yt',
      kind: 'youtube',
      region: 'intl',
      url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC123456',
    });
    expect(ytItems[0]?.author).toBe('Andrej Karpathy');
  });

  it('extracts HN story author from `by` field', () => {
    const item = parseHnStoryToNewsItem(
      {
        id: 42,
        title: 'Show HN: Fast LLM inference engine',
        url: 'https://example.com/llm',
        by: 'pg',
        score: 200,
        descendants: 50,
        time: 1735000000,
      },
      { id: 'src-hn', region: 'intl' },
    );
    expect(item?.author).toBe('pg');
  });
});

describe('Source reorder, raw-items picker, per-source cap & VN region pipeline', () => {
  it('reorders sources atomically and returns them in sort_order ASC', async () => {
    const db = openDatabase(':memory:');
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, sort_order, max_items_per_run, enabled, region, created_at)
       VALUES
         ('s1', 'Source 1', 'rss', 'https://a.test/rss', NULL, 1.0, 10, 5, 1, 'intl', '2026-12-20T00:00:00Z'),
         ('s2', 'Source 2', 'rss', 'https://b.test/rss', NULL, 1.0, 20, 8, 1, 'vn', '2026-12-20T00:00:00Z')`,
    ).run();

    const router = createNewsRouter(db, loadConfig());
    const reorderRes = await router.request('/sources/reorder', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: ['s2', 's1'] }),
    });
    expect(reorderRes.status).toBe(200);
    const body = (await reorderRes.json()) as { items: Array<{ id: string; sort_order: number }> };
    expect(body.items.map((i) => i.id)).toEqual(['s2', 's1']);
    expect(body.items[0]?.sort_order).toBe(10);
    expect(body.items[1]?.sort_order).toBe(20);
    db.close();
  });

  it('respects max_items_per_run, prunes >14d raw items, creates VN clusters, and preserves author/source_name in Vercel snapshot', async () => {
    const db = openDatabase(':memory:');
    const now = new Date('2026-12-24T06:00:00.000Z');
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, sort_order, max_items_per_run, enabled, region, created_at)
       VALUES
         ('src-openai-news', 'OpenAI News', 'rss', 'https://openai.com/rss', NULL, 1.5, 10, 1, 1, 'intl', '2026-12-20T00:00:00Z'),
         ('src-vn', 'GenK', 'vn_rss', 'https://genk.vn/rss', NULL, 1.0, 20, 2, 1, 'vn', '2026-12-20T00:00:00Z')`,
    ).run();

    // Seed stale raw item (>14 days old) that must be pruned
    db.prepare(
      `INSERT INTO news_items (
        id, source_id, external_id, url, canonical_url, title, summary_raw, media_type,
        engagement_score, region, published_at, fetched_at, cluster_id, is_manual
      ) VALUES (
        'ni-stale', 'src-openai-news', NULL, 'https://openai.com/old', 'https://openai.com/old',
        'Old item', '', 'article', 0, 'intl', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', NULL, 0
      )`,
    ).run();

    await runNewsSyncPipeline(db, {
      now,
      rateLimitMs: 0,
      retryDelayMs: 0,
      maxClusters: 4,
      maxVideos: 2,
      sourceFetcher: async (source): Promise<NormalizedNewsItem[]> => {
        if (source.id === 'src-openai-news') {
          return [
            {
              source_id: 'src-openai-news',
              external_id: 'i1',
              url: 'https://openai.com/new-1',
              canonical_url: 'https://openai.com/new-1',
              title: 'OpenAI New Model Launch',
              summary_raw: 'Summary 1',
              author: 'OpenAI Team',
              media_type: 'article',
              thumbnail_url: null,
              embed_url: null,
              engagement_score: 50,
              region: 'intl',
              published_at: '2026-12-24T05:00:00.000Z',
            },
            {
              source_id: 'src-openai-news',
              external_id: 'i2',
              url: 'https://openai.com/new-2',
              canonical_url: 'https://openai.com/new-2',
              title: 'OpenAI Second Post Should Be Capped',
              summary_raw: 'Summary 2',
              author: 'OpenAI Team',
              media_type: 'article',
              thumbnail_url: null,
              embed_url: null,
              engagement_score: 40,
              region: 'intl',
              published_at: '2026-12-24T04:00:00.000Z',
            },
          ];
        }
        return [
          {
            source_id: 'src-vn',
            external_id: 'v1',
            url: 'https://genk.vn/ai-vn-1',
            canonical_url: 'https://genk.vn/ai-vn-1',
            title: 'Báo VN đưa tin AI Việt',
            summary_raw: 'Tin VN',
            author: 'Minh Anh',
            media_type: 'article',
            thumbnail_url: null,
            embed_url: null,
            engagement_score: 10,
            region: 'vn',
            published_at: '2026-12-24T05:30:00.000Z',
          },
        ];
      },
      clusterSummarizer: async (draft) => ({
        usedFallback: false,
        summary: {
          headline_vi: draft.primary_title,
          summary_vi: 'Tóm tắt kiểm thử.',
          detail_vi: 'Chi tiết kiểm thử.',
          takeaway_vi: 'Điểm chính.',
          category: 'AI',
          trust_level: 'official',
          importance_score: 75,
          safety_ok: true,
        },
      }),
    });

    const staleExists = db.prepare("SELECT id FROM news_items WHERE id = 'ni-stale'").get();
    expect(staleExists).toBeUndefined();

    const intlItemCount = (
      db.prepare("SELECT COUNT(*) AS cnt FROM news_items WHERE source_id = 'src-openai-news'").get() as {
        cnt: number;
      }
    ).cnt;
    expect(intlItemCount).toBe(1);

    const snapshot = buildPublicNewsSnapshot(db, { now });
    const intlCluster = snapshot.clusters.find((c) => c.region === 'intl');
    const vnCluster = snapshot.clusters.find((c) => c.region === 'vn');
    expect(intlCluster?.source_links[0]?.author).toBe('OpenAI Team');
    expect(intlCluster?.source_links[0]?.source_name).toBe('OpenAI News');
    expect(vnCluster?.source_links[0]?.author).toBe('Minh Anh');
    expect(vnCluster?.source_links[0]?.source_name).toBe('GenK');
    db.close();
  });

  it('lists unclustered raw items and promotes selected items into pending', async () => {
    const db = openDatabase(':memory:');
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, sort_order, max_items_per_run, enabled, region, created_at)
       VALUES ('src-vn', 'Tinh tế', 'vn_rss', 'https://tinhte.vn/rss', NULL, 1.0, 10, 10, 1, 'vn', '2026-12-20T00:00:00Z')`,
    ).run();
    db.prepare(
      `INSERT INTO news_items (
        id, source_id, external_id, url, canonical_url, title, summary_raw, author, media_type,
        engagement_score, region, published_at, fetched_at, cluster_id, is_manual
      ) VALUES (
        'ni-raw-1', 'src-vn', NULL, 'https://tinhte.vn/post-1', 'https://tinhte.vn/post-1',
        'Bài test trên Tinh tế', 'Mô tả ngắn', 'CuHiep', 'article', 5, 'vn',
        '2026-12-24T05:00:00Z', '2026-12-24T05:00:00Z', NULL, 0
      )`,
    ).run();

    const router = createNewsRouter(db, loadConfig(), {
      clusterSummarizer: async (draft) => ({
        usedFallback: false,
        summary: {
          headline_vi: draft.primary_title,
          summary_vi: 'Tóm tắt thủ công.',
          detail_vi: 'Chi tiết thủ công.',
          takeaway_vi: 'Lưu ý.',
          category: 'AI',
          trust_level: 'official',
          importance_score: 90,
          safety_ok: true,
        },
      }),
    });

    const listRes = await router.request('/raw-items?region=vn');
    const listBody = (await listRes.json()) as { items: Array<{ id: string; author: string }>; total: number };
    expect(listBody.total).toBe(1);
    expect(listBody.items[0]?.author).toBe('CuHiep');

    const promoteRes = await router.request('/raw-items/promote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: ['ni-raw-1'] }),
    });
    const promoteBody = (await promoteRes.json()) as { promoted: number; clusterIds: string[] };
    expect(promoteBody.promoted).toBe(1);

    const cluster = db
      .prepare('SELECT status, region FROM news_clusters WHERE id = ?')
      .get(promoteBody.clusterIds[0]!) as { status: string; region: string };
    // Auto-approved and published for manual picks from raw items!
    expect(cluster.status).toBe('published');
    expect(cluster.region).toBe('vn');
    db.close();
  });

  it('backfills metadata on old clusters and resummarizes while preserving status and deep_analysis', async () => {
    const db = openDatabase(':memory:');
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, sort_order, max_items_per_run, enabled, region, created_at)
       VALUES ('src-vn', 'GenK', 'vn_rss', 'https://genk.vn/rss', NULL, 1.0, 10, 10, 1, 'vn', '2026-12-20T00:00:00Z')`,
    ).run();
    db.prepare(
      `INSERT INTO news_clusters (
        id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level,
        importance_score, vn_gap_estimate, safety_ok, is_ai_slop_media, primary_media_type,
        source_links_json, deep_analysis_json, status, expires_at, created_at, updated_at
      ) VALUES (
        'clu-old-1', 'intl', 'Old English Title', 'Bản tóm tắt dự phòng', '', 'Takeaway', 'AI', 'rumor',
        34, 34, 1, 0, 'article',
        '[{"title":"GenK Post","url":"https://genk.vn/old-post","source_id":"src-vn","kind":"vn_rss"}]',
        '{"keep":true}',
        'published', '2026-12-31T00:00:00Z', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z'
      )`,
    ).run();
    db.prepare(
      `INSERT INTO news_items (
        id, source_id, external_id, url, canonical_url, title, summary_raw, author, media_type,
        engagement_score, region, published_at, fetched_at, cluster_id, is_manual
      ) VALUES (
        'ni-old-1', 'src-vn', NULL, 'https://genk.vn/old-post', 'https://genk.vn/old-post',
        'GenK Post', 'Mô tả cũ', 'Hoàng Nam', 'article', 5, 'vn',
        '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', 'clu-old-1', 0
      )`,
    ).run();

    const router = createNewsRouter(db, loadConfig(), {
      clusterSummarizer: async () => ({
        usedFallback: false,
        summary: {
          headline_vi: 'Tiêu đề tiếng Việt mới',
          summary_vi: 'Tóm tắt mới đầy đủ.',
          detail_vi: 'Nội dung chi tiết dài hơn nhiều theo định dạng mới.',
          takeaway_vi: 'Điểm hành động mới.',
          category: 'AI',
          trust_level: 'official',
          importance_score: 78,
          safety_ok: true,
        },
      }),
    });

    const bfRes = await router.request('/clusters/backfill-metadata', { method: 'POST' });
    const bfBody = (await bfRes.json()) as { updated: number };
    expect(bfBody.updated).toBe(1);

    const afterBf = db
      .prepare('SELECT region, source_links_json FROM news_clusters WHERE id = ?')
      .get('clu-old-1') as { region: string; source_links_json: string };
    expect(afterBf.region).toBe('vn');
    const links = JSON.parse(afterBf.source_links_json) as Array<{ source_name?: string; author?: string }>;
    expect(links[0]?.source_name).toBe('GenK');
    expect(links[0]?.author).toBe('Hoàng Nam');

    const rsRes = await router.request('/clusters/clu-old-1/resummarize', { method: 'POST' });
    expect(rsRes.status).toBe(200);
    const updated = db
      .prepare('SELECT headline_vi, importance_score, status, deep_analysis_json FROM news_clusters WHERE id = ?')
      .get('clu-old-1') as {
      headline_vi: string;
      importance_score: number;
      status: string;
      deep_analysis_json: string;
    };
    expect(updated.headline_vi).toBe('Tiêu đề tiếng Việt mới');
    expect(updated.importance_score).toBe(78);
    expect(updated.status).toBe('published');
    expect(updated.deep_analysis_json).toBe('{"keep":true}');
    db.close();
  });
});
