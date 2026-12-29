import type Database from 'better-sqlite3';

export const SNIPPET_HL_START = '\u0001';
export const SNIPPET_HL_END = '\u0002';

export type KnowledgeScope = 'all' | 'news' | 'repos';
export type KnowledgeRegion = 'all' | 'intl' | 'vn' | 'interests';

export interface KnowledgeSearchParams {
  q?: string;
  scope?: KnowledgeScope;
  region?: KnowledgeRegion;
  includeArchived?: boolean;
  onlyArchived?: boolean;
  days?: number;
  category?: string;
  limit?: number;
  offset?: number;
}

export interface KnowledgeArchiveStats {
  totalNews: number;
  activeNews: number;
  archivedNews: number;
  interestNews: number;
  totalRepos: number;
  oldestNewsAt: string | null;
}

export interface KnowledgeSearchItem {
  kind: 'news' | 'repo';
  id: string;
  title: string;
  snippet: string;
  region: 'intl' | 'vn' | 'interests' | null;
  category: string;
  tags: string[];
  is_archived: boolean;
  is_interest: boolean;
  score: number;
  stars?: number;
  stars_7d?: number;
  fit_score?: number | null;
  url: string | null;
  date: string;
}

export interface KnowledgeSearchResponse {
  items: KnowledgeSearchItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  stats: KnowledgeArchiveStats;
  ftsQuery: string;
}

const FTS_KEYWORDS = new Set(['and', 'or', 'not', 'near']);

/**
 * Converts arbitrary user input (including Vietnamese diacritics, C++, gpt-5.4,
 * quotes, or FTS operators) into a safe SQLite FTS5 prefix query.
 */
export function buildSafeFtsQuery(raw: string): string {
  const cleaned = String(raw ?? '')
    .normalize('NFC')
    .replace(/["'*():^+\-{}\[\]/\\|<>.,;!?~`@#$%&=]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';

  const rawTokens = cleaned
    .split(' ')
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 || /^\d+$/.test(t));

  if (rawTokens.length === 0) return '';

  const filtered =
    rawTokens.length === 1 && FTS_KEYWORDS.has(rawTokens[0]!.toLowerCase())
      ? rawTokens
      : rawTokens.filter((t) => !FTS_KEYWORDS.has(t.toLowerCase()));

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const tok of filtered) {
    const key = tok.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(tok);
    if (unique.length >= 12) break;
  }

  return unique.map((tok) => `"${tok}"*`).join(' ');
}

function safeParseStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function extractFirstSourceUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (entry && typeof entry === 'object' && typeof (entry as { url?: unknown }).url === 'string') {
          const u = String((entry as { url: string }).url).trim();
          if (/^https?:\/\//i.test(u)) return u;
        }
      }
    }
  } catch {
    // ignore malformed json
  }
  return null;
}

export function getKnowledgeArchiveStats(db: Database.Database): KnowledgeArchiveStats {
  const nowIso = new Date().toISOString();
  let totalNews = 0;
  let activeNews = 0;
  let archivedNews = 0;
  let interestNews = 0;
  let oldestNewsAt: string | null = null;
  let totalRepos = 0;

  try {
    const newsStats = db
      .prepare(
        `SELECT
          COUNT(CASE WHEN status = 'published' OR archived_at IS NOT NULL OR COALESCE(is_interest, 0) = 1 THEN 1 END) AS total_news,
          COUNT(CASE WHEN status = 'published' AND (expires_at IS NULL OR expires_at >= ?) THEN 1 END) AS active_news,
          COUNT(CASE WHEN archived_at IS NOT NULL THEN 1 END) AS archived_news,
          COUNT(CASE WHEN COALESCE(is_interest, 0) = 1 THEN 1 END) AS interest_news,
          MIN(CASE WHEN status = 'published' OR archived_at IS NOT NULL OR COALESCE(is_interest, 0) = 1 THEN updated_at END) AS oldest_news_at
         FROM news_clusters`,
      )
      .get(nowIso) as {
      total_news: number;
      active_news: number;
      archived_news: number;
      interest_news: number;
      oldest_news_at: string | null;
    };
    totalNews = Number(newsStats?.total_news ?? 0);
    activeNews = Number(newsStats?.active_news ?? 0);
    archivedNews = Number(newsStats?.archived_news ?? 0);
    interestNews = Number(newsStats?.interest_news ?? 0);
    oldestNewsAt = newsStats?.oldest_news_at ?? null;
  } catch {
    // Table may not exist in isolated test DBs
  }

  try {
    const repoStats = db
      .prepare(`SELECT COUNT(*) AS cnt FROM repos WHERE COALESCE(user_status, '') != 'ignored'`)
      .get() as { cnt: number };
    totalRepos = Number(repoStats?.cnt ?? 0);
  } catch {
    // ignore
  }

  return {
    totalNews,
    activeNews,
    archivedNews,
    interestNews,
    totalRepos,
    oldestNewsAt,
  };
}

