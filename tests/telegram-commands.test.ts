import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase, runMigrations } from '../apps/api/src/db.js';
import {
  processTelegramUpdate,
  registerTelegramBotCommands,
  TELEGRAM_BOT_COMMANDS,
  type TelegramUpdate,
} from '../apps/api/src/telegram-bot.js';

const BOT_TOKEN = '123456:BOT_SECRET_TOKEN';
const ALLOWED = new Set([12345]);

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
    vercelPublishUrl: 'https://rradarr.vercel.app/api/publish',
    vercelPublishToken: 'tok-vercel-secret',
    vercelAutoPublish: false,
    telegramBotToken: BOT_TOKEN,
    telegramChannelId: '-1001',
    telegramBroadcastEnabled: false,
    telegramIngestEnabled: true,
    telegramAllowedUserId: '12345',
    obsidianEnabled: true,
    obsidianApiUrl: 'http://10.170.112.115:27123',
    obsidianApiKey: 'obs-secret-key',
    obsidianVaultFolder: 'RepoRadar',
    ...overrides,
  };
}

function makeMockFetch(replies: string[]): typeof fetch {
  return (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
    replies.push(String(payload.text ?? ''));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;
}

function send(text: string, userId = 12345, updateId = 1): TelegramUpdate {
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      from: { id: userId, first_name: 'Tester' },
      chat: { id: userId, type: 'private' },
      text,
    },
  };
}

function insertCluster(
  db: ReturnType<typeof openDatabase>,
  opts: {
    id: string;
    headline: string;
    summary?: string;
    region?: 'intl' | 'vn';
    status?: string;
    isInterest?: number;
    score?: number;
    tags?: string[];
  },
) {
  const now = new Date();
  const nowIso = now.toISOString();
  const futureIso = new Date(now.getTime() + 7 * 86_400_000).toISOString();
  db.prepare(
    `INSERT INTO news_clusters (
      id, region, is_interest, headline_vi, summary_vi, detail_vi, takeaway_vi,
      category, trust_level, importance_score, safety_ok, is_ai_slop_media,
      primary_media_type, source_links_json, status, expires_at, created_at, updated_at, tags_json
    ) VALUES (?, ?, ?, ?, ?, '', '', 'AI', 'multi_source', ?, 1, 0, 'article', '[]', ?, ?, ?, ?, ?)`,
  ).run(
    opts.id,
    opts.region ?? 'intl',
    opts.isInterest ?? 0,
    opts.headline,
    opts.summary ?? 'Tóm tắt thử nghiệm.',
    opts.score ?? 75,
    opts.status ?? 'pending',
    futureIso,
    nowIso,
    nowIso,
    JSON.stringify(opts.tags ?? []),
  );
}

function insertRepo(
  db: ReturnType<typeof openDatabase>,
  opts: {
    id: string;
    fullName: string;
    description?: string;
    category?: string;
    stars?: number;
    stars1d?: number;
    release?: string | null;
  },
) {
  const [owner, name] = opts.fullName.split('/');
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO repos (
      id, full_name, owner, name, github_url, description, artifact_type, layer,
      category, country, license, latest_release_tag, release_status, user_status,
      rank, rank_delta, stars, stars_1d, stars_1d_pct, stars_7d, stars_7d_pct,
      forks, is_new_badge, first_seen_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'app', 'application', ?, 'US', 'MIT', ?, 'new', 'unread', 1, 0, ?, ?, 5.0, 0, 0, 10, 1, ?, ?)`,
  ).run(
    opts.id,
    opts.fullName,
    owner ?? 'owner',
    name ?? opts.id,
    `https://github.com/${opts.fullName}`,
    opts.description ?? 'Mô tả repo AI',
    opts.category ?? 'Agents',
    opts.release ?? null,
    opts.stars ?? 1000,
    opts.stars1d ?? 50,
    nowIso,
    nowIso,
  );
}

