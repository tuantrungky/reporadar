import { describe, expect, it } from 'vitest';
import {
  buildGoogleNewsRedditFallbackUrl,
  fetchNewsSource,
  REDDIT_USER_AGENT,
} from '../worker/news/fetchers/index.js';
import {
  STATIC_NEWS_SYSTEM_PROMPT,
  summarizeNewsClusterWithStrata,
} from '../worker/news/summarizer.js';
import { runNewsSyncPipeline, type NewsSyncProgress } from '../worker/news/pipeline.js';
import { openDatabase, runMigrations } from '../apps/api/src/db.js';
import { DEFAULT_NEWS_SOURCES } from '../worker/news/seed-sources.js';
import { SafeFetchError } from '../worker/news/safe-fetch.js';
import type { NewsSourceRecord, NormalizedNewsItem } from '../worker/news/types.js';
import type { NewsClusterDraft } from '../worker/news/clustering.js';

const PUBLIC_DNS = async (): Promise<string[]> => ['93.184.216.34'];
const RSSHUB_BASE = 'http://rsshub:1200';
const YANNIC_ID = 'src-yt-yannic-kilcher';
const YANNIC_CHANNEL_OLD = 'UCZHmQk67mN31gbHey6BVyNw';
const YANNIC_CHANNEL_NEW = 'UCZHmQk67mSJgfCCTn7xBfew';
const CUSTOM_CHANNEL = 'UCCustomUserChannel123456';

const REDDIT_RSS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>r/LocalLLaMA</title>
  <item>
    <guid>https://www.reddit.com/r/LocalLLaMA/comments/abc123/</guid>
    <title>Llama local benchmark thread</title>
    <link>https://www.reddit.com/r/LocalLLaMA/comments/abc123/</link>
    <pubDate>Thu, 24 Dec 2026 04:00:00 GMT</pubDate>
    <description>Benchmarks on a single GPU.</description>
  </item>
</channel></rss>`;

function makeSource(overrides: Partial<NewsSourceRecord> = {}): NewsSourceRecord {
  return {
    id: 'src-test',
    name: 'Test Source',
    kind: 'rss',
    url: 'https://example.com/feed.xml',
    channel_id: null,
    weight: 1.2,
    enabled: 1,
    region: 'intl',
    last_fetched_at: null,
    last_error: null,
    created_at: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

function makeCluster(): NewsClusterDraft {
  return {
    id: 'clu-test-1',
    primary_title: 'OpenAI launches test API',
    primary_media_type: 'article',
    hero_image_url: null,
    video_embed_url: null,
    source_links: [{ title: 'OpenAI', url: 'https://openai.com/blog/test', source_id: 'src-openai-news', kind: 'rss' }],
    trust_level: 'official',
    intl_heat_score: 70,
    vn_gap_estimate: 65,
    vn_matches: [],
    vn_match_count: 0,
    is_ai_slop_media: false,
    has_manual_item: false,
    items: [{
      id: 'ni-1',
      source_id: 'src-openai-news',
      source_kind: 'rss',
      source_weight: 1.5,
      external_id: 'ext-1',
      url: 'https://openai.com/blog/test',
      canonical_url: 'https://openai.com/blog/test',
      title: 'OpenAI launches test API',
      summary_raw: 'Official beta release announcement.',
      media_type: 'article',
      thumbnail_url: null,
      embed_url: null,
      engagement_score: 10,
      region: 'intl',
      published_at: new Date().toISOString(),
      is_ai_slop: false,
      is_manual: false,
    }],
  };
}

describe('Reddit HTML rejection & Google News RSS fallback', () => {
  it('builds Google News RSS fallback URL for reddit sources only', () => {
    expect(
      buildGoogleNewsRedditFallbackUrl({
        kind: 'reddit',
        url: 'https://www.reddit.com/r/LocalLLaMA/.rss',
      }),
    ).toBe(
      'https://news.google.com/rss/search?q=site%3Areddit.com%2Fr%2FLocalLLaMA+when%3A3d&hl=en-US&gl=US&ceid=US:en',
    );
    expect(
      buildGoogleNewsRedditFallbackUrl({
        kind: 'youtube',
        url: `https://www.youtube.com/feeds/videos.xml?channel_id=${YANNIC_CHANNEL_NEW}`,
      }),
    ).toBeNull();
  });

  it('falls back to Google News RSS when RSSHub fails, old.reddit returns HTML, and www returns 404', async () => {
    const calls: Array<{ url: string; ua: string | null }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : String(input.url);
      const headers = init?.headers as Record<string, string> | undefined;
      calls.push({ url, ua: headers?.['User-Agent'] ?? headers?.['user-agent'] ?? null });
      if (url.startsWith(`${RSSHUB_BASE}/`)) {
        return new Response('err', { status: 500 });
      }
      if (url.startsWith('https://old.reddit.com/')) {
        return new Response('<!DOCTYPE html><html><title>Welcome to Reddit</title></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      if (url.startsWith('https://www.reddit.com/')) {
        return new Response('not found', { status: 404 });
      }
      return new Response(REDDIT_RSS_XML, {
        status: 200,
        headers: { 'content-type': 'application/rss+xml' },
      });
    }) as unknown as typeof fetch;

    const source = makeSource({
      id: 'src-reddit-localllama',
      kind: 'reddit',
      url: 'https://www.reddit.com/r/LocalLLaMA/.rss',
    });

    const items = await fetchNewsSource(source, {
      rsshubBaseUrl: RSSHUB_BASE,
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
    });

    expect(items).toHaveLength(1);
    expect(items[0]?.title).toContain('Llama local benchmark thread');
    expect(calls.map((c) => c.url)).toEqual([
      `${RSSHUB_BASE}/reddit/subreddit/LocalLLaMA/hot`,
      'https://old.reddit.com/r/LocalLLaMA/hot.rss?limit=15',
      'https://www.reddit.com/r/LocalLLaMA/top/.rss?t=week&limit=15',
      'https://news.google.com/rss/search?q=site%3Areddit.com%2Fr%2FLocalLLaMA+when%3A3d&hl=en-US&gl=US&ceid=US:en',
    ]);
    expect(calls[1]?.ua).toBe(REDDIT_USER_AGENT);
  });

  it('rejects HTTP 200 HTML error pages on regular RSS sources', async () => {
    const fetchImpl = (async () =>
      new Response('<html><body>Access denied</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })) as unknown as typeof fetch;

    await expect(
      fetchNewsSource(makeSource({ kind: 'rss', url: 'https://example.com/feed.xml' }), {
        fetchImpl,
        dnsLookup: PUBLIC_DNS,
      }),
    ).rejects.toThrow(/non-feed/i);
  });
});

