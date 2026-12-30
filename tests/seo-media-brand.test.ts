import { describe, expect, it } from 'vitest';
import { handleImageProxyRequest } from '../apps/vercel-digest/api/img.js';
import { handleSeoRequest } from '../apps/vercel-digest/api/seo.js';
import { handleNewsShareRequest } from '../apps/vercel-digest/api/news-share.js';
import { handleShareRequest } from '../apps/vercel-digest/api/share.js';
import { renderNewsJsonFeed, renderNewsRssFeedXml } from '../apps/vercel-digest/api/_lib/news-schema.js';
import { renderJsonFeed, renderRssFeedXml } from '../apps/vercel-digest/api/_lib/rss.js';
import type { PublicDigestSnapshot } from '../apps/vercel-digest/api/_lib/schema.js';
import type { PublicNewsSnapshot } from '../apps/vercel-digest/api/_lib/news-schema.js';
import {
  fetchMarketSnapshot,
  parseBtcPriceJson,
  parseBtmcJson,
  parsePhuQuySilverHtml,
  parseVangTodayJson,
  parseVcbRatesXml,
  parseVnFuelHtml,
  parseVnFuelJson,
  parseVnIndexCafefJson,
  parseVnIndexSsiJson,
  parseVnIndexVndirectJson,
  parseVnIndexYahooJson,
} from '../worker/widgets/market.js';

const sampleDigest: PublicDigestSnapshot = {
  schema_version: 1,
  edition_date: '2026-12-30',
  published_at: '2026-12-30T05:30:00Z',
  schedule_times: ['05:30'],
  source_summary: 'Tổng hợp AI hằng ngày',
  stats: {
    watchlist_count: 1,
    top10_analyzed_count: 1,
    fit_high_count: 1,
    new_count: 1,
    carried_over_count: 0,
  },
  facets: { artifact_types: ['tool'], layers: ['agent'] },
  watchlist_items: [],
  top10_goodailist: [
    {
      full_name: 'acme/t-radar-demo',
      owner: 'acme',
      name: 't-radar-demo',
      github_url: 'https://github.com/acme/t-radar-demo',
      description: 'Demo repo for SEO tests',
      artifact_type: 'tool',
      layer: 'agent',
      category: 'AI',
      rank: 1,
      stars: 1200,
      stars_1d: 150,
      stars_7d: 600,
      forks: 80,
      release_status: null,
      latest_release_tag: null,
      user_status: null,
      has_analysis: true,
      fit_score: 92,
      tldr: 'Công cụ AI agent nhỏ gọn.',
      compatibility_tags: [],
      risk_flags: [],
      engine: 'strata',
      analyzed_date: '2026-12-30',
      created_at: '2026-12-30T04:00:00Z',
      preview_image_url: 'https://cdn.example.com/demo.png',
      is_hero_image: true,
      owner_avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4',
      novelty: 'new',
      streak_days: 1,
    },
  ],
  featured_analyzed: [],
};

const sampleNews: PublicNewsSnapshot = {
  schema_version: 1,
  edition_date: '2026-12-30',
  published_at: '2026-12-30T05:30:00Z',
  schedule_times: ['05:30'],
  stats: { total: 1, articles: 1, videos: 0, official_count: 1 },
  clusters: [
    {
      id: 'tin-ai-2026-1',
      region: 'vn',
      is_interest: false,
      headline_vi: 'CMC Telecom nhận giải Đồng Make in Viet Nam 2026',
      summary_vi: 'Giải thưởng tôn vinh hạ tầng số nội địa.',
      detail_vi: '',
      key_points: ['Hạ tầng đám mây', 'An toàn thông tin'],
      opportunities: [],
      tags: ['cloud', 'vietnam'],
      media_images: [],
      media_videos: [],
      related_articles: [],
      takeaway_vi: 'Bước tiến hạ tầng nội địa.',
      category: 'infrastructure',
      trust_level: 'official',
      importance_score: 82,
      vn_gap_estimate: 35,
      primary_media_type: 'article',
      hero_image_url: 'https://cdnphoto.dantri.com.vn/sample.jpg',
      video_embed_url: null,
      updated_at: '2026-12-30T05:00:00Z',
      expires_at: '2027-01-06T05:00:00Z',
      source_links: [
        {
          title: 'Dân trí',
          url: 'https://dantri.com.vn/sample.htm',
          source_id: 'dantri',
          kind: 'rss',
          source_name: 'Dân trí Sức mạnh số',
          region: 'vn',
        },
      ],
      deep_analysis: null,
    },
  ],
};

