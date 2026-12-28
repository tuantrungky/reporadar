import { describe, expect, it } from 'vitest';
import {
  computeNewsClusterFingerprint,
  type PublicNewsCluster,
  type PublicNewsSnapshot,
} from '../apps/vercel-digest/api/_lib/news-schema.js';
import { handlePublishRequest } from '../apps/vercel-digest/api/publish.js';
import { publishNewsSnapshotToVercel } from '../worker/publish/news.js';
import { openDatabase } from '../apps/api/src/db.js';
import { loadConfig } from '../apps/api/src/config.js';
import { createNewsRouter } from '../apps/api/src/news-routes.js';
import type { NewsDeepAnalysis } from '../worker/news/deep-dive.js';

function makeDeepAnalysis(overrides: Partial<NewsDeepAnalysis> = {}): NewsDeepAnalysis {
  return {
    tom_tat_sau: 'Phân tích chuyên sâu thử nghiệm.',
    boi_canh_va_tac_dong: 'Tác động tới workflow tự host.',
    diem_then_chot: ['Điểm then chốt 1'],
    muc_do_lien_quan: 82,
    ly_do_lien_quan: 'Phù hợp stack TypeScript và SQLite.',
    swot: {
      strengths: ['Gọn nhẹ'],
      weaknesses: ['Cần tự quản'],
      opportunities: ['Tăng tốc pipeline'],
      threats: ['Thay đổi API'],
    },
    hanh_dong_de_xuat: [
      { buoc: 'Thử nghiệm cục bộ', muc_uu_tien: 'thu_ngay', ly_do: 'Chi phí thấp' },
    ],
    cau_hoi_mo: ['Chi phí mở rộng ra sao?'],
    do_tin_cay_nguon: 'Nguồn chính thức.',
    fetched_sources: [{ url: 'https://example.com/post', title: 'Example Post', chars: 1200 }],
    engine: 'strata',
    analyzed_at: '2026-12-24T05:00:00.000Z',
    ...overrides,
  };
}

function makeCluster(overrides: Partial<PublicNewsCluster> = {}): PublicNewsCluster {
  return {
    id: 'clu-1',
    region: 'intl',
    headline_vi: 'Tin tức AI số 1',
    summary_vi: 'Tóm tắt tin tức AI số 1.',
    detail_vi: 'Nội dung chi tiết ban đầu.',
    takeaway_vi: 'Điểm đáng chú ý số 1.',
    category: 'AI',
    trust_level: 'official',
    importance_score: 78,
    vn_gap_estimate: 65,
    primary_media_type: 'article',
    hero_image_url: null,
    video_embed_url: null,
    source_links: [
      {
        title: 'Example',
        url: 'https://example.com/post-1',
        source_id: 'src-example',
        kind: 'rss',
      },
    ],
    deep_analysis: null,
    updated_at: '2026-12-24T05:00:00.000Z',
    expires_at: '2026-12-31T05:00:00.000Z',
    ...overrides,
  };
}

function makeSnapshot(clusters: PublicNewsCluster[], publishedAt = '2026-12-24T05:10:00.000Z'): PublicNewsSnapshot {
  return {
    schema_version: 1,
    edition_date: '2026-12-24',
    published_at: publishedAt,
    schedule_times: ['05:30', '15:01'],
    stats: {
      total: clusters.length,
      articles: clusters.filter((c) => c.primary_media_type !== 'video').length,
      videos: clusters.filter((c) => c.primary_media_type === 'video').length,
      official_count: clusters.filter((c) => c.trust_level === 'official').length,
    },
    clusters,
  };
}

