const SAFE_HOST_PATTERN = /^[A-Za-z0-9.-]+(?::\d{1,5})?$/;

/**
 * Resolves the canonical site origin without blindly reflecting untrusted
 * X-Forwarded-Host / Host headers into cached HTML or RSS feeds.
 */
export function resolveSafeOrigin(request: Request, fallback = 'https://reporadar.vercel.app'): string {
  const envProdHost = (process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || '').trim();
  if (envProdHost && SAFE_HOST_PATTERN.test(envProdHost)) {
    return `https://${envProdHost}`;
  }

  try {
    const reqUrl = new URL(request.url);
    if (reqUrl.hostname && SAFE_HOST_PATTERN.test(reqUrl.host)) {
      const proto = reqUrl.protocol === 'http:' ? 'http:' : 'https:';
      return `${proto}//${reqUrl.host}`;
    }
  } catch {
    // ignore malformed URL
  }

  return fallback;
}
