import crypto from 'node:crypto';
import { list, put } from '@vercel/blob';
import { z } from 'zod';
import { safeCompareBearerToken } from './auth.js';
import { PublicUiPolicySchema, type PublicUiPolicy } from './schema.js';

export type EngagementItemType = 'news' | 'repo';
export type EngagementAction = 'view' | 'like' | 'unlike' | 'share' | 'save';
export type ReaderCommentStatus = 'approved' | 'hidden' | 'deleted';

export const EngageActionSchema = z.object({
  item_id: z.string().trim().min(1, 'Thiếu item_id').max(180),
  item_type: z.enum(['news', 'repo']),
  action: z.enum(['view', 'like', 'unlike', 'share', 'save']),
  title: z.string().trim().max(200).optional(),
  category: z.string().trim().max(60).optional(),
  channel: z.string().trim().max(32).optional(),
});

export const ReaderCommentPostSchema = z.object({
  item_id: z.string().trim().min(1, 'Thiếu item_id').max(180),
  item_type: z.enum(['news', 'repo']),
  item_title: z.string().trim().max(200).optional(),
  author: z.string().trim().max(40).optional(),
  message: z.string().trim().min(2, 'Bình luận tối thiểu 2 ký tự').max(500, 'Tối đa 500 ký tự'),
  website: z.string().optional(),
});

export const ModerateCommentSchema = z.object({
  comment_id: z.string().trim().min(1).max(60),
  status: z.enum(['approved', 'hidden', 'deleted']),
});

export interface ItemEngagementStats {
  item_id: string;
  item_type: EngagementItemType;
  title: string;
  category: string;
  views: number;
  likes: number;
  shares: number;
  saves: number;
  comments_count: number;
  updated_at: string;
}

export interface MonthlyEngagementFile {
  period: string; // YYYY-MM (Asia/Ho_Chi_Minh)
  updated_at: string;
  items: Record<string, ItemEngagementStats>;
}

export interface StoredReaderComment {
  id: string;
  item_id: string;
  item_type: EngagementItemType;
  item_title: string;
  author: string;
  message: string;
  source: 'vercel' | 'nas';
  status: ReaderCommentStatus;
  created_at: string;
  updated_at: string;
}

export interface EngagementDeps {
  listBlobs?: typeof list;
  putBlob?: typeof put;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
  skipRateLimit?: boolean;
  nowMs?: number;
}

const ENGAGE_RATE_WINDOW_MS = 10 * 60_000;
const ENGAGE_RATE_MAX = 60;
const COMMENT_RATE_WINDOW_MS = 15 * 60_000;
const COMMENT_RATE_MAX = 3;
const COMMENT_DEDUPE_WINDOW_MS = 30 * 60_000;
const TELEGRAM_COOLDOWN_MS = 20_000;
const COMMENTS_BLOB_PATH = 'comments/latest.json';
const MAX_STORED_COMMENTS = 500;
const PERIOD_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

const engageRateHits = new Map<string, number[]>();
const commentRateHits = new Map<string, number[]>();

export function resetEngagementRateLimitsForTests(): void {
  engageRateHits.clear();
  commentRateHits.clear();
}

function normalizeMsg(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

function extractClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  return (forwarded ? forwarded.split(',')[0]?.trim() : '') || 'unknown';
}

