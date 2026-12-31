import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { openDatabase } from '../apps/api/src/db.js';
import { loadConfig } from '../apps/api/src/config.js';
import { createNewsRouter } from '../apps/api/src/news-routes.js';
import { extractArticleFromHtml } from '../worker/news/article-extract.js';
import {
  buildNewsClusterUserPrompt,
  STATIC_NEWS_SYSTEM_PROMPT,
  truncatePreservingStructure,
} from '../worker/news/summarizer.js';
import { trimMarkdownAtBoundary } from '../worker/publish/news.js';
import type { NewsClusterDraft } from '../worker/news/clustering.js';

describe('Chặng A: HTML → Markdown article extractor', () => {
  it('preserves headings, GFM tables, outbound links, code blocks, and linked list items', () => {
    const html = `<!doctype html>
<html>
  <head><meta property="og:image" content="https://example.com/cover.jpg" /></head>
  <body>
    <article class="post-content">
      <p>Intro paragraph explaining the release of a new open-source AI toolkit with enough characters to pass the threshold.</p>
      <h2>Benchmark comparison</h2>
      <table>
        <thead><tr><th>Model</th><th>Score</th><th>Price</th></tr></thead>
        <tbody>
          <tr><td>Alpha</td><td>79.2</td><td>$0.10</td></tr>
          <tr><td>Beta</td><td>74.5</td><td>$0.25</td></tr>
        </tbody>
      </table>
      <h3>Useful links</h3>
      <ul>
        <li>Check out the <a href="https://github.com/example/alpha">Alpha repository</a> on GitHub</li>
        <li>Read the <a href="/docs/guide">official guide</a> for setup details</li>
        <li><a href="javascript:alert(1)">Bad link</a> should be stripped</li>
      </ul>
      <pre><code>npm install alpha-cli</code></pre>
      <blockquote>Quoted remark from the lead engineer announcing the launch today.</blockquote>
    </article>
  </body>
</html>`;

    const extracted = extractArticleFromHtml(html, 'https://example.com/blog/alpha');
    expect(extracted.text).toContain('## Benchmark comparison');
    expect(extracted.text).toContain('| Model | Score | Price |');
    expect(extracted.text).toContain('| --- | --- | --- |');
    expect(extracted.text).toContain('| Alpha | 79.2 | $0.10 |');
    expect(extracted.text).toContain('### Useful links');
    expect(extracted.text).toContain('[Alpha repository](https://github.com/example/alpha)');
    expect(extracted.text).toContain('[official guide](https://example.com/docs/guide)');
    expect(extracted.text).not.toContain('javascript:alert(1)');
    expect(extracted.text).toContain('```\nnpm install alpha-cli\n```');
    expect(extracted.text).toContain('> Quoted remark from the lead engineer');
  });
});

