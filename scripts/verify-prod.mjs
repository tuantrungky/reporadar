// Usage: BASE_URL=https://rradarr.vercel.app node scripts/verify-prod.mjs
const BASE = (process.env.BASE_URL ?? 'https://rradarr.vercel.app').replace(/\/+$/, '');

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (e) {
    console.error(`FAIL  ${name}: ${e.message}`);
    process.exitCode = 1;
  }
}

await check('Home security headers (HSTS + CSP Enforce + nosniff + DENY + no ACAO)', async () => {
  const res = await fetch(BASE);
  const h = res.headers;
  if (!h.get('strict-transport-security')) throw new Error('Missing HSTS');
  const csp = h.get('content-security-policy');
  if (!csp) throw new Error('Missing enforced Content-Security-Policy');
  if (/script-src[^;]*'unsafe-inline'/.test(csp)) {
    throw new Error('script-src must not allow unsafe-inline');
  }
  if (h.get('x-frame-options') !== 'DENY') throw new Error('Missing X-Frame-Options: DENY');
  if (h.get('x-content-type-options') !== 'nosniff') throw new Error('Missing nosniff');
  if (h.get('access-control-allow-origin')) {
    throw new Error(`HTML / must not send ACAO, got ${h.get('access-control-allow-origin')}`);
  }
});

await check('/theme-init.js has no ACAO header', async () => {
  const res = await fetch(`${BASE}/theme-init.js`);
  if (res.status !== 200) throw new Error(`Got HTTP ${res.status}`);
  if (res.headers.get('access-control-allow-origin')) {
    throw new Error(`Expected no ACAO on /theme-init.js, got ${res.headers.get('access-control-allow-origin')}`);
  }
});

await check('Public feeds return Access-Control-Allow-Origin: *', async () => {
  for (const p of ['/feed.xml', '/news-feed.xml', '/feed.json', '/llms.txt']) {
    const res = await fetch(`${BASE}${p}`);
    if (res.status !== 200) throw new Error(`${p} returned ${res.status}`);
    if (res.headers.get('access-control-allow-origin') !== '*') {
      throw new Error(`${p} missing ACAO: *`);
    }
  }
});

await check('/robots.txt returns text/plain with Sitemap', async () => {
  const res = await fetch(`${BASE}/robots.txt`);
  const ct = res.headers.get('content-type') ?? '';
  const body = await res.text();
  if (res.status !== 200 || !ct.includes('text/plain')) throw new Error(`Got ${res.status} ${ct}`);
  if (!body.includes('Sitemap:')) throw new Error('Missing Sitemap directive');
});

await check('/sitemap.xml returns xml', async () => {
  const res = await fetch(`${BASE}/sitemap.xml`);
  const ct = res.headers.get('content-type') ?? '';
  if (res.status !== 200 || !ct.includes('xml')) throw new Error(`Got ${res.status} ${ct}`);
});

await check('/llms.txt returns text/markdown', async () => {
  const res = await fetch(`${BASE}/llms.txt`);
  const ct = res.headers.get('content-type') ?? '';
  if (res.status !== 200 || !ct.includes('text/markdown')) throw new Error(`Got ${res.status} ${ct}`);
});

await check('/feed.json & /news-feed.json return JSON Feed 1.1', async () => {
  for (const path of ['/feed.json', '/news-feed.json']) {
    const res = await fetch(`${BASE}${path}`);
    const data = await res.json();
    if (res.status !== 200 || data.version !== 'https://jsonfeed.org/version/1.1') {
      throw new Error(`${path}: Got ${res.status} version=${data.version}`);
    }
  }
});

await check('Home HTML contains canonical, og:title, og-default.png, JSON-LD', async () => {
  const html = await (await fetch(BASE)).text();
  for (const needle of [
    'rel="canonical"',
    'property="og:title"',
    'og-default.png',
    'application/ld+json',
    'src="/theme-init.js"',
  ]) {
    if (!html.includes(needle)) throw new Error(`Missing ${needle}`);
  }
});

await check('/og-default.png returns 200 image/png', async () => {
  const res = await fetch(`${BASE}/og-default.png`);
  const ct = res.headers.get('content-type') ?? '';
  if (res.status !== 200 || !ct.includes('image/png')) throw new Error(`Got ${res.status} ${ct}`);
});

await check('/api/widgets?type=weather does not return 5xx', async () => {
  const res = await fetch(`${BASE}/api/widgets?type=weather`);
  if (res.status >= 500) throw new Error(`Got HTTP ${res.status}`);
});
