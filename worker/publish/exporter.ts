import type Database from 'better-sqlite3';
import { getOwnerAvatarUrl } from '../digest/images.js';
import {
  PublicDigestSnapshotSchema,
  type PublicArticle,
  type PublicDigestRepoCard,
  type PublicDigestSnapshot,
  type PublicNovelty,
  type PublicUiPolicy,
} from './schema.js';
import { sanitizeCardContent } from './content-sanitizer.js';

export interface BuildPublicDigestOptions {
  tz?: string;
  scheduleTimes?: string[];
  extraSecrets?: string[];
  now?: Date;
  uiFlags?: PublicDigestSnapshot['ui_flags'];
}

const PRIVATE_IP_RE =
  /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})(?::\d{2,5})?\b/g;
const LOCALHOST_PORT_RE = /\b(?:localhost|127\.0\.0\.1):(?:8889|8991|8088)\b/g;
const WIN_ABS_PATH_RE = /\b[A-Za-z]:\\(?:[^\s"'`<>|*?]+\\)+[^\s"'`<>|*?]*\b/g;
const UNIX_INTERNAL_PATH_RE = /(?:\/home\/[A-Za-z0-9_.-]+|\/data\/[A-Za-z0-9_./-]+)/g;

export function scrubPublicText(text: string, extraSecrets: string[] = []): string {
  let out = text;
  for (const s of extraSecrets) {
    const trimmed = s?.trim();
    if (trimmed && trimmed.length >= 4) {
      out = out.split(trimmed).join('[REDACTED]');
    }
  }
  out = out.replace(PRIVATE_IP_RE, '[internal-host]');
  out = out.replace(LOCALHOST_PORT_RE, '[local-host]');
  out = out.replace(WIN_ABS_PATH_RE, '[local-path]');
  out = out.replace(UNIX_INTERNAL_PATH_RE, '[server-path]');
  return out;
}

function scrubUnknownDeep<T>(value: T, extraSecrets: string[]): T {
  if (typeof value === 'string') {
    return scrubPublicText(value, extraSecrets) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubUnknownDeep(item, extraSecrets)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (
        k === 'etag_repo' ||
        k === 'etag_release' ||
        k === 'github_token' ||
        k === 'agent_bridge_token' ||
        k === 'webhook_url' ||
        k === 'auth_pass' ||
        k === 'vercel_publish_token'
      ) {
        continue;
      }
      out[k] = scrubUnknownDeep(v, extraSecrets);
    }
    return out as T;
  }
  return value;
}

function formatDateInTz(tz: string, date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback
  }
  return date.toISOString().slice(0, 10);
}

function safeJsonArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function parsePublicArticle(
  structuredJson: string | null,
  markdownVi: string | null,
  extraSecrets: string[],
): PublicArticle | undefined {
  if (!structuredJson && !markdownVi) return undefined;
  try {
    const parsed = structuredJson ? (JSON.parse(structuredJson) as Record<string, unknown>) : {};
    const md = String(parsed.markdown_vi ?? markdownVi ?? '');
    const article: PublicArticle = {
      markdown_vi: md,
      usefulness_summary: parsed.usefulness_summary as PublicArticle['usefulness_summary'],
      ecosystem_relation: parsed.ecosystem_relation as PublicArticle['ecosystem_relation'],
      setup_and_structure: parsed.setup_and_structure as PublicArticle['setup_and_structure'],
      release_delta: parsed.release_delta as PublicArticle['release_delta'],
      risks_and_trust: parsed.risks_and_trust as PublicArticle['risks_and_trust'],
      workflow_fit: parsed.workflow_fit as PublicArticle['workflow_fit'],
      raw_metadata_snapshot: parsed.raw_metadata_snapshot as PublicArticle['raw_metadata_snapshot'],
      editorial_v2: parsed.editorial_v2 as PublicArticle['editorial_v2'],
    };
    return scrubUnknownDeep(article, extraSecrets);
  } catch {
    return markdownVi ? { markdown_vi: scrubPublicText(markdownVi, extraSecrets) } : undefined;
  }
}

