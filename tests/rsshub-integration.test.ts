import { describe, it, expect } from 'vitest';
import type Database from 'better-sqlite3';

import {
  buildRsshubFeedUrl,
  buildDirectRedditFallbackUrl,
  extractYoutubeChannelId,
  extractRedditSubreddit,
  fetchNewsSource,
  REDDIT_USER_AGENT,
} from '../worker/news/fetchers/index.js';
import {
  assertPublicHttpUrl,
  safeFetchText,
  SafeFetchError,
  type SafeFetchErrorCode,
} from '../worker/news/safe-fetch.js';
import type { NewsSourceRecord } from '../worker/news/types.js';
import { loadConfig, type AppConfig } from '../apps/api/src/config.js';
import {
  UpdateSettingsSchema,
  getEffectiveConfig,
  testSettingConnection,
} from '../apps/api/src/settings.js';

const RSSHUB_BASE = 'http://rsshub:1200';
const YT_CHANNEL = 'UCX1234567890abcdef';
const YT_FEED = `https://www.youtube.com/feeds/videos.xml?channel_id=${YT_CHANNEL}`;
const REDDIT_FEED = 'https://www.reddit.com/r/LocalLLaMA/.rss';
const REDDIT_FALLBACK = 'https://old.reddit.com/r/LocalLLaMA/hot.rss?limit=15';
const PUBLIC_DNS = async (): Promise<string[]> => ['93.184.216.34'];

const ATOM_XML = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>RSSHub feed</title>
  <entry>
    <id>urn:uuid:1</id>
    <title>RSSHUB YT ONE</title>
    <link href="https://www.youtube.com/watch?v=aaa111"/>
    <published>2026-01-02T03:04:05Z</published>
    <summary>RSSHUB YT ONE summary</summary>
  </entry>
  <entry>
    <id>urn:uuid:2</id>
    <title>RSSHUB YT TWO</title>
    <link href="https://www.youtube.com/watch?v=bbb222"/>
    <published>2026-01-03T03:04:05Z</published>
  </entry>
</feed>`;

const RSS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>RSSHub reddit</title>
  <item>
    <guid>https://www.reddit.com/comments/rsshub1</guid>
    <title>RSSHUB REDDIT ONE</title>
    <link>https://www.reddit.com/comments/rsshub1/</link>
    <pubDate>Fri, 02 Jan 2026 03:04:05 GMT</pubDate>
    <description>RSSHUB REDDIT ONE body</description>
  </item>
</channel></rss>`;

const DIRECT_RSS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Direct origin</title>
  <item>
    <guid>https://www.reddit.com/comments/direct1</guid>
    <title>DIRECT REDDIT ONE</title>
    <link>https://www.reddit.com/comments/direct1/</link>
    <pubDate>Fri, 02 Jan 2026 03:04:05 GMT</pubDate>
    <description>DIRECT REDDIT ONE body</description>
  </item>
