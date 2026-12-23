import { describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createBridgeServer, createSafeEnv, safeCompareBearer } from '../agent-bridge/server.mjs';

async function startTestBridge(options: Parameters<typeof createBridgeServer>[0]) {
  const server = createBridgeServer(options);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('Host Agent Bridge Security & Concurrency', () => {
  it('rejects missing, wrong, and different-length Bearer tokens with 401 without RangeError', async () => {
    expect(safeCompareBearer(undefined, 'secret-token-1234')).toBe(false);
    expect(safeCompareBearer('Bearer short', 'secret-token-1234')).toBe(false);
    expect(safeCompareBearer('Bearer much-longer-than-expected-token-xyz', 'secret-token-1234')).toBe(
      false,
    );
    expect(safeCompareBearer('Bearer secret-token-1234', 'secret-token-1234')).toBe(true);

    const bridge = await startTestBridge({
      token: 'bridge-secret-token-xyz',
      enginesConfig: {
        opencode: { command: 'opencode', versionArgs: ['--version'], analyzeArgs: ['{prompt}'] },
      },
      runner: async () => ({ exitCode: 0, timedOut: false, stdout: '1.0.0', stderr: '', durationMs: 5 }),
    });

    try {
      const rMissing = await fetch(`${bridge.baseUrl}/health`);
      expect(rMissing.status).toBe(401);

      const rShort = await fetch(`${bridge.baseUrl}/health`, {
        headers: { Authorization: 'Bearer x' },
      });
      expect(rShort.status).toBe(401);

      const rLong = await fetch(`${bridge.baseUrl}/health`, {
        headers: { Authorization: 'Bearer a-very-long-mismatched-token-value-123456' },
      });
      expect(rLong.status).toBe(401);
    } finally {
      await bridge.close();
    }
  });

  it('strips sensitive tokens from child environment', () => {
    const safe = createSafeEnv({
      PATH: '/usr/bin',
      AGENT_BRIDGE_TOKEN: 'secret-bridge',
      GITHUB_TOKEN: 'ghp_secret',
      WEBHOOK_URL: 'https://hooks.example.com/secret',
      AUTH_PASS: 'adminpass',
      CUSTOM_API_SECRET: 'xyz',
      NODE_ENV: 'production',
    });

    expect(safe.PATH).toBe('/usr/bin');
    expect(safe.NODE_ENV).toBe('production');
    expect(safe.AGENT_BRIDGE_TOKEN).toBeUndefined();
    expect(safe.GITHUB_TOKEN).toBeUndefined();
    expect(safe.WEBHOOK_URL).toBeUndefined();
    expect(safe.AUTH_PASS).toBeUndefined();
    expect(safe.CUSTOM_API_SECRET).toBeUndefined();
  });

  it('caches GET /health results within TTL', async () => {
    let probeCalls = 0;
    const bridge = await startTestBridge({
      token: 'test-token-123',
      healthCacheTtlMs: 60_000,
      enginesConfig: {
        hermes: { command: 'hermes', versionArgs: ['--version'], analyzeArgs: ['{prompt}'] },
        agy: { command: 'agy', versionArgs: ['--version'], analyzeArgs: ['{prompt}'] },
        opencode: { command: 'opencode', versionArgs: ['--version'], analyzeArgs: ['{prompt}'] },
      },
      runner: async () => {
        probeCalls += 1;
        return { exitCode: 0, timedOut: false, stdout: 'v1.2.3\n', stderr: '', durationMs: 4 };
      },
    });

    try {
      const r1 = await fetch(`${bridge.baseUrl}/health`, {
        headers: { Authorization: 'Bearer test-token-123' },
      });
      const j1 = (await r1.json()) as { ok: boolean; cached: boolean; engines: Record<string, { status: string }> };
      expect(r1.status).toBe(200);
      expect(j1.ok).toBe(true);
      expect(j1.cached).toBe(false);
      expect(j1.engines.hermes.status).toBe('ok');
      expect(probeCalls).toBe(3);

      const r2 = await fetch(`${bridge.baseUrl}/health`, {
        headers: { Authorization: 'Bearer test-token-123' },
      });
      const j2 = (await r2.json()) as { cached: boolean };
      expect(j2.cached).toBe(true);
      expect(probeCalls).toBe(3);
    } finally {
      await bridge.close();
    }
  });

  it('validates POST /analyze inputs (400) and enforces concurrency=1 (429)', async () => {
    let releaseSlowJob!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlowJob = resolve;
    });

    const bridge = await startTestBridge({
      token: 'test-token-123',
      enginesConfig: {
        hermes: { command: 'hermes', versionArgs: ['--version'], analyzeArgs: ['{prompt}'] },
      },
      runner: async () => {
        await slowGate;
        return { exitCode: 0, timedOut: false, stdout: '{"ok":true}', stderr: '', durationMs: 12 };
      },
    });

    try {
      const rBadEngine = await fetch(`${bridge.baseUrl}/analyze`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-token-123',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ engine: 'bash', mode: 'deep', prompt: 'hi' }),
      });
      expect(rBadEngine.status).toBe(400);

      const rMissingPrompt = await fetch(`${bridge.baseUrl}/analyze`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-token-123',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ engine: 'hermes', mode: 'deep', prompt: '   ' }),
      });
      expect(rMissingPrompt.status).toBe(400);

      const firstReq = fetch(`${bridge.baseUrl}/analyze`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-token-123',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ engine: 'hermes', mode: 'deep', prompt: 'Analyze repo X' }),
      });

      await new Promise((r) => setTimeout(r, 40));

      const secondReq = await fetch(`${bridge.baseUrl}/analyze`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-token-123',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ engine: 'hermes', mode: 'deep', prompt: 'Analyze repo Y' }),
      });
      expect(secondReq.status).toBe(429);

      releaseSlowJob();
      const firstRes = await firstReq;
      expect(firstRes.status).toBe(200);
    } finally {
      await bridge.close();
    }
  });
});
