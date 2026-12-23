import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { runAnalyzerChain, type AnalyzerChainConfig } from '../analyzers/chain.js';
import type { ExistingRadarSummary } from '../analyzers/strata.js';
import { crawlGoodAIList } from '../crawler/goodailist.js';
import { CircuitBreakerError } from '../crawler/parser.js';
import { extractBestImages } from '../digest/images.js';
import { GitHubClient } from '../github/client.js';
import { decideIncrementalAction } from '../incremental.js';
import { sendDigestNotification } from '../notify.js';
import type {
  AnalysisEngine,
  AnalysisMode,
  GoodAIListRow,
  RawMetadataSnapshot,
  RepoAnalysisStructured,
} from '../schemas.js';

export interface SyncPipelineConfig extends AnalyzerChainConfig {
  githubToken: string;
  goodailistMaxPages: number;
  goodailistIncludeNewOnly: boolean;
  goodailistMinRepos: number;
  checkTagsIfNoRelease: boolean;
  enableHermesNotify?: boolean;
  webhookUrl?: string;
  debugDir?: string;
}

export interface ExistingDbRepo {
  id: string;
  full_name: string;
  latest_release_tag: string | null;
  etag_repo: string | null;
  etag_release: string | null;
  rank: number;
  license: string;
  description: string;
}

export function loadExistingRadarSummaries(
  db: Database.Database,
  excludeFullName: string,
): ExistingRadarSummary[] {
  const rows = db
    .prepare(`
      SELECT
        r.full_name,
        r.category,
        r.artifact_type,
        COALESCE(
          (SELECT a.tldr FROM repo_analyses a WHERE a.repo_id = r.id ORDER BY a.created_at DESC LIMIT 1),
          r.description
        ) AS summary
      FROM repos r
      WHERE r.full_name != ? AND r.user_status != 'ignored'
      ORDER BY r.rank ASC, r.stars DESC
      LIMIT 20
    `)
    .all(excludeFullName) as Array<{
    full_name: string;
    category: string;
    artifact_type: string;
    summary: string;
  }>;

  return rows.map((r) => ({
    fullName: r.full_name,
    category: r.category,
    artifactType: r.artifact_type,
    summary: r.summary || '',
  }));
}

function attachRawMetadata(
  structured: RepoAnalysisStructured,
  rawMeta: RawMetadataSnapshot,
): RepoAnalysisStructured {
  return {
    ...structured,
    raw_metadata_snapshot: rawMeta,
  };
}

