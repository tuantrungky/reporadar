// Standalone Playwright Launch Gate v3 for T-Radar (Playbook v3)
// Usage: BASE_URL=http://127.0.0.1:4173 node scripts/mobile-touch-audit.mjs
// Optional: SCREENSHOT_DIR=... to capture phone/iPad visual snapshots.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.resolve('package.json'));
const { chromium } = require('playwright');

function buildMockEdition() {
  const extraItems = Array.from({ length: 22 }, (_, i) => ({
    full_name: `acme/tool-${i + 1}`,
    name: `tool-${i + 1}`,
    owner: 'acme',
    rank: i + 3,
    stars: 1200 + i * 50,
    stars_1d: 15 + i,
    stars_7d: 80 + i * 5,
    fit_score: 70 + (i % 25),
    has_analysis: true,
    artifact_type: 'tool',
    novelty: 'trending_streak',
    streak_days: 2,
    description: `Utility tool ${i + 1}`,
    tldr: `Công cụ thử nghiệm số ${i + 1} hỗ trợ quy trình AI agent hàng ngày.`,
    github_url: `https://github.com/acme/tool-${i + 1}`,
    risk_flags: [],
    compatibility_tags: [],
    preview_image_url: null,
    owner_avatar_url: null,
    updated_at: '2026-12-30T04:00:00Z',
  }));

  return {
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
          compatibility_tags: ['CLI', 'Node.js'],
          preview_image_url: null,
          owner_avatar_url: null,
          updated_at: '2026-12-30T06:00:00Z',
          article: {
            markdown_vi: '### Tổng quan\nCông cụ CLI gọn nhẹ hỗ trợ tác vụ AI agent.',
            workflow_fit: {
              recommendation: 'install',
              rationale: 'Nên thử nếu bạn làm việc nhiều trong terminal.',
            },
            editorial_v2: {
              tieu_de: 'Codex CLI — Agent lập trình gọn nhẹ trong terminal',
              tom_tat: 'Hỗ trợ review diff và thực thi lệnh an toàn.',
              dung_de_lam_gi: ['Review diff nhanh trong terminal'],
              rui_ro: [],
              cai_dat: [{ he_dieu_hanh: 'CLI', lenh: 'npm install -g @openai/codex', verified_in_source: true }],
              ky_thuat: 'Chạy trực tiếp trên CLI nội bộ.',
              nen_thu_neu: 'Bạn làm việc nhiều trong terminal.',
              bo_qua_neu: 'Bạn chỉ dùng giao diện web.',
            },
          },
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
          compatibility_tags: [],
          preview_image_url: null,
          owner_avatar_url: null,
          updated_at: '2026-12-30T05:00:00Z',
        },
      ],
      top10_goodailist: extraItems.slice(0, 10),
      featured_analyzed: extraItems.slice(10),
    },
  };
}

