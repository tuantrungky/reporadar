import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase, runMigrations } from '../apps/api/src/db.js';
import {
  maybeSendTelegramBroadcast,
  maybeSendTelegramNewsBroadcast,
} from '../apps/api/src/settings.js';
import {
  buildNewsChatDocument,
  buildRepoChatDocument,
  runDeepChatWithStrata,
  STATIC_DEEP_CHAT_SYSTEM_PROMPT,
} from '../worker/news/chat.js';
import {
  discussCommentsWithStrata,
  extractRedditPostUrl,
  extractYoutubeVideoIdFromUrl,
  fetchTopCommentsForUrl,
} from '../worker/news/comments.js';
import { ingestManualNewsLink } from '../worker/news/ingest.js';
import { decideClusterStatus } from '../worker/news/publish-gate.js';
import {
  hasCjkChars,
  isUnreadablePlaceholderContent,
  parseDetailBlocks,
  resolveTrustBadgeMeta,
  sortAndLabelInstallCommands,
  stripCjkChars,
  truncateAtSentenceBoundary,
} from '../worker/news/text-utils.js';
import type { PublicDigestSnapshot } from '../worker/publish/schema.js';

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

describe('Text utils (P1/P2 mobile review fixes)', () => {
  it('detects and strips CJK characters without hurting Vietnamese diacritics', () => {
    const dirty = 'Khi nào nên 尝试 vượt giới hạn với mô hình mới.';
    expect(hasCjkChars(dirty)).toBe(true);
    const cleaned = stripCjkChars(dirty);
    expect(hasCjkChars(cleaned)).toBe(false);
    expect(cleaned).toBe('Khi nào nên vượt giới hạn với mô hình mới.');
  });

  it('truncates at sentence boundary instead of snapping mid-sentence', () => {
    const text =
      'Cloudflare vừa công bố báo cáo sự cố. Nguyên nhân là lỗi cấu hình bộ định tuyến toàn cầu kéo dài hơn 3 giờ đồng hồ trên nhiều cụm máy chủ khác nhau.';
    const out = truncateAtSentenceBoundary(text, 60);
    expect(out).toBe('Cloudflare vừa công bố báo cáo sự cố.');
  });

  it('parses newline and inline bullets into structured ul/li blocks', () => {
    const inline = 'Các điểm chính của bản cập nhật: • Nhanh hơn 2 lần • Giảm 40% bộ nhớ • Hỗ trợ MCP';
    const blocks = parseDetailBlocks(inline);
    expect(blocks).toEqual([
      { type: 'paragraph', text: 'Các điểm chính của bản cập nhật:' },
      { type: 'list', items: ['Nhanh hơn 2 lần', 'Giảm 40% bộ nhớ', 'Hỗ trợ MCP'] },
    ]);

    const multiline = 'Mở đầu.\n\n• Ý một\n• Ý hai\n\nKết luận.';
    expect(parseDetailBlocks(multiline)).toEqual([
      { type: 'paragraph', text: 'Mở đầu.' },
      { type: 'list', items: ['Ý một', 'Ý hai'] },
      { type: 'paragraph', text: 'Kết luận.' },
    ]);
  });

  it('flags unreadable Facebook placeholder content', () => {
    expect(isUnreadablePlaceholderContent('Link Facebook không rõ nội dung', '').unreadable).toBe(true);
    expect(isUnreadablePlaceholderContent('Bài viết Facebook facebook.com', 'ngắn').unreadable).toBe(true);
    expect(
      isUnreadablePlaceholderContent(
        'OpenAI ra mắt công cụ mới',
        'Nội dung đầy đủ mô tả tính năng và cách sử dụng thực tế.',
      ).unreadable,
    ).toBe(false);
  });

  it('maps rumor trust level to arXiv preprint and GitHub personal project labels', () => {
    expect(
      resolveTrustBadgeMeta('rumor', [{ url: 'https://arxiv.org/abs/2501.12345', source_id: 'src-arxiv' }]).label,
    ).toBe('Nghiên cứu chưa bình duyệt');
    expect(
      resolveTrustBadgeMeta('rumor', [{ url: 'https://github.com/alice/cool-mcp', source_id: 'src-hn' }]).label,
    ).toBe('Dự án cá nhân');
    expect(
      resolveTrustBadgeMeta('rumor', [{ url: 'https://example.com/leak', source_id: 'src-blog' }]).label,
    ).toBe('Tin đồn');
  });

  it('sorts install before upgrade and disambiguates duplicate macOS labels', () => {
    const out = sortAndLabelInstallCommands([
      { he_dieu_hanh: 'macOS', lenh: 'brew upgrade foo' },
      { he_dieu_hanh: 'macOS', lenh: 'brew install foo' },
    ]);
    expect(out[0]?.lenh).toBe('brew install foo');
    expect(out[0]?.he_dieu_hanh).toBe('macOS · Cài đặt');
    expect(out[1]?.lenh).toBe('brew upgrade foo');
    expect(out[1]?.he_dieu_hanh).toBe('macOS · Nâng cấp');
  });
});

