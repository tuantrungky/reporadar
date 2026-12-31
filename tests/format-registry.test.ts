import { describe, expect, it } from 'vitest';
import { openDatabase } from '../apps/api/src/db.js';
import { buildSummarizeOptionsFromConfig } from '../apps/api/src/settings.js';
import type { AppConfig } from '../apps/api/src/config.js';
import type { NewsClusterDraft } from '../worker/news/clustering.js';
import { ingestManualNewsLink } from '../worker/news/ingest.js';
import {
  detectNewsRegionFromUrl,
  getPublishDetailCapForContent,
  resolveContentFormat,
} from '../worker/news/profiles.js';
import { buildVnNewsUserPrompt } from '../worker/news/summarizer.js';

function makeDraft(overrides: Partial<NewsClusterDraft> = {}): NewsClusterDraft {
  return {
    id: 'clu-test',
    region: 'intl',
    primary_title: 'Test Article',
    primary_media_type: 'article',
    hero_image_url: null,
    video_embed_url: null,
    items: [
      {
        id: 'ni-1',
        source_id: 'src-1',
        external_id: '1',
        url: 'https://example.com/post',
        canonical_url: 'https://example.com/post',
        title: 'Test Article',
        summary_raw: 'A regular news paragraph describing a product launch in detail.',
        media_type: 'article',
        thumbnail_url: null,
        embed_url: null,
        engagement_score: 50,
        region: 'intl',
        published_at: '2026-12-31T00:00:00Z',
        source_kind: 'rss',
        source_weight: 1,
        is_ai_slop: false,
        is_manual: false,
      },
    ],
    vn_matches: [],
    vn_match_count: 0,
    intl_heat_score: 70,
    vn_gap_estimate: 50,
    trust_level: 'multi_source',
    is_ai_slop_media: false,
    has_manual_item: false,
    source_links: [],
    ...overrides,
  };
}