function checkRate(map: Map<string, number[]>, ip: string, windowMs: number, max: number, nowMs: number): boolean {
  const prev = (map.get(ip) ?? []).filter((t) => nowMs - t < windowMs);
  if (prev.length >= max) return false;
  prev.push(nowMs);
  map.set(ip, prev);
  return true;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

function itemKey(itemType: EngagementItemType, itemId: string): string {
  return `${itemType}:${itemId}`;
}

export function currentPeriodVn(nowMs: number = Date.now()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date(nowMs));
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    if (y && m) return `${y}-${m}`;
  } catch {
    // fallback to UTC+7 manual shift
  }
  const shifted = new Date(nowMs + 7 * 3600_000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

function previousPeriod(period: string): string {
  const [yStr, mStr] = period.split('-');
  const y = Number.parseInt(yStr ?? '', 10);
  const m = Number.parseInt(mStr ?? '', 10);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return period;
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

function engagementBlobPath(period: string): string {
  return `stats/engagement-${period}.json`;
}

function emptyMonthly(period: string, nowIso: string): MonthlyEngagementFile {
  return { period, updated_at: nowIso, items: {} };
}

function emptyCounts() {
  return { views: 0, likes: 0, shares: 0, saves: 0, comments_count: 0 };
}

function putJsonOptions() {
  return {
    access: 'public' as const,
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: 'application/json; charset=utf-8',
  };
}

export async function readMonthlyEngagement(
  period: string,
  listFn: typeof list = list,
  fetchFn: typeof fetch = fetch,
  nowIso: string = new Date().toISOString(),
): Promise<MonthlyEngagementFile> {
  if (!PERIOD_REGEX.test(period)) return emptyMonthly(currentPeriodVn(), nowIso);
  const path = engagementBlobPath(period);
  try {
    const listing = await listFn({ prefix: path, limit: 3 });
    const blob = listing.blobs.find((b) => b.pathname === path);
    if (!blob) return emptyMonthly(period, nowIso);
    const res = await fetchFn(blob.url, { cache: 'no-store' });
    if (!res.ok) return emptyMonthly(period, nowIso);
    const raw = (await res.json()) as Partial<MonthlyEngagementFile>;
    if (!raw || typeof raw !== 'object' || !raw.items || typeof raw.items !== 'object') {
      return emptyMonthly(period, nowIso);
    }
    return {
      period: typeof raw.period === 'string' && PERIOD_REGEX.test(raw.period) ? raw.period : period,
      updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : nowIso,
      items: raw.items as Record<string, ItemEngagementStats>,
    };
  } catch {
    return emptyMonthly(period, nowIso);
  }
}

export async function writeMonthlyEngagement(
  period: string,
  data: MonthlyEngagementFile,
  putFn: typeof put = put,
): Promise<boolean> {
  try {
    await putFn(engagementBlobPath(period), JSON.stringify(data), putJsonOptions());
    return true;
  } catch {
    return false;
  }
}

export async function listAvailableEngagementPeriods(
  listFn: typeof list = list,
  nowMs: number = Date.now(),
): Promise<string[]> {
  const cur = currentPeriodVn(nowMs);
  const set = new Set<string>([cur]);
  try {
    const listing = await listFn({ prefix: 'stats/engagement-', limit: 100 });
    for (const b of listing.blobs) {
      const m = b.pathname.match(/^stats\/engagement-(\d{4}-(?:0[1-9]|1[0-2]))\.json$/);
      if (m?.[1]) set.add(m[1]);
    }
  } catch {
    // ignore listing errors
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export async function readStoredComments(
  listFn: typeof list = list,
  fetchFn: typeof fetch = fetch,
): Promise<StoredReaderComment[]> {
  try {
    const listing = await listFn({ prefix: COMMENTS_BLOB_PATH, limit: 3 });
    const blob = listing.blobs.find((b) => b.pathname === COMMENTS_BLOB_PATH);
    if (!blob) return [];
    const res = await fetchFn(blob.url, { cache: 'no-store' });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    return Array.isArray(data) ? (data as StoredReaderComment[]) : [];
  } catch {
    return [];
  }
}

async function writeStoredComments(
  comments: StoredReaderComment[],
  putFn: typeof put = put,
): Promise<boolean> {
  try {
    await putFn(
      COMMENTS_BLOB_PATH,
      JSON.stringify(comments.slice(0, MAX_STORED_COMMENTS)),
      putJsonOptions(),
    );
    return true;
  } catch {
    return false;
  }
}

async function readUiPolicySafe(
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

function ensureItemStats(
  monthly: MonthlyEngagementFile,
  itemId: string,
  itemType: EngagementItemType,
  nowIso: string,
  title?: string,
  category?: string,
): ItemEngagementStats {
  const key = itemKey(itemType, itemId);
  const existing = monthly.items[key];
  if (existing) {
    if (title && !existing.title) existing.title = title;
    if (category && !existing.category) existing.category = category;
    existing.updated_at = nowIso;
    return existing;
  }
  const created: ItemEngagementStats = {
    item_id: itemId,
    item_type: itemType,
    title: title ?? '',
    category: category ?? '',
    views: 0,
    likes: 0,
    shares: 0,
    saves: 0,
    comments_count: 0,
    updated_at: nowIso,
  };
  monthly.items[key] = created;
  return created;
}

export async function handleEngageGet(
  request: Request,
  deps: EngagementDeps = {},
): Promise<Response> {
  const env = deps.env ?? process.env;
  const listFn = deps.listBlobs ?? list;
  const fetchFn = deps.fetchImpl ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const url = new URL(request.url);
  const itemId = url.searchParams.get('id')?.trim() ?? '';
  const itemTypeRaw = url.searchParams.get('item_type')?.trim() ?? 'news';
  const itemType: EngagementItemType | null =
    itemTypeRaw === 'news' || itemTypeRaw === 'repo' ? itemTypeRaw : null;

  if (!itemId || itemId.length > 180 || !itemType) {
    return jsonResponse({ ok: false, error: 'Tham số id hoặc item_type không hợp lệ.' }, 400);
  }

  const hasBlob = Boolean(deps.listBlobs || env.BLOB_READ_WRITE_TOKEN);
  if (!hasBlob) {
    return jsonResponse(
      { ok: true, item_id: itemId, item_type: itemType, counts: emptyCounts(), comments: [] },
      200,
      { 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=60' },
    );
  }

  const period = currentPeriodVn(nowMs);
  const prevPeriod = previousPeriod(period);
  const key = itemKey(itemType, itemId);

  const [curMonthly, prevMonthly, allComments] = await Promise.all([
    readMonthlyEngagement(period, listFn, fetchFn, nowIso),
    readMonthlyEngagement(prevPeriod, listFn, fetchFn, nowIso),
    readStoredComments(listFn, fetchFn),
  ]);

  const curItem = curMonthly.items[key];
  const prevItem = prevMonthly.items[key];
  const approvedComments = allComments.filter(
    (c) => c.item_id === itemId && c.item_type === itemType && c.status === 'approved',
  );

  const counts = {
    views: (curItem?.views ?? 0) + (prevItem?.views ?? 0),
    likes: (curItem?.likes ?? 0) + (prevItem?.likes ?? 0),
    shares: (curItem?.shares ?? 0) + (prevItem?.shares ?? 0),
    saves: (curItem?.saves ?? 0) + (prevItem?.saves ?? 0),
    comments_count: approvedComments.length,
  };

  return jsonResponse(
    {
      ok: true,
      item_id: itemId,
      item_type: itemType,
      counts,
      comments: approvedComments.slice(0, 100),
    },
    200,
    { 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=60' },
  );
}

export async function handleEngagePost(
  request: Request,
  deps: EngagementDeps = {},
): Promise<Response> {
  const env = deps.env ?? process.env;
  const listFn = deps.listBlobs ?? list;
  const putFn = deps.putBlob ?? put;
  const fetchFn = deps.fetchImpl ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (!deps.skipRateLimit) {
    const ip = extractClientIp(request);
    if (!checkRate(engageRateHits, ip, ENGAGE_RATE_WINDOW_MS, ENGAGE_RATE_MAX, nowMs)) {
      return jsonResponse(
        { ok: false, error: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau.' },
        429,
        { 'Retry-After': '600' },
      );
    }
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const parsed = EngageActionSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse(
      { ok: false, error: parsed.error.issues[0]?.message || 'Dữ liệu không hợp lệ.' },
      400,
    );
  }

  const { item_id, item_type, action, title, category } = parsed.data;
  const period = currentPeriodVn(nowMs);
  const hasBlob = Boolean(deps.listBlobs || env.BLOB_READ_WRITE_TOKEN);

  if (!hasBlob) {
    const counts = emptyCounts();
    if (action === 'view') counts.views = 1;
    else if (action === 'like') counts.likes = 1;
    else if (action === 'share') counts.shares = 1;
    else if (action === 'save') counts.saves = 1;
    return jsonResponse({ ok: true, period, counts, saved_blob: false }, 200);
  }

  const monthly = await readMonthlyEngagement(period, listFn, fetchFn, nowIso);
  const stats = ensureItemStats(monthly, item_id, item_type, nowIso, title, category);

  if (action === 'view') stats.views += 1;
  else if (action === 'like') stats.likes += 1;
  else if (action === 'unlike') stats.likes = Math.max(0, stats.likes - 1);
  else if (action === 'share') stats.shares += 1;
  else if (action === 'save') stats.saves += 1;

  monthly.updated_at = nowIso;
  const savedBlob = Boolean(deps.putBlob || env.BLOB_READ_WRITE_TOKEN)
    ? await writeMonthlyEngagement(period, monthly, putFn)
    : false;

  return jsonResponse({
    ok: true,
    period,
    counts: {
      views: stats.views,
      likes: stats.likes,
      shares: stats.shares,
      saves: stats.saves,
      comments_count: stats.comments_count,
    },
    saved_blob: savedBlob,
  });
}

export async function handleCommentPost(
  request: Request,
  deps: EngagementDeps = {},
): Promise<Response> {
  const env = deps.env ?? process.env;
  const listFn = deps.listBlobs ?? list;
  const putFn = deps.putBlob ?? put;
  const fetchFn = deps.fetchImpl ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (!deps.skipRateLimit) {
    const ip = extractClientIp(request);
    if (!checkRate(commentRateHits, ip, COMMENT_RATE_WINDOW_MS, COMMENT_RATE_MAX, nowMs)) {
      return jsonResponse(
        { ok: false, error: 'Bạn gửi bình luận quá nhanh (tối đa 3 bình luận / 15 phút).' },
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

  const parsed = ReaderCommentPostSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse(
      { ok: false, error: parsed.error.issues[0]?.message || 'Nội dung bình luận không hợp lệ.' },
      400,
    );
  }

  // Layer 2: Honeypot trap
  if (parsed.data.website && parsed.data.website.trim().length > 0) {
    return jsonResponse({ ok: true, id: 'ignored', saved_blob: false, telegram_sent: false });
  }

  // Layer 3: Max 1 URL
  const trimmedMessage = parsed.data.message.trim();
  const urlCount = (trimmedMessage.match(/(?:https?:\/\/|t\.me\/)/gi) ?? []).length;
  if (urlCount > 1) {
    return jsonResponse({ ok: false, error: 'Bình luận không được chứa quá 1 liên kết.' }, 400);
  }

  const hasBlob = Boolean(deps.listBlobs || env.BLOB_READ_WRITE_TOKEN);
  const [existingComments, policy] = hasBlob
    ? await Promise.all([readStoredComments(listFn, fetchFn), readUiPolicySafe(listFn, fetchFn)])
    : [[], null];

  // Layer 4: 30-min duplicate check on same item
  const norm = normalizeMsg(trimmedMessage);
  const dup = existingComments.find((c) => {
    if (c.item_id !== parsed.data.item_id || c.item_type !== parsed.data.item_type) return false;
    const t = Date.parse(c.created_at);
    return Number.isFinite(t) && nowMs - t < COMMENT_DEDUPE_WINDOW_MS && normalizeMsg(c.message) === norm;
  });
  if (dup) {
    return jsonResponse({
      ok: true,
      id: dup.id,
      duplicate: true,
      comment: dup,
      saved_blob: false,
      telegram_sent: false,
    });
  }

  const entry: StoredReaderComment = {
    id: `cmt-${crypto.randomUUID().slice(0, 10)}`,
    item_id: parsed.data.item_id,
    item_type: parsed.data.item_type,
    item_title: parsed.data.item_title?.trim() || '',
    author: parsed.data.author?.trim() || 'Ẩn danh',
    message: trimmedMessage,
    source: 'vercel',
    status: 'approved',
    created_at: nowIso,
    updated_at: nowIso,
  };

  let savedBlob = false;
  if (Boolean(deps.putBlob || env.BLOB_READ_WRITE_TOKEN)) {
    const nextComments = [entry, ...existingComments].slice(0, MAX_STORED_COMMENTS);
    savedBlob = await writeStoredComments(nextComments, putFn);

    // Update monthly comments_count best-effort
    const period = currentPeriodVn(nowMs);
    const monthly = await readMonthlyEngagement(period, listFn, fetchFn, nowIso);
    const stats = ensureItemStats(
      monthly,
      entry.item_id,
      entry.item_type,
      nowIso,
      entry.item_title || undefined,
    );
    stats.comments_count += 1;
    monthly.updated_at = nowIso;
    await writeMonthlyEngagement(period, monthly, putFn);
  }

  let telegramSent = false;
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim();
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

  if (tgEnabled && botToken && chatId) {
    const recentHour = existingComments.filter((c) => {
      const t = Date.parse(c.created_at);
      return Number.isFinite(t) && nowMs - t < 60 * 60_000;
    });
    const latestMs = existingComments[0] ? Date.parse(existingComments[0].created_at) : 0;
    const withinCooldown =
      Number.isFinite(latestMs) && latestMs > 0 && nowMs - latestMs < TELEGRAM_COOLDOWN_MS;
    if (recentHour.length < maxPerHour && !withinCooldown) {
      try {
        const typeLabel = entry.item_type === 'repo' ? 'Repo' : 'Tin';
        const text = [
          `<b>Bình luận mới (${typeLabel} · T-Radar Public)</b>`,
          `Từ: <b>${escapeHtml(entry.author)}</b>`,
          entry.item_title ? `Bài: ${escapeHtml(entry.item_title)}` : `ID: ${escapeHtml(entry.item_id)}`,
          '',
          escapeHtml(entry.message),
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
      comment: entry,
      saved_blob: savedBlob,
      telegram_sent: telegramSent,
    },
    201,
  );
}

export async function handleAdminSyncGet(
  request: Request,
  deps: EngagementDeps = {},
): Promise<Response> {
  const env = deps.env ?? process.env;
  if (!safeCompareBearerToken(request.headers.get('authorization'), env.PUBLISH_TOKEN)) {
    return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  }

  const listFn = deps.listBlobs ?? list;
  const fetchFn = deps.fetchImpl ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const url = new URL(request.url);
  const requestedPeriod = url.searchParams.get('period')?.trim() || currentPeriodVn(nowMs);
  if (!PERIOD_REGEX.test(requestedPeriod)) {
    return jsonResponse({ ok: false, error: 'period phải có dạng YYYY-MM' }, 400);
  }

  const hasBlob = Boolean(deps.listBlobs || env.BLOB_READ_WRITE_TOKEN);
  if (!hasBlob) {
    return jsonResponse({
      ok: true,
      period: requestedPeriod,
      periods: [requestedPeriod],
      engagement: emptyMonthly(requestedPeriod, nowIso),
      comments: [],
    });
  }

  const [periods, engagement, comments] = await Promise.all([
    listAvailableEngagementPeriods(listFn, nowMs),
    readMonthlyEngagement(requestedPeriod, listFn, fetchFn, nowIso),
    readStoredComments(listFn, fetchFn),
  ]);

  return jsonResponse({
    ok: true,
    period: requestedPeriod,
    periods,
    engagement,
    comments,
  });
}

export async function handleModeratePost(
  request: Request,
  deps: EngagementDeps = {},
): Promise<Response> {
  const env = deps.env ?? process.env;
  if (!safeCompareBearerToken(request.headers.get('authorization'), env.PUBLISH_TOKEN)) {
    return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const parsed = ModerateCommentSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse(
      { ok: false, error: parsed.error.issues[0]?.message || 'Yêu cầu kiểm duyệt không hợp lệ.' },
      400,
    );
  }

  const listFn = deps.listBlobs ?? list;
  const putFn = deps.putBlob ?? put;
  const fetchFn = deps.fetchImpl ?? fetch;
  const nowIso = new Date(deps.nowMs ?? Date.now()).toISOString();

  const hasBlob = Boolean(deps.listBlobs || env.BLOB_READ_WRITE_TOKEN);
  if (!hasBlob) {
    return jsonResponse({ ok: false, error: 'Blob storage chưa được cấu hình.' }, 503);
  }

  const comments = await readStoredComments(listFn, fetchFn);
  const target = comments.find((c) => c.id === parsed.data.comment_id);
  if (!target) {
    return jsonResponse({ ok: false, error: 'Không tìm thấy bình luận.' }, 404);
  }

  target.status = parsed.data.status;
  target.updated_at = nowIso;

  const savedBlob = await writeStoredComments(comments, putFn);
  return jsonResponse({
    ok: savedBlob,
    comment_id: target.id,
    status: target.status,
  });
}
