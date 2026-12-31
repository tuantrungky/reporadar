import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase, runMigrations } from '../apps/api/src/db.js';
import {
  enqueueAnalysisJob,
  getActiveQueueSnapshot,
  setQueueExecutorForTest,
} from '../apps/api/src/queue.js';
import { seedDatabaseIfEmpty } from '../apps/api/src/seed.js';
import {
  canonicalizeNewsUrl,
  fetchHnNews,
  fetchNewsSource,
  isAiRelatedHnTitle,
  parseFeedXml,
} from '../worker/news/fetchers/index.js';
import {
  assertPublicHttpUrl,
  isPrivateOrReservedIp,
  SafeFetchError,
  safeFetchText,
} from '../worker/news/safe-fetch.js';
import { DEFAULT_NEWS_SOURCES, seedDefaultNewsSources } from '../worker/news/seed-sources.js';
import type { NewsSourceRecord } from '../worker/news/types.js';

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
    ...overrides,
  };
}

function insertDummyRepo(db: ReturnType<typeof openDatabase>, id: string, fullName: string) {
  const [owner, name] = fullName.split('/');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO repos (
      id, full_name, owner, name, github_url, description,
      artifact_type, layer, category, country, license,
      latest_release_tag, release_status, etag_repo, etag_release,
      user_status, rank, rank_delta, stars, stars_1d, stars_1d_pct,
      stars_7d, stars_7d_pct, forks, is_new_badge, first_seen_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, 'Demo', 'MCP server', 'Application', 'AI Tools', '', 'MIT', NULL, 'new', NULL, NULL, 'unread', 1, 0, 100, 10, 10, 20, 20, 5, 1, ?, ?)
  `).run(id, fullName, owner, name, `https://github.com/${fullName}`, now, now);
}

