import type Database from 'better-sqlite3';

export type AnalyticsGranularity = 'month' | 'quarter' | 'year';
export type ReaderCommentStatus = 'approved' | 'hidden' | 'deleted';

export interface ResolvedPeriodRange {
  granularity: AnalyticsGranularity;
  period: string;
  label: string;
  startIso: string;
  endIso: string;
  monthKeys: string[];
}

export interface AnalyticsTopItem {
  item_id: string;
  item_type: 'news' | 'repo';
  title: string;
  category: string;
  views: number;
  likes: number;
  shares: number;
  saves: number;
  comments_count: number;
}

export interface AnalyticsSeriesPoint {
  bucket: string;
  label: string;
  news_published: number;
  repos_analyzed: number;
  views: number;
  likes: number;
  shares: number;
  comments: number;
}

export interface AnalyticsBreakdownRow {
  label: string;
  count: number;
}

export interface PeriodAnalyticsSummary {
  granularity: AnalyticsGranularity;
  period: string;
  label: string;
  start_iso: string;
  end_iso: string;
  production: {
    repos_analyzed: number;
    news_published_intl: number;
    news_published_vn: number;
    news_published_total: number;
    deep_dives_count: number;
    shoutouts_count: number;
  };
  engagement: {
    total_views: number;
    total_likes: number;
    total_shares: number;
    total_saves: number;
    total_comments: number;
    approved_comments: number;
    hidden_comments: number;
  };
  top_items: AnalyticsTopItem[];
  series: AnalyticsSeriesPoint[];
  by_category: AnalyticsBreakdownRow[];
  by_source: AnalyticsBreakdownRow[];
  available_periods: {
    months: string[];
    quarters: string[];
    years: string[];
  };
}

export interface ReaderCommentRow {
  id: string;
  item_id: string;
  item_type: 'news' | 'repo';
  item_title: string;
  author: string;
  message: string;
  source: 'vercel' | 'nas';
  status: ReaderCommentStatus;
  created_at: string;
  updated_at: string;
}

export interface VercelEngagementItemPayload {
  item_id: string;
  item_type: 'news' | 'repo';
  title?: string;
  category?: string;
  views?: number;
  likes?: number;
  shares?: number;
  saves?: number;
  comments_count?: number;
  updated_at?: string;
}

export interface VercelAdminSyncPayload {
  period?: string;
  engagement?: {
    period?: string;
    items?: Record<string, VercelEngagementItemPayload>;
  };
  comments?: Array<{
    id: string;
    item_id: string;
    item_type?: 'news' | 'repo';
    item_title?: string;
    author?: string;
    message: string;
    source?: 'vercel' | 'nas';
    status?: ReaderCommentStatus;
    created_at?: string;
    updated_at?: string;
  }>;
}

export function currentVnYearMonth(nowMs: number = Date.now()): { year: number; month: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date(nowMs));
    const y = Number.parseInt(parts.find((p) => p.type === 'year')?.value ?? '', 10);
    const m = Number.parseInt(parts.find((p) => p.type === 'month')?.value ?? '', 10);
    if (Number.isFinite(y) && Number.isFinite(m) && m >= 1 && m <= 12) {
      return { year: y, month: m };
    }
  } catch {
    // fallback below
  }
  const shifted = new Date(nowMs + 7 * 3600_000);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1 };
}

export function formatYearMonth(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function previousYearMonth(period: string): string {
  const m = period.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!m) return period;
  const y = Number.parseInt(m[1]!, 10);
  const mo = Number.parseInt(m[2]!, 10);
  if (mo === 1) return formatYearMonth(y - 1, 12);
  return formatYearMonth(y, mo - 1);
}

function monthToQuarter(period: string): string | null {
  const m = period.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!m) return null;
  const q = Math.floor((Number.parseInt(m[2]!, 10) - 1) / 3) + 1;
  return `${m[1]}-Q${q}`;
}

