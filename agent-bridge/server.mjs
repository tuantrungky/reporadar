import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ENGINES_PATH = path.join(__dirname, 'engines.json');

const ALLOWED_ENGINES = new Set(['opencode', 'agy', 'hermes']);
const ALLOWED_MODES = new Set(['full', 'delta', 'deep']);
const SENSITIVE_ENV_KEYS = new Set([
  'AGENT_BRIDGE_TOKEN',
  'GITHUB_TOKEN',
  'WEBHOOK_URL',
  'AUTH_PASS',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'AWS_SECRET_ACCESS_KEY',
]);

/**
 * Constant-time Bearer token check with explicit byte-length comparison first
 * to avoid RangeError from crypto.timingSafeEqual.
 */
export function safeCompareBearer(authHeader, expectedToken) {
  if (typeof authHeader !== 'string' || typeof expectedToken !== 'string' || !expectedToken) {
    return false;
  }
  if (!authHeader.startsWith('Bearer ')) {
    return false;
  }
  const candidate = authHeader.slice(7).trim();
  const bufA = Buffer.from(candidate, 'utf8');
  const bufB = Buffer.from(expectedToken, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Strips sensitive secrets before spawning child agent processes.
 */
export function createSafeEnv(baseEnv = process.env) {
  const safe = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v === undefined) continue;
    if (SENSITIVE_ENV_KEYS.has(k.toUpperCase())) continue;
    if (k.toUpperCase().endsWith('_TOKEN') || k.toUpperCase().endsWith('_SECRET')) continue;
    safe[k] = v;
  }
  return safe;
}

function killProcessGroup(child, signal) {
  if (!child || child.pid === undefined) return;
  try {
    if (process.platform !== 'win32') {
      process.kill(-child.pid, signal);
    } else {
      child.kill(signal);
    }
  } catch {
    try {
      child.kill(signal);
    } catch {
      // process already exited
    }
  }
}

export function runCommandNoShell({ command, args, cwd, env, stdinText, timeoutMs }) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      shell: false,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    const MAX_CAPTURE = 512 * 1024;
    child.stdout?.on('data', (chunk) => {
      if (stdout.length < MAX_CAPTURE) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < MAX_CAPTURE) stderr += chunk.toString('utf8');
    });

    let killTimer = null;
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      killProcessGroup(child, 'SIGTERM');
      killTimer = setTimeout(() => {
        killProcessGroup(child, 'SIGKILL');
      }, 2000);
      killTimer.unref();
    }, timeoutMs);
    timeoutTimer.unref();

    child.on('error', (err) => {
      clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    child.on('close', (exitCode) => {
      clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      if (!settled) {
        settled = true;
        resolve({
          exitCode: exitCode ?? (timedOut ? 124 : 1),
          timedOut,
          stdout,
          stderr,
          durationMs: Date.now() - startedAt,
        });
      }
    });

    if (stdinText) {
      child.stdin?.write(stdinText);
    }
    child.stdin?.end();
  });
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