</channel></rss>`;

interface CallRecord {
  url: string;
  userAgent: string | null;
}

function stubFetch(handler: (url: string) => Response): {
  fetchImpl: typeof fetch;
  calls: CallRecord[];
} {
  const calls: CallRecord[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : String((input as Request).url);
    const raw = init?.headers;
    let userAgent: string | null = null;
    if (raw instanceof Headers) userAgent = raw.get('user-agent');
    else if (raw && typeof raw === 'object') {
      userAgent =
        (raw as Record<string, string>)['User-Agent'] ??
        (raw as Record<string, string>)['user-agent'] ??
        null;
    }
    calls.push({ url, userAgent });
    return handler(url);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function makeSource(overrides: Record<string, unknown>): NewsSourceRecord {
  return {
    id: 'src-test',
    name: 'Test source',
    url: '',
    channel_id: null,
    enabled: true,
    ...overrides,
  } as unknown as NewsSourceRecord;
}

function stubDb(rows: Record<string, string> = {}): Database.Database {
  const entries = Object.entries(rows).map(([key, value]) => ({ key, value, is_secret: 0 }));
  return { prepare: () => ({ all: () => entries }) } as unknown as Database.Database;
}

function baseConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return { ...loadConfig(), rsshubBaseUrl: '', ...overrides };
}

function expectBlocked(url: string, code: SafeFetchErrorCode): void {
  let caught: unknown;
  try {
    assertPublicHttpUrl(url);
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(SafeFetchError);
  expect((caught as SafeFetchError).code).toBe(code);
}

describe('RSSHub URL builders', () => {
  it('maps a YouTube channel_id to the RSSHub youtube route', () => {
    const source = makeSource({ kind: 'youtube', channel_id: YT_CHANNEL, url: '' });
    expect(buildRsshubFeedUrl(source, RSSHUB_BASE)).toBe(
      `${RSSHUB_BASE}/youtube/channel/${YT_CHANNEL}`,
    );
  });

  it('extracts channel_id from a YouTube feed URL and trims the base', () => {
    const source = makeSource({ kind: 'youtube', channel_id: null, url: YT_FEED });
    expect(extractYoutubeChannelId(source)).toBe(YT_CHANNEL);
    expect(buildRsshubFeedUrl(source, `${RSSHUB_BASE}///`)).toBe(
      `${RSSHUB_BASE}/youtube/channel/${YT_CHANNEL}`,
    );
  });

  it.each([REDDIT_FEED, 'https://www.reddit.com/r/LocalLLaMA/hot'])(
    'maps %s to the RSSHub reddit hot route',
    (url) => {
      const source = makeSource({ kind: 'reddit', url });
      expect(extractRedditSubreddit(source)).toBe('LocalLLaMA');
      expect(buildRsshubFeedUrl(source, RSSHUB_BASE)).toBe(
        `${RSSHUB_BASE}/reddit/subreddit/LocalLLaMA/hot`,
      );
    },
  );

  it('returns null when RSSHub is not configured or malformed', () => {
    const yt = makeSource({ kind: 'youtube', channel_id: YT_CHANNEL, url: '' });
    const rd = makeSource({ kind: 'reddit', url: REDDIT_FEED });
    expect(buildRsshubFeedUrl(yt, '')).toBeNull();
    expect(buildRsshubFeedUrl(rd, undefined)).toBeNull();
    expect(buildRsshubFeedUrl(rd, 'ftp://rsshub:1200')).toBeNull();
    expect(buildRsshubFeedUrl(rd, 'http://user:pass@rsshub:1200')).toBeNull();
  });

  it('returns null for rss/hn kinds and unresolvable routes', () => {
    expect(
      buildRsshubFeedUrl(makeSource({ kind: 'rss', url: 'https://example.com/feed.xml' }), RSSHUB_BASE),
    ).toBeNull();
    expect(buildRsshubFeedUrl(makeSource({ kind: 'hn', url: '' }), RSSHUB_BASE)).toBeNull();
    expect(
      buildRsshubFeedUrl(makeSource({ kind: 'youtube', channel_id: null, url: '' }), RSSHUB_BASE),
    ).toBeNull();
  });

  it('rewrites reddit .rss URLs to the old.reddit hot feed', () => {
    expect(buildDirectRedditFallbackUrl(makeSource({ kind: 'reddit', url: REDDIT_FEED }))).toBe(
      REDDIT_FALLBACK,
    );
    expect(
      buildDirectRedditFallbackUrl(
        makeSource({ kind: 'youtube', channel_id: YT_CHANNEL, url: YT_FEED }),
      ),
    ).toBeNull();
  });
});