describe('Strata news summarizer token budget & diagnostics', () => {
  it('enforces Vietnamese headlines and 0-100 scoring rubric in static prompt', () => {
    expect(STATIC_NEWS_SYSTEM_PROMPT).toContain('0 to 100 (NOT 0-10)');
    expect(STATIC_NEWS_SYSTEM_PROMPT).toContain('ALWAYS write in Vietnamese');
  });

  it('defaults max_tokens to 16384 instead of 2048', async () => {
    let sentMaxTokens: number | undefined;
    const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { max_tokens?: number };
      sentMaxTokens = body.max_tokens;
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  headline_vi: 'OpenAI ra mắt API thử nghiệm mới',
                  summary_vi: 'OpenAI công bố bản beta API cho lập trình viên.',
                  detail_vi: 'Chi tiết kỹ thuật về API mới của OpenAI.',
                  takeaway_vi: 'Theo dõi tài liệu beta trước khi áp dụng.',
                  category: 'AI',
                  trust_level: 'official',
                  importance_score: 74,
                  safety_ok: true,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const res = await summarizeNewsClusterWithStrata(makeCluster(), {
      baseUrl: 'http://llm.test/v1',
      model: 'test-model',
      fetchImpl,
    });

    expect(sentMaxTokens).toBe(16384);
    expect(res.usedFallback).toBe(false);
    expect(res.summary.importance_score).toBe(74);
  });

  it('reports max_tokens and reasoning_tokens on finish_reason=length', async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'length',
              message: { content: '', reasoning_content: 'thinking...' },
            },
          ],
          usage: { completion_tokens_details: { reasoning_tokens: 16384 } },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof fetch;

    const res = await summarizeNewsClusterWithStrata(makeCluster(), {
      baseUrl: 'http://llm.test/v1',
      model: 'test-model',
      fetchImpl,
    });

    expect(res.usedFallback).toBe(true);
    expect(res.error).toContain('max_tokens (16384)');
    expect(res.error).toContain('reasoning_tokens=16384');
  });

  it('reports reasoning budget exhaustion when content is empty', async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: { content: '   ', reasoning_content: 'still thinking' },
            },
          ],
          usage: { completion_tokens_details: { reasoning_tokens: 4096 } },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof fetch;

    const res = await summarizeNewsClusterWithStrata(makeCluster(), {
      baseUrl: 'http://llm.test/v1',
      model: 'test-model',
      fetchImpl,
    });

    expect(res.usedFallback).toBe(true);
    expect(res.error).toContain('reasoning_content consumed token budget');
  });
});

