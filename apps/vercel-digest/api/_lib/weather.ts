export interface WeatherSnapshot {
  fetched_at: string;
  city: string;
  region: string | null;
  country: string | null;
  lat: number;
  lon: number;
  location_source: 'gps' | 'ip' | 'vercel_geo' | 'default';
  temp_c: number;
  feels_like_c: number | null;
  temp_min_c: number | null;
  temp_max_c: number | null;
  humidity_pct: number | null;
  wind_kmh: number | null;
  weather_code: number;
  condition_vi: string;
  icon: 'sun' | 'moon' | 'partly-cloudy' | 'cloud' | 'fog' | 'rain' | 'storm';
  is_day: boolean;
  stale?: boolean;
}

export interface FetchWeatherOptions {
  lat?: number;
  lon?: number;
  city?: string;
  region?: string | null;
  country?: string | null;
  clientIp?: string;
  locationSource?: WeatherSnapshot['location_source'];
  force?: boolean;
  ttlMs?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const STALE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 64;

const DEFAULT_LOCATION = {
  lat: 21.0285,
  lon: 105.8542,
  city: 'Hà Nội',
  region: 'Hà Nội',
  country: 'VN',
  location_source: 'default',
} as const;

interface CacheEntry {
  expiresAt: number;
  snapshot: WeatherSnapshot;
}

const weatherCache = new Map<string, CacheEntry>();
const staleWeatherCache = new Map<string, CacheEntry>();

export function resetWeatherCache(): void {
  weatherCache.clear();
  staleWeatherCache.clear();
}

export function describeWmoCodeVi(
  code: number,
  isDay = true,
): { condition_vi: string; icon: WeatherSnapshot['icon'] } {
  switch (code) {
    case 0:
      return { condition_vi: 'Trời quang', icon: isDay ? 'sun' : 'moon' };
    case 1:
    case 2:
      return { condition_vi: 'Ít mây', icon: 'partly-cloudy' };
    case 3:
      return { condition_vi: 'Nhiều mây', icon: 'cloud' };
    case 45:
    case 48:
      return { condition_vi: 'Sương mù', icon: 'fog' };
    case 51:
    case 53:
    case 55:
    case 56:
    case 57:
      return { condition_vi: 'Mưa phùn', icon: 'rain' };
    case 61:
    case 63:
    case 65:
    case 66:
    case 67:
    case 80:
    case 81:
    case 82:
      return { condition_vi: 'Mưa', icon: 'rain' };
    case 71:
    case 73:
    case 75:
    case 77:
    case 85:
    case 86:
      return { condition_vi: 'Tuyết rơi', icon: 'cloud' };
    case 95:
    case 96:
    case 99:
      return { condition_vi: 'Giông bão', icon: 'storm' };
    default:
      return { condition_vi: 'Có mây', icon: 'partly-cloudy' };
  }
}

function parseIpv4(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    out.push(n);
  }
  return out;
}

function isPublicIpv4(ip: string): boolean {
  const g = parseIpv4(ip);
  if (!g) return false;
  const [a, b] = g;
  if (a === 0) return false;
  if (a === 10) return false;
  if (a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 169 && b === 254) return false;
  if (a === 192 && b === 168) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a >= 224) return false; // multicast / reserved
  return true;
}

function parseSegments(segments: string[]): number[] | null {
  const out: number[] = [];
  for (const seg of segments) {
    if (seg === '') continue;
    if (seg.includes('.')) {
      const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(seg);
      if (!m) return null;
      const nums = m.slice(1).map(Number);
      if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
      out.push(((nums[0] << 8) | nums[1]) & 0xffff, ((nums[2] << 8) | nums[3]) & 0xffff);
      continue;
    }
    if (!/^[0-9a-f]{1,4}$/i.test(seg)) return null;
    out.push(parseInt(seg, 16));
  }
  return out;
}

function expandIpv6(addr: string): number[] | null {
  const base = addr.split('%')[0];
  if (!base || !/^[0-9a-f:.]+$/i.test(base)) return null;
  const chunks = base.split('::');
  if (chunks.length > 2) return null;
  if (chunks.length === 2) {
    const left = parseSegments(chunks[0].split(':'));
    const right = parseSegments(chunks[1].split(':'));
    if (!left || !right) return null;
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    return [...left, ...new Array<number>(missing).fill(0), ...right];
  }
  const groups = parseSegments(base.split(':'));
  if (!groups || groups.length !== 8) return null;
  return groups;
}

