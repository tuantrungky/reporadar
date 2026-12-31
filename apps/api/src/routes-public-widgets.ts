import crypto from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type Database from 'better-sqlite3';
import type { Hono } from 'hono';
import { z } from 'zod';
import { assertPublicHttpUrl, isPrivateOrReservedIp } from '../../../worker/news/safe-fetch.js';
import { getCachedMarketSnapshot } from '../../../worker/widgets/market.js';
import { fetchWeatherSnapshot } from '../../../worker/widgets/weather.js';
import { derivePublicBaseUrl, sendTelegramBroadcast } from '../../../worker/telegram-broadcast.js';
import {
  buildPeriodAnalyticsSummary,
  currentVnYearMonth,
  formatYearMonth,
  listReaderComments,
  previousYearMonth,
  upsertVercelSyncPayload,
  type AnalyticsGranularity,
  type VercelAdminSyncPayload,
} from './analytics.js';
import type { AppConfig } from './config.js';
import { extractClientIp } from './middleware/auth.js';
import { getEffectiveConfig } from './settings.js';
import type { ApiRouterDeps } from './routes.js';

export function registerPublicWidgetsRoutes(
  api: Hono,
  db: Database.Database,
  config: AppConfig,
  deps: ApiRouterDeps = {},
): void {
  // --- SSRF-Safe Image Proxy (solves hotlink blocking like Dân trí CDN) ---
  api.get('/media/proxy', async (c) => {
    const targetParam = (c.req.query('url') || '').trim();
    if (!targetParam || targetParam.length > 2048) {
      return c.json({ error: 'Missing or invalid url parameter' }, 400);
    }

    const validateHttpsPublic = async (raw: string): Promise<URL> => {
      const parsed = assertPublicHttpUrl(raw);
      if (parsed.protocol !== 'https:') {
        throw new Error('Only https image URLs are allowed');
      }
      const host = parsed.hostname.replace(/^\[|\]$/g, '');
      if (isIP(host) === 0) {
        const records = await dnsLookup(host, { all: true, verbatim: true });
        if (records.length === 0 || records.some((r) => isPrivateOrReservedIp(r.address))) {
          throw new Error('Blocked DNS resolution');
        }
      }
      return parsed;
    };

    let currentUrl: URL;
    try {
      currentUrl = await validateHttpsPublic(targetParam);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Blocked URL' }, 403);
    }

    const maxRedirects = 3;
    const maxBytes = 5 * 1024 * 1024;
    let upstream: Response | null = null;
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      try {
        upstream = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(8_000),
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            Referer: `https://${currentUrl.host}/`,
          },
        });
      } catch {
        return c.json({ error: 'Failed to fetch upstream image' }, 502);
      }

      if ([301, 302, 303, 307, 308].includes(upstream.status)) {
        const loc = upstream.headers.get('location');
        if (!loc || hop >= maxRedirects) {
          return c.json({ error: 'Too many redirects' }, 502);
        }
        try {
          currentUrl = await validateHttpsPublic(new URL(loc, currentUrl).toString());
        } catch {
          return c.json({ error: 'Blocked redirect URL' }, 403);
        }
        continue;
      }
      break;
    }

    if (!upstream || !upstream.ok) {
      return c.json({ error: `Upstream HTTP ${upstream?.status ?? 502}` }, 502);
    }

    const rawCt = (upstream.headers.get('content-type') || '').split(';')[0]!.trim().toLowerCase();
    if (!rawCt.startsWith('image/') || rawCt === 'image/svg+xml') {
      return c.json({ error: 'Unsupported content type' }, 415);
    }

    const clRaw = upstream.headers.get('content-length');
    if (clRaw) {
      const cl = Number.parseInt(clRaw, 10);
      if (Number.isFinite(cl) && cl > maxBytes) {
        return c.json({ error: 'Image exceeds size limit' }, 413);
      }
    }

    const arrBuf = await upstream.arrayBuffer();
    if (arrBuf.byteLength === 0 || arrBuf.byteLength > maxBytes) {
      return c.json({ error: 'Image empty or exceeds size limit' }, 413);
    }

    return new Response(arrBuf, {
      status: 200,
      headers: {
        'Content-Type': rawCt,
        'Content-Length': String(arrBuf.byteLength),
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  });

  // --- Utility Widgets: Market (SJC / VCB USD / World XAU & XAG / VN Silver), Weather & Hot News ---
  api.get('/widgets/market', async (c) => {
    const force = c.req.query('refresh') === '1';
    try {
      const data = await getCachedMarketSnapshot({ force });
      return c.json(data);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Không tải được dữ liệu thị trường.' },
        502,
      );
    }
  });

  api.get('/widgets/weather', async (c) => {
    const effective = getEffectiveConfig(db, config);
    const force = c.req.query('refresh') === '1';
    const rawLat = c.req.query('lat');
    const rawLon = c.req.query('lon');
    const qCity = c.req.query('city')?.trim() || undefined;
    const lat = rawLat !== undefined ? Number(rawLat) : undefined;
    const lon = rawLon !== undefined ? Number(rawLon) : undefined;
    const hasCoords = Number.isFinite(lat) && Number.isFinite(lon);
    const clientIp = extractClientIp(c, { trustProxy: Boolean(effective.trustProxy) });
    try {
      const data = await fetchWeatherSnapshot({
        lat: hasCoords ? lat : undefined,
        lon: hasCoords ? lon : undefined,
        city: qCity,
        clientIp,
        locationSource: hasCoords ? 'gps' : undefined,
        force,
      });
      return c.json(data);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Không tải được dữ liệu thời tiết.' },
        502,
      );
    }
  });

  api.get('/widgets/hot-news', (c) => {
    const nowIso = new Date().toISOString();
    const newsRows = db
      .prepare(
        `SELECT id, region, headline_vi, importance_score, updated_at, source_links_json
         FROM news_clusters
         WHERE status = 'published'
           AND safety_ok = 1
           AND is_ai_slop_media = 0
           AND COALESCE(is_interest, 0) = 0
           AND expires_at >= ?
         ORDER BY updated_at DESC, importance_score DESC
         LIMIT 5`,
      )
      .all(nowIso) as Array<{
      id: string;
      region: string;
      headline_vi: string;
      importance_score: number;
      updated_at: string;
      source_links_json: string;
    }>;

    const items: Array<{
      id: string;
      kind: 'news' | 'repo';
      region: 'intl' | 'vn' | 'repo';
      title: string;
      source: string;
      score: number | null;
      updated_at: string;
    }> = newsRows.map((row) => {
      let source = row.region === 'vn' ? 'Việt Nam' : 'Quốc tế';
      try {
        const links = JSON.parse(row.source_links_json || '[]') as Array<{ source_name?: string }>;
        if (links[0]?.source_name) source = links[0].source_name;
      } catch {
        // keep default
      }
      return {
        id: row.id,
        kind: 'news',
        region: row.region === 'vn' ? 'vn' : 'intl',
        title: row.headline_vi,
        source,
        score: row.importance_score,
        updated_at: row.updated_at,
      };
    });

    if (items.length < 5) {
      const repoRows = db
        .prepare(
          `SELECT id, full_name, description, stars_1d, last_seen_at
           FROM repos
           WHERE user_status != 'ignored'
           ORDER BY is_new_badge DESC, stars_1d DESC, last_seen_at DESC
           LIMIT ?`,
        )
        .all(5 - items.length) as Array<{
        id: string;
        full_name: string;
        description: string;
        stars_1d: number;
        last_seen_at: string;
      }>;
      for (const r of repoRows) {
        items.push({
          id: r.id,
          kind: 'repo',
          region: 'repo',
          title: `${r.full_name}${r.description ? ` — ${r.description}` : ''}`.slice(0, 140),
          source: r.stars_1d > 0 ? `+${r.stars_1d} ★` : 'Repo',
          score: r.stars_1d,
          updated_at: r.last_seen_at,
        });
      }
    }

    return c.json({ items });
  });

  // --- Shoutouts (quick 200-char reader feedback -> SQLite + optional Telegram) ---
  const shoutoutRateHits = new Map<string, number[]>();
  const ShoutoutBodySchema = z.object({
    message: z.string().trim().min(2, 'Nội dung tối thiểu 2 ký tự').max(200, 'Tối đa 200 ký tự'),
    author: z.string().trim().max(40).optional(),
    page: z.string().trim().max(60).optional(),
    website: z.string().optional(),
  });

  api.get('/shoutouts', (c) => {
    const items = db
      .prepare('SELECT id, author, message, source, page, created_at FROM shoutouts ORDER BY created_at DESC LIMIT 50')
      .all() as Array<{
      id: string;
      author: string;
      message: string;
      source: string;
      page: string | null;
      created_at: string;
    }>;
    const totalRow = db.prepare('SELECT COUNT(*) AS cnt FROM shoutouts').get() as { cnt: number };
    return c.json({ items, total: totalRow?.cnt ?? items.length });
  });

  api.post('/shoutouts', async (c) => {
    const effective = getEffectiveConfig(db, config);
    if (effective.footerShoutoutEnabled === false) {
      return c.json({ ok: false, error: 'Ô góp ý nhanh hiện đang tắt trong Cài đặt.' }, 403);
    }

    const ip = extractClientIp(c, { trustProxy: Boolean(effective.trustProxy) });
    const now = Date.now();
    const prevHits = (shoutoutRateHits.get(ip) ?? []).filter((t) => now - t < 15 * 60_000);
    if (prevHits.length >= 3) {
      c.header('Retry-After', '900');
      return c.json({ ok: false, error: 'Bạn gửi quá nhanh (tối đa 3 góp ý / 15 phút).' }, 429);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = ShoutoutBodySchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { ok: false, error: parsed.error.issues[0]?.message || 'Nội dung góp ý không hợp lệ.' },
        400,
      );
    }

    if (parsed.data.website && parsed.data.website.trim().length > 0) {
      return c.json({ ok: true, id: 'ignored', telegram_sent: false });
    }

    const author = parsed.data.author?.trim() || 'Ẩn danh';
    const message = parsed.data.message.trim();
    const page = parsed.data.page?.trim() || null;

    const urlCount = (message.match(/(?:https?:\/\/|t\.me\/)/gi) ?? []).length;
    if (urlCount > 1) {
      return c.json({ ok: false, error: 'Góp ý không được chứa quá 1 liên kết.' }, 400);
    }

    // Dedupe identical message within 30 minutes
    const dedupeCutoffIso = new Date(now - 30 * 60_000).toISOString();
    const dupRow = db
      .prepare(
        `SELECT id FROM shoutouts WHERE LOWER(TRIM(message)) = LOWER(TRIM(?)) AND created_at >= ? LIMIT 1`,
      )
      .get(message, dedupeCutoffIso) as { id: string } | undefined;
    if (dupRow) {
      return c.json({ ok: true, id: dupRow.id, duplicate: true, telegram_sent: false });
    }

    prevHits.push(now);
    shoutoutRateHits.set(ip, prevHits);

    const id = `sh-${crypto.randomUUID().slice(0, 10)}`;
    const createdAt = new Date(now).toISOString();

    db.prepare(
      `INSERT INTO shoutouts (id, author, message, source, page, created_at)
       VALUES (?, ?, ?, 'nas', ?, ?)`,
    ).run(id, author, message, page, createdAt);

    let telegramSent = false;
    let telegramThrottled: 'disabled' | 'no_admin_id' | 'hourly_cap' | 'cooldown' | null = null;
    const botToken = (effective.telegramBotToken ?? '').trim();
    // Never fall back to public TELEGRAM_CHANNEL_ID for private reader shoutouts
    const adminChatId = (effective.telegramAllowedUserId ?? '')
      .split(',')
      .map((s) => s.trim())
      .find(Boolean);

    if (effective.shoutoutTelegramEnabled === false) {
      telegramThrottled = 'disabled';
    } else if (!botToken || !adminChatId) {
      telegramThrottled = 'no_admin_id';
    } else {
      const hourCutoffIso = new Date(now - 60 * 60_000).toISOString();
      const recent = db
        .prepare(
          `SELECT COUNT(*) AS cnt, MAX(created_at) AS latest
           FROM shoutouts
           WHERE created_at >= ? AND id != ?`,
        )
        .get(hourCutoffIso, id) as { cnt: number; latest: string | null } | undefined;
      const recentCnt = recent?.cnt ?? 0;
      const maxPerHour = Math.max(1, Math.min(30, effective.shoutoutTelegramMaxPerHour ?? 10));
      const lastMs = recent?.latest ? Date.parse(recent.latest) : 0;

      if (recentCnt >= maxPerHour) {
        telegramThrottled = 'hourly_cap';
      } else if (lastMs > 0 && now - lastMs < 20_000) {
        telegramThrottled = 'cooldown';
      } else {
        const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const capNote =
          recentCnt + 1 === maxPerHour
            ? `\n\n<i>(Đã đạt giới hạn ${maxPerHour} thông báo/giờ — góp ý thêm sẽ chỉ lưu DB.)</i>`
            : '';
        const html = [
          '<b>Góp ý nhanh (T-Radar NAS)</b>',
          `Từ: <b>${esc(author)}</b>${page ? ` · mục ${esc(page)}` : ''}`,
          '',
          esc(message) + capNote,
        ].join('\n');
        const tg = await sendTelegramBroadcast({ botToken, channelId: adminChatId, html });
        telegramSent = tg.ok;
      }
    }

    return c.json(
      { ok: true, id, telegram_sent: telegramSent, ...(telegramThrottled ? { telegram_throttled: telegramThrottled } : {}) },
      201,
    );
  });

  api.delete('/shoutouts/:id', (c) => {
    const id = c.req.param('id');
    const res = db.prepare('DELETE FROM shoutouts WHERE id = ?').run(id);
    if (res.changes === 0) {
      return c.json({ ok: false, error: 'Not found' }, 404);
    }
    return c.json({ ok: true, id });
  });

  // --- Stage B: Period Analytics (Month / Quarter / Year) & Reader Comments Moderation ---
  api.get('/analytics/summary', (c) => {
    const granRaw = (c.req.query('granularity') ?? 'month').toLowerCase();
    const granularity: AnalyticsGranularity =
      granRaw === 'quarter' || granRaw === 'year' ? granRaw : 'month';
    const period = c.req.query('period') ?? undefined;
    const summary = buildPeriodAnalyticsSummary(db, granularity, period);
    return c.json(summary);
  });

  api.post('/analytics/sync-vercel', async (c) => {
    const effective = getEffectiveConfig(db, config);
    const baseUrl = derivePublicBaseUrl(effective.vercelPublishUrl ?? '');
    const token = (effective.vercelPublishToken ?? '').trim();
    if (!baseUrl || !token) {
      return c.json(
        {
          ok: false,
          error: 'Chưa cấu hình VERCEL_PUBLISH_URL hoặc VERCEL_PUBLISH_TOKEN trong Cài đặt.',
        },
        400,
      );
    }

    const body = (await c.req.json().catch(() => ({}))) as { periods?: unknown };
    const requestedPeriods = Array.isArray(body?.periods)
      ? body.periods.filter((p): p is string => typeof p === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(p))
      : [];

    const cur = currentVnYearMonth();
    const curYm = formatYearMonth(cur.year, cur.month);
    const defaultPeriods = [curYm, previousYearMonth(curYm)];
    const targetPeriods = (requestedPeriods.length > 0 ? requestedPeriods : defaultPeriods).slice(0, 6);

    const headers = { Authorization: `Bearer ${token}` };
    const syncedPeriods: string[] = [];
    let upsertedItems = 0;
    let upsertedComments = 0;
    let upsertedShoutouts = 0;
    const errors: string[] = [];

    for (const p of targetPeriods) {
      try {
        const res = await fetch(
          `${baseUrl}/api/shoutout?kind=admin-sync&period=${encodeURIComponent(p)}`,
          { headers, signal: AbortSignal.timeout(12_000) },
        );
        if (!res.ok) {
          errors.push(`Kỳ ${p}: HTTP ${res.status}`);
          continue;
        }
        const payload = (await res.json()) as VercelAdminSyncPayload & { ok?: boolean };
        if (!payload?.ok) {
          errors.push(`Kỳ ${p}: Phản hồi không hợp lệ`);
          continue;
        }
        const stats = upsertVercelSyncPayload(db, payload);
        upsertedItems += stats.upserted_items;
        upsertedComments += stats.upserted_comments;
        syncedPeriods.push(p);
      } catch (err) {
        errors.push(`Kỳ ${p}: ${err instanceof Error ? err.message : 'Lỗi kết nối'}`);
      }
    }

    // Best-effort sync of missing shoutouts from Vercel
    try {
      const shRes = await fetch(`${baseUrl}/api/shoutout`, {
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      if (shRes.ok) {
        const shData = (await shRes.json()) as {
          items?: Array<{
            id: string;
            author?: string;
            message?: string;
            source?: string;
            page?: string | null;
            created_at?: string;
          }>;
        };
        const insertSh = db.prepare(
          `INSERT OR IGNORE INTO shoutouts (id, author, message, source, page, created_at)
           VALUES (?, ?, ?, 'vercel', ?, ?)`,
        );
        const txSh = db.transaction(() => {
          for (const item of shData.items ?? []) {
            if (!item?.id || !item.message) continue;
            const info = insertSh.run(
              item.id,
              item.author?.trim() || 'Ẩn danh',
              item.message,
              item.page ?? null,
              item.created_at || new Date().toISOString(),
            );
            upsertedShoutouts += info.changes;
          }
        });
        txSh();
      }
    } catch {
      // non-fatal shoutout sync
    }

    if (syncedPeriods.length === 0) {
      return c.json(
        {
          ok: false,
          error: errors.join(' · ') || 'Không đồng bộ được dữ liệu từ Vercel.',
          synced_periods: [],
          upserted_items: 0,
          upserted_comments: 0,
          upserted_shoutouts: upsertedShoutouts,
        },
        502,
      );
    }

    return c.json({
      ok: true,
      synced_periods: syncedPeriods,
      upserted_items: upsertedItems,
      upserted_comments: upsertedComments,
      upserted_shoutouts: upsertedShoutouts,
      ...(errors.length > 0 ? { warnings: errors } : {}),
    });
  });

  api.get('/comments', (c) => {
    const statusRaw = (c.req.query('status') ?? 'all').toLowerCase();
    const statusFilter: 'all' | 'approved' | 'hidden' =
      statusRaw === 'approved' || statusRaw === 'hidden' ? statusRaw : 'all';
    const limitRaw = Number.parseInt(c.req.query('limit') ?? '100', 10);
    const limit = Number.isFinite(limitRaw) ? limitRaw : 100;
    return c.json(listReaderComments(db, statusFilter, limit));
  });

  const ModerateCommentBodySchema = z.object({
    status: z.enum(['approved', 'hidden', 'deleted']),
  });

  api.patch('/comments/:id', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = ModerateCommentBodySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'Trạng thái kiểm duyệt không hợp lệ.' }, 400);
    }

    const row = db
      .prepare('SELECT id, source FROM reader_comments WHERE id = ? LIMIT 1')
      .get(id) as { id: string; source: string } | undefined;
    if (!row) {
      return c.json({ ok: false, error: 'Không tìm thấy bình luận.' }, 404);
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE reader_comments SET status = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.status,
      nowIso,
      id,
    );

    let syncedVercel = false;
    const effective = getEffectiveConfig(db, config);
    const baseUrl = derivePublicBaseUrl(effective.vercelPublishUrl ?? '');
    const token = (effective.vercelPublishToken ?? '').trim();
    if (row.source === 'vercel' && baseUrl && token) {
      try {
        const res = await fetch(`${baseUrl}/api/shoutout?kind=moderate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          signal: AbortSignal.timeout(8_000),
          body: JSON.stringify({ comment_id: id, status: parsed.data.status }),
        });
        syncedVercel = res.ok;
      } catch {
        syncedVercel = false;
      }
    }

    return c.json({
      ok: true,
      id,
      status: parsed.data.status,
      synced_vercel: syncedVercel,
    });
  });

}
