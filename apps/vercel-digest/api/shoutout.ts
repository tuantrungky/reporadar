import crypto from 'node:crypto';
import { z } from 'zod';
import { safeCompareBearerToken } from './_lib/auth.js';
import {
  checkBoundedRateLimit,
  escapeHtml,
  extractClientIp,
  handleAdminSyncGet,
  handleCommentPost,
  handleEngageGet,
  handleEngagePost,
  handleModeratePost,
  jsonResponse,
  normalizeMsg,
  readUiPolicySafe,
  type EngagementDeps,
} from './_lib/engagement.js';
import {
  hasAnyStorageConfigured,
  readStorageJson,
  writeStorageText,
  type StorageDeps,
} from './_lib/storage.js';

const ShoutoutSchema = z.object({
  message: z.string().trim().min(2, 'Nội dung tối thiểu 2 ký tự').max(200, 'Tối đa 200 ký tự'),
  author: z.string().trim().max(40).optional(),
  page: z.string().trim().max(60).optional(),
  website: z.string().optional(),
});

interface StoredShoutout {
  id: string;
  author: string;
  message: string;
  source: 'vercel';
  page: string | null;
  created_at: string;
}

export interface ShoutoutPostDeps extends StorageDeps {
  skipRateLimit?: boolean;
}

const RATE_WINDOW_MS = 15 * 60_000;
const RATE_MAX = 3;
const DEDUPE_WINDOW_MS = 30 * 60_000;
const TELEGRAM_COOLDOWN_MS = 20_000;
const rateHits = new Map<string, number[]>();

async function readStoredShoutouts(deps: StorageDeps = {}): Promise<StoredShoutout[]> {
  try {
    const data = await readStorageJson('shoutouts/latest.json', deps);
    return Array.isArray(data) ? (data as StoredShoutout[]) : [];
  } catch {
    return [];
  }
}

export async function handleShoutoutGet(
  request: Request,
  deps: EngagementDeps = {},
): Promise<Response> {
  const url = new URL(request.url);
  const kind = url.searchParams.get('kind');
  if (kind === 'engage') return handleEngageGet(request, deps);
  if (kind === 'admin-sync') return handleAdminSyncGet(request, deps);

  const env = deps.env ?? process.env;
  if (!safeCompareBearerToken(request.headers.get('authorization'), env.PUBLISH_TOKEN)) {
    return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  }
  const items = await readStoredShoutouts(deps);
  return jsonResponse({ ok: true, items, total: items.length });
}

export async function GET(request: Request): Promise<Response> {
  return handleShoutoutGet(request);
}

