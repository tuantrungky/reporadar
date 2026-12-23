import { load } from 'cheerio';
import { GoodAIListRowSchema, type ArtifactType, type GoodAIListRow } from '../schemas.js';
import { extractGithubRepoFromHref, parseCompactNumber } from './parser.js';

export type FallbackSourceTag = 'github_trending' | 'github_search';

export interface FallbackGoodAIListRow extends GoodAIListRow {
  source_tag: FallbackSourceTag;
}

export interface SnapshotStarBaseline {
  stars1dAgo: number | null;
  stars7dAgo: number | null;
}

export interface CrawlGitHubFallbackOptions {
  githubToken?: string;
  snapshotBaselines?: Map<string, SnapshotStarBaseline>;
  fetchImpl?: typeof fetch;
  minRepos?: number;
}

export interface CrawlGitHubFallbackResult {
  rows: FallbackGoodAIListRow[];
  source: FallbackSourceTag;
}

const REQUEST_TIMEOUT_MS = 10_000;
const USER_AGENT = 'GoodAIList-Daily-Radar/1.0';

function inferArtifactType(fullName: string, description: string): ArtifactType {
  const hay = `${fullName} ${description}`.toLowerCase();
  if (hay.includes('mcp') || hay.includes('model context protocol')) return 'MCP server';
  if (hay.includes('skill')) return 'Skill';
  if (hay.includes('benchmark') || hay.includes('eval')) return 'Benchmark';
  if (hay.includes('dataset') || hay.includes('corpus')) return 'Dataset';
  return 'Product candidate';
}

interface TrendingDraft {
  owner: string;
  name: string;
  full_name: string;
  github_url: string;
  stars: number;
  forks: number;
  stars_1d: number;
  stars_7d: number;
  description: string;
  language: string;
}

function parseTrendingHtml(html: string): Array<Omit<TrendingDraft, 'stars_1d' | 'stars_7d'> & { periodStars: number }> {
  const $ = load(html);
  const out: Array<Omit<TrendingDraft, 'stars_1d' | 'stars_7d'> & { periodStars: number }> = [];

  $('article.Box-row').each((_idx, el) => {
    const row = $(el);
    const rawHref = row.find('h2 a').first().attr('href')?.trim();
    if (!rawHref) return;
    const absoluteHref = rawHref.startsWith('http')
      ? rawHref
      : `https://github.com${rawHref.startsWith('/') ? '' : '/'}${rawHref}`;
    const extracted = extractGithubRepoFromHref(absoluteHref);
    if (!extracted) return;

    const description = row.find('p').first().text().replace(/\s+/g, ' ').trim();
    const starsRaw = row.find('a[href$="/stargazers"]').first().text().trim();
    const forksRaw = row.find('a[href$="/forks"]').first().text().trim();
    const periodRaw = row.find('span.d-inline-block.float-sm-right').first().text().trim();
    const periodToken = periodRaw.split(/\s+/)[0] ?? '';
    const language = row.find('span[itemprop="programmingLanguage"]').first().text().replace(/\s+/g, ' ').trim();

    out.push({
      ...extracted,
      stars: parseCompactNumber(starsRaw),
      forks: parseCompactNumber(forksRaw),
      periodStars: parseCompactNumber(periodToken),
      description,
      language,
    });
  });

  return out;
}

