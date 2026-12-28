import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase, runMigrations } from '../apps/api/src/db.js';
import { maybeSendTelegramNewsBroadcast } from '../apps/api/src/settings.js';
import { processTelegramUpdate } from '../apps/api/src/telegram-bot.js';
import { runNewsSyncPipeline } from '../worker/news/pipeline.js';
import { decideClusterStatus } from '../worker/news/publish-gate.js';
import { seedDefaultNewsSources } from '../worker/news/seed-sources.js';
import { summarizeNewsClusterWithStrata } from '../worker/news/summarizer.js';

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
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
    goodailistMaxPages: 2,
    goodailistIncludeNewOnly: true,
    goodailistMinRepos: 10,
    checkTagsIfNoRelease: false,
    analyzerChain: ['strata'],
    strataBaseUrl: 'http://127.0.0.1:8889/v1',
    strataModel: 'qwen4-strata',
    strataMaxConcurrency: 1,
    strataMaxTokens: 16384,
    strataConnectTimeoutMs: 3000,
    strataReadTimeoutMs: 120000,
    bridgeMode: 'mock',
    agentBridgeUrl: 'http://127.0.0.1:8991',
    agentBridgeToken: '',
    enableHermesNotify: false,
    webhookUrl: '',
    vercelPublishUrl: 'https://rradarr.vercel.app/api/publish',
    vercelPublishToken: 'tok-secret-1234',
    vercelAutoPublish: false,
    telegramBotToken: '123456:ABCDEF_TEST_TOKEN',
    telegramChannelId: '-1001234567890',
    telegramBroadcastEnabled: true,
    ...overrides,
  };
}

