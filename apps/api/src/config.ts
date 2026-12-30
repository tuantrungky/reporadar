import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');

export const DEFAULT_READER_PROFILE =
  'Kỹ sư và builder tự host hệ thống AI & tự động hóa: phát triển trên Windows, vận hành Docker trên Linux/NAS gia đình, chạy LLM local (OpenAI-compatible) ưu tiên tối ưu KV cache/quantization/latency, dùng các AI coding agent CLI/IDE (MCP servers, skills), xây dựng web app thực chiến (React/Vite/TypeScript/Hono/SQLite/Vercel), ưu tiên giải pháp mã nguồn mở, chi phí thấp, an toàn bảo mật và đọc nhanh tiếng Việt mỗi sáng.';

export type AuthMode = 'none' | 'passcode' | 'basic';
export type BridgeMode = 'mock' | 'http';
export type DirectoryEndpointKind = 'goodaistack_html' | 'goodailist_json' | 'auto';

export interface DirectoryEndpointConfig {
  id: string;
  name: string;
  url: string;
  kind: DirectoryEndpointKind;
  enabled: boolean;
}

export const DEFAULT_DIRECTORY_ENDPOINTS: DirectoryEndpointConfig[] = [
  {
    id: 'goodaistack-repos',
    name: 'GoodAIStack HTML (/repos)',
    url: 'https://goodaistack.com/repos',
    kind: 'goodaistack_html',
    enabled: true,
  },
  {
    id: 'goodailist-api',
    name: 'GoodAIList JSON API (Legacy)',
    url: 'https://goodailist.com/api/repos',
    kind: 'goodailist_json',
    enabled: true,
  },
];

export interface AppConfig {
  webBindIp: string;
  webPort: number;
  authMode: AuthMode;
  authUser: string;
  authPass: string;
  trustProxy?: boolean;
  tz: string;
  syncCron: string;
  maxAnalysesPerRun: number;
  idleBackfillCount?: number;
  databasePath: string;
  githubToken: string;
  goodailistMaxPages: number;
  goodailistIncludeNewOnly: boolean;
  goodailistMinRepos: number;
  directoryEndpoints?: DirectoryEndpointConfig[];
  checkTagsIfNoRelease: boolean;
  analyzerChain: string[];
  strataBaseUrl: string;
  strataModel: string;
  strataMaxConcurrency: number;
  strataMaxTokens: number;
  strataConnectTimeoutMs: number;
  strataReadTimeoutMs: number;
  enableAiFactcheck?: boolean;
  bridgeMode: BridgeMode;
  agentBridgeUrl: string;
  agentBridgeToken: string;
  enableHermesNotify: boolean;
  webhookUrl: string;
  vercelPublishUrl: string;
  vercelPublishToken: string;
  vercelAutoPublish: boolean;
  telegramBotToken?: string;
  telegramChannelId?: string;
  telegramBroadcastEnabled?: boolean;
  telegramIngestEnabled?: boolean;
  telegramAllowedUserId?: string;
  youtubeApiKey?: string;
  obsidianEnabled?: boolean;
  obsidianApiUrl?: string;
  obsidianApiKey?: string;
  obsidianVaultFolder?: string;
  obsidianAutoSync?: boolean;
  newsEnabled?: boolean;
  newsCron?: string;
  newsMaxClustersPerRun?: number;
  videoMaxPerRun?: number;
  newsMaxItemAgeHours?: number;
  newsPublishScoreIntl?: number;
  newsPublishScoreVn?: number;
  newsPublishScoreReddit?: number;
  newsTtlDays?: number;
  newsRawPruneDays?: number;
  strataVisionEnabled?: boolean;
  mcpEnabled?: boolean;
  mcpApiToken?: string;
  weeklyTelegramEnabled?: boolean;
  weeklyAiAutoEnabled?: boolean;
  weeklyAiCron?: string;
  weeklyAiAutoPublish?: boolean;
  widgetUtilityEnabled?: boolean;
  widgetTickerEnabled?: boolean;
  footerDonateEnabled?: boolean;
  footerShoutoutEnabled?: boolean;
  shoutoutTelegramEnabled?: boolean;
  shoutoutTelegramMaxPerHour?: number;
  readerProfile?: string;
  editorialRulesMd?: string;
  rsshubBaseUrl?: string;
}

