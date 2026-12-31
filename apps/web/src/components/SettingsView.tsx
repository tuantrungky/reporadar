import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  BookOpen,
  Check,
  Copy,
  Cpu,
  Database,
  Download,
  Globe,
  KeyRound,
  Loader2,
  Newspaper,
  PlugZap,
  RefreshCw,
  Save,
  Search,
  Send,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  discoverStrataModels,
  fetchSettings,
  generateWeeklyInfographic,
  saveSettings,
  syncAllToObsidian,
  testSettingsConnection,
} from '../api';
import type {
  DirectoryEndpointConfig,
  PublicSettingsResponse,
  SecretStatus,
  TestConnectionResult,
} from '../types';
import { CollapsibleSection } from './CollapsibleSection';
import {
  DEFAULT_DIRECTORY_ENDPOINTS,
  DirectoryEndpointsManager,
} from './DirectoryEndpointsManager';
import { HelpTip } from './HelpTip';
import { NewsSourcesSettings } from './NewsSourcesSettings';
import { copyTextToClipboard } from '../utils/clipboard';

interface SettingsViewProps {
  onSettingsSaved: () => void;
  onOpenOps?: (section?: 'sync' | 'publish' | 'weekly') => void;
}

const ALL_ENGINES = ['strata', 'opencode', 'agy', 'hermes'] as const;

type TestTarget =
  | 'goodailist'
  | 'github'
  | 'strata'
  | 'bridge'
  | 'webhook'
  | 'telegram'
  | 'rsshub'
  | 'obsidian';

