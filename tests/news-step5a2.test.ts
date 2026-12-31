import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase, runMigrations } from '../apps/api/src/db.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import {
  getEffectiveConfig,
  updateSettings,
  UpdateSettingsSchema,
} from '../apps/api/src/settings.js';
import { runNewsSyncPipeline, type NewsSyncProgress } from '../worker/news/pipeline.js';
import { SafeFetchError } from '../worker/news/safe-fetch.js';
import {
  trimToWordLimitCleanly,
  type NewsClusterSummary,
} from '../worker/news/summarizer.js';
import type { NormalizedNewsItem } from '../worker/news/types.js';
import { buildPublicNewsSnapshot } from '../worker/publish/news.js';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const KIND_PACING_MS = 5000;

function hoursAgo(hours: number): string {
  return new Date(NOW.getTime() - hours * 3_600_000).toISOString();
}

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    webBindIp: '127.0.0.1',
    webPort: 8088,
    authMode: 'none',
    authUser: 'admin',
    authPass: '',
    tz: 'Asia/Ho_Chi_Minh',
    syncCron: '30 5 * * *; 1 12 * * *; 1 15 * * *',
    maxAnalysesPerRun: 10,
    idleBackfillCount: 5,
    databasePath: ':memory:',
    githubToken: '',
    goodailistMaxPages: 2,
    goodailistIncludeNewOnly: true,
    goodailistMinRepos: 10,
    checkTagsIfNoRelease: false,
    analyzerChain: ['mock'],
    strataBaseUrl: 'http://127.0.0.1:8889/v1',
    strataModel: 'test-local-model',
    strataMaxConcurrency: 1,
    strataMaxTokens: 16384,
    strataConnectTimeoutMs: 3000,
    strataReadTimeoutMs: 240000,
    bridgeMode: 'mock',
    agentBridgeUrl: 'http://127.0.0.1:8991',
    agentBridgeToken: '',
    enableHermesNotify: false,
    webhookUrl: '',
    vercelPublishUrl: '',
    vercelPublishToken: '',
    vercelAutoPublish: false,
    newsEnabled: true,
    newsCron: '30 5 * * *; 1 15 * * *',
    newsMaxClustersPerRun: 8,
    videoMaxPerRun: 4,
    newsMaxItemAgeHours: 72,
    ...overrides,
  };
}

function makeItem(
  sourceId: string,
  externalId: string,
  overrides: Partial<NormalizedNewsItem> = {},
): NormalizedNewsItem {
  const url = `https://example.com/news/${externalId}`;
  return {
    source_id: sourceId,
    external_id: externalId,
    url,
    canonical_url: url,
    title: `Release announcement for ${externalId}`,
    summary_raw: `Detailed technical summary for ${externalId} with architecture notes.`,
    media_type: 'article',
    thumbnail_url: null,
    embed_url: null,
    engagement_score: 25,
    region: 'intl',
    published_at: hoursAgo(1),
    ...overrides,
  };
}

