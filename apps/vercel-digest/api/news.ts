import { list } from '@vercel/blob';
import {
  escapeNewsXml,
  PublicNewsEditionIndexSchema,
  PublicNewsSnapshotSchema,
  renderNewsRssFeedXml,
} from './_lib/news-schema.js';

export interface NewsHandlerDeps {
  listBlobs?: typeof list;
  fetchImpl?: typeof fetch;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const RSS_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=600';
const SNAPSHOT_CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=300';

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

async function readBlobText(
  pathname: string,
  listFn: typeof list,
  fetchFn: typeof fetch,
): Promise<string | null> {
  const listing = await listFn({ prefix: pathname, limit: 5 });
  const blob = listing.blobs.find((b) => b.pathname === pathname);
  if (!blob) return null;
  const res = await fetchFn(blob.url, { cache: 'no-store' });
  if (!res.ok) return null;
  return res.text();
}

export async function handleNewsGetRequest(
  request: Request,
  deps: NewsHandlerDeps = {},
): Promise<Response> {
  const listFn = deps.listBlobs ?? list;
  const fetchFn = deps.fetchImpl ?? fetch;

  try {
    const url = new URL(request.url);
    const format = (url.searchParams.get('format') || '').trim().toLowerCase();

    if (format === 'rss') {
      const origin = getOrigin(request);
      const rssHeaders = {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': RSS_CACHE_CONTROL,
      };
      const feedXml = await readBlobText('news/feed.xml', listFn, fetchFn);
      if (feedXml && feedXml.includes('<rss')) {
        return new Response(feedXml, { status: 200, headers: rssHeaders });
      }
      const latestText = await readBlobText('news/latest.json', listFn, fetchFn);
      if (latestText) {
        const parsed = PublicNewsSnapshotSchema.safeParse(JSON.parse(latestText));
        if (parsed.success) {
          return new Response(renderNewsRssFeedXml(parsed.data, origin), {
            status: 200,
            headers: rssHeaders,
          });
        }
      }
      const emptyXml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
        '  <channel>',
        '    <title>Báo sáng Công nghệ · Tin tức AI</title>',
        `    <link>${escapeNewsXml(`${origin}/?view=news`)}</link>`,
        '    <description>Bản tin AI tổng hợp hằng ngày.</description>',
        '    <language>vi</language>',
        `    <atom:link href="${escapeNewsXml(`${origin}/news-feed.xml`)}" rel="self" type="application/rss+xml" />`,
        '  </channel>',
        '</rss>',
        '',
      ].join('\n');
      return new Response(emptyXml, { status: 200, headers: rssHeaders });
    }

    if (url.searchParams.get('index') === 'true') {
      const indexText = await readBlobText('news/index.json', listFn, fetchFn);
      if (indexText) {
        const parsed = PublicNewsEditionIndexSchema.safeParse(JSON.parse(indexText));
        if (parsed.success) {
          return new Response(JSON.stringify(parsed.data), {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': RSS_CACHE_CONTROL,
            },
          });
        }
      }
      return new Response(JSON.stringify({ updated_at: null, editions: [] }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': RSS_CACHE_CONTROL,
        },
      });
    }

    const rawDate = (url.searchParams.get('date') || 'latest').trim();
    if (rawDate !== 'latest' && !DATE_PATTERN.test(rawDate)) {
      return new Response(
        JSON.stringify({ error: 'Invalid date parameter (expected latest or YYYY-MM-DD)' }),
        {
          status: 400,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        },
      );
    }

    const pathname = rawDate === 'latest' ? 'news/latest.json' : `news/archive/${rawDate}.json`;
    const text = await readBlobText(pathname, listFn, fetchFn);
    if (!text) {
      return new Response(JSON.stringify({ empty: true, news: null }), {
        status: rawDate === 'latest' ? 200 : 404,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': SNAPSHOT_CACHE_CONTROL,
        },
      });
    }

    const parsed = PublicNewsSnapshotSchema.parse(JSON.parse(text));
    return new Response(JSON.stringify({ empty: false, news: parsed }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': SNAPSHOT_CACHE_CONTROL,
      },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        empty: true,
        news: null,
        error: err instanceof Error ? err.message : 'Failed to load news',
      }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      },
    );
  }
}

export async function GET(request: Request): Promise<Response> {
  return handleNewsGetRequest(request);
}
