import { describe, expect, it } from 'vitest';
import {
  clusterNewsItems,
  clusterVnNewsItems,
  type ClusterableNewsItem,
  type NewsClusterDraft,
} from '../worker/news/clustering.js';
import { decideClusterStatus } from '../worker/news/publish-gate.js';
import {
  applyHybridImportanceScore,
  STATIC_VN_NEWS_SYSTEM_PROMPT,
  summarizeNewsClusterWithStrata,
} from '../worker/news/summarizer.js';

function makeItem(overrides: Partial<ClusterableNewsItem>): ClusterableNewsItem {
  return {
    id: overrides.id ?? 'it-1',
    source_id: overrides.source_id ?? 'src-rss',
    source_name: overrides.source_name ?? 'Example Feed',
    source_kind: overrides.source_kind ?? 'rss',
    source_weight: overrides.source_weight ?? 1.0,
    external_id: null,
    url: overrides.url ?? 'https://example.com/post-1',
    canonical_url: overrides.canonical_url ?? overrides.url ?? 'https://example.com/post-1',
    title: overrides.title ?? 'OpenAI releases major agent SDK',
    summary_raw: overrides.summary_raw ?? 'Detailed technical announcement covering pricing, benchmarks, and API examples for developers worldwide.',
    author: null,
    media_type: overrides.media_type ?? 'article',
    thumbnail_url: null,
    embed_url: null,
    engagement_score: overrides.engagement_score ?? 0,
    region: overrides.region ?? 'intl',
    published_at: overrides.published_at ?? '2026-12-28T01:00:00Z',
    is_manual: overrides.is_manual ?? false,
  };
}

function makeDraft(overrides: Partial<NewsClusterDraft> & { items: ClusterableNewsItem[] }): NewsClusterDraft {
  return {
    id: overrides.id ?? 'clu-test',
    region: overrides.region ?? 'intl',
    primary_title: overrides.primary_title ?? overrides.items[0]?.title ?? 'Test',
    primary_media_type: overrides.primary_media_type ?? 'article',
    hero_image_url: null,
    video_embed_url: null,
    items: overrides.items,
    vn_matches: [],
    vn_match_count: 0,
    intl_heat_score: overrides.intl_heat_score ?? 60,
    vn_gap_estimate: 0,
    trust_level: overrides.trust_level ?? 'rumor',
    is_ai_slop_media: false,
    has_manual_item: false,
    source_links: [],
  };
}

