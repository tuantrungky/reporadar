import crypto from 'node:crypto';
import { list } from '@vercel/blob';
import { z } from 'zod';
import { safeCompareBearerToken } from './auth.js';
import { PublicUiPolicySchema, type PublicUiPolicy } from './schema.js';
import {
  docRedisKey,
  hasAnyStorageConfigured,
  readStorageJson,
  shouldUseUpstash,
  upstashCommand,
  upstashPipeline,
  writeStorageText,
  type StorageDeps,
  type UpstashConfig,
} from './storage.js';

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

export interface EngagementDeps extends StorageDeps {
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
const ENG_PERIODS_KEY = 'tradar:eng_periods';

const engageRateHits = new Map<string, number[]>();
const commentRateHits = new Map<string, number[]>();

export function resetEngagementRateLimitsForTests(): void {
  engageRateHits.clear();
  commentRateHits.clear();
}

export function normalizeMsg(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function extractClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  return (forwarded ? forwarded.split(',')[0]?.trim() : '') || 'unknown';
}

export function checkBoundedRateLimit(
  map: Map<string, number[]>,
  ip: string,
  windowMs: number,
  max: number,
  nowMs: number,
  maxEntries = 2000,
): boolean {
  const existing = map.get(ip);
  if (!existing && map.size >= maxEntries) {
    for (const [k, timestamps] of map) {
      if (timestamps.every((t) => nowMs - t >= windowMs)) {
        map.delete(k);
      }
    }
    while (map.size >= maxEntries) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }
  const prev = (existing ?? []).filter((t) => nowMs - t < windowMs);
  if (prev.length >= max) {
    if (prev.length === 0) map.delete(ip);
    else map.set(ip, prev);
    return false;
  }
  prev.push(nowMs);
  map.set(ip, prev);
  return true;
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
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

function engHashKey(period: string, itemType: EngagementItemType, itemId: string): string {
  return `tradar:eng:${period}:${itemType}:${itemId}`;
}

function engItemsSetKey(period: string): string {
  return `tradar:eng_items:${period}`;
}

function parseHashResult(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(raw)) {
    for (let i = 0; i + 1 < raw.length; i += 2) {
      out[String(raw[i])] = String(raw[i + 1] ?? '');
    }
    return out;
  }
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k] = String(v ?? '');
    }
  }
  return out;
}

function toNonNegInt(raw: string | undefined): number {
  const n = Number.parseInt(raw ?? '0', 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function hashToItemStats(
  hash: Record<string, string>,
  fallbackId: string,
  fallbackType: EngagementItemType,
  fallbackUpdatedAt: string,
): ItemEngagementStats {
  return {
    item_id: hash.item_id || fallbackId,
    item_type: hash.item_type === 'repo' ? 'repo' : fallbackType,
    title: hash.title || '',
    category: hash.category || '',
    views: toNonNegInt(hash.views),
    likes: toNonNegInt(hash.likes),
    shares: toNonNegInt(hash.shares),
    saves: toNonNegInt(hash.saves),
    comments_count: toNonNegInt(hash.comments_count),
    updated_at: hash.updated_at || fallbackUpdatedAt,
  };
}

function parseCommentsRaw(raw: unknown): StoredReaderComment[] {
  if (Array.isArray(raw)) return raw as StoredReaderComment[];
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as StoredReaderComment[]) : [];
    } catch {
      return [];
    }
  }
  return [];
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

