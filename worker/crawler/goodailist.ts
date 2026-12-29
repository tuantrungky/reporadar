import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import type { GoodAIListRow } from '../schemas.js';
import {
  crawlGitHubFallback,
  type SnapshotStarBaseline,
} from './github-fallback.js';
import { crawlGoodAIStackRepositories } from './goodaistack.js';
import {
  CircuitBreakerError,
  parseGoodAIListApiJson,
  parseGoodAIListHtml,
  type GoodAIListApiRawRepo,
} from './parser.js';

export interface CrawlGoodAIListOptions {
  maxPages?: number;
  includeNewOnly?: boolean;
  minRepos?: number;
  debugDir?: string;
  preferPlaywright?: boolean;
  allowGitHubFallback?: boolean;
  githubToken?: string;
  snapshotBaselines?: Map<string, SnapshotStarBaseline>;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface CrawlGoodAIListResult {
  rows: GoodAIListRow[];
  source: 'api_json' | 'playwright_dom' | 'github_trending' | 'github_search';
  pagesScanned: number;
}

const DEFAULT_BASE_URL = 'https://goodailist.com';
const BLOCKED_RESOURCE_TYPES = new Set(['image', 'media', 'font', 'stylesheet']);
const BLOCKED_URL_PATTERNS = ['google-analytics', 'googletagmanager', 'plausible', 'posthog', 'chart.js'];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof CircuitBreakerError) {
        throw err;
      }
      lastErr = err;
      if (attempt < maxAttempts) {
        await sleep(500 * 2 ** (attempt - 1));
      }
    }
  }
  throw lastErr;
}

function saveDebugSnapshot(debugDir: string, ext: 'json' | 'html', content: string): void {
  try {
    fs.mkdirSync(debugDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.writeFileSync(path.join(debugDir, `goodailist-debug-${stamp}.${ext}`), content, 'utf8');
  } catch {
    // Ignore debug write errors so circuit breaker error still propagates cleanly
  }
}

async function crawlViaPublicApi(options: {
  baseUrl: string;
  maxPages: number;
  includeNewOnly: boolean;
  minRepos: number;
  debugDir: string;
  fetchImpl: typeof fetch;
}): Promise<CrawlGoodAIListResult> {
  const rawRepos: GoodAIListApiRawRepo[] = [];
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
      rawRepos.push(next);
    }
  };

  // 1. Always fetch Top Trending pages (matches https://goodailist.com/repos default view)
  for (let page = 1; page <= options.maxPages; page++) {
    const params = new URLSearchParams({
      taxonomy: 'display',
      page: String(page),
      limit: '100',
      sort_by: 'star_1d',
      sort_order: 'desc',
    });

    const url = `${options.baseUrl}/api/repos?${params.toString()}`;
    const payload = await withRetry(async () => {
      const res = await options.fetchImpl(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'GoodAIList-Daily-Radar/1.0',
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        throw new Error(`GoodAIList API HTTP ${res.status}`);
      }
      return (await res.json()) as { repos?: GoodAIListApiRawRepo[] };
    });

    const pageItems = Array.isArray(payload.repos) ? payload.repos : [];
    appendUnique(pageItems);
    if (pageItems.length < 100) break;
  }

  // 2. When includeNewOnly=true, ALSO fetch is_new=1 and merge without dropping trending repos
  if (options.includeNewOnly) {
    const newParams = new URLSearchParams({
      taxonomy: 'display',
      page: '1',
      limit: '100',
      sort_by: 'star_1d',
      sort_order: 'desc',
      is_new: '1',
    });
    const newUrl = `${options.baseUrl}/api/repos?${newParams.toString()}`;
    const newPayload = await withRetry(async () => {
      const res = await options.fetchImpl(newUrl, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'GoodAIList-Daily-Radar/1.0',
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        throw new Error(`GoodAIList API HTTP ${res.status}`);
      }
      return (await res.json()) as { repos?: GoodAIListApiRawRepo[] };
    });
    const newItems = Array.isArray(newPayload.repos) ? newPayload.repos : [];
    appendUnique(newItems, true);
  }

  try {
    const rows = parseGoodAIListApiJson(rawRepos, {
      minRepos: options.minRepos,
      includeNewOnly: false,
    });
    return {
      rows,
      source: 'api_json',
      pagesScanned: Math.min(options.maxPages, Math.max(1, Math.ceil(rawRepos.length / 100))),
    };
  } catch (err) {
    if (err instanceof CircuitBreakerError) {
      saveDebugSnapshot(options.debugDir, 'json', JSON.stringify(rawRepos, null, 2));
    }
    throw err;
  }
}

