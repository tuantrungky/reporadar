import crypto from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import type { AuthMode } from '../config.js';

export const SESSION_COOKIE_NAME = 'radar_session';
export const DEFAULT_SESSION_TTL_SECONDS = 14 * 86_400;

/**
 * Constant-time secret comparison by hashing both inputs with SHA-256 first so
 * byte length mismatches never short-circuit timing.
 */
export function safeCompareSecret(provided: string, expected: string): boolean {
  const hashA = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Derives a dedicated HMAC signing key for session cookies from AUTH_PASS and
 * a persistent random server salt so the raw password is never used directly as
 * the JWT/cookie signing key.
 */
export function deriveSessionSigningKey(authPass: string, sessionSalt?: string): string {
  const salt = (sessionSalt ?? '').trim() || 'reporadar-session-kdf-v1';
  return crypto
    .createHmac('sha256', salt)
    .update(`session-v1:${authPass}`, 'utf8')
    .digest('hex');
}

function signPayload(encodedPayload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url');
}

export function createSessionToken(
  user: string,
  secret: string,
  ttlSeconds = DEFAULT_SESSION_TTL_SECONDS,
  nowMs = Date.now(),
): string {
  const exp = Math.floor(nowMs / 1000) + Math.max(60, Math.floor(ttlSeconds));
  const payload = Buffer.from(JSON.stringify({ u: user, exp }), 'utf8').toString('base64url');
  const sig = signPayload(payload, secret);
  return `${payload}.${sig}`;
}

export function verifySessionToken(
  token: string,
  secret: string,
  nowMs = Date.now(),
): { valid: boolean; user?: string } {
  if (!token || !secret) return { valid: false };
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx === token.length - 1) return { valid: false };
  const payload = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (sig.includes('.')) return { valid: false };

  const expectedSig = signPayload(payload, secret);
  if (!safeCompareSecret(sig, expectedSig)) return { valid: false };

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      u?: unknown;
      exp?: unknown;
    };
    if (typeof parsed.u !== 'string' || typeof parsed.exp !== 'number') {
      return { valid: false };
    }
    if (parsed.exp <= Math.floor(nowMs / 1000)) {
      return { valid: false };
    }
    return { valid: true, user: parsed.u };
  } catch {
    return { valid: false };
  }
}

export function parseCookieHeader(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader || !name) return null;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(eqIdx + 1).trim());
    }
  }
  return null;
}

export function extractClientIp(
  c: Context,
  options: { trustProxy?: boolean } = {},
): string {
  const rawSocketIp = (
    c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined
  )?.incoming?.socket?.remoteAddress;
  const socketIp = rawSocketIp ? rawSocketIp.replace(/^::ffff:/i, '').trim() : '';

  if (options.trustProxy) {
    const fwd = c.req.header('x-forwarded-for');
    if (fwd) {
      const first = fwd.split(',')[0]?.trim();
      if (first) return first;
    }
    const realIp = c.req.header('x-real-ip')?.trim();
    if (realIp) return realIp;
  }
  return socketIp || 'local';
}

export function isSameOriginWriteAllowed(c: Context): boolean {
  const method = c.req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  const origin = c.req.header('origin');
  if (!origin) return true; // non-browser CLI/same-origin requests without Origin header
  const host = c.req.header('host');
  if (!host) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    return originHost === host.toLowerCase();
  } catch {
    return false;
  }
}

interface RateLimitEntry {
  failures: number[];
  lockedUntil: number;
}

export class LoginRateLimiter {
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly lockMs: number;
  private readonly maxTrackedIps: number;
  private readonly entries = new Map<string, RateLimitEntry>();

  constructor(
    options: {
      maxAttempts?: number;
      windowMs?: number;
      lockMs?: number;
      maxTrackedIps?: number;
    } = {},
  ) {
    this.maxAttempts = options.maxAttempts ?? 5;
    this.windowMs = options.windowMs ?? 10 * 60_000;
    this.lockMs = options.lockMs ?? 10 * 60_000;
    this.maxTrackedIps = options.maxTrackedIps ?? 5000;
  }

  private pruneIfFull(nowMs: number): void {
    if (this.entries.size < this.maxTrackedIps) return;
    for (const [k, v] of this.entries) {
      if (v.lockedUntil <= nowMs && v.failures.every((t) => nowMs - t >= this.windowMs)) {
        this.entries.delete(k);
      }
    }
    while (this.entries.size >= this.maxTrackedIps) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  check(ip: string, nowMs = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const key = ip || 'local';
    const entry = this.entries.get(key);
    if (!entry) return { allowed: true, retryAfterSec: 0 };
    if (entry.lockedUntil > nowMs) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((entry.lockedUntil - nowMs) / 1000)),
      };
    }
    entry.failures = entry.failures.filter((t) => nowMs - t < this.windowMs);
    if (entry.failures.length === 0) {
      this.entries.delete(key);
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  recordFailure(ip: string, nowMs = Date.now()): { locked: boolean; retryAfterSec: number } {
    const key = ip || 'local';
    if (!this.entries.has(key)) {
      this.pruneIfFull(nowMs);
    }
    const entry = this.entries.get(key) ?? { failures: [], lockedUntil: 0 };
    entry.failures = entry.failures.filter((t) => nowMs - t < this.windowMs);
    entry.failures.push(nowMs);
    if (entry.failures.length >= this.maxAttempts) {
      entry.lockedUntil = nowMs + this.lockMs;
      entry.failures = [];
      this.entries.set(key, entry);
      return { locked: true, retryAfterSec: Math.max(1, Math.ceil(this.lockMs / 1000)) };
    }
    this.entries.set(key, entry);
    return { locked: false, retryAfterSec: 0 };
  }

  reset(ip: string): void {
    this.entries.delete(ip || 'local');
  }
}

