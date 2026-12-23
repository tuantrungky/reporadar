import { load } from 'cheerio';
import {
  ArtifactTypeSchema,
  GoodAIListRowSchema,
  type ArtifactType,
  type GoodAIListRow,
} from '../schemas.js';

export interface ParseOptions {
  minRepos?: number;
  includeNewOnly?: boolean;
}

export class CircuitBreakerError extends Error {
  readonly parsedCount: number;
  readonly minRepos: number;
  readonly code = 'parser_error' as const;

  constructor(parsedCount: number, minRepos: number, message?: string) {
    super(
      message ??
        `Circuit breaker tripped: parsed ${parsedCount} repo(s), minimum required is ${minRepos}.`,
    );
    this.name = 'CircuitBreakerError';
    this.parsedCount = parsedCount;
    this.minRepos = minRepos;
    Object.setPrototypeOf(this, CircuitBreakerError.prototype);
  }
}

const RESERVED_GITHUB_SEGMENTS = new Set([
  'orgs',
  'topics',
  'sponsors',
  'features',
  'settings',
  'login',
  'logout',
  'explore',
  'about',
  'pricing',
  'marketplace',
  'collections',
  'trending',
  'events',
  'notifications',
  'search',
  'security',
  'codespaces',
  'organizations',
  'customer-stories',
  'team',
  'enterprise',
  'apps',
  'site',
]);

const ARTIFACT_TYPE_MAP: Record<string, ArtifactType> = {
  'product candidate': 'Product candidate',
  product_candidate: 'Product candidate',
  product: 'Product candidate',
  model: 'Model',
  dataset: 'Dataset',
  benchmark: 'Benchmark',
  skill: 'Skill',
  agent_skill: 'Skill',
  'agent skill': 'Skill',
  'mcp server': 'MCP server',
  mcp_server: 'MCP server',
  mcp: 'MCP server',
  'learning material': 'Learning Material',
  learning_material: 'Learning Material',
  'landscape collection': 'Landscape Collection',
  landscape_collection: 'Landscape Collection',
};

/**
 * Strictly extracts `owner/repo` from an `href="https://github.com/..."` URL.
 * Never reads link text, protecting against glued text like `ownerrepo`.
 */
export function extractGithubRepoFromHref(
  href: string | undefined,
): { owner: string; name: string; full_name: string; github_url: string } | null {
  if (!href) return null;
  const trimmed = href.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    return null;
  }

  const segments = parsed.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length < 2) {
    return null;
  }

  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, '');

  if (RESERVED_GITHUB_SEGMENTS.has(owner.toLowerCase())) {
    return null;
  }

  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    return null;
  }

  const full_name = `${owner}/${repo}`;
  return {
    owner,
    name: repo,
    full_name,
    github_url: `https://github.com/${full_name}`,
  };
}

export function parseCompactNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[,%\s]/g, '').replace(/^\+/, '');
  const match = cleaned.match(/^(-?\d+(?:\.\d+)?)([kKmM])?$/);
  if (!match) return 0;
  const num = Number(match[1]);
  if (!Number.isFinite(num)) return 0;
  const suffix = match[2]?.toLowerCase();
  if (suffix === 'k') return Math.round(num * 1000);
  if (suffix === 'm') return Math.round(num * 1_000_000);
  return Math.round(num);
}

export function parseFloatSafe(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[,%\s+]/g, '');
  const match = cleaned.match(/-?\d+(?:\.\d+)?/);
  if (!match) return 0;
  const val = Number(match[0]);
  return Number.isFinite(val) ? val : 0;
}

export function normalizeArtifactType(raw: string | undefined): ArtifactType {
  if (!raw) return 'Product candidate';
  const normalized = raw.trim().toLowerCase();
  if (ARTIFACT_TYPE_MAP[normalized]) {
    return ARTIFACT_TYPE_MAP[normalized];
  }
  const direct = ArtifactTypeSchema.safeParse(raw.trim());
  return direct.success ? direct.data : 'Product candidate';
}

