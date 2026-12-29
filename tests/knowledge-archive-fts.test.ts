import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../apps/api/src/db.js';
import {
  buildSafeFtsQuery,
  rebuildKnowledgeFts,
  searchKnowledgeBase,
  SNIPPET_HL_END,
  SNIPPET_HL_START,
} from '../apps/api/src/knowledge-search.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import type { AppConfig } from '../apps/api/src/config.js';
import { runNewsSyncPipeline } from '../worker/news/pipeline.js';

function makeConfig(): AppConfig {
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
    strataReadTimeoutMs: 60000,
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

function insertCluster(
  db: ReturnType<typeof openDatabase>,
  data: {
    id: string;
    region?: 'intl' | 'vn';
    is_interest?: 0 | 1;
    headline: string;
    summary: string;
    detail?: string;
    status?: string;
    expires_at: string;
    archived_at?: string | null;
    updated_at: string;
    tags?: string[];
  },
) {
  db.prepare(
    `INSERT INTO news_clusters (
      id, region, is_interest, headline_vi, summary_vi, detail_vi, takeaway_vi,
      category, trust_level, importance_score, safety_ok, is_ai_slop_media,
      primary_media_type, source_links_json, tags_json, status, expires_at,
      archived_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, '', 'AI', 'official', 82, 1, 0, 'article', '[]', ?, ?, ?, ?, ?, ?)`,
  ).run(
    data.id,
    data.region ?? 'intl',
    data.is_interest ?? 0,
    data.headline,
    data.summary,
    data.detail ?? '',
    JSON.stringify(data.tags ?? []),
    data.status ?? 'published',
    data.expires_at,
    data.archived_at ?? null,
    data.updated_at,
    data.updated_at,
  );
}

describe('Tier 1 Knowledge Archive & SQLite FTS5', () => {
  it('builds safe FTS5 queries for Vietnamese diacritics and special characters', () => {
    expect(buildSafeFtsQuery('mo hinh toi uu VRAM')).toBe('"mo"* "hinh"* "toi"* "uu"* "VRAM"*');
    expect(buildSafeFtsQuery('C++ OR "gpt-5.4" AND (test):^')).toBe('"gpt"* "5"* "4"* "test"*');
    expect(buildSafeFtsQuery('*** ::: ()')).toBe('');
  });

  it('indexes news_clusters & repos via triggers and supports diacritic-insensitive Vietnamese search', () => {
    const db = openDatabase(':memory:');
    try {
      const nowIso = new Date().toISOString();
      const expIso = new Date(Date.now() + 7 * 86_400_000).toISOString();

      insertCluster(db, {
        id: 'clu-fts-1',
        headline: 'Tối ưu VRAM cho mô hình AI chạy cục bộ',
        summary: 'Kỹ thuật lượng tử hóa 4-bit mới.',
        detail: 'Thử nghiệm thực tế với KV cache nén sâu trên máy cá nhân.',
        expires_at: expIso,
        updated_at: nowIso,
        tags: ['local-llm', 'vram'],
      });

      db.prepare(
        `INSERT INTO repos (
          id, full_name, owner, name, github_url, description, artifact_type, layer,
          category, country, license, latest_release_tag, release_status, user_status,
          rank, rank_delta, stars, stars_1d, stars_1d_pct, stars_7d, stars_7d_pct,
          forks, is_new_badge, first_seen_at, last_seen_at
        ) VALUES (
          'repo-fts-1', 'neuml/txtai', 'neuml', 'txtai', 'https://github.com/neuml/txtai',
          'All-in-one embeddings database', 'Tooling', 'Infra', 'RAG', 'US', 'Apache-2.0',
          'v8.0', 'unchanged', 'watchlist', 1, 0, 12000, 100, 0.8, 500, 4.3, 900, 0, ?, ?
        )`,
      ).run(nowIso, nowIso);

      db.prepare(
        `INSERT INTO repo_analyses (
          id, repo_id, mode, engine, release_tag, relevance_score, tldr,
          compatibility_tags_json, risk_flags_json, structured_json, markdown_vi, created_at
        ) VALUES (
          'ra-fts-1', 'repo-fts-1', 'full', 'strata', 'v8.0', 72,
          'Framework Python cho tìm kiếm ngữ nghĩa và tối ưu VRAM thấp.',
          '[]', '[]', '{}', 'Hỗ trợ lượng tử hóa để giảm VRAM khi chạy local.', ?
        )`,
      ).run(nowIso);

      // Search without Vietnamese diacritics across BOTH news detail_vi and repo markdown_vi
      const res = searchKnowledgeBase(db, { q: 'toi uu vram', scope: 'all' });
      expect(res.total).toBe(2);
      const newsHit = res.items.find((i) => i.kind === 'news');
      const repoHit = res.items.find((i) => i.kind === 'repo');
      expect(newsHit?.id).toBe('clu-fts-1');
      expect(newsHit?.snippet).toContain(SNIPPET_HL_START);
      expect(newsHit?.snippet).toContain(SNIPPET_HL_END);
      expect(repoHit?.id).toBe('repo-fts-1');

      // Special punctuation never throws
      const tricky = searchKnowledgeBase(db, { q: 'C++ "OR" (gpt-5.4):^*' });
      expect(Array.isArray(tricky.items)).toBe(true);

      // Update trigger updates FTS5 index
      db.prepare('UPDATE news_clusters SET headline_vi = ? WHERE id = ?').run(
        'Hướng dẫn triển khai Kubernetes trên NAS',
        'clu-fts-1',
      );
      expect(searchKnowledgeBase(db, { q: 'kubernetes nas', scope: 'news' }).total).toBe(1);

      // Delete trigger removes from FTS5 index
      db.prepare('DELETE FROM news_clusters WHERE id = ?').run('clu-fts-1');
      expect(searchKnowledgeBase(db, { q: 'kubernetes nas', scope: 'news' }).total).toBe(0);

      // Reindex rebuilds cleanly
      const reindexed = rebuildKnowledgeFts(db);
      expect(reindexed.reposIndexed).toBe(1);
    } finally {
      db.close();
    }
  });

  it('archives expired published clusters, preserves is_interest permanently, and serves archived search APIs', async () => {
    const db = openDatabase(':memory:');
    try {
      runMigrations(db);
      const oldIso = new Date(Date.now() - 15 * 86_400_000).toISOString();
      const expiredIso = new Date(Date.now() - 2 * 86_400_000).toISOString();

      insertCluster(db, {
        id: 'clu-old-pub',
        region: 'intl',
        is_interest: 0,
        headline: 'Bản phát hành DeepSeek cũ cần lưu trữ',
        summary: 'Bài viết cũ đã qua 7 ngày nhưng cần giữ trong kho tri thức.',
        expires_at: expiredIso,
        updated_at: oldIso,
      });
      insertCluster(db, {
        id: 'clu-old-interest',
        region: 'intl',
        is_interest: 1,
        headline: 'Bài Quan tâm quan trọng không bao giờ hết hạn',
        summary: 'Luôn hiển thị trong mục Quan tâm.',
        expires_at: expiredIso,
        updated_at: oldIso,
      });

      await runNewsSyncPipeline(db, {
        sourceFetcher: async () => [],
      });

      const pubRow = db
        .prepare('SELECT status, archived_at FROM news_clusters WHERE id = ?')
        .get('clu-old-pub') as { status: string; archived_at: string | null };
      expect(pubRow.status).toBe('hidden');
      expect(pubRow.archived_at).toBeTruthy();

      const interestRow = db
        .prepare('SELECT status, archived_at FROM news_clusters WHERE id = ?')
        .get('clu-old-interest') as { status: string; archived_at: string | null };
      expect(interestRow.status).toBe('published');
      expect(interestRow.archived_at).toBeNull();

      // API routes
      const api = createApiRouter(db, makeConfig());

      const listArchivedRes = await api.request('/news/clusters?status=archived&region=intl');
      expect(listArchivedRes.status).toBe(200);
      const listArchivedJson = (await listArchivedRes.json()) as {
        items: Array<{ id: string }>;
        counts: { archived: number };
      };
      expect(listArchivedJson.counts.archived).toBe(1);
      expect(listArchivedJson.items.map((x) => x.id)).toEqual(['clu-old-pub']);

      const byIdRes = await api.request('/news/clusters/clu-old-pub');
      expect(byIdRes.status).toBe(200);
      const byIdJson = (await byIdRes.json()) as { item: { id: string } };
      expect(byIdJson.item.id).toBe('clu-old-pub');

      const searchRes = await api.request('/knowledge/search?q=deepseek&only_archived=true');
      expect(searchRes.status).toBe(200);
      const searchJson = (await searchRes.json()) as {
        total: number;
        items: Array<{ id: string; is_archived: boolean }>;
        stats: { archivedNews: number };
      };
      expect(searchJson.total).toBe(1);
      expect(searchJson.items[0]?.id).toBe('clu-old-pub');
      expect(searchJson.items[0]?.is_archived).toBe(true);
      expect(searchJson.stats.archivedNews).toBe(1);

      const reindexRes = await api.request('/knowledge/reindex', { method: 'POST' });
      expect(reindexRes.status).toBe(200);
    } finally {
      db.close();
    }
  });
});
