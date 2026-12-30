import { beforeEach, describe, expect, it } from 'vitest';
import { handleShoutoutPost } from '../apps/vercel-digest/api/shoutout.js';
import { handleWidgetsRequest } from '../apps/vercel-digest/api/widgets.js';
import {
  fetchWeatherSnapshot,
  resetWeatherCache,
} from '../apps/vercel-digest/api/_lib/weather.js';
import {
  buildMorningFilteredList,
  normalizeVi,
} from '../apps/vercel-digest/src/lib/search.js';
import {
  clearDedupFetchCache,
  fetchJsonDedup,
} from '../apps/vercel-digest/src/lib/dedupFetch.js';
import {
  COMPACT_MODE_STORAGE_KEY,
  readCompactMode,
  writeCompactMode,
} from '../apps/vercel-digest/src/lib/compactMode.js';

beforeEach(() => {
  resetWeatherCache();
});

describe('Audit Wave 1: Search & Hero Inclusion (P0-2)', () => {
  const hero = [
    { full_name: 'stablyai/orca', label: 'Công cụ AI tự động' },
    { full_name: 'acme/alpha', label: 'Alpha' },
  ];
  const rest = [
    { full_name: 'acme/beta', label: 'Beta' },
    { full_name: 'acme/alpha', label: 'Alpha', article: { markdown_vi: 'chi tiết' } },
  ];

  it('normalizes Vietnamese diacritics and đ/Đ reliably', () => {
    expect(normalizeVi('Báo sáng Công Nghệ Đa Nguồn')).toBe('bao sang cong nghe da nguon');
  });

  it('excludes Hero items only in unfiltered default editorial feed, includes them during search', () => {
    const unfiltered = buildMorningFilteredList({
      watchlist: hero,
      top10: rest,
      featured: [],
      morningFive: hero,
      matches: () => true,
      hasActiveFilter: false,
      sortBy: 'editorial',
      sortFn: (a, b) => a.full_name.localeCompare(b.full_name),
    });
    expect(unfiltered.map((r) => r.full_name)).toEqual(['acme/beta']);

    const searchOrca = buildMorningFilteredList({
      watchlist: hero,
      top10: rest,
      featured: [],
      morningFive: hero,
      matches: (item) => normalizeVi(`${item.full_name} ${item.label}`).includes(normalizeVi('orca')),
      hasActiveFilter: true,
      sortBy: 'editorial',
      sortFn: (a, b) => a.full_name.localeCompare(b.full_name),
    });
    expect(searchOrca.map((r) => r.full_name)).toEqual(['stablyai/orca']);

    const searchVi = buildMorningFilteredList({
      watchlist: hero,
      top10: rest,
      featured: [],
      morningFive: hero,
      matches: (item) => normalizeVi(`${item.full_name} ${item.label}`).includes(normalizeVi('cong cu')),
      hasActiveFilter: true,
      sortBy: 'editorial',
      sortFn: (a, b) => a.full_name.localeCompare(b.full_name),
    });
    expect(searchVi.map((r) => r.full_name)).toEqual(['stablyai/orca']);
  });
});

