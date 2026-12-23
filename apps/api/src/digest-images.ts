import type Database from 'better-sqlite3';
import { extractBestImages, getOwnerAvatarUrl } from '../../../worker/digest/images.js';

const CANDIDATE_BRANCHES = ['HEAD', 'main', 'master'] as const;

async function fetchRawReadmeText(
  fullName: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ text: string; branch: string } | null> {
  for (const branch of CANDIDATE_BRANCHES) {
    for (const filename of ['README.md', 'readme.md']) {
      try {
        const res = await fetchImpl(
          `https://raw.githubusercontent.com/${fullName}/${branch}/${filename}`,
          {
            headers: { 'User-Agent': 'GoodAIList-Daily-Radar/1.0' },
            signal: AbortSignal.timeout(5000),
          },
        );
        if (res.ok) {
          const text = await res.text();
          if (text) return { text, branch: branch === 'HEAD' ? 'main' : branch };
        }
      } catch {
        // try next fallback
      }
    }
  }
  return null;
}

export function saveRepoPreviewImage(
  db: Database.Database,
  fullName: string,
  previewImageUrl: string,
  isHero: boolean,
): void {
  db.prepare(`
    UPDATE goodailist_cache
    SET preview_image_url = ?, is_hero_image = ?
    WHERE full_name = ?
  `).run(previewImageUrl, isHero ? 1 : 0, fullName);

  const repo = db.prepare('SELECT id FROM repos WHERE full_name = ?').get(fullName) as
    | { id: string }
    | undefined;
  if (!repo) return;

  const latest = db
    .prepare(
      'SELECT id, structured_json FROM repo_analyses WHERE repo_id = ? ORDER BY created_at DESC LIMIT 1',
    )
    .get(repo.id) as { id: string; structured_json: string } | undefined;
  if (!latest) return;

  try {
    const structured = JSON.parse(latest.structured_json) as Record<string, unknown>;
    const rawMeta = (structured.raw_metadata_snapshot as Record<string, unknown> | undefined) ?? {};
    structured.raw_metadata_snapshot = {
      ...rawMeta,
      preview_image_url: previewImageUrl,
      is_hero_image: isHero,
    };
    db.prepare('UPDATE repo_analyses SET structured_json = ? WHERE id = ?').run(
      JSON.stringify(structured),
      latest.id,
    );
  } catch {
    // ignore malformed json
  }
}

export async function refreshDigestImages(
  db: Database.Database,
  options: { limit?: number; fetchImpl?: typeof fetch } = {},
): Promise<{ processed: number; heroesFound: number }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const limit = Math.max(1, Math.min(30, options.limit ?? 15));

  const targets = db
    .prepare(`
      SELECT full_name FROM (
        SELECT c.full_name, c.rank AS sort_rank, 0 AS prio
        FROM goodailist_cache c
        ORDER BY c.rank ASC
        LIMIT 10
      )
      UNION
      SELECT r.full_name FROM repos r
      WHERE r.user_status = 'watchlist'
      LIMIT ?
    `)
    .all(limit) as Array<{ full_name: string }>;

  const uniqueNames = Array.from(new Set(targets.map((t) => t.full_name)));
  let processed = 0;
  let heroesFound = 0;
  const concurrency = 4;

  for (let i = 0; i < uniqueNames.length; i += concurrency) {
    const batch = uniqueNames.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (fullName) => {
        const readme = await fetchRawReadmeText(fullName, fetchImpl);
        if (readme) {
          const best = extractBestImages(readme.text, fullName, readme.branch);
          const url = best.heroImageUrl ?? best.avatarUrl;
          saveRepoPreviewImage(db, fullName, url, best.isHero);
          if (best.isHero) heroesFound += 1;
        } else {
          saveRepoPreviewImage(db, fullName, getOwnerAvatarUrl(fullName), false);
        }
        processed += 1;
      }),
    );
  }

  return { processed, heroesFound };
}
