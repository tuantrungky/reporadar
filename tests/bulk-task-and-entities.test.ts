import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../apps/api/src/config.js';
import { openDatabase } from '../apps/api/src/db.js';
import { createNewsRouter } from '../apps/api/src/news-routes.js';
import { extractArticleFromHtml } from '../worker/news/article-extract.js';
import { decodeXmlEntities } from '../worker/news/fetchers/rss.js';

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    webBindIp: '127.0.0.1',
    webPort: 8088,
    authMode: 'none',
    authUser: 'admin',
    authPass: '',
    tz: 'Asia/Ho_Chi_Minh',
    syncCron: '30 5 * * *; 1 12 * * *; 1 15 * * *',
    maxAnalysesPerRun: 10,
    idleBackfillCount: 5,
    databasePath: ':memory:',
    githubToken: '',
    goodailistMaxPages: 2,
    goodailistIncludeNewOnly: true,
    goodailistMinRepos: 10,
    checkTagsIfNoRelease: false,
    analyzerChain: ['mock'],
    strataBaseUrl: 'http://127.0.0.1:8889/v1',
    strataModel: 'test-local-model',
    strataMaxConcurrency: 1,
    strataMaxTokens: 16384,
    strataConnectTimeoutMs: 3000,
    strataReadTimeoutMs: 240000,
    bridgeMode: 'mock',
    agentBridgeUrl: 'http://127.0.0.1:8991',
    agentBridgeToken: '',
    enableHermesNotify: false,
    webhookUrl: '',
    vercelPublishUrl: '',
    vercelPublishToken: '',
    vercelAutoPublish: false,
    ...overrides,
  };
}

describe('Vietnamese HTML entity decoding & related-link stripping', () => {
  it('decodes Vietnamese named HTML entities including double-encoded feeds', () => {
    const garbled =
      'Ngay cả khi chỉ sử dụng m&aacute;y t&iacute;nh v&agrave; smartphone, b&agrave;n l&agrave;m việc vẫn c&oacute; thể trở n&ecirc;n bừa bộn bởi d&acirc;y c&aacute;p &amp;aacute;nh theo d&otilde;i c&ocirc;ng suất.';
    expect(decodeXmlEntities(garbled)).toBe(
      'Ngay cả khi chỉ sử dụng máy tính và smartphone, bàn làm việc vẫn có thể trở nên bừa bộn bởi dây cáp ánh theo dõi công suất.',
    );
    expect(decodeXmlEntities('AI &ndash; b&agrave;i h&oacute;t &ldquo;mới&rdquo;&hellip;')).toBe(
      'AI – bài hót “mới”…',
    );
  });

  it('drops pure hyperlink related-article bullets inside article HTML', () => {
    const html = `<html><body><article>
      <ul>
        <li><a href="/other">Trên tay Anker MagGo Power Bank 2 Pro: pin dự phòng MagSafe 10.000 mAh</a></li>
        <li><strong>Điểm nổi bật:</strong> Sản phẩm hỗ trợ sạc nhanh 100W và màn hình hiển thị công suất trực tiếp.</li>
      </ul>
      <p>Nội dung bài viết chính cung cấp đầy đủ thông tin thực tế về thiết kế và giá bán tại Việt Nam.</p>
    </article></body></html>`;

    const extracted = extractArticleFromHtml(html, 'https://example.vn/post');
    expect(extracted.text).not.toContain('Anker MagGo');
    expect(extracted.text).toContain('sạc nhanh 100W');
    expect(extracted.text).toContain('giá bán tại Việt Nam');
  });
});

describe('Server-side bulk news task queue (>50 items)', () => {
  it('queues >50 clusters sequentially on server, decodes entities on GET, and supports stop', async () => {
    const db = openDatabase(':memory:');
    const now = new Date().toISOString();
    const exp = new Date(Date.now() + 7 * 86_400_000).toISOString();

    const insertCluster = db.prepare(`
      INSERT INTO news_clusters (
        id, region, headline_vi, summary_vi, detail_vi, takeaway_vi, category, trust_level,
        importance_score, vn_gap_estimate, safety_ok, is_ai_slop_media,
        primary_media_type, hero_image_url, video_embed_url, source_links_json,
        status, expires_at, created_at, updated_at
      ) VALUES (?, 'intl', ?, 'T&oacute;m tắt cũ', 'Nội dung m&aacute;y t&iacute;nh', '', 'AI', 'multi_source', 70, 50, 1, 0, 'article', NULL, NULL, '[]', 'published', ?, ?, ?)
    `);

    const ids: string[] = [];
    for (let i = 1; i <= 55; i += 1) {
      const id = `clu-bulk-${i}`;
      ids.push(id);
      insertCluster.run(id, `Bài test số ${i}`, exp, now, now);
    }

    let inFlight = 0;
    let maxConcurrency = 0;
    let processed = 0;

    const router = createNewsRouter(db, makeTestConfig(), {
      clusterSummarizer: async (draft) => {
        inFlight += 1;
        maxConcurrency = Math.max(maxConcurrency, inFlight);
        await new Promise((r) => setTimeout(r, 8));
        processed += 1;
        inFlight -= 1;
        return {
          summary: {
            headline_vi: draft.primary_title,
            summary_vi: `Đã làm mới ${draft.id}`,
            detail_vi: `Nội dung mới cho ${draft.id}`,
            takeaway_vi: 'Điểm chính.',
            category: 'AI',
            trust_level: 'multi_source',
            importance_score: 75,
            safety_ok: true,
          },
          usedFallback: false,
        };
      },
    });

    // Verify GET /clusters decodes old HTML entities on the fly
    const listRes = await router.request('/clusters?region=intl');
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      items: Array<{ summary_vi: string; detail_vi: string }>;
    };
    expect(listJson.items[0]?.summary_vi).toBe('Tóm tắt cũ');
    expect(listJson.items[0]?.detail_vi).toBe('Nội dung máy tính');

    // Start 55-item background bulk resummarize
    const startRes = await router.request('/bulk-task/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'resummarize', ids }),
    });
    expect(startRes.status).toBe(202);

    // Second start while running returns 409
    const dupRes = await router.request('/bulk-task/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'resummarize', ids: ids.slice(0, 2) }),
    });
    expect(dupRes.status).toBe(409);

    // Wait briefly so several items process, then stop cleanly
    await new Promise((r) => setTimeout(r, 60));
    const stopRes = await router.request('/bulk-task/stop', { method: 'POST' });
    expect(stopRes.status).toBe(200);

    // Wait until runner settles
    for (let t = 0; t < 40; t += 1) {
      const s = (await (await router.request('/bulk-task/status')).json()) as {
        running: boolean;
        cancelled: boolean;
        succeeded: number;
      };
      if (!s.running) {
        expect(s.cancelled).toBe(true);
        expect(s.succeeded).toBeGreaterThan(0);
        expect(s.succeeded).toBeLessThan(55);
        break;
      }
      await new Promise((r) => setTimeout(r, 20));
    }

    expect(maxConcurrency).toBe(1);
    expect(processed).toBeGreaterThan(0);
    db.close();
  });
});
