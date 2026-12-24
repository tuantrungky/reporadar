import { list } from '@vercel/blob';
import { PublicDigestSnapshotSchema } from './_lib/schema.js';

export interface SharePreviewInput {
  title: string;
  description: string;
  imageUrl: string;
  canonicalUrl: string;
  redirectUrl: string;
  siteName?: string;
}

export function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpsUrl(raw: string | null | undefined, fallback: string): string {
  const trimmed = (raw ?? '').trim();
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  return fallback;
}

export function buildSharePreviewHtml(input: SharePreviewInput): string {
  const title = escapeHtml(input.title);
  const description = escapeHtml(input.description);
  const imageUrl = escapeHtml(safeHttpsUrl(input.imageUrl, input.canonicalUrl));
  const canonicalUrl = escapeHtml(input.canonicalUrl);
  const redirectUrl = escapeHtml(input.redirectUrl);
  const siteName = escapeHtml(input.siteName || 'Báo sáng Công nghệ');

  return [
    '<!doctype html>',
    '<html lang="vi">',
    '<head>',
    '  <meta charset="utf-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
    `  <title>${title}</title>`,
    `  <meta name="description" content="${description}" />`,
    `  <meta property="og:site_name" content="${siteName}" />`,
    '  <meta property="og:type" content="article" />',
    `  <meta property="og:title" content="${title}" />`,
    `  <meta property="og:description" content="${description}" />`,
    `  <meta property="og:image" content="${imageUrl}" />`,
    `  <meta property="og:url" content="${canonicalUrl}" />`,
    '  <meta name="twitter:card" content="summary_large_image" />',
    `  <meta name="twitter:title" content="${title}" />`,
    `  <meta name="twitter:description" content="${description}" />`,
    `  <meta name="twitter:image" content="${imageUrl}" />`,
    `  <link rel="canonical" href="${canonicalUrl}" />`,
    `  <meta http-equiv="refresh" content="0;url=${redirectUrl}" />`,
    '</head>',
    '<body style="font-family:system-ui,-apple-system,sans-serif;padding:24px;background:#0f0f10;color:#ededed">',
    `  <p>Đang mở <strong>${title}</strong>…</p>`,
    `  <p><a href="${redirectUrl}" style="color:#749eff">Nhấn vào đây nếu trang chưa tự chuyển hướng</a></p>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

export interface ShareHandlerDeps {
  listBlobs?: typeof list;
  fetchImpl?: typeof fetch;
}

function getRequestOrigin(request: Request): string {
  try {
    const url = new URL(request.url);
    const proto = request.headers.get('x-forwarded-proto') || url.protocol.replace(/:$/, '') || 'https';
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host;
    if (host) return `${proto}://${host}`;
    return url.origin;
  } catch {
    return 'https://reporadar.vercel.app';
  }
}

export async function handleShareRequest(
  request: Request,
  deps: ShareHandlerDeps = {},
): Promise<Response> {
  const url = new URL(request.url);
  const origin = getRequestOrigin(request);
  const repoParam = (url.searchParams.get('repo') || '').trim();
  const dateParam = (url.searchParams.get('date') || '').trim();
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : '';

  const fallbackRedirect = validDate ? `/?date=${encodeURIComponent(validDate)}` : '/';
  const fallbackImage = `${origin}/icon-512.png`;

  if (!repoParam || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoParam)) {
    const html = buildSharePreviewHtml({
      title: 'Báo sáng Công nghệ · GoodAIList Daily Radar',
      description: 'Bản tin tổng hợp công cụ AI hằng ngày bằng tiếng Việt.',
      imageUrl: fallbackImage,
      canonicalUrl: `${origin}/`,
      redirectUrl: fallbackRedirect,
    });
    return new Response(html, {
      status: 400,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  const redirectQs = new URLSearchParams();
  redirectQs.set('repo', repoParam);
  if (validDate) redirectQs.set('date', validDate);
  const redirectUrl = `/?${redirectQs.toString()}`;
  const [ownerSeg, repoSeg] = repoParam.split('/');
  const canonicalUrl = `${origin}/r/${encodeURIComponent(ownerSeg!)}/${encodeURIComponent(repoSeg!)}${validDate ? `?date=${encodeURIComponent(validDate)}` : ''}`;

  const listFn = deps.listBlobs ?? list;
  const fetchFn = deps.fetchImpl ?? fetch;
  const pathname = validDate ? `digest/archive/${validDate}.json` : 'digest/latest.json';

  try {
    const listing = await listFn({ prefix: pathname, limit: 5 });
    const blob = listing.blobs.find((b) => b.pathname === pathname);
    if (blob) {
      const res = await fetchFn(blob.url, { cache: 'no-store' });
      if (res.ok) {
        const snapshot = PublicDigestSnapshotSchema.parse(await res.json());
        const pool = [
          ...snapshot.watchlist_items,
          ...snapshot.top10_goodailist,
          ...snapshot.featured_analyzed,
        ];
        const targetLower = repoParam.toLowerCase();
        const card =
          pool.find((c) => c.full_name.toLowerCase() === targetLower && Boolean(c.article)) ??
          pool.find((c) => c.full_name.toLowerCase() === targetLower);

        if (card) {
          const title = card.article?.editorial_v2?.tieu_de
            ? `${card.article.editorial_v2.tieu_de} · ${card.full_name}`
            : `${card.full_name} · Báo sáng Công nghệ`;
          const description =
            card.article?.editorial_v2?.tom_tat ||
            card.tldr ||
            card.description ||
            'Phân tích kỹ thuật tiếng Việt trên Báo sáng Công nghệ.';
          const imageUrl = safeHttpsUrl(card.preview_image_url, fallbackImage);

          const html = buildSharePreviewHtml({
            title,
            description,
            imageUrl,
            canonicalUrl,
            redirectUrl,
          });
          return new Response(html, {
            status: 200,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
            },
          });
        }
      }
    }
  } catch {
    // Fall through to safe fallback HTML
  }

  const fallbackHtml = buildSharePreviewHtml({
    title: `${repoParam} · Báo sáng Công nghệ`,
    description: 'Xem phân tích chi tiết repository trên Báo sáng Công nghệ.',
    imageUrl: fallbackImage,
    canonicalUrl,
    redirectUrl,
  });
  return new Response(fallbackHtml, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  return handleShareRequest(request);
}
