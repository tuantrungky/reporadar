import { beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../apps/api/src/db.js';
import {
  buildPeriodAnalyticsSummary,
  listReaderComments,
  upsertVercelSyncPayload,
} from '../apps/api/src/analytics.js';
import {
  handleShoutoutGet,
  handleShoutoutRoutePost,
} from '../apps/vercel-digest/api/shoutout.js';
import {
  resetEngagementRateLimitsForTests,
  type EngagementDeps,
} from '../apps/vercel-digest/api/_lib/engagement.js';

function createMemoryBlobDeps(envOverrides: Record<string, string | undefined> = {}) {
  const store = new Map<string, string>();
  const env = {
    PUBLISH_TOKEN: 'test-publish-token-123456',
    BLOB_READ_WRITE_TOKEN: 'mock-rw-token',
    SHOUTOUT_TELEGRAM_ENABLED: 'false',
    ...envOverrides,
  };

  const listBlobs = (async (opts?: { prefix?: string }) => {
    const prefix = opts?.prefix ?? '';
    const blobs = Array.from(store.keys())
      .filter((k) => k.startsWith(prefix))
      .map((pathname) => ({
        pathname,
        url: `https://mock-blob.local/${pathname}`,
      }));
    return { blobs };
  }) as unknown as NonNullable<EngagementDeps['listBlobs']>;

  const putBlob = (async (pathname: string, body: string) => {
    store.set(pathname, String(body));
    return { pathname, url: `https://mock-blob.local/${pathname}` };
  }) as unknown as NonNullable<EngagementDeps['putBlob']>;

  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const prefix = 'https://mock-blob.local/';
    if (url.startsWith(prefix)) {
      const key = url.slice(prefix.length);
      const val = store.get(key);
      if (val === undefined) return new Response('Not Found', { status: 404 });
      return new Response(val, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('ok', { status: 200 });
  }) as typeof fetch;

  return { store, deps: { listBlobs, putBlob, fetchImpl, env } };
}

describe('Stage B: Vercel engagement & self-hosted comments via shoutout.ts', () => {
  beforeEach(() => {
    resetEngagementRateLimitsForTests();
  });

  it('keeps default POST /api/shoutout backwards-compatible', async () => {
    const { store, deps } = createMemoryBlobDeps();
    const req = new Request('https://example.com/api/shoutout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
      body: JSON.stringify({ message: 'Web rất hữu ích!', author: 'Minh' }),
    });
    const res = await handleShoutoutRoutePost(req, { ...deps, skipRateLimit: true });
    expect(res.status).toBe(201);
    const data = (await res.json()) as { ok: boolean; saved_blob: boolean };
    expect(data.ok).toBe(true);
    expect(data.saved_blob).toBe(true);
    expect(store.has('shoutouts/latest.json')).toBe(true);
  });

  it('records view, like, unlike (clamped >= 0), share, and save counters per month', async () => {
    const { deps } = createMemoryBlobDeps();
    const fixedNow = Date.parse('2026-12-30T10:00:00.000Z');
    const postAction = (action: string) =>
      handleShoutoutRoutePost(
        new Request('https://example.com/api/shoutout?kind=engage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
          body: JSON.stringify({
            item_id: 'news-abc',
            item_type: 'news',
            action,
            title: 'AI Breakthrough',
            category: 'AI',
          }),
        }),
        { ...deps, nowMs: fixedNow },
      );

    await postAction('view');
    await postAction('view');
    await postAction('like');
    await postAction('share');
    await postAction('save');
    let res = await postAction('unlike');
    expect(res.status).toBe(200);
    res = await postAction('unlike');
    const body = (await res.json()) as {
      ok: boolean;
      period: string;
      counts: { views: number; likes: number; shares: number; saves: number };
    };
    expect(body.ok).toBe(true);
    expect(body.period).toBe('2026-12');
    expect(body.counts).toMatchObject({ views: 2, likes: 0, shares: 1, saves: 1 });
  });

  it('enforces 4-layer anti-spam for reader comments and hides moderated comments', async () => {
    const { deps } = createMemoryBlobDeps();
    const fixedNow = Date.parse('2026-12-30T10:00:00.000Z');
    const postComment = (payload: Record<string, unknown>, ip = '20.0.0.5') =>
      handleShoutoutRoutePost(
        new Request('https://example.com/api/shoutout?kind=comment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
          body: JSON.stringify(payload),
        }),
        { ...deps, nowMs: fixedNow },
      );

    // 1. Valid comment
    const okRes = await postComment({
      item_id: 'news-1',
      item_type: 'news',
      item_title: 'Bài số 1',
      author: 'Lan',
      message: 'Phân tích rất dễ hiểu và súc tích!',
    });
    expect(okRes.status).toBe(201);
    const created = (await okRes.json()) as { id: string; comment: { id: string } };

    // 2. Honeypot trap
    const botRes = await postComment(
      { item_id: 'news-1', item_type: 'news', message: 'spam link', website: 'https://bot.test' },
      '20.0.0.6',
    );
    expect(botRes.status).toBe(200);
    expect(((await botRes.json()) as { id: string }).id).toBe('ignored');

    // 3. Reject > 1 URL
    const urlRes = await postComment(
      {
        item_id: 'news-1',
        item_type: 'news',
        message: 'Check https://a.com and https://b.com now',
      },
      '20.0.0.7',
    );
    expect(urlRes.status).toBe(400);

    // 4. Duplicate within 30 minutes
    const dupRes = await postComment(
      {
        item_id: 'news-1',
        item_type: 'news',
        message: '  phân tích rất dễ hiểu và súc tích!  ',
      },
      '20.0.0.8',
    );
    expect(dupRes.status).toBe(200);
    expect(((await dupRes.json()) as { duplicate: boolean }).duplicate).toBe(true);

    // 5. Rate limit: 3 comments per 15m per IP
    await postComment({ item_id: 'news-1', item_type: 'news', message: 'Comment thứ 2 hợp lệ' });
    await postComment({ item_id: 'news-1', item_type: 'news', message: 'Comment thứ 3 hợp lệ' });
    const rlRes = await postComment({
      item_id: 'news-1',
      item_type: 'news',
      message: 'Comment thứ 4 vượt hạn mức',
    });
    expect(rlRes.status).toBe(429);
    expect(rlRes.headers.get('Retry-After')).toBe('900');

    // 6. admin-sync & moderate require Bearer PUBLISH_TOKEN
    const unauthSync = await handleShoutoutGet(
      new Request('https://example.com/api/shoutout?kind=admin-sync&period=2026-12'),
      { ...deps, nowMs: fixedNow },
    );
    expect(unauthSync.status).toBe(401);

    const authSync = await handleShoutoutGet(
      new Request('https://example.com/api/shoutout?kind=admin-sync&period=2026-12', {
        headers: { Authorization: 'Bearer test-publish-token-123456' },
      }),
      { ...deps, nowMs: fixedNow },
    );
    expect(authSync.status).toBe(200);
    const syncBody = (await authSync.json()) as { comments: Array<{ id: string }> };
    expect(syncBody.comments.length).toBe(3);

    const unauthMod = await handleShoutoutRoutePost(
      new Request('https://example.com/api/shoutout?kind=moderate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ comment_id: created.id, status: 'hidden' }),
      }),
      { ...deps, nowMs: fixedNow },
    );
    expect(unauthMod.status).toBe(401);

    const modRes = await handleShoutoutRoutePost(
      new Request('https://example.com/api/shoutout?kind=moderate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-publish-token-123456',
        },
        body: JSON.stringify({ comment_id: created.id, status: 'hidden' }),
      }),
      { ...deps, nowMs: fixedNow },
    );
    expect(modRes.status).toBe(200);

    // Public GET ?kind=engage must exclude hidden comment
    const pubRes = await handleShoutoutGet(
      new Request('https://example.com/api/shoutout?kind=engage&id=news-1&item_type=news'),
      { ...deps, nowMs: fixedNow },
    );
    expect(pubRes.status).toBe(200);
    const pubBody = (await pubRes.json()) as {
      counts: { comments_count: number };
      comments: Array<{ id: string }>;
    };
    expect(pubBody.counts.comments_count).toBe(2);
    expect(pubBody.comments.some((c) => c.id === created.id)).toBe(false);
  });
});

