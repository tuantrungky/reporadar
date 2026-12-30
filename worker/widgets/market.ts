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

export interface MarketSnapshot {
  fetched_at: string;
  vcb_usd: {
    buy_cash: number | null;
    buy_transfer: number | null;
    sell: number | null;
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

const USER_AGENT = 'RepoRadar/2.0';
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
  world: ['https://data-asg.goldprice.org/dbXRates/USD'],
  worldGoldApi: 'https://api.gold-api.com/price/XAU',
  worldSilverApi: 'https://api.gold-api.com/price/XAG',
  vnSilver: ['https://giabac.vn'],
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

/**
 * Parse Vietcombank `<Exrate CurrencyCode="USD" .../>` XML.
 * Attribute order is irrelevant; `<DateTime>` may live anywhere in the doc.
 */
export function parseVcbUsdXml(xml: string): MarketSnapshot['vcb_usd'] {
  if (typeof xml !== 'string' || xml.length === 0) return null;

  const tagRe = /<exrate\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  let usd: { buy: number | null; transfer: number | null; sell: number | null } | null = null;

  while ((match = tagRe.exec(xml)) !== null) {
    const tag = match[0];
    const code = (attr(tag, 'CurrencyCode') ?? attr(tag, 'CurrencyID') ?? '').toUpperCase();
    if (code !== 'USD') continue;

    const buy = parseNumber(attr(tag, 'Buy'));
    const transfer = parseNumber(attr(tag, 'Transfer'));
    const sell = parseNumber(attr(tag, 'Sell'));

    if (buy === null && transfer === null && sell === null) continue;

    usd = { buy, transfer, sell };
    break;
  }

  if (!usd) return null;

  const dt = /<datetime[^>]*>([\s\S]*?)<\/datetime>/i.exec(xml);
  const updatedAt = dt ? pickString(dt[1]) : null;

  return {
    buy_cash: usd.buy,
    buy_transfer: usd.transfer,
    sell: usd.sell,
    updated_at: updatedAt,
    source: 'Vietcombank',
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
export function parsePhuQuySilverHtml(html: string): MarketSnapshot['vn_silver'] {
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
      source: 'Phú Quý (giabac.vn)',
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

async function fetchText(url: string, fetchImpl: typeof fetch): Promise<string> {
  const res = await fetchImpl(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: '*/*',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return await res.text();
}

async function fetchJson(url: string, fetchImpl: typeof fetch): Promise<unknown> {
  const raw = await fetchText(url, fetchImpl);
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
): Promise<T | null> {
  for (const url of urls) {
    try {
      const raw = await fetchText(url, fetchImpl);
      const result = handle(raw);
      if (result !== null && result !== undefined) return result;
    } catch {
      /* try the next endpoint */
    }
  }
  return null;
}

async function loadVcb(fetchImpl: typeof fetch): Promise<MarketSnapshot['vcb_usd']> {
  return await tryUrls(ENDPOINTS.vcb, fetchImpl, parseVcbUsdXml);
}

async function loadSjc(fetchImpl: typeof fetch): Promise<MarketSnapshot['sjc_gold']> {
  const fromXml = await tryUrls(ENDPOINTS.sjcXml, fetchImpl, parseSjcXml);
  if (fromXml) return fromXml;

  for (const url of ENDPOINTS.sjcJson) {
    try {
      const payload = await fetchJson(url, fetchImpl);
      const parsed = parseSjcJson(payload);
      if (parsed) return parsed;
    } catch {
      /* ignore and continue */
    }
  }
  return null;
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
  return await tryUrls(ENDPOINTS.vnSilver, fetchImpl, parsePhuQuySilverHtml);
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

  const [vcbRes, sjcRes, worldRes, silverRes] = await Promise.allSettled([
    loadVcb(impl),
    loadSjc(impl),
    loadWorld(impl),
    loadVnSilver(impl),
  ]);

  const vcb = settled(vcbRes);
  const sjc = settled(sjcRes);
  const world = settled(worldRes);
  const vnSilver = settled(silverRes);

  const usdOz = world?.xau_usd_oz ?? null;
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
    sjc_gold: sjc,
    world_gold:
      world && usdOz !== null
        ? {
            usd_oz: usdOz,
            change_pct: world.xau_change_pct,
            vnd_per_luong: goldVndPerLuong,
            spread_vs_sjc: spreadVsSjc,
            source: world.source,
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