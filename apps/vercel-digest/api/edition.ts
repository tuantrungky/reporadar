import { list } from '@vercel/blob';
import { PublicDigestSnapshotSchema, PublicUiPolicySchema } from './_lib/schema.js';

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
    const [listing, policyListing] = await Promise.all([
      list({ prefix: pathname, limit: 5 }),
      list({ prefix: 'config/ui-policy.json', limit: 3 }).catch(() => ({ blobs: [] })),
    ]);
    const blob = listing.blobs.find((b) => b.pathname === pathname);
    if (!blob) {
      return new Response(JSON.stringify({ empty: true, edition: null }), {
        status: rawDate === 'latest' ? 200 : 404,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120',
        },
      });
    }

    const res = await fetch(blob.url, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`Blob HTTP ${res.status}`);
    }
    const parsed = PublicDigestSnapshotSchema.parse(await res.json());

    const policyBlob = policyListing.blobs.find((b) => b.pathname === 'config/ui-policy.json');
    if (policyBlob) {
      try {
        const policyRes = await fetch(policyBlob.url, { cache: 'no-store' });
        if (policyRes.ok) {
          const parsedPolicy = PublicUiPolicySchema.safeParse(await policyRes.json());
          if (parsedPolicy.success) {
            parsed.ui_flags = parsedPolicy.data;
          }
        }
      } catch {
        // Fall back silently to ui_flags embedded in the snapshot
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
