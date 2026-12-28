import type Database from 'better-sqlite3';
import { getOwnerAvatarUrl } from '../../../worker/digest/images.js';
import type { AppConfig } from './config.js';
import { ensureDirectoryCachePopulated } from './directory.js';
import { formatCronScheduleTimes, getEffectiveConfig } from './settings.js';

export interface DigestWatchlistItem {
  repo_id: string;
  full_name: string;
  owner: string;
  name: string;
  github_url: string;
  description: string;
  artifact_type: string;
  layer: string;
  category: string;
  rank: number;
  stars: number;
  stars_1d: number;
  stars_7d: number;
  forks: number;
  release_status: string;
  latest_release_tag: string | null;
  user_status: string;
  has_analysis: boolean;
  fit_score: number | null;
  tldr: string | null;
  compatibility_tags: string[];
  risk_flags: string[];
  engine: string | null;
  created_at: string | null;
  last_seen_at?: string | null;
  updated_at?: string | null;
  preview_image_url: string;
  is_hero_image: boolean;
  owner_avatar_url: string;
}

export interface DigestFeaturedItem {
  id: string;
  repo_id: string;
  full_name: string;
  owner: string;
  name: string;
  github_url: string;
  description: string;
  artifact_type: string;
  layer: string;
  category: string;
  rank: number;
  stars: number;
  stars_1d: number;
  stars_7d: number;
  forks: number;
  release_status: string;
  latest_release_tag: string | null;
  user_status: string;
  fit_score: number;
  tldr: string;
  compatibility_tags: string[];
  risk_flags: string[];
  engine: string;
  created_at: string;
  last_seen_at?: string | null;
  updated_at?: string | null;
  preview_image_url: string;
  is_hero_image: boolean;
  owner_avatar_url: string;
}

export interface DigestTop10Item {
  full_name: string;
  owner: string;
  name: string;
  github_url: string;
  rank: number;
  stars: number;
  stars_1d: number;
  stars_7d: number;
  forks: number;
  description: string;
  artifact_type: string;
  layer: string;
  category: string;
  country: string;
  is_new_badge: boolean;
  in_radar: boolean;
  repo_id: string | null;
  has_analysis: boolean;
  fit_score: number | null;
  tldr: string | null;
  release_status: string | null;
  latest_release_tag: string | null;
  user_status: string | null;
  compatibility_tags: string[];
  risk_flags: string[];
  engine: string | null;
  created_at: string | null;
  last_seen_at?: string | null;
  updated_at?: string | null;
  preview_image_url: string;
  is_hero_image: boolean;
  owner_avatar_url: string;
}

function safeJsonArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function resolveDigestImage(
  cachedUrl: unknown,
  cachedIsHero: unknown,
  structuredJson: string | null,
  fullName: string,
): { preview_image_url: string; is_hero_image: boolean } {
  const fallback = getOwnerAvatarUrl(fullName);
  let bestUrl: string | null = null;
  let bestIsHero = false;

  if (typeof cachedUrl === 'string' && cachedUrl.startsWith('https://')) {
    bestUrl = cachedUrl;
    bestIsHero = Boolean(cachedIsHero);
  }

  if (structuredJson) {
    try {
      const parsed = JSON.parse(structuredJson) as {
        raw_metadata_snapshot?: {
          preview_image_url?: string | null;
          is_hero_image?: boolean;
        };
      };
      const snapUrl = parsed.raw_metadata_snapshot?.preview_image_url;
      const snapHero = Boolean(parsed.raw_metadata_snapshot?.is_hero_image);
      if (typeof snapUrl === 'string' && snapUrl.startsWith('https://')) {
        if (!bestUrl || (snapHero && !bestIsHero)) {
          bestUrl = snapUrl;
          bestIsHero = snapHero;
        }
      }
    } catch {
      // ignore malformed json
    }
  }

  if (!bestUrl) {
    return { preview_image_url: fallback, is_hero_image: false };
  }
  if (bestUrl === fallback) {
    return { preview_image_url: fallback, is_hero_image: false };
  }
  return { preview_image_url: bestUrl, is_hero_image: bestIsHero };
}

