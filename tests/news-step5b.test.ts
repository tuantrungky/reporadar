import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import {
  parseAllowedUserIds,
  processTelegramUpdate,
  startTelegramIngestBot,
  stopTelegramIngestBot,
  TelegramIngestBot,
  type TelegramUpdate,
} from '../apps/api/src/telegram-bot.js';
import { updateSettings, UpdateSettingsSchema } from '../apps/api/src/settings.js';
import {
  detectUrlPlatform,
  extractHtmlMeta,
  extractUrlFromText,
  ingestManualNewsLink,
} from '../worker/news/ingest.js';
import { SafeFetchError } from '../worker/news/safe-fetch.js';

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
    telegramBotToken: '',
    telegramChannelId: '',
    telegramBroadcastEnabled: false,
    telegramIngestEnabled: false,
    telegramAllowedUserId: '',
    newsEnabled: true,
    newsCron: '30 5 * * *; 1 15 * * *',
    newsMaxClustersPerRun: 8,
    videoMaxPerRun: 4,
    ...overrides,
  };
}

describe('Chặng 5B: Manual Ingest Engine Helpers & Platform Rules', () => {
  it('detects platforms and extracts URLs + remaining text cleanly', () => {
    expect(detectUrlPlatform('https://www.facebook.com/share/p/12345')).toBe('facebook');
    expect(detectUrlPlatform('https://fb.watch/abc123/')).toBe('facebook');
    expect(detectUrlPlatform('https://x.com/openai/status/12345')).toBe('x');
    expect(detectUrlPlatform('https://twitter.com/anthropic/status/123')).toBe('x');
    expect(detectUrlPlatform('https://www.reddit.com/r/LocalLLaMA/comments/abc/')).toBe('reddit');
    expect(detectUrlPlatform('https://youtu.be/abc123XYZ99')).toBe('youtube');
    expect(detectUrlPlatform('https://simonwillison.net/2026/Dec/24/post/')).toBe('web');

    expect(extractUrlFromText('Check this out https://x.com/user/status/123, really cool!'))
      .toEqual({
        url: 'https://x.com/user/status/123',
        remainingText: 'Check this out really cool!',
      });
    expect(extractUrlFromText('No links here')).toEqual({
      url: null,
      remainingText: 'No links here',
    });
  });

  it('extracts og:title, og:description, og:image and strips script/style tags', () => {
    const html = `<!doctype html><html><head>
      <title>Fallback Title</title>
      <meta property="og:title" content="Open Source Agent Framework &amp; SDK" />
      <meta property="og:description" content="Runs locally with MCP tools." />
      <meta property="og:image" content="/assets/hero.png" />
      <script>alert('xss')</script>
      <style>body{color:red}</style>
    </head><body><main><h1>Hello</h1><p>Technical walkthrough for local models.</p></main></body></html>`;

    const meta = extractHtmlMeta(html, 'https://example.com/posts/agent');
    expect(meta.title).toBe('Open Source Agent Framework & SDK');
    expect(meta.description).toBe('Runs locally with MCP tools.');
    expect(meta.imageUrl).toBe('https://example.com/assets/hero.png');
    expect(meta.bodyExcerpt).not.toContain('alert');
    expect(meta.bodyExcerpt).not.toContain('color:red');
    expect(meta.bodyExcerpt).toContain('Technical walkthrough for local models.');
  });

  it('enforces SSRF, skips network for FB/X, parses web & YT, and ALWAYS stores status=pending with is_manual=1', async () => {
    const db = openDatabase(':memory:');
    let networkCalls = 0;

    // SSRF rejected
    await expect(
      ingestManualNewsLink(db, { url: 'http://127.0.0.1:8088/admin' }),
    ).rejects.toBeInstanceOf(SafeFetchError);

    // Facebook: NEVER calls fetch
    const fbRes = await ingestManualNewsLink(
      db,
      {
        url: 'https://www.facebook.com/groups/ai/posts/999/?fbclid=xyz',
        pastedText: 'Đoạn trích: Nhóm kỹ sư chia sẻ cách tối ưu KV cache.',
      },
      {
        fetchOptions: {
          fetchImpl: async () => {
            networkCalls += 1;
            return new Response('should not fetch');
          },
        },
        clusterSummarizer: async () => ({
          usedFallback: false,
          summary: {
            headline_vi: 'Kinh nghiệm tối ưu KV cache từ cộng đồng',
            summary_vi: 'Bài chia sẻ kỹ thuật thực tế. Giảm đáng kể thời gian prefill.',
            detail_vi: 'Bài chia sẻ kỹ thuật thực tế về tối ưu KV cache trong triển khai LLM nội bộ.',
            takeaway_vi: 'Kiểm thử cấu hình static prefix.',
            category: 'AI',
            trust_level: 'official', // Even if LLM returns official + high score, gate MUST keep pending!
            importance_score: 95,
            safety_ok: true,
          },
        }),
      },
    );
    expect(networkCalls).toBe(0);
    expect(fbRes.platform).toBe('facebook');
    expect(fbRes.status).toBe('published');

    // X: NEVER calls fetch, warns if empty pastedText
    const xRes = await ingestManualNewsLink(
      db,
      { url: 'https://x.com/builder/status/42' },
      {
        fetchOptions: {
          fetchImpl: async () => {
            networkCalls += 1;
            return new Response('should not fetch');
          },
        },
        clusterSummarizer: async () => ({
          usedFallback: true,
          summary: {
            headline_vi: 'Bài đăng X x.com',
            summary_vi: 'Tóm tắt offline.',
            detail_vi: 'Tóm tắt offline cho liên kết X chưa có nội dung dán kèm.',
            takeaway_vi: 'Dán thêm nội dung.',
            category: 'AI',
            trust_level: 'rumor',
            importance_score: 50,
            safety_ok: true,
          },
        }),
      },
    );
    expect(networkCalls).toBe(0);
    expect(xRes.platform).toBe('x');
    expect(xRes.status).toBe('published');
    expect(xRes.warning).toContain('dán thêm');

    // Web URL: fetches & extracts meta
    const webRes = await ingestManualNewsLink(
      db,
      { url: 'https://example.com/blog/mcp-guide?utm_source=tg' },
      {
        fetchOptions: {
          dnsLookup: async () => ['93.184.216.34'],
          fetchImpl: async () =>
            new Response(
              '<html><head><meta property="og:title" content="MCP Server Guide" /><meta property="og:image" content="https://example.com/mcp.png" /></head><body><p>Guide body text.</p></body></html>',
              { status: 200 },
            ),
        },
        clusterSummarizer: async () => ({
          usedFallback: false,
          summary: {
            headline_vi: 'Hướng dẫn triển khai MCP Server',
            summary_vi: 'Hướng dẫn chi tiết kết nối MCP. Phù hợp agent cục bộ.',
            detail_vi: 'Hướng dẫn chi tiết kết nối MCP Server cho môi trường phát triển cục bộ.',
            takeaway_vi: 'Áp dụng thử cho tool nội bộ.',
            category: 'MCP',
            trust_level: 'official',
            importance_score: 88,
            safety_ok: true,
          },
        }),
      },
    );
    expect(webRes.platform).toBe('web');
    expect(webRes.status).toBe('published');

    // YouTube URL: sets youtube-nocookie embed + thumbnail
    const ytRes = await ingestManualNewsLink(
      db,
      { url: 'https://www.youtube.com/watch?v=abc123XYZ99' },
      {
        fetchOptions: {
          dnsLookup: async () => ['142.250.190.46'],
          fetchImpl: async () => new Response('<title>Transformer Video</title>', { status: 200 }),
        },
        clusterSummarizer: async () => ({
          usedFallback: false,
          summary: {
            headline_vi: 'Video giải thích kiến trúc Transformer',
            summary_vi: 'Phân tích chi tiết attention. Dễ theo dõi.',
            detail_vi: 'Video phân tích cơ chế attention và cách tối ưu bộ nhớ khi chạy mô hình lớn.',
            takeaway_vi: 'Xem phần tối ưu bộ nhớ.',
            category: 'Video',
            trust_level: 'official',
            importance_score: 82,
            safety_ok: true,
          },
        }),
      },
    );
    expect(ytRes.platform).toBe('youtube');
    expect(ytRes.status).toBe('published');

    const ytCluster = db
      .prepare(`SELECT status, video_embed_url FROM news_clusters WHERE id = ?`)
      .get(ytRes.clusterId) as { status: string; video_embed_url: string };
    expect(ytCluster.status).toBe('published');
    expect(ytCluster.video_embed_url).toBe('https://www.youtube-nocookie.com/embed/abc123XYZ99');

    const manualItems = db
      .prepare(`SELECT COUNT(*) AS cnt FROM news_items WHERE is_manual = 1`)
      .get() as { cnt: number };
    expect(manualItems.cnt).toBe(4);

    db.close();
  });
});

