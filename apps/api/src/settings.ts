import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import cron from 'node-cron';
import { z } from 'zod';
import type { SummarizeNewsOptions } from '../../../worker/news/summarizer.js';
import type { SyncPipelineConfig } from '../../../worker/pipeline/sync.js';
import type { PublicDigestSnapshot } from '../../../worker/publish/schema.js';
import {
  derivePublicBaseUrl,
  formatMorningTelegramHtml,
  formatNewsTelegramHtml,
  formatTestTelegramHtml,
  scrubBotToken,
  sendTelegramBroadcast,
  type NewsTelegramBullet,
} from '../../../worker/telegram-broadcast.js';
import { testObsidianRestApi } from '../../../worker/obsidian/export.js';
import {
  DEFAULT_DIRECTORY_ENDPOINTS,
  DEFAULT_READER_PROFILE,
  normalizeTimezone,
  type AppConfig,
  type BridgeMode,
  type DirectoryEndpointConfig,
} from './config.js';
import { testDirectoryEndpoint } from './directory.js';

export function buildSummarizeOptionsFromConfig(
  effective: AppConfig,
  overrides: Partial<SummarizeNewsOptions> = {},
): SummarizeNewsOptions {
  return {
    baseUrl: effective.strataBaseUrl,
    model: effective.strataModel,
    readTimeoutMs: effective.strataReadTimeoutMs,
    maxTokens: effective.strataMaxTokens,
    enableVision: effective.strataVisionEnabled,
    editorialRulesMd: effective.editorialRulesMd,
    ...overrides,
  };
}

export function toSyncPipelineConfig(config: AppConfig): SyncPipelineConfig {
  return {
    chain: config.analyzerChain,
    bridgeMode: config.bridgeMode,
    strataBaseUrl: config.strataBaseUrl,
    strataModel: config.strataModel,
    strataMaxConcurrency: config.strataMaxConcurrency,
    strataMaxTokens: config.strataMaxTokens,
    strataConnectTimeoutMs: config.strataConnectTimeoutMs,
    strataReadTimeoutMs: config.strataReadTimeoutMs,
    enableAiFactcheck: config.enableAiFactcheck,
    agentBridgeUrl: config.agentBridgeUrl,
    agentBridgeToken: config.agentBridgeToken,
    githubToken: config.githubToken,
    goodailistMaxPages: config.goodailistMaxPages,
    goodailistIncludeNewOnly: config.goodailistIncludeNewOnly,
    goodailistMinRepos: config.goodailistMinRepos,
    checkTagsIfNoRelease: config.checkTagsIfNoRelease,
    enableHermesNotify: config.enableHermesNotify,
    webhookUrl: config.webhookUrl,
  };
}

export function parseCronExpressions(raw: string): string[] {
  return raw
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function formatCronScheduleTimes(raw: string): string[] {
  const exprs = parseCronExpressions(raw);
  return exprs.map((expr) => {
    const parts = expr.split(/\s+/);
    if (parts.length >= 2 && /^\d+$/.test(parts[0]!) && /^\d+$/.test(parts[1]!)) {
      const mm = parts[0]!.padStart(2, '0');
      const hh = parts[1]!.padStart(2, '0');
      return `${hh}:${mm}`;
    }
    return expr;
  });
}

export interface SecretStatus {
  isSet: boolean;
  masked: string | null;
  source: 'db' | 'env' | 'none';
}

export interface PublicSettingsResponse {
  values: {
    GOODAILIST_MAX_PAGES: number;
    GOODAILIST_INCLUDE_NEW_ONLY: boolean;
    GOODAILIST_MIN_REPOS: number;
    DIRECTORY_ENDPOINTS: DirectoryEndpointConfig[];
    CHECK_TAGS_IF_NO_RELEASE: boolean;
    SYNC_CRON: string;
    TZ: string;
    MAX_ANALYSES_PER_RUN: number;
    IDLE_BACKFILL_COUNT: number;
    ANALYZER_CHAIN: string[];
    STRATA_BASE_URL: string;
    STRATA_MODEL: string;
    STRATA_MAX_CONCURRENCY: number;
    STRATA_MAX_TOKENS: number;
    STRATA_CONNECT_TIMEOUT_MS: number;
    STRATA_READ_TIMEOUT_MS: number;
    ENABLE_AI_FACTCHECK: boolean;
    BRIDGE_MODE: BridgeMode;
    AGENT_BRIDGE_URL: string;
    ENABLE_HERMES_NOTIFY: boolean;
    VERCEL_PUBLISH_URL: string;
    VERCEL_AUTO_PUBLISH: boolean;
    TELEGRAM_CHANNEL_ID: string;
    TELEGRAM_BROADCAST_ENABLED: boolean;
    TELEGRAM_INGEST_ENABLED: boolean;
    TELEGRAM_ALLOWED_USER_ID: string;
    OBSIDIAN_ENABLED: boolean;
    OBSIDIAN_API_URL: string;
    OBSIDIAN_VAULT_FOLDER: string;
    OBSIDIAN_AUTO_SYNC: boolean;
    NEWS_ENABLED: boolean;
    NEWS_CRON: string;
    NEWS_MAX_CLUSTERS_PER_RUN: number;
    VIDEO_MAX_PER_RUN: number;
    NEWS_MAX_ITEM_AGE_HOURS: number;
    NEWS_PUBLISH_SCORE_INTL: number;
    NEWS_PUBLISH_SCORE_VN: number;
    NEWS_PUBLISH_SCORE_REDDIT: number;
    NEWS_TTL_DAYS: number;
    NEWS_RAW_PRUNE_DAYS: number;
    STRATA_VISION_ENABLED: boolean;
    MCP_ENABLED: boolean;
    WEEKLY_TELEGRAM_ENABLED: boolean;
    WEEKLY_AI_AUTO_ENABLED: boolean;
    WEEKLY_AI_CRON: string;
    WEEKLY_AI_AUTO_PUBLISH: boolean;
    WIDGET_UTILITY_ENABLED: boolean;
    WIDGET_TICKER_ENABLED: boolean;
    FOOTER_DONATE_ENABLED: boolean;
    FOOTER_SHOUTOUT_ENABLED: boolean;
    SHOUTOUT_TELEGRAM_ENABLED: boolean;
    SHOUTOUT_TELEGRAM_MAX_PER_HOUR: number;
    READER_PROFILE: string;
    EDITORIAL_RULES_MD: string;
    RSSHUB_BASE_URL: string;
    AUTH_MODE: AppConfig['authMode'];
    AUTH_USER: string;
  };
  secrets: {
    GITHUB_TOKEN: SecretStatus;
    AGENT_BRIDGE_TOKEN: SecretStatus;
    WEBHOOK_URL: SecretStatus;
    VERCEL_PUBLISH_TOKEN: SecretStatus;
    TELEGRAM_BOT_TOKEN: SecretStatus;
    YOUTUBE_API_KEY: SecretStatus;
    OBSIDIAN_API_KEY: SecretStatus;
    MCP_API_TOKEN: SecretStatus;
    AUTH_PASS: SecretStatus;
  };
  sources: Record<string, 'db' | 'env'>;
}

const SecretPatchSchema = z
  .object({
    value: z.string().optional(),
    clear: z.boolean().optional(),
  })
  .optional();

export const DirectoryEndpointSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(80),
  url: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine(
      (v) => {
        try {
          const u = new URL(v);
          return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password;
        } catch {
          return false;
        }
      },
      { message: 'URL endpoint phải dùng http:// hoặc https:// hợp lệ và không chứa user/pass.' },
    ),
  kind: z.enum(['goodaistack_html', 'goodailist_json', 'auto']),
  enabled: z.boolean(),
});

