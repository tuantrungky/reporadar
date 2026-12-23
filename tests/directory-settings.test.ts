import { describe, expect, it } from 'vitest';
import { normalizeTimezone, type AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import { queryDirectory, shouldUseLiveAnalysis, trackDirectoryRepo } from '../apps/api/src/directory.js';
import { seedDatabaseIfEmpty } from '../apps/api/src/seed.js';
import {
  formatCronScheduleTimes,
  getEffectiveConfig,
  getPublicSettings,
  maskSecretValue,
  parseCronExpressions,
  testSettingConnection,
  updateSettings,
  UpdateSettingsSchema,
} from '../apps/api/src/settings.js';

function makeBaseConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    webBindIp: '127.0.0.1',
    webPort: 8088,
    authMode: 'basic',
    authUser: 'admin',
    authPass: 'super-secret-pass-9999',
    tz: 'Asia/Ho_Chi_Minh',
    syncCron: '30 5 * * *; 1 12 * * *; 1 15 * * *',
    maxAnalysesPerRun: 10,
    databasePath: ':memory:',
    githubToken: 'ghp_secretTokenValue1234',
    goodailistMaxPages: 2,
    goodailistIncludeNewOnly: true,
    goodailistMinRepos: 10,
    checkTagsIfNoRelease: false,
    analyzerChain: ['strata', 'opencode', 'agy'],
    strataBaseUrl: 'http://127.0.0.1:8889/v1',
    strataModel: 'test-local-model',
    strataMaxConcurrency: 1,
    strataMaxTokens: 16384,
    strataConnectTimeoutMs: 3000,
    strataReadTimeoutMs: 240000,
    bridgeMode: 'mock',
    agentBridgeUrl: 'http://127.0.0.1:8991',
    agentBridgeToken: 'bridge-secret-abcd',
    enableHermesNotify: false,
    webhookUrl: 'https://hooks.example.com/services/secret/wxyz',
    vercelPublishUrl: '',
    vercelPublishToken: '',
    vercelAutoPublish: false,
    ...overrides,
  };
}

describe('Settings & Secret Masking', () => {
  it('masks secrets strictly and never returns raw tokens or passwords', () => {
    expect(maskSecretValue('')).toEqual({ isSet: false, masked: null });
    expect(maskSecretValue('abc')).toEqual({ isSet: true, masked: '••••' });
    expect(maskSecretValue('ghp_secretTokenValue1234')).toEqual({
      isSet: true,
      masked: '••••1234',
    });

    const db = openDatabase(':memory:');
    const base = makeBaseConfig();
    const pub = getPublicSettings(db, base);
    const serialized = JSON.stringify(pub);

    expect(serialized).not.toContain(base.githubToken);
    expect(serialized).not.toContain(base.agentBridgeToken);
    expect(serialized).not.toContain(base.webhookUrl);
    expect(serialized).not.toContain(base.authPass);

    expect(pub.secrets.GITHUB_TOKEN).toEqual({ isSet: true, masked: '••••1234', source: 'env' });
    expect(pub.secrets.AGENT_BRIDGE_TOKEN).toEqual({ isSet: true, masked: '••••abcd', source: 'env' });
    expect(pub.secrets.WEBHOOK_URL).toEqual({ isSet: true, masked: '••••wxyz', source: 'env' });
    expect(pub.secrets.AUTH_PASS).toEqual({ isSet: true, masked: '••••9999', source: 'env' });

    db.close();
  });

  it('overrides .env defaults via app_settings, preserves untouched secrets, and clears secrets cleanly', () => {
    const db = openDatabase(':memory:');
    const base = makeBaseConfig();

    const updated = updateSettings(db, base, {
      GOODAILIST_MAX_PAGES: 4,
      ANALYZER_CHAIN: ['opencode', 'strata'],
      GITHUB_TOKEN: { value: 'ghp_brandNewToken9876' },
    });

    expect(updated.values.GOODAILIST_MAX_PAGES).toBe(4);
    expect(updated.values.ANALYZER_CHAIN).toEqual(['opencode', 'strata']);
    expect(updated.sources.GOODAILIST_MAX_PAGES).toBe('db');
    expect(updated.secrets.GITHUB_TOKEN).toEqual({ isSet: true, masked: '••••9876', source: 'db' });
    // Untouched secret remains intact
    expect(updated.secrets.AGENT_BRIDGE_TOKEN).toEqual({ isSet: true, masked: '••••abcd', source: 'env' });

    const cleared = updateSettings(db, base, {
      GITHUB_TOKEN: { clear: true },
    });
    expect(cleared.secrets.GITHUB_TOKEN).toEqual({ isSet: false, masked: null, source: 'none' });
    expect(getEffectiveConfig(db, base).githubToken).toBe('');

    db.close();
  });

  it('parses multi-window SYNC_CRON expressions and validates MAX_ANALYSES_PER_RUN (1..30)', () => {
    expect(parseCronExpressions('30 5 * * *; 1 12 * * *; 1 15 * * *')).toEqual([
      '30 5 * * *',
      '1 12 * * *',
      '1 15 * * *',
    ]);
    expect(formatCronScheduleTimes('30 5 * * *; 1 12 * * *; 1 15 * * *')).toEqual([
      '05:30',
      '12:01',
      '15:01',
    ]);

    const bad = UpdateSettingsSchema.safeParse({ SYNC_CRON: 'not-a-cron' });
    expect(bad.success).toBe(false);

    const badMulti = UpdateSettingsSchema.safeParse({ SYNC_CRON: '30 5 * * *; invalid-cron' });
    expect(badMulti.success).toBe(false);

    const badLowMax = UpdateSettingsSchema.safeParse({ MAX_ANALYSES_PER_RUN: 0 });
    expect(badLowMax.success).toBe(false);

    const badHighMax = UpdateSettingsSchema.safeParse({ MAX_ANALYSES_PER_RUN: 31 });
    expect(badHighMax.success).toBe(false);

    const badLowTokens = UpdateSettingsSchema.safeParse({ STRATA_MAX_TOKENS: 512 });
    expect(badLowTokens.success).toBe(false);

    const badHighTokens = UpdateSettingsSchema.safeParse({ STRATA_MAX_TOKENS: 100000 });
    expect(badHighTokens.success).toBe(false);

    const good = UpdateSettingsSchema.safeParse({
      SYNC_CRON: '30 5 * * *; 1 12 * * *; 1 15 * * *',
      TZ: 'asia/ho_chi_minh',
      MAX_ANALYSES_PER_RUN: 12,
      STRATA_MAX_TOKENS: 32768,
    });
    expect(good.success).toBe(true);
    if (good.success) {
      expect(good.data.TZ).toBe('Asia/Ho_Chi_Minh');
    }
    expect(normalizeTimezone('asia/ho_chi_minh')).toBe('Asia/Ho_Chi_Minh');
    expect(normalizeTimezone('Invalid/Zone', 'Asia/Ho_Chi_Minh')).toBe('Asia/Ho_Chi_Minh');

    const db = openDatabase(':memory:');
    const base = makeBaseConfig();
    expect(getPublicSettings(db, base).values.STRATA_MAX_TOKENS).toBe(16384);
    expect(getPublicSettings(db, base).values.MAX_ANALYSES_PER_RUN).toBe(10);

    const updated = updateSettings(db, base, {
      STRATA_MAX_TOKENS: 32768,
      MAX_ANALYSES_PER_RUN: 15,
    });
    expect(updated.values.STRATA_MAX_TOKENS).toBe(32768);
    expect(updated.values.MAX_ANALYSES_PER_RUN).toBe(15);
    expect(getEffectiveConfig(db, base).strataMaxTokens).toBe(32768);
    expect(getEffectiveConfig(db, base).maxAnalysesPerRun).toBe(15);
    db.close();
  });

  it('scrubs secret substrings from connection test errors', async () => {
    const db = openDatabase(':memory:');
    const base = makeBaseConfig();
    const failingFetch: typeof fetch = async () => {
      throw new Error(`Failed calling ${base.webhookUrl}`);
    };

    const res = await testSettingConnection(db, base, 'webhook', failingFetch);
    expect(res.ok).toBe(false);
    expect(res.detail).not.toContain(base.webhookUrl);
    expect(res.detail).toContain('[REDACTED]');

    db.close();
  });
});

