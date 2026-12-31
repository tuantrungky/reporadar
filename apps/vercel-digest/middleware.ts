const STATIC_EXACT = new Set([
  '/',
  '/robots.txt',
  '/sitemap.xml',
  '/feed.xml',
  '/news-feed.xml',
  '/feed.json',
  '/news-feed.json',
  '/llms.txt',
  '/llms-full.txt',
  '/manifest.webmanifest',
  '/favicon.ico',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/og-default.png',
  '/theme-init.js',
]);

const STATIC_PREFIXES = ['/api/', '/assets/', '/_vercel/', '/icon-'];

const VALID_APP_ROUTES = [
  /^\/e\/\d{4}-\d{2}-\d{2}\/?$/,
  /^\/r\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/,
  /^\/tin\/[A-Za-z0-9_.-]+\/?$/,
  /^\/topic\/[a-z0-9-]+\/?$/,
  /^\/about\/?$/,
];

export default function middleware(request: Request): Response | undefined {
  const { pathname } = new URL(request.url);

  if (
    STATIC_EXACT.has(pathname) ||
    STATIC_PREFIXES.some((p) => pathname.startsWith(p)) ||
    VALID_APP_ROUTES.some((re) => re.test(pathname))
  ) {
    return undefined;
  }

  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>404 — Không tìm thấy trang · T-Radar</title>
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:Inter,system-ui,sans-serif;background:#0e1013;color:#f1f3f5;padding:24px;text-align:center}
    a{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 20px;margin-top:16px;border-radius:999px;background:#f1f3f5;color:#0e1013;text-decoration:none;font-weight:600}
  </style>
</head>
<body>
  <main>
    <p style="font-size:13px;opacity:.6;margin:0">404</p>
    <h1 style="font-size:24px;margin:8px 0">Không tìm thấy trang này</h1>
    <p style="font-size:15px;opacity:.75;margin:0">Liên kết có thể đã đổi hoặc không còn tồn tại.</p>
    <a href="/">Về trang chủ T-Radar</a>
  </main>
</body>
</html>`;

  return new Response(html, {
    status: 404,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-robots-tag': 'noindex, nofollow',
      'cache-control': 'public, max-age=60',
    },
  });
}

export const config = {
  matcher: '/:path*',
};