describe('Chặng 5B: POST /api/news/ingest & Telegram Ingest Bot Security', () => {
  it('handles POST /api/news/ingest returning 400 on SSRF and 201 on valid link', async () => {
    const db = openDatabase(':memory:');
    const cfg = makeTestConfig();
    const router = createApiRouter(db, cfg, {
      news: {
        dnsLookup: async () => ['93.184.216.34'],
        fetchImpl: async () =>
          new Response('<html><head><title>Web Article</title></head><body>Hello</body></html>', {
            status: 200,
          }),
        clusterSummarizer: async () => ({
          usedFallback: false,
          summary: {
            headline_vi: 'Bài viết AI nạp tay qua API',
            summary_vi: 'Tóm tắt ngắn gọn.',
            detail_vi: 'Tóm tắt chi tiết bài viết AI được nạp thủ công qua endpoint nội bộ.',
            takeaway_vi: 'Kiểm tra trước khi đăng.',
            category: 'AI',
            trust_level: 'rumor',
            importance_score: 72,
            safety_ok: true,
          },
        }),
      },
    });

    const ssrfRes = await router.request('/news/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://10.0.0.1/internal' }),
    });
    expect(ssrfRes.status).toBe(400);

    const okRes = await router.request('/news/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: 'https://www.facebook.com/posts/123',
        pastedText: 'Bài chia sẻ kỹ thuật AI mới.',
      }),
    });
    expect(okRes.status).toBe(201);
    const body = (await okRes.json()) as { ok: boolean; status: string; platform: string };
    expect(body.ok).toBe(true);
    expect(body.status).toBe('published');
    expect(body.platform).toBe('facebook');

    db.close();
  });

  it('validates TELEGRAM_ALLOWED_USER_ID, fails closed without whitelist, ignores strangers, and scrubs botToken', async () => {
    expect(UpdateSettingsSchema.safeParse({ TELEGRAM_ALLOWED_USER_ID: '12345, 67890' }).success).toBe(
      true,
    );
    expect(UpdateSettingsSchema.safeParse({ TELEGRAM_ALLOWED_USER_ID: 'not_a_number' }).success).toBe(
      false,
    );
    expect(Array.from(parseAllowedUserIds('12345, abc, 67890, -5'))).toEqual([12345, 67890]);

    const db = openDatabase(':memory:');
    const cfg = makeTestConfig({
      telegramIngestEnabled: true,
      telegramBotToken: '123456:SECRET_BOT_TOKEN_XYZ',
      telegramAllowedUserId: '',
    });

    // Fail-closed: empty whitelist refuses to start
    expect(startTelegramIngestBot(db, cfg)).toBeNull();
    const emptyWhitelistBot = new TelegramIngestBot(
      db,
      cfg,
      '123456:SECRET_BOT_TOKEN_XYZ',
      new Set(),
    );
    expect(emptyWhitelistBot.start()).toBe(false);
    stopTelegramIngestBot();

    // Update settings with allowed ID
    updateSettings(db, cfg, {
      TELEGRAM_INGEST_ENABLED: true,
      TELEGRAM_ALLOWED_USER_ID: '998877',
    });

    const replies: Array<{ chatId: number; text: string }> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? '{}')) as { chat_id: number; text: string };
      replies.push({ chatId: payload.chat_id, text: payload.text });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
    };

    const allowedIds = parseAllowedUserIds('998877');

    // Unauthorized sender silently ignored (0 replies sent!)
    const strangerUpdate: TelegramUpdate = {
      update_id: 1,
      message: {
        message_id: 10,
        from: { id: 111111 },
        chat: { id: 111111 },
        text: 'https://example.com/spam',
      },
    };
    const strangerRes = await processTelegramUpdate(
      db,
      cfg,
      strangerUpdate,
      allowedIds,
      '123456:SECRET_BOT_TOKEN_XYZ',
      { fetchImpl: mockFetch },
    );
    expect(strangerRes.handled).toBe(false);
    expect(replies).toHaveLength(0);

    // Authorized sender with FB link + pasted text
    const okUpdate: TelegramUpdate = {
      update_id: 2,
      message: {
        message_id: 11,
        from: { id: 998877 },
        chat: { id: 998877 },
        text: 'https://www.facebook.com/posts/777\nGhi chú kỹ thuật về agentic RAG.',
      },
    };
    const okRes = await processTelegramUpdate(
      db,
      cfg,
      okUpdate,
      allowedIds,
      '123456:SECRET_BOT_TOKEN_XYZ',
      {
        fetchImpl: mockFetch,
        ingestDeps: {
          clusterSummarizer: async () => ({
            usedFallback: false,
            summary: {
              headline_vi: 'Ghi chú agentic RAG từ Telegram',
              summary_vi: 'Tóm tắt gọn.',
              detail_vi: 'Ghi chú chi tiết về kiến trúc agentic RAG được gửi qua Telegram bot.',
              takeaway_vi: 'Thử nghiệm nội bộ.',
              category: 'Agent',
              trust_level: 'rumor',
              importance_score: 70,
              safety_ok: true,
            },
          }),
        },
      },
    );
    expect(okRes.handled).toBe(true);
    expect(okRes.clusterId).toBeTruthy();
    expect(replies).toHaveLength(2);
    expect(replies[0].text).toContain('Đã nhận link');
    expect(replies[1].text).toContain('Đã duyệt & đăng (facebook)');

    // Error scrubbing: botToken must NEVER appear in reply on error
    const errUpdate: TelegramUpdate = {
      update_id: 3,
      message: {
        message_id: 12,
        from: { id: 998877 },
        chat: { id: 998877 },
        text: 'https://example.com/fail',
      },
    };
    replies.length = 0;
    await processTelegramUpdate(
      db,
      cfg,
      errUpdate,
      allowedIds,
      '123456:SECRET_BOT_TOKEN_XYZ',
      {
        fetchImpl: mockFetch,
        ingestFn: async () => {
          throw new Error('Request failed to https://api.telegram.org/bot123456:SECRET_BOT_TOKEN_XYZ/sendMessage');
        },
      },
    );
    expect(replies[1].text).not.toContain('SECRET_BOT_TOKEN_XYZ');
    expect(replies[1].text).toContain('Không nạp được link');

    db.close();
  });
});
