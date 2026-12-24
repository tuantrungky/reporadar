import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { executeLiveAnalysisForRepo } from '../../../worker/pipeline/sync.js';
import {
  buildPublicDigestSnapshot,
  publishSnapshotToVercel,
} from '../../../worker/publish/exporter.js';
import {
  RepoAnalysisStructuredSchema,
  type AnalysisEngine,
  type AnalysisMode,
  type CompatibilityTag,
  type RiskFlag,
} from '../../../worker/schemas.js';
import type { AppConfig } from './config.js';
import {
  formatCronScheduleTimes,
  getEffectiveConfig,
  maybeSendTelegramBroadcast,
  toSyncPipelineConfig,
} from './settings.js';

export interface AnalysisJobRow {
  id: string;
  repo_id: string;
  engine: string;
  mode: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  priority: number;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface QueueJobWithRepo extends AnalysisJobRow {
  repo_full_name: string;
  relevance_score?: number | null;
}

export interface ActiveQueueSnapshot {
  active_count: number;
  running_job: QueueJobWithRepo | null;
  queued_jobs: QueueJobWithRepo[];
  recently_completed: QueueJobWithRepo[];
}

export type QueueJobExecutor = (
  db: Database.Database,
  effectiveConfig: AppConfig,
  job: AnalysisJobRow,
) => Promise<void>;

interface QueueState {
  processing: boolean;
  executor?: QueueJobExecutor;
}

const queueStates = new WeakMap<Database.Database, QueueState>();

function getQueueState(db: Database.Database): QueueState {
  let state = queueStates.get(db);
  if (!state) {
    state = { processing: false };
    queueStates.set(db, state);
  }
  return state;
}

export function setQueueExecutorForTest(
  db: Database.Database,
  executor: QueueJobExecutor | undefined,
): void {
  const state = getQueueState(db);
  state.executor = executor;
}

function shouldRunLivePipeline(effective: AppConfig, engine: string): boolean {
  if (effective.bridgeMode === 'http') return true;
  if (engine.toLowerCase() === 'mock') return false;
  if (engine.toLowerCase() === 'strata') return true;
  return effective.analyzerChain.some((e) => e.trim().toLowerCase() === 'strata');
}

async function runMockAnalysisJob(db: Database.Database, job: AnalysisJobRow): Promise<void> {
  db.prepare(`UPDATE analysis_jobs SET status = 'running', updated_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    job.id,
  );

  // Brief yield so queued/running transitions are observable by callers without blocking tests
  await new Promise((r) => setTimeout(r, 25));

  const repo = db.prepare('SELECT * FROM repos WHERE id = ?').get(job.repo_id) as
    | {
        id: string;
        full_name: string;
        owner: string;
        name: string;
        description: string;
        license: string;
        latest_release_tag: string | null;
        stars: number;
        stars_1d: number;
        stars_7d: number;
        forks: number;
      }
    | undefined;

  if (!repo) {
    throw new Error('Repository not found');
  }

  const prev = db
    .prepare(
      `SELECT relevance_score, compatibility_tags_json, risk_flags_json, structured_json
       FROM repo_analyses WHERE repo_id = ? ORDER BY created_at DESC LIMIT 1`,
    )
    .get(repo.id) as
    | {
        relevance_score: number;
        compatibility_tags_json: string;
        risk_flags_json: string;
        structured_json: string;
      }
    | undefined;

  const prevStructured = prev ? JSON.parse(prev.structured_json) : null;
  const compatTags: CompatibilityTag[] = prev
    ? JSON.parse(prev.compatibility_tags_json)
    : ['AGY', 'Win', 'Linux'];
  const riskFlags: RiskFlag[] = prev ? JSON.parse(prev.risk_flags_json) : [];
  const baseScore = prev?.relevance_score ?? 75;
  const newScore = Math.min(99, Math.max(20, baseScore + (job.mode === 'deep' ? 1 : 0)));

  const structured = RepoAnalysisStructuredSchema.parse({
    tldr: `[${job.engine} · ${job.mode}] Đã rà soát ${repo.full_name}: cấu trúc module giữ ổn định, phù hợp kiểm thử thực tế trên Windows và Linux.`,
    quick_info: prevStructured?.quick_info ?? {
      author_or_org: repo.owner,
      stars: repo.stars,
      stars_1d: repo.stars_1d,
      stars_7d: repo.stars_7d,
      forks: repo.forks,
      license: repo.license || 'MIT',
      latest_release: repo.latest_release_tag,
      activity_level: 'Đã xác minh từ mock worker',
      platforms: ['Windows', 'Linux'],
    },
    architecture_and_features: prevStructured?.architecture_and_features ?? {
      overview: repo.description,
      key_modules: [{ path: 'src/index.ts', role: 'Entrypoint chính' }],
      core_mechanisms: ['Phân tích hoàn tất qua hàng đợi tuần tự.'],
    },
    setup_and_structure: prevStructured?.setup_and_structure ?? {
      directory_tree: `${repo.name}/\n├── src/\n└── README.md`,
      windows_antigravity_cmd: `git clone https://github.com/${repo.full_name}.git`,
      linux_cli_cmd: `git clone https://github.com/${repo.full_name}.git`,
      antigravity_prompt: `Phân tích sâu ${repo.full_name} ở chế độ ${job.mode}.`,
    },
    release_delta: {
      version: repo.latest_release_tag,
      summary: `Cập nhật rà soát (${job.mode}) bởi ${job.engine}.`,
      highlights: ['Kiểm tra lại cờ rủi ro và khả năng tương thích local/Strata.'],
    },
    risks_and_trust: prevStructured?.risks_and_trust ?? {
      flags: riskFlags,
      details: ['Đã kiểm tra danh sách phụ thuộc.'],
    },
    workflow_fit: {
      score: newScore,
      recommendation: newScore >= 75 ? 'install' : newScore >= 55 ? 'watch' : 'skip',
      targets: prevStructured?.workflow_fit?.targets ?? [
        { target: 'Antigravity / Hermes', fit: 'medium', note: 'Kết quả rà soát mock.' },
      ],
      rationale: `Kết quả phân tích từ mock ${job.engine} (${job.mode}).`,
    },
    compatibility_tags: compatTags,
    markdown_vi: [
      `### 1. TL;DR`,
      `[${job.engine} · ${job.mode}] Đã rà soát **${repo.full_name}**. ${prevStructured?.tldr ?? repo.description}`,
      '',
      `### 7. Độ phù hợp với workflow (${newScore}/100)`,
      prevStructured?.workflow_fit?.rationale ?? 'Đã cập nhật đánh giá phù hợp.',
    ].join('\n'),
  });

  const finishedAt = new Date().toISOString();
  db.transaction(() => {
    db.prepare(`
      INSERT INTO repo_analyses (
        id, repo_id, mode, engine, release_tag, relevance_score, tldr,
        compatibility_tags_json, risk_flags_json, structured_json, markdown_vi, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `ana-${crypto.randomUUID().slice(0, 8)}`,
      repo.id,
      job.mode,
      job.engine,
      repo.latest_release_tag,
      newScore,
      structured.tldr,
      JSON.stringify(structured.compatibility_tags),
      JSON.stringify(structured.risks_and_trust.flags),
      JSON.stringify(structured),
      structured.markdown_vi,
      finishedAt,
    );

    db.prepare(
      `UPDATE analysis_jobs SET status = 'done', updated_at = ? WHERE id = ? AND status IN ('queued', 'running')`,
    ).run(finishedAt, job.id);
  })();
}

async function runQueueLoop(db: Database.Database, baseConfig: AppConfig): Promise<void> {
  const state = getQueueState(db);
  if (state.processing) return;
  state.processing = true;
  let processedCount = 0;

  try {
    while (true) {
      let nextJob: AnalysisJobRow | undefined;
      try {
        nextJob = db
          .prepare(
            `SELECT * FROM analysis_jobs WHERE status = 'queued' ORDER BY priority ASC, created_at ASC, rowid ASC LIMIT 1`,
          )
          .get() as AnalysisJobRow | undefined;
      } catch {
        // DB closed during shutdown/tests
        break;
      }

      if (!nextJob) break;

      try {
        const effective = getEffectiveConfig(db, baseConfig);
        if (state.executor) {
          await state.executor(db, effective, nextJob);
        } else if (shouldRunLivePipeline(effective, nextJob.engine)) {
          await executeLiveAnalysisForRepo(
            db,
            toSyncPipelineConfig(effective),
            nextJob.repo_id,
            nextJob.engine as AnalysisEngine,
            nextJob.mode as AnalysisMode,
            nextJob.id,
          );
        } else {
          await runMockAnalysisJob(db, nextJob);
        }
        const postStatusRow = db
          .prepare(`SELECT status FROM analysis_jobs WHERE id = ?`)
          .get(nextJob.id) as { status: string } | undefined;
        if (postStatusRow?.status === 'done') {
          processedCount += 1;
        }
      } catch (err) {
        try {
          db.prepare(
            `UPDATE analysis_jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND status IN ('queued', 'running')`,
          ).run(
            err instanceof Error ? err.message : 'Queue execution failed',
            new Date().toISOString(),
            nextJob.id,
          );
        } catch {
          // ignore if DB closed
        }
      }
    }

    // Auto-publish updated digest once a real queued batch drains cleanly
    if (processedCount > 0 && !state.executor) {
      try {
        const remaining = (
          db
            .prepare(`SELECT COUNT(*) AS cnt FROM analysis_jobs WHERE status IN ('queued', 'running')`)
            .get() as { cnt: number }
        ).cnt;
        if (remaining === 0) {
          const effective = getEffectiveConfig(db, baseConfig);
          if (effective.vercelAutoPublish && effective.vercelPublishUrl && effective.vercelPublishToken) {
            const snapshot = buildPublicDigestSnapshot(db, {
              tz: effective.tz,
              scheduleTimes: formatCronScheduleTimes(effective.syncCron),
              extraSecrets: [
                effective.githubToken,
                effective.agentBridgeToken,
                effective.webhookUrl,
                effective.authPass,
                effective.vercelPublishToken,
                effective.telegramBotToken ?? '',
              ],
            });
            const pubRes = await publishSnapshotToVercel(
              snapshot,
              effective.vercelPublishUrl,
              effective.vercelPublishToken,
            );
            if (pubRes.ok) {
              await maybeSendTelegramBroadcast(db, effective, snapshot).catch(() => {});
            }
          }
        }
      } catch {
        // Never crash worker loop on optional auto-publish error
      }
    }
  } finally {
    state.processing = false;
  }
}

export function kickQueueWorker(db: Database.Database, baseConfig: AppConfig): void {
  const state = getQueueState(db);
  if (state.processing) return;
  void runQueueLoop(db, baseConfig);
}

export function recoverStaleQueueJobs(db: Database.Database, baseConfig: AppConfig): number {
  const res = db
    .prepare(
      `UPDATE analysis_jobs SET status = 'queued', updated_at = ? WHERE status = 'running'`,
    )
    .run(new Date().toISOString());

  const pendingCount = (
    db.prepare(`SELECT COUNT(*) AS cnt FROM analysis_jobs WHERE status = 'queued'`).get() as {
      cnt: number;
    }
  ).cnt;

  if (pendingCount > 0) {
    kickQueueWorker(db, baseConfig);
  }
  return res.changes;
}

export function enqueueAnalysisJob(
  db: Database.Database,
  baseConfig: AppConfig,
  repoId: string,
  options: { engine?: AnalysisEngine; mode?: AnalysisMode; priority?: 1 | 2 | 3 } = {},
): { job: AnalysisJobRow; position: number; already_queued: boolean } {
  const priority: 1 | 2 | 3 = options.priority ?? 1;

  const existing = db
    .prepare(
      `SELECT * FROM analysis_jobs WHERE repo_id = ? AND status IN ('queued', 'running') ORDER BY priority ASC, created_at ASC, rowid ASC LIMIT 1`,
    )
    .get(repoId) as AnalysisJobRow | undefined;

  if (existing) {
    let current = existing;
    if (existing.status === 'queued' && priority < existing.priority) {
      db.prepare(
        `UPDATE analysis_jobs SET priority = ?, updated_at = ? WHERE id = ? AND status = 'queued'`,
      ).run(priority, new Date().toISOString(), existing.id);
      current = (db.prepare('SELECT * FROM analysis_jobs WHERE id = ?').get(existing.id) as AnalysisJobRow | undefined) ?? existing;
    }

    const activeRows = db
      .prepare(
        `SELECT id FROM analysis_jobs WHERE status IN ('running', 'queued') ORDER BY CASE WHEN status = 'running' THEN 0 ELSE 1 END, priority ASC, created_at ASC, rowid ASC`,
      )
      .all() as Array<{ id: string }>;
    const idx = activeRows.findIndex((r) => r.id === current.id);
    kickQueueWorker(db, baseConfig);
    return {
      job: current,
      position: idx >= 0 ? idx + 1 : 1,
      already_queued: true,
    };
  }

  const effective = getEffectiveConfig(db, baseConfig);
  const defaultEngine =
    (effective.analyzerChain[0] as AnalysisEngine | undefined) ?? 'strata';
  const engine = options.engine ?? defaultEngine;
  const mode = options.mode ?? 'deep';
  const jobId = `job-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO analysis_jobs (id, repo_id, engine, mode, status, priority, error, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'queued', ?, NULL, ?, ?)
  `).run(jobId, repoId, engine, mode, priority, now, now);

  const job = db.prepare('SELECT * FROM analysis_jobs WHERE id = ?').get(jobId) as AnalysisJobRow;
  const activeRows = db
    .prepare(
      `SELECT id FROM analysis_jobs WHERE status IN ('running', 'queued') ORDER BY CASE WHEN status = 'running' THEN 0 ELSE 1 END, priority ASC, created_at ASC, rowid ASC`,
    )
    .all() as Array<{ id: string }>;
  const idx = activeRows.findIndex((r) => r.id === job.id);

  kickQueueWorker(db, baseConfig);

  return {
    job,
    position: idx >= 0 ? idx + 1 : activeRows.length,
    already_queued: false,
  };
}

export interface CancelJobResult {
  ok: boolean;
  reason?: 'not_found' | 'already_running' | 'already_finished';
  job?: AnalysisJobRow;
}

export function cancelQueuedJob(db: Database.Database, jobId: string): CancelJobResult {
  const existing = db.prepare('SELECT * FROM analysis_jobs WHERE id = ?').get(jobId) as
    | AnalysisJobRow
    | undefined;

  if (!existing) {
    return { ok: false, reason: 'not_found' };
  }
  if (existing.status === 'running') {
    return { ok: false, reason: 'already_running', job: existing };
  }
  if (existing.status !== 'queued') {
    return { ok: false, reason: 'already_finished', job: existing };
  }

  const now = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE analysis_jobs SET status = 'failed', error = 'Đã hủy bởi người dùng', updated_at = ? WHERE id = ? AND status = 'queued'`,
    )
    .run(now, jobId);

  const current = db.prepare('SELECT * FROM analysis_jobs WHERE id = ?').get(jobId) as
    | AnalysisJobRow
    | undefined;
  if (!current) {
    return { ok: false, reason: 'not_found' };
  }
  if (res.changes === 0) {
    return {
      ok: false,
      reason: current.status === 'running' ? 'already_running' : 'already_finished',
      job: current,
    };
  }
  return { ok: true, job: current };
}

export function cancelAllActiveJobs(db: Database.Database): { ok: boolean; cancelled: number } {
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE analysis_jobs
       SET status = 'failed', error = 'Đã dừng tất cả bởi người dùng', updated_at = ?
       WHERE status IN ('queued', 'running')`,
    )
    .run(now);
  return { ok: true, cancelled: res.changes };
}

export function getActiveQueueSnapshot(db: Database.Database): ActiveQueueSnapshot {
  const running_job =
    (db
      .prepare(`
        SELECT j.*, r.full_name AS repo_full_name
        FROM analysis_jobs j
        INNER JOIN repos r ON r.id = j.repo_id
        WHERE j.status = 'running'
        ORDER BY j.updated_at DESC, j.rowid DESC
        LIMIT 1
      `)
      .get() as QueueJobWithRepo | undefined) ?? null;

  const queued_jobs = db
    .prepare(`
      SELECT j.*, r.full_name AS repo_full_name
      FROM analysis_jobs j
      INNER JOIN repos r ON r.id = j.repo_id
      WHERE j.status = 'queued'
      ORDER BY j.priority ASC, j.created_at ASC, j.rowid ASC
    `)
    .all() as QueueJobWithRepo[];

  const recently_completed = db
    .prepare(`
      SELECT
        j.*,
        r.full_name AS repo_full_name,
        (SELECT ra.relevance_score FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1) AS relevance_score
      FROM analysis_jobs j
      INNER JOIN repos r ON r.id = j.repo_id
      WHERE j.status IN ('done', 'failed')
      ORDER BY j.updated_at DESC, j.rowid DESC
      LIMIT 10
    `)
    .all() as QueueJobWithRepo[];

  return {
    active_count: (running_job ? 1 : 0) + queued_jobs.length,
    running_job,
    queued_jobs,
    recently_completed,
  };
}
