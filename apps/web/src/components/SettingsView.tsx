import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Database,
  Download,
  Loader2,
  Newspaper,
  Save,
  Search,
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
  TestConnectionResult,
} from '../types';
import { CollapsibleSection } from './CollapsibleSection';
import {
  DEFAULT_DIRECTORY_ENDPOINTS,
  DirectoryEndpointsManager,
} from './DirectoryEndpointsManager';
import { HelpTip } from './HelpTip';
import { NewsSourcesSettings } from './NewsSourcesSettings';
import {
  SECTION_KEYS,
  SecretField,
  TestButtonWithResult,
  type SectionKey,
  type TestTarget,
} from './settings/SettingsPrimitives';
import { SettingsAiBridgeSections } from './settings/SettingsAiBridgeSections';
import { SettingsNotifySection } from './settings/SettingsNotifySection';
import { SettingsIntegrationsSections } from './settings/SettingsIntegrationsSections';

interface SettingsViewProps {
  onSettingsSaved: () => void;
  onOpenOps?: (section?: 'sync' | 'publish' | 'weekly') => void;
}

export function SettingsView({ onSettingsSaved, onOpenOps }: SettingsViewProps) {
  const [settings, setSettings] = useState<PublicSettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const [testingTarget, setTestingTarget] = useState<TestTarget | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<TestTarget, TestConnectionResult>>>({});

  // Collapsible section states (compact by default so Settings fits cleanly on 1 screen)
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
      <SettingsAiBridgeSections
        settings={settings}
        saving={saving}
        testingTarget={testingTarget}
        testResults={testResults}
        matchSection={matchSection}
        isSectionOpen={isSectionOpen}
        toggleSection={toggleSection}
        sectionPill={sectionPill}
        markDirty={markDirty}
        handleTest={handleTest}
        handleDiscoverStrataModels={handleDiscoverStrataModels}
        chain={chain}
        toggleChainEngine={toggleChainEngine}
        moveChainEngine={moveChainEngine}
        strataUrl={strataUrl}
        setStrataUrl={setStrataUrl}
        strataModel={strataModel}
        setStrataModel={setStrataModel}
        strataConcurrency={strataConcurrency}
        setStrataConcurrency={setStrataConcurrency}
        strataMaxTokens={strataMaxTokens}
        setStrataMaxTokens={setStrataMaxTokens}
        strataConnectMs={strataConnectMs}
        setStrataConnectMs={setStrataConnectMs}
        strataReadMs={strataReadMs}
        setStrataReadMs={setStrataReadMs}
        strataVisionEnabled={strataVisionEnabled}
        setStrataVisionEnabled={setStrataVisionEnabled}
        enableAiFactcheck={enableAiFactcheck}
        setEnableAiFactcheck={setEnableAiFactcheck}
        discoveringModels={discoveringModels}
        discoveredModels={discoveredModels}
        modelsDiscoveryMeta={modelsDiscoveryMeta}
        bridgeMode={bridgeMode}
        setBridgeMode={setBridgeMode}
        bridgeUrl={bridgeUrl}
        setBridgeUrl={setBridgeUrl}
        bridgeTokenDraft={bridgeTokenDraft}
        setBridgeTokenDraft={setBridgeTokenDraft}
        clearBridgeToken={clearBridgeToken}
        setClearBridgeToken={setClearBridgeToken}
      />

      <SettingsNotifySection
        settings={settings}
        saving={saving}
        testingTarget={testingTarget}
        testResults={testResults}
        matchSection={matchSection}
        isSectionOpen={isSectionOpen}
        toggleSection={toggleSection}
        sectionPill={sectionPill}
        markDirty={markDirty}
        handleTest={handleTest}
        handleRunWeeklyAiNow={handleRunWeeklyAiNow}
        onOpenOps={onOpenOps}
        tz={tz}
        enableNotify={enableNotify}
        setEnableNotify={setEnableNotify}
        webhookUrlDraft={webhookUrlDraft}
        setWebhookUrlDraft={setWebhookUrlDraft}
        clearWebhookUrl={clearWebhookUrl}
        setClearWebhookUrl={setClearWebhookUrl}
        vercelPublishUrl={vercelPublishUrl}
        setVercelPublishUrl={setVercelPublishUrl}
        vercelAutoPublish={vercelAutoPublish}
        setVercelAutoPublish={setVercelAutoPublish}
        vercelTokenDraft={vercelTokenDraft}
        setVercelTokenDraft={setVercelTokenDraft}
        clearVercelToken={clearVercelToken}
        setClearVercelToken={setClearVercelToken}
        telegramBroadcastEnabled={telegramBroadcastEnabled}
        setTelegramBroadcastEnabled={setTelegramBroadcastEnabled}
        telegramChannelId={telegramChannelId}
        setTelegramChannelId={setTelegramChannelId}
        telegramIngestEnabled={telegramIngestEnabled}
        setTelegramIngestEnabled={setTelegramIngestEnabled}
        telegramAllowedUserId={telegramAllowedUserId}
        setTelegramAllowedUserId={setTelegramAllowedUserId}
        telegramTokenDraft={telegramTokenDraft}
        setTelegramTokenDraft={setTelegramTokenDraft}
        clearTelegramToken={clearTelegramToken}
        setClearTelegramToken={setClearTelegramToken}
        weeklyTelegramEnabled={weeklyTelegramEnabled}
        setWeeklyTelegramEnabled={setWeeklyTelegramEnabled}
        weeklyAiAutoEnabled={weeklyAiAutoEnabled}
        setWeeklyAiAutoEnabled={setWeeklyAiAutoEnabled}
        weeklyAiCron={weeklyAiCron}
        setWeeklyAiCron={setWeeklyAiCron}
        weeklyAiAutoPublish={weeklyAiAutoPublish}
        setWeeklyAiAutoPublish={setWeeklyAiAutoPublish}
        runningWeeklyAi={runningWeeklyAi}
        weeklyAiFeedback={weeklyAiFeedback}
        authMode={authMode}
        setAuthMode={setAuthMode}
        authUser={authUser}
        setAuthUser={setAuthUser}
        authPassDraft={authPassDraft}
        setAuthPassDraft={setAuthPassDraft}
        clearAuthPass={clearAuthPass}
        setClearAuthPass={setClearAuthPass}
        widgetUtilityEnabled={widgetUtilityEnabled}
        setWidgetUtilityEnabled={setWidgetUtilityEnabled}
        widgetTickerEnabled={widgetTickerEnabled}
        setWidgetTickerEnabled={setWidgetTickerEnabled}
        footerDonateEnabled={footerDonateEnabled}
        setFooterDonateEnabled={setFooterDonateEnabled}
        footerShoutoutEnabled={footerShoutoutEnabled}
        setFooterShoutoutEnabled={setFooterShoutoutEnabled}
        shoutoutTelegramEnabled={shoutoutTelegramEnabled}
        setShoutoutTelegramEnabled={setShoutoutTelegramEnabled}
        shoutoutTelegramMaxPerHour={shoutoutTelegramMaxPerHour}
        setShoutoutTelegramMaxPerHour={setShoutoutTelegramMaxPerHour}
      />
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

      <SettingsIntegrationsSections
        settings={settings}
        saving={saving}
        testingTarget={testingTarget}
        testResults={testResults}
        matchSection={matchSection}
        isSectionOpen={isSectionOpen}
        toggleSection={toggleSection}
        sectionPill={sectionPill}
        markDirty={markDirty}
        handleTest={handleTest}
        handleSyncAllToObsidian={handleSyncAllToObsidian}
        obsidianEnabled={obsidianEnabled}
        setObsidianEnabled={setObsidianEnabled}
        obsidianApiUrl={obsidianApiUrl}
        setObsidianApiUrl={setObsidianApiUrl}
        obsidianVaultFolder={obsidianVaultFolder}
        setObsidianVaultFolder={setObsidianVaultFolder}
        obsidianAutoSync={obsidianAutoSync}
        setObsidianAutoSync={setObsidianAutoSync}
        obsidianApiKeyDraft={obsidianApiKeyDraft}
        setObsidianApiKeyDraft={setObsidianApiKeyDraft}
        clearObsidianApiKey={clearObsidianApiKey}
        setClearObsidianApiKey={setClearObsidianApiKey}
        syncingObsidian={syncingObsidian}
        obsidianSyncResult={obsidianSyncResult}
        mcpEnabled={mcpEnabled}
        setMcpEnabled={setMcpEnabled}
        mcpApiTokenDraft={mcpApiTokenDraft}
        setMcpApiTokenDraft={setMcpApiTokenDraft}
        clearMcpApiToken={clearMcpApiToken}
        setClearMcpApiToken={setClearMcpApiToken}
        mcpTestResult={mcpTestResult}
        setMcpTestResult={setMcpTestResult}
        mcpTesting={mcpTesting}
        setMcpTesting={setMcpTesting}
        mcpCopied={mcpCopied}
        setMcpCopied={setMcpCopied}
        mcpCopyFailed={mcpCopyFailed}
        setMcpCopyFailed={setMcpCopyFailed}
        mcpShowSnippet={mcpShowSnippet}
        setMcpShowSnippet={setMcpShowSnippet}
      />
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
