import { isIP } from 'node:net';
import { lookup as dnsLookup } from 'node:dns/promises';

export type SafeFetchErrorCode =
  | 'INVALID_URL'
  | 'BLOCKED_PROTOCOL'
  | 'BLOCKED_PRIVATE_HOST'
  | 'DNS_BLOCKED'
  | 'TOO_MANY_REDIRECTS'
  | 'TIMEOUT'
  | 'RESPONSE_TOO_LARGE'
  | 'HTTP_ERROR'
  | 'NETWORK_ERROR';

export class SafeFetchError extends Error {
  readonly code: SafeFetchErrorCode;
  readonly status?: number;
  readonly url?: string;

  constructor(code: SafeFetchErrorCode, message: string, status?: number, url?: string) {
    super(message);
    this.name = 'SafeFetchError';
    this.code = code;
    if (status !== undefined) this.status = status;
    if (url !== undefined) this.url = url;
  }
}

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  dnsLookup?: (hostname: string) => Promise<string[]>;
  skipDnsCheck?: boolean;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 3;

const BLOCKED_HOST_SUFFIXES = ['localhost', 'local', 'internal', 'arpa'] as const;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function intToIpv4(value: number): string {
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ].join('.');
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return true;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return true;
    const n = Number(part);
    if (n > 255) return true;
    octets.push(n);
  }
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8 "this host"
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224 && a <= 239) return true; // 224.0.0.0/4 multicast
  if (a >= 240) return true; // 240.0.0.0/4 reserved + broadcast
  return false;
}

