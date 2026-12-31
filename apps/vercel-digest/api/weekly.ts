import { readStorageJson } from './_lib/storage.js';

export async function GET(): Promise<Response> {
  try {
    const snapshot = await readStorageJson('weekly/latest.json');
    if (!snapshot) {
      return new Response(JSON.stringify({ empty: true, snapshot: null }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300',
        },
      });
    }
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
