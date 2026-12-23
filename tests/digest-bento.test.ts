import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import { getDigestPayload } from '../apps/api/src/digest.js';
import { trackDirectoryRepo } from '../apps/api/src/directory.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import { seedDatabaseIfEmpty } from '../apps/api/src/seed.js';
import {
  extractBestImages,
  extractPreviewImageUrl,
  getOwnerAvatarUrl,
} from '../worker/digest/images.js';
import { STATIC_ANALYSIS_SYSTEM_PROMPT } from '../worker/analyzers/strata.js';

const FULL_NAME = 'goodai/daily-radar';
const BRANCH = 'main';
const RAW_BASE = `https://raw.githubusercontent.com/${FULL_NAME}/${BRANCH}`;

const badgesOnly = [
  '# Daily Radar',
  '[![CI](https://github.com/goodai/daily-radar/actions/workflows/ci.yml/badge.svg)](https://github.com/goodai/daily-radar/actions)',
  '![build](https://img.shields.io/badge/build-passing-brightgreen)',
  '![license](https://img.shields.io/github/license/goodai/daily-radar.svg)',
  '[![Stars](https://star-history.com/_/badge.svg)](https://star-history.com/goodai/daily-radar)',
].join('\n');

function makeTestConfig(): AppConfig {
  return {
    webBindIp: '127.0.0.1',
    webPort: 8088,
    authMode: 'none',
    authUser: 'admin',
    authPass: '',
    tz: 'Asia/Ho_Chi_Minh',
    syncCron: '30 5 * * *; 1 12 * * *; 1 15 * * *',
    maxAnalysesPerRun: 10,
    databasePath: ':memory:',
    githubToken: '',
    goodailistMaxPages: 2,
    goodailistIncludeNewOnly: true,
    goodailistMinRepos: 10,
    checkTagsIfNoRelease: false,
    analyzerChain: ['mock'],
    strataBaseUrl: 'http://127.0.0.1:8889/v1',
    strataModel: 'test-local-model',
    strataMaxConcurrency: 1,
    strataMaxTokens: 16384,
    strataConnectTimeoutMs: 3000,
    strataReadTimeoutMs: 240000,
    bridgeMode: 'mock',
    agentBridgeUrl: 'http://127.0.0.1:8991',
    agentBridgeToken: '',
    enableHermesNotify: false,
    webhookUrl: '',
    vercelPublishUrl: '',
    vercelPublishToken: '',
    vercelAutoPublish: false,
  };
}

describe('Digest Preview Image Extractor', () => {
  it('skips shields, workflow, and star-history badges and resolves relative hero paths', () => {
    const md = `${badgesOnly}\n\n![hero](./docs/banner.png)`;
    expect(extractPreviewImageUrl(md, FULL_NAME, BRANCH)).toBe(`${RAW_BASE}/docs/banner.png`);
    expect(extractPreviewImageUrl('![demo](assets/demo.gif)', FULL_NAME, BRANCH)).toBe(
      `${RAW_BASE}/assets/demo.gif`,
    );
  });

  it('rejects non-https URLs and supports HTML <img> hero tags', () => {
    expect(extractPreviewImageUrl('![bad](http://evil.com/a.png)', FULL_NAME, BRANCH)).toBe(
      getOwnerAvatarUrl(FULL_NAME),
    );
    expect(extractPreviewImageUrl('![xss](javascript:alert(1))', FULL_NAME, BRANCH)).toBe(
      getOwnerAvatarUrl(FULL_NAME),
    );
    expect(
      extractPreviewImageUrl(
        `${badgesOnly}\n<img src="./docs/hero.png" alt="architecture diagram" />`,
        FULL_NAME,
        BRANCH,
      ),
    ).toBe(`${RAW_BASE}/docs/hero.png`);
  });

  it('prioritizes screenshots and banners over logos or icons and marks isHero accurately', () => {
    const mdWithLogoFirst = [
      '![project logo](./assets/logo.png)',
      '',
      'Some description here.',
      '',
      '![dashboard screenshot](./docs/screenshot-main.png)',
    ].join('\n');

    const res = extractBestImages(mdWithLogoFirst, FULL_NAME, BRANCH);
    expect(res.isHero).toBe(true);
    expect(res.heroImageUrl).toBe(`${RAW_BASE}/docs/screenshot-main.png`);

    const logoOnly = '![brand logo](./assets/logo.png)';
    const resLogo = extractBestImages(logoOnly, FULL_NAME, BRANCH);
    expect(resLogo.heroImageUrl).toBe(`${RAW_BASE}/assets/logo.png`);
    expect(resLogo.isHero).toBe(false);
  });

  it('falls back to GitHub owner avatar when only badges or no images exist', () => {
    expect(extractPreviewImageUrl(badgesOnly, FULL_NAME, BRANCH)).toBe(
      'https://github.com/goodai.png?size=240',
    );
    expect(extractPreviewImageUrl('# Plain text readme', FULL_NAME, BRANCH)).toBe(
      'https://github.com/goodai.png?size=240',
    );
  });
});

