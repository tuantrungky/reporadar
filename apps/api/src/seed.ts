import type Database from 'better-sqlite3';
import { seedDefaultNewsSources } from '../../../worker/news/seed-sources.js';
import { RepoAnalysisStructuredSchema } from '../../../worker/schemas.js';
import { SEED_REPOS } from './seed-data.js';

function isoFromDaysAgo(daysAgo: number, hourUtc = 6, minuteUtc = 30): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  d.setUTCHours(hourUtc, minuteUtc, 0, 0);
  return d.toISOString();
}

export function seedDatabaseIfEmpty(db: Database.Database): void {
  seedDefaultNewsSources(db);

  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM repos').get() as { cnt: number };
  if (countRow.cnt > 0) {
    return;
  }

  const insertRepo = db.prepare(`
    INSERT INTO repos (
      id, full_name, owner, name, github_url, description,
      artifact_type, layer, category, country, license,
      latest_release_tag, release_status, etag_repo, etag_release,
      user_status, rank, rank_delta, stars, stars_1d, stars_1d_pct,
      stars_7d, stars_7d_pct, forks, is_new_badge, first_seen_at, last_seen_at
    ) VALUES (
      @id, @full_name, @owner, @name, @github_url, @description,
      @artifact_type, @layer, @category, @country, @license,
      @latest_release_tag, @release_status, @etag_repo, @etag_release,
      @user_status, @rank, @rank_delta, @stars, @stars_1d, @stars_1d_pct,
      @stars_7d, @stars_7d_pct, @forks, @is_new_badge, @first_seen_at, @last_seen_at
    )
  `);

  const insertSnapshot = db.prepare(`
    INSERT INTO repo_snapshots (
      id, repo_id, sync_run_id, rank, stars, stars_1d, stars_1d_pct,
      stars_7d, stars_7d_pct, forks, captured_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertAnalysis = db.prepare(`
    INSERT INTO repo_analyses (
      id, repo_id, mode, engine, release_tag, relevance_score, tldr,
      compatibility_tags_json, risk_flags_json, structured_json, markdown_vi, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertSyncRun = db.prepare(`
    INSERT INTO sync_runs (
      id, trigger, status, scanned_count, new_count, new_release_count,
      unchanged_count, error_count, github_quota_remaining, notes, started_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    const syncTodayId = 'sync-seed-today';
    const syncYesterdayId = 'sync-seed-yesterday';

    insertSyncRun.run(
      syncYesterdayId,
      'cron',
      'ok',
      100,
      1,
      0,
      99,
      0,
      4890,
      'Đồng bộ mẫu ngày hôm qua (mock seed)',
      isoFromDaysAgo(1, 23, 30),
      isoFromDaysAgo(1, 23, 31),
    );

    insertSyncRun.run(
      syncTodayId,
      'cron',
      'ok',
      100,
      2,
      1,
      97,
      0,
      4820,
      'Đồng bộ buổi sáng hoàn tất: 2 repo mới, 1 release delta v2.4.0 (mock seed)',
      isoFromDaysAgo(0, 23, 30),
      isoFromDaysAgo(0, 23, 31),
    );

    for (const item of SEED_REPOS) {
      const nowIso = isoFromDaysAgo(0, 6, 30);
      const firstSeenIso = isoFromDaysAgo(6, 6, 30);

      insertRepo.run({
        id: item.id,
        full_name: item.full_name,
        owner: item.owner,
        name: item.name,
        github_url: item.github_url,
        description: item.description,
        artifact_type: item.artifact_type,
        layer: item.layer,
        category: item.category,
        country: item.country,
        license: item.license,
        latest_release_tag: item.latest_release_tag,
        release_status: item.release_status,
        etag_repo: `"mock-etag-repo-${item.id}"`,
        etag_release: item.latest_release_tag ? `"mock-etag-rel-${item.id}"` : null,
        user_status: item.user_status,
        rank: item.rank,
        rank_delta: item.rank_delta,
        stars: item.stars,
        stars_1d: item.stars_1d,
        stars_1d_pct: item.stars_1d_pct,
        stars_7d: item.stars_7d,
        stars_7d_pct: item.stars_7d_pct,
        forks: item.forks,
        is_new_badge: item.is_new_badge ? 1 : 0,
        first_seen_at: firstSeenIso,
        last_seen_at: nowIso,
      });

      for (const snap of item.snapshots) {
        insertSnapshot.run(
          `snap-${item.id}-d${snap.daysAgo}`,
          item.id,
          snap.daysAgo === 0 ? syncTodayId : syncYesterdayId,
          snap.rank,
          snap.stars,
          snap.stars_1d,
          snap.stars_1d_pct,
          snap.stars_7d,
          snap.stars_7d_pct,
          snap.forks,
          isoFromDaysAgo(snap.daysAgo, 6, 30),
        );
      }

      for (const ana of item.analyses) {
        const validated = RepoAnalysisStructuredSchema.parse(ana.structured);
        insertAnalysis.run(
          ana.id,
          item.id,
          ana.mode,
          ana.engine,
          ana.release_tag,
          ana.relevance_score,
          ana.tldr,
          JSON.stringify(ana.compatibility_tags),
          JSON.stringify(ana.risk_flags),
          JSON.stringify(validated),
          validated.markdown_vi,
          isoFromDaysAgo(ana.created_at_days_ago, 6, 32),
        );
      }
    }
  });

  tx();
}