export async function runMobileTouchAudit(baseUrl, screenshotDir = '') {
  const browser = await chromium
    .launch({ channel: 'chrome' })
    .catch(() => chromium.launch({ channel: 'msedge' }));

  const viewports = [
    { name: 'phone-375x667', width: 375, height: 667, isMobile: true, hasTouch: true },
    { name: 'phone-390x844', width: 390, height: 844, isMobile: true, hasTouch: true },
    { name: 'ipad-768x1024', width: 768, height: 1024, isMobile: true, hasTouch: true },
    { name: 'ipad-1024x768', width: 1024, height: 768, isMobile: false, hasTouch: true },
  ];

  const mockEdition = buildMockEdition();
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
        bar_buy: 129_200_000,
        bar_sell: 133_200_000,
        ring_buy: 129_000_000,
        ring_sell: 133_000_000,
        updated_at: '15:00',
        source: 'SJC (vang.today)',
      },
      world_gold: {
        usd_oz: 2680,
        change_pct: 0.45,
        vnd_per_luong: 82_000_000,
        spread_vs_sjc: 5_000_000,
        source: 'XAU',
      },
      world_silver: null,
      vn_silver: { buy: 1_495_000, sell: 1_541_000, unit: 'VNĐ/lượng', source: 'Phú Quý' },
      vcb_usd: {
        buy_cash: 25_150,
        buy_transfer: 25_180,
        sell: 25_480,
        updated_at: '07:00',
        source: 'VCB',
      },
      vn_index: { value: 1574.46, change: 2.8, change_pct: 0.18, updated_at: '08:05', source: 'SSI' },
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
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      console.error('PAGEERROR:', err.message);
      consoleErrors.push(err.message);
    });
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
      if (reqUrl.includes('/api/editions')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ editions: [{ date: '2026-12-30' }] }),
        });
      }
      if (reqUrl.includes('/api/edition')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockEdition),
        });
      }
      if (reqUrl.includes('/api/news')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockNews),
        });
      }
      if (reqUrl.includes('/api/weekly')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ empty: true }),
        });
      }
      if (reqUrl.includes('type=weather')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockWidgets.weather),
        });
      }
      if (reqUrl.includes('type=market')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockWidgets.market),
        });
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

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('main article');
    await page.waitForTimeout(250);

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

      const rightArrowsVisible = Array.from(document.querySelectorAll('button[aria-label="Cuộn sang phải"], button[aria-label="Cuộn sang trái"]')).filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      }).length;

      const under24 = [];
      const under44 = [];
      const unnamedButtons = [];
      for (const el of Array.from(document.querySelectorAll('button, a[href], select, [role="button"], [role="tab"]'))) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const style = window.getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || el.tagName).trim().slice(0, 28);
        const info = `${el.tagName}:${name}(${Math.round(rect.width)}x${Math.round(rect.height)})`;
        if (rect.height < 24 || rect.width < 24) under24.push(info);
        if (rect.height < 44 || rect.width < 44) under44.push(info);
        if (!el.getAttribute('aria-label') && !(el.textContent || '').trim() && !el.getAttribute('title')) {
          unnamedButtons.push(el.outerHTML.slice(0, 60));
        }
      }

      const smallInputs = [];
      for (const el of Array.from(document.querySelectorAll('input:not([type="hidden"]):not([type="range"]), textarea, select'))) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const fsPx = parseFloat(window.getComputedStyle(el).fontSize);
        if (fsPx < 16) smallInputs.push(`${el.tagName}(${el.getAttribute('aria-label') || ''}):${fsPx}px`);
      }

      const selectEl = document.getElementById('edition-select');
      const selectBox = selectEl ? selectEl.getBoundingClientRect() : null;

      const bottomNav = document.querySelector('nav[aria-label="Điều hướng chính"]');
      const bottomNavVisible = bottomNav ? bottomNav.getBoundingClientRect().height > 0 : false;

      return {
        overflow,
        scrollWidth: document.documentElement.scrollWidth,
        headerRowHeight,
        firstStoryTop,
        rightArrowsVisible,
        under24,
        under44,
        unnamedButtons,
        smallInputs,
        selectW: selectBox ? Math.round(selectBox.width) : 0,
        selectH: selectBox ? Math.round(selectBox.height) : 0,
        bottomNavVisible,
      };
    }, vp.width);

    const issues = [];
    if (audit.overflow) issues.push(`Horizontal overflow: scrollWidth=${audit.scrollWidth} > ${vp.width}`);
    if (audit.rightArrowsVisible > 0) issues.push(`FIX-1: Visible scroll arrow buttons found below 1280px: ${audit.rightArrowsVisible}`);
    if (audit.unnamedButtons.length > 0) issues.push(`Unnamed controls: ${audit.unnamedButtons.join(', ')}`);
    if (consoleErrors.length > 0) issues.push(`Console/page errors: ${consoleErrors.join(' | ')}`);

    if (vp.width < 768) {
      if (audit.headerRowHeight > 72) issues.push(`Header row too tall: ${audit.headerRowHeight}px`);
      if (!audit.bottomNavVisible) issues.push('Bottom Nav not visible on < 768px');
      if (audit.smallInputs.length > 0) issues.push(`Inputs < 16px: ${audit.smallInputs.join(', ')}`);
      if (audit.under44.length > 0) issues.push(`FIX-3: Controls < 44x44 on Phone main page: ${audit.under44.join(', ')}`);

      // FIX-2: Test Repo Detail Drawer on Phone
      await page.locator('main article button').first().click();
      const drawer = page.getByRole('dialog');
      await drawer.waitFor({ state: 'visible' });
      const scoreBtn = drawer.getByRole('button', { name: /Độ phù hợp/i });
      await scoreBtn.click();
      const drawerText = await drawer.textContent();
      if (!drawerText || !/85–100|85 đến 100/.test(drawerText)) {
        issues.push('FIX-2: Score explanation box did not open in Drawer');
      }
      const drawerUnder44 = await drawer.evaluate((node) => {
        const bad = [];
        for (const el of Array.from(node.querySelectorAll('header button, header a[href], footer button, footer a[href]'))) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (r.width < 44 || r.height < 44) {
            bad.push(`${el.tagName}:${(el.getAttribute('aria-label') || el.textContent || '').trim()}(${Math.round(r.width)}x${Math.round(r.height)})`);
          }
        }
        return bad;
      });
      if (drawerUnder44.length > 0) issues.push(`FIX-2: Drawer header/footer < 44px: ${drawerUnder44.join(', ')}`);
      if (screenshotDir && vp.width === 390) {
        await page.screenshot({ path: path.join(screenshotDir, 'phone-390x844-drawer-v3.png') });
      }
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
    } else {
      if (audit.bottomNavVisible) issues.push('Bottom Nav should be hidden on >= 768px');
      if (audit.selectW < 115 || audit.selectH > 48) {
        issues.push(`FIX-4: Edition select box invalid: ${audit.selectW}x${audit.selectH}`);
      }
      if (audit.under24.length > 0) issues.push(`FIX-4: Controls < 24px on iPad: ${audit.under24.join(', ')}`);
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
          rightArrowsVisible: r.metrics.rightArrowsVisible,
          under24: r.metrics.under24.length,
          under44: r.metrics.under44.length,
          selectBox: `${r.metrics.selectW}x${r.metrics.selectH}`,
        }),
      );
    } else {
      failed = true;
      console.error(`FAIL  ${r.viewport}:`, r.issues);
    }
  }
  if (failed) process.exit(1);
}