describe('Chặng 5A-lite Bước 1: Migration v4 & Seed Sources', () => {
  it('applies v4 creating news tables + analysis_jobs.priority idempotently and upgrades v3 DBs', () => {
    const db = openDatabase(':memory:');
    const migrations = db
      .prepare('SELECT version, name FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number; name: string }>;
    expect(migrations).toEqual([
      { version: 1, name: '001_initial_schema' },
      { version: 2, name: '002_directory_and_settings' },
      { version: 3, name: '003_directory_preview_images' },
      { version: 4, name: '004_news_tables_and_job_priority' },
      { version: 5, name: '005_news_detail_vi' },
      { version: 6, name: '006_news_deep_analysis' },
      { version: 7, name: '007_fix_yannic_kilcher_channel_id' },
      { version: 8, name: '008_news_source_priority_author_and_region' },
      { version: 9, name: '009_interest_comments_opportunities_and_telegram_dedup' },
      { version: 10, name: '010_reddit_top_hot_feeds' },
      { version: 11, name: '011_news_sync_runs_history' },
      { version: 12, name: '012_tech_news_sources' },
      { version: 13, name: '013_news_tags_media_profiles' },
      { version: 14, name: '014_fix_vn_rss_urls' },
      { version: 15, name: '015_archive_and_fts5' },
      { version: 16, name: '016_shoutouts' },
      { version: 17, name: '017_engagement_and_comments' },
    ]);

    const tables = (
      db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC`)
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(tables).toContain('news_sources');
    expect(tables).toContain('news_items');
    expect(tables).toContain('news_clusters');

    const jobCols = (
      db.prepare('PRAGMA table_info(analysis_jobs)').all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(jobCols).toContain('priority');

    // Re-running migrations stays idempotent
    runMigrations(db);
    db.close();

    // Simulate upgrading an existing v3 DB where priority already existed or didn't exist
    const legacy = new Database(':memory:');
    legacy.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
      CREATE TABLE analysis_jobs (id TEXT PRIMARY KEY, repo_id TEXT NOT NULL, engine TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 2, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO schema_migrations (version, name, applied_at) VALUES
        (1, '001_initial_schema', '2026-01-01T00:00:00Z'),
        (2, '002_directory_and_settings', '2026-01-01T00:00:00Z'),
        (3, '003_directory_preview_images', '2026-01-01T00:00:00Z');
    `);
    runMigrations(legacy);
    const legacyVersions = (
      legacy.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all() as Array<{
        version: number;
      }>
    ).map((r) => r.version);
    expect(legacyVersions).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
    legacy.close();
  });

  it('seeds default news sources idempotently via seedDatabaseIfEmpty and seedDefaultNewsSources', () => {
    const db = openDatabase(':memory:');
    seedDatabaseIfEmpty(db);

    const firstCount = (
      db.prepare('SELECT COUNT(*) AS cnt FROM news_sources').get() as { cnt: number }
    ).cnt;
    expect(firstCount).toBe(DEFAULT_NEWS_SOURCES.length);
    expect(firstCount).toBeGreaterThanOrEqual(25);

    // Calling again should insert 0 new rows
    expect(seedDefaultNewsSources(db)).toBe(0);
    seedDatabaseIfEmpty(db);
    const secondCount = (
      db.prepare('SELECT COUNT(*) AS cnt FROM news_sources').get() as { cnt: number }
    ).cnt;
    expect(secondCount).toBe(firstCount);

    const vnCount = (
      db.prepare(`SELECT COUNT(*) AS cnt FROM news_sources WHERE region = 'vn'`).get() as {
        cnt: number;
      }
    ).cnt;
    expect(vnCount).toBe(8);
    db.close();
  });
});

describe('Chặng 5A-lite Bước 1: Priority FIFO Queue (P1 > P2 > P3)', () => {
  it('executes P1 before P2 before P3 while keeping FIFO within same priority', async () => {
    const db = openDatabase(':memory:');
    const cfg = makeTestConfig();
    insertDummyRepo(db, 'repo-0', 'demo/blocker');
    insertDummyRepo(db, 'repo-p3', 'demo/news-p3');
    insertDummyRepo(db, 'repo-p2a', 'demo/cron-p2a');
    insertDummyRepo(db, 'repo-p2b', 'demo/cron-p2b');
    insertDummyRepo(db, 'repo-p1', 'demo/manual-p1');

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const order: string[] = [];
    setQueueExecutorForTest(db, async (database, _effective, job) => {
      order.push(`${job.repo_id}:P${job.priority}`);
      database
        .prepare(`UPDATE analysis_jobs SET status = 'running', updated_at = ? WHERE id = ?`)
        .run(new Date().toISOString(), job.id);
      if (job.repo_id === 'repo-0') {
        await firstGate;
      } else {
        await new Promise((r) => setTimeout(r, 10));
      }
      database
        .prepare(`UPDATE analysis_jobs SET status = 'done', updated_at = ? WHERE id = ?`)
        .run(new Date().toISOString(), job.id);
    });

    // repo-0 starts immediately and blocks while we queue P3, P2a, P2b, P1
    enqueueAnalysisJob(db, cfg, 'repo-0', { priority: 1 });
    await new Promise((r) => setTimeout(r, 10));

    enqueueAnalysisJob(db, cfg, 'repo-p3', { priority: 3 });
    enqueueAnalysisJob(db, cfg, 'repo-p2a', { priority: 2 });
    enqueueAnalysisJob(db, cfg, 'repo-p2b', { priority: 2 });
    const p1Res = enqueueAnalysisJob(db, cfg, 'repo-p1', { priority: 1 });
    expect(p1Res.position).toBe(2); // right behind running repo-0

    // Snapshot should also reflect priority order
    const snap = getActiveQueueSnapshot(db);
    expect(snap.queued_jobs.map((j) => j.repo_id)).toEqual([
      'repo-p1',
      'repo-p2a',
      'repo-p2b',
      'repo-p3',
    ]);

    releaseFirst();
    for (let i = 0; i < 60; i += 1) {
      if (getActiveQueueSnapshot(db).active_count === 0) break;
      await new Promise((r) => setTimeout(r, 15));
    }

    expect(order).toEqual([
      'repo-0:P1',
      'repo-p1:P1',
      'repo-p2a:P2',
      'repo-p2b:P2',
      'repo-p3:P3',
    ]);
    db.close();
  });

  it('upgrades queued job priority when re-enqueued with higher priority (P3 -> P1)', () => {
    const db = openDatabase(':memory:');
    const cfg = makeTestConfig();
    insertDummyRepo(db, 'repo-up', 'demo/upgrade-prio');
    setQueueExecutorForTest(db, async () => {
      await new Promise((r) => setTimeout(r, 100));
    });

    const first = enqueueAnalysisJob(db, cfg, 'repo-up', { priority: 3 });
    expect(first.job.priority).toBe(3);

    const upgraded = enqueueAnalysisJob(db, cfg, 'repo-up', { priority: 1 });
    expect(upgraded.already_queued).toBe(true);
    expect(upgraded.job.id).toBe(first.job.id);
    expect(upgraded.job.priority).toBe(1);
    db.close();
  });
});

describe('Chặng 5A-lite Bước 1: SSRF Safe Fetcher', () => {
  it('blocks private/loopback/metadata/non-http URLs and allows public URLs', () => {
    const blockedUrls: Array<[string, SafeFetchError['code']]> = [
      ['http://127.0.0.1/', 'BLOCKED_PRIVATE_HOST'],
      ['http://127.0.0.1:8088/api/health', 'BLOCKED_PRIVATE_HOST'],
      ['http://localhost:3000/feed', 'BLOCKED_PRIVATE_HOST'],
      ['http://sub.localhost/rss', 'BLOCKED_PRIVATE_HOST'],
      ['http://nas.local/rss', 'BLOCKED_PRIVATE_HOST'],
      ['http://metadata.google.internal/computeMetadata/v1/', 'BLOCKED_PRIVATE_HOST'],
      ['http://10.0.0.1/internal', 'BLOCKED_PRIVATE_HOST'],
      ['http://172.16.5.4/admin', 'BLOCKED_PRIVATE_HOST'],
      ['http://172.31.255.254/', 'BLOCKED_PRIVATE_HOST'],
      ['http://192.168.1.1/', 'BLOCKED_PRIVATE_HOST'],
      ['http://169.254.169.254/latest/meta-data/', 'BLOCKED_PRIVATE_HOST'],
      ['http://100.64.0.1/', 'BLOCKED_PRIVATE_HOST'],
      ['http://0.0.0.0/', 'BLOCKED_PRIVATE_HOST'],
      ['http://[::1]/', 'BLOCKED_PRIVATE_HOST'],
      ['http://[::ffff:127.0.0.1]/', 'BLOCKED_PRIVATE_HOST'],
      ['http://[::ffff:7f00:1]/', 'BLOCKED_PRIVATE_HOST'],
      ['http://[fc00::1]/', 'BLOCKED_PRIVATE_HOST'],
      ['http://[fe80::1]/', 'BLOCKED_PRIVATE_HOST'],
      ['http://2130706433/', 'BLOCKED_PRIVATE_HOST'],
      ['http://0x7f000001/', 'BLOCKED_PRIVATE_HOST'],
      ['http://0177.0.0.1/', 'BLOCKED_PRIVATE_HOST'],
      ['file:///etc/passwd', 'BLOCKED_PROTOCOL'],
      ['ftp://example.com/file', 'BLOCKED_PROTOCOL'],
      ['not-a-url', 'INVALID_URL'],
    ];

    for (const [badUrl, expectedCode] of blockedUrls) {
      let caught: unknown;
      try {
        assertPublicHttpUrl(badUrl);
      } catch (err) {
        caught = err;
      }
      expect(caught, `Expected ${badUrl} to throw`).toBeInstanceOf(SafeFetchError);
      expect((caught as SafeFetchError).code, `URL: ${badUrl}`).toBe(expectedCode);
    }

    expect(assertPublicHttpUrl('https://openai.com/news/rss.xml').hostname).toBe('openai.com');
    expect(assertPublicHttpUrl('http://172.32.0.1/feed').hostname).toBe('172.32.0.1');
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
    expect(isPrivateOrReservedIp('::ffff:192.168.1.10')).toBe(true);
  });

  it('re-validates redirects and blocks redirect-to-localhost SSRF', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'http://127.0.0.1:8080/internal' },
      });

    await expect(
      safeFetchText('https://example.com/feed.xml', {
        fetchImpl: mockFetch,
        dnsLookup: async () => ['93.184.216.34'],
      }),
    ).rejects.toMatchObject({ code: 'BLOCKED_PRIVATE_HOST' });
  });

  it('blocks DNS resolving to private IPs', async () => {
    const mockFetch: typeof fetch = async () => new Response('ok', { status: 200 });

    await expect(
      safeFetchText('https://rebind.example.com/feed.xml', {
        fetchImpl: mockFetch,
        dnsLookup: async () => ['10.0.0.42'],
      }),
    ).rejects.toMatchObject({ code: 'BLOCKED_PRIVATE_HOST' });
  });

  it('enforces 2MB streaming byte limit even without Content-Length', async () => {
    const overLimit = 2 * 1024 * 1024 + 64;
    const chunkA = new Uint8Array(1024 * 1024).fill(65);
    const chunkB = new Uint8Array(1024 * 1024 + 64).fill(66);

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunkA);
        controller.enqueue(chunkB);
        controller.close();
      },
    });

    const mockFetch: typeof fetch = async () => new Response(stream, { status: 200 });

    await expect(
      safeFetchText('https://example.com/huge.xml', {
        fetchImpl: mockFetch,
        dnsLookup: async () => ['93.184.216.34'],
      }),
    ).rejects.toMatchObject({ code: 'RESPONSE_TOO_LARGE' });

    expect(overLimit).toBeGreaterThan(2 * 1024 * 1024);
  });

  it('enforces timeout cleanly', async () => {
    const slowFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });

    await expect(
      safeFetchText('https://example.com/slow.xml', {
        timeoutMs: 25,
        fetchImpl: slowFetch,
        dnsLookup: async () => ['93.184.216.34'],
      }),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
});