export interface GoodAIListApiRawRepo {
  repo?: string;
  github_url?: string;
  description?: string | null;
  stars?: number | null;
  forks?: number | null;
  star_1d?: number | null;
  star_1d_pct?: number | null;
  star_7d?: number | null;
  star_7d_pct?: number | null;
  category?: string | null;
  subcat?: string | null;
  country?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  is_new?: boolean | number | null;
  artifact_type?: string | null;
  display_layers?: string[] | null;
  display_categories?: string[] | null;
}

/**
 * Parses public JSON returned by `https://goodailist.com/api/repos` into validated GoodAIListRow[].
 */
export function parseGoodAIListApiJson(
  items: GoodAIListApiRawRepo[],
  options: ParseOptions = {},
): GoodAIListRow[] {
  const minRepos = options.minRepos ?? 10;
  const seen = new Set<string>();
  const rows: GoodAIListRow[] = [];

  for (let idx = 0; idx < items.length; idx++) {
    const raw = items[idx];
    const candidateHref =
      raw.github_url || (raw.repo ? `https://github.com/${raw.repo.trim()}` : undefined);
    const extracted = extractGithubRepoFromHref(candidateHref);
    if (!extracted || seen.has(extracted.full_name)) continue;

    const layer =
      (Array.isArray(raw.display_layers) && raw.display_layers[0]) ||
      (raw.category ? raw.category.split(',')[0].trim() : '') ||
      'Application';
    const category =
      (Array.isArray(raw.display_categories) && raw.display_categories[0]) ||
      (raw.subcat ? raw.subcat.split(',')[0].trim() : '') ||
      'AI Tools';

    const validated = GoodAIListRowSchema.safeParse({
      rank: rows.length + 1,
      owner: extracted.owner,
      name: extracted.name,
      full_name: extracted.full_name,
      github_url: extracted.github_url,
      stars: Math.max(0, Math.round(Number(raw.stars ?? 0))),
      stars_1d: Math.round(Number(raw.star_1d ?? 0)),
      stars_1d_pct: Number(raw.star_1d_pct ?? 0) || 0,
      stars_7d: Math.round(Number(raw.star_7d ?? 0)),
      stars_7d_pct: Number(raw.star_7d_pct ?? 0) || 0,
      forks: Math.max(0, Math.round(Number(raw.forks ?? 0))),
      description: raw.description ?? '',
      artifact_type: normalizeArtifactType(raw.artifact_type ?? undefined),
      layer,
      category,
      country: raw.country ?? '',
      created_date: raw.created_at ?? '',
      updated_date: raw.updated_at ?? '',
      is_new_badge: Boolean(raw.is_new),
    });

    if (validated.success) {
      seen.add(extracted.full_name);
      rows.push(validated.data);
    }
  }

  if (rows.length < minRepos) {
    throw new CircuitBreakerError(rows.length, minRepos);
  }

  if (options.includeNewOnly) {
    return rows.filter((r) => r.is_new_badge);
  }

  return rows;
}

/**
 * Parses GoodAIList HTML into validated rows and enforces the minimum repo circuit breaker.
 */