describe('Publish gate & unreadable social link protection', () => {
  it('hides items when dang is false and auto-publishes VN RSS items >= 50', () => {
    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: 90,
        trust_level: 'official',
        has_manual_item: false,
        dang: false,
      }),
    ).toBe('hidden');

    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: 55,
        trust_level: 'multi_source',
        has_manual_item: false,
        region: 'vn',
      }),
    ).toBe('published');
  });

  it('does not publish empty Facebook link and marks Telegram links as is_interest=1', async () => {
    const db = openDatabase(':memory:');
    const fbRes = await ingestManualNewsLink(db, {
      url: 'https://www.facebook.com/share/p/123456',
      submittedVia: 'telegram',
    });
    expect(fbRes.status).toBe('hidden');
    const fbRow = db
      .prepare('SELECT status, is_interest, submitted_via FROM news_clusters WHERE id = ?')
      .get(fbRes.clusterId) as { status: string; is_interest: number; submitted_via: string };
    expect(fbRow).toEqual({ status: 'hidden', is_interest: 1, submitted_via: 'telegram' });

    const okRes = await ingestManualNewsLink(
      db,
      {
        url: 'https://www.facebook.com/share/p/999999',
        pastedText: 'Bài chia sẻ rất chi tiết về cách tối ưu KV cache cho Qwen 35B chạy local.',
        submittedVia: 'telegram',
      },
      {
        clusterSummarizer: async () => ({
          summary: {
            dang: true,
            ly_do: '',
            headline_vi: 'Tối ưu KV cache cho Qwen 35B local',
            summary_vi: 'Bài viết hướng dẫn giảm VRAM khi chạy local.',
            detail_vi: 'Nội dung chi tiết.',
            diem_chinh: ['Giảm VRAM', 'Tăng tốc độ sinh chữ'],
            co_hoi_vi: ['Làm video ngắn hướng dẫn cấu hình KV cache'],
            takeaway_vi: 'Nên bật lượng tử hóa KV cache khi VRAM hạn chế.',
            category: 'Tooling',
            trust_level: 'rumor',
            importance_score: 72,
            safety_ok: true,
          },
          usedFallback: false,
        }),
      },
    );
    expect(okRes.status).toBe('published');
    db.close();
  });
});

