import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  TriggerAnalyzeSchema,
  TriggerSyncSchema,
  UpdateUserStatusSchema,
} from '../../../worker/schemas.js';
import { checkBridgeHealth } from '../../../worker/analyzers/bridge.js';
import { StrataAnalyzer } from '../../../worker/analyzers/strata.js';
import {
  buildRepoChatDocument,
  DeepChatRequestSchema,
  runDeepChatWithStrata,
} from '../../../worker/news/chat.js';
import type { AppConfig } from './config.js';
import { createMcpRouter } from './mcp-routes.js';
import {
  createSessionToken,
  DEFAULT_SESSION_TTL_SECONDS,
  defaultLoginRateLimiter,
  deriveSessionSigningKey,
  extractClientIp,
  parseCookieHeader,
  safeCompareSecret,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from './middleware/auth.js';
import { getHealthSnapshot } from './mock-bridge.js';
import { createNewsRouter, type NewsRouterDeps } from './news-routes.js';
import {
  cancelAllActiveJobs,
  cancelQueuedJob,
  enqueueAnalysisJob,
  getActiveQueueSnapshot,
} from './queue.js';
import {
  executeSyncRun,
  requestRepoSyncStop,
} from './scheduler.js';
import {
  buildUiPolicyFromConfig,
  formatCronScheduleTimes,
  getEffectiveConfig,
} from './settings.js';
import { registerPublishOpsRoutes } from './routes-publish-ops.js';
import { registerDirectorySettingsRoutes } from './routes-directory-settings.js';
import { registerPublicWidgetsRoutes } from './routes-public-widgets.js';

export interface ApiRouterDeps {
  news?: NewsRouterDeps;
  sessionSecret?: string;
}

export interface RepoWithAnalysisRow {
  id: string;
  full_name: string;
  owner: string;
  name: string;
  github_url: string;
  description: string;
  artifact_type: string;
  layer: string;
  category: string;
  country: string;
  license: string;
  latest_release_tag: string | null;
  release_status: string;
  user_status: string;
  rank: number;
  rank_delta: number;
  stars: number;
  stars_1d: number;
  stars_1d_pct: number;
  stars_7d: number;
  stars_7d_pct: number;
  forks: number;
  is_new_badge: number;
  first_seen_at: string;
  last_seen_at: string;
  relevance_score: number | null;
  tldr: string | null;
  compatibility_tags_json: string | null;
  risk_flags_json: string | null;
  latest_analysis_mode: string | null;
  latest_analysis_engine: string | null;
  latest_analysis_at: string | null;
}


export function safeJsonArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getStorageStats(dbPath: string): {
  db_bytes: number;
  db_wal_bytes: number;
  backup_count: number;
  latest_backup_date: string | null;
} {
  if (dbPath === ':memory:') {
    return { db_bytes: 0, db_wal_bytes: 0, backup_count: 0, latest_backup_date: null };
  }
  let db_bytes = 0;
  let db_wal_bytes = 0;
  let backup_count = 0;
  let latest_backup_date: string | null = null;
  try {
    db_bytes = fs.statSync(dbPath).size;
  } catch {
    db_bytes = 0;
  }
  try {
    db_wal_bytes = fs.statSync(`${dbPath}-wal`).size;
  } catch {
    db_wal_bytes = 0;
  }
  try {
    const backupDir = path.join(path.dirname(dbPath), 'backups');
    if (fs.existsSync(backupDir)) {
      const dates = fs
        .readdirSync(backupDir)
        .map((f) => /^directory-(\d{4}-\d{2}-\d{2})\.json$/.exec(f)?.[1] ?? null)
        .filter((d): d is string => Boolean(d))
        .sort();
      backup_count = dates.length;
      latest_backup_date = dates.length > 0 ? dates[dates.length - 1] : null;
    }
  } catch {
    backup_count = 0;
    latest_backup_date = null;
  }
  return { db_bytes, db_wal_bytes, backup_count, latest_backup_date };
}


export function createApiRouter(
  db: Database.Database,
  config: AppConfig,
  deps: ApiRouterDeps = {},
): Hono {
  const api = new Hono();

  api.get('/auth/me', (c) => {
    const effective = getEffectiveConfig(db, config);
    const securityWarning =
      effective.authMode === 'none' && config.webBindIp === '0.0.0.0'
        ? 'AUTH_MODE=none khi bind 0.0.0.0 — nên bật AUTH_MODE=basic/passcode khi truy cập từ xa.'
        : null;
    if (effective.authMode === 'none') {
      return c.json({ auth_mode: 'none', authenticated: true, user: 'local', security_warning: securityWarning });
    }
    const token = parseCookieHeader(c.req.header('cookie'), SESSION_COOKIE_NAME);
    const signingKey = effective.authPass
      ? deriveSessionSigningKey(effective.authPass, deps.sessionSecret)
      : '';
    const verified = token && signingKey ? verifySessionToken(token, signingKey) : { valid: false };
    return c.json({
      auth_mode: effective.authMode,
      authenticated: verified.valid,
      user: verified.valid ? verified.user ?? effective.authUser : null,
      security_warning: securityWarning,
    });
  });

  api.post('/auth/login', async (c) => {
    const effective = getEffectiveConfig(db, config);
    if (effective.authMode === 'none') {
      return c.json({ ok: true, auth_mode: 'none', user: 'local' });
    }
    if (!effective.authPass) {
      return c.json({ ok: false, error: 'AUTH_PASS chưa được cấu hình trên máy chủ.' }, 500);
    }
    const ip = extractClientIp(c, { trustProxy: Boolean(effective.trustProxy) });
    const rate = defaultLoginRateLimiter.check(ip);
    if (!rate.allowed) {
      c.header('Retry-After', String(rate.retryAfterSec));
      return c.json(
        { ok: false, error: `Quá nhiều lần thử sai. Vui lòng đợi ${rate.retryAfterSec}s.` },
        429,
      );
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      username?: unknown;
      password?: unknown;
      passcode?: unknown;
    };
    const ok =
      effective.authMode === 'basic'
        ? typeof body.username === 'string' &&
          typeof body.password === 'string' &&
          safeCompareSecret(body.username, effective.authUser) &&
          safeCompareSecret(body.password, effective.authPass)
        : typeof body.passcode === 'string' && safeCompareSecret(body.passcode, effective.authPass);

    if (!ok) {
      const fail = defaultLoginRateLimiter.recordFailure(ip);
      if (fail.locked) {
        c.header('Retry-After', String(fail.retryAfterSec));
        return c.json(
          { ok: false, error: `Sai thông tin quá 5 lần. Tạm khóa ${fail.retryAfterSec}s.` },
          429,
        );
      }
      return c.json({ ok: false, error: 'Thông tin đăng nhập không đúng.' }, 401);
    }

    defaultLoginRateLimiter.reset(ip);
    const user = effective.authMode === 'basic' ? effective.authUser : 'passcode';
    const signingKey = deriveSessionSigningKey(effective.authPass, deps.sessionSecret);
    const token = createSessionToken(user, signingKey, DEFAULT_SESSION_TTL_SECONDS);
    const isHttps =
      (Boolean(effective.trustProxy) &&
        (c.req.header('x-forwarded-proto') || '').toLowerCase() === 'https') ||
      c.req.url.startsWith('https://');
    const cookieParts = [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
      'HttpOnly',
      'SameSite=Strict',
      'Path=/',
      `Max-Age=${DEFAULT_SESSION_TTL_SECONDS}`,
    ];
    if (isHttps) cookieParts.push('Secure');
    c.header('Set-Cookie', cookieParts.join('; '));
    return c.json({ ok: true, user });
  });

  api.post('/auth/logout', (c) => {
    c.header(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
    );
    return c.json({ ok: true });
  });

  api.route('/mcp', createMcpRouter(db, config));
  api.route('/news', createNewsRouter(db, config, deps.news));

  api.get('/health', async (c) => {
    const effective = getEffectiveConfig(db, config);
    const snap = getHealthSnapshot(effective);

    // Real GoodAIList status from configured directory endpoints, cached count & latest sync run
    const goodailistSvc = snap.services.find((s) => s.key === 'goodailist');
    if (goodailistSvc) {
      const enabledEndpoints = (effective.directoryEndpoints ?? []).filter((ep) => ep.enabled);
      const dirCountRow = db
        .prepare('SELECT COUNT(*) AS cnt FROM goodailist_cache')
        .get() as { cnt: number } | undefined;
      const dirCount = dirCountRow?.cnt ?? 0;
      const latestSyncRow = db
        .prepare('SELECT status, started_at FROM sync_runs ORDER BY started_at DESC LIMIT 1')
        .get() as { status: string; started_at: string } | undefined;

      goodailistSvc.latency_ms = undefined;
      if (enabledEndpoints.length === 0) {
        goodailistSvc.status = 'degraded';
        goodailistSvc.detail = 'Chưa bật endpoint nguồn Kho Repo nào.';
      } else if (latestSyncRow?.status === 'failed') {
        goodailistSvc.status = 'degraded';
        goodailistSvc.detail = `${enabledEndpoints[0]!.name} · Lượt sync gần nhất lỗi (${dirCount} repo lưu kho)`;
      } else {
        goodailistSvc.status = effective.bridgeMode === 'mock' ? 'mock' : 'ok';
        goodailistSvc.detail = `${enabledEndpoints.length} endpoint bật (${enabledEndpoints[0]!.name}) · ${dirCount} repo lưu kho`;
      }
    }

    const integrations = [
      {
        key: 'vercel',
        name: 'Vercel Publish',
        enabled: Boolean(effective.vercelPublishUrl),
        configured: Boolean(effective.vercelPublishUrl && effective.vercelPublishToken),
        detail: effective.vercelAutoPublish
          ? 'Tự động đẩy sau cron'
          : effective.vercelPublishUrl
            ? 'Xuất bản thủ công'
            : 'Chưa cấu hình URL',
      },
      {
        key: 'telegram',
        name: 'Telegram Bot',
        enabled: Boolean(effective.telegramBroadcastEnabled || effective.telegramIngestEnabled),
        configured: Boolean(
          effective.telegramBotToken &&
            (effective.telegramChannelId || effective.telegramAllowedUserId),
        ),
        detail:
          effective.telegramBroadcastEnabled && effective.telegramIngestEnabled
            ? 'Broadcast + Nạp link'
            : effective.telegramBroadcastEnabled
              ? 'Broadcast sáng'
              : effective.telegramIngestEnabled
                ? 'Nạp link qua bot'
                : 'Đang tắt',
      },
      {
        key: 'obsidian',
        name: 'Obsidian Vault',
        enabled: Boolean(effective.obsidianEnabled),
        configured: Boolean(effective.obsidianApiUrl && effective.obsidianApiKey),
        detail: effective.obsidianEnabled
          ? effective.obsidianAutoSync
            ? 'Tự động đồng bộ'
            : 'Đồng bộ thủ công'
          : 'Đang tắt',
      },
      {
        key: 'rsshub',
        name: 'RSSHub',
        enabled: Boolean(effective.rsshubBaseUrl),
        configured: Boolean(effective.rsshubBaseUrl),
        detail: effective.rsshubBaseUrl || 'Chưa cấu hình (tải nguồn trực tiếp)',
      },
      {
        key: 'mcp',
        name: 'MCP Server',
        enabled: Boolean(effective.mcpEnabled),
        configured: Boolean(effective.mcpEnabled),
        detail: effective.mcpEnabled
          ? effective.mcpApiToken
            ? 'Đang bật (có Bearer token)'
            : 'Đang bật (chưa đặt token)'
          : 'Đang tắt',
      },
    ];

    // Strata runs live independently of BRIDGE_MODE=mock
    const strata = new StrataAnalyzer({
      baseUrl: effective.strataBaseUrl,
      model: effective.strataModel,
      connectTimeoutMs: effective.strataConnectTimeoutMs,
    });
    const strataHealth = await strata.checkHealth();
    const strataSvc = snap.services.find((s) => s.key === 'strata');
    if (strataSvc) {
      strataSvc.status = strataHealth.reachable ? 'ok' : 'offline';
      strataSvc.detail = strataHealth.detail;
      strataSvc.latency_ms = strataHealth.latencyMs;
    }

    if (effective.bridgeMode === 'http') {
      const lastRun = db
        .prepare(
          'SELECT github_quota_remaining FROM sync_runs WHERE github_quota_remaining IS NOT NULL ORDER BY started_at DESC LIMIT 1',
        )
        .get() as { github_quota_remaining: number } | undefined;
      const ghSvc = snap.services.find((s) => s.key === 'github');
      if (ghSvc && lastRun) {
        ghSvc.detail = `Quota còn ${lastRun.github_quota_remaining.toLocaleString('en-US')}`;
      }

      const bridgeHealth = await checkBridgeHealth(
        effective.agentBridgeUrl,
        effective.agentBridgeToken,
      );
      const bridgeSvc = snap.services.find((s) => s.key === 'agent_bridge');
      if (bridgeSvc) {
        bridgeSvc.status = bridgeHealth.reachable ? 'ok' : 'offline';
        bridgeSvc.detail = bridgeHealth.detail;
        bridgeSvc.latency_ms = bridgeHealth.latencyMs;
      }

      for (const engKey of ['hermes', 'agy', 'opencode'] as const) {
        const engSvc = snap.services.find((s) => s.key === engKey);
        if (!engSvc) continue;
        const remoteEng = bridgeHealth.data?.engines?.[engKey];
        if (!bridgeHealth.reachable) {
          engSvc.status = 'offline';
          engSvc.detail = 'Agent Bridge offline';
        } else if (remoteEng) {
          engSvc.status = remoteEng.status;
          engSvc.detail = remoteEng.detail;
          engSvc.latency_ms = remoteEng.latencyMs;
        }
      }
    }
    return c.json({
      ...snap,
      integrations,
      ui_flags: buildUiPolicyFromConfig(effective),
      schedule_times: formatCronScheduleTimes(effective.syncCron),
      max_analyses_per_run: effective.maxAnalysesPerRun,
      storage: getStorageStats(config.databasePath),
    });
  });

  api.get('/repos', (c) => {
    const tab = c.req.query('tab') || 'all';
    const artifactType = c.req.query('artifact_type') || '';
    const layer = c.req.query('layer') || '';
    const q = (c.req.query('q') || '').trim().toLowerCase();
    const date = (c.req.query('date') || '').trim();

    const rows = db
      .prepare(`
        SELECT
          r.*,
          a.relevance_score,
          a.tldr,
          a.compatibility_tags_json,
          a.risk_flags_json,
          a.mode AS latest_analysis_mode,
          a.engine AS latest_analysis_engine,
          a.created_at AS latest_analysis_at
        FROM repos r
        LEFT JOIN repo_analyses a ON a.id = (
          SELECT ra.id FROM repo_analyses ra
          WHERE ra.repo_id = r.id
          ORDER BY ra.created_at DESC
          LIMIT 1
        )
        ORDER BY r.rank ASC, r.stars DESC
      `)
      .all() as RepoWithAnalysisRow[];

    const mapped = rows.map((row) => ({
      id: row.id,
      full_name: row.full_name,
      owner: row.owner,
      name: row.name,
      github_url: row.github_url,
      description: row.description,
      artifact_type: row.artifact_type,
      layer: row.layer,
      category: row.category,
      country: row.country,
      license: row.license,
      latest_release_tag: row.latest_release_tag,
      release_status: row.release_status,
      user_status: row.user_status,
      rank: row.rank,
      rank_delta: row.rank_delta,
      stars: row.stars,
      stars_1d: row.stars_1d,
      stars_1d_pct: row.stars_1d_pct,
      stars_7d: row.stars_7d,
      stars_7d_pct: row.stars_7d_pct,
      forks: row.forks,
      is_new_badge: Boolean(row.is_new_badge),
      first_seen_at: row.first_seen_at,
      last_seen_at: row.last_seen_at,
      relevance_score: row.relevance_score ?? 0,
      tldr: row.tldr ?? row.description,
      compatibility_tags: safeJsonArray(row.compatibility_tags_json),
      risk_flags: safeJsonArray(row.risk_flags_json),
      latest_analysis_mode: row.latest_analysis_mode,
      latest_analysis_engine: row.latest_analysis_engine,
      latest_analysis_at: row.latest_analysis_at,
    }));

    const dateFiltered = date
      ? mapped.filter((item) => item.last_seen_at.slice(0, 10) === date)
      : mapped;

    const counts = {
      new_today: dateFiltered.filter((r) => r.release_status === 'new' && r.user_status !== 'ignored').length,
      new_release: dateFiltered.filter((r) => r.release_status === 'new_release' && r.user_status !== 'ignored').length,
      fit_high: dateFiltered.filter((r) => r.relevance_score >= 70 && r.user_status !== 'ignored').length,
      unread: dateFiltered.filter((r) => r.user_status === 'unread').length,
      watchlist: dateFiltered.filter((r) => r.user_status === 'watchlist').length,
      all: dateFiltered.filter((r) => r.user_status !== 'ignored').length,
      ignored: dateFiltered.filter((r) => r.user_status === 'ignored').length,
    };

    const filtered = dateFiltered.filter((item) => {
      if (tab === 'new_today' && (item.release_status !== 'new' || item.user_status === 'ignored')) return false;
      if (tab === 'new_release' && (item.release_status !== 'new_release' || item.user_status === 'ignored')) return false;
      if (tab === 'fit_high' && (item.relevance_score < 70 || item.user_status === 'ignored')) return false;
      if (tab === 'unread' && item.user_status !== 'unread') return false;
      if (tab === 'watchlist' && item.user_status !== 'watchlist') return false;
      if (tab === 'all' && item.user_status === 'ignored') return false;
      if (tab === 'ignored' && item.user_status !== 'ignored') return false;

      if (artifactType && item.artifact_type !== artifactType) return false;
      if (layer && item.layer !== layer) return false;

      if (q) {
        const hay = `${item.full_name} ${item.description} ${item.tldr} ${item.category} ${item.artifact_type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const artifact_types = Array.from(new Set(mapped.map((r) => r.artifact_type))).sort();
    const layers = Array.from(new Set(mapped.map((r) => r.layer))).sort();
    const dates = Array.from(
      new Set(
        (
          db
            .prepare('SELECT DISTINCT substr(captured_at, 1, 10) AS d FROM repo_snapshots ORDER BY d DESC')
            .all() as Array<{ d: string }>
        ).map((x) => x.d),
      ),
    );

    return c.json({
      items: filtered,
      counts,
      filter_options: { artifact_types, layers, dates },
    });
  });

  api.get('/repos/:id', (c) => {
    const id = c.req.param('id');
    const repo = db.prepare('SELECT * FROM repos WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;

    if (!repo) {
      return c.json({ error: 'Repository not found' }, 404);
    }

    const analysesRaw = db
      .prepare('SELECT * FROM repo_analyses WHERE repo_id = ? ORDER BY created_at DESC')
      .all(id) as Array<Record<string, unknown>>;

    const analyses = analysesRaw.map((a) => ({
      id: a.id,
      repo_id: a.repo_id,
      mode: a.mode,
      engine: a.engine,
      release_tag: a.release_tag,
      relevance_score: a.relevance_score,
      tldr: a.tldr,
      compatibility_tags: safeJsonArray(a.compatibility_tags_json as string | null),
      risk_flags: safeJsonArray(a.risk_flags_json as string | null),
      structured: JSON.parse(a.structured_json as string),
      markdown_vi: a.markdown_vi,
      created_at: a.created_at,
    }));

    const snapshots = db
      .prepare('SELECT * FROM repo_snapshots WHERE repo_id = ? ORDER BY captured_at ASC')
      .all(id);

    const jobs = db
      .prepare('SELECT * FROM analysis_jobs WHERE repo_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(id);

    return c.json({
      repo: {
        ...repo,
        is_new_badge: Boolean(repo.is_new_badge),
      },
      analyses,
      snapshots,
      jobs,
    });
  });

  api.patch('/repos/:id', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const updateRepoSchema = z.object({
      description: z.string().max(4000).optional(),
      artifact_type: z.string().trim().min(1).max(80).optional(),
      layer: z.string().trim().min(1).max(80).optional(),
      category: z.string().trim().min(1).max(120).optional(),
      country: z.string().trim().max(80).optional(),
      license: z.string().trim().max(80).optional(),
      tldr: z.string().max(2000).optional(),
      markdown_vi: z.string().max(40000).optional(),
      relevance_score: z.number().int().min(0).max(100).optional(),
    });
    const parsed = updateRepoSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { ok: false, error: parsed.error.issues.map((i) => i.message).join(', ') || 'Invalid repo payload' },
        400,
      );
    }

    const d = parsed.data;
    if (Object.keys(d).length === 0) {
      return c.json({ ok: false, error: 'No fields to update' }, 400);
    }

    const existing = db.prepare('SELECT id FROM repos WHERE id = ?').get(id);
    if (!existing) {
      return c.json({ ok: false, error: 'Repository not found' }, 404);
    }

    const now = new Date().toISOString();
    db.transaction(() => {
      const repoSets: string[] = [];
      const repoParams: unknown[] = [];
      if (d.description !== undefined) { repoSets.push('description = ?'); repoParams.push(d.description); }
      if (d.artifact_type !== undefined) { repoSets.push('artifact_type = ?'); repoParams.push(d.artifact_type); }
      if (d.layer !== undefined) { repoSets.push('layer = ?'); repoParams.push(d.layer); }
      if (d.category !== undefined) { repoSets.push('category = ?'); repoParams.push(d.category); }
      if (d.country !== undefined) { repoSets.push('country = ?'); repoParams.push(d.country); }
      if (d.license !== undefined) { repoSets.push('license = ?'); repoParams.push(d.license); }
      if (repoSets.length > 0) {
        repoSets.push('last_seen_at = ?');
        repoParams.push(now);
        db.prepare(`UPDATE repos SET ${repoSets.join(', ')} WHERE id = ?`).run(...repoParams, id);
      }

      if (d.tldr !== undefined || d.markdown_vi !== undefined || d.relevance_score !== undefined) {
        const latest = db
          .prepare('SELECT id FROM repo_analyses WHERE repo_id = ? ORDER BY created_at DESC LIMIT 1')
          .get(id) as { id: string } | undefined;
        if (latest) {
          const aSets: string[] = [];
          const aParams: unknown[] = [];
          if (d.tldr !== undefined) { aSets.push('tldr = ?'); aParams.push(d.tldr); }
          if (d.markdown_vi !== undefined) { aSets.push('markdown_vi = ?'); aParams.push(d.markdown_vi); }
          if (d.relevance_score !== undefined) { aSets.push('relevance_score = ?'); aParams.push(d.relevance_score); }
          db.prepare(`UPDATE repo_analyses SET ${aSets.join(', ')} WHERE id = ?`).run(...aParams, latest.id);
        }
      }
    })();

    const updatedRepo = db.prepare('SELECT * FROM repos WHERE id = ?').get(id);
    const updatedAnalysis = db
      .prepare('SELECT id, relevance_score, tldr, markdown_vi, created_at FROM repo_analyses WHERE repo_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(id);
    return c.json({ ok: true, id, repo: updatedRepo, latest_analysis: updatedAnalysis ?? null });
  });

  api.patch('/repos/:id/status', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = UpdateUserStatusSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid status payload', details: parsed.error.flatten() }, 400);
    }

    const existing = db
      .prepare(
        `SELECT r.id, r.release_status, (SELECT COUNT(*) FROM repo_analyses ra WHERE ra.repo_id = r.id) AS analysis_count
         FROM repos r WHERE r.id = ?`,
      )
      .get(id) as { id: string; release_status: string; analysis_count: number } | undefined;

    if (!existing) {
      return c.json({ error: 'Repository not found' }, 404);
    }

    db.prepare('UPDATE repos SET user_status = ? WHERE id = ?').run(parsed.data.status, id);

    let queuedJob: unknown = null;
    let queuePosition: number | null = null;
    if (
      parsed.data.status === 'watchlist' &&
      (existing.analysis_count === 0 || existing.release_status === 'new_release')
    ) {
      const qRes = enqueueAnalysisJob(db, config, id, {
        mode: existing.release_status === 'new_release' ? 'delta' : 'full',
      });
      queuedJob = qRes.job;
      queuePosition = qRes.position;
    }

    return c.json({
      ok: true,
      id,
      status: parsed.data.status,
      user_status: parsed.data.status,
      queued_job: queuedJob,
      queue_position: queuePosition,
    });
  });

  api.post('/repos/:id/analyze', async (c) => {
    const id = c.req.param('id');
    const existing = db.prepare('SELECT id FROM repos WHERE id = ?').get(id);
    if (!existing) {
      return c.json({ error: 'Repository not found' }, 404);
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = TriggerAnalyzeSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid analyze payload', details: parsed.error.flatten() }, 400);
    }

    const effective = getEffectiveConfig(db, config);
    const defaultEngine = (effective.analyzerChain[0] as
      | 'strata'
      | 'opencode'
      | 'agy'
      | 'hermes'
      | 'mock'
      | undefined) ?? 'strata';
    const engine = parsed.data.engine ?? defaultEngine;
    const mode = parsed.data.mode ?? 'deep';
    const qRes = enqueueAnalysisJob(db, config, id, { engine, mode });
    return c.json(
      { job: qRes.job, position: qRes.position, already_queued: qRes.already_queued },
      202,
    );
  });

  api.get('/jobs', (c) => {
    const active = c.req.query('active') === 'true';
    if (active) {
      return c.json(getActiveQueueSnapshot(db));
    }

    const repoId = c.req.query('repo_id');
    const jobId = c.req.query('id');

    if (jobId) {
      const job = db.prepare('SELECT * FROM analysis_jobs WHERE id = ?').get(jobId);
      if (!job) return c.json({ error: 'Job not found' }, 404);
      return c.json({ job });
    }

    const items = repoId
      ? db
          .prepare('SELECT * FROM analysis_jobs WHERE repo_id = ? ORDER BY created_at DESC LIMIT 20')
          .all(repoId)
      : db.prepare('SELECT * FROM analysis_jobs ORDER BY created_at DESC LIMIT 30').all();

    return c.json({ items });
  });

  api.post('/jobs/stop-all', (c) => {
    return c.json(cancelAllActiveJobs(db));
  });

  api.post('/sync/stop', (c) => {
    return c.json(requestRepoSyncStop());
  });

  api.delete('/jobs/:id', (c) => {
    const id = c.req.param('id');
    const res = cancelQueuedJob(db, id);
    if (!res.ok) {
      if (res.reason === 'not_found') {
        return c.json({ ok: false, error: 'Không tìm thấy job', reason: res.reason }, 404);
      }
      return c.json(
        {
          ok: false,
          error:
            res.reason === 'already_running'
              ? 'Job đang chạy, không thể hủy'
              : 'Job đã hoàn tất, không thể hủy',
          reason: res.reason,
        },
        409,
      );
    }
    return c.json({ ok: true, job: res.job });
  });

  api.get('/sync-runs', (c) => {
    const items = db
      .prepare('SELECT * FROM sync_runs ORDER BY started_at DESC LIMIT 30')
      .all();
    return c.json({ items });
  });

  api.post('/sync', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = TriggerSyncSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid sync payload', details: parsed.error.flatten() }, 400);
    }

    try {
      const syncRun = await executeSyncRun(db, config, 'manual');
      return c.json({ sync_run: syncRun }, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      return c.json({ error: msg }, msg.includes('in progress') ? 409 : 500);
    }
  });


  api.post('/repos/:id/chat', async (c) => {
    const id = c.req.param('id');
    const repo = db.prepare('SELECT * FROM repos WHERE id = ?').get(id) as
      | RepoWithAnalysisRow
      | undefined;
    if (!repo) {
      return c.json({ ok: false, error: 'Repository not found' }, 404);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = DeepChatRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'Invalid chat payload' }, 400);
    }
    const messages = [...parsed.data.messages];
    if (parsed.data.question) {
      messages.push({ role: 'user', content: parsed.data.question });
    }
    if (messages.length === 0) {
      return c.json({ ok: false, error: 'Cần nhập câu hỏi để bắt đầu thảo luận.' }, 400);
    }

    const latestAnalysis = db
      .prepare(
        `SELECT markdown_vi, structured_json FROM repo_analyses WHERE repo_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(id) as { markdown_vi: string; structured_json: string } | undefined;

    let structured: unknown = undefined;
    if (latestAnalysis?.structured_json) {
      try {
        structured = JSON.parse(latestAnalysis.structured_json);
      } catch {
        structured = undefined;
      }
    }

    const doc = buildRepoChatDocument({
      fullName: repo.full_name,
      description: repo.description,
      githubUrl: repo.github_url,
      artifactType: repo.artifact_type,
      layer: repo.layer,
      category: repo.category,
      license: repo.license,
      stars: repo.stars,
      stars1d: repo.stars_1d,
      latestReleaseTag: repo.latest_release_tag,
      markdownVi: latestAnalysis?.markdown_vi ?? '',
      structured,
    });

    const effective = getEffectiveConfig(db, config);
    const chatRes = await runDeepChatWithStrata(
      {
        document: doc,
        documentLabel: repo.full_name,
        messages,
      },
      {
        baseUrl: effective.strataBaseUrl,
        model: effective.strataModel,
        maxTokens: Math.min(effective.strataMaxTokens, 6144),
        readTimeoutMs: effective.strataReadTimeoutMs,
      },
    );
    return c.json(chatRes, chatRes.ok ? 200 : 502);
  });


  registerPublishOpsRoutes(api, db, config, deps);
  registerDirectorySettingsRoutes(api, db, config);
  registerPublicWidgetsRoutes(api, db, config, deps);

  return api;
}
