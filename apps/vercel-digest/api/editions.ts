import { list } from '@vercel/blob';
import { PublicDigestEditionIndexSchema } from './_lib/schema.js';

export async function GET(): Promise<Response> {
  try {
    const listing = await list({ prefix: 'digest/index.json', limit: 5 });
    const indexBlob = listing.blobs.find((b) => b.pathname === 'digest/index.json');
    if (!indexBlob) {
      return new Response(
        JSON.stringify({ updated_at: null, editions: [], empty: true }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
          },
        },
      );
    }

    const res = await fetch(indexBlob.url, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`Blob HTTP ${res.status}`);
    }
    const parsed = PublicDigestEditionIndexSchema.parse(await res.json());
    return new Response(JSON.stringify({ ...parsed, empty: parsed.editions.length === 0 }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
      },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        updated_at: null,
        editions: [],
        empty: true,
        error: err instanceof Error ? err.message : 'Unable to read editions index',
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }
}
