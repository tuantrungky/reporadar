import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../apps/api/src/db.js';
import {
  ensureDirectoryCachePopulated,
  loadLatestDirectoryBackup,
  refreshDirectoryFromLive,
  writeDirectoryBackup,
} from '../apps/api/src/directory.js';
import { seedDatabaseIfEmpty } from '../apps/api/src/seed.js';
import type { AppConfig } from '../apps/api/src/config.js';
import { safeCompareBearerToken } from '../apps/vercel-digest/api/_lib/auth.js';
import { handlePublishRequest } from '../apps/vercel-digest/api/publish.js';
import { crawlGitHubFallback } from '../worker/crawler/github-fallback.js';
import {
  buildPublicDigestSnapshot,
  publishSnapshotToVercel,
  renderDigestAsMarkdown,
} from '../worker/publish/exporter.js';
import {
  buildPublicNewsSnapshot,
  PublicNewsSnapshotSchema,
} from '../worker/publish/news.js';
import type { GoodAIListRow } from '../worker/schemas.js';

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    webBindIp: '127.0.0.1',
    webPort: 8088,
    authMode: 'none',
    authUser: 'admin',
    authPass: 'admin-secret-pass',
    tz: 'Asia/Ho_Chi_Minh',
    syncCron: '30 5 * * *; 1 12 * * *; 1 15 * * *',
    maxAnalysesPerRun: 10,
    databasePath: ':memory:',
    githubToken: 'ghp_livePatSecret1234',
    goodailistMaxPages: 2,
    goodailistIncludeNewOnly: true,
    goodailistMinRepos: 10,
    checkTagsIfNoRelease: false,
    analyzerChain: ['mock'],
    strataBaseUrl: 'http://10.0.0.42:8889/v1',
    strataModel: 'test-local-model',
    strataMaxConcurrency: 1,
    strataMaxTokens: 16384,
    strataConnectTimeoutMs: 3000,
    strataReadTimeoutMs: 240000,
    bridgeMode: 'mock',
    agentBridgeUrl: 'http://10.0.0.42:8991',
    agentBridgeToken: 'bridge-secret-token-xyz',
    enableHermesNotify: false,
    webhookUrl: 'https://hooks.example.com/secret-hook',
    vercelPublishUrl: 'https://digest.example.vercel.app/api/publish',
    vercelPublishToken: 'vercel-pub-token-abc',
    vercelAutoPublish: false,
    ...overrides,
  };
}