export async function handleShoutoutPost(
  request: Request,
  deps: ShoutoutPostDeps = {},
): Promise<Response> {
  const env = deps.env ?? process.env;
  const fetchFn = deps.fetchImpl ?? fetch;

  if (!deps.skipRateLimit) {
    const ip = extractClientIp(request);
    if (!checkBoundedRateLimit(rateHits, ip, RATE_WINDOW_MS, RATE_MAX, Date.now())) {
      return jsonResponse(
        { ok: false, error: 'Bạn gửi quá nhanh. Vui lòng thử lại sau ít phút.' },
        429,
        { 'Retry-After': '900' },
      );
    }
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const parsed = ShoutoutSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse(
      { ok: false, error: parsed.error.issues[0]?.message || 'Nội dung không hợp lệ.' },
      400,
    );
  }

  if (parsed.data.website && parsed.data.website.trim().length > 0) {
    return jsonResponse({ ok: true, id: 'ignored', saved_blob: false, telegram_sent: false });
  }

  const trimmedMessage = parsed.data.message.trim();
  const urlCount = (trimmedMessage.match(/(?:https?:\/\/|t\.me\/)/gi) ?? []).length;
  if (urlCount > 1) {
    return jsonResponse({ ok: false, error: 'Góp ý không được chứa quá 1 liên kết.' }, 400);
  }

  const nowMs = Date.now();
  const hasStorage = hasAnyStorageConfigured(deps);
  const [existing, policy] = hasStorage
    ? await Promise.all([readStoredShoutouts(deps), readUiPolicySafe(deps)])
    : [[], null];

  if (policy?.footer_shoutout === false) {
    return jsonResponse({ ok: false, error: 'Tính năng góp ý nhanh hiện đang tắt.' }, 403);
  }

  const norm = normalizeMsg(trimmedMessage);
  const dup = existing.find((it) => {
    const t = Date.parse(it.created_at);
    return Number.isFinite(t) && nowMs - t < DEDUPE_WINDOW_MS && normalizeMsg(it.message) === norm;
  });
  if (dup) {
    return jsonResponse({ ok: true, id: dup.id, duplicate: true, saved_blob: false, telegram_sent: false });
  }

  const entry: StoredShoutout = {
    id: `sh-${crypto.randomUUID().slice(0, 10)}`,
    author: parsed.data.author?.trim() || 'Ẩn danh',
    message: trimmedMessage,
    source: 'vercel',
    page: parsed.data.page?.trim() || null,
    created_at: new Date(nowMs).toISOString(),
  };

  let savedBlob = false;
  if (hasStorage) {
    try {
      const next = [entry, ...existing].slice(0, 200);
      const wRes = await writeStorageText(
        'shoutouts/latest.json',
        JSON.stringify(next),
        { contentType: 'application/json; charset=utf-8' },
        deps,
      );
      savedBlob = wRes.ok;
    } catch {
      savedBlob = false;
    }
  }

  let telegramSent = false;
  let telegramThrottled: 'disabled' | 'no_admin_id' | 'hourly_cap' | 'cooldown' | null = null;
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim();
  // Never fall back to public TELEGRAM_CHANNEL_ID for private reader shoutouts
  const chatId = env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  const tgEnabled =
    policy?.shoutout_telegram_enabled !== undefined
      ? policy.shoutout_telegram_enabled
      : (env.SHOUTOUT_TELEGRAM_ENABLED || 'true').toLowerCase() !== 'false';
  const maxPerHourRaw =
    policy?.shoutout_telegram_max_per_hour !== undefined
      ? policy.shoutout_telegram_max_per_hour
      : Number.parseInt(env.SHOUTOUT_TELEGRAM_MAX_PER_HOUR || '10', 10);
  const maxPerHour = Number.isFinite(maxPerHourRaw)
    ? Math.max(1, Math.min(30, maxPerHourRaw))
    : 10;

  if (!tgEnabled) {
    telegramThrottled = 'disabled';
  } else if (!botToken || !chatId) {
    telegramThrottled = 'no_admin_id';
  } else {
    const recentHour = existing.filter((it) => {
      const t = Date.parse(it.created_at);
      return Number.isFinite(t) && nowMs - t < 60 * 60_000;
    });
    const latestMs = existing[0] ? Date.parse(existing[0].created_at) : 0;
    if (recentHour.length >= maxPerHour) {
      telegramThrottled = 'hourly_cap';
    } else if (Number.isFinite(latestMs) && latestMs > 0 && nowMs - latestMs < TELEGRAM_COOLDOWN_MS) {
      telegramThrottled = 'cooldown';
    } else {
      try {
        const capNote =
          recentHour.length + 1 === maxPerHour
            ? `\n\n<i>(Đã đạt giới hạn ${maxPerHour} thông báo/giờ — góp ý thêm sẽ chỉ lưu Blob.)</i>`
            : '';
        const text = [
          '<b>Góp ý nhanh (T-Radar Public)</b>',
          `Từ: <b>${escapeHtml(entry.author)}</b>${entry.page ? ` · mục ${escapeHtml(entry.page)}` : ''}`,
          '',
          escapeHtml(entry.message) + capNote,
        ].join('\n');
        const tgRes = await fetchFn(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(5000),
          body: JSON.stringify({
            chat_id: chatId,
            text,
            parse_mode: 'HTML',
            disable_web_page_preview: true,
          }),
        });
        telegramSent = tgRes.ok;
      } catch {
        telegramSent = false;
      }
    }
  }

  return jsonResponse(
    {
      ok: true,
      id: entry.id,
      saved_blob: savedBlob,
      telegram_sent: telegramSent,
      ...(telegramThrottled ? { telegram_throttled: telegramThrottled } : {}),
    },
    201,
  );
}

export async function handleShoutoutRoutePost(
  request: Request,
  deps: ShoutoutPostDeps & EngagementDeps = {},
): Promise<Response> {
  const kind = new URL(request.url).searchParams.get('kind');
  if (kind === 'engage') return handleEngagePost(request, deps);
  if (kind === 'comment') return handleCommentPost(request, deps);
  if (kind === 'moderate') return handleModeratePost(request, deps);
  return handleShoutoutPost(request, deps);
}

export async function POST(request: Request): Promise<Response> {
  return handleShoutoutRoutePost(request);
}
