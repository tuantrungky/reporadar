/**
 * RepoRadar — market widgets.
 *
 * Self-contained module: zero external npm dependencies.
 * Uses Node 20+ native `fetch` and `AbortSignal.timeout` only.
 *
 * Sources:
 *  - Vietcombank (VCB) USD exchange rate (XML)
 *  - SJC gold prices (XML, JSON fallback)
 *  - World gold / silver spot (goldprice.org, gold-api.com fallback)
 *  - Vietnamese silver (Phú Quý via giabac.vn, best effort)
 */

/** Grams per 1 lượng (37.5g) expressed in troy ounces. */
export const OZ_PER_LUONG = 37.5 / 31.1034768;

export interface VcbRate {
  buy_cash: number | null;
  buy_transfer: number | null;
  sell: number | null;
  updated_at: string | null;
  source: string;
}

export interface MarketSnapshot {
  fetched_at: string;
  vcb_usd: VcbRate | null;
  vcb_eur?: VcbRate | null;
  vcb_jpy?: VcbRate | null;
  crypto_btc?: {
    usd: number;
    change_24h_pct: number | null;
    source: string;
  } | null;
  vn_index?: {
    value: number;
    change: number | null;
    change_pct: number | null;
    updated_at: string | null;
    source: string;
  } | null;
  vn_fuel?: {
    ron95_v1: number | null;
    ron95_v2: number | null;
    e5_ron92_v1: number | null;
    do_v1: number | null;
    updated_at: string | null;
    source: string;
  } | null;
  sjc_gold: {
    bar_buy: number | null;
    bar_sell: number | null;
    ring_buy: number | null;
    ring_sell: number | null;
    updated_at: string | null;
    source: string;
  } | null;
  world_gold: {
    usd_oz: number;
    change_pct: number | null;
    vnd_per_luong: number | null;
    spread_vs_sjc: number | null;
    source: string;
  } | null;
  world_silver: {
    usd_oz: number;
    change_pct: number | null;
    vnd_per_luong: number | null;
    source: string;
  } | null;
  vn_silver: {
    buy: number | null;
    sell: number | null;
    unit: string;
    source: string;
  } | null;
}

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const REQUEST_TIMEOUT_MS = 5500;

/** Default in-memory cache TTL: 10 minutes. */
export const DEFAULT_MARKET_TTL_MS = 10 * 60 * 1000;

const ENDPOINTS = {
  vcb: [
    'https://portal.vietcombank.com.vn/Usercontrols/TVPortal.TyGia/pXML.aspx?b=10',
    'https://www.vietcombank.com.vn/ExchangeRates/ExrateXML.aspx',
  ],
  sjcXml: ['https://www.sjc.com.vn/xml/tygiavang.xml'],
  sjcJson: ['https://sjc.com.vn/GoldPrice/Services/PriceService.ashx'],
  vangToday: ['https://www.vang.today/api/prices'],
  btmc: ['https://api.btmc.vn/api/BTMCAPI/getpricebtmc?key=3kd8ub1llcg9t45hnoh8hmn7t5kc2v'],
  world: ['https://data-asg.goldprice.org/dbXRates/USD'],
  worldGoldApi: 'https://api.gold-api.com/price/XAU',
  worldSilverApi: 'https://api.gold-api.com/price/XAG',
  vnSilver: ['https://giabac.phuquygroup.vn/', 'https://giabac.vn'],
  btcBinance: 'https://api.binance.com/api/v3/ticker/24hr?symbol=BTCUSDT',
  btcCoinGecko:
    'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd&include_24hr_change=true',
  vnIndexSsi: 'https://iboard-query.ssi.com.vn/exchange-index/VNINDEX',
  vnIndexYahoo: [
    'https://query1.finance.yahoo.com/v8/finance/chart/%5EVNINDEX.VN?interval=1d&range=5d',
    'https://query2.finance.yahoo.com/v8/finance/chart/%5EVNINDEX.VN?interval=1d&range=5d',
  ],
  vnIndexCafef:
    'https://cafef.vn/du-lieu/Ajax/PageNew/DataHistory/PriceHistory.ashx?Symbol=VNINDEX&StartDate=&EndDate=&PageIndex=1&PageSize=2',
  vnIndexVndirect:
    'https://finfo-api.vndirect.com.vn/v4/vnmarket_prices?sort=date&q=code:VNINDEX&size=2',
  vnFuelPetrolimex: 'https://www.petrolimex.com.vn/',
  vnFuelJson: 'https://api.nhipso.vn/v1/fuel',
  vnFuelWebgia: 'https://webgia.com/gia-xang-dau/petrolimex/',
} as const;

const SILVER_MIN_VND = 300_000;
const SILVER_MAX_VND = 15_000_000;

const SILVER_KEYWORDS = [
  'bạc miếng phú quý',
  'bac mieng phu quy',
  '1 lượng',
  '1 luong',
];

/* ------------------------------------------------------------------ */
/* Small internal helpers                                              */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pickString(...values: unknown[]): string | null {
  for (const v of values) {
    if (typeof v === 'string' && v.trim().length > 0) return v.trim();
  }
  return null;
}

/**
 * Numeric coercion that tolerates thousands separators, currency symbols and
 * stray letters. `allowNonPositive` is used for percentage deltas which may be
 * negative or zero.
 */
function coerceNumber(raw: unknown, allowNonPositive = false): number | null {
  if (raw === null || raw === undefined) return null;

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    if (!allowNonPositive && raw <= 0) return null;
    return raw;
  }

  if (typeof raw !== 'string') return null;

  let s = raw.trim();
  if (!s) return null;

  // Drop all whitespace (including NBSP / narrow NBSP) and thousand separators.
  s = s.replace(/[\s\u00A0\u202F\u3000]/g, '');
  s = s.replace(/,/g, '');

  // Keep only characters that can appear in a numeric literal.
  s = s.replace(/[^0-9eE+\-.]/g, '');

  if (!s || s === '-' || s === '+' || s === '.' || s === '-.' || s === '+.') return null;

  // Multiple dots => dots are thousand separators ("1.234.567").
  const dotCount = (s.match(/\./g) ?? []).length;
  if (dotCount > 1) s = s.replace(/\./g, '');

  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  if (!allowNonPositive && n <= 0) return null;
  return n;
}