export const defaultLoginRateLimiter = new LoginRateLimiter();
export const mcpAuthRateLimiter = new LoginRateLimiter({
  maxAttempts: 10,
  windowMs: 10 * 60_000,
  lockMs: 10 * 60_000,
});

export interface AuthMiddlewareOptions {
  mode: AuthMode;
  user: string;
  pass: string;
  sessionSecret?: string;
  trustProxy?: boolean;
}

const PUBLIC_API_PATHS = new Set<string>([
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/me',
]);

/**
 * Pluggable auth middleware supporting signed HttpOnly session cookies (with CSRF Origin check),
 * plus Basic/Passcode headers for scripts/CLI. MCP endpoint (`/api/mcp`) performs its own Bearer auth.
 */
export function createAuthMiddleware(
  optionsOrGetter: AuthMiddlewareOptions | (() => AuthMiddlewareOptions),
): MiddlewareHandler {
  return async (c, next) => {
    const options =
      typeof optionsOrGetter === 'function' ? optionsOrGetter() : optionsOrGetter;
    const path = c.req.path;

    if (options.mode === 'none') {
      return next();
    }

    // Allow static SPA shell and dedicated auth/MCP endpoints to handle their own logic.
    if (
      !path.startsWith('/api/') ||
      PUBLIC_API_PATHS.has(path) ||
      path === '/api/mcp' ||
      path.startsWith('/api/mcp/')
    ) {
      return next();
    }

    if (!options.pass) {
      return c.json(
        { error: 'Server auth misconfigured: AUTH_PASS is required when AUTH_MODE != none.' },
        500,
      );
    }

    // 1. Check signed HttpOnly session cookie (Web UI)
    const signingKey = deriveSessionSigningKey(options.pass, options.sessionSecret);
    const sessionToken = parseCookieHeader(c.req.header('cookie'), SESSION_COOKIE_NAME);
    if (sessionToken) {
      const verified = verifySessionToken(sessionToken, signingKey);
      if (verified.valid) {
        if (!isSameOriginWriteAllowed(c)) {
          return c.json({ error: 'CSRF check failed: Origin does not match Host.' }, 403);
        }
        return next();
      }
    }

    // 2. Fallback to Basic / Passcode headers for CLI & automated scripts (rate-limited; no ?passcode= query param)
    const ip = extractClientIp(c, { trustProxy: options.trustProxy });

    if (options.mode === 'basic') {
      const header = c.req.header('authorization') || '';
      if (header.startsWith('Basic ')) {
        const rate = defaultLoginRateLimiter.check(ip);
        if (!rate.allowed) {
          c.header('Retry-After', String(rate.retryAfterSec));
          return c.json(
            { error: `Too many failed auth attempts. Retry in ${rate.retryAfterSec}s.` },
            429,
          );
        }
        const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
        const colonIdx = decoded.indexOf(':');
        if (colonIdx !== -1) {
          const u = decoded.slice(0, colonIdx);
          const p = decoded.slice(colonIdx + 1);
          if (safeCompareSecret(u, options.user) && safeCompareSecret(p, options.pass)) {
            defaultLoginRateLimiter.reset(ip);
            return next();
          }
        }
        const fail = defaultLoginRateLimiter.recordFailure(ip);
        if (fail.locked) {
          c.header('Retry-After', String(fail.retryAfterSec));
          return c.json(
            { error: `Too many failed auth attempts. Locked for ${fail.retryAfterSec}s.` },
            429,
          );
        }
      }

      return c.json({ error: 'Unauthorized' }, 401);
    }

    if (options.mode === 'passcode') {
      const bearer = c.req.header('authorization');
      const headerPass = c.req.header('x-radar-passcode');
      const candidate =
        (bearer && bearer.startsWith('Bearer ') ? bearer.slice(7).trim() : '') ||
        headerPass ||
        '';

      if (candidate) {
        const rate = defaultLoginRateLimiter.check(ip);
        if (!rate.allowed) {
          c.header('Retry-After', String(rate.retryAfterSec));
          return c.json(
            { error: `Too many failed auth attempts. Retry in ${rate.retryAfterSec}s.` },
            429,
          );
        }
        if (safeCompareSecret(candidate, options.pass)) {
          defaultLoginRateLimiter.reset(ip);
          return next();
        }
        const fail = defaultLoginRateLimiter.recordFailure(ip);
        if (fail.locked) {
          c.header('Retry-After', String(fail.retryAfterSec));
          return c.json(
            { error: `Too many failed auth attempts. Locked for ${fail.retryAfterSec}s.` },
            429,
          );
        }
      }

      return c.json({ error: 'Unauthorized' }, 401);
    }

    return c.json({ error: 'Unsupported auth mode' }, 500);
  };
}