export async function runRealSyncPipeline(
  db: Database.Database,
  config: SyncPipelineConfig,
  trigger: 'cron' | 'manual' = 'manual',
) {
  const syncId = `sync-${crypto.randomUUID().slice(0, 8)}`;
  const startedAt = new Date().toISOString();

  db.prepare(`
    INSERT INTO sync_runs (
      id, trigger, status, scanned_count, new_count, new_release_count,
      unchanged_count, error_count, github_quota_remaining, notes, started_at, finished_at
    ) VALUES (?, ?, 'running', 0, 0, 0, 0, 0, NULL, '', ?, NULL)
  `).run(syncId, trigger, startedAt);

  const github = new GitHubClient({
    token: config.githubToken,
    checkTagsIfNoRelease: config.checkTagsIfNoRelease,
  });

  let scannedCount = 0;
  let newCount = 0;
  let newReleaseCount = 0;
  let unchangedCount = 0;
  let errorCount = 0;
  const notes: string[] = [];
  const highlights: Array<{ fullName: string; score: number; status: string }> = [];

  try {
    const crawlRes = await crawlGoodAIList({
      maxPages: config.goodailistMaxPages,
      includeNewOnly: config.goodailistIncludeNewOnly,
      minRepos: config.goodailistMinRepos,
      debugDir: config.debugDir,
      githubToken: config.githubToken,
    });

    scannedCount = crawlRes.rows.length;
    notes.push(`source=${crawlRes.source}`);

    for (const row of crawlRes.rows) {
      try {
        const outcome = await processCrawledRow(db, github, config, syncId, row);
        if (outcome.kind === 'new') {
          newCount += 1;
          if (outcome.score !== null) {
            highlights.push({ fullName: row.full_name, score: outcome.score, status: 'Mới' });
          }
        } else if (outcome.kind === 'new_release') {
          newReleaseCount += 1;
          if (outcome.score !== null) {
            highlights.push({ fullName: row.full_name, score: outcome.score, status: 'Release mới' });
          }
        } else {
          unchangedCount += 1;
        }
      } catch (err) {
        errorCount += 1;
        notes.push(`${row.full_name}: ${err instanceof Error ? err.message : 'error'}`);
      }
    }

    if (config.enableHermesNotify && config.webhookUrl && (newCount > 0 || newReleaseCount > 0)) {
      const notifyRes = await sendDigestNotification({
        webhookUrl: config.webhookUrl,
        scannedCount,
        newCount,
        newReleaseCount,
        highlights: highlights.sort((a, b) => b.score - a.score),
      });
      if (!notifyRes.ok && notifyRes.error) {
        notes.push(`notify: ${notifyRes.error}`);
      }
    }

    const status = errorCount === 0 ? 'ok' : scannedCount > errorCount ? 'partial' : 'failed';
    const finishedAt = new Date().toISOString();
    db.prepare(`
      UPDATE sync_runs
      SET status = ?, scanned_count = ?, new_count = ?, new_release_count = ?,
          unchanged_count = ?, error_count = ?, github_quota_remaining = ?,
          notes = ?, finished_at = ?
      WHERE id = ?
    `).run(
      status,
      scannedCount,
      newCount,
      newReleaseCount,
      unchangedCount,
      errorCount,
      github.quotaRemaining,
      notes.join('; ').slice(0, 1000),
      finishedAt,
      syncId,
    );
  } catch (err) {
    const isBreaker = err instanceof CircuitBreakerError;
    const msg = err instanceof Error ? err.message : 'Unknown sync error';
    const finishedAt = new Date().toISOString();

    db.prepare(`
      UPDATE sync_runs
      SET status = 'failed', scanned_count = ?, error_count = error_count + 1,
          github_quota_remaining = ?, notes = ?, finished_at = ?
      WHERE id = ?
    `).run(
      scannedCount,
      github.quotaRemaining,
      `${isBreaker ? 'parser_error: ' : ''}${msg}`.slice(0, 1000),
      finishedAt,
      syncId,
    );
  }

  return db.prepare('SELECT * FROM sync_runs WHERE id = ?').get(syncId);
}

