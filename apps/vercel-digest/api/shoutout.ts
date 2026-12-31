import crypto from 'node:crypto';
import { list, put } from '@vercel/blob';
import { z } from 'zod';
import { safeCompareBearerToken } from './_lib/auth.js';
import {
  handleAdminSyncGet,
  handleCommentPost,
  handleEngageGet,
  handleEngagePost,
  handleModeratePost,
  type EngagementDeps,
} from './_lib/engagement.js';
import { PublicUiPolicySchema, type PublicUiPolicy } from './_lib/schema.js';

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

export interface ShoutoutPostDeps {
  listBlobs?: typeof list;
  putBlob?: typeof put;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
  skipRateLimit?: boolean;
}

const RATE_WINDOW_MS = 15 * 60_000;
const RATE_MAX = 3;
const DEDUPE_WINDOW_MS = 30 * 60_000;
const TELEGRAM_COOLDOWN_MS = 20_000;
const rateHits = new Map<string, number[]>();

function normalizeMsg(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const prev = (rateHits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (prev.length >= RATE_MAX) return false;
  prev.push(now);
  rateHits.set(ip, prev);
  return true;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function readStoredShoutouts(
  listFn: typeof list = list,
  fetchFn: typeof fetch = fetch,
): Promise<StoredShoutout[]> {
  try {
    const listing = await listFn({ prefix: 'shoutouts/latest.json', limit: 3 });
    const blob = listing.blobs.find((b) => b.pathname === 'shoutouts/latest.json');
    if (!blob) return [];
    const res = await fetchFn(blob.url, { cache: 'no-store' });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    return Array.isArray(data) ? (data as StoredShoutout[]) : [];
  } catch {
    return [];
  }
}

async function readUiPolicy(
  listFn: typeof list = list,
  fetchFn: typeof fetch = fetch,
): Promise<PublicUiPolicy | null> {
  try {
    const listing = await listFn({ prefix: 'config/ui-policy.json', limit: 3 });
    const blob = listing.blobs.find((b) => b.pathname === 'config/ui-policy.json');
    if (!blob) return null;
    const res = await fetchFn(blob.url, { cache: 'no-store' });
    if (!res.ok) return null;
    const parsed = PublicUiPolicySchema.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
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
    return json({ ok: false, error: 'Unauthorized' }, 401);
  }
  const listFn = deps.listBlobs ?? list;
  const fetchFn = deps.fetchImpl ?? fetch;
  const items = await readStoredShoutouts(listFn, fetchFn);
  return json({ ok: true, items, total: items.length });
}

export async function GET(request: Request): Promise<Response> {
  return handleShoutoutGet(request);
}

export async function handleShoutoutPost(
  request: Request,
  deps: ShoutoutPostDeps = {},
): Promise<Response> {
  const env = deps.env ?? process.env;
  const listFn = deps.listBlobs ?? list;
  const putFn = deps.putBlob ?? put;
  const fetchFn = deps.fetchImpl ?? fetch;

  if (!deps.skipRateLimit) {
    const forwarded = request.headers.get('x-forwarded-for');
    const ip = (forwarded ? forwarded.split(',')[0]?.trim() : '') || 'unknown';
    if (!checkRateLimit(ip)) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Bạn gửi quá nhanh. Vui lòng thử lại sau ít phút.' }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Retry-After': '900',
          },
        },
      );
    }
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const parsed = ShoutoutSchema.safeParse(raw);
  if (!parsed.success) {
    return json(
      { ok: false, error: parsed.error.issues[0]?.message || 'Nội dung không hợp lệ.' },
      400,
    );
  }

  if (parsed.data.website && parsed.data.website.trim().length > 0) {
    return json({ ok: true, id: 'ignored', saved_blob: false, telegram_sent: false });
  }

  const trimmedMessage = parsed.data.message.trim();
  const urlCount = (trimmedMessage.match(/(?:https?:\/\/|t\.me\/)/gi) ?? []).length;
  if (urlCount > 1) {
    return json({ ok: false, error: 'Góp ý không được chứa quá 1 liên kết.' }, 400);
  }

  const nowMs = Date.now();
  const hasBlob = Boolean(deps.listBlobs || env.BLOB_READ_WRITE_TOKEN);
  const [existing, policy] = hasBlob
    ? await Promise.all([readStoredShoutouts(listFn, fetchFn), readUiPolicy(listFn, fetchFn)])
    : [[], null];

  if (policy?.footer_shoutout === false) {
    return json({ ok: false, error: 'Tính năng góp ý nhanh hiện đang tắt.' }, 403);
  }

  const norm = normalizeMsg(trimmedMessage);
  const dup = existing.find((it) => {
    const t = Date.parse(it.created_at);
    return Number.isFinite(t) && nowMs - t < DEDUPE_WINDOW_MS && normalizeMsg(it.message) === norm;
  });
  if (dup) {
    return json({ ok: true, id: dup.id, duplicate: true, saved_blob: false, telegram_sent: false });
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
  if (Boolean(deps.putBlob || env.BLOB_READ_WRITE_TOKEN)) {
    try {
      const next = [entry, ...existing].slice(0, 200);
      const putOpts = {
        access: 'public' as const,
        allowOverwrite: true,
        addRandomSuffix: false,
        contentType: 'application/json; charset=utf-8',
      };
      await putFn('shoutouts/latest.json', JSON.stringify(next), putOpts);
      savedBlob = true;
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

  return json(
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
