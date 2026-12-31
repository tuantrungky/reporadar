import { PublicDigestSnapshotSchema, PublicUiPolicySchema } from './_lib/schema.js';
import { readStorageJson } from './_lib/storage.js';

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const rawDate = (url.searchParams.get('date') || 'latest').trim();

  if (rawDate !== 'latest' && !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    return new Response(
      JSON.stringify({ error: 'Invalid date parameter (expected latest or YYYY-MM-DD)' }),
      {
        status: 400,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      },
    );
  }

  const pathname =
    rawDate === 'latest' ? 'digest/latest.json' : `digest/archive/${rawDate}.json`;

  try {
    const [rawEdition, rawPolicy] = await Promise.all([
      readStorageJson(pathname),
      readStorageJson('config/ui-policy.json').catch(() => null),
    ]);
    if (!rawEdition) {
      return new Response(JSON.stringify({ empty: true, edition: null }), {
        status: rawDate === 'latest' ? 200 : 404,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120',
        },
      });
    }

    const parsed = PublicDigestSnapshotSchema.parse(rawEdition);

    if (rawPolicy) {
      const parsedPolicy = PublicUiPolicySchema.safeParse(rawPolicy);
      if (parsedPolicy.success) {
        parsed.ui_flags = parsedPolicy.data;
      }
    }

    return new Response(JSON.stringify({ empty: false, edition: parsed }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
      },
    });
  } catch {
    return new Response(
      JSON.stringify({
        empty: true,
        edition: null,
        error: 'Failed to load edition',
      }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      },
    );
  }
}