function resolvePublicImage(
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
        raw_metadata_snapshot?: { preview_image_url?: string | null; is_hero_image?: boolean };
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
      // ignore
    }
  }
  if (!bestUrl || bestUrl === fallback) {
    return { preview_image_url: fallback, is_hero_image: false };
  }
  return { preview_image_url: bestUrl, is_hero_image: bestIsHero };
}

function computeNoveltyAndStreak(params: {
  db: Database.Database;
  repoId: string | null;
  releaseStatus: string | null;
  firstSeenAt: string | null;
  analyzedAt: string | null;
  editionDate: string;
  tz: string;
}): { novelty: PublicNovelty; streakDays: number; analyzedDate: string | null } {
  const analyzedDate = params.analyzedAt
    ? formatDateInTz(params.tz, new Date(params.analyzedAt))
    : null;
  const firstSeenDate = params.firstSeenAt
    ? formatDateInTz(params.tz, new Date(params.firstSeenAt))
    : null;

  let streakDays = 1;
  if (params.repoId) {
    const snapRows = params.db
      .prepare('SELECT DISTINCT substr(captured_at, 1, 10) AS d FROM repo_snapshots WHERE repo_id = ?')
      .all(params.repoId) as Array<{ d: string }>;
    streakDays = Math.max(1, snapRows.length);
  }

  let novelty: PublicNovelty = 'new';
  if (params.releaseStatus === 'new_release') {
    novelty = 'new_release';
  } else if (firstSeenDate === params.editionDate || params.releaseStatus === 'new') {
    novelty = 'new';
  } else if (analyzedDate && analyzedDate < params.editionDate) {
    novelty = 'carried_over';
  } else if (streakDays >= 2) {
    novelty = 'trending_streak';
  }

  return { novelty, streakDays, analyzedDate };
}

