import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIRECTORY_ENDPOINTS,
  type AppConfig,
  type DirectoryEndpointConfig,
} from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import {
  isValidHttpEndpointUrl,
  refreshDirectoryFromLive,
  testDirectoryEndpoint,
  upsertCacheRows,
} from '../apps/api/src/directory.js';
import {
  getEffectiveConfig,
  testSettingConnection,
  updateSettings,
  UpdateSettingsSchema,
} from '../apps/api/src/settings.js';
import { crawlGoodAIStackRepositories } from '../worker/crawler/goodaistack.js';
import type { GoodAIListRow } from '../worker/schemas.js';

interface RepoFixture {
  rank: number;
  fullName: string;
  stars?: number;
  isNew?: boolean;
}

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    webBindIp: '127.0.0.1',
    webPort: 8088,
    authMode: 'none',
    authUser: 'admin',
    authPass: '',
    tz: 'Asia/Ho_Chi_Minh',
    syncCron: '30 5 * * *',
    maxAnalysesPerRun: 10,
    databasePath: ':memory:',
    githubToken: '',
    goodailistMaxPages: 1,
    goodailistIncludeNewOnly: true,
    goodailistMinRepos: 1,
    checkTagsIfNoRelease: false,
    analyzerChain: ['mock'],
    strataBaseUrl: 'http://127.0.0.1:8889/v1',
    strataModel: 'qwen4-strata',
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
    directoryEndpoints: DEFAULT_DIRECTORY_ENDPOINTS.map((e) => ({ ...e })),
    ...overrides,
  };
}

function makeRow(rank: number, fullName: string): GoodAIListRow {
  const [owner, name] = fullName.split('/');
  return {
    rank,
    owner: owner ?? 'org',
    name: name ?? `repo-${rank}`,
    full_name: fullName,
    github_url: `https://github.com/${fullName}`,
    stars: 1000 + rank,
    stars_1d: 50,
    stars_1d_pct: 5,
    stars_7d: 200,
    stars_7d_pct: 20,
    forks: 40,
    description: `Demo AI tool #${rank}`,
    artifact_type: 'MCP server',
    layer: 'AI engineering',
    category: 'Agents',
    country: 'USA',
    created_date: '2026-12-01',
    updated_date: '2026-12-28',
    is_new_badge: false,
  };
}

function goodAIStackHtml(repos: RepoFixture[]): string {
  const trs = repos
    .map(
      (repo) => `
      <tr>
        <td class="dtable-rank repo-col-rank" data-label="#">${repo.rank}</td>
        <td class="repo-col-flag" data-label="Country">${
          repo.isNew
            ? '<span class="new-flag">NEW</span>'
            : '<span class="repo-flag" aria-label="USA">🇺🇸</span>'
        }</td>
        <th scope="row" class="repo-col-name"><a href="/repos/${repo.fullName}" class="repo-name" title="${repo.fullName}">${repo.fullName}</a></th>
        <td class="tnum" data-label="Stars"><span class="tnum">${(repo.stars ?? 1000).toLocaleString('en-US')}</span></td>
        <td class="tnum" data-label="1d"><span class="delta delta-up">+50</span><span class="dtable-sub delta-up">+5%</span></td>
        <td class="tnum" data-label="7d"><span class="delta delta-up">+200</span><span class="dtable-sub delta-up">+20%</span></td>
        <td class="tnum" data-label="Forks"><span class="tnum">40</span></td>
        <td class="repo-col-desc" data-label="Description"><span class="clamped-description-text">Desc ${repo.fullName}</span></td>
        <td data-label="Type"><a class="chip">Product</a></td>
        <td data-label="Layer"><span class="chip-cell"><a class="chip">AI engineering</a></span></td>
        <td data-label="Category"><span class="chip-cell"><a class="chip">Agents</a></span></td>
        <td data-label="Created">2026-12-01</td>
        <td data-label="Updated">2026-12-28</td>
      </tr>`,
    )
    .join('\n');

  return `<table class="dtable dtable-compact dtable-fit repository-list"><tbody>${trs}</tbody></table>`;
}