/**
 * Parse a user supplied numeric string.
 * Strips whitespace / commas / currency characters; rejects '-', empty, NaN
 * and any value <= 0.
 */
export function parseNumber(raw: unknown): number | null {
  return coerceNumber(raw, false);
}

/** Extract an XML/HTML attribute value from a single tag string. */
function attr(tag: string, name: string): string | null {
  const re = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    'i',
  );
  const m = re.exec(tag);
  if (!m) return null;
  const value = m[1] ?? m[2] ?? m[3] ?? null;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Strip diacritics + lowercase, for tolerant keyword matching. */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .toLowerCase();
}

/** SJC feeds quote in nghìn đồng; scale small values up to VND. */
function normalizeVnd(value: number | null): number | null {
  if (value === null) return null;
  if (value > 0 && value < 1_000_000) return value * 1_000;
  return value;
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code: string) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCharCode(n) : ' ';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const n = Number.parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function extractNumbers(text: string): number[] {
  const matches = text.match(/\d[\d.,]*/g) ?? [];
  const out: number[] = [];
  for (const m of matches) {
    const n = parseNumber(m);
    if (n !== null) out.push(n);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Parsers                                                             */
/* ------------------------------------------------------------------ */

export interface VcbRatesResult {
  usd: VcbRate | null;
  eur: VcbRate | null;
  jpy: VcbRate | null;
}

/**
 * Parse Vietcombank `<Exrate CurrencyCode="USD|EUR|JPY" .../>` XML.
 * Attribute order is irrelevant; `<DateTime>` may live anywhere in the doc.
 */
export function parseVcbRatesXml(xml: string): VcbRatesResult {
  const empty: VcbRatesResult = { usd: null, eur: null, jpy: null };
  if (typeof xml !== 'string' || xml.length === 0) return empty;

  const dt = /<datetime[^>]*>([\s\S]*?)<\/datetime>/i.exec(xml);
  const updatedAt = dt ? pickString(dt[1]) : null;

  const tagRe = /<exrate\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  const out: VcbRatesResult = { usd: null, eur: null, jpy: null };

  while ((match = tagRe.exec(xml)) !== null) {
    const tag = match[0];
    const code = (attr(tag, 'CurrencyCode') ?? attr(tag, 'CurrencyID') ?? '').toUpperCase();
    if (code !== 'USD' && code !== 'EUR' && code !== 'JPY') continue;

    const buy = parseNumber(attr(tag, 'Buy'));
    const transfer = parseNumber(attr(tag, 'Transfer'));
    const sell = parseNumber(attr(tag, 'Sell'));
    if (buy === null && transfer === null && sell === null) continue;

    const rate: VcbRate = {
      buy_cash: buy,
      buy_transfer: transfer,
      sell,
      updated_at: updatedAt,
      source: 'Vietcombank',
    };
    if (code === 'USD' && !out.usd) out.usd = rate;
    if (code === 'EUR' && !out.eur) out.eur = rate;
    if (code === 'JPY' && !out.jpy) out.jpy = rate;
  }

  return out;
}

export function parseVcbUsdXml(xml: string): MarketSnapshot['vcb_usd'] {
  return parseVcbRatesXml(xml).usd;
}

function normalizeGoldLuongVnd(raw: number | null): number | null {
  if (raw === null || !Number.isFinite(raw) || raw <= 0) return null;
  let v = raw;
  if (v < 50_000) {
    v *= 10_000;
  } else if (v < 500_000) {
    v *= 1_000;
  } else if (v >= 5_000_000 && v < 50_000_000) {
    v *= 10;
  }
  return v >= 50_000_000 && v <= 400_000_000 ? Math.round(v) : null;
}

export interface VangTodayResult {
  sjc: MarketSnapshot['sjc_gold'];
  xau_usd_oz: number | null;
}

/** Parse `https://www.vang.today/api/prices` JSON (supports array and object-map shapes). */
export function parseVangTodayJson(payload: unknown): VangTodayResult {
  const empty: VangTodayResult = { sjc: null, xau_usd_oz: null };
  if (!isRecord(payload)) return empty;

  const rawData = payload.data ?? payload.prices;
  const rows: Array<Record<string, unknown>> = [];
  if (Array.isArray(rawData)) {
    for (const item of rawData) {
      if (isRecord(item)) rows.push(item);
    }
  } else if (isRecord(rawData)) {
    for (const [key, val] of Object.entries(rawData)) {
      if (isRecord(val)) rows.push({ type_code: key, ...val });
    }
  }

  let barBuy: number | null = null;
  let barSell: number | null = null;
  let ringBuy: number | null = null;
  let ringSell: number | null = null;
  let xauUsd: number | null = null;
  let updatedAt: string | null = null;
  const topTime = pickString(payload.time);
  const topDate = pickString(payload.date);
  if (topTime && topDate) {
    updatedAt = `${topTime} ${topDate}`;
  } else if (typeof payload.timestamp === 'number' && Number.isFinite(payload.timestamp)) {
    const ms = payload.timestamp > 1e12 ? payload.timestamp : payload.timestamp * 1000;
    updatedAt = new Date(ms).toLocaleString('vi-VN');
  }

  for (const row of rows) {
    const code = String(row.type_code ?? row.code ?? row.type ?? '').toUpperCase();
    const buy = parseNumber(row.buy ?? row.Buy);
    const sell = parseNumber(row.sell ?? row.Sell);
    if (!updatedAt && row.update_time !== undefined) {
      if (typeof row.update_time === 'number' && Number.isFinite(row.update_time)) {
        const ms = row.update_time > 1e12 ? row.update_time : row.update_time * 1000;
        updatedAt = new Date(ms).toLocaleString('vi-VN');
      } else if (typeof row.update_time === 'string' && row.update_time.trim()) {
        updatedAt = row.update_time.trim();
      }
    }
    if (code === 'SJL1L10' || code === 'SJC' || code === 'SJC1L') {
      barBuy = normalizeGoldLuongVnd(buy);
      barSell = normalizeGoldLuongVnd(sell);
    } else if (code === 'SJ9999' || code === 'SJC9999') {
      ringBuy = normalizeGoldLuongVnd(buy);
      ringSell = normalizeGoldLuongVnd(sell);
    } else if (code === 'XAUUSD' || code === 'XAU') {
      xauUsd = buy ?? sell ?? parseNumber(row.price);
    }
  }

  if (barBuy === null && barSell === null && ringBuy === null && ringSell === null) {
    return { sjc: null, xau_usd_oz: xauUsd };
  }

  return {
    sjc: {
      bar_buy: barBuy,
      bar_sell: barSell,
      ring_buy: ringBuy,
      ring_sell: ringSell,
      updated_at: updatedAt,
      source: 'SJC (vang.today)',
    },
    xau_usd_oz: xauUsd,
  };
}

/** Parse Bảo Tín Minh Châu `getpricebtmc` JSON (`DataList.Data` with `@n_X/@pb_X/@ps_X/@d_X`). */
export function parseBtmcJson(payload: unknown): MarketSnapshot['sjc_gold'] {
  if (!isRecord(payload)) return null;
  const dataList = isRecord(payload.DataList) ? payload.DataList : null;
  const rawRows = dataList?.Data;
  if (!Array.isArray(rawRows)) return null;

  const items: SjcItem[] = [];
  let updatedAt: string | null = null;
  const topTime = pickString(payload.time);
  const topDate = pickString(payload.date);
  if (topTime && topDate) {
    updatedAt = `${topTime} ${topDate}`;
  } else if (typeof payload.timestamp === 'number' && Number.isFinite(payload.timestamp)) {
    const ms = payload.timestamp > 1e12 ? payload.timestamp : payload.timestamp * 1000;
    updatedAt = new Date(ms).toLocaleString('vi-VN');
  }

  for (const row of rawRows) {
    if (!isRecord(row)) continue;
    const keys = Object.keys(row);
    const nameKey = keys.find((k) => /^@?n_\d+$/i.test(k));
    if (!nameKey) continue;
    const suffix = nameKey.replace(/^@?n_/i, '');
    const type = String(row[nameKey] ?? '').trim();
    const buy = normalizeGoldLuongVnd(parseNumber(row[`@pb_${suffix}`] ?? row[`pb_${suffix}`]));
    const sell = normalizeGoldLuongVnd(parseNumber(row[`@ps_${suffix}`] ?? row[`ps_${suffix}`]));
    if (!updatedAt) {
      updatedAt = pickString(row[`@d_${suffix}`], row[`d_${suffix}`]);
    }
    if (buy === null && sell === null) continue;
    items.push({ type, buy, sell });
  }

  const sjcBar = items.find((it) => fold(it.type).includes('sjc'));
  const ring = items.find((it) => {
    const t = fold(it.type);
    return t.includes('nhan') || t.includes('999.9') || t.includes('9999') || t.includes('vr');
  });
  const bar = sjcBar ?? ring ?? items[0];
  if (!bar) return null;

  return {
    bar_buy: bar.buy,
    bar_sell: bar.sell,
    ring_buy: ring?.buy ?? null,
    ring_sell: ring?.sell ?? null,
    updated_at: updatedAt,
    source: 'BTMC',
  };
}

/** Parse Bitcoin price from Binance 24h ticker or CoinGecko simple price JSON. */
export function parseBtcPriceJson(payload: unknown): MarketSnapshot['crypto_btc'] {
  if (!isRecord(payload)) return null;

  // Binance ticker
  const lastPrice = parseNumber(payload.lastPrice);
  if (lastPrice !== null) {
    return {
      usd: lastPrice,
      change_24h_pct: coerceNumber(payload.priceChangePercent, true),
      source: 'Binance',
    };
  }

  // CoinGecko simple price
  if (isRecord(payload.bitcoin)) {
    const cgPrice = parseNumber(payload.bitcoin.usd);
    if (cgPrice !== null) {
      return {
        usd: cgPrice,
        change_24h_pct: coerceNumber(payload.bitcoin.usd_24h_change, true),
        source: 'CoinGecko',
      };
    }
  }

  return null;
}

/** Parse SSI iBoard `exchange-index/VNINDEX` JSON. */
export function parseVnIndexSsiJson(payload: unknown): MarketSnapshot['vn_index'] {
  if (!isRecord(payload)) return null;
  const data = isRecord(payload.data) ? payload.data : null;
  if (!data) return null;

  const value = parseNumber(data.indexValue);
  if (value === null || value < 200 || value > 10_000) return null;

  const prev = parseNumber(data.prevIndexValue);
  const change = prev !== null ? Number((value - prev).toFixed(2)) : null;
  const changePct =
    prev !== null && prev > 0 && change !== null
      ? Number(((change / prev) * 100).toFixed(2))
      : null;

  let updatedAt: string | null = null;
  if (typeof data.time === 'number' && Number.isFinite(data.time)) {
    const ms = data.time > 1e12 ? data.time : data.time * 1000;
    updatedAt = new Date(ms).toLocaleString('vi-VN');
  }

  return {
    value: Number(value.toFixed(2)),
    change,
    change_pct: changePct,
    updated_at: updatedAt,
    source: 'SSI iBoard',
  };
}

/** Parse CafeF `PriceHistory.ashx?Symbol=VNINDEX` JSON (guards against ChgIndex===ClosePriceIndex quirk). */
export function parseVnIndexCafefJson(payload: unknown): MarketSnapshot['vn_index'] {
  if (!isRecord(payload)) return null;
  const root = isRecord(payload.Data) ? payload.Data : null;
  if (!root) return null;

  const rows = Array.isArray(root.Data) ? root.Data : [];
  const row0 = isRecord(rows[0]) ? rows[0] : null;
  const row1 = isRecord(rows[1]) ? rows[1] : null;

  const value = parseNumber(root.ClosePriceIndex ?? row0?.GiaDongCua);
  if (value === null || value < 200 || value > 10_000) return null;

  let change: number | null = null;
  let changePct: number | null = null;

  if (typeof row0?.ThayDoi === 'string') {
    const m = /([+\-]?\d+(?:\.\d+)?)\s*\(\s*([+\-]?\d+(?:\.\d+)?)\s*%\s*\)/.exec(row0.ThayDoi);
    if (m) {
      change = coerceNumber(m[1], true);
      changePct = coerceNumber(m[2], true);
    }
  }

  if (change === null && row1) {
    const prev = parseNumber(row1.GiaDongCua);
    if (prev !== null && prev > 0) {
      change = Number((value - prev).toFixed(2));
      changePct = Number(((change / prev) * 100).toFixed(2));
    }
  }

  if (change === null) {
    const rawChg = coerceNumber(root.ChgIndex, true);
    if (rawChg !== null && Math.abs(rawChg - value) > 0.01) {
      change = Number(rawChg.toFixed(2));
      changePct = coerceNumber(root.PctIndex, true);
    }
  }

  return {
    value: Number(value.toFixed(2)),
    change,
    change_pct: changePct,
    updated_at: pickString(root.DateIndex, row0?.Ngay),
    source: 'CafeF',
  };
}

/** Parse Yahoo Finance `^VNINDEX.VN` chart JSON. */
export function parseVnIndexYahooJson(payload: unknown): MarketSnapshot['vn_index'] {
  if (!isRecord(payload)) return null;
  const chart = isRecord(payload.chart) ? payload.chart : null;
  const result = Array.isArray(chart?.result) ? chart.result[0] : null;
  if (!isRecord(result)) return null;

  const meta = isRecord(result.meta) ? result.meta : null;
  const price = parseNumber(meta?.regularMarketPrice);
  if (price === null || price < 200 || price > 10_000) return null;

  let prev = parseNumber(meta?.chartPreviousClose ?? meta?.previousClose);
  if (prev === null) {
    const indicators = isRecord(result.indicators) ? result.indicators : null;
    const quote0 = Array.isArray(indicators?.quote) ? indicators.quote[0] : null;
    const closes = isRecord(quote0) && Array.isArray(quote0.close) ? quote0.close : [];
    const valid = closes.map((v) => parseNumber(v)).filter((v): v is number => v !== null);
    if (valid.length >= 2) prev = valid[valid.length - 2]!;
  }

  const change = prev !== null ? Number((price - prev).toFixed(2)) : null;
  const changePct =
    prev !== null && prev > 0 && change !== null
      ? Number(((change / prev) * 100).toFixed(2))
      : null;

  let updatedAt: string | null = null;
  const topTime = pickString(payload.time);
  const topDate = pickString(payload.date);
  if (topTime && topDate) {
    updatedAt = `${topTime} ${topDate}`;
  } else if (typeof payload.timestamp === 'number' && Number.isFinite(payload.timestamp)) {
    const ms = payload.timestamp > 1e12 ? payload.timestamp : payload.timestamp * 1000;
    updatedAt = new Date(ms).toLocaleString('vi-VN');
  }
  if (typeof meta?.regularMarketTime === 'number' && Number.isFinite(meta.regularMarketTime)) {
    updatedAt = new Date(meta.regularMarketTime * 1000).toLocaleString('vi-VN');
  }

  return {
    value: Number(price.toFixed(2)),
    change,
    change_pct: changePct,
    updated_at: updatedAt,
    source: 'Yahoo Finance',
  };
}

/** Parse VNDirect Finfo API `vnmarket_prices` JSON for VNINDEX. */
export function parseVnIndexVndirectJson(payload: unknown): MarketSnapshot['vn_index'] {
  if (!isRecord(payload)) return null;
  const data = Array.isArray(payload.data) ? payload.data : [];
  const latest = isRecord(data[0]) ? data[0] : null;
  if (!latest) return null;

  const value = parseNumber(latest.close ?? latest.adClose);
  if (value === null || value < 200 || value > 10_000) return null;

  const prev = isRecord(data[1]) ? data[1] : null;
  const prevClose = parseNumber(prev?.close ?? prev?.adClose);
  const rawChange = coerceNumber(latest.change, true);
  const change =
    rawChange !== null
      ? Number(rawChange.toFixed(2))
      : prevClose !== null
        ? Number((value - prevClose).toFixed(2))
        : null;
  const rawPct = coerceNumber(latest.pctChange, true);
  const changePct =
    rawPct !== null
      ? Number(rawPct.toFixed(2))
      : prevClose !== null && prevClose > 0 && change !== null
        ? Number(((change / prevClose) * 100).toFixed(2))
        : null;

  return {
    value: Number(value.toFixed(2)),
    change,
    change_pct: changePct,
    updated_at: pickString(latest.date, latest.time),
    source: 'VNDirect',
  };
}

/** Parse Vietnamese fuel price token (handles single-dot thousands separator like "20.850"). */
function parseFuelVndToken(token: unknown): number | null {
  if (typeof token === 'number' && Number.isFinite(token)) {
    const v = token >= 10 && token <= 50 ? token * 1000 : token;
    return v >= 10_000 && v <= 50_000 ? Math.round(v) : null;
  }
  if (typeof token !== 'string') return null;
  const cleaned = token.replace(/[\s\u00A0\u202Fđ₫]/gi, '').replace(/[^0-9.,]/g, '');
  if (!cleaned) return null;

  let normalized = cleaned;
  if (/^\d{2}\.\d{3}$/.test(cleaned) || /^\d{2},\d{3}$/.test(cleaned)) {
    normalized = cleaned.replace(/[.,]/g, '');
  } else {
    normalized = cleaned.replace(/,/g, '');
  }
  const n = Number(normalized);
  if (!Number.isFinite(n) || n <= 0) return null;
  const v = n >= 10 && n <= 50 ? n * 1000 : n;
  return v >= 10_000 && v <= 50_000 ? Math.round(v) : null;
}

function extractFuelPricesFromText(text: string): number[] {
  const matches = text.match(/\b\d{2}[.,]\d{3}\b/g) ?? [];
  const out: number[] = [];
  for (const m of matches) {
    const v = parseFuelVndToken(m);
    if (v !== null) out.push(v);
  }
  return out;
}

/** Parse Vietnam fuel price table HTML (Petrolimex / webgia.com). */
export function parseVnFuelHtml(html: string, source = 'Petrolimex'): MarketSnapshot['vn_fuel'] {
  if (typeof html !== 'string' || html.length === 0) return null;

  const blocks: string[] = [];
  const trMatches = html.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? [];
  blocks.push(...trMatches);
  const divMatches = html.match(/<div\b[^>]*class="[^"]*(?:list-table|row|item)[^"]*"[^>]*>[\s\S]*?<\/div>/gi) ?? [];
  blocks.push(...divMatches);

  let ron95V1: number | null = null;
  let ron95V2: number | null = null;
  let ron95FallbackV1: number | null = null;
  let ron95FallbackV2: number | null = null;
  let e5V1: number | null = null;
  let doV1: number | null = null;

  for (const block of blocks) {
    const text = stripTags(block);
    if (!text) continue;
    const f = fold(text);
    const prices = extractFuelPricesFromText(text);
    if (prices.length === 0) continue;

    if (f.includes('ron 95-iii') || f.includes('ron 95 iii')) {
      if (ron95V1 === null) {
        ron95V1 = prices[0]!;
        ron95V2 = prices[1] ?? null;
      }
    } else if (f.includes('ron 95') && !f.includes('e5')) {
      if (ron95FallbackV1 === null) {
        ron95FallbackV1 = prices[0]!;
        ron95FallbackV2 = prices[1] ?? null;
      }
    } else if (f.includes('e5 ron 92') || f.includes('ron 92')) {
      if (e5V1 === null) e5V1 = prices[0]!;
    } else if (f.includes('do 0,05') || f.includes('do 0.05') || f.includes('dau do') || f.includes('diesel')) {
      if (doV1 === null) doV1 = prices[0]!;
    }
  }

  const finalRon95V1 = ron95V1 ?? ron95FallbackV1;
  const finalRon95V2 = ron95V1 !== null ? ron95V2 : ron95FallbackV2;

  if (finalRon95V1 === null && e5V1 === null && doV1 === null) return null;

  const plainAll = stripTags(html);
  const dtMatch =
    /\b\d{1,2}[:h]\d{2}[^\d]{0,8}\d{1,2}\/\d{1,2}\/\d{4}\b/i.exec(plainAll) ??
    /\b\d{1,2}\/\d{1,2}\/\d{4}\b/.exec(plainAll);

  return {
    ron95_v1: finalRon95V1,
    ron95_v2: finalRon95V2,
    e5_ron92_v1: e5V1,
    do_v1: doV1,
    updated_at: dtMatch ? dtMatch[0].trim() : null,
    source,
  };
}

/** Parse JSON fuel price API (e.g. api.nhipso.vn/v1/fuel). */
export function parseVnFuelJson(payload: unknown): MarketSnapshot['vn_fuel'] {
  const rows: Array<Record<string, unknown>> = [];
  if (Array.isArray(payload)) {
    for (const r of payload) if (isRecord(r)) rows.push(r);
  } else if (isRecord(payload)) {
    const list = payload.data ?? payload.items ?? payload.prices;
    if (Array.isArray(list)) {
      for (const r of list) if (isRecord(r)) rows.push(r);
    }
  }
  if (rows.length === 0) return null;

  let ron95V1: number | null = null;
  let ron95V2: number | null = null;
  let e5V1: number | null = null;
  let doV1: number | null = null;
  let updatedAt: string | null = isRecord(payload)
    ? pickString(payload.updatedAt, payload.updated_at, payload.date)
    : null;

  for (const row of rows) {
    const name = fold(String(row.name ?? row.title ?? row.product ?? row.type ?? ''));
    const p1 = parseFuelVndToken(row.zone1 ?? row.zone_1 ?? row.vung1 ?? row.price ?? row.price_v1);
    const p2 = parseFuelVndToken(row.zone2 ?? row.zone_2 ?? row.vung2 ?? row.price_v2);
    if (!updatedAt) updatedAt = pickString(row.updatedAt, row.updated_at, row.date);
    if (p1 === null) continue;

    if (name.includes('ron 95-iii') || (name.includes('ron 95') && ron95V1 === null)) {
      ron95V1 = p1;
      ron95V2 = p2;
    } else if ((name.includes('e5') || name.includes('ron 92')) && e5V1 === null) {
      e5V1 = p1;
    } else if ((name.includes('do ') || name.includes('do 0') || name.includes('diesel')) && doV1 === null) {
      doV1 = p1;
    }
  }

  if (ron95V1 === null && e5V1 === null && doV1 === null) return null;

  return {
    ron95_v1: ron95V1,
    ron95_v2: ron95V2,
    e5_ron92_v1: e5V1,
    do_v1: doV1,
    updated_at: updatedAt,
    source: 'Petrolimex (API)',
  };
}

interface SjcItem {
  type: string;
  buy: number | null;
  sell: number | null;
}

function selectSjc(items: SjcItem[]): MarketSnapshot['sjc_gold'] {
  if (items.length === 0) return null;

  const bar =
    items.find((it) => {
      const t = fold(it.type);
      return t.includes('sjc') && (t.includes('1l') || t.includes('10l') || t.includes('1kg'));
    }) ?? items[0];

  const ring =
    items.find((it) => {
      const t = fold(it.type);
      return (
        t.includes('nhan') ||
        t.includes('99,99') ||
        t.includes('99.99') ||
        t.includes('9999')
      );
    }) ?? null;

  return {
    bar_buy: bar?.buy ?? null,
    bar_sell: bar?.sell ?? null,
    ring_buy: ring?.buy ?? null,
    ring_sell: ring?.sell ?? null,
    updated_at: null,
    source: 'SJC',
  };
}

/**
 * Parse SJC `<ratelist updated="..."><item type="..." buy="..." sell="..."/></ratelist>`.
 */
export function parseSjcXml(xml: string): MarketSnapshot['sjc_gold'] {
  if (typeof xml !== 'string' || xml.length === 0) return null;

  const listTag = /<ratelist\b[^>]*>/i.exec(xml);
  const updated = listTag ? attr(listTag[0], 'updated') : null;

  const items: SjcItem[] = [];
  const itemRe = /<item\b[^>]*?>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRe.exec(xml)) !== null) {
    const tag = match[0];
    const type = attr(tag, 'type') ?? attr(tag, 'typename') ?? '';
    const buy = normalizeVnd(parseNumber(attr(tag, 'buy')));
    const sell = normalizeVnd(parseNumber(attr(tag, 'sell')));
    if (buy === null && sell === null) continue;
    items.push({ type, buy, sell });
  }

  const snapshot = selectSjc(items);
  if (!snapshot) return null;
  snapshot.updated_at = updated;
  return snapshot;
}

