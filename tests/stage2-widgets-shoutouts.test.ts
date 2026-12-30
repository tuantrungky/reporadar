import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import { UpdateSettingsSchema, updateSettings } from '../apps/api/src/settings.js';
import { handlePublishRequest } from '../apps/vercel-digest/api/publish.js';
import { handleShoutoutPost } from '../apps/vercel-digest/api/shoutout.js';
import { publishUiPolicyToVercel } from '../worker/publish/exporter.js';
import {
  fetchMarketSnapshot,
  OZ_PER_LUONG,
  parseGoldPriceOrgJson,
  parsePhuQuySilverHtml,
  parseSjcJson,
  parseSjcXml,
  parseVcbUsdXml,
} from '../worker/widgets/market.js';
import {
  describeWmoCodeVi,
  fetchWeatherSnapshot,
  isPublicIp,
} from '../worker/widgets/weather.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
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
    strataConnectTimeoutMs: 100,
    strataReadTimeoutMs: 500,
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

describe('Stage 2: Market Widgets Parsers & Conversion', () => {
  it('parses VCB USD XML accurately', () => {
    const xml = `
      <ExrateList>
        <DateTime>30/12/2026 10:04:00 AM</DateTime>
        <Exrate CurrencyCode="USD" CurrencyName="US DOLLAR" Buy="25,740.00" Transfer="25,770.00" Sell="26,150.00" />
      </ExrateList>
    `;
    const usd = parseVcbUsdXml(xml);
    expect(usd).toEqual({
      buy_cash: 25740,
      buy_transfer: 25770,
      sell: 26150,
      updated_at: '30/12/2026 10:04:00 AM',
      source: 'Vietcombank',
    });
  });

  it('parses SJC XML in both full VND and thousand-VND units', () => {
    const xmlFull = `
      <root>
        <ratelist unit="đ" updated="12/30/2026 10:45 AM">
          <city name="Hồ Chí Minh">
            <item type="Vàng SJC 1L, 10L, 1KG" buy="128,400,000" sell="132,400,000" />
            <item type="Vàng nhẫn SJC 99,99%" buy="127,200,000" sell="131,200,000" />
          </city>
        </ratelist>
      </root>
    `;
    expect(parseSjcXml(xmlFull)).toEqual({
      bar_buy: 128_400_000,
      bar_sell: 132_400_000,
      ring_buy: 127_200_000,
      ring_sell: 131_200_000,
      updated_at: '12/30/2026 10:45 AM',
      source: 'SJC',
    });

    const xmlK = `<ratelist updated="today"><item type="Vàng SJC 1L" buy="84,500" sell="86,500" /></ratelist>`;
    expect(parseSjcXml(xmlK)?.bar_buy).toBe(84_500_000);
    expect(parseSjcXml(xmlK)?.bar_sell).toBe(86_500_000);
  });

  it('parses SJC JSON, goldprice.org JSON, and Phu Quy silver HTML', () => {
    const sjc = parseSjcJson({
      latestDate: '30/12/2026',
      data: [{ TypeName: 'Vàng SJC 1L', BuyValue: 128400, SellValue: 132400 }],
    });
    expect(sjc?.bar_buy).toBe(128_400_000);
    expect(sjc?.bar_sell).toBe(132_400_000);

    const world = parseGoldPriceOrgJson({
      items: [{ xauPrice: 2800.5, xagPrice: 35.25, pcXau: 1.25, pcXag: -0.8 }],
    });
    expect(world).toEqual({
      xau_usd_oz: 2800.5,
      xau_change_pct: 1.25,
      xag_usd_oz: 35.25,
      xag_change_pct: -0.8,
    });

    const silverHtml = `<table><tr><td>Bạc miếng Phú Quý 999 1 lượng</td><td>1,497,000</td><td>1,543,000</td></tr></table>`;
    expect(parsePhuQuySilverHtml(silverHtml)).toEqual({
      buy: 1_497_000,
      sell: 1_543_000,
      unit: 'VNĐ/lượng',
      source: 'Phú Quý (giabac.vn)',
    });
  });

  it('computes world gold VND/lượng & survives partial upstream failures', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('vietcombank')) {
        return new Response(
          '<ExrateList><DateTime>now</DateTime><Exrate CurrencyCode="USD" Buy="25,000" Transfer="25,050" Sell="25,500" /></ExrateList>',
          { status: 200 },
        );
      }
      if (url.includes('sjc.com.vn/xml')) {
        return new Response(
          '<ratelist updated="now"><item type="Vàng SJC 1L" buy="120,000,000" sell="125,000,000" /></ratelist>',
          { status: 200 },
        );
      }
      if (url.includes('goldprice.org')) {
        return new Response(
          JSON.stringify({ items: [{ xauPrice: 2700, xagPrice: 32, pcXau: 0.5, pcXag: -0.2 }] }),
          { status: 200 },
        );
      }
      return new Response('down', { status: 500 });
    };

    const snap = await fetchMarketSnapshot(mockFetch);
    const expectedGoldVnd = Math.round(2700 * OZ_PER_LUONG * 25500);
    expect(snap.world_gold?.vnd_per_luong).toBe(expectedGoldVnd);
    expect(snap.world_gold?.spread_vs_sjc).toBe(125_000_000 - expectedGoldVnd);
    expect(snap.vn_silver).toBeNull();
  });
});