export function buildPublicDigestSnapshot(
  db: Database.Database,
  options: BuildPublicDigestOptions = {},
): PublicDigestSnapshot {
  const tz = options.tz || 'Asia/Ho_Chi_Minh';
  const now = options.now ?? new Date();
  const editionDate = formatDateInTz(tz, now);
  const extraSecrets = options.extraSecrets ?? [];

  const toCard = (row: Record<string, unknown>, forceCarriedOver = false): PublicDigestRepoCard => {
    const fullName = String(row.full_name);
    const repoId = (row.repo_id as string | null) ?? null;
    const hasAnalysis = row.relevance_score !== null && row.relevance_score !== undefined;
    const structuredJson = (row.structured_json as string | null) ?? null;
    const markdownVi = (row.markdown_vi as string | null) ?? null;
    const img = resolvePublicImage(
      row.cached_preview_image_url ?? row.preview_image_url,
      row.cached_is_hero_image ?? row.is_hero_image,
      structuredJson,
      fullName,
    );

    const { novelty, streakDays, analyzedDate } = computeNoveltyAndStreak({
      db,
      repoId,
      releaseStatus: (row.release_status as string | null) ?? null,
      firstSeenAt: (row.first_seen_at as string | null) ?? null,
      analyzedAt: (row.created_at as string | null) ?? null,
      editionDate,
      tz,
    });

    const finalNovelty: PublicNovelty =
      forceCarriedOver && novelty === 'new' && analyzedDate && analyzedDate < editionDate
        ? 'carried_over'
        : novelty;

    const article = hasAnalysis ? parsePublicArticle(structuredJson, markdownVi, extraSecrets) : undefined;
    if (article?.editorial_v2) {
      const cleaned = sanitizeCardContent(
        article.editorial_v2.tieu_de || fullName,
        article.editorial_v2.tom_tat || (row.tldr ? String(row.tldr) : ''),
      );
      article.editorial_v2.tieu_de = cleaned.title || fullName;
      article.editorial_v2.tom_tat = cleaned.summary;
    }

    const card: PublicDigestRepoCard = {
      full_name: fullName,
      owner: String(row.owner),
      name: String(row.name),
      github_url: String(row.github_url),
      description: scrubPublicText(String(row.description ?? ''), extraSecrets),
      artifact_type: String(row.artifact_type),
      layer: String(row.layer),
      category: String(row.category),
      rank: Number(row.rank ?? 0),
      stars: Number(row.stars ?? 0),
      stars_1d: Number(row.stars_1d ?? 0),
      stars_7d: Number(row.stars_7d ?? 0),
      forks: Number(row.forks ?? 0),
      release_status: (row.release_status as string | null) ?? null,
      latest_release_tag: (row.latest_release_tag as string | null) ?? null,
      user_status: (row.user_status as string | null) ?? null,
      has_analysis: hasAnalysis,
      fit_score: hasAnalysis ? Number(row.relevance_score) : null,
      tldr: row.tldr ? scrubPublicText(String(row.tldr), extraSecrets) : null,
      compatibility_tags: safeJsonArray((row.compatibility_tags_json as string | null) ?? null),
      risk_flags: safeJsonArray((row.risk_flags_json as string | null) ?? null),
      engine: row.engine ? String(row.engine) : null,
      analyzed_date: analyzedDate,
      created_at: (row.created_at as string | null) ?? null,
      updated_at: (row.created_at as string | null) ?? (row.last_seen_at as string | null) ?? null,
      preview_image_url: img.preview_image_url,
      is_hero_image: img.is_hero_image,
      owner_avatar_url: getOwnerAvatarUrl(fullName),
      novelty: finalNovelty,
      streak_days: streakDays,
      article,
    };

    return card;
  };

  const watchlistRows = db
    .prepare(`
      SELECT
        r.id AS repo_id, r.full_name, r.owner, r.name, r.github_url, r.description,
        r.artifact_type, r.layer, r.category, r.rank, r.stars, r.stars_1d, r.stars_7d, r.forks,
        r.release_status, r.latest_release_tag, r.user_status, r.first_seen_at, r.last_seen_at,
        c.preview_image_url AS cached_preview_image_url,
        c.is_hero_image AS cached_is_hero_image,
        a.relevance_score, a.tldr, a.compatibility_tags_json, a.risk_flags_json,
        a.structured_json, a.markdown_vi, a.engine, a.created_at
      FROM repos r
      LEFT JOIN goodailist_cache c ON c.full_name = r.full_name
      LEFT JOIN repo_analyses a ON a.id = (
        SELECT ra.id FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1
      )
      WHERE r.user_status = 'watchlist'
      ORDER BY COALESCE(a.relevance_score, -1) DESC, r.stars_1d DESC, r.rank ASC
    `)
    .all() as Array<Record<string, unknown>>;

  const watchlist_items = watchlistRows.map((r) => toCard(r));

  const top10Rows = db
    .prepare(`
      SELECT
        c.*,
        r.id AS repo_id, r.release_status, r.latest_release_tag, r.user_status, r.first_seen_at, r.last_seen_at,
        a.relevance_score, a.tldr, a.compatibility_tags_json, a.risk_flags_json,
        a.structured_json, a.markdown_vi, a.engine, a.created_at
      FROM goodailist_cache c
      LEFT JOIN repos r ON r.full_name = c.full_name
      LEFT JOIN repo_analyses a ON a.id = (
        SELECT ra.id FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1
      )
      ORDER BY c.rank ASC
      LIMIT 10
    `)
    .all() as Array<Record<string, unknown>>;

  const top10_goodailist = top10Rows.map((r) => toCard(r));

  const featuredRows = db
    .prepare(`
      SELECT
        r.id AS repo_id, r.full_name, r.owner, r.name, r.github_url, r.description,
        r.artifact_type, r.layer, r.category, r.rank, r.stars, r.stars_1d, r.stars_7d, r.forks,
        r.release_status, r.latest_release_tag, r.user_status, r.first_seen_at, r.last_seen_at,
        c.preview_image_url AS cached_preview_image_url,
        c.is_hero_image AS cached_is_hero_image,
        a.relevance_score, a.tldr, a.compatibility_tags_json, a.risk_flags_json,
        a.structured_json, a.markdown_vi, a.engine, a.created_at
      FROM repos r
      LEFT JOIN goodailist_cache c ON c.full_name = r.full_name
      INNER JOIN repo_analyses a ON a.id = (
        SELECT ra.id FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1
      )
      WHERE r.user_status != 'ignored' AND a.relevance_score > 80
      ORDER BY a.relevance_score DESC, r.stars_1d DESC, r.rank ASC
    `)
    .all() as Array<Record<string, unknown>>;

  let featured_analyzed = featuredRows.map((r) => toCard(r));

  // Quiet-day backfill: if < 3 fresh featured items, backfill recent (<=7d) analyses >= 70 score
  const freshFeaturedCount = featured_analyzed.filter(
    (c) => c.novelty === 'new' || c.novelty === 'new_release',
  ).length;
  if (freshFeaturedCount < 3 && featured_analyzed.length < 6) {
    const sevenDaysAgoIso = new Date(now.getTime() - 7 * 86_400_000).toISOString();
    const existingSet = new Set(featured_analyzed.map((f) => f.full_name));
    const backfillRows = db
      .prepare(`
        SELECT
          r.id AS repo_id, r.full_name, r.owner, r.name, r.github_url, r.description,
          r.artifact_type, r.layer, r.category, r.rank, r.stars, r.stars_1d, r.stars_7d, r.forks,
          r.release_status, r.latest_release_tag, r.user_status, r.first_seen_at,
          c.preview_image_url AS cached_preview_image_url,
          c.is_hero_image AS cached_is_hero_image,
          a.relevance_score, a.tldr, a.compatibility_tags_json, a.risk_flags_json,
          a.structured_json, a.markdown_vi, a.engine, a.created_at
        FROM repos r
        LEFT JOIN goodailist_cache c ON c.full_name = r.full_name
        INNER JOIN repo_analyses a ON a.id = (
          SELECT ra.id FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1
        )
        WHERE r.user_status != 'ignored' AND a.relevance_score >= 70 AND a.created_at >= ?
        ORDER BY a.created_at DESC, a.relevance_score DESC
        LIMIT 12
      `)
      .all(sevenDaysAgoIso) as Array<Record<string, unknown>>;

    for (const r of backfillRows) {
      if (featured_analyzed.length >= 6) break;
      const name = String(r.full_name);
      if (existingSet.has(name)) continue;
      existingSet.add(name);
      featured_analyzed.push(toCard(r, true));
    }
  }

  const allCards = [...watchlist_items, ...top10_goodailist, ...featured_analyzed];
  const uniqueCards = new Map<string, PublicDigestRepoCard>();
  for (const c of allCards) {
    if (!uniqueCards.has(c.full_name)) uniqueCards.set(c.full_name, c);
  }
  const newCount = Array.from(uniqueCards.values()).filter(
    (c) => c.novelty === 'new' || c.novelty === 'new_release',
  ).length;
  const carriedCount = Array.from(uniqueCards.values()).filter(
    (c) => c.novelty === 'carried_over',
  ).length;

  const sourceRow = db
    .prepare('SELECT source FROM goodailist_cache LIMIT 1')
    .get() as { source: string } | undefined;

  const snapshot: PublicDigestSnapshot = {
    schema_version: 1,
    edition_date: editionDate,
    published_at: now.toISOString(),
    schedule_times: options.scheduleTimes ?? ['05:30', '12:01', '15:01'],
    source_summary: sourceRow?.source ?? 'goodailist',
    stats: {
      watchlist_count: watchlist_items.length,
      top10_analyzed_count: top10_goodailist.filter((i) => i.has_analysis).length,
      fit_high_count: featured_analyzed.length,
      new_count: newCount,
      carried_over_count: carriedCount,
    },
    facets: {
      artifact_types: Array.from(new Set(allCards.map((c) => c.artifact_type).filter(Boolean))).sort(),
      layers: Array.from(new Set(allCards.map((c) => c.layer).filter(Boolean))).sort(),
    },
    watchlist_items,
    top10_goodailist,
    featured_analyzed,
    ...(options.uiFlags ? { ui_flags: options.uiFlags } : {}),
  };

  return PublicDigestSnapshotSchema.parse(snapshot);
}