/**
 * Parse the SJC JSON price service payload:
 * `{ latestDate?: string, data?: Array<{ TypeName?, Buy?, Sell?, BuyValue?, SellValue? }> }`.
 */
export function parseSjcJson(payload: unknown): MarketSnapshot['sjc_gold'] {
  if (!isRecord(payload)) return null;

  const latestDate = pickString(payload.latestDate, payload.LatestDate, payload.updated);

  const rawList = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.Data)
      ? (payload.Data as unknown[])
      : [];

  const items: SjcItem[] = [];
  for (const entry of rawList) {
    if (!isRecord(entry)) continue;
    const type = pickString(entry.TypeName, entry.type, entry.Name) ?? '';
    const buy = normalizeVnd(
      parseNumber(entry.Buy) ?? coerceNumber(entry.BuyValue, false),
    );
    const sell = normalizeVnd(
      parseNumber(entry.Sell) ?? coerceNumber(entry.SellValue, false),
    );
    if (buy === null && sell === null) continue;
    items.push({ type, buy, sell });
  }

  const snapshot = selectSjc(items);
  if (!snapshot) return null;
  snapshot.updated_at = latestDate;
  return snapshot;
}

export interface GoldPriceOrgResult {
  xau_usd_oz: number | null;
  xau_change_pct: number | null;
  xag_usd_oz: number | null;
  xag_change_pct: number | null;
}

