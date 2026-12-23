import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RepoAnalysisStructuredSchema,
  type AnalysisEngine,
  type AnalysisMode,
  type CompatibilityTag,
  type RiskFlag,
} from '../../../worker/schemas.js';
import type { AppConfig } from './config.js';

export interface HealthServiceItem {
  key: string;
  name: string;
  status: 'ok' | 'mock' | 'degraded' | 'offline';
  detail: string;
  latency_ms?: number;
  meta?: Record<string, string | number | boolean>;
}

export function getHealthSnapshot(config: AppConfig) {
  const isMock = config.bridgeMode === 'mock';
  const services: HealthServiceItem[] = [
    {
      key: 'goodailist',
      name: 'GoodAIList',
      status: isMock ? 'mock' : 'ok',
      detail: isMock
        ? `Mock crawler ready (max ${config.goodailistMaxPages} pages, min ${config.goodailistMinRepos} repos)`
        : 'Crawler sẵn sàng',
      latency_ms: 42,
    },
    {
      key: 'github',
      name: 'GitHub API',
      status: isMock ? 'mock' : config.githubToken ? 'ok' : 'degraded',
      detail: isMock
        ? 'ETag / 304 cache active (mock quota 4,820 / 5,000)'
        : config.githubToken
          ? 'PAT configured'
          : 'Thiếu GITHUB_TOKEN (60 req/h)',
      latency_ms: 35,
      meta: { quota_remaining: 4820, quota_limit: 5000 },
    },
    {
      key: 'strata',
      name: 'Strata (8889)',
      status: isMock ? 'mock' : 'ok',
      detail: `${config.strataModel} · ${config.strataBaseUrl}`,
      latency_ms: 28,
    },
    {
      key: 'agent_bridge',
      name: 'Agent Bridge (8991)',
      status: isMock ? 'mock' : 'ok',
      detail: isMock ? 'BRIDGE_MODE=mock (Windows dev)' : config.agentBridgeUrl,
      latency_ms: 1,
    },
    {
      key: 'hermes',
      name: 'hermes',
      status: isMock ? 'mock' : 'ok',
      detail: isMock ? 'Mock CLI v0.14.2 (deep research sẵn sàng)' : 'Host CLI',
      latency_ms: 4,
    },
    {
      key: 'agy',
      name: 'agy',
      status: isMock ? 'mock' : 'ok',
      detail: isMock ? 'Mock CLI v2.0.1' : 'Host CLI',
      latency_ms: 3,
    },
    {
      key: 'opencode',
      name: 'opencode',
      status: isMock ? 'mock' : 'ok',
      detail: isMock ? 'Mock CLI v1.2.8' : 'Host CLI',
      latency_ms: 3,
    },
  ];

  return {
    ok: true,
    bridge_mode: config.bridgeMode,
    auth_mode: config.authMode,
    tz: config.tz,
    sync_cron: config.syncCron,
    services,
  };
}

interface RepoRow {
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

interface LatestAnaRow {
  relevance_score: number;
  compatibility_tags_json: string;
  risk_flags_json: string;
  structured_json: string;
}

export function enqueueMockAnalysisJob(
  db: Database.Database,
  repoId: string,
  engine: AnalysisEngine = 'hermes',
  mode: AnalysisMode = 'deep',
) {
  const jobId = `job-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO analysis_jobs (id, repo_id, engine, mode, status, error, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'queued', NULL, ?, ?)
  `).run(jobId, repoId, engine, mode, now, now);

  const runTimer = setTimeout(() => {
    try {
      db.prepare(`UPDATE analysis_jobs SET status = 'running', updated_at = ? WHERE id = ?`).run(
        new Date().toISOString(),
        jobId,
      );
    } catch {
      // ignore if DB closed during shutdown/tests
    }
  }, 250);
  runTimer.unref();