function noveltyLabelVi(card: PublicDigestRepoCard): string {
  if (card.novelty === 'new_release') {
    return card.latest_release_tag ? `Release ${card.latest_release_tag}` : 'Release mới';
  }
  if (card.novelty === 'trending_streak') {
    return `Trending · ${card.streak_days} ngày`;
  }
  if (card.novelty === 'carried_over' && card.analyzed_date) {
    return `Từ ${card.analyzed_date}`;
  }
  return 'Mới hôm nay';
}

export function renderDigestAsMarkdown(snapshot: PublicDigestSnapshot): string {
  const lines: string[] = [
    `# Radar Công Nghệ (T-Radar) — ${snapshot.edition_date}`,
    '',
    `- **Xuất bản:** ${snapshot.published_at}`,
    `- **Lịch quét:** ${snapshot.schedule_times.join(' · ')}`,
    `- **Nguồn:** ${snapshot.source_summary}`,
    `- **Thống kê:** Watchlist ${snapshot.stats.watchlist_count} · Top 10 đã đọc AI ${snapshot.stats.top10_analyzed_count}/10 · Fit > 80: ${snapshot.stats.fit_high_count}`,
    '',
  ];

  const renderSection = (title: string, items: PublicDigestRepoCard[]) => {
    lines.push(`## ${title}`);
    lines.push('');
    if (items.length === 0) {
      lines.push('_Không có mục nào._');
      lines.push('');
      return;
    }
    for (const item of items) {
      const fitTxt = item.fit_score !== null ? ` · Fit **${item.fit_score}/100**` : '';
      lines.push(
        `### #${item.rank || '-'} [${item.full_name}](${item.github_url}) (${noveltyLabelVi(item)}${fitTxt})`,
      );
      lines.push(
        `- Stars: ${item.stars.toLocaleString('en-US')} (+${item.stars_1d} 1d) · Loại: ${item.artifact_type}`,
      );
      lines.push(`- ${item.tldr || item.description || 'Chưa có tóm tắt.'}`);
      lines.push('');
    }
  };

  renderSection('Watchlist của bạn', snapshot.watchlist_items);
  renderSection('Top 10 Xu hướng', snapshot.top10_goodailist);
  renderSection('Điểm nổi bật (Fit > 80)', snapshot.featured_analyzed);

  return lines.join('\n');
}

