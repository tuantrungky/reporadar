import type Database from 'better-sqlite3';
import {
  extractUrlFromText,
  ingestManualNewsLink,
  type ManualIngestDeps,
  type ManualIngestResult,
} from '../../../worker/news/ingest.js';
import { assertPublicHttpUrl, SafeFetchError } from '../../../worker/news/safe-fetch.js';
import {
  buildPublicNewsSnapshot,
  publishNewsSnapshotToVercel,
} from '../../../worker/publish/news.js';
import { scrubBotToken } from '../../../worker/telegram-broadcast.js';
import type { AppConfig } from './config.js';
import {
  executeNewsSyncRun,
  executeSyncRun,
  getNewsSyncStatus,
  isRepoSyncRunning,
} from './scheduler.js';
import { getEffectiveConfig } from './settings.js';

const START_HELP_TEXT = [
  'RepoRadar Bot sẵn sàng:',
  '• Gửi link bất kỳ (YouTube, Reddit, blog, FB/X kèm đoạn trích) → lưu vào mục Quan tâm',
  '• /quet — Quét Tin tức AI mới ngay trên NAS',
  '• /sync — Đồng bộ Repo (GoodAIList + GitHub)',
  '• /status — Xem trạng thái hệ thống & số tin hiện có',
  '• /help — Xem hướng dẫn lệnh',
].join('\n');
const NO_URL_TEXT =
  'Không tìm thấy URL hợp lệ trong tin nhắn. Gửi link http/https (có thể kèm đoạn trích cho FB/X).';
const SSRF_TEXT = 'Liên kết bị từ chối vì không hợp lệ hoặc thuộc mạng nội bộ (SSRF).';
const ACK_TEXT = 'Đã nhận link, đang tóm tắt (ưu tiên P1)...';
const MAX_ERROR_LEN = 320;
const MAX_BACKOFF_MS = 30_000;

export function parseAllowedUserIds(raw: string | undefined | null): Set<number> {
  const out = new Set<number>();
  if (typeof raw !== 'string' || raw.trim() === '') return out;
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!/^\d+$/.test(trimmed)) continue;
    const value = Number(trimmed);
    if (!Number.isSafeInteger(value) || value <= 0) continue;
    out.add(value);
  }
  return out;
}

export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from?: { id: number; username?: string; first_name?: string };
    chat: { id: number; type?: string };
    text?: string;
    caption?: string;
  };
}

export interface TelegramBotDeps {
  fetchImpl?: typeof fetch;
  ingestFn?: typeof ingestManualNewsLink;
  ingestDeps?: ManualIngestDeps;
  triggerNewsSyncFn?: () => Promise<{
    publishedCount: number;
    pendingCount: number;
    clustersCreated: number;
    sourcesFailed: number;
  }>;
  triggerRepoSyncFn?: () => Promise<unknown>;
}

export interface ProcessUpdateResult {
  handled: boolean;
  ignoredReason?: string;
  clusterId?: string;
}

function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function sendTelegramPlainReply(
  botToken: string,
  chatId: number,
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const token = typeof botToken === 'string' ? botToken.trim() : '';
  if (!token || !Number.isFinite(chatId)) return false;
  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.warn(`[telegram-bot] sendMessage HTTP ${res.status}`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`[telegram-bot] sendMessage lỗi: ${scrubBotToken(errText(err), token)}`);
    return false;
  }
}