export function rebuildKnowledgeFts(db: Database.Database): {
  newsIndexed: number;
  reposIndexed: number;
  latencyMs: number;
} {
  const start = Date.now();
  let newsIndexed = 0;
  let reposIndexed = 0;

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM news_clusters_fts').run();
    const newsRes = db
      .prepare(
        `INSERT INTO news_clusters_fts(
           cluster_id, headline_vi, summary_vi, detail_vi, takeaway_vi, tags_text, category
         )
         SELECT
           id,
           COALESCE(headline_vi, ''),
           COALESCE(summary_vi, ''),
           COALESCE(detail_vi, ''),
           COALESCE(takeaway_vi, ''),
           COALESCE(tags_json, ''),
           COALESCE(category, '')
         FROM news_clusters`,
      )
      .run();
    newsIndexed = newsRes.changes;

    db.prepare('DELETE FROM repos_fts').run();
    const repoRes = db
      .prepare(
        `INSERT INTO repos_fts(
           repo_id, full_name, description, category, layer, tldr, markdown_vi
         )
         SELECT
           r.id,
           COALESCE(r.full_name, ''),
           COALESCE(r.description, ''),
           COALESCE(r.category, ''),
           COALESCE(r.layer, ''),
           COALESCE((SELECT ra.tldr FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1), ''),
           COALESCE((SELECT ra.markdown_vi FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1), '')
         FROM repos r`,
      )
      .run();
    reposIndexed = repoRes.changes;
  });

  tx();
  return {
    newsIndexed,
    reposIndexed,
    latencyMs: Date.now() - start,
  };
}

function computeRecencyBoost(isoDate: string, nowMs: number): number {
  const ts = Date.parse(isoDate || '');
  if (!Number.isFinite(ts)) return 0;
  const ageDays = Math.max(0, (nowMs - ts) / 86_400_000);
  // Gentle recency boost in range (0, 2.0] so newer articles win ties without hiding strong old matches
  return 2.0 / (1 + ageDays / 30);
}

