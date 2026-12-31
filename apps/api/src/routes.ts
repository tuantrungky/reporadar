import crypto from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import fs from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { Hono } from 'hono';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  RepoFullNameSchema,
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
import { assertPublicHttpUrl, isPrivateOrReservedIp } from '../../../worker/news/safe-fetch.js';
import {
  buildNewsObsidianNote,
  buildRepoObsidianNote,
  putObsidianVaultNote,
} from '../../../worker/obsidian/export.js';
import {
  buildPublicDigestSnapshot,
  publishSnapshotToVercel,
  publishUiPolicyToVercel,
  renderDigestAsMarkdown,
} from '../../../worker/publish/exporter.js';
import {
  buildPublicNewsSnapshot,
  publishNewsSnapshotToVercel,
} from '../../../worker/publish/news.js';
import { getCachedMarketSnapshot } from '../../../worker/widgets/market.js';
import { fetchWeatherSnapshot } from '../../../worker/widgets/weather.js';
import { derivePublicBaseUrl, sendTelegramBroadcast } from '../../../worker/telegram-broadcast.js';
import {
  buildPeriodAnalyticsSummary,
  currentVnYearMonth,
  formatYearMonth,
  listReaderComments,
  previousYearMonth,
  upsertVercelSyncPayload,
  type AnalyticsGranularity,
  type VercelAdminSyncPayload,
} from './analytics.js';
import { buildWeeklyDigest } from '../../../worker/publish/weekly.js';
import {
  buildDeterministicWeeklyInfographic,
  publishWeeklySnapshotToVercel,
  WeeklyInfographicSnapshotSchema,
} from '../../../worker/publish/weekly-editorial.js';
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
import {
  ensureDirectoryCachePopulated,
  isValidHttpEndpointUrl,
  queryDirectory,
  refreshDirectoryFromLive,
  testDirectoryEndpoint,
  trackDirectoryRepo,
} from './directory.js';
import { getDigestPayload } from './digest.js';
import { refreshDigestImages } from './digest-images.js';
import {
  rebuildKnowledgeFts,
  searchKnowledgeBase,
  type KnowledgeRegion,
  type KnowledgeScope,
} from './knowledge-search.js';
import { getHealthSnapshot } from './mock-bridge.js';
import { createNewsRouter, type NewsRouterDeps } from './news-routes.js';
import {
  cancelAllActiveJobs,
  cancelQueuedJob,
  enqueueAnalysisJob,
  getActiveQueueSnapshot,
} from './queue.js';
import {
  executeNewsSyncRun,
  executeSyncRun,
  executeWeeklyInfographicRun,
  requestRepoSyncStop,
  startNewsScheduler,
  startSyncScheduler,
  startWeeklyInfographicScheduler,
} from './scheduler.js';
import { startTelegramIngestBot } from './telegram-bot.js';
import {
  buildUiPolicyFromConfig,
  discoverStrataModels,
  formatCronScheduleTimes,
  getEffectiveConfig,
  getPublicSettings,
  maybeSendTelegramBroadcast,
  TestConnectionSchema,
  testSettingConnection,
  updateSettings,
  UpdateSettingsSchema,
} from './settings.js';

interface RepoWithAnalysisRow {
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

function safeJsonArray(raw: string | null): string[] {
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
  deps: { news?: NewsRouterDeps; sessionSecret?: string } = {},
): Hono {
  const api = new Hono();

  // --- Auth Session Endpoints (public under auth middleware) ---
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

  // --- Digest (Báo sáng Bento) ---
  api.get('/digest', (c) => {
    return c.json(getDigestPayload(db, config));
  });

  api.get('/digest/weekly', (c) => {
    const effective = getEffectiveConfig(db, config);
    const rawDays = Number.parseInt(c.req.query('days') || '7', 10);
    const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(30, rawDays)) : 7;
    const digest = buildWeeklyDigest(db, { days, tz: effective.tz });
    if (c.req.query('format') === 'md') {
      c.header('Content-Type', 'text/markdown; charset=utf-8');
      c.header(
        'Content-Disposition',
        `attachment; filename="t-radar-weekly-${digest.period.to.slice(0, 10)}.md"`,
      );
      return c.body(digest.markdown_vi);
    }
    return c.json(digest);
  });

