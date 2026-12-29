import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../apps/api/src/db.js';
import { extractArticleFromHtml } from '../worker/news/article-extract.js';
import type { NewsClusterDraft } from '../worker/news/clustering.js';
import { parseFeedXml } from '../worker/news/fetchers/rss.js';
import { enrichClusterDraftFromWeb } from '../worker/news/pipeline.js';
import {
  buildNewsClusterUserPrompt,
  STATIC_NEWS_SYSTEM_PROMPT,
} from '../worker/news/summarizer.js';

describe('RSS & article enrichment (no 600-char / 500-char truncation)', () => {
  it('prefers content:encoded over description, keeps paragraph breaks, and avoids 600-char cutoff', () => {
    const longPara = 'Đây là đoạn nội dung rất chi tiết về công nghệ mới với nhiều số liệu và bối cảnh thực tế. '.repeat(12);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
        <channel>
          <title>VN Tech</title>
          <item>
            <title>Bài viết dài từ RSS Việt Nam</title>
            <link>https://example.vn/bai-viet-dai</link>
            <description><![CDATA[<p>Tóm tắt ngắn chỉ 1 câu.</p>]]></description>
            <content:encoded><![CDATA[
              <p><img data-src="//cdn.example.vn/cover.jpg" alt="cover" /></p>
              <p>${longPara}</p>
              <p>Đoạn kết luận với thông tin giá bán và ngày ra mắt chính thức.</p>
            ]]></content:encoded>
          </item>
        </channel>
      </rss>`;

    const items = parseFeedXml(xml, {
      id: 'src-vn-demo',
      kind: 'vn_rss',
      region: 'vn',
      url: 'https://example.vn/rss',
    });

    expect(items).toHaveLength(1);
    expect(items[0]?.thumbnail_url).toBe('https://cdn.example.vn/cover.jpg');
    expect(items[0]?.summary_raw.length).toBeGreaterThan(700);
    expect(items[0]?.summary_raw).toContain('\n\n');
    expect(items[0]?.summary_raw).toContain('Đoạn kết luận với thông tin giá bán');
  });

  it('extracts og:image and clean article paragraphs while ignoring nav/header/footer', () => {
    const html = `<!doctype html>
      <html>
        <head>
          <meta property="og:image" content="/images/hero-photo.webp" />
        </head>
        <body>
          <header><p>Menu điều hướng trang chủ sản phẩm liên hệ không phải bài viết</p></header>
          <article>
            <h2>Điểm nhấn mới</h2>
            <p>Đoạn mở đầu bài viết rất rõ ràng và đầy đủ thông tin về sản phẩm vừa ra mắt hôm nay.</p>
            <p>Theo thông báo chính thức, phiên bản mới giảm chi phí 40% và hỗ trợ thêm tiếng Việt hoàn chỉnh.</p>
          </article>
          <footer><p>Bản quyền thuộc về công ty XYZ, vui lòng đọc thêm chính sách cookie.</p></footer>
        </body>
      </html>`;

    const extracted = extractArticleFromHtml(html, 'https://tech.example.com/posts/new-launch');
    expect(extracted.imageUrl).toBe('https://tech.example.com/images/hero-photo.webp');
    expect(extracted.text).toContain('Điểm nhấn mới');
    expect(extracted.text).toContain('giảm chi phí 40%');
    expect(extracted.text).not.toContain('Menu điều hướng');
    expect(extracted.text).not.toContain('chính sách cookie');
  });

  it('passes source_name, author, and long article content (>500 chars) to Strata intl prompt', () => {
    const longArticle = 'OpenAI announced a major update with benchmark numbers, pricing details, and rollout schedule. '.repeat(22);
    const draft: NewsClusterDraft = {
      id: 'clu-intl-1',
      region: 'intl',
      primary_title: 'OpenAI launches readable new update',
      primary_media_type: 'article',
      hero_image_url: null,
      video_embed_url: null,
      items: [
        {
          id: 'ni-1',
          source_id: 'src-openai-blog',
          source_name: 'OpenAI Blog',
          source_kind: 'rss',
          source_weight: 2,
          external_id: 'oa-1',
          url: 'https://openai.com/index/demo',
          canonical_url: 'https://openai.com/index/demo',
          title: 'OpenAI launches readable new update',
          summary_raw: longArticle,
          author: 'Sam Team',
          media_type: 'article',
          thumbnail_url: null,
          embed_url: null,
          engagement_score: 90,
          region: 'intl',
          published_at: '2026-12-24T05:00:00Z',
        },
      ],
      vn_matches: [],
      vn_match_count: 0,
      intl_heat_score: 88,
      vn_gap_estimate: 65,
      trust_level: 'official',
      is_ai_slop_media: false,
      has_manual_item: false,
      source_links: [],
    };

    const prompt = buildNewsClusterUserPrompt(draft);
    expect(prompt).toContain('source_name: OpenAI Blog');
    expect(prompt).toContain('author: Sam Team');
    expect(prompt).toContain('article_content:');
    expect(prompt.length).toBeGreaterThan(1800);
    expect(STATIC_NEWS_SYSTEM_PROMPT).toContain('source_name');
    expect(STATIC_NEWS_SYSTEM_PROMPT).toContain('0 to 100 (NOT 0-10)');
    expect(STATIC_NEWS_SYSTEM_PROMPT).toContain('ALWAYS write in Vietnamese');
  });

  it('enrichClusterDraftFromWeb saves fetched cover image and richer text into SQLite', async () => {
    const db = openDatabase(':memory:');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, sort_order, max_items_per_run, enabled, region, created_at)
       VALUES ('src-vn-demo', 'Demo VN', 'vn_rss', 'https://demo.vn/rss', NULL, 1, 10, 5, 1, 'vn', ?)`,
    ).run(now);
    db.prepare(
      `INSERT INTO news_items (id, source_id, external_id, url, canonical_url, title, summary_raw, author, media_type, thumbnail_url, embed_url, engagement_score, region, published_at, fetched_at, cluster_id, is_manual)
       VALUES ('ni-vn-1', 'src-vn-demo', '1', 'https://demo.vn/post-1', 'https://demo.vn/post-1', 'Tin ngắn VN', 'Một câu teaser.', NULL, 'article', NULL, NULL, 0, 'vn', ?, ?, NULL, 0)`,
    ).run(now, now);

    const draft: NewsClusterDraft = {
      id: 'clu-vn-enrich',
      region: 'vn',
      primary_title: 'Tin ngắn VN',
      primary_media_type: 'article',
      hero_image_url: null,
      video_embed_url: null,
      items: [
        {
          id: 'ni-vn-1',
          source_id: 'src-vn-demo',
          source_name: 'Demo VN',
          source_kind: 'vn_rss',
          source_weight: 1,
          external_id: '1',
          url: 'https://demo.vn/post-1',
          canonical_url: 'https://demo.vn/post-1',
          title: 'Tin ngắn VN',
          summary_raw: 'Một câu teaser.',
          author: null,
          media_type: 'article',
          thumbnail_url: null,
          embed_url: null,
          engagement_score: 0,
          region: 'vn',
          published_at: now,
        },
      ],
      vn_matches: [],
      vn_match_count: 0,
      intl_heat_score: 55,
      vn_gap_estimate: 0,
      trust_level: 'multi_source',
      is_ai_slop_media: false,
      has_manual_item: false,
      source_links: [],
    };

    const res = await enrichClusterDraftFromWeb(db, draft, {
      dnsLookup: async () => ['93.184.216.34'],
      fetchImpl: async () =>
        new Response(
          `<html><head><meta property="og:image" content="https://demo.vn/cover.jpg" /></head>
           <body><article>
             <p>Đoạn nội dung đầy đủ thứ nhất được trích trực tiếp từ bài viết gốc trên web để người đọc xem trọn vẹn.</p>
             <p>Đoạn nội dung đầy đủ thứ hai cung cấp chi tiết thời gian, giá bán và trải nghiệm thực tế tại Việt Nam.</p>
           </article></body></html>`,
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
        ),
    });

    expect(res.enrichedTextCount).toBe(1);
    expect(res.foundHeroImage).toBe(true);
    expect(draft.hero_image_url).toBe('https://demo.vn/cover.jpg');
    expect(draft.items[0]?.summary_raw).toContain('trích trực tiếp từ bài viết gốc');

    const row = db
      .prepare('SELECT summary_raw, thumbnail_url FROM news_items WHERE id = ?')
      .get('ni-vn-1') as { summary_raw: string; thumbnail_url: string | null };
    expect(row.thumbnail_url).toBe('https://demo.vn/cover.jpg');
    expect(row.summary_raw).toContain('Đoạn nội dung đầy đủ thứ hai');
    db.close();
  });

  it('ignores sidebar promo <article> cards and extracts full .post-content body (9to5Mac layout)', () => {
    const html = `<!doctype html>
      <html>
        <head>
          <meta property="og:image" content="https://9to5mac.example/hero.jpg" />
        </head>
        <body>
          <aside>
            <article class="article feature sidebar flex is-clickable-card">
              <h3>Upgrade to Apple Watch Series 12</h3>
              <p>Sidebar promo text should never be picked as the main article body.</p>
            </article>
          </aside>
          <article class="article feature sidebar flex is-clickable-card">
            <h3>Related post card outside aside</h3>
            <p>Short teaser card appearing before main content.</p>
          </article>
          <main>
            <div class="container med post-content">
              <p>Whether you just got your first Mac or upgraded to a brand-new machine, here are the first five apps I install right away.</p>
              <h2>Timery</h2>
              <p>Timery helps me track every single second I spend working across different projects with clean reports and shortcuts.</p>
              <h2>TextExpander</h2>
              <p>TextExpander saves hours every week by expanding short snippets into full responses, links, and formatted templates.</p>
              <h2>AirBuddy</h2>
              <p>AirBuddy brings the seamless iOS AirPods pairing popover directly to macOS with quick battery alerts.</p>
              <h2>Keyboard Maestro</h2>
              <p>Keyboard Maestro automates repetitive window management, app launches, and clipboard macros on the Mac.</p>
              <h2>Ulysses</h2>
              <p>Ulysses is a calm Markdown writing environment that syncs seamlessly across Mac, iPad, and iPhone.</p>
            </div>
          </main>
        </body>
      </html>`;

    const extracted = extractArticleFromHtml(
      html,
      'https://9to5mac.example/2026/12/28/five-mac-apps/',
    );
    expect(extracted.imageUrl).toBe('https://9to5mac.example/hero.jpg');
    expect(extracted.text).not.toContain('Upgrade to Apple Watch Series 12');
    expect(extracted.text).not.toContain('Related post card outside aside');
    expect(extracted.text).toContain('Timery');
    expect(extracted.text).toContain('TextExpander');
    expect(extracted.text).toContain('AirBuddy');
    expect(extracted.text).toContain('Keyboard Maestro');
    expect(extracted.text).toContain('Ulysses');
    expect(extracted.chars).toBeGreaterThan(500);
  });

  it('re-fetches full article body when forceRefreshMedia is true even if summary_raw already >= 700 chars', async () => {
    const db = openDatabase(':memory:');
    const now = new Date().toISOString();
    const mediumSeed = 'Old partial RSS excerpt that already exceeded 700 characters. '.repeat(13);
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, sort_order, max_items_per_run, enabled, region, created_at)
       VALUES ('src-9to5', '9to5Mac', 'rss', 'https://9to5mac.example/feed', NULL, 1, 10, 5, 1, 'intl', ?)`,
    ).run(now);
    db.prepare(
      `INSERT INTO news_items (id, source_id, external_id, url, canonical_url, title, summary_raw, author, media_type, thumbnail_url, embed_url, engagement_score, region, published_at, fetched_at, cluster_id, is_manual)
       VALUES ('ni-9to5-1', 'src-9to5', '1', 'https://9to5mac.example/five-apps', 'https://9to5mac.example/five-apps', 'Five Mac apps', ?, 'Marcus Mendes', 'article', 'https://9to5mac.example/hero.jpg', NULL, 0, 'intl', ?, ?, NULL, 0)`,
    ).run(mediumSeed, now, now);

    const draft: NewsClusterDraft = {
      id: 'clu-9to5',
      region: 'intl',
      primary_title: 'Five Mac apps',
      primary_media_type: 'article',
      hero_image_url: 'https://9to5mac.example/hero.jpg',
      video_embed_url: null,
      items: [
        {
          id: 'ni-9to5-1',
          source_id: 'src-9to5',
          source_name: '9to5Mac',
          source_kind: 'rss',
          source_weight: 1,
          external_id: '1',
          url: 'https://9to5mac.example/five-apps',
          canonical_url: 'https://9to5mac.example/five-apps',
          title: 'Five Mac apps',
          summary_raw: mediumSeed,
          author: 'Marcus Mendes',
          media_type: 'article',
          thumbnail_url: 'https://9to5mac.example/hero.jpg',
          embed_url: null,
          engagement_score: 0,
          region: 'intl',
          published_at: now,
        },
      ],
      vn_matches: [],
      vn_match_count: 0,
      intl_heat_score: 70,
      vn_gap_estimate: 0,
      trust_level: 'official',
      is_ai_slop_media: false,
      has_manual_item: false,
      source_links: [],
    };

    const fullParagraph =
      'Here is a detailed review covering Timery, TextExpander, AirBuddy, Keyboard Maestro, and Ulysses on macOS with practical shortcuts. ';
    const res = await enrichClusterDraftFromWeb(db, draft, {
      forceRefreshMedia: true,
      dnsLookup: async () => ['93.184.216.34'],
      fetchImpl: async () =>
        new Response(
          `<html><body><div class="post-content"><p>${fullParagraph.repeat(18)}</p></div></body></html>`,
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
        ),
    });

    expect(res.enrichedTextCount).toBe(1);
    expect(draft.items[0]?.summary_raw).toContain('Keyboard Maestro');
    expect(draft.items[0]?.summary_raw.length).toBeGreaterThan(1500);
    db.close();
  });

  it('migrates legacy 404 VTV & Dân trí RSS URLs and extracts VN/forum body selectors cleanly', () => {
    const db = openDatabase(':memory:');
    const now = new Date().toISOString();
    db.prepare('DELETE FROM schema_migrations WHERE version = 14').run();
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, channel_id, weight, sort_order, max_items_per_run, enabled, region, last_error, created_at)
       VALUES
         ('src-vn-vtv-congnghe', 'VTV Công nghệ', 'vn_rss', 'https://vtv.vn/cong-nghe.rss', NULL, 1, 1, 5, 1, 'vn', 'HTTP 404', ?),
         ('src-vn-dantri-sms', 'Dân trí Sức mạnh số', 'vn_rss', 'https://dantri.com.vn/rss/suc-manh-so.rss', NULL, 1, 2, 5, 1, 'vn', 'HTTP 404', ?)`,
    ).run(now, now);

    runMigrations(db);

    const rows = db
      .prepare('SELECT id, url, last_error FROM news_sources ORDER BY id ASC')
      .all() as Array<{ id: string; url: string; last_error: string | null }>;
    expect(rows).toEqual([
      { id: 'src-vn-dantri-sms', url: 'https://dantri.com.vn/rss/cong-nghe.rss', last_error: null },
      { id: 'src-vn-vtv-congnghe', url: 'https://vtv.vn/rss/cong-nghe.rss', last_error: null },
    ]);
    db.close();

    for (const cls of ['knc-content', 'detail-content', 'xfBody']) {
      const html = `<html><body>
        <article class="sidebar-card"><p>Promo card noise that must be ignored completely.</p></article>
        <div class="${cls}">
          <p>Đây là đoạn nội dung bài viết chính thức rất đầy đủ từ nguồn Việt Nam để AI tóm tắt chính xác.</p>
          <p>Đoạn thứ hai bổ sung số liệu thử nghiệm, bối cảnh thị trường và thời gian áp dụng cụ thể.</p>
        </div>
      </body></html>`;
      const extracted = extractArticleFromHtml(html, 'https://example.vn/post');
      expect(extracted.text).toContain('nội dung bài viết chính thức');
      expect(extracted.text).not.toContain('Promo card noise');
    }
  });
});