export async function readMonthlyEngagement(
  period: string,
  deps: StorageDeps = {},
  nowIso: string = new Date().toISOString(),
): Promise<MonthlyEngagementFile> {
  if (!PERIOD_REGEX.test(period)) return emptyMonthly(currentPeriodVn(), nowIso);
  try {
    const raw = (await readStorageJson(engagementBlobPath(period), deps)) as Partial<MonthlyEngagementFile> | null;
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
  deps: StorageDeps = {},
): Promise<boolean> {
  try {
    const res = await writeStorageText(
      engagementBlobPath(period),
      JSON.stringify(data),
      { contentType: 'application/json; charset=utf-8' },
      deps,
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function listAvailableEngagementPeriods(
  deps: StorageDeps = {},
  nowMs: number = Date.now(),
): Promise<string[]> {
  const cur = currentPeriodVn(nowMs);
  const set = new Set<string>([cur]);
  const env = deps.env ?? process.env;
  const listFn = deps.listBlobs ?? (env.BLOB_READ_WRITE_TOKEN ? list : null);
  if (!listFn) return Array.from(set);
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

export async function readStoredComments(deps: StorageDeps = {}): Promise<StoredReaderComment[]> {
  try {
    const data = await readStorageJson(COMMENTS_BLOB_PATH, deps);
    return Array.isArray(data) ? (data as StoredReaderComment[]) : [];
  } catch {
    return [];
  }
}

async function writeStoredComments(
  comments: StoredReaderComment[],
  deps: StorageDeps = {},
): Promise<boolean> {
  try {
    const res = await writeStorageText(
      COMMENTS_BLOB_PATH,
      JSON.stringify(comments.slice(0, MAX_STORED_COMMENTS)),
      { contentType: 'application/json; charset=utf-8' },
      deps,
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function readUiPolicySafe(deps: StorageDeps = {}): Promise<PublicUiPolicy | null> {
  try {
    const raw = await readStorageJson('config/ui-policy.json', deps);
    if (!raw) return null;
    const parsed = PublicUiPolicySchema.safeParse(raw);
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

async function handleEngageGetUpstash(
  cfg: UpstashConfig,
  itemId: string,
  itemType: EngagementItemType,
  period: string,
  prevPeriod: string,
  fetchFn: typeof fetch,
): Promise<Response> {
  const results = await upstashPipeline(
    cfg,
    [
      ['HGETALL', engHashKey(period, itemType, itemId)],
      ['HGETALL', engHashKey(prevPeriod, itemType, itemId)],
      ['GET', docRedisKey(COMMENTS_BLOB_PATH)],
    ],
    fetchFn,
  );
  const curHash = parseHashResult(results[0]?.result);
  const prevHash = parseHashResult(results[1]?.result);
  const allComments = parseCommentsRaw(results[2]?.result);
  const approvedComments = allComments.filter(
    (c) => c.item_id === itemId && c.item_type === itemType && c.status === 'approved',
  );

  return jsonResponse(
    {
      ok: true,
      item_id: itemId,
      item_type: itemType,
      counts: {
        views: toNonNegInt(curHash.views) + toNonNegInt(prevHash.views),
        likes: toNonNegInt(curHash.likes) + toNonNegInt(prevHash.likes),
        shares: toNonNegInt(curHash.shares) + toNonNegInt(prevHash.shares),
        saves: toNonNegInt(curHash.saves) + toNonNegInt(prevHash.saves),
        comments_count: approvedComments.length,
      },
      comments: approvedComments.slice(0, 100),
    },
    200,
    { 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=60' },
  );
}

export async function handleEngageGet(
  request: Request,
  deps: EngagementDeps = {},
): Promise<Response> {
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

  const period = currentPeriodVn(nowMs);
  const prevPeriod = previousPeriod(period);
  const upstash = shouldUseUpstash(deps);
  if (upstash) {
    try {
      return await handleEngageGetUpstash(upstash, itemId, itemType, period, prevPeriod, fetchFn);
    } catch {
      return jsonResponse({ ok: false, error: 'Tạm thời không kết nối được kho lưu trữ.' }, 503);
    }
  }

  if (!hasAnyStorageConfigured(deps)) {
    return jsonResponse(
      { ok: true, item_id: itemId, item_type: itemType, counts: emptyCounts(), comments: [] },
      200,
      { 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=60' },
    );
  }

  const key = itemKey(itemType, itemId);
  const [curMonthly, prevMonthly, allComments] = await Promise.all([
    readMonthlyEngagement(period, deps, nowIso),
    readMonthlyEngagement(prevPeriod, deps, nowIso),
    readStoredComments(deps),
  ]);

  const curItem = curMonthly.items[key];
  const prevItem = prevMonthly.items[key];
  const approvedComments = allComments.filter(
    (c) => c.item_id === itemId && c.item_type === itemType && c.status === 'approved',
  );

  return jsonResponse(
    {
      ok: true,
      item_id: itemId,
      item_type: itemType,
      counts: {
        views: (curItem?.views ?? 0) + (prevItem?.views ?? 0),
        likes: (curItem?.likes ?? 0) + (prevItem?.likes ?? 0),
        shares: (curItem?.shares ?? 0) + (prevItem?.shares ?? 0),
        saves: (curItem?.saves ?? 0) + (prevItem?.saves ?? 0),
        comments_count: approvedComments.length,
      },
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
  const fetchFn = deps.fetchImpl ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (!deps.skipRateLimit) {
    const ip = extractClientIp(request);
    if (!checkBoundedRateLimit(engageRateHits, ip, ENGAGE_RATE_WINDOW_MS, ENGAGE_RATE_MAX, nowMs)) {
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
  const upstash = shouldUseUpstash(deps);

  if (upstash) {
    try {
      const hKey = engHashKey(period, item_type, item_id);
      const metaFields: Array<string | number> = [
        'HSET',
        hKey,
        'item_id',
        item_id,
        'item_type',
        item_type,
        'updated_at',
        nowIso,
      ];
      if (title) metaFields.push('title', title);
      if (category) metaFields.push('category', category);

      const commands: Array<Array<string | number>> = [metaFields];
      if (action === 'view') commands.push(['HINCRBY', hKey, 'views', 1]);
      else if (action === 'like') commands.push(['HINCRBY', hKey, 'likes', 1]);
      else if (action === 'unlike') commands.push(['HINCRBY', hKey, 'likes', -1]);
      else if (action === 'share') commands.push(['HINCRBY', hKey, 'shares', 1]);
      else if (action === 'save') commands.push(['HINCRBY', hKey, 'saves', 1]);

      commands.push(
        ['SADD', engItemsSetKey(period), itemKey(item_type, item_id)],
        ['SADD', ENG_PERIODS_KEY, period],
        ['HGETALL', hKey],
      );

      const results = await upstashPipeline(upstash, commands, fetchFn);
      const latestHash = parseHashResult(results[results.length - 1]?.result);
      const rawLikes = Number.parseInt(latestHash.likes ?? '0', 10);
      if (action === 'unlike' && Number.isFinite(rawLikes) && rawLikes < 0) {
        await upstashCommand(upstash, ['HSET', hKey, 'likes', 0], fetchFn).catch(() => {});
        latestHash.likes = '0';
      }

      return jsonResponse({
        ok: true,
        period,
        counts: {
          views: toNonNegInt(latestHash.views),
          likes: toNonNegInt(latestHash.likes),
          shares: toNonNegInt(latestHash.shares),
          saves: toNonNegInt(latestHash.saves),
          comments_count: toNonNegInt(latestHash.comments_count),
        },
        saved_blob: true,
        storage: 'upstash',
      });
    } catch {
      return jsonResponse({ ok: false, error: 'Tạm thời không kết nối được kho lưu trữ.' }, 503);
    }
  }

  if (!hasAnyStorageConfigured(deps)) {
    const counts = emptyCounts();
    if (action === 'view') counts.views = 1;
    else if (action === 'like') counts.likes = 1;
    else if (action === 'share') counts.shares = 1;
    else if (action === 'save') counts.saves = 1;
    return jsonResponse({ ok: true, period, counts, saved_blob: false, storage: 'none' }, 200);
  }

  const monthly = await readMonthlyEngagement(period, deps, nowIso);
  const stats = ensureItemStats(monthly, item_id, item_type, nowIso, title, category);

  if (action === 'view') stats.views += 1;
  else if (action === 'like') stats.likes += 1;
  else if (action === 'unlike') stats.likes = Math.max(0, stats.likes - 1);
  else if (action === 'share') stats.shares += 1;
  else if (action === 'save') stats.saves += 1;

  monthly.updated_at = nowIso;
  const savedBlob = await writeMonthlyEngagement(period, monthly, deps);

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
    storage: 'blob',
  });
}

export async function handleCommentPost(
  request: Request,
  deps: EngagementDeps = {},
): Promise<Response> {
  const env = deps.env ?? process.env;
  const fetchFn = deps.fetchImpl ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (!deps.skipRateLimit) {
    const ip = extractClientIp(request);
    if (!checkBoundedRateLimit(commentRateHits, ip, COMMENT_RATE_WINDOW_MS, COMMENT_RATE_MAX, nowMs)) {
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

  const hasStorage = hasAnyStorageConfigured(deps);
  const [existingComments, policy] = hasStorage
    ? await Promise.all([readStoredComments(deps), readUiPolicySafe(deps)])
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
  const upstash = shouldUseUpstash(deps);
  if (hasStorage) {
    const nextComments = [entry, ...existingComments].slice(0, MAX_STORED_COMMENTS);
    savedBlob = await writeStoredComments(nextComments, deps);

    const period = currentPeriodVn(nowMs);
    if (upstash) {
      const hKey = engHashKey(period, entry.item_type, entry.item_id);
      const hsetCmd: Array<string | number> = [
        'HSET',
        hKey,
        'item_id',
        entry.item_id,
        'item_type',
        entry.item_type,
        'updated_at',
        nowIso,
      ];
      if (entry.item_title) hsetCmd.push('title', entry.item_title);
      await upstashPipeline(
        upstash,
        [
          hsetCmd,
          ['HINCRBY', hKey, 'comments_count', 1],
          ['SADD', engItemsSetKey(period), itemKey(entry.item_type, entry.item_id)],
          ['SADD', ENG_PERIODS_KEY, period],
        ],
        fetchFn,
      ).catch(() => {});
    } else {
      const monthly = await readMonthlyEngagement(period, deps, nowIso);
      const stats = ensureItemStats(
        monthly,
        entry.item_id,
        entry.item_type,
        nowIso,
        entry.item_title || undefined,
      );
      stats.comments_count += 1;
      monthly.updated_at = nowIso;
      await writeMonthlyEngagement(period, monthly, deps);
    }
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

  const fetchFn = deps.fetchImpl ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const url = new URL(request.url);
  const requestedPeriod = url.searchParams.get('period')?.trim() || currentPeriodVn(nowMs);
  if (!PERIOD_REGEX.test(requestedPeriod)) {
    return jsonResponse({ ok: false, error: 'period phải có dạng YYYY-MM' }, 400);
  }

  const upstash = shouldUseUpstash(deps);
  if (upstash) {
    try {
      const meta = await upstashPipeline(
        upstash,
        [
          ['SMEMBERS', ENG_PERIODS_KEY],
          ['SMEMBERS', engItemsSetKey(requestedPeriod)],
          ['GET', docRedisKey(COMMENTS_BLOB_PATH)],
        ],
        fetchFn,
      );

      const periodSet = new Set<string>([currentPeriodVn(nowMs), requestedPeriod]);
      const rawPeriods = meta[0]?.result;
      if (Array.isArray(rawPeriods)) {
        for (const p of rawPeriods) {
          if (typeof p === 'string' && PERIOD_REGEX.test(p)) periodSet.add(p);
        }
      }
      const periods = Array.from(periodSet).sort((a, b) => b.localeCompare(a));

      const itemKeysRaw = Array.isArray(meta[1]?.result) ? (meta[1]!.result as string[]) : [];
      const parsedPairs: Array<{ key: string; itemType: EngagementItemType; itemId: string }> = [];
      for (const k of itemKeysRaw) {
        if (typeof k !== 'string') continue;
        const sep = k.indexOf(':');
        if (sep <= 0) continue;
        const itemType = k.slice(0, sep);
        const itemId = k.slice(sep + 1);
        if ((itemType === 'news' || itemType === 'repo') && itemId) {
          parsedPairs.push({ key: k, itemType, itemId });
        }
      }

      const items: Record<string, ItemEngagementStats> = {};
      if (parsedPairs.length > 0) {
        const hashResults = await upstashPipeline(
          upstash,
          parsedPairs.map((pair) => ['HGETALL', engHashKey(requestedPeriod, pair.itemType, pair.itemId)]),
          fetchFn,
        );
        parsedPairs.forEach((pair, idx) => {
          const hash = parseHashResult(hashResults[idx]?.result);
          if (Object.keys(hash).length > 0) {
            items[pair.key] = hashToItemStats(hash, pair.itemId, pair.itemType, nowIso);
          }
        });
      }

      const comments = parseCommentsRaw(meta[2]?.result);
      return jsonResponse({
        ok: true,
        period: requestedPeriod,
        periods,
        engagement: {
          period: requestedPeriod,
          updated_at: nowIso,
          items,
        },
        comments,
      });
    } catch {
      return jsonResponse({ ok: false, error: 'Tạm thời không kết nối được kho lưu trữ.' }, 503);
    }
  }

  if (!hasAnyStorageConfigured(deps)) {
    return jsonResponse({
      ok: true,
      period: requestedPeriod,
      periods: [requestedPeriod],
      engagement: emptyMonthly(requestedPeriod, nowIso),
      comments: [],
    });
  }

  const [periods, engagement, comments] = await Promise.all([
    listAvailableEngagementPeriods(deps, nowMs),
    readMonthlyEngagement(requestedPeriod, deps, nowIso),
    readStoredComments(deps),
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

  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  if (!hasAnyStorageConfigured(deps)) {
    return jsonResponse({ ok: false, error: 'Storage chưa được cấu hình.' }, 503);
  }

  const fetchFn = deps.fetchImpl ?? fetch;
  const comments = await readStoredComments(deps);
  const target = comments.find((c) => c.id === parsed.data.comment_id);
  if (!target) {
    return jsonResponse({ ok: false, error: 'Không tìm thấy bình luận.' }, 404);
  }

  const prevStatus = target.status;
  const nextStatus = parsed.data.status;
  target.status = nextStatus;
  target.updated_at = nowIso;

  const savedOk = await writeStoredComments(comments, deps);
  const delta =
    prevStatus !== 'approved' && nextStatus === 'approved'
      ? 1
      : prevStatus === 'approved' && nextStatus !== 'approved'
        ? -1
        : 0;

  if (savedOk && delta !== 0) {
    const parsedCreatedMs = Date.parse(target.created_at);
    const commentPeriod = currentPeriodVn(Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : nowMs);
    const upstash = shouldUseUpstash(deps);
    if (upstash) {
      try {
        const hKey = engHashKey(commentPeriod, target.item_type, target.item_id);
        const nextVal = await upstashCommand<number>(
          upstash,
          ['HINCRBY', hKey, 'comments_count', delta],
          fetchFn,
        );
        if (delta < 0 && Number(nextVal) < 0) {
          await upstashCommand(upstash, ['HSET', hKey, 'comments_count', 0], fetchFn).catch(() => {});
        }
      } catch {
        return jsonResponse({ ok: false, error: 'Tạm thời không kết nối được kho lưu trữ.' }, 503);
      }
    } else {
      const monthly = await readMonthlyEngagement(commentPeriod, deps, nowIso);
      const stats = ensureItemStats(
        monthly,
        target.item_id,
        target.item_type,
        nowIso,
        target.item_title || undefined,
      );
      stats.comments_count = Math.max(0, stats.comments_count + delta);
      monthly.updated_at = nowIso;
      await writeMonthlyEngagement(commentPeriod, monthly, deps);
    }
  }

  return jsonResponse({
    ok: savedOk,
    comment_id: target.id,
    status: target.status,
  });
}