function TestButtonWithResult({
  target,
  label,
  busy,
  disabled = false,
  result,
  onTest,
}: {
  target: TestTarget;
  label: string;
  busy: boolean;
  disabled?: boolean;
  result?: TestConnectionResult;
  onTest: (target: TestTarget) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => onTest(target)}
        disabled={busy || disabled}
        className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
      >
        {busy ? (
          <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
        ) : (
          <PlugZap size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
        )}
        <span>{label}</span>
      </button>

      {result && (
        <span
          className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-1 text-[12px] ${
            result.ok
              ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
              : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
          }`}
        >
          {result.ok ? (
            <Check size={13} strokeWidth={1.5} />
          ) : (
            <XCircle size={13} strokeWidth={1.5} />
          )}
          <span>{result.message}</span>
          <span className="num-tabular opacity-80">({result.latencyMs} ms)</span>
          {result.detail && <span className="text-[var(--text-secondary)]">{result.detail}</span>}
        </span>
      )}
    </div>
  );
}

function SecretField({
  id,
  label,
  secret,
  draftValue,
  markedClear,
  onChangeDraft,
  onToggleClear,
}: {
  id: string;
  label: string;
  secret: SecretStatus;
  draftValue: string;
  markedClear: boolean;
  onChangeDraft: (val: string) => void;
  onToggleClear: () => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-[12px] font-medium text-[var(--text-secondary)]">
          {label}
        </label>
        <span className="num-tabular text-[11px] text-[var(--text-muted)]">
          {markedClear
            ? 'Sẽ xóa khi lưu'
            : secret.isSet
              ? `Đã lưu (${secret.masked ?? '••••'}, ${secret.source})`
              : 'Chưa cấu hình'}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="password"
          autoComplete="new-password"
          value={draftValue}
          disabled={markedClear}
          onChange={(e) => onChangeDraft(e.target.value)}
          placeholder={
            secret.isSet ? `Nhập giá trị mới để thay (${secret.masked ?? '••••'})` : 'Nhập secret mới'
          }
          className="h-10 sm:h-8 flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] disabled:opacity-50"
        />
        {secret.isSet && (
          <button
            type="button"
            onClick={onToggleClear}
            className={`radar-transition-surface inline-flex h-8 items-center gap-1 rounded-[6px] border px-2.5 text-[12px] ${
              markedClear
                ? 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Trash2 size={13} strokeWidth={1.5} />
            <span>{markedClear ? 'Hoàn tác' : 'Xóa'}</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function SettingsView({ onSettingsSaved, onOpenOps }: SettingsViewProps) {
  const [settings, setSettings] = useState<PublicSettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const [testingTarget, setTestingTarget] = useState<TestTarget | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<TestTarget, TestConnectionResult>>>({});

  // Collapsible section states (compact by default so Settings fits cleanly on 1 screen)
  const SECTION_KEYS = ['data', 'ai', 'bridge', 'notify', 'news', 'obsidian', 'mcp'] as const;
  type SectionKey = (typeof SECTION_KEYS)[number];
  const [settingsSearch, setSettingsSearch] = useState('');
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    data: false,
    ai: false,
    bridge: false,
    notify: false,
    news: false,
    obsidian: false,
    mcp: false,
  });
  const toggleSection = (key: SectionKey) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  const allSectionsOpen = SECTION_KEYS.every((k) => openSections[k]);
  const toggleAllSections = () => {
    const next = !allSectionsOpen;
    setOpenSections({
      data: next,
      ai: next,
      bridge: next,
      notify: next,
      news: next,
      obsidian: next,
      mcp: next,
    });
  };
  const qNorm = settingsSearch.trim().toLowerCase();
  const matchSection = (keywords: string) =>
    !qNorm || keywords.toLowerCase().includes(qNorm);
  const isSectionOpen = (key: SectionKey, keywords: string) =>
    qNorm ? matchSection(keywords) : openSections[key];

  // Form states
  const [maxPages, setMaxPages] = useState(2);
  const [includeNewOnly, setIncludeNewOnly] = useState(true);
  const [minRepos, setMinRepos] = useState(10);
  const [directoryEndpoints, setDirectoryEndpoints] = useState<DirectoryEndpointConfig[]>(() =>
    DEFAULT_DIRECTORY_ENDPOINTS.map((e) => ({ ...e })),
  );
  const [checkTags, setCheckTags] = useState(false);
  const [syncCron, setSyncCron] = useState('30 5 * * *; 1 12 * * *; 1 15 * * *');
  const [tz, setTz] = useState('Asia/Ho_Chi_Minh');
  const [maxAnalysesPerRun, setMaxAnalysesPerRun] = useState(10);
  const [idleBackfillCount, setIdleBackfillCount] = useState(5);

  const [chain, setChain] = useState<string[]>(['strata', 'opencode', 'agy']);
  const [strataUrl, setStrataUrl] = useState('');
  const [strataModel, setStrataModel] = useState('');
  const [strataConcurrency, setStrataConcurrency] = useState(1);
  const [strataMaxTokens, setStrataMaxTokens] = useState(16384);
  const [strataConnectMs, setStrataConnectMs] = useState(3000);
  const [strataReadMs, setStrataReadMs] = useState(240000);
  const [strataVisionEnabled, setStrataVisionEnabled] = useState(true);
  const [enableAiFactcheck, setEnableAiFactcheck] = useState(false);

  const [discoveringModels, setDiscoveringModels] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [modelsDiscoveryMeta, setModelsDiscoveryMeta] = useState<{
    ok: boolean;
    latencyMs: number;
    error?: string;
  } | null>(null);

  const [bridgeMode, setBridgeMode] = useState<'mock' | 'http'>('mock');
  const [bridgeUrl, setBridgeUrl] = useState('');
  const [enableNotify, setEnableNotify] = useState(false);
  const [vercelPublishUrl, setVercelPublishUrl] = useState('');
  const [vercelAutoPublish, setVercelAutoPublish] = useState(false);
  const [telegramBroadcastEnabled, setTelegramBroadcastEnabled] = useState(false);
  const [telegramChannelId, setTelegramChannelId] = useState('');
  const [telegramIngestEnabled, setTelegramIngestEnabled] = useState(false);
  const [telegramAllowedUserId, setTelegramAllowedUserId] = useState('');

  // News pipeline settings
  const [newsEnabled, setNewsEnabled] = useState(true);
  const [newsCron, setNewsCron] = useState('30 5 * * *; 1 15 * * *');
  const [newsMaxClusters, setNewsMaxClusters] = useState(8);
  const [videoMaxPerRun, setVideoMaxPerRun] = useState(4);
  const [newsMaxItemAgeHours, setNewsMaxItemAgeHours] = useState(72);
  const [newsPublishScoreIntl, setNewsPublishScoreIntl] = useState(60);
  const [newsPublishScoreVn, setNewsPublishScoreVn] = useState(50);
  const [newsPublishScoreReddit, setNewsPublishScoreReddit] = useState(70);
  const [newsTtlDays, setNewsTtlDays] = useState(7);
  const [newsRawPruneDays, setNewsRawPruneDays] = useState(14);
  const [weeklyTelegramEnabled, setWeeklyTelegramEnabled] = useState(false);
  const [weeklyAiAutoEnabled, setWeeklyAiAutoEnabled] = useState(false);
  const [weeklyAiCron, setWeeklyAiCron] = useState('0 7 * * 0');
  const [weeklyAiAutoPublish, setWeeklyAiAutoPublish] = useState(true);
  const [widgetUtilityEnabled, setWidgetUtilityEnabled] = useState(true);
  const [widgetTickerEnabled, setWidgetTickerEnabled] = useState(true);
  const [footerDonateEnabled, setFooterDonateEnabled] = useState(true);
  const [footerShoutoutEnabled, setFooterShoutoutEnabled] = useState(true);
  const [shoutoutTelegramEnabled, setShoutoutTelegramEnabled] = useState(true);
  const [shoutoutTelegramMaxPerHour, setShoutoutTelegramMaxPerHour] = useState(10);
  const [runningWeeklyAi, setRunningWeeklyAi] = useState(false);
  const [weeklyAiFeedback, setWeeklyAiFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [mcpEnabled, setMcpEnabled] = useState(true);
  const [mcpApiTokenDraft, setMcpApiTokenDraft] = useState('');
  const [clearMcpApiToken, setClearMcpApiToken] = useState(false);
  const [mcpTestResult, setMcpTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [mcpTesting, setMcpTesting] = useState(false);
  const [mcpCopied, setMcpCopied] = useState(false);
  const [mcpCopyFailed, setMcpCopyFailed] = useState(false);
  const [mcpShowSnippet, setMcpShowSnippet] = useState(false);
  const [authMode, setAuthMode] = useState<'none' | 'basic' | 'passcode'>('none');
  const [authUser, setAuthUser] = useState('admin');
  const [authPassDraft, setAuthPassDraft] = useState('');
  const [clearAuthPass, setClearAuthPass] = useState(false);
  const [readerProfile, setReaderProfile] = useState('');
  const [editorialRulesMd, setEditorialRulesMd] = useState('');
  const [rsshubBaseUrl, setRsshubBaseUrl] = useState('');

  // Secret write-only drafts
  const [githubTokenDraft, setGithubTokenDraft] = useState('');
  const [clearGithubToken, setClearGithubToken] = useState(false);
  const [bridgeTokenDraft, setBridgeTokenDraft] = useState('');
  const [clearBridgeToken, setClearBridgeToken] = useState(false);
  const [webhookUrlDraft, setWebhookUrlDraft] = useState('');
  const [clearWebhookUrl, setClearWebhookUrl] = useState(false);
  const [vercelTokenDraft, setVercelTokenDraft] = useState('');
  const [clearVercelToken, setClearVercelToken] = useState(false);
  const [telegramTokenDraft, setTelegramTokenDraft] = useState('');
  const [clearTelegramToken, setClearTelegramToken] = useState(false);
  const [youtubeApiKeyDraft, setYoutubeApiKeyDraft] = useState('');
  const [clearYoutubeApiKey, setClearYoutubeApiKey] = useState(false);

  // Obsidian Local REST API settings
  const [obsidianEnabled, setObsidianEnabled] = useState(false);
  const [obsidianApiUrl, setObsidianApiUrl] = useState('');
  const [obsidianVaultFolder, setObsidianVaultFolder] = useState('RepoRadar');
  const [obsidianAutoSync, setObsidianAutoSync] = useState(false);
  const [obsidianApiKeyDraft, setObsidianApiKeyDraft] = useState('');
  const [clearObsidianApiKey, setClearObsidianApiKey] = useState(false);
  const [syncingObsidian, setSyncingObsidian] = useState(false);
  const [obsidianSyncResult, setObsidianSyncResult] = useState<{
    ok: boolean;
    exportedNews: number;
    exportedRepos: number;
    failed: number;
    error?: string;
  } | null>(null);

  const hydrateFromResponse = useCallback((res: PublicSettingsResponse) => {
    setSettings(res);
    setMaxPages(res.values.GOODAILIST_MAX_PAGES);
    setIncludeNewOnly(res.values.GOODAILIST_INCLUDE_NEW_ONLY);
    setMinRepos(res.values.GOODAILIST_MIN_REPOS);
    setDirectoryEndpoints(
      Array.isArray(res.values.DIRECTORY_ENDPOINTS) && res.values.DIRECTORY_ENDPOINTS.length > 0
        ? res.values.DIRECTORY_ENDPOINTS.map((e) => ({ ...e }))
        : DEFAULT_DIRECTORY_ENDPOINTS.map((e) => ({ ...e })),
    );
    setCheckTags(res.values.CHECK_TAGS_IF_NO_RELEASE);
    setSyncCron(res.values.SYNC_CRON);
    setTz(res.values.TZ);
    setMaxAnalysesPerRun(res.values.MAX_ANALYSES_PER_RUN ?? 10);
    setIdleBackfillCount(res.values.IDLE_BACKFILL_COUNT ?? 5);
    setChain(res.values.ANALYZER_CHAIN);
    setStrataUrl(res.values.STRATA_BASE_URL);
    setStrataModel(res.values.STRATA_MODEL);
    setStrataConcurrency(res.values.STRATA_MAX_CONCURRENCY);
    setStrataMaxTokens(res.values.STRATA_MAX_TOKENS ?? 16384);
    setStrataConnectMs(res.values.STRATA_CONNECT_TIMEOUT_MS);
    setStrataReadMs(res.values.STRATA_READ_TIMEOUT_MS);
    setStrataVisionEnabled(res.values.STRATA_VISION_ENABLED ?? true);
    setEnableAiFactcheck(Boolean(res.values.ENABLE_AI_FACTCHECK));
    setBridgeMode(res.values.BRIDGE_MODE);
    setBridgeUrl(res.values.AGENT_BRIDGE_URL);
    setEnableNotify(res.values.ENABLE_HERMES_NOTIFY);
    setVercelPublishUrl(res.values.VERCEL_PUBLISH_URL ?? '');
    setVercelAutoPublish(Boolean(res.values.VERCEL_AUTO_PUBLISH));
    setTelegramBroadcastEnabled(Boolean(res.values.TELEGRAM_BROADCAST_ENABLED));
    setTelegramChannelId(res.values.TELEGRAM_CHANNEL_ID ?? '');
    setTelegramIngestEnabled(Boolean(res.values.TELEGRAM_INGEST_ENABLED));
    setTelegramAllowedUserId(res.values.TELEGRAM_ALLOWED_USER_ID ?? '');
    setObsidianEnabled(Boolean(res.values.OBSIDIAN_ENABLED));
    setObsidianApiUrl(res.values.OBSIDIAN_API_URL ?? '');
    setObsidianVaultFolder(res.values.OBSIDIAN_VAULT_FOLDER || 'RepoRadar');
    setObsidianAutoSync(Boolean(res.values.OBSIDIAN_AUTO_SYNC));
    setNewsEnabled(res.values.NEWS_ENABLED ?? true);
    setNewsCron(res.values.NEWS_CRON ?? '30 5 * * *; 1 15 * * *');
    setNewsMaxClusters(res.values.NEWS_MAX_CLUSTERS_PER_RUN ?? 8);
    setVideoMaxPerRun(res.values.VIDEO_MAX_PER_RUN ?? 4);
    setNewsMaxItemAgeHours(res.values.NEWS_MAX_ITEM_AGE_HOURS ?? 72);
    setNewsPublishScoreIntl(res.values.NEWS_PUBLISH_SCORE_INTL ?? 60);
    setNewsPublishScoreVn(res.values.NEWS_PUBLISH_SCORE_VN ?? 50);
    setNewsPublishScoreReddit(res.values.NEWS_PUBLISH_SCORE_REDDIT ?? 70);
    setNewsTtlDays(res.values.NEWS_TTL_DAYS ?? 7);
    setNewsRawPruneDays(res.values.NEWS_RAW_PRUNE_DAYS ?? 14);
    setWeeklyTelegramEnabled(Boolean(res.values.WEEKLY_TELEGRAM_ENABLED));
    setWeeklyAiAutoEnabled(Boolean(res.values.WEEKLY_AI_AUTO_ENABLED));
    setWeeklyAiCron(res.values.WEEKLY_AI_CRON ?? '0 7 * * 0');
    setWeeklyAiAutoPublish(res.values.WEEKLY_AI_AUTO_PUBLISH ?? true);
    setWidgetUtilityEnabled(res.values.WIDGET_UTILITY_ENABLED ?? true);
    setWidgetTickerEnabled(res.values.WIDGET_TICKER_ENABLED ?? true);
    setFooterDonateEnabled(res.values.FOOTER_DONATE_ENABLED ?? true);
    setFooterShoutoutEnabled(res.values.FOOTER_SHOUTOUT_ENABLED ?? true);
    setShoutoutTelegramEnabled(res.values.SHOUTOUT_TELEGRAM_ENABLED ?? true);
    setShoutoutTelegramMaxPerHour(res.values.SHOUTOUT_TELEGRAM_MAX_PER_HOUR ?? 10);
    setMcpEnabled(res.values.MCP_ENABLED ?? true);
    setAuthMode(res.values.AUTH_MODE ?? 'none');
    setAuthUser(res.values.AUTH_USER ?? 'admin');
    setReaderProfile(res.values.READER_PROFILE ?? '');
    setEditorialRulesMd(res.values.EDITORIAL_RULES_MD ?? '');
    setRsshubBaseUrl(res.values.RSSHUB_BASE_URL ?? '');

    setGithubTokenDraft('');
    setClearGithubToken(false);
    setBridgeTokenDraft('');
    setClearBridgeToken(false);
    setWebhookUrlDraft('');
    setClearWebhookUrl(false);
    setVercelTokenDraft('');
    setClearVercelToken(false);
    setTelegramTokenDraft('');
    setClearTelegramToken(false);
    setYoutubeApiKeyDraft('');
    setClearYoutubeApiKey(false);
    setObsidianApiKeyDraft('');
    setClearObsidianApiKey(false);
    setMcpApiTokenDraft('');
    setClearMcpApiToken(false);
    setAuthPassDraft('');
    setClearAuthPass(false);
  }, []);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    fetchSettings()
      .then((res) => {
        if (mounted) hydrateFromResponse(res);
      })
      .catch((err) => {
        if (mounted) {
          setFeedback({
            kind: 'error',
            text: err instanceof Error ? err.message : 'Không tải được cài đặt.',
          });
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [hydrateFromResponse]);

  const dirty = useMemo(() => {
    if (!settings) return false;
    const v = settings.values;
    const hasSecretChange =
      clearGithubToken ||
      githubTokenDraft.trim().length > 0 ||
      clearBridgeToken ||
      bridgeTokenDraft.trim().length > 0 ||
      clearWebhookUrl ||
      webhookUrlDraft.trim().length > 0 ||
      clearVercelToken ||
      vercelTokenDraft.trim().length > 0 ||
      clearTelegramToken ||
      telegramTokenDraft.trim().length > 0 ||
      clearYoutubeApiKey ||
      youtubeApiKeyDraft.trim().length > 0 ||
      clearObsidianApiKey ||
      obsidianApiKeyDraft.trim().length > 0 ||
      clearMcpApiToken ||
      mcpApiTokenDraft.trim().length > 0 ||
      clearAuthPass ||
      authPassDraft.trim().length > 0;
    if (hasSecretChange) return true;

    return (
      Number(maxPages) !== v.GOODAILIST_MAX_PAGES ||
      includeNewOnly !== v.GOODAILIST_INCLUDE_NEW_ONLY ||
      Number(minRepos) !== v.GOODAILIST_MIN_REPOS ||
      JSON.stringify(directoryEndpoints) !==
        JSON.stringify(v.DIRECTORY_ENDPOINTS ?? DEFAULT_DIRECTORY_ENDPOINTS) ||
      checkTags !== v.CHECK_TAGS_IF_NO_RELEASE ||
      syncCron.trim() !== v.SYNC_CRON.trim() ||
      tz.trim() !== v.TZ.trim() ||
      Number(maxAnalysesPerRun) !== (v.MAX_ANALYSES_PER_RUN ?? 10) ||
      Number(idleBackfillCount) !== (v.IDLE_BACKFILL_COUNT ?? 5) ||
      JSON.stringify(chain) !== JSON.stringify(v.ANALYZER_CHAIN) ||
      strataUrl.trim() !== v.STRATA_BASE_URL.trim() ||
      strataModel.trim() !== v.STRATA_MODEL.trim() ||
      Number(strataConcurrency) !== v.STRATA_MAX_CONCURRENCY ||
      Number(strataMaxTokens) !== (v.STRATA_MAX_TOKENS ?? 16384) ||
      Number(strataConnectMs) !== v.STRATA_CONNECT_TIMEOUT_MS ||
      Number(strataReadMs) !== v.STRATA_READ_TIMEOUT_MS ||
      strataVisionEnabled !== (v.STRATA_VISION_ENABLED ?? true) ||
      enableAiFactcheck !== Boolean(v.ENABLE_AI_FACTCHECK) ||
      bridgeMode !== v.BRIDGE_MODE ||
      bridgeUrl.trim() !== v.AGENT_BRIDGE_URL.trim() ||
      enableNotify !== v.ENABLE_HERMES_NOTIFY ||
      vercelPublishUrl.trim() !== (v.VERCEL_PUBLISH_URL ?? '').trim() ||
      vercelAutoPublish !== Boolean(v.VERCEL_AUTO_PUBLISH) ||
      telegramBroadcastEnabled !== Boolean(v.TELEGRAM_BROADCAST_ENABLED) ||
      telegramChannelId.trim() !== (v.TELEGRAM_CHANNEL_ID ?? '').trim() ||
      telegramIngestEnabled !== Boolean(v.TELEGRAM_INGEST_ENABLED) ||
      telegramAllowedUserId.trim() !== (v.TELEGRAM_ALLOWED_USER_ID ?? '').trim() ||
      obsidianEnabled !== Boolean(v.OBSIDIAN_ENABLED) ||
      obsidianApiUrl.trim() !== (v.OBSIDIAN_API_URL ?? '').trim() ||
      (obsidianVaultFolder.trim() || 'RepoRadar') !==
        ((v.OBSIDIAN_VAULT_FOLDER || 'RepoRadar').trim() || 'RepoRadar') ||
      obsidianAutoSync !== Boolean(v.OBSIDIAN_AUTO_SYNC) ||
      newsEnabled !== (v.NEWS_ENABLED ?? true) ||
      newsCron.trim() !== (v.NEWS_CRON ?? '30 5 * * *; 1 15 * * *').trim() ||
      Number(newsMaxClusters) !== (v.NEWS_MAX_CLUSTERS_PER_RUN ?? 8) ||
      Number(videoMaxPerRun) !== (v.VIDEO_MAX_PER_RUN ?? 4) ||
      Number(newsMaxItemAgeHours) !== (v.NEWS_MAX_ITEM_AGE_HOURS ?? 72) ||
      Number(newsPublishScoreIntl) !== (v.NEWS_PUBLISH_SCORE_INTL ?? 60) ||
      Number(newsPublishScoreVn) !== (v.NEWS_PUBLISH_SCORE_VN ?? 50) ||
      Number(newsPublishScoreReddit) !== (v.NEWS_PUBLISH_SCORE_REDDIT ?? 70) ||
      Number(newsTtlDays) !== (v.NEWS_TTL_DAYS ?? 7) ||
      Number(newsRawPruneDays) !== (v.NEWS_RAW_PRUNE_DAYS ?? 14) ||
      weeklyTelegramEnabled !== Boolean(v.WEEKLY_TELEGRAM_ENABLED) ||
      weeklyAiAutoEnabled !== Boolean(v.WEEKLY_AI_AUTO_ENABLED) ||
      weeklyAiCron.trim() !== (v.WEEKLY_AI_CRON ?? '0 7 * * 0').trim() ||
      weeklyAiAutoPublish !== (v.WEEKLY_AI_AUTO_PUBLISH ?? true) ||
      widgetUtilityEnabled !== (v.WIDGET_UTILITY_ENABLED ?? true) ||
      widgetTickerEnabled !== (v.WIDGET_TICKER_ENABLED ?? true) ||
      footerDonateEnabled !== (v.FOOTER_DONATE_ENABLED ?? true) ||
      footerShoutoutEnabled !== (v.FOOTER_SHOUTOUT_ENABLED ?? true) ||
      shoutoutTelegramEnabled !== (v.SHOUTOUT_TELEGRAM_ENABLED ?? true) ||
      Number(shoutoutTelegramMaxPerHour) !== (v.SHOUTOUT_TELEGRAM_MAX_PER_HOUR ?? 10) ||
      mcpEnabled !== (v.MCP_ENABLED ?? true) ||
      authMode !== (v.AUTH_MODE ?? 'none') ||
      authUser.trim() !== (v.AUTH_USER ?? 'admin').trim() ||
      readerProfile.trim().slice(0, 1500) !== (v.READER_PROFILE ?? '').trim().slice(0, 1500) ||
      editorialRulesMd.trim().slice(0, 3000) !== (v.EDITORIAL_RULES_MD ?? '').trim().slice(0, 3000) ||
      rsshubBaseUrl.trim() !== (v.RSSHUB_BASE_URL ?? '').trim()
    );
  }, [
    settings,
    clearGithubToken,
    githubTokenDraft,
    clearBridgeToken,
    bridgeTokenDraft,
    clearWebhookUrl,
    webhookUrlDraft,
    clearVercelToken,
    vercelTokenDraft,
    clearTelegramToken,
    telegramTokenDraft,
    clearYoutubeApiKey,
    youtubeApiKeyDraft,
    clearObsidianApiKey,
    obsidianApiKeyDraft,
    clearMcpApiToken,
    mcpApiTokenDraft,
    clearAuthPass,
    authPassDraft,
    maxPages,
    includeNewOnly,
    minRepos,
    directoryEndpoints,
    checkTags,
    syncCron,
    tz,
    maxAnalysesPerRun,
    idleBackfillCount,
    chain,
    strataUrl,
    strataModel,
    strataConcurrency,
    strataMaxTokens,
    strataConnectMs,
    strataReadMs,
    strataVisionEnabled,
    enableAiFactcheck,
    bridgeMode,
    bridgeUrl,
    enableNotify,
    vercelPublishUrl,
    vercelAutoPublish,
    telegramBroadcastEnabled,
    telegramChannelId,
    telegramIngestEnabled,
    telegramAllowedUserId,
    obsidianEnabled,
    obsidianApiUrl,
    obsidianVaultFolder,
    obsidianAutoSync,
    newsEnabled,
    newsCron,
    newsMaxClusters,
    videoMaxPerRun,
    newsMaxItemAgeHours,
    newsPublishScoreIntl,
    newsPublishScoreVn,
    newsPublishScoreReddit,
    newsTtlDays,
    newsRawPruneDays,
    weeklyTelegramEnabled,
    weeklyAiAutoEnabled,
    weeklyAiCron,
    weeklyAiAutoPublish,
    widgetUtilityEnabled,
    widgetTickerEnabled,
    footerDonateEnabled,
    footerShoutoutEnabled,
    shoutoutTelegramEnabled,
    shoutoutTelegramMaxPerHour,
    mcpEnabled,
    authMode,
    authUser,
    readerProfile,
    editorialRulesMd,
    rsshubBaseUrl,
  ]);

  const markDirty = () => {
    setFeedback(null);
  };

  const toggleChainEngine = (engine: string) => {
    markDirty();
    setChain((prev) => {
      if (prev.includes(engine)) {
        if (prev.length <= 1) return prev;
        return prev.filter((e) => e !== engine);
      }
      return [...prev, engine];
    });
  };

  const moveChainEngine = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= chain.length) return;
    markDirty();
    setChain((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);

    try {
      const payload: Record<string, unknown> = {
        GOODAILIST_MAX_PAGES: Number(maxPages),
        GOODAILIST_INCLUDE_NEW_ONLY: includeNewOnly,
        GOODAILIST_MIN_REPOS: Number(minRepos),
        DIRECTORY_ENDPOINTS: directoryEndpoints,
        CHECK_TAGS_IF_NO_RELEASE: checkTags,
        SYNC_CRON: syncCron.trim(),
        TZ: tz.trim(),
        MAX_ANALYSES_PER_RUN: Number(maxAnalysesPerRun),
        IDLE_BACKFILL_COUNT: Number(idleBackfillCount),
        ANALYZER_CHAIN: chain,
        STRATA_BASE_URL: strataUrl.trim(),
        STRATA_MODEL: strataModel.trim(),
        STRATA_MAX_CONCURRENCY: Number(strataConcurrency),
        STRATA_MAX_TOKENS: Number(strataMaxTokens),
        STRATA_CONNECT_TIMEOUT_MS: Number(strataConnectMs),
        STRATA_READ_TIMEOUT_MS: Number(strataReadMs),
        STRATA_VISION_ENABLED: strataVisionEnabled,
        ENABLE_AI_FACTCHECK: enableAiFactcheck,
        BRIDGE_MODE: bridgeMode,
        AGENT_BRIDGE_URL: bridgeUrl.trim(),
        ENABLE_HERMES_NOTIFY: enableNotify,
        VERCEL_PUBLISH_URL: vercelPublishUrl.trim(),
        VERCEL_AUTO_PUBLISH: vercelAutoPublish,
        TELEGRAM_BROADCAST_ENABLED: telegramBroadcastEnabled,
        TELEGRAM_CHANNEL_ID: telegramChannelId.trim(),
        TELEGRAM_INGEST_ENABLED: telegramIngestEnabled,
        TELEGRAM_ALLOWED_USER_ID: telegramAllowedUserId.trim(),
        OBSIDIAN_ENABLED: obsidianEnabled,
        OBSIDIAN_API_URL: obsidianApiUrl.trim(),
        OBSIDIAN_VAULT_FOLDER: obsidianVaultFolder.trim() || 'RepoRadar',
        OBSIDIAN_AUTO_SYNC: obsidianAutoSync,
        NEWS_ENABLED: newsEnabled,
        NEWS_CRON: newsCron.trim(),
        NEWS_MAX_CLUSTERS_PER_RUN: Number(newsMaxClusters),
        VIDEO_MAX_PER_RUN: Number(videoMaxPerRun),
        NEWS_MAX_ITEM_AGE_HOURS: Number(newsMaxItemAgeHours),
        NEWS_PUBLISH_SCORE_INTL: Number(newsPublishScoreIntl),
        NEWS_PUBLISH_SCORE_VN: Number(newsPublishScoreVn),
        NEWS_PUBLISH_SCORE_REDDIT: Number(newsPublishScoreReddit),
        NEWS_TTL_DAYS: Number(newsTtlDays),
        NEWS_RAW_PRUNE_DAYS: Number(newsRawPruneDays),
        WEEKLY_TELEGRAM_ENABLED: weeklyTelegramEnabled,
        WEEKLY_AI_AUTO_ENABLED: weeklyAiAutoEnabled,
        WEEKLY_AI_CRON: weeklyAiCron.trim(),
        WEEKLY_AI_AUTO_PUBLISH: weeklyAiAutoPublish,
        WIDGET_UTILITY_ENABLED: widgetUtilityEnabled,
        WIDGET_TICKER_ENABLED: widgetTickerEnabled,
        FOOTER_DONATE_ENABLED: footerDonateEnabled,
        FOOTER_SHOUTOUT_ENABLED: footerShoutoutEnabled,
        SHOUTOUT_TELEGRAM_ENABLED: shoutoutTelegramEnabled,
        SHOUTOUT_TELEGRAM_MAX_PER_HOUR: Number(shoutoutTelegramMaxPerHour),
        MCP_ENABLED: mcpEnabled,
        AUTH_MODE: authMode,
        AUTH_USER: authUser.trim() || 'admin',
        READER_PROFILE: readerProfile.trim().slice(0, 1500),
        EDITORIAL_RULES_MD: editorialRulesMd.trim().slice(0, 3000),
        RSSHUB_BASE_URL: rsshubBaseUrl.trim(),
      };

      if (clearGithubToken) payload.GITHUB_TOKEN = { clear: true };
      else if (githubTokenDraft.trim()) payload.GITHUB_TOKEN = { value: githubTokenDraft.trim() };

      if (clearBridgeToken) payload.AGENT_BRIDGE_TOKEN = { clear: true };
      else if (bridgeTokenDraft.trim()) {
        payload.AGENT_BRIDGE_TOKEN = { value: bridgeTokenDraft.trim() };
      }

      if (clearWebhookUrl) payload.WEBHOOK_URL = { clear: true };
      else if (webhookUrlDraft.trim()) payload.WEBHOOK_URL = { value: webhookUrlDraft.trim() };

      if (clearVercelToken) payload.VERCEL_PUBLISH_TOKEN = { clear: true };
      else if (vercelTokenDraft.trim()) payload.VERCEL_PUBLISH_TOKEN = { value: vercelTokenDraft.trim() };

      if (clearTelegramToken) payload.TELEGRAM_BOT_TOKEN = { clear: true };
      else if (telegramTokenDraft.trim()) payload.TELEGRAM_BOT_TOKEN = { value: telegramTokenDraft.trim() };

      if (clearYoutubeApiKey) payload.YOUTUBE_API_KEY = { clear: true };
      else if (youtubeApiKeyDraft.trim()) payload.YOUTUBE_API_KEY = { value: youtubeApiKeyDraft.trim() };

      if (clearObsidianApiKey) payload.OBSIDIAN_API_KEY = { clear: true };
      else if (obsidianApiKeyDraft.trim()) payload.OBSIDIAN_API_KEY = { value: obsidianApiKeyDraft.trim() };

      if (clearMcpApiToken) payload.MCP_API_TOKEN = { clear: true };
      else if (mcpApiTokenDraft.trim()) payload.MCP_API_TOKEN = { value: mcpApiTokenDraft.trim() };

      if (clearAuthPass) payload.AUTH_PASS = { clear: true };
      else if (authPassDraft.trim()) payload.AUTH_PASS = { value: authPassDraft.trim() };

      const updated = await saveSettings(payload);
      hydrateFromResponse(updated);
      const syncStatus = updated.vercel_policy_sync;
      if (syncStatus?.attempted) {
        setFeedback({
          kind: 'ok',
          text: syncStatus.ok
            ? 'Đã lưu cấu hình vào SQLite và đồng bộ ngay lên Vercel.'
            : `Đã lưu cấu hình trên NAS (chưa đẩy được lên Vercel: ${syncStatus.error || 'lỗi mạng'} — sẽ tự đồng bộ ở lần xuất bản tiếp theo).`,
        });
      } else {
        setFeedback({ kind: 'ok', text: 'Đã lưu cấu hình vào SQLite và áp dụng ngay.' });
      }
      onSettingsSaved();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không lưu được cài đặt.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (target: TestTarget) => {
    setTestingTarget(target);
    try {
      const res = await testSettingsConnection(target);
      setTestResults((prev) => ({ ...prev, [target]: res }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [target]: {
          ok: false,
          target,
          latencyMs: 0,
          message: 'Lỗi kiểm tra',
          detail: err instanceof Error ? err.message : 'Request failed',
        },
      }));
    } finally {
      setTestingTarget(null);
    }
  };

  const handleDiscoverStrataModels = async () => {
    setDiscoveringModels(true);
    setModelsDiscoveryMeta(null);
    try {
      const res = await discoverStrataModels(strataUrl.trim() || undefined);
      setDiscoveredModels(res.models ?? []);
      setModelsDiscoveryMeta({
        ok: res.ok,
        latencyMs: res.latencyMs,
        error: res.error,
      });
    } catch (err) {
      setModelsDiscoveryMeta({
        ok: false,
        latencyMs: 0,
        error: err instanceof Error ? err.message : 'Không quét được model từ Strata.',
      });
    } finally {
      setDiscoveringModels(false);
    }
  };

  const handleSyncAllToObsidian = async () => {
    setSyncingObsidian(true);
    setObsidianSyncResult(null);
    try {
      const res = await syncAllToObsidian(30);
      setObsidianSyncResult(res);
    } catch (err) {
      setObsidianSyncResult({
        ok: false,
        exportedNews: 0,
        exportedRepos: 0,
        failed: 0,
        error: err instanceof Error ? err.message : 'Đồng bộ Obsidian thất bại.',
      });
    } finally {
      setSyncingObsidian(false);
    }
  };

  const handleRunWeeklyAiNow = async () => {
    setRunningWeeklyAi(true);
    setWeeklyAiFeedback(null);
    try {
      const res = await generateWeeklyInfographic(7, weeklyAiAutoPublish);
      if (res.ok) {
        const modeLabel =
          res.snapshot.generated_by === 'strata'
            ? `Strata (${res.snapshot.model ?? 'local'})`
            : 'bản chuẩn (Strata chưa phản hồi)';
        const pubLabel = res.published
          ? res.published.ok
            ? ' · đã đẩy Vercel'
            : ` · lỗi đẩy Vercel: ${res.published.error ?? 'failed'}`
          : '';
        setWeeklyAiFeedback({
          ok: true,
          text: `Hoàn tất biên tập (${modeLabel})${pubLabel}.`,
        });
      } else {
        setWeeklyAiFeedback({
          ok: false,
          text: res.error ?? 'Không chạy được Biên tập AI Infographic Tuần.',
        });
      }
    } catch (err) {
      setWeeklyAiFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Lỗi gọi API Biên tập AI.',
      });
    } finally {
      setRunningWeeklyAi(false);
    }
  };

  if (loading && !settings) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-6 text-[13px] text-[var(--text-muted)]">
        Đang tải cấu hình hệ thống…
      </div>
    );
  }

  const sectionPill = (text: string, active = false) => (
    <span
      className={`num-tabular rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${
        active
          ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
      }`}
    >
      {text}
    </span>
  );

  return (
    <form onSubmit={handleSave} className="mx-auto max-w-4xl space-y-3 px-4 py-5">
      {/* Header */}
      <header className="space-y-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[16px] font-semibold text-[var(--text-primary)]">
                Cài đặt hệ thống
              </h1>
              {dirty && (
                <span className="rounded-[4px] border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--sem-warning)]">
                  Chưa lưu thay đổi
                </span>
              )}
            </div>
            <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
              Bấm từng mục để mở/thu gọn. Bấm dấu <strong>?</strong> cạnh mỗi cấu hình để xem giải thích &amp; hướng dẫn từng bước.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (!settings) return;
                const blob = new Blob([JSON.stringify(settings.values, null, 2)], {
                  type: 'application/json',
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `t-radar-settings-${new Date().toISOString().slice(0, 10)}.json`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              disabled={!settings}
              className="radar-transition-surface inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              <Download size={13} strokeWidth={1.5} />
              <span>Xuất JSON</span>
            </button>
            <button
              type="button"
              onClick={toggleAllSections}
              className="radar-transition-surface inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
            >
              <span>{allSectionsOpen ? 'Thu gọn tất cả' : 'Mở tất cả'}</span>
            </button>
          </div>
        </div>

        <div className="relative">
          <Search
            size={14}
            strokeWidth={1.5}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
          />
          <input
            type="search"
            value={settingsSearch}
            onChange={(e) => setSettingsSearch(e.target.value)}
            placeholder="Tìm nhanh cài đặt (ví dụ: mcp, auth, telegram, obsidian, cron, ngưỡng)…"
            className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] pl-8 pr-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>
      </header>

      {feedback && (
        <div
          role="status"
          className={`rounded-[8px] border px-3 py-2 text-[13px] ${
            feedback.kind === 'ok'
              ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
              : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Group 1: Data Source & Schedule */}
      {matchSection('nguon du lieu lich quet goodailist goodaistack endpoint cron tz max analyses backfill github token') && (
      <CollapsibleSection
        title="Nguồn dữ liệu & Lịch quét"
        description={`Kho Repo ${maxPages} trang · tối đa ${maxAnalysesPerRun} repo/lượt · lịch ${syncCron}`}
        icon={<Database size={16} strokeWidth={1.5} />}
        badge={sectionPill(`${maxPages} trang · ${tz}`)}
        open={isSectionOpen('data', 'nguon du lieu lich quet goodailist goodaistack endpoint cron tz max analyses backfill github token')}
        onToggle={() => toggleSection('data')}
      >

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="max-pages" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>GOODAILIST_MAX_PAGES</span>
              <HelpTip
                title="Số trang Kho Repo mỗi lượt"
                hint="Mỗi trang chứa khoảng 100 repo. Tăng lên 3–5 nếu muốn bao phủ rộng hơn danh sách mới."
              />
            </label>
            <input
              id="max-pages"
              type="number"
              min={1}
              max={10}
              value={maxPages}
              onChange={(e) => {
                setMaxPages(Number(e.target.value));
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="min-repos" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>GOODAILIST_MIN_REPOS</span>
              <HelpTip
                title="Ngưỡng an toàn tối thiểu"
                hint="Nếu endpoint trả về ít hơn số repo này, hệ thống coi như phản hồi bất thường và không ghi đè dữ liệu cũ."
              />
            </label>
            <input
              id="min-repos"
              type="number"
              min={1}
              max={500}
              value={minRepos}
              onChange={(e) => {
                setMinRepos(Number(e.target.value));
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="max-analyses" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Tối đa repo phân tích/lần (1–60)</span>
              <HelpTip
                title="Trần phân tích repo mỗi lượt sync"
                hint="Giới hạn số repo mới/release mới được đẩy qua AI trong 1 lượt cron để tránh quá tải Strata."
              />
            </label>
            <input
              id="max-analyses"
              type="number"
              min={1}
              max={60}
              value={maxAnalysesPerRun}
              onChange={(e) => {
                setMaxAnalysesPerRun(Number(e.target.value));
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="idle-backfill" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Bù rảnh tối đa (0–40)</span>
              <HelpTip
                title="Phân tích bù khi ít repo mới"
                hint="Nếu lượt sync có ít hơn trần phân tích, hệ thống sẽ tự lấy thêm tối đa N repo cũ chưa được AI phân tích để làm đầy bản tin."
              />
            </label>
            <input
              id="idle-backfill"
              type="number"
              min={0}
              max={40}
              value={idleBackfillCount}
              onChange={(e) => {
                setIdleBackfillCount(Number(e.target.value));
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="sync-cron" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>SYNC_CRON (cách nhau bằng dấu ;)</span>
              <HelpTip
                title="Lịch chạy sync Repo tự động"
                hint="Dùng cú pháp cron 5 trường. Có thể khai báo nhiều khung giờ cách nhau bằng dấu chấm phẩy (;)."
                steps={['Mặc định: 30 5 * * *; 1 12 * * *; 1 15 * * * (05:30, 12:01, 15:01).']}
              />
            </label>
            <input
              id="sync-cron"
              type="text"
              value={syncCron}
              onChange={(e) => {
                setSyncCron(e.target.value);
                markDirty();
              }}
              placeholder="30 5 * * *; 1 12 * * *; 1 15 * * *"
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="tz-input" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Múi giờ (TZ)</span>
              <HelpTip
                title="Múi giờ hệ thống"
                hint="Dùng để tính lịch cron và hiển thị ngày giờ trên bản tin (mặc định Asia/Ho_Chi_Minh)."
              />
            </label>
            <input
              id="tz-input"
              type="text"
              value={tz}
              onChange={(e) => {
                setTz(e.target.value);
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={includeNewOnly}
                onChange={(e) => {
                  setIncludeNewOnly(e.target.checked);
                  markDirty();
                }}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Chỉ lấy repo gắn nhãn NEW khi sync tự động</span>
            </label>
            <HelpTip
              title="Lọc nhanh nhãn NEW"
              hint="Bật để ưu tiên repo mới xuất hiện trên bảng xếp hạng. Tắt nếu muốn quét rộng cả các repo cũ có thay đổi."
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={checkTags}
                onChange={(e) => {
                  setCheckTags(e.target.checked);
                  markDirty();
                }}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Kiểm tra Git tags nếu repo không có GitHub Releases</span>
            </label>
            <HelpTip
              title="Theo dõi phiên bản qua Git tags"
              hint="Một số repo chỉ gắn tag mà không tạo trang Release. Bật tùy chọn này giúp phát hiện phiên bản mới nhưng tốn thêm 1 request GitHub API/repo."
            />
          </div>
        </div>

        {settings && (
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
              <span>Tăng hạn mức GitHub API (60 → 5,000 req/giờ)</span>
              <HelpTip
                title="GitHub Fine-grained PAT"
                hint="Không cần quyền ghi — chỉ cần chọn Public Repositories (read-only) để quét README, stars và release ổn định hơn."
              />
            </div>
            <SecretField
              id="github-token"
              label="GITHUB_TOKEN (Fine-grained PAT public read-only)"
              secret={settings.secrets.GITHUB_TOKEN}
              draftValue={githubTokenDraft}
              markedClear={clearGithubToken}
              onChangeDraft={(v) => {
                setGithubTokenDraft(v);
                markDirty();
              }}
              onToggleClear={() => {
                setClearGithubToken((c) => !c);
                markDirty();
              }}
            />
          </div>
        )}

        <DirectoryEndpointsManager
          endpoints={directoryEndpoints}
          onChange={(next) => {
            setDirectoryEndpoints(next);
            markDirty();
          }}
          disabled={saving}
        />

        <div className="flex flex-wrap gap-3 pt-1">
          <TestButtonWithResult
            target="goodailist"
            label="Test Kho Repo"
            busy={testingTarget === 'goodailist'}
            disabled={testingTarget !== null || saving}
            result={testResults.goodailist}
            onTest={handleTest}
          />
          <TestButtonWithResult
            target="github"
            label="Test GitHub API"
            busy={testingTarget === 'github'}
            disabled={testingTarget !== null || saving}
            result={testResults.github}
            onTest={handleTest}
          />
        </div>
      </CollapsibleSection>
      )}

      {/* Group 2: AI Engine & Strata */}
      {matchSection('ai engine strata analyzer chain model concurrency max tokens timeout vision factcheck tu kiem chung') && (
      <CollapsibleSection
        title="AI Engine & Strata"
        description={`Chuỗi: ${chain.join(' → ')} · Model: ${strataModel || 'chưa đặt'}`}
        icon={<Cpu size={16} strokeWidth={1.5} />}
        badge={sectionPill(strataModel || 'Chưa đặt', Boolean(strataModel))}
        open={isSectionOpen('ai', 'ai engine strata analyzer chain model concurrency max tokens timeout vision factcheck tu kiem chung')}
        onToggle={() => toggleSection('ai')}
      >

        <div className="space-y-2">
          <div className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
            <span>Thứ tự ưu tiên ANALYZER_CHAIN</span>
            <HelpTip
              title="Chuỗi dự phòng AI Engine"
              hint="Hệ thống thử lần lượt từ engine số 1. Nếu engine trước lỗi hoặc không phản hồi, tự chuyển sang engine kế tiếp."
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {ALL_ENGINES.map((eng) => {
              const active = chain.includes(eng);
              return (
                <button
                  key={eng}
                  type="button"
                  onClick={() => toggleChainEngine(eng)}
                  className={`radar-transition-surface h-8 rounded-[6px] border px-3 text-[12px] font-medium ${
                    active
                      ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {active ? `Bật: ${eng}` : `Tắt: ${eng}`}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {chain.map((eng, idx) => (
              <div
                key={eng}
                className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[12px]"
              >
                <span className="num-tabular text-[var(--text-muted)]">{idx + 1}.</span>
                <span className="font-medium text-[var(--text-primary)]">{eng}</span>
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => moveChainEngine(idx, -1)}
                  aria-label={`Đưa ${eng} lên trước`}
                  className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                >
                  <ArrowUp size={12} strokeWidth={1.5} />
                </button>
                <button
                  type="button"
                  disabled={idx === chain.length - 1}
                  onClick={() => moveChainEngine(idx, 1)}
                  aria-label={`Đưa ${eng} xuống sau`}
                  className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                >
                  <ArrowDown size={12} strokeWidth={1.5} />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="strata-url" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>STRATA_BASE_URL</span>
              <HelpTip
                title="Địa chỉ API Strata (OpenAI-compatible)"
                hint="Đường dẫn gốc kết thúc bằng /v1 (ví dụ http://10.170.112.115:8889/v1)."
              />
            </label>
            <input
              id="strata-url"
              type="url"
              value={strataUrl}
              onChange={(e) => {
                setStrataUrl(e.target.value);
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="strata-model" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>STRATA_MODEL</span>
              <HelpTip
                title="Tên model đang load trên Strata"
                hint="Bấm nút Quét model để lấy đúng ID model đang chạy trên server tránh lỗi 404 model."
              />
            </label>
            <div className="flex items-center gap-2">
              <input
                id="strata-model"
                type="text"
                value={strataModel}
                onChange={(e) => {
                  setStrataModel(e.target.value);
                  markDirty();
                }}
                className="num-tabular h-10 sm:h-8 min-w-0 flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
              />
              <button
                type="button"
                onClick={handleDiscoverStrataModels}
                disabled={discoveringModels}
                className="radar-transition-surface inline-flex h-10 sm:h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
              >
                {discoveringModels ? (
                  <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
                ) : (
                  <Search size={13} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                )}
                <span>{discoveringModels ? 'Đang quét…' : 'Quét model'}</span>
              </button>
            </div>

            {discoveredModels.length > 0 && (
              <select
                aria-label="Chọn model Strata đã quét"
                value={discoveredModels.includes(strataModel) ? strataModel : ''}
                onChange={(e) => {
                  if (e.target.value) {
                    setStrataModel(e.target.value);
                    markDirty();
                  }
                }}
                className="num-tabular h-9 sm:h-8 w-full rounded-[8px] border border-[var(--accent-border)] bg-[var(--bg-surface)] px-2.5 text-[13px] text-[var(--text-primary)]"
              >
                <option value="">-- Chọn từ {discoveredModels.length} model đã quét --</option>
                {discoveredModels.map((modelId) => (
                  <option key={modelId} value={modelId}>
                    {modelId}
                  </option>
                ))}
              </select>
            )}

            {modelsDiscoveryMeta && (
              <div
                className={`inline-flex flex-wrap items-center gap-1.5 rounded-[4px] border px-2 py-0.5 text-[11px] ${
                  modelsDiscoveryMeta.ok
                    ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                    : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
                }`}
              >
                {modelsDiscoveryMeta.ok ? (
                  <span>
                    Tìm thấy {discoveredModels.length} model ({modelsDiscoveryMeta.latencyMs} ms)
                  </span>
                ) : (
                  <span>
                    {modelsDiscoveryMeta.error || 'Quét model thất bại'} ({modelsDiscoveryMeta.latencyMs} ms)
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="strata-conc" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>STRATA_MAX_CONCURRENCY</span>
              <HelpTip
                title="Số request đồng thời tới Strata"
                hint="Đặt 1 nếu GPU chỉ có 1 slot xử lý tuần tự để tránh tranh VRAM và tăng tỷ lệ trúng KV cache."
              />
            </label>
            <input
              id="strata-conc"
              type="number"
              min={1}
              max={8}
              value={strataConcurrency}
              onChange={(e) => {
                setStrataConcurrency(Number(e.target.value));
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="strata-max-tokens" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Max tokens (Strata)</span>
              <HelpTip
                title="Giới hạn token đầu ra Strata"
                hint="Nếu model có chế độ suy luận (reasoning_content), đặt quá thấp sẽ làm bài bị rỗng hoặc cắt cụt JSON."
                steps={[
                  'Đặt 16384 cho model bình thường, hoặc 32768 nếu hay gặp lỗi hit max_tokens.',
                  'Nếu vẫn chậm timeout, tăng thêm Read timeout (ms) lên 240000.',
                ]}
              />
            </label>
            <input
              id="strata-max-tokens"
              type="number"
              min={1024}
              max={65536}
              step={1024}
              value={strataMaxTokens}
              onChange={(e) => {
                setStrataMaxTokens(Number(e.target.value));
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="strata-conn" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Connect timeout (ms)</span>
              <HelpTip
                title="Thời gian chờ mở kết nối"
                hint="Nếu Strata không phản hồi TCP trong thời gian này, hệ thống coi như offline để fallback nhanh (mặc định 3000 ms)."
              />
            </label>
            <input
              id="strata-conn"
              type="number"
              min={500}
              max={30000}
              value={strataConnectMs}
              onChange={(e) => {
                setStrataConnectMs(Number(e.target.value));
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="strata-read" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Read timeout (ms)</span>
              <HelpTip
                title="Thời gian chờ sinh xong văn bản"
                hint="Các bài phân tích dài hoặc model suy luận cần 120000–240000 ms (2–4 phút)."
              />
            </label>
            <input
              id="strata-read"
              type="number"
              min={5000}
              max={600000}
              value={strataReadMs}
              onChange={(e) => {
                setStrataReadMs(Number(e.target.value));
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[12px]">
          <span className="text-[var(--text-muted)]">
            Context tối đa Strata: 110,000 token · khuyến nghị 16,384 đến 32,768 cho model suy luận.
          </span>
          <div className="flex items-center gap-1.5">
            {[8192, 16384, 32768].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setStrataMaxTokens(preset);
                  markDirty();
                }}
                className={`num-tabular radar-transition-surface h-7 rounded-[6px] border px-2 text-[11px] font-medium ${
                  strataMaxTokens === preset
                    ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-center gap-2 text-[13px] text-[var(--text-primary)]">
          <input
            type="checkbox"
            checked={strataVisionEnabled}
            onChange={(e) => {
              setStrataVisionEnabled(e.target.checked);
              markDirty();
            }}
            className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)]"
          />
          <span>Bật đọc ảnh minh họa bằng AI (STRATA_VISION_ENABLED)</span>
          <HelpTip
            title="Multimodal Vision"
            hint="Gửi kèm ảnh bài viết/Reddit để AI đọc biểu đồ, số liệu và ảnh chụp màn hình. Tắt đi nếu bạn chuyển sang model chỉ đọc văn bản hoặc muốn quét nhanh hơn."
          />
        </label>

        <div className="flex flex-wrap items-center gap-1.5">
          <label className="flex items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={enableAiFactcheck}
              onChange={(e) => {
                setEnableAiFactcheck(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 rounded border-[var(--border-strong)]"
            />
            <span>Bật lượt tự kiểm chứng AI (ENABLE_AI_FACTCHECK) cho bài Fit từ 75 trở lên</span>
          </label>
          <HelpTip
            title="Lượt AI tự phản biện số liệu"
            hint="Chạy thêm 1 vòng rà soát số liệu và claims cho các bài repo điểm cao (>=75). Giảm ảo giác nhưng tốn gần gấp đôi thời gian phân tích bài đó."
          />
        </div>

        <TestButtonWithResult
          target="strata"
          label="Test Strata"
          busy={testingTarget === 'strata'}
          disabled={testingTarget !== null || saving}
          result={testResults.strata}
          onTest={handleTest}
        />
      </CollapsibleSection>
      )}

      {/* Group 3: Agent Bridge */}
      {matchSection('agent bridge linux host mock http token hermes agy opencode') && (
      <CollapsibleSection
        title="Agent Bridge (Linux host)"
        description={`Chế độ ${bridgeMode} · ${bridgeUrl || 'chưa đặt URL'}`}
        icon={<Server size={16} strokeWidth={1.5} />}
        badge={sectionPill(bridgeMode, bridgeMode === 'http')}
        open={isSectionOpen('bridge', 'agent bridge linux host mock http token hermes agy opencode')}
        onToggle={() => toggleSection('bridge')}
      >

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="bridge-mode" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>BRIDGE_MODE</span>
              <HelpTip
                title="Chế độ cầu nối CLI"
                hint="Chọn mock khi chạy local dev trên Windows. Chọn http khi triển khai trên NAS/Linux có chạy dịch vụ radar-agent-bridge."
              />
            </label>
            <select
              id="bridge-mode"
              value={bridgeMode}
              onChange={(e) => {
                setBridgeMode(e.target.value === 'http' ? 'http' : 'mock');
                markDirty();
              }}
              className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            >
              <option value="mock">mock (Windows dev)</option>
              <option value="http">http (Linux systemd bridge)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="bridge-url" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>AGENT_BRIDGE_URL</span>
              <HelpTip
                title="URL của Agent Bridge"
                hint="Địa chỉ nội bộ dịch vụ cầu nối chạy CLI hermes / agy / opencode (mặc định cổng 8991)."
              />
            </label>
            <input
              id="bridge-url"
              type="url"
              value={bridgeUrl}
              onChange={(e) => {
                setBridgeUrl(e.target.value);
                markDirty();
              }}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>
        </div>

        {settings && (
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
              <span>Bearer token xác thực giữa API và Bridge</span>
              <HelpTip
                title="AGENT_BRIDGE_TOKEN"
                hint="Phải khớp chính xác với biến môi trường của service radar-agent-bridge trên Linux host."
              />
            </div>
            <SecretField
              id="bridge-token"
              label="AGENT_BRIDGE_TOKEN"
              secret={settings.secrets.AGENT_BRIDGE_TOKEN}
              draftValue={bridgeTokenDraft}
              markedClear={clearBridgeToken}
              onChangeDraft={(v) => {
                setBridgeTokenDraft(v);
                markDirty();
              }}
              onToggleClear={() => {
                setClearBridgeToken((c) => !c);
                markDirty();
              }}
            />
          </div>
        )}

        <TestButtonWithResult
          target="bridge"
          label="Test Agent Bridge"
          busy={testingTarget === 'bridge'}
          disabled={testingTarget !== null || saving}
          result={testResults.bridge}
          onTest={handleTest}
        />
      </CollapsibleSection>
      )}

      {/* Group 4: Notifications & Auth */}
      {matchSection('thong bao vercel telegram xac thuc auth dang nhap tong ket tuan weekly infographic bien tap ai webhook widget thoi tiet vang bac usd ticker tin nong donate qr shoutout gop y chong flood') && (
      <CollapsibleSection
        title="Thông báo, Vercel, Telegram & Xác thực"
        description={`Vercel: ${vercelAutoPublish ? 'tự động' : 'thủ công'} · Telegram: ${telegramBroadcastEnabled ? 'bật' : 'tắt'} · Auth: ${settings?.values.AUTH_MODE ?? 'none'}`}
        icon={<Bell size={16} strokeWidth={1.5} />}
        badge={sectionPill(
          telegramBroadcastEnabled || vercelAutoPublish ? 'Đang bật' : 'Tắt',
          telegramBroadcastEnabled || vercelAutoPublish,
        )}
        open={isSectionOpen('notify', 'thong bao vercel telegram xac thuc auth dang nhap tong ket tuan weekly infographic bien tap ai webhook widget thoi tiet vang bac usd ticker tin nong donate qr shoutout gop y chong flood')}
        onToggle={() => toggleSection('notify')}
      >

        <div className="flex flex-wrap items-center gap-1.5">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={enableNotify}
              onChange={(e) => {
                setEnableNotify(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Bật gửi tóm tắt sáng qua Webhook / Hermes (ENABLE_HERMES_NOTIFY)</span>
          </label>
          <HelpTip
            title="Thông báo qua Webhook"
            hint="Gửi payload JSON tóm tắt sau mỗi lượt sync hoàn tất tới Discord / n8n / Hermes webhook."
          />
        </div>

        {settings && (
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
              <span>Endpoint nhận POST JSON</span>
              <HelpTip
                title="WEBHOOK_URL"
                hint="Dán URL webhook đích (lưu dạng secret, được ẩn ký tự sau khi lưu)."
              />
            </div>
            <SecretField
              id="webhook-url"
              label="WEBHOOK_URL"
              secret={settings.secrets.WEBHOOK_URL}
              draftValue={webhookUrlDraft}
              markedClear={clearWebhookUrl}
              onChangeDraft={(v) => {
                setWebhookUrlDraft(v);
                markDirty();
              }}
              onToggleClear={() => {
                setClearWebhookUrl((c) => !c);
                markDirty();
              }}
            />
          </div>
        )}

        <TestButtonWithResult
          target="webhook"
          label="Gửi thử Webhook"
          busy={testingTarget === 'webhook'}
          disabled={testingTarget !== null || saving}
          result={testResults.webhook}
          onTest={handleTest}
        />

        <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
          <div className="flex items-center gap-2">
            <Globe size={16} strokeWidth={1.5} className="text-[var(--accent-text)]" />
            <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
              Xuất bản Vercel (T-Radar Public)
            </h3>
          </div>

          <div className="space-y-1">
            <label htmlFor="vercel-publish-url" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>VERCEL_PUBLISH_URL (endpoint POST /api/publish trên Vercel)</span>
              <HelpTip
                title="Kết nối xuất bản lên Vercel"
                hint="Đường dẫn nhận snapshot Tin tức & Repo từ NAS để hiển thị công khai trên Vercel."
                steps={[
                  'Trên Vercel Dashboard, tạo Blob Store và thêm biến môi trường PUBLISH_TOKEN.',
                  'Điền URL dạng https://<ten-app>.vercel.app/api/publish vào ô này.',
                  'Dán đúng giá trị PUBLISH_TOKEN vào ô VERCEL_PUBLISH_TOKEN bên dưới rồi bấm Lưu.',
                ]}
              />
            </label>
            <input
              id="vercel-publish-url"
              type="url"
              value={vercelPublishUrl}
              onChange={(e) => {
                setVercelPublishUrl(e.target.value);
                markDirty();
              }}
              placeholder="https://bao-sang-radar.vercel.app/api/publish"
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] placeholder:text-[var(--text-muted)]"
            />
          </div>

          {settings && (
            <SecretField
              id="vercel-publish-token"
              label="VERCEL_PUBLISH_TOKEN (khớp PUBLISH_TOKEN trên Vercel)"
              secret={settings.secrets.VERCEL_PUBLISH_TOKEN}
              draftValue={vercelTokenDraft}
              markedClear={clearVercelToken}
              onChangeDraft={(v) => {
                setVercelTokenDraft(v);
                markDirty();
              }}
              onToggleClear={() => {
                setClearVercelToken((c) => !c);
                markDirty();
              }}
            />
          )}

          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={vercelAutoPublish}
              onChange={(e) => {
                setVercelAutoPublish(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Tự động xuất bản lên Vercel sau mỗi lượt cron (05:30, 12:01, 15:01)</span>
          </label>
        </div>

        <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
          <div className="flex items-center gap-2">
            <Send size={16} strokeWidth={1.5} className="text-[var(--accent-text)]" />
            <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
              Telegram (Broadcast &amp; Nạp link)
            </h3>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={telegramBroadcastEnabled}
              onChange={(e) => {
                setTelegramBroadcastEnabled(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Tự động gửi bản tin &quot;Sáng nay 5 phút&quot; mỗi sáng sau khi xuất bản Vercel</span>
          </label>

          <p className="text-[12px] text-[var(--text-muted)]">
            Mỗi sáng tự gửi 1 lần khi xuất bản Vercel đầu tiên trong ngày (chống lặp giữa các lượt trưa/chiều).
          </p>

          {settings && (
            <div className="space-y-1">
              <SecretField
                id="telegram-bot-token"
                label="TELEGRAM_BOT_TOKEN (tạo qua @BotFather)"
                secret={settings.secrets.TELEGRAM_BOT_TOKEN}
                draftValue={telegramTokenDraft}
                markedClear={clearTelegramToken}
                onChangeDraft={(v) => {
                  setTelegramTokenDraft(v);
                  markDirty();
                }}
                onToggleClear={() => {
                  setClearTelegramToken((c) => !c);
                  markDirty();
                }}
              />
              <p className="text-[11px] text-[var(--text-muted)]">
                Mở @BotFather trên Telegram → /newbot để lấy token và thêm bot làm quản trị viên kênh.
              </p>
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="telegram-channel-id" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>TELEGRAM_CHANNEL_ID (@ten_kenh hoặc -100xxxxxxxxxx)</span>
              <HelpTip
                title="ID kênh Telegram nhận bản tin"
                hint="Kênh công khai dùng @ten_kenh. Kênh riêng tư dùng ID số bắt đầu bằng -100 (lấy bằng cách forward 1 tin sang @userinfobot)."
              />
            </label>
            <input
              id="telegram-channel-id"
              type="text"
              value={telegramChannelId}
              onChange={(e) => {
                setTelegramChannelId(e.target.value);
                markDirty();
              }}
              placeholder="@ten_kenh hoặc -100xxxxxxxxxx"
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <TestButtonWithResult
            target="telegram"
            label="Gửi thử Telegram"
            busy={testingTarget === 'telegram'}
            disabled={testingTarget !== null || saving}
            result={testResults.telegram}
            onTest={handleTest}
          />

          <div className="space-y-3 border-t border-[var(--border-hairline)] pt-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={telegramIngestEnabled}
                onChange={(e) => {
                  setTelegramIngestEnabled(e.target.checked);
                  markDirty();
                }}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>
                Nhận link FB / X / Reddit / YouTube qua tin nhắn riêng (long polling, bắt buộc điền Allowed User ID)
              </span>
            </label>

            <div className="space-y-1">
              <label htmlFor="telegram-allowed-users" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
                <span>TELEGRAM_ALLOWED_USER_ID (whitelist ID số Telegram)</span>
                <HelpTip
                  title="Danh sách tài khoản được phép nạp link"
                  hint="Chỉ những User ID Telegram liệt kê tại đây mới gửi link cho bot xử lý. Ngăn người lạ lạm dụng quota Strata."
                />
              </label>
              <input
                id="telegram-allowed-users"
                type="text"
                value={telegramAllowedUserId}
                onChange={(e) => {
                  setTelegramAllowedUserId(e.target.value);
                  markDirty();
                }}
                placeholder="123456789"
                className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              <p className="text-[11px] text-[var(--text-muted)]">
                Lấy ID số qua @userinfobot, cách nhau dấu phẩy nếu có nhiều ID. Bot sẽ từ chối khởi động nếu để trống.
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck size={15} strokeWidth={1.5} className="text-[var(--accent-text)]" />
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                Xác thực &amp; Đăng nhập NAS (áp dụng ngay)
              </span>
              <HelpTip
                title="Bật đăng nhập bảo vệ NAS"
                hint="Khuyên bật basic hoặc passcode khi truy cập ngoài LAN (Tailscale / Cloudflare Tunnel / Reverse Proxy). Áp dụng ngay sau khi Lưu."
                steps={[
                  'Chọn chế độ xác thực (basic = tài khoản + mật khẩu; passcode = chỉ 1 mã truy cập).',
                  'Đặt mật khẩu/mã truy cập tối thiểu 6 ký tự vào ô AUTH_PASS.',
                  'Bấm Lưu cài đặt — phiên đăng nhập dùng cookie HttpOnly an toàn & tự khóa 10 phút nếu sai quá 5 lần.',
                ]}
              />
            </div>
            <span className="num-tabular text-[11px] text-[var(--text-muted)]">
              Hiện tại: {authMode}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="auth-mode" className="text-[12px] font-medium text-[var(--text-secondary)]">
                Chế độ xác thực (AUTH_MODE)
              </label>
              <select
                id="auth-mode"
                value={authMode}
                onChange={(e) => {
                  setAuthMode(e.target.value as 'none' | 'basic' | 'passcode');
                  markDirty();
                }}
                className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
              >
                <option value="none">none (không yêu cầu đăng nhập — chỉ dùng LAN/dev)</option>
                <option value="basic">basic (tài khoản + mật khẩu)</option>
                <option value="passcode">passcode (1 mã truy cập duy nhất)</option>
              </select>
            </div>
            {authMode === 'basic' && (
              <div className="space-y-1">
                <label htmlFor="auth-user" className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Tài khoản (AUTH_USER)
                </label>
                <input
                  id="auth-user"
                  type="text"
                  value={authUser}
                  onChange={(e) => {
                    setAuthUser(e.target.value);
                    markDirty();
                  }}
                  placeholder="admin"
                  className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                />
              </div>
            )}
          </div>

          {settings && (
            <SecretField
              id="auth-pass"
              label="AUTH_PASS (tối thiểu 6 ký tự khi bật đăng nhập)"
              secret={settings.secrets.AUTH_PASS}
              draftValue={authPassDraft}
              markedClear={clearAuthPass}
              onChangeDraft={(v) => {
                setAuthPassDraft(v);
                markDirty();
              }}
              onToggleClear={() => {
                setClearAuthPass((c) => !c);
                markDirty();
              }}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={weeklyTelegramEnabled}
              onChange={(e) => {
                setWeeklyTelegramEnabled(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Bật tổng kết tuần qua Telegram (WEEKLY_TELEGRAM_ENABLED)</span>
            <HelpTip
              title="Tổng kết Tuần (Weekly Digest)"
              hint="Tổng hợp top tin Quốc tế, Việt Nam, top repo tăng sao 7 ngày và các tag nổi bật. Có thể gõ /tuan trên Telegram hoặc tải file .md ngay bên cạnh."
            />
          </label>
          <a
            href="/api/digest/weekly?days=7&format=md"
            target="_blank"
            rel="noopener noreferrer"
            className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[12px] font-medium text-[var(--accent-text)] hover:border-[var(--accent-border)]"
          >
            <Download size={13} strokeWidth={1.5} />
            <span>Tải Tổng kết 7 ngày (.md)</span>
          </a>
        </div>

        <div className="space-y-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles size={15} strokeWidth={1.5} className="text-[var(--accent-text)]" />
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                Tự chạy Biên tập AI — Infographic Tuần
              </span>
              <HelpTip
                title="Biên tập AI theo lịch"
                hint="Tới giờ hẹn, máy chủ sẽ tổng hợp số liệu thật 7 ngày, gọi Strata local viết lại tiêu đề/đoạn dẫn/lời bình tạp chí cho 3 mục Repo, Quốc Tế và Việt Nam, lưu cache 7 ngày (và tùy chọn đẩy lên Vercel)."
              />
            </div>
            {onOpenOps ? (
              <button
                type="button"
                onClick={() => onOpenOps('weekly')}
                className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[12px] font-medium text-[var(--accent-text)] hover:border-[var(--accent-border)] hover:bg-[var(--bg-hover)]"
              >
                <Sparkles size={13} strokeWidth={1.5} />
                <span>Mở trong Tác vụ</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleRunWeeklyAiNow()}
                disabled={runningWeeklyAi || saving}
                className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[12px] font-medium text-[var(--accent-text)] hover:border-[var(--accent-border)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
              >
                {runningWeeklyAi ? (
                  <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
                ) : (
                  <Sparkles size={13} strokeWidth={1.5} />
                )}
                <span>{runningWeeklyAi ? 'Đang biên tập…' : 'Chạy Biên tập AI ngay'}</span>
              </button>
            )}
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={weeklyAiAutoEnabled}
              onChange={(e) => {
                setWeeklyAiAutoEnabled(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Tự chạy Biên tập AI theo lịch (WEEKLY_AI_AUTO_ENABLED)</span>
          </label>

          <div className="space-y-1.5">
            <label htmlFor="weekly-ai-cron" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>WEEKLY_AI_CRON (múi giờ {tz})</span>
              <HelpTip
                title="Lịch chạy Biên tập AI Infographic Tuần"
                hint="Dùng cú pháp cron 5 trường. Bấm nhanh các nút gợi ý bên dưới (Chủ nhật 07:00, Thứ 2 06:30, hoặc mỗi ngày 06:00)."
              />
            </label>
            <input
              id="weekly-ai-cron"
              type="text"
              value={weeklyAiCron}
              onChange={(e) => {
                setWeeklyAiCron(e.target.value);
                markDirty();
              }}
              placeholder="0 7 * * 0"
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[16px] sm:text-[13px]"
            />
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {[
                { label: 'Chủ nhật 07:00', value: '0 7 * * 0' },
                { label: 'Thứ 2 06:30', value: '30 6 * * 1' },
                { label: 'Mỗi ngày 06:00', value: '0 6 * * *' },
              ].map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => {
                    setWeeklyAiCron(preset.value);
                    markDirty();
                  }}
                  className={`radar-transition-surface num-tabular rounded-[6px] border px-2 py-0.5 text-[11px] font-medium ${
                    weeklyAiCron.trim() === preset.value
                      ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={weeklyAiAutoPublish}
              onChange={(e) => {
                setWeeklyAiAutoPublish(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Tự đẩy bản Infographic lên Vercel sau khi biên tập (WEEKLY_AI_AUTO_PUBLISH)</span>
          </label>

          {weeklyAiFeedback && (
            <div
              role="status"
              className={`rounded-[6px] border px-2.5 py-1.5 text-[12px] ${
                weeklyAiFeedback.ok
                  ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                  : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
              }`}
            >
              {weeklyAiFeedback.text}
            </div>
          )}
        </div>

        <div className="space-y-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                Giao diện công khai, Widgets &amp; Chống spam Shoutout
              </span>
              <HelpTip
                title="Đồng bộ công tắc giao diện"
                hint="Áp dụng ngay trên NAS và tự động đồng bộ tức thì lên Vercel (cả giao diện lẫn chặn/giới hạn Telegram Shoutout) mỗi khi bấm Lưu — không cần chỉnh biến môi trường trên Vercel."
              />
            </div>
            <span className="text-[11px] text-[var(--text-muted)]">NAS &amp; Vercel đồng bộ tức thì</span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={widgetUtilityEnabled}
                onChange={(e) => {
                  setWidgetUtilityEnabled(e.target.checked);
                  markDirty();
                }}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Thanh Thời tiết &amp; Vàng/Bạc/USD</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={widgetTickerEnabled}
                onChange={(e) => {
                  setWidgetTickerEnabled(e.target.checked);
                  markDirty();
                }}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Thanh Tin nóng xuyên suốt (Top)</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={footerDonateEnabled}
                onChange={(e) => {
                  setFooterDonateEnabled(e.target.checked);
                  markDirty();
                }}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Khối Donate QR Vietcombank</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={footerShoutoutEnabled}
                onChange={(e) => {
                  setFooterShoutoutEnabled(e.target.checked);
                  markDirty();
                }}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Ô Shoutout góp ý nhanh (200 chữ)</span>
            </label>
          </div>

          <div className="space-y-2 border-t border-[var(--border-hairline)] pt-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={shoutoutTelegramEnabled}
                  onChange={(e) => {
                    setShoutoutTelegramEnabled(e.target.checked);
                    markDirty();
                  }}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                <span>Chuyển tiếp Shoutout về Telegram riêng (SHOUTOUT_TELEGRAM_ENABLED)</span>
              </label>
              <HelpTip
                title="Bảo vệ chống flood Telegram"
                hint="Chỉ gửi riêng tới ID admin trong TELEGRAM_ALLOWED_USER_ID (tuyệt đối không gửi ra kênh công khai). Tự chặn trùng 30 phút, tối đa 3 góp ý/15 phút/IP, tối đa 1 link, nghỉ 20s giữa 2 tin và cắt theo trần/giờ."
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="shoutout-tg-max" className="text-[12px] text-[var(--text-secondary)]">
                Trần thông báo Shoutout Telegram/giờ (1–30):
              </label>
              <input
                id="shoutout-tg-max"
                type="number"
                min={1}
                max={30}
                value={shoutoutTelegramMaxPerHour}
                onChange={(e) => {
                  setShoutoutTelegramMaxPerHour(Number(e.target.value));
                  markDirty();
                }}
                className="num-tabular h-8 w-20 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-center text-[13px] text-[var(--text-primary)]"
              />
            </div>
          </div>
        </div>
      </CollapsibleSection>
      )}

      {/* Group 5: AI News Pipeline & Sources */}
      {matchSection('tin tuc ai nguon rss youtube reddit nguong ttl kho tho horizon markdown profile') && (
      <CollapsibleSection
        title="Tin tức AI & Nguồn tin"
        description={`Lịch: ${newsCron} · ${newsMaxClusters} cụm/lượt · ${videoMaxPerRun} video/lượt`}
        icon={<Newspaper size={16} strokeWidth={1.5} />}
        badge={sectionPill(newsEnabled ? 'Đang bật' : 'Đã tắt', newsEnabled)}
        open={isSectionOpen('news', 'tin tuc ai nguon rss youtube reddit nguong ttl kho tho horizon markdown profile')}
        onToggle={() => toggleSection('news')}
      >
        <NewsSourcesSettings
          embedded
          newsEnabled={newsEnabled}
        newsCron={newsCron}
        newsMaxClusters={newsMaxClusters}
        videoMaxPerRun={videoMaxPerRun}
        newsMaxItemAgeHours={newsMaxItemAgeHours}
        newsPublishScoreIntl={newsPublishScoreIntl}
        newsPublishScoreVn={newsPublishScoreVn}
        newsPublishScoreReddit={newsPublishScoreReddit}
        newsTtlDays={newsTtlDays}
        newsRawPruneDays={newsRawPruneDays}
        onChangeNewsPublishScoreIntl={(v) => {
          setNewsPublishScoreIntl(v);
          markDirty();
        }}
        onChangeNewsPublishScoreVn={(v) => {
          setNewsPublishScoreVn(v);
          markDirty();
        }}
        onChangeNewsPublishScoreReddit={(v) => {
          setNewsPublishScoreReddit(v);
          markDirty();
        }}
        onChangeNewsTtlDays={(v) => {
          setNewsTtlDays(v);
          markDirty();
        }}
        onChangeNewsRawPruneDays={(v) => {
          setNewsRawPruneDays(v);
          markDirty();
        }}
        onChangeNewsEnabled={(v) => {
          setNewsEnabled(v);
          markDirty();
        }}
        onChangeNewsCron={(v) => {
          setNewsCron(v);
          markDirty();
        }}
        onChangeNewsMaxClusters={(v) => {
          setNewsMaxClusters(v);
          markDirty();
        }}
        onChangeVideoMaxPerRun={(v) => {
          setVideoMaxPerRun(v);
          markDirty();
        }}
        onChangeNewsMaxItemAgeHours={(v) => {
          setNewsMaxItemAgeHours(v);
          markDirty();
        }}
        readerProfile={readerProfile}
        onChangeReaderProfile={(v) => {
          setReaderProfile(v);
          markDirty();
        }}
        editorialRulesMd={editorialRulesMd}
        onChangeEditorialRulesMd={(v) => {
          setEditorialRulesMd(v);
          markDirty();
        }}
        rsshubBaseUrl={rsshubBaseUrl}
        onChangeRsshubBaseUrl={(v) => {
          setRsshubBaseUrl(v);
          markDirty();
        }}
        testingRsshub={testingTarget === 'rsshub'}
        disableRsshubTest={testingTarget !== null || saving}
        saving={saving}
        rsshubTestResult={testResults.rsshub}
        onTestRsshub={() => void handleTest('rsshub')}
        youtubeApiKeySlot={
          settings ? (
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                <span>Tùy chọn lấy bình luận &amp; metadata YouTube</span>
                <HelpTip
                  title="YOUTUBE_API_KEY"
                  hint="Tạo trên Google Cloud Console (bật YouTube Data API v3). Nếu để trống, hệ thống vẫn lấy được video qua Atom feed & transcript."
                />
              </div>
              <SecretField
                id="youtube-api-key"
                label="YOUTUBE_API_KEY (YouTube Data API v3 — tùy chọn lấy comments/video)"
                secret={settings.secrets.YOUTUBE_API_KEY}
                draftValue={youtubeApiKeyDraft}
                markedClear={clearYoutubeApiKey}
                onChangeDraft={(v) => {
                  setYoutubeApiKeyDraft(v);
                  markDirty();
                }}
                onToggleClear={() => {
                  setClearYoutubeApiKey((c) => !c);
                  markDirty();
                }}
              />
            </div>
          ) : null
        }
        />
      </CollapsibleSection>
      )}

      {/* Group 6: Obsidian (AISSUbuntu · Local REST API) */}
      {matchSection('obsidian vault rest api aissubuntu graph note') && (
      <CollapsibleSection
        title="Obsidian (AISSUbuntu · Local REST API)"
        description={obsidianApiUrl || 'Chưa cấu hình URL Local REST API'}
        icon={<BookOpen size={16} strokeWidth={1.5} />}
        badge={sectionPill(obsidianEnabled ? 'Đang bật' : 'Tắt', obsidianEnabled)}
        open={isSectionOpen('obsidian', 'obsidian vault rest api aissubuntu graph note')}
        onToggle={() => toggleSection('obsidian')}
        actions={
          <button
            type="button"
            onClick={handleSyncAllToObsidian}
            disabled={!obsidianEnabled || saving || syncingObsidian}
            className="radar-transition-surface inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {syncingObsidian ? (
              <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
            ) : (
              <RefreshCw size={12} strokeWidth={1.5} className="text-[var(--accent-text)]" />
            )}
            <span>{syncingObsidian ? 'Đang đồng bộ…' : 'Đồng bộ ngay'}</span>
          </button>
        }
      >

        <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
          <input
            type="checkbox"
            checked={obsidianEnabled}
            onChange={(e) => {
              setObsidianEnabled(e.target.checked);
              markDirty();
            }}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          <span>Bật xuất ghi chú sang Obsidian Vault (OBSIDIAN_ENABLED)</span>
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="obsidian-api-url" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>OBSIDIAN_API_URL</span>
              <HelpTip
                title="Kết nối Obsidian Local REST API"
                hint="Lưu các bài đã duyệt thành ghi chú Markdown có [[wikilinks]] để tạo đồ thị tri thức trên AISSUbuntu."
                steps={[
                  'Cài plugin "Local REST API" trong Obsidian trên máy AISSUbuntu (10.170.112.115).',
                  'Bật HTTP server cổng 27123 (hoặc HTTPS 27124) và sao chép API Key.',
                  'Điền URL + API Key vào đây, bấm Lưu rồi bấm "Test Obsidian".',
                ]}
              />
            </label>
            <input
              id="obsidian-api-url"
              type="url"
              value={obsidianApiUrl}
              onChange={(e) => {
                setObsidianApiUrl(e.target.value);
                markDirty();
              }}
              placeholder="http://10.170.112.115:27123"
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="obsidian-vault-folder" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>OBSIDIAN_VAULT_FOLDER</span>
              <HelpTip
                title="Thư mục gốc trong Obsidian Vault"
                hint="Mọi ghi chú tin tức và repo xuất sang Obsidian sẽ nằm gọn trong thư mục con này (mặc định RepoRadar)."
              />
            </label>
            <input
              id="obsidian-vault-folder"
              type="text"
              value={obsidianVaultFolder}
              onChange={(e) => {
                setObsidianVaultFolder(e.target.value);
                markDirty();
              }}
              placeholder="RepoRadar"
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>
        </div>

        {settings && (
          <SecretField
            id="obsidian-api-key"
            label="OBSIDIAN_API_KEY (Bearer token từ plugin Local REST API)"
            secret={settings.secrets.OBSIDIAN_API_KEY}
            draftValue={obsidianApiKeyDraft}
            markedClear={clearObsidianApiKey}
            onChangeDraft={(v) => {
              setObsidianApiKeyDraft(v);
              markDirty();
            }}
            onToggleClear={() => {
              setClearObsidianApiKey((c) => !c);
              markDirty();
            }}
          />
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={obsidianAutoSync}
              onChange={(e) => {
                setObsidianAutoSync(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Tự động đồng bộ tin &amp; repo mới sang Obsidian sau mỗi lượt quét (OBSIDIAN_AUTO_SYNC)</span>
          </label>
          <HelpTip
            title="Đồng bộ tự động Obsidian"
            hint="Khi bật, mỗi lần hoàn tất quét tin hoặc repo mới hệ thống sẽ tự đẩy note Markdown sang máy chủ Obsidian."
          />
        </div>

        <TestButtonWithResult
          target="obsidian"
          label="Test Obsidian"
          busy={testingTarget === 'obsidian'}
          disabled={testingTarget !== null || saving}
          result={testResults.obsidian}
          onTest={handleTest}
        />

        {obsidianSyncResult && (
          <div
            role="status"
            className={`rounded-[8px] border px-3 py-2 text-[12px] ${
              obsidianSyncResult.ok && obsidianSyncResult.failed === 0
                ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                : obsidianSyncResult.ok
                  ? 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
                  : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
            }`}
          >
            {obsidianSyncResult.ok
              ? `Đã xuất ${obsidianSyncResult.exportedNews} tin và ${obsidianSyncResult.exportedRepos} repo sang Obsidian${
                  obsidianSyncResult.failed > 0 ? ` (${obsidianSyncResult.failed} lỗi${obsidianSyncResult.error ? `: ${obsidianSyncResult.error}` : ''})` : '.'
                }`
              : obsidianSyncResult.error || 'Đồng bộ Obsidian thất bại.'}
          </div>
        )}
      </CollapsibleSection>
      )}

      {/* Group 7: MCP Server API */}
      {matchSection('mcp server api agent token claude antigravity') && (
      <CollapsibleSection
        title="MCP Server API (AI Agents)"
        description="Cho phép Antigravity / Claude Code tra cứu thẳng tin tức, repo, tổng kết tuần & kịch bản video"
        icon={<KeyRound size={16} strokeWidth={1.5} />}
        badge={sectionPill(mcpEnabled ? 'Đang bật' : 'Đã tắt', mcpEnabled)}
        open={isSectionOpen('mcp', 'mcp server api agent token claude antigravity')}
        onToggle={() => toggleSection('mcp')}
      >
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={mcpEnabled}
              onChange={(e) => {
                setMcpEnabled(e.target.checked);
                markDirty();
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Bật endpoint MCP Server (MCP_ENABLED)</span>
          </label>
          <HelpTip
            title="Cách kết nối AI Agent vào T-Radar MCP"
            hint="Chuẩn JSON-RPC 2.0 Streamable HTTP gồm 6 tools chỉ đọc & sinh kịch bản."
            steps={[
              'Bật MCP_ENABLED và bấm "Tạo token" (hoặc tự nhập MCP_API_TOKEN) rồi bấm Lưu cài đặt.',
              'Bấm "Copy JSON cho Agent" để lấy cấu hình sẵn sàng.',
              'Dán vào mcp_config.json của Antigravity / Claude Code và thay <MCP_API_TOKEN> bằng token vừa lưu.',
            ]}
          />
        </div>

        <div className="space-y-1">
          <label className="text-[12px] font-medium text-[var(--text-secondary)]">
            MCP Endpoint URL
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              readOnly
              value={`${typeof window !== 'undefined' ? window.location.origin : ''}/api/mcp`}
              className="num-tabular h-9 min-w-[220px] flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 font-mono text-[12px] text-[var(--text-primary)]"
            />
            <button
              type="button"
              onClick={() => {
                const url = `${window.location.origin}/api/mcp`;
                const snippet = JSON.stringify(
                  {
                    mcpServers: {
                      reporadar: {
                        url,
                        headers: {
                          Authorization: `Bearer ${mcpApiTokenDraft.trim() || '<MCP_API_TOKEN>'}`,
                        },
                      },
                    },
                  },
                  null,
                  2,
                );
                void copyTextToClipboard(snippet).then((ok) => {
                  if (ok) {
                    setMcpCopyFailed(false);
                    setMcpCopied(true);
                    window.setTimeout(() => setMcpCopied(false), 2000);
                  } else {
                    setMcpCopied(false);
                    setMcpCopyFailed(true);
                    setMcpShowSnippet(true);
                  }
                });
              }}
              className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)]"
            >
              {mcpCopied ? <Check size={13} strokeWidth={1.75} className="text-[var(--sem-positive)]" /> : <Copy size={13} strokeWidth={1.5} />}
              <span>{mcpCopied ? 'Đã copy JSON!' : 'Copy JSON cho Agent'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMcpShowSnippet((prev) => !prev)}
              className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            >
              <span>{mcpShowSnippet ? 'Ẩn JSON' : 'Xem JSON'}</span>
            </button>
            <button
              type="button"
              disabled={mcpTesting}
              onClick={() => {
                setMcpTesting(true);
                setMcpTestResult(null);
                void fetch('/api/mcp', { credentials: 'same-origin' })
                  .then(async (res) => {
                    const data = (await res.json().catch(() => ({}))) as { tools?: Array<{ name: string }> };
                    setMcpTestResult(
                      res.ok
                        ? { ok: true, message: `Sẵn sàng (${data.tools?.length ?? 0} tools)` }
                        : { ok: false, message: `HTTP ${res.status}` },
                    );
                  })
                  .catch(() => setMcpTestResult({ ok: false, message: 'Lỗi kết nối /api/mcp' }))
                  .finally(() => setMcpTesting(false));
              }}
              className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              <PlugZap size={13} strokeWidth={1.5} className="text-[var(--accent-text)]" />
              <span>{mcpTesting ? 'Đang test…' : 'Test MCP'}</span>
            </button>
          </div>
          {mcpCopyFailed && (
            <p className="text-[12px] text-[var(--sem-warning)]">
              Trình duyệt trên HTTP LAN không cho phép tự copy — hãy bôi đen và copy thủ công khung JSON bên dưới.
            </p>
          )}
          {mcpShowSnippet && (
            <pre className="mt-2 select-all overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--text-primary)]">
              {JSON.stringify(
                {
                  mcpServers: {
                    reporadar: {
                      url: `${typeof window !== 'undefined' ? window.location.origin : ''}/api/mcp`,
                      headers: {
                        Authorization: `Bearer ${mcpApiTokenDraft.trim() || '<MCP_API_TOKEN>'}`,
                      },
                    },
                  },
                },
                null,
                2,
              )}
            </pre>
          )}
          {mcpTestResult && (
            <p className={`text-[12px] ${mcpTestResult.ok ? 'text-[var(--sem-positive)]' : 'text-[var(--sem-danger)]'}`}>
              {mcpTestResult.message}
            </p>
          )}
        </div>

        {settings && (
          <div className="space-y-2">
            <SecretField
              id="mcp-api-token"
              label="MCP_API_TOKEN (Bearer token riêng cho AI Agent)"
              secret={settings.secrets.MCP_API_TOKEN ?? { isSet: false, masked: null, source: 'none' }}
              draftValue={mcpApiTokenDraft}
              markedClear={clearMcpApiToken}
              onChangeDraft={(v) => {
                setMcpApiTokenDraft(v);
                markDirty();
              }}
              onToggleClear={() => {
                setClearMcpApiToken((c) => !c);
                markDirty();
              }}
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const bytes = new Uint8Array(18);
                  crypto.getRandomValues(bytes);
                  const tok = `rr_mcp_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
                  setMcpApiTokenDraft(tok);
                  setClearMcpApiToken(false);
                  markDirty();
                }}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--accent-text)] hover:border-[var(--accent-border)]"
              >
                <span>Tạo token ngẫu nhiên</span>
              </button>
              <HelpTip
                title="Bảo mật MCP_API_TOKEN"
                hint="Bắt buộc đặt token riêng khi mở T-Radar ngoài LAN. Trình client gửi qua header Authorization: Bearer <token>."
              />
            </div>
          </div>
        )}
      </CollapsibleSection>
      )}

      {qNorm &&
        !matchSection('nguon du lieu lich quet goodailist goodaistack endpoint cron tz max analyses backfill github token') &&
        !matchSection('ai engine strata analyzer chain model concurrency max tokens timeout vision factcheck tu kiem chung') &&
        !matchSection('agent bridge linux host mock http token hermes agy opencode') &&
        !matchSection('thong bao vercel telegram xac thuc auth dang nhap tong ket tuan weekly infographic bien tap ai webhook widget thoi tiet vang bac usd ticker tin nong donate qr shoutout gop y chong flood') &&
        !matchSection('tin tuc ai nguon rss youtube reddit nguong ttl kho tho horizon markdown profile') &&
        !matchSection('obsidian vault rest api aissubuntu graph note') &&
        !matchSection('mcp server api agent token claude antigravity') && (
          <div className="flex flex-col items-center gap-2 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-8 text-center text-[13px] text-[var(--text-muted)]">
            <p>Không tìm thấy mục cài đặt nào khớp “{settingsSearch.trim()}”.</p>
            <button
              type="button"
              onClick={() => setSettingsSearch('')}
              className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1 text-[12px] font-medium text-[var(--accent-text)] hover:border-[var(--accent-border)]"
            >
              Xóa từ khóa tìm kiếm
            </button>
          </div>
        )}

      {/* Sticky Bottom Save / Cancel Bar */}
      <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border-t border-[var(--border-strong)] bg-[var(--bg-card)] px-4 py-3 shadow-lg">
        <span className="text-[13px] font-medium text-[var(--text-secondary)]">
          {dirty ? 'Có thay đổi chưa lưu' : 'Mọi cài đặt đã lưu'}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!dirty || saving}
            onClick={() => {
              if (!window.confirm('Hủy mọi thay đổi chưa lưu trong cài đặt?')) {
                return;
              }
              if (settings) {
                hydrateFromResponse(settings);
                setFeedback(null);
              }
            }}
            className="radar-transition-surface inline-flex h-8 items-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={!dirty || saving}
            className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--btn-primary-bg)] px-3.5 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? (
              <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
            ) : (
              <Save size={14} strokeWidth={1.5} />
            )}
            <span>{saving ? 'Đang lưu…' : 'Lưu cài đặt'}</span>
          </button>
        </div>
      </div>
    </form>
  );
}
