import crypto from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import type { AuthMode } from '../config.js';

/**
 * Constant-time string comparison with explicit byte-length check before timingSafeEqual
 * to avoid RangeError on differing secret lengths.
 */
export function safeCompareSecret(provided: string, expected: string): boolean {
  const bufA = Buffer.from(provided, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface AuthMiddlewareOptions {
  mode: AuthMode;
  user: string;
  pass: string;
}

/**
 * Pluggable auth middleware designed to stay decoupled from business routes
 * so local Basic/Passcode auth can later be swapped for OAuth / Google Auth on Vercel.
 */
export function createAuthMiddleware(options: AuthMiddlewareOptions): MiddlewareHandler {
  return async (c, next) => {
    if (options.mode === 'none') {
      return next();
    }

    if (!options.pass) {
      return c.json(
        { error: 'Server auth misconfigured: AUTH_PASS is required when AUTH_MODE != none.' },
        500,
      );
    }

    if (options.mode === 'basic') {
      const header = c.req.header('authorization') || '';
      if (header.startsWith('Basic ')) {
        const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
        const colonIdx = decoded.indexOf(':');
        if (colonIdx !== -1) {
          const u = decoded.slice(0, colonIdx);
          const p = decoded.slice(colonIdx + 1);
          if (safeCompareSecret(u, options.user) && safeCompareSecret(p, options.pass)) {
            return next();
          }
        }
      }

      c.header('WWW-Authenticate', 'Basic realm="GoodAIList Daily Radar"');
      return c.json({ error: 'Unauthorized' }, 401);
    }

    if (options.mode === 'passcode') {
      const bearer = c.req.header('authorization');
      const headerPass = c.req.header('x-radar-passcode');
      const queryPass = c.req.query('passcode');
      const candidate =
        (bearer && bearer.startsWith('Bearer ') ? bearer.slice(7).trim() : '') ||
        headerPass ||
        queryPass ||
        '';

      if (candidate && safeCompareSecret(candidate, options.pass)) {
        return next();
      }

      return c.json({ error: 'Unauthorized' }, 401);
    }

    return c.json({ error: 'Unsupported auth mode' }, 500);
  };
}