/**
 * Parse `https://data-asg.goldprice.org/dbXRates/USD`
 * (`items[0].{xauPrice, xagPrice, pcXau, pcXag}`, with a root-level fallback).
 */
export function parseGoldPriceOrgJson(payload: unknown): GoldPriceOrgResult {
  const empty: GoldPriceOrgResult = {
    xau_usd_oz: null,
    xau_change_pct: null,
    xag_usd_oz: null,
    xag_change_pct: null,
  };
  if (!isRecord(payload)) return empty;

  const items = Array.isArray(payload.items) ? payload.items : [];
  const first = items.find(isRecord) ?? payload;

  const xau = coerceNumber(first.xauPrice, false) ?? coerceNumber(payload.xauPrice, false);
  const xag = coerceNumber(first.xagPrice, false) ?? coerceNumber(payload.xagPrice, false);
  const pcXau = coerceNumber(first.pcXau, true) ?? coerceNumber(payload.pcXau, true);
  const pcXag = coerceNumber(first.pcXag, true) ?? coerceNumber(payload.pcXag, true);

  return {
    xau_usd_oz: xau,
    xau_change_pct: pcXau,
    xag_usd_oz: xag,
    xag_change_pct: pcXag,
  };
}

/**
 * Best-effort parse of a Vietnamese silver quote page (Phú Quý / giabac.vn).
 * Looks for a table row mentioning "Bạc miếng Phú Quý" or "1 lượng" and pulls
 * two plausible VND-per-lượng numbers out of it.
 */