describe('crawlGoodAIStackRepositories', () => {
  it('hits /repos preserving query params, marks overlapping ?new=1 rows without moving rank, and appends new-only rows with unique ranks', async () => {
    const calledUrls: string[] = [];
    const mainHtml = goodAIStackHtml([
      { rank: 1, fullName: 'acme/alpha', stars: 1200 },
      { rank: 2, fullName: 'beta/beta', stars: 900 },
      { rank: 3, fullName: 'gamma/gamma', stars: 700 },
    ]);
    const newHtml = goodAIStackHtml([
      { rank: 1, fullName: 'beta/beta', stars: 900, isNew: true },
      { rank: 2, fullName: 'delta/delta', stars: 400, isNew: true },
      { rank: 3, fullName: 'epsilon/epsilon', stars: 300, isNew: true },
    ]);

    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes('new=1')) {
        return new Response(newHtml, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      return new Response(mainHtml, { status: 200, headers: { 'content-type': 'text/html' } });
    };

    const { rows } = await crawlGoodAIStackRepositories({
      endpointUrl: 'https://goodaistack.example.com/repos?sort=stars',
      maxPages: 1,
      includeNewOnly: true,
      minRepos: 1,
      fetchImpl,
    });

    expect(calledUrls).toHaveLength(2);
    expect(calledUrls[0]).toBe('https://goodaistack.example.com/repos?sort=stars');
    expect(calledUrls[1]).toContain('/repos?');
    expect(calledUrls[1]).toContain('sort=stars');
    expect(calledUrls[1]).toContain('new=1');

    expect(rows).toHaveLength(5);
    const ranks = rows.map((r) => r.rank);
    expect(new Set(ranks).size).toBe(rows.length);
    expect([...ranks].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);

    const byName = new Map(rows.map((r) => [r.full_name, r]));
    expect(byName.get('acme/alpha')?.rank).toBe(1);
    expect(byName.get('acme/alpha')?.is_new_badge).toBe(false);
    expect(byName.get('beta/beta')?.rank).toBe(2);
    expect(byName.get('beta/beta')?.is_new_badge).toBe(true);
    expect(byName.get('delta/delta')?.rank).toBe(4);
    expect(byName.get('delta/delta')?.is_new_badge).toBe(true);
    expect(byName.get('epsilon/epsilon')?.rank).toBe(5);
    expect(byName.get('epsilon/epsilon')?.is_new_badge).toBe(true);
  });
});

describe('upsertCacheRows rank deduplication during Shrink Guard merge', () => {
  it('normalizes ranks to strictly unique 1..125 when merging 25 fallback rows into 100 existing rows', () => {
    const db = openDatabase(':memory:');
    try {
      const existing = Array.from({ length: 100 }, (_, i) =>
        makeRow(i + 1, `legacy/repo-${i + 1}`),
      );
      const initRes = upsertCacheRows(db, existing, 'goodaistack', false);
      expect(initRes.partial).toBe(false);

      const fallback = Array.from({ length: 25 }, (_, i) =>
        makeRow(i + 1, `fallback/repo-${i + 1}`),
      );
      const mergeRes = upsertCacheRows(db, fallback, 'github_trending', true);
      expect(mergeRes.partial).toBe(true);

      const rows = db.prepare('SELECT rank FROM goodailist_cache ORDER BY rank ASC').all() as Array<{
        rank: number;
      }>;
      const ranks = rows.map((r) => r.rank);
      expect(ranks).toHaveLength(125);
      expect(new Set(ranks).size).toBe(125);
      expect(ranks[0]).toBe(1);
      expect(ranks[ranks.length - 1]).toBe(125);
    } finally {
      db.close();
    }
  });
});

