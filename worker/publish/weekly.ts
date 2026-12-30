import type Database from 'better-sqlite3';
import { getOwnerAvatarUrl } from '../digest/images.js';

export interface WeeklyDigestNewsItem {
  id: string;
  headline_vi: string;
  summary_vi: string;
  takeaway_vi: string;
  category: string;
  region: 'intl' | 'vn';
  is_interest: boolean;
  trust_level: string;
  importance_score: number;
  updated_at: string;
  source_url: string | null;
  source_name: string | null;
  source_count: number;
  hero_image_url: string | null;
  primary_media_type: string;
  key_points: string[];
  tags: string[];
}

export interface WeeklyDigestRepoItem {
  full_name: string;
  github_url: string;
  description: string;
  artifact_type: string;
  layer: string;
  category: string;
  stars: number;
  stars_1d: number;
  stars_7d: number;
  forks: number;
  fit_score: number | null;
  tldr: string;
  user_status: string;
  latest_release_tag: string | null;
  last_seen_at: string;
  preview_image_url: string;
  owner_avatar_url: string;
  compatibility_tags: string[];
}

export interface WeeklyDigest {
  period: {
    days: number;
    from: string;
    to: string;
    tz: string;
  };
  top_intl_news: WeeklyDigestNewsItem[];
  top_vn_news: WeeklyDigestNewsItem[];
  top_interest_news: WeeklyDigestNewsItem[];
  top_repos: WeeklyDigestRepoItem[];
  watchlist_repos: WeeklyDigestRepoItem[];
  trending_tags: Array<{ tag: string; count: number }>;
  health_metrics: {
    total_published_news: number;
    intl_count: number;
    vn_count: number;
    pending_count: number;
    hidden_count: number;
    interest_count: number;
    repos_seen_count: number;
  };
  markdown_vi: string;
}

function tableExists(db: Database.Database, name: string): boolean {
  const row = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1")
    .get(name);
  return Boolean(row);
}

function getColumnSet(db: Database.Database, table: string): Set<string> {
  if (!tableExists(db, table)) return new Set();
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function parseStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((t) => String(t).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function parseSourcesMeta(raw: unknown): { url: string | null; source_name: string | null; count: number } {
  if (typeof raw !== 'string' || !raw.trim()) return { url: null, source_name: null, count: 0 };
  try {
    const parsed = JSON.parse(raw) as Array<{ url?: unknown; source_name?: unknown }>;
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return { url: null, source_name: null, count: 0 };
    }
    const first = parsed[0];
    const url = typeof first?.url === 'string' && first.url.trim() ? first.url.trim() : null;
    let sourceName =
      typeof first?.source_name === 'string' && first.source_name.trim()
        ? first.source_name.trim()
        : null;
    if (!sourceName && url) {
      try {
        sourceName = new URL(url).hostname.replace(/^www\./, '');
      } catch {
        sourceName = null;
      }
    }
    return { url, source_name: sourceName, count: parsed.length };
  } catch {
    return { url: null, source_name: null, count: 0 };
  }
}

function safeHttpsOrNull(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('https://')) return null;
  return trimmed;
}

function mapNewsRow(row: Record<string, unknown>): WeeklyDigestNewsItem {
  const src = parseSourcesMeta(row.source_links_json);
  return {
    id: String(row.id ?? ''),
    headline_vi: String(row.headline_vi ?? ''),
    summary_vi: String(row.summary_vi ?? ''),
    takeaway_vi: String(row.takeaway_vi ?? ''),
    category: String(row.category ?? 'AI'),
    region: row.region === 'vn' ? 'vn' : 'intl',
    is_interest: Number(row.is_interest ?? 0) !== 0,
    trust_level: String(row.trust_level ?? 'multi_source'),
    importance_score: Math.round(Number(row.importance_score ?? 0)),
    updated_at: String(row.updated_at ?? ''),
    source_url: src.url,
    source_name: src.source_name,
    source_count: src.count || 1,
    hero_image_url: safeHttpsOrNull(row.hero_image_url),
    primary_media_type: String(row.primary_media_type ?? 'article'),
    key_points: parseStringArray(row.key_points_json).slice(0, 4),
    tags: parseStringArray(row.tags_json),
  };
}

function mapRepoRow(r: Record<string, unknown>): WeeklyDigestRepoItem {
  const fullName = String(r.full_name ?? '');
  const avatar = getOwnerAvatarUrl(fullName);
  const cachedImg = safeHttpsOrNull(r.cached_preview_image_url);
  const previewImg =
    cachedImg || (fullName.includes('/') ? `https://opengraph.githubassets.com/1/${fullName}` : avatar);
  return {
    full_name: fullName,
    github_url: String(r.github_url ?? ''),
    description: String(r.description ?? ''),
    artifact_type: String(r.artifact_type ?? 'Product candidate'),
    layer: String(r.layer ?? ''),
    category: String(r.category ?? ''),
    stars: Number(r.stars ?? 0),
    stars_1d: Number(r.stars_1d ?? 0),
    stars_7d: Number(r.stars_7d ?? 0),
    forks: Number(r.forks ?? 0),
    fit_score: r.fit_score === null || r.fit_score === undefined ? null : Math.round(Number(r.fit_score)),
    tldr: String(r.tldr ?? ''),
    user_status: String(r.user_status ?? 'unread'),
    latest_release_tag: r.latest_release_tag ? String(r.latest_release_tag) : null,
    last_seen_at: String(r.last_seen_at ?? ''),
    preview_image_url: previewImg,
    owner_avatar_url: avatar,
    compatibility_tags: parseStringArray(r.compatibility_tags_json),
  };
}