function createBlobStore() {
  const blobs = new Map<string, { body: string; url: string }>();
  const putCalls: string[] = [];

  const putBlob = (async (pathname: string, body: string) => {
    putCalls.push(pathname);
    const url = `https://blob.test/${pathname}`;
    blobs.set(pathname, { body, url });
    return { pathname, url };
  }) as unknown as NonNullable<Parameters<typeof handlePublishRequest>[1]>['putBlob'];

  const listBlobs = (async ({ prefix }: { prefix?: string }) => ({
    blobs: [...blobs.entries()]
      .filter(([p]) => !prefix || p.startsWith(prefix))
      .map(([pathname, entry]) => ({ pathname, url: entry.url })),
  })) as unknown as NonNullable<Parameters<typeof handlePublishRequest>[1]>['listBlobs'];

  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const entry of blobs.values()) {
      if (entry.url === url) {
        return new Response(entry.body, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;

  return { blobs, putCalls, putBlob, listBlobs, fetchImpl };
}

describe('News cluster content fingerprinting & smart Vercel publish diff', () => {
  it('ignores transport timestamps but detects detail_vi and deep_analysis changes', () => {
    const a = makeCluster();
    const b = makeCluster({
      updated_at: '2026-12-24T09:00:00.000Z',
      expires_at: '2027-01-05T00:00:00.000Z',
    });
    const c = makeCluster({ detail_vi: 'Nội dung chi tiết đã được làm lại sâu hơn.' });
    const d = makeCluster({ deep_analysis: makeDeepAnalysis() });

    expect(computeNewsClusterFingerprint(a)).toBe(computeNewsClusterFingerprint(b));
    expect(computeNewsClusterFingerprint(a)).not.toBe(computeNewsClusterFingerprint(c));
    expect(computeNewsClusterFingerprint(a)).not.toBe(computeNewsClusterFingerprint(d));
  });

  it('publishes initial snapshot, skips identical re-publish, updates changed cluster, and handles removal', async () => {
    const store = createBlobStore();
    const token = 'test-publish-token';
    const post = (snapshot: PublicNewsSnapshot) =>
      handlePublishRequest(
        new Request('https://radar.test/api/publish', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ kind: 'news', snapshot }),
        }),
        {
          publishToken: token,
          putBlob: store.putBlob,
          listBlobs: store.listBlobs,
          fetchImpl: store.fetchImpl,
        },
      );

    const cl1 = makeCluster({ id: 'clu-1', importance_score: 80 });
    const cl2 = makeCluster({ id: 'clu-2', headline_vi: 'Tin tức AI số 2', importance_score: 70 });

    // 1. Initial publish -> added 2
    const res1 = await post(makeSnapshot([cl1, cl2]));
    const body1 = (await res1.json()) as Record<string, unknown>;
    expect(res1.status).toBe(200);
    expect(body1).toMatchObject({ ok: true, added: 2, updated: 0, unchanged: 0, removed: 0, skipped: false, count: 2 });
    expect(store.putCalls.length).toBeGreaterThan(0);

    // 2. Identical content (even with newer updated_at) -> skipped, 0 blob writes!
    store.putCalls.length = 0;
    const res2 = await post(
      makeSnapshot(
        [
          { ...cl1, updated_at: '2026-12-24T06:00:00.000Z' },
          { ...cl2, updated_at: '2026-12-24T06:00:00.000Z' },
        ],
        '2026-12-24T06:05:00.000Z',
      ),
    );
    const body2 = (await res2.json()) as Record<string, unknown>;
    expect(body2).toMatchObject({ ok: true, added: 0, updated: 0, unchanged: 2, removed: 0, skipped: true });
    expect(store.putCalls).toHaveLength(0);

    // 3. Re-analyze cl1 with deep_analysis -> updated 1, unchanged 1
    store.putCalls.length = 0;
    const cl1Deep = {
      ...cl1,
      deep_analysis: makeDeepAnalysis({ analyzed_at: '2026-12-24T07:00:00.000Z' }),
      updated_at: '2026-12-24T07:00:00.000Z',
    };
    const res3 = await post(makeSnapshot([cl1Deep, cl2], '2026-12-24T07:05:00.000Z'));
    const body3 = (await res3.json()) as Record<string, unknown>;
    expect(body3).toMatchObject({ ok: true, added: 0, updated: 1, unchanged: 1, removed: 0, skipped: false });
    const latestAfterUpdate = JSON.parse(store.blobs.get('news/latest.json')!.body) as PublicNewsSnapshot;
    expect(latestAfterUpdate.clusters.find((c) => c.id === 'clu-1')?.deep_analysis?.muc_do_lien_quan).toBe(82);
    expect(latestAfterUpdate.clusters.find((c) => c.id === 'clu-2')?.updated_at).toBe(cl2.updated_at);

    // 4. Remove cl2 (hidden on NAS) -> removed 1, count 1
    const res4 = await post(makeSnapshot([cl1Deep], '2026-12-24T08:00:00.000Z'));
    const body4 = (await res4.json()) as Record<string, unknown>;
    expect(body4).toMatchObject({ ok: true, added: 0, updated: 0, unchanged: 1, removed: 1, skipped: false, count: 1 });
  });

  it('forwards diff stats in publishNewsSnapshotToVercel', async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          ok: true,
          count: 10,
          edition_date: '2026-12-24',
          added: 1,
          updated: 2,
          unchanged: 7,
          removed: 0,
          skipped: false,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof fetch;

    const res = await publishNewsSnapshotToVercel(
      makeSnapshot([makeCluster()]),
      'https://radar.test/api/publish',
      'tok',
      fetchImpl,
    );

    expect(res).toMatchObject({
      ok: true,
      count: 10,
      added: 1,
      updated: 2,
      unchanged: 7,
      removed: 0,
      skipped: false,
    });
  });

  it('updates updated_at when POST /clusters/:id/deep-dive saves deep analysis', async () => {
    const db = openDatabase(':memory:');
    db.prepare(
      `INSERT INTO news_clusters (
        id, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level,
        importance_score, vn_gap_estimate, safety_ok, is_ai_slop_media, primary_media_type,
        hero_image_url, video_embed_url, source_links_json, status, expires_at, created_at, updated_at
      ) VALUES (
        'clu-dd-1', 'Tiêu đề', 'Tóm tắt', 'Chi tiết', 'Takeaway', 'AI', 'official',
        75, 60, 1, 0, 'article', NULL, NULL, '[]', 'published',
        '2026-12-31T00:00:00.000Z', '2026-12-20T00:00:00.000Z', '2026-12-20T00:00:00.000Z'
      )`,
    ).run();

    const analyzedAt = '2026-12-24T09:15:00.000Z';
    const router = createNewsRouter(db, loadConfig(), {
      deepDiveRunner: async () => makeDeepAnalysis({ analyzed_at: analyzedAt }),
    });

    const res = await router.request('/clusters/clu-dd-1/deep-dive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);

    const row = db
      .prepare('SELECT deep_analyzed_at, updated_at, deep_engine FROM news_clusters WHERE id = ?')
      .get('clu-dd-1') as { deep_analyzed_at: string; updated_at: string; deep_engine: string };
    expect(row.deep_analyzed_at).toBe(analyzedAt);
    expect(row.updated_at).toBe(analyzedAt);
    expect(row.deep_engine).toBe('strata');
    db.close();
  });

  it('preserves Batch 2 fields in Vercel Blob JSON and detects changes in fingerprint', async () => {
    const store = createBlobStore();
    const base = makeCluster({
      id: 'clu-b2',
      tags: ['llm'],
      media_images: ['https://cdn.example.com/a.png'],
      media_videos: [{ url: 'https://www.youtube.com/watch?v=abc12345', title: 'Demo', platform: 'youtube' }],
      editorial_profile: 'tech_news',
      related_articles: [
        {
          id: 'clu-rel',
          headline_vi: 'Bài liên quan',
          category: 'AI',
          region: 'intl',
          updated_at: '2026-12-24T04:00:00.000Z',
        },
      ],
    });

    const firstRes = await handlePublishRequest(
      new Request('https://example.com/api/publish', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-secret', 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'news', snapshot: makeSnapshot([base]) }),
      }),
      {
        publishToken: 'tok-secret',
        putBlob: store.putBlob,
        listBlobs: store.listBlobs,
        fetchImpl: store.fetchImpl,
      },
    );
    expect(firstRes.status).toBe(200);
    const saved1 = JSON.parse(store.blobs.get('news/latest.json')!.body) as PublicNewsSnapshot;
    expect(saved1.clusters[0]?.tags).toEqual(['llm']);
    expect(saved1.clusters[0]?.media_images).toEqual(['https://cdn.example.com/a.png']);
    expect(saved1.clusters[0]?.media_videos?.[0]?.platform).toBe('youtube');
    expect(saved1.clusters[0]?.editorial_profile).toBe('tech_news');
    expect(saved1.clusters[0]?.related_articles?.[0]?.id).toBe('clu-rel');

    const updated = {
      ...base,
      tags: ['llm', 'agents'],
      media_images: ['https://cdn.example.com/a.png', 'https://cdn.example.com/b.png'],
    };
    expect(computeNewsClusterFingerprint(updated)).not.toBe(computeNewsClusterFingerprint(base));

    const secondRes = await handlePublishRequest(
      new Request('https://example.com/api/publish', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-secret', 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'news', snapshot: makeSnapshot([updated], '2026-12-24T06:00:00.000Z') }),
      }),
      {
        publishToken: 'tok-secret',
        putBlob: store.putBlob,
        listBlobs: store.listBlobs,
        fetchImpl: store.fetchImpl,
      },
    );
    const secondJson = (await secondRes.json()) as { skipped: boolean; updated: number };
    expect(secondJson.skipped).toBe(false);
    expect(secondJson.updated).toBe(1);
    const saved2 = JSON.parse(store.blobs.get('news/latest.json')!.body) as PublicNewsSnapshot;
    expect(saved2.clusters[0]?.tags).toEqual(['llm', 'agents']);
    expect(saved2.clusters[0]?.media_images).toHaveLength(2);
  });
});