function parseIpv6Groups(input: string): number[] | null {
  let s = input.trim().toLowerCase();
  const zoneIdx = s.indexOf('%');
  if (zoneIdx !== -1) s = s.slice(0, zoneIdx);
  if (s === '') return null;

  const parsePart = (part: string): number[] | null => {
    if (part === '') return null;
    if (part.includes('.')) {
      if (isIP(part) !== 4) return null;
      const octets = part.split('.').map(Number);
      return [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
    }
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    return [Number.parseInt(part, 16)];
  };

  const parseSections = (str: string): number[] | null => {
    if (str === '') return [];
    const out: number[] = [];
    for (const part of str.split(':')) {
      const g = parsePart(part);
      if (g === null) return null;
      out.push(...g);
    }
    return out;
  };

  const dcIdx = s.indexOf('::');
  if (dcIdx !== -1 && s.indexOf('::', dcIdx + 2) !== -1) return null;

  if (dcIdx === -1) {
    const groups = parseSections(s);
    if (groups === null || groups.length !== 8) return null;
    return groups;
  }

  const left = parseSections(s.slice(0, dcIdx));
  const right = parseSections(s.slice(dcIdx + 2));
  if (left === null || right === null) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;
  const groups: number[] = [];
  groups.push(...left);
  for (let i = 0; i < missing; i += 1) groups.push(0);
  groups.push(...right);
  return groups;
}

function isPrivateIpv6(input: string): boolean {
  const groups = parseIpv6Groups(input);
  if (groups === null) return true;

  if (groups.every((g) => g === 0)) return true; // :: unspecified

  // ::1 loopback
  if (
    groups[7] === 1 &&
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0 &&
    groups[6] === 0
  ) {
    return true;
  }

  const g0 = groups[0];
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA (fc.. / fd..)
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast

  const prefixZero =
    groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0;

  // ::ffff:0:0/96 IPv4-mapped (dotted ::ffff:127.0.0.1 and hex ::ffff:7f00:1)
  if (prefixZero && groups[5] === 0xffff) {
    const v4 = intToIpv4(((groups[6] << 8) | groups[7]) >>> 0);
    return isPrivateIpv4(v4);
  }

  // ::/96 IPv4-compatible (e.g. ::127.0.0.1)
  if (prefixZero && groups[5] === 0 && (groups[6] !== 0 || groups[7] !== 0)) {
    const v4 = intToIpv4(((groups[6] << 8) | groups[7]) >>> 0);
    return isPrivateIpv4(v4);
  }

  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const trimmed = ip.trim();
  const family = isIP(trimmed);
  if (family === 4) return isPrivateIpv4(trimmed);
  if (family === 6) return isPrivateIpv6(trimmed);
  return true;
}

function parseInetAtonPart(part: string): number | null {
  if (/^0x[0-9a-f]+$/i.test(part)) {
    const v = Number.parseInt(part.slice(2), 16);
    return Number.isSafeInteger(v) && v >= 0 && v <= 0xffffffff ? v : null;
  }
  if (/^0[0-7]+$/.test(part)) {
    const v = Number.parseInt(part, 8);
    return Number.isSafeInteger(v) && v >= 0 && v <= 0xffffffff ? v : null;
  }
  if (/^(0|[1-9]\d*)$/.test(part)) {
    const v = Number(part);
    return Number.isSafeInteger(v) && v >= 0 && v <= 0xffffffff ? v : null;
  }
  return null;
}

/**
 * Parses integer, hex, octal, and shorthand IPv4 forms (e.g. 2130706433, 0x7f000001, 0177.0.0.1, 127.1).
 */
function parseNumericIpv4(host: string): string | null {
  if (!host) return null;
  const parts = host.split('.');
  if (parts.length < 1 || parts.length > 4) return null;

  const parsed: number[] = [];
  for (const part of parts) {
    const v = parseInetAtonPart(part);
    if (v === null) return null;
    parsed.push(v);
  }

  const last = parsed[parsed.length - 1];
  const maxLast = 2 ** (8 * (5 - parsed.length)) - 1;
  if (last > maxLast) return null;

  let value = 0;
  for (let i = 0; i < parsed.length - 1; i += 1) {
    if (parsed[i] > 255) return null;
    value = value * 256 + parsed[i];
  }
  for (let i = parsed.length - 1; i < 4; i += 1) {
    value *= 256;
  }
  value += last;
  return intToIpv4(value >>> 0);
}

function normalizeHost(hostname: string): string {
  let host = hostname.toLowerCase();
  while (host.endsWith('.')) host = host.slice(0, -1);
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  return host;
}

export function assertPublicHttpUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SafeFetchError('INVALID_URL', `Invalid URL: ${rawUrl}`);
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SafeFetchError(
      'BLOCKED_PROTOCOL',
      `Blocked protocol: ${url.protocol}`,
      undefined,
      url.toString(),
    );
  }

  if (url.username !== '' || url.password !== '') {
    throw new SafeFetchError(
      'INVALID_URL',
      'URLs with embedded credentials are not allowed',
      undefined,
      url.toString(),
    );
  }

  const host = normalizeHost(url.hostname);
  if (!host) {
    throw new SafeFetchError('INVALID_URL', 'URL has an empty hostname', undefined, url.toString());
  }

  for (const suffix of BLOCKED_HOST_SUFFIXES) {
    if (host === suffix || host.endsWith(`.${suffix}`)) {
      throw new SafeFetchError(
        'BLOCKED_PRIVATE_HOST',
        `Blocked hostname: ${host}`,
        undefined,
        url.toString(),
      );
    }
  }

  if (isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new SafeFetchError(
        'BLOCKED_PRIVATE_HOST',
        `Blocked IP literal: ${host}`,
        undefined,
        url.toString(),
      );
    }
    return url;
  }

  const numeric = parseNumericIpv4(host);
  if (numeric !== null) {
    if (isPrivateOrReservedIp(numeric)) {
      throw new SafeFetchError(
        'BLOCKED_PRIVATE_HOST',
        `Blocked numeric host: ${host} -> ${numeric}`,
        undefined,
        url.toString(),
      );
    }
    return url;
  }

  if (!host.includes('.')) {
    throw new SafeFetchError(
      'BLOCKED_PRIVATE_HOST',
      `Blocked single-label hostname: ${host}`,
      undefined,
      url.toString(),
    );
  }

  return url;
}

async function defaultDnsLookup(hostname: string): Promise<string[]> {
  const records = await dnsLookup(hostname, { all: true });
  return records.map((r) => r.address);
}

async function assertPublicHostDns(url: URL, options: SafeFetchOptions): Promise<void> {
  if (options.skipDnsCheck === true) return;
  const host = normalizeHost(url.hostname);
  if (isIP(host) !== 0 || parseNumericIpv4(host) !== null) return;

  const lookupFn = options.dnsLookup ?? defaultDnsLookup;
  let addresses: string[];
  try {
    addresses = await lookupFn(host);
  } catch {
    throw new SafeFetchError(
      'DNS_BLOCKED',
      `DNS resolution failed for host: ${host}`,
      undefined,
      url.toString(),
    );
  }

  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new SafeFetchError(
      'DNS_BLOCKED',
      `DNS resolution returned no addresses for host: ${host}`,
      undefined,
      url.toString(),
    );
  }

  for (const addr of addresses) {
    if (isPrivateOrReservedIp(addr)) {
      throw new SafeFetchError(
        'BLOCKED_PRIVATE_HOST',
        `Host ${host} resolves to blocked address: ${addr}`,
        undefined,
        url.toString(),
      );
    }
  }
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
}

async function cancelBody(body: ReadableStream<Uint8Array> | null | undefined): Promise<void> {
  if (body && typeof body.cancel === 'function') {
    try {
      await body.cancel();
    } catch {
      // ignore cancel failures
    }
  }
}