describe('Stage B: NAS SQLite migration 17 & period analytics aggregations', () => {
  it('aggregates month, quarter, and year stats with Vercel sync payload', () => {
    const db = openDatabase(':memory:');
    const nowMs = Date.parse('2026-12-30T10:00:00.000Z');

    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, created_at)
       VALUES ('src-1', 'OpenAI Blog', 'rss', 'https://openai.com/rss', '2026-10-01T00:00:00.000Z')`,
    ).run();

    db.prepare(
      `INSERT INTO news_clusters (id, headline_vi, summary_vi, category, trust_level, status, region, expires_at, created_at, updated_at)
       VALUES
         ('c-oct', 'Tin tháng 10', 'S', 'AI', 'official', 'published', 'intl', '2027-01-01T00:00:00.000Z', '2026-10-15T08:00:00.000Z', '2026-10-15T08:00:00.000Z'),
         ('c-dec', 'Tin tháng 12', 'S', 'DevTools', 'official', 'published', 'vn', '2027-01-01T00:00:00.000Z', '2026-12-10T08:00:00.000Z', '2026-12-10T08:00:00.000Z')`,
    ).run();

    db.prepare(
      `INSERT INTO news_items (id, source_id, url, canonical_url, title, cluster_id, fetched_at)
       VALUES ('i-1', 'src-1', 'https://openai.com/1', 'https://openai.com/1', 'Post 1', 'c-oct', '2026-10-15T08:00:00.000Z')`,
    ).run();

    db.prepare(
      `INSERT INTO repos (id, full_name, owner, name, github_url, artifact_type, layer, category, first_seen_at, last_seen_at)
       VALUES ('r-1', 'acme/agent', 'acme', 'agent', 'https://github.com/acme/agent', 'agent', 'app', 'AI', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
    ).run();

    db.prepare(
      `INSERT INTO repo_analyses (id, repo_id, mode, engine, relevance_score, tldr, compatibility_tags_json, risk_flags_json, structured_json, markdown_vi, created_at)
       VALUES ('a-1', 'r-1', 'quick', 'strata', 85, 'TLDR', '[]', '[]', '{}', '# ok', '2026-12-05T08:00:00.000Z')`,
    ).run();

    upsertVercelSyncPayload(db, {
      period: '2026-12',
      engagement: {
        period: '2026-12',
        items: {
          'news:c-dec': {
            item_id: 'c-dec',
            item_type: 'news',
            title: 'Tin tháng 12',
            category: 'DevTools',
            views: 42,
            likes: 7,
            shares: 3,
            saves: 5,
            comments_count: 1,
          },
        },
      },
      comments: [
        {
          id: 'cmt-1',
          item_id: 'c-dec',
          item_type: 'news',
          item_title: 'Tin tháng 12',
          author: 'Hùng',
          message: 'Rất hữu ích!',
          source: 'vercel',
          status: 'approved',
          created_at: '2026-12-12T08:00:00.000Z',
        },
      ],
    });

    upsertVercelSyncPayload(db, {
      period: '2026-10',
      engagement: {
        period: '2026-10',
        items: {
          'news:c-oct': {
            item_id: 'c-oct',
            item_type: 'news',
            title: 'Tin tháng 10',
            category: 'AI',
            views: 100,
            likes: 10,
            shares: 4,
            saves: 2,
            comments_count: 0,
          },
        },
      },
    });

    const decSummary = buildPeriodAnalyticsSummary(db, 'month', '2026-12', nowMs);
    expect(decSummary.production.news_published_total).toBe(1);
    expect(decSummary.production.news_published_vn).toBe(1);
    expect(decSummary.production.repos_analyzed).toBe(1);
    expect(decSummary.engagement.total_views).toBe(42);
    expect(decSummary.engagement.total_comments).toBe(1);
    expect(decSummary.series).toHaveLength(31);

    const q4Summary = buildPeriodAnalyticsSummary(db, 'quarter', '2026-Q4', nowMs);
    expect(q4Summary.production.news_published_total).toBe(2);
    expect(q4Summary.engagement.total_views).toBe(142);
    expect(q4Summary.by_source[0]).toMatchObject({ label: 'OpenAI Blog', count: 1 });
    expect(q4Summary.series).toHaveLength(3);

    const ySummary = buildPeriodAnalyticsSummary(db, 'year', '2026', nowMs);
    expect(ySummary.series).toHaveLength(12);
    expect(ySummary.engagement.total_likes).toBe(17);
    expect(ySummary.available_periods.years).toContain('2026');

    const cList = listReaderComments(db, 'approved');
    expect(cList.counts.approved).toBe(1);
    expect(cList.items[0]?.author).toBe('Hùng');

    db.close();
  });
});