describe('Pipeline fallback transparency & YouTube retry', () => {
  it('logs Strata fallback reason and count in progress.recentLogs', async () => {
    const db = openDatabase(':memory:');
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, enabled, region, created_at)
       VALUES (?, ?, ?, ?, NULL, 1.5, 1, 'intl', ?)`,
    ).run('src-openai-news', 'OpenAI News', 'rss', 'https://openai.com/news/rss.xml', '2026-12-20T00:00:00.000Z');

    const now = new Date('2026-12-24T05:00:00.000Z');
    const fetchedItem: NormalizedNewsItem = {
      source_id: 'src-openai-news',
      external_id: 'oa-1',
      url: 'https://openai.com/blog/test-fallback',
      canonical_url: 'https://openai.com/blog/test-fallback',
      title: 'OpenAI launches test fallback API',
      summary_raw: 'Official beta release announcement.',
      media_type: 'article',
      thumbnail_url: null,
      embed_url: null,
      engagement_score: 50,
      region: 'intl',
      published_at: now.toISOString(),
    };

    let lastProgress: NewsSyncProgress | null = null;
    await runNewsSyncPipeline(db, {
      now,
      retryDelayMs: 0,
      rateLimitMs: 0,
      sourceFetcher: async () => [fetchedItem],
      clusterSummarizer: async (cluster) => ({
        usedFallback: true,
        error: 'Strata hit max_tokens (16384)',
        summary: {
          headline_vi: cluster.primary_title,
          summary_vi: 'Bản tóm tắt dự phòng.',
          detail_vi: 'Bản tóm tắt dự phòng.',
          takeaway_vi: 'Theo dõi nguồn gốc.',
          category: 'AI',
          trust_level: 'official',
          importance_score: 34,
          safety_ok: true,
        },
      }),
      onProgress: (p) => {
        lastProgress = p;
      },
    });

    const logs = (lastProgress as NewsSyncProgress | null)?.recentLogs ?? [];
    expect(logs.some((line) => line.includes('Strata dự phòng') && line.includes('max_tokens (16384)'))).toBe(true);
    expect(logs.some((line) => line.startsWith('Hoàn tất:') && line.includes('1 dự phòng'))).toBe(true);
    db.close();
  });

  it('retries youtube sources twice by default on transient HTTP 503', async () => {
    const db = openDatabase(':memory:');
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, enabled, region, created_at)
       VALUES (?, ?, ?, ?, ?, 1.2, 1, 'intl', ?)`,
    ).run(
      YANNIC_ID,
      'YouTube · Yannic Kilcher',
      'youtube',
      `https://www.youtube.com/feeds/videos.xml?channel_id=${YANNIC_CHANNEL_NEW}`,
      YANNIC_CHANNEL_NEW,
      '2026-12-20T00:00:00.000Z',
    );

    let attempts = 0;
    const res = await runNewsSyncPipeline(db, {
      retryDelayMs: 0,
      rateLimitMs: 0,
      sourceFetcher: async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new SafeFetchError('HTTP_ERROR', 'HTTP 503', 503);
        }
        return [];
      },
    });

    expect(attempts).toBe(3);
    expect(res.sourcesFailed).toBe(0);
    db.close();
  });
});

describe('Migration 007 Yannic Kilcher channel ID fix', () => {
  it('seeds the corrected channel_id in DEFAULT_NEWS_SOURCES and records migration 7', () => {
    const yannic = DEFAULT_NEWS_SOURCES.find((s) => s.id === YANNIC_ID);
    expect(yannic?.channel_id).toBe(YANNIC_CHANNEL_NEW);
    expect(yannic?.url).toContain(YANNIC_CHANNEL_NEW);

    const db = openDatabase(':memory:');
    const versions = (
      db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as Array<{ version: number }>
    ).map((r) => r.version);
    expect(versions).toContain(7);
    db.close();
  });

  it('updates old channel_id idempotently without overwriting customized IDs', () => {
    const db = openDatabase(':memory:');
    db.prepare('DELETE FROM schema_migrations WHERE version = 7').run();
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, enabled, region, last_error, created_at)
       VALUES (?, ?, 'youtube', ?, ?, 1.2, 1, 'intl', 'HTTP 404', ?)`,
    ).run(
      YANNIC_ID,
      'YouTube · Yannic Kilcher',
      `https://www.youtube.com/feeds/videos.xml?channel_id=${YANNIC_CHANNEL_OLD}`,
      YANNIC_CHANNEL_OLD,
      '2026-12-20T00:00:00.000Z',
    );

    runMigrations(db);
    const updated = db
      .prepare('SELECT channel_id, url, last_error FROM news_sources WHERE id = ?')
      .get(YANNIC_ID) as { channel_id: string; url: string; last_error: string | null };
    expect(updated.channel_id).toBe(YANNIC_CHANNEL_NEW);
    expect(updated.url).toContain(YANNIC_CHANNEL_NEW);
    expect(updated.last_error).toBeNull();

    // Custom user value must NOT be overwritten
    db.prepare('DELETE FROM schema_migrations WHERE version = 7').run();
    db.prepare(
      `UPDATE news_sources SET channel_id = ?, url = ?, last_error = NULL WHERE id = ?`,
    ).run(
      CUSTOM_CHANNEL,
      `https://www.youtube.com/feeds/videos.xml?channel_id=${CUSTOM_CHANNEL}`,
      YANNIC_ID,
    );
    runMigrations(db);
    const kept = db
      .prepare('SELECT channel_id FROM news_sources WHERE id = ?')
      .get(YANNIC_ID) as { channel_id: string };
    expect(kept.channel_id).toBe(CUSTOM_CHANNEL);
    db.close();
  });
});