describe('Audit Wave 1: Weather Resilience & No Browser 502 (P0-5)', () => {
  it('returns stale last-known-good snapshot when upstream fails after warm cache', async () => {
    let shouldFail = false;
    const mockFetch = (async () => {
      if (shouldFail) throw new Error('Open-Meteo timeout');
      return new Response(
        JSON.stringify({
          current: {
            temperature_2m: 24.5,
            apparent_temperature: 25.0,
            relative_humidity_2m: 72,
            weather_code: 1,
            wind_speed_10m: 8.5,
            is_day: 1,
          },
          daily: { temperature_2m_max: [27], temperature_2m_min: [20] },
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const first = await fetchWeatherSnapshot({
      lat: 21.0285,
      lon: 105.8542,
      city: 'Hà Nội',
      locationSource: 'vercel_geo',
      fetchImpl: mockFetch,
    });
    expect(first.temp_c).toBe(24.5);
    expect(first.stale).toBeUndefined();

    shouldFail = true;
    const second = await fetchWeatherSnapshot({
      lat: 21.0285,
      lon: 105.8542,
      city: 'Hà Nội',
      locationSource: 'vercel_geo',
      force: true,
      fetchImpl: mockFetch,
    });
    expect(second.temp_c).toBe(24.5);
    expect(second.stale).toBe(true);
  });

  it('returns HTTP 200 with available:false instead of 502 on cold weather failure and sets SWR cache on success', async () => {
    const failingFetch = (async () => {
      throw new Error('upstream 502');
    }) as typeof fetch;

    const coldRes = await handleWidgetsRequest(
      new Request('https://t-radar.test/api/widgets?type=weather&lat=21.03&lon=105.85'),
      { fetchImpl: failingFetch },
    );
    expect(coldRes.status).toBe(200);
    const coldJson = (await coldRes.json()) as { available?: boolean; retryable?: boolean };
    expect(coldJson.available).toBe(false);
    expect(coldJson.retryable).toBe(true);

    const okFetch = (async (input: string | URL | Request) => {
      const s = String(input);
      if (s.includes('ipwho.is')) {
        return new Response(
          JSON.stringify({ success: true, latitude: 10.77, longitude: 106.7, city: 'TP.HCM', country_code: 'VN' }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          current: { temperature_2m: 31, weather_code: 0, is_day: 1 },
          daily: { temperature_2m_max: [33], temperature_2m_min: [26] },
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const okRes = await handleWidgetsRequest(
      new Request('https://t-radar.test/api/widgets?type=weather', {
        headers: {
          'x-vercel-ip-latitude': '10.77',
          'x-vercel-ip-longitude': '106.70',
          'x-vercel-ip-city': 'Ho%20Chi%20Minh',
          'x-vercel-ip-country': 'VN',
        },
      }),
      { fetchImpl: okFetch },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('cache-control')).toContain('stale-while-revalidate=1800');
  });
});

describe('Audit Wave 1: Shoutout 429 Retry-After (P1-6)', () => {
  it('returns Retry-After: 900 header when rate limit is exceeded', async () => {
    const ip = '203.0.113.77';
    const makeReq = (msg: string) =>
      handleShoutoutPost(
        new Request('https://t-radar.test/api/shoutout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
          body: JSON.stringify({ message: msg }),
        }),
        { env: {} },
      );

    expect((await makeReq('Tin thu 1')).status).toBe(201);
    expect((await makeReq('Tin thu 2')).status).toBe(201);
    expect((await makeReq('Tin thu 3')).status).toBe(201);
    const limited = await makeReq('Tin thu 4');
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('900');
  });
});

describe('Playbook v2: fetchJsonDedup & compactMode', () => {
  it('deduplicates concurrent GET calls and caches within TTL, bypassing when refresh=1', async () => {
    clearDedupFetchCache();
    let calls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 10));
      return new Response(JSON.stringify({ n: calls, url: String(input) }), { status: 200 });
    }) as typeof fetch;
    try {
      const [a, b] = await Promise.all([
        fetchJsonDedup<{ n: number }>('/api/test-dedup'),
        fetchJsonDedup<{ n: number }>('/api/test-dedup'),
      ]);
      expect(calls).toBe(1);
      expect(a.n).toBe(1);
      expect(b.n).toBe(1);

      // Cached hit
      const c = await fetchJsonDedup<{ n: number }>('/api/test-dedup');
      expect(calls).toBe(1);
      expect(c.n).toBe(1);

      // refresh=1 bypasses cache
      const d = await fetchJsonDedup<{ n: number }>('/api/test-dedup?refresh=1');
      expect(calls).toBe(2);
      expect(d.n).toBe(2);
    } finally {
      globalThis.fetch = origFetch;
      clearDedupFetchCache();
    }
  });

  it('persists compact mode preference safely in localStorage when available', () => {
    const store = new Map<string, string>();
    const prevWin = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
      dispatchEvent: () => true,
    };
    try {
      expect(readCompactMode()).toBe(false);
      writeCompactMode(true);
      expect(store.get(COMPACT_MODE_STORAGE_KEY)).toBe('1');
      expect(readCompactMode()).toBe(true);
      writeCompactMode(false);
      expect(store.has(COMPACT_MODE_STORAGE_KEY)).toBe(false);
      expect(readCompactMode()).toBe(false);
    } finally {
      (globalThis as { window?: unknown }).window = prevWin;
    }
  });
});