describe('Lightweight Format Registry & unified rule routing', () => {
  it('routes every news format accurately with fast early exit', () => {
    expect(resolveContentFormat(makeDraft()).key).toBe('tech_news');

    expect(
      resolveContentFormat(
        makeDraft({ primary_media_type: 'social_link', items: [{ ...makeDraft().items[0]!, summary_raw: '' }] }),
      ).key,
    ).toBe('social_wall');

    expect(resolveContentFormat(makeDraft({ primary_media_type: 'video' })).key).toBe('video');

    const interactiveVn = resolveContentFormat(
      makeDraft({
        region: 'vn',
        items: [
          {
            ...makeDraft().items[0]!,
            summary_raw: '> **Bài đặc thù (Đồ họa tương tác / Interactive):** content',
          },
        ],
      }),
    );
    expect(interactiveVn.key).toBe('interactive');
    expect(interactiveVn.promptMode).toBe('vn_casual');
    expect(interactiveVn.publishDetailCap).toBe(12000);

    // Sparse manual SPA stays bookmark_spa
    expect(
      resolveContentFormat(
        makeDraft({
          has_manual_item: true,
          items: [{ ...makeDraft().items[0]!, is_manual: true, summary_raw: 'Cool interactive SPA site' }],
        }),
      ).key,
    ).toBe('bookmark_spa');

    // Long manual article upgrades out of bookmark_spa automatically!
    expect(
      resolveContentFormat(
        makeDraft({
          has_manual_item: true,
          items: [
            {
              ...makeDraft().items[0]!,
              is_manual: true,
              summary_raw: '## Overview\n\n' + 'Long technical article content. '.repeat(25),
            },
          ],
        }),
      ).key,
    ).toBe('tech_news');

    expect(
      resolveContentFormat(
        makeDraft({
          items: [{ ...makeDraft().items[0]!, source_kind: 'reddit', url: 'https://www.reddit.com/r/LocalLLaMA/123' }],
        }),
      ).key,
    ).toBe('reddit');

    expect(
      resolveContentFormat(
        makeDraft({
          items: [{ ...makeDraft().items[0]!, source_name: 'Anthropic Engineering', url: 'https://www.anthropic.com/news' }],
        }),
      ).key,
    ).toBe('tech_blog');

    expect(resolveContentFormat(makeDraft({ region: 'vn' })).key).toBe('vn_article');
  });

  it('detects VN news hosts and resolves publish detail caps from registry', () => {
    expect(detectNewsRegionFromUrl('https://genk.vn/abc-123.chn')).toBe('vn');
    expect(detectNewsRegionFromUrl('https://vnexpress.net/ai-2026.html')).toBe('vn');
    expect(detectNewsRegionFromUrl('https://techcrunch.com/2026/12/ai')).toBe('intl');

    expect(getPublishDetailCapForContent('> **Bài đặc thù (Đồ họa tương tác / Interactive):**')).toBe(12000);
    expect(getPublishDetailCapForContent('Normal article text')).toBe(9000);
  });

  it('propagates editorialRulesMd & enableVision via buildSummarizeOptionsFromConfig and VN prompt', () => {
    const opts = buildSummarizeOptionsFromConfig({
      strataBaseUrl: 'http://strata.local/v1',
      strataModel: 'qwen4',
      strataReadTimeoutMs: 30000,
      strataMaxTokens: 4096,
      strataVisionEnabled: true,
      editorialRulesMd: 'Ưu tiên nêu con số và tên sản phẩm rõ ràng.',
    } as AppConfig);

    expect(opts.enableVision).toBe(true);
    expect(opts.editorialRulesMd).toContain('Ưu tiên nêu con số');

    const vnPrompt = buildVnNewsUserPrompt(makeDraft({ region: 'vn' }), {
      editorialRulesMd: opts.editorialRulesMd,
    });
    expect(vnPrompt).toContain('Ưu tiên nêu con số');
  });

  it('upgrades manual web ingest to extract full Markdown + VN region for rich press articles', async () => {
    const db = openDatabase(':memory:');
    const seenDrafts: NewsClusterDraft[] = [];

    const htmlPayload = `<html><head><title>GenK Interactive Demo</title></head><body><main>
          <div class="knc-content">
            <p class="flai-sapo">Toàn cảnh AI năm 2026 bước ra khỏi khung chat.</p>
            <script>
              (function(){
                var stories = {
                  s1: {
                    tag: '01 &#183; C&#244;ng vi&#7879;c',
                    title: 'OpenClaw b&#249;ng n&#7893;',
                    metrics: ['100.000 sao GitHub', '2 tri&#7879;u l&#432;&#7907;t truy c&#7853;p'],
                    body: '<p>D&#7921; &#225;n m&#227; ngu&#7891;n m&#7903; t&#7921; &#273;&#7897;ng h&#243;a thao t&#225;c m&#225;y t&#237;nh, email v&#224; tr&#236;nh duy&#7879;t cho ng&#432;&#7901;i d&#249;ng cu&#7889;i trong n&#259;m 2026.</p>'
                  }
                };
              })();
            </script>
          </div>
          <div class="kds-hot-daily"><p>NỔI BẬT TRANG CHỦ: iPhone Duo unrelated</p></div>
        </main></body></html>`;

    const mockFetch = (async () =>
      new Response(htmlPayload, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })) as typeof fetch;

    const res = await ingestManualNewsLink(
      db,
      { url: 'https://genk.vn/ai-interactive-demo-2026.chn' },
      {
        fetchOptions: {
          fetchImpl: mockFetch,
          dnsLookup: (async () => ['1.1.1.1']) as never,
        },
        clusterSummarizer: async (draft) => {
          seenDrafts.push(draft);
          return {
            summary: {
              dang: true,
              ly_do: '',
              headline_vi: 'GenK Interactive Demo',
              summary_vi: 'Tóm tắt gọn.',
              detail_vi: draft.items[0]?.summary_raw ?? '',
              diem_chinh: [],
              co_hoi_vi: [],
              takeaway_vi: '',
              category: 'AI',
              trust_level: 'rumor',
              importance_score: 70,
              safety_ok: true,
            },
            usedFallback: false,
          };
        },
      },
    );

    expect(res.status).toBe('published');
    expect(seenDrafts[0]?.region).toBe('vn');
    expect(seenDrafts[0]?.items[0]?.summary_raw).toContain('OpenClaw bùng nổ');
    expect(seenDrafts[0]?.items[0]?.summary_raw).not.toContain('iPhone Duo');
    expect(resolveContentFormat(seenDrafts[0]!).key).toBe('interactive');

    const stored = db
      .prepare('SELECT region, editorial_profile FROM news_clusters WHERE id = ?')
      .get(res.clusterId) as { region: string; editorial_profile: string };
    expect(stored.region).toBe('vn');
    expect(stored.editorial_profile).toBe('vn_casual');

    db.close();
  });
});