describe('refreshDirectoryFromLive endpoint priority & fallback', () => {
  it('skips disabled endpoints, falls through HTTP 401 to next JSON endpoint, and stops on success', async () => {
    const db = openDatabase(':memory:');
    try {
      const calledUrls: string[] = [];
      const endpoints: DirectoryEndpointConfig[] = [
        {
          id: 'disabled-ep',
          name: 'Disabled',
          url: 'https://disabled.example.com/repos',
          kind: 'goodaistack_html',
          enabled: false,
        },
        {
          id: 'primary-401',
          name: 'Primary HTML',
          url: 'https://primary.example.com/repos',
          kind: 'goodaistack_html',
          enabled: true,
        },
        {
          id: 'secondary-json',
          name: 'Secondary JSON',
          url: 'https://secondary.example.com/api/repos',
          kind: 'goodailist_json',
          enabled: true,
        },
        {
          id: 'tertiary-ep',
          name: 'Tertiary',
          url: 'https://tertiary.example.com/repos',
          kind: 'auto',
          enabled: true,
        },
      ];

      const fetchImpl: typeof fetch = async (input) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.startsWith('https://primary.example.com')) {
          return new Response('Unauthorized', { status: 401 });
        }
        if (url.startsWith('https://secondary.example.com')) {
          return new Response(
            JSON.stringify([
              { repo: 'json/one', stars: 900, star_1d: 80 },
              { repo: 'json/two', stars: 500, star_1d: 40 },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('Not found', { status: 404 });
      };

      const res = await refreshDirectoryFromLive(
        db,
        makeTestConfig({ directoryEndpoints: endpoints, goodailistIncludeNewOnly: false }),
        fetchImpl,
      );

      expect(res.ok).toBe(true);
      expect(res.source).toBe('goodailist');
      expect(res.endpointName).toBe('Secondary JSON');
      expect(res.count).toBe(2);
      expect(calledUrls.some((u) => u.includes('disabled.example.com'))).toBe(false);
      expect(calledUrls.some((u) => u.includes('primary.example.com'))).toBe(true);
      expect(calledUrls.some((u) => u.includes('secondary.example.com'))).toBe(true);
      expect(calledUrls.some((u) => u.includes('tertiary.example.com'))).toBe(false);
    } finally {
      db.close();
    }
  });

  it('auto-detects GoodAIStack HTML from kind=auto endpoint and returns unique ranks', async () => {
    const db = openDatabase(':memory:');
    try {
      const endpoints: DirectoryEndpointConfig[] = [
        {
          id: 'auto-html',
          name: 'Auto Mirror',
          url: 'https://mirror.example.com/repos',
          kind: 'auto',
          enabled: true,
        },
      ];
      const mainHtml = goodAIStackHtml([
        { rank: 1, fullName: 'org/first', stars: 5000 },
        { rank: 2, fullName: 'org/second', stars: 4000 },
      ]);
      const newHtml = goodAIStackHtml([
        { rank: 1, fullName: 'org/second', stars: 4000, isNew: true },
        { rank: 2, fullName: 'org/third', stars: 1000, isNew: true },
      ]);

      const fetchImpl: typeof fetch = async (input) => {
        const url = String(input);
        return new Response(url.includes('new=1') ? newHtml : mainHtml, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      };

      const res = await refreshDirectoryFromLive(
        db,
        makeTestConfig({ directoryEndpoints: endpoints }),
        fetchImpl,
      );

      expect(res.ok).toBe(true);
      expect(res.source).toBe('goodaistack');
      expect(res.endpointName).toBe('Auto Mirror');
      expect(res.count).toBe(3);

      const dbRanks = (
        db.prepare('SELECT rank FROM goodailist_cache ORDER BY rank ASC').all() as Array<{
          rank: number;
        }>
      ).map((r) => r.rank);
      expect(dbRanks).toEqual([1, 2, 3]);
    } finally {
      db.close();
    }
  });

  it('falls back to github_search when all enabled endpoints fail', async () => {
    const db = openDatabase(':memory:');
    try {
      const fetchImpl: typeof fetch = async (input) => {
        const url = String(input);
        if (url.includes('api.github.com/search/repositories')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  html_url: 'https://github.com/fb/mcp-tool',
                  description: 'Fallback MCP tool',
                  stargazers_count: 300,
                  forks_count: 15,
                  language: 'TypeScript',
                  created_at: '2026-12-20T00:00:00Z',
                  pushed_at: '2026-12-28T00:00:00Z',
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('Down', { status: 503 });
      };

      const res = await refreshDirectoryFromLive(db, makeTestConfig(), fetchImpl);
      expect(res.ok).toBe(true);
      expect(res.source).toBe('github_search');
      expect(res.count).toBe(1);
    } finally {
      db.close();
    }
  });
});

describe('testDirectoryEndpoint & URL validation', () => {
  it('validates URLs and handles HTML, JSON array, and HTTP 401 without throwing', async () => {
    expect(isValidHttpEndpointUrl('https://goodaistack.com/repos')).toBe(true);
    expect(isValidHttpEndpointUrl('javascript:alert(1)')).toBe(false);
    expect(isValidHttpEndpointUrl('ftp://example.com/repos')).toBe(false);
    expect(isValidHttpEndpointUrl('https://user:pass@example.com/repos')).toBe(false);

    const badRes = await testDirectoryEndpoint({ url: 'javascript:alert(1)', kind: 'auto' });
    expect(badRes.ok).toBe(false);

    const htmlFetch: typeof fetch = async () =>
      new Response(goodAIStackHtml([{ rank: 1, fullName: 'a/one' }, { rank: 2, fullName: 'b/two' }]), {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    const htmlRes = await testDirectoryEndpoint(
      { url: 'https://goodaistack.example.com/repos', kind: 'auto' },
      htmlFetch,
    );
    expect(htmlRes.ok).toBe(true);
    expect(htmlRes.detectedKind).toBe('goodaistack_html');
    expect(htmlRes.repoCount).toBe(2);
    expect(htmlRes.sampleTop3).toEqual(['a/one', 'b/two']);

    const jsonFetch: typeof fetch = async () =>
      new Response(JSON.stringify([{ repo: 'j/alpha', stars: 200 }, { repo: 'j/beta', stars: 100 }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const jsonRes = await testDirectoryEndpoint(
      { url: 'https://api.example.com/repos', kind: 'auto' },
      jsonFetch,
    );
    expect(jsonRes.ok).toBe(true);
    expect(jsonRes.detectedKind).toBe('goodailist_json');
    expect(jsonRes.repoCount).toBe(2);

    const authFetch: typeof fetch = async () => new Response('Locked', { status: 401 });
    const authRes = await testDirectoryEndpoint(
      { url: 'https://goodailist.com/api/repos', kind: 'goodailist_json' },
      authFetch,
    );
    expect(authRes.ok).toBe(false);
    expect(authRes.message).toBe('HTTP 401');
  });
});

describe('Settings DIRECTORY_ENDPOINTS validation, persistence, and testSettingConnection', () => {
  it('rejects invalid URLs and persists valid custom endpoints', () => {
    expect(
      UpdateSettingsSchema.safeParse({
        DIRECTORY_ENDPOINTS: [
          { id: '1', name: 'Bad', url: 'javascript:alert(1)', kind: 'auto', enabled: true },
        ],
      }).success,
    ).toBe(false);
    expect(
      UpdateSettingsSchema.safeParse({
        DIRECTORY_ENDPOINTS: [
          { id: '1', name: 'Bad', url: 'ftp://example.com/repos', kind: 'auto', enabled: true },
        ],
      }).success,
    ).toBe(false);
    expect(
      UpdateSettingsSchema.safeParse({
        DIRECTORY_ENDPOINTS: [
          { id: '1', name: 'Bad', url: 'https://u:p@example.com/repos', kind: 'auto', enabled: true },
        ],
      }).success,
    ).toBe(false);

    const db = openDatabase(':memory:');
    try {
      const base = makeTestConfig();
      const custom: DirectoryEndpointConfig[] = [
        {
          id: 'custom-mirror',
          name: 'Custom Mirror',
          url: 'https://mirror.example.com/list',
          kind: 'auto',
          enabled: true,
        },
      ];
      updateSettings(db, base, { DIRECTORY_ENDPOINTS: custom });
      const effective = getEffectiveConfig(db, base);
      expect(effective.directoryEndpoints).toEqual(custom);
    } finally {
      db.close();
    }
  });

  it('probes enabled configured endpoints in order for target=goodailist', async () => {
    const db = openDatabase(':memory:');
    try {
      const base = makeTestConfig();
      updateSettings(db, base, {
        DIRECTORY_ENDPOINTS: [
          { id: 'off', name: 'Off', url: 'https://off.example.com/repos', kind: 'auto', enabled: false },
          { id: 'ep1', name: 'First Fail', url: 'https://fail.example.com/repos', kind: 'auto', enabled: true },
          { id: 'ep2', name: 'Second OK', url: 'https://ok.example.com/repos', kind: 'goodaistack_html', enabled: true },
        ],
      });

      const called: string[] = [];
      const fetchImpl: typeof fetch = async (input) => {
        const url = String(input);
        called.push(url);
        if (url.includes('fail.example.com')) return new Response('No', { status: 401 });
        return new Response(goodAIStackHtml([{ rank: 1, fullName: 'ok/repo' }]), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      };

      const res = await testSettingConnection(db, base, 'goodailist', fetchImpl);
      expect(res.ok).toBe(true);
      expect(res.detail).toContain('Second OK');
      expect(called.some((u) => u.includes('off.example.com'))).toBe(false);
    } finally {
      db.close();
    }
  });
});
