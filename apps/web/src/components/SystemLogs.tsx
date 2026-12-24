import { useEffect, useState } from 'react';
import { Download, HardDrive, Loader2, RefreshCw, RotateCw, Square, X } from 'lucide-react';
import { fetchNewsStatus, stopAllJobs, stopNewsSync, stopRepoSync } from '../api';
import type { ActiveQueueSnapshot, HealthResponse, NewsSyncStatus, SyncRun } from '../types';
import { formatDateTime } from '../utils/format';

interface SystemLogsProps {
  health: HealthResponse | null;
  syncRuns: SyncRun[];
  syncing: boolean;
  activeQueue?: ActiveQueueSnapshot | null;
  onTriggerSync: () => void;
  onRefreshHealth: () => void;
  onCancelQueuedJob?: (jobId: string) => Promise<void> | void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const CORE_SERVICES: Array<{ key: string; label: string }> = [
  { key: 'goodailist', label: 'GoodAIList' },
  { key: 'github', label: 'GitHub API' },
  { key: 'strata', label: 'Strata (8889)' },
  { key: 'agent_bridge', label: 'Agent Bridge (8991)' },
];

const ENGINE_SERVICES: Array<{ key: string; label: string }> = [
  { key: 'hermes', label: 'hermes' },
  { key: 'agy', label: 'agy' },
  { key: 'opencode', label: 'opencode' },
];

const STATUS_META: Record<
  'ok' | 'mock' | 'degraded' | 'offline',
  { label: string; color: string; pill: string }
> = {
  ok: {
    label: 'Hoạt động',
    color: 'var(--sem-positive)',
    pill: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
  },
  mock: {
    label: 'Chế độ mock',
    color: 'var(--sem-warning)',
    pill: 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]',
  },
  degraded: {
    label: 'Suy giảm',
    color: 'var(--sem-warning)',
    pill: 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]',
  },
  offline: {
    label: 'Ngoại tuyến',
    color: 'var(--sem-danger)',
    pill: 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]',
  },
};

const RUN_STATUS_META: Record<string, string> = {
  ok: 'bg-[var(--sem-positive-bg)] text-[var(--sem-positive)] border-[var(--sem-positive-border)]',
  partial:
    'bg-[var(--sem-warning-bg)] text-[var(--sem-warning)] border-[var(--sem-warning-border)]',
  failed: 'bg-[var(--sem-danger-bg)] text-[var(--sem-danger)] border-[var(--sem-danger-border)]',
  running: 'bg-[var(--accent-subtle)] text-[var(--accent-text)] border-[var(--accent-border)]',
};

function ServiceCard({
  label,
  status,
  detail,
  latencyMs,
}: {
  label: string;
  status: 'ok' | 'mock' | 'degraded' | 'offline';
  detail: string;
  latencyMs?: number;
}) {
  const meta = STATUS_META[status] ?? STATUS_META.offline;

  return (
    <div className="flex flex-col justify-between rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3">
      <div>
        <div className="flex items-center gap-2">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: meta.color }}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-[var(--text-primary)]">
            {label}
          </span>
          {typeof latencyMs === 'number' ? (
            <span className="num-tabular shrink-0 text-[12px] text-[var(--text-muted)]">
              {latencyMs} ms
            </span>
          ) : null}
        </div>

        <div className="mt-2">
          <span className={`inline-block rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${meta.pill}`}>
            {meta.label}
          </span>
        </div>
      </div>

      <p className="mt-2 text-[12px] leading-[1.45] text-[var(--text-muted)]">
        {detail || 'Chưa có thông tin'}
      </p>
    </div>
  );
}

