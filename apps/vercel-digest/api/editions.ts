import { PublicDigestEditionIndexSchema } from './_lib/schema.js';
import { readStorageJson } from './_lib/storage.js';

export async function GET(): Promise<Response> {
  try {
    const rawIndex = await readStorageJson('digest/index.json');
    if (!rawIndex) {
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

    const parsed = PublicDigestEditionIndexSchema.parse(rawIndex);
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
