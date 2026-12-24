import { list } from '@vercel/blob';
import { PublicNewsSnapshotSchema } from './_lib/news-schema.js';
import { buildSharePreviewHtml } from './share.js';

export interface NewsShareDeps {
  listBlobs?: typeof list;
  fetchImpl?: typeof fetch;
}

const ID_PATTERN = /^[A-Za-z0-9_-]{3,80}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function getOrigin(request: Request): string {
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

export async function handleNewsShareRequest(
  request: Request,
  deps: NewsShareDeps = {},
): Promise<Response> {
  const url = new URL(request.url);
  const origin = getOrigin(request);
  const id = (url.searchParams.get('id') || '').trim();
  const rawDate = (url.searchParams.get('date') || '').trim();
  const validDate = DATE_PATTERN.test(rawDate) ? rawDate : '';
  const fallbackImage = `${origin}/icon-512.png`;

  if (!ID_PATTERN.test(id)) {
    const html = buildSharePreviewHtml({
      title: 'Báo sáng Công nghệ · Tin tức AI',
      description: 'Bản tin tổng hợp tin tức AI bằng tiếng Việt.',
      imageUrl: fallbackImage,
      canonicalUrl: `${origin}/?view=news`,
      redirectUrl: '/?view=news',
      siteName: 'Báo sáng Công nghệ · Tin tức AI',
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
            siteName: 'Báo sáng Công nghệ · Tin tức AI',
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
    title: 'Tin tức AI · Báo sáng Công nghệ',
    description: 'Xem bản tin chi tiết trên Báo sáng Công nghệ.',
    imageUrl: fallbackImage,
    canonicalUrl,
    redirectUrl,
    siteName: 'Báo sáng Công nghệ · Tin tức AI',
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
