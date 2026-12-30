import { list } from '@vercel/blob';
import {
  escapeNewsXml,
  PublicNewsEditionIndexSchema,
  PublicNewsSnapshotSchema,
  renderNewsJsonFeed,
  renderNewsRssFeedXml,
} from './_lib/news-schema.js';
import { resolveSafeOrigin } from './_lib/origin.js';

export interface NewsHandlerDeps {
  listBlobs?: typeof list;
  fetchImpl?: typeof fetch;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const RSS_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=600';
const SNAPSHOT_CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=300';

function getOrigin(request: Request): string {
  return resolveSafeOrigin(request);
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

    if (format === 'jsonfeed') {
      const origin = getOrigin(request);
      const feedHeaders = {
        'Content-Type': 'application/feed+json; charset=utf-8',
        'Cache-Control': RSS_CACHE_CONTROL,
      };
      const latestText = await readBlobText('news/latest.json', listFn, fetchFn);
      if (latestText) {
        const parsed = PublicNewsSnapshotSchema.safeParse(JSON.parse(latestText));
        if (parsed.success) {
          return new Response(JSON.stringify(renderNewsJsonFeed(parsed.data, origin), null, 2), {
            status: 200,
            headers: feedHeaders,
          });
        }
      }
      return new Response(
        JSON.stringify(
          {
            version: 'https://jsonfeed.org/version/1.1',
            title: 'Radar Công Nghệ (T-Radar) · Tin tức Công nghệ & AI',
            home_page_url: `${origin}/?view=news`,
            feed_url: `${origin}/news-feed.json`,
            description: 'Bản tin AI và công nghệ tổng hợp trên Radar Công Nghệ (T-Radar).',
            language: 'vi',
            icon: `${origin}/icon-512.png`,
            favicon: `${origin}/icon.svg`,
            items: [],
          },
          null,
          2,
        ),
        { status: 200, headers: feedHeaders },
      );
    }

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
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">',
        '  <channel>',
        '    <title>Radar Công Nghệ (T-Radar) · Tin tức Công nghệ &amp; AI</title>',
        `    <link>${escapeNewsXml(`${origin}/?view=news`)}</link>`,
        '    <description>Bản tin AI và công nghệ tổng hợp hằng ngày trên Radar Công Nghệ (T-Radar).</description>',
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
  } catch {
    return new Response(
      JSON.stringify({
        empty: true,
        news: null,
        error: 'Failed to load news',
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