describe('fetchNewsSource RSSHub routing', () => {
  it('routes YouTube through RSSHub and parses the Atom feed', async () => {
    const source = makeSource({ kind: 'youtube', channel_id: YT_CHANNEL, url: YT_FEED });
    const { fetchImpl, calls } = stubFetch((url) =>
      url === `${RSSHUB_BASE}/youtube/channel/${YT_CHANNEL}`
        ? new Response(ATOM_XML, { headers: { 'content-type': 'application/atom+xml' } })
        : new Response('not found', { status: 404 }),
    );

    const items = await fetchNewsSource(source, { rsshubBaseUrl: RSSHUB_BASE, fetchImpl });

    expect(items).toHaveLength(2);
    expect(JSON.stringify(items)).toContain('RSSHUB YT ONE');
    expect(calls.map((c) => c.url)).toEqual([`${RSSHUB_BASE}/youtube/channel/${YT_CHANNEL}`]);
  });

  it('routes Reddit through RSSHub when configured', async () => {
    const source = makeSource({ kind: 'reddit', url: REDDIT_FEED });
    const { fetchImpl, calls } = stubFetch((url) =>
      url === `${RSSHUB_BASE}/reddit/subreddit/LocalLLaMA/hot`
        ? new Response(RSS_XML, { headers: { 'content-type': 'application/rss+xml' } })
        : new Response('not found', { status: 404 }),
    );

    const items = await fetchNewsSource(source, { rsshubBaseUrl: RSSHUB_BASE, fetchImpl });

    expect(items).toHaveLength(1);
    expect(JSON.stringify(items)).toContain('RSSHUB REDDIT ONE');
    expect(calls.map((c) => c.url)).toEqual([`${RSSHUB_BASE}/reddit/subreddit/LocalLLaMA/hot`]);
  });

  it('falls back to the direct YouTube feed when RSSHub returns HTTP 500', async () => {
    const source = makeSource({ kind: 'youtube', channel_id: YT_CHANNEL, url: YT_FEED });
    const { fetchImpl, calls } = stubFetch((url) =>
      url.startsWith(`${RSSHUB_BASE}/`)
        ? new Response('boom', { status: 500 })
        : new Response(ATOM_XML, { headers: { 'content-type': 'application/atom+xml' } }),
    );

    const items = await fetchNewsSource(source, {
      rsshubBaseUrl: RSSHUB_BASE,
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
    });

    expect(items).toHaveLength(2);
    expect(calls.map((c) => c.url)).toEqual([`${RSSHUB_BASE}/youtube/channel/${YT_CHANNEL}`, YT_FEED]);
  });

  it('falls back to old.reddit.com with the aggregator User-Agent when RSSHub fails', async () => {
    const source = makeSource({ kind: 'reddit', url: REDDIT_FEED });
    const { fetchImpl, calls } = stubFetch((url) =>
      url.startsWith(`${RSSHUB_BASE}/`)
        ? new Response('   ', { status: 200 })
        : new Response(DIRECT_RSS_XML, { headers: { 'content-type': 'application/rss+xml' } }),
    );

    const items = await fetchNewsSource(source, {
      rsshubBaseUrl: RSSHUB_BASE,
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
    });

    expect(items).toHaveLength(1);
    expect(JSON.stringify(items)).toContain('DIRECT REDDIT ONE');
    expect(calls.map((c) => c.url)).toEqual([
      `${RSSHUB_BASE}/reddit/subreddit/LocalLLaMA/hot`,
      REDDIT_FALLBACK,
    ]);
    expect(calls[1]?.userAgent).toBe(REDDIT_USER_AGENT);
  });

  it('falls back when the RSSHub request throws a network error', async () => {
    const source = makeSource({ kind: 'youtube', channel_id: YT_CHANNEL, url: YT_FEED });
    const { fetchImpl, calls } = stubFetch((url) => {
      if (url.startsWith(`${RSSHUB_BASE}/`)) throw new Error('ECONNREFUSED');
      return new Response(ATOM_XML, { headers: { 'content-type': 'application/atom+xml' } });
    });

    const items = await fetchNewsSource(source, {
      rsshubBaseUrl: RSSHUB_BASE,
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
    });

    expect(items).toHaveLength(2);
    expect(calls).toHaveLength(2);
  });

  it('never follows a 302 returned by RSSHub and falls back instead', async () => {
    const source = makeSource({ kind: 'youtube', channel_id: YT_CHANNEL, url: YT_FEED });
    const { fetchImpl, calls } = stubFetch((url) => {
      if (url.startsWith(`${RSSHUB_BASE}/`)) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://example.com/redirect-target' },
        });
      }
      return new Response(ATOM_XML, { headers: { 'content-type': 'application/atom+xml' } });
    });

    const items = await fetchNewsSource(source, {
      rsshubBaseUrl: RSSHUB_BASE,
      fetchImpl,
      dnsLookup: PUBLIC_DNS,
    });

    expect(items).toHaveLength(2);
    expect(calls.map((c) => c.url)).toEqual([
      `${RSSHUB_BASE}/youtube/channel/${YT_CHANNEL}`,
      YT_FEED,
    ]);
    expect(calls.some((c) => c.url.includes('example.com'))).toBe(false);
  });
});

