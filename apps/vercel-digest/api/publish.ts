import { safeCompareBearerToken } from './_lib/auth.js';
import { resolveSafeOrigin } from './_lib/origin.js';
import {
  readStorageJson,
  writeStorageText,
  type StorageDeps,
} from './_lib/storage.js';
import {
  computeNewsClusterFingerprint,
  PublicNewsEditionIndexSchema,
  PublicNewsSnapshotSchema,
  renderNewsRssFeedXml,
  type PublicNewsCluster,
  type PublicNewsEditionSummary,
  type PublicNewsSnapshot,
} from './_lib/news-schema.js';
import { renderRssFeedXml } from './_lib/rss.js';
import {
  PublicDigestEditionIndexSchema,
  PublicDigestSnapshotSchema,
  PublicUiPolicySchema,
  type PublicDigestEditionSummary,
} from './_lib/schema.js';

const MAX_PUBLISH_BYTES = 4 * 1024 * 1024; // 4 MB (under Vercel 4.5MB serverless limit)

export interface PublishHandlerDeps extends StorageDeps {
  publishToken?: string;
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

  const expectedToken = deps.publishToken ?? deps.env?.PUBLISH_TOKEN ?? process.env.PUBLISH_TOKEN;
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
      return jsonResponse({ ok: false, error: 'Payload exceeds 4MB limit' }, 413);
    }
  }

  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_PUBLISH_BYTES) {
    return jsonResponse({ ok: false, error: 'Payload exceeds 4MB limit' }, 413);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const storageDeps: StorageDeps = {
    listBlobs: deps.listBlobs,
    putBlob: deps.putBlob,
    fetchImpl: deps.fetchImpl,
    env: deps.env,
  };

  const baseUrl = resolveSafeOrigin(request);

  const jsonContentType = 'application/json; charset=utf-8';
  const rssContentType = 'application/rss+xml; charset=utf-8';

  if (
    parsedJson &&
    typeof parsedJson === 'object' &&
    !Array.isArray(parsedJson) &&
    (parsedJson as { kind?: unknown }).kind === 'ui_policy'
  ) {
    const validatedPolicy = PublicUiPolicySchema.safeParse(
      (parsedJson as { policy?: unknown }).policy,
    );
    if (!validatedPolicy.success) {
      return jsonResponse(
        { ok: false, error: 'UI policy validation failed', details: validatedPolicy.error.flatten() },
        400,
      );
    }
    const updatedAt = validatedPolicy.data.updated_at || new Date().toISOString();
    const policyPayload = { ...validatedPolicy.data, updated_at: updatedAt };
    const wRes = await writeStorageText(
      'config/ui-policy.json',
      JSON.stringify(policyPayload),
      { contentType: jsonContentType },
      storageDeps,
    );
    return jsonResponse({ ok: true, kind: 'ui_policy', updated_at: updatedAt, storage: wRes.backend });
  }

  if (
    parsedJson &&
    typeof parsedJson === 'object' &&
    !Array.isArray(parsedJson) &&
    (parsedJson as { kind?: unknown }).kind === 'weekly'
  ) {
    const snap = (parsedJson as { snapshot?: unknown }).snapshot as
      | { schema_version?: number; period?: { to?: string }; editions?: Record<string, unknown> }
      | undefined;
    if (!snap || snap.schema_version !== 1 || !snap.editions || typeof snap.editions !== 'object') {
      return jsonResponse({ ok: false, error: 'Weekly snapshot validation failed' }, 400);
    }
    const serialized = JSON.stringify(snap);
    const weeklyDate = typeof snap.period?.to === 'string' && /^\d{4}-\d{2}-\d{2}/.test(snap.period.to)
      ? snap.period.to.slice(0, 10)
      : new Date().toISOString().slice(0, 10);
    const [latestRes] = await Promise.all([
      writeStorageText('weekly/latest.json', serialized, { contentType: jsonContentType }, storageDeps),
      writeStorageText(`weekly/archive/${weeklyDate}.json`, serialized, { contentType: jsonContentType }, storageDeps),
    ]);
    return jsonResponse({ ok: true, kind: 'weekly', edition_date: weeklyDate, storage: latestRes.backend });
  }

  if (
    parsedJson &&
    typeof parsedJson === 'object' &&
    !Array.isArray(parsedJson) &&
    (parsedJson as { kind?: unknown }).kind === 'news'
  ) {
    const validatedNews = PublicNewsSnapshotSchema.safeParse(
      (parsedJson as { snapshot?: unknown }).snapshot,
    );
    if (!validatedNews.success) {
      return jsonResponse(
        { ok: false, error: 'News snapshot validation failed' },
        400,
      );
    }

    const incomingSnapshot = validatedNews.data;
    const newsArchivePath = `news/archive/${incomingSnapshot.edition_date}.json`;
    const newsLatestPath = 'news/latest.json';
    const newsIndexPath = 'news/index.json';
    const newsFeedPath = 'news/feed.xml';

    // Load current live news snapshot so identical clusters are skipped and
    // re-analyzed/deep-dived clusters cleanly replace their previous version.
    let existingLatest: PublicNewsSnapshot | null = null;
    try {
      const rawLatest = await readStorageJson(newsLatestPath, storageDeps);
      if (rawLatest) {
        const parsedLatest = PublicNewsSnapshotSchema.safeParse(rawLatest);
        if (parsedLatest.success) {
          existingLatest = parsedLatest.data;
        }
      }
    } catch {
      // Fail-safe: treat as first publish if reading existing snapshot fails.
    }

    const existingById = new Map<string, PublicNewsCluster>();
    const existingFingerprintById = new Map<string, string>();
    if (existingLatest) {
      for (const prev of existingLatest.clusters) {
        existingById.set(prev.id, prev);
        existingFingerprintById.set(prev.id, computeNewsClusterFingerprint(prev));
      }
    }

    let added = 0;
    let updated = 0;
    let unchanged = 0;
    const incomingIds = new Set<string>();
    const mergedClusters: PublicNewsCluster[] = [];

    for (const cluster of incomingSnapshot.clusters) {
      incomingIds.add(cluster.id);
      const prev = existingById.get(cluster.id);
      if (!prev) {
        added += 1;
        mergedClusters.push(cluster);
        continue;
      }
      const prevFp = existingFingerprintById.get(cluster.id);
      const nextFp = computeNewsClusterFingerprint(cluster);
      if (prevFp === nextFp) {
        unchanged += 1;
        // Preserve existing identical object verbatim (no churn).
        mergedClusters.push(prev);
      } else {
        updated += 1;
        mergedClusters.push(cluster);
      }
    }

    let removed = 0;
    if (existingLatest) {
      for (const prevId of existingById.keys()) {
        if (!incomingIds.has(prevId)) removed += 1;
      }
    }

    if (existingLatest !== null && added === 0 && updated === 0 && removed === 0) {
      return jsonResponse({
        ok: true,
        kind: 'news',
        edition_date: existingLatest.edition_date,
        published_at: existingLatest.published_at,
        count: existingLatest.stats.total,
        added: 0,
        updated: 0,
        unchanged,
        removed: 0,
        skipped: true,
      });
    }

    mergedClusters.sort((a, b) => {
      if (b.importance_score !== a.importance_score) {
        return b.importance_score - a.importance_score;
      }
      return b.updated_at.localeCompare(a.updated_at);
    });

    const newsSnapshot: PublicNewsSnapshot = PublicNewsSnapshotSchema.parse({
      ...incomingSnapshot,
      stats: {
        total: mergedClusters.length,
        articles: mergedClusters.filter((c) => c.primary_media_type !== 'video').length,
        videos: mergedClusters.filter((c) => c.primary_media_type === 'video').length,
        official_count: mergedClusters.filter((c) => c.trust_level === 'official').length,
      },
      clusters: mergedClusters,
    });

    const serializedNews = JSON.stringify(newsSnapshot);
    const newsRssXml = renderNewsRssFeedXml(newsSnapshot, baseUrl);
    const newsArchiveFallbackUrl = `${baseUrl}/api/news?date=${encodeURIComponent(newsSnapshot.edition_date)}`;

    const [newsArchiveWrite] = await Promise.all([
      writeStorageText(
        newsArchivePath,
        serializedNews,
        { contentType: jsonContentType, fallbackUrl: newsArchiveFallbackUrl },
        storageDeps,
      ),
      writeStorageText(newsLatestPath, serializedNews, { contentType: jsonContentType }, storageDeps),
      writeStorageText(newsFeedPath, newsRssXml, { contentType: rssContentType }, storageDeps),
    ]);

    let existingNewsEditions: PublicNewsEditionSummary[] = [];
    try {
      const rawIdx = await readStorageJson(newsIndexPath, storageDeps);
      if (rawIdx) {
        const parsedIdx = PublicNewsEditionIndexSchema.safeParse(rawIdx);
        if (parsedIdx.success) {
          existingNewsEditions = parsedIdx.data.editions;
        }
      }
    } catch {
      // Start fresh news index if reading fails
    }

    const newsSummary: PublicNewsEditionSummary = {
      date: newsSnapshot.edition_date,
      published_at: newsSnapshot.published_at,
      archive_url: newsArchiveWrite.url,
      total: newsSnapshot.stats.total,
      headline: newsSnapshot.clusters[0]?.headline_vi || `Tin tức AI ${newsSnapshot.edition_date}`,
    };

    const mergedNewsMap = new Map<string, PublicNewsEditionSummary>();
    for (const item of existingNewsEditions) {
      mergedNewsMap.set(item.date, item);
    }
    mergedNewsMap.set(newsSummary.date, newsSummary);

    const nextNewsEditions = Array.from(mergedNewsMap.values())
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 60);

    const nextNewsIndex = PublicNewsEditionIndexSchema.parse({
      updated_at: newsSnapshot.published_at,
      editions: nextNewsEditions,
    });

    await writeStorageText(
      newsIndexPath,
      JSON.stringify(nextNewsIndex),
      { contentType: jsonContentType },
      storageDeps,
    );

    return jsonResponse({
      ok: true,
      kind: 'news',
      edition_date: newsSnapshot.edition_date,
      published_at: newsSnapshot.published_at,
      archive_url: newsArchiveWrite.url,
      count: newsSnapshot.stats.total,
      added,
      updated,
      unchanged,
      removed,
      skipped: false,
      storage: newsArchiveWrite.backend,
    });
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

  const serializedSnapshot = JSON.stringify(snapshot);
  const rssXml = renderRssFeedXml(snapshot, baseUrl);
  const digestArchiveFallbackUrl = `${baseUrl}/api/edition?date=${encodeURIComponent(snapshot.edition_date)}`;

  const digestWrites: Promise<unknown>[] = [
    writeStorageText(
      archivePath,
      serializedSnapshot,
      { contentType: jsonContentType, fallbackUrl: digestArchiveFallbackUrl },
      storageDeps,
    ),
    writeStorageText(latestPath, serializedSnapshot, { contentType: jsonContentType }, storageDeps),
    writeStorageText(feedPath, rssXml, { contentType: rssContentType }, storageDeps),
  ];
  if (snapshot.ui_flags) {
    digestWrites.push(
      writeStorageText(
        'config/ui-policy.json',
        JSON.stringify({ ...snapshot.ui_flags, updated_at: snapshot.published_at }),
        { contentType: jsonContentType },
        storageDeps,
      ),
    );
  }
  const [archiveWrite] = (await Promise.all(digestWrites)) as [
    Awaited<ReturnType<typeof writeStorageText>>,
  ];

  let existingEditions: PublicDigestEditionSummary[] = [];
  try {
    const rawIdx = await readStorageJson(indexPath, storageDeps);
    if (rawIdx) {
      const parsedIdx = PublicDigestEditionIndexSchema.safeParse(rawIdx);
      if (parsedIdx.success) {
        existingEditions = parsedIdx.data.editions;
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
    archive_url: archiveWrite.url,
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

  await writeStorageText(
    indexPath,
    JSON.stringify(nextIndex),
    { contentType: jsonContentType },
    storageDeps,
  );

  return jsonResponse({
    ok: true,
    edition_date: snapshot.edition_date,
    published_at: snapshot.published_at,
    archive_url: archiveWrite.url,
    storage: archiveWrite.backend,
  });
}

export async function POST(request: Request): Promise<Response> {
  return handlePublishRequest(request);
}