describe('Strata 0-100 Fit Score Rubric', () => {
  it('enforces 0-100 scale and forbids 0-10 scale in STATIC_ANALYSIS_SYSTEM_PROMPT', () => {
    expect(STATIC_ANALYSIS_SYSTEM_PROMPT).toContain('0 to 100');
    expect(STATIC_ANALYSIS_SYSTEM_PROMPT).toContain('NEVER use a 0-10 scale');
    expect(STATIC_ANALYSIS_SYSTEM_PROMPT).not.toContain('"score": 0');
  });
});

describe('GET /api/digest Bento Payload', () => {
  it('returns watchlist_items, top10_goodailist, featured_analyzed (>80, non-ignored), schedule_times, and stats', async () => {
    const db = openDatabase(':memory:');
    seedDatabaseIfEmpty(db);

    // Seed has 2 repos > 80 (91, 86) and 1 watchlist repo (contextpulse/memory-router)
    db.prepare(`UPDATE repos SET user_status = 'ignored' WHERE id = 'repo-webkit-agent-bridge'`).run();

    const cfg = makeTestConfig();
    const payload1 = getDigestPayload(db, cfg);
    expect(payload1.watchlist_items.map((r) => r.full_name)).toEqual([
      'contextpulse/memory-router',
    ]);
    expect(payload1.featured_analyzed.map((r) => r.full_name)).toEqual([
      'astral-ai/codebase-context-mcp',
    ]);
    expect(payload1.featured_analyzed[0].fit_score).toBeGreaterThan(80);
    expect(payload1.featured_analyzed[0].preview_image_url).toBe(
      'https://github.com/astral-ai.png?size=240',
    );
    expect(payload1.schedule_times).toEqual(['05:30', '12:01', '15:01']);
    expect(payload1.stats.watchlist_count).toBe(1);
    expect(payload1.stats.fit_high_count).toBe(1);
    expect(payload1.stats.top10_analyzed_count).toBe(0);

    expect(payload1.top10_goodailist).toHaveLength(10);
    expect(payload1.top10_goodailist[0].rank).toBe(1);
    expect(payload1.top10_goodailist[0].has_analysis).toBe(false);

    // Track & analyze top #1 repo via mock chain, then verify GET /api/digest enriches it
    await trackDirectoryRepo(db, cfg, payload1.top10_goodailist[0].full_name, { analyze: true });
    await new Promise((r) => setTimeout(r, 1100));

    const router = createApiRouter(db, cfg);
    const res = await router.request('/digest');
    expect(res.status).toBe(200);
    const json = (await res.json()) as ReturnType<typeof getDigestPayload>;

    expect(json.top10_goodailist).toHaveLength(10);
    expect(json.top10_goodailist[0].in_radar).toBe(true);
    expect(json.top10_goodailist[0].has_analysis).toBe(true);
    expect(json.top10_goodailist[0].tldr).toBeTruthy();
    expect(json.stats.top10_analyzed_count).toBe(1);

    db.close();
  });
});
