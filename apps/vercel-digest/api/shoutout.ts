import crypto from 'node:crypto';
import { list, put } from '@vercel/blob';
import { z } from 'zod';
import { safeCompareBearerToken } from './_lib/auth.js';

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

const RATE_WINDOW_MS = 10 * 60_000;
const RATE_MAX = 5;
const rateHits = new Map<string, number[]>();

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

async function readStoredShoutouts(): Promise<StoredShoutout[]> {
  try {
    const listing = await list({ prefix: 'shoutouts/latest.json', limit: 3 });
    const blob = listing.blobs.find((b) => b.pathname === 'shoutouts/latest.json');
    if (!blob) return [];
    const res = await fetch(blob.url, { cache: 'no-store' });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    return Array.isArray(data) ? (data as StoredShoutout[]) : [];
  } catch {
    return [];
  }
}

export async function GET(request: Request): Promise<Response> {
  const expectedToken = process.env.PUBLISH_TOKEN;
  if (!safeCompareBearerToken(request.headers.get('authorization'), expectedToken)) {
    return json({ ok: false, error: 'Unauthorized' }, 401);
  }
  const items = await readStoredShoutouts();
  return json({ ok: true, items, total: items.length });
}

export async function POST(request: Request): Promise<Response> {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = (forwarded ? forwarded.split(',')[0]?.trim() : '') || 'unknown';
  if (!checkRateLimit(ip)) {
    return json({ ok: false, error: 'Bạn gửi quá nhanh. Vui lòng thử lại sau ít phút.' }, 429);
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

  const entry: StoredShoutout = {
    id: `sh-${crypto.randomUUID().slice(0, 10)}`,
    author: parsed.data.author?.trim() || 'Ẩn danh',
    message: parsed.data.message.trim(),
    source: 'vercel',
    page: parsed.data.page?.trim() || null,
    created_at: new Date().toISOString(),
  };

  let savedBlob = false;
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    try {
      const existing = await readStoredShoutouts();
      const next = [entry, ...existing].slice(0, 200);
      const putOpts = {
        access: 'public' as const,
        allowOverwrite: true,
        addRandomSuffix: false,
        contentType: 'application/json; charset=utf-8',
      };
      await put('shoutouts/latest.json', JSON.stringify(next), putOpts);
      savedBlob = true;
    } catch {
      savedBlob = false;
    }
  }

  let telegramSent = false;
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = (
    process.env.TELEGRAM_ADMIN_CHAT_ID ||
    process.env.TELEGRAM_CHANNEL_ID ||
    ''
  ).trim();
  if (botToken && chatId) {
    try {
      const text = [
        '<b>Góp ý nhanh (Báo sáng Vercel)</b>',
        `Từ: <b>${escapeHtml(entry.author)}</b>${entry.page ? ` · mục ${escapeHtml(entry.page)}` : ''}`,
        '',
        escapeHtml(entry.message),
      ].join('\n');
      const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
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

  return json({ ok: true, id: entry.id, saved_blob: savedBlob, telegram_sent: telegramSent }, 201);
}