describe('News scoring & publish-gate improvements', () => {
  it('stops penalizing fresh official RSS blogs without engagement_score in intl_heat_score', () => {
    const now = new Date('2026-12-28T03:00:00Z');
    const drafts = clusterNewsItems(
      [
        makeItem({
          id: 'openai-1',
          source_id: 'src-openai-news',
          source_name: 'OpenAI News',
          source_kind: 'rss',
          source_weight: 1.5,
          engagement_score: 0,
          url: 'https://openai.com/news/agent-sdk',
          title: 'OpenAI launches official Responses Agent SDK',
          published_at: '2026-12-28T01:30:00Z',
        }),
        makeItem({
          id: 'reddit-1',
          source_id: 'src-reddit-localllama',
          source_name: 'Reddit r/LocalLLaMA',
          source_kind: 'reddit',
          source_weight: 1.1,
          engagement_score: 100,
          url: 'https://www.reddit.com/r/LocalLLaMA/comments/abc/chat/',
          title: 'Weekend thoughts about local quantization tricks',
          published_at: '2026-12-27T01:00:00Z',
        }),
      ],
      { now },
    );

    const openai = drafts.find((d) => d.items[0]?.source_id === 'src-openai-news');
    const reddit = drafts.find((d) => d.items[0]?.source_id === 'src-reddit-localllama');
    expect(openai).toBeDefined();
    expect(reddit).toBeDefined();
    expect(openai!.intl_heat_score).toBeGreaterThanOrEqual(80);
    expect(openai!.intl_heat_score).toBeGreaterThan(reddit!.intl_heat_score);
  });

  it('merges duplicate VN headlines across outlets and boosts cluster heat score', () => {
    const now = new Date('2026-12-28T03:00:00Z');
    const drafts = clusterVnNewsItems(
      [
        makeItem({
          id: 'vn-1',
          region: 'vn',
          source_id: 'src-vn-vtv',
          source_name: 'VTV Công nghệ',
          source_kind: 'vn_rss',
          source_weight: 1.1,
          url: 'https://vtv.vn/luat-ai-viet-nam-1',
          title: 'Việt Nam chính thức thông qua Luật Trí tuệ nhân tạo mới',
          published_at: '2026-12-28T02:00:00Z',
        }),
        makeItem({
          id: 'vn-2',
          region: 'vn',
          source_id: 'src-vn-vnexpress',
          source_name: 'VnExpress',
          source_kind: 'vn_rss',
          source_weight: 1.0,
          url: 'https://vnexpress.net/luat-ai-viet-nam-2',
          title: 'Quốc hội Việt Nam thông qua Luật Trí tuệ nhân tạo mới',
          published_at: '2026-12-28T01:00:00Z',
        }),
        makeItem({
          id: 'vn-3',
          region: 'vn',
          source_id: 'src-vn-genk',
          source_name: 'GenK',
          source_kind: 'vn_rss',
          source_weight: 1.0,
          url: 'https://genk.vn/khuyen-mai-op-lung',
          title: 'Giảm giá phụ kiện ốp lưng điện thoại dịp cuối năm',
          published_at: '2026-12-28T01:00:00Z',
        }),
      ],
      { now },
    );

    expect(drafts).toHaveLength(2);
    const aiLaw = drafts[0]!;
    expect(aiLaw.items).toHaveLength(2);
    expect(aiLaw.source_links).toHaveLength(2);
    expect(aiLaw.intl_heat_score).toBeGreaterThan(drafts[1]!.intl_heat_score);
  });

  it('uses LLM importance_score for VN news (filtering PR fluff) and defaults to 65 when omitted', async () => {
    expect(STATIC_VN_NEWS_SYSTEM_PROMPT).toContain('importance_score');

    const vnDraft = makeDraft({
      id: 'clu-vn-pr',
      region: 'vn',
      trust_level: 'multi_source',
      items: [
        makeItem({
          id: 'vn-pr-1',
          region: 'vn',
          source_id: 'src-vn-genk',
          source_kind: 'vn_rss',
          title: 'Khuyến mãi giảm sốc mua điện thoại tặng tai nghe',
          summary_raw: 'Chương trình ưu đãi diễn ra trong 3 ngày cuối tuần.',
        }),
      ],
    });

    const prRes = await summarizeNewsClusterWithStrata(vnDraft, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    summary_vi: 'Cửa hàng tung chương trình khuyến mãi điện thoại kèm quà tặng cuối tuần.',
                    importance_score: 35,
                    safety_ok: true,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });

    expect(prRes.summary.importance_score).toBe(35);
    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: prRes.summary.importance_score,
        trust_level: 'multi_source',
        has_manual_item: false,
        region: 'vn',
      }),
    ).toBe('pending');

    const defaultRes = await summarizeNewsClusterWithStrata(vnDraft, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    summary_vi: 'Tin công nghệ ngắn gọn không trả điểm.',
                    safety_ok: true,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });
    expect(defaultRes.summary.importance_score).toBe(65);
  });

  it('applies hybrid importance adjustments capped at +-12 and clamped to 0..100', () => {
    const officialDraft = makeDraft({
      trust_level: 'official',
      items: [
        makeItem({ source_id: 'src-openai-news', engagement_score: 400 }),
        makeItem({ source_id: 'src-hacker-news', source_kind: 'hn', engagement_score: 400 }),
      ],
    });
    // +8 (official/multi) +5 (engagement>=200) = +13, capped to +12
    expect(applyHybridImportanceScore(70, officialDraft, 'official')).toBe(82);
    expect(applyHybridImportanceScore(95, officialDraft, 'official')).toBe(100);
    expect(applyHybridImportanceScore(0, officialDraft, 'official')).toBe(0);

    const thinRedditDraft = makeDraft({
      trust_level: 'rumor',
      items: [
        makeItem({
          source_id: 'src-reddit-localllama',
          source_kind: 'reddit',
          engagement_score: 12,
          summary_raw: 'Short opinion post.',
        }),
      ],
    });
    expect(applyHybridImportanceScore(68, thinRedditDraft, 'rumor')).toBe(60);

    const multiVnDraft = makeDraft({
      region: 'vn',
      trust_level: 'multi_source',
      items: [
        makeItem({ region: 'vn', source_id: 'src-vn-vtv', source_kind: 'vn_rss' }),
        makeItem({ region: 'vn', source_id: 'src-vn-vnexpress', source_kind: 'vn_rss' }),
      ],
    });
    expect(applyHybridImportanceScore(60, multiVnDraft, 'multi_source')).toBe(68);
  });

  it('enforces tiered single-source Intl publish-gate thresholds', () => {
    // Reddit single source requires >= 70
    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: 68,
        trust_level: 'rumor',
        has_manual_item: false,
        region: 'intl',
        source_weight: 1.1,
        source_kind: 'reddit',
      }),
    ).toBe('pending');
    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: 70,
        trust_level: 'rumor',
        has_manual_item: false,
        region: 'intl',
        source_weight: 1.1,
        source_kind: 'reddit',
      }),
    ).toBe('published');

    // Trusted media (weight >= 1.2) publishes at >= 62
    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: 62,
        trust_level: 'rumor',
        has_manual_item: false,
        region: 'intl',
        source_weight: 1.2,
        source_kind: 'rss',
      }),
    ).toBe('published');
    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: 61,
        trust_level: 'rumor',
        has_manual_item: false,
        region: 'intl',
        source_weight: 1.2,
        source_kind: 'rss',
      }),
    ).toBe('pending');

    // Generic single source (1.0 <= weight < 1.2) requires >= 65
    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: 64,
        trust_level: 'rumor',
        has_manual_item: false,
        region: 'intl',
        source_weight: 1.0,
        source_kind: 'rss',
      }),
    ).toBe('pending');
    expect(
      decideClusterStatus({
        safety_ok: true,
        is_ai_slop_media: false,
        importance_score: 65,
        trust_level: 'rumor',
        has_manual_item: false,
        region: 'intl',
        source_weight: 1.0,
        source_kind: 'rss',
      }),
    ).toBe('published');
  });
});
