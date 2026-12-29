import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase, runMigrations } from '../apps/api/src/db.js';
import { processTelegramUpdate, TELEGRAM_BOT_COMMANDS } from '../apps/api/src/telegram-bot.js';
import type { NewsClusterDraft } from '../worker/news/clustering.js';
import { runNewsSyncPipeline } from '../worker/news/pipeline.js';
import {
  buildNewsClusterUserPrompt,
  STATIC_NEWS_SYSTEM_PROMPT,
  summarizeNewsClusterWithStrata,
  tryParseJsonWithRepair,
} from '../worker/news/summarizer.js';
import { buildMultiNewsCineticBrief } from '../worker/video/cinetic-brief.js';

function makeConfig(): AppConfig {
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
    analyzerChain: ['mock'],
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
    vercelPublishUrl: '',
    vercelPublishToken: '',
    vercelAutoPublish: false,
    telegramBotToken: '123:SECRET_TOK',
    telegramAllowedUserId: '12345',
  };
}

function makeDraft(overrides: Partial<NewsClusterDraft> = {}): NewsClusterDraft {
  return {
    id: overrides.id ?? 'clu-fix-1',
    region: overrides.region ?? 'intl',
    primary_title: overrides.primary_title ?? 'OpenAI releases major API update',
    primary_media_type: 'article',
    hero_image_url: overrides.hero_image_url ?? null,
    video_embed_url: null,
    items: overrides.items ?? [
      {
        id: 'it-1',
        source_id: 'src-openai-news',
        source_name: 'OpenAI News',
        source_kind: 'rss',
        source_weight: 1.5,
        external_id: null,
        url: 'https://openai.com/news/api-update',
        canonical_url: 'https://openai.com/news/api-update',
        title: 'OpenAI releases major API update',
        summary_raw: 'Detailed technical release notes with benchmarks, pricing, and migration guide for engineers.',
        media_type: 'article',
        thumbnail_url: null,
        embed_url: null,
        engagement_score: 0,
        region: 'intl',
        published_at: '2026-12-29T00:00:00Z',
      },
    ],
    vn_matches: [],
    vn_match_count: 0,
    intl_heat_score: 82,
    vn_gap_estimate: 82,
    trust_level: 'official',
    is_ai_slop_media: false,
    has_manual_item: false,
    source_links: [],
  };
}