export function createBridgeServer(options = {}) {
  const token = options.token ?? process.env.AGENT_BRIDGE_TOKEN ?? '';
  const enginesPath = options.enginesPath ?? DEFAULT_ENGINES_PATH;
  const healthCacheTtlMs = options.healthCacheTtlMs ?? 60_000;
  const versionTimeoutMs = options.versionTimeoutMs ?? 4000;
  const runner = options.runner ?? runCommandNoShell;

  const enginesConfig = options.enginesConfig ?? JSON.parse(fs.readFileSync(enginesPath, 'utf8'));

  let activeAnalysis = false;
  let healthCache = null;
  let healthCacheExpiresAt = 0;

  async function probeAllEngines() {
    const now = Date.now();
    if (healthCache && now < healthCacheExpiresAt) {
      return { ...healthCache, cached: true };
    }

    const engines = {};
    const safeEnv = createSafeEnv(process.env);
    const tmpDir = os.tmpdir();

    for (const name of ALLOWED_ENGINES) {
      const cfg = enginesConfig[name];
      if (!cfg?.command) {
        engines[name] = { status: 'offline', version: null, detail: 'Not configured' };
        continue;
      }
      try {
        const res = await runner({
          command: cfg.command,
          args: Array.isArray(cfg.versionArgs) ? cfg.versionArgs : ['--version'],
          cwd: tmpDir,
          env: safeEnv,
          timeoutMs: versionTimeoutMs,
        });
        const firstLine = (res.stdout || res.stderr || '').split(/\r?\n/)[0]?.trim() || '';
        engines[name] = {
          status: res.exitCode === 0 ? 'ok' : 'degraded',
          version: firstLine.slice(0, 120) || null,
          detail: res.exitCode === 0 ? firstLine || 'Ready' : `exit ${res.exitCode}`,
          latencyMs: res.durationMs,
        };
      } catch (err) {
        engines[name] = {
          status: 'offline',
          version: null,
          detail: err instanceof Error ? err.message : 'Spawn failed',
        };
      }
    }

    const snapshot = {
      ok: Object.values(engines).some((e) => e.status === 'ok'),
      engines,
      checkedAt: new Date().toISOString(),
    };
    healthCache = snapshot;
    healthCacheExpiresAt = Date.now() + healthCacheTtlMs;
    return { ...snapshot, cached: false };
  }

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (!safeCompareBearer(req.headers.authorization, token)) {
      return sendJson(res, 401, { error: 'Unauthorized' });
    }

    if (req.method === 'GET' && urlPath === '/health') {
      const health = await probeAllEngines();
      return sendJson(res, 200, health);
    }

    if (req.method === 'POST' && urlPath === '/analyze') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, 400, { error: err instanceof Error ? err.message : 'Bad request' });
      }

      const engine = typeof body.engine === 'string' ? body.engine.trim() : '';
      const mode = typeof body.mode === 'string' ? body.mode.trim() : 'full';
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      const timeoutMs =
        typeof body.timeoutMs === 'number' && Number.isFinite(body.timeoutMs)
          ? Math.max(5000, Math.min(600000, Math.floor(body.timeoutMs)))
          : enginesConfig[engine]?.timeoutMs ?? 180000;

      if (!ALLOWED_ENGINES.has(engine)) {
        return sendJson(res, 400, { error: `Unsupported engine: ${engine}` });
      }
      if (!ALLOWED_MODES.has(mode)) {
        return sendJson(res, 400, { error: `Unsupported mode: ${mode}` });
      }
      if (!prompt) {
        return sendJson(res, 400, { error: 'prompt is required' });
      }

      if (activeAnalysis) {
        return sendJson(res, 429, { error: 'Agent bridge is busy (concurrency=1)' });
      }

      const cfg = enginesConfig[engine];
      if (!cfg?.command) {
        return sendJson(res, 500, { error: `Engine ${engine} not configured in engines.json` });
      }

      activeAnalysis = true;
      let tmpDir = null;
      try {
        tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'radar-bridge-'));
        const safeEnv = createSafeEnv(process.env);
        const templateArgs = Array.isArray(cfg.analyzeArgs) ? cfg.analyzeArgs : ['{prompt}'];
        const args = templateArgs.map((arg) =>
          String(arg).replace(/\{prompt\}/g, prompt).replace(/\{mode\}/g, mode),
        );

        const result = await runner({
          command: cfg.command,
          args,
          cwd: tmpDir,
          env: safeEnv,
          stdinText: cfg.inputMode === 'stdin' ? prompt : undefined,
          timeoutMs,
        });

        return sendJson(res, result.timedOut ? 504 : 200, {
          ok: !result.timedOut && result.exitCode === 0,
          engine,
          mode,
          exitCode: result.exitCode,
          timedOut: result.timedOut,
          stdout: result.stdout,
          stderr: result.stderr,
          durationMs: result.durationMs,
        });
      } catch (err) {
        return sendJson(res, 502, {
          ok: false,
          engine,
          mode,
          error: err instanceof Error ? err.message : 'Bridge spawn error',
        });
      } finally {
        activeAnalysis = false;
        if (tmpDir) {
          await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        }
      }
    }

    return sendJson(res, 404, { error: 'Not found' });
  });

  return server;
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const token = process.env.AGENT_BRIDGE_TOKEN || '';
  if (!token) {
    console.error('FATAL: AGENT_BRIDGE_TOKEN must be set before starting radar-agent-bridge.');
    process.exit(1);
  }

  const host = process.env.BRIDGE_BIND_HOST || '0.0.0.0';
  const port = Number.parseInt(process.env.BRIDGE_BIND_PORT || '8991', 10) || 8991;
  const server = createBridgeServer({ token });

  server.listen(port, host, () => {
    console.log(`radar-agent-bridge listening on http://${host}:${port}`);
  });
}