describe('GoodAIList GitHub Fallback & Backup Rotation', () => {
  it('extracts owner/repo strictly from href on GitHub Trending and computes snapshot star deltas', async () => {
    const trendingHtml = `
      <article class="Box-row">
        <h2><a href="/owner-one/mcp-server-test">glued-wrong-text</a></h2>
        <p>Fast local MCP tool</p>
        <a href="/owner-one/mcp-server-test/stargazers">1,500</a>
        <a href="/owner-one/mcp-server-test/forks">120</a>
        <span itemprop="programmingLanguage">TypeScript</span>
        <span class="d-inline-block float-sm-right">240 stars today</span>
      </article>
    `;

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url.includes('github.com/trending?since=daily')) {
        return new Response(trendingHtml, { status: 200 });
      }
      if (url.includes('github.com/trending?since=weekly')) {
        return new Response(trendingHtml.replace('240 stars today', '800 stars this week'), {
          status: 200,
        });
      }
      if (url.includes('api.github.com/search/repositories')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                html_url: 'https://github.com/search-org/agent-skill-demo',
                description: 'Agent skill toolkit',
                stargazers_count: 950,
                forks_count: 45,
                language: 'Python',
                created_at: '2026-12-20T00:00:00Z',
                pushed_at: '2026-12-23T00:00:00Z',
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    };

    const baselines = new Map([
      ['search-org/agent-skill-demo', { stars1dAgo: 900, stars7dAgo: 700 }],
    ]);

    const res = await crawlGitHubFallback({
      fetchImpl: mockFetch,
      snapshotBaselines: baselines,
      minRepos: 2,
    });

    expect(res.source).toBe('github_trending');
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0].full_name).toBe('owner-one/mcp-server-test');
    expect(res.rows[0].artifact_type).toBe('MCP server');
    expect(res.rows[0].stars_1d).toBe(240);
    expect(res.rows[0].stars_7d).toBe(800);
    expect(res.rows[1].full_name).toBe('search-org/agent-skill-demo');
    expect(res.rows[1].artifact_type).toBe('Skill');
    expect(res.rows[1].stars_1d).toBe(50);
    expect(res.rows[1].stars_7d).toBe(250);
  });

  it('activates GitHub fallback ONLY when GoodAIList fails and preserves existing cache when all sources fail', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-fb-'));
    try {
      const db = openDatabase(':memory:');
      const cfg = makeTestConfig();
      seedDatabaseIfEmpty(db);

      const allFailFetch: typeof fetch = async () => new Response('Unavailable', { status: 503 });

      // Pre-populate fixture cache first
      const beforeRes = await refreshDirectoryFromLive(db, cfg, allFailFetch, { backupDir: tmpDir });
      expect(beforeRes.ok).toBe(false);
      expect(beforeRes.source).toBe('cache');
      const countAfterAllFail = (
        db.prepare('SELECT COUNT(*) AS cnt FROM goodailist_cache').get() as { cnt: number }
      ).cnt;
      expect(countAfterAllFail).toBeGreaterThanOrEqual(10);

      // Now GoodAIList fails while GitHub Search succeeds -> uses github_search fallback & writes backup
      const fbFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url.includes('goodailist.com')) return new Response('Down', { status: 502 });
        if (url.includes('github.com/trending')) return new Response('Down', { status: 503 });
        if (url.includes('api.github.com/search/repositories')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  html_url: 'https://github.com/fallback-org/mcp-hub',
                  description: 'Fallback MCP hub',
                  stargazers_count: 320,
                  forks_count: 20,
                  language: 'TypeScript',
                  created_at: '2026-12-20T00:00:00Z',
                  pushed_at: '2026-12-23T00:00:00Z',
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('', { status: 404 });
      };

      const fbRes = await refreshDirectoryFromLive(db, cfg, fbFetch, { backupDir: tmpDir });
      expect(fbRes.ok).toBe(true);
      expect(fbRes.source).toBe('github_search');
      expect(fbRes.count).toBe(1);
      expect(fs.readdirSync(tmpDir).some((f) => /^directory-\d{4}-\d{2}-\d{2}\.json$/.test(f))).toBe(true);

      db.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rotates daily directory backups keeping only the last 30 days', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-rot-'));
    try {
      const sampleRow: GoodAIListRow = {
        rank: 1,
        owner: 'org',
        name: 'repo',
        full_name: 'org/repo',
        github_url: 'https://github.com/org/repo',
        stars: 100,
        stars_1d: 10,
        stars_1d_pct: 10,
        stars_7d: 40,
        stars_7d_pct: 40,
        forks: 5,
        description: 'Sample',
        artifact_type: 'MCP server',
        layer: 'Application',
        category: 'AI Tools',
        country: '',
        created_date: '2026-12-01',
        updated_date: '2026-12-23',
        is_new_badge: true,
      };

      // Seed an old 45-day file and a recent 5-day file
      fs.writeFileSync(path.join(tmpDir, 'directory-2026-11-01.json'), '{"rows":[]}', 'utf8');
      fs.writeFileSync(path.join(tmpDir, 'directory-2026-12-18.json'), JSON.stringify({ rows: [sampleRow] }), 'utf8');

      writeDirectoryBackup(
        tmpDir,
        [sampleRow],
        'goodailist',
        'UTC',
        30,
        new Date('2026-12-23T06:00:00Z'),
      );

      const files = fs.readdirSync(tmpDir).sort();
      expect(files).not.toContain('directory-2026-11-01.json');
      expect(files).toContain('directory-2026-12-18.json');
      expect(files).toContain('directory-2026-12-23.json');

      const loaded = loadLatestDirectoryBackup(tmpDir);
      expect(loaded).toHaveLength(1);
      expect(loaded[0].full_name).toBe('org/repo');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Public Digest Snapshot Scrubbing, Novelty & Vercel Publisher', () => {
  it('scrubs secrets, LAN IPs, local paths and labels novelty + renders Markdown cleanly', async () => {
    const db = openDatabase(':memory:');
    seedDatabaseIfEmpty(db);
    ensureDirectoryCachePopulated(db);

    // Inject sensitive strings into one repo description & analysis to verify scrubbing
    const cfg = makeTestConfig();
    db.prepare(
      `UPDATE repos SET description = 'Uses http://10.0.0.42:8889/v1 and token ghp_livePatSecret1234 at D:\\Temp\\secret\\file.txt' WHERE id = 'repo-astral-codebase'`,
    ).run();

    const snapshot = buildPublicDigestSnapshot(db, {
      tz: 'Asia/Ho_Chi_Minh',
      scheduleTimes: ['05:30', '12:01', '15:01'],
      extraSecrets: [
        cfg.githubToken,
        cfg.agentBridgeToken,
        cfg.webhookUrl,
        cfg.authPass,
        cfg.vercelPublishToken,
      ],
    });

    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain('10.0.0.42');
    expect(serialized).not.toContain(cfg.githubToken);
    expect(serialized).not.toContain(cfg.agentBridgeToken);
    expect(serialized).not.toContain(cfg.vercelPublishToken);
    expect(serialized).not.toContain('etag_repo');
    expect(serialized).not.toContain('D:\\Temp\\secret\\file.txt');

    expect(snapshot.featured_analyzed.length).toBeGreaterThan(0);
    expect(snapshot.featured_analyzed[0].article?.markdown_vi).toContain('### 1. TL;DR');
    expect(snapshot.top10_goodailist).toHaveLength(10);

    const md = renderDigestAsMarkdown(snapshot);
    expect(md).toContain(`# Radar Công Nghệ (T-Radar) — ${snapshot.edition_date}`);
    expect(md).toContain('## Watchlist của bạn');
    expect(md).toContain('## Top 10 Xu hướng');

    // Also test publishSnapshotToVercel scrubs token on error
    const errRes = await publishSnapshotToVercel(
      snapshot,
      cfg.vercelPublishUrl,
      cfg.vercelPublishToken,
      async () => {
        throw new Error(`Network fail using ${cfg.vercelPublishToken}`);
      },
    );
    expect(errRes.ok).toBe(false);
    expect(errRes.error).not.toContain(cfg.vercelPublishToken);

    db.close();
  });

  it('enforces Bearer timingSafeEqual auth (including mismatched length), 4MB limit, and whitelisted Blob paths on POST /api/publish', async () => {
    expect(safeCompareBearerToken(null, 'secret-123')).toBe(false);
    expect(safeCompareBearerToken('Bearer short', 'much-longer-secret-123')).toBe(false);
    expect(safeCompareBearerToken('Bearer secret-123', 'secret-123')).toBe(true);

    const db = openDatabase(':memory:');
    seedDatabaseIfEmpty(db);
    const snapshot = buildPublicDigestSnapshot(db);
    db.close();

    // Missing/wrong token -> 401
    const unauthRes = await handlePublishRequest(
      new Request('https://example.com/api/publish', {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong' },
        body: JSON.stringify(snapshot),
      }),
      { publishToken: 'expected-publish-token' },
    );
    expect(unauthRes.status).toBe(401);

    // Oversized body (>4MB) -> 413
    const bigRes = await handlePublishRequest(
      new Request('https://example.com/api/publish', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer expected-publish-token',
          'Content-Length': String(5 * 1024 * 1024),
        },
        body: '{}',
      }),
      { publishToken: 'expected-publish-token' },
    );
    expect(bigRes.status).toBe(413);

    // Valid request -> writes ONLY whitelisted paths
    const writtenPaths: string[] = [];
    const okRes = await handlePublishRequest(
      new Request('https://example.com/api/publish', {
        method: 'POST',
        headers: { Authorization: 'Bearer expected-publish-token' },
        body: JSON.stringify(snapshot),
      }),
      {
        publishToken: 'expected-publish-token',
        putBlob: async (pathname: string) => {
          writtenPaths.push(pathname);
          return {
            url: `https://blob.vercel-storage.com/${pathname}`,
            downloadUrl: `https://blob.vercel-storage.com/${pathname}`,
            pathname,
            contentType: 'application/json',
            contentDisposition: 'inline',
          };
        },
        listBlobs: (async () => ({
          blobs: [],
          hasMore: false,
          cursor: undefined,
        })) as unknown as NonNullable<Parameters<typeof handlePublishRequest>[1]>['listBlobs'],
      },
    );

    expect(okRes.status).toBe(200);
    expect(writtenPaths.sort()).toEqual([
      `digest/archive/${snapshot.edition_date}.json`,
      'digest/feed.xml',
      'digest/index.json',
      'digest/latest.json',
    ]);
  });

  it('compacts buildPublicNewsSnapshot to fit within maxBytes while keeping stats valid', () => {
    const db = openDatabase(':memory:');
    const now = new Date('2026-12-28T06:00:00Z');
    const expires = new Date(now.getTime() + 7 * 86_400_000).toISOString();
    const longDetail = 'Chi tiết kỹ thuật AI dài để kiểm tra nén payload Vercel. '.repeat(140);
    const images = Array.from({ length: 10 }, (_, i) => `https://cdn.example.com/img-${i}.jpg`);
    const deep = {
      tom_tat_sau: 'Tóm tắt sâu rất chi tiết '.repeat(30),
      boi_canh_va_tac_dong: 'Bối cảnh và tác động '.repeat(30),
      diem_then_chot: ['Điểm 1', 'Điểm 2', 'Điểm 3'],
      muc_do_lien_quan: 'cao',
      ly_do_lien_quan: 'Rất liên quan tới hệ thống AI local.',
      swot: { strengths: ['S1'], weaknesses: ['W1'], opportunities: ['O1'], threats: ['T1'] },
      hanh_dong_de_xuat: [{ buoc: 'Thử nghiệm ngay', muc_uu_tien: 'cao', ly_do: 'Tối ưu chi phí' }],
      cau_hoi_mo: ['Câu hỏi 1?'],
      do_tin_cay_nguon: 'Nguồn uy tín',
      fetched_sources: [{ url: 'https://example.com/a', title: 'Source A', chars: 5000 }],
      engine: 'strata',
      analyzed_at: now.toISOString(),
    };

    const insert = db.prepare(`
      INSERT INTO news_clusters (
        id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level,
        importance_score, safety_ok, is_ai_slop_media, primary_media_type, source_links_json,
        media_images_json, deep_analysis_json, status, expires_at, created_at, updated_at
      ) VALUES (?, 'intl', ?, ?, ?, 'Takeaway ngắn', 'AI', 'multi_source', ?, 1, 0, 'article', ?, ?, ?, 'published', ?, ?, ?)
    `);

    for (let i = 0; i < 30; i += 1) {
      const ts = new Date(now.getTime() - i * 3_600_000).toISOString();
      insert.run(
        `clu-big-${i}`,
        `Bài viết lớn số ${i}`,
        `Tóm tắt bài viết số ${i}`,
        longDetail,
        90 - (i % 20),
        JSON.stringify(
          Array.from({ length: 6 }, (_, s) => ({
            title: `Source ${s}`,
            url: `https://example.com/${i}/${s}`,
            source_id: `src-${s}`,
            kind: 'rss',
          })),
        ),
        JSON.stringify(images),
        JSON.stringify(deep),
        expires,
        ts,
        ts,
      );
    }

    const maxBytes = 25_000;
    const compact = buildPublicNewsSnapshot(db, { now, maxBytes });
    const checked = PublicNewsSnapshotSchema.safeParse(compact);
    expect(checked.success).toBe(true);
    expect(compact.stats.total).toBe(compact.clusters.length);
    expect(compact.clusters.length).toBeGreaterThan(0);
    const bytes = Buffer.byteLength(JSON.stringify({ kind: 'news', snapshot: compact }), 'utf8');
    expect(bytes).toBeLessThanOrEqual(maxBytes);
    db.close();
  });
});
