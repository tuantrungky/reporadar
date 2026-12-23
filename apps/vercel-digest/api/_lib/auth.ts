import crypto from 'node:crypto';

export function safeCompareBearerToken(
  authorizationHeader: string | null | undefined,
  expectedToken: string | undefined,
): boolean {
  const expected = expectedToken?.trim() ?? '';
  if (!expected) return false;
  const header = authorizationHeader?.trim() ?? '';
  if (!header.toLowerCase().startsWith('bearer ')) return false;
  const provided = header.slice(7).trim();
  if (!provided) return false;

  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}
