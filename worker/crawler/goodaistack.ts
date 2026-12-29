/**
 * GoodAIStack (`https://goodaistack.com/repos`) HTML/HTMX crawler adapter.
 * Lightweight cheerio parser (zero Playwright overhead) matching GoodAIStack's
 * 16-column `table.repository-list` structure after the goodailist.com/repos redirect.
 */

import * as cheerio from 'cheerio';
import type { GoodAIListRow } from '../schemas.js';
import { CircuitBreakerError } from './parser.js';

export const DEFAULT_GOODAISTACK_BASE_URL = 'https://goodaistack.com';
export const DEFAULT_GOODAISTACK_REPOS_URL = 'https://goodaistack.com/repos';

function buildEndpointPageUrl(
  endpointUrl: string,
  params: Record<string, string | null>,
): string {
  const parsed = new URL(endpointUrl);
  for (const [key, value] of Object.entries(params)) {
    if (value === null) {
      parsed.searchParams.delete(key);
    } else {
      parsed.searchParams.set(key, value);
    }
  }
  return parsed.toString();
}

function parseCompactInt(raw: string): number {
  const cleaned = String(raw ?? '')
    .replace(/,/g, '')
    .replace(/[^\d.-]/g, '')
    .trim();
  if (!cleaned || cleaned === '-') return 0;
  const n = Number.parseInt(cleaned, 10);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

function parsePercent(raw: string): number {
  const cleaned = String(raw ?? '')
    .replace(/%/g, '')
    .replace(/,/g, '')
    .replace(/\+/g, '')
    .trim();
  if (!cleaned || cleaned === '-') return 0;
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function normalizeArtifactType(raw: string): GoodAIListRow['artifact_type'] {
  const lower = String(raw ?? '').trim().toLowerCase();
  if (lower.includes('mcp')) return 'MCP server';
  if (lower.includes('skill')) return 'Skill';
  if (lower.includes('model')) return 'Model';
  if (lower.includes('dataset')) return 'Dataset';
  if (lower.includes('benchmark')) return 'Benchmark';
  if (lower.includes('learning')) return 'Learning Material';
  if (lower.includes('landscape') || lower.includes('collection')) return 'Landscape Collection';
  return 'Product candidate';
}

export function parseGoodAIStackHtml(
  html: string,
  options: { minRepos?: number; includeNewOnly?: boolean } = {},
): GoodAIListRow[] {
  const $ = cheerio.load(String(html ?? ''));
  const rows: GoodAIListRow[] = [];
  const seen = new Set<string>();

  $('table.repository-list tbody tr').each((_idx, tr) => {
    const $tr = $(tr);
    const nameAnchor = $tr.find('th.repo-col-name a.repo-name').first();
    const rawFullName = (
      nameAnchor.attr('title') ||
      nameAnchor.text() ||
      ''
    )
      .replace(/\s+/g, '')
      .trim();

    if (!rawFullName || !rawFullName.includes('/')) return;
    const parts = rawFullName.split('/');
    const owner = parts[0]?.trim() ?? '';
    const name = parts.slice(1).join('/').trim();
    if (!owner || !name) return;

    const dedupeKey = `${owner}/${name}`.toLowerCase();
    if (seen.has(dedupeKey)) return;

    const flagTd = $tr.find('td.repo-col-flag').first();
    const isNewBadge = flagTd.find('span.new-flag').length > 0;
    if (options.includeNewOnly && !isNewBadge) return;

    const country =
      flagTd.find('span.repo-flag').attr('aria-label')?.trim() ||
      flagTd.find('span.repo-flag').attr('title')?.trim() ||
      '';

    const rank = parseCompactInt($tr.find('td.repo-col-rank').first().text());
    const stars = parseCompactInt($tr.find('td[data-label="Stars"]').first().text());

    const delta1dTd = $tr.find('td[data-label="1d"]').first();
    const stars1d = parseCompactInt(delta1dTd.find('span.delta').first().text());
    const stars1dPct = parsePercent(delta1dTd.find('span.dtable-sub').first().text());

    const delta7dTd = $tr.find('td[data-label="7d"]').first();
    const stars7d = parseCompactInt(delta7dTd.find('span.delta').first().text());
    const stars7dPct = parsePercent(delta7dTd.find('span.dtable-sub').first().text());

    const forks = parseCompactInt($tr.find('td[data-label="Forks"]').first().text());

    const description = $tr
      .find('td.repo-col-desc .clamped-description-text')
      .first()
      .text()
      .replace(/\s+/g, ' ')
      .trim();

    const typeText = $tr.find('td[data-label="Type"]').first().text().replace(/\s+/g, ' ').trim();
    const artifactType = normalizeArtifactType(typeText);

    const layers: string[] = [];
    $tr.find('td[data-label="Layer"] a.chip').each((_i, el) => {
      const label = $(el).text().replace(/\s+/g, ' ').trim();
      if (label && label !== '-') layers.push(label);
    });
    const layer = layers[0] || 'AI engineering';

    const categories: string[] = [];
    $tr.find('td[data-label="Category"] a.chip').each((_i, el) => {
      const label = $(el).text().replace(/\s+/g, ' ').trim();
      if (label && label !== '-') categories.push(label);
    });
    const category = categories[0] || 'AI Tools';

    const createdDate = $tr.find('td[data-label="Created"]').first().text().trim();
    const updatedDate = $tr.find('td[data-label="Updated"]').first().text().trim();

    seen.add(dedupeKey);
    rows.push({
      full_name: `${owner}/${name}`,
      owner,
      name,
      github_url: `https://github.com/${owner}/${name}`,
      rank: rank > 0 ? rank : rows.length + 1,
      stars,
      stars_1d: stars1d,
      stars_1d_pct: stars1dPct,
      stars_7d: stars7d,
      stars_7d_pct: stars7dPct,
      forks,
      description,
      artifact_type: artifactType,
      layer,
      category,
      country,
      created_date: createdDate === '-' ? '' : createdDate,
      updated_date: updatedDate === '-' ? '' : updatedDate,
      is_new_badge: isNewBadge,
    });
  });

  const minRepos = options.minRepos ?? 10;
  if (rows.length < minRepos) {
    throw new CircuitBreakerError(
      rows.length,
      minRepos,
      `GoodAIStack HTML returned only ${rows.length} repos (< minRepos=${minRepos})`,
    );
  }

  return rows;
}

export async function crawlGoodAIStackRepositories(options: {
  baseUrl?: string;
  endpointUrl?: string;
  maxPages?: number;
  includeNewOnly?: boolean;
  minRepos?: number;
  fetchImpl?: typeof fetch;
} = {}): Promise<{ rows: GoodAIListRow[]; pagesScanned: number }> {
  const baseUrl = (options.baseUrl ?? DEFAULT_GOODAISTACK_BASE_URL).replace(/\/+$/, '');
  const targetUrl = options.endpointUrl?.trim() || `${baseUrl}/repos`;
  const maxPages = Math.max(1, Math.min(10, options.maxPages ?? 2));
  const includeNewOnly = options.includeNewOnly ?? true;
  const minRepos = options.minRepos ?? 10;
  const fetchImpl = options.fetchImpl ?? fetch;

  const collected: GoodAIListRow[] = [];
  const byKey = new Map<string, GoodAIListRow>();
  const usedRanks = new Set<number>();
  let maxMainRank = 0;
  let pagesScanned = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    const url =
      page === 1 ? targetUrl : buildEndpointPageUrl(targetUrl, { page: String(page) });
    const res = await fetchImpl(url, {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'HX-Request': 'true',
        'User-Agent': 'GoodAIList-Daily-Radar/2.0',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`GoodAIStack HTTP ${res.status}`);
    }
    const html = await res.text();
    const pageRows = parseGoodAIStackHtml(html, { minRepos: 1 });
    pagesScanned = page;

    for (const row of pageRows) {
      const key = row.full_name.toLowerCase();
      if (byKey.has(key)) continue;
      let assignedRank = row.rank;
      if (assignedRank <= 0 || usedRanks.has(assignedRank)) {
        assignedRank = maxMainRank + 1;
      }
      maxMainRank = Math.max(maxMainRank, assignedRank);
      const normalized: GoodAIListRow = { ...row, rank: assignedRank };
      usedRanks.add(assignedRank);
      byKey.set(key, normalized);
      collected.push(normalized);
    }

    if (pageRows.length < 50) break;
  }

  if (includeNewOnly) {
    const newUrl = buildEndpointPageUrl(targetUrl, { new: '1', page: null });
    const res = await fetchImpl(newUrl, {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'HX-Request': 'true',
        'User-Agent': 'GoodAIList-Daily-Radar/2.0',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      const html = await res.text();
      const newRows = parseGoodAIStackHtml(html, { minRepos: 0 });
      let nextExtraRank = Math.max(maxMainRank, collected.length);
      for (const newRow of newRows) {
        const key = newRow.full_name.toLowerCase();
        const existing = byKey.get(key);
        if (existing) {
          existing.is_new_badge = true;
        } else {
          nextExtraRank += 1;
          while (usedRanks.has(nextExtraRank)) {
            nextExtraRank += 1;
          }
          const normalized: GoodAIListRow = {
            ...newRow,
            rank: nextExtraRank,
            is_new_badge: true,
          };
          usedRanks.add(nextExtraRank);
          byKey.set(key, normalized);
          collected.push(normalized);
        }
      }
    }
  }

  if (collected.length < minRepos) {
    throw new CircuitBreakerError(
      collected.length,
      minRepos,
      `GoodAIStack total returned only ${collected.length} repos (< minRepos=${minRepos})`,
    );
  }

  return { rows: collected, pagesScanned };
}