export function parsePhuQuySilverHtml(
  html: string,
  source = 'Phú Quý (giabac.vn)',
): MarketSnapshot['vn_silver'] {
  if (typeof html !== 'string' || html.length === 0) return null;

  const matchesKeyword = (text: string): boolean => {
    const t = fold(text);
    return SILVER_KEYWORDS.some((k) => t.includes(fold(k)));
  };

  const candidates: string[] = [];

  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
  for (const row of rows) {
    const text = stripTags(row);
    if (text && matchesKeyword(text)) candidates.push(text);
  }

  if (candidates.length === 0) {
    const text = stripTags(html);
    const folded = fold(text);
    const idx = SILVER_KEYWORDS.map((k) => folded.indexOf(fold(k))).find((i) => i >= 0);
    if (idx !== undefined && idx >= 0) {
      candidates.push(text.slice(Math.max(0, idx - 80), idx + 320));
    }
  }

  for (const candidate of candidates) {
    const numbers = extractNumbers(candidate).filter(
      (n) => n >= SILVER_MIN_VND && n <= SILVER_MAX_VND,
    );
    if (numbers.length === 0) continue;
    return {
      buy: numbers[0],
      sell: numbers.length > 1 ? numbers[1] : numbers[0],
      unit: 'VNĐ/lượng',
      source,
    };
  }

  return null;
}