function isPublicIpv6(ip: string): boolean {
  const g = expandIpv6(ip);
  if (!g) return false;
  const first = g[0];
  if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local (fc, fd)
  if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if (g.every((v) => v === 0)) return false; // unspecified / loopback family
  return true;
}

export function isPublicIp(rawIp: string | undefined | null): boolean {
  if (typeof rawIp !== 'string') return false;
  const ip = rawIp.trim().toLowerCase();
  if (!ip) return false;
  if (ip === 'unknown' || ip === 'localhost' || ip === '::1') return false;
  if (ip.includes(':')) return isPublicIpv6(ip);
  return isPublicIpv4(ip);
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function toNullableString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function fetchJson<T>(url: string, timeoutMs: number, fetchImpl: typeof fetch): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        accept: 'application/json',
        'user-agent': 'RepoRadar-weather-widget/1.0',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText || ''}`.trim());
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function reverseGeocodeCity(
  lat: number,
  lon: number,
  fetchImpl: typeof fetch,
): Promise<string> {
  const url =
    `https://api.bigdatacloud.net/data/reverse-geocode-client` +
    `?latitude=${lat}&longitude=${lon}&localityLanguage=vi`;
  try {
    const data = await fetchJson<Record<string, unknown>>(url, 3500, fetchImpl);
    const candidates = [data.city, data.locality, data.principalSubdivision];
    for (const candidate of candidates) {
      const name = toNullableString(candidate);
      if (name) return name;
    }
    return 'Vị trí của bạn';
  } catch {
    return 'Vị trí của bạn';
  }
}

interface IpWhoResponse {
  success?: boolean;
  latitude?: number;
  longitude?: number;
  city?: string;
  region?: string;
  country?: string;
  country_code?: string;
}

interface ResolvedIpLocation {
  lat: number;
  lon: number;
  city: string;
  region: string | null;
  country: string | null;
}

async function resolveByIp(
  clientIp: string | undefined,
  fetchImpl: typeof fetch,
): Promise<ResolvedIpLocation | null> {
  const trimmed = typeof clientIp === 'string' ? clientIp.trim() : '';
  const path = isPublicIp(trimmed) ? encodeURIComponent(trimmed) : '';
  const url = `https://ipwho.is/${path}`;
  try {
    const data = await fetchJson<IpWhoResponse>(url, 4000, fetchImpl);
    const lat = toFiniteNumber(data.latitude);
    const lon = toFiniteNumber(data.longitude);
    if (data.success !== false && lat !== null && lon !== null) {
      return {
        lat,
        lon,
        city: toNullableString(data.city) ?? 'Vị trí của bạn',
        region: toNullableString(data.region),
        country: toNullableString(data.country_code) ?? toNullableString(data.country),
      };
    }
  } catch {
    // fall through to default location
  }
  return null;
}

interface OpenMeteoResponse {
  current?: Record<string, unknown>;
  daily?: Record<string, unknown>;
}

function cacheKey(lat: number, lon: number, city: string): string {
  return `${lat.toFixed(2)},${lon.toFixed(2)}:${city}`;
}

function readCache(key: string, now: number): WeatherSnapshot | null {
  const hit = weatherCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= now) {
    weatherCache.delete(key);
    return null;
  }
  return hit.snapshot;
}

function staleKey(lat: number, lon: number): string {
  return `${lat.toFixed(1)},${lon.toFixed(1)}`;
}

function readStale(key: string, now: number): WeatherSnapshot | null {
  const hit = staleWeatherCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= now) {
    staleWeatherCache.delete(key);
    return null;
  }
  return { ...hit.snapshot, stale: true };
}

function writeCache(key: string, snapshot: WeatherSnapshot, ttlMs: number, now: number): void {
  if (ttlMs <= 0) return;
  if (weatherCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = weatherCache.keys().next();
    if (!oldest.done) weatherCache.delete(oldest.value);
  }
  weatherCache.set(key, { expiresAt: now + ttlMs, snapshot });
  const sKey = staleKey(snapshot.lat, snapshot.lon);
  if (staleWeatherCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = staleWeatherCache.keys().next();
    if (!oldest.done) staleWeatherCache.delete(oldest.value);
  }
  staleWeatherCache.set(sKey, { expiresAt: now + STALE_TTL_MS, snapshot });
}