describe('Batch 1 fixes', () => {
  it('excludes items from disabled (enabled = 0) sources during clustering', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const now = new Date('2026-12-28T01:00:00Z');
    const nowIso = now.toISOString();

    db.prepare('UPDATE news_sources SET enabled = 0').run();
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, weight, enabled, region, created_at)
       VALUES
         ('src-off', 'Disabled Feed', 'rss', 'https://off.example/rss', 1.2, 0, 'intl', ?),
         ('src-on', 'Enabled Feed', 'rss', 'https://on.example/rss', 1.2, 1, 'intl', ?)`,
    ).run(nowIso, nowIso);

    db.prepare(
      `INSERT INTO news_items (id, source_id, url, canonical_url, title, summary_raw, media_type, region, published_at, fetched_at, is_manual)
       VALUES
         ('it-off', 'src-off', 'https://off.example/1', 'https://off.example/1', 'Should NOT appear', 'Body', 'article', 'intl', ?, ?, 0),
         ('it-on', 'src-on', 'https://on.example/1', 'https://on.example/1', 'Should appear', 'Body', 'article', 'intl', ?, ?, 0)`,
    ).run(nowIso, nowIso, nowIso, nowIso);

    const seenIds: string[] = [];
    await runNewsSyncPipeline(db, {
      now,
      maxClusters: 10,
      maxVideos: 2,
      rateLimitMs: 0,
      retryDelayMs: 0,
      sourceFetcher: async () => [],
      clusterSummarizer: async (draft) => {
        seenIds.push(...draft.items.map((i) => i.id ?? ''));
        return {
          usedFallback: false,
          summary: {
            headline_vi: draft.primary_title,
            summary_vi: 'Tóm tắt ngắn gọn.',
            detail_vi: 'Nội dung chi tiết.',
            diem_chinh: [],
            co_hoi_vi: [],
            takeaway_vi: '',
            category: 'AI',
            trust_level: 'multi_source',
            importance_score: 70,
            safety_ok: true,
          },
        };
      },
    });

    expect(seenIds).toContain('it-on');
    expect(seenIds).not.toContain('it-off');
  });

  it('keeps 5-day-old Reddit top?t=week and 20-day-old top?t=month posts when maxItemAgeHours = 72', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const now = new Date('2026-12-28T01:00:00Z');
    const nowIso = now.toISOString();
    const fiveDaysAgo = new Date(now.getTime() - 5 * 86_400_000).toISOString();
    const twentyDaysAgo = new Date(now.getTime() - 20 * 86_400_000).toISOString();

    db.prepare('UPDATE news_sources SET enabled = 0').run();
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, weight, enabled, region, created_at)
       VALUES
         ('src-rd-w', 'r/week', 'reddit', 'https://www.reddit.com/r/LocalLLaMA/top/.rss?t=week&limit=15', 1.1, 1, 'intl', ?),
         ('src-rd-m', 'r/month', 'reddit', 'https://www.reddit.com/r/MachineLearning/top/.rss?t=month&limit=15', 1.1, 1, 'intl', ?)`,
    ).run(nowIso, nowIso);

    const res = await runNewsSyncPipeline(db, {
      now,
      maxItemAgeHours: 72,
      rateLimitMs: 0,
      retryDelayMs: 0,
      sourceFetcher: async (source) => {
        if (source.id === 'src-rd-w') {
          return [
            {
              source_id: source.id,
              external_id: 'w1',
              url: 'https://www.reddit.com/r/LocalLLaMA/comments/w1/test/',
              canonical_url: 'https://www.reddit.com/r/LocalLLaMA/comments/w1/test/',
              title: 'Llama 4 quantization benchmark results',
              summary_raw: 'Great weekly benchmark post.',
              media_type: 'article',
              thumbnail_url: null,
              embed_url: null,
              engagement_score: 100,
              region: 'intl',
              published_at: fiveDaysAgo,
            },
          ];
        }
        return [
          {
            source_id: source.id,
            external_id: 'm1',
            url: 'https://www.reddit.com/r/MachineLearning/comments/m1/test/',
            canonical_url: 'https://www.reddit.com/r/MachineLearning/comments/m1/test/',
            title: 'Transformer attention sparsity paper review',
            summary_raw: 'Great monthly paper discussion.',
            media_type: 'article',
            thumbnail_url: null,
            embed_url: null,
            engagement_score: 200,
            region: 'intl',
            published_at: twentyDaysAgo,
          },
        ];
      },
      clusterSummarizer: async (draft) => ({
        usedFallback: false,
        summary: {
          headline_vi: draft.primary_title,
          summary_vi: 'Tóm tắt Reddit.',
          detail_vi: 'Nội dung chi tiết.',
          diem_chinh: [],
          co_hoi_vi: [],
          takeaway_vi: '',
          category: 'AI',
          trust_level: 'multi_source',
          importance_score: 70,
          safety_ok: true,
        },
      }),
    });

    expect(res.itemsIngested).toBe(2);
    expect(res.itemsSkippedOld).toBe(0);
    expect(res.clustersCreated).toBe(2);
  });

  it('uses full structured summarization for YouTube VN videos instead of dumping raw transcript', async () => {
    const rawTranscript = `[Transcript YouTube (vi, phụ đề tự động) | Thời lượng: 10:00]:\nXin chào mọi người hôm nay mình test GPU mới rất dài và thô...`;
    let capturedSystem = '';
    const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ role: string; content: string }>;
      };
      capturedSystem = body.messages?.[0]?.content ?? '';
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  dang: true,
                  headline_vi: 'Đánh giá nhanh GPU mới cho AI local',
                  summary_vi: 'Video so sánh tốc độ suy luận thực tế và mức tiêu thụ điện.',
                  detail_vi: 'Bản tóm tắt mạch lạc có cấu trúc thay vì transcript thô.',
                  diem_chinh: ['Nhanh hơn 30% so với thế hệ trước', 'Tiêu thụ điện tối ưu hơn'],
                  co_hoi_vi: ['Phù hợp dựng máy chạy model local'],
                  takeaway_vi: 'Đáng cân nhắc nếu cần VRAM lớn.',
                  category: 'Video',
                  trust_level: 'multi_source',
                  importance_score: 72,
                  safety_ok: true,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const res = await summarizeNewsClusterWithStrata(
      {
        id: 'clu-vn-yt-test',
        region: 'vn',
        primary_title: 'Test GPU mới',
        primary_media_type: 'video',
        hero_image_url: null,
        video_embed_url: 'https://www.youtube-nocookie.com/embed/abc12345678',
        items: [
          {
            source_id: 'src-yt-vn',
            source_name: 'Vat Vo Studio',
            source_kind: 'youtube',
            source_weight: 1.0,
            external_id: null,
            url: 'https://www.youtube.com/watch?v=abc12345678',
            canonical_url: 'https://www.youtube.com/watch?v=abc12345678',
            title: 'Test GPU mới',
            summary_raw: rawTranscript,
            author: 'Vat Vo Studio',
            media_type: 'video',
            thumbnail_url: null,
            embed_url: null,
            engagement_score: 0,
            region: 'vn',
            published_at: null,
          },
        ],
        vn_matches: [],
        vn_match_count: 0,
        intl_heat_score: 60,
        vn_gap_estimate: 0,
        trust_level: 'multi_source',
        is_ai_slop_media: false,
        has_manual_item: false,
        source_links: [],
      },
      { fetchImpl, enableVision: false, skipDnsCheck: true },
    );

    expect(res.usedFallback).toBe(false);
    expect(capturedSystem).toContain('headline_vi');
    expect(res.summary.detail_vi).toBe('Bản tóm tắt mạch lạc có cấu trúc thay vì transcript thô.');
    expect(res.summary.detail_vi).not.toContain('[Transcript YouTube');
    expect(res.summary.diem_chinh).toHaveLength(2);
  });

  it('auto-publishes high-signal single-source Intl news when source_weight >= 1.0 & score >= 65', () => {
    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: 70,
        trust_level: 'rumor',
        has_manual_item: false,
        region: 'intl',
        source_weight: 1.1,
      }),
    ).toBe('published');

    // Without source_weight (legacy callers) or low weight -> stays pending
    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: 80,
        trust_level: 'rumor',
        has_manual_item: false,
        region: 'intl',
      }),
    ).toBe('pending');
  });

  it('skips Telegram broadcast when all unseen clusters are older than 36 hours', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const now = new Date('2026-12-28T01:00:00Z');
    const oldCreatedAt = new Date(now.getTime() - 72 * 3_600_000).toISOString();
    const futureExpiry = new Date(now.getTime() + 5 * 86_400_000).toISOString();

    db.prepare(
      `INSERT INTO news_clusters (id, region, is_interest, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level, importance_score, safety_ok, is_ai_slop_media, primary_media_type, source_links_json, status, expires_at, created_at, updated_at)
       VALUES ('clu-stale', 'intl', 0, 'Tin cũ 25/12', 'Tóm tắt cũ', '', '', 'AI', 'official', 90, 1, 0, 'article', '[]', 'published', ?, ?, ?)`,
    ).run(futureExpiry, oldCreatedAt, oldCreatedAt);

    const fetchMock = vi.fn();
    const res = await maybeSendTelegramNewsBroadcast(db, makeConfig(), {
      now,
      maxAgeHours: 36,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res.attempted).toBe(false);
    expect(res.intlSent).toBe(0);
    expect(res.skippedReason).toBe('no_fresh_published_news');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('handles Telegram /quet, /sync, /status, /help commands for whitelisted users and ignores strangers', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const replies: string[] = [];
    const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
      if (body.text) replies.push(body.text);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const allowed = new Set([12345]);
    const triggerNewsSyncFn = vi.fn(async () => ({
      clustersCreated: 3,
      publishedCount: 2,
      pendingCount: 1,
      sourcesFailed: 0,
    }));
    const triggerRepoSyncFn = vi.fn(async () => ({ ok: true }));

    // Stranger ignored
    const stranger = await processTelegramUpdate(
      db,
      makeConfig(),
      { update_id: 1, message: { message_id: 1, from: { id: 99999 }, chat: { id: 99999 }, text: '/quet' } },
      allowed,
      'tok',
      { fetchImpl, triggerNewsSyncFn, triggerRepoSyncFn },
    );
    expect(stranger.handled).toBe(false);
    expect(triggerNewsSyncFn).not.toHaveBeenCalled();

    // /status
    await processTelegramUpdate(
      db,
      makeConfig(),
      { update_id: 2, message: { message_id: 2, from: { id: 12345 }, chat: { id: 12345 }, text: '/status' } },
      allowed,
      'tok',
      { fetchImpl, triggerNewsSyncFn, triggerRepoSyncFn },
    );
    expect(replies.some((t) => t.includes('Trạng thái RepoRadar NAS'))).toBe(true);

    // /quet
    await processTelegramUpdate(
      db,
      makeConfig(),
      { update_id: 3, message: { message_id: 3, from: { id: 12345 }, chat: { id: 12345 }, text: '/quet' } },
      allowed,
      'tok',
      { fetchImpl, triggerNewsSyncFn, triggerRepoSyncFn },
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(triggerNewsSyncFn).toHaveBeenCalledTimes(1);
    expect(replies.some((t) => t.includes('Quét tin hoàn tất'))).toBe(true);

    // /sync
    await processTelegramUpdate(
      db,
      makeConfig(),
      { update_id: 4, message: { message_id: 4, from: { id: 12345 }, chat: { id: 12345 }, text: '/sync' } },
      allowed,
      'tok',
      { fetchImpl, triggerNewsSyncFn, triggerRepoSyncFn },
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(triggerRepoSyncFn).toHaveBeenCalledTimes(1);
    expect(replies.some((t) => t.includes('Đồng bộ Repo đã hoàn tất'))).toBe(true);
  });

  it('seeds EXTRA_TECH_NEWS_SOURCES_V12 including The Verge and VTV Công nghệ', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    seedDefaultNewsSources(db);
    const ids = (
      db.prepare('SELECT id FROM news_sources').all() as Array<{ id: string }>
    ).map((r) => r.id);
    expect(ids).toContain('src-the-verge');
    expect(ids).toContain('src-arstechnica');
    expect(ids).toContain('src-techcrunch-ai');
    expect(ids).toContain('src-mit-tech-review');
    expect(ids).toContain('src-wired-ai');
    expect(ids).toContain('src-vn-vtv-congnghe');
    expect(ids).toContain('src-vn-dantri-sms');
    expect(ids).toContain('src-vn-tuoitre-congnghe');
    expect(ids).toContain('src-vn-thanhnien-congnghe');
  });
});