describe('Migration v9 & Telegram 5+5 unseen-only broadcast', () => {
  it('applies migration v9 idempotently and sends max 5 unseen intl + 5 unseen vn without duplicates', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);

    const future = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const nowIso = new Date().toISOString();
    const insertCluster = db.prepare(`
      INSERT INTO news_clusters (
        id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category,
        trust_level, importance_score, safety_ok, is_ai_slop_media,
        primary_media_type, source_links_json, status, is_interest, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, '', '', 'AI', 'official', ?, 1, 0, 'article', '[]', 'published', 0, ?, ?, ?)
    `);

    for (let i = 1; i <= 7; i += 1) {
      insertCluster.run(`intl-${i}`, 'intl', `Quốc tế #${i}`, `Tóm tắt quốc tế ${i}`, 90 - i, future, nowIso, nowIso);
      insertCluster.run(`vn-${i}`, 'vn', `Việt Nam #${i}`, `Tóm tắt VN ${i}`, 90 - i, future, nowIso, nowIso);
    }

    const sentTexts: string[] = [];
    const fakeFetch: typeof fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
      sentTexts.push(body.text ?? '');
      return new Response(JSON.stringify({ ok: true, result: { message_id: sentTexts.length } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const first = await maybeSendTelegramNewsBroadcast(db, makeConfig(), {
      limitPerRegion: 5,
      fetchImpl: fakeFetch,
    });
    expect(first.ok).toBe(true);
    expect(first.intlSent).toBe(5);
    expect(first.vnSent).toBe(5);
    expect(sentTexts).toHaveLength(2);
    expect(sentTexts[0]).toContain('Tin Quốc Tế');
    expect(sentTexts[0]).toContain('Quốc tế #1');
    expect(sentTexts[0]).not.toContain('Quốc tế #6');
    expect(sentTexts[1]).toContain('Tin Việt Nam');
    expect(sentTexts[1]).toContain('Việt Nam #1');
    expect(sentTexts[1]).not.toContain('Việt Nam #6');

    // Second run only sends the remaining 2 unseen per region (never re-sending #1..#5)
    const second = await maybeSendTelegramNewsBroadcast(db, makeConfig(), {
      limitPerRegion: 5,
      fetchImpl: fakeFetch,
    });
    expect(second.intlSent).toBe(2);
    expect(second.vnSent).toBe(2);
    expect(sentTexts[2]).toContain('Quốc tế #6');
    expect(sentTexts[2]).not.toContain('Quốc tế #1');

    // Third run sends nothing
    const third = await maybeSendTelegramNewsBroadcast(db, makeConfig(), {
      limitPerRegion: 5,
      fetchImpl: fakeFetch,
    });
    expect(third.attempted).toBe(false);
    expect(third.skippedReason).toBe('no_fresh_published_news');

    // Repo broadcast dedup across dates
    const baseCard = {
      full_name: 'acme/repo-a',
      owner: 'acme',
      name: 'repo-a',
      github_url: 'https://github.com/acme/repo-a',
      description: 'Demo',
      artifact_type: 'Tool',
      layer: 'Application',
      category: 'AI',
      rank: 1,
      stars: 1000,
      stars_1d: 50,
      stars_7d: 200,
      forks: 10,
      release_status: null,
      latest_release_tag: null,
      user_status: null,
      has_analysis: false,
      fit_score: null,
      tldr: null,
      compatibility_tags: [],
      risk_flags: [],
      engine: null,
      analyzed_date: null,
      created_at: null,
      preview_image_url: '',
      is_hero_image: false,
      owner_avatar_url: '',
      novelty: 'new' as const,
      streak_days: 1,
    };
    const makeSnap = (date: string): PublicDigestSnapshot => ({
      schema_version: 1,
      edition_date: date,
      published_at: nowIso,
      schedule_times: ['05:30'],
      source_summary: 'GoodAIList',
      stats: { watchlist_count: 0, top10_analyzed_count: 1, fit_high_count: 0, new_count: 1, carried_over_count: 0 },
      facets: { artifact_types: [], layers: [] },
      watchlist_items: [],
      top10_goodailist: [baseCard],
      featured_analyzed: [],
    });

    const r1 = await maybeSendTelegramBroadcast(db, makeConfig(), makeSnap('2026-12-25'), { fetchImpl: fakeFetch });
    expect(r1.attempted).toBe(true);
    const r2 = await maybeSendTelegramBroadcast(db, makeConfig(), makeSnap('2026-12-26'), { fetchImpl: fakeFetch });
    expect(r2.attempted).toBe(false);
    expect(r2.skippedReason).toBe('no_new_items');

    db.close();
  });
});

describe('Top 5 comments & NotebookLM deep chat', () => {
  it('extracts Reddit and YouTube identifiers cleanly', () => {
    expect(
      extractRedditPostUrl('https://old.reddit.com/r/LocalLLaMA/comments/abc123/test_post/'),
    ).toBe('https://www.reddit.com/r/LocalLLaMA/comments/abc123/test_post.json?sort=top&limit=15&raw_json=1');
    expect(extractYoutubeVideoIdFromUrl('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  });

  it('fetches top 5 Reddit comments skipping AutoModerator/deleted and summarizes via Strata', async () => {
    const fakeReddit = [
      { data: { children: [] } },
      {
        data: {
          children: [
            { kind: 't1', data: { id: 'mod', author: 'AutoModerator', score: 999, body: 'Rules' } },
            { kind: 't1', data: { id: 'del', author: '[deleted]', score: 500, body: '[removed]' } },
            { kind: 't1', data: { id: 'c1', author: 'alice', score: 120, body: 'Runs fast on 24GB VRAM.', permalink: '/r/LocalLLaMA/comments/abc/x/c1/' } },
            { kind: 't1', data: { id: 'c2', author: 'bob', score: 80, body: 'Watch out for context degradation.', permalink: '/r/LocalLLaMA/comments/abc/x/c2/' } },
          ],
        },
      },
    ];
    const fetchComments: typeof fetch = vi.fn(async () => new Response(JSON.stringify(fakeReddit), { status: 200 })) as unknown as typeof fetch;
    const res = await fetchTopCommentsForUrl('https://www.reddit.com/r/LocalLLaMA/comments/abc/x/', {
      fetchImpl: fetchComments,
      skipDnsCheck: true,
      limit: 5,
    });
    expect(res.platform).toBe('reddit');
    expect(res.comments).toHaveLength(2);
    expect(res.comments[0]?.author).toBe('alice');

    const discussion = await discussCommentsWithStrata(
      { headline: 'Demo', summary: 'Summary', comments: res.comments },
      {
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      tom_tat_y_kien: 'Cộng đồng đánh giá tốc độ tốt nhưng lưu ý context dài.',
                      dong_thuan: ['Chạy nhanh trên 24GB VRAM'],
                      phan_bien: ['Cần kiểm tra suy giảm chất lượng khi context dài'],
                      meo_thuc_te: ['Nên test với ngữ cảnh thực tế trước'],
                    }),
                  },
                },
              ],
            }),
            { status: 200 },
          )) as typeof fetch,
      },
    );
    expect(discussion.engine).toBe('strata');
    expect(discussion.dong_thuan).toHaveLength(1);
  });

  it('builds KV-prefix-cacheable NotebookLM chat payload for news and repos', async () => {
    const newsDoc = buildNewsChatDocument({
      id: 'clu-1',
      title: 'Test Article',
      summary: 'Short summary',
      detail: 'Detailed text',
      takeaway: 'Key takeaway',
      sourceLinks: [{ title: 'Source', url: 'https://example.com', source_name: 'Example' }],
      rawItems: [],
    });
    const repoDoc = buildRepoChatDocument({
      fullName: 'org/repo',
      description: 'Desc',
      githubUrl: 'https://github.com/org/repo',
      artifactType: 'MCP server',
      layer: 'AI',
      category: 'Tools',
      license: 'MIT',
      stars: 100,
      stars1d: 10,
      latestReleaseTag: 'v1.0.0',
      markdownVi: '### 1. TL;DR\nAwesome',
    });
    expect(newsDoc).toContain('<untrusted_content');
    expect(repoDoc).toContain('org/repo');

    let sentPayload: { messages?: Array<{ role: string; content: string }> } | null = null;
    const chatRes = await runDeepChatWithStrata(
      {
        document: newsDoc,
        documentLabel: 'Test Article',
        messages: [{ role: 'user', content: 'Ý chính là gì?' }],
      },
      {
        fetchImpl: (async (_u, init) => {
          sentPayload = JSON.parse(String(init?.body ?? '{}'));
          return new Response(
            JSON.stringify({ choices: [{ message: { content: 'Ý chính là giảm độ trễ.' } }] }),
            { status: 200 },
          );
        }) as typeof fetch,
      },
    );
    expect(chatRes.ok).toBe(true);
    expect(sentPayload!.messages![0]!.content).toBe(STATIC_DEEP_CHAT_SYSTEM_PROMPT);
    expect(sentPayload!.messages![1]!.role).toBe('user');
    expect(sentPayload!.messages![2]!.role).toBe('assistant');
    expect(sentPayload!.messages![3]!.content).toBe('Ý chính là gì?');
  });
});