export async function processTelegramUpdate(
  db: Database.Database,
  baseConfig: AppConfig,
  update: TelegramUpdate,
  allowedIds: Set<number>,
  botToken: string,
  deps: TelegramBotDeps = {},
): Promise<ProcessUpdateResult> {
  const msg = update?.message;
  const fromId = msg?.from?.id;

  // Strict whitelist: silently ignore unauthorized or empty updates without replying.
  if (!msg || typeof fromId !== 'number' || !allowedIds.has(fromId)) {
    return { handled: false, ignoredReason: 'unauthorized_or_empty' };
  }

  const rawText = (msg.text ?? msg.caption ?? '').trim();
  const chatId = typeof msg.chat?.id === 'number' ? msg.chat.id : Number.NaN;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const reply = async (text: string): Promise<boolean> =>
    Number.isFinite(chatId)
      ? sendTelegramPlainReply(botToken, chatId, text, fetchImpl)
      : false;

  const cmd = /^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s|$)/i.exec(rawText)?.[1]?.toLowerCase() ?? null;

  if (cmd === 'start' || cmd === 'help') {
    await reply(START_HELP_TEXT);
    return { handled: true };
  }

  if (cmd === 'status') {
    const nowIso = new Date().toISOString();
    const newsStatus = getNewsSyncStatus();
    const repoRunning = isRepoSyncRunning();
    const countRow = (region: 'intl' | 'vn', status: 'published' | 'pending'): number => {
      try {
        const r = db
          .prepare(
            `SELECT COUNT(*) AS c FROM news_clusters
             WHERE COALESCE(region, 'intl') = ? AND status = ? AND COALESCE(is_interest, 0) = 0
               AND (expires_at IS NULL OR expires_at >= ?)`,
          )
          .get(region, status, nowIso) as { c: number };
        return Number(r?.c ?? 0);
      } catch {
        return 0;
      }
    };
    const lines = [
      'Trạng thái RepoRadar NAS:',
      `• Quét tin: ${newsStatus.running ? `Đang chạy (${newsStatus.phase})` : 'Đang nghỉ'}`,
      `• Sync repo: ${repoRunning ? 'Đang chạy' : 'Đang nghỉ'}`,
      `• Quốc tế: ${countRow('intl', 'published')} đã đăng · ${countRow('intl', 'pending')} chờ duyệt`,
      `• Việt Nam: ${countRow('vn', 'published')} đã đăng · ${countRow('vn', 'pending')} chờ duyệt`,
    ];
    await reply(lines.join('\n'));
    return { handled: true };
  }

  if (cmd === 'quet') {
    if (getNewsSyncStatus().running) {
      await reply('Đang có lượt quét Tin tức AI khác đang chạy trên NAS.');
      return { handled: true };
    }
    await reply('Đang bắt đầu quét Tin tức AI trên NAS… Tôi sẽ báo khi xong.');
    const runNews =
      deps.triggerNewsSyncFn ??
      (() => executeNewsSyncRun(db, baseConfig, { trigger: 'manual' }));
    void runNews()
      .then((res) =>
        reply(
          `Quét tin hoàn tất: ${res.clustersCreated} cụm (${res.publishedCount} đã đăng, ${res.pendingCount} chờ duyệt, ${res.sourcesFailed} nguồn lỗi).`,
        ),
      )
      .catch((err) => {
        const safeErr = truncate(scrubBotToken(errText(err), botToken), MAX_ERROR_LEN);
        return reply(`Quét tin gặp lỗi: ${safeErr}`);
      });
    return { handled: true };
  }

  if (cmd === 'sync') {
    if (isRepoSyncRunning()) {
      await reply('Đang có lượt đồng bộ Repo khác đang chạy trên NAS.');
      return { handled: true };
    }
    await reply('Đang bắt đầu đồng bộ Repo (GoodAIList + GitHub) trên NAS…');
    const runRepo =
      deps.triggerRepoSyncFn ?? (() => executeSyncRun(db, baseConfig, 'manual'));
    void runRepo()
      .then(() => reply('Đồng bộ Repo đã hoàn tất trên NAS.'))
      .catch((err) => {
        const safeErr = truncate(scrubBotToken(errText(err), botToken), MAX_ERROR_LEN);
        return reply(`Đồng bộ Repo gặp lỗi: ${safeErr}`);
      });
    return { handled: true };
  }

  const { url, remainingText } = extractUrlFromText(rawText);
  if (!url) {
    await reply(NO_URL_TEXT);
    return { handled: true };
  }

  try {
    assertPublicHttpUrl(url);
  } catch (err) {
    const reason = err instanceof SafeFetchError ? err.message : 'invalid_url';
    console.warn(`[telegram-bot] từ chối URL từ ${fromId}: ${scrubBotToken(reason, botToken)}`);
    await reply(SSRF_TEXT);
    return { handled: true };
  }

  await reply(ACK_TEXT);

  try {
    const effective = getEffectiveConfig(db, baseConfig);
    const ingest = deps.ingestFn ?? ingestManualNewsLink;
    const res: ManualIngestResult = await ingest(
      db,
      {
        url,
        pastedText: remainingText || undefined,
        submittedBy: String(fromId),
        submittedVia: 'telegram',
      },
      {
        summarizeOptions: {
          baseUrl: effective.strataBaseUrl,
          model: effective.strataModel,
          readTimeoutMs: effective.strataReadTimeoutMs,
          maxTokens: effective.strataMaxTokens,
        },
        ...deps.ingestDeps,
      },
    );

    const warning = res.warning ? `\nLưu ý: ${res.warning}` : '';
    let vercelNote = '';
    if (
      res.status === 'published' &&
      effective.vercelAutoPublish &&
      effective.vercelPublishUrl &&
      effective.vercelPublishToken
    ) {
      try {
        const snapshot = buildPublicNewsSnapshot(db, {
          tz: effective.tz,
          scheduleTimes: [],
          extraSecrets: [
            effective.githubToken,
            effective.agentBridgeToken,
            effective.webhookUrl,
            effective.authPass,
            effective.vercelPublishToken,
            effective.telegramBotToken ?? '',
          ],
        });
        const pubRes = await publishNewsSnapshotToVercel(
          snapshot,
          effective.vercelPublishUrl,
          effective.vercelPublishToken,
        );
        vercelNote = pubRes.ok
          ? '\nĐã tự động xuất bản lên Vercel.'
          : `\nChưa đẩy được lên Vercel: ${pubRes.error ?? 'lỗi'}`;
      } catch {
        vercelNote = '\nChưa đẩy được lên Vercel (lỗi kết nối).';
      }
    }
    const statusLabel =
      res.status === 'published'
        ? 'Đã duyệt & đăng'
        : res.status === 'hidden'
          ? 'Đã ẩn (không đạt an toàn)'
          : 'Đã lưu vào Chờ duyệt';
    await reply(
      `${statusLabel} (${res.platform}): ${res.headlineVi}${vercelNote}${warning}`,
    );

    return { handled: true, clusterId: res.clusterId };
  } catch (err) {
    const safeErr = truncate(scrubBotToken(errText(err), botToken), MAX_ERROR_LEN);
    console.warn(`[telegram-bot] ingest lỗi: ${safeErr}`);
    await reply(`Không nạp được link: ${safeErr}`);
    return { handled: true };
  }
}

