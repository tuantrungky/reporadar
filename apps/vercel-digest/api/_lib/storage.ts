import { list, put } from '@vercel/blob';

export interface StorageDeps {
  listBlobs?: typeof list;
  putBlob?: typeof put;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
}

export interface UpstashConfig {
  url: string;
  token: string;
}

export interface UpstashPipelineItem {
  result?: unknown;
  error?: string;
}

export interface WriteStorageOptions {
  contentType?: string;
  fallbackUrl?: string;
  ttlSeconds?: number;
}

export interface WriteStorageResult {
  ok: boolean;
  url: string;
  backend: 'upstash' | 'blob' | 'none';
}

const ARCHIVE_TTL_SECONDS = 90 * 24 * 60 * 60; // 90 days for */archive/* keys
const BLOB_MISS_TTL_MS = 15 * 60_000;
const MAX_BLOB_MISS_ENTRIES = 500;
const BLOB_ERROR_COOLDOWN_MS = 30 * 60_000;

let cachedBlobBaseUrl: string | null = null;
const blobMissCache = new Map<string, number>();
let blobBlockedUntil = 0;

export function resetStorageCacheForTests(): void {
  cachedBlobBaseUrl = null;
  blobMissCache.clear();
  blobBlockedUntil = 0;
}

function recordBlobMiss(pathname: string, now: number): void {
  if (blobMissCache.size >= MAX_BLOB_MISS_ENTRIES) {
    const oldest = blobMissCache.keys().next().value;
    if (oldest !== undefined) blobMissCache.delete(oldest);
  }
  blobMissCache.set(pathname, now + BLOB_MISS_TTL_MS);
}

export function docRedisKey(pathname: string): string {
  return `tradar:doc:${pathname}`;
}

export function resolveUpstashConfig(
  env: Record<string, string | undefined> = process.env,
): UpstashConfig | null {
  const url = (env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '').trim().replace(/\/+$/, '');
  const token = (env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '').trim();
  if (!url || !token) return null;
  if (!/^https:\/\//i.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(url)) {
    return null;
  }
  return { url, token };
}

/**
 * Returns Upstash config when Upstash env vars are set AND no legacy Blob test
 * mocks (`listBlobs` / `putBlob`) explicitly override the backend.
 */
export function shouldUseUpstash(deps: StorageDeps = {}): UpstashConfig | null {
  if (deps.listBlobs || deps.putBlob) return null;
  return resolveUpstashConfig(deps.env ?? process.env);
}

export function hasAnyStorageConfigured(deps: StorageDeps = {}): boolean {
  const env = deps.env ?? process.env;
  if (shouldUseUpstash(deps)) return true;
  return Boolean(deps.listBlobs || deps.putBlob || env.BLOB_READ_WRITE_TOKEN);
}