describe('Telegram isolation from Intl/VN tabs & SPA web bookmark saving', () => {
  it('saves sparse web bookmarks (e.g. xemph.im, Rive, GitHub Pages) as published in Quan tâm', async () => {
    const db = openDatabase(':memory:');
    for (const site of [
      { url: 'https://xemph.im/', title: 'XemPhim' },
      { url: 'https://bicycle-kicks-e179jl.uat.rive.to/', title: 'Bicycle Kicks Rive Demo' },
      { url: 'https://ronvotri.github.io/book-votrivalley', title: 'Book Votri Valley' },
    ]) {
      const res = await ingestManualNewsLink(
        db,
        { url: site.url, submittedVia: 'telegram' },
        {
          fetchOptions: {
            dnsLookup: async () => ['93.184.216.34'],
            fetchImpl: async () =>
              new Response(`<html><head><title>${site.title}</title></head><body><div id="root"></div></body></html>`, {
                status: 200,
              }),
          },
          clusterSummarizer: async (draft) => ({
            summary: {
              dang: false, // Even if a mock/model tried to drop it, web bookmarks stay saved!
              ly_do: 'sparse html',
              headline_vi: draft.primary_title,
              summary_vi: `Trang web ${site.title} được lưu vào Quan tâm.`,
              detail_vi: `Trang web ${site.title} là ứng dụng/trang nội dung tĩnh được chủ sở hữu gửi qua Telegram để lưu lại.`,
              diem_chinh: [site.title],
              co_hoi_vi: [],
              takeaway_vi: 'Mở lại khi cần tham khảo.',
              category: 'Tooling',
              trust_level: 'rumor',
              importance_score: 65,
              safety_ok: true,
            },
            usedFallback: false,
          }),
        },
      );
      expect(res.status).toBe('published');
      const row = db
        .prepare('SELECT status, is_interest, submitted_via FROM news_clusters WHERE id = ?')
        .get(res.clusterId) as { status: string; is_interest: number; submitted_via: string };
      expect(row).toEqual({ status: 'published', is_interest: 1, submitted_via: 'telegram' });
    }
    db.close();
  });

  it('excludes Telegram/interest items from Quốc tế & Việt Nam API queries and deletes clusters', async () => {
    const { Hono } = await import('hono');
    const { createNewsRouter } = await import('../apps/api/src/news-routes.js');
    const db = openDatabase(':memory:');
    const app = new Hono();
    app.route('/api/news', createNewsRouter(db, makeConfig()));

    const future = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const nowIso = new Date().toISOString();
    const ins = db.prepare(`
      INSERT INTO news_clusters (
        id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category,
        trust_level, importance_score, safety_ok, is_ai_slop_media,
        primary_media_type, source_links_json, status, is_interest, submitted_via, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, 'Tóm tắt', '', '', 'AI', 'official', 80, 1, 0, 'article', '[]', 'published', ?, ?, ?, ?, ?)
    `);
    ins.run('c-intl', 'intl', 'Tin quốc tế thật', 0, null, future, nowIso, nowIso);
    ins.run('c-tg', 'intl', 'Link gửi từ Telegram', 1, 'telegram', future, nowIso, nowIso);

    const intlRes = await app.request('/api/news/clusters?region=intl&status=published');
    const intlJson = (await intlRes.json()) as { items: Array<{ id: string }>; counts: { published: number } };
    expect(intlJson.items.map((x) => x.id)).toEqual(['c-intl']);
    expect(intlJson.counts.published).toBe(1);

    const intRes = await app.request('/api/news/clusters?interest=true&status=all');
    const intJson = (await intRes.json()) as { items: Array<{ id: string }> };
    expect(intJson.items.map((x) => x.id)).toEqual(['c-tg']);

    const delRes = await app.request('/api/news/clusters/c-tg', { method: 'DELETE' });
    expect(delRes.status).toBe(200);
    const afterDel = db.prepare('SELECT id FROM news_clusters WHERE id = ?').get('c-tg');
    expect(afterDel).toBeUndefined();
    db.close();
  });

  it('normalizes Reddit feeds to hot/top day-week-month and upgrades DB rows via migration v10', async () => {
    const {
      buildDirectRedditFallbackUrl,
      buildRsshubFeedUrl,
      extractRedditTopPeriod,
      normalizeRedditTopOrHotUrl,
    } = await import('../worker/news/fetchers/index.js');

    expect(extractRedditTopPeriod({ url: 'https://www.reddit.com/r/LocalLLaMA/top/.rss?t=day' })).toBe('day');
    expect(extractRedditTopPeriod({ url: 'https://www.reddit.com/r/OpenAI/top/.rss?t=month&limit=15' })).toBe('month');
    expect(extractRedditTopPeriod({ url: 'https://www.reddit.com/r/LocalLLaMA/new/.rss' })).toBeNull();

    // /new and bare /.rss automatically rewrite to top week to drop low-signal spam
    expect(normalizeRedditTopOrHotUrl('https://www.reddit.com/r/LocalLLaMA/new/.rss')).toBe(
      'https://www.reddit.com/r/LocalLLaMA/top/.rss?t=week&limit=15',
    );
    expect(normalizeRedditTopOrHotUrl('https://www.reddit.com/r/ClaudeAI/.rss')).toBe(
      'https://www.reddit.com/r/ClaudeAI/top/.rss?t=week&limit=15',
    );
    // Explicit top/day and hot are preserved
    expect(normalizeRedditTopOrHotUrl('https://www.reddit.com/r/LocalLLaMA/top/.rss?t=day')).toBe(
      'https://www.reddit.com/r/LocalLLaMA/top/.rss?t=day&limit=15',
    );
    expect(normalizeRedditTopOrHotUrl('https://www.reddit.com/r/LocalLLaMA/hot.rss')).toBe(
      'https://www.reddit.com/r/LocalLLaMA/hot.rss',
    );
    // RSSHub and old.reddit fallback honor top period
    expect(
      buildRsshubFeedUrl(
        { kind: 'reddit', channel_id: null, url: 'https://www.reddit.com/r/LocalLLaMA/top/.rss?t=month' },
        'http://rsshub:1200',
      ),
    ).toBe('http://rsshub:1200/reddit/subreddit/LocalLLaMA/top/month');
    expect(
      buildDirectRedditFallbackUrl({
        kind: 'reddit',
        url: 'https://www.reddit.com/r/LocalLLaMA/top/.rss?t=day',
      }),
    ).toBe('https://old.reddit.com/r/LocalLLaMA/top.rss?t=day&limit=15');
  });

  it('resolves Reddit /s/ share links and falls back from 403 JSON to Atom .rss comments', async () => {
    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <id>t3_abc123</id>
          <author><name>/u/op_user</name></author>
          <content type="html">&lt;p&gt;Original post body skipped&lt;/p&gt;</content>
          <link href="https://www.reddit.com/r/LocalLLaMA/comments/abc123/test/" />
        </entry>
        <entry>
          <id>t1_c1</id>
          <author><name>/u/alice</name></author>
          <updated>2026-12-25T02:00:00Z</updated>
          <content type="html">&lt;div&gt;&lt;p&gt;Great quantization tips for 24GB GPUs!&lt;/p&gt;&lt;/div&gt;</content>
          <link href="https://www.reddit.com/r/LocalLLaMA/comments/abc123/test/c1/" />
        </entry>
        <entry>
          <id>t1_bot</id>
          <author><name>/u/AutoModerator</name></author>
          <content type="html">&lt;p&gt;Pinned rules&lt;/p&gt;</content>
        </entry>
        <entry>
          <id>t1_c2</id>
          <author><name>/u/bob</name></author>
          <updated>2026-12-25T03:00:00Z</updated>
          <content type="html">&lt;p&gt;KV cache q8 works nicely here.&lt;/p&gt;</content>
          <link href="https://www.reddit.com/r/LocalLLaMA/comments/abc123/test/c2/" />
        </entry>
      </feed>`;

    const fakeFetch: typeof fetch = vi.fn(async (url) => {
      const s = String(url);
      if (s.includes('/s/ShareXYZ')) {
        return new Response('', {
          status: 302,
          headers: { location: 'https://www.reddit.com/r/LocalLLaMA/comments/abc123/test/' },
        });
      }
      if (s.includes('.json')) {
        return new Response('Forbidden', { status: 403 });
      }
      if (s.includes('www.reddit.com') && s.includes('.rss')) {
        return new Response(atomXml, { status: 200, headers: { 'content-type': 'application/atom+xml' } });
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    const res = await fetchTopCommentsForUrl('https://www.reddit.com/r/LocalLLaMA/s/ShareXYZ', {
      fetchImpl: fakeFetch,
      skipDnsCheck: true,
      limit: 5,
    });

    expect(res.platform).toBe('reddit');
    expect(res.comments).toHaveLength(2);
    expect(res.comments[0]?.author).toBe('alice');
    expect(res.comments[0]?.body).toContain('Great quantization tips');
    expect(res.comments[1]?.author).toBe('bob');
    expect(res.note).toContain('RSS');
  });

  it('resolves YouTube @handle and /channel/UC... URLs to standard Atom RSS feeds', async () => {
    const {
      extractYoutubeChannelId,
      extractYoutubeChannelIdFromHtml,
      resolveYoutubeChannelFeedUrl,
    } = await import('../worker/news/fetchers/index.js');

    expect(
      extractYoutubeChannelId({
        channel_id: null,
        url: 'https://www.youtube.com/channel/UCZHmQk67mSJgfCCTn7xBfew',
      }),
    ).toBe('UCZHmQk67mSJgfCCTn7xBfew');

    const fakeHtml = `<html><head><link rel="canonical" href="https://www.youtube.com/channel/UC12345678901234567890ab" /></head><body>{"externalId":"UC12345678901234567890ab"}</body></html>`;
    expect(extractYoutubeChannelIdFromHtml(fakeHtml)).toBe('UC12345678901234567890ab');

    const resolved = await resolveYoutubeChannelFeedUrl(
      'https://www.youtube.com/@nhat-anh-ai',
      null,
      {
        skipDnsCheck: true,
        fetchImpl: (async () =>
          new Response(fakeHtml, { status: 200, headers: { 'content-type': 'text/html' } })) as typeof fetch,
      },
    );
    expect(resolved).toEqual({
      channelId: 'UC12345678901234567890ab',
      feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC12345678901234567890ab',
    });
  });

  it('resolves >2MB YouTube @handle HTML, supports Data API forHandle, and avoids raw maxBytes fallthrough', async () => {
    const { fetchNewsSource, resolveYoutubeChannelFeedUrl } = await import(
      '../worker/news/fetchers/index.js'
    );

    // 1. HTML larger than 2 MB (2,097,152 bytes) should still resolve UC... when caller passes maxBytes: 2MB
    const bigHtml = `${'<!--pad-->'.repeat(230_000)}<link rel="canonical" href="https://www.youtube.com/channel/UCVatVoStudio1234567890" />`;
    expect(bigHtml.length).toBeGreaterThan(2 * 1024 * 1024);

    const resolvedBig = await resolveYoutubeChannelFeedUrl(
      'https://www.youtube.com/@realvatvostudio',
      null,
      {
        skipDnsCheck: true,
        maxBytes: 2 * 1024 * 1024,
        fetchImpl: (async () =>
          new Response(bigHtml, { status: 200, headers: { 'content-type': 'text/html' } })) as typeof fetch,
      },
    );
    expect(resolvedBig).toEqual({
      channelId: 'UCVatVoStudio1234567890',
      feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCVatVoStudio1234567890',
    });

    // 2. YouTube Data API v3 forHandle fast path
    const calls: string[] = [];
    const resolvedApi = await resolveYoutubeChannelFeedUrl(
      'https://www.youtube.com/@realvatvostudio',
      null,
      {
        skipDnsCheck: true,
        youtubeApiKey: 'test-yt-key',
        fetchImpl: (async (input) => {
          const url = String(input);
          calls.push(url);
          if (url.includes('googleapis.com/youtube/v3/channels')) {
            return new Response(
              JSON.stringify({ items: [{ id: 'UCFromApiHandle1234567890' }] }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          throw new Error(`Unexpected fetch: ${url}`);
        }) as typeof fetch,
      },
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('forHandle=realvatvostudio');
    expect(resolvedApi).toEqual({
      channelId: 'UCFromApiHandle1234567890',
      feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCFromApiHandle1234567890',
    });

    // 3. When unresolved, fetchNewsSource throws a clear Vietnamese error instead of fetching raw HTML
    await expect(
      fetchNewsSource(
        {
          id: 'src-yt-fail',
          name: 'Vat Vo Studio',
          kind: 'youtube',
          url: 'https://www.youtube.com/@realvatvostudio',
          channel_id: null,
          weight: 1,
          enabled: 1,
          region: 'vn',
          last_fetched_at: null,
          last_error: null,
          created_at: new Date().toISOString(),
        },
        {
          skipDnsCheck: true,
          maxBytes: 2 * 1024 * 1024,
          fetchImpl: (async () =>
            new Response('<html>no channel id here</html>', {
              status: 200,
              headers: { 'content-type': 'text/html' },
            })) as typeof fetch,
        },
      ),
    ).rejects.toThrow(/Không giải được mã kênh YouTube/);
  });
});
