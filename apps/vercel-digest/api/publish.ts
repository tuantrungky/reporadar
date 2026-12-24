import { list, put } from '@vercel/blob';
import { safeCompareBearerToken } from './_lib/auth.js';
import { renderRssFeedXml } from './_lib/rss.js';
import {
  PublicDigestEditionIndexSchema,
  PublicDigestSnapshotSchema,
  type PublicDigestEditionSummary,
} from './_lib/schema.js';

const MAX_PUBLISH_BYTES = 2 * 1024 * 1024; // 2 MB

export interface PublishHandlerDeps {
  publishToken?: string;
  putBlob?: typeof put;
  listBlobs?: typeof list;
  fetchImpl?: typeof fetch;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export async function handlePublishRequest(
  request: Request,
  deps: PublishHandlerDeps = {},
): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method Not Allowed' }, 405);
  }

  const expectedToken = deps.publishToken ?? process.env.PUBLISH_TOKEN;
  if (!expectedToken?.trim()) {
    return jsonResponse({ ok: false, error: 'PUBLISH_TOKEN is not configured' }, 503);
  }

  if (!safeCompareBearerToken(request.headers.get('authorization'), expectedToken)) {
    return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  }

  const contentLengthRaw = request.headers.get('content-length');
  if (contentLengthRaw) {
    const contentLength = Number.parseInt(contentLengthRaw, 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_PUBLISH_BYTES) {
      return jsonResponse({ ok: false, error: 'Payload exceeds 2MB limit' }, 413);
    }
  }

  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_PUBLISH_BYTES) {
    return jsonResponse({ ok: false, error: 'Payload exceeds 2MB limit' }, 413);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const validated = PublicDigestSnapshotSchema.safeParse(parsedJson);
  if (!validated.success) {
    return jsonResponse(
      { ok: false, error: 'Snapshot validation failed', details: validated.error.flatten() },
      400,
    );
  }

  const snapshot = validated.data;
  const archivePath = `digest/archive/${snapshot.edition_date}.json`;
  const latestPath = 'digest/latest.json';
  const indexPath = 'digest/index.json';
  const feedPath = 'digest/feed.xml';

  const putFn = deps.putBlob ?? put;
  const listFn = deps.listBlobs ?? list;
  const fetchFn = deps.fetchImpl ?? fetch;

  let baseUrl = 'https://reporadar.vercel.app';
  try {
    const reqUrl = new URL(request.url);
    const proto = request.headers.get('x-forwarded-proto') || reqUrl.protocol.replace(/:$/, '') || 'https';
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || reqUrl.host;
    if (host) baseUrl = `${proto}://${host}`;
  } catch {
    // keep default baseUrl
  }

  const serializedSnapshot = JSON.stringify(snapshot);
  const rssXml = renderRssFeedXml(snapshot, baseUrl);
  const putOpts = {
    access: 'public' as const,
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: 'application/json; charset=utf-8',
  };
  const feedPutOpts = {
    ...putOpts,
    contentType: 'application/rss+xml; charset=utf-8',
  };

  const [archiveBlob] = await Promise.all([
    putFn(archivePath, serializedSnapshot, putOpts),
    putFn(latestPath, serializedSnapshot, putOpts),
    putFn(feedPath, rssXml, feedPutOpts),
  ]);

  let existingEditions: PublicDigestEditionSummary[] = [];
  try {
    const listing = await listFn({ prefix: indexPath, limit: 5 });
    const indexBlob = listing.blobs.find((b) => b.pathname === indexPath);
    if (indexBlob) {
      const idxRes = await fetchFn(indexBlob.url, { cache: 'no-store' });
      if (idxRes.ok) {
        const parsedIdx = PublicDigestEditionIndexSchema.safeParse(await idxRes.json());
        if (parsedIdx.success) {
          existingEditions = parsedIdx.data.editions;
        }
      }
    }
  } catch {
    // Start fresh index if reading fails
  }

  const leadHeadline =
    snapshot.top10_goodailist[0]?.full_name ||
    snapshot.featured_analyzed[0]?.full_name ||
    `Báo sáng ${snapshot.edition_date}`;

  const summary: PublicDigestEditionSummary = {
    date: snapshot.edition_date,
    published_at: snapshot.published_at,
    archive_url: archiveBlob.url,
    top10_analyzed_count: snapshot.stats.top10_analyzed_count,
    fit_high_count: snapshot.stats.fit_high_count,
    new_count: snapshot.stats.new_count,
    headline: leadHeadline,
  };

  const mergedMap = new Map<string, PublicDigestEditionSummary>();
  for (const item of existingEditions) {
    mergedMap.set(item.date, item);
  }
  mergedMap.set(summary.date, summary);

  const nextEditions = Array.from(mergedMap.values())
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 60);

  const nextIndex = PublicDigestEditionIndexSchema.parse({
    updated_at: snapshot.published_at,
    editions: nextEditions,
  });

  await putFn(indexPath, JSON.stringify(nextIndex), putOpts);

  return jsonResponse({
    ok: true,
    edition_date: snapshot.edition_date,
    published_at: snapshot.published_at,
    archive_url: archiveBlob.url,
  });
}

export async function POST(request: Request): Promise<Response> {
  return handlePublishRequest(request);
}