export function buildWeeklyDigest(
  db: Database.Database,
  options: { days?: number; now?: Date; tz?: string } = {},
): WeeklyDigest {
  const days = Math.max(1, Math.min(30, Math.round(options.days ?? 7)));
  const now = options.now ?? new Date();
  const tz = options.tz ?? 'Asia/Ho_Chi_Minh';
  const fromDate = new Date(now.getTime() - days * 86_400_000);
  const fromIso = fromDate.toISOString();
  const toIso = now.toISOString();

  let intlCount = 0;
  let vnCount = 0;
  let pendingCount = 0;
  let hiddenCount = 0;
  let interestCount = 0;
  const tagCounts = new Map<string, number>();

  const intlPublished: WeeklyDigestNewsItem[] = [];
  const vnPublished: WeeklyDigestNewsItem[] = [];
  const interestPublished: WeeklyDigestNewsItem[] = [];

  if (tableExists(db, 'news_clusters')) {
    const cols = getColumnSet(db, 'news_clusters');
    const selectCols = [
      'id',
      cols.has('region') ? 'region' : "'intl' AS region",
      cols.has('is_interest') ? 'is_interest' : '0 AS is_interest',
      'headline_vi',
      'summary_vi',
      cols.has('takeaway_vi') ? 'takeaway_vi' : "'' AS takeaway_vi",
      'category',
      'trust_level',
      'importance_score',
      'source_links_json',
      cols.has('tags_json') ? 'tags_json' : "'[]' AS tags_json",
      cols.has('hero_image_url') ? 'hero_image_url' : 'NULL AS hero_image_url',
      cols.has('primary_media_type') ? 'primary_media_type' : "'article' AS primary_media_type",
      cols.has('key_points_json') ? 'key_points_json' : "'[]' AS key_points_json",
      'status',
      'updated_at',
    ].join(', ');

    const newsRows = db
      .prepare(`SELECT ${selectCols} FROM news_clusters WHERE updated_at >= ?`)
      .all(fromIso) as Array<Record<string, unknown>>;

    for (const row of newsRows) {
      const status = String(row.status ?? '');
      const isInterest = Number(row.is_interest ?? 0) !== 0;
      if (status === 'pending') pendingCount += 1;
      else if (status === 'hidden') hiddenCount += 1;
      if (isInterest) {
        interestCount += 1;
        if (status !== 'hidden') {
          interestPublished.push(mapNewsRow(row));
        }
      }

      if (status !== 'published' || isInterest) continue;
      const item = mapNewsRow(row);
      if (item.region === 'vn') {
        vnCount += 1;
        vnPublished.push(item);
      } else {
        intlCount += 1;
        intlPublished.push(item);
      }
      for (const tag of item.tags) {
        const key = tag.toLowerCase();
        tagCounts.set(key, (tagCounts.get(key) ?? 0) + 1);
      }
    }
  }

  const byScoreDesc = (a: WeeklyDigestNewsItem, b: WeeklyDigestNewsItem) => {
    if (b.importance_score !== a.importance_score) return b.importance_score - a.importance_score;
    return b.updated_at.localeCompare(a.updated_at);
  };
  const byRecentDesc = (a: WeeklyDigestNewsItem, b: WeeklyDigestNewsItem) => {
    const cmp = b.updated_at.localeCompare(a.updated_at);
    return cmp !== 0 ? cmp : b.importance_score - a.importance_score;
  };

  const topIntl = [...intlPublished].sort(byScoreDesc).slice(0, 10);
  const topVn = [...vnPublished].sort(byScoreDesc).slice(0, 10);
  const topInterest = [...interestPublished].sort(byRecentDesc).slice(0, 10);

  let repoRows: Array<Record<string, unknown>> = [];
  let watchlistRows: Array<Record<string, unknown>> = [];

  if (tableExists(db, 'repos')) {
    const hasAnalyses = tableExists(db, 'repo_analyses');
    const hasCache = tableExists(db, 'goodailist_cache');
    const cacheCols = hasCache ? getColumnSet(db, 'goodailist_cache') : new Set<string>();
    const hasCachedPreview = cacheCols.has('preview_image_url');

    const joinAnalysis = hasAnalyses
      ? `LEFT JOIN (
           SELECT a1.repo_id, a1.relevance_score, a1.tldr, a1.compatibility_tags_json
             FROM repo_analyses a1
            INNER JOIN (SELECT repo_id, MAX(created_at) AS max_c FROM repo_analyses GROUP BY repo_id) a2
               ON a1.repo_id = a2.repo_id AND a1.created_at = a2.max_c
         ) a ON a.repo_id = r.id`
      : '';
    const joinCache = hasCachedPreview
      ? `LEFT JOIN goodailist_cache c ON LOWER(c.full_name) = LOWER(r.full_name)`
      : '';

    const repoSelect = `
      r.full_name, r.github_url, r.description, r.artifact_type, r.layer, r.category,
      r.stars, r.stars_1d, r.stars_7d, r.forks, r.user_status,
      r.latest_release_tag, r.last_seen_at,
      ${hasAnalyses ? 'a.relevance_score AS fit_score, a.tldr, a.compatibility_tags_json' : 'NULL AS fit_score, \'\' AS tldr, \'[]\' AS compatibility_tags_json'},
      ${hasCachedPreview ? 'c.preview_image_url AS cached_preview_image_url' : 'NULL AS cached_preview_image_url'}
    `;

    repoRows = db
      .prepare(
        `SELECT ${repoSelect}
           FROM repos r
           ${joinAnalysis}
           ${joinCache}
          WHERE r.last_seen_at >= ?
          ORDER BY r.stars_7d DESC, r.stars_1d DESC, r.stars DESC`,
      )
      .all(fromIso) as Array<Record<string, unknown>>;

    watchlistRows = db
      .prepare(
        `SELECT ${repoSelect}
           FROM repos r
           ${joinAnalysis}
           ${joinCache}
          WHERE r.user_status = 'watchlist'
          ORDER BY r.stars_7d DESC, r.stars_1d DESC, r.stars DESC
          LIMIT 12`,
      )
      .all() as Array<Record<string, unknown>>;
  }

  const topRepos: WeeklyDigestRepoItem[] = repoRows.slice(0, 15).map(mapRepoRow);
  const watchlistRepos: WeeklyDigestRepoItem[] = watchlistRows.map(mapRepoRow);

  const trendingTags = [...tagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.tag.localeCompare(b.tag)))
    .slice(0, 10);

  const fmtDate = (iso: string) => iso.slice(0, 10);
  const mdLines: string[] = [
    `# Tổng kết ${days} ngày Radar Công Nghệ (${fmtDate(fromIso)} → ${fmtDate(toIso)})`,
    '',
    `- Tin đã đăng: **${intlCount + vnCount}** (Quốc tế: ${intlCount}, Việt Nam: ${vnCount})`,
    `- Tin chờ duyệt: ${pendingCount} · Ẩn: ${hiddenCount} · Quan tâm: ${interestCount}`,
    `- Repo cập nhật: **${repoRows.length}**`,
    trendingTags.length > 0
      ? `- Chủ đề nổi bật: ${trendingTags.slice(0, 6).map((t) => `#${t.tag} (${t.count})`).join(', ')}`
      : '',
    '',
    '## Top Tin Quốc Tế',
    ...(topIntl.length > 0
      ? topIntl.slice(0, 7).map(
          (n, i) =>
            `${i + 1}. **${n.headline_vi}** (${n.importance_score}/100 · ${n.category})${n.source_url ? ` — [Nguồn](${n.source_url})` : ''}\n   ${n.summary_vi}`,
        )
      : ['- (Chưa có tin Quốc tế trong kỳ)']),
    '',
    '## Top Tin Việt Nam',
    ...(topVn.length > 0
      ? topVn.slice(0, 5).map(
          (n, i) =>
            `${i + 1}. **${n.headline_vi}** (${n.importance_score}/100)${n.source_url ? ` — [Nguồn](${n.source_url})` : ''}`,
        )
      : ['- (Chưa có tin Việt Nam trong kỳ)']),
    '',
    '## Top Repo Tăng Trưởng',
    ...(topRepos.length > 0
      ? topRepos.slice(0, 7).map(
          (r, i) =>
            `${i + 1}. [${r.full_name}](${r.github_url}) — ${r.stars}★ (+${r.stars_7d}/7d${r.latest_release_tag ? ` · ${r.latest_release_tag}` : ''})`,
        )
      : ['- (Chưa có repo cập nhật trong kỳ)']),
  ].filter((line) => line !== '');

  return {
    period: { days, from: fromIso, to: toIso, tz },
    top_intl_news: topIntl,
    top_vn_news: topVn,
    top_interest_news: topInterest,
    top_repos: topRepos,
    watchlist_repos: watchlistRepos,
    trending_tags: trendingTags,
    health_metrics: {
      total_published_news: intlCount + vnCount,
      intl_count: intlCount,
      vn_count: vnCount,
      pending_count: pendingCount,
      hidden_count: hiddenCount,
      interest_count: interestCount,
      repos_seen_count: repoRows.length,
    },
    markdown_vi: `${mdLines.join('\n')}\n`,
  };
}
