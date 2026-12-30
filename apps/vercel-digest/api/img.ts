import { isIP } from 'node:net';
import { lookup as dnsLookup } from 'node:dns/promises';

export interface ImageProxyDeps {
  fetchImpl?: typeof fetch;
  dnsLookup?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
  maxBytes?: number;
}

const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const BLOCKED_HOST_SUFFIXES = ['localhost', 'local', 'internal', 'arpa'] as const;
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return true;
  const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (octets.some((n) => n < 0 || n > 255)) return true;
  const [a, b, c] = octets as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  let s = ip.trim().toLowerCase();
  const zoneIdx = s.indexOf('%');
  if (zoneIdx !== -1) s = s.slice(0, zoneIdx);
  if (!s) return true;

  // Embedded IPv4 in IPv6 (e.g. ::ffff:127.0.0.1)
  const lastColon = s.lastIndexOf(':');
  if (lastColon !== -1 && s.slice(lastColon + 1).includes('.')) {
    const v4 = s.slice(lastColon + 1);
    return isPrivateIpv4(v4);
  }

  if (s === '::' || s === '::1') return true;
  if (s.startsWith('fc') || s.startsWith('fd')) return true; // fc00::/7 ULA
  if (
    s.startsWith('fe8') ||
    s.startsWith('fe9') ||
    s.startsWith('fea') ||
    s.startsWith('feb')
  ) {
    return true; // fe80::/10 link-local
  }
  if (s.startsWith('ff')) return true; // multicast
  if (s.startsWith('2001:db8:')) return true; // documentation
  return false;
}

export function isBlockedIp(ip: string): boolean {
  const fam = isIP(ip);
  if (fam === 4) return isPrivateIpv4(ip);
  if (fam === 6) return isPrivateIpv6(ip);
  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return true;
  if (BLOCKED_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))) return true;
  if (host === 'metadata.google.internal' || host === 'metadata') return true;
  if (isIP(host) !== 0) return isBlockedIp(host);
  return false;
}

async function defaultDnsLookup(hostname: string): Promise<string[]> {
  const records = await dnsLookup(hostname, { all: true, verbatim: true });
  return records.map((r) => r.address);
}

async function validatePublicHttpsUrl(
  raw: string,
  lookupFn: (hostname: string) => Promise<string[]>,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('INVALID_URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('BLOCKED_PROTOCOL');
  }
  if (parsed.username || parsed.password) {
    throw new Error('INVALID_URL');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostname(host)) {
    throw new Error('BLOCKED_PRIVATE_HOST');
  }
  if (isIP(host) === 0) {
    const ips = await lookupFn(host);
    if (ips.length === 0) throw new Error('DNS_BLOCKED');
    for (const ip of ips) {
      if (isBlockedIp(ip)) throw new Error('DNS_BLOCKED');
    }
  }
  return parsed;
}

function errResponse(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function readBoundedBytes(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  const contentLengthRaw = res.headers.get('content-length');
  if (contentLengthRaw) {
    const contentLength = Number.parseInt(contentLengthRaw, 10);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      return null;
    }
  }
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.byteLength > maxBytes ? null : buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export async function handleImageProxyRequest(
  request: Request,
  deps: ImageProxyDeps = {},
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return errResponse('Method Not Allowed', 405);
  }

  const reqUrl = new URL(request.url);
  const targetParam = (reqUrl.searchParams.get('url') || '').trim();
  if (!targetParam || targetParam.length > 2048) {
    return errResponse('Missing or invalid url parameter', 400);
  }

  const lookupFn = deps.dnsLookup ?? defaultDnsLookup;
  const fetchFn = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = deps.maxBytes ?? DEFAULT_MAX_BYTES;

  let currentUrl: URL;
  try {
    currentUrl = await validatePublicHttpsUrl(targetParam, lookupFn);
  } catch (err) {
    const code = err instanceof Error ? err.message : 'INVALID_URL';
    return errResponse(code, code === 'INVALID_URL' ? 400 : 403);
  }

  let upstream: Response | null = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    try {
      upstream = await fetchFn(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          Referer: `https://${currentUrl.host}/`,
        },
      });
    } catch {
      return errResponse('Failed to fetch upstream image', 502);
    }

    if (REDIRECT_STATUSES.has(upstream.status)) {
      const location = upstream.headers.get('location');
      if (!location || hop >= MAX_REDIRECTS) {
        return errResponse('Too many redirects', 502);
      }
      try {
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = await validatePublicHttpsUrl(nextUrl, lookupFn);
      } catch (err) {
        const code = err instanceof Error ? err.message : 'BLOCKED_PRIVATE_HOST';
        return errResponse(code, 403);
      }
      continue;
    }
    break;
  }

  if (!upstream || !upstream.ok) {
    return errResponse(`Upstream HTTP ${upstream?.status ?? 502}`, 502);
  }

  const rawContentType = (upstream.headers.get('content-type') || '').split(';')[0]!.trim().toLowerCase();
  if (!rawContentType.startsWith('image/') || rawContentType === 'image/svg+xml') {
    return errResponse('Unsupported content type', 415);
  }

  const bytes = await readBoundedBytes(upstream, maxBytes);
  if (!bytes || bytes.byteLength === 0) {
    return errResponse('Image empty or exceeds size limit', 413);
  }

  return new Response(request.method === 'HEAD' ? null : (bytes as unknown as BodyInit), {
    status: 200,
    headers: {
      'Content-Type': rawContentType,
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  return handleImageProxyRequest(request);
}