export function getDigestPayload(db: Database.Database, baseConfig?: AppConfig) {
  ensureDirectoryCachePopulated(db);

  let syncCron = '30 5 * * *; 1 12 * * *; 1 15 * * *';
  if (baseConfig) {
    syncCron = getEffectiveConfig(db, baseConfig).syncCron;
  } else {
    const cronRow = db
      .prepare("SELECT value FROM app_settings WHERE key = 'SYNC_CRON'")
      .get() as { value: string } | undefined;
    if (cronRow?.value) syncCron = cronRow.value;
  }

  const watchlistRows = db
    .prepare(`
      SELECT
        r.id AS repo_id,
        r.full_name,
        r.owner,
        r.name,
        r.github_url,
        r.description,
        r.artifact_type,
        r.layer,
        r.category,
        r.rank,
        r.stars,
        r.stars_1d,
        r.stars_7d,
        r.forks,
        r.release_status,
        r.latest_release_tag,
        r.user_status,
        r.last_seen_at,
        c.preview_image_url AS cached_preview_image_url,
        c.is_hero_image AS cached_is_hero_image,
        a.relevance_score,
        a.tldr,
        a.compatibility_tags_json,
        a.risk_flags_json,
        a.structured_json,
        a.engine,
        a.created_at
      FROM repos r
      LEFT JOIN goodailist_cache c ON c.full_name = r.full_name
      LEFT JOIN repo_analyses a ON a.id = (
        SELECT ra.id FROM repo_analyses ra
        WHERE ra.repo_id = r.id
        ORDER BY ra.created_at DESC
        LIMIT 1
      )
      WHERE r.user_status = 'watchlist'
      ORDER BY COALESCE(a.relevance_score, -1) DESC, r.stars_1d DESC, r.rank ASC
    `)
    .all() as Array<Record<string, unknown>>;

  const watchlist_items: DigestWatchlistItem[] = watchlistRows.map((row) => {
    const fullName = String(row.full_name);
    const ownerAvatar = getOwnerAvatarUrl(fullName);
    const hasAnalysis = row.relevance_score !== null && row.relevance_score !== undefined;
    const img = resolveDigestImage(
      row.cached_preview_image_url,
      row.cached_is_hero_image,
      (row.structured_json as string | null) ?? null,
      fullName,
    );
    return {
      repo_id: String(row.repo_id),
      full_name: fullName,
      owner: String(row.owner),
      name: String(row.name),
      github_url: String(row.github_url),
      description: String(row.description ?? ''),
      artifact_type: String(row.artifact_type),
      layer: String(row.layer),
      category: String(row.category),
      rank: Number(row.rank ?? 0),
      stars: Number(row.stars ?? 0),
      stars_1d: Number(row.stars_1d ?? 0),
      stars_7d: Number(row.stars_7d ?? 0),
      forks: Number(row.forks ?? 0),
      release_status: String(row.release_status),
      latest_release_tag: (row.latest_release_tag as string | null) ?? null,
      user_status: String(row.user_status),
      has_analysis: hasAnalysis,
      fit_score: hasAnalysis ? Number(row.relevance_score) : null,
      tldr: (row.tldr as string | null) ?? null,
      compatibility_tags: safeJsonArray(row.compatibility_tags_json as string | null),
      risk_flags: safeJsonArray(row.risk_flags_json as string | null),
      engine: (row.engine as string | null) ?? null,
      created_at: (row.created_at as string | null) ?? null,
      last_seen_at: (row.last_seen_at as string | null) ?? null,
      updated_at: (row.created_at as string | null) ?? (row.last_seen_at as string | null) ?? null,
      preview_image_url: img.preview_image_url,
      is_hero_image: img.is_hero_image,
      owner_avatar_url: ownerAvatar,
    };
  });

  const featuredRows = db
    .prepare(`
      SELECT
        r.id AS repo_id,
        r.full_name,
        r.owner,
        r.name,
        r.github_url,
        r.description,
        r.artifact_type,
        r.layer,
        r.category,
        r.rank,
        r.stars,
        r.stars_1d,
        r.stars_7d,
        r.forks,
        r.release_status,
        r.latest_release_tag,
        r.user_status,
        r.last_seen_at,
        c.preview_image_url AS cached_preview_image_url,
        c.is_hero_image AS cached_is_hero_image,
        a.id AS analysis_id,
        a.relevance_score,
        a.tldr,
        a.compatibility_tags_json,
        a.risk_flags_json,
        a.structured_json,
        a.engine,
        a.created_at
      FROM repos r
      LEFT JOIN goodailist_cache c ON c.full_name = r.full_name
      INNER JOIN repo_analyses a ON a.id = (
        SELECT ra.id FROM repo_analyses ra
        WHERE ra.repo_id = r.id
        ORDER BY ra.created_at DESC
        LIMIT 1
      )
      WHERE r.user_status != 'ignored' AND a.relevance_score > 80
      ORDER BY a.relevance_score DESC, r.stars_1d DESC, r.rank ASC
    `)
    .all() as Array<Record<string, unknown>>;

  const featured_analyzed: DigestFeaturedItem[] = featuredRows.map((row) => {
    const fullName = String(row.full_name);
    const ownerAvatar = getOwnerAvatarUrl(fullName);
    const img = resolveDigestImage(
      row.cached_preview_image_url,
      row.cached_is_hero_image,
      (row.structured_json as string | null) ?? null,
      fullName,
    );
    return {
      id: String(row.analysis_id),
      repo_id: String(row.repo_id),
      full_name: fullName,
      owner: String(row.owner),
      name: String(row.name),
      github_url: String(row.github_url),
      description: String(row.description ?? ''),
      artifact_type: String(row.artifact_type),
      layer: String(row.layer),
      category: String(row.category),
      rank: Number(row.rank ?? 0),
      stars: Number(row.stars ?? 0),
      stars_1d: Number(row.stars_1d ?? 0),
      stars_7d: Number(row.stars_7d ?? 0),
      forks: Number(row.forks ?? 0),
      release_status: String(row.release_status),
      latest_release_tag: (row.latest_release_tag as string | null) ?? null,
      user_status: String(row.user_status),
      fit_score: Number(row.relevance_score ?? 0),
      tldr: String(row.tldr ?? ''),
      compatibility_tags: safeJsonArray(row.compatibility_tags_json as string | null),
      risk_flags: safeJsonArray(row.risk_flags_json as string | null),
      engine: String(row.engine ?? 'strata'),
      created_at: String(row.created_at),
      last_seen_at: (row.last_seen_at as string | null) ?? null,
      updated_at: String(row.created_at || row.last_seen_at || ''),
      preview_image_url: img.preview_image_url,
      is_hero_image: img.is_hero_image,
      owner_avatar_url: ownerAvatar,
    };
  });

  const top10Rows = db
    .prepare(`
      SELECT
        c.*,
        r.id AS repo_id,
        r.release_status,
        r.latest_release_tag,
        r.user_status,
        r.last_seen_at,
        a.relevance_score,
        a.tldr,
        a.compatibility_tags_json,
        a.risk_flags_json,
        a.structured_json,
        a.engine,
        a.created_at
      FROM goodailist_cache c
      LEFT JOIN repos r ON r.full_name = c.full_name
      LEFT JOIN repo_analyses a ON a.id = (
        SELECT ra.id FROM repo_analyses ra
        WHERE ra.repo_id = r.id
        ORDER BY ra.created_at DESC
        LIMIT 1
      )
      ORDER BY c.rank ASC
      LIMIT 10
    `)
    .all() as Array<Record<string, unknown>>;

  const top10_goodailist: DigestTop10Item[] = top10Rows.map((row) => {
    const fullName = String(row.full_name);
    const ownerAvatar = getOwnerAvatarUrl(fullName);
    const hasAnalysis = row.relevance_score !== null && row.relevance_score !== undefined;
    const img = resolveDigestImage(
      row.preview_image_url,
      row.is_hero_image,
      (row.structured_json as string | null) ?? null,
      fullName,
    );
    return {
      full_name: fullName,
      owner: String(row.owner),
      name: String(row.name),
      github_url: String(row.github_url),
      rank: Number(row.rank ?? 0),
      stars: Number(row.stars ?? 0),
      stars_1d: Number(row.stars_1d ?? 0),
      stars_7d: Number(row.stars_7d ?? 0),
      forks: Number(row.forks ?? 0),
      description: String(row.description ?? ''),
      artifact_type: String(row.artifact_type),
      layer: String(row.layer),
      category: String(row.category),
      country: String(row.country ?? ''),
      is_new_badge: Boolean(row.is_new_badge),
      in_radar: Boolean(row.repo_id),
      repo_id: (row.repo_id as string | null) ?? null,
      has_analysis: hasAnalysis,
      fit_score: hasAnalysis ? Number(row.relevance_score) : null,
      tldr: (row.tldr as string | null) ?? null,
      release_status: (row.release_status as string | null) ?? null,
      latest_release_tag: (row.latest_release_tag as string | null) ?? null,
      user_status: (row.user_status as string | null) ?? null,
      compatibility_tags: safeJsonArray(row.compatibility_tags_json as string | null),
      risk_flags: safeJsonArray(row.risk_flags_json as string | null),
      engine: (row.engine as string | null) ?? null,
      created_at: (row.created_at as string | null) ?? null,
      last_seen_at: (row.last_seen_at as string | null) ?? null,
      updated_at: (row.created_at as string | null) ?? (row.last_seen_at as string | null) ?? null,
      preview_image_url: img.preview_image_url,
      is_hero_image: img.is_hero_image,
      owner_avatar_url: ownerAvatar,
    };
  });

  const lastSyncRow = db
    .prepare(
      `SELECT COALESCE(finished_at, started_at) AS ts FROM sync_runs ORDER BY started_at DESC LIMIT 1`,
    )
    .get() as { ts: string | null } | undefined;

  const artifact_types = Array.from(
    new Set(
      [
        ...watchlist_items.map((i) => i.artifact_type),
        ...featured_analyzed.map((i) => i.artifact_type),
        ...top10_goodailist.map((i) => i.artifact_type),
      ].filter(Boolean),
    ),
  ).sort();

  const layers = Array.from(
    new Set(
      [
        ...watchlist_items.map((i) => i.layer),
        ...featured_analyzed.map((i) => i.layer),
        ...top10_goodailist.map((i) => i.layer),
      ].filter(Boolean),
    ),
  ).sort();

  return {
    watchlist_items,
    top10_goodailist,
    featured_analyzed,
    schedule_times: formatCronScheduleTimes(syncCron),
    stats: {
      watchlist_count: watchlist_items.length,
      top10_analyzed_count: top10_goodailist.filter((i) => i.has_analysis).length,
      fit_high_count: featured_analyzed.length,
      last_sync_at: lastSyncRow?.ts ?? null,
    },
    facets: { artifact_types, layers },
    generated_at: new Date().toISOString(),
  };
}