describe('Market SJC Fallbacks & Expanded Commodities', () => {
  it('parses VCB USD/EUR/JPY from a single XML payload', () => {
    const xml = `
      <ExrateList>
        <DateTime>30/12/2026 10:00 AM</DateTime>
        <Exrate CurrencyCode="USD" Buy="25,740.00" Transfer="25,770.00" Sell="26,150.00" />
        <Exrate CurrencyCode="EUR" Buy="26,800.00" Transfer="27,050.00" Sell="28,200.00" />
        <Exrate CurrencyCode="JPY" Buy="165.10" Transfer="166.80" Sell="174.50" />
      </ExrateList>
    `;
    const rates = parseVcbRatesXml(xml);
    expect(rates.usd?.sell).toBe(26150);
    expect(rates.eur?.buy_cash).toBe(26800);
    expect(rates.jpy?.sell).toBe(174.5);
  });

  it('parses vang.today JSON (SJC bar + ring + XAUUSD)', () => {
    const parsed = parseVangTodayJson({
      success: true,
      time: '14:30',
      date: '2026-12-30',
      data: [
        { type_code: 'SJL1L10', buy: 128400000, sell: 132400000 },
        { type_code: 'SJ9999', buy: 127200000, sell: 131200000 },
        { type_code: 'XAUUSD', buy: 2850.5, sell: 2851.0 },
      ],
    });
    expect(parsed.sjc?.bar_buy).toBe(128400000);
    expect(parsed.sjc?.ring_sell).toBe(131200000);
    expect(parsed.sjc?.updated_at).toBe('14:30 2026-12-30');
    expect(parsed.sjc?.source).toBe('SJC (vang.today)');
    expect(parsed.xau_usd_oz).toBe(2850.5);
  });

  it('parses BTMC JSON and normalizes per-chi/per-luong prices', () => {
    const btmc = parseBtmcJson({
      DataList: {
        Data: [
          { '@n_1': 'Vàng miếng SJC', '@pb_1': '12840000', '@ps_1': '13240000', '@d_1': '30/12/2026 10:00' },
          { '@n_2': 'Nhẫn tròn trơn 999.9', '@pb_2': '12700000', '@ps_2': '13100000', '@d_2': '30/12/2026 10:00' },
        ],
      },
    });
    expect(btmc?.bar_buy).toBe(128400000);
    expect(btmc?.bar_sell).toBe(132400000);
    expect(btmc?.ring_buy).toBe(127000000);
    expect(btmc?.source).toBe('BTMC');
  });

  it('parses BTC from Binance and CoinGecko', () => {
    expect(parseBtcPriceJson({ lastPrice: '94250.12', priceChangePercent: '2.35' })).toEqual({
      usd: 94250.12,
      change_24h_pct: 2.35,
      source: 'Binance',
    });
    expect(parseBtcPriceJson({ bitcoin: { usd: 94100, usd_24h_change: -1.2 } })).toEqual({
      usd: 94100,
      change_24h_pct: -1.2,
      source: 'CoinGecko',
    });
  });

  it('falls back from failed SJC XML/JSON to vang.today and BTMC', async () => {
    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('sjc.com.vn')) return new Response('blocked', { status: 403 });
      if (url.includes('vang.today')) {
        return new Response(
          JSON.stringify({ data: [{ type_code: 'SJL1L10', buy: 129000000, sell: 133000000 }] }),
          { status: 200 },
        );
      }
      if (url.includes('binance.com')) {
        return new Response(JSON.stringify({ lastPrice: '95000', priceChangePercent: '1.5' }), { status: 200 });
      }
      return new Response('skip', { status: 503 });
    }) as typeof fetch;

    const snap = await fetchMarketSnapshot(mockFetch);
    expect(snap.sjc_gold?.bar_buy).toBe(129000000);
    expect(snap.sjc_gold?.source).toBe('SJC (vang.today)');
    expect(snap.crypto_btc?.usd).toBe(95000);
  });

  it('parses VN-Index (Yahoo Finance & VNDirect) and Vietnam fuel prices (Petrolimex / webgia / JSON)', async () => {
    const yahoo = parseVnIndexYahooJson({
      chart: {
        result: [
          {
            meta: { regularMarketPrice: 1285.4, chartPreviousClose: 1277.5, regularMarketTime: 1798600000 },
          },
        ],
      },
    });
    expect(yahoo?.value).toBe(1285.4);
    expect(yahoo?.change).toBe(7.9);
    expect(yahoo?.change_pct).toBe(0.62);
    expect(yahoo?.source).toBe('Yahoo Finance');

    const vnd = parseVnIndexVndirectJson({
      data: [
        { code: 'VNINDEX', close: 1290.2, date: '2026-12-30' },
        { code: 'VNINDEX', close: 1280.0, date: '2026-12-29' },
      ],
    });
    expect(vnd?.value).toBe(1290.2);
    expect(vnd?.change).toBe(10.2);
    expect(vnd?.source).toBe('VNDirect');

    const fuelDotHtml = `
      <table>
        <tr><td>Xăng RON 95-III</td><td>20.850</td><td>21.260</td></tr>
        <tr><td>Xăng E5 RON 92-II</td><td>19.810</td><td>20.200</td></tr>
        <tr><td>Dầu DO 0,05S-II</td><td>18.430</td><td>18.790</td></tr>
      </table>
      <p>Cập nhật 15:00 26/12/2026</p>
    `;
    const dotFuel = parseVnFuelHtml(fuelDotHtml, 'Petrolimex');
    expect(dotFuel).toEqual({
      ron95_v1: 20850,
      ron95_v2: 21260,
      e5_ron92_v1: 19810,
      do_v1: 18430,
      updated_at: '15:00 26/12/2026',
      source: 'Petrolimex',
    });

    const commaFuel = parseVnFuelHtml(
      '<table><tr><td>Xăng RON 95-III</td><td>20,900</td><td>21,310</td></tr></table>',
      'Petrolimex (webgia)',
    );
    expect(commaFuel?.ron95_v1).toBe(20900);
    expect(commaFuel?.ron95_v2).toBe(21310);

    const jsonFuel = parseVnFuelJson({
      updatedAt: '2026-12-26',
      data: [
        { name: 'Xăng RON 95-III', zone1: 20850, zone2: 21260 },
        { name: 'Xăng E5 RON 92', zone1: 19810 },
        { name: 'Dầu DO 0,05S', zone1: 18430 },
      ],
    });
    expect(jsonFuel?.ron95_v1).toBe(20850);
    expect(jsonFuel?.do_v1).toBe(18430);

    const fallbackFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('finance.yahoo.com')) return new Response('429', { status: 429 });
      if (url.includes('vndirect.com.vn')) {
        return new Response(
          JSON.stringify({ data: [{ close: 1291.5, change: 5.1, pctChange: 0.4, date: '2026-12-30' }] }),
          { status: 200 },
        );
      }
      if (url.includes('petrolimex.com.vn')) return new Response('blocked', { status: 403 });
      if (url.includes('nhipso.vn')) {
        return new Response(JSON.stringify({ data: [{ name: 'Xăng RON 95-III', zone1: 20880, zone2: 21290 }] }), {
          status: 200,
        });
      }
      return new Response('skip', { status: 503 });
    }) as typeof fetch;

    const ssi = parseVnIndexSsiJson({
      code: 'SUCCESS',
      data: { indexId: 'VNINDEX', indexValue: 1574.46, prevIndexValue: 1571.66, time: 1798616710112 },
    });
    expect(ssi?.value).toBe(1574.46);
    expect(ssi?.change).toBe(2.8);
    expect(ssi?.change_pct).toBe(0.18);
    expect(ssi?.source).toBe('SSI iBoard');

    const cafef = parseVnIndexCafefJson({
      Data: {
        Index: 'VNINDEX',
        DateIndex: '29/12/2026',
        ClosePriceIndex: 1571.66,
        ChgIndex: 1571.66,
        PctIndex: 0,
        Data: [
          { Ngay: '29/12/2026', GiaDongCua: 1571.66, ThayDoi: '+2.80(0.18 %)' },
          { Ngay: '28/12/2026', GiaDongCua: 1568.86 },
        ],
      },
    });
    expect(cafef?.value).toBe(1571.66);
    expect(cafef?.change).toBe(2.8);
    expect(cafef?.change_pct).toBe(0.18);
    expect(cafef?.source).toBe('CafeF');

    const hexSilverHtml = `<table><tr><td>B&#x1EA0;C MI&#x1EBE;NG PH&#xDA; QU&#xDD; 999 1 L&#x1AF;&#x1EE2;NG</td><td>VN&#x110;/ L&#x1AF;&#x1EE2;NG</td><td>1,499,000</td><td>1,545,000</td></tr></table>`;
    expect(parsePhuQuySilverHtml(hexSilverHtml, 'Phú Quý')).toEqual({
      buy: 1_499_000,
      sell: 1_545_000,
      unit: 'VNĐ/lượng',
      source: 'Phú Quý',
    });

    const snap = await fetchMarketSnapshot(fallbackFetch);
    expect(snap.vn_index?.value).toBe(1291.5);
    expect(snap.vn_index?.source).toBe('VNDirect');
    expect(snap.vn_fuel?.ron95_v1).toBe(20880);
    expect(snap.vn_fuel?.source).toBe('Petrolimex (API)');
  });
});