describe('GoodAIList Directory Cache & Radar Tracking', () => {
  it('enriches cached fixture rows with Radar state and tracks untracked repos idempotently', async () => {
    const db = openDatabase(':memory:');
    const base = makeBaseConfig({ bridgeMode: 'mock' });
    seedDatabaseIfEmpty(db);

    // Manually insert one matching repo into goodailist_cache alongside fixture rows
    const dirBefore = queryDirectory(db, {
      page: 1,
      limit: 50,
      search: '',
      artifact_type: '',
      layer: '',
      category: '',
      country: '',
      is_new: '',
      sort_by: 'rank',
      sort_order: 'asc',
      radar_state: 'all',
    });

    expect(dirBefore.total).toBeGreaterThanOrEqual(10);
    expect(dirBefore.source).toBe('fixture');
    const firstItem = dirBefore.items[0];
    expect(firstItem.in_radar).toBe(false);

    // Track once
    const track1 = await trackDirectoryRepo(db, base, firstItem.full_name, {
      analyze: false,
      userStatus: 'watchlist',
    });
    expect(track1.already_existed).toBe(false);

    // Track again (should not duplicate)
    const track2 = await trackDirectoryRepo(db, base, firstItem.full_name, {
      analyze: false,
    });
    expect(track2.already_existed).toBe(true);
    expect(track2.repo_id).toBe(track1.repo_id);

    const trackedOnly = queryDirectory(db, {
      page: 1,
      limit: 50,
      search: firstItem.full_name,
      artifact_type: '',
      layer: '',
      category: '',
      country: '',
      is_new: '',
      sort_by: 'rank',
      sort_order: 'asc',
      radar_state: 'tracked',
    });
    expect(trackedOnly.total).toBe(1);
    expect(trackedOnly.items[0].in_radar).toBe(true);
    expect(trackedOnly.items[0].user_status).toBe('watchlist');

    db.close();
  });

  it('decouples Strata from BRIDGE_MODE=mock so Strata runs live even in mock bridge mode', () => {
    const mockBridgeWithStrata = makeBaseConfig({
      bridgeMode: 'mock',
      analyzerChain: ['strata', 'opencode', 'agy'],
    });
    expect(shouldUseLiveAnalysis(mockBridgeWithStrata)).toBe(true);
    expect(shouldUseLiveAnalysis(mockBridgeWithStrata, 'strata')).toBe(true);
    expect(shouldUseLiveAnalysis(mockBridgeWithStrata, 'hermes')).toBe(false);

    const httpBridge = makeBaseConfig({
      bridgeMode: 'http',
      analyzerChain: ['opencode', 'agy'],
    });
    expect(shouldUseLiveAnalysis(httpBridge, 'hermes')).toBe(true);
  });
});