  const doneTimer = setTimeout(() => {
    try {
      const repo = db.prepare('SELECT * FROM repos WHERE id = ?').get(repoId) as RepoRow | undefined;
      if (!repo) {
        db.prepare(
          `UPDATE analysis_jobs SET status = 'failed', error = 'Repo not found', updated_at = ? WHERE id = ?`,
        ).run(new Date().toISOString(), jobId);
        return;
      }

      const prev = db
        .prepare(
          `SELECT relevance_score, compatibility_tags_json, risk_flags_json, structured_json
           FROM repo_analyses WHERE repo_id = ? ORDER BY created_at DESC LIMIT 1`,
        )
        .get(repoId) as LatestAnaRow | undefined;

      const prevStructured = prev ? JSON.parse(prev.structured_json) : null;
      const compatTags: CompatibilityTag[] = prev
        ? JSON.parse(prev.compatibility_tags_json)
        : ['AGY', 'Win', 'Linux'];
      const riskFlags: RiskFlag[] = prev ? JSON.parse(prev.risk_flags_json) : [];
      const baseScore = prev?.relevance_score ?? 75;
      const newScore = Math.min(99, Math.max(20, baseScore + (mode === 'deep' ? 1 : 0)));

      const structured = RepoAnalysisStructuredSchema.parse({
        tldr: `[${engine} · ${mode}] Đã rà soát sâu lại ${repo.full_name}: cấu trúc module giữ ổn định, phù hợp kiểm thử theo kịch bản thực tế trên Windows/Linux.`,
        quick_info: prevStructured?.quick_info ?? {
          author_or_org: repo.owner,
          stars: repo.stars,
          stars_1d: repo.stars_1d,
          stars_7d: repo.stars_7d,
          forks: repo.forks,
          license: repo.license || 'MIT',
          latest_release: repo.latest_release_tag,
          activity_level: 'Đã xác minh lại từ mock bridge',
          platforms: ['Windows', 'Linux'],
        },
        architecture_and_features: prevStructured?.architecture_and_features ?? {
          overview: repo.description,
          key_modules: [{ path: 'src/index.ts', role: 'Entrypoint chính' }],
          core_mechanisms: ['Phân tích bổ sung hoàn tất qua mock bridge.'],
        },
        setup_and_structure: prevStructured?.setup_and_structure ?? {
          directory_tree: `${repo.name}/\n├── src/\n└── README.md`,
          windows_antigravity_cmd: `git clone https://github.com/${repo.full_name}.git`,
          linux_cli_cmd: `git clone https://github.com/${repo.full_name}.git`,
          antigravity_prompt: `Phân tích sâu ${repo.full_name} ở chế độ ${mode}.`,
        },
        release_delta: {
          version: repo.latest_release_tag,
          summary: `Cập nhật rà soát thủ công (${mode}) bởi ${engine} lúc ${new Date().toLocaleTimeString('vi-VN')}.`,
          highlights: [
            'Kiểm tra lại cờ rủi ro bảo mật và khả năng tương thích local/Strata.',
            'Giữ nguyên các bản phân tích trước trong lịch sử để đối chiếu.',
          ],
        },
        risks_and_trust: prevStructured?.risks_and_trust ?? {
          flags: riskFlags,
          details: ['Đã kiểm tra lại danh sách phụ thuộc.'],
        },
        workflow_fit: {
          score: newScore,
          recommendation: newScore >= 75 ? 'install' : newScore >= 55 ? 'watch' : 'skip',
          targets: prevStructured?.workflow_fit?.targets ?? [
            { target: 'Antigravity / Hermes', fit: 'medium', note: 'Kết quả rà soát mock.' },
          ],
          rationale: `Kết quả phân tích lại từ mock ${engine} (${mode}).`,
        },
        compatibility_tags: compatTags,
        markdown_vi: [
          `### 1. TL;DR`,
          `[${engine} · ${mode}] Đã rà soát sâu lại **${repo.full_name}**. ${prevStructured?.tldr ?? repo.description}`,
          '',
          `### 2. Bảng thông tin nhanh`,
          `- **Stars:** \`${repo.stars.toLocaleString('en-US')}\` (+${repo.stars_1d}/1d) · **License:** \`${repo.license || 'MIT'}\``,
          '',
          `### 3. Kiến trúc & tính năng cốt lõi`,
          prevStructured?.architecture_and_features?.overview ?? repo.description,
          '',
          `### 4. Cấu trúc thư mục & lệnh cài đặt nhanh`,
          `Dùng lệnh copy bên trên để chạy trên Windows hoặc Linux.`,
          '',
          `### 5. Thay đổi gần đây / Delta Release`,
          `Đợt rà soát lại (${mode}) qua \`${engine}\` hoàn tất; lịch sử phân tích cũ vẫn được bảo toàn.`,
          '',
          `### 6. Rủi ro, giới hạn & độ tin cậy`,
          riskFlags.length > 0 ? `Cờ rủi ro hiện tại: ${riskFlags.join(', ')}.` : 'Không phát hiện cờ rủi ro mới.',
          '',
          `### 7. Độ phù hợp với workflow (${newScore}/100)`,
          prevStructured?.workflow_fit?.rationale ?? 'Đã cập nhật đánh giá phù hợp.',
        ].join('\n'),
      });

      const analysisId = `ana-${crypto.randomUUID().slice(0, 8)}`;
      const finishedAt = new Date().toISOString();

      const tx = db.transaction(() => {
        db.prepare(`
          INSERT INTO repo_analyses (
            id, repo_id, mode, engine, release_tag, relevance_score, tldr,
            compatibility_tags_json, risk_flags_json, structured_json, markdown_vi, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          analysisId,
          repo.id,
          mode,
          engine,
          repo.latest_release_tag,
          newScore,
          structured.tldr,
          JSON.stringify(structured.compatibility_tags),
          JSON.stringify(structured.risks_and_trust.flags),
          JSON.stringify(structured),
          structured.markdown_vi,
          finishedAt,
        );

        db.prepare(`UPDATE analysis_jobs SET status = 'done', updated_at = ? WHERE id = ?`).run(
          finishedAt,
          jobId,
        );
      });
      tx();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      try {
        db.prepare(
          `UPDATE analysis_jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?`,
        ).run(msg, new Date().toISOString(), jobId);
      } catch {
        // ignore
      }
    }
  }, 900);
  doneTimer.unref();

  return db.prepare('SELECT * FROM analysis_jobs WHERE id = ?').get(jobId);
}

export function runMockSync(db: Database.Database, trigger: 'cron' | 'manual' = 'manual') {
  const syncId = `sync-${crypto.randomUUID().slice(0, 8)}`;
  const startedAt = new Date().toISOString();

  const repos = db
    .prepare('SELECT id, rank, stars, stars_1d, stars_1d_pct, stars_7d, stars_7d_pct, forks, release_status FROM repos')
    .all() as Array<{
    id: string;
    rank: number;
    stars: number;
    stars_1d: number;
    stars_1d_pct: number;
    stars_7d: number;
    stars_7d_pct: number;
    forks: number;
    release_status: string;
  }>;

  let newCount = 0;
  let newReleaseCount = 0;
  let unchangedCount = 0;

  const tx = db.transaction(() => {
    for (const r of repos) {
      if (r.release_status === 'new') newCount += 1;
      else if (r.release_status === 'new_release') newReleaseCount += 1;
      else unchangedCount += 1;

      const deltaStars = 3;
      const nextStars = r.stars + deltaStars;
      db.prepare('UPDATE repos SET stars = ?, stars_1d = stars_1d + ?, last_seen_at = ? WHERE id = ?').run(
        nextStars,
        deltaStars,
        startedAt,
        r.id,
      );

      db.prepare(`
        INSERT INTO repo_snapshots (
          id, repo_id, sync_run_id, rank, stars, stars_1d, stars_1d_pct,
          stars_7d, stars_7d_pct, forks, captured_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `snap-${crypto.randomUUID().slice(0, 8)}`,
        r.id,
        syncId,
        r.rank,
        nextStars,
        r.stars_1d + deltaStars,
        r.stars_1d_pct,
        r.stars_7d + deltaStars,
        r.stars_7d_pct,
        r.forks,
        startedAt,
      );
    }

    const finishedAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO sync_runs (
        id, trigger, status, scanned_count, new_count, new_release_count,
        unchanged_count, error_count, github_quota_remaining, notes, started_at, finished_at
      ) VALUES (?, ?, 'ok', ?, ?, ?, ?, 0, 4815, ?, ?, ?)
    `).run(
      syncId,
      trigger,
      repos.length,
      newCount,
      newReleaseCount,
      unchangedCount,
      `Mock sync hoàn tất (${repos.length} repos trong DB, ETag 304 giả lập)`,
      startedAt,
      finishedAt,
    );
  });

  tx();
  return db.prepare('SELECT * FROM sync_runs WHERE id = ?').get(syncId);
}