async function processCrawledRow(
  db: Database.Database,
  github: GitHubClient,
  config: SyncPipelineConfig,
  syncRunId: string,
  row: GoodAIListRow,
): Promise<{ kind: 'new' | 'new_release' | 'unchanged'; score: number | null }> {
  const existing = db
    .prepare(
      'SELECT id, full_name, latest_release_tag, etag_repo, etag_release, rank, license, description FROM repos WHERE full_name = ?',
    )
    .get(row.full_name) as ExistingDbRepo | undefined;

  const metaRes = await github.fetchRepoMetadata(row.full_name, existing?.etag_repo);
  const relRes = await github.fetchLatestRelease(row.full_name, existing?.etag_release);

  const effectiveReleaseTag =
    relRes.status === 'not_modified' ? existing?.latest_release_tag ?? null : relRes.tag;

  const decision = decideIncrementalAction(
    existing
      ? {
          id: existing.id,
          full_name: existing.full_name,
          latest_release_tag: existing.latest_release_tag,
        }
      : null,
    effectiveReleaseTag,
  );

  const now = new Date().toISOString();
  const repoId = existing?.id ?? `repo-${row.full_name.replace(/[^a-zA-Z0-9_-]/g, '-').toLowerCase()}`;
  const description = metaRes.data?.description || row.description || existing?.description || '';
  const license = metaRes.data?.license || existing?.license || 'Unknown';
  const rankDelta = existing && existing.rank > 0 ? existing.rank - row.rank : 0;

  let enrichedStructured: RepoAnalysisStructured | null = null;
  let analysisEngine: AnalysisEngine | null = null;

  if (decision.shouldCallAi && decision.mode) {
    const context = await github.fetchRepoContextFiles(row.full_name);
    const intervening =
      decision.mode === 'delta'
        ? await github.fetchInterveningReleases(
            row.full_name,
            decision.previousReleaseTag,
            decision.releaseTag,
          )
        : [];

    const existingRadarRepos = loadExistingRadarSummaries(db, row.full_name);

    const analysisResult = await runAnalyzerChain(
      {
        fullName: row.full_name,
        mode: decision.mode,
        description,
        artifactType: row.artifact_type,
        layer: row.layer,
        license,
        stars: row.stars,
        stars1d: row.stars_1d,
        stars7d: row.stars_7d,
        forks: row.forks,
        latestReleaseTag: decision.releaseTag,
        previousReleaseTag: decision.previousReleaseTag,
        releaseBody: relRes.body,
        interveningReleases: intervening,
        rootEntries: context.rootEntries,
        readmeText: context.readmeText,
        manifestName: context.manifestName,
        manifestText: context.manifestText,
        existingRadarRepos,
      },
      config,
    );

    analysisEngine = analysisResult.engine;
    const bestImages = extractBestImages(
      context.readmeText,
      row.full_name,
      metaRes.data?.default_branch ?? 'main',
    );
    const previewUrl = bestImages.heroImageUrl ?? bestImages.avatarUrl;
    enrichedStructured = attachRawMetadata(analysisResult.structured, {
      homepage: metaRes.data?.homepage ?? null,
      default_branch: metaRes.data?.default_branch,
      open_issues: metaRes.data?.open_issues_count,
      language: metaRes.data?.language ?? null,
      topics: metaRes.data?.topics ?? [],
      pushed_at: metaRes.data?.pushed_at ?? null,
      manifest_name: context.manifestName,
      root_entries: context.rootEntries,
      preview_image_url: previewUrl,
      is_hero_image: bestImages.isHero,
    });

    try {
      db.prepare(
        `UPDATE goodailist_cache SET preview_image_url = ?, is_hero_image = ? WHERE full_name = ?`,
      ).run(previewUrl, bestImages.isHero ? 1 : 0, row.full_name);
    } catch {
      // ignore if table/columns not present in standalone unit test
    }
  }

  const tx = db.transaction(() => {
    if (!existing) {
      db.prepare(`
        INSERT INTO repos (
          id, full_name, owner, name, github_url, description,
          artifact_type, layer, category, country, license,
          latest_release_tag, release_status, etag_repo, etag_release,
          user_status, rank, rank_delta, stars, stars_1d, stars_1d_pct,
          stars_7d, stars_7d_pct, forks, is_new_badge, first_seen_at, last_seen_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unread', ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        repoId,
        row.full_name,
        row.owner,
        row.name,
        row.github_url,
        description,
        row.artifact_type,
        row.layer,
        row.category,
        row.country,
        license,
        decision.releaseTag,
        decision.releaseStatus,
        metaRes.etag,
        relRes.etag,
        row.rank,
        row.stars,
        row.stars_1d,
        row.stars_1d_pct,
        row.stars_7d,
        row.stars_7d_pct,
        row.forks,
        row.is_new_badge ? 1 : 0,
        now,
        now,
      );
    } else {
      db.prepare(`
        UPDATE repos
        SET description = ?, license = ?, latest_release_tag = ?, release_status = ?,
            etag_repo = ?, etag_release = ?, rank = ?, rank_delta = ?,
            stars = ?, stars_1d = ?, stars_1d_pct = ?, stars_7d = ?, stars_7d_pct = ?,
            forks = ?, is_new_badge = ?, last_seen_at = ?
        WHERE id = ?
      `).run(
        description,
        license,
        decision.releaseTag,
        decision.releaseStatus,
        metaRes.etag ?? existing.etag_repo,
        relRes.etag ?? existing.etag_release,
        row.rank,
        rankDelta,
        row.stars,
        row.stars_1d,
        row.stars_1d_pct,
        row.stars_7d,
        row.stars_7d_pct,
        row.forks,
        row.is_new_badge ? 1 : 0,
        now,
        repoId,
      );
    }

    db.prepare(`
      INSERT INTO repo_snapshots (
        id, repo_id, sync_run_id, rank, stars, stars_1d, stars_1d_pct,
        stars_7d, stars_7d_pct, forks, captured_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `snap-${crypto.randomUUID().slice(0, 8)}`,
      repoId,
      syncRunId,
      row.rank,
      row.stars,
      row.stars_1d,
      row.stars_1d_pct,
      row.stars_7d,
      row.stars_7d_pct,
      row.forks,
      now,
    );

    if (enrichedStructured && analysisEngine && decision.mode) {
      db.prepare(`
        INSERT INTO repo_analyses (
          id, repo_id, mode, engine, release_tag, relevance_score, tldr,
          compatibility_tags_json, risk_flags_json, structured_json, markdown_vi, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `ana-${crypto.randomUUID().slice(0, 8)}`,
        repoId,
        decision.mode,
        analysisEngine,
        decision.releaseTag,
        enrichedStructured.workflow_fit.score,
        enrichedStructured.tldr,
        JSON.stringify(enrichedStructured.compatibility_tags),
        JSON.stringify(enrichedStructured.risks_and_trust.flags),
        JSON.stringify(enrichedStructured),
        enrichedStructured.markdown_vi,
        now,
      );
    }
  });

  tx();

  const score = enrichedStructured?.workflow_fit.score ?? null;
  if (decision.releaseStatus === 'new') return { kind: 'new', score };
  if (decision.releaseStatus === 'new_release') return { kind: 'new_release', score };
  return { kind: 'unchanged', score };
}

export async function executeLiveAnalysisForRepo(
  db: Database.Database,
  config: SyncPipelineConfig,
  repoId: string,
  preferredEngine?: AnalysisEngine,
  mode: AnalysisMode = 'deep',
  existingJobId?: string,
): Promise<{
  job: unknown;
  engine: AnalysisEngine;
  score: number;
  quotaRemaining: number | null;
}> {
  const jobId = existingJobId ?? `job-${crypto.randomUUID().slice(0, 8)}`;
  const engineLabel = preferredEngine ?? config.chain[0] ?? 'strata';
  const now = new Date().toISOString();

  if (!existingJobId) {
    db.prepare(`
      INSERT INTO analysis_jobs (id, repo_id, engine, mode, status, error, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'running', NULL, ?, ?)
    `).run(jobId, repoId, engineLabel, mode, now, now);
  } else {
    db.prepare(`UPDATE analysis_jobs SET status = 'running', updated_at = ? WHERE id = ?`).run(
      now,
      jobId,
    );
  }

  try {
    const repo = db.prepare('SELECT * FROM repos WHERE id = ?').get(repoId) as
      | (ExistingDbRepo & {
          artifact_type: string;
          layer: string;
          stars: number;
          stars_1d: number;
          stars_7d: number;
          forks: number;
        })
      | undefined;

    if (!repo) {
      throw new Error('Repository not found');
    }

    const github = new GitHubClient({
      token: config.githubToken,
      checkTagsIfNoRelease: config.checkTagsIfNoRelease,
    });

    const [metaRes, context, rel] = await Promise.all([
      github.fetchRepoMetadata(repo.full_name, null).catch(() => null),
      github.fetchRepoContextFiles(repo.full_name),
      github.fetchLatestRelease(repo.full_name, null).catch(() => ({
        status: 'no_release' as const,
        etag: null,
        tag: null,
        name: '',
        body: '',
        published_at: null,
      })),
    ]);

    const effectiveDescription = metaRes?.data?.description || repo.description;
    const effectiveLicense = metaRes?.data?.license || repo.license || 'Unknown';
    const effectiveStars = metaRes?.data?.stars ?? repo.stars;
    const effectiveForks = metaRes?.data?.forks ?? repo.forks;
    const effectiveTag = rel.tag ?? repo.latest_release_tag;

    const chain = preferredEngine
      ? [preferredEngine, ...config.chain.filter((e) => e !== preferredEngine)]
      : config.chain;

    const existingRadarRepos = loadExistingRadarSummaries(db, repo.full_name);

    const result = await runAnalyzerChain(
      {
        fullName: repo.full_name,
        mode,
        description: effectiveDescription,
        artifactType: repo.artifact_type,
        layer: repo.layer,
        license: effectiveLicense,
        stars: effectiveStars,
        stars1d: repo.stars_1d,
        stars7d: repo.stars_7d,
        forks: effectiveForks,
        latestReleaseTag: effectiveTag,
        previousReleaseTag: repo.latest_release_tag,
        releaseBody: rel.body,
        interveningReleases: [],
        rootEntries: context.rootEntries,
        readmeText: context.readmeText,
        manifestName: context.manifestName,
        manifestText: context.manifestText,
        existingRadarRepos,
      },
      { ...config, chain },
    );

    const bestImages = extractBestImages(
      context.readmeText,
      repo.full_name,
      metaRes?.data?.default_branch ?? 'main',
    );
    const previewUrl = bestImages.heroImageUrl ?? bestImages.avatarUrl;

    const enriched = attachRawMetadata(result.structured, {
      homepage: metaRes?.data?.homepage ?? null,
      default_branch: metaRes?.data?.default_branch,
      open_issues: metaRes?.data?.open_issues_count,
      language: metaRes?.data?.language ?? null,
      topics: metaRes?.data?.topics ?? [],
      pushed_at: metaRes?.data?.pushed_at ?? null,
      manifest_name: context.manifestName,
      root_entries: context.rootEntries,
      preview_image_url: previewUrl,
      is_hero_image: bestImages.isHero,
    });

    const finishedAt = new Date().toISOString();
    db.transaction(() => {
      if (metaRes?.data) {
        db.prepare(
          `UPDATE repos SET description = ?, license = ?, stars = ?, forks = ?, latest_release_tag = ?, etag_repo = ?, etag_release = ? WHERE id = ?`,
        ).run(
          effectiveDescription,
          effectiveLicense,
          effectiveStars,
          effectiveForks,
          effectiveTag,
          metaRes.etag,
          rel.etag,
          repo.id,
        );
      }

      try {
        db.prepare(
          `UPDATE goodailist_cache SET preview_image_url = ?, is_hero_image = ? WHERE full_name = ?`,
        ).run(previewUrl, bestImages.isHero ? 1 : 0, repo.full_name);
      } catch {
        // ignore if table missing
      }

      db.prepare(`
        INSERT INTO repo_analyses (
          id, repo_id, mode, engine, release_tag, relevance_score, tldr,
          compatibility_tags_json, risk_flags_json, structured_json, markdown_vi, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `ana-${crypto.randomUUID().slice(0, 8)}`,
        repo.id,
        mode,
        result.engine,
        effectiveTag,
        enriched.workflow_fit.score,
        enriched.tldr,
        JSON.stringify(enriched.compatibility_tags),
        JSON.stringify(enriched.risks_and_trust.flags),
        JSON.stringify(enriched),
        enriched.markdown_vi,
        finishedAt,
      );

      db.prepare(`UPDATE analysis_jobs SET status = 'done', engine = ?, updated_at = ? WHERE id = ?`).run(
        result.engine,
        finishedAt,
        jobId,
      );
    })();

    return {
      job: db.prepare('SELECT * FROM analysis_jobs WHERE id = ?').get(jobId),
      engine: result.engine,
      score: enriched.workflow_fit.score,
      quotaRemaining: github.quotaRemaining,
    };
  } catch (err) {
    try {
      db.prepare(
        `UPDATE analysis_jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?`,
      ).run(err instanceof Error ? err.message : 'Unknown error', new Date().toISOString(), jobId);
    } catch {
      // ignore
    }
    throw err;
  }
}

export async function runLiveAnalysisJob(
  db: Database.Database,
  config: SyncPipelineConfig,
  repoId: string,
  preferredEngine?: AnalysisEngine,
  mode: AnalysisMode = 'deep',
) {
  const jobId = `job-${crypto.randomUUID().slice(0, 8)}`;
  const engineLabel = preferredEngine ?? config.chain[0] ?? 'strata';
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO analysis_jobs (id, repo_id, engine, mode, status, error, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'queued', NULL, ?, ?)
  `).run(jobId, repoId, engineLabel, mode, now, now);

  void executeLiveAnalysisForRepo(db, config, repoId, preferredEngine, mode, jobId).catch(() => {
    // Error is recorded on analysis_jobs row inside executeLiveAnalysisForRepo
  });

  return db.prepare('SELECT * FROM analysis_jobs WHERE id = ?').get(jobId);
}