describe('SSRF protection for user-supplied URLs', () => {
  it.each([
    'http://rsshub:1200/youtube/channel/UCX1234567890abcdef',
    'http://redis:6379/',
    'http://ollama:11434/api/tags',
  ])('blocks the single-label Docker hostname %s', (url) => {
    expectBlocked(url, 'BLOCKED_PRIVATE_HOST');
  });

  it('still allows public http(s) origins', () => {
    expect(assertPublicHttpUrl(REDDIT_FALLBACK).hostname).toBe('old.reddit.com');
    expect(assertPublicHttpUrl('https://example.com/feed.xml').protocol).toBe('https:');
  });

  it('safeFetchText refuses the internal RSSHub host before any request', async () => {
    const { fetchImpl, calls } = stubFetch(() => new Response(ATOM_XML));
    await expect(
      safeFetchText(`${RSSHUB_BASE}/youtube/channel/${YT_CHANNEL}`, { fetchImpl }),
    ).rejects.toMatchObject({ code: 'BLOCKED_PRIVATE_HOST' });
    expect(calls).toHaveLength(0);
  });
});

describe('RSSHUB_BASE_URL settings', () => {
  it.each(['http://rsshub:1200', 'https://rsshub.example.com/rss', ''])(
    'accepts %j',
    (value) => {
      expect(UpdateSettingsSchema.safeParse({ RSSHUB_BASE_URL: value }).success).toBe(true);
    },
  );

  it.each(['ftp://rsshub:1200', 'http://user:pass@rsshub:1200', 'rsshub:1200'])(
    'rejects %j',
    (value) => {
      expect(UpdateSettingsSchema.safeParse({ RSSHUB_BASE_URL: value }).success).toBe(false);
    },
  );

  it('normalizes a stored value and strips trailing slashes', () => {
    const effective = getEffectiveConfig(stubDb({ RSSHUB_BASE_URL: `${RSSHUB_BASE}///` }), baseConfig());
    expect(effective.rsshubBaseUrl).toBe(RSSHUB_BASE);
  });

  it('reports ok:false without making any request when unconfigured', async () => {
    const { fetchImpl, calls } = stubFetch(() => new Response(ATOM_XML));
    const res = await testSettingConnection(stubDb(), baseConfig(), 'rsshub', fetchImpl);
    expect(res.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('reports ok:true when /healthz responds', async () => {
    const { fetchImpl, calls } = stubFetch((url) =>
      url.endsWith('/healthz') ? new Response('ok') : new Response('nope', { status: 404 }),
    );
    const res = await testSettingConnection(
      stubDb(),
      baseConfig({ rsshubBaseUrl: RSSHUB_BASE }),
      'rsshub',
      fetchImpl,
    );
    expect(res.ok).toBe(true);
    expect(calls.map((c) => c.url)).toEqual([`${RSSHUB_BASE}/healthz`]);
  });

  it('falls back to / when /healthz returns 404', async () => {
    const { fetchImpl, calls } = stubFetch((url) =>
      url.endsWith('/') ? new Response('rsshub') : new Response('nope', { status: 404 }),
    );
    const res = await testSettingConnection(
      stubDb(),
      baseConfig({ rsshubBaseUrl: `${RSSHUB_BASE}/` }),
      'rsshub',
      fetchImpl,
    );
    expect(res.ok).toBe(true);
    expect(calls.map((c) => c.url)).toEqual([`${RSSHUB_BASE}/healthz`, `${RSSHUB_BASE}/`]);
  });

  it('reports ok:false when RSSHub is unreachable', async () => {
    const { fetchImpl } = stubFetch(() => {
      throw new Error('ECONNREFUSED');
    });
    const res = await testSettingConnection(
      stubDb(),
      baseConfig({ rsshubBaseUrl: RSSHUB_BASE }),
      'rsshub',
      fetchImpl,
    );
    expect(res.ok).toBe(false);
    expect(res.message).toBe('Không kết nối được');
  });
});