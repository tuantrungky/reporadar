import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';
import {
  crawlGitHubFallback,
  type SnapshotStarBaseline,
} from '../../../worker/crawler/github-fallback.js';
import {
  crawlGoodAIStackRepositories,
  parseGoodAIStackHtml,
} from '../../../worker/crawler/goodaistack.js';
import {
  parseGoodAIListApiJson,
  type GoodAIListApiRawRepo,
} from '../../../worker/crawler/parser.js';
import { GoodAIListRowSchema, type AnalysisEngine, type GoodAIListRow } from '../../../worker/schemas.js';
import {
  DEFAULT_DIRECTORY_ENDPOINTS,
  type AppConfig,
  type DirectoryEndpointConfig,
  type DirectoryEndpointKind,
} from './config.js';
import { refreshDigestImages } from './digest-images.js';
import { enqueueAnalysisJob } from './queue.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function resolveDefaultFixturePath(): string {
  const candidates = [
    path.resolve(__dirname, '../../../tests/fixtures/goodailist-api-sample.json'),
    path.resolve(__dirname, '../../../../../tests/fixtures/goodailist-api-sample.json'),
    path.resolve(process.cwd(), 'tests/fixtures/goodailist-api-sample.json'),
    path.resolve(process.cwd(), '../../tests/fixtures/goodailist-api-sample.json'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
}

export interface DirectoryQueryParams {
  page: number;
  limit: number;
  search: string;
  artifact_type: string;
  layer: string;
  category: string;
  country: string;
  is_new: string;
  sort_by: string;
  sort_order: 'asc' | 'desc';
  radar_state: 'all' | 'tracked' | 'untracked' | 'analyzed';
}

interface CacheRowWithRadar {
  full_name: string;
  owner: string;
  name: string;
  github_url: string;
  rank: number;
  stars: number;
  stars_1d: number;
  stars_1d_pct: number;
  stars_7d: number;
  stars_7d_pct: number;
  forks: number;
  description: string;
  artifact_type: string;
  layer: string;
  category: string;
  country: string;
  created_date: string;
  updated_date: string;
  is_new_badge: number;
  source: string;
  fetched_at: string;
  repo_id: string | null;
  user_status: string | null;
  latest_release_tag: string | null;
  release_status: string | null;
  fit_score: number | null;
  analysis_count: number;
}

const SORT_COLUMN_MAP: Record<string, string> = {
  rank: 'c.rank',
  stars: 'c.stars',
  stars_1d: 'c.stars_1d',
  stars_7d: 'c.stars_7d',
  forks: 'c.forks',
  created_date: 'c.created_date',
  updated_date: 'c.updated_date',
};

function resolveBackupDir(dbPath: string): string {
  if (dbPath === ':memory:') {
    return path.resolve(process.cwd(), 'data/backups');
  }
  return path.join(path.dirname(dbPath), 'backups');
}

function getDateStampInTz(tz: string, date = new Date()): string {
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
    // fallback to UTC date
  }
  return date.toISOString().slice(0, 10);
}

export function writeDirectoryBackup(
  backupDir: string,
  rows: GoodAIListRow[],
  source: string,
  tz = 'Asia/Ho_Chi_Minh',
  retentionDays = 30,
  now = new Date(),
): string {
  fs.mkdirSync(backupDir, { recursive: true });
  const dateStamp = getDateStampInTz(tz, now);
  const filePath = path.join(backupDir, `directory-${dateStamp}.json`);
  fs.writeFileSync(
    filePath,
    JSON.stringify({ saved_at: now.toISOString(), date: dateStamp, source, rows }, null, 2),
    'utf8',
  );

  // Prune backup files older than retentionDays (default 30 days)
  const cutoffMs = now.getTime() - retentionDays * 86_400_000;
  try {
    const files = fs.readdirSync(backupDir);
    for (const f of files) {
      const match = /^directory-(\d{4}-\d{2}-\d{2})\.json$/.exec(f);
      if (!match) continue;
      const fileDateMs = Date.parse(`${match[1]}T00:00:00Z`);
      if (Number.isFinite(fileDateMs) && fileDateMs < cutoffMs) {
        fs.unlinkSync(path.join(backupDir, f));
      }
    }
  } catch {
    // Ignore backup pruning errors
  }

  return filePath;
}