describe('Chặng 5A-lite Bước 1: URL Canonicalization & Tier-1 Fetchers', () => {
  it('canonicalizes URLs by stripping utm_*, fbclid, ref, hash, and trailing slashes', () => {
    expect(
      canonicalizeNewsUrl(
        'https://openai.com/index/new-model/?utm_source=hn&utm_medium=social&fbclid=abc123&ref=feed#top',
      ),
    ).toBe('https://openai.com/index/new-model');

    expect(
      canonicalizeNewsUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&utm_source=share&si=xyz'),
    ).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('parses RSS 2.0 with CDATA, entities, and enclosure thumbnail', () => {
    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0">
        <channel>
          <title>OpenAI News</title>
          <item>
            <title><![CDATA[GPT-5 & Reasoning Updates &#39;2026&#39;]]></title>
            <link>https://openai.com/index/gpt-5/?utm_source=rss</link>
            <guid>openai-gpt-5</guid>
            <pubDate>Tue, 22 Dec 2026 08:00:00 GMT</pubDate>
            <description><![CDATA[<p>Faster <strong>coding</strong> agents &amp; lower latency.</p>]]></description>
            <enclosure url="https://openai.com/img/gpt5.jpg" type="image/jpeg" />
          </item>
        </channel>
      </rss>`;

    const items = parseFeedXml(rssXml, {
      id: 'src-openai-news',
      kind: 'rss',
      region: 'intl',
      url: 'https://openai.com/news/rss.xml',
    });

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      source_id: 'src-openai-news',
      external_id: 'openai-gpt-5',
      canonical_url: 'https://openai.com/index/gpt-5',
      title: "GPT-5 & Reasoning Updates '2026'",
      summary_raw: 'Faster coding agents & lower latency.',
      media_type: 'article',
      thumbnail_url: 'https://openai.com/img/gpt5.jpg',
      embed_url: null,
      region: 'intl',
    });
    expect(items[0].published_at).toBe('2026-12-22T08:00:00.000Z');
  });

  it('parses Atom and Reddit .rss feeds cleanly', () => {
    const redditAtom = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>r/LocalLLaMA</title>
        <entry>
          <id>t3_abc123</id>
          <title>Benchmarking local quantization engines</title>
          <link rel="alternate" href="https://www.reddit.com/r/LocalLLaMA/comments/abc123/bench/?ref=share" />
          <updated>2026-12-23T10:30:00Z</updated>
          <content type="html">&lt;img src="https://preview.redd.it/bench.png" /&gt;&lt;p&gt;Great throughput gains.&lt;/p&gt;</content>
        </entry>
      </feed>`;

    const items = parseFeedXml(redditAtom, {
      id: 'src-reddit-localllama',
      kind: 'reddit',
      region: 'intl',
      url: 'https://www.reddit.com/r/LocalLLaMA/.rss',
    });

    expect(items).toHaveLength(1);
    expect(items[0].canonical_url).toBe(
      'https://www.reddit.com/r/LocalLLaMA/comments/abc123/bench',
    );
    expect(items[0].thumbnail_url).toBe('https://preview.redd.it/bench.png');
    expect(items[0].summary_raw).toContain('Great throughput gains.');
  });

  it('parses YouTube Atom feeds as metadata-only video items with youtube-nocookie embed', async () => {
    const ytAtom = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <id>yt:video:abc123XYZ99</id>
          <yt:videoId>abc123XYZ99</yt:videoId>
          <title>Inside Modern Transformer Inference</title>
          <link rel="alternate" href="https://www.youtube.com/watch?v=abc123XYZ99" />
          <published>2026-12-21T15:00:00+00:00</published>
        </entry>
      </feed>`;

    const source: NewsSourceRecord = {
      id: 'src-yt-andrej-karpathy',
      name: 'YouTube · Andrej Karpathy',
      kind: 'youtube',
      url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCXUPKJO5MZQN11PqgIvyuvQ',
      channel_id: 'UCXUPKJO5MZQN11PqgIvyuvQ',
      weight: 1.4,
      enabled: 1,
      region: 'intl',
      last_fetched_at: null,
      last_error: null,
      created_at: '2026-12-24T00:00:00Z',
    };

    const items = await fetchNewsSource(source, {
      fetchImpl: async () => new Response(ytAtom, { status: 200 }),
      dnsLookup: async () => ['142.250.190.46'],
    });

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      media_type: 'video',
      thumbnail_url: 'https://i.ytimg.com/vi/abc123XYZ99/hqdefault.jpg',
      embed_url: 'https://www.youtube-nocookie.com/embed/abc123XYZ99',
      canonical_url: 'https://www.youtube.com/watch?v=abc123XYZ99',
    });
  });

  it('fetches and filters AI-related Hacker News stories via dispatcher', async () => {
    expect(isAiRelatedHnTitle('New MCP server for Claude Code')).toBe(true);
    expect(isAiRelatedHnTitle('Air traffic radar upgrade')).toBe(false);
    expect(isAiRelatedHnTitle('Mail server benchmark')).toBe(false);

    const source: NewsSourceRecord = {
      id: 'src-hacker-news',
      name: 'Hacker News (AI)',
      kind: 'hn',
      url: 'https://hacker-news.firebaseio.com/v0/topstories.json',
      channel_id: null,
      weight: 1.3,
      enabled: 1,
      region: 'intl',
      last_fetched_at: null,
      last_error: null,
      created_at: '2026-12-24T00:00:00Z',
    };

    const stories: Record<number, unknown> = {
      101: {
        id: 101,
        type: 'story',
        title: 'PostgreSQL 18 release candidate',
        url: 'https://postgresql.org/18',
        score: 400,
        descendants: 120,
        time: 1766500000,
      },
      102: {
        id: 102,
        type: 'story',
        title: 'Fast local LLM inference with Qwen and vLLM',
        url: 'https://example.com/llm-vllm?utm_source=hn',
        score: 250,
        descendants: 80,
        time: 1766501000,
      },
      103: {
        id: 103,
        type: 'story',
        title: 'Show HN: Open-source MCP server for local coding agents',
        score: 90,
        descendants: 25,
        time: 1766502000,
      },
    };

    const mockFetch: typeof fetch = async (input) => {
      const u = String(input);
      if (u.endsWith('topstories.json')) return new Response(JSON.stringify([101, 102]), { status: 200 });
      if (u.endsWith('beststories.json')) return new Response(JSON.stringify([103]), { status: 200 });
      const m = /\/item\/(\d+)\.json$/.exec(u);
      if (m && stories[Number(m[1])]) {
        return new Response(JSON.stringify(stories[Number(m[1])]), { status: 200 });
      }
      return new Response('null', { status: 200 });
    };

    const items = await fetchNewsSource(source, {
      fetchImpl: mockFetch,
      dnsLookup: async () => ['151.101.1.1'],
    });

    expect(items).toHaveLength(2);
    expect(items[0].external_id).toBe('102');
    expect(items[0].engagement_score).toBe(330);
    expect(items[0].canonical_url).toBe('https://example.com/llm-vllm');
    expect(items[1].external_id).toBe('103');
    expect(items[1].url).toBe('https://news.ycombinator.com/item?id=103');
    expect(items[1].engagement_score).toBe(115);

    // Direct fetchHnNews sanity check
    const direct = await fetchHnNews(
      source,
      async (u) => (await (await mockFetch(u)).text()),
    );
    expect(direct).toHaveLength(2);
  });
});