  api.get('/digest/weekly/infographic', (c) => {
    const effective = getEffectiveConfig(db, config);
    const rawDays = Number.parseInt(c.req.query('days') || '7', 10);
    const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(30, rawDays)) : 7;
    const forceRefresh = c.req.query('refresh') === '1';

    if (!forceRefresh && days === 7) {
      try {
        const cachedRow = db
          .prepare("SELECT value, updated_at FROM app_settings WHERE key = 'WEEKLY_INFOGRAPHIC_SNAPSHOT_JSON' LIMIT 1")
          .get() as { value: string; updated_at: string } | undefined;
        if (cachedRow?.value) {
          const parsed = WeeklyInfographicSnapshotSchema.safeParse(JSON.parse(cachedRow.value));
          const ageMs = Date.now() - Date.parse(cachedRow.updated_at || '');
          if (parsed.success && Number.isFinite(ageMs)) {
            const ttlMs =
              parsed.data.generated_by === 'strata' ? 7 * 24 * 3_600_000 : 24 * 3_600_000;
            if (ageMs < ttlMs) {
              return c.json({ snapshot: parsed.data, cached: true });
            }
          }
        }
      } catch {
        // Fall through to deterministic build
      }
    }

    const digest = buildWeeklyDigest(db, { days, tz: effective.tz });
    const snapshot = buildDeterministicWeeklyInfographic(digest);
    return c.json({ snapshot, cached: false });
  });

  api.post('/digest/weekly/generate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      days?: unknown;
      publish?: unknown;
      tabs?: unknown;
    };
    const rawDays = Number.parseInt(String(body?.days ?? 7), 10);
    const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(30, rawDays)) : 7;
    const wantPublish = body?.publish !== false;
    const validTabs = ['repo', 'intl', 'vn', 'interests'] as const;
    const tabs = Array.isArray(body?.tabs)
      ? body.tabs.filter((t): t is (typeof validTabs)[number] =>
          (validTabs as readonly string[]).includes(String(t)),
        )
      : undefined;

    const res = await executeWeeklyInfographicRun(db, config, {
      days,
      publish: wantPublish,
      trigger: 'manual',
      tabs: tabs && tabs.length > 0 ? tabs : undefined,
    });
    if (!res.ok && res.skipped) {
      return c.json(res, 409);
    }
    return c.json(res, res.ok ? 200 : 500);
  });

  // --- Unified Operations Center (Sync & Publish with multi-target selection + all) ---
  const UnifiedSyncSchema = z.object({
    targets: z
      .union([z.literal('all'), z.array(z.enum(['repo', 'intl', 'vn'])).min(1)])
      .optional()
      .default('all'),
  });

  api.post('/sync/unified', async (c) => {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = UnifiedSyncSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'Tham số targets không hợp lệ.' }, 400);
    }
    const selectedTargets: Array<'repo' | 'intl' | 'vn'> =
      parsed.data.targets === 'all'
        ? ['repo', 'intl', 'vn']
        : Array.from(new Set(parsed.data.targets));

    const wantRepo = selectedTargets.includes('repo');
    const newsRegions = selectedTargets.filter((t): t is 'intl' | 'vn' => t === 'intl' || t === 'vn');

    const results: {
      repo?: { ok: boolean; error?: string; sync_run_id?: string };
      news?: {
        ok: boolean;
        error?: string;
        regions?: Array<'intl' | 'vn'>;
        clustersCreated?: number;
        itemsIngested?: number;
        publishedCount?: number;
      };
    } = {};

    const tasks: Array<Promise<void>> = [];
    if (wantRepo) {
      tasks.push(
        executeSyncRun(db, config, 'manual')
          .then((syncRun) => {
            const id = (syncRun as { id?: string } | null)?.id;
            results.repo = { ok: true, ...(id ? { sync_run_id: id } : {}) };
          })
          .catch((err) => {
            results.repo = {
              ok: false,
              error: err instanceof Error ? err.message : 'Đồng bộ Repo thất bại.',
            };
          }),
      );
    }
    if (newsRegions.length > 0) {
      tasks.push(
        executeNewsSyncRun(
          db,
          config,
          {
            regions: newsRegions,
            ...(deps.news?.fetchImpl || deps.news?.dnsLookup
              ? {
                  fetchOptions: {
                    ...(deps.news?.fetchImpl ? { fetchImpl: deps.news.fetchImpl } : {}),
                    ...(deps.news?.dnsLookup ? { dnsLookup: deps.news.dnsLookup } : {}),
                  },
                }
              : {}),
          },
        )
          .then((res) => {
            results.news = {
              ok: true,
              regions: newsRegions,
              clustersCreated: res.clustersCreated,
              itemsIngested: res.itemsIngested,
              publishedCount: res.publishedCount,
            };
          })
          .catch((err) => {
            results.news = {
              ok: false,
              regions: newsRegions,
              error: err instanceof Error ? err.message : 'Quét tin tức thất bại.',
            };
          }),
      );
    }

    await Promise.allSettled(tasks);
    const statuses = [results.repo?.ok, results.news?.ok].filter((v): v is boolean => v !== undefined);
    const ok = statuses.length > 0 && statuses.every(Boolean);
    const partial = statuses.some(Boolean) && !ok;
    return c.json({ ok, partial, targets: selectedTargets, results }, ok ? 200 : partial ? 207 : 500);
  });

  const UnifiedPublishSchema = z.object({
    targets: z
      .union([z.literal('all'), z.array(z.enum(['repo', 'news', 'weekly', 'ui_policy'])).min(1)])
      .optional()
      .default('all'),
    broadcast: z.boolean().optional().default(false),
  });

  api.post('/publish/unified', async (c) => {
    ensureDirectoryCachePopulated(db);
    const effective = getEffectiveConfig(db, config);
    if (!effective.vercelPublishUrl || !effective.vercelPublishToken) {
      return c.json(
        {
          ok: false,
          error: 'Chưa cấu hình VERCEL_PUBLISH_URL và VERCEL_PUBLISH_TOKEN trong Cài đặt.',
        },
        400,
      );
    }

    const raw = await c.req.json().catch(() => ({}));
    const parsed = UnifiedPublishSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'Tham số targets không hợp lệ.' }, 400);
    }

    const selectedTargets: Array<'repo' | 'news' | 'weekly' | 'ui_policy'> =
      parsed.data.targets === 'all'
        ? ['repo', 'news', 'weekly', 'ui_policy']
        : Array.from(new Set(parsed.data.targets));

    const extraSecrets = [
      effective.githubToken,
      effective.agentBridgeToken,
      effective.webhookUrl,
      effective.authPass,
      effective.vercelPublishToken,
      effective.telegramBotToken ?? '',
    ];

    const results: {
      repo?: { ok: boolean; edition_date?: string; error?: string; telegram_sent?: boolean };
      news?: {
        ok: boolean;
        edition_date?: string;
        count?: number;
        added?: number;
        updated?: number;
        skipped?: boolean;
        error?: string;
      };
      weekly?: { ok: boolean; error?: string };
      ui_policy?: { ok: boolean; error?: string };
    } = {};

    if (selectedTargets.includes('repo')) {
      try {
        const snapshot = buildPublicDigestSnapshot(db, {
          tz: effective.tz,
          scheduleTimes: formatCronScheduleTimes(effective.syncCron),
          uiFlags: buildUiPolicyFromConfig(effective),
          extraSecrets,
        });
        const res = await publishSnapshotToVercel(
          snapshot,
          effective.vercelPublishUrl,
          effective.vercelPublishToken,
          deps.news?.fetchImpl,
        );
        let telegramSent: boolean | undefined;
        if (res.ok && parsed.data.broadcast) {
          const tg = await maybeSendTelegramBroadcast(db, effective, snapshot, { force: true });
          telegramSent = Boolean(tg.attempted && tg.ok);
        }
        results.repo = {
          ok: res.ok,
          edition_date: res.edition_date,
          ...(res.error ? { error: res.error } : {}),
          ...(telegramSent !== undefined ? { telegram_sent: telegramSent } : {}),
        };
      } catch (err) {
        results.repo = {
          ok: false,
          error: err instanceof Error ? err.message : 'Lỗi xuất bản Repo sáng.',
        };
      }
    }

    if (selectedTargets.includes('news')) {
      try {
        const newsSnapshot = buildPublicNewsSnapshot(db, {
          tz: effective.tz,
          scheduleTimes: formatCronScheduleTimes(effective.newsCron ?? '30 5 * * *; 1 15 * * *'),
          extraSecrets,
        });
        const pubRes = await publishNewsSnapshotToVercel(
          newsSnapshot,
          effective.vercelPublishUrl,
          effective.vercelPublishToken,
          deps.news?.fetchImpl,
        );
        results.news = {
          ok: pubRes.ok,
          edition_date: pubRes.edition_date,
          count: pubRes.count,
          added: pubRes.added,
          updated: pubRes.updated,
          skipped: pubRes.skipped,
          ...(pubRes.error ? { error: pubRes.error } : {}),
        };
      } catch (err) {
        results.news = {
          ok: false,
          error: err instanceof Error ? err.message : 'Lỗi xuất bản Tin tức.',
        };
      }
    }

    if (selectedTargets.includes('weekly')) {
      try {
        let weeklySnapshot = null;
        try {
          const cached = db
            .prepare(`SELECT value FROM app_settings WHERE key = 'WEEKLY_INFOGRAPHIC_SNAPSHOT_JSON' LIMIT 1`)
            .get() as { value: string } | undefined;
          if (cached?.value) {
            const p = WeeklyInfographicSnapshotSchema.safeParse(JSON.parse(cached.value));
            if (p.success) weeklySnapshot = p.data;
          }
        } catch {
          weeklySnapshot = null;
        }
        if (!weeklySnapshot) {
          const weeklyDigest = buildWeeklyDigest(db, { days: 7, tz: effective.tz });
          weeklySnapshot = buildDeterministicWeeklyInfographic(weeklyDigest);
        }
        const pubWeekly = await publishWeeklySnapshotToVercel(
          weeklySnapshot as never,
          effective.vercelPublishUrl,
          effective.vercelPublishToken,
          deps.news?.fetchImpl,
        );
        results.weekly = pubWeekly;
      } catch (err) {
        results.weekly = {
          ok: false,
          error: err instanceof Error ? err.message : 'Lỗi xuất bản Infographic tuần.',
        };
      }
    }

    if (selectedTargets.includes('ui_policy')) {
      try {
        const pubPolicy = await publishUiPolicyToVercel(
          buildUiPolicyFromConfig(effective),
          effective.vercelPublishUrl,
          effective.vercelPublishToken,
          deps.news?.fetchImpl,
        );
        results.ui_policy = { ok: pubPolicy.ok, ...(pubPolicy.error ? { error: pubPolicy.error } : {}) };
      } catch (err) {
        results.ui_policy = {
          ok: false,
          error: err instanceof Error ? err.message : 'Lỗi đồng bộ cấu hình UI.',
        };
      }
    }

    const statuses = Object.values(results).map((r) => r.ok);
    const ok = statuses.length > 0 && statuses.every(Boolean);
    const partial = statuses.some(Boolean) && !ok;
    return c.json({ ok, partial, targets: selectedTargets, results }, ok ? 200 : partial ? 207 : 502);
  });

  api.post('/digest/refresh-images', async (c) => {
    const res = await refreshDigestImages(db);
    return c.json({ ok: true, ...res });
  });

  api.get('/digest/export', (c) => {
    ensureDirectoryCachePopulated(db);
    const effective = getEffectiveConfig(db, config);
    const format = c.req.query('format') === 'md' ? 'md' : 'json';
    const snapshot = buildPublicDigestSnapshot(db, {
      tz: effective.tz,
      scheduleTimes: formatCronScheduleTimes(effective.syncCron),
      uiFlags: buildUiPolicyFromConfig(effective),
      extraSecrets: [
        effective.githubToken,
        effective.agentBridgeToken,
        effective.webhookUrl,
        effective.authPass,
        effective.vercelPublishToken,
        effective.telegramBotToken ?? '',
      ],
    });

    if (format === 'md') {
      const md = renderDigestAsMarkdown(snapshot);
      c.header('Content-Type', 'text/markdown; charset=utf-8');
      c.header(
        'Content-Disposition',
        `attachment; filename="bao-sang-${snapshot.edition_date}.md"`,
      );
      return c.body(md);
    }

    c.header('Content-Type', 'application/json; charset=utf-8');
    c.header(
      'Content-Disposition',
      `attachment; filename="bao-sang-${snapshot.edition_date}.json"`,
    );
    return c.body(JSON.stringify(snapshot, null, 2));
  });

  api.post('/digest/publish', async (c) => {
    ensureDirectoryCachePopulated(db);
    const effective = getEffectiveConfig(db, config);
    if (!effective.vercelPublishUrl || !effective.vercelPublishToken) {
      return c.json(
        {
          ok: false,
          error: 'Chưa cấu hình VERCEL_PUBLISH_URL và VERCEL_PUBLISH_TOKEN trong Cài đặt.',
        },
        400,
      );
    }

    const body = await c.req.json().catch(() => ({}));
    const wantBroadcast = Boolean(
      body && typeof body === 'object' && (body as { broadcast?: unknown }).broadcast === true,
    );

    const snapshot = buildPublicDigestSnapshot(db, {
      tz: effective.tz,
      scheduleTimes: formatCronScheduleTimes(effective.syncCron),
      uiFlags: buildUiPolicyFromConfig(effective),
      extraSecrets: [
        effective.githubToken,
        effective.agentBridgeToken,
        effective.webhookUrl,
        effective.authPass,
        effective.vercelPublishToken,
        effective.telegramBotToken ?? '',
      ],
    });
    const res = await publishSnapshotToVercel(
      snapshot,
      effective.vercelPublishUrl,
      effective.vercelPublishToken,
    );

    let telegram: Awaited<ReturnType<typeof maybeSendTelegramBroadcast>> | undefined;
    if (res.ok) {
      // Best-effort push weekly infographic snapshot to Vercel alongside daily digest
      try {
        const weeklyDigest = buildWeeklyDigest(db, { days: 7, tz: effective.tz });
        const weeklySnapshot = buildDeterministicWeeklyInfographic(weeklyDigest);
        await publishWeeklySnapshotToVercel(
          weeklySnapshot,
          effective.vercelPublishUrl,
          effective.vercelPublishToken,
        );
      } catch {
        // non-fatal
      }
    }
    if (res.ok && wantBroadcast) {
      telegram = await maybeSendTelegramBroadcast(db, effective, snapshot, { force: true });
    }

    return c.json(telegram ? { ...res, telegram } : res, res.ok ? 200 : 502);
  });

  // --- Knowledge Archive & FTS5 Search ---
  api.get('/knowledge/search', (c) => {
    const scopeRaw = c.req.query('scope') || 'all';
    const scope: KnowledgeScope =
      scopeRaw === 'news' || scopeRaw === 'repos' ? scopeRaw : 'all';
    const regionRaw = c.req.query('region') || 'all';
    const region: KnowledgeRegion =
      regionRaw === 'intl' || regionRaw === 'vn' || regionRaw === 'interests'
        ? regionRaw
        : 'all';
    const daysRaw = Number.parseInt(c.req.query('days') || '0', 10);
    const limitRaw = Number.parseInt(c.req.query('limit') || '25', 10);
    const offsetRaw = Number.parseInt(c.req.query('offset') || '0', 10);
    const result = searchKnowledgeBase(db, {
      q: c.req.query('q') || '',
      scope,
      region,
      includeArchived: c.req.query('include_archived') !== 'false',
      onlyArchived: c.req.query('only_archived') === 'true',
      days: Number.isFinite(daysRaw) && daysRaw > 0 ? daysRaw : undefined,
      category: c.req.query('category') || '',
      limit: Number.isFinite(limitRaw) ? limitRaw : 25,
      offset: Number.isFinite(offsetRaw) ? offsetRaw : 0,
    });
    return c.json(result);
  });

  api.post('/knowledge/reindex', (c) => {
    const res = rebuildKnowledgeFts(db);
    return c.json({ ok: true, ...res });
  });

  // --- Directory (Kho GoodAIList) ---
  api.get('/directory', (c) => {
    const page = Number.parseInt(c.req.query('page') || '1', 10) || 1;
    const limit = Number.parseInt(c.req.query('limit') || '50', 10) || 50;
    const sortOrder = c.req.query('sort_order') === 'asc' ? 'asc' : 'desc';
    const radarStateRaw = c.req.query('radar_state') || 'all';
    const radar_state =
      radarStateRaw === 'tracked' || radarStateRaw === 'untracked' || radarStateRaw === 'analyzed'
        ? radarStateRaw
        : 'all';

    return c.json(
      queryDirectory(db, {
        page,
        limit,
        search: c.req.query('search') || '',
        artifact_type: c.req.query('artifact_type') || '',
        layer: c.req.query('layer') || '',
        category: c.req.query('category') || '',
        country: c.req.query('country') || '',
        is_new: c.req.query('is_new') || '',
        sort_by: c.req.query('sort_by') || 'rank',
        sort_order: sortOrder,
        radar_state,
      }),
    );
  });

  api.post('/directory/refresh', async (c) => {
    const effective = getEffectiveConfig(db, config);
    const res = await refreshDirectoryFromLive(db, effective);
    return c.json(res, res.ok ? 200 : 200);
  });

  const TestDirectoryEndpointSchema = z.object({
    url: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .refine((v) => isValidHttpEndpointUrl(v), {
        message: 'URL endpoint phải dùng http:// hoặc https:// hợp lệ và không chứa user/pass.',
      }),
    kind: z.enum(['goodaistack_html', 'goodailist_json', 'auto']).default('auto'),
  });

  api.post('/directory/endpoints/test', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = TestDirectoryEndpointSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          latencyMs: 0,
          detectedKind: null,
          repoCount: 0,
          sampleTop3: [],
          message: 'URL không hợp lệ',
          detail: 'Chỉ hỗ trợ URL http:// hoặc https:// hợp lệ và không chứa user/pass.',
        },
        400,
      );
    }
    const res = await testDirectoryEndpoint(parsed.data);
    return c.json(res, 200);
  });

  const TrackDirectorySchema = z.object({
    full_name: RepoFullNameSchema,
    analyze: z.boolean().optional(),
    user_status: z.enum(['unread', 'watchlist']).optional(),
  });

  api.post('/directory/track', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = TrackDirectorySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid directory track payload', details: parsed.error.flatten() }, 400);
    }

    try {
      const effective = getEffectiveConfig(db, config);
      const res = await trackDirectoryRepo(db, effective, parsed.data.full_name, {
        analyze: parsed.data.analyze,
        userStatus: parsed.data.user_status,
      });
      return c.json(
        {
          repo_id: res.repo_id,
          job_id: res.job_id,
          queue_position: res.queue_position,
          already_existed: res.already_existed,
          already_queued: res.already_queued,
        },
        201,
      );
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Track failed' }, 404);
    }
  });

  // --- Settings (Cài đặt) ---
  api.get('/settings', (c) => {
    return c.json(getPublicSettings(db, config));
  });

  api.put('/settings', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = UpdateSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid settings payload', details: parsed.error.flatten() }, 400);
    }

    const updated = updateSettings(db, config, parsed.data);
    if (parsed.data.SYNC_CRON !== undefined || parsed.data.TZ !== undefined) {
      startSyncScheduler(db, config);
    }
    if (
      parsed.data.NEWS_CRON !== undefined ||
      parsed.data.NEWS_ENABLED !== undefined ||
      parsed.data.TZ !== undefined
    ) {
      startNewsScheduler(db, config);
    }
    if (
      parsed.data.WEEKLY_AI_AUTO_ENABLED !== undefined ||
      parsed.data.WEEKLY_AI_CRON !== undefined ||
      parsed.data.WEEKLY_AI_AUTO_PUBLISH !== undefined ||
      parsed.data.TZ !== undefined
    ) {
      startWeeklyInfographicScheduler(db, config);
    }
    if (
      parsed.data.TELEGRAM_INGEST_ENABLED !== undefined ||
      parsed.data.TELEGRAM_BOT_TOKEN !== undefined ||
      parsed.data.TELEGRAM_ALLOWED_USER_ID !== undefined
    ) {
      startTelegramIngestBot(db, config);
    }

    let vercelPolicySync:
      | { attempted: boolean; ok: boolean; updated_at?: string; error?: string }
      | undefined;
    const uiPolicyChanged =
      parsed.data.WIDGET_UTILITY_ENABLED !== undefined ||
      parsed.data.WIDGET_TICKER_ENABLED !== undefined ||
      parsed.data.FOOTER_DONATE_ENABLED !== undefined ||
      parsed.data.FOOTER_SHOUTOUT_ENABLED !== undefined ||
      parsed.data.SHOUTOUT_TELEGRAM_ENABLED !== undefined ||
      parsed.data.SHOUTOUT_TELEGRAM_MAX_PER_HOUR !== undefined ||
      parsed.data.VERCEL_PUBLISH_URL !== undefined ||
      parsed.data.VERCEL_PUBLISH_TOKEN !== undefined;

    if (uiPolicyChanged) {
      const effective = getEffectiveConfig(db, config);
      if (effective.vercelPublishUrl && effective.vercelPublishToken) {
        try {
          const syncRes = await publishUiPolicyToVercel(
            buildUiPolicyFromConfig(effective),
            effective.vercelPublishUrl,
            effective.vercelPublishToken,
          );
          vercelPolicySync = {
            attempted: true,
            ok: syncRes.ok,
            updated_at: syncRes.updated_at,
            error: syncRes.error,
          };
        } catch (err) {
          vercelPolicySync = {
            attempted: true,
            ok: false,
            error: err instanceof Error ? err.message : 'Policy sync failed',
          };
        }
      }
    }

    return c.json({
      ...updated,
      ...(vercelPolicySync ? { vercel_policy_sync: vercelPolicySync } : {}),
    });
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

  api.post('/settings/strata-models', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { baseUrl?: string } | null;
    const effective = getEffectiveConfig(db, config);
    const targetUrl = (body?.baseUrl ?? '').trim() || effective.strataBaseUrl;
    const res = await discoverStrataModels(targetUrl, effective.strataConnectTimeoutMs);
    return c.json(res, res.ok ? 200 : 502);
  });

  api.post('/repos/:id/obsidian', async (c) => {
    const id = c.req.param('id');
    const repo = db.prepare('SELECT * FROM repos WHERE id = ?').get(id) as
      | RepoWithAnalysisRow
      | undefined;
    if (!repo) {
      return c.json({ ok: false, error: 'Repository not found' }, 404);
    }
    const latest = db
      .prepare(
        `SELECT relevance_score, tldr, markdown_vi, compatibility_tags_json, created_at
         FROM repo_analyses WHERE repo_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(id) as
      | {
          relevance_score: number | null;
          tldr: string | null;
          markdown_vi: string | null;
          compatibility_tags_json: string | null;
          created_at: string;
        }
      | undefined;

    const effective = getEffectiveConfig(db, config);
    const note = buildRepoObsidianNote(
      {
        full_name: repo.full_name,
        owner: repo.owner,
        name: repo.name,
        github_url: repo.github_url,
        description: repo.description,
        artifact_type: repo.artifact_type,
        layer: repo.layer,
        category: repo.category,
        license: repo.license,
        stars: repo.stars,
        stars_1d: repo.stars_1d,
        latest_release_tag: repo.latest_release_tag,
        fit_score: latest?.relevance_score ?? null,
        tldr: latest?.tldr ?? null,
        markdown_vi: latest?.markdown_vi ?? null,
        compatibility_tags: safeJsonArray(latest?.compatibility_tags_json ?? null),
        updated_at: latest?.created_at ?? repo.last_seen_at,
      },
      effective.obsidianVaultFolder ?? 'RepoRadar',
    );

    const res = await putObsidianVaultNote(
      {
        apiUrl: effective.obsidianApiUrl ?? '',
        apiKey: effective.obsidianApiKey ?? '',
        vaultFolder: effective.obsidianVaultFolder ?? 'RepoRadar',
      },
      note.path,
      note.markdown,
    );
    return c.json({ ...res, entities: note.entities }, res.ok ? 200 : 502);
  });

  api.post('/obsidian/sync', async (c) => {
    const effective = getEffectiveConfig(db, config);
    const apiUrl = effective.obsidianApiUrl ?? '';
    const apiKey = effective.obsidianApiKey ?? '';
    const folder = effective.obsidianVaultFolder ?? 'RepoRadar';
    if (!apiUrl || !apiKey) {
      return c.json(
        { ok: false, error: 'Chưa cấu hình OBSIDIAN_API_URL hoặc OBSIDIAN_API_KEY.' },
        400,
      );
    }

    const body = (await c.req.json().catch(() => null)) as { limit?: number } | null;
    const limit = Math.max(1, Math.min(100, Number(body?.limit ?? 30) || 30));

    const newsRows = db
      .prepare(
        `SELECT * FROM news_clusters
         WHERE (status = 'published' OR COALESCE(is_interest, 0) = 1)
         ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(limit) as Array<Record<string, unknown>>;

    const repoRows = db
      .prepare(
        `SELECT r.*, ra.relevance_score, ra.tldr, ra.markdown_vi, ra.compatibility_tags_json, ra.created_at AS analyzed_at
         FROM repos r
         INNER JOIN repo_analyses ra ON ra.id = (
           SELECT id FROM repo_analyses WHERE repo_id = r.id ORDER BY created_at DESC LIMIT 1
         )
         WHERE r.user_status != 'ignored'
         ORDER BY ra.relevance_score DESC, r.stars_1d DESC
         LIMIT ?`,
      )
      .all(Math.min(limit, 30)) as Array<
      RepoWithAnalysisRow & {
        markdown_vi: string | null;
        analyzed_at: string | null;
      }
    >;

    let exportedNews = 0;
    let exportedRepos = 0;
    let failed = 0;
    let lastError = '';

    const parseArr = (raw: unknown): string[] => {
      if (typeof raw !== 'string' || !raw.trim()) return [];
      try {
        const p = JSON.parse(raw);
        return Array.isArray(p) ? p.map(String) : [];
      } catch {
        return [];
      }
    };

    for (const row of newsRows) {
      let sourceLinks: Array<{ title: string; url: string; source_name?: string; kind?: string }> = [];
      let commentsDiscussion = null;
      try {
        if (typeof row.source_links_json === 'string') {
          sourceLinks = JSON.parse(row.source_links_json);
        }
      } catch {
        // ignore
      }
      try {
        if (typeof row.comments_discussion_json === 'string' && row.comments_discussion_json.trim()) {
          commentsDiscussion = JSON.parse(row.comments_discussion_json);
        }
      } catch {
        // ignore
      }
      const note = buildNewsObsidianNote(
        {
          id: String(row.id),
          region: row.region === 'vn' ? 'vn' : 'intl',
          is_interest: Boolean(row.is_interest),
          submitted_via: row.submitted_via ? String(row.submitted_via) : null,
          headline_vi: String(row.headline_vi ?? ''),
          summary_vi: String(row.summary_vi ?? ''),
          detail_vi: String(row.detail_vi ?? ''),
          key_points: parseArr(row.key_points_json),
          opportunities: parseArr(row.opportunities_json),
          takeaway_vi: String(row.takeaway_vi ?? ''),
          category: String(row.category ?? 'AI'),
          trust_level: String(row.trust_level ?? 'multi_source'),
          importance_score: Number(row.importance_score ?? 0),
          source_links: sourceLinks,
          comments_discussion: commentsDiscussion,
          created_at: row.created_at ? String(row.created_at) : undefined,
          updated_at: row.updated_at ? String(row.updated_at) : undefined,
        },
        folder,
      );
      const r = await putObsidianVaultNote({ apiUrl, apiKey, vaultFolder: folder }, note.path, note.markdown);
      if (r.ok) exportedNews += 1;
      else {
        failed += 1;
        lastError = r.error ?? 'failed';
      }
    }

    for (const repo of repoRows) {
      const note = buildRepoObsidianNote(
        {
          full_name: repo.full_name,
          owner: repo.owner,
          name: repo.name,
          github_url: repo.github_url,
          description: repo.description,
          artifact_type: repo.artifact_type,
          layer: repo.layer,
          category: repo.category,
          license: repo.license,
          stars: repo.stars,
          stars_1d: repo.stars_1d,
          latest_release_tag: repo.latest_release_tag,
          fit_score: repo.relevance_score,
          tldr: repo.tldr,
          markdown_vi: repo.markdown_vi,
          compatibility_tags: safeJsonArray(repo.compatibility_tags_json),
          updated_at: repo.analyzed_at ?? repo.last_seen_at,
        },
        folder,
      );
      const r = await putObsidianVaultNote({ apiUrl, apiKey, vaultFolder: folder }, note.path, note.markdown);
      if (r.ok) exportedRepos += 1;
      else {
        failed += 1;
        lastError = r.error ?? 'failed';
      }
    }

    return c.json({
      ok: failed === 0,
      exportedNews,
      exportedRepos,
      failed,
      ...(lastError ? { error: lastError } : {}),
    });
  });

  api.post('/settings/test', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = TestConnectionSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid test target', details: parsed.error.flatten() }, 400);
    }
    const result = await testSettingConnection(db, config, parsed.data.target);
    return c.json(result);
  });

  // --- SSRF-Safe Image Proxy (solves hotlink blocking like Dân trí CDN) ---
  api.get('/media/proxy', async (c) => {
    const targetParam = (c.req.query('url') || '').trim();
    if (!targetParam || targetParam.length > 2048) {
      return c.json({ error: 'Missing or invalid url parameter' }, 400);
    }

    const validateHttpsPublic = async (raw: string): Promise<URL> => {
      const parsed = assertPublicHttpUrl(raw);
      if (parsed.protocol !== 'https:') {
        throw new Error('Only https image URLs are allowed');
      }
      const host = parsed.hostname.replace(/^\[|\]$/g, '');
      if (isIP(host) === 0) {
        const records = await dnsLookup(host, { all: true, verbatim: true });
        if (records.length === 0 || records.some((r) => isPrivateOrReservedIp(r.address))) {
          throw new Error('Blocked DNS resolution');
        }
      }
      return parsed;
    };

    let currentUrl: URL;
    try {
      currentUrl = await validateHttpsPublic(targetParam);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Blocked URL' }, 403);
    }

    const maxRedirects = 3;
    const maxBytes = 5 * 1024 * 1024;
    let upstream: Response | null = null;
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      try {
        upstream = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(8_000),
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            Referer: `https://${currentUrl.host}/`,
          },
        });
      } catch {
        return c.json({ error: 'Failed to fetch upstream image' }, 502);
      }

      if ([301, 302, 303, 307, 308].includes(upstream.status)) {
        const loc = upstream.headers.get('location');
        if (!loc || hop >= maxRedirects) {
          return c.json({ error: 'Too many redirects' }, 502);
        }
        try {
          currentUrl = await validateHttpsPublic(new URL(loc, currentUrl).toString());
        } catch {
          return c.json({ error: 'Blocked redirect URL' }, 403);
        }
        continue;
      }
      break;
    }

    if (!upstream || !upstream.ok) {
      return c.json({ error: `Upstream HTTP ${upstream?.status ?? 502}` }, 502);
    }

    const rawCt = (upstream.headers.get('content-type') || '').split(';')[0]!.trim().toLowerCase();
    if (!rawCt.startsWith('image/') || rawCt === 'image/svg+xml') {
      return c.json({ error: 'Unsupported content type' }, 415);
    }

    const clRaw = upstream.headers.get('content-length');
    if (clRaw) {
      const cl = Number.parseInt(clRaw, 10);
      if (Number.isFinite(cl) && cl > maxBytes) {
        return c.json({ error: 'Image exceeds size limit' }, 413);
      }
    }

    const arrBuf = await upstream.arrayBuffer();
    if (arrBuf.byteLength === 0 || arrBuf.byteLength > maxBytes) {
      return c.json({ error: 'Image empty or exceeds size limit' }, 413);
    }

    return new Response(arrBuf, {
      status: 200,
      headers: {
        'Content-Type': rawCt,
        'Content-Length': String(arrBuf.byteLength),
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  });

  // --- Utility Widgets: Market (SJC / VCB USD / World XAU & XAG / VN Silver), Weather & Hot News ---
  api.get('/widgets/market', async (c) => {
    const force = c.req.query('refresh') === '1';
    try {
      const data = await getCachedMarketSnapshot({ force });
      return c.json(data);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Không tải được dữ liệu thị trường.' },
        502,
      );
    }
  });

  api.get('/widgets/weather', async (c) => {
    const effective = getEffectiveConfig(db, config);
    const force = c.req.query('refresh') === '1';
    const rawLat = c.req.query('lat');
    const rawLon = c.req.query('lon');
    const qCity = c.req.query('city')?.trim() || undefined;
    const lat = rawLat !== undefined ? Number(rawLat) : undefined;
    const lon = rawLon !== undefined ? Number(rawLon) : undefined;
    const hasCoords = Number.isFinite(lat) && Number.isFinite(lon);
    const clientIp = extractClientIp(c, { trustProxy: Boolean(effective.trustProxy) });
    try {
      const data = await fetchWeatherSnapshot({
        lat: hasCoords ? lat : undefined,
        lon: hasCoords ? lon : undefined,
        city: qCity,
        clientIp,
        locationSource: hasCoords ? 'gps' : undefined,
        force,
      });
      return c.json(data);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Không tải được dữ liệu thời tiết.' },
        502,
      );
    }
  });

  api.get('/widgets/hot-news', (c) => {
    const nowIso = new Date().toISOString();
    const newsRows = db
      .prepare(
        `SELECT id, region, headline_vi, importance_score, updated_at, source_links_json
         FROM news_clusters
         WHERE status = 'published'
           AND safety_ok = 1
           AND is_ai_slop_media = 0
           AND COALESCE(is_interest, 0) = 0
           AND expires_at >= ?
         ORDER BY updated_at DESC, importance_score DESC
         LIMIT 5`,
      )
      .all(nowIso) as Array<{
      id: string;
      region: string;
      headline_vi: string;
      importance_score: number;
      updated_at: string;
      source_links_json: string;
    }>;

    const items: Array<{
      id: string;
      kind: 'news' | 'repo';
      region: 'intl' | 'vn' | 'repo';
      title: string;
      source: string;
      score: number | null;
      updated_at: string;
    }> = newsRows.map((row) => {
      let source = row.region === 'vn' ? 'Việt Nam' : 'Quốc tế';
      try {
        const links = JSON.parse(row.source_links_json || '[]') as Array<{ source_name?: string }>;
        if (links[0]?.source_name) source = links[0].source_name;
      } catch {
        // keep default
      }
      return {
        id: row.id,
        kind: 'news',
        region: row.region === 'vn' ? 'vn' : 'intl',
        title: row.headline_vi,
        source,
        score: row.importance_score,
        updated_at: row.updated_at,
      };
    });

    if (items.length < 5) {
      const repoRows = db
        .prepare(
          `SELECT id, full_name, description, stars_1d, last_seen_at
           FROM repos
           WHERE user_status != 'ignored'
           ORDER BY is_new_badge DESC, stars_1d DESC, last_seen_at DESC
           LIMIT ?`,
        )
        .all(5 - items.length) as Array<{
        id: string;
        full_name: string;
        description: string;
        stars_1d: number;
        last_seen_at: string;
      }>;
      for (const r of repoRows) {
        items.push({
          id: r.id,
          kind: 'repo',
          region: 'repo',
          title: `${r.full_name}${r.description ? ` — ${r.description}` : ''}`.slice(0, 140),
          source: r.stars_1d > 0 ? `+${r.stars_1d} ★` : 'Repo',
          score: r.stars_1d,
          updated_at: r.last_seen_at,
        });
      }
    }

    return c.json({ items });
  });

  // --- Shoutouts (quick 200-char reader feedback -> SQLite + optional Telegram) ---
  const shoutoutRateHits = new Map<string, number[]>();
  const ShoutoutBodySchema = z.object({
    message: z.string().trim().min(2, 'Nội dung tối thiểu 2 ký tự').max(200, 'Tối đa 200 ký tự'),
    author: z.string().trim().max(40).optional(),
    page: z.string().trim().max(60).optional(),
    website: z.string().optional(),
  });

  api.get('/shoutouts', (c) => {
    const items = db
      .prepare('SELECT id, author, message, source, page, created_at FROM shoutouts ORDER BY created_at DESC LIMIT 50')
      .all() as Array<{
      id: string;
      author: string;
      message: string;
      source: string;
      page: string | null;
      created_at: string;
    }>;
    const totalRow = db.prepare('SELECT COUNT(*) AS cnt FROM shoutouts').get() as { cnt: number };
    return c.json({ items, total: totalRow?.cnt ?? items.length });
  });

  api.post('/shoutouts', async (c) => {
    const effective = getEffectiveConfig(db, config);
    if (effective.footerShoutoutEnabled === false) {
      return c.json({ ok: false, error: 'Ô góp ý nhanh hiện đang tắt trong Cài đặt.' }, 403);
    }

    const ip = extractClientIp(c, { trustProxy: Boolean(effective.trustProxy) });
    const now = Date.now();
    const prevHits = (shoutoutRateHits.get(ip) ?? []).filter((t) => now - t < 15 * 60_000);
    if (prevHits.length >= 3) {
      c.header('Retry-After', '900');
      return c.json({ ok: false, error: 'Bạn gửi quá nhanh (tối đa 3 góp ý / 15 phút).' }, 429);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = ShoutoutBodySchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { ok: false, error: parsed.error.issues[0]?.message || 'Nội dung góp ý không hợp lệ.' },
        400,
      );
    }

    if (parsed.data.website && parsed.data.website.trim().length > 0) {
      return c.json({ ok: true, id: 'ignored', telegram_sent: false });
    }

    const author = parsed.data.author?.trim() || 'Ẩn danh';
    const message = parsed.data.message.trim();
    const page = parsed.data.page?.trim() || null;

    const urlCount = (message.match(/(?:https?:\/\/|t\.me\/)/gi) ?? []).length;
    if (urlCount > 1) {
      return c.json({ ok: false, error: 'Góp ý không được chứa quá 1 liên kết.' }, 400);
    }

    // Dedupe identical message within 30 minutes
    const dedupeCutoffIso = new Date(now - 30 * 60_000).toISOString();
    const dupRow = db
      .prepare(
        `SELECT id FROM shoutouts WHERE LOWER(TRIM(message)) = LOWER(TRIM(?)) AND created_at >= ? LIMIT 1`,
      )
      .get(message, dedupeCutoffIso) as { id: string } | undefined;
    if (dupRow) {
      return c.json({ ok: true, id: dupRow.id, duplicate: true, telegram_sent: false });
    }

    prevHits.push(now);
    shoutoutRateHits.set(ip, prevHits);

    const id = `sh-${crypto.randomUUID().slice(0, 10)}`;
    const createdAt = new Date(now).toISOString();

    db.prepare(
      `INSERT INTO shoutouts (id, author, message, source, page, created_at)
       VALUES (?, ?, ?, 'nas', ?, ?)`,
    ).run(id, author, message, page, createdAt);

    let telegramSent = false;
    let telegramThrottled: 'disabled' | 'no_admin_id' | 'hourly_cap' | 'cooldown' | null = null;
    const botToken = (effective.telegramBotToken ?? '').trim();
    // Never fall back to public TELEGRAM_CHANNEL_ID for private reader shoutouts
    const adminChatId = (effective.telegramAllowedUserId ?? '')
      .split(',')
      .map((s) => s.trim())
      .find(Boolean);

    if (effective.shoutoutTelegramEnabled === false) {
      telegramThrottled = 'disabled';
    } else if (!botToken || !adminChatId) {
      telegramThrottled = 'no_admin_id';
    } else {
      const hourCutoffIso = new Date(now - 60 * 60_000).toISOString();
      const recent = db
        .prepare(
          `SELECT COUNT(*) AS cnt, MAX(created_at) AS latest
           FROM shoutouts
           WHERE created_at >= ? AND id != ?`,
        )
        .get(hourCutoffIso, id) as { cnt: number; latest: string | null } | undefined;
      const recentCnt = recent?.cnt ?? 0;
      const maxPerHour = Math.max(1, Math.min(30, effective.shoutoutTelegramMaxPerHour ?? 10));
      const lastMs = recent?.latest ? Date.parse(recent.latest) : 0;

      if (recentCnt >= maxPerHour) {
        telegramThrottled = 'hourly_cap';
      } else if (lastMs > 0 && now - lastMs < 20_000) {
        telegramThrottled = 'cooldown';
      } else {
        const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const capNote =
          recentCnt + 1 === maxPerHour
            ? `\n\n<i>(Đã đạt giới hạn ${maxPerHour} thông báo/giờ — góp ý thêm sẽ chỉ lưu DB.)</i>`
            : '';
        const html = [
          '<b>Góp ý nhanh (T-Radar NAS)</b>',
          `Từ: <b>${esc(author)}</b>${page ? ` · mục ${esc(page)}` : ''}`,
          '',
          esc(message) + capNote,
        ].join('\n');
        const tg = await sendTelegramBroadcast({ botToken, channelId: adminChatId, html });
        telegramSent = tg.ok;
      }
    }

    return c.json(
      { ok: true, id, telegram_sent: telegramSent, ...(telegramThrottled ? { telegram_throttled: telegramThrottled } : {}) },
      201,
    );
  });

  api.delete('/shoutouts/:id', (c) => {
    const id = c.req.param('id');
    const res = db.prepare('DELETE FROM shoutouts WHERE id = ?').run(id);
    if (res.changes === 0) {
      return c.json({ ok: false, error: 'Not found' }, 404);
    }
    return c.json({ ok: true, id });
  });

  // --- Stage B: Period Analytics (Month / Quarter / Year) & Reader Comments Moderation ---
  api.get('/analytics/summary', (c) => {
    const granRaw = (c.req.query('granularity') ?? 'month').toLowerCase();
    const granularity: AnalyticsGranularity =
      granRaw === 'quarter' || granRaw === 'year' ? granRaw : 'month';
    const period = c.req.query('period') ?? undefined;
    const summary = buildPeriodAnalyticsSummary(db, granularity, period);
    return c.json(summary);
  });

  api.post('/analytics/sync-vercel', async (c) => {
    const effective = getEffectiveConfig(db, config);
    const baseUrl = derivePublicBaseUrl(effective.vercelPublishUrl ?? '');
    const token = (effective.vercelPublishToken ?? '').trim();
    if (!baseUrl || !token) {
      return c.json(
        {
          ok: false,
          error: 'Chưa cấu hình VERCEL_PUBLISH_URL hoặc VERCEL_PUBLISH_TOKEN trong Cài đặt.',
        },
        400,
      );
    }

    const body = (await c.req.json().catch(() => ({}))) as { periods?: unknown };
    const requestedPeriods = Array.isArray(body?.periods)
      ? body.periods.filter((p): p is string => typeof p === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(p))
      : [];

    const cur = currentVnYearMonth();
    const curYm = formatYearMonth(cur.year, cur.month);
    const defaultPeriods = [curYm, previousYearMonth(curYm)];
    const targetPeriods = (requestedPeriods.length > 0 ? requestedPeriods : defaultPeriods).slice(0, 6);

    const headers = { Authorization: `Bearer ${token}` };
    const syncedPeriods: string[] = [];
    let upsertedItems = 0;
    let upsertedComments = 0;
    let upsertedShoutouts = 0;
    const errors: string[] = [];

    for (const p of targetPeriods) {
      try {
        const res = await fetch(
          `${baseUrl}/api/shoutout?kind=admin-sync&period=${encodeURIComponent(p)}`,
          { headers, signal: AbortSignal.timeout(12_000) },
        );
        if (!res.ok) {
          errors.push(`Kỳ ${p}: HTTP ${res.status}`);
          continue;
        }
        const payload = (await res.json()) as VercelAdminSyncPayload & { ok?: boolean };
        if (!payload?.ok) {
          errors.push(`Kỳ ${p}: Phản hồi không hợp lệ`);
          continue;
        }
        const stats = upsertVercelSyncPayload(db, payload);
        upsertedItems += stats.upserted_items;
        upsertedComments += stats.upserted_comments;
        syncedPeriods.push(p);
      } catch (err) {
        errors.push(`Kỳ ${p}: ${err instanceof Error ? err.message : 'Lỗi kết nối'}`);
      }
    }

    // Best-effort sync of missing shoutouts from Vercel
    try {
      const shRes = await fetch(`${baseUrl}/api/shoutout`, {
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      if (shRes.ok) {
        const shData = (await shRes.json()) as {
          items?: Array<{
            id: string;
            author?: string;
            message?: string;
            source?: string;
            page?: string | null;
            created_at?: string;
          }>;
        };
        const insertSh = db.prepare(
          `INSERT OR IGNORE INTO shoutouts (id, author, message, source, page, created_at)
           VALUES (?, ?, ?, 'vercel', ?, ?)`,
        );
        const txSh = db.transaction(() => {
          for (const item of shData.items ?? []) {
            if (!item?.id || !item.message) continue;
            const info = insertSh.run(
              item.id,
              item.author?.trim() || 'Ẩn danh',
              item.message,
              item.page ?? null,
              item.created_at || new Date().toISOString(),
            );
            upsertedShoutouts += info.changes;
          }
        });
        txSh();
      }
    } catch {
      // non-fatal shoutout sync
    }

    if (syncedPeriods.length === 0) {
      return c.json(
        {
          ok: false,
          error: errors.join(' · ') || 'Không đồng bộ được dữ liệu từ Vercel.',
          synced_periods: [],
          upserted_items: 0,
          upserted_comments: 0,
          upserted_shoutouts: upsertedShoutouts,
        },
        502,
      );
    }

    return c.json({
      ok: true,
      synced_periods: syncedPeriods,
      upserted_items: upsertedItems,
      upserted_comments: upsertedComments,
      upserted_shoutouts: upsertedShoutouts,
      ...(errors.length > 0 ? { warnings: errors } : {}),
    });
  });

  api.get('/comments', (c) => {
    const statusRaw = (c.req.query('status') ?? 'all').toLowerCase();
    const statusFilter: 'all' | 'approved' | 'hidden' =
      statusRaw === 'approved' || statusRaw === 'hidden' ? statusRaw : 'all';
    const limitRaw = Number.parseInt(c.req.query('limit') ?? '100', 10);
    const limit = Number.isFinite(limitRaw) ? limitRaw : 100;
    return c.json(listReaderComments(db, statusFilter, limit));
  });

  const ModerateCommentBodySchema = z.object({
    status: z.enum(['approved', 'hidden', 'deleted']),
  });

  api.patch('/comments/:id', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = ModerateCommentBodySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'Trạng thái kiểm duyệt không hợp lệ.' }, 400);
    }

    const row = db
      .prepare('SELECT id, source FROM reader_comments WHERE id = ? LIMIT 1')
      .get(id) as { id: string; source: string } | undefined;
    if (!row) {
      return c.json({ ok: false, error: 'Không tìm thấy bình luận.' }, 404);
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE reader_comments SET status = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.status,
      nowIso,
      id,
    );

    let syncedVercel = false;
    const effective = getEffectiveConfig(db, config);
    const baseUrl = derivePublicBaseUrl(effective.vercelPublishUrl ?? '');
    const token = (effective.vercelPublishToken ?? '').trim();
    if (row.source === 'vercel' && baseUrl && token) {
      try {
        const res = await fetch(`${baseUrl}/api/shoutout?kind=moderate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          signal: AbortSignal.timeout(8_000),
          body: JSON.stringify({ comment_id: id, status: parsed.data.status }),
        });
        syncedVercel = res.ok;
      } catch {
        syncedVercel = false;
      }
    }

    return c.json({
      ok: true,
      id,
      status: parsed.data.status,
      synced_vercel: syncedVercel,
    });
  });

  return api;
}