describe('Telegram Bot slash commands', () => {
  it('silently ignores strangers on every slash command', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const replies: string[] = [];
    const fetchImpl = makeMockFetch(replies);

    for (const cmd of ['/help', '/publish', '/stop', '/duyet', '/an abc1', '/top', '/tim ai', '/obsidian']) {
      const res = await processTelegramUpdate(db, makeConfig(), send(cmd, 99999), ALLOWED, BOT_TOKEN, {
        fetchImpl,
      });
      expect(res.handled).toBe(false);
      expect(res.ignoredReason).toBe('unauthorized_or_empty');
    }
    expect(replies).toHaveLength(0);
    db.close();
  });

  it('/help and /start list every slash command', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const replies: string[] = [];
    const fetchImpl = makeMockFetch(replies);

    await processTelegramUpdate(db, makeConfig(), send('/help'), ALLOWED, BOT_TOKEN, { fetchImpl });
    await processTelegramUpdate(db, makeConfig(), send('/start'), ALLOWED, BOT_TOKEN, { fetchImpl });

    for (const reply of replies) {
      for (const cmd of [
        '/help',
        '/start',
        '/status',
        '/quet',
        '/sync',
        '/publish',
        '/stop',
        '/duyet',
        '/an',
        '/top',
        '/tim',
        '/obsidian',
      ]) {
        expect(reply).toContain(cmd);
      }
    }
    db.close();
  });

  it('/status includes bulk task and queue info', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const replies: string[] = [];
    const fetchImpl = makeMockFetch(replies);

    await processTelegramUpdate(db, makeConfig(), send('/status'), ALLOWED, BOT_TOKEN, { fetchImpl });
    expect(replies[0]).toContain('Trạng thái RepoRadar NAS');
    expect(replies[0]).toContain('Tác vụ hàng loạt');
    expect(replies[0]).toContain('Hàng đợi repo');
    db.close();
  });

  it('/publish reports status, scrubs secrets, and warns when unconfigured', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const replies: string[] = [];
    const fetchImpl = makeMockFetch(replies);

    const publishAllFn = vi.fn(async () => ({
      news: { ok: true },
      repos: { ok: false, error: 'HTTP 500 tok-vercel-secret 123456:BOT_SECRET_TOKEN' },
    }));
    await processTelegramUpdate(db, makeConfig(), send('/publish'), ALLOWED, BOT_TOKEN, {
      fetchImpl,
      publishAllFn,
    });
    expect(publishAllFn).toHaveBeenCalledTimes(1);
    expect(replies[0]).toContain('Kết quả xuất bản Vercel:');
    expect(replies[0]).toContain('Tin tức: OK');
    expect(replies[0]).not.toContain('tok-vercel-secret');
    expect(replies[0]).not.toContain('BOT_SECRET_TOKEN');

    replies.length = 0;
    await processTelegramUpdate(
      db,
      makeConfig({ vercelPublishUrl: '', vercelPublishToken: '' }),
      send('/publish'),
      ALLOWED,
      BOT_TOKEN,
      { fetchImpl },
    );
    expect(replies[0]).toContain('Chưa cấu hình VERCEL_PUBLISH_URL hoặc VERCEL_PUBLISH_TOKEN');
    db.close();
  });

  it('/stop handles idle state and cancels queued analysis_jobs', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const replies: string[] = [];
    const fetchImpl = makeMockFetch(replies);

    await processTelegramUpdate(db, makeConfig(), send('/stop'), ALLOWED, BOT_TOKEN, { fetchImpl });
    expect(replies[0]).toBe('Hiện không có tác vụ nào đang chạy hoặc trong hàng đợi để dừng.');

    insertRepo(db, { id: 'repo-1', fullName: 'acme/agent-kit' });
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO analysis_jobs (id, repo_id, engine, mode, status, priority, error, created_at, updated_at)
       VALUES ('job-1', 'repo-1', 'strata', 'full', 'queued', 2, NULL, ?, ?)`,
    ).run(nowIso, nowIso);

    replies.length = 0;
    await processTelegramUpdate(db, makeConfig(), send('/stop'), ALLOWED, BOT_TOKEN, { fetchImpl });
    expect(replies[0]).toBe('Đã gửi yêu cầu dừng: 1 job hàng đợi repo.');
    const job = db.prepare('SELECT status FROM analysis_jobs WHERE id = ?').get('job-1') as {
      status: string;
    };
    expect(job.status).toBe('failed');
    db.close();
  });

  it('/duyet lists pending, approves by short/full id, handles ambiguous/missing, and /an hides', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const replies: string[] = [];
    const fetchImpl = makeMockFetch(replies);

    // Empty pending
    await processTelegramUpdate(db, makeConfig(), send('/duyet'), ALLOWED, BOT_TOKEN, { fetchImpl });
    expect(replies[0]).toContain('Hiện không có tin nào đang chờ duyệt.');

    insertCluster(db, {
      id: 'clu-alpha-00001111',
      headline: 'Ra mắt Qwen 4 mã nguồn mở',
      region: 'intl',
      status: 'pending',
      score: 90,
    });
    insertCluster(db, {
      id: 'clu-alpha-00002222',
      headline: 'Cập nhật MCP mới',
      region: 'vn',
      status: 'pending',
      score: 80,
    });

    // List pending
    replies.length = 0;
    await processTelegramUpdate(db, makeConfig(), send('/duyet'), ALLOWED, BOT_TOKEN, { fetchImpl });
    expect(replies[0]).toContain('[00001111]');
    expect(replies[0]).toContain('[00002222]');

    // Ambiguous prefix
    replies.length = 0;
    await processTelegramUpdate(db, makeConfig(), send('/duyet clu-alpha'), ALLOWED, BOT_TOKEN, {
      fetchImpl,
    });
    expect(replies[0]).toContain('khớp nhiều bài viết');

    // Missing id
    replies.length = 0;
    await processTelegramUpdate(db, makeConfig(), send('/duyet notfound99'), ALLOWED, BOT_TOKEN, {
      fetchImpl,
    });
    expect(replies[0]).toContain('Không tìm thấy bài viết');

    // Approve by short suffix
    replies.length = 0;
    const approveRes = await processTelegramUpdate(
      db,
      makeConfig(),
      send('/duyet 00001111'),
      ALLOWED,
      BOT_TOKEN,
      { fetchImpl },
    );
    expect(approveRes.clusterId).toBe('clu-alpha-00001111');
    expect(replies[0]).toContain('Đã duyệt & đăng');
    const c1 = db.prepare('SELECT status FROM news_clusters WHERE id = ?').get('clu-alpha-00001111') as {
      status: string;
    };
    expect(c1.status).toBe('published');

    // /an syntax check
    replies.length = 0;
    await processTelegramUpdate(db, makeConfig(), send('/an'), ALLOWED, BOT_TOKEN, { fetchImpl });
    expect(replies[0]).toContain('Cú pháp: /an <id>');

    // /an by short suffix
    replies.length = 0;
    const hideRes = await processTelegramUpdate(
      db,
      makeConfig(),
      send('/an 00002222'),
      ALLOWED,
      BOT_TOKEN,
      { fetchImpl },
    );
    expect(hideRes.clusterId).toBe('clu-alpha-00002222');
    expect(replies[0]).toContain('Đã ẩn tin');
    const c2 = db.prepare('SELECT status FROM news_clusters WHERE id = ?').get('clu-alpha-00002222') as {
      status: string;
    };
    expect(c2.status).toBe('hidden');
    db.close();
  });

  it('/top excludes interest items and shows latest published news + repos', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const replies: string[] = [];
    const fetchImpl = makeMockFetch(replies);

    insertCluster(db, {
      id: 'clu-pub-11112222',
      headline: 'Tin AI đã đăng công khai',
      status: 'published',
      isInterest: 0,
      score: 88,
    });
    insertCluster(db, {
      id: 'clu-int-33334444',
      headline: 'Link Quan tâm riêng',
      status: 'published',
      isInterest: 1,
      score: 99,
    });
    insertRepo(db, {
      id: 'repo-top-1',
      fullName: 'openai/codex-cli',
      stars: 25000,
      stars1d: 320,
      release: 'v1.2.0',
    });

    await processTelegramUpdate(db, makeConfig(), send('/top'), ALLOWED, BOT_TOKEN, { fetchImpl });
    expect(replies[0]).toContain('Top Tin tức đã đăng mới nhất:');
    expect(replies[0]).toContain('Tin AI đã đăng công khai');
    expect(replies[0]).not.toContain('Link Quan tâm riêng');
    expect(replies[0]).toContain('Top Repo cập nhật gần nhất:');
    expect(replies[0]).toContain('openai/codex-cli');
    expect(replies[0]).toContain('v1.2.0');
    db.close();
  });

  it('/tim searches news (including tags) and repos, and escapes LIKE wildcards', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const replies: string[] = [];
    const fetchImpl = makeMockFetch(replies);

    await processTelegramUpdate(db, makeConfig(), send('/tim'), ALLOWED, BOT_TOKEN, { fetchImpl });
    expect(replies[0]).toContain('Cú pháp: /tim <từ khóa>');

    insertCluster(db, {
      id: 'clu-qwen-1',
      headline: 'Hướng dẫn chạy model local',
      status: 'published',
      tags: ['qwen4', 'strata'],
    });
    insertRepo(db, {
      id: 'repo-qwen-1',
      fullName: 'QwenLM/Qwen4',
      description: 'Open weights LLM',
      category: 'Models',
    });

    replies.length = 0;
    await processTelegramUpdate(db, makeConfig(), send('/tim qwen4'), ALLOWED, BOT_TOKEN, { fetchImpl });
    expect(replies[0]).toContain('Kết quả tìm "qwen4"');
    expect(replies[0]).toContain('Hướng dẫn chạy model local');
    expect(replies[0]).toContain('QwenLM/Qwen4');

    // Wildcard `%` must NOT match everything
    replies.length = 0;
    await processTelegramUpdate(db, makeConfig(), send('/tim %'), ALLOWED, BOT_TOKEN, { fetchImpl });
    expect(replies[0]).toContain('Không tìm thấy tin hoặc repo nào khớp');
    db.close();
  });

  it('/obsidian syncs via hook, scrubs key on error, and warns when unconfigured', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const replies: string[] = [];
    const fetchImpl = makeMockFetch(replies);

    const syncObsidianFn = vi.fn(async () => ({
      total: 3,
      synced: 2,
      failed: 1,
      error: 'Bearer obs-secret-key timeout',
    }));
    await processTelegramUpdate(db, makeConfig(), send('/obsidian'), ALLOWED, BOT_TOKEN, {
      fetchImpl,
      syncObsidianFn,
    });
    expect(syncObsidianFn).toHaveBeenCalledTimes(1);
    expect(replies[0]).toContain('Đồng bộ Obsidian: 2/3 bài thành công, 1 lỗi.');
    expect(replies[0]).not.toContain('obs-secret-key');

    replies.length = 0;
    await processTelegramUpdate(
      db,
      makeConfig({ obsidianApiUrl: '', obsidianApiKey: '' }),
      send('/obsidian'),
      ALLOWED,
      BOT_TOKEN,
      { fetchImpl },
    );
    expect(replies[0]).toContain('Chưa cấu hình OBSIDIAN_API_URL hoặc OBSIDIAN_API_KEY');
    db.close();
  });

  it('handles unknown slash command and keeps plain non-URL text fallback', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const replies: string[] = [];
    const fetchImpl = makeMockFetch(replies);

    await processTelegramUpdate(db, makeConfig(), send('/khongtontai'), ALLOWED, BOT_TOKEN, {
      fetchImpl,
    });
    expect(replies[0]).toBe('Lệnh không hợp lệ: /khongtontai. Gửi /help để xem toàn bộ danh sách lệnh.');

    replies.length = 0;
    await processTelegramUpdate(db, makeConfig(), send('xin chao'), ALLOWED, BOT_TOKEN, {
      fetchImpl,
    });
    expect(replies[0]).toContain('Không tìm thấy URL hợp lệ');
    db.close();
  });

  it('registerTelegramBotCommands posts all commands to /setMyCommands and scrubs token on error', async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const okFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: String(init?.body ?? '') });
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    }) as typeof fetch;

    const ok = await registerTelegramBotCommands(BOT_TOKEN, okFetch);
    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://api.telegram.org/bot${BOT_TOKEN}/setMyCommands`);
    const parsed = JSON.parse(calls[0].body) as { commands: Array<{ command: string }> };
    expect(parsed.commands).toHaveLength(20);
    expect(parsed.commands.map((c) => c.command)).toEqual(
      TELEGRAM_BOT_COMMANDS.map((c) => c.command),
    );
    expect(parsed.commands.map((c) => c.command)).toEqual([
      'help',
      'status',
      'quet',
      'sync',
      'publish',
      'stop',
      'duyet',
      'an',
      'top',
      'tim',
      'obsidian',
      'nguon',
      'themnguon',
      'batnguon',
      'tatnguon',
      'lich',
      'tomtatlai',
      'phantich',
      'kichban',
      'tuan',
    ]);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const failFetch = (async () => {
        throw new Error(`network fail https://api.telegram.org/bot${BOT_TOKEN}/setMyCommands`);
      }) as typeof fetch;
      const failed = await registerTelegramBotCommands(BOT_TOKEN, failFetch);
      expect(failed).toBe(false);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(String(warnSpy.mock.calls[0]?.[0] ?? '')).not.toContain('BOT_SECRET_TOKEN');
    } finally {
      warnSpy.mockRestore();
    }

    expect(await registerTelegramBotCommands('   ', okFetch)).toBe(false);
  });
});