describe('SSRF-Safe Image Proxy (/api/img)', () => {
  it('blocks http, loopback, metadata, private DNS, and SVG content', async () => {
    const safeDns = async () => ['104.21.10.5'];
    expect((await handleImageProxyRequest(new Request('https://t-radar.test/api/img?url=http://example.com/a.jpg'), { dnsLookup: safeDns })).status).toBe(403);
    expect((await handleImageProxyRequest(new Request('https://t-radar.test/api/img?url=https://127.0.0.1/a.jpg'), { dnsLookup: safeDns })).status).toBe(403);
    expect((await handleImageProxyRequest(new Request('https://t-radar.test/api/img?url=https://169.254.169.254/latest/meta-data/'), { dnsLookup: safeDns })).status).toBe(403);
    expect(
      (
        await handleImageProxyRequest(
          new Request('https://t-radar.test/api/img?url=https://evil.test/a.jpg'),
          { dnsLookup: async () => ['10.0.0.5'] },
        )
      ).status,
    ).toBe(403);

    const svgRes = await handleImageProxyRequest(
      new Request('https://t-radar.test/api/img?url=https://cdn.example.com/x.svg'),
      {
        dnsLookup: safeDns,
        fetchImpl: (async () =>
          new Response('<svg></svg>', { status: 200, headers: { 'Content-Type': 'image/svg+xml' } })) as typeof fetch,
      },
    );
    expect(svgRes.status).toBe(415);
  });

  it('forwards Referer matching upstream host and caches valid JPEG', async () => {
    let sentReferer = '';
    const imgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const res = await handleImageProxyRequest(
      new Request('https://t-radar.test/api/img?url=https://cdnphoto.dantri.com.vn/test.jpg'),
      {
        dnsLookup: async () => ['118.69.1.2'],
        fetchImpl: (async (_url, init) => {
          sentReferer = String((init?.headers as Record<string, string>)?.Referer ?? '');
          return new Response(imgBytes, {
            status: 200,
            headers: { 'Content-Type': 'image/jpeg' },
          });
        }) as typeof fetch,
      },
    );
    expect(res.status).toBe(200);
    expect(sentReferer).toBe('https://cdnphoto.dantri.com.vn/');
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toContain('s-maxage=86400');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

describe('SEO, Feeds (RSS + JSON Feed 1.1), robots.txt, sitemap.xml & llms.txt', () => {
  it('generates robots.txt, sitemap.xml, llms.txt, and llms-full.txt', async () => {
    const mockDeps = {
      listBlobs: (async ({ prefix }: { prefix?: string }) => ({
        blobs: prefix
          ? [{ url: `https://blob.test/${prefix}`, pathname: prefix, size: 100, uploadedAt: new Date() }]
          : [],
        cursor: '',
        hasMore: false,
      })) as never,
      fetchImpl: (async (url: string | URL | Request) => {
        const s = String(url);
        if (s.includes('digest/latest.json')) return new Response(JSON.stringify(sampleDigest), { status: 200 });
        if (s.includes('news/latest.json')) return new Response(JSON.stringify(sampleNews), { status: 200 });
        return new Response('nope', { status: 404 });
      }) as typeof fetch,
    };

    const robots = await (await handleSeoRequest(new Request('https://t-radar.vercel.app/api/seo?type=robots'))).text();
    expect(robots).toContain('User-agent: OAI-SearchBot');
    expect(robots).toContain('User-agent: PerplexityBot');
    expect(robots).toContain('Disallow: /api/img');
    expect(robots).toContain('Sitemap: https://t-radar.vercel.app/sitemap.xml');

    const sitemap = await (await handleSeoRequest(new Request('https://t-radar.vercel.app/api/seo?type=sitemap'), mockDeps)).text();
    expect(sitemap).toContain('<loc>https://t-radar.vercel.app/tin/tin-ai-2026-1</loc>');
    expect(sitemap).toContain('<loc>https://t-radar.vercel.app/r/acme/t-radar-demo</loc>');

    const llms = await (await handleSeoRequest(new Request('https://t-radar.vercel.app/api/seo?type=llms'), mockDeps)).text();
    expect(llms).toContain('# Radar Công Nghệ (T-Radar)');
    expect(llms).toContain('CMC Telecom nhận giải Đồng Make in Viet Nam 2026');
    expect(llms).toContain('acme/t-radar-demo');

    const llmsFull = await (await handleSeoRequest(new Request('https://t-radar.vercel.app/api/seo?type=llms-full'), mockDeps)).text();
    expect(llmsFull).toContain('Hạ tầng đám mây');
  });

  it('generates valid RSS 2.0 (with media:content) and JSON Feed 1.1', () => {
    const repoRss = renderRssFeedXml(sampleDigest, 'https://t-radar.vercel.app');
    expect(repoRss).toContain('xmlns:media="http://search.yahoo.com/mrss/"');
    expect(repoRss).toContain('<media:content url="https://cdn.example.com/demo.png" medium="image" />');

    const repoJson = renderJsonFeed(sampleDigest, 'https://t-radar.vercel.app');
    expect(repoJson.version).toBe('https://jsonfeed.org/version/1.1');
    expect(repoJson.items[0]?.url).toContain('/r/acme/t-radar-demo');

    const newsRss = renderNewsRssFeedXml(sampleNews, 'https://t-radar.vercel.app');
    expect(newsRss).toContain('Radar Công Nghệ (T-Radar)');
    expect(newsRss).toContain('<media:content url="https://cdnphoto.dantri.com.vn/sample.jpg" medium="image" />');

    const newsJson = renderNewsJsonFeed(sampleNews, 'https://t-radar.vercel.app');
    expect(newsJson.version).toBe('https://jsonfeed.org/version/1.1');
    expect(newsJson.items[0]?.image).toBe('https://cdnphoto.dantri.com.vn/sample.jpg');
  });

  it('injects JSON-LD schema into share pages', async () => {
    const mockDeps = {
      listBlobs: (async ({ prefix }: { prefix?: string }) => ({
        blobs: [{ url: `https://blob.test/${prefix}`, pathname: prefix || '', size: 100, uploadedAt: new Date() }],
        cursor: '',
        hasMore: false,
      })) as never,
      fetchImpl: (async (url: string | URL | Request) => {
        const s = String(url);
        if (s.includes('digest/latest.json')) return new Response(JSON.stringify(sampleDigest), { status: 200 });
        if (s.includes('news/latest.json')) return new Response(JSON.stringify(sampleNews), { status: 200 });
        return new Response('nope', { status: 404 });
      }) as typeof fetch,
    };

    const repoHtml = await (
      await handleShareRequest(new Request('https://t-radar.vercel.app/api/share?repo=acme/t-radar-demo'), mockDeps)
    ).text();
    expect(repoHtml).toContain('"@type":"SoftwareSourceCode"');
    expect(repoHtml).toContain('og:locale" content="vi_VN"');

    const newsHtml = await (
      await handleNewsShareRequest(new Request('https://t-radar.vercel.app/api/news-share?id=tin-ai-2026-1'), mockDeps)
    ).text();
    expect(newsHtml).toContain('"@type":"NewsArticle"');
  });
});