describe('Stage 2: Weather Helpers & Fetcher', () => {
  it('detects public IPs and maps WMO codes to Vietnamese', () => {
    expect(isPublicIp('127.0.0.1')).toBe(false);
    expect(isPublicIp('10.100.30.12')).toBe(false);
    expect(isPublicIp('192.168.1.5')).toBe(false);
    expect(isPublicIp('172.16.0.1')).toBe(false);
    expect(isPublicIp('::1')).toBe(false);
    expect(isPublicIp('14.232.100.5')).toBe(true);

    expect(describeWmoCodeVi(0, true)).toEqual({ condition_vi: 'Trời quang', icon: 'sun' });
    expect(describeWmoCodeVi(0, false)).toEqual({ condition_vi: 'Trời quang', icon: 'moon' });
    expect(describeWmoCodeVi(63, true)).toEqual({ condition_vi: 'Mưa', icon: 'rain' });
    expect(describeWmoCodeVi(95, true)).toEqual({ condition_vi: 'Giông bão', icon: 'storm' });
  });

  it('fetches Open-Meteo weather using IP fallback to default Hanoi', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('ipwho.is')) {
        return new Response(JSON.stringify({ success: false }), { status: 200 });
      }
      if (url.includes('open-meteo.com')) {
        return new Response(
          JSON.stringify({
            current: {
              temperature_2m: 24.5,
              apparent_temperature: 25.1,
              relative_humidity_2m: 72,
              weather_code: 2,
              wind_speed_10m: 11.4,
              is_day: 1,
            },
            daily: {
              temperature_2m_max: [28],
              temperature_2m_min: [20],
            },
          }),
          { status: 200 },
        );
      }
      return new Response('unexpected', { status: 404 });
    };

    const w = await fetchWeatherSnapshot({ clientIp: '127.0.0.1', force: true, fetchImpl: mockFetch });
    expect(w.city).toBe('Hà Nội');
    expect(w.location_source).toBe('default');
    expect(w.temp_c).toBe(24.5);
    expect(w.condition_vi).toBe('Ít mây');
    expect(w.humidity_pct).toBe(72);
  });
});

