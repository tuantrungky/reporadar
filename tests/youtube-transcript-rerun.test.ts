import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase, runMigrations } from '../apps/api/src/db.js';
import { createNewsRouter } from '../apps/api/src/news-routes.js';
import { enrichClusterDraftFromWeb } from '../worker/news/pipeline.js';
import {
  buildNewsClusterUserPrompt,
  buildVnNewsUserPrompt,
} from '../worker/news/summarizer.js';
import {
  cleanTranscriptText,
  fetchYoutubeTranscript,
  parseCaptionPayload,
  selectBestCaptionTrack,
} from '../worker/news/youtube-transcript.js';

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
    analyzerChain: ['strata'],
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

async function waitForBulkIdle(router: ReturnType<typeof createNewsRouter>, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await router.request('/bulk-task/status');
    const json = (await res.json()) as { running: boolean; succeeded: number; failed: number };
    if (!json.running) return json;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for bulk task to finish');
}

describe('YouTube transcript fetcher', () => {
  it('prioritizes vi manual > vi asr > en manual > en asr > first track', () => {
    const base = { baseUrl: 'https://www.youtube.com/api/timedtext?v=abc' };
    expect(
      selectBestCaptionTrack([
        { ...base, languageCode: 'en', kind: 'asr' },
        { ...base, languageCode: 'en' },
        { ...base, languageCode: 'vi', kind: 'asr' },
        { ...base, languageCode: 'vi' },
      ])?.languageCode,
    ).toBe('vi');

    expect(
      selectBestCaptionTrack([
        { ...base, languageCode: 'en' },
        { ...base, languageCode: 'vi', kind: 'asr' },
      ]),
    ).toMatchObject({ languageCode: 'vi', kind: 'asr' });

    const pickedEnManual = selectBestCaptionTrack([
      { ...base, languageCode: 'fr' },
      { ...base, languageCode: 'en', kind: 'asr' },
      { ...base, languageCode: 'en' },
    ]);
    expect(pickedEnManual?.languageCode).toBe('en');
    expect(pickedEnManual?.kind).toBeUndefined();
  });

  it('cleans noise markers and deduplicates repeated consecutive lines', () => {
    const raw = `[Music]\n>> Xin chào các bạn\nXin chào các bạn\n[Âm nhạc] Hôm nay chúng ta đánh giá mô hình mới.\n[Applause]`;
    expect(cleanTranscriptText(raw, 200)).toBe(
      'Xin chào các bạn Hôm nay chúng ta đánh giá mô hình mới.',
    );
  });

  it('parses json3 and XML timedtext payloads', () => {
    const json3 = JSON.stringify({
      events: [
        { segs: [{ utf8: 'Hello ' }, { utf8: 'world' }] },
        { segs: [{ utf8: 'Benchmark is 2x faster' }] },
      ],
    });
    expect(parseCaptionPayload(json3)).toBe('Hello world\nBenchmark is 2x faster');

    const xml1 = `<transcript><text start="0" dur="2">Xin &amp; chào</text><text start="2" dur="2">mọi người</text></transcript>`;
    expect(parseCaptionPayload(xml1)).toBe('Xin & chào\nmọi người');

    const xml2 = `<timedtext><body><p t="0">Dòng một</p><p t="1000">Dòng hai</p></body></timedtext>`;
    expect(parseCaptionPayload(xml2)).toBe('Dòng một\nDòng hai');
  });

  it('fetches via Tier 1 InnerTube ANDROID API and requests json3 captions', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/youtubei/v1/player')) {
        return new Response(
          JSON.stringify({
            videoDetails: {
              title: 'Đánh giá model AI mới',
              author: 'Vat Vo Studio',
              lengthSeconds: '615',
              shortDescription: 'Link mua hàng và sponsor.',
            },
            captions: {
              playerCaptionsTracklistRenderer: {
                captionTracks: [
                  {
                    baseUrl: 'https://www.youtube.com/api/timedtext?v=abc12345678&lang=vi',
                    languageCode: 'vi',
                    kind: 'asr',
                  },
                ],
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/timedtext') && url.includes('fmt=json3')) {
        return new Response(
          JSON.stringify({
            events: [
              { segs: [{ utf8: 'Hôm nay mình thử nghiệm tốc độ suy luận thực tế trên máy local.' }] },
              { segs: [{ utf8: 'Kết quả đạt khoảng 90 token mỗi giây.' }] },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const res = await fetchYoutubeTranscript('https://www.youtube.com/watch?v=abc12345678', {
      fetchImpl,
      skipDnsCheck: true,
    });

    expect(calls.some((u) => u.includes('/youtubei/v1/player'))).toBe(true);
    expect(calls.some((u) => u.includes('fmt=json3'))).toBe(true);
    expect(res?.source).toBe('innertube');
    expect(res?.languageCode).toBe('vi');
    expect(res?.isAutoGenerated).toBe(true);
    expect(res?.transcript).toContain('90 token mỗi giây');
    expect(res?.summaryText).toContain('[Transcript YouTube (vi, phụ đề tự động) | Thời lượng: 10:15]');
  });

  it('falls back to Tier 2 watch-page HTML (>2MB) and description_only when captions are missing', async () => {
    const htmlWithCaptions = `${'<!--pad-->'.repeat(230_000)}<script>var ytInitialPlayerResponse = ${JSON.stringify({
      videoDetails: {
        title: 'Watch Fallback Video',
        author: 'Tech Channel',
        lengthSeconds: '125',
        shortDescription: 'Fallback description.',
      },
      captions: {
        playerCaptionsTracklistRenderer: {
          captionTracks: [
            {
              baseUrl: 'https://www.youtube.com/api/timedtext?v=def12345678&lang=en',
              languageCode: 'en',
            },
          ],
        },
      },
    })};</script>`;

    const res = await fetchYoutubeTranscript('https://youtu.be/def12345678', {
      skipDnsCheck: true,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/youtubei/v1/player')) {
          return new Response('blocked', { status: 403 });
        }
        if (url.includes('/watch?v=def12345678')) {
          return new Response(htmlWithCaptions, {
            status: 200,
            headers: { 'content-type': 'text/html' },
          });
        }
        return new Response(
          '<transcript><text>Real spoken English content inside watch fallback.</text></transcript>',
          { status: 200, headers: { 'content-type': 'text/xml' } },
        );
      }) as typeof fetch,
    });

    expect(res?.source).toBe('watch_page');
    expect(res?.transcript).toContain('Real spoken English content');

    const noCap = await fetchYoutubeTranscript('https://www.youtube.com/watch?v=nocap123456', {
      skipDnsCheck: true,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/youtubei/v1/player')) {
          return new Response(
            JSON.stringify({
              videoDetails: {
                title: 'No Captions',
                author: 'Creator',
                lengthSeconds: '60',
                shortDescription: 'Mô tả duy nhất của video.',
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('<html></html>', { status: 200 });
      }) as typeof fetch,
    });

    expect(noCap?.source).toBe('description_only');
    expect(noCap?.transcript).toBe('');
    expect(noCap?.summaryText).toContain('Video YouTube không có phụ đề/transcript');
    expect(noCap?.summaryText).toContain('Mô tả duy nhất của video.');
  });

  it('gives larger snippet budget to YouTube transcripts in Intl and VN prompts', () => {
    const longTranscript = `[Transcript YouTube (vi, phụ đề) | Thời lượng: 12:00]:\n${'word '.repeat(1100)}END_MARKER`;
    const intlPrompt = buildNewsClusterUserPrompt({
      id: 'clu-yt-1',
      region: 'intl',
      primary_title: 'Long YT',
      primary_media_type: 'video',
      hero_image_url: null,
      video_embed_url: null,
      items: [
        {
          source_id: 'src-yt',
          source_name: 'YT Channel',
          source_kind: 'youtube',
          source_weight: 1,
          external_id: null,
          url: 'https://www.youtube.com/watch?v=abc12345678',
          canonical_url: 'https://www.youtube.com/watch?v=abc12345678',
          title: 'Long YT',
          summary_raw: longTranscript,
          author: null,
          media_type: 'video',
          thumbnail_url: null,
          embed_url: null,
          engagement_score: 0,
          region: 'intl',
          published_at: null,
        },
      ],
      vn_matches: [],
      vn_match_count: 0,
      intl_heat_score: 60,
      vn_gap_estimate: 50,
      trust_level: 'multi_source',
      is_ai_slop_media: false,
      has_manual_item: false,
      source_links: [],
    });
    expect(intlPrompt).toContain('END_MARKER');

    const vnPrompt = buildVnNewsUserPrompt({
      id: 'clu-vn-yt',
      region: 'vn',
      primary_title: 'Long VN YT',
      primary_media_type: 'video',
      hero_image_url: null,
      video_embed_url: null,
      items: [
        {
          source_id: 'src-yt-vn',
          source_name: 'Vat Vo',
          source_kind: 'youtube',
          source_weight: 1,
          external_id: null,
          url: 'https://www.youtube.com/watch?v=abc12345678',
          canonical_url: 'https://www.youtube.com/watch?v=abc12345678',
          title: 'Long VN YT',
          summary_raw: longTranscript,
          author: null,
          media_type: 'video',
          thumbnail_url: null,
          embed_url: null,
          engagement_score: 0,
          region: 'vn',
          published_at: null,
        },
      ],
      vn_matches: [],
      vn_match_count: 0,
      intl_heat_score: 60,
      vn_gap_estimate: 0,
      trust_level: 'multi_source',
      is_ai_slop_media: false,
      has_manual_item: false,
      source_links: [],
    });
    expect(vnPrompt).toContain('END_MARKER');
  });
});

describe('Pipeline & Bulk Rerun for old YouTube and Reddit clusters', () => {
  it('enriches YouTube draft with transcript and overwrites stale description in SQLite', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, weight, enabled, region, created_at)
       VALUES ('src-yt-1', 'YT Test', 'youtube', 'https://www.youtube.com/feeds/videos.xml?channel_id=UC123', 1, 1, 'intl', ?)`,
    ).run(now);
    db.prepare(
      `INSERT INTO news_items (id, source_id, url, canonical_url, title, summary_raw, media_type, region, fetched_at)
       VALUES ('item-yt-1', 'src-yt-1', 'https://www.youtube.com/watch?v=yt123456789', 'https://www.youtube.com/watch?v=yt123456789', 'Demo video', 'Follow me on Twitter for deals.', 'video', 'intl', ?)`,
    ).run(now);

    const draft = {
      id: 'clu-yt-1',
      region: 'intl' as const,
      primary_title: 'Demo video',
      primary_media_type: 'video' as const,
      hero_image_url: null,
      video_embed_url: null,
      items: [
        {
          id: 'item-yt-1',
          source_id: 'src-yt-1',
          source_name: 'YT Test',
          source_kind: 'youtube' as const,
          source_weight: 1,
          external_id: null,
          url: 'https://www.youtube.com/watch?v=yt123456789',
          canonical_url: 'https://www.youtube.com/watch?v=yt123456789',
          title: 'Demo video',
          summary_raw: 'Follow me on Twitter for deals.',
          author: null,
          media_type: 'video' as const,
          thumbnail_url: null,
          embed_url: null,
          engagement_score: 0,
          region: 'intl' as const,
          published_at: null,
        },
      ],
      vn_matches: [],
      vn_match_count: 0,
      intl_heat_score: 60,
      vn_gap_estimate: 50,
      trust_level: 'multi_source' as const,
      is_ai_slop_media: false,
      has_manual_item: false,
      source_links: [],
    };

    const res = await enrichClusterDraftFromWeb(db, draft, {
      skipDnsCheck: true,
      forceRefreshMedia: true,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/youtubei/v1/player')) {
          return new Response(
            JSON.stringify({
              videoDetails: { title: 'Demo video', author: 'YT Test', lengthSeconds: '120', shortDescription: 'Short' },
              captions: {
                playerCaptionsTracklistRenderer: {
                  captionTracks: [
                    { baseUrl: 'https://www.youtube.com/api/timedtext?v=yt123456789&lang=vi', languageCode: 'vi' },
                  ],
                },
              },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            events: [{ segs: [{ utf8: 'Nội dung transcript chi tiết trong video.' }] }],
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    expect(res.youtubeTranscriptFound).toBe(true);
    expect(draft.items[0]?.summary_raw).toContain('Nội dung transcript chi tiết trong video.');
    expect(draft.video_embed_url).toBe('https://www.youtube-nocookie.com/embed/yt123456789');

    const stored = db.prepare('SELECT summary_raw, embed_url FROM news_items WHERE id = ?').get('item-yt-1') as {
      summary_raw: string;
      embed_url: string;
    };
    expect(stored.summary_raw).toContain('Nội dung transcript chi tiết');
    expect(stored.embed_url).toBe('https://www.youtube-nocookie.com/embed/yt123456789');
  });

  it('reruns old YouTube and Reddit clusters via /bulk-task/start target and saves points + comments', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const now = new Date().toISOString();
    const expires = new Date(Date.now() + 7 * 86_400_000).toISOString();

    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, weight, enabled, region, created_at)
       VALUES
         ('src-yt-2', 'YT 2', 'youtube', 'https://www.youtube.com/feeds/videos.xml?channel_id=UC2', 1, 1, 'intl', ?),
         ('src-rd-2', 'r/LocalLLaMA', 'reddit', 'https://www.reddit.com/r/LocalLLaMA/top/.rss?t=week&limit=15', 1, 1, 'intl', ?)`,
    ).run(now, now);

    db.prepare(
      `INSERT INTO news_clusters (id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level, importance_score, primary_media_type, source_links_json, status, expires_at, created_at, updated_at)
       VALUES
         ('clu-yt-old', 'intl', 'Video cũ', 'Lỗi description trống', '', '', 'Video', 'multi_source', 50, 'video', ?, 'published', ?, ?, ?),
         ('clu-rd-old', 'intl', 'Reddit cũ', 'RSS cũ không có ảnh', '', '', 'AI', 'multi_source', 60, 'article', ?, 'published', ?, ?, ?)`,
    ).run(
      JSON.stringify([{ title: 'Old YT', url: 'https://www.youtube.com/watch?v=oldyt123456', source_id: 'src-yt-2', kind: 'youtube' }]),
      expires,
      now,
      now,
      JSON.stringify([{ title: 'Old RD', url: 'https://www.reddit.com/r/LocalLLaMA/comments/abc123/test/', source_id: 'src-rd-2', kind: 'reddit' }]),
      expires,
      now,
      now,
    );

    db.prepare(
      `INSERT INTO news_items (id, source_id, url, canonical_url, title, summary_raw, media_type, region, cluster_id, fetched_at)
       VALUES
         ('it-yt-old', 'src-yt-2', 'https://www.youtube.com/watch?v=oldyt123456', 'https://www.youtube.com/watch?v=oldyt123456', 'Old YT', 'Empty desc', 'video', 'intl', 'clu-yt-old', ?),
         ('it-rd-old', 'src-rd-2', 'https://www.reddit.com/r/LocalLLaMA/comments/abc123/test/', 'https://www.reddit.com/r/LocalLLaMA/comments/abc123/test/', 'Old RD', 'submitted by /u/a [link] [comments]', 'article', 'intl', 'clu-rd-old', ?)`,
    ).run(now, now);

    let seenYtTranscript = false;
    let seenRedditSelftext = false;

    const router = createNewsRouter(db, makeConfig(), {
      dnsLookup: async () => ['93.184.216.34'],
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/youtubei/v1/player')) {
          return new Response(
            JSON.stringify({
              videoDetails: { title: 'Old YT', author: 'YT 2', lengthSeconds: '90', shortDescription: 'Short' },
              captions: {
                playerCaptionsTracklistRenderer: {
                  captionTracks: [
                    { baseUrl: 'https://www.youtube.com/api/timedtext?v=oldyt123456&lang=vi', languageCode: 'vi' },
                  ],
                },
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes('/api/timedtext')) {
          return new Response(
            JSON.stringify({ events: [{ segs: [{ utf8: 'Transcript mới cho video YouTube cũ' }] }] }),
            { status: 200 },
          );
        }
        if (url.includes('reddit.com/r/LocalLLaMA/comments/abc123')) {
          return new Response(
            JSON.stringify([
              {
                data: {
                  children: [
                    {
                      data: {
                        selftext: 'Nội dung đầy đủ bài Reddit mới cập nhật với benchmark chi tiết.',
                        score: 210,
                        num_comments: 42,
                        preview: { images: [{ source: { url: 'https://i.redd.it/demo-bench.png' } }] },
                      },
                    },
                  ],
                },
              },
              {
                data: {
                  children: [
                    {
                      kind: 't1',
                      data: {
                        id: 'c1',
                        author: 'dev_vn',
                        score: 55,
                        body: 'Kết quả quant này chạy rất ổn trên VRAM 24GB.',
                        permalink: '/r/LocalLLaMA/comments/abc123/test/c1/',
                        created_utc: 1735000000,
                      },
                    },
                  ],
                },
              },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        // Strata discussion endpoint (offline in unit test -> fallback)
        return new Response('unavailable', { status: 503 });
      }) as typeof fetch,
      clusterSummarizer: async (draft) => {
        const raw = draft.items[0]?.summary_raw ?? '';
        if (draft.id === 'clu-yt-old' && raw.includes('Transcript mới cho video YouTube cũ')) {
          seenYtTranscript = true;
        }
        if (draft.id === 'clu-rd-old' && raw.includes('benchmark chi tiết')) {
          seenRedditSelftext = true;
        }
        return {
          usedFallback: false,
          summary: {
            headline_vi: draft.id === 'clu-yt-old' ? 'Video đã tóm tắt từ transcript' : 'Reddit đã cập nhật đầy đủ',
            summary_vi: 'Tóm tắt mới từ nội dung đầy đủ.',
            detail_vi: raw.slice(0, 400),
            diem_chinh: ['Ý chính 1', 'Ý chính 2'],
            co_hoi_vi: ['Cơ hội ứng dụng 1'],
            takeaway_vi: 'Kết luận ngắn gọn.',
            category: draft.id === 'clu-yt-old' ? 'Video' : 'AI',
            trust_level: 'multi_source',
            importance_score: 75,
            safety_ok: true,
          },
        };
      },
    });

    const targetsRes = await router.request('/bulk-task/targets');
    expect(await targetsRes.json()).toMatchObject({ youtubeCount: 1, redditCount: 1 });

    // 1. Run YouTube target
    const startYt = await router.request('/bulk-task/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'resummarize', target: 'youtube' }),
    });
    expect(startYt.status).toBe(202);
    const ytStatus = await waitForBulkIdle(router);
    expect(ytStatus.succeeded).toBe(1);
    expect(seenYtTranscript).toBe(true);

    const ytRow = db.prepare('SELECT headline_vi, key_points_json, opportunities_json, video_embed_url FROM news_clusters WHERE id = ?').get('clu-yt-old') as {
      headline_vi: string;
      key_points_json: string;
      opportunities_json: string;
      video_embed_url: string;
    };
    expect(ytRow.headline_vi).toBe('Video đã tóm tắt từ transcript');
    expect(JSON.parse(ytRow.key_points_json)).toEqual(['Ý chính 1', 'Ý chính 2']);
    expect(JSON.parse(ytRow.opportunities_json)).toEqual(['Cơ hội ứng dụng 1']);
    expect(ytRow.video_embed_url).toBe('https://www.youtube-nocookie.com/embed/oldyt123456');

    // 2. Run Reddit target
    const startRd = await router.request('/bulk-task/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'resummarize', target: 'reddit' }),
    });
    expect(startRd.status).toBe(202);
    const rdStatus = await waitForBulkIdle(router);
    expect(rdStatus.succeeded).toBe(1);
    expect(seenRedditSelftext).toBe(true);

    const rdRow = db.prepare('SELECT headline_vi, hero_image_url, comments_json FROM news_clusters WHERE id = ?').get('clu-rd-old') as {
      headline_vi: string;
      hero_image_url: string;
      comments_json: string;
    };
    expect(rdRow.headline_vi).toBe('Reddit đã cập nhật đầy đủ');
    expect(rdRow.hero_image_url).toBe('https://i.redd.it/demo-bench.png');
    const comments = JSON.parse(rdRow.comments_json) as Array<{ author: string; body: string }>;
    expect(comments).toHaveLength(1);
    expect(comments[0]?.author).toBe('dev_vn');
  });
});
