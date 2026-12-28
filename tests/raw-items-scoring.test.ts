import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase, runMigrations } from '../apps/api/src/db.js';
import { createApiRouter } from '../apps/api/src/routes.js';
import type { RawNewsItemsResponse } from '../apps/web/src/types.js';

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
    goodailistMaxPages: 2,
    goodailistIncludeNewOnly: true,
    goodailistMinRepos: 10,
    checkTagsIfNoRelease: false,
    analyzerChain: ['mock'],
    strataBaseUrl: 'http://127.0.0.1:8889/v1',
    strataModel: 'qwen4-strata',
    strataMaxConcurrency: 1,
    strataMaxTokens: 16384,
    strataConnectTimeoutMs: 3000,
    strataReadTimeoutMs: 120000,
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

describe('GET /api/news/raw-items scoring, reasons, and sort/filter', () => {
  it('annotates heat_score, source_weight, raw_reason and supports sort/filter params', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);

    const now = Date.now();
    const freshIso = new Date(now - 2 * 3_600_000).toISOString();
    const midIso = new Date(now - 10 * 3_600_000).toISOString();
    const oldIso = new Date(now - 120 * 3_600_000).toISOString(); // > 72h

    db.prepare('UPDATE news_sources SET enabled = 0').run();
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, weight, enabled, region, created_at)
       VALUES
         ('src-rss-top', 'OpenAI Blog Test', 'rss', 'https://openai.example/rss', 1.5, 1, 'intl', ?),
         ('src-hn-test', 'HN Test', 'hn', 'https://hn.example/top', 1.3, 1, 'intl', ?),
         ('src-yt-test', 'YouTube Test', 'youtube', 'https://yt.example/feed', 1.0, 1, 'intl', ?),
         ('src-rd-test', 'Reddit Test', 'reddit', 'https://rd.example/top', 1.1, 1, 'intl', ?)`,
    ).run(freshIso, freshIso, freshIso, freshIso);

    const insertItem = db.prepare(
      `INSERT INTO news_items (
        id, source_id, url, canonical_url, title, summary_raw, media_type, region,
        engagement_score, published_at, fetched_at, is_manual
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'intl', ?, ?, ?, 0)`,
    );

    // Fresh high-weight RSS (engagement = 0 -> high heat!)
    insertItem.run(
      'raw-rss-fresh',
      'src-rss-top',
      'https://openai.example/1',
      'https://openai.example/1',
      'Official SDK launch',
      'Full technical release notes.',
      'article',
      0,
      freshIso,
      freshIso,
    );
    // High engagement HN (mid age)
    insertItem.run(
      'raw-hn-hot',
      'src-hn-test',
      'https://hn.example/1',
      'https://hn.example/1',
      'Show HN: Local inference engine',
      'Fast local LLM runner.',
      'article',
      650,
      midIso,
      midIso,
    );
    // AI slop video
    insertItem.run(
      'raw-yt-slop',
      'src-yt-test',
      'https://yt.example/1',
      'https://yt.example/1',
      'Epic AI Short Film #aiart #midjourney',
      'Just a cinematic showcase.',
      'video',
      15,
      midIso,
      midIso,
    );
    // Expired (>72h) non-Reddit RSS item
    insertItem.run(
      'raw-rss-old',
      'src-rss-top',
      'https://openai.example/old',
      'https://openai.example/old',
      'Older release note',
      'Released 5 days ago.',
      'article',
      0,
      oldIso,
      freshIso,
    );
    // 5-day-old Reddit item (still inside 720h Reddit window -> cap_waiting)
    insertItem.run(
      'raw-rd-5d',
      'src-rd-test',
      'https://rd.example/5d',
      'https://rd.example/5d',
      'Weekly LocalLLaMA thread',
      'Discussion on quantization.',
      'article',
      45,
      oldIso,
      freshIso,
    );

    const api = createApiRouter(db, makeConfig());

    // Default sort=newest
    const newestRes = await api.request('/news/raw-items');
    expect(newestRes.status).toBe(200);
    const newest = (await newestRes.json()) as RawNewsItemsResponse;
    expect(newest.items[0]?.id).toBe('raw-rss-fresh');
    expect(newest.items[0]?.source_weight).toBe(1.5);
    expect(typeof newest.items[0]?.heat_score).toBe('number');
    expect(newest.items[0]?.raw_reason).toBe('cap_waiting');
    expect(newest.items[0]?.raw_reason_label).toBe('Chờ suất');

    // sort=heat
    const heatRes = await api.request('/news/raw-items?sort=heat');
    const heat = (await heatRes.json()) as RawNewsItemsResponse;
    for (let i = 1; i < heat.items.length; i += 1) {
      expect((heat.items[i - 1]?.heat_score ?? 0) >= (heat.items[i]?.heat_score ?? 0)).toBe(true);
    }

    // sort=engagement
    const engRes = await api.request('/news/raw-items?sort=engagement');
    const eng = (await engRes.json()) as RawNewsItemsResponse;
    expect(eng.items[0]?.id).toBe('raw-hn-hot');
    expect(eng.items[0]?.engagement_score).toBe(650);

    // reason=ai_slop
    const slopRes = await api.request('/news/raw-items?reason=ai_slop');
    const slop = (await slopRes.json()) as RawNewsItemsResponse;
    expect(slop.items.map((i) => i.id)).toEqual(['raw-yt-slop']);
    expect(slop.items[0]?.raw_reason_label).toBe('Nghi AI slop');

    // reason=expired_window (Reddit 5d must NOT be expired!)
    const expRes = await api.request('/news/raw-items?reason=expired_window');
    const exp = (await expRes.json()) as RawNewsItemsResponse;
    expect(exp.items.map((i) => i.id)).toEqual(['raw-rss-old']);
    expect(exp.items[0]?.raw_reason_label).toBe('Quá hạn');

    // reason=cap_waiting includes Reddit 5d
    const waitRes = await api.request('/news/raw-items?reason=cap_waiting');
    const wait = (await waitRes.json()) as RawNewsItemsResponse;
    expect(wait.items.map((i) => i.id)).toContain('raw-rd-5d');
    expect(wait.items.map((i) => i.id)).not.toContain('raw-rss-old');
    expect(wait.items.map((i) => i.id)).not.toContain('raw-yt-slop');

    // media_type=video
    const videoRes = await api.request('/news/raw-items?media_type=video');
    const video = (await videoRes.json()) as RawNewsItemsResponse;
    expect(video.items.map((i) => i.id)).toEqual(['raw-yt-slop']);

    db.close();
  });
});