function parseAuthMode(val: string | undefined): AuthMode {
  if (val === 'basic' || val === 'passcode') return val;
  return 'none';
}

function parseBridgeMode(val: string | undefined): BridgeMode {
  return val === 'http' ? 'http' : 'mock';
}

function parseBool(val: string | undefined, fallback: boolean): boolean {
  if (val === undefined || val === '') return fallback;
  return val.toLowerCase() === 'true' || val === '1';
}

function parseIntSafe(val: string | undefined, fallback: number): number {
  const n = Number.parseInt(val ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

const CANONICAL_TZ_ALIASES: Record<string, string> = {
  'asia/ho_chi_minh': 'Asia/Ho_Chi_Minh',
  'asia/saigon': 'Asia/Saigon',
  'utc': 'UTC',
  'etc/utc': 'Etc/UTC',
};

let cachedTzMap: Map<string, string> | null = null;
function getSupportedTzLookup(): Map<string, string> {
  if (cachedTzMap) return cachedTzMap;
  const map = new Map<string, string>();
  try {
    const intlAny = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    const list = intlAny.supportedValuesOf?.('timeZone') ?? [];
    for (const tz of list) {
      map.set(tz.toLowerCase(), tz);
    }
  } catch {
    // ignore if unsupported
  }
  cachedTzMap = map;
  return map;
}

export function normalizeTimezone(
  raw: string | undefined | null,
  fallback = 'Asia/Ho_Chi_Minh',
): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return fallback;
  const lower = trimmed.toLowerCase();
  const candidate =
    CANONICAL_TZ_ALIASES[lower] ?? getSupportedTzLookup().get(lower) ?? trimmed;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return fallback;
  }
}

