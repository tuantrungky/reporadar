// Standalone Playwright Touch & Responsive Audit Gate for T-Radar (Playbook v2)
// Usage: BASE_URL=http://127.0.0.1:4173 node scripts/mobile-touch-audit.mjs
// Optional: SCREENSHOT_DIR=... to capture phone/iPad visual snapshots.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.resolve('package.json'));
const { chromium } = require('playwright');

export async function runMobileTouchAudit(baseUrl, screenshotDir = '') {
  const browser = await chromium
    .launch({ channel: 'chrome' })
    .catch(() => chromium.launch({ channel: 'msedge' }));

  const viewports = [
    { name: 'phone-390x844', width: 390, height: 844, isMobile: true, hasTouch: true },
    { name: 'ipad-768x1024', width: 768, height: 1024, isMobile: true, hasTouch: true },
    { name: 'ipad-1024x768', width: 1024, height: 768, isMobile: false, hasTouch: true },
  ];

  const mockEdition = {
    edition: {
      schema_version: '2.0',
      edition_date: '2026-12-30',
      published_at: '2026-12-30T07:00:00Z',
      ui_flags: {
        widget_utility: true,
        widget_ticker: true,
        footer_donate: true,
        footer_shoutout: true,
      },
      facets: { artifact_types: ['tool', 'agent'] },
      watchlist_items: [
        {
          full_name: 'openai/codex-cli',
          name: 'codex-cli',
          owner: 'openai',
          rank: 1,
          stars: 12500,
          stars_1d: 420,
          stars_7d: 1800,
          fit_score: 92,
          has_analysis: true,
          artifact_type: 'tool',
          novelty: 'new',
          description: 'Lightweight coding agent CLI',
          tldr: 'Agent lập trình gọn nhẹ chạy trực tiếp trong terminal với khả năng review diff.',
          github_url: 'https://github.com/openai/codex-cli',
          risk_flags: ['requires_api_key'],
          preview_image_url: null,
          owner_avatar_url: null,
          updated_at: '2026-12-30T06:00:00Z',
        },
        {
          full_name: 'anthropics/claude-code',
          name: 'claude-code',
          owner: 'anthropics',
          rank: 2,
          stars: 24000,
          stars_1d: 310,
          stars_7d: 1200,
          fit_score: 89,
          has_analysis: true,
          artifact_type: 'agent',
          novelty: 'trending_streak',
          streak_days: 3,
          description: 'Agentic coding assistant',
          tldr: 'Trợ lý lập trình hiểu toàn bộ repo và thực thi lệnh an toàn.',
          github_url: 'https://github.com/anthropics/claude-code',
          risk_flags: [],
          preview_image_url: null,
          owner_avatar_url: null,
          updated_at: '2026-12-30T05:00:00Z',
        },
      ],
      top10_goodailist: [],
      featured_analyzed: [],
    },
  };

  const mockNews = {
    news: {
      edition_date: '2026-12-30',
      published_at: '2026-12-30T07:00:00Z',
      clusters: [
        {
          id: 'news-001',
          region: 'intl',
          headline_vi: 'Mô hình AI thế hệ mới tối ưu suy luận nhanh hơn 3x',
          summary_vi: 'Cải tiến kiến trúc giúp giảm độ trễ và chi phí triển khai trên thiết bị cá nhân.',
          trust_level: 'high',
          importance_score: 88,
          updated_at: '2026-12-30T06:30:00Z',
          tags: ['ai', 'inference'],
          source_links: [{ source_name: 'TechCrunch', url: 'https://techcrunch.com/example' }],
        },
        {
          id: 'news-002',
          region: 'vn',
          headline_vi: 'Doanh nghiệp Việt đẩy mạnh ứng dụng AI nội bộ năm 2026',
          summary_vi: 'Nhiều ngân hàng và công ty công nghệ triển khai giải pháp trợ lý AI tiếng Việt.',
          trust_level: 'high',
          importance_score: 80,
          updated_at: '2026-12-30T06:00:00Z',
          tags: ['vietnam', 'enterprise'],
          source_links: [{ source_name: 'VnExpress', url: 'https://vnexpress.net/example' }],
        },
      ],
    },
  };

  const mockWidgets = {
    weather: {
      fetched_at: '2026-12-30T07:00:00Z',
      city: 'Hà Nội',
      region: 'HN',
      country: 'VN',
      lat: 21.0285,
      lon: 105.8542,
      location_source: 'ip',
      temp_c: 24,
      feels_like_c: 25,
      temp_min_c: 19,
      temp_max_c: 26,
      humidity_pct: 70,
      wind_kmh: 9,
      weather_code: 1,
      condition_vi: 'Ít mây',
      icon: 'partly-cloudy',
      is_day: true,
    },
    market: {
      fetched_at: '2026-12-30T07:00:00Z',
      sjc_gold: {
        bar_buy: 85_000_000,
        bar_sell: 87_000_000,
        ring_buy: 84_000_000,
        ring_sell: 86_000_000,
        updated_at: '07:00',
        source: 'SJC',
      },
      world_gold: {
        usd_oz: 2680,
        change_pct: 0.45,
        vnd_per_luong: 82_000_000,
        spread_vs_sjc: 5_000_000,
        source: 'XAU',
      },
      world_silver: null,
      vn_silver: { buy: 1_150_000, sell: 1_190_000, unit: 'lượng', source: 'Phú Quý' },
      vcb_usd: {
        buy_cash: 25_150,
        buy_transfer: 25_180,
        sell: 25_480,
        updated_at: '07:00',
        source: 'VCB',
      },
      vn_index: { value: 1295.4, change: 8.2, change_pct: 0.64, updated_at: '07:00', source: 'SSI' },
      vn_fuel: {
        ron95_v1: 20_500,
        ron95_v2: 20_910,
        e5_ron92_v1: 19_800,
        do_v1: 18_600,
        updated_at: '28/12',
        source: 'Petrolimex',
      },
      crypto_btc: { usd: 98_500, change_24h_pct: 1.8, source: 'CoinGecko' },
    },
  };

  if (screenshotDir) fs.mkdirSync(screenshotDir, { recursive: true });
  const results = [];

  for (const vp of viewports) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      isMobile: vp.isMobile,
      hasTouch: vp.hasTouch,
    });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        // Ignore Vercel Analytics script blocked in offline local preview
        if (!txt.includes('va.vercel-scripts.com') && !txt.includes('vercel-insights')) {
          consoleErrors.push(txt);
        }
      }
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    page.on('requestfailed', (req) => {
      const u = req.url();
      if (u.startsWith(baseUrl) && !u.includes('/_vercel/')) {
        consoleErrors.push(`LOCAL_REQ_FAIL: ${u} (${req.failure()?.errorText || 'failed'})`);
      }
    });
    await page.route('**/*', (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.includes('/_vercel/')) {
        return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
      }
      if (reqUrl.startsWith(baseUrl) || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
        return route.continue();
      }
      if (route.request().resourceType() === 'image') {
        return route.fulfill({
          status: 200,
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="92" height="92"><rect width="92" height="92" fill="#eee"/></svg>',
        });
      }
      return route.fulfill({ status: 200, contentType: 'text/plain', body: '' });
    });
    await page.route('**/api/**', async (route) => {
      const url = route.request().url();
      if (url.includes('/api/editions')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ editions: [{ date: '2026-12-30' }] }),
        });
      }
      if (url.includes('/api/edition')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockEdition),
        });
      }
      if (url.includes('/api/news')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockNews),
        });
      }
      if (url.includes('/api/weekly')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ empty: true }),
        });
      }
      if (url.includes('type=weather')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockWidgets.weather),
        });
      }
      if (url.includes('type=market')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockWidgets.market),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('main article');
    await page.waitForTimeout(300);

    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, `${vp.name}.png`) });
    }

    const audit = await page.evaluate((viewportWidth) => {
      const overflow = document.documentElement.scrollWidth > viewportWidth + 1;
      const header = document.querySelector('header');
      const headerRow = header ? header.firstElementChild : null;
      const headerRowHeight = headerRow ? Math.round(headerRow.getBoundingClientRect().height) : 0;

      const firstArticle = document.querySelector('main article');
      const firstStoryTop = firstArticle ? Math.round(firstArticle.getBoundingClientRect().top) : -1;

      const tinyButtons = [];
      const unnamedButtons = [];
      for (const el of Array.from(document.querySelectorAll('button, a[href]'))) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const style = window.getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        if (rect.height < 24 || rect.width < 24) {
          tinyButtons.push(
            `${el.tagName}:${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24)}(${Math.round(rect.width)}x${Math.round(rect.height)})`,
          );
        }
        const label = (
          el.getAttribute('aria-label') ||
          el.textContent ||
          el.getAttribute('title') ||
          ''
        ).trim();
        if (!label) {
          unnamedButtons.push(el.outerHTML.slice(0, 60));
        }
      }

      const smallInputs = [];
      for (const el of Array.from(
        document.querySelectorAll('input:not([type="hidden"]):not([type="range"]), textarea, select'),
      )) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const fsPx = parseFloat(window.getComputedStyle(el).fontSize);
        if (fsPx < 16) {
          smallInputs.push(
            `${el.tagName}(${el.getAttribute('aria-label') || el.getAttribute('placeholder') || ''}):${fsPx}px`,
          );
        }
      }

      const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '';
      const ogImage = document.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
      const bottomNav = document.querySelector('nav[aria-label="Điều hướng chính"]');
      const bottomNavVisible = bottomNav ? bottomNav.getBoundingClientRect().height > 0 : false;

      return {
        overflow,
        scrollWidth: document.documentElement.scrollWidth,
        headerRowHeight,
        firstStoryTop,
        tinyButtons,
        unnamedButtons,
        smallInputs,
        canonical,
        ogImage,
        bottomNavVisible,
      };
    }, vp.width);

    const issues = [];
    if (audit.overflow) issues.push(`Horizontal overflow: scrollWidth=${audit.scrollWidth} > ${vp.width}`);
    if (vp.width < 768) {
      if (audit.headerRowHeight > 72) issues.push(`Header row too tall: ${audit.headerRowHeight}px`);
      if (audit.firstStoryTop < 0 || audit.firstStoryTop >= vp.height - 80) {
        issues.push(`Story #1 not above fold: top=${audit.firstStoryTop}px`);
      }
      if (!audit.bottomNavVisible) issues.push('Bottom Navigation Bar not visible on mobile < 768px');
      if (audit.smallInputs.length > 0) issues.push(`Inputs < 16px: ${audit.smallInputs.join(', ')}`);
    } else if (audit.bottomNavVisible) {
      issues.push('Bottom Navigation Bar should be hidden on >= 768px');
    }
    if (audit.tinyButtons.length > 0) issues.push(`Tiny targets (<24px): ${audit.tinyButtons.join(', ')}`);
    if (audit.unnamedButtons.length > 0) issues.push(`Unnamed controls: ${audit.unnamedButtons.join(', ')}`);
    if (!audit.canonical.startsWith('https://rradarr.vercel.app/')) {
      issues.push(`Invalid canonical: ${audit.canonical}`);
    }
    if (!audit.ogImage.includes('og-default.png')) {
      issues.push(`Missing og-default.png: ${audit.ogImage}`);
    }
    if (consoleErrors.length > 0) issues.push(`Console/page errors: ${consoleErrors.join(' | ')}`);

    // Verify mobile Aa sheet & compact mode toggle on 390x844
    if (vp.width === 390) {
      await page.getByRole('button', { name: /Cỡ chữ, giao diện/i }).click();
      await page.waitForSelector('[role="switch"]');
      const switchBtn = page.getByRole('switch');
      await switchBtn.click();
      const checked = await switchBtn.getAttribute('aria-checked');
      if (checked !== 'true') issues.push('Compact mode toggle failed to activate');
      if (screenshotDir) {
        await page.screenshot({ path: path.join(screenshotDir, 'phone-390x844-aa-sheet.png') });
      }
      await page.keyboard.press('Escape');
    }

    results.push({ viewport: vp.name, issues, metrics: audit });
    await context.close();
  }

  await browser.close();
  return results;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith('mobile-touch-audit.mjs');
if (isMain) {
  const url = process.env.BASE_URL || 'http://127.0.0.1:4173';
  const shots = process.env.SCREENSHOT_DIR || '';
  const results = await runMobileTouchAudit(url, shots);
  let failed = false;
  for (const r of results) {
    if (r.issues.length === 0) {
      console.log(
        `PASS  ${r.viewport}`,
        JSON.stringify({
          headerRowHeight: r.metrics.headerRowHeight,
          firstStoryTop: r.metrics.firstStoryTop,
          bottomNavVisible: r.metrics.bottomNavVisible,
          tinyButtons: r.metrics.tinyButtons.length,
          smallInputs: r.metrics.smallInputs.length,
          unnamedButtons: r.metrics.unnamedButtons.length,
        }),
      );
    } else {
      failed = true;
      console.error(`FAIL  ${r.viewport}:`, r.issues);
    }
  }
  if (failed) process.exit(1);
}