export async function fetchGitHubTrendingFallback(
  fetchImpl: typeof fetch = fetch,
): Promise<FallbackGoodAIListRow[]> {
  const [dailyRes, weeklyRes] = await Promise.all([
    fetchImpl('https://github.com/trending?since=daily', {
      headers: { Accept: 'text/html', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }),
    fetchImpl('https://github.com/trending?since=weekly', {
      headers: { Accept: 'text/html', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }),
  ]);

  if (!dailyRes.ok && !weeklyRes.ok) {
    throw new Error(`GitHub Trending HTTP ${dailyRes.status}/${weeklyRes.status}`);
  }

  const dailyList = dailyRes.ok ? parseTrendingHtml(await dailyRes.text()) : [];
  const weeklyList = weeklyRes.ok ? parseTrendingHtml(await weeklyRes.text()) : [];

  const merged = new Map<string, TrendingDraft>();
  for (const item of dailyList) {
    merged.set(item.full_name, {
      owner: item.owner,
      name: item.name,
      full_name: item.full_name,
      github_url: item.github_url,
      stars: item.stars,
      forks: item.forks,
      stars_1d: item.periodStars,
      stars_7d: 0,
      description: item.description,
      language: item.language,
    });
  }

  for (const item of weeklyList) {
    const existing = merged.get(item.full_name);
    if (existing) {
      existing.stars_7d = item.periodStars;
      if (!existing.description && item.description) existing.description = item.description;
      if (!existing.language && item.language) existing.language = item.language;
    } else {
      merged.set(item.full_name, {
        owner: item.owner,
        name: item.name,
        full_name: item.full_name,
        github_url: item.github_url,
        stars: item.stars,
        forks: item.forks,
        stars_1d: 0,
        stars_7d: item.periodStars,
        description: item.description,
        language: item.language,
      });
    }
  }

  const rows: FallbackGoodAIListRow[] = [];
  const today = new Date().toISOString().slice(0, 10);
  for (const draft of merged.values()) {
    const validated = GoodAIListRowSchema.safeParse({
      rank: rows.length + 1,
      owner: draft.owner,
      name: draft.name,
      full_name: draft.full_name,
      github_url: draft.github_url,
      stars: draft.stars,
      stars_1d: draft.stars_1d,
      stars_1d_pct:
        draft.stars > 0 && draft.stars_1d > 0
          ? Number(((draft.stars_1d / draft.stars) * 100).toFixed(2))
          : 0,
      stars_7d: draft.stars_7d,
      stars_7d_pct:
        draft.stars > 0 && draft.stars_7d > 0
          ? Number(((draft.stars_7d / draft.stars) * 100).toFixed(2))
          : 0,
      forks: draft.forks,
      description: draft.description,
      artifact_type: inferArtifactType(draft.full_name, draft.description),
      layer: 'Application',
      category: draft.language || 'AI Tools',
      country: '',
      created_date: today,
      updated_date: today,
      is_new_badge: draft.stars_1d > 0,
    });
    if (validated.success) {
      rows.push({ ...validated.data, source_tag: 'github_trending' });
    }
  }

  return rows;
}

export async function fetchGitHubSearchFallback(
  githubToken?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FallbackGoodAIListRow[]> {
  const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const query = `(topic:mcp OR topic:ai-agent OR topic:agent-skills OR topic:llm) pushed:>${sevenDaysAgo}`;
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=30`;

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': USER_AGENT,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (githubToken?.trim()) {
    headers.Authorization = `Bearer ${githubToken.trim()}`;
  }

  const res = await fetchImpl(url, {
    headers,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`GitHub Search API HTTP ${res.status}`);
  }

  const payload = (await res.json()) as {
    items?: Array<{
      html_url?: string;
      description?: string | null;
      stargazers_count?: number;
      forks_count?: number;
      language?: string | null;
      created_at?: string;
      pushed_at?: string;
    }>;
  };

  const items = Array.isArray(payload.items) ? payload.items : [];
  const rows: FallbackGoodAIListRow[] = [];

  for (const item of items) {
    const extracted = extractGithubRepoFromHref(item.html_url);
    if (!extracted) continue;
    const description = item.description ?? '';
    const validated = GoodAIListRowSchema.safeParse({
      rank: rows.length + 1,
      owner: extracted.owner,
      name: extracted.name,
      full_name: extracted.full_name,
      github_url: extracted.github_url,
      stars: Math.max(0, Math.round(Number(item.stargazers_count ?? 0))),
      stars_1d: 0,
      stars_1d_pct: 0,
      stars_7d: 0,
      stars_7d_pct: 0,
      forks: Math.max(0, Math.round(Number(item.forks_count ?? 0))),
      description,
      artifact_type: inferArtifactType(extracted.full_name, description),
      layer: 'Application',
      category: item.language?.trim() || 'AI Tools',
      country: '',
      created_date: (item.created_at ?? '').slice(0, 10),
      updated_date: (item.pushed_at ?? '').slice(0, 10),
      is_new_badge: false,
    });
    if (validated.success) {
      rows.push({ ...validated.data, source_tag: 'github_search' });
    }
  }

  return rows;
}

export async function crawlGitHubFallback(
  options: CrawlGitHubFallbackOptions = {},
): Promise<CrawlGitHubFallbackResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const minRepos = options.minRepos ?? 1;

  const [trendingSettled, searchSettled] = await Promise.allSettled([
    fetchGitHubTrendingFallback(fetchImpl),
    fetchGitHubSearchFallback(options.githubToken, fetchImpl),
  ]);

  const trendingRows = trendingSettled.status === 'fulfilled' ? trendingSettled.value : [];
  const searchRows = searchSettled.status === 'fulfilled' ? searchSettled.value : [];

  const merged: FallbackGoodAIListRow[] = [];
  const seen = new Set<string>();

  for (const row of [...trendingRows, ...searchRows]) {
    if (seen.has(row.full_name)) continue;
    seen.add(row.full_name);

    const baseline = options.snapshotBaselines?.get(row.full_name);
    let stars1d = row.stars_1d;
    let stars7d = row.stars_7d;
    if (baseline) {
      if (stars1d === 0 && baseline.stars1dAgo !== null) {
        stars1d = Math.max(0, row.stars - baseline.stars1dAgo);
      }
      if (stars7d === 0 && baseline.stars7dAgo !== null) {
        stars7d = Math.max(0, row.stars - baseline.stars7dAgo);
      }
    }

    merged.push({
      ...row,
      rank: merged.length + 1,
      stars_1d: stars1d,
      stars_7d: stars7d,
    });
  }

  if (merged.length < minRepos) {
    const reasons: string[] = [];
    if (trendingSettled.status === 'rejected') {
      reasons.push(`trending=${trendingSettled.reason instanceof Error ? trendingSettled.reason.message : 'failed'}`);
    }
    if (searchSettled.status === 'rejected') {
      reasons.push(`search=${searchSettled.reason instanceof Error ? searchSettled.reason.message : 'failed'}`);
    }
    throw new Error(
      `GitHub fallback returned ${merged.length} repo(s) (min ${minRepos})${reasons.length ? `: ${reasons.join('; ')}` : ''}`,
    );
  }

  const primarySource: FallbackSourceTag =
    trendingRows.length > 0 ? 'github_trending' : 'github_search';

  return { rows: merged, source: primarySource };
}