export function loadConfig(): AppConfig {
  const rawDbPath = process.env.DATABASE_PATH || './data/radar.db';
  const databasePath = path.isAbsolute(rawDbPath)
    ? rawDbPath
    : path.resolve(repoRoot, rawDbPath);

  return {
    webBindIp: process.env.WEB_BIND_IP || '0.0.0.0',
    webPort: parseIntSafe(process.env.WEB_PORT, 8088),
    authMode: parseAuthMode(process.env.AUTH_MODE),
    authUser: process.env.AUTH_USER || 'admin',
    authPass: process.env.AUTH_PASS || '',
    trustProxy: parseBool(process.env.TRUST_PROXY, false),
    tz: normalizeTimezone(process.env.TZ, 'Asia/Ho_Chi_Minh'),
    syncCron: process.env.SYNC_CRON || '30 5 * * *; 1 12 * * *; 1 15 * * *',
    maxAnalysesPerRun: parseIntSafe(process.env.MAX_ANALYSES_PER_RUN, 10),
    idleBackfillCount: parseIntSafe(process.env.IDLE_BACKFILL_COUNT, 5),
    databasePath,
    githubToken: process.env.GITHUB_TOKEN || '',
    goodailistMaxPages: parseIntSafe(process.env.GOODAILIST_MAX_PAGES, 2),
    goodailistIncludeNewOnly: parseBool(process.env.GOODAILIST_INCLUDE_NEW_ONLY, true),
    goodailistMinRepos: parseIntSafe(process.env.GOODAILIST_MIN_REPOS, 10),
    directoryEndpoints: DEFAULT_DIRECTORY_ENDPOINTS.map((e) => ({ ...e })),
    checkTagsIfNoRelease: parseBool(process.env.CHECK_TAGS_IF_NO_RELEASE, false),
    analyzerChain: (process.env.ANALYZER_CHAIN || 'strata,opencode,agy')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    strataBaseUrl: process.env.STRATA_BASE_URL || 'http://127.0.0.1:8889/v1',
    strataModel: process.env.STRATA_MODEL || 'qwen4-strata',
    strataMaxConcurrency: parseIntSafe(process.env.STRATA_MAX_CONCURRENCY, 1),
    strataMaxTokens: parseIntSafe(process.env.STRATA_MAX_TOKENS, 16384),
    strataConnectTimeoutMs: parseIntSafe(process.env.STRATA_CONNECT_TIMEOUT_MS, 3000),
    strataReadTimeoutMs: parseIntSafe(process.env.STRATA_READ_TIMEOUT_MS, 240000),
    enableAiFactcheck: parseBool(process.env.ENABLE_AI_FACTCHECK, false),
    bridgeMode: parseBridgeMode(process.env.BRIDGE_MODE),
    agentBridgeUrl: process.env.AGENT_BRIDGE_URL || 'http://127.0.0.1:8991',
    agentBridgeToken: process.env.AGENT_BRIDGE_TOKEN || '',
    enableHermesNotify: parseBool(process.env.ENABLE_HERMES_NOTIFY, false),
    webhookUrl: process.env.WEBHOOK_URL || '',
    vercelPublishUrl: process.env.VERCEL_PUBLISH_URL || '',
    vercelPublishToken: process.env.VERCEL_PUBLISH_TOKEN || '',
    vercelAutoPublish: parseBool(process.env.VERCEL_AUTO_PUBLISH, false),
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
    telegramChannelId: process.env.TELEGRAM_CHANNEL_ID || '',
    telegramBroadcastEnabled: parseBool(process.env.TELEGRAM_BROADCAST_ENABLED, false),
    telegramIngestEnabled: parseBool(process.env.TELEGRAM_INGEST_ENABLED, false),
    telegramAllowedUserId: process.env.TELEGRAM_ALLOWED_USER_ID || '',
    youtubeApiKey: process.env.YOUTUBE_API_KEY || '',
    obsidianEnabled: parseBool(process.env.OBSIDIAN_ENABLED, false),
    obsidianApiUrl: (process.env.OBSIDIAN_API_URL || 'http://10.170.112.115:27123').trim().replace(/\/+$/, ''),
    obsidianApiKey: process.env.OBSIDIAN_API_KEY || '',
    obsidianVaultFolder: (process.env.OBSIDIAN_VAULT_FOLDER || 'RepoRadar').trim().replace(/^\/+|\/+$/g, '') || 'RepoRadar',
    obsidianAutoSync: parseBool(process.env.OBSIDIAN_AUTO_SYNC, false),
    newsEnabled: parseBool(process.env.NEWS_ENABLED, true),
    newsCron: process.env.NEWS_CRON || '30 5 * * *; 1 15 * * *',
    newsMaxClustersPerRun: parseIntSafe(process.env.NEWS_MAX_CLUSTERS_PER_RUN, 8),
    videoMaxPerRun: parseIntSafe(process.env.VIDEO_MAX_PER_RUN, 4),
    newsMaxItemAgeHours: parseIntSafe(process.env.NEWS_MAX_ITEM_AGE_HOURS, 72),
    weeklyAiAutoEnabled: parseBool(process.env.WEEKLY_AI_AUTO_ENABLED, false),
    weeklyAiCron: process.env.WEEKLY_AI_CRON || '0 7 * * 0',
    weeklyAiAutoPublish: parseBool(process.env.WEEKLY_AI_AUTO_PUBLISH, true),
    widgetUtilityEnabled: parseBool(process.env.WIDGET_UTILITY_ENABLED, true),
    widgetTickerEnabled: parseBool(process.env.WIDGET_TICKER_ENABLED, true),
    footerDonateEnabled: parseBool(process.env.FOOTER_DONATE_ENABLED, true),
    footerShoutoutEnabled: parseBool(process.env.FOOTER_SHOUTOUT_ENABLED, true),
    shoutoutTelegramEnabled: parseBool(process.env.SHOUTOUT_TELEGRAM_ENABLED, true),
    shoutoutTelegramMaxPerHour: Math.max(
      1,
      Math.min(30, parseIntSafe(process.env.SHOUTOUT_TELEGRAM_MAX_PER_HOUR, 10)),
    ),
    readerProfile:
      (process.env.READER_PROFILE || '').trim().slice(0, 1500) || DEFAULT_READER_PROFILE,
    rsshubBaseUrl: (process.env.RSSHUB_BASE_URL || '').trim().replace(/\/+$/, ''),
  };
}