export function searchKnowledgeBase(
  db: Database.Database,
  params: KnowledgeSearchParams = {},
): KnowledgeSearchResponse {
  const scope: KnowledgeScope =
    params.scope === 'news' || params.scope === 'repos' ? params.scope : 'all';
  const region: KnowledgeRegion =
    params.region === 'intl' || params.region === 'vn' || params.region === 'interests'
      ? params.region
      : 'all';
  const includeArchived = params.includeArchived !== false;
  const onlyArchived = Boolean(params.onlyArchived);
  const category = (params.category ?? '').trim();
  const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 25)));
  const offset = Math.max(0, Math.floor(params.offset ?? 0));
  const rawQuery = (params.q ?? '').trim();
  const ftsQuery = buildSafeFtsQuery(rawQuery);
  const days =
    Number.isFinite(params.days) && (params.days ?? 0) > 0
      ? Math.floor(params.days!)
      : 0;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cutoffIso = days > 0 ? new Date(nowMs - days * 86_400_000).toISOString() : null;

  const stats = getKnowledgeArchiveStats(db);
  const ranked: Array<{ item: KnowledgeSearchItem; sortScore: number }> = [];

  // 1. News & Archive search
  if (scope !== 'repos') {
    const where: string[] = [
      "(nc.status = 'published' OR nc.archived_at IS NOT NULL OR COALESCE(nc.is_interest, 0) = 1)",
    ];
    const sqlParams: unknown[] = [];

    if (onlyArchived) {
      where.push('nc.archived_at IS NOT NULL');
    } else if (!includeArchived) {
      where.push('(nc.expires_at IS NULL OR nc.expires_at >= ? OR COALESCE(nc.is_interest, 0) = 1)');
      sqlParams.push(nowIso);
    }

    if (region === 'interests') {
      where.push('COALESCE(nc.is_interest, 0) = 1');
    } else if (region === 'intl' || region === 'vn') {
      where.push("COALESCE(nc.is_interest, 0) = 0 AND COALESCE(nc.region, 'intl') = ?");
      sqlParams.push(region);
    }

    if (cutoffIso) {
      where.push('nc.updated_at >= ?');
      sqlParams.push(cutoffIso);
    }
    if (category) {
      where.push('LOWER(COALESCE(nc.category, \'\')) = ?');
      sqlParams.push(category.toLowerCase());
    }

    if (ftsQuery) {
      const sql = `
        SELECT
          nc.id, nc.region, nc.is_interest, nc.headline_vi, nc.summary_vi, nc.detail_vi,
          nc.category, nc.tags_json, nc.importance_score, nc.archived_at, nc.source_links_json,
          nc.updated_at,
          bm25(news_clusters_fts, 0.0, 4.0, 2.0, 1.0, 1.5, 2.0, 1.0) AS rank_val,
          snippet(news_clusters_fts, 3, '${SNIPPET_HL_START}', '${SNIPPET_HL_END}', '…', 24) AS detail_snip,
          snippet(news_clusters_fts, 2, '${SNIPPET_HL_START}', '${SNIPPET_HL_END}', '…', 24) AS summary_snip,
          snippet(news_clusters_fts, 1, '${SNIPPET_HL_START}', '${SNIPPET_HL_END}', '…', 24) AS headline_snip
        FROM news_clusters_fts
        INNER JOIN news_clusters nc ON nc.id = news_clusters_fts.cluster_id
        WHERE news_clusters_fts MATCH ? AND ${where.join(' AND ')}
        ORDER BY rank_val ASC, nc.updated_at DESC
        LIMIT 300
      `;
      const rows = db.prepare(sql).all(ftsQuery, ...sqlParams) as Array<Record<string, unknown>>;
      for (const r of rows) {
        const bm25Raw = Number(r.rank_val ?? 0);
        const relevance = Math.max(0, -bm25Raw);
        const updatedAt = String(r.updated_at ?? '');
        const isInterest = Number(r.is_interest ?? 0) === 1;
        const rawSnip =
          typeof r.detail_snip === 'string' && r.detail_snip.includes(SNIPPET_HL_START)
            ? r.detail_snip
            : typeof r.summary_snip === 'string' && r.summary_snip.includes(SNIPPET_HL_START)
              ? r.summary_snip
              : typeof r.headline_snip === 'string' && r.headline_snip.includes(SNIPPET_HL_START)
                ? r.headline_snip
                : String(r.summary_vi ?? '');
        ranked.push({
          sortScore: relevance + computeRecencyBoost(updatedAt, nowMs),
          item: {
            kind: 'news',
            id: String(r.id),
            title: String(r.headline_vi ?? ''),
            snippet: rawSnip.replace(/\s+/g, ' ').trim(),
            region: isInterest ? 'interests' : r.region === 'vn' ? 'vn' : 'intl',
            category: String(r.category ?? 'AI'),
            tags: safeParseStringArray(r.tags_json),
            is_archived: Boolean(r.archived_at),
            is_interest: isInterest,
            score: Number(r.importance_score ?? 0),
            url: extractFirstSourceUrl(r.source_links_json),
            date: updatedAt,
          },
        });
      }
    } else {
      const sql = `
        SELECT
          nc.id, nc.region, nc.is_interest, nc.headline_vi, nc.summary_vi,
          nc.category, nc.tags_json, nc.importance_score, nc.archived_at, nc.source_links_json,
          nc.updated_at
        FROM news_clusters nc
        WHERE ${where.join(' AND ')}
        ORDER BY nc.updated_at DESC, nc.importance_score DESC
        LIMIT 300
      `;
      const rows = db.prepare(sql).all(...sqlParams) as Array<Record<string, unknown>>;
      for (const r of rows) {
        const updatedAt = String(r.updated_at ?? '');
        const isInterest = Number(r.is_interest ?? 0) === 1;
        ranked.push({
          sortScore: Date.parse(updatedAt || '') || 0,
          item: {
            kind: 'news',
            id: String(r.id),
            title: String(r.headline_vi ?? ''),
            snippet: String(r.summary_vi ?? '').replace(/\s+/g, ' ').trim(),
            region: isInterest ? 'interests' : r.region === 'vn' ? 'vn' : 'intl',
            category: String(r.category ?? 'AI'),
            tags: safeParseStringArray(r.tags_json),
            is_archived: Boolean(r.archived_at),
            is_interest: isInterest,
            score: Number(r.importance_score ?? 0),
            url: extractFirstSourceUrl(r.source_links_json),
            date: updatedAt,
          },
        });
      }
    }
  }

  // 2. Tracked Repos search
  if (scope !== 'news' && region === 'all' && !onlyArchived) {
    const repoWhere: string[] = ["COALESCE(r.user_status, '') != 'ignored'"];
    const repoParams: unknown[] = [];

    if (cutoffIso) {
      repoWhere.push('r.last_seen_at >= ?');
      repoParams.push(cutoffIso);
    }
    if (category) {
      repoWhere.push('LOWER(COALESCE(r.category, \'\')) = ?');
      repoParams.push(category.toLowerCase());
    }

    if (ftsQuery) {
      const sql = `
        SELECT
          r.id, r.full_name, r.description, r.category, r.github_url, r.stars, r.stars_7d, r.last_seen_at,
          (SELECT ra.relevance_score FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1) AS fit_score,
          (SELECT ra.tldr FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1) AS tldr,
          bm25(repos_fts, 0.0, 4.0, 2.0, 1.5, 1.0, 2.5, 1.0) AS rank_val,
          snippet(repos_fts, 6, '${SNIPPET_HL_START}', '${SNIPPET_HL_END}', '…', 24) AS md_snip,
          snippet(repos_fts, 5, '${SNIPPET_HL_START}', '${SNIPPET_HL_END}', '…', 24) AS tldr_snip
        FROM repos_fts
        INNER JOIN repos r ON r.id = repos_fts.repo_id
        WHERE repos_fts MATCH ? AND ${repoWhere.join(' AND ')}
        ORDER BY rank_val ASC, r.stars DESC
        LIMIT 200
      `;
      const rows = db.prepare(sql).all(ftsQuery, ...repoParams) as Array<Record<string, unknown>>;
      for (const r of rows) {
        const bm25Raw = Number(r.rank_val ?? 0);
        const relevance = Math.max(0, -bm25Raw);
        const lastSeen = String(r.last_seen_at ?? '');
        const rawSnip =
          typeof r.tldr_snip === 'string' && r.tldr_snip.includes(SNIPPET_HL_START)
            ? r.tldr_snip
            : typeof r.md_snip === 'string' && r.md_snip.includes(SNIPPET_HL_START)
              ? r.md_snip
              : String(r.tldr ?? r.description ?? '');
        ranked.push({
          sortScore: relevance + computeRecencyBoost(lastSeen, nowMs),
          item: {
            kind: 'repo',
            id: String(r.id),
            title: String(r.full_name ?? ''),
            snippet: rawSnip.replace(/\s+/g, ' ').trim(),
            region: null,
            category: String(r.category ?? 'AI Tools'),
            tags: [],
            is_archived: false,
            is_interest: false,
            score: Number(r.fit_score ?? 0),
            stars: Number(r.stars ?? 0),
            stars_7d: Number(r.stars_7d ?? 0),
            fit_score: r.fit_score == null ? null : Number(r.fit_score),
            url: r.github_url ? String(r.github_url) : null,
            date: lastSeen,
          },
        });
      }
    } else {
      const sql = `
        SELECT
          r.id, r.full_name, r.description, r.category, r.github_url, r.stars, r.stars_7d, r.last_seen_at,
          (SELECT ra.relevance_score FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1) AS fit_score,
          (SELECT ra.tldr FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1) AS tldr
        FROM repos r
        WHERE ${repoWhere.join(' AND ')}
        ORDER BY r.last_seen_at DESC, r.stars DESC
        LIMIT 200
      `;
      const rows = db.prepare(sql).all(...repoParams) as Array<Record<string, unknown>>;
      for (const r of rows) {
        const lastSeen = String(r.last_seen_at ?? '');
        ranked.push({
          sortScore: Date.parse(lastSeen || '') || 0,
          item: {
            kind: 'repo',
            id: String(r.id),
            title: String(r.full_name ?? ''),
            snippet: String(r.tldr ?? r.description ?? '').replace(/\s+/g, ' ').trim(),
            region: null,
            category: String(r.category ?? 'AI Tools'),
            tags: [],
            is_archived: false,
            is_interest: false,
            score: Number(r.fit_score ?? 0),
            stars: Number(r.stars ?? 0),
            stars_7d: Number(r.stars_7d ?? 0),
            fit_score: r.fit_score == null ? null : Number(r.fit_score),
            url: r.github_url ? String(r.github_url) : null,
            date: lastSeen,
          },
        });
      }
    }
  }

  ranked.sort((a, b) => b.sortScore - a.sortScore);
  const total = ranked.length;
  const pageItems = ranked.slice(offset, offset + limit).map((x) => x.item);

  return {
    items: pageItems,
    total,
    limit,
    offset,
    hasMore: offset + pageItems.length < total,
    stats,
    ftsQuery,
  };
}