export function parseGoodAIListHtml(
  html: string,
  options: ParseOptions = {},
): GoodAIListRow[] {
  const minRepos = options.minRepos ?? 10;
  const $ = load(html);

  const candidates = $('tbody tr, [data-repo-row], article.repo-card, .repo-row');
  const seen = new Set<string>();
  const rows: GoodAIListRow[] = [];

  candidates.each((index, el) => {
    const rowEl = $(el);
    const links = rowEl.find('a[href*="github.com/"]').toArray();
    let extracted: ReturnType<typeof extractGithubRepoFromHref> = null;

    for (const a of links) {
      extracted = extractGithubRepoFromHref($(a).attr('href'));
      if (extracted) break;
    }

    if (!extracted) return;
    if (seen.has(extracted.full_name)) return;

    const attr = (name: string) => rowEl.attr(name)?.trim();
    const cellText = (selector: string) => rowEl.find(selector).first().text().trim();
    const tds = rowEl.find('td');

    const rankRaw =
      attr('data-rank') ||
      cellText('[data-col="rank"], .rank, td:first-child') ||
      String(index + 1);
    const parsedRank = Math.max(1, parseCompactNumber(rankRaw) || rows.length + 1);

    const starsRaw = attr('data-stars') || cellText('[data-col="stars"], .stars') || tds.eq(3).text().trim();
    const stars1dRaw = attr('data-stars-1d') || cellText('[data-col="stars-1d"], .stars-1d') || tds.eq(4).text().trim();
    const stars1dPctRaw =
      attr('data-stars-1d-pct') || cellText('[data-col="stars-1d-pct"], .stars-1d-pct');
    const stars7dRaw = attr('data-stars-7d') || cellText('[data-col="stars-7d"], .stars-7d') || tds.eq(5).text().trim();
    const stars7dPctRaw =
      attr('data-stars-7d-pct') || cellText('[data-col="stars-7d-pct"], .stars-7d-pct');
    const forksRaw = attr('data-forks') || cellText('[data-col="forks"], .forks') || tds.eq(6).text().trim();

    const description =
      attr('data-description') ||
      cellText('[data-col="description"], .description, p') ||
      tds.eq(7).text().trim() ||
      '';
    const artifactRaw =
      attr('data-artifact-type') ||
      cellText('[data-col="artifact-type"], .artifact-type') ||
      tds.eq(8).text().trim();
    const layer =
      attr('data-layer') ||
      cellText('[data-col="layer"], .layer') ||
      tds.eq(9).text().trim() ||
      'Application';
    const category =
      attr('data-category') ||
      cellText('[data-col="category"], .category') ||
      tds.eq(10).text().trim() ||
      'AI Tools';
    const country =
      attr('data-country') || cellText('[data-col="country"], .country') || tds.eq(1).text().trim() || '';
    const createdDate =
      attr('data-created-date') ||
      cellText('[data-col="created-date"], .created-date') ||
      tds.eq(11).text().trim() ||
      '';
    const updatedDate =
      attr('data-updated-date') ||
      cellText('[data-col="updated-date"], .updated-date') ||
      tds.eq(12).text().trim() ||
      '';

    const badgeText = cellText('.badge-new, [data-badge="new"], .new-flag').toLowerCase();
    const isNewBadge =
      attr('data-is-new') === 'true' ||
      badgeText === 'new' ||
      rowEl.find('.badge-new, [data-badge="new"], .new-flag').length > 0;

    const validated = GoodAIListRowSchema.safeParse({
      rank: parsedRank,
      owner: extracted.owner,
      name: extracted.name,
      full_name: extracted.full_name,
      github_url: extracted.github_url,
      stars: Math.max(0, parseCompactNumber(starsRaw)),
      stars_1d: parseCompactNumber(stars1dRaw),
      stars_1d_pct: parseFloatSafe(stars1dPctRaw),
      stars_7d: parseCompactNumber(stars7dRaw),
      stars_7d_pct: parseFloatSafe(stars7dPctRaw),
      forks: Math.max(0, parseCompactNumber(forksRaw)),
      description,
      artifact_type: normalizeArtifactType(artifactRaw),
      layer,
      category,
      country,
      created_date: createdDate,
      updated_date: updatedDate,
      is_new_badge: isNewBadge,
    });

    if (validated.success) {
      seen.add(extracted.full_name);
      rows.push(validated.data);
    }
  });

  if (rows.length < minRepos) {
    throw new CircuitBreakerError(rows.length, minRepos);
  }

  if (options.includeNewOnly) {
    return rows.filter((r) => r.is_new_badge);
  }

  return rows;
}