async function crawlViaPlaywright(options: {
  baseUrl: string;
  maxPages: number;
  includeNewOnly: boolean;
  minRepos: number;
  debugDir: string;
}): Promise<CrawlGoodAIListResult> {
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  const collectedHtmlChunks: string[] = [];
  let pagesScanned = 0;

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      userAgent: 'GoodAIList-Daily-Radar/1.0',
    });
    const page = await context.newPage();

    await page.route('**/*', (route) => {
      const req = route.request();
      const resourceType = req.resourceType();
      const url = req.url().toLowerCase();
      if (
        BLOCKED_RESOURCE_TYPES.has(resourceType) ||
        BLOCKED_URL_PATTERNS.some((pat) => url.includes(pat))
      ) {
        return route.abort();
      }
      return route.continue();
    });

    await withRetry(async () => {
      await page.goto(`${options.baseUrl}/repos`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });
      await page.waitForSelector('#repos-table tbody tr', { timeout: 20000 });
    });

    if (options.includeNewOnly) {
      const checkbox = page.locator('#repos-new-only');
      if (await checkbox.count()) {
        const checked = await checkbox.isChecked();
        if (!checked) {
          await checkbox.check();
          await sleep(800);
        }
      }
    }

    for (let pageIdx = 1; pageIdx <= options.maxPages; pageIdx++) {
      pagesScanned = pageIdx;
      await page.waitForSelector('#repos-table tbody tr', { timeout: 15000 }).catch(() => null);
      const tbodyHtml = await page.locator('#repos-table tbody').innerHTML();
      collectedHtmlChunks.push(tbodyHtml);

      if (pageIdx < options.maxPages) {
        const nextBtn = page.locator('#repos-next-page-top');
        const isDisabled = (await nextBtn.count()) === 0 || (await nextBtn.isDisabled());
        if (isDisabled) break;
        await nextBtn.click();
        await sleep(900);
      }
    }

    const wrappedHtml = `<table><tbody>${collectedHtmlChunks.join('\n')}</tbody></table>`;
    try {
      const rows = parseGoodAIListHtml(wrappedHtml, {
        minRepos: options.minRepos,
        includeNewOnly: options.includeNewOnly,
      });
      return { rows, source: 'playwright_dom', pagesScanned };
    } catch (err) {
      if (err instanceof CircuitBreakerError) {
        saveDebugSnapshot(options.debugDir, 'html', wrappedHtml);
      }
      throw err;
    }
  } finally {
    await browser.close();
  }
}

/**
 * Crawls GoodAIList repos preferring the public JSON API, falling back to Playwright DOM,
 * and ONLY triggering GitHub Trending + Search fallback if both GoodAIList strategies fail.
 */
export async function crawlGoodAIList(
  options: CrawlGoodAIListOptions = {},
): Promise<CrawlGoodAIListResult> {
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
  const maxPages = options.maxPages ?? 2;
  const includeNewOnly = options.includeNewOnly ?? true;
  const minRepos = options.minRepos ?? 10;
  const debugDir = options.debugDir ?? path.resolve(process.cwd(), 'data/debug');
  const fetchImpl = options.fetchImpl ?? fetch;

  let primaryError: unknown = null;

  if (!options.preferPlaywright) {
    try {
      return await crawlViaPublicApi({
        baseUrl,
        maxPages,
        includeNewOnly,
        minRepos,
        debugDir,
        fetchImpl,
      });
    } catch (err) {
      primaryError = err;
      // goodailist.com/repos redirected to goodaistack.com/repos (HTML/HTMX):
      // try lightweight cheerio adapter before spinning up Playwright.
      try {
        const gs = await crawlGoodAIStackRepositories({
          maxPages,
          includeNewOnly,
          minRepos,
          fetchImpl,
        });
        return {
          rows: gs.rows,
          source: 'api_json',
          pagesScanned: gs.pagesScanned,
        };
      } catch {
        // Fall through to Playwright DOM crawl
      }
    }
  }

  try {
    return await crawlViaPlaywright({
      baseUrl,
      maxPages,
      includeNewOnly,
      minRepos,
      debugDir,
    });
  } catch (playwrightErr) {
    if (options.allowGitHubFallback !== false) {
      try {
        const fb = await crawlGitHubFallback({
          githubToken: options.githubToken,
          snapshotBaselines: options.snapshotBaselines,
          fetchImpl,
          minRepos: 1,
        });
        return {
          rows: fb.rows,
          source: fb.source,
          pagesScanned: 1,
        };
      } catch {
        // Re-throw GoodAIList error so caller knows primary + fallback failed
      }
    }
    throw playwrightErr ?? primaryError;
  }
}