/* ------------------------------------------------------------------ */
/* Fetching                                                            */
/* ------------------------------------------------------------------ */

interface WorldPrices extends GoldPriceOrgResult {
  source: string;
}

async function fetchText(
  url: string,
  fetchImpl: typeof fetch,
  extraHeaders?: Record<string, string>,
): Promise<string> {
  const res = await fetchImpl(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: '*/*',
      ...extraHeaders,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return await res.text();
}

async function fetchJson(
  url: string,
  fetchImpl: typeof fetch,
  extraHeaders?: Record<string, string>,
): Promise<unknown> {
  const raw = await fetchText(url, fetchImpl, extraHeaders);
  return JSON.parse(raw) as unknown;
}

async function fetchJsonSafe(url: string, fetchImpl: typeof fetch): Promise<unknown> {
  try {
    return await fetchJson(url, fetchImpl);
  } catch {
    return null;
  }
}

/** Try each URL in order, returning the first non-null parse result. */
async function tryUrls<T>(
  urls: readonly string[],
  fetchImpl: typeof fetch,
  handle: (raw: string) => T | null,
  extraHeaders?: Record<string, string>,
): Promise<T | null> {
  for (const url of urls) {
    try {
      const raw = await fetchText(url, fetchImpl, extraHeaders);
      const result = handle(raw);
      if (result !== null && result !== undefined) return result;
    } catch {
      /* try the next endpoint */
    }
  }
  return null;
}

async function loadVcbRates(fetchImpl: typeof fetch): Promise<VcbRatesResult> {
  const res = await tryUrls(ENDPOINTS.vcb, fetchImpl, (xml) => {
    const parsed = parseVcbRatesXml(xml);
    return parsed.usd || parsed.eur || parsed.jpy ? parsed : null;
  });
  return res ?? { usd: null, eur: null, jpy: null };
}

async function loadSjc(
  fetchImpl: typeof fetch,
): Promise<{ sjc: MarketSnapshot['sjc_gold']; fallbackXauUsd: number | null }> {
  const sjcHeaders = { Referer: 'https://sjc.com.vn/' };
  const fromXml = await tryUrls(ENDPOINTS.sjcXml, fetchImpl, parseSjcXml, sjcHeaders);
  if (fromXml) return { sjc: fromXml, fallbackXauUsd: null };

  for (const url of ENDPOINTS.sjcJson) {
    try {
      const payload = await fetchJson(url, fetchImpl, sjcHeaders);
      const parsed = parseSjcJson(payload);
      if (parsed) return { sjc: parsed, fallbackXauUsd: null };
    } catch {
      /* ignore and continue */
    }
  }

  let fallbackXauUsd: number | null = null;
  for (const url of ENDPOINTS.vangToday) {
    try {
      const payload = await fetchJson(url, fetchImpl);
      const parsed = parseVangTodayJson(payload);
      if (parsed.xau_usd_oz !== null) fallbackXauUsd = parsed.xau_usd_oz;
      if (parsed.sjc) return { sjc: parsed.sjc, fallbackXauUsd };
    } catch {
      /* ignore and continue */
    }
  }

  for (const url of ENDPOINTS.btmc) {
    try {
      const payload = await fetchJson(url, fetchImpl, { Referer: 'https://btmc.vn/' });
      const parsed = parseBtmcJson(payload);
      if (parsed) return { sjc: parsed, fallbackXauUsd };
    } catch {
      /* ignore and continue */
    }
  }

  return { sjc: null, fallbackXauUsd };
}

async function loadBtc(fetchImpl: typeof fetch): Promise<MarketSnapshot['crypto_btc']> {
  const binance = await fetchJsonSafe(ENDPOINTS.btcBinance, fetchImpl);
  const parsedBinance = parseBtcPriceJson(binance);
  if (parsedBinance) return parsedBinance;

  const cg = await fetchJsonSafe(ENDPOINTS.btcCoinGecko, fetchImpl);
  return parseBtcPriceJson(cg);
}

async function loadWorld(fetchImpl: typeof fetch): Promise<WorldPrices> {
  try {
    const raw = await fetchText(ENDPOINTS.world[0], fetchImpl);
    const parsed = parseGoldPriceOrgJson(JSON.parse(raw) as unknown);
    if (parsed.xau_usd_oz !== null || parsed.xag_usd_oz !== null) {
      return { ...parsed, source: 'goldprice.org' };
    }
  } catch {
    /* fall through to the secondary provider */
  }

  const fallback: WorldPrices = {
    xau_usd_oz: null,
    xau_change_pct: null,
    xag_usd_oz: null,
    xag_change_pct: null,
    source: 'gold-api.com',
  };

  const gold = await fetchJsonSafe(ENDPOINTS.worldGoldApi, fetchImpl);
  if (isRecord(gold)) fallback.xau_usd_oz = parseNumber(gold.price);

  const silver = await fetchJsonSafe(ENDPOINTS.worldSilverApi, fetchImpl);
  if (isRecord(silver)) fallback.xag_usd_oz = parseNumber(silver.price);

  return fallback;
}

async function loadVnSilver(fetchImpl: typeof fetch): Promise<MarketSnapshot['vn_silver']> {
  for (const url of ENDPOINTS.vnSilver) {
    try {
      const raw = await fetchText(url, fetchImpl);
      const source = url.includes('phuquygroup.vn') ? 'Phú Quý' : 'Phú Quý (giabac.vn)';
      const result = parsePhuQuySilverHtml(raw, source);
      if (result) return result;
    } catch {
      /* try next endpoint */
    }
  }
  return null;
}

async function loadVnIndex(fetchImpl: typeof fetch): Promise<MarketSnapshot['vn_index']> {
  const ssiPayload = await fetchJsonSafe(ENDPOINTS.vnIndexSsi, fetchImpl);
  const fromSsi = parseVnIndexSsiJson(ssiPayload);
  if (fromSsi) return fromSsi;

  for (const url of ENDPOINTS.vnIndexYahoo) {
    const payload = await fetchJsonSafe(url, fetchImpl);
    const parsed = parseVnIndexYahooJson(payload);
    if (parsed) return parsed;
  }

  const cafefPayload = await fetchJsonSafe(ENDPOINTS.vnIndexCafef, fetchImpl);
  const fromCafef = parseVnIndexCafefJson(cafefPayload);
  if (fromCafef) return fromCafef;

  const vndPayload = await fetchJsonSafe(ENDPOINTS.vnIndexVndirect, fetchImpl);
  return parseVnIndexVndirectJson(vndPayload);
}

async function loadVnFuel(fetchImpl: typeof fetch): Promise<MarketSnapshot['vn_fuel']> {
  try {
    const html = await fetchText(ENDPOINTS.vnFuelPetrolimex, fetchImpl, {
      Referer: 'https://www.petrolimex.com.vn/',
    });
    const parsed = parseVnFuelHtml(html, 'Petrolimex');
    if (parsed) return parsed;
  } catch {
    /* try fallback */
  }

  const jsonPayload = await fetchJsonSafe(ENDPOINTS.vnFuelJson, fetchImpl);
  const fromJson = parseVnFuelJson(jsonPayload);
  if (fromJson) return fromJson;

  try {
    const html = await fetchText(ENDPOINTS.vnFuelWebgia, fetchImpl, {
      Referer: 'https://webgia.com/',
    });
    return parseVnFuelHtml(html, 'Petrolimex (webgia)');
  } catch {
    return null;
  }
}

function settled<T>(result: PromiseSettledResult<T>): T | null {
  return result.status === 'fulfilled' ? (result.value ?? null) : null;
}

/**
 * Fetch every market widget in parallel (all failures are non-fatal) and
 * assemble a single snapshot.
 */
export async function fetchMarketSnapshot(
  fetchImpl: typeof fetch = fetch,
): Promise<MarketSnapshot> {
  const impl: typeof fetch = fetchImpl ?? globalThis.fetch;

  const [vcbRes, sjcRes, worldRes, silverRes, btcRes, vnIndexRes, vnFuelRes] =
    await Promise.allSettled([
      loadVcbRates(impl),
      loadSjc(impl),
      loadWorld(impl),
      loadVnSilver(impl),
      loadBtc(impl),
      loadVnIndex(impl),
      loadVnFuel(impl),
    ]);

  const vcbRates = settled(vcbRes) ?? { usd: null, eur: null, jpy: null };
  const vcb = vcbRates.usd;
  const sjcBundle = settled(sjcRes) ?? { sjc: null, fallbackXauUsd: null };
  const sjc = sjcBundle.sjc;
  const world = settled(worldRes);
  const vnSilver = settled(silverRes);
  const btc = settled(btcRes);
  const vnIndex = settled(vnIndexRes);
  const vnFuel = settled(vnFuelRes);

  const usdOz = world?.xau_usd_oz ?? sjcBundle.fallbackXauUsd ?? null;
  const worldGoldSource =
    world?.xau_usd_oz !== null && world?.xau_usd_oz !== undefined
      ? world.source
      : 'vang.today';
  const xagOz = world?.xag_usd_oz ?? null;
  const vcbSell = vcb?.sell ?? null;

  const goldVndPerLuong =
    usdOz !== null && vcbSell !== null
      ? Math.round(usdOz * OZ_PER_LUONG * vcbSell)
      : null;

  const silverVndPerLuong =
    xagOz !== null && vcbSell !== null
      ? Math.round(xagOz * OZ_PER_LUONG * vcbSell)
      : null;

  const spreadVsSjc =
    sjc?.bar_sell && goldVndPerLuong !== null
      ? sjc.bar_sell - goldVndPerLuong
      : null;

  return {
    fetched_at: new Date().toISOString(),
    vcb_usd: vcb,
    vcb_eur: vcbRates.eur,
    vcb_jpy: vcbRates.jpy,
    crypto_btc: btc,
    vn_index: vnIndex,
    vn_fuel: vnFuel,
    sjc_gold: sjc,
    world_gold:
      usdOz !== null
        ? {
            usd_oz: usdOz,
            change_pct: world?.xau_change_pct ?? null,
            vnd_per_luong: goldVndPerLuong,
            spread_vs_sjc: spreadVsSjc,
            source: worldGoldSource,
          }
        : null,
    world_silver:
      world && xagOz !== null
        ? {
            usd_oz: xagOz,
            change_pct: world.xag_change_pct,
            vnd_per_luong: silverVndPerLuong,
            source: world.source,
          }
        : null,
    vn_silver: vnSilver,
  };
}

/* ------------------------------------------------------------------ */
/* TTL cache                                                           */
/* ------------------------------------------------------------------ */

interface CacheEntry {
  at: number;
  snapshot: MarketSnapshot;
}

let cache: CacheEntry | null = null;
let inflight: Promise<MarketSnapshot> | null = null;

/** Drop the module-level cache (useful for tests / manual refresh). */
export function resetMarketCache(): void {
  cache = null;
  inflight = null;
}

/**
 * `fetchMarketSnapshot` with a module-level in-memory TTL cache
 * (default 10 minutes) and in-flight request de-duplication.
 */
export async function getCachedMarketSnapshot(opts?: {
  ttlMs?: number;
  force?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<MarketSnapshot> {
  const ttlMs =
    typeof opts?.ttlMs === 'number' && Number.isFinite(opts.ttlMs) && opts.ttlMs > 0
      ? opts.ttlMs
      : DEFAULT_MARKET_TTL_MS;

  const force = opts?.force === true;
  const now = Date.now();

  if (!force && cache && now - cache.at < ttlMs) return cache.snapshot;
  if (!force && inflight) return inflight;

  const impl = opts?.fetchImpl ?? globalThis.fetch;

  const pending: Promise<MarketSnapshot> = (async (): Promise<MarketSnapshot> => {
    try {
      const snapshot = await fetchMarketSnapshot(impl);
      cache = { at: Date.now(), snapshot };
      return snapshot;
    } finally {
      inflight = null;
    }
  })();

  inflight = pending;
  return pending;
}