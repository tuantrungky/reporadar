import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { runNewsDeepDive, type NewsDeepAnalysis } from '../../../worker/news/deep-dive.js';
import {
  isYoutubeHandlePageUrl,
  normalizeRedditTopOrHotUrl,
  resolveYoutubeChannelFeedUrl,
} from '../../../worker/news/fetchers/index.js';
import {
  extractUrlFromText,
  ingestManualNewsLink,
  type ManualIngestDeps,
  type ManualIngestResult,
} from '../../../worker/news/ingest.js';
import { assertPublicHttpUrl, SafeFetchError } from '../../../worker/news/safe-fetch.js';
import {
  applyHybridImportanceScore,
  summarizeNewsClusterWithStrata,
  type NewsClusterSummary,
} from '../../../worker/news/summarizer.js';
import type { NewsSourceKind, NewsTrustLevel } from '../../../worker/news/types.js';
import {
  buildNewsObsidianNote,
  putObsidianVaultNote,
} from '../../../worker/obsidian/export.js';
import {
  buildPublicDigestSnapshot,
  publishSnapshotToVercel,
} from '../../../worker/publish/exporter.js';
import {
  buildPublicNewsSnapshot,
  publishNewsSnapshotToVercel,
} from '../../../worker/publish/news.js';
import { buildWeeklyDigest } from '../../../worker/publish/weekly.js';
import { scrubBotToken } from '../../../worker/telegram-broadcast.js';
import {
  buildCineticNewsBrief,
  buildMultiNewsCineticBrief,
  type BuildCineticNewsInput,
} from '../../../worker/video/cinetic-brief.js';
import type { AppConfig } from './config.js';
import { getNewsBulkTaskStatus, requestNewsBulkTaskStop } from './news-routes.js';
import { cancelAllActiveJobs } from './queue.js';
import {
  executeNewsSyncRun,
  executeSyncRun,
  getNewsSyncStatus,
  isRepoSyncRunning,
  requestNewsSyncStop,
  requestRepoSyncStop,
  startNewsScheduler,
  startSyncScheduler,
} from './scheduler.js';
import { formatCronScheduleTimes, getEffectiveConfig, updateSettings } from './settings.js';

const START_HELP_TEXT = [
  'RepoRadar Bot — Danh sách toàn bộ lệnh "/":',
  '• /help — Liệt kê toàn bộ lệnh "/" và hướng dẫn sử dụng',
  '• /start — Mở hướng dẫn nhanh',
  '• /status — Xem trạng thái NAS (quét tin, sync repo, hàng loạt, số tin)',
  '• /quet — Quét Tin tức AI mới ngay trên NAS',
  '• /sync — Đồng bộ Repo (GoodAIList + GitHub)',
  '• /publish — Đẩy snapshot Tin tức & Repo mới nhất lên Vercel',
  '• /stop — Dừng quét tin, sync repo, tác vụ hàng loạt & hủy hàng đợi phân tích',
  '• /duyet — Xem 5 tin chờ duyệt gần nhất (kèm mã id ngắn)',
  '• /duyet <id> — Duyệt & đăng tin chờ duyệt (nhận id đầy đủ hoặc tiền/hậu tố)',
  '• /an <id> — Ẩn tin theo id (nhận id đầy đủ hoặc tiền/hậu tố)',
  '• /top — Xem top 5 tin đã đăng & top 5 repo mới nhất',
  '• /tim <từ khóa> — Tìm kiếm nhanh trong Tin tức & Repo trên NAS',
  '• /obsidian — Đồng bộ tối đa 20 tin đã đăng gần nhất sang Obsidian',
  '• /nguon — Liệt kê nguồn tin (bật/tắt, khu vực, mã id)',
  '• /themnguon <url> [intl|vn] — Thêm nguồn RSS / YouTube @handle / Reddit',
  '• /batnguon <id> | /tatnguon <id> — Bật hoặc tắt nguồn tin theo id/tên',
  '• /lich [news|repo] [HH:MM ...] — Xem hoặc đổi lịch quét tự động',
  '• /tomtatlai <id> — Chạy lại AI tóm tắt cho 1 bài viết',
  '• /phantich <id> — Chạy AI phân tích sâu (Deep Dive + SWOT) cho 1 bài',
  '• /kichban <id1> [id2 ...] — Xuất kịch bản video Cinetic + SRT (1–5 tin)',
  '• /tuan [số ngày] — Xem tổng kết tuần (top tin QT/VN, repo tăng sao, chủ đề nổi bật)',
  '• Gửi link http/https bất kỳ (YouTube, Reddit, blog, FB/X kèm đoạn trích) → lưu vào mục Quan tâm',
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
  publishAllFn?: () => Promise<{
    news?: { ok: boolean; error?: string };
    repos?: { ok: boolean; error?: string };
  }>;
  syncObsidianFn?: () => Promise<{
    total: number;
    synced: number;
    failed: number;
    error?: string;
  }>;
  resummarizeClusterFn?: (clusterId: string) => Promise<{
    ok: boolean;
    headline_vi: string;
    importance_score: number;
    usedFallback?: boolean;
    error?: string;
  }>;
  deepDiveClusterFn?: (clusterId: string) => Promise<NewsDeepAnalysis>;
  youtubeResolveFn?: typeof resolveYoutubeChannelFeedUrl;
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

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

function scrubSecrets(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.trim()) {
      out = scrubBotToken(out, s.trim());
    }
  }
  return out;
}

function safeJsonArray<T>(raw: unknown): T[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function safeJsonObject<T extends Record<string, unknown>>(raw: unknown): T | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as T) : null;
  } catch {
    return null;
  }
}

function shortClusterId(id: string): string {
  return id.length <= 12 ? id : id.slice(-8);
}

interface MatchedCluster {
  id: string;
  headline_vi: string;
  status: string;
}

function resolveClusterByIdOrShortId(
  db: Database.Database,
  rawId: string,
): { cluster: MatchedCluster | null; error?: string } {
  const token = rawId.trim().split(/\s+/)[0] ?? '';
  if (!token) {
    return { cluster: null, error: 'Vui lòng nhập mã id bài viết.' };
  }
  const exact = db
    .prepare('SELECT id, headline_vi, status FROM news_clusters WHERE id = ?')
    .get(token) as MatchedCluster | undefined;
  if (exact) return { cluster: exact };

  if (token.length < 4) {
    return { cluster: null, error: `Mã id quá ngắn ("${token}"). Vui lòng nhập tối thiểu 4 ký tự.` };
  }

  const escaped = escapeLike(token);
  const matches = db
    .prepare(
      `SELECT id, headline_vi, status FROM news_clusters
       WHERE id LIKE ? ESCAPE '\\' OR id LIKE ? ESCAPE '\\'
       ORDER BY updated_at DESC
       LIMIT 2`,
    )
    .all(`${escaped}%`, `%${escaped}`) as MatchedCluster[];

  if (matches.length === 1) return { cluster: matches[0] };
  if (matches.length > 1) {
    return { cluster: null, error: `Mã "${token}" khớp nhiều bài viết. Vui lòng nhập id dài hơn.` };
  }
  return { cluster: null, error: `Không tìm thấy bài viết với id "${token}".` };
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

  const cmdMatch = /^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i.exec(rawText);
  const cmd = cmdMatch?.[1]?.toLowerCase() ?? null;
  const cmdArg = (cmdMatch?.[2] ?? '').trim();

  if (cmd === 'start' || cmd === 'help') {
    await reply(START_HELP_TEXT);
    return { handled: true };
  }

  if (cmd === 'status') {
    const nowIso = new Date().toISOString();
    const newsStatus = getNewsSyncStatus();
    const repoRunning = isRepoSyncRunning();
    const bulkStatus = getNewsBulkTaskStatus();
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
    let queuedJobs = 0;
    let runningJobs = 0;
    try {
      const qRow = db
        .prepare(`SELECT COUNT(*) AS c FROM analysis_jobs WHERE status = 'queued'`)
        .get() as { c: number };
      const rRow = db
        .prepare(`SELECT COUNT(*) AS c FROM analysis_jobs WHERE status = 'running'`)
        .get() as { c: number };
      queuedJobs = Number(qRow?.c ?? 0);
      runningJobs = Number(rRow?.c ?? 0);
    } catch {
      // Ignore if legacy DB lacks analysis_jobs
    }
    const lines = [
      'Trạng thái RepoRadar NAS:',
      `• Quét tin: ${newsStatus.running ? `Đang chạy (${newsStatus.phase})` : 'Đang nghỉ'}`,
      `• Sync repo: ${repoRunning ? 'Đang chạy' : 'Đang nghỉ'}`,
      `• Tác vụ hàng loạt: ${
        bulkStatus.running
          ? `Đang chạy (${bulkStatus.kind} ${bulkStatus.currentIndex}/${bulkStatus.total})`
          : 'Đang nghỉ'
      }`,
      `• Hàng đợi repo: ${queuedJobs} chờ · ${runningJobs} đang chạy`,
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

  if (cmd === 'publish') {
    const effective = getEffectiveConfig(db, baseConfig);
    const secrets = [botToken, effective.vercelPublishToken, effective.telegramBotToken ?? ''];

    if (deps.publishAllFn) {
      try {
        const res = await deps.publishAllFn();
        const newsLine = res.news
          ? res.news.ok
            ? '• Tin tức: OK'
            : `• Tin tức: Lỗi (${truncate(scrubSecrets(res.news.error ?? 'lỗi', secrets), 140)})`
          : '• Tin tức: Bỏ qua';
        const repoLine = res.repos
          ? res.repos.ok
            ? '• Repo: OK'
            : `• Repo: Lỗi (${truncate(scrubSecrets(res.repos.error ?? 'lỗi', secrets), 140)})`
          : '• Repo: Bỏ qua';
        await reply(['Kết quả xuất bản Vercel:', newsLine, repoLine].join('\n'));
      } catch (err) {
        const safeErr = truncate(scrubSecrets(errText(err), secrets), MAX_ERROR_LEN);
        await reply(`Xuất bản Vercel gặp lỗi: ${safeErr}`);
      }
      return { handled: true };
    }

    const publishUrl = (effective.vercelPublishUrl ?? '').trim();
    const publishToken = (effective.vercelPublishToken ?? '').trim();
    if (!publishUrl || !publishToken) {
      await reply('Chưa cấu hình VERCEL_PUBLISH_URL hoặc VERCEL_PUBLISH_TOKEN trên NAS.');
      return { handled: true };
    }

    const extraSecrets = [
      effective.githubToken,
      effective.agentBridgeToken,
      effective.webhookUrl,
      effective.authPass,
      publishToken,
      effective.telegramBotToken ?? '',
    ];

    let newsLine = '• Tin tức: Lỗi';
    try {
      const newsSnap = buildPublicNewsSnapshot(db, {
        tz: effective.tz,
        scheduleTimes: formatCronScheduleTimes(effective.newsCron ?? ''),
        extraSecrets,
      });
      const newsRes = await publishNewsSnapshotToVercel(
        newsSnap,
        publishUrl,
        publishToken,
        fetchImpl,
      );
      newsLine = newsRes.ok
        ? '• Tin tức: Đã xuất bản lên Vercel'
        : `• Tin tức: Lỗi (${truncate(scrubSecrets(newsRes.error ?? 'lỗi', secrets), 140)})`;
    } catch (err) {
      newsLine = `• Tin tức: Lỗi (${truncate(scrubSecrets(errText(err), secrets), 140)})`;
    }

    let repoLine = '• Repo: Lỗi';
    try {
      const repoSnap = buildPublicDigestSnapshot(db, {
        tz: effective.tz,
        scheduleTimes: formatCronScheduleTimes(effective.syncCron),
        extraSecrets,
      });
      const repoRes = await publishSnapshotToVercel(
        repoSnap,
        publishUrl,
        publishToken,
        fetchImpl,
      );
      repoLine = repoRes.ok
        ? '• Repo: Đã xuất bản lên Vercel'
        : `• Repo: Lỗi (${truncate(scrubSecrets(repoRes.error ?? 'lỗi', secrets), 140)})`;
    } catch (err) {
      repoLine = `• Repo: Lỗi (${truncate(scrubSecrets(errText(err), secrets), 140)})`;
    }

    await reply(['Kết quả xuất bản Vercel:', newsLine, repoLine].join('\n'));
    return { handled: true };
  }

  if (cmd === 'stop') {
    const newsStop = requestNewsSyncStop();
    const repoStop = requestRepoSyncStop();
    const bulkStop = requestNewsBulkTaskStop();
    let cancelledJobs = 0;
    try {
      cancelledJobs = cancelAllActiveJobs(db).cancelled;
    } catch {
      cancelledJobs = 0;
    }

    const stopped: string[] = [];
    if (newsStop.wasRunning) stopped.push('quét tin AI');
    if (repoStop.wasRunning) stopped.push('đồng bộ repo');
    if (bulkStop.wasRunning) stopped.push('tác vụ hàng loạt');
    if (cancelledJobs > 0) stopped.push(`${cancelledJobs} job hàng đợi repo`);

    if (stopped.length === 0) {
      await reply('Hiện không có tác vụ nào đang chạy hoặc trong hàng đợi để dừng.');
    } else {
      await reply(`Đã gửi yêu cầu dừng: ${stopped.join(', ')}.`);
    }
    return { handled: true };
  }

  if (cmd === 'duyet') {
    if (!cmdArg) {
      const nowIso = new Date().toISOString();
      const rows = db
        .prepare(
          `SELECT id, region, importance_score, headline_vi
           FROM news_clusters
           WHERE status = 'pending' AND (expires_at IS NULL OR expires_at >= ?)
           ORDER BY importance_score DESC, updated_at DESC
           LIMIT 5`,
        )
        .all(nowIso) as Array<{
        id: string;
        region: string;
        importance_score: number;
        headline_vi: string;
      }>;

      if (rows.length === 0) {
        await reply('Hiện không có tin nào đang chờ duyệt.');
        return { handled: true };
      }

      const lines = [
        `Tin đang chờ duyệt (top ${rows.length}):`,
        ...rows.map((r) => {
          const regionTag = r.region === 'vn' ? 'VN' : 'QT';
          const score = Math.round(Number(r.importance_score ?? 0));
          return `• [${shortClusterId(r.id)}] (${regionTag} · ${score}) ${truncate(r.headline_vi, 90)}`;
        }),
        'Dùng /duyet <id> để đăng hoặc /an <id> để ẩn.',
      ];
      await reply(truncate(lines.join('\n'), 3800));
      return { handled: true };
    }

    const { cluster, error } = resolveClusterByIdOrShortId(db, cmdArg);
    if (!cluster) {
      await reply(error ?? 'Không tìm thấy bài viết.');
      return { handled: true };
    }
    if (cluster.status === 'published') {
      await reply(`Tin này đã ở trạng thái đã đăng: ${truncate(cluster.headline_vi, 120)}`);
      return { handled: true, clusterId: cluster.id };
    }
    db.prepare(`UPDATE news_clusters SET status = 'published', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      cluster.id,
    );
    await reply(
      `Đã duyệt & đăng [${shortClusterId(cluster.id)}]: ${truncate(cluster.headline_vi, 140)}\nDùng /publish để đẩy lên Vercel.`,
    );
    return { handled: true, clusterId: cluster.id };
  }

  if (cmd === 'an') {
    if (!cmdArg) {
      await reply('Cú pháp: /an <id> (xem mã id bằng /duyet hoặc /top).');
      return { handled: true };
    }
    const { cluster, error } = resolveClusterByIdOrShortId(db, cmdArg);
    if (!cluster) {
      await reply(error ?? 'Không tìm thấy bài viết.');
      return { handled: true };
    }
    db.prepare(`UPDATE news_clusters SET status = 'hidden', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      cluster.id,
    );
    await reply(`Đã ẩn tin [${shortClusterId(cluster.id)}]: ${truncate(cluster.headline_vi, 140)}`);
    return { handled: true, clusterId: cluster.id };
  }

  if (cmd === 'top') {
    const nowIso = new Date().toISOString();
    const newsRows = db
      .prepare(
        `SELECT id, region, importance_score, headline_vi
         FROM news_clusters
         WHERE status = 'published' AND COALESCE(is_interest, 0) = 0
           AND (expires_at IS NULL OR expires_at >= ?)
         ORDER BY created_at DESC, importance_score DESC
         LIMIT 5`,
      )
      .all(nowIso) as Array<{
      id: string;
      region: string;
      importance_score: number;
      headline_vi: string;
    }>;

    const repoRows = db
      .prepare(
        `SELECT full_name, stars, stars_1d, latest_release_tag
         FROM repos
         ORDER BY last_seen_at DESC, stars_1d DESC, stars DESC
         LIMIT 5`,
      )
      .all() as Array<{
      full_name: string;
      stars: number;
      stars_1d: number;
      latest_release_tag: string | null;
    }>;

    const lines: string[] = ['Top Tin tức đã đăng mới nhất:'];
    if (newsRows.length === 0) {
      lines.push('• (Chưa có tin đã đăng)');
    } else {
      for (const r of newsRows) {
        const regionTag = r.region === 'vn' ? 'VN' : 'QT';
        const score = Math.round(Number(r.importance_score ?? 0));
        lines.push(
          `• [${shortClusterId(r.id)}] (${regionTag} · ${score}) ${truncate(r.headline_vi, 90)}`,
        );
      }
    }

    lines.push('', 'Top Repo cập nhật gần nhất:');
    if (repoRows.length === 0) {
      lines.push('• (Chưa có repo nào)');
    } else {
      for (const r of repoRows) {
        const rel = r.latest_release_tag ? ` · ${r.latest_release_tag}` : '';
        const gain = r.stars_1d > 0 ? ` (+${r.stars_1d})` : '';
        lines.push(`• ${r.full_name} — ${r.stars}★${gain}${rel}`);
      }
    }

    await reply(truncate(lines.join('\n'), 3800));
    return { handled: true };
  }

  if (cmd === 'tim') {
    if (!cmdArg) {
      await reply('Cú pháp: /tim <từ khóa> (ví dụ: /tim qwen)');
      return { handled: true };
    }
    const pattern = `%${escapeLike(cmdArg)}%`;
    const newsRows = db
      .prepare(
        `SELECT id, region, status, headline_vi
         FROM news_clusters
         WHERE status != 'hidden'
           AND (headline_vi LIKE ? ESCAPE '\\' OR summary_vi LIKE ? ESCAPE '\\' OR COALESCE(tags_json, '') LIKE ? ESCAPE '\\')
         ORDER BY updated_at DESC
         LIMIT 5`,
      )
      .all(pattern, pattern, pattern) as Array<{
      id: string;
      region: string;
      status: string;
      headline_vi: string;
    }>;

    const repoRows = db
      .prepare(
        `SELECT full_name, stars, category
         FROM repos
         WHERE full_name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\'
         ORDER BY stars DESC
         LIMIT 5`,
      )
      .all(pattern, pattern, pattern) as Array<{
      full_name: string;
      stars: number;
      category: string;
    }>;

    if (newsRows.length === 0 && repoRows.length === 0) {
      await reply(`Không tìm thấy tin hoặc repo nào khớp "${truncate(cmdArg, 60)}".`);
      return { handled: true };
    }

    const lines: string[] = [`Kết quả tìm "${truncate(cmdArg, 40)}":`];
    if (newsRows.length > 0) {
      lines.push('Tin tức:');
      for (const r of newsRows) {
        const tag = r.region === 'vn' ? 'VN' : 'QT';
        const st = r.status === 'pending' ? 'chờ' : 'đăng';
        lines.push(`• [${shortClusterId(r.id)}] (${tag} · ${st}) ${truncate(r.headline_vi, 90)}`);
      }
    }
    if (repoRows.length > 0) {
      if (newsRows.length > 0) lines.push('');
      lines.push('Repo:');
      for (const r of repoRows) {
        lines.push(`• ${r.full_name} — ${r.stars}★ (${r.category})`);
      }
    }
    await reply(truncate(lines.join('\n'), 3800));
    return { handled: true };
  }

  if (cmd === 'obsidian') {
    const effective = getEffectiveConfig(db, baseConfig);
    const secrets = [botToken, effective.obsidianApiKey ?? ''];

    if (deps.syncObsidianFn) {
      try {
        const res = await deps.syncObsidianFn();
        const errPart = res.error
          ? `\nLỗi gần nhất: ${truncate(scrubSecrets(res.error, secrets), 160)}`
          : '';
        await reply(
          `Đồng bộ Obsidian: ${res.synced}/${res.total} bài thành công${res.failed > 0 ? `, ${res.failed} lỗi` : ''}.${errPart}`,
        );
      } catch (err) {
        await reply(
          `Đồng bộ Obsidian gặp lỗi: ${truncate(scrubSecrets(errText(err), secrets), MAX_ERROR_LEN)}`,
        );
      }
      return { handled: true };
    }

    const apiUrl = (effective.obsidianApiUrl ?? '').trim();
    const apiKey = (effective.obsidianApiKey ?? '').trim();
    const vaultFolder = effective.obsidianVaultFolder ?? 'RepoRadar';
    if (!apiUrl || !apiKey) {
      await reply('Chưa cấu hình OBSIDIAN_API_URL hoặc OBSIDIAN_API_KEY trong Cài đặt NAS.');
      return { handled: true };
    }

    const rows = db
      .prepare(
        `SELECT * FROM news_clusters
         WHERE status = 'published'
         ORDER BY updated_at DESC
         LIMIT 20`,
      )
      .all() as Array<Record<string, unknown>>;

    if (rows.length === 0) {
      await reply('Không có tin đã đăng nào để đồng bộ sang Obsidian.');
      return { handled: true };
    }

    let synced = 0;
    let failed = 0;
    let firstError = '';
    for (const row of rows) {
      const id = String(row.id);
      const note = buildNewsObsidianNote(
        {
          id,
          region: row.region === 'vn' ? 'vn' : 'intl',
          is_interest: Number(row.is_interest ?? 0) !== 0,
          submitted_via: row.submitted_via ? String(row.submitted_via) : null,
          headline_vi: String(row.headline_vi ?? ''),
          summary_vi: String(row.summary_vi ?? ''),
          detail_vi: String(row.detail_vi ?? ''),
          key_points: safeJsonArray<string>(row.key_points_json).map(String),
          opportunities: safeJsonArray<string>(row.opportunities_json).map(String),
          takeaway_vi: String(row.takeaway_vi ?? ''),
          category: String(row.category ?? 'AI'),
          trust_level: String(row.trust_level ?? 'multi_source'),
          importance_score: Number(row.importance_score ?? 0),
          source_links: safeJsonArray<{
            title: string;
            url: string;
            source_name?: string;
            kind?: string;
          }>(row.source_links_json),
          comments_discussion: safeJsonObject(row.comments_discussion_json) as {
            tom_tat_y_kien?: string;
            dong_thuan?: string[];
            phan_bien?: string[];
            meo_thuc_te?: string[];
          } | null,
          created_at: row.created_at ? String(row.created_at) : undefined,
          updated_at: row.updated_at ? String(row.updated_at) : undefined,
        },
        vaultFolder,
      );
      const putRes = await putObsidianVaultNote(
        { apiUrl, apiKey, vaultFolder, fetchImpl },
        note.path,
        note.markdown,
      );
      if (putRes.ok) {
        synced += 1;
      } else {
        failed += 1;
        if (!firstError && putRes.error) firstError = putRes.error;
      }
    }

    const errPart = firstError
      ? `\nLỗi gần nhất: ${truncate(scrubSecrets(firstError, secrets), 160)}`
      : '';
    await reply(
      `Đồng bộ Obsidian: ${synced}/${rows.length} bài thành công${failed > 0 ? `, ${failed} lỗi` : ''}.${errPart}`,
    );
    return { handled: true };
  }

  if (cmd === 'nguon') {
    const rows = db
      .prepare(
        `SELECT id, name, kind, region, enabled, weight
           FROM news_sources
          ORDER BY enabled DESC, region ASC, name ASC
          LIMIT 25`,
      )
      .all() as Array<{
      id: string;
      name: string;
      kind: string;
      region: string;
      enabled: number;
      weight: number;
    }>;
    if (rows.length === 0) {
      await reply('Chưa có nguồn tin nào trong cơ sở dữ liệu.');
      return { handled: true };
    }
    const lines = [
      `Danh sách nguồn tin (tối đa ${rows.length} nguồn):`,
      ...rows.map((r) => {
        const st = r.enabled ? 'BẬT' : 'TẮT';
        const reg = r.region === 'vn' ? 'VN' : 'QT';
        return `• [${st} · ${reg}] ${r.name} (${r.kind}) — id: ${r.id}`;
      }),
      'Dùng /themnguon <url> [intl|vn], /batnguon <id>, /tatnguon <id>.',
    ];
    await reply(truncate(lines.join('\n'), 3800));
    return { handled: true };
  }

  if (cmd === 'themnguon') {
    const parts = cmdArg.split(/\s+/).filter(Boolean);
    const rawUrl = parts[0] ?? '';
    const rawRegion = (parts[1] ?? '').toLowerCase();
    if (!rawUrl) {
      await reply('Cú pháp: /themnguon <url> [intl|vn]');
      return { handled: true };
    }
    try {
      assertPublicHttpUrl(rawUrl);
    } catch {
      await reply(SSRF_TEXT);
      return { handled: true };
    }

    const region: 'intl' | 'vn' = rawRegion === 'vn' ? 'vn' : 'intl';
    let finalUrl = rawUrl;
    let channelId: string | null = null;
    let kind: NewsSourceKind = region === 'vn' ? 'vn_rss' : 'rss';

    try {
      const host = new URL(rawUrl).hostname.toLowerCase();
      if (host.includes('youtube.com') || host.includes('youtu.be')) {
        kind = 'youtube';
        if (isYoutubeHandlePageUrl(rawUrl) || !rawUrl.includes('feeds/videos.xml')) {
          const resolver = deps.youtubeResolveFn ?? resolveYoutubeChannelFeedUrl;
          const resolved = await resolver(rawUrl, null, { fetchImpl });
          finalUrl = resolved.feedUrl;
          channelId = resolved.channelId;
        }
      } else if (host.includes('reddit.com')) {
        kind = 'reddit';
        finalUrl = normalizeRedditTopOrHotUrl(rawUrl);
      }
    } catch (err) {
      const safeErr = truncate(scrubBotToken(errText(err), botToken), 180);
      await reply(`Không xử lý được URL nguồn: ${safeErr}`);
      return { handled: true };
    }

    let sourceName = finalUrl;
    try {
      const parsed = new URL(rawUrl);
      const seg = parsed.pathname.split('/').filter(Boolean)[0];
      sourceName = seg ? `${parsed.hostname} (${seg})` : parsed.hostname;
    } catch {
      sourceName = rawUrl.slice(0, 60);
    }
    const id = `src-tg-${crypto.createHash('sha256').update(finalUrl).digest('hex').slice(0, 8)}`;
    const nowIso = new Date().toISOString();
    try {
      db.prepare(
        `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, enabled, region, created_at)
         VALUES (?, ?, ?, ?, ?, 1.0, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET enabled = 1, url = excluded.url, region = excluded.region`,
      ).run(id, sourceName.slice(0, 80), kind, finalUrl, channelId, region, nowIso);
      await reply(`Đã thêm nguồn [${region === 'vn' ? 'VN' : 'QT'} · ${kind}]: ${sourceName}\nMã id: ${id}`);
    } catch (err) {
      await reply(`Không lưu được nguồn: ${truncate(scrubBotToken(errText(err), botToken), 180)}`);
    }
    return { handled: true };
  }

  if (cmd === 'batnguon' || cmd === 'tatnguon') {
    const enable = cmd === 'batnguon';
    const token = cmdArg.trim();
    if (!token) {
      await reply(`Cú pháp: /${cmd} <id hoặc tên nguồn>`);
      return { handled: true };
    }
    const escaped = escapeLike(token);
    const exact = db
      .prepare('SELECT id, name FROM news_sources WHERE id = ?')
      .get(token) as { id: string; name: string } | undefined;
    const matches = exact
      ? [exact]
      : (db
          .prepare(
            `SELECT id, name FROM news_sources
              WHERE id LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\'
              LIMIT 2`,
          )
          .all(`%${escaped}%`, `%${escaped}%`) as Array<{ id: string; name: string }>);
    if (matches.length === 0) {
      await reply(`Không tìm thấy nguồn khớp "${truncate(token, 50)}". Dùng /nguon để xem danh sách.`);
      return { handled: true };
    }
    if (matches.length > 1) {
      await reply(`Từ khóa "${truncate(token, 50)}" khớp nhiều nguồn. Vui lòng nhập id chính xác hơn.`);
      return { handled: true };
    }
    const target = matches[0]!;
    db.prepare('UPDATE news_sources SET enabled = ? WHERE id = ?').run(enable ? 1 : 0, target.id);
    await reply(`${enable ? 'Đã BẬT' : 'Đã TẮT'} nguồn: ${target.name} (${target.id})`);
    return { handled: true };
  }

  if (cmd === 'lich') {
    const parts = cmdArg.split(/\s+/).filter(Boolean);
    const effective = getEffectiveConfig(db, baseConfig);
    if (parts.length === 0) {
      const newsTimes = formatCronScheduleTimes(effective.newsCron ?? '30 5 * * *; 1 15 * * *');
      const repoTimes = formatCronScheduleTimes(effective.syncCron);
      await reply(
        [
          'Lịch chạy tự động hiện tại (giờ NAS):',
          `• Tin tức (news): ${newsTimes.join(', ') || effective.newsCron}`,
          `• Repo (repo): ${repoTimes.join(', ') || effective.syncCron}`,
          'Đổi lịch: /lich news 06:00 12:00 18:00 hoặc /lich repo 05:30 15:00',
        ].join('\n'),
      );
      return { handled: true };
    }

    const target = parts[0]!.toLowerCase();
    if (target !== 'news' && target !== 'repo') {
      await reply('Cú pháp: /lich [news|repo] [HH:MM ...] (ví dụ: /lich news 06:00 12:30)');
      return { handled: true };
    }
    const timeTokens = parts.slice(1);
    if (timeTokens.length === 0) {
      await reply(`Cú pháp: /lich ${target} HH:MM [HH:MM ...]`);
      return { handled: true };
    }
    const cronParts: string[] = [];
    for (const t of timeTokens) {
      const m = /^(\d{1,2}):(\d{2})$/.exec(t);
      if (!m) {
        await reply(`Giờ không hợp lệ "${t}". Dùng định dạng 24h HH:MM (ví dụ 06:30).`);
        return { handled: true };
      }
      const hh = Number(m[1]);
      const mm = Number(m[2]);
      if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
        await reply(`Giờ ngoài phạm vi "${t}". Giờ 00-23, phút 00-59.`);
        return { handled: true };
      }
      cronParts.push(`${mm} ${hh} * * *`);
    }
    const nextCron = cronParts.join('; ');
    try {
      if (target === 'news') {
        updateSettings(db, baseConfig, { NEWS_CRON: nextCron });
        startNewsScheduler(db, baseConfig);
      } else {
        updateSettings(db, baseConfig, { SYNC_CRON: nextCron });
        startSyncScheduler(db, baseConfig);
      }
      await reply(`Đã cập nhật lịch ${target}: ${timeTokens.join(', ')} (${nextCron}).`);
    } catch (err) {
      await reply(`Không đổi được lịch: ${truncate(scrubBotToken(errText(err), botToken), 180)}`);
    }
    return { handled: true };
  }

  if (cmd === 'tomtatlai') {
    if (!cmdArg) {
      await reply('Cú pháp: /tomtatlai <id>');
      return { handled: true };
    }
    const { cluster, error } = resolveClusterByIdOrShortId(db, cmdArg);
    if (!cluster) {
      await reply(error ?? 'Không tìm thấy bài viết.');
      return { handled: true };
    }
    await reply(`Đang tóm tắt lại [${shortClusterId(cluster.id)}]…`);
    try {
      if (deps.resummarizeClusterFn) {
        const res = await deps.resummarizeClusterFn(cluster.id);
        if (!res.ok) {
          await reply(`Tóm tắt lại thất bại: ${truncate(scrubBotToken(res.error ?? 'lỗi', botToken), 180)}`);
          return { handled: true, clusterId: cluster.id };
        }
        await reply(
          `Đã tóm tắt lại [${shortClusterId(cluster.id)}] (${res.importance_score}/100${res.usedFallback ? ' · dự phòng' : ''}): ${truncate(res.headline_vi, 120)}`,
        );
        return { handled: true, clusterId: cluster.id };
      }

      const row = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(cluster.id) as Record<string, unknown>;
      const items = db
        .prepare(
          `SELECT ni.*, COALESCE(ns.name, ni.source_id) AS source_name,
                  COALESCE(ns.kind, 'rss') AS source_kind,
                  COALESCE(ns.weight, 1.0) AS source_weight
             FROM news_items ni
             LEFT JOIN news_sources ns ON ns.id = ni.source_id
            WHERE ni.cluster_id = ?`,
        )
        .all(cluster.id) as Array<Record<string, unknown>>;
      const effective = getEffectiveConfig(db, baseConfig);
      const trust = (row.trust_level === 'official' || row.trust_level === 'multi_source'
        ? row.trust_level
        : 'rumor') as NewsTrustLevel;
      const draft = {
        id: cluster.id,
        region: (row.region === 'vn' ? 'vn' : 'intl') as 'intl' | 'vn',
        primary_title: String(row.headline_vi ?? ''),
        primary_media_type: (row.primary_media_type === 'video' ? 'video' : 'article') as 'article' | 'video',
        hero_image_url: row.hero_image_url ? String(row.hero_image_url) : null,
        video_embed_url: row.video_embed_url ? String(row.video_embed_url) : null,
        items: items.map((it) => ({
          id: String(it.id ?? ''),
          source_id: String(it.source_id ?? ''),
          source_name: String(it.source_name ?? ''),
          source_kind: String(it.source_kind ?? 'rss') as NewsSourceKind,
          source_weight: Number(it.source_weight ?? 1.0),
          external_id: null,
          url: String(it.url ?? ''),
          canonical_url: String(it.canonical_url ?? it.url ?? ''),
          title: String(it.title ?? ''),
          summary_raw: String(it.summary_raw ?? ''),
          media_type: (it.media_type === 'video' ? 'video' : 'article') as 'article' | 'video',
          thumbnail_url: it.thumbnail_url ? String(it.thumbnail_url) : null,
          embed_url: it.embed_url ? String(it.embed_url) : null,
          engagement_score: Number(it.engagement_score ?? 0),
          region: (row.region === 'vn' ? 'vn' : 'intl') as 'intl' | 'vn',
          published_at: it.published_at ? String(it.published_at) : null,
          is_manual: Number(it.is_manual ?? 0) === 1,
        })),
        vn_matches: [],
        vn_match_count: 0,
        intl_heat_score: Number(row.importance_score ?? 60),
        vn_gap_estimate: Number(row.vn_gap_estimate ?? 0),
        trust_level: trust,
        is_ai_slop_media: false,
        has_manual_item: items.some((it) => Number(it.is_manual ?? 0) === 1),
        source_links: safeJsonArray<{ title: string; url: string; source_id: string; kind: NewsSourceKind }>(
          row.source_links_json,
        ),
      };
      const sumRes = await summarizeNewsClusterWithStrata(draft, {
        baseUrl: effective.strataBaseUrl,
        model: effective.strataModel,
        readTimeoutMs: effective.strataReadTimeoutMs,
        maxTokens: effective.strataMaxTokens,
        editorialRulesMd: effective.editorialRulesMd,
        fetchImpl,
      });
      const summary: NewsClusterSummary = sumRes.summary;
      const finalScore =
        summary.dang === false ? 0 : applyHybridImportanceScore(summary.importance_score, draft, trust);
      db.prepare(
        `UPDATE news_clusters
            SET headline_vi = ?, summary_vi = ?, detail_vi = ?, takeaway_vi = ?,
                category = ?, importance_score = ?, updated_at = ?
          WHERE id = ?`,
      ).run(
        summary.headline_vi,
        summary.summary_vi,
        summary.detail_vi,
        summary.takeaway_vi,
        summary.category,
        finalScore,
        new Date().toISOString(),
        cluster.id,
      );
      await reply(
        `Đã tóm tắt lại [${shortClusterId(cluster.id)}] (${finalScore}/100${sumRes.usedFallback ? ' · dự phòng' : ''}): ${truncate(summary.headline_vi, 120)}`,
      );
    } catch (err) {
      await reply(`Tóm tắt lại lỗi: ${truncate(scrubBotToken(errText(err), botToken), MAX_ERROR_LEN)}`);
    }
    return { handled: true, clusterId: cluster.id };
  }

  if (cmd === 'phantich') {
    if (!cmdArg) {
      await reply('Cú pháp: /phantich <id>');
      return { handled: true };
    }
    const { cluster, error } = resolveClusterByIdOrShortId(db, cmdArg);
    if (!cluster) {
      await reply(error ?? 'Không tìm thấy bài viết.');
      return { handled: true };
    }
    await reply(`Đang chạy AI phân tích sâu (SWOT) cho [${shortClusterId(cluster.id)}]…`);
    try {
      const effective = getEffectiveConfig(db, baseConfig);
      let da: NewsDeepAnalysis;
      if (deps.deepDiveClusterFn) {
        da = await deps.deepDiveClusterFn(cluster.id);
      } else {
        const row = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(cluster.id) as Record<string, unknown>;
        const items = db
          .prepare('SELECT title, url, summary_raw, media_type, source_id, published_at FROM news_items WHERE cluster_id = ?')
          .all(cluster.id) as Array<{
          title: string;
          url: string;
          summary_raw: string;
          media_type: 'article' | 'video' | 'social_link';
          source_id: string;
          published_at: string | null;
        }>;
        da = await runNewsDeepDive(
          {
            cluster: {
              id: cluster.id,
              headline_vi: String(row.headline_vi ?? ''),
              summary_vi: String(row.summary_vi ?? ''),
              detail_vi: String(row.detail_vi ?? ''),
              takeaway_vi: String(row.takeaway_vi ?? ''),
              category: String(row.category ?? 'AI'),
              trust_level: (row.trust_level === 'official' || row.trust_level === 'multi_source'
                ? row.trust_level
                : 'rumor') as NewsTrustLevel,
              importance_score: Number(row.importance_score ?? 60),
              vn_gap_estimate: row.vn_gap_estimate === null || row.vn_gap_estimate === undefined ? null : Number(row.vn_gap_estimate),
              primary_media_type: (row.primary_media_type === 'video' ? 'video' : row.primary_media_type === 'social_link' ? 'social_link' : 'article') as 'article' | 'video' | 'social_link',
              source_links: safeJsonArray<{ title: string; url: string; source_id: string; kind: string }>(
                row.source_links_json,
              ),
            },
            items,
            readerProfile: effective.readerProfile ?? '',
          },
          {
            baseUrl: effective.strataBaseUrl,
            model: effective.strataModel,
            readTimeoutMs: effective.strataReadTimeoutMs,
            maxTokens: effective.strataMaxTokens,
            fetchImpl,
          },
        );
      }
      db.prepare(
        `UPDATE news_clusters
            SET deep_analysis_json = ?, deep_analyzed_at = ?, deep_engine = ?, updated_at = ?
          WHERE id = ?`,
      ).run(JSON.stringify(da), da.analyzed_at, da.engine, da.analyzed_at, cluster.id);
      await reply(
        [
          `Phân tích sâu [${shortClusterId(cluster.id)}] · Liên quan ${da.muc_do_lien_quan}/100 (${da.engine}):`,
          truncate(da.tom_tat_sau, 400),
          `Hành động đầu tiên: ${da.hanh_dong_de_xuat[0]?.buoc ?? '-'}`,
        ].join('\n'),
      );
    } catch (err) {
      await reply(`Phân tích sâu lỗi: ${truncate(scrubBotToken(errText(err), botToken), MAX_ERROR_LEN)}`);
    }
    return { handled: true, clusterId: cluster.id };
  }

  if (cmd === 'kichban') {
    const ids = cmdArg.split(/\s+/).filter(Boolean).slice(0, 5);
    if (ids.length === 0) {
      await reply('Cú pháp: /kichban <id1> [id2 ... tối đa 5 id]');
      return { handled: true };
    }
    const inputs: BuildCineticNewsInput[] = [];
    for (const rawId of ids) {
      const { cluster, error } = resolveClusterByIdOrShortId(db, rawId);
      if (!cluster) {
        await reply(error ?? `Không tìm thấy bài "${rawId}".`);
        return { handled: true };
      }
      const row = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(cluster.id) as Record<string, unknown>;
      inputs.push({
        id: cluster.id,
        headline_vi: String(row.headline_vi ?? ''),
        summary_vi: String(row.summary_vi ?? ''),
        key_points: safeJsonArray<string>(row.key_points_json).map(String),
        opportunities: safeJsonArray<string>(row.opportunities_json).map(String),
        takeaway_vi: String(row.takeaway_vi ?? ''),
        hero_image_url: row.hero_image_url ? String(row.hero_image_url) : null,
        source_links: safeJsonArray<{ title: string; url: string; source_name?: string }>(row.source_links_json),
        comments_discussion: safeJsonObject(row.comments_discussion_json) as BuildCineticNewsInput['comments_discussion'],
      });
    }
    const brief =
      inputs.length === 1 ? buildCineticNewsBrief(inputs[0]!) : buildMultiNewsCineticBrief(inputs);
    const lines = [
      `Kịch bản Cinetic (${brief.aspectRatio} · ~${brief.totalDurationSec}s · ${inputs.length} tin):`,
      `Tiêu đề: ${brief.titleVi}`,
      '',
      ...brief.scenes.map(
        (sc) => `[${sc.startSec}s–${sc.endSec}s] ${sc.label}: ${truncate(sc.narrationVi, 160)}`,
      ),
      '',
      `TTS gợi ý: ${brief.recommendedTts}`,
    ];
    await reply(truncate(lines.join('\n'), 3800));
    return { handled: true, clusterId: inputs[0]?.id };
  }

  if (cmd === 'tuan') {
    const rawDays = Number.parseInt(cmdArg.trim() || '7', 10);
    const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(30, rawDays)) : 7;
    const effective = getEffectiveConfig(db, baseConfig);
    const digest = buildWeeklyDigest(db, { days, tz: effective.tz });
    const lines = [
      `Tổng kết ${digest.period.days} ngày (${digest.period.from.slice(0, 10)} → ${digest.period.to.slice(0, 10)}):`,
      `• Tin đăng: ${digest.health_metrics.total_published_news} (QT: ${digest.health_metrics.intl_count} · VN: ${digest.health_metrics.vn_count}) · Chờ: ${digest.health_metrics.pending_count}`,
      `• Repo cập nhật: ${digest.health_metrics.repos_seen_count}`,
    ];
    if (digest.trending_tags.length > 0) {
      lines.push(
        `• Chủ đề nóng: ${digest.trending_tags.slice(0, 5).map((t) => `#${t.tag}(${t.count})`).join(' ')}`,
      );
    }
    if (digest.top_intl_news.length > 0) {
      lines.push('', 'Top Quốc tế:');
      for (const n of digest.top_intl_news.slice(0, 4)) {
        lines.push(`• (${n.importance_score}) ${truncate(n.headline_vi, 85)}`);
      }
    }
    if (digest.top_repos.length > 0) {
      lines.push('', 'Top Repo:');
      for (const r of digest.top_repos.slice(0, 4)) {
        lines.push(`• ${r.full_name} — ${r.stars}★ (+${r.stars_7d}/7d)`);
      }
    }
    await reply(truncate(lines.join('\n'), 3800));
    return { handled: true };
  }

  if (cmd !== null) {
    await reply(`Lệnh không hợp lệ: /${cmd}. Gửi /help để xem toàn bộ danh sách lệnh.`);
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

export const TELEGRAM_BOT_COMMANDS: ReadonlyArray<{ command: string; description: string }> = [
  { command: 'help', description: 'Liệt kê toàn bộ lệnh "/" và hướng dẫn' },
  { command: 'status', description: 'Trạng thái NAS, hàng đợi và số tin hiện có' },
  { command: 'quet', description: 'Quét Tin tức AI mới ngay trên NAS' },
  { command: 'sync', description: 'Đồng bộ Repo (GoodAIList + GitHub)' },
  { command: 'publish', description: 'Đẩy snapshot Tin tức & Repo lên Vercel' },
  { command: 'stop', description: 'Dừng quét tin, sync repo, bulk & hàng đợi' },
  { command: 'duyet', description: 'Xem tin chờ duyệt hoặc duyệt nhanh /duyet <id>' },
  { command: 'an', description: 'Ẩn tin theo id (/an <id>)' },
  { command: 'top', description: 'Top 5 tin đã đăng & top 5 repo mới nhất' },
  { command: 'tim', description: 'Tìm nhanh Tin tức & Repo (/tim <từ khóa>)' },
  { command: 'obsidian', description: 'Đồng bộ tối đa 20 tin đã đăng sang Obsidian' },
  { command: 'nguon', description: 'Liệt kê nguồn tin hiện có trên NAS' },
  { command: 'themnguon', description: 'Thêm nguồn RSS/YouTube/Reddit mới' },
  { command: 'batnguon', description: 'Bật nguồn tin theo id hoặc tên' },
  { command: 'tatnguon', description: 'Tắt nguồn tin theo id hoặc tên' },
  { command: 'lich', description: 'Xem hoặc đổi giờ quét tin / sync repo' },
  { command: 'tomtatlai', description: 'Chạy lại AI tóm tắt cho 1 bài viết' },
  { command: 'phantich', description: 'Chạy AI phân tích sâu (SWOT) cho 1 bài' },
  { command: 'kichban', description: 'Xuất kịch bản video Cinetic + SRT (1-5 tin)' },
  { command: 'tuan', description: 'Tổng kết tuần (tin nóng, repo, chủ đề nổi bật)' },
];

export async function registerTelegramBotCommands(
  botToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const token = typeof botToken === 'string' ? botToken.trim() : '';
  if (!token) return false;
  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/setMyCommands`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ commands: TELEGRAM_BOT_COMMANDS }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.warn(`[telegram-bot] setMyCommands HTTP ${res.status}`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`[telegram-bot] setMyCommands lỗi: ${scrubBotToken(errText(err), token)}`);
    return false;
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
    void registerTelegramBotCommands(this.botToken, this.deps.fetchImpl);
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
