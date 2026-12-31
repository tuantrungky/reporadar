import { describe, expect, it } from 'vitest';
import { openDatabase } from '../apps/api/src/db.js';
import { runMockSync } from '../apps/api/src/mock-bridge.js';
import { seedDatabaseIfEmpty } from '../apps/api/src/seed.js';
import { decideIncrementalAction } from '../worker/incremental.js';

describe('Incremental Update Engine ("Golden Rule")', () => {
  it('triggers full AI analysis + snapshot for a brand-new repo', () => {
    const decision = decideIncrementalAction(null, 'v1.0.0');
    expect(decision).toEqual({
      action: 'analyze',
      mode: 'full',
      releaseStatus: 'new',
      shouldCallAi: true,
      shouldRecordSnapshot: true,
      releaseTag: 'v1.0.0',
      previousReleaseTag: null,
    });
  });

  it('skips AI and records snapshot when existing repo has identical release tag', () => {
    const decision = decideIncrementalAction(
      { id: 'r1', full_name: 'org/tool', latest_release_tag: 'v2.3.1' },
      'v2.3.1',
    );
    expect(decision).toEqual({
      action: 'skip_ai',
      mode: null,
      releaseStatus: 'unchanged',
      shouldCallAi: false,
      shouldRecordSnapshot: true,
      releaseTag: 'v2.3.1',
      previousReleaseTag: 'v2.3.1',
    });
  });

  it('handles 404 / no_release gracefully without calling AI', () => {
    const decision = decideIncrementalAction(
      { id: 'r2', full_name: 'bench/eval', latest_release_tag: null },
      null,
    );
    expect(decision).toEqual({
      action: 'skip_ai',
      mode: null,
      releaseStatus: 'no_release',
      shouldCallAi: false,
      shouldRecordSnapshot: true,
      releaseTag: null,
      previousReleaseTag: null,
    });
  });

  it('triggers delta AI analysis when a new release tag is detected', () => {
    const decision = decideIncrementalAction(
      { id: 'r3', full_name: 'browser-forge/webkit-agent-bridge', latest_release_tag: 'v2.3.1' },
      'v2.4.0',
    );
    expect(decision).toEqual({
      action: 'analyze',
      mode: 'delta',
      releaseStatus: 'new_release',
      shouldCallAi: true,
      shouldRecordSnapshot: true,
      releaseTag: 'v2.4.0',
      previousReleaseTag: 'v2.3.1',
    });
  });

  it('supports manual deep re-analysis even when release tag is unchanged', () => {
    const decision = decideIncrementalAction(
      { id: 'r1', full_name: 'org/tool', latest_release_tag: 'v1.2.0' },
      'v1.2.0',
      { forceAnalyze: true },
    );
    expect(decision.action).toBe('analyze');
    expect(decision.mode).toBe('deep');
    expect(decision.shouldCallAi).toBe(true);
    expect(decision.shouldRecordSnapshot).toBe(true);
  });
});

describe('SQLite Migrations & Seed Integration', () => {
  it('applies schema_migrations, seeds 5 repos with history, and appends snapshots on sync', () => {
    const db = openDatabase(':memory:');
    seedDatabaseIfEmpty(db);

    const migrations = db
      .prepare('SELECT version, name FROM schema_migrations ORDER BY version ASC')
      .all() as Array<{
      version: number;
      name: string;
    }>;
    expect(migrations.map((m) => m.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);

    const repoCount = (db.prepare('SELECT COUNT(*) AS cnt FROM repos').get() as { cnt: number }).cnt;
    expect(repoCount).toBe(5);

    const releaseAnalyses = db
      .prepare(
        `SELECT mode, release_tag FROM repo_analyses WHERE repo_id = 'repo-webkit-agent-bridge' ORDER BY created_at DESC`,
      )
      .all() as Array<{ mode: string; release_tag: string }>;
    expect(releaseAnalyses.map((a) => `${a.mode}:${a.release_tag}`)).toEqual([
      'delta:v2.4.0',
      'full:v2.3.1',
    ]);

    const beforeSnaps = (
      db.prepare('SELECT COUNT(*) AS cnt FROM repo_snapshots').get() as { cnt: number }
    ).cnt;
    runMockSync(db, 'manual');
    const afterSnaps = (
      db.prepare('SELECT COUNT(*) AS cnt FROM repo_snapshots').get() as { cnt: number }
    ).cnt;
    expect(afterSnaps).toBe(beforeSnaps + 5);

    db.close();
  });
});
