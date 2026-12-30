export interface DedupFetchOptions extends RequestInit {
  /** Cache TTL in milliseconds (defaults to 15_000ms). */
  ttlMs?: number;
  /** When true, bypasses both the in-flight map and the response cache. */
  bypassCache?: boolean;
}

interface CacheEntry {
  expiresAt: number;
  data: unknown;
}

const DEFAULT_TTL_MS = 15_000;
const inFlight = new Map<string, Promise<unknown>>();
const responseCache = new Map<string, CacheEntry>();

function shouldBypass(url: string, bypassCache?: boolean): boolean {
  if (bypassCache) return true;
  return /[?&]refresh=1(?:&|$)/.test(url);
}

export async function fetchJsonDedup<T>(
  url: string,
  options: DedupFetchOptions = {},
): Promise<T> {
  const { ttlMs = DEFAULT_TTL_MS, bypassCache, ...init } = options;
  const method = (init.method ?? 'GET').toUpperCase();
  const bypass = method !== 'GET' || shouldBypass(url, bypassCache);
  const hasAbortSignal = Boolean(init.signal);

  // If caller passes an AbortSignal or requests bypass, run directly without sharing abort state.
  if (bypass || hasAbortSignal) {
    const res = await fetch(url, init);
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    const json = (await res.json()) as T;
    if (method === 'GET' && !hasAbortSignal && ttlMs > 0) {
      responseCache.set(url, { expiresAt: Date.now() + ttlMs, data: json });
    }
    return json;
  }

  const now = Date.now();
  const cached = responseCache.get(url);
  if (cached && cached.expiresAt > now) {
    return cached.data as T;
  }

  const pending = inFlight.get(url);
  if (pending) {
    return pending as Promise<T>;
  }

  const task = (async () => {
    try {
      const res = await fetch(url, init);
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`) as Error & { status?: number };
        err.status = res.status;
        throw err;
      }
      const json = (await res.json()) as T;
      if (ttlMs > 0) {
        responseCache.set(url, { expiresAt: Date.now() + ttlMs, data: json });
      }
      return json;
    } finally {
      inFlight.delete(url);
    }
  })();

  inFlight.set(url, task);
  return task;
}

export function clearDedupFetchCache(urlPrefix?: string): void {
  if (!urlPrefix) {
    responseCache.clear();
    inFlight.clear();
    return;
  }
  for (const key of responseCache.keys()) {
    if (key.startsWith(urlPrefix)) responseCache.delete(key);
  }
}