export async function publishSnapshotToVercel(
  snapshot: PublicDigestSnapshot,
  publishUrl: string,
  publishToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; edition_date: string; archive_url?: string; error?: string }> {
  const cleanUrl = publishUrl.trim();
  const cleanToken = publishToken.trim();
  if (!cleanUrl || !cleanToken) {
    throw new Error('Chưa cấu hình VERCEL_PUBLISH_URL hoặc VERCEL_PUBLISH_TOKEN.');
  }

  try {
    const res = await fetchImpl(cleanUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanToken}`,
      },
      body: JSON.stringify(snapshot),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      return {
        ok: false,
        edition_date: snapshot.edition_date,
        error: scrubPublicText(`Vercel HTTP ${res.status}: ${bodyText.slice(0, 200)}`, [cleanToken]),
      };
    }

    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      edition_date?: string;
      archive_url?: string;
    };
    return {
      ok: json.ok !== false,
      edition_date: json.edition_date ?? snapshot.edition_date,
      archive_url: json.archive_url,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Publish failed';
    return {
      ok: false,
      edition_date: snapshot.edition_date,
      error: scrubPublicText(msg, [cleanToken]),
    };
  }
}

export async function publishUiPolicyToVercel(
  policy: PublicUiPolicy,
  publishUrl: string,
  publishToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; updated_at?: string; error?: string }> {
  const cleanUrl = publishUrl.trim();
  const cleanToken = publishToken.trim();
  if (!cleanUrl || !cleanToken) {
    return { ok: false, error: 'Chưa cấu hình VERCEL_PUBLISH_URL hoặc VERCEL_PUBLISH_TOKEN.' };
  }

  try {
    const res = await fetchImpl(cleanUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanToken}`,
      },
      body: JSON.stringify({ kind: 'ui_policy', policy }),
      signal: AbortSignal.timeout(8_000),
    });

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      return {
        ok: false,
        error: scrubPublicText(`Vercel HTTP ${res.status}: ${bodyText.slice(0, 200)}`, [cleanToken]),
      };
    }

    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; updated_at?: string };
    return {
      ok: json.ok !== false,
      updated_at: json.updated_at,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Policy sync failed';
    return {
      ok: false,
      error: scrubPublicText(msg, [cleanToken]),
    };
  }
}