export const UpdateSettingsSchema = z.object({
  GOODAILIST_MAX_PAGES: z.number().int().min(1).max(10).optional(),
  GOODAILIST_INCLUDE_NEW_ONLY: z.boolean().optional(),
  GOODAILIST_MIN_REPOS: z.number().int().min(1).max(500).optional(),
  DIRECTORY_ENDPOINTS: z.array(DirectoryEndpointSchema).max(10).optional(),
  CHECK_TAGS_IF_NO_RELEASE: z.boolean().optional(),
  SYNC_CRON: z
    .string()
    .min(5)
    .max(300)
    .refine(
      (val) => {
        const exprs = parseCronExpressions(val);
        return exprs.length > 0 && exprs.every((e) => cron.validate(e));
      },
      {
        message:
          'Biểu thức SYNC_CRON không hợp lệ (hỗ trợ nhiều lịch cách nhau bằng dấu ; , mỗi lịch gồm 5 trường cron chuẩn).',
      },
    )
    .optional(),
  TZ: z
    .string()
    .min(1)
    .max(80)
    .transform((v) => normalizeTimezone(v, ''))
    .refine((v) => v.length > 0, { message: 'Múi giờ (TZ) không hợp lệ.' })
    .optional(),
  MAX_ANALYSES_PER_RUN: z.number().int().min(1).max(60).optional(),
  IDLE_BACKFILL_COUNT: z.number().int().min(0).max(40).optional(),
  ANALYZER_CHAIN: z
    .array(z.enum(['strata', 'opencode', 'agy', 'hermes', 'mock']))
    .min(1)
    .optional(),
  STRATA_BASE_URL: z.string().url().optional(),
  STRATA_MODEL: z.string().min(1).max(120).optional(),
  STRATA_MAX_CONCURRENCY: z.number().int().min(1).max(8).optional(),
  STRATA_MAX_TOKENS: z.number().int().min(1024).max(65536).optional(),
  STRATA_CONNECT_TIMEOUT_MS: z.number().int().min(500).max(30000).optional(),
  STRATA_READ_TIMEOUT_MS: z.number().int().min(5000).max(600000).optional(),
  ENABLE_AI_FACTCHECK: z.boolean().optional(),
  BRIDGE_MODE: z.enum(['mock', 'http']).optional(),
  AGENT_BRIDGE_URL: z.string().url().optional(),
  ENABLE_HERMES_NOTIFY: z.boolean().optional(),
  VERCEL_PUBLISH_URL: z.union([z.string().url(), z.literal('')]).optional(),
  VERCEL_AUTO_PUBLISH: z.boolean().optional(),
  TELEGRAM_CHANNEL_ID: z.string().max(120).optional(),
  TELEGRAM_BROADCAST_ENABLED: z.boolean().optional(),
  TELEGRAM_INGEST_ENABLED: z.boolean().optional(),
  TELEGRAM_ALLOWED_USER_ID: z
    .string()
    .trim()
    .max(200)
    .refine((v) => v === '' || /^\d+(?:\s*,\s*\d+)*$/.test(v), {
      message: 'TELEGRAM_ALLOWED_USER_ID phải là danh sách ID số Telegram cách nhau bằng dấu phẩy.',
    })
    .optional(),
  NEWS_ENABLED: z.boolean().optional(),
  NEWS_CRON: z
    .string()
    .min(5)
    .max(300)
    .refine(
      (val) => {
        const exprs = parseCronExpressions(val);
        return exprs.length > 0 && exprs.every((e) => cron.validate(e));
      },
      {
        message:
          'Biểu thức NEWS_CRON không hợp lệ (hỗ trợ nhiều lịch cách nhau bằng dấu ; , mỗi lịch gồm 5 trường cron chuẩn).',
      },
    )
    .optional(),
  NEWS_MAX_CLUSTERS_PER_RUN: z.number().int().min(1).max(60).optional(),
  VIDEO_MAX_PER_RUN: z.number().int().min(0).max(30).optional(),
  NEWS_MAX_ITEM_AGE_HOURS: z.number().int().min(12).max(720).optional(),
  READER_PROFILE: z.string().trim().max(1500).optional(),
  EDITORIAL_RULES_MD: z.string().trim().max(3000).optional(),
  RSSHUB_BASE_URL: z
    .string()
    .trim()
    .max(300)
    .refine(
      (v) => {
        if (!v) return true;
        try {
          const parsed = new URL(v);
          return (
            (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
            !parsed.username &&
            !parsed.password
          );
        } catch {
          return false;
        }
      },
      { message: 'RSSHUB_BASE_URL phải là URL http:// hoặc https:// hợp lệ.' },
    )
    .optional(),
  GITHUB_TOKEN: SecretPatchSchema,
  AGENT_BRIDGE_TOKEN: SecretPatchSchema,
  WEBHOOK_URL: SecretPatchSchema,
  VERCEL_PUBLISH_TOKEN: SecretPatchSchema,
  TELEGRAM_BOT_TOKEN: SecretPatchSchema,
  YOUTUBE_API_KEY: SecretPatchSchema,
  OBSIDIAN_ENABLED: z.boolean().optional(),
  OBSIDIAN_API_URL: z.union([z.string().url(), z.literal('')]).optional(),
  OBSIDIAN_VAULT_FOLDER: z.string().trim().max(120).optional(),
  OBSIDIAN_AUTO_SYNC: z.boolean().optional(),
  OBSIDIAN_API_KEY: SecretPatchSchema,
  NEWS_PUBLISH_SCORE_INTL: z.number().int().min(0).max(100).optional(),
  NEWS_PUBLISH_SCORE_VN: z.number().int().min(0).max(100).optional(),
  NEWS_PUBLISH_SCORE_REDDIT: z.number().int().min(0).max(100).optional(),
  NEWS_TTL_DAYS: z.number().int().min(1).max(60).optional(),
  NEWS_RAW_PRUNE_DAYS: z.number().int().min(3).max(90).optional(),
  STRATA_VISION_ENABLED: z.boolean().optional(),
  MCP_ENABLED: z.boolean().optional(),
  MCP_API_TOKEN: SecretPatchSchema,
  WEEKLY_TELEGRAM_ENABLED: z.boolean().optional(),
  WEEKLY_AI_AUTO_ENABLED: z.boolean().optional(),
  WEEKLY_AI_CRON: z
    .string()
    .min(5)
    .max(300)
    .refine(
      (val) => {
        const exprs = parseCronExpressions(val);
        return exprs.length > 0 && exprs.every((e) => cron.validate(e));
      },
      {
        message:
          'Biểu thức WEEKLY_AI_CRON không hợp lệ (hỗ trợ nhiều lịch cách nhau bằng dấu ; , mỗi lịch gồm 5 trường cron chuẩn).',
      },
    )
    .optional(),
  WEEKLY_AI_AUTO_PUBLISH: z.boolean().optional(),
  WIDGET_UTILITY_ENABLED: z.boolean().optional(),
  WIDGET_TICKER_ENABLED: z.boolean().optional(),
  FOOTER_DONATE_ENABLED: z.boolean().optional(),
  FOOTER_SHOUTOUT_ENABLED: z.boolean().optional(),
  SHOUTOUT_TELEGRAM_ENABLED: z.boolean().optional(),
  SHOUTOUT_TELEGRAM_MAX_PER_HOUR: z.number().int().min(1).max(30).optional(),
  AUTH_MODE: z.enum(['none', 'basic', 'passcode']).optional(),
  AUTH_USER: z.string().trim().min(1).max(64).optional(),
  AUTH_PASS: SecretPatchSchema,
});

export type UpdateSettingsInput = z.infer<typeof UpdateSettingsSchema>;

export const TestConnectionSchema = z.object({
  target: z.enum(['goodailist', 'github', 'strata', 'bridge', 'webhook', 'telegram', 'rsshub', 'obsidian']),
});

export function maskSecretValue(raw: string | undefined | null): { isSet: boolean; masked: string | null } {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return { isSet: false, masked: null };
  }
  if (trimmed.length <= 4) {
    return { isSet: true, masked: '••••' };
  }
  return { isSet: true, masked: `••••${trimmed.slice(-4)}` };
}

interface SettingRow {
  key: string;
  value: string;
  is_secret: number;
}

function readDbSettingsMap(db: Database.Database): Map<string, SettingRow> {
  const rows = db.prepare('SELECT key, value, is_secret FROM app_settings').all() as SettingRow[];
  return new Map(rows.map((r) => [r.key, r]));
}

export function buildScrubSecretsFromConfig(config: AppConfig): string[] {
  return [
    config.githubToken,
    config.agentBridgeToken,
    config.webhookUrl,
    config.authPass,
    config.vercelPublishToken,
    config.telegramBotToken ?? '',
    config.youtubeApiKey ?? '',
    config.obsidianApiKey ?? '',
    config.mcpApiToken ?? '',
  ];
}

function scrubSecretsFromText(text: string, config: AppConfig): string {
  let out = scrubBotToken(text, config.telegramBotToken ?? '');
  const secrets = buildScrubSecretsFromConfig(config);
  for (const s of secrets) {
    if (s && s.length >= 4) {
      out = out.split(s).join('[REDACTED]');
    }
  }
  return out;
}