export function SystemLogs({
  health,
  syncRuns,
  syncing,
  activeQueue,
  onTriggerSync,
  onRefreshHealth,
  onCancelQueuedJob,
}: SystemLogsProps) {
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [stoppingAll, setStoppingAll] = useState(false);
  const [stoppingNews, setStoppingNews] = useState(false);
  const [stoppingRepo, setStoppingRepo] = useState(false);
  const [newsStatus, setNewsStatus] = useState<NewsSyncStatus | null>(null);

  useEffect(() => {
    let alive = true;
    const poll = () => {
      fetchNewsStatus()
        .then((s) => {
          if (alive) setNewsStatus(s);
        })
        .catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 3000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  const handleStopAll = async () => {
    setStoppingAll(true);
    try {
      await stopAllJobs();
      onRefreshHealth();
    } finally {
      setStoppingAll(false);
    }
  };

  const handleStopNews = async () => {
    setStoppingNews(true);
    try {
      await stopNewsSync();
      const s = await fetchNewsStatus().catch(() => null);
      if (s) setNewsStatus(s);
    } finally {
      setStoppingNews(false);
    }
  };

  const handleStopRepo = async () => {
    setStoppingRepo(true);
    try {
      await stopRepoSync();
      onRefreshHealth();
    } finally {
      setStoppingRepo(false);
    }
  };
  const services = health?.services ?? [];
  const storage = health?.storage;
  const totalDbBytes = (storage?.db_bytes ?? 0) + (storage?.db_wal_bytes ?? 0);
  const hasActiveQueue = Boolean(
    activeQueue && (activeQueue.running_job || activeQueue.queued_jobs.length > 0),
  );

  const handleCancelClick = async (jobId: string) => {
    if (!onCancelQueuedJob || cancellingId) return;
    setCancellingId(jobId);
    try {
      await onCancelQueuedJob(jobId);
    } finally {
      setCancellingId(null);
    }
  };

  const findService = (key: string, label: string) =>
    services.find((s) => s.key === key) ??
    services.find((s) => s.name.toLowerCase() === label.toLowerCase());

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-5">
      <header className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">Hệ thống &amp; Logs</h2>
            <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
              Trạng thái dịch vụ cầu nối và lịch sử các đợt đồng bộ dữ liệu.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {syncing && (
              <button
                type="button"
                disabled={stoppingRepo}
                onClick={() => void handleStopRepo()}
                className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90 disabled:opacity-50"
              >
                <Square size={12} strokeWidth={2} />
                <span>{stoppingRepo ? 'Đang dừng…' : 'Dừng sync'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onTriggerSync}
              disabled={syncing}
              className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-60"
            >
              {syncing ? (
                <Loader2 size={15} strokeWidth={1.5} className="animate-spin" />
              ) : (
                <RefreshCw size={15} strokeWidth={1.5} />
              )}
              <span>{syncing ? 'Đang sync…' : 'Sync ngay'}</span>
            </button>
            <button
              type="button"
              onClick={onRefreshHealth}
              className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <RotateCw size={15} strokeWidth={1.5} />
              <span>Làm mới</span>
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2 text-[12px]">
          <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-1 text-[var(--text-secondary)]">
            Lịch cron: <span className="num-tabular text-[var(--text-primary)]">{health?.sync_cron ?? '—'}</span>
          </span>
          <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-1 text-[var(--text-secondary)]">
            Múi giờ: <span className="num-tabular text-[var(--text-primary)]">{health?.tz ?? '—'}</span>
          </span>
          <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-1 text-[var(--text-secondary)]">
            Bridge mode: <span className="num-tabular text-[var(--text-primary)]">{health?.bridge_mode ?? '—'}</span>
          </span>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
              <HardDrive size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
              <span>Dữ liệu &amp; Sao lưu</span>
            </span>
            <span>
              Dung lượng DB:{' '}
              <span className="num-tabular font-medium text-[var(--text-primary)]">
                {storage ? formatBytes(totalDbBytes) : '—'}
              </span>
            </span>
            <span>
              <span className="num-tabular font-medium text-[var(--text-primary)]">
                {storage?.backup_count ?? 0}
              </span>{' '}
              bản backup 30 ngày
            </span>
            <span>
              Mới nhất:{' '}
              <span className="num-tabular text-[var(--text-primary)]">
                {storage?.latest_backup_date ?? 'Chưa có'}
              </span>
            </span>
          </div>

          <a
            href="/api/digest/export?format=json"
            download
            className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
          >
            <Download size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
            <span>Tải backup JSON</span>
          </a>
        </div>
      </header>

      {newsStatus?.running && (
        <section className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-4 py-3 text-[13px]">
          <div className="flex min-w-0 items-center gap-2">
            <Loader2 size={15} strokeWidth={1.5} className="shrink-0 animate-spin text-[var(--accent-text)]" />
            <span className="font-medium text-[var(--text-primary)]">
              Đang quét Tin tức AI:
            </span>
            <span className="num-tabular truncate text-[var(--text-secondary)]">
              {newsStatus.phase === 'summarizing'
                ? `Tóm tắt ${newsStatus.clusterIndex}/${newsStatus.clusterTotal}`
                : `Tải nguồn ${newsStatus.sourceIndex}/${newsStatus.sourceTotal}`}
              {newsStatus.currentSourceName ? ` · ${newsStatus.currentSourceName}` : ''}
            </span>
          </div>
          <button
            type="button"
            disabled={stoppingNews}
            onClick={() => void handleStopNews()}
            className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90 disabled:opacity-50"
          >
            <Square size={12} strokeWidth={2} />
            <span>{stoppingNews ? 'Đang dừng…' : 'Dừng quét tin'}</span>
          </button>
        </section>
      )}

      {hasActiveQueue && activeQueue && (
        <section className="space-y-2.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[14px] font-medium text-[var(--text-primary)]">
              Hàng đợi phân tích (FIFO)
            </h3>
            <div className="flex items-center gap-2">
              <span className="num-tabular text-[12px] text-[var(--text-muted)]">
                {activeQueue.active_count} job đang hoạt động
              </span>
              <button
                type="button"
                disabled={stoppingAll}
                onClick={() => void handleStopAll()}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-2.5 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90 disabled:opacity-50"
              >
                <Square size={11} strokeWidth={2} />
                <span>{stoppingAll ? 'Đang dừng…' : 'Dừng tất cả'}</span>
              </button>
            </div>
          </div>

          <div className="divide-y divide-[var(--border-hairline)] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            {activeQueue.running_job && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[13px]">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="num-tabular shrink-0 text-[12px] font-medium text-[var(--accent-text)]">
                    #1
                  </span>
                  <Loader2 size={14} strokeWidth={1.5} className="shrink-0 animate-spin text-[var(--accent-text)]" />
                  <span className="truncate font-medium text-[var(--text-primary)]">
                    {activeQueue.running_job.repo_full_name}
                  </span>
                  <span className="num-tabular text-[12px] text-[var(--text-muted)]">
                    {activeQueue.running_job.engine} · {activeQueue.running_job.mode}
                  </span>
                </div>
                <span className="rounded-[4px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-text)]">
                  Đang chạy
                </span>
              </div>
            )}

            {activeQueue.queued_jobs.map((job, idx) => {
              const pos = activeQueue.running_job ? idx + 2 : idx + 1;
              const isCancelling = cancellingId === job.id;
              return (
                <div
                  key={job.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[13px]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="num-tabular shrink-0 text-[12px] text-[var(--text-muted)]">
                      #{pos}
                    </span>
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {job.repo_full_name}
                    </span>
                    <span className="num-tabular text-[12px] text-[var(--text-muted)]">
                      {job.engine} · {job.mode}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                      Đang chờ
                    </span>
                    {onCancelQueuedJob && (
                      <button
                        type="button"
                        disabled={isCancelling}
                        onClick={() => void handleCancelClick(job.id)}
                        aria-label={`Hủy job ${job.repo_full_name}`}
                        className="radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-2 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90 disabled:opacity-50"
                      >
                        <X size={13} strokeWidth={1.5} />
                        <span>{isCancelling ? 'Đang hủy…' : 'Hủy'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h3 className="text-[14px] font-medium text-[var(--text-primary)]">Dịch vụ hạ tầng &amp; AI</h3>
        {!health ? (
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 text-[13px] text-[var(--text-muted)]">
            Chưa có dữ liệu health. Bấm “Làm mới” để kiểm tra kết nối.
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {CORE_SERVICES.map((entry) => {
                const svc = findService(entry.key, entry.label);
                return (
                  <ServiceCard
                    key={entry.key}
                    label={entry.label}
                    status={svc?.status ?? 'offline'}
                    detail={svc?.detail ?? 'Chưa có thông tin'}
                    latencyMs={svc?.latency_ms}
                  />
                );
              })}
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {ENGINE_SERVICES.map((entry) => {
                const svc = findService(entry.key, entry.label);
                return (
                  <ServiceCard
                    key={entry.key}
                    label={entry.label}
                    status={svc?.status ?? 'offline'}
                    detail={svc?.detail ?? 'Chưa có thông tin'}
                    latencyMs={svc?.latency_ms}
                  />
                );
              })}
            </div>
          </div>
        )}
      </section>

      <section>
        <h3 className="text-[14px] font-medium text-[var(--text-primary)]">Lịch sử sync</h3>
        <div className="mt-2 overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)]">
          {syncRuns.length === 0 ? (
            <div className="p-4 text-[13px] text-[var(--text-muted)]">
              Chưa có lần sync nào được ghi nhận.
            </div>
          ) : (
            <table className="w-full min-w-[820px] border-collapse text-left text-[12px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--text-secondary)]">
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">Thời gian</th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">Nguồn</th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">Trạng thái</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">Quét</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">Mới</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">Release</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">Giữ nguyên</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">Lỗi</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">Quota GitHub</th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">Ghi chú</th>
                </tr>
              </thead>
              <tbody>
                {syncRuns.map((run) => (
                  <tr
                    key={run.id}
                    className="border-t border-[var(--border-hairline)] align-top text-[var(--text-secondary)]"
                  >
                    <td className="num-tabular whitespace-nowrap px-3 py-2.5 text-[var(--text-primary)]">
                      {formatDateTime(run.started_at)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">{run.trigger}</td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <span
                        className={`inline-block rounded-[4px] border px-2 py-0.5 ${
                          RUN_STATUS_META[run.status] ?? RUN_STATUS_META.partial
                        }`}
                      >
                        {run.status}
                      </span>
                    </td>
                    <td className="num-tabular px-3 py-2.5 text-right">{run.scanned_count}</td>
                    <td className="num-tabular px-3 py-2.5 text-right">{run.new_count}</td>
                    <td className="num-tabular px-3 py-2.5 text-right">{run.new_release_count}</td>
                    <td className="num-tabular px-3 py-2.5 text-right">{run.unchanged_count}</td>
                    <td className="num-tabular px-3 py-2.5 text-right">{run.error_count}</td>
                    <td className="num-tabular px-3 py-2.5 text-right">
                      {run.github_quota_remaining ?? '—'}
                    </td>
                    <td className="max-w-[280px] px-3 py-2.5 text-[var(--text-muted)]">
                      {run.notes || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
