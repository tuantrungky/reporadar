import { describe, expect, it, vi } from 'vitest';
import type { NewsClusterDraft } from '../worker/news/clustering.js';
import { parseFeedXml } from '../worker/news/fetchers/rss.js';
import {
  fetchRedditPostEnrichment,
  fetchSafeImageAsDataUrl,
  stripRedditRssBoilerplate,
} from '../worker/news/reddit-media.js';
import { summarizeNewsClusterWithStrata } from '../worker/news/summarizer.js';

describe('Reddit media/text enrichment & Vision image reading', () => {
  it('strips Reddit RSS boilerplate and extracts direct i.redd.it image links from Atom feed', () => {
    expect(stripRedditRssBoilerplate('submitted by /u/alice [link] [comments]')).toBe('');

    const atom = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <id>t3_img1</id>
          <title>Benchmark chart for Qwen 35B</title>
          <link href="https://www.reddit.com/r/LocalLLaMA/comments/img1/benchmark/" />
          <content type="html">&lt;span&gt;&lt;a href="https://i.redd.it/benchchart123.png"&gt;[link]&lt;/a&gt;&lt;/span&gt; submitted by /u/alice [link] [comments]</content>
        </entry>
      </feed>`;

    const items = parseFeedXml(atom, {
      id: 'src-reddit-localllama',
      kind: 'reddit',
      region: 'intl',
      url: 'https://www.reddit.com/r/LocalLLaMA/top/.rss?t=day',
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.thumbnail_url).toBe('https://i.redd.it/benchchart123.png');
    expect(items[0]?.summary_raw).not.toContain('submitted by /u/alice');
  });

  it('fetches high-res image, video embed, selftext, and top 3 comments from Reddit JSON', async () => {
    const fakePayload = [
      {
        data: {
          children: [
            {
              data: {
                subreddit_name_prefixed: 'r/LocalLLaMA',
                link_flair_text: 'Benchmark',
                score: 420,
                num_comments: 35,
                selftext: 'Tested on RTX 4090 with Q3_K_XL quantization.',
                url_overridden_by_dest: 'https://i.redd.it/fullchart.png',
                is_video: false,
              },
            },
          ],
        },
      },
      {
        data: {
          children: [
            { kind: 't1', data: { author: 'AutoModerator', body: 'Rules', score: 999 } },
            { kind: 't1', data: { author: 'alice', body: 'Matches my 4090 numbers!', score: 85 } },
            { kind: 't1', data: { author: 'bob', body: 'Try q8_0 KV cache too.', score: 42 } },
          ],
        },
      },
    ];
    const fakeFetch: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify(fakePayload), { status: 200 }),
    ) as unknown as typeof fetch;

    const enriched = await fetchRedditPostEnrichment(
      'https://www.reddit.com/r/LocalLLaMA/comments/img1/benchmark/',
      { fetchImpl: fakeFetch, skipDnsCheck: true },
    );
    expect(enriched).not.toBeNull();
    expect(enriched?.imageUrl).toBe('https://i.redd.it/fullchart.png');
    expect(enriched?.score).toBe(420);
    expect(enriched?.flair).toBe('Benchmark');
    expect(enriched?.summaryText).toContain('Tested on RTX 4090');
    expect(enriched?.summaryText).toContain('Matches my 4090 numbers!');
    expect(enriched?.summaryText).not.toContain('AutoModerator');
  });

  it('converts valid image URLs to data URL and rejects non-image MIME types', async () => {
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const okFetch: typeof fetch = vi.fn(async () =>
      new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } }),
    ) as unknown as typeof fetch;
    const dataUrl = await fetchSafeImageAsDataUrl('https://i.redd.it/test.png', {
      fetchImpl: okFetch,
      skipDnsCheck: true,
    });
    expect(dataUrl).toMatch(/^data:image\/png;base64,/);

    const htmlFetch: typeof fetch = vi.fn(async () =>
      new Response('<html>nope</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    ) as unknown as typeof fetch;
    const rejected = await fetchSafeImageAsDataUrl('https://i.redd.it/nope.png', {
      fetchImpl: htmlFetch,
      skipDnsCheck: true,
    });
    expect(rejected).toBeNull();
  });

  it('attaches image_url for Vision and gracefully falls back to text-only on HTTP 400', async () => {
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const chatBodies: Array<Record<string, unknown>> = [];
    const fakeFetch: typeof fetch = vi.fn(async (url, init) => {
      const s = String(url);
      if (s.includes('i.redd.it')) {
        return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      chatBodies.push(parsed);
      const userMsg = (parsed.messages as Array<{ content: unknown }>)[1]?.content;
      if (Array.isArray(userMsg)) {
        // Simulate a text-only LLM rejecting image_url
        return new Response('vision not supported', { status: 400 });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  dang: true,
                  headline_vi: 'Biểu đồ benchmark Qwen 35B trên RTX 4090',
                  summary_vi: 'Người dùng Reddit chia sẻ số liệu tốc độ sinh chữ thực tế.',
                  detail_vi: 'Bài đăng trình bày số liệu từ RTX 4090 với bản lượng tử Q3_K_XL.',
                  diem_chinh: ['Tốc độ ổn định trên 24GB VRAM'],
                  co_hoi_vi: ['Dùng làm benchmark tham chiếu cho máy local'],
                  takeaway_vi: 'Nên kiểm tra bản Q3_K_XL trước khi nâng phần cứng.',
                  category: 'Model',
                  trust_level: 'rumor',
                  importance_score: 68,
                  safety_ok: true,
                }),
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const draft: NewsClusterDraft = {
      id: 'clu-rd-vis',
      region: 'intl',
      primary_title: 'Benchmark chart for Qwen 35B',
      primary_media_type: 'article',
      hero_image_url: 'https://i.redd.it/chart.png',
      video_embed_url: null,
      items: [
        {
          id: 'ni-1',
          source_id: 'src-reddit-localllama',
          source_name: 'Reddit r/LocalLLaMA',
          source_kind: 'reddit',
          source_weight: 1.1,
          external_id: 'img1',
          url: 'https://www.reddit.com/r/LocalLLaMA/comments/img1/benchmark/',
          canonical_url: 'https://www.reddit.com/r/LocalLLaMA/comments/img1/benchmark/',
          title: 'Benchmark chart for Qwen 35B',
          summary_raw: 'Tested on RTX 4090 with Q3_K_XL.',
          media_type: 'article',
          thumbnail_url: 'https://i.redd.it/chart.png',
          embed_url: null,
          engagement_score: 0,
          region: 'intl',
          published_at: '2026-12-25T02:00:00Z',
        },
      ],
      vn_matches: [],
      vn_match_count: 0,
      intl_heat_score: 68,
      vn_gap_estimate: 68,
      trust_level: 'rumor',
      is_ai_slop_media: false,
      has_manual_item: false,
      source_links: [],
    };

    const res = await summarizeNewsClusterWithStrata(draft, {
      fetchImpl: fakeFetch,
      skipDnsCheck: true,
      enableVision: true,
    });

    expect(res.usedFallback).toBe(false);
    expect(res.summary.headline_vi).toContain('Qwen 35B');
    // First call sent multimodal array with image_url; second retried text-only!
    expect(chatBodies).toHaveLength(2);
    expect(Array.isArray((chatBodies[0]?.messages as Array<{ content: unknown }>)[1]?.content)).toBe(true);
    expect(typeof (chatBodies[1]?.messages as Array<{ content: unknown }>)[1]?.content).toBe('string');
  });
});
