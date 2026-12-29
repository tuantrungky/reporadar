import type Database from 'better-sqlite3';

export interface WeeklyDigestNewsItem {
  id: string;
  headline_vi: string;
  summary_vi: string;
  category: string;
  region: 'intl' | 'vn';
  trust_level: string;
  importance_score: number;
  updated_at: string;
  source_url: string | null;
  tags: string[];
}

export interface WeeklyDigestRepoItem {
  full_name: string;
  github_url: string;
  description: string;
  category: string;
  stars: number;
  stars_1d: number;
  stars_7d: number;
  latest_release_tag: string | null;
  last_seen_at: string;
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
  top_repos: WeeklyDigestRepoItem[];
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

function parseTags(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((t) => String(t).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function firstSourceUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Array<{ url?: unknown }>;
    if (!Array.isArray(parsed)) return null;
    const url = parsed[0]?.url;
    return typeof url === 'string' && url.trim() ? url.trim() : null;
  } catch {
    return null;
  }
}

function mapNewsRow(row: Record<string, unknown>): WeeklyDigestNewsItem {
  return {
    id: String(row.id ?? ''),
    headline_vi: String(row.headline_vi ?? ''),
    summary_vi: String(row.summary_vi ?? ''),
    category: String(row.category ?? 'AI'),
    region: row.region === 'vn' ? 'vn' : 'intl',
    trust_level: String(row.trust_level ?? 'multi_source'),
    importance_score: Math.round(Number(row.importance_score ?? 0)),
    updated_at: String(row.updated_at ?? ''),
    source_url: firstSourceUrl(row.source_links_json),
    tags: parseTags(row.tags_json),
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

  const newsRows = db
    .prepare(
      `SELECT id, region, is_interest, headline_vi, summary_vi, category, trust_level,
              importance_score, source_links_json, tags_json, status, updated_at
         FROM news_clusters
        WHERE updated_at >= ?`,
    )
    .all(fromIso) as Array<Record<string, unknown>>;

  let intlCount = 0;
  let vnCount = 0;
  let pendingCount = 0;
  let hiddenCount = 0;
  let interestCount = 0;
  const tagCounts = new Map<string, number>();

  const intlPublished: WeeklyDigestNewsItem[] = [];
  const vnPublished: WeeklyDigestNewsItem[] = [];

  for (const row of newsRows) {
    const status = String(row.status ?? '');
    const isInterest = Number(row.is_interest ?? 0) !== 0;
    if (status === 'pending') pendingCount += 1;
    else if (status === 'hidden') hiddenCount += 1;
    if (isInterest) interestCount += 1;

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

  const byScoreDesc = (a: WeeklyDigestNewsItem, b: WeeklyDigestNewsItem) => {
    if (b.importance_score !== a.importance_score) return b.importance_score - a.importance_score;
    return b.updated_at.localeCompare(a.updated_at);
  };

  const topIntl = [...intlPublished].sort(byScoreDesc).slice(0, 7);
  const topVn = [...vnPublished].sort(byScoreDesc).slice(0, 5);

  const repoRows = db
    .prepare(
      `SELECT full_name, github_url, description, category, stars, stars_1d, stars_7d,
              latest_release_tag, last_seen_at
         FROM repos
        WHERE last_seen_at >= ?
        ORDER BY stars_7d DESC, stars_1d DESC, stars DESC`,
    )
    .all(fromIso) as Array<Record<string, unknown>>;

  const topRepos: WeeklyDigestRepoItem[] = repoRows.slice(0, 7).map((r) => ({
    full_name: String(r.full_name ?? ''),
    github_url: String(r.github_url ?? ''),
    description: String(r.description ?? ''),
    category: String(r.category ?? ''),
    stars: Number(r.stars ?? 0),
    stars_1d: Number(r.stars_1d ?? 0),
    stars_7d: Number(r.stars_7d ?? 0),
    latest_release_tag: r.latest_release_tag ? String(r.latest_release_tag) : null,
    last_seen_at: String(r.last_seen_at ?? ''),
  }));

  const trendingTags = [...tagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.tag.localeCompare(b.tag)))
    .slice(0, 10);

  const fmtDate = (iso: string) => iso.slice(0, 10);
  const mdLines: string[] = [
    `# Tổng kết ${days} ngày RepoRadar (${fmtDate(fromIso)} → ${fmtDate(toIso)})`,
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
      ? topIntl.map(
          (n, i) =>
            `${i + 1}. **${n.headline_vi}** (${n.importance_score}/100 · ${n.category})${n.source_url ? ` — [Nguồn](${n.source_url})` : ''}\n   ${n.summary_vi}`,
        )
      : ['- (Chưa có tin Quốc tế trong kỳ)']),
    '',
    '## Top Tin Việt Nam',
    ...(topVn.length > 0
      ? topVn.map(
          (n, i) =>
            `${i + 1}. **${n.headline_vi}** (${n.importance_score}/100)${n.source_url ? ` — [Nguồn](${n.source_url})` : ''}`,
        )
      : ['- (Chưa có tin Việt Nam trong kỳ)']),
    '',
    '## Top Repo Tăng Trưởng',
    ...(topRepos.length > 0
      ? topRepos.map(
          (r, i) =>
            `${i + 1}. [${r.full_name}](${r.github_url}) — ${r.stars}★ (+${r.stars_7d}/7d${r.latest_release_tag ? ` · ${r.latest_release_tag}` : ''})`,
        )
      : ['- (Chưa có repo cập nhật trong kỳ)']),
  ].filter((line) => line !== '');

  return {
    period: { days, from: fromIso, to: toIso, tz },
    top_intl_news: topIntl,
    top_vn_news: topVn,
    top_repos: topRepos,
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
