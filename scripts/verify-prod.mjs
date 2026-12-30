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

await check('Home security headers (HSTS + CSP + nosniff + DENY)', async () => {
  const res = await fetch(BASE);
  const h = res.headers;
  if (!h.get('strict-transport-security')) throw new Error('Missing HSTS');
  if (!h.get('content-security-policy') && !h.get('content-security-policy-report-only')) {
    throw new Error('Missing CSP');
  }
  if (h.get('x-frame-options') !== 'DENY') throw new Error('Missing X-Frame-Options: DENY');
  if (h.get('x-content-type-options') !== 'nosniff') throw new Error('Missing nosniff');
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

await check('Home HTML contains og:title, og:image, JSON-LD', async () => {
  const html = await (await fetch(BASE)).text();
  for (const needle of ['property="og:title"', 'property="og:image"', 'application/ld+json']) {
    if (!html.includes(needle)) throw new Error(`Missing ${needle}`);
  }
});

await check('/api/widgets?type=weather does not return 5xx', async () => {
  const res = await fetch(`${BASE}/api/widgets?type=weather`);
  if (res.status >= 500) throw new Error(`Got HTTP ${res.status}`);
});