export function loadLatestDirectoryBackup(backupDir: string): GoodAIListRow[] {
  if (!fs.existsSync(backupDir)) return [];
  try {
    const files = fs
      .readdirSync(backupDir)
      .filter((f) => /^directory-\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort()
      .reverse();
    for (const f of files) {
      const raw = JSON.parse(fs.readFileSync(path.join(backupDir, f), 'utf8')) as {
        rows?: unknown[];
      };
      if (!Array.isArray(raw.rows) || raw.rows.length === 0) continue;
      const valid: GoodAIListRow[] = [];
      for (const item of raw.rows) {
        const parsed = GoodAIListRowSchema.safeParse(item);
        if (parsed.success) valid.push(parsed.data);
      }
      if (valid.length > 0) return valid;
    }
  } catch {
    // Ignore unreadable backup
  }
  return [];
}

function loadSnapshotBaselines(db: Database.Database): Map<string, SnapshotStarBaseline> {
  const baselines = new Map<string, SnapshotStarBaseline>();
  try {
    const cut1d = new Date(Date.now() - 24 * 3600_000).toISOString();
    const cut7d = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const rows = db
      .prepare(`
        SELECT
          r.full_name,
          (SELECT s1.stars FROM repo_snapshots s1 WHERE s1.repo_id = r.id AND s1.captured_at <= ? ORDER BY s1.captured_at DESC LIMIT 1) AS stars_1d_ago,
          (SELECT s7.stars FROM repo_snapshots s7 WHERE s7.repo_id = r.id AND s7.captured_at <= ? ORDER BY s7.captured_at DESC LIMIT 1) AS stars_7d_ago
        FROM repos r
      `)
      .all(cut1d, cut7d) as Array<{
      full_name: string;
      stars_1d_ago: number | null;
      stars_7d_ago: number | null;
    }>;
    for (const r of rows) {
      baselines.set(r.full_name, {
        stars1dAgo: r.stars_1d_ago,
        stars7dAgo: r.stars_7d_ago,
      });
    }
  } catch {
    // ignore snapshot lookup failure
  }
  return baselines;
}

export interface TestDirectoryEndpointResult {
  ok: boolean;
  latencyMs: number;
  detectedKind: 'goodaistack_html' | 'goodailist_json' | null;
  repoCount: number;
  sampleTop3: string[];
  message: string;
  detail: string;
}

export function isValidHttpEndpointUrl(raw: string): boolean {
  try {
    const parsed = new URL((raw ?? '').trim());
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

function buildJsonEndpointUrl(
  endpointUrl: string,
  page: number,
  options: { isNew?: boolean } = {},
): string {
  const parsed = new URL(endpointUrl);
  if (!parsed.searchParams.has('taxonomy')) parsed.searchParams.set('taxonomy', 'display');
  if (!parsed.searchParams.has('limit')) parsed.searchParams.set('limit', '100');
  if (!parsed.searchParams.has('sort_by')) parsed.searchParams.set('sort_by', 'star_1d');
  if (!parsed.searchParams.has('sort_order')) parsed.searchParams.set('sort_order', 'desc');
  parsed.searchParams.set('page', String(page));
  if (options.isNew) {
    parsed.searchParams.set('is_new', '1');
  } else {
    parsed.searchParams.delete('is_new');
  }
  return parsed.toString();
}

function extractRawReposFromJsonPayload(payload: unknown): GoodAIListApiRawRepo[] {
  if (Array.isArray(payload)) {
    return payload as GoodAIListApiRawRepo[];
  }
  if (
    payload &&
    typeof payload === 'object' &&
    Array.isArray((payload as { repos?: unknown }).repos)
  ) {
    return (payload as { repos: GoodAIListApiRawRepo[] }).repos;
  }
  throw new Error('Dữ liệu JSON API không hợp lệ (thiếu mảng repos).');
}

async function fetchJsonDirectoryEndpoint(
  endpointUrl: string,
  maxPages: number,
  includeNewOnly: boolean,
  fetchImpl: typeof fetch,
  initialPage1Payload?: unknown,
): Promise<GoodAIListRow[]> {
  const rawItems: GoodAIListApiRawRepo[] = [];
  const seenMap = new Map<string, GoodAIListApiRawRepo>();

  const appendUnique = (items: GoodAIListApiRawRepo[], markNew = false) => {
    for (const item of items) {
      const key = (item.repo || item.github_url || '').trim().toLowerCase();
      if (!key) continue;
      const existing = seenMap.get(key);
      if (existing) {
        if (markNew) existing.is_new = true;
        continue;
      }
      const next = markNew ? { ...item, is_new: true } : { ...item };
      seenMap.set(key, next);
      rawItems.push(next);
    }
  };

  for (let page = 1; page <= maxPages; page += 1) {
    let pageRepos: GoodAIListApiRawRepo[];
    if (page === 1 && initialPage1Payload !== undefined) {
      pageRepos = extractRawReposFromJsonPayload(initialPage1Payload);
    } else {
      const url = buildJsonEndpointUrl(endpointUrl, page);
      const res = await fetchImpl(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'GoodAIList-Daily-Radar/2.0',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        throw new Error(`JSON API HTTP ${res.status}`);
      }
      const payload = (await res.json()) as unknown;
      pageRepos = extractRawReposFromJsonPayload(payload);
    }
    appendUnique(pageRepos);
    if (pageRepos.length < 100) break;
  }

  if (includeNewOnly) {
    const newUrl = buildJsonEndpointUrl(endpointUrl, 1, { isNew: true });
    const newRes = await fetchImpl(newUrl, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'GoodAIList-Daily-Radar/2.0',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (newRes.ok) {
      try {
        const newPayload = (await newRes.json()) as unknown;
        const newRepos = extractRawReposFromJsonPayload(newPayload);
        appendUnique(newRepos, true);
      } catch {
        // Ignore non-fatal is_new=1 parse errors
      }
    }
  }

  return parseGoodAIListApiJson(rawItems, {
    minRepos: 1,
    includeNewOnly: false,
  });
}

function looksLikeJsonBody(contentType: string, text: string): boolean {
  if (contentType.toLowerCase().includes('application/json')) return true;
  const trimmed = text.trimStart();
  return trimmed.startsWith('{') || trimmed.startsWith('[');
}

async function fetchDirectoryFromEndpoint(
  endpoint: DirectoryEndpointConfig,
  config: AppConfig,
  fetchImpl: typeof fetch,
): Promise<{ rows: GoodAIListRow[]; source: 'goodaistack' | 'goodailist' }> {
  const maxPages = Math.max(1, Math.min(5, config.goodailistMaxPages));
  const includeNewOnly = Boolean(config.goodailistIncludeNewOnly);

  if (endpoint.kind === 'goodaistack_html') {
    const gs = await crawlGoodAIStackRepositories({
      endpointUrl: endpoint.url,
      maxPages,
      includeNewOnly,
      minRepos: 1,
      fetchImpl,
    });
    return { rows: gs.rows, source: 'goodaistack' };
  }

  if (endpoint.kind === 'goodailist_json') {
    const rows = await fetchJsonDirectoryEndpoint(
      endpoint.url,
      maxPages,
      includeNewOnly,
      fetchImpl,
    );
    return { rows, source: 'goodailist' };
  }

  // kind === 'auto': probe page 1 once and dispatch based on response format
  const res = await fetchImpl(endpoint.url, {
    headers: {
      Accept: 'application/json,text/html,application/xhtml+xml;q=0.9',
      'User-Agent': 'GoodAIList-Daily-Radar/2.0',
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const contentType = res.headers.get('content-type') ?? '';
  const bodyText = await res.text();

  if (looksLikeJsonBody(contentType, bodyText)) {
    const payload = JSON.parse(bodyText) as unknown;
    const rows = await fetchJsonDirectoryEndpoint(
      endpoint.url,
      maxPages,
      includeNewOnly,
      fetchImpl,
      payload,
    );
    return { rows, source: 'goodailist' };
  }

  const targetUrl = endpoint.url.trim();
  let usedInitial = false;
  const reuseFirstFetch: typeof fetch = async (input, init) => {
    const reqUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!usedInitial && reqUrl === targetUrl) {
      usedInitial = true;
      return new Response(bodyText, {
        status: res.status,
        headers: { 'content-type': contentType || 'text/html' },
      });
    }
    return fetchImpl(input, init);
  };
  const gs = await crawlGoodAIStackRepositories({
    endpointUrl: targetUrl,
    maxPages,
    includeNewOnly,
    minRepos: 1,
    fetchImpl: reuseFirstFetch,
  });
  return { rows: gs.rows, source: 'goodaistack' };
}

export async function testDirectoryEndpoint(
  input: { url: string; kind: DirectoryEndpointKind },
  fetchImpl: typeof fetch = fetch,
): Promise<TestDirectoryEndpointResult> {
  const url = (input.url ?? '').trim();
  const kind = input.kind ?? 'auto';
  const start = Date.now();

  if (!isValidHttpEndpointUrl(url)) {
    return {
      ok: false,
      latencyMs: 0,
      detectedKind: null,
      repoCount: 0,
      sampleTop3: [],
      message: 'URL không hợp lệ',
      detail: 'Chỉ hỗ trợ URL http:// hoặc https:// không chứa user/pass.',
    };
  }

  try {
    const probeUrl = kind === 'goodailist_json' ? buildJsonEndpointUrl(url, 1) : url;
    const headers: Record<string, string> =
      kind === 'goodailist_json'
        ? { Accept: 'application/json', 'User-Agent': 'GoodAIList-Daily-Radar/2.0' }
        : kind === 'goodaistack_html'
          ? {
              Accept: 'text/html,application/xhtml+xml',
              'HX-Request': 'true',
              'User-Agent': 'GoodAIList-Daily-Radar/2.0',
            }
          : {
              Accept: 'application/json,text/html,application/xhtml+xml;q=0.9',
              'User-Agent': 'GoodAIList-Daily-Radar/2.0',
            };

    const res = await fetchImpl(probeUrl, {
      headers,
      signal: AbortSignal.timeout(8000),
    });
    const latencyMs = Date.now() - start;

    if (!res.ok) {
      return {
        ok: false,
        latencyMs,
        detectedKind: null,
        repoCount: 0,
        sampleTop3: [],
        message: `HTTP ${res.status}`,
        detail:
          res.status === 401 || res.status === 403
            ? 'Endpoint yêu cầu xác thực hoặc chặn truy cập.'
            : `Endpoint phản hồi lỗi HTTP ${res.status}.`,
      };
    }

    const contentType = res.headers.get('content-type') ?? '';
    const bodyText = await res.text();
    const useJson =
      kind === 'goodailist_json' || (kind === 'auto' && looksLikeJsonBody(contentType, bodyText));

    if (useJson) {
      const payload = JSON.parse(bodyText) as unknown;
      const rawItems = extractRawReposFromJsonPayload(payload);
      const rows = parseGoodAIListApiJson(rawItems, { minRepos: 1, includeNewOnly: false });
      return {
        ok: true,
        latencyMs,
        detectedKind: 'goodailist_json',
        repoCount: rows.length,
        sampleTop3: rows.slice(0, 3).map((r) => r.full_name),
        message: 'Kết nối JSON thành công',
        detail: `Đọc được ${rows.length} repo từ JSON API.`,
      };
    }

    const rows = parseGoodAIStackHtml(bodyText, { minRepos: 1 });
    return {
      ok: true,
      latencyMs,
      detectedKind: 'goodaistack_html',
      repoCount: rows.length,
      sampleTop3: rows.slice(0, 3).map((r) => r.full_name),
      message: 'Kết nối HTML thành công',
      detail: `Đọc được ${rows.length} repo từ bảng repository-list.`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      detectedKind: null,
      repoCount: 0,
      sampleTop3: [],
      message: 'Kiểm tra thất bại',
      detail: err instanceof Error ? err.message : 'Không kết nối được tới endpoint.',
    };
  }
}

export function upsertCacheRows(
  db: Database.Database,
  rows: GoodAIListRow[],
  source: string,
  replaceAll = false,
): { partial: boolean; warning?: string } {
  const now = new Date().toISOString();

  // Deduplicate incoming rows and guarantee unique positive integer ranks before upsert
  const dedupedRows: GoodAIListRow[] = [];
  const seenIncoming = new Set<string>();
  const usedIncomingRanks = new Set<number>();
  let maxIncomingRank = 0;
  for (const r of rows) {
    const key = r.full_name.trim().toLowerCase();
    if (!key || seenIncoming.has(key)) continue;
    seenIncoming.add(key);
    let rank = Number.isFinite(r.rank) && r.rank > 0 ? Math.floor(r.rank) : 0;
    if (rank <= 0 || usedIncomingRanks.has(rank)) {
      rank = maxIncomingRank + 1;
    }
    maxIncomingRank = Math.max(maxIncomingRank, rank);
    usedIncomingRanks.add(rank);
    dedupedRows.push({ ...r, rank });
  }

  const upsert = db.prepare(`
    INSERT INTO goodailist_cache (
      full_name, owner, name, github_url, rank, stars, stars_1d, stars_1d_pct,
      stars_7d, stars_7d_pct, forks, description, artifact_type, layer, category,
      country, created_date, updated_date, is_new_badge, source, fetched_at
    ) VALUES (
      @full_name, @owner, @name, @github_url, @rank, @stars, @stars_1d, @stars_1d_pct,
      @stars_7d, @stars_7d_pct, @forks, @description, @artifact_type, @layer, @category,
      @country, @created_date, @updated_date, @is_new_badge, @source, @fetched_at
    )
    ON CONFLICT(full_name) DO UPDATE SET
      rank = excluded.rank,
      stars = excluded.stars,
      stars_1d = excluded.stars_1d,
      stars_1d_pct = excluded.stars_1d_pct,
      stars_7d = excluded.stars_7d,
      stars_7d_pct = excluded.stars_7d_pct,
      forks = excluded.forks,
      description = excluded.description,
      artifact_type = excluded.artifact_type,
      layer = excluded.layer,
      category = excluded.category,
      country = excluded.country,
      created_date = excluded.created_date,
      updated_date = excluded.updated_date,
      is_new_badge = excluded.is_new_badge,
      source = excluded.source,
      fetched_at = excluded.fetched_at
  `);

  let partial = false;
  let warning: string | undefined;

  const tx = db.transaction(() => {
    const existingImages = new Map<string, { url: string | null; isHero: number }>();
    if (replaceAll) {
      const existingCount = (
        db.prepare('SELECT COUNT(*) AS cnt FROM goodailist_cache').get() as { cnt: number }
      ).cnt;
      if (existingCount >= 20 && dedupedRows.length < Math.floor(existingCount * 0.5)) {
        partial = true;
        warning = `Cache shrink guard: returned ${dedupedRows.length} < 50% of ${existingCount} existing rows, merged instead of replacing`;
      } else {
        const prevImgs = db
          .prepare('SELECT full_name, preview_image_url, is_hero_image FROM goodailist_cache WHERE preview_image_url IS NOT NULL')
          .all() as Array<{ full_name: string; preview_image_url: string | null; is_hero_image: number }>;
        for (const p of prevImgs) {
          existingImages.set(p.full_name, { url: p.preview_image_url, isHero: p.is_hero_image });
        }
        db.prepare('DELETE FROM goodailist_cache').run();
      }
    }
    const updateImgStmt = db.prepare(
      'UPDATE goodailist_cache SET preview_image_url = ?, is_hero_image = ? WHERE full_name = ?',
    );
    for (const r of dedupedRows) {
      upsert.run({
        full_name: r.full_name,
        owner: r.owner,
        name: r.name,
        github_url: r.github_url,
        rank: r.rank,
        stars: r.stars,
        stars_1d: r.stars_1d,
        stars_1d_pct: r.stars_1d_pct,
        stars_7d: r.stars_7d,
        stars_7d_pct: r.stars_7d_pct,
        forks: r.forks,
        description: r.description,
        artifact_type: r.artifact_type,
        layer: r.layer,
        category: r.category,
        country: r.country,
        created_date: r.created_date,
        updated_date: r.updated_date,
        is_new_badge: r.is_new_badge ? 1 : 0,
        source,
        fetched_at: now,
      });
      const prevImg = existingImages.get(r.full_name);
      if (prevImg) {
        updateImgStmt.run(prevImg.url, prevImg.isHero, r.full_name);
      }
    }

    if (replaceAll) {
      const ordered = db
        .prepare(`
          SELECT full_name FROM goodailist_cache
          ORDER BY
            CASE WHEN fetched_at = ? THEN 0 ELSE 1 END ASC,
            rank ASC,
            stars_1d DESC,
            stars DESC,
            full_name ASC
        `)
        .all(now) as Array<{ full_name: string }>;
      const updateRankStmt = db.prepare('UPDATE goodailist_cache SET rank = ? WHERE full_name = ?');
      for (let i = 0; i < ordered.length; i += 1) {
        updateRankStmt.run(i + 1, ordered[i]!.full_name);
      }
    }
  });

  tx();
  if (warning) {
    console.warn(warning);
  }
  return partial ? { partial, warning } : { partial: false };
}

export function ensureDirectoryCachePopulated(
  db: Database.Database,
  fixturePath = resolveDefaultFixturePath(),
  backupDir?: string,
): void {
  const existing = db.prepare('SELECT COUNT(*) AS cnt FROM goodailist_cache').get() as {
    cnt: number;
  };
  if (existing.cnt > 0) return;

  if (backupDir) {
    const backupRows = loadLatestDirectoryBackup(backupDir);
    if (backupRows.length > 0) {
      upsertCacheRows(db, backupRows, 'backup', false);
      return;
    }
  }

  if (!fs.existsSync(fixturePath)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as {
      repos?: GoodAIListApiRawRepo[];
    };
    if (Array.isArray(parsed.repos) && parsed.repos.length > 0) {
      const rows = parseGoodAIListApiJson(parsed.repos, {
        minRepos: 1,
        includeNewOnly: false,
      });
      upsertCacheRows(db, rows, 'fixture', false);
    }
  } catch {
    // Ignore corrupt fixture cleanly
  }
}

export async function refreshDirectoryFromLive(
  db: Database.Database,
  config: AppConfig,
  fetchImpl: typeof fetch = fetch,
  options: { backupDir?: string } = {},
): Promise<{
  ok: boolean;
  count: number;
  source: 'goodaistack' | 'goodailist' | 'github_trending' | 'github_search' | 'cache';
  endpointName?: string;
  endpointUrl?: string;
  fetchedAt: string;
  partial?: boolean;
  warning?: string;
  error?: string;
}> {
  const backupDir = options.backupDir ?? resolveBackupDir(config.databasePath);
  ensureDirectoryCachePopulated(db, resolveDefaultFixturePath(), backupDir);

  const configured =
    Array.isArray(config.directoryEndpoints) && config.directoryEndpoints.length > 0
      ? config.directoryEndpoints
      : DEFAULT_DIRECTORY_ENDPOINTS;
  const activeEndpoints = configured.filter((ep) => ep.enabled && isValidHttpEndpointUrl(ep.url));

  const endpointErrors: string[] = [];
  for (const ep of activeEndpoints) {
    try {
      const fetched = await fetchDirectoryFromEndpoint(ep, config, fetchImpl);
      if (fetched.rows.length === 0) {
        throw new Error('Không trả về repository nào');
      }
      const cacheRes = upsertCacheRows(db, fetched.rows, fetched.source, true);
      if (!cacheRes.partial && (config.databasePath !== ':memory:' || options.backupDir)) {
        writeDirectoryBackup(backupDir, fetched.rows, fetched.source, config.tz);
      }
      void refreshDigestImages(db).catch(() => {});
      const fetchedAt = new Date().toISOString();
      return {
        ok: true,
        count: fetched.rows.length,
        source: fetched.source,
        endpointName: ep.name,
        endpointUrl: ep.url,
        fetchedAt,
        ...(cacheRes.partial ? { partial: true, warning: cacheRes.warning } : {}),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'offline';
      endpointErrors.push(`${ep.name}: ${msg}`);
    }
  }

  const primaryErrSummary =
    activeEndpoints.length === 0
      ? 'Không có endpoint nào được bật'
      : endpointErrors.join(' | ');

  // Fallback: ONLY triggered when all configured primary endpoints fail
  try {
    const fallback = await crawlGitHubFallback({
      githubToken: config.githubToken,
      snapshotBaselines: loadSnapshotBaselines(db),
      fetchImpl,
      minRepos: 1,
    });
    const cacheRes = upsertCacheRows(db, fallback.rows, fallback.source, true);
    if (!cacheRes.partial && (config.databasePath !== ':memory:' || options.backupDir)) {
      writeDirectoryBackup(backupDir, fallback.rows, fallback.source, config.tz);
    }
    void refreshDigestImages(db).catch(() => {});
    const fetchedAt = new Date().toISOString();
    return {
      ok: true,
      count: fallback.rows.length,
      source: fallback.source,
      fetchedAt,
      ...(cacheRes.partial ? { partial: true, warning: cacheRes.warning } : {}),
      error: `Các endpoint chính lỗi (${primaryErrSummary}); đã chuyển sang dự phòng ${fallback.source}`,
    };
  } catch (fbErr) {
    const meta = db
      .prepare('SELECT fetched_at FROM goodailist_cache ORDER BY fetched_at DESC LIMIT 1')
      .get() as { fetched_at: string } | undefined;
    const fbMsg = fbErr instanceof Error ? fbErr.message : 'Fallback offline';
    return {
      ok: false,
      count: 0,
      source: 'cache',
      fetchedAt: meta?.fetched_at ?? new Date().toISOString(),
      error: `Các endpoint chính lỗi (${primaryErrSummary}); dự phòng GitHub lỗi (${fbMsg})`,
    };
  }
}

export function queryDirectory(db: Database.Database, params: DirectoryQueryParams) {
  ensureDirectoryCachePopulated(db);

  const sortCol = SORT_COLUMN_MAP[params.sort_by] ?? 'c.rank';
  const sortDir = params.sort_order === 'asc' ? 'ASC' : 'DESC';

  const rows = db
    .prepare(`
      SELECT
        c.*,
        r.id AS repo_id,
        r.user_status,
        r.latest_release_tag,
        r.release_status,
        (SELECT ra.relevance_score FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1) AS fit_score,
        (SELECT COUNT(*) FROM repo_analyses ra WHERE ra.repo_id = r.id) AS analysis_count
      FROM goodailist_cache c
      LEFT JOIN repos r ON r.full_name = c.full_name
      ORDER BY ${sortCol} ${sortDir}, c.rank ASC
    `)
    .all() as CacheRowWithRadar[];

  const enriched = rows.map((row) => ({
    full_name: row.full_name,
    owner: row.owner,
    name: row.name,
    github_url: row.github_url,
    rank: row.rank,
    stars: row.stars,
    stars_1d: row.stars_1d,
    stars_1d_pct: row.stars_1d_pct,
    stars_7d: row.stars_7d,
    stars_7d_pct: row.stars_7d_pct,
    forks: row.forks,
    description: row.description,
    artifact_type: row.artifact_type,
    layer: row.layer,
    category: row.category,
    country: row.country,
    created_date: row.created_date,
    updated_date: row.updated_date,
    is_new_badge: Boolean(row.is_new_badge),
    source: row.source,
    fetched_at: row.fetched_at,
    in_radar: Boolean(row.repo_id),
    repo_id: row.repo_id,
    user_status: row.user_status,
    fit_score: row.fit_score,
    latest_release_tag: row.latest_release_tag,
    release_status: row.release_status,
    analysis_count: row.analysis_count ?? 0,
    has_new_release: row.release_status === 'new_release',
  }));

  const searchQ = params.search.trim().toLowerCase();
  const filtered = enriched.filter((item) => {
    if (params.artifact_type && item.artifact_type !== params.artifact_type) return false;
    if (params.layer && item.layer !== params.layer) return false;
    if (params.category && item.category !== params.category) return false;
    if (params.country && item.country !== params.country) return false;
    if (params.is_new === 'true' && !item.is_new_badge) return false;
    if (params.radar_state === 'tracked' && !item.in_radar) return false;
    if (params.radar_state === 'untracked' && item.in_radar) return false;
    if (params.radar_state === 'analyzed' && item.analysis_count === 0) return false;
    if (searchQ) {
      const hay = `${item.full_name} ${item.description} ${item.category} ${item.layer}`.toLowerCase();
      if (!hay.includes(searchQ)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const limit = Math.max(1, Math.min(200, params.limit));
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.max(1, Math.min(totalPages, params.page));
  const offset = (page - 1) * limit;
  const items = filtered.slice(offset, offset + limit);

  const metaRow = rows[0];
  const facets = {
    artifactTypes: Array.from(new Set(enriched.map((r) => r.artifact_type).filter(Boolean))).sort(),
    layers: Array.from(new Set(enriched.map((r) => r.layer).filter(Boolean))).sort(),
    categories: Array.from(new Set(enriched.map((r) => r.category).filter(Boolean))).sort(),
    countries: Array.from(new Set(enriched.map((r) => r.country).filter(Boolean))).sort(),
  };

  return {
    items,
    total,
    page,
    limit,
    totalPages,
    source: metaRow?.source ?? 'fixture',
    fetchedAt: metaRow?.fetched_at ?? null,
    facets,
  };
}

export function shouldUseLiveAnalysis(
  config: AppConfig,
  preferredEngine?: string,
): boolean {
  if (config.bridgeMode === 'http') return true;
  if (preferredEngine) {
    return preferredEngine.toLowerCase() === 'strata';
  }
  return config.analyzerChain.some((e) => e.trim().toLowerCase() === 'strata');
}

export async function trackDirectoryRepo(
  db: Database.Database,
  config: AppConfig,
  fullName: string,
  options: { analyze?: boolean; userStatus?: 'unread' | 'watchlist' } = {},
): Promise<{
  repo_id: string;
  job_id: string | null;
  queue_position: number | null;
  already_existed: boolean;
  already_queued: boolean;
}> {
  ensureDirectoryCachePopulated(db);

  const cached = db
    .prepare('SELECT * FROM goodailist_cache WHERE full_name = ?')
    .get(fullName) as CacheRowWithRadar | undefined;

  if (!cached) {
    throw new Error(`Không tìm thấy ${fullName} trong bộ nhớ đệm GoodAIList.`);
  }

  const existing = db
    .prepare('SELECT id FROM repos WHERE full_name = ?')
    .get(fullName) as { id: string } | undefined;

  let repoId = existing?.id;
  const alreadyExisted = Boolean(existing);
  const now = new Date().toISOString();

  if (!repoId) {
    repoId = `repo-${fullName.replace(/[^a-zA-Z0-9_-]/g, '-').toLowerCase()}`;
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO repos (
          id, full_name, owner, name, github_url, description,
          artifact_type, layer, category, country, license,
          latest_release_tag, release_status, etag_repo, etag_release,
          user_status, rank, rank_delta, stars, stars_1d, stars_1d_pct,
          stars_7d, stars_7d_pct, forks, is_new_badge, first_seen_at, last_seen_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', NULL, 'new', NULL, NULL, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        repoId,
        cached.full_name,
        cached.owner,
        cached.name,
        cached.github_url,
        cached.description,
        cached.artifact_type,
        cached.layer,
        cached.category,
        cached.country,
        options.userStatus ?? 'unread',
        cached.rank,
        cached.stars,
        cached.stars_1d,
        cached.stars_1d_pct,
        cached.stars_7d,
        cached.stars_7d_pct,
        cached.forks,
        cached.is_new_badge,
        now,
        now,
      );

      db.prepare(`
        INSERT INTO repo_snapshots (
          id, repo_id, sync_run_id, rank, stars, stars_1d, stars_1d_pct,
          stars_7d, stars_7d_pct, forks, captured_at
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `snap-${crypto.randomUUID().slice(0, 8)}`,
        repoId,
        cached.rank,
        cached.stars,
        cached.stars_1d,
        cached.stars_1d_pct,
        cached.stars_7d,
        cached.stars_7d_pct,
        cached.forks,
        now,
      );
    });
    tx();
  } else if (options.userStatus) {
    db.prepare('UPDATE repos SET user_status = ? WHERE id = ?').run(options.userStatus, repoId);
  }

  const analysisCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM repo_analyses WHERE repo_id = ?').get(repoId) as {
      cnt: number;
    }
  ).cnt;

  const shouldAutoAnalyze =
    options.analyze === true ||
    (options.userStatus === 'watchlist' && options.analyze !== false && analysisCount === 0);

  let jobId: string | null = null;
  let queuePosition: number | null = null;
  let alreadyQueued = false;

  if (shouldAutoAnalyze) {
    const preferredEngine =
      (config.analyzerChain[0] as AnalysisEngine | undefined) ?? 'strata';
    const qRes = enqueueAnalysisJob(db, config, repoId, {
      engine: preferredEngine,
      mode: 'full',
    });
    jobId = qRes.job.id;
    queuePosition = qRes.position;
    alreadyQueued = qRes.already_queued;
  }

  return {
    repo_id: repoId,
    job_id: jobId,
    queue_position: queuePosition,
    already_existed: alreadyExisted,
    already_queued: alreadyQueued,
  };
}