describe('Đợt 1: Fallback resilience, Horizon rules/context, multi-news script & Telegram commands', () => {
  it('repairs unescaped newlines and trailing commas in JSON via tryParseJsonWithRepair', () => {
    const broken = '{"headline_vi":"Tin moi","detail_vi":"Dong 1\nDong 2","tags":["ai",],}';
    const parsed = tryParseJsonWithRepair(broken) as {
      headline_vi: string;
      detail_vi: string;
      tags: string[];
    };
    expect(parsed.headline_vi).toBe('Tin moi');
    expect(parsed.detail_vi).toBe('Dong 1\nDong 2');
    expect(parsed.tags).toEqual(['ai']);
  });

  it('retries once on invalid JSON and falls back cleanly to valid summary', async () => {
    let calls = 0;
    const res = await summarizeNewsClusterWithStrata(makeDraft(), {
      enableVision: false,
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(
            JSON.stringify({
              choices: [{ finish_reason: 'stop', message: { content: '{not valid json at all' } }],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    dang: true,
                    headline_vi: 'OpenAI cập nhật API lớn',
                    summary_vi: 'Bản cập nhật giúp giảm chi phí và tăng tốc độ.',
                    detail_vi: 'Chi tiết kỹ thuật đầy đủ sau khi retry JSON thành công.',
                    diem_chinh: ['Nhanh hơn', 'Rẻ hơn'],
                    co_hoi_vi: ['Tối ưu backend'],
                    takeaway_vi: 'Nên nâng cấp SDK.',
                    category: 'Tooling',
                    trust_level: 'official',
                    importance_score: 80,
                    safety_ok: true,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });

    expect(calls).toBe(2);
    expect(res.usedFallback).toBe(false);
    expect(res.summary.headline_vi).toBe('OpenAI cập nhật API lớn');
  });

  it('falls back from Vision HTTP 500 to text-only automatically', async () => {
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    let chatCalls = 0;
    const res = await summarizeNewsClusterWithStrata(
      makeDraft({ hero_image_url: 'https://cdn.example.com/chart.png' }),
      {
        skipDnsCheck: true,
        fetchImpl: async (input, init) => {
          const url = String(input);
          if (url.includes('cdn.example.com')) {
            return new Response(tinyPng, {
              status: 200,
              headers: { 'content-type': 'image/png' },
            });
          }
          chatCalls += 1;
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            messages: Array<{ content: unknown }>;
          };
          const isVision = Array.isArray(body.messages[1]?.content);
          if (isVision) {
            return new Response('vision crash', { status: 500 });
          }
          return new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    content: JSON.stringify({
                      dang: true,
                      headline_vi: 'Cứu bài nhờ fallback text-only',
                      summary_vi: 'Tóm tắt thành công sau khi bỏ ảnh bị lỗi 500.',
                      detail_vi: 'Nội dung text-only sạch đẹp.',
                      takeaway_vi: 'Ổn định hơn.',
                      category: 'AI',
                      trust_level: 'official',
                      importance_score: 76,
                      safety_ok: true,
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        },
      },
    );

    expect(chatCalls).toBe(2);
    expect(res.usedFallback).toBe(false);
    expect(res.summary.headline_vi).toBe('Cứu bài nhờ fallback text-only');
  });

  it('forces usedFallback clusters to pending instead of auto-publishing in pipeline', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const now = new Date('2026-12-29T01:00:00Z');
    const nowIso = now.toISOString();

    db.prepare('UPDATE news_sources SET enabled = 0').run();
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, weight, enabled, region, created_at)
       VALUES ('src-openai-news', 'OpenAI News', 'rss', 'https://openai.com/news/rss.xml', 1.5, 1, 'intl', ?)`,
    ).run(nowIso);

    const res = await runNewsSyncPipeline(db, {
      now,
      rateLimitMs: 0,
      retryDelayMs: 0,
      sourceFetcher: async () => [
        {
          source_id: 'src-openai-news',
          external_id: 'oa-1',
          url: 'https://openai.com/news/fallback-case',
          canonical_url: 'https://openai.com/news/fallback-case',
          title: 'OpenAI Official Launch That Hits Fallback',
          summary_raw: 'Detailed technical release notes.',
          media_type: 'article',
          thumbnail_url: null,
          embed_url: null,
          engagement_score: 0,
          region: 'intl',
          published_at: nowIso,
        },
      ],
      clusterSummarizer: async () => ({
        usedFallback: true,
        error: 'timeout',
        summary: {
          headline_vi: 'Bản tóm tắt dự phòng',
          summary_vi: 'Fallback text',
          detail_vi: 'Fallback detail',
          takeaway_vi: '',
          category: 'AI',
          trust_level: 'official',
          importance_score: 88,
          safety_ok: true,
        },
      }),
    });

    expect(res.publishedCount).toBe(0);
    expect(res.pendingCount).toBe(1);
    const row = db.prepare('SELECT status FROM news_clusters LIMIT 1').get() as { status: string };
    expect(row.status).toBe('pending');
    db.close();
  });

  it('injects editorialRulesMd and recentContext in user prompt without changing STATIC_NEWS_SYSTEM_PROMPT', () => {
    const prompt = buildNewsClusterUserPrompt(makeDraft(), {
      editorialRulesMd: '- Luôn nêu rõ giá API.',
      recentContext: [
        {
          headline_vi: 'OpenAI công bố lộ trình API tuần trước',
          summary_vi: 'Đã hứa giảm giá 50%.',
          updated_at: '2026-12-22T01:00:00Z',
        },
      ],
    });
    expect(prompt).toContain('Custom editorial rules');
    expect(prompt).toContain('Luôn nêu rõ giá API.');
    expect(prompt).toContain('Recent related coverage');
    expect(prompt).toContain('OpenAI công bố lộ trình API tuần trước');
    expect(STATIC_NEWS_SYSTEM_PROMPT).not.toContain('Luôn nêu rõ giá API.');
  });

  it('handles extended Telegram commands and multi-news Cinetic brief', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const replies: string[] = [];
    const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
      if (body.text) replies.push(body.text);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
    const allowed = new Set([12345]);
    const send = (text: string, id = 1) => ({
      update_id: id,
      message: { message_id: id, from: { id: 12345 }, chat: { id: 12345 }, text },
    });

    // /themnguon, /nguon, /tatnguon, /batnguon
    await processTelegramUpdate(db, makeConfig(), send('/themnguon https://example.com/feed.xml vn', 1), allowed, 'tok', { fetchImpl });
    expect(replies.at(-1)).toContain('Đã thêm nguồn [VN · vn_rss]');
    const addedSrc = db.prepare(`SELECT id, enabled FROM news_sources WHERE url = 'https://example.com/feed.xml'`).get() as {
      id: string;
      enabled: number;
    };
    expect(addedSrc.enabled).toBe(1);

    await processTelegramUpdate(db, makeConfig(), send('/nguon', 2), allowed, 'tok', { fetchImpl });
    expect(replies.at(-1)).toContain(addedSrc.id);

    await processTelegramUpdate(db, makeConfig(), send(`/tatnguon ${addedSrc.id}`, 3), allowed, 'tok', { fetchImpl });
    expect(replies.at(-1)).toContain('Đã TẮT');
    expect((db.prepare('SELECT enabled FROM news_sources WHERE id = ?').get(addedSrc.id) as { enabled: number }).enabled).toBe(0);

    await processTelegramUpdate(db, makeConfig(), send(`/batnguon ${addedSrc.id}`, 4), allowed, 'tok', { fetchImpl });
    expect(replies.at(-1)).toContain('Đã BẬT');

    // /lich view & update
    await processTelegramUpdate(db, makeConfig(), send('/lich', 5), allowed, 'tok', { fetchImpl });
    expect(replies.at(-1)).toContain('Lịch chạy tự động hiện tại');

    await processTelegramUpdate(db, makeConfig(), send('/lich news 06:00 18:30', 6), allowed, 'tok', { fetchImpl });
    expect(replies.at(-1)).toContain('0 6 * * *; 30 18 * * *');

    // Insert 2 clusters for /tomtatlai, /phantich, /kichban
    const nowIso = new Date().toISOString();
    const expIso = new Date(Date.now() + 7 * 86_400_000).toISOString();
    db.prepare(
      `INSERT INTO news_clusters (id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level, importance_score, safety_ok, is_ai_slop_media, primary_media_type, source_links_json, status, expires_at, created_at, updated_at)
       VALUES
         ('clu-cmd-1111', 'intl', 'Tin AI số 1', 'Tóm tắt 1', '', 'Lưu ý 1', 'AI', 'official', 85, 1, 0, 'article', '[]', 'published', ?, ?, ?),
         ('clu-cmd-2222', 'intl', 'Tin AI số 2', 'Tóm tắt 2', '', 'Lưu ý 2', 'AI', 'multi_source', 78, 1, 0, 'article', '[]', 'published', ?, ?, ?)`,
    ).run(expIso, nowIso, nowIso, expIso, nowIso, nowIso);

    const resummarizeClusterFn = vi.fn(async () => ({
      ok: true,
      headline_vi: 'Tin AI số 1 (mới)',
      importance_score: 88,
      usedFallback: false,
    }));
    await processTelegramUpdate(db, makeConfig(), send('/tomtatlai clu-cmd-1111', 7), allowed, 'tok', {
      fetchImpl,
      resummarizeClusterFn,
    });
    expect(resummarizeClusterFn).toHaveBeenCalledWith('clu-cmd-1111');
    expect(replies.at(-1)).toContain('Tin AI số 1 (mới)');

    const deepDiveClusterFn = vi.fn(async () => ({
      tom_tat_sau: 'Phân tích sâu hoàn tất.',
      boi_canh_va_tac_dong: 'Rất lớn.',
      diem_then_chot: ['A'],
      muc_do_lien_quan: 91,
      ly_do_lien_quan: 'Khớp stack.',
      swot: { strengths: ['S'], weaknesses: ['W'], opportunities: ['O'], threats: ['T'] },
      hanh_dong_de_xuat: [{ buoc: 'Áp dụng ngay', muc_uu_tien: 'thu_ngay' as const, ly_do: 'Tốt' }],
      cau_hoi_mo: ['Sao?'],
      do_tin_cay_nguon: 'Cao',
      fetched_sources: [],
      engine: 'strata' as const,
      analyzed_at: nowIso,
    }));
    await processTelegramUpdate(db, makeConfig(), send('/phantich clu-cmd-1111', 8), allowed, 'tok', {
      fetchImpl,
      deepDiveClusterFn,
    });
    expect(deepDiveClusterFn).toHaveBeenCalledWith('clu-cmd-1111');
    expect(replies.at(-1)).toContain('Liên quan 91/100');

    // /kichban multi-news
    await processTelegramUpdate(db, makeConfig(), send('/kichban clu-cmd-1111 clu-cmd-2222', 9), allowed, 'tok', {
      fetchImpl,
    });
    expect(replies.at(-1)).toContain('Kịch bản Cinetic (9:16');
    expect(replies.at(-1)).toContain('2 tin');

    // Check multi-brief helper directly
    const multi = buildMultiNewsCineticBrief([
      { id: '1', headline_vi: 'Tin A', summary_vi: 'Tóm tắt A' },
      { id: '2', headline_vi: 'Tin B', summary_vi: 'Tóm tắt B' },
    ]);
    expect(multi.scenes.length).toBeGreaterThanOrEqual(4);
    expect(multi.srtVi).toContain('Tin A');
    expect(multi.srtVi).toContain('Tin B');

    expect(TELEGRAM_BOT_COMMANDS.some((c) => c.command === 'kichban')).toBe(true);
    db.close();
  });
});