export async function safeFetchText(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<{ url: string; status: number; contentType: string; text: string }> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  let currentUrl = assertPublicHttpUrl(rawUrl);
  await assertPublicHostDns(currentUrl, options);

  let hops = 0;

  for (;;) {
    let timedOut = false;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    let res: Response;
    try {
      const init: RequestInit = {
        redirect: 'manual',
        signal: controller.signal,
      };
      if (options.headers) init.headers = options.headers;
      res = await fetchImpl(currentUrl.toString(), init);
    } catch (err) {
      if (timedOut || isAbortError(err)) {
        throw new SafeFetchError(
          'TIMEOUT',
          `Request timed out after ${timeoutMs}ms`,
          undefined,
          currentUrl.toString(),
        );
      }
      throw new SafeFetchError(
        'NETWORK_ERROR',
        `Network error fetching ${currentUrl.toString()}: ${err instanceof Error ? err.message : String(err)}`,
        undefined,
        currentUrl.toString(),
      );
    } finally {
      clearTimeout(timer);
    }

    if (REDIRECT_STATUSES.has(res.status)) {
      const location = res.headers.get('location');
      await cancelBody(res.body);
      if (!location) {
        throw new SafeFetchError(
          'HTTP_ERROR',
          'Redirect response without Location header',
          res.status,
          currentUrl.toString(),
        );
      }
      hops += 1;
      if (hops > maxRedirects) {
        throw new SafeFetchError(
          'TOO_MANY_REDIRECTS',
          `Too many redirects (max ${maxRedirects})`,
          undefined,
          currentUrl.toString(),
        );
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location, currentUrl);
      } catch {
        throw new SafeFetchError(
          'INVALID_URL',
          `Invalid redirect Location: ${location}`,
          res.status,
          currentUrl.toString(),
        );
      }
      currentUrl = assertPublicHttpUrl(nextUrl.toString());
      await assertPublicHostDns(currentUrl, options);
      continue;
    }

    if (!res.ok) {
      await cancelBody(res.body);
      throw new SafeFetchError(
        'HTTP_ERROR',
        `HTTP ${res.status} for ${currentUrl.toString()}`,
        res.status,
        currentUrl.toString(),
      );
    }

    const contentLength = res.headers.get('content-length');
    if (contentLength !== null) {
      const declared = Number(contentLength);
      if (Number.isFinite(declared) && declared > maxBytes) {
        await cancelBody(res.body);
        throw new SafeFetchError(
          'RESPONSE_TOO_LARGE',
          `Response exceeds maxBytes (${maxBytes})`,
          res.status,
          currentUrl.toString(),
        );
      }
    }

    let text: string;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let total = 0;
      let textAcc = '';
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > maxBytes) {
              await reader.cancel().catch(() => undefined);
              throw new SafeFetchError(
                'RESPONSE_TOO_LARGE',
                `Response exceeds maxBytes (${maxBytes})`,
                res.status,
                currentUrl.toString(),
              );
            }
            textAcc += decoder.decode(value, { stream: true });
          }
        }
      } catch (err) {
        if (err instanceof SafeFetchError) throw err;
        if (isAbortError(err)) {
          throw new SafeFetchError(
            'TIMEOUT',
            `Request timed out after ${timeoutMs}ms`,
            undefined,
            currentUrl.toString(),
          );
        }
        throw new SafeFetchError(
          'NETWORK_ERROR',
          `Network error reading body from ${currentUrl.toString()}: ${err instanceof Error ? err.message : String(err)}`,
          undefined,
          currentUrl.toString(),
        );
      }
      text = textAcc + decoder.decode();
    } else {
      let buffer: ArrayBuffer;
      try {
        buffer = await res.arrayBuffer();
      } catch (err) {
        if (isAbortError(err)) {
          throw new SafeFetchError(
            'TIMEOUT',
            `Request timed out after ${timeoutMs}ms`,
            undefined,
            currentUrl.toString(),
          );
        }
        throw new SafeFetchError(
          'NETWORK_ERROR',
          `Network error reading body from ${currentUrl.toString()}: ${err instanceof Error ? err.message : String(err)}`,
          undefined,
          currentUrl.toString(),
        );
      }
      if (buffer.byteLength > maxBytes) {
        throw new SafeFetchError(
          'RESPONSE_TOO_LARGE',
          `Response exceeds maxBytes (${maxBytes})`,
          res.status,
          currentUrl.toString(),
        );
      }
      text = new TextDecoder('utf-8').decode(buffer);
    }

    return {
      url: currentUrl.toString(),
      status: res.status,
      contentType: res.headers.get('content-type') ?? '',
      text,
    };
  }
}
