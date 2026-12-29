import { list } from '@vercel/blob';

export async function GET(): Promise<Response> {
  try {
    const pathname = 'weekly/latest.json';
    const listing = await list({ prefix: pathname, limit: 5 });
    const blob = listing.blobs.find((b) => b.pathname === pathname);
    if (!blob) {
      return new Response(JSON.stringify({ empty: true, snapshot: null }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300',
        },
      });
    }
    const res = await fetch(blob.url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Blob HTTP ${res.status}`);
    const snapshot = await res.json();
    return new Response(JSON.stringify({ empty: false, snapshot }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
      },
    });
  } catch {
    return new Response(JSON.stringify({ empty: true, snapshot: null }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
      },
    });
  }
}