export function getOrCreateSessionSecret(db: Database.Database): string {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = 'SESSION_SECRET' LIMIT 1")
    .get() as { value: string } | undefined;
  const existing = (row?.value ?? '').trim();
  if (existing.length >= 32) {
    return existing;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  db.prepare(`
    INSERT INTO app_settings (key, value, is_secret, updated_at)
    VALUES ('SESSION_SECRET', ?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      is_secret = 1,
      updated_at = excluded.updated_at
  `).run(generated, new Date().toISOString());
  return generated;
}

export function getEffectiveConfig(db: Database.Database, base: AppConfig): AppConfig {
  const map = readDbSettingsMap(db);

  const getStr = (key: string, fallback: string) => (map.has(key) ? map.get(key)!.value : fallback);
  const getBool = (key: string, fallback: boolean) => {
    if (!map.has(key)) return fallback;
    const v = map.get(key)!.value.toLowerCase();
    return v === 'true' || v === '1';
  };
  const getInt = (key: string, fallback: number) => {
    if (!map.has(key)) return fallback;
    const n = Number.parseInt(map.get(key)!.value, 10);
    return Number.isFinite(n) ? n : fallback;
  };

  const chainRaw = map.get('ANALYZER_CHAIN')?.value;
  let analyzerChain = base.analyzerChain;
  if (chainRaw) {
    try {
      const parsed = JSON.parse(chainRaw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        analyzerChain = parsed.map((s) => String(s));
      }
    } catch {
      analyzerChain = chainRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }

  const bridgeVal = getStr('BRIDGE_MODE', base.bridgeMode);

  let directoryEndpoints: DirectoryEndpointConfig[] = (
    base.directoryEndpoints && base.directoryEndpoints.length > 0
      ? base.directoryEndpoints
      : DEFAULT_DIRECTORY_ENDPOINTS
  ).map((e) => ({ ...e }));
  const endpointsRaw = map.get('DIRECTORY_ENDPOINTS')?.value;
  if (endpointsRaw !== undefined) {
    try {
      const parsed = JSON.parse(endpointsRaw);
      if (Array.isArray(parsed)) {
        const valid: DirectoryEndpointConfig[] = [];
        for (const item of parsed) {
          const checked = DirectoryEndpointSchema.safeParse(item);
          if (checked.success) valid.push(checked.data);
        }
        directoryEndpoints = valid;
      }
    } catch {
      // keep fallback defaults
    }
  }

  return {
    ...base,
    goodailistMaxPages: getInt('GOODAILIST_MAX_PAGES', base.goodailistMaxPages),
    goodailistIncludeNewOnly: getBool('GOODAILIST_INCLUDE_NEW_ONLY', base.goodailistIncludeNewOnly),
    goodailistMinRepos: getInt('GOODAILIST_MIN_REPOS', base.goodailistMinRepos),
    directoryEndpoints,
    checkTagsIfNoRelease: getBool('CHECK_TAGS_IF_NO_RELEASE', base.checkTagsIfNoRelease),
    syncCron: getStr('SYNC_CRON', base.syncCron),
    tz: normalizeTimezone(getStr('TZ', base.tz), base.tz),
    maxAnalysesPerRun: getInt('MAX_ANALYSES_PER_RUN', base.maxAnalysesPerRun),
    idleBackfillCount: getInt('IDLE_BACKFILL_COUNT', base.idleBackfillCount ?? 5),
    analyzerChain,
    strataBaseUrl: getStr('STRATA_BASE_URL', base.strataBaseUrl),
    strataModel: getStr('STRATA_MODEL', base.strataModel),
    strataMaxConcurrency: getInt('STRATA_MAX_CONCURRENCY', base.strataMaxConcurrency),
    strataMaxTokens: getInt('STRATA_MAX_TOKENS', base.strataMaxTokens),
    strataConnectTimeoutMs: getInt('STRATA_CONNECT_TIMEOUT_MS', base.strataConnectTimeoutMs),
    strataReadTimeoutMs: getInt('STRATA_READ_TIMEOUT_MS', base.strataReadTimeoutMs),
    enableAiFactcheck: getBool('ENABLE_AI_FACTCHECK', Boolean(base.enableAiFactcheck)),
    bridgeMode: bridgeVal === 'http' ? 'http' : 'mock',
    agentBridgeUrl: getStr('AGENT_BRIDGE_URL', base.agentBridgeUrl),
    enableHermesNotify: getBool('ENABLE_HERMES_NOTIFY', base.enableHermesNotify),
    githubToken: getStr('GITHUB_TOKEN', base.githubToken),
    agentBridgeToken: getStr('AGENT_BRIDGE_TOKEN', base.agentBridgeToken),
    webhookUrl: getStr('WEBHOOK_URL', base.webhookUrl),
    vercelPublishUrl: getStr('VERCEL_PUBLISH_URL', base.vercelPublishUrl),
    vercelPublishToken: getStr('VERCEL_PUBLISH_TOKEN', base.vercelPublishToken),
    vercelAutoPublish: getBool('VERCEL_AUTO_PUBLISH', base.vercelAutoPublish),
    telegramBotToken: getStr('TELEGRAM_BOT_TOKEN', base.telegramBotToken ?? ''),
    telegramChannelId: getStr('TELEGRAM_CHANNEL_ID', base.telegramChannelId ?? ''),
    telegramBroadcastEnabled: getBool(
      'TELEGRAM_BROADCAST_ENABLED',
      Boolean(base.telegramBroadcastEnabled),
    ),
    telegramIngestEnabled: getBool(
      'TELEGRAM_INGEST_ENABLED',
      Boolean(base.telegramIngestEnabled),
    ),
    telegramAllowedUserId: getStr(
      'TELEGRAM_ALLOWED_USER_ID',
      base.telegramAllowedUserId ?? '',
    ),
    youtubeApiKey: getStr('YOUTUBE_API_KEY', base.youtubeApiKey ?? ''),
    obsidianEnabled: getBool('OBSIDIAN_ENABLED', Boolean(base.obsidianEnabled)),
    obsidianApiUrl: getStr('OBSIDIAN_API_URL', base.obsidianApiUrl ?? 'http://10.170.112.115:27123')
      .trim()
      .replace(/\/+$/, ''),
    obsidianApiKey: getStr('OBSIDIAN_API_KEY', base.obsidianApiKey ?? ''),
    obsidianVaultFolder:
      getStr('OBSIDIAN_VAULT_FOLDER', base.obsidianVaultFolder ?? 'RepoRadar')
        .trim()
        .replace(/^\/+|\/+$/g, '') || 'RepoRadar',
    obsidianAutoSync: getBool('OBSIDIAN_AUTO_SYNC', Boolean(base.obsidianAutoSync)),
    newsEnabled: getBool('NEWS_ENABLED', base.newsEnabled ?? true),
    newsCron: getStr('NEWS_CRON', base.newsCron ?? '30 5 * * *; 1 15 * * *'),
    newsMaxClustersPerRun: getInt('NEWS_MAX_CLUSTERS_PER_RUN', base.newsMaxClustersPerRun ?? 8),
    videoMaxPerRun: getInt('VIDEO_MAX_PER_RUN', base.videoMaxPerRun ?? 4),
    newsMaxItemAgeHours: getInt('NEWS_MAX_ITEM_AGE_HOURS', base.newsMaxItemAgeHours ?? 72),
    newsPublishScoreIntl: getInt('NEWS_PUBLISH_SCORE_INTL', base.newsPublishScoreIntl ?? 60),
    newsPublishScoreVn: getInt('NEWS_PUBLISH_SCORE_VN', base.newsPublishScoreVn ?? 50),
    newsPublishScoreReddit: getInt('NEWS_PUBLISH_SCORE_REDDIT', base.newsPublishScoreReddit ?? 70),
    newsTtlDays: getInt('NEWS_TTL_DAYS', base.newsTtlDays ?? 7),
    newsRawPruneDays: getInt('NEWS_RAW_PRUNE_DAYS', base.newsRawPruneDays ?? 14),
    strataVisionEnabled: getBool('STRATA_VISION_ENABLED', base.strataVisionEnabled ?? true),
    mcpEnabled: getBool('MCP_ENABLED', base.mcpEnabled ?? true),
    mcpApiToken: getStr('MCP_API_TOKEN', base.mcpApiToken ?? ''),
    weeklyTelegramEnabled: getBool('WEEKLY_TELEGRAM_ENABLED', base.weeklyTelegramEnabled ?? false),
    weeklyAiAutoEnabled: getBool('WEEKLY_AI_AUTO_ENABLED', base.weeklyAiAutoEnabled ?? false),
    weeklyAiCron: getStr('WEEKLY_AI_CRON', base.weeklyAiCron ?? '0 7 * * 0'),
    weeklyAiAutoPublish: getBool('WEEKLY_AI_AUTO_PUBLISH', base.weeklyAiAutoPublish ?? true),
    widgetUtilityEnabled: getBool('WIDGET_UTILITY_ENABLED', base.widgetUtilityEnabled ?? true),
    widgetTickerEnabled: getBool('WIDGET_TICKER_ENABLED', base.widgetTickerEnabled ?? true),
    footerDonateEnabled: getBool('FOOTER_DONATE_ENABLED', base.footerDonateEnabled ?? true),
    footerShoutoutEnabled: getBool('FOOTER_SHOUTOUT_ENABLED', base.footerShoutoutEnabled ?? true),
    shoutoutTelegramEnabled: getBool(
      'SHOUTOUT_TELEGRAM_ENABLED',
      base.shoutoutTelegramEnabled ?? true,
    ),
    shoutoutTelegramMaxPerHour: Math.max(
      1,
      Math.min(30, getInt('SHOUTOUT_TELEGRAM_MAX_PER_HOUR', base.shoutoutTelegramMaxPerHour ?? 10)),
    ),
    authMode: (() => {
      const raw = getStr('AUTH_MODE', base.authMode);
      return raw === 'basic' || raw === 'passcode' ? raw : 'none';
    })(),
    authUser: getStr('AUTH_USER', base.authUser || 'admin').trim() || 'admin',
    authPass: getStr('AUTH_PASS', base.authPass ?? ''),
    readerProfile:
      getStr('READER_PROFILE', base.readerProfile ?? DEFAULT_READER_PROFILE).trim().slice(0, 1500) ||
      DEFAULT_READER_PROFILE,
    editorialRulesMd: getStr('EDITORIAL_RULES_MD', base.editorialRulesMd ?? '').trim().slice(0, 3000),
    rsshubBaseUrl: getStr('RSSHUB_BASE_URL', base.rsshubBaseUrl ?? '')
      .trim()
      .replace(/\/+$/, ''),
  };
}

export function buildUiPolicyFromConfig(effective: AppConfig) {
  return {
    widget_utility: effective.widgetUtilityEnabled ?? true,
    widget_ticker: effective.widgetTickerEnabled ?? true,
    footer_donate: effective.footerDonateEnabled ?? true,
    footer_shoutout: effective.footerShoutoutEnabled ?? true,
    shoutout_telegram_enabled: effective.shoutoutTelegramEnabled ?? true,
    shoutout_telegram_max_per_hour: effective.shoutoutTelegramMaxPerHour ?? 10,
  };
}

export function getPublicSettings(db: Database.Database, base: AppConfig): PublicSettingsResponse {
  const map = readDbSettingsMap(db);
  const effective = getEffectiveConfig(db, base);

  const src = (key: string): 'db' | 'env' => (map.has(key) ? 'db' : 'env');
  const secretInfo = (key: string, val: string): SecretStatus => {
    const m = maskSecretValue(val);
    const source: SecretStatus['source'] = !m.isSet ? 'none' : map.has(key) ? 'db' : 'env';
    return { ...m, source };
  };

  return {
    values: {
      GOODAILIST_MAX_PAGES: effective.goodailistMaxPages,
      GOODAILIST_INCLUDE_NEW_ONLY: effective.goodailistIncludeNewOnly,
      GOODAILIST_MIN_REPOS: effective.goodailistMinRepos,
      DIRECTORY_ENDPOINTS:
        effective.directoryEndpoints && effective.directoryEndpoints.length > 0
          ? effective.directoryEndpoints
          : DEFAULT_DIRECTORY_ENDPOINTS.map((e) => ({ ...e })),
      CHECK_TAGS_IF_NO_RELEASE: effective.checkTagsIfNoRelease,
      SYNC_CRON: effective.syncCron,
      TZ: effective.tz,
      MAX_ANALYSES_PER_RUN: effective.maxAnalysesPerRun,
      IDLE_BACKFILL_COUNT: effective.idleBackfillCount ?? 5,
      ANALYZER_CHAIN: effective.analyzerChain,
      STRATA_BASE_URL: effective.strataBaseUrl,
      STRATA_MODEL: effective.strataModel,
      STRATA_MAX_CONCURRENCY: effective.strataMaxConcurrency,
      STRATA_MAX_TOKENS: effective.strataMaxTokens,
      STRATA_CONNECT_TIMEOUT_MS: effective.strataConnectTimeoutMs,
      STRATA_READ_TIMEOUT_MS: effective.strataReadTimeoutMs,
      ENABLE_AI_FACTCHECK: Boolean(effective.enableAiFactcheck),
      BRIDGE_MODE: effective.bridgeMode,
      AGENT_BRIDGE_URL: effective.agentBridgeUrl,
      ENABLE_HERMES_NOTIFY: effective.enableHermesNotify,
      VERCEL_PUBLISH_URL: effective.vercelPublishUrl,
      VERCEL_AUTO_PUBLISH: effective.vercelAutoPublish,
      TELEGRAM_CHANNEL_ID: effective.telegramChannelId ?? '',
      TELEGRAM_BROADCAST_ENABLED: Boolean(effective.telegramBroadcastEnabled),
      TELEGRAM_INGEST_ENABLED: Boolean(effective.telegramIngestEnabled),
      TELEGRAM_ALLOWED_USER_ID: effective.telegramAllowedUserId ?? '',
      OBSIDIAN_ENABLED: Boolean(effective.obsidianEnabled),
      OBSIDIAN_API_URL: effective.obsidianApiUrl ?? 'http://10.170.112.115:27123',
      OBSIDIAN_VAULT_FOLDER: effective.obsidianVaultFolder ?? 'RepoRadar',
      OBSIDIAN_AUTO_SYNC: Boolean(effective.obsidianAutoSync),
      NEWS_ENABLED: effective.newsEnabled ?? true,
      NEWS_CRON: effective.newsCron ?? '30 5 * * *; 1 15 * * *',
      NEWS_MAX_CLUSTERS_PER_RUN: effective.newsMaxClustersPerRun ?? 8,
      VIDEO_MAX_PER_RUN: effective.videoMaxPerRun ?? 4,
      NEWS_MAX_ITEM_AGE_HOURS: effective.newsMaxItemAgeHours ?? 72,
      NEWS_PUBLISH_SCORE_INTL: effective.newsPublishScoreIntl ?? 60,
      NEWS_PUBLISH_SCORE_VN: effective.newsPublishScoreVn ?? 50,
      NEWS_PUBLISH_SCORE_REDDIT: effective.newsPublishScoreReddit ?? 70,
      NEWS_TTL_DAYS: effective.newsTtlDays ?? 7,
      NEWS_RAW_PRUNE_DAYS: effective.newsRawPruneDays ?? 14,
      STRATA_VISION_ENABLED: effective.strataVisionEnabled ?? true,
      MCP_ENABLED: effective.mcpEnabled ?? true,
      WEEKLY_TELEGRAM_ENABLED: effective.weeklyTelegramEnabled ?? false,
      WEEKLY_AI_AUTO_ENABLED: effective.weeklyAiAutoEnabled ?? false,
      WEEKLY_AI_CRON: effective.weeklyAiCron ?? '0 7 * * 0',
      WEEKLY_AI_AUTO_PUBLISH: effective.weeklyAiAutoPublish ?? true,
      WIDGET_UTILITY_ENABLED: effective.widgetUtilityEnabled ?? true,
      WIDGET_TICKER_ENABLED: effective.widgetTickerEnabled ?? true,
      FOOTER_DONATE_ENABLED: effective.footerDonateEnabled ?? true,
      FOOTER_SHOUTOUT_ENABLED: effective.footerShoutoutEnabled ?? true,
      SHOUTOUT_TELEGRAM_ENABLED: effective.shoutoutTelegramEnabled ?? true,
      SHOUTOUT_TELEGRAM_MAX_PER_HOUR: effective.shoutoutTelegramMaxPerHour ?? 10,
      READER_PROFILE: effective.readerProfile ?? DEFAULT_READER_PROFILE,
      EDITORIAL_RULES_MD: effective.editorialRulesMd ?? '',
      RSSHUB_BASE_URL: effective.rsshubBaseUrl ?? '',
      AUTH_MODE: effective.authMode,
      AUTH_USER: effective.authUser,
    },
    secrets: {
      GITHUB_TOKEN: secretInfo('GITHUB_TOKEN', effective.githubToken),
      AGENT_BRIDGE_TOKEN: secretInfo('AGENT_BRIDGE_TOKEN', effective.agentBridgeToken),
      WEBHOOK_URL: secretInfo('WEBHOOK_URL', effective.webhookUrl),
      VERCEL_PUBLISH_TOKEN: secretInfo('VERCEL_PUBLISH_TOKEN', effective.vercelPublishToken),
      TELEGRAM_BOT_TOKEN: secretInfo('TELEGRAM_BOT_TOKEN', effective.telegramBotToken ?? ''),
      YOUTUBE_API_KEY: secretInfo('YOUTUBE_API_KEY', effective.youtubeApiKey ?? ''),
      OBSIDIAN_API_KEY: secretInfo('OBSIDIAN_API_KEY', effective.obsidianApiKey ?? ''),
      MCP_API_TOKEN: secretInfo('MCP_API_TOKEN', effective.mcpApiToken ?? ''),
      AUTH_PASS: secretInfo('AUTH_PASS', effective.authPass),
    },
    sources: {
      GOODAILIST_MAX_PAGES: src('GOODAILIST_MAX_PAGES'),
      GOODAILIST_INCLUDE_NEW_ONLY: src('GOODAILIST_INCLUDE_NEW_ONLY'),
      GOODAILIST_MIN_REPOS: src('GOODAILIST_MIN_REPOS'),
      DIRECTORY_ENDPOINTS: src('DIRECTORY_ENDPOINTS'),
      CHECK_TAGS_IF_NO_RELEASE: src('CHECK_TAGS_IF_NO_RELEASE'),
      SYNC_CRON: src('SYNC_CRON'),
      TZ: src('TZ'),
      MAX_ANALYSES_PER_RUN: src('MAX_ANALYSES_PER_RUN'),
      IDLE_BACKFILL_COUNT: src('IDLE_BACKFILL_COUNT'),
      ANALYZER_CHAIN: src('ANALYZER_CHAIN'),
      STRATA_BASE_URL: src('STRATA_BASE_URL'),
      STRATA_MODEL: src('STRATA_MODEL'),
      STRATA_MAX_CONCURRENCY: src('STRATA_MAX_CONCURRENCY'),
      STRATA_MAX_TOKENS: src('STRATA_MAX_TOKENS'),
      STRATA_CONNECT_TIMEOUT_MS: src('STRATA_CONNECT_TIMEOUT_MS'),
      STRATA_READ_TIMEOUT_MS: src('STRATA_READ_TIMEOUT_MS'),
      ENABLE_AI_FACTCHECK: src('ENABLE_AI_FACTCHECK'),
      BRIDGE_MODE: src('BRIDGE_MODE'),
      AGENT_BRIDGE_URL: src('AGENT_BRIDGE_URL'),
      ENABLE_HERMES_NOTIFY: src('ENABLE_HERMES_NOTIFY'),
      VERCEL_PUBLISH_URL: src('VERCEL_PUBLISH_URL'),
      VERCEL_AUTO_PUBLISH: src('VERCEL_AUTO_PUBLISH'),
      TELEGRAM_CHANNEL_ID: src('TELEGRAM_CHANNEL_ID'),
      TELEGRAM_BROADCAST_ENABLED: src('TELEGRAM_BROADCAST_ENABLED'),
      TELEGRAM_INGEST_ENABLED: src('TELEGRAM_INGEST_ENABLED'),
      TELEGRAM_ALLOWED_USER_ID: src('TELEGRAM_ALLOWED_USER_ID'),
      OBSIDIAN_ENABLED: src('OBSIDIAN_ENABLED'),
      OBSIDIAN_API_URL: src('OBSIDIAN_API_URL'),
      OBSIDIAN_VAULT_FOLDER: src('OBSIDIAN_VAULT_FOLDER'),
      OBSIDIAN_AUTO_SYNC: src('OBSIDIAN_AUTO_SYNC'),
      NEWS_ENABLED: src('NEWS_ENABLED'),
      NEWS_CRON: src('NEWS_CRON'),
      NEWS_MAX_CLUSTERS_PER_RUN: src('NEWS_MAX_CLUSTERS_PER_RUN'),
      VIDEO_MAX_PER_RUN: src('VIDEO_MAX_PER_RUN'),
      NEWS_MAX_ITEM_AGE_HOURS: src('NEWS_MAX_ITEM_AGE_HOURS'),
      NEWS_PUBLISH_SCORE_INTL: src('NEWS_PUBLISH_SCORE_INTL'),
      NEWS_PUBLISH_SCORE_VN: src('NEWS_PUBLISH_SCORE_VN'),
      NEWS_PUBLISH_SCORE_REDDIT: src('NEWS_PUBLISH_SCORE_REDDIT'),
      NEWS_TTL_DAYS: src('NEWS_TTL_DAYS'),
      NEWS_RAW_PRUNE_DAYS: src('NEWS_RAW_PRUNE_DAYS'),
      STRATA_VISION_ENABLED: src('STRATA_VISION_ENABLED'),
      MCP_ENABLED: src('MCP_ENABLED'),
      WEEKLY_TELEGRAM_ENABLED: src('WEEKLY_TELEGRAM_ENABLED'),
      WEEKLY_AI_AUTO_ENABLED: src('WEEKLY_AI_AUTO_ENABLED'),
      WEEKLY_AI_CRON: src('WEEKLY_AI_CRON'),
      WEEKLY_AI_AUTO_PUBLISH: src('WEEKLY_AI_AUTO_PUBLISH'),
      WIDGET_UTILITY_ENABLED: src('WIDGET_UTILITY_ENABLED'),
      WIDGET_TICKER_ENABLED: src('WIDGET_TICKER_ENABLED'),
      FOOTER_DONATE_ENABLED: src('FOOTER_DONATE_ENABLED'),
      FOOTER_SHOUTOUT_ENABLED: src('FOOTER_SHOUTOUT_ENABLED'),
      SHOUTOUT_TELEGRAM_ENABLED: src('SHOUTOUT_TELEGRAM_ENABLED'),
      SHOUTOUT_TELEGRAM_MAX_PER_HOUR: src('SHOUTOUT_TELEGRAM_MAX_PER_HOUR'),
      AUTH_MODE: src('AUTH_MODE'),
      AUTH_USER: src('AUTH_USER'),
      READER_PROFILE: src('READER_PROFILE'),
      EDITORIAL_RULES_MD: src('EDITORIAL_RULES_MD'),
      RSSHUB_BASE_URL: src('RSSHUB_BASE_URL'),
    },
  };
}

export function updateSettings(
  db: Database.Database,
  base: AppConfig,
  input: UpdateSettingsInput,
): PublicSettingsResponse {
  // Prevent locking out NAS when switching AUTH_MODE != none without a valid password
  if (input.AUTH_MODE !== undefined || input.AUTH_PASS !== undefined) {
    const current = getEffectiveConfig(db, base);
    const nextMode = input.AUTH_MODE ?? current.authMode;
    const nextPass = input.AUTH_PASS?.clear
      ? ''
      : input.AUTH_PASS?.value !== undefined && input.AUTH_PASS.value.trim().length > 0
        ? input.AUTH_PASS.value.trim()
        : current.authPass;
    if (nextMode !== 'none' && nextPass.length < 6) {
      throw new Error(
        'Khi bật AUTH_MODE (basic/passcode), bắt buộc phải đặt AUTH_PASS tối thiểu 6 ký tự.',
      );
    }
  }

  const now = new Date().toISOString();
  const upsert = db.prepare(`
    INSERT INTO app_settings (key, value, is_secret, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      is_secret = excluded.is_secret,
      updated_at = excluded.updated_at
  `);

  const tx = db.transaction(() => {
    const plainEntries: Array<[string, unknown]> = [
      ['GOODAILIST_MAX_PAGES', input.GOODAILIST_MAX_PAGES],
      ['GOODAILIST_INCLUDE_NEW_ONLY', input.GOODAILIST_INCLUDE_NEW_ONLY],
      ['GOODAILIST_MIN_REPOS', input.GOODAILIST_MIN_REPOS],
      ['CHECK_TAGS_IF_NO_RELEASE', input.CHECK_TAGS_IF_NO_RELEASE],
      ['SYNC_CRON', input.SYNC_CRON?.trim()],
      ['TZ', input.TZ?.trim()],
      ['MAX_ANALYSES_PER_RUN', input.MAX_ANALYSES_PER_RUN],
      ['IDLE_BACKFILL_COUNT', input.IDLE_BACKFILL_COUNT],
      ['STRATA_BASE_URL', input.STRATA_BASE_URL?.trim()],
      ['STRATA_MODEL', input.STRATA_MODEL?.trim()],
      ['STRATA_MAX_CONCURRENCY', input.STRATA_MAX_CONCURRENCY],
      ['STRATA_MAX_TOKENS', input.STRATA_MAX_TOKENS],
      ['STRATA_CONNECT_TIMEOUT_MS', input.STRATA_CONNECT_TIMEOUT_MS],
      ['STRATA_READ_TIMEOUT_MS', input.STRATA_READ_TIMEOUT_MS],
      ['ENABLE_AI_FACTCHECK', input.ENABLE_AI_FACTCHECK],
      ['BRIDGE_MODE', input.BRIDGE_MODE],
      ['AGENT_BRIDGE_URL', input.AGENT_BRIDGE_URL?.trim()],
      ['ENABLE_HERMES_NOTIFY', input.ENABLE_HERMES_NOTIFY],
      ['VERCEL_PUBLISH_URL', input.VERCEL_PUBLISH_URL?.trim()],
      ['VERCEL_AUTO_PUBLISH', input.VERCEL_AUTO_PUBLISH],
      ['TELEGRAM_CHANNEL_ID', input.TELEGRAM_CHANNEL_ID?.trim()],
      ['TELEGRAM_BROADCAST_ENABLED', input.TELEGRAM_BROADCAST_ENABLED],
      ['TELEGRAM_INGEST_ENABLED', input.TELEGRAM_INGEST_ENABLED],
      ['TELEGRAM_ALLOWED_USER_ID', input.TELEGRAM_ALLOWED_USER_ID?.trim()],
      ['OBSIDIAN_ENABLED', input.OBSIDIAN_ENABLED],
      ['OBSIDIAN_API_URL', input.OBSIDIAN_API_URL?.trim().replace(/\/+$/, '')],
      ['OBSIDIAN_VAULT_FOLDER', input.OBSIDIAN_VAULT_FOLDER?.trim().replace(/^\/+|\/+$/g, '')],
      ['OBSIDIAN_AUTO_SYNC', input.OBSIDIAN_AUTO_SYNC],
      ['NEWS_ENABLED', input.NEWS_ENABLED],
      ['NEWS_CRON', input.NEWS_CRON?.trim()],
      ['NEWS_MAX_CLUSTERS_PER_RUN', input.NEWS_MAX_CLUSTERS_PER_RUN],
      ['VIDEO_MAX_PER_RUN', input.VIDEO_MAX_PER_RUN],
      ['NEWS_MAX_ITEM_AGE_HOURS', input.NEWS_MAX_ITEM_AGE_HOURS],
      ['NEWS_PUBLISH_SCORE_INTL', input.NEWS_PUBLISH_SCORE_INTL],
      ['NEWS_PUBLISH_SCORE_VN', input.NEWS_PUBLISH_SCORE_VN],
      ['NEWS_PUBLISH_SCORE_REDDIT', input.NEWS_PUBLISH_SCORE_REDDIT],
      ['NEWS_TTL_DAYS', input.NEWS_TTL_DAYS],
      ['NEWS_RAW_PRUNE_DAYS', input.NEWS_RAW_PRUNE_DAYS],
      ['STRATA_VISION_ENABLED', input.STRATA_VISION_ENABLED],
      ['MCP_ENABLED', input.MCP_ENABLED],
      ['WEEKLY_TELEGRAM_ENABLED', input.WEEKLY_TELEGRAM_ENABLED],
      ['WEEKLY_AI_AUTO_ENABLED', input.WEEKLY_AI_AUTO_ENABLED],
      ['WEEKLY_AI_CRON', input.WEEKLY_AI_CRON?.trim()],
      ['WEEKLY_AI_AUTO_PUBLISH', input.WEEKLY_AI_AUTO_PUBLISH],
      ['WIDGET_UTILITY_ENABLED', input.WIDGET_UTILITY_ENABLED],
      ['WIDGET_TICKER_ENABLED', input.WIDGET_TICKER_ENABLED],
      ['FOOTER_DONATE_ENABLED', input.FOOTER_DONATE_ENABLED],
      ['FOOTER_SHOUTOUT_ENABLED', input.FOOTER_SHOUTOUT_ENABLED],
      ['SHOUTOUT_TELEGRAM_ENABLED', input.SHOUTOUT_TELEGRAM_ENABLED],
      ['SHOUTOUT_TELEGRAM_MAX_PER_HOUR', input.SHOUTOUT_TELEGRAM_MAX_PER_HOUR],
      ['AUTH_MODE', input.AUTH_MODE],
      ['AUTH_USER', input.AUTH_USER?.trim()],
      ['READER_PROFILE', input.READER_PROFILE?.trim().slice(0, 1500)],
      ['EDITORIAL_RULES_MD', input.EDITORIAL_RULES_MD?.trim().slice(0, 3000)],
      ['RSSHUB_BASE_URL', input.RSSHUB_BASE_URL?.trim().replace(/\/+$/, '')],
    ];

    for (const [k, v] of plainEntries) {
      if (v !== undefined) {
        upsert.run(k, String(v), 0, now);
      }
    }

    if (input.ANALYZER_CHAIN !== undefined) {
      upsert.run('ANALYZER_CHAIN', JSON.stringify(input.ANALYZER_CHAIN), 0, now);
    }

    if (input.DIRECTORY_ENDPOINTS !== undefined) {
      upsert.run('DIRECTORY_ENDPOINTS', JSON.stringify(input.DIRECTORY_ENDPOINTS), 0, now);
    }

    const secretEntries: Array<[string, UpdateSettingsInput['GITHUB_TOKEN']]> = [
      ['GITHUB_TOKEN', input.GITHUB_TOKEN],
      ['AGENT_BRIDGE_TOKEN', input.AGENT_BRIDGE_TOKEN],
      ['WEBHOOK_URL', input.WEBHOOK_URL],
      ['VERCEL_PUBLISH_TOKEN', input.VERCEL_PUBLISH_TOKEN],
      ['TELEGRAM_BOT_TOKEN', input.TELEGRAM_BOT_TOKEN],
      ['YOUTUBE_API_KEY', input.YOUTUBE_API_KEY],
      ['OBSIDIAN_API_KEY', input.OBSIDIAN_API_KEY],
      ['MCP_API_TOKEN', input.MCP_API_TOKEN],
      ['AUTH_PASS', input.AUTH_PASS],
    ];

    for (const [k, patch] of secretEntries) {
      if (!patch) continue;
      if (patch.clear) {
        upsert.run(k, '', 1, now);
      } else if (patch.value !== undefined && patch.value.trim().length > 0) {
        upsert.run(k, patch.value.trim(), 1, now);
      }
    }
  });

  tx();
  return getPublicSettings(db, base);
}

export async function discoverStrataModels(
  baseUrl: string,
  timeoutMs = 5000,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  ok: boolean;
  baseUrl: string;
  models: string[];
  latencyMs: number;
  error?: string;
}> {
  const clean = (baseUrl ?? '').trim().replace(/\/+$/, '');
  const start = Date.now();
  if (!clean) {
    return { ok: false, baseUrl: clean, models: [], latencyMs: 0, error: 'Chưa nhập STRATA_BASE_URL.' };
  }
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, baseUrl: clean, models: [], latencyMs: 0, error: 'URL phải dùng http:// hoặc https://.' };
    }
    const res = await fetchImpl(`${clean}/models`, {
      signal: AbortSignal.timeout(Math.max(1000, Math.min(15000, timeoutMs))),
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return { ok: false, baseUrl: clean, models: [], latencyMs, error: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    const models = Array.from(
      new Set(
        (json.data ?? [])
          .map((m) => String(m?.id ?? '').trim())
          .filter(Boolean),
      ),
    );
    return { ok: true, baseUrl: clean, models, latencyMs };
  } catch (err) {
    return {
      ok: false,
      baseUrl: clean,
      models: [],
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function testSettingConnection(
  db: Database.Database,
  base: AppConfig,
  target: 'goodailist' | 'github' | 'strata' | 'bridge' | 'webhook' | 'telegram' | 'rsshub' | 'obsidian',
  fetchImpl: typeof fetch = fetch,
): Promise<{
  ok: boolean;
  target: string;
  latencyMs: number;
  message: string;
  detail: string;
}> {
  const effective = getEffectiveConfig(db, base);
  const start = Date.now();

  try {
    if (target === 'goodailist') {
      const configured =
        effective.directoryEndpoints && effective.directoryEndpoints.length > 0
          ? effective.directoryEndpoints
          : DEFAULT_DIRECTORY_ENDPOINTS;
      const enabledEndpoints = configured.filter((ep) => ep.enabled);
      if (enabledEndpoints.length === 0) {
        return {
          ok: false,
          target,
          latencyMs: Date.now() - start,
          message: 'Không có endpoint nào được bật',
          detail: 'Bật ít nhất 1 endpoint trong danh sách nguồn đồng bộ Kho GoodAIList.',
        };
      }
      const errors: string[] = [];
      for (const ep of enabledEndpoints) {
        const res = await testDirectoryEndpoint({ url: ep.url, kind: ep.kind }, fetchImpl);
        if (res.ok) {
          return {
            ok: true,
            target,
            latencyMs: Date.now() - start,
            message: 'Kết nối thành công',
            detail: `${ep.name} (${res.repoCount} repo, ${res.detectedKind})`,
          };
        }
        errors.push(`${ep.name}: ${res.message}`);
      }
      return {
        ok: false,
        target,
        latencyMs: Date.now() - start,
        message: 'Tất cả endpoint đều lỗi',
        detail: errors.join(' | '),
      };
    }

    if (target === 'github') {
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'GoodAIList-Daily-Radar/1.0',
      };
      if (effective.githubToken) {
        headers.Authorization = `Bearer ${effective.githubToken}`;
      }
      const res = await fetchImpl('https://api.github.com/rate_limit', {
        headers,
        signal: AbortSignal.timeout(4500),
      });
      const latencyMs = Date.now() - start;
      if (!res.ok) {
        return {
          ok: false,
          target,
          latencyMs,
          message: `HTTP ${res.status}`,
          detail: res.status === 401 ? 'Token GitHub không hợp lệ hoặc đã hết hạn.' : 'Lỗi truy vấn GitHub API.',
        };
      }
      const rem = res.headers.get('x-ratelimit-remaining') ?? '?';
      const lim = res.headers.get('x-ratelimit-limit') ?? '?';
      return {
        ok: true,
        target,
        latencyMs,
        message: 'Kết nối thành công',
        detail: `Quota còn ${rem} / ${lim} (${effective.githubToken ? 'PAT' : 'Anonymous'})`,
      };
    }

    if (target === 'strata') {
      const baseUrl = effective.strataBaseUrl.replace(/\/$/, '');
      const res = await fetchImpl(`${baseUrl}/models`, {
        signal: AbortSignal.timeout(effective.strataConnectTimeoutMs),
      });
      const latencyMs = Date.now() - start;
      if (!res.ok) {
        return {
          ok: false,
          target,
          latencyMs,
          message: `HTTP ${res.status}`,
          detail: `Strata phản hồi lỗi tại ${baseUrl}`,
        };
      }
      const json = (await res.json()) as { data?: Array<{ id?: string }> };
      const models = (json.data ?? []).map((m) => m.id).filter(Boolean);
      const hasModel = models.includes(effective.strataModel);
      return {
        ok: true,
        target,
        latencyMs,
        message: hasModel ? 'Sẵn sàng' : 'Kết nối OK (chưa thấy model)',
        detail: models.length > 0 ? `Models: ${models.join(', ')}` : baseUrl,
      };
    }

    if (target === 'bridge') {
      if (effective.bridgeMode === 'mock') {
        return {
          ok: true,
          target,
          latencyMs: 1,
          message: 'Đang dùng chế độ mock',
          detail: 'Chuyển sang http khi triển khai trên Linux server.',
        };
      }
      const headers: Record<string, string> = {};
      if (effective.agentBridgeToken) {
        headers.Authorization = `Bearer ${effective.agentBridgeToken}`;
      }
      const res = await fetchImpl(`${effective.agentBridgeUrl.replace(/\/$/, '')}/health`, {
        headers,
        signal: AbortSignal.timeout(4500),
      });
      const latencyMs = Date.now() - start;
      return {
        ok: res.ok,
        target,
        latencyMs,
        message: res.ok ? 'Agent Bridge sẵn sàng' : `HTTP ${res.status}`,
        detail: effective.agentBridgeUrl,
      };
    }

    if (target === 'webhook') {
      if (!effective.webhookUrl) {
        return {
          ok: false,
          target,
          latencyMs: 0,
          message: 'Chưa cấu hình WEBHOOK_URL',
          detail: 'Nhập URL webhook và lưu hoặc test sau khi cấu hình.',
        };
      }
      const res = await fetchImpl(effective.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(4500),
        body: JSON.stringify({
          source: 'goodailist-daily-radar',
          event: 'test_ping',
          message: 'Kiểm tra kết nối webhook từ T-Radar.',
        }),
      });
      const latencyMs = Date.now() - start;
      return {
        ok: res.ok,
        target,
        latencyMs,
        message: res.ok ? 'Gửi thử thành công' : `HTTP ${res.status}`,
        detail: res.ok ? 'Webhook đã nhận payload ping.' : 'Webhook endpoint từ chối yêu cầu.',
      };
    }

    if (target === 'telegram') {
      const botToken = (effective.telegramBotToken ?? '').trim();
      const channelId = (effective.telegramChannelId ?? '').trim();
      if (!botToken || !channelId) {
        return {
          ok: false,
          target,
          latencyMs: 0,
          message: 'Chưa cấu hình Telegram',
          detail: 'Nhập TELEGRAM_BOT_TOKEN và TELEGRAM_CHANNEL_ID rồi lưu trước khi gửi thử.',
        };
      }
      const html = formatTestTelegramHtml(derivePublicBaseUrl(effective.vercelPublishUrl));
      const tgRes = await sendTelegramBroadcast({
        botToken,
        channelId,
        html,
        fetchImpl,
      });
      return {
        ok: tgRes.ok,
        target,
        latencyMs: tgRes.latencyMs,
        message: tgRes.ok ? 'Gửi thử Telegram thành công' : 'Gửi Telegram thất bại',
        detail: tgRes.ok
          ? `Đã gửi tới ${channelId}${tgRes.messageId ? ` (tin #${tgRes.messageId})` : ''}`
          : scrubSecretsFromText(tgRes.error ?? 'Telegram request failed', effective),
      };
    }

    if (target === 'rsshub') {
      const rsshubBase = (effective.rsshubBaseUrl ?? '').trim().replace(/\/+$/, '');
      if (!rsshubBase) {
        return {
          ok: false,
          target,
          latencyMs: 0,
          message: 'Chưa cấu hình RSSHUB_BASE_URL',
          detail: 'Nhập URL RSSHub (ví dụ http://rsshub:1200) và lưu trước khi kiểm tra.',
        };
      }
      let res = await fetchImpl(`${rsshubBase}/healthz`, {
        signal: AbortSignal.timeout(5000),
      });
      if (res.status === 404) {
        res = await fetchImpl(`${rsshubBase}/`, {
          signal: AbortSignal.timeout(5000),
        });
      }
      const latencyMs = Date.now() - start;
      return {
        ok: res.ok,
        target,
        latencyMs,
        message: res.ok ? 'RSSHub sẵn sàng' : `HTTP ${res.status}`,
        detail: rsshubBase,
      };
    }

    if (target === 'obsidian') {
      const check = await testObsidianRestApi({
        apiUrl: effective.obsidianApiUrl ?? '',
        apiKey: effective.obsidianApiKey ?? '',
        vaultFolder: effective.obsidianVaultFolder ?? 'RepoRadar',
        fetchImpl,
      });
      return { ...check, target };
    }

    return { ok: false, target, latencyMs: 0, message: 'Unknown target', detail: '' };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Connection failed';
    return {
      ok: false,
      target,
      latencyMs: Date.now() - start,
      message: 'Không kết nối được',
      detail: scrubSecretsFromText(rawMsg, effective),
    };
  }
}

export async function maybeSendTelegramBroadcast(
  db: Database.Database,
  effective: AppConfig,
  snapshot: PublicDigestSnapshot,
  options: { force?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<{
  attempted: boolean;
  ok: boolean;
  skippedReason?: string;
  messageId?: number;
  error?: string;
  latencyMs?: number;
}> {
  const botToken = (effective.telegramBotToken ?? '').trim();
  const channelId = (effective.telegramChannelId ?? '').trim();
  if (!effective.telegramBroadcastEnabled || !botToken || !channelId) {
    return { attempted: false, ok: true, skippedReason: 'disabled_or_unconfigured' };
  }

  try {
    const editionDate = snapshot.edition_date;
    if (!options.force) {
      const prevRow = db
        .prepare(`SELECT value FROM app_settings WHERE key = 'TELEGRAM_LAST_BROADCAST_DATE'`)
        .get() as { value: string } | undefined;
      if (prevRow?.value === editionDate) {
        return { attempted: false, ok: true, skippedReason: 'already_sent_today' };
      }
    }

    // Never re-send previously sent repos (unless options.force is set)
    const sentRows = db
      .prepare(`SELECT item_key FROM telegram_sent_items WHERE kind = 'repo'`)
      .all() as Array<{ item_key: string }>;
    const sentSet = new Set(sentRows.map((r) => r.item_key));
    const filterUnseen = (items: PublicDigestSnapshot['watchlist_items']) =>
      options.force ? items : items.filter((c) => !sentSet.has(`repo:${c.full_name.trim().toLowerCase()}`));

    const filteredSnapshot: PublicDigestSnapshot = {
      ...snapshot,
      watchlist_items: filterUnseen(snapshot.watchlist_items),
      top10_goodailist: filterUnseen(snapshot.top10_goodailist),
      featured_analyzed: filterUnseen(snapshot.featured_analyzed),
    };
    const allFiltered = [
      ...filteredSnapshot.watchlist_items,
      ...filteredSnapshot.top10_goodailist,
      ...filteredSnapshot.featured_analyzed,
    ];
    if (!options.force && allFiltered.length === 0) {
      return { attempted: false, ok: true, skippedReason: 'no_new_items' };
    }

    const publicBaseUrl = derivePublicBaseUrl(effective.vercelPublishUrl);
    const html = formatMorningTelegramHtml(filteredSnapshot, publicBaseUrl);
    const res = await sendTelegramBroadcast({
      botToken,
      channelId,
      html,
      fetchImpl: options.fetchImpl,
    });

    if (res.ok) {
      const nowIso = new Date().toISOString();
      const recordSent = db.prepare(`
        INSERT OR IGNORE INTO telegram_sent_items (item_key, kind, title, edition_date, sent_at)
        VALUES (?, 'repo', ?, ?, ?)
      `);
      db.transaction(() => {
        for (const card of allFiltered) {
          recordSent.run(`repo:${card.full_name.trim().toLowerCase()}`, card.full_name, editionDate, nowIso);
        }
        db.prepare(`
          INSERT INTO app_settings (key, value, is_secret, updated_at)
          VALUES ('TELEGRAM_LAST_BROADCAST_DATE', ?, 0, ?)
          ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            is_secret = 0,
            updated_at = excluded.updated_at
        `).run(editionDate, nowIso);
      })();
    }

    return {
      attempted: true,
      ok: res.ok,
      messageId: res.messageId,
      error: res.error ? scrubSecretsFromText(res.error, effective) : undefined,
      latencyMs: res.latencyMs,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Telegram broadcast failed';
    return {
      attempted: true,
      ok: false,
      error: scrubSecretsFromText(rawMsg, effective),
    };
  }
}

export async function maybeSendTelegramNewsBroadcast(
  db: Database.Database,
  effective: AppConfig,
  options: { limitPerRegion?: number; maxAgeHours?: number; fetchImpl?: typeof fetch; now?: Date } = {},
): Promise<{
  attempted: boolean;
  ok: boolean;
  intlSent: number;
  vnSent: number;
  error?: string;
  skippedReason?: string;
}> {
  const botToken = (effective.telegramBotToken ?? '').trim();
  const channelId = (effective.telegramChannelId ?? '').trim();
  if (!effective.telegramBroadcastEnabled || !botToken || !channelId) {
    return { attempted: false, ok: true, intlSent: 0, vnSent: 0, skippedReason: 'disabled_or_unconfigured' };
  }

  const limit = Math.max(1, Math.min(10, options.limitPerRegion ?? 5));
  const maxAgeHours = Math.max(1, options.maxAgeHours ?? 36);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const recentCutoffIso = new Date(now.getTime() - maxAgeHours * 3_600_000).toISOString();
  const editionDate = (() => {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: effective.tz || 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(now);
      return `${parts.find((p) => p.type === 'year')?.value}-${parts.find((p) => p.type === 'month')?.value}-${parts.find((p) => p.type === 'day')?.value}`;
    } catch {
      return nowIso.slice(0, 10);
    }
  })();

  const loadUnseen = (region: 'intl' | 'vn'): NewsTelegramBullet[] => {
    const rows = db
      .prepare(`
        SELECT id, region, headline_vi, summary_vi, source_links_json, importance_score
        FROM news_clusters
        WHERE COALESCE(region, 'intl') = ?
          AND COALESCE(is_interest, 0) = 0
          AND status = 'published'
          AND safety_ok = 1
          AND is_ai_slop_media = 0
          AND expires_at >= ?
          AND created_at >= ?
          AND NOT EXISTS (
            SELECT 1 FROM telegram_sent_items t WHERE t.item_key = 'news:' || news_clusters.id
          )
        ORDER BY importance_score DESC, updated_at DESC
        LIMIT ?
      `)
      .all(region, nowIso, recentCutoffIso, limit) as Array<{
      id: string;
      region: string;
      headline_vi: string;
      summary_vi: string;
      source_links_json: string;
      importance_score: number;
    }>;

    return rows.map((row) => {
      let url: string | null = null;
      let sourceName: string | null = null;
      try {
        const links = JSON.parse(row.source_links_json || '[]') as Array<{ url?: string; source_name?: string }>;
        url = links[0]?.url ?? null;
        sourceName = links[0]?.source_name ?? null;
      } catch {
        // ignore
      }
      return {
        id: row.id,
        region: row.region === 'vn' ? 'vn' : 'intl',
        headline_vi: row.headline_vi,
        summary_vi: row.summary_vi,
        url,
        source_name: sourceName,
        importance_score: row.importance_score,
      };
    });
  };

  const publicBaseUrl = derivePublicBaseUrl(effective.vercelPublishUrl);
  const intlItems = loadUnseen('intl');
  const vnItems = loadUnseen('vn');

  if (intlItems.length === 0 && vnItems.length === 0) {
    return {
      attempted: false,
      ok: true,
      intlSent: 0,
      vnSent: 0,
      skippedReason: 'no_fresh_published_news',
    };
  }

  const recordSent = db.prepare(`
    INSERT OR IGNORE INTO telegram_sent_items (item_key, kind, title, edition_date, sent_at)
    VALUES (?, ?, ?, ?, ?)
  `);

  let intlSent = 0;
  let vnSent = 0;
  const errors: string[] = [];

  for (const batch of [
    { region: 'intl' as const, items: intlItems },
    { region: 'vn' as const, items: vnItems },
  ]) {
    if (batch.items.length === 0) continue;
    const html = formatNewsTelegramHtml({
      editionDate,
      region: batch.region,
      items: batch.items,
      publicBaseUrl,
    });
    const res = await sendTelegramBroadcast({
      botToken,
      channelId,
      html,
      fetchImpl: options.fetchImpl,
    });
    if (res.ok) {
      const kind = batch.region === 'vn' ? 'news_vn' : 'news_intl';
      db.transaction(() => {
        for (const item of batch.items) {
          recordSent.run(`news:${item.id}`, kind, item.headline_vi, editionDate, nowIso);
        }
      })();
      if (batch.region === 'vn') vnSent = batch.items.length;
      else intlSent = batch.items.length;
    } else {
      errors.push(`${batch.region}: ${scrubSecretsFromText(res.error ?? 'failed', effective)}`);
    }
  }

  return {
    attempted: true,
    ok: errors.length === 0,
    intlSent,
    vnSent,
    ...(errors.length > 0 ? { error: errors.join('; ') } : {}),
  };
}