export async function upstashCommand<T = unknown>(
  cfg: UpstashConfig,
  command: Array<string | number>,
  fetchFn: typeof fetch = fetch,
): Promise<T> {
  const res = await fetchFn(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Upstash HTTP ${res.status}`);
  }
  const data = (await res.json()) as UpstashPipelineItem;
  if (data.error) {
    throw new Error(`Upstash error: ${data.error}`);
  }
  return data.result as T;
}

export async function upstashPipeline(
  cfg: UpstashConfig,
  commands: Array<Array<string | number>>,
  fetchFn: typeof fetch = fetch,
): Promise<UpstashPipelineItem[]> {
  if (commands.length === 0) return [];
  const res = await fetchFn(`${cfg.url}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commands),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Upstash pipeline HTTP ${res.status}`);
  }
  const data = (await res.json()) as unknown;
  if (!Array.isArray(data)) {
    throw new Error('Upstash pipeline returned non-array response');
  }
  return data as UpstashPipelineItem[];
}

function defaultTtlForPath(pathname: string, explicit?: number): number | undefined {
  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0) {
    return Math.trunc(explicit);
  }
  if (pathname.includes('/archive/')) {
    return ARCHIVE_TTL_SECONDS;
  }
  return undefined;
}

function rememberBlobOrigin(blobUrl: string): void {
  try {
    const parsed = new URL(blobUrl);
    if (parsed.protocol === 'https:') {
      cachedBlobBaseUrl = parsed.origin;
    }
  } catch {
    // ignore invalid URL
  }
}

function getKnownBlobBaseUrl(env: Record<string, string | undefined>): string | null {
  const explicit = (env.BLOB_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (explicit && /^https:\/\//i.test(explicit)) return explicit;
  return cachedBlobBaseUrl;
}

async function readResponseAsText(res: Response): Promise<string> {
  if (typeof res.text === 'function') return res.text();
  if (typeof res.json === 'function') return JSON.stringify(await res.json());
  return '';
}

async function readFromBlobFallback(
  pathname: string,
  deps: StorageDeps,
): Promise<string | null> {
  const env = deps.env ?? process.env;
  const fetchFn = deps.fetchImpl ?? fetch;

  // When a test supplies an explicit listBlobs mock, always use it directly.
  if (deps.listBlobs) {
    const listing = await deps.listBlobs({ prefix: pathname, limit: 5 });
    const blob = listing.blobs.find((b) => b.pathname === pathname);
    if (!blob) return null;
    const res = await fetchFn(blob.url, { cache: 'no-store' });
    if (!res.ok) return null;
    return readResponseAsText(res);
  }

  if (!env.BLOB_READ_WRITE_TOKEN && !env.BLOB_PUBLIC_BASE_URL) {
    return null;
  }

  // Zero-list() direct URL fetch when base URL is configured or learned
  const knownBase = getKnownBlobBaseUrl(env);
  if (knownBase) {
    const directRes = await fetchFn(`${knownBase}/${pathname}`, { cache: 'no-store' });
    if (directRes.ok) return readResponseAsText(directRes);
    if (directRes.status === 404) return null;
    // On unexpected error (e.g. stale origin), fall through once to list()
  }

  if (!env.BLOB_READ_WRITE_TOKEN) return null;

  const listing = await list({ prefix: pathname, limit: 3 });
  const blob = listing.blobs.find((b) => b.pathname === pathname);
  if (!blob) return null;
  rememberBlobOrigin(blob.url);
  const res = await fetchFn(blob.url, { cache: 'no-store' });
  if (!res.ok) return null;
  return readResponseAsText(res);
}

export async function readStorageText(
  pathname: string,
  deps: StorageDeps = {},
): Promise<string | null> {
  const env = deps.env ?? process.env;
  const fetchFn = deps.fetchImpl ?? fetch;
  const upstash = shouldUseUpstash(deps);

  if (upstash) {
    const cached = await upstashCommand<string | null>(upstash, ['GET', docRedisKey(pathname)], fetchFn);
    if (typeof cached === 'string') {
      return cached;
    }

    // One-time read-through backfill from legacy Vercel Blob if token is still present
    const disableFallback = (env.DISABLE_BLOB_FALLBACK || '').toLowerCase() === 'true';
    const now = Date.now();
    const cachedMissUntil = blobMissCache.get(pathname);
    if (cachedMissUntil !== undefined && cachedMissUntil <= now) {
      blobMissCache.delete(pathname);
    }
    const isMissCached = cachedMissUntil !== undefined && cachedMissUntil > now;
    if (
      !disableFallback &&
      now >= blobBlockedUntil &&
      !isMissCached &&
      (env.BLOB_READ_WRITE_TOKEN || env.BLOB_PUBLIC_BASE_URL)
    ) {
      try {
        const legacyText = await readFromBlobFallback(pathname, {
          fetchImpl: fetchFn,
          env,
        });
        if (typeof legacyText === 'string') {
          blobMissCache.delete(pathname);
          const ttl = defaultTtlForPath(pathname);
          const cmd: Array<string | number> = ['SET', docRedisKey(pathname), legacyText];
          if (ttl) cmd.push('EX', ttl);
          await upstashCommand(upstash, cmd, fetchFn).catch(() => {});
          return legacyText;
        }
        recordBlobMiss(pathname, now);
      } catch {
        // Circuit breaker: back off Blob calls on error (e.g. Hobby quota exceeded)
        blobBlockedUntil = Date.now() + BLOB_ERROR_COOLDOWN_MS;
      }
    }
    return null;
  }

  return readFromBlobFallback(pathname, deps);
}

export async function readStorageJson<T = unknown>(
  pathname: string,
  deps: StorageDeps = {},
): Promise<T | null> {
  const text = await readStorageText(pathname, deps);
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function writeStorageText(
  pathname: string,
  content: string,
  opts: WriteStorageOptions = {},
  deps: StorageDeps = {},
): Promise<WriteStorageResult> {
  const env = deps.env ?? process.env;
  const fetchFn = deps.fetchImpl ?? fetch;
  const upstash = shouldUseUpstash(deps);
  const ttl = defaultTtlForPath(pathname, opts.ttlSeconds);

  if (upstash) {
    const cmd: Array<string | number> = ['SET', docRedisKey(pathname), content];
    if (ttl) cmd.push('EX', ttl);
    await upstashCommand(upstash, cmd, fetchFn);
    blobMissCache.delete(pathname);
    return {
      ok: true,
      url: opts.fallbackUrl || `https://upstash.local/${pathname}`,
      backend: 'upstash',
    };
  }

  if (deps.putBlob || env.BLOB_READ_WRITE_TOKEN) {
    const putFn = deps.putBlob ?? put;
    const putOpts = {
      access: 'public' as const,
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: opts.contentType || 'application/json; charset=utf-8',
    };
    const putRes = await putFn(pathname, content, putOpts);
    if (!deps.putBlob && putRes?.url) {
      rememberBlobOrigin(putRes.url);
    }
    blobMissCache.delete(pathname);
    return {
      ok: true,
      url: putRes.url,
      backend: 'blob',
    };
  }

  return {
    ok: false,
    url: opts.fallbackUrl || '',
    backend: 'none',
  };
}