export function resolvePeriodRange(
  granularity: AnalyticsGranularity,
  rawPeriod?: string | null,
  nowMs: number = Date.now(),
): ResolvedPeriodRange {
  const cur = currentVnYearMonth(nowMs);
  const p = (rawPeriod ?? '').trim();

  if (granularity === 'year') {
    const yearMatch = p.match(/^(\d{4})$/);
    const year = yearMatch ? Number.parseInt(yearMatch[1]!, 10) : cur.year;
    const monthKeys = Array.from({ length: 12 }, (_, idx) => formatYearMonth(year, idx + 1));
    return {
      granularity: 'year',
      period: String(year),
      label: `Năm ${year}`,
      startIso: `${year}-01-01T00:00:00.000Z`,
      endIso: `${year + 1}-01-01T00:00:00.000Z`,
      monthKeys,
    };
  }

  if (granularity === 'quarter') {
    const qMatch = p.match(/^(\d{4})-Q([1-4])$/i);
    const year = qMatch ? Number.parseInt(qMatch[1]!, 10) : cur.year;
    const q = qMatch ? Number.parseInt(qMatch[2]!, 10) : Math.floor((cur.month - 1) / 3) + 1;
    const startMonth = (q - 1) * 3 + 1;
    const monthKeys = [
      formatYearMonth(year, startMonth),
      formatYearMonth(year, startMonth + 1),
      formatYearMonth(year, startMonth + 2),
    ];
    const endYear = q === 4 ? year + 1 : year;
    const endMonth = q === 4 ? 1 : startMonth + 3;
    return {
      granularity: 'quarter',
      period: `${year}-Q${q}`,
      label: `Quý ${q} / ${year}`,
      startIso: `${year}-${String(startMonth).padStart(2, '0')}-01T00:00:00.000Z`,
      endIso: `${endYear}-${String(endMonth).padStart(2, '0')}-01T00:00:00.000Z`,
      monthKeys,
    };
  }

  const mMatch = p.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  const year = mMatch ? Number.parseInt(mMatch[1]!, 10) : cur.year;
  const month = mMatch ? Number.parseInt(mMatch[2]!, 10) : cur.month;
  const endYear = month === 12 ? year + 1 : year;
  const endMonth = month === 12 ? 1 : month + 1;
  const key = formatYearMonth(year, month);
  return {
    granularity: 'month',
    period: key,
    label: `Tháng ${String(month).padStart(2, '0')}/${year}`,
    startIso: `${key}-01T00:00:00.000Z`,
    endIso: `${endYear}-${String(endMonth).padStart(2, '0')}-01T00:00:00.000Z`,
    monthKeys: [key],
  };
}

function collectAvailablePeriods(db: Database.Database, nowMs: number) {
  const cur = currentVnYearMonth(nowMs);
  const curMonth = formatYearMonth(cur.year, cur.month);
  const monthsSet = new Set<string>([curMonth]);

  const monthQueries = [
    `SELECT DISTINCT substr(created_at, 1, 7) AS ym FROM news_clusters WHERE length(created_at) >= 7`,
    `SELECT DISTINCT substr(created_at, 1, 7) AS ym FROM repo_analyses WHERE length(created_at) >= 7`,
    `SELECT DISTINCT period AS ym FROM engagement_monthly WHERE length(period) = 7`,
    `SELECT DISTINCT substr(created_at, 1, 7) AS ym FROM reader_comments WHERE length(created_at) >= 7`,
  ];

  for (const sql of monthQueries) {
    try {
      const rows = db.prepare(sql).all() as Array<{ ym: string | null }>;
      for (const r of rows) {
        if (r.ym && /^\d{4}-(0[1-9]|1[0-2])$/.test(r.ym)) {
          monthsSet.add(r.ym);
        }
      }
    } catch {
      // ignore missing table during partial migrations
    }
  }

  const months = Array.from(monthsSet).sort((a, b) => b.localeCompare(a));
  const quartersSet = new Set<string>();
  const yearsSet = new Set<string>();
  for (const ym of months) {
    const q = monthToQuarter(ym);
    if (q) quartersSet.add(q);
    yearsSet.add(ym.slice(0, 4));
  }

  return {
    months,
    quarters: Array.from(quartersSet).sort((a, b) => b.localeCompare(a)),
    years: Array.from(yearsSet).sort((a, b) => b.localeCompare(a)),
  };
}

