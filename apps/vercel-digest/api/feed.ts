import { escapeXml, renderJsonFeed, renderRssFeedXml } from './_lib/rss.js';
import { PublicDigestSnapshotSchema } from './_lib/schema.js';
import { readStorageJson, readStorageText } from './_lib/storage.js';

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

export async function GET(request: Request): Promise<Response> {
  const baseUrl = getOrigin(request);
  const url = new URL(request.url);
  const format = (url.searchParams.get('format') || '').trim().toLowerCase();

  if (format === 'json') {
    const jsonHeaders = {
      'Content-Type': 'application/feed+json; charset=utf-8',
      'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
    };
    try {
      const rawLatest = await readStorageJson('digest/latest.json');
      if (rawLatest) {
        const parsed = PublicDigestSnapshotSchema.parse(rawLatest);
        return new Response(JSON.stringify(renderJsonFeed(parsed, baseUrl), null, 2), {
          status: 200,
          headers: jsonHeaders,
        });
      }
      return new Response(
        JSON.stringify(
          {
            version: 'https://jsonfeed.org/version/1.1',
            title: 'Radar Công Nghệ (T-Radar) · Repo AI nổi bật',
            home_page_url: `${baseUrl}/`,
            feed_url: `${baseUrl}/feed.json`,
            description: 'Bản tin công nghệ và AI hằng ngày trên Radar Công Nghệ (T-Radar).',
            language: 'vi',
            icon: `${baseUrl}/icon-512.png`,
            favicon: `${baseUrl}/icon.svg`,
            items: [],
          },
          null,
          2,
        ),
        { status: 200, headers: jsonHeaders },
      );
    } catch (err) {
      return new Response(
        JSON.stringify({ error: err instanceof Error ? err.message : 'Failed to load JSON feed' }),
        {
          status: 500,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        },
      );
    }
  }

  const headers = {
    'Content-Type': 'application/rss+xml; charset=utf-8',
    'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
  };

  try {
    const xml = await readStorageText('digest/feed.xml');
    if (xml) {
      return new Response(xml, { status: 200, headers });
    }

    const rawLatest = await readStorageJson('digest/latest.json');
    if (rawLatest) {
      const parsed = PublicDigestSnapshotSchema.parse(rawLatest);
      return new Response(renderRssFeedXml(parsed, baseUrl), { status: 200, headers });
    }

    const emptyXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">',
      '  <channel>',
      '    <title>Radar Công Nghệ (T-Radar) · Repo AI nổi bật</title>',
      `    <link>${escapeXml(`${baseUrl}/`)}</link>`,
      '    <description>Bản tin công nghệ và AI hằng ngày trên Radar Công Nghệ (T-Radar).</description>',
      '    <language>vi</language>',
      `    <atom:link href="${escapeXml(`${baseUrl}/feed.xml`)}" rel="self" type="application/rss+xml" />`,
      '  </channel>',
      '</rss>',
      '',
    ].join('\n');
    return new Response(emptyXml, { status: 200, headers });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Failed to load RSS feed' }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      },
    );
  }
}