describe('Chặng A: Structure-preserving truncation & prompt', () => {
  it('truncatePreservingStructure retains newlines, tables, and never cuts mid-code-fence', () => {
    const md = [
      '## Section 1',
      'First paragraph with concrete numbers like 120 ms latency and $0.10 cost per million tokens.',
      '| Model | Score |\n| --- | --- |\n| A | 90 |\n| B | 85 |',
      '## Section 2',
      '```bash\necho hello\necho world\n```',
      'Closing paragraph that goes past the budget and should be dropped cleanly at a paragraph break.',
    ].join('\n\n');

    const cut = truncatePreservingStructure(md, 220);
    expect(cut).toContain('## Section 1');
    expect(cut).toContain('| Model | Score |');
    expect(cut).toContain('\n\n');
    expect((cut.match(/```/g) ?? []).length % 2).toBe(0);
    expect(cut).not.toContain('Closing paragraph');
  });

  it('buildNewsClusterUserPrompt preserves Markdown lines and system prompt requests tables/links', () => {
    expect(STATIC_NEWS_SYSTEM_PROMPT).toContain('GFM Markdown tables');
    expect(STATIC_NEWS_SYSTEM_PROMPT).toContain('### Tiêu đề mục');

    const draft: NewsClusterDraft = {
      id: 'clu-test-md',
      region: 'intl',
      primary_title: 'Test Markdown preservation',
      primary_media_type: 'article',
      hero_image_url: null,
      video_embed_url: null,
      items: [
        {
          id: 'item-1',
          source_id: 'openai',
          source_name: 'OpenAI Blog',
          source_kind: 'rss',
          source_weight: 1,
          external_id: '1',
          url: 'https://openai.com/index/test',
          canonical_url: 'https://openai.com/index/test',
          title: 'Test Release',
          summary_raw: '## Details\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nSee [repo](https://github.com/openai/test).',
          author: null,
          media_type: 'article',
          thumbnail_url: null,
          embed_url: null,
          engagement_score: 100,
          region: 'intl',
          published_at: '2026-12-30T00:00:00Z',
          is_manual: false,
        },
      ],
      vn_matches: [],
      vn_match_count: 0,
      intl_heat_score: 75,
      vn_gap_estimate: 50,
      trust_level: 'official',
      is_ai_slop_media: false,
      has_manual_item: false,
      source_links: [],
    };

    const prompt = buildNewsClusterUserPrompt(draft);
    expect(prompt).toContain('## Details\n\n| A | B |');
    expect(prompt).toContain('[repo](https://github.com/openai/test)');
  });
});

describe('Chặng A: publish trimMarkdownAtBoundary', () => {
  it('cuts at paragraph or sentence boundaries instead of mid-word', () => {
    const body = `${'Đoạn văn thứ nhất rất đầy đủ thông tin. '.repeat(25)}\n\n${'Đoạn văn thứ hai cần cắt sạch không đứt giữa chữ. '.repeat(25)}`;
    const trimmed = trimMarkdownAtBoundary(body, 1100);
    expect(trimmed.length).toBeLessThanOrEqual(1100);
    expect(trimmed.endsWith('.') || trimmed.endsWith('…')).toBe(true);
  });
});

describe('Chặng A: /raw-items/promote full editorial prompt & target="weak"', () => {
  it('promotes raw items with is_manual=false, persists key_points/opportunities/tags, and reports weak targets', async () => {
    const db = openDatabase(':memory:');
    const cfg = loadConfig();
    const capturedDrafts: NewsClusterDraft[] = [];

    const app = new Hono();
    app.route(
      '/api/news',
      createNewsRouter(db, cfg, {
        clusterSummarizer: async (draft) => {
          capturedDrafts.push(draft);
          return {
            usedFallback: false,
            summary: {
              dang: true,
              ly_do: '',
              headline_vi: 'Tin thử nghiệm từ kho thô',
              summary_vi: 'Tóm tắt ngắn gọn hai câu.',
              detail_vi:
                '### Chi tiết\n\n| Cột | Giá trị |\n| --- | --- |\n| Độ trễ | 120ms |\n\nXem [nguồn](https://example.com/a).\n\n' +
                'Đoạn phân tích đầy đủ mô tả rõ kiến trúc, ưu nhược điểm, bối cảnh ứng dụng thực tế trong quy trình AI agent, chi phí triển khai và các hạn chế đã được nguồn công bố công khai. '.repeat(4),
              diem_chinh: ['Điểm 1', 'Điểm 2'],
              co_hoi_vi: ['Cơ hội 1'],
              tags: ['ai', 'tooling'],
              takeaway_vi: 'Đáng theo dõi.',
              category: 'AI',
              trust_level: 'official',
              importance_score: 82,
              safety_ok: true,
            },
          };
        },
      }),
    );

    const now = new Date().toISOString();
    const exp = new Date(Date.now() + 7 * 86_400_000).toISOString();
    db.prepare(
      `INSERT INTO news_sources (id, name, kind, url, region, enabled, weight, sort_order, created_at)
       VALUES ('src-test', 'Test Blog', 'rss', 'https://example.com/feed.xml', 'intl', 1, 1.0, 1, ?)`,
    ).run(now);
    db.prepare(
      `INSERT INTO news_items (id, source_id, url, canonical_url, title, summary_raw, media_type, engagement_score, region, fetched_at, is_manual)
       VALUES ('ni-1', 'src-test', 'https://example.com/post-1', 'https://example.com/post-1', 'Raw Post 1', 'Long content', 'article', 50, 'intl', ?, 0)`,
    ).run(now);
    db.prepare(
      `INSERT INTO news_clusters (id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level, importance_score, status, expires_at, created_at, updated_at)
       VALUES ('clu-weak-1', 'intl', 'Bài yếu thiếu điểm chính', 'Tóm tắt cũ', 'Nội dung ngắn không có cấu trúc.', '', 'AI', 'rumor', 50, 'published', ?, ?, ?)`,
    ).run(exp, now, now);

    // 1. Check weakCount before promote
    const targetsRes1 = await app.request('/api/news/bulk-task/targets?region=intl');
    expect(targetsRes1.status).toBe(200);
    const targets1 = (await targetsRes1.json()) as { weakCount: number };
    expect(targets1.weakCount).toBe(1);

    // 2. Promote raw item
    const promoteRes = await app.request('/api/news/raw-items/promote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: ['ni-1'] }),
    });
    expect(promoteRes.status).toBe(200);
    expect(capturedDrafts).toHaveLength(1);
    expect(capturedDrafts[0]?.has_manual_item).toBe(false);
    expect(capturedDrafts[0]?.items[0]?.is_manual).toBe(false);

    const row = db
      .prepare('SELECT key_points_json, opportunities_json, tags_json, detail_vi FROM news_clusters WHERE id != ?')
      .get('clu-weak-1') as {
      key_points_json: string | null;
      opportunities_json: string | null;
      tags_json: string | null;
      detail_vi: string;
    };
    expect(JSON.parse(row.key_points_json ?? '[]')).toEqual(['Điểm 1', 'Điểm 2']);
    expect(JSON.parse(row.opportunities_json ?? '[]')).toEqual(['Cơ hội 1']);
    expect(JSON.parse(row.tags_json ?? '[]')).toEqual(['ai', 'tooling']);
    expect(row.detail_vi).toContain('### Chi tiết');
    expect(row.detail_vi).toContain('| Độ trễ | 120ms |');

    // 3. Promoted article should NOT be flagged as weak, only clu-weak-1 should
    const targetsRes2 = await app.request('/api/news/bulk-task/targets?region=intl');
    const targets2 = (await targetsRes2.json()) as { weakCount: number };
    expect(targets2.weakCount).toBe(1);

    db.close();
  });
});
