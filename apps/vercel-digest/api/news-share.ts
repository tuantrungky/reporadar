import { list } from '@vercel/blob';
import { PublicNewsSnapshotSchema } from './_lib/news-schema.js';
import { resolveSafeOrigin } from './_lib/origin.js';
import { buildSharePreviewHtml } from './share.js';

export interface NewsShareDeps {
  listBlobs?: typeof list;
  fetchImpl?: typeof fetch;
}

const ID_PATTERN = /^[A-Za-z0-9_-]{3,80}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function getOrigin(request: Request): string {
  return resolveSafeOrigin(request);
}

export async function handleNewsShareRequest(
  request: Request,
  deps: NewsShareDeps = {},
): Promise<Response> {
  const url = new URL(request.url);
  const origin = getOrigin(request);
  const id = (url.searchParams.get('id') || '').trim();
  const rawDate = (url.searchParams.get('date') || '').trim();
  const validDate = DATE_PATTERN.test(rawDate) ? rawDate : '';
  const fallbackImage = `${origin}/og-default.png`;

  if (!ID_PATTERN.test(id)) {
    const html = buildSharePreviewHtml({
      title: 'Radar Công Nghệ (T-Radar) · Tin tức AI',
      description: 'Bản tin tổng hợp tin tức công nghệ & AI bằng tiếng Việt.',
      imageUrl: fallbackImage,
      canonicalUrl: `${origin}/?view=news`,
      redirectUrl: '/?view=news',
      siteName: 'Radar Công Nghệ · T-Radar',
    });
    return new Response(html, {
      status: 400,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  const canonicalUrl = `${origin}/tin/${encodeURIComponent(id)}${validDate ? `?date=${encodeURIComponent(validDate)}` : ''}`;
  const redirectUrl = `/?view=news&tin=${encodeURIComponent(id)}${validDate ? `&date=${encodeURIComponent(validDate)}` : ''}`;

  const listFn = deps.listBlobs ?? list;
  const fetchFn = deps.fetchImpl ?? fetch;
  const pathname = validDate ? `news/archive/${validDate}.json` : 'news/latest.json';

  try {
    const listing = await listFn({ prefix: pathname, limit: 5 });
    const blob = listing.blobs.find((b) => b.pathname === pathname);
    if (blob) {
      const res = await fetchFn(blob.url, { cache: 'no-store' });
      if (res.ok) {
        const snapshot = PublicNewsSnapshotSchema.parse(await res.json());
        const cluster = snapshot.clusters.find((c) => c.id === id);
        if (cluster) {
          const imageUrl =
            cluster.hero_image_url && /^https:\/\//i.test(cluster.hero_image_url)
              ? cluster.hero_image_url
              : fallbackImage;
          const html = buildSharePreviewHtml({
            title: cluster.headline_vi,
            description: cluster.summary_vi,
            imageUrl,
            canonicalUrl,
            redirectUrl,
            siteName: 'Radar Công Nghệ · T-Radar',
            jsonLd: {
              '@context': 'https://schema.org',
              '@type': 'NewsArticle',
              headline: cluster.headline_vi,
              description: cluster.summary_vi,
              image: [imageUrl],
              datePublished: cluster.updated_at,
              dateModified: cluster.updated_at,
              inLanguage: 'vi',
              mainEntityOfPage: canonicalUrl,
              publisher: {
                '@type': 'Organization',
                name: 'Radar Công Nghệ',
                alternateName: 'T-Radar',
                logo: {
                  '@type': 'ImageObject',
                  url: `${origin}/icon-512.png`,
                },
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
    title: 'Tin tức AI · Radar Công Nghệ (T-Radar)',
    description: 'Xem bản tin chi tiết trên Radar Công Nghệ (T-Radar).',
    imageUrl: fallbackImage,
    canonicalUrl,
    redirectUrl,
    siteName: 'Radar Công Nghệ · T-Radar',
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
  return handleNewsShareRequest(request);
}