export async function fetchWeatherSnapshot(
  opts: FetchWeatherOptions = {},
): Promise<WeatherSnapshot> {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch không khả dụng trong môi trường hiện tại (cần Node 20+).');
  }

  const now = Date.now();
  const ttlMs =
    typeof opts.ttlMs === 'number' && Number.isFinite(opts.ttlMs) && opts.ttlMs >= 0
      ? opts.ttlMs
      : DEFAULT_TTL_MS;
  const force = opts.force === true;

  let lat: number;
  let lon: number;
  let city: string;
  let region: string | null;
  let country: string | null;
  let locationSource: WeatherSnapshot['location_source'];

  const rawLat = opts.lat;
  const rawLon = opts.lon;
  const hasValidCoords =
    typeof rawLat === 'number' &&
    Number.isFinite(rawLat) &&
    rawLat >= -90 &&
    rawLat <= 90 &&
    typeof rawLon === 'number' &&
    Number.isFinite(rawLon) &&
    rawLon >= -180 &&
    rawLon <= 180;

  if (hasValidCoords) {
    lat = rawLat as number;
    lon = rawLon as number;
    locationSource = opts.locationSource ?? 'gps';
    city = toNullableString(opts.city) ?? '';
    region = toNullableString(opts.region);
    country = toNullableString(opts.country);
    if (!city) {
      city = await reverseGeocodeCity(lat, lon, fetchImpl);
    }
  } else {
    const geo = await resolveByIp(opts.clientIp, fetchImpl);
    if (geo) {
      lat = geo.lat;
      lon = geo.lon;
      city = geo.city;
      region = geo.region;
      country = geo.country;
      locationSource = 'ip';
    } else {
      lat = DEFAULT_LOCATION.lat;
      lon = DEFAULT_LOCATION.lon;
      city = DEFAULT_LOCATION.city;
      region = DEFAULT_LOCATION.region;
      country = DEFAULT_LOCATION.country;
      locationSource = DEFAULT_LOCATION.location_source;
    }
  }

  const key = cacheKey(lat, lon, city);
  const sKey = staleKey(lat, lon);
  if (!force) {
    const cached = readCache(key, now);
    if (cached) return cached;
  }

  const url =
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${lat}&longitude=${lon}` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day' +
    '&daily=temperature_2m_max,temperature_2m_min' +
    '&timezone=auto&forecast_days=1';

  let data: OpenMeteoResponse;
  try {
    data = await fetchJson<OpenMeteoResponse>(url, 4000, fetchImpl);
  } catch (err) {
    const fallback = readStale(sKey, now);
    if (fallback) return fallback;
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Không lấy được thời tiết từ Open-Meteo: ${reason}`);
  }

  const current = data.current;
  if (!current || typeof current !== 'object') {
    throw new Error('Open-Meteo trả về dữ liệu không hợp lệ: thiếu trường "current".');
  }

  const tempC = toFiniteNumber(current.temperature_2m);
  if (tempC === null) {
    throw new Error('Open-Meteo trả về dữ liệu không hợp lệ: thiếu nhiệt độ hiện tại.');
  }

  const weatherCodeRaw = toFiniteNumber(current.weather_code);
  const weatherCode = weatherCodeRaw === null ? -1 : Math.round(weatherCodeRaw);

  const daily = data.daily && typeof data.daily === 'object' ? data.daily : {};
  const maxRaw = Array.isArray(daily.temperature_2m_max) ? daily.temperature_2m_max[0] : undefined;
  const minRaw = Array.isArray(daily.temperature_2m_min) ? daily.temperature_2m_min[0] : undefined;

  const isDayRaw = current.is_day;
  const isDay =
    typeof isDayRaw === 'boolean'
      ? isDayRaw
      : toFiniteNumber(isDayRaw) === null
        ? true
        : toFiniteNumber(isDayRaw)! !== 0;

  const described = describeWmoCodeVi(weatherCode, isDay);

  const snapshot: WeatherSnapshot = {
    fetched_at: new Date(now).toISOString(),
    city,
    region,
    country,
    lat,
    lon,
    location_source: locationSource,
    temp_c: tempC,
    feels_like_c: toFiniteNumber(current.apparent_temperature),
    temp_min_c: toFiniteNumber(minRaw),
    temp_max_c: toFiniteNumber(maxRaw),
    humidity_pct: toFiniteNumber(current.relative_humidity_2m),
    wind_kmh: toFiniteNumber(current.wind_speed_10m),
    weather_code: weatherCode,
    condition_vi: described.condition_vi,
    icon: described.icon,
    is_day: isDay,
  };

  writeCache(key, snapshot, ttlMs, now);
  return snapshot;
}