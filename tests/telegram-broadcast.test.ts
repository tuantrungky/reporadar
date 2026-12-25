import { describe, expect, it } from 'vitest';
import { openDatabase } from '../apps/api/src/db.js';
import type { AppConfig } from '../apps/api/src/config.js';
import {
  getPublicSettings,
  maybeSendTelegramBroadcast,
  testSettingConnection,
  updateSettings,
} from '../apps/api/src/settings.js';
import type { PublicDigestRepoCard, PublicDigestSnapshot } from '../worker/publish/schema.js';
import {
  derivePublicBaseUrl,
  escapeTelegramHtml,
  formatMorningTelegramHtml,
  formatTestTelegramHtml,
  sendTelegramBroadcast,
} from '../worker/telegram-broadcast.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    webBindIp: '0.0.0.0',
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
    strataModel: 'local-llm-model',
    strataMaxConcurrency: 1,
    strataMaxTokens: 16384,
    strataConnectTimeoutMs: 3000,
    strataReadTimeoutMs: 240000,
    enableAiFactcheck: false,
    bridgeMode: 'mock',
    agentBridgeUrl: 'http://127.0.0.1:8991',
    agentBridgeToken: '',
    enableHermesNotify: false,
    webhookUrl: '',
    vercelPublishUrl: '',
    vercelPublishToken: '',
    vercelAutoPublish: false,
    telegramBotToken: '',
    telegramChannelId: '',
    telegramBroadcastEnabled: false,
    ...overrides,
  };
}

function makeCard(overrides: Partial<PublicDigestRepoCard> = {}): PublicDigestRepoCard {
  return {
    full_name: 'owner/repo',
    owner: 'owner',
    name: 'repo',
    github_url: 'https://github.com/owner/repo',
    description: 'A useful repository.',
    artifact_type: 'library',
    layer: 'infra',
    category: 'tools',
    rank: 1,
    stars: 1000,
    stars_1d: 10,
    stars_7d: 50,
    forks: 20,
    release_status: null,
    latest_release_tag: null,
    user_status: null,
    has_analysis: false,
    fit_score: null,
    tldr: null,
    compatibility_tags: [],
    risk_flags: [],
    engine: null,
    analyzed_date: null,
    created_at: null,
    preview_image_url: 'https://example.com/img.png',
    is_hero_image: false,
    owner_avatar_url: 'https://example.com/avatar.png',
    novelty: 'new',
    streak_days: 1,
    ...overrides,
  };
}

function makeSnapshot(
  editionDate: string,
  groups: {
    watchlist?: PublicDigestRepoCard[];
    top10?: PublicDigestRepoCard[];
    featured?: PublicDigestRepoCard[];
  } = {},
): PublicDigestSnapshot {
  return {
    schema_version: 1,
    edition_date: editionDate,
    published_at: new Date().toISOString(),
    schedule_times: ['05:30'],
    source_summary: 'GoodAIList',
    stats: {
      watchlist_count: groups.watchlist?.length ?? 0,
      top10_analyzed_count: groups.top10?.length ?? 0,
      fit_high_count: 0,
      new_count: 0,
      carried_over_count: 0,
    },
    facets: { artifact_types: [], layers: [] },
    watchlist_items: groups.watchlist ?? [],
    top10_goodailist: groups.top10 ?? [],
    featured_analyzed: groups.featured ?? [],
  };
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let idx = haystack.indexOf(needle);
  while (idx !== -1) {
    count += 1;
    idx = haystack.indexOf(needle, idx + needle.length);
  }
  return count;
}

interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

function createFetchMock(
  handler: (url: string, init: RequestInit | undefined) => unknown | Promise<unknown>,
): { fetchImpl: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (url: unknown, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init });
    return (await handler(u, init)) as Response;
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function telegramOkResponse(messageId: number) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ ok: true, result: { message_id: messageId } }),
  };
}

describe('escapeTelegramHtml', () => {
  it('escapes &, < and > accurately', () => {
    expect(escapeTelegramHtml('a & b')).toBe('a &amp; b');
    expect(escapeTelegramHtml('<script>')).toBe('&lt;script&gt;');
    expect(escapeTelegramHtml('1 < 2 && 3 > 2')).toBe('1 &lt; 2 &amp;&amp; 3 &gt; 2');
  });
});

describe('derivePublicBaseUrl', () => {
  it('extracts clean origin from a /api/publish URL', () => {
    expect(derivePublicBaseUrl('https://example.vercel.app/api/publish')).toBe(
      'https://example.vercel.app',
    );
  });

  it('strips trailing slashes', () => {
    expect(derivePublicBaseUrl('https://example.vercel.app/')).toBe('https://example.vercel.app');
    expect(derivePublicBaseUrl('https://example.vercel.app///')).toBe('https://example.vercel.app');
  });

  it('returns null for empty, invalid, or non-http URLs', () => {
    expect(derivePublicBaseUrl('')).toBeNull();
    expect(derivePublicBaseUrl(null)).toBeNull();
    expect(derivePublicBaseUrl(undefined)).toBeNull();
    expect(derivePublicBaseUrl('not-a-url')).toBeNull();
    expect(derivePublicBaseUrl('ftp://example.com/path')).toBeNull();
  });
});

describe('formatMorningTelegramHtml', () => {
  it('picks 3 to 5 deduplicated stories', () => {
    const cards = Array.from({ length: 6 }, (_, i) =>
      makeCard({
        full_name: `org/repo${i}`,
        owner: 'org',
        name: `repo${i}`,
        novelty: 'new',
        has_analysis: true,
        fit_score: 50 + i,
        rank: i + 1,
      }),
    );
    const snapshot = makeSnapshot('2026-01-01', { watchlist: cards });
    const html = formatMorningTelegramHtml(snapshot, 'https://example.vercel.app');
    const bullets = countOccurrences(html, 'Đọc bài');
    expect(bullets).toBeGreaterThanOrEqual(3);
    expect(bullets).toBeLessThanOrEqual(5);
  });

  it('prefers entries with .article when deduplicating the same repo', () => {
    const watchlistDup = makeCard({
      full_name: 'dup/repo',
      owner: 'dup',
      name: 'repo',
      tldr: 'watchlist-tldr',
      novelty: 'carried_over',
    });
    const featuredDup = makeCard({
      full_name: 'dup/repo',
      owner: 'dup',
      name: 'repo',
      novelty: 'new',
      article: {
        markdown_vi: 'x',
        editorial_v2: { tieu_de: 'featured-title' } as never,
      },
    });
    const snapshot = makeSnapshot('2026-01-01', {
      watchlist: [watchlistDup],
      featured: [featuredDup],
    });
    const html = formatMorningTelegramHtml(snapshot, 'https://example.vercel.app');
    expect(html).toContain('featured-title');
    expect(html).not.toContain('watchlist-tldr');
  });

  it('uses editorial_v2.tieu_de when present, falling back to full_name', () => {
    const withEditorial = makeCard({
      full_name: 'a/with',
      owner: 'a',
      name: 'with',
      article: {
        markdown_vi: 'x',
        editorial_v2: { tieu_de: 'Editorial Title' } as never,
      },
    });
    const withoutEditorial = makeCard({
      full_name: 'b/without',
      owner: 'b',
      name: 'without',
    });
    const snapshot = makeSnapshot('2026-01-01', {
      watchlist: [withEditorial, withoutEditorial],
    });
    const html = formatMorningTelegramHtml(snapshot, 'https://example.vercel.app');
    expect(html).toContain('Editorial Title');
    expect(html).toContain('b/without');
  });

  it('escapes HTML characters in titles and descriptions', () => {
    const card = makeCard({
      full_name: 'evil/<script>',
      owner: 'evil',
      name: '<script>',
      description: 'danger <b>bold</b> & more',
    });
    const snapshot = makeSnapshot('2026-01-01', { watchlist: [card] });
    const html = formatMorningTelegramHtml(snapshot, 'https://example.vercel.app');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;b&gt;');
    expect(html).not.toContain('<script>');
  });

  it('generates /r/<owner>/<repo>?date=<edition_date> links when publicBaseUrl provided', () => {
    const card = makeCard({ full_name: 'acme/tool', owner: 'acme', name: 'tool' });
    const snapshot = makeSnapshot('2026-02-03', { watchlist: [card] });
    const html = formatMorningTelegramHtml(snapshot, 'https://example.vercel.app');
    expect(html).toContain('/r/acme/tool?date=2026-02-03');
  });

  it('falls back to github_url when publicBaseUrl is null', () => {
    const card = makeCard({
      full_name: 'acme/tool',
      owner: 'acme',
      name: 'tool',
      github_url: 'https://github.com/acme/tool',
    });
    const snapshot = makeSnapshot('2026-02-03', { watchlist: [card] });
    const html = formatMorningTelegramHtml(snapshot, null);
    expect(html).toContain('https://github.com/acme/tool');
    expect(html).not.toContain('/r/acme/tool');
  });

  it('respects the < 4096 character cap with long content and no broken tags', () => {
    const longText = 'x'.repeat(600);
    const cards = Array.from({ length: 5 }, (_, i) =>
      makeCard({
        full_name: `org/verylongrepo${i}`,
        owner: 'org',
        name: `verylongrepo${i}`,
        description: `${longText} <b>unclosed`,
        tldr: longText,
        novelty: 'new',
        has_analysis: true,
        fit_score: 90,
        rank: i + 1,
      }),
    );
    const snapshot = makeSnapshot('2026-01-01', { watchlist: cards });
    const html = formatMorningTelegramHtml(snapshot, 'https://example.vercel.app');
    expect(html.length).toBeLessThan(4096);
    expect(countOccurrences(html, '<b>')).toBe(countOccurrences(html, '</b>'));
  });
});

describe('formatTestTelegramHtml', () => {
  it('includes the public base url when provided', () => {
    const html = formatTestTelegramHtml('https://example.vercel.app');
    expect(html).toContain('https://example.vercel.app');
  });
});

describe('sendTelegramBroadcast', () => {
  it('posts the expected JSON payload and returns ok result', async () => {
    const { fetchImpl, calls } = createFetchMock(() => telegramOkResponse(42));
    const res = await sendTelegramBroadcast({
      botToken: 'tok123',
      channelId: '@chan',
      html: '<b>hi</b>',
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    expect(res.messageId).toBe(42);
    expect(typeof res.latencyMs).toBe('number');
    expect(calls.length).toBe(1);
    expect(calls[0]!.url).toContain('https://api.telegram.org/bottok123/sendMessage');
    const body = JSON.parse(String(calls[0]!.init?.body));
    expect(body.chat_id).toBe('@chan');
    expect(body.text).toBe('<b>hi</b>');
    expect(body.parse_mode).toBe('HTML');
    expect(body.disable_web_page_preview).toBe(false);
  });

  it('scrubs botToken and raw Bot API URL when fetch throws', async () => {
    const token = 'secret-token-abcdef123456';
    const { fetchImpl } = createFetchMock(() => {
      throw new Error(`request failed for https://api.telegram.org/bot${token}/sendMessage`);
    });
    const res = await sendTelegramBroadcast({
      botToken: token,
      channelId: '@chan',
      html: 'hi',
      fetchImpl,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toBeDefined();
    expect(res.error).not.toContain(token);
    expect(res.error).not.toContain('api.telegram.org');
  });

  it('scrubs token when Telegram returns an error body containing the token', async () => {
    const token = 'secret-token-abcdef123456';
    const { fetchImpl } = createFetchMock(() => ({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ ok: false, description: `unauthorized for ${token}` }),
    }));
    const res = await sendTelegramBroadcast({
      botToken: token,
      channelId: '@chan',
      html: 'hi',
      fetchImpl,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toBeDefined();
    expect(res.error).not.toContain(token);
  });
});

describe('getPublicSettings', () => {
  it('masks TELEGRAM_BOT_TOKEN from env and never leaks the raw token', () => {
    const db = openDatabase(':memory:');
    const config = makeConfig({ telegramBotToken: 'env-token-1234567890' });
    const settings = getPublicSettings(db, config);
    expect(settings.secrets.TELEGRAM_BOT_TOKEN.isSet).toBe(true);
    expect(settings.secrets.TELEGRAM_BOT_TOKEN.masked).toBe('••••7890');
    expect(JSON.stringify(settings)).not.toContain('env-token-1234567890');
  });

  it('masks TELEGRAM_BOT_TOKEN after updateSettings', () => {
    const db = openDatabase(':memory:');
    const config = makeConfig();
    updateSettings(db, config, {
      TELEGRAM_BOT_TOKEN: { value: 'db-token-abcdefghij' },
      TELEGRAM_CHANNEL_ID: '@chan',
    });
    const settings = getPublicSettings(db, config);
    expect(settings.secrets.TELEGRAM_BOT_TOKEN.isSet).toBe(true);
    expect(settings.secrets.TELEGRAM_BOT_TOKEN.masked).toBe('••••ghij');
    expect(JSON.stringify(settings)).not.toContain('db-token-abcdefghij');
  });
});

describe('testSettingConnection (telegram)', () => {
  it('sends a test message successfully', async () => {
    const db = openDatabase(':memory:');
    const config = makeConfig({
      telegramBotToken: 'tok-1234567890',
      telegramChannelId: '@chan',
    });
    const { fetchImpl, calls } = createFetchMock(() => telegramOkResponse(7));
    const res = await testSettingConnection(db, config, 'telegram', fetchImpl);
    expect(res.ok).toBe(true);
    expect(calls.length).toBe(1);
    expect(calls[0]!.url).toContain('api.telegram.org');
  });

  it('never leaks the bot token even on fetch failure', async () => {
    const db = openDatabase(':memory:');
    const token = 'tok-secret-1234567890';
    const config = makeConfig({ telegramBotToken: token, telegramChannelId: '@chan' });
    const { fetchImpl } = createFetchMock(() => {
      throw new Error(`boom https://api.telegram.org/bot${token}/sendMessage`);
    });
    const res = await testSettingConnection(db, config, 'telegram', fetchImpl);
    expect(res.ok).toBe(false);
    expect(res.detail).not.toContain(token);
    expect(res.detail).not.toContain('api.telegram.org');
  });
});

describe('maybeSendTelegramBroadcast', () => {
  it('skips when telegramBroadcastEnabled is false', async () => {
    const db = openDatabase(':memory:');
    const config = makeConfig({
      telegramBotToken: 'tok',
      telegramChannelId: '@chan',
      telegramBroadcastEnabled: false,
    });
    const { fetchImpl, calls } = createFetchMock(() => telegramOkResponse(1));
    const res = await maybeSendTelegramBroadcast(
      db,
      config,
      makeSnapshot('2026-01-01', { watchlist: [makeCard()] }),
      { fetchImpl },
    );
    expect(res.attempted).toBe(false);
    expect(res.skippedReason).toBe('disabled_or_unconfigured');
    expect(calls.length).toBe(0);
  });

  it('skips when token or channelId missing', async () => {
    const db = openDatabase(':memory:');
    const config = makeConfig({
      telegramBotToken: '',
      telegramChannelId: '@chan',
      telegramBroadcastEnabled: true,
    });
    const { fetchImpl } = createFetchMock(() => telegramOkResponse(1));
    const res = await maybeSendTelegramBroadcast(
      db,
      config,
      makeSnapshot('2026-01-01', { watchlist: [makeCard()] }),
      { fetchImpl },
    );
    expect(res.attempted).toBe(false);
    expect(res.skippedReason).toBe('disabled_or_unconfigured');
  });

  it('sends once, writes TELEGRAM_LAST_BROADCAST_DATE, and deduplicates same edition_date', async () => {
    const db = openDatabase(':memory:');
    const config = makeConfig({
      telegramBotToken: 'tok',
      telegramChannelId: '@chan',
      telegramBroadcastEnabled: true,
    });
    const snapshot = makeSnapshot('2026-01-01', { watchlist: [makeCard()] });
    const { fetchImpl, calls } = createFetchMock(() => telegramOkResponse(11));

    const first = await maybeSendTelegramBroadcast(db, config, snapshot, { fetchImpl });
    expect(first.attempted).toBe(true);
    expect(first.ok).toBe(true);
    expect(calls.length).toBe(1);

    const row = db
      .prepare(`SELECT value FROM app_settings WHERE key = 'TELEGRAM_LAST_BROADCAST_DATE'`)
      .get() as { value: string } | undefined;
    expect(row?.value).toBe('2026-01-01');

    const second = await maybeSendTelegramBroadcast(db, config, snapshot, { fetchImpl });
    expect(second.attempted).toBe(false);
    expect(second.skippedReason).toBe('already_sent_today');
    expect(calls.length).toBe(1);
  });

  it('sends again when edition_date advances to the next day with new unseen repos', async () => {
    const db = openDatabase(':memory:');
    const config = makeConfig({
      telegramBotToken: 'tok',
      telegramChannelId: '@chan',
      telegramBroadcastEnabled: true,
    });
    const { fetchImpl, calls } = createFetchMock(() => telegramOkResponse(12));

    await maybeSendTelegramBroadcast(db, config, makeSnapshot('2026-01-01', { watchlist: [makeCard()] }), {
      fetchImpl,
    });
    const next = await maybeSendTelegramBroadcast(
      db,
      config,
      makeSnapshot('2026-01-02', { watchlist: [makeCard({ full_name: 'owner/repo-2', name: 'repo-2' })] }),
      { fetchImpl },
    );
    expect(next.attempted).toBe(true);
    expect(next.ok).toBe(true);
    expect(calls.length).toBe(2);
  });

  it('sends again when force is true even for the same edition_date', async () => {
    const db = openDatabase(':memory:');
    const config = makeConfig({
      telegramBotToken: 'tok',
      telegramChannelId: '@chan',
      telegramBroadcastEnabled: true,
    });
    const snapshot = makeSnapshot('2026-01-01', { watchlist: [makeCard()] });
    const { fetchImpl, calls } = createFetchMock(() => telegramOkResponse(13));

    await maybeSendTelegramBroadcast(db, config, snapshot, { fetchImpl });
    const forced = await maybeSendTelegramBroadcast(db, config, snapshot, { force: true, fetchImpl });
    expect(forced.attempted).toBe(true);
    expect(forced.ok).toBe(true);
    expect(calls.length).toBe(2);
  });

  it('does not throw when fetchImpl throws and scrubs the bot token', async () => {
    const db = openDatabase(':memory:');
    const token = 'tok-secret-1234567890';
    const config = makeConfig({
      telegramBotToken: token,
      telegramChannelId: '@chan',
      telegramBroadcastEnabled: true,
    });
    const { fetchImpl } = createFetchMock(() => {
      throw new Error(`network fail https://api.telegram.org/bot${token}/sendMessage`);
    });
    const res = await maybeSendTelegramBroadcast(
      db,
      config,
      makeSnapshot('2026-01-01', { watchlist: [makeCard()] }),
      { fetchImpl },
    );
    expect(res.attempted).toBe(true);
    expect(res.ok).toBe(false);
    expect(res.error).toBeDefined();
    expect(res.error).not.toContain(token);
    expect(res.error).not.toContain('api.telegram.org');
    db.close();
  });
});
