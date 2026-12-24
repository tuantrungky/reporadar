import { describe, expect, it } from 'vitest';
import type { NewsClusterDraft } from '../worker/news/clustering.js';
import {
  buildFallbackVnSummary,
  buildVnRawDetailText,
  STATIC_VN_NEWS_SYSTEM_PROMPT,
  summarizeNewsClusterWithStrata,
} from '../worker/news/summarizer.js';

function makeVnDraft(summaryRaw: string, title = 'Samsung ra mắt mẫu tai nghe không dây mới tại Việt Nam'): NewsClusterDraft {
  return {
    id: 'clu-vn-test-1',
    region: 'vn',
    primary_title: title,
    primary_media_type: 'article',
    hero_image_url: null,
    video_embed_url: null,
    items: [
      {
        id: 'item-vn-1',
        source_id: 'src-vn-vnexpress',
        source_name: 'VnExpress Số hóa',
        source_kind: 'vn_rss',
        source_weight: 1,
        external_id: 'vn-1',
        url: 'https://vnexpress.net/demo-1',
        canonical_url: 'https://vnexpress.net/demo-1',
        title,
        summary_raw: summaryRaw,
        author: 'Minh Quân',
        media_type: 'article',
        thumbnail_url: null,
        embed_url: null,
        engagement_score: 0,
        region: 'vn',
        published_at: '2026-12-24T06:00:00Z',
      },
    ],
    vn_matches: [],
    vn_match_count: 0,
    intl_heat_score: 55,
    vn_gap_estimate: 0,
    trust_level: 'multi_source',
    is_ai_slop_media: false,
    has_manual_item: false,
    source_links: [
      {
        title,
        url: 'https://vnexpress.net/demo-1',
        source_id: 'src-vn-vnexpress',
        kind: 'vn_rss',
        source_name: 'VnExpress Số hóa',
        region: 'vn',
        author: 'Minh Quân',
      },
    ],
  };
}

describe('VN casual news mode', () => {
  it('cleans HTML tags from RSS summary_raw without rewriting text', () => {
    const draft = makeVnDraft('<p>Đoạn một về sản phẩm mới.</p>\n\n<p>Đoạn hai với giá bán dự kiến &amp; ngày mở bán.</p>');
    expect(buildVnRawDetailText(draft)).toBe(
      'Đoạn một về sản phẩm mới.\n\nĐoạn hai với giá bán dự kiến & ngày mở bán.',
    );
  });

  it('uses STATIC_VN_NEWS_SYSTEM_PROMPT, keeps RSS headline/detail verbatim, clears takeaway, caps summary at 100 words', async () => {
    const longWords = Array.from({ length: 135 }, (_, i) => `từ${i + 1}`).join(' ');
    let sentSystemPrompt = '';
    const rawBody = 'Samsung vừa giới thiệu tai nghe không dây nhẹ hơn, pin lâu hơn và nhiều màu sắc trẻ trung cho người dùng Việt Nam.';
    const draft = makeVnDraft(rawBody);

    const res = await summarizeNewsClusterWithStrata(draft, {
      baseUrl: 'http://127.0.0.1:9999/v1',
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages: Array<{ role: string; content: string }>;
        };
        sentSystemPrompt = body.messages[0]?.content ?? '';
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    summary_vi: longWords,
                    safety_ok: true,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });

    expect(sentSystemPrompt).toBe(STATIC_VN_NEWS_SYSTEM_PROMPT);
    expect(res.usedFallback).toBe(false);
    expect(res.summary.headline_vi).toBe(draft.primary_title);
    expect(res.summary.detail_vi).toBe(rawBody);
    expect(res.summary.takeaway_vi).toBe('');
    const wordCount = res.summary.summary_vi.trim().split(/\s+/).length;
    expect(wordCount).toBeLessThanOrEqual(100);
    expect(res.summary.importance_score).toBe(65);
  });

  it('keeps detail_vi empty in VN mode when RSS feed only provides a title', async () => {
    const draft = makeVnDraft('');
    const res = await summarizeNewsClusterWithStrata(draft, {
      baseUrl: 'http://127.0.0.1:9999/v1',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    summary_vi: 'Samsung sắp ra mắt mẫu tai nghe không dây mới tại thị trường Việt Nam.',
                    safety_ok: true,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });

    expect(res.usedFallback).toBe(false);
    expect(res.summary.detail_vi).toBe('');
    expect(res.summary.summary_vi).toContain('Samsung');
  });

  it('builds a plain non-technical VN fallback summary', () => {
    const rawBody = 'Tin nhanh: ứng dụng chat phổ biến vừa thêm chủ đề nền sáng tối mới cho người dùng di động.';
    const fallback = buildFallbackVnSummary(makeVnDraft(rawBody));
    expect(fallback.detail_vi).toBe(rawBody);
    expect(fallback.summary_vi).toBe(rawBody);
    expect(fallback.takeaway_vi).toBe('');
    expect(fallback.summary_vi).not.toContain('dự phòng');
    expect(fallback.summary_vi).not.toContain('LLM');
  });
});