export function buildPeriodAnalyticsSummary(
  db: Database.Database,
  granularity: AnalyticsGranularity,
  rawPeriod?: string | null,
  nowMs: number = Date.now(),
): PeriodAnalyticsSummary {
  const range = resolvePeriodRange(granularity, rawPeriod, nowMs);
  const { startIso, endIso, monthKeys } = range;

  const repoCountRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM repo_analyses WHERE created_at >= ? AND created_at < ?`)
    .get(startIso, endIso) as { cnt: number };

  const newsCounts = db
    .prepare(
      `SELECT
         SUM(CASE WHEN region = 'vn' THEN 1 ELSE 0 END) AS vn_cnt,
         SUM(CASE WHEN region != 'vn' OR region IS NULL THEN 1 ELSE 0 END) AS intl_cnt,
         SUM(CASE WHEN deep_analysis_json IS NOT NULL THEN 1 ELSE 0 END) AS deep_cnt
       FROM news_clusters
       WHERE status = 'published' AND created_at >= ? AND created_at < ?`,
    )
    .get(startIso, endIso) as { vn_cnt: number | null; intl_cnt: number | null; deep_cnt: number | null };

  const shoutoutCountRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM shoutouts WHERE created_at >= ? AND created_at < ?`)
    .get(startIso, endIso) as { cnt: number };

  const placeholders = monthKeys.map(() => '?').join(',');
  const engTotals = db
    .prepare(
      `SELECT
         COALESCE(SUM(views), 0) AS views,
         COALESCE(SUM(likes), 0) AS likes,
         COALESCE(SUM(shares), 0) AS shares,
         COALESCE(SUM(saves), 0) AS saves
       FROM engagement_monthly
       WHERE period IN (${placeholders})`,
    )
    .get(...monthKeys) as { views: number; likes: number; shares: number; saves: number };

  const commentTotals = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved,
         SUM(CASE WHEN status = 'hidden' THEN 1 ELSE 0 END) AS hidden
       FROM reader_comments
       WHERE status != 'deleted' AND created_at >= ? AND created_at < ?`,
    )
    .get(startIso, endIso) as { total: number; approved: number | null; hidden: number | null };

  const topItems = db
    .prepare(
      `SELECT
         item_id,
         item_type,
         MAX(title) AS title,
         MAX(category) AS category,
         SUM(views) AS views,
         SUM(likes) AS likes,
         SUM(shares) AS shares,
         SUM(saves) AS saves,
         SUM(comments_count) AS comments_count
       FROM engagement_monthly
       WHERE period IN (${placeholders})
       GROUP BY item_id, item_type
       ORDER BY (SUM(views) + SUM(likes) * 3 + SUM(shares) * 5 + SUM(comments_count) * 4) DESC, SUM(views) DESC
       LIMIT 10`,
    )
    .all(...monthKeys) as AnalyticsTopItem[];

  const byCategory = db
    .prepare(
      `SELECT COALESCE(NULLIF(TRIM(category), ''), 'Khác') AS label, COUNT(*) AS count
       FROM news_clusters
       WHERE status = 'published' AND created_at >= ? AND created_at < ?
       GROUP BY label
       ORDER BY count DESC
       LIMIT 10`,
    )
    .all(startIso, endIso) as AnalyticsBreakdownRow[];

  const bySource = db
    .prepare(
      `SELECT s.name AS label, COUNT(DISTINCT c.id) AS count
       FROM news_items i
       INNER JOIN news_sources s ON s.id = i.source_id
       INNER JOIN news_clusters c ON c.id = i.cluster_id
       WHERE c.status = 'published' AND c.created_at >= ? AND c.created_at < ?
       GROUP BY s.id, s.name
       ORDER BY count DESC
       LIMIT 10`,
    )
    .all(startIso, endIso) as AnalyticsBreakdownRow[];

  let series: AnalyticsSeriesPoint[];
  if (granularity === 'month') {
    const [yStr, mStr] = range.period.split('-');
    const year = Number.parseInt(yStr!, 10);
    const month = Number.parseInt(mStr!, 10);
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

    const newsByDay = new Map<string, number>();
    for (const r of db
      .prepare(
        `SELECT substr(created_at, 9, 2) AS d, COUNT(*) AS cnt
         FROM news_clusters
         WHERE status = 'published' AND created_at >= ? AND created_at < ?
         GROUP BY d`,
      )
      .all(startIso, endIso) as Array<{ d: string; cnt: number }>) {
      newsByDay.set(r.d, r.cnt);
    }

    const reposByDay = new Map<string, number>();
    for (const r of db
      .prepare(
        `SELECT substr(created_at, 9, 2) AS d, COUNT(*) AS cnt
         FROM repo_analyses
         WHERE created_at >= ? AND created_at < ?
         GROUP BY d`,
      )
      .all(startIso, endIso) as Array<{ d: string; cnt: number }>) {
      reposByDay.set(r.d, r.cnt);
    }

    const commentsByDay = new Map<string, number>();
    for (const r of db
      .prepare(
        `SELECT substr(created_at, 9, 2) AS d, COUNT(*) AS cnt
         FROM reader_comments
         WHERE status != 'deleted' AND created_at >= ? AND created_at < ?
         GROUP BY d`,
      )
      .all(startIso, endIso) as Array<{ d: string; cnt: number }>) {
      commentsByDay.set(r.d, r.cnt);
    }

    series = Array.from({ length: daysInMonth }, (_, i) => {
      const dd = String(i + 1).padStart(2, '0');
      return {
        bucket: `${range.period}-${dd}`,
        label: dd,
        news_published: newsByDay.get(dd) ?? 0,
        repos_analyzed: reposByDay.get(dd) ?? 0,
        views: 0,
        likes: 0,
        shares: 0,
        comments: commentsByDay.get(dd) ?? 0,
      };
    });
  } else {
    const newsByMonth = new Map<string, number>();
    for (const r of db
      .prepare(
        `SELECT substr(created_at, 1, 7) AS ym, COUNT(*) AS cnt
         FROM news_clusters
         WHERE status = 'published' AND created_at >= ? AND created_at < ?
         GROUP BY ym`,
      )
      .all(startIso, endIso) as Array<{ ym: string; cnt: number }>) {
      newsByMonth.set(r.ym, r.cnt);
    }

    const reposByMonth = new Map<string, number>();
    for (const r of db
      .prepare(
        `SELECT substr(created_at, 1, 7) AS ym, COUNT(*) AS cnt
         FROM repo_analyses
         WHERE created_at >= ? AND created_at < ?
         GROUP BY ym`,
      )
      .all(startIso, endIso) as Array<{ ym: string; cnt: number }>) {
      reposByMonth.set(r.ym, r.cnt);
    }

    const engByMonth = new Map<string, { views: number; likes: number; shares: number }>();
    for (const r of db
      .prepare(
        `SELECT period AS ym, COALESCE(SUM(views), 0) AS views, COALESCE(SUM(likes), 0) AS likes, COALESCE(SUM(shares), 0) AS shares
         FROM engagement_monthly
         WHERE period IN (${placeholders})
         GROUP BY period`,
      )
      .all(...monthKeys) as Array<{ ym: string; views: number; likes: number; shares: number }>) {
      engByMonth.set(r.ym, { views: r.views, likes: r.likes, shares: r.shares });
    }

    const commentsByMonth = new Map<string, number>();
    for (const r of db
      .prepare(
        `SELECT substr(created_at, 1, 7) AS ym, COUNT(*) AS cnt
         FROM reader_comments
         WHERE status != 'deleted' AND created_at >= ? AND created_at < ?
         GROUP BY ym`,
      )
      .all(startIso, endIso) as Array<{ ym: string; cnt: number }>) {
      commentsByMonth.set(r.ym, r.cnt);
    }

    series = monthKeys.map((ym) => {
      const eng = engByMonth.get(ym);
      const mm = ym.slice(5, 7);
      return {
        bucket: ym,
        label: `T${mm}`,
        news_published: newsByMonth.get(ym) ?? 0,
        repos_analyzed: reposByMonth.get(ym) ?? 0,
        views: eng?.views ?? 0,
        likes: eng?.likes ?? 0,
        shares: eng?.shares ?? 0,
        comments: commentsByMonth.get(ym) ?? 0,
      };
    });
  }

  const intlCnt = newsCounts?.intl_cnt ?? 0;
  const vnCnt = newsCounts?.vn_cnt ?? 0;

  return {
    granularity: range.granularity,
    period: range.period,
    label: range.label,
    start_iso: startIso,
    end_iso: endIso,
    production: {
      repos_analyzed: repoCountRow?.cnt ?? 0,
      news_published_intl: intlCnt,
      news_published_vn: vnCnt,
      news_published_total: intlCnt + vnCnt,
      deep_dives_count: newsCounts?.deep_cnt ?? 0,
      shoutouts_count: shoutoutCountRow?.cnt ?? 0,
    },
    engagement: {
      total_views: engTotals?.views ?? 0,
      total_likes: engTotals?.likes ?? 0,
      total_shares: engTotals?.shares ?? 0,
      total_saves: engTotals?.saves ?? 0,
      total_comments: commentTotals?.total ?? 0,
      approved_comments: commentTotals?.approved ?? 0,
      hidden_comments: commentTotals?.hidden ?? 0,
    },
    top_items: topItems,
    series,
    by_category: byCategory,
    by_source: bySource,
    available_periods: collectAvailablePeriods(db, nowMs),
  };
}

export function upsertVercelSyncPayload(
  db: Database.Database,
  payload: VercelAdminSyncPayload,
  nowIso: string = new Date().toISOString(),
): { upserted_items: number; upserted_comments: number } {
  const period = payload.engagement?.period || payload.period || '';
  const items = payload.engagement?.items ?? {};
  const comments = Array.isArray(payload.comments) ? payload.comments : [];

  const upsertEng = db.prepare(
    `INSERT INTO engagement_monthly (
       period, item_id, item_type, title, category, views, likes, shares, saves, comments_count, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(period, item_id, item_type) DO UPDATE SET
       title = CASE WHEN excluded.title != '' THEN excluded.title ELSE engagement_monthly.title END,
       category = CASE WHEN excluded.category != '' THEN excluded.category ELSE engagement_monthly.category END,
       views = excluded.views,
       likes = excluded.likes,
       shares = excluded.shares,
       saves = excluded.saves,
       comments_count = excluded.comments_count,
       updated_at = excluded.updated_at`,
  );

  const upsertCmt = db.prepare(
    `INSERT INTO reader_comments (
       id, item_id, item_type, item_title, author, message, source, status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       updated_at = excluded.updated_at
     WHERE excluded.updated_at >= reader_comments.updated_at`,
  );

  let upsertedItems = 0;
  let upsertedComments = 0;

  const tx = db.transaction(() => {
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      for (const item of Object.values(items)) {
        if (!item?.item_id || (item.item_type !== 'news' && item.item_type !== 'repo')) continue;
        upsertEng.run(
          period,
          item.item_id,
          item.item_type,
          item.title ?? '',
          item.category ?? '',
          Math.max(0, Math.trunc(item.views ?? 0)),
          Math.max(0, Math.trunc(item.likes ?? 0)),
          Math.max(0, Math.trunc(item.shares ?? 0)),
          Math.max(0, Math.trunc(item.saves ?? 0)),
          Math.max(0, Math.trunc(item.comments_count ?? 0)),
          item.updated_at || nowIso,
        );
        upsertedItems += 1;
      }
    }

    for (const c of comments) {
      if (!c?.id || !c.item_id || !c.message) continue;
      const itemType = c.item_type === 'repo' ? 'repo' : 'news';
      const status: ReaderCommentStatus =
        c.status === 'hidden' || c.status === 'deleted' ? c.status : 'approved';
      const source = c.source === 'nas' ? 'nas' : 'vercel';
      const createdAt = c.created_at || nowIso;
      const updatedAt = c.updated_at || createdAt;
      upsertCmt.run(
        c.id,
        c.item_id,
        itemType,
        c.item_title ?? '',
        c.author?.trim() || 'Ẩn danh',
        c.message,
        source,
        status,
        createdAt,
        updatedAt,
      );
      upsertedComments += 1;
    }
  });

  tx();
  return { upserted_items: upsertedItems, upserted_comments: upsertedComments };
}

export function listReaderComments(
  db: Database.Database,
  statusFilter: 'all' | 'approved' | 'hidden' = 'all',
  limit = 100,
): {
  items: ReaderCommentRow[];
  counts: { all: number; approved: number; hidden: number };
} {
  const safeLimit = Math.max(1, Math.min(300, Math.trunc(limit)));
  const items =
    statusFilter === 'all'
      ? (db
          .prepare(
            `SELECT id, item_id, item_type, item_title, author, message, source, status, created_at, updated_at
             FROM reader_comments
             WHERE status != 'deleted'
             ORDER BY created_at DESC
             LIMIT ?`,
          )
          .all(safeLimit) as ReaderCommentRow[])
      : (db
          .prepare(
            `SELECT id, item_id, item_type, item_title, author, message, source, status, created_at, updated_at
             FROM reader_comments
             WHERE status = ?
             ORDER BY created_at DESC
             LIMIT ?`,
          )
          .all(statusFilter, safeLimit) as ReaderCommentRow[]);

  const countRow = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status != 'deleted' THEN 1 ELSE 0 END) AS all_cnt,
         SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved_cnt,
         SUM(CASE WHEN status = 'hidden' THEN 1 ELSE 0 END) AS hidden_cnt
       FROM reader_comments`,
    )
    .get() as { all_cnt: number | null; approved_cnt: number | null; hidden_cnt: number | null };

  return {
    items,
    counts: {
      all: countRow?.all_cnt ?? 0,
      approved: countRow?.approved_cnt ?? 0,
      hidden: countRow?.hidden_cnt ?? 0,
    },
  };
}