describe('Stage 2: Shoutouts & Hot News API', () => {
  it('validates, persists, lists, honeypots, and deletes shoutouts in SQLite', async () => {
    const db = openDatabase(':memory:');
    try {
      const api = createApiRouter(db, makeConfig());

      // Reject > 200 chars
      const tooLong = await api.request('/shoutouts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'a'.repeat(201) }),
      });
      expect(tooLong.status).toBe(400);

      // Honeypot ignored silently
      const botRes = await api.request('/shoutouts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'spam link', website: 'https://spam.example' }),
      });
      expect(botRes.status).toBe(200);
      expect(((await botRes.json()) as { id: string }).id).toBe('ignored');

      // Valid submission
      const okRes = await api.request('/shoutouts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          author: 'Tuấn',
          message: 'Giao diện MSN rất gọn, mong thêm mục podcast AI!',
          page: 'news',
        }),
      });
      expect(okRes.status).toBe(201);
      const created = (await okRes.json()) as { ok: boolean; id: string };
      expect(created.ok).toBe(true);

      // List returns exactly 1 real item (honeypot excluded)
      const listRes = await api.request('/shoutouts');
      expect(listRes.status).toBe(200);
      const list = (await listRes.json()) as { total: number; items: Array<{ id: string; author: string; message: string }> };
      expect(list.total).toBe(1);
      expect(list.items[0]?.author).toBe('Tuấn');

      // Delete removes it
      const delRes = await api.request(`/shoutouts/${created.id}`, { method: 'DELETE' });
      expect(delRes.status).toBe(200);
      const after = (await (await api.request('/shoutouts')).json()) as { total: number };
      expect(after.total).toBe(0);
    } finally {
      db.close();
    }
  });

  it('returns up to 5 hot news items on GET /widgets/hot-news', async () => {
    const db = openDatabase(':memory:');
    try {
      const api = createApiRouter(db, makeConfig());
      const future = new Date(Date.now() + 86_400_000).toISOString();
      const now = new Date().toISOString();
      for (let i = 1; i <= 6; i += 1) {
        db.prepare(
          `INSERT INTO news_clusters (id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level, status, safety_ok, is_ai_slop_media, importance_score, source_links_json, key_points_json, opportunities_json, created_at, updated_at, expires_at)
           VALUES (?, 'intl', ?, 'sum', 'det', 'tk', 'AI', 'official', 'published', 1, 0, ?, '[{"source_name":"OpenAI","url":"https://example.com"}]', '[]', '[]', ?, ?, ?)`,
        ).run(`clu-${i}`, `Tin nóng số ${i}`, 50 + i, now, now, future);
      }

      const res = await api.request('/widgets/hot-news');
      expect(res.status).toBe(200);
      const data = (await res.json()) as { items: Array<{ id: string; kind: string }> };
      expect(data.items.length).toBe(5);
      expect(data.items[0]?.kind).toBe('news');
    } finally {
      db.close();
    }
  });

  it('validates UI toggle settings, exposes ui_flags on /health, and enforces shoutout anti-flood', async () => {
    expect(
      UpdateSettingsSchema.safeParse({
        WIDGET_UTILITY_ENABLED: false,
        WIDGET_TICKER_ENABLED: true,
        FOOTER_DONATE_ENABLED: false,
        FOOTER_SHOUTOUT_ENABLED: true,
        SHOUTOUT_TELEGRAM_ENABLED: false,
        SHOUTOUT_TELEGRAM_MAX_PER_HOUR: 10,
      }).success,
    ).toBe(true);
    expect(UpdateSettingsSchema.safeParse({ SHOUTOUT_TELEGRAM_MAX_PER_HOUR: 0 }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ SHOUTOUT_TELEGRAM_MAX_PER_HOUR: 31 }).success).toBe(false);

    const db = openDatabase(':memory:');
    try {
      const base = makeConfig({
        telegramBotToken: 'bot123456:TESTTOKEN',
        telegramChannelId: '@public_channel_must_not_receive_shoutout',
        telegramAllowedUserId: '',
      });
      const api = createApiRouter(db, base);

      updateSettings(db, base, {
        WIDGET_UTILITY_ENABLED: false,
        FOOTER_DONATE_ENABLED: false,
        FOOTER_SHOUTOUT_ENABLED: false,
      });

      const healthRes = await api.request('/health');
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as {
        ui_flags: {
          widget_utility: boolean;
          widget_ticker: boolean;
          footer_donate: boolean;
          footer_shoutout: boolean;
        };
      };
      expect(healthJson.ui_flags).toEqual({
        widget_utility: false,
        widget_ticker: true,
        footer_donate: false,
        footer_shoutout: false,
        shoutout_telegram_enabled: true,
        shoutout_telegram_max_per_hour: 10,
      });

      // Disabled shoutout returns 403
      const disabledRes = await api.request('/shoutouts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'Test khi tắt' }),
      });
      expect(disabledRes.status).toBe(403);

      // Re-enable shoutout
      updateSettings(db, base, { FOOTER_SHOUTOUT_ENABLED: true });

      // Multi-URL spam rejected with 400
      const spamRes = await api.request('/shoutouts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'Xem https://a.com va https://b.com' }),
      });
      expect(spamRes.status).toBe(400);

      // First valid message succeeds, does NOT send to public TELEGRAM_CHANNEL_ID
      const firstRes = await api.request('/shoutouts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'Góp ý hợp lệ số 1' }),
      });
      expect(firstRes.status).toBe(201);
      const firstBody = (await firstRes.json()) as {
        telegram_sent: boolean;
        telegram_throttled?: string;
      };
      expect(firstBody.telegram_sent).toBe(false);
      expect(firstBody.telegram_throttled).toBe('no_admin_id');

      // Duplicate message within 30 min is deduped cleanly
      const dupRes = await api.request('/shoutouts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: '  góp ý hợp lệ số 1  ' }),
      });
      expect(dupRes.status).toBe(200);
      expect(((await dupRes.json()) as { duplicate?: boolean }).duplicate).toBe(true);

      // 2nd & 3rd distinct messages succeed, 4th from same IP returns 429
      expect(
        (
          await api.request('/shoutouts', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ message: 'Góp ý hợp lệ số 2' }),
          })
        ).status,
      ).toBe(201);
      expect(
        (
          await api.request('/shoutouts', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ message: 'Góp ý hợp lệ số 3' }),
          })
        ).status,
      ).toBe(201);
      expect(
        (
          await api.request('/shoutouts', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ message: 'Góp ý hợp lệ số 4' }),
          })
        ).status,
      ).toBe(429);
    } finally {
      db.close();
    }
  });

  it('auto-syncs UI & Shoutout anti-flood policy to Vercel Blob and enforces it without env vars', async () => {
    const blobs = new Map<string, string>();
    const putBlob = async (pathname: string, body: unknown) => {
      const content = typeof body === 'string' ? body : String(body);
      blobs.set(pathname, content);
      return {
        url: `https://blob.test/${pathname}`,
        downloadUrl: `https://blob.test/${pathname}`,
        pathname,
        contentType: 'application/json',
        contentDisposition: 'inline',
      };
    };
    const listBlobs = async ({ prefix }: { prefix?: string }) => {
      const entries = Array.from(blobs.keys())
        .filter((k) => !prefix || k.startsWith(prefix))
        .map((k) => ({
          url: `https://blob.test/${k}`,
          downloadUrl: `https://blob.test/${k}`,
          pathname: k,
          size: blobs.get(k)?.length ?? 0,
          uploadedAt: new Date(),
        }));
      return { blobs: entries, cursor: '', hasMore: false };
    };
    const telegramCalls: Array<{ url: string; body: string }> = [];
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://blob.test/')) {
        const key = url.slice('https://blob.test/'.length);
        const content = blobs.get(key);
        if (content === undefined) return new Response('Not found', { status: 404 });
        return new Response(content, { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('api.telegram.org')) {
        telegramCalls.push({ url, body: String(init?.body ?? '') });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response('Unexpected URL', { status: 500 });
    }) as unknown as typeof fetch;

    // 1. publishUiPolicyToVercel sends { kind: 'ui_policy', policy } and scrubs secret on failure
    let capturedAuth = '';
    let capturedBody = '';
    const okSync = await publishUiPolicyToVercel(
      {
        widget_utility: false,
        widget_ticker: true,
        footer_donate: true,
        footer_shoutout: true,
        shoutout_telegram_enabled: false,
        shoutout_telegram_max_per_hour: 5,
      },
      'https://example.vercel.app/api/publish',
      'super-secret-token-123',
      (async (_url, init) => {
        capturedAuth = String((init?.headers as Record<string, string>)?.Authorization ?? '');
        capturedBody = String(init?.body ?? '');
        return new Response(JSON.stringify({ ok: true, updated_at: '2026-12-30T06:00:00Z' }), { status: 200 });
      }) as typeof fetch,
    );
    expect(okSync).toEqual({ ok: true, updated_at: '2026-12-30T06:00:00Z' });
    expect(capturedAuth).toBe('Bearer super-secret-token-123');
    expect(JSON.parse(capturedBody)).toMatchObject({
      kind: 'ui_policy',
      policy: {
        widget_utility: false,
        shoutout_telegram_enabled: false,
        shoutout_telegram_max_per_hour: 5,
      },
    });

    const failSync = await publishUiPolicyToVercel(
      { widget_utility: true, widget_ticker: true, footer_donate: true, footer_shoutout: true },
      'https://example.vercel.app/api/publish',
      'super-secret-token-123',
      (async () => new Response('leak super-secret-token-123 here', { status: 401 })) as typeof fetch,
    );
    expect(failSync.ok).toBe(false);
    expect(failSync.error).not.toContain('super-secret-token-123');
    expect(failSync.error).toContain('[REDACTED]');

    // 2. handlePublishRequest validates & stores config/ui-policy.json
    const badPolicyRes = await handlePublishRequest(
      new Request('https://example.vercel.app/api/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer pub-tok',
        },
        body: JSON.stringify({
          kind: 'ui_policy',
          policy: {
            widget_utility: true,
            widget_ticker: true,
            footer_donate: true,
            footer_shoutout: true,
            shoutout_telegram_max_per_hour: 99,
          },
        }),
      }),
      { publishToken: 'pub-tok', putBlob: putBlob as never, listBlobs: listBlobs as never, fetchImpl: mockFetch },
    );
    expect(badPolicyRes.status).toBe(400);

    const savePolicy = async (policy: Record<string, unknown>) => {
      const res = await handlePublishRequest(
        new Request('https://example.vercel.app/api/publish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer pub-tok' },
          body: JSON.stringify({ kind: 'ui_policy', policy }),
        }),
        { publishToken: 'pub-tok', putBlob: putBlob as never, listBlobs: listBlobs as never, fetchImpl: mockFetch },
      );
      expect(res.status).toBe(200);
      expect(blobs.has('config/ui-policy.json')).toBe(true);
    };

    // 3. Daily digest publish with ui_flags also writes config/ui-policy.json
    const digestRes = await handlePublishRequest(
      new Request('https://example.vercel.app/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer pub-tok' },
        body: JSON.stringify({
          schema_version: 1,
          edition_date: '2026-12-30',
          published_at: '2026-12-30T06:00:00Z',
          schedule_times: ['05:30'],
          source_summary: 'test',
          stats: {
            watchlist_count: 0,
            top10_analyzed_count: 0,
            fit_high_count: 0,
            new_count: 0,
            carried_over_count: 0,
          },
          facets: { artifact_types: [], layers: [] },
          watchlist_items: [],
          top10_goodailist: [],
          featured_analyzed: [],
          ui_flags: {
            widget_utility: false,
            widget_ticker: true,
            footer_donate: true,
            footer_shoutout: true,
            shoutout_telegram_enabled: false,
            shoutout_telegram_max_per_hour: 2,
          },
        }),
      }),
      { publishToken: 'pub-tok', putBlob: putBlob as never, listBlobs: listBlobs as never, fetchImpl: mockFetch },
    );
    expect(digestRes.status).toBe(200);
    expect(JSON.parse(blobs.get('config/ui-policy.json') || '{}')).toMatchObject({
      widget_utility: false,
      shoutout_telegram_enabled: false,
      shoutout_telegram_max_per_hour: 2,
    });

    // 4. Shoutout endpoint enforces footer_shoutout: false (403, no blob write, no Telegram)
    await savePolicy({
      widget_utility: true,
      widget_ticker: true,
      footer_donate: true,
      footer_shoutout: false,
      shoutout_telegram_enabled: true,
      shoutout_telegram_max_per_hour: 10,
    });
    const envWithTg = {
      BLOB_READ_WRITE_TOKEN: 'rw-tok',
      TELEGRAM_BOT_TOKEN: 'bot-tok',
      TELEGRAM_ADMIN_CHAT_ID: '123456',
    };
    const offRes = await handleShoutoutPost(
      new Request('https://example.vercel.app/api/shoutout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Should be rejected' }),
      }),
      { listBlobs: listBlobs as never, putBlob: putBlob as never, fetchImpl: mockFetch, env: envWithTg, skipRateLimit: true },
    );
    expect(offRes.status).toBe(403);
    expect(blobs.has('shoutouts/latest.json')).toBe(false);
    expect(telegramCalls).toHaveLength(0);

    // 5. Shoutout endpoint enforces shoutout_telegram_enabled: false from Blob policy
    await savePolicy({
      widget_utility: true,
      widget_ticker: true,
      footer_donate: true,
      footer_shoutout: true,
      shoutout_telegram_enabled: false,
      shoutout_telegram_max_per_hour: 10,
    });
    const tgOffRes = await handleShoutoutPost(
      new Request('https://example.vercel.app/api/shoutout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Save only, no telegram' }),
      }),
      { listBlobs: listBlobs as never, putBlob: putBlob as never, fetchImpl: mockFetch, env: envWithTg, skipRateLimit: true },
    );
    expect(tgOffRes.status).toBe(201);
    const tgOffJson = (await tgOffRes.json()) as { saved_blob: boolean; telegram_sent: boolean; telegram_throttled?: string };
    expect(tgOffJson.saved_blob).toBe(true);
    expect(tgOffJson.telegram_sent).toBe(false);
    expect(tgOffJson.telegram_throttled).toBe('disabled');
    expect(telegramCalls).toHaveLength(0);

    // 6. Shoutout endpoint enforces shoutout_telegram_max_per_hour: 2 from Blob policy
    const tenMinAgo = new Date(Date.now() - 10 * 60_000).toISOString();
    const twentyMinAgo = new Date(Date.now() - 20 * 60_000).toISOString();
    blobs.set(
      'shoutouts/latest.json',
      JSON.stringify([
        { id: 'sh-1', author: 'A', message: 'msg 1', source: 'vercel', page: null, created_at: tenMinAgo },
        { id: 'sh-2', author: 'B', message: 'msg 2', source: 'vercel', page: null, created_at: twentyMinAgo },
      ]),
    );
    await savePolicy({
      widget_utility: true,
      widget_ticker: true,
      footer_donate: true,
      footer_shoutout: true,
      shoutout_telegram_enabled: true,
      shoutout_telegram_max_per_hour: 2,
    });
    const capRes = await handleShoutoutPost(
      new Request('https://example.vercel.app/api/shoutout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Third message in the hour' }),
      }),
      { listBlobs: listBlobs as never, putBlob: putBlob as never, fetchImpl: mockFetch, env: envWithTg, skipRateLimit: true },
    );
    expect(capRes.status).toBe(201);
    const capJson = (await capRes.json()) as { telegram_sent: boolean; telegram_throttled?: string };
    expect(capJson.telegram_sent).toBe(false);
    expect(capJson.telegram_throttled).toBe('hourly_cap');
    expect(telegramCalls).toHaveLength(0);
  });
});