export class TelegramIngestBot {
  private readonly db: Database.Database;
  private readonly baseConfig: AppConfig;
  private readonly botToken: string;
  private readonly allowedIds: Set<number>;
  private readonly deps: TelegramBotDeps;
  private running = false;
  private offset = 0;
  private abortController: AbortController | null = null;

  constructor(
    db: Database.Database,
    baseConfig: AppConfig,
    botToken: string,
    allowedIds: Set<number>,
    deps: TelegramBotDeps = {},
  ) {
    this.db = db;
    this.baseConfig = baseConfig;
    this.botToken = typeof botToken === 'string' ? botToken.trim() : '';
    this.allowedIds = allowedIds ?? new Set<number>();
    this.deps = deps;
  }

  isRunning(): boolean {
    return this.running;
  }

  getOffset(): number {
    return this.offset;
  }

  start(): boolean {
    if (this.running) return true;

    // FAIL-CLOSED: never start polling without botToken + non-empty allowedIds.
    if (!this.botToken || this.allowedIds.size === 0) {
      console.warn(
        '[telegram-bot] không khởi động long-polling: thiếu bot token hoặc whitelist rỗng (fail-closed)',
      );
      return false;
    }

    this.running = true;
    const ac = new AbortController();
    this.abortController = ac;
    void this.pollLoop(ac);
    return true;
  }

  stop(): void {
    this.running = false;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }

  private async pollLoop(ac: AbortController): Promise<void> {
    const fetchImpl = this.deps.fetchImpl ?? fetch;
    const token = this.botToken;
    let backoffMs = 1_000;

    while (this.running && !ac.signal.aborted) {
      const url = `https://api.telegram.org/bot${token}/getUpdates?timeout=25&offset=${this.offset}&allowed_updates=${encodeURIComponent('["message"]')}`;
      try {
        const res = await fetchImpl(url, { signal: ac.signal });
        if (!res.ok) throw new Error(`getUpdates HTTP ${res.status}`);

        const payload = (await res.json()) as {
          ok?: boolean;
          result?: TelegramUpdate[];
        };

        backoffMs = 1_000;
        if (!payload?.ok || !Array.isArray(payload.result)) continue;

        for (const update of payload.result) {
          if (typeof update?.update_id === 'number') {
            this.offset = Math.max(this.offset, update.update_id + 1);
          }
          try {
            await processTelegramUpdate(
              this.db,
              this.baseConfig,
              update,
              this.allowedIds,
              token,
              this.deps,
            );
          } catch (err) {
            console.warn(
              `[telegram-bot] xử lý update lỗi: ${scrubBotToken(errText(err), token)}`,
            );
          }
        }
      } catch (err) {
        if (ac.signal.aborted || !this.running) break;
        backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
        console.warn(
          `[telegram-bot] long-polling lỗi: ${scrubBotToken(errText(err), token)}; thử lại sau ${backoffMs}ms`,
        );
        await sleep(backoffMs, ac.signal);
      }
    }

    this.running = false;
    if (this.abortController === ac) this.abortController = null;
  }
}

let activeBot: TelegramIngestBot | null = null;

export function startTelegramIngestBot(
  db: Database.Database,
  baseConfig: AppConfig,
): TelegramIngestBot | null {
  stopTelegramIngestBot();

  const effective = getEffectiveConfig(db, baseConfig);
  if (!effective.telegramIngestEnabled) return null;

  const token = (effective.telegramBotToken ?? '').trim();
  const allowedIds = parseAllowedUserIds(effective.telegramAllowedUserId);

  // FAIL-CLOSED: refuse startup if token or allowedIds missing.
  if (!token || allowedIds.size === 0) {
    console.warn(
      '[telegram-bot] bỏ qua khởi động bot: thiếu token hoặc TELEGRAM_ALLOWED_USER_ID (fail-closed)',
    );
    return null;
  }

  const bot = new TelegramIngestBot(db, baseConfig, token, allowedIds);
  if (!bot.start()) return null;

  activeBot = bot;
  return bot;
}

export function stopTelegramIngestBot(): void {
  if (activeBot) {
    activeBot.stop();
    activeBot = null;
  }
}