function insertSource(
  db: ReturnType<typeof openDatabase>,
  source: {
    id: string;
    name: string;
    kind: 'rss' | 'hn' | 'reddit' | 'youtube' | 'vn_rss' | 'manual';
    url: string;
    channel_id?: string | null;
    region?: 'intl' | 'vn';
    weight?: number;
    enabled?: boolean;
  },
): void {
  db.prepare(
    `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, enabled, region, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    source.id,
    source.name,
    source.kind,
    source.url,
    source.channel_id ?? null,
    source.weight ?? 1.0,
    source.enabled === false ? 0 : 1,
    source.region ?? 'intl',
    NOW.toISOString(),
  );
}

function insertCluster(
  db: ReturnType<typeof openDatabase>,
  id: string,
  overrides: Record<string, unknown> = {},
): void {
  const row: Record<string, unknown> = {
    id,
    headline_vi: `Tiêu đề tóm tắt cho ${id}`,
    summary_vi: `Tóm tắt ngắn cho ${id}.`,
    detail_vi: `Đoạn một phân tích kỹ thuật chi tiết cho ${id}.\n\nĐoạn hai giải thích tác động thực tế.`,
    takeaway_vi: `Điểm chính cần biết cho ${id}.`,
    category: 'AI',
    trust_level: 'official',
    importance_score: 82,
    vn_gap_estimate: 75,
    safety_ok: 1,
    is_ai_slop_media: 0,
    primary_media_type: 'article',
    hero_image_url: null,
    video_embed_url: null,
    source_links_json: JSON.stringify([
      { url: `https://example.com/news/${id}`, title: `Nguồn ${id}`, source_id: 'src-1', kind: 'rss' },
    ]),
    status: 'pending',
    expires_at: new Date(NOW.getTime() + 7 * 86_400_000).toISOString(),
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    ...overrides,
  };
  const cols = Object.keys(row);
  db.prepare(
    `INSERT INTO news_clusters (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
  ).run(...cols.map((c) => row[c]));
}

function fakeClusterSummary(seed: string): NewsClusterSummary {
  return {
    headline_vi: `Tiêu đề tiếng Việt cho ${seed}`,
    summary_vi: `Tóm tắt ngắn cho ${seed}.`,
    detail_vi: `Đoạn chi tiết một cho ${seed}.\n\nĐoạn chi tiết hai về kiến trúc và benchmark.`,
    takeaway_vi: `Điểm rút ra cho ${seed}.`,
    category: 'AI',
    trust_level: 'official',
    importance_score: 80,
    safety_ok: true,
  };
}

describe('Chặng 5A.2 — trimToWordLimitCleanly', () => {
  it('returns text untouched when already within maxWords', () => {
    const vi = 'Đây là một câu ngắn tiếng Việt. Câu thứ hai vẫn còn rất ngắn.';
    expect(trimToWordLimitCleanly(vi, 40)).toBe(vi);

    const multi = 'Đoạn một ngắn.\n\nĐoạn hai cũng ngắn.';
    expect(trimToWordLimitCleanly(multi, 40)).toBe(multi);
  });

  it('cuts multi-paragraph text cleanly at sentence/paragraph boundary <= maxWords without mid-word splits', () => {
    const source = Array.from(
      { length: 12 },
      (_, i) =>
        `Đoạn thứ ${i + 1} phân tích chi tiết mô hình AI mới. ` +
        `Câu thứ hai bổ sung thông số benchmark và độ trễ thực tế. ` +
        `Câu thứ ba nêu lưu ý khi triển khai nội bộ.`,
    ).join('\n\n');

    const out = trimToWordLimitCleanly(source, 40);
    const words = out.trim().split(/\s+/).filter(Boolean);

    expect(words.length).toBeGreaterThan(0);
    expect(words.length).toBeLessThanOrEqual(40);
    expect(out.length).toBeLessThan(source.length);
    expect(out).toMatch(/[.!?…]$/);

    for (const w of words) {
      const bare = w.replace(/[.,;:!?…]+$/g, '');
      expect(source).toContain(bare);
    }
  });

  it('enforces default 1000-word cap on oversized output', () => {
    const huge = Array.from({ length: 1400 }, (_, i) => `token${i}.`).join(' ');
    const out = trimToWordLimitCleanly(huge);
    const words = out.trim().split(/\s+/).filter(Boolean);
    expect(words.length).toBeLessThanOrEqual(1000);
    expect(words.length).toBeGreaterThan(900);
  });
});

describe('Chặng 5A.2 — Freshness cutoff, polite pacing, and transient retry', () => {
  it('skips items older than maxItemAgeHours (72h), increments itemsSkippedOld, and keeps null published_at', async () => {
    const db = openDatabase(':memory:');
    insertSource(db, {
      id: 'src-rss-global',
      name: 'Global AI Blog',
      kind: 'rss',
      url: 'https://example.com/feed.xml',
    });

    const progressEvents: NewsSyncProgress[] = [];
    const result = await runNewsSyncPipeline(db, {
      now: NOW,
      maxItemAgeHours: 72,
      rateLimitMs: 0,
      retryDelayMs: 0,
      sleepFn: async () => {},
      sourceFetcher: async (source) => [
        makeItem(source.id, 'stale-73h', { published_at: hoursAgo(73) }),
        makeItem(source.id, 'stale-120h', { published_at: hoursAgo(120) }),
        makeItem(source.id, 'fresh-10h', { published_at: hoursAgo(10) }),
        makeItem(source.id, 'undated-item', { published_at: null }),
      ],
      clusterSummarizer: async (draft) => ({
        summary: fakeClusterSummary(draft.id),
        usedFallback: false,
      }),
      onProgress: (p) => progressEvents.push(p),
    });

    expect(result.itemsSkippedOld).toBe(2);
    expect(result.itemsIngested).toBe(2);

    const rows = db
      .prepare('SELECT external_id FROM news_items ORDER BY external_id ASC')
      .all() as Array<{ external_id: string }>;
    expect(rows.map((r) => r.external_id)).toEqual(['fresh-10h', 'undated-item']);
    expect(progressEvents.length).toBeGreaterThan(0);
    expect(progressEvents[progressEvents.length - 1]?.itemsSkippedOld).toBe(2);
    expect(progressEvents[progressEvents.length - 1]?.phase).toBe('done');

    db.close();
  });

  it('waits 5000ms between consecutive youtube and consecutive reddit sources, and retries 503/429 once after 5000ms', async () => {
    const db = openDatabase(':memory:');
    insertSource(db, {
      id: 'yt-1',
      name: 'YT Channel 1',
      kind: 'youtube',
      url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC111',
      channel_id: 'UC111',
      weight: 2.0,
    });
    insertSource(db, {
      id: 'yt-2',
      name: 'YT Channel 2',
      kind: 'youtube',
      url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC222',
      channel_id: 'UC222',
      weight: 1.9,
    });
    insertSource(db, {
      id: 'rd-1',
      name: 'r/LocalLLaMA',
      kind: 'reddit',
      url: 'https://www.reddit.com/r/LocalLLaMA/.rss',
      weight: 1.5,
    });
    insertSource(db, {
      id: 'rd-2',
      name: 'r/AI_Agents',
      kind: 'reddit',
      url: 'https://www.reddit.com/r/AI_Agents/.rss',
      weight: 1.4,
    });

    const sleepCalls: number[] = [];
    const attemptsBySource = new Map<string, number>();

    const result = await runNewsSyncPipeline(db, {
      now: NOW,
      rateLimitMs: KIND_PACING_MS,
      retryDelayMs: KIND_PACING_MS,
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
      sourceFetcher: async (source) => {
        const count = (attemptsBySource.get(source.id) ?? 0) + 1;
        attemptsBySource.set(source.id, count);
        if (source.id === 'yt-1' && count === 1) {
          throw new SafeFetchError('HTTP_ERROR', 'HTTP 503 Service Unavailable', 503);
        }
        if (source.id === 'rd-1' && count === 1) {
          throw new SafeFetchError('HTTP_ERROR', 'HTTP 429 Too Many Requests', 429);
        }
        return [
          makeItem(source.id, `${source.id}-story-${count}`, {
            media_type: source.kind === 'youtube' ? 'video' : 'article',
            embed_url:
              source.kind === 'youtube'
                ? 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'
                : null,
          }),
        ];
      },
      clusterSummarizer: async (draft) => ({
        summary: fakeClusterSummary(draft.id),
        usedFallback: false,
      }),
    });

    expect(result.sourcesScanned).toBe(4);
    expect(result.sourcesFailed).toBe(0);
    expect(result.itemsIngested).toBe(4);
    expect(attemptsBySource.get('yt-1')).toBe(2);
    expect(attemptsBySource.get('rd-1')).toBe(2);

    // At least 2 retry sleeps (5000ms each) + 2 polite inter-source pacing sleeps (~5000ms each)
    expect(sleepCalls.length).toBeGreaterThanOrEqual(4);
    expect(sleepCalls.filter((ms) => ms >= 4900 && ms <= 5000).length).toBeGreaterThanOrEqual(4);

    db.close();
  });
});

describe('Chặng 5A.2 — News API bulk status, live status & migration v5', () => {
  it('POST /api/news/clusters/bulk-status validates and updates multiple clusters transactionally', async () => {
    const db = openDatabase(':memory:');
    const app = createApiRouter(db, makeTestConfig());

    insertCluster(db, 'cl-1', { status: 'pending' });
    insertCluster(db, 'cl-2', { status: 'pending' });
    insertCluster(db, 'cl-3', { status: 'hidden' });

    const invalidRes = await app.request('/news/clusters/bulk-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [], status: 'published' }),
    });
    expect(invalidRes.status).toBe(400);

    const okRes = await app.request('/news/clusters/bulk-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: ['cl-1', 'cl-2', 'cl-2'], status: 'published' }),
    });
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as { ok: boolean; updated: number };
    expect(body).toEqual({ ok: true, updated: 2 });

    const statuses = db
      .prepare('SELECT id, status FROM news_clusters ORDER BY id ASC')
      .all() as Array<{ id: string; status: string }>;
    expect(statuses).toEqual([
      { id: 'cl-1', status: 'published' },
      { id: 'cl-2', status: 'published' },
      { id: 'cl-3', status: 'hidden' },
    ]);

    db.close();
  });

  it('GET /api/news/status returns live sync progress shape and validates NEWS_MAX_ITEM_AGE_HOURS', async () => {
    const db = openDatabase(':memory:');
    const base = makeTestConfig();
    const app = createApiRouter(db, base);

    const statusRes = await app.request('/news/status');
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as NewsSyncProgress;
    expect(statusJson).toMatchObject({
      running: false,
      phase: expect.any(String),
      itemsKept: expect.any(Number),
      itemsSkippedOld: expect.any(Number),
      recentLogs: expect.any(Array),
    });

    expect(UpdateSettingsSchema.safeParse({ NEWS_MAX_ITEM_AGE_HOURS: 11 }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ NEWS_MAX_ITEM_AGE_HOURS: 721 }).success).toBe(false);
    expect(UpdateSettingsSchema.safeParse({ NEWS_MAX_ITEM_AGE_HOURS: 48 }).success).toBe(true);

    updateSettings(db, base, { NEWS_MAX_ITEM_AGE_HOURS: 48 });
    expect(getEffectiveConfig(db, base).newsMaxItemAgeHours).toBe(48);

    db.close();
  });

  it('applies migration v5 idempotently on existing v4 DB and preserves detail_vi in public news snapshot', () => {
    const db = openDatabase(':memory:');

    // Simulate upgrading from a v4 database without detail_vi (drop FTS5 triggers first)
    db.exec(`
      DROP TRIGGER IF EXISTS trg_news_clusters_fts_ai;
      DROP TRIGGER IF EXISTS trg_news_clusters_fts_au;
      DROP TRIGGER IF EXISTS trg_news_clusters_fts_ad;
      ALTER TABLE news_clusters DROP COLUMN detail_vi;
    `);
    db.prepare('DELETE FROM schema_migrations WHERE version IN (5, 15)').run();

    runMigrations(db);
    runMigrations(db);

    const migrations = db
      .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{ version: number }>;
    expect(migrations.map((m) => m.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);

    const cols = db.prepare('PRAGMA table_info(news_clusters)').all() as Array<{ name: string }>;
    expect(cols.some((c) => c.name === 'detail_vi')).toBe(true);

    const futureIso = new Date(Date.now() + 3 * 86_400_000).toISOString();
    insertCluster(db, 'cl-pub-detail', {
      status: 'published',
      expires_at: futureIso,
      detail_vi: 'Đoạn một chi tiết.\n\nĐoạn hai đầy đủ.',
    });

    const snapshot = buildPublicNewsSnapshot(db, {
      tz: 'Asia/Ho_Chi_Minh',
      scheduleTimes: ['05:30', '15:01'],
    });
    expect(snapshot.clusters).toHaveLength(1);
    expect(snapshot.clusters[0]?.detail_vi).toBe('Đoạn một chi tiết.\n\nĐoạn hai đầy đủ.');

    db.close();
  });
});
