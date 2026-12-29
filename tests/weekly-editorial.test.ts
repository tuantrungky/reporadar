import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import { startWeeklyInfographicScheduler } from '../apps/api/src/scheduler.js';
import {
  getEffectiveConfig,
  getPublicSettings,
  updateSettings,
  UpdateSettingsSchema,
} from '../apps/api/src/settings.js';
import { buildWeeklyDigest } from '../worker/publish/weekly.js';
import {
  buildDeterministicWeeklyInfographic,
  inferEditorialMotif,
  WeeklyInfographicSnapshotSchema,
} from '../worker/publish/weekly-editorial.js';

describe('weekly digest & editorial infographic', () => {
  it('infers thematic editorial motifs cleanly', () => {
    expect(inferEditorialMotif('Bản tin bảo mật và mật mã hậu lượng tử')).toBe('security');
    expect(inferEditorialMotif('VNPT ra mắt AI Laptop', 'Hardware')).toBe('hardware');
    expect(inferEditorialMotif('Hướng dẫn dựng clip trên DaVinci Resolve', 'Video')).toBe('video');
    expect(inferEditorialMotif('MCP server index symbol graph')).toBe('mcp');
    expect(inferEditorialMotif('Claude Opus 5.6 benchmark', 'Model')).toBe('model');
    expect(inferEditorialMotif('Chính sách bán dẫn châu Âu')).toBe('policy');
    expect(inferEditorialMotif('awesome utility tool')).toBe('repo');
  });

  it('handles DB without news_clusters gracefully', () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE repos (
        id TEXT PRIMARY KEY,
        full_name TEXT,
        github_url TEXT,
        description TEXT,
        artifact_type TEXT,
        layer TEXT,
        category TEXT,
        stars INTEGER,
        stars_1d INTEGER,
        stars_7d INTEGER,
        forks INTEGER,
        user_status TEXT,
        latest_release_tag TEXT,
        last_seen_at TEXT
      );
      INSERT INTO repos VALUES (
        'r1', 'stablyai/orca', 'https://github.com/stablyai/orca', 'Agent fleet IDE',
        'Product candidate', 'Infra', 'Orchestration', 219891, 2890, 19198, 13360,
        'watchlist', 'v1.4.326', '${new Date().toISOString()}'
      );
    `);

    const digest = buildWeeklyDigest(db, { days: 7 });
    expect(digest.top_repos).toHaveLength(1);
    expect(digest.watchlist_repos).toHaveLength(1);
    expect(digest.top_repos[0]?.preview_image_url).toBe('https://opengraph.githubassets.com/1/stablyai/orca');
    expect(digest.top_intl_news).toEqual([]);
    expect(digest.top_vn_news).toEqual([]);
    expect(digest.top_interest_news).toEqual([]);

    const snap = buildDeterministicWeeklyInfographic(digest);
    expect(WeeklyInfographicSnapshotSchema.safeParse(snap).success).toBe(true);
    expect(snap.generated_by).toBe('deterministic');
    expect(snap.editions.repo.items[0]?.metrics.stars_7d).toBe(19198);
    expect(snap.editions.interests.watchlist_repos).toHaveLength(1);
    db.close();
  });

  it('exposes real hero_image_url and separates interest news from intl/vn', () => {
    const db = new Database(':memory:');
    const nowIso = new Date().toISOString();
    db.exec(`
      CREATE TABLE news_clusters (
        id TEXT PRIMARY KEY,
        region TEXT,
        is_interest INTEGER,
        headline_vi TEXT,
        summary_vi TEXT,
        takeaway_vi TEXT,
        category TEXT,
        trust_level TEXT,
        importance_score INTEGER,
        source_links_json TEXT,
        tags_json TEXT,
        hero_image_url TEXT,
        primary_media_type TEXT,
        key_points_json TEXT,
        status TEXT,
        updated_at TEXT
      );
      CREATE TABLE repos (
        id TEXT PRIMARY KEY,
        full_name TEXT,
        github_url TEXT,
        description TEXT,
        artifact_type TEXT,
        layer TEXT,
        category TEXT,
        stars INTEGER,
        stars_1d INTEGER,
        stars_7d INTEGER,
        forks INTEGER,
        user_status TEXT,
        latest_release_tag TEXT,
        last_seen_at TEXT
      );
      INSERT INTO news_clusters VALUES (
        'n1', 'intl', 0, 'Claude Opus 5.6 ra mắt', 'Mô hình mới.', 'Nên thử ngay.',
        'Model', 'official', 85,
        '[{"url":"https://anthropic.example/post","source_name":"Anthropic"}]',
        '["claude"]', 'https://images.example/claude.jpg', 'article',
        '["Context 1M token"]', 'published', '${nowIso}'
      );
      INSERT INTO news_clusters VALUES (
        'n2', 'vn', 0, 'VNPT ra mắt AI Laptop', 'Xử lý offline.', 'Phù hợp đi công tác.',
        'AI', 'multi_source', 78,
        '[{"url":"https://vn.example/laptop","source_name":"VnExpress"}]',
        '["vnpt"]', NULL, 'article', '[]', 'published', '${nowIso}'
      );
      INSERT INTO news_clusters VALUES (
        'n3', 'intl', 1, 'OpenMontage video agent', 'Dựng video bằng agent.', 'Đáng lưu.',
        'Video', 'rumor', 65,
        '[{"url":"https://github.com/OpenMontageInc/OpenMontage","source_name":"GitHub"}]',
        '["video"]', 'https://images.example/om.jpg', 'video', '[]', 'published', '${nowIso}'
      );
    `);

    const digest = buildWeeklyDigest(db, { days: 7 });
    expect(digest.top_intl_news).toHaveLength(1);
    expect(digest.top_intl_news[0]?.hero_image_url).toBe('https://images.example/claude.jpg');
    expect(digest.top_vn_news).toHaveLength(1);
    expect(digest.top_vn_news[0]?.hero_image_url).toBeNull();
    expect(digest.top_interest_news).toHaveLength(1);
    expect(digest.top_interest_news[0]?.hero_image_url).toBe('https://images.example/om.jpg');

    const snap = buildDeterministicWeeklyInfographic(digest);
    expect(snap.editions.intl.cover_image_url).toBe('https://images.example/claude.jpg');
    expect(snap.editions.vn.articles[0]?.image_url).toBeNull();
    expect(snap.editions.vn.articles[0]?.motif).toBe('hardware');
    expect(snap.editions.interests.saved_news[0]?.headline).toBe('OpenMontage video agent');
    db.close();
  });

  it('validates, persists, and schedules WEEKLY_AI_AUTO_* settings cleanly', () => {
    expect(
      UpdateSettingsSchema.safeParse({
        WEEKLY_AI_AUTO_ENABLED: true,
        WEEKLY_AI_CRON: '0 7 * * 0',
        WEEKLY_AI_AUTO_PUBLISH: false,
      }).success,
    ).toBe(true);
    expect(
      UpdateSettingsSchema.safeParse({
        WEEKLY_AI_CRON: '0 7 * * 0; 30 6 * * 1',
      }).success,
    ).toBe(true);
    expect(
      UpdateSettingsSchema.safeParse({
        WEEKLY_AI_CRON: 'bad-cron-expr',
      }).success,
    ).toBe(false);

    const db = openDatabase(':memory:');
    const base: AppConfig = {
      webBindIp: '127.0.0.1',
      webPort: 8088,
      authMode: 'none',
      authUser: 'admin',
      authPass: '',
      tz: 'Asia/Ho_Chi_Minh',
      syncCron: '30 5 * * *',
      maxAnalysesPerRun: 10,
      databasePath: ':memory:',
      githubToken: '',
      goodailistMaxPages: 1,
      goodailistIncludeNewOnly: true,
      goodailistMinRepos: 10,
      checkTagsIfNoRelease: false,
      analyzerChain: ['mock'],
      strataBaseUrl: 'http://127.0.0.1:8889/v1',
      strataModel: 'qwen4-strata',
      strataMaxConcurrency: 1,
      strataMaxTokens: 16384,
      strataConnectTimeoutMs: 3000,
      strataReadTimeoutMs: 60000,
      bridgeMode: 'mock',
      agentBridgeUrl: 'http://127.0.0.1:8991',
      agentBridgeToken: '',
      enableHermesNotify: false,
      webhookUrl: '',
      vercelPublishUrl: '',
      vercelPublishToken: '',
      vercelAutoPublish: false,
    };

    try {
      expect(getPublicSettings(db, base).values.WEEKLY_AI_AUTO_ENABLED).toBe(false);
      expect(getPublicSettings(db, base).values.WEEKLY_AI_CRON).toBe('0 7 * * 0');
      expect(getPublicSettings(db, base).values.WEEKLY_AI_AUTO_PUBLISH).toBe(true);
      expect(startWeeklyInfographicScheduler(db, base)).toHaveLength(0);

      updateSettings(db, base, {
        WEEKLY_AI_AUTO_ENABLED: true,
        WEEKLY_AI_CRON: '0 7 * * 0; 30 6 * * 1',
        WEEKLY_AI_AUTO_PUBLISH: false,
      });

      const effective = getEffectiveConfig(db, base);
      expect(effective.weeklyAiAutoEnabled).toBe(true);
      expect(effective.weeklyAiCron).toBe('0 7 * * 0; 30 6 * * 1');
      expect(effective.weeklyAiAutoPublish).toBe(false);

      const tasks = startWeeklyInfographicScheduler(db, base);
      expect(tasks).toHaveLength(2);

      // Disable again and verify active tasks are stopped & cleared
      updateSettings(db, base, { WEEKLY_AI_AUTO_ENABLED: false });
      expect(startWeeklyInfographicScheduler(db, base)).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});
