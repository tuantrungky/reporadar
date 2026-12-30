import { list } from '@vercel/blob';
import { resolveSafeOrigin } from './_lib/origin.js';
import { PublicDigestSnapshotSchema } from './_lib/schema.js';

export interface SharePreviewInput {
  title: string;
  description: string;
  imageUrl: string;
  canonicalUrl: string;
  redirectUrl: string;
  siteName?: string;
  jsonLd?: Record<string, unknown>;
}

export function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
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
  const siteName = escapeHtml(input.siteName || 'Radar Công Nghệ · T-Radar');
  const jsonLdScript = input.jsonLd
    ? `  <script type="application/ld+json">${safeJsonLd(input.jsonLd)}</script>`
    : null;

  return [
    '<!doctype html>',
    '<html lang="vi">',
    '<head>',
    '  <meta charset="utf-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
    `  <title>${title}</title>`,
    `  <meta name="description" content="${description}" />`,
    '  <meta name="robots" content="index, follow, max-image-preview:large" />',
    `  <meta property="og:site_name" content="${siteName}" />`,
    '  <meta property="og:type" content="article" />',
    '  <meta property="og:locale" content="vi_VN" />',
    `  <meta property="og:title" content="${title}" />`,
    `  <meta property="og:description" content="${description}" />`,
    `  <meta property="og:image" content="${imageUrl}" />`,
    `  <meta property="og:url" content="${canonicalUrl}" />`,
    '  <meta name="twitter:card" content="summary_large_image" />',
    `  <meta name="twitter:title" content="${title}" />`,
    `  <meta name="twitter:description" content="${description}" />`,
    `  <meta name="twitter:image" content="${imageUrl}" />`,
    `  <link rel="canonical" href="${canonicalUrl}" />`,
    jsonLdScript,
    `  <meta http-equiv="refresh" content="0;url=${redirectUrl}" />`,
    '</head>',
    '<body style="font-family:system-ui,-apple-system,sans-serif;padding:24px;background:#141820;color:#f7f3ec">',
    '  <article>',
    `    <h1>${title}</h1>`,
    `    <p>${description}</p>`,
    `    <p><a href="${redirectUrl}" style="color:#f2a359">Đọc trên Radar Công Nghệ (T-Radar)</a></p>`,
    '  </article>',
    '</body>',
    '</html>',
    '',
  ]
    .filter((line) => line !== null)
    .join('\n');
}

export interface ShareHandlerDeps {
  listBlobs?: typeof list;
  fetchImpl?: typeof fetch;
}

function getRequestOrigin(request: Request): string {
  return resolveSafeOrigin(request);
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

  const fallbackRedirect = validDate ? `/?date=${encodeURIComponent(dateParam)}` : '/';
  const fallbackImage = `${origin}/og-default.png`;

  if (!repoParam || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoParam)) {
    const html = buildSharePreviewHtml({
      title: 'Radar Công Nghệ (T-Radar) · Repo AI nổi bật',
      description: 'Bản tin tổng hợp công cụ và repository AI hằng ngày bằng tiếng Việt.',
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
            : `${card.full_name} · Radar Công Nghệ (T-Radar)`;
          const description =
            card.article?.editorial_v2?.tom_tat ||
            card.tldr ||
            card.description ||
            'Phân tích kỹ thuật tiếng Việt trên Radar Công Nghệ (T-Radar).';
          const imageUrl = safeHttpsUrl(card.preview_image_url, fallbackImage);

          const html = buildSharePreviewHtml({
            title,
            description,
            imageUrl,
            canonicalUrl,
            redirectUrl,
            jsonLd: {
              '@context': 'https://schema.org',
              '@type': 'SoftwareSourceCode',
              name: card.full_name,
              headline: title,
              description,
              codeRepository: card.github_url,
              url: canonicalUrl,
              image: imageUrl,
              inLanguage: 'vi',
              dateModified: card.analyzed_date || snapshot.published_at,
              publisher: {
                '@type': 'Organization',
                name: 'Radar Công Nghệ',
                alternateName: 'T-Radar',
              },
            },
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
    title: `${repoParam} · Radar Công Nghệ (T-Radar)`,
    description: 'Xem phân tích chi tiết repository trên Radar Công Nghệ (T-Radar).',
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
