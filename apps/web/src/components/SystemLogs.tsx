import { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Download,
  HardDrive,
  History,
  ListOrdered,
  Loader2,
  MessageSquare,
  Play,
  RefreshCw,
  RotateCw,
  ScrollText,
  Server,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteShoutout,
  fetchNewsBulkTaskStatus,
  fetchNewsRuns,
  fetchNewsStatus,
  fetchShoutouts,
  stopAllJobs,
  stopNewsBulkTask,
  stopNewsSync,
  stopRepoSync,
  triggerNewsSync,
} from '../api';
import type {
  ActiveQueueSnapshot,
  HealthResponse,
  NewsBulkTaskStatus,
  NewsSyncRun,
  NewsSyncStatus,
  ShoutoutItem,
  SyncRun,
} from '../types';
import { formatDateTime } from '../utils/format';
import { AnalyticsDashboardPanel } from './AnalyticsDashboardPanel';
import { CollapsibleSection } from './CollapsibleSection';
import { HelpTip } from './HelpTip';

interface SystemLogsProps {
  health: HealthResponse | null;
  syncRuns: SyncRun[];
  syncing: boolean;
  activeQueue?: ActiveQueueSnapshot | null;
  onTriggerSync: () => void;
  onRefreshHealth: () => void;
  onCancelQueuedJob?: (jobId: string) => Promise<void> | void;
}

type LogTabKey = 'news_sync' | 'bulk_ai' | 'repo_jobs';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function newsPhaseVi(phase: NewsSyncStatus['phase']): string {
  switch (phase) {
    case 'fetching':
      return 'Đang tải nguồn tin';
    case 'clustering':
      return 'Đang gom cụm';
    case 'summarizing':
      return 'Đang tóm tắt AI';
    case 'publishing':
      return 'Đang xuất bản Vercel';
    case 'done':
      return 'Hoàn tất';
    case 'error':
      return 'Gặp lỗi';
    default:
      return 'Đang nghỉ';
  }
}

const CORE_SERVICES: Array<{ key: string; label: string }> = [
  { key: 'goodailist', label: 'Kho Repo' },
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
  const [startingNews, setStartingNews] = useState(false);
  const [stoppingRepo, setStoppingRepo] = useState(false);
  const [stoppingBulk, setStoppingBulk] = useState(false);
  const [newsStatus, setNewsStatus] = useState<NewsSyncStatus | null>(null);
  const [newsRuns, setNewsRuns] = useState<NewsSyncRun[]>([]);
  const [expandedNewsRunId, setExpandedNewsRunId] = useState<string | null>(null);
  const [bulkStatus, setBulkStatus] = useState<NewsBulkTaskStatus | null>(null);
  const [logTab, setLogTab] = useState<LogTabKey>('news_sync');
  const [shoutouts, setShoutouts] = useState<ShoutoutItem[]>([]);
  const [shoutoutTotal, setShoutoutTotal] = useState(0);
  const [deletingShoutoutId, setDeletingShoutoutId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const SYS_SECTION_KEYS = ['analytics', 'tasks', 'queue', 'services', 'repo_history', 'news_history', 'logs', 'shoutouts'] as const;
  type SysSectionKey = (typeof SYS_SECTION_KEYS)[number];
  const [openSections, setOpenSections] = useState<Record<SysSectionKey, boolean>>({
    analytics: true,
    tasks: true,
    queue: false,
    services: false,
    repo_history: false,
    news_history: false,
    logs: false,
    shoutouts: false,
  });
  const toggleSection = (key: SysSectionKey) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  const allOpen = SYS_SECTION_KEYS.every((k) => openSections[k]);
  const toggleAllSections = () => {
    const next = !allOpen;
    setOpenSections({
      analytics: next,
      tasks: next,
      queue: next,
      services: next,
      repo_history: next,
      news_history: next,
      logs: next,
      shoutouts: next,
    });
  };

  useEffect(() => {
    let alive = true;
    const poll = () => {
      if (document.hidden) return;
      fetchNewsStatus()
        .then((s) => {
          if (alive) setNewsStatus(s);
        })
        .catch(() => {});
      fetchNewsRuns(20)
        .then((r) => {
          if (alive) setNewsRuns(r.items ?? []);
        })
        .catch(() => {});
      fetchNewsBulkTaskStatus()
        .then((b) => {
          if (alive) setBulkStatus(b);
        })
        .catch(() => {});
      fetchShoutouts()
        .then((sh) => {
          if (alive) {
            setShoutouts(sh.items ?? []);
            setShoutoutTotal(sh.total ?? 0);
          }
        })
        .catch(() => {});
    };
    const onVisibilityChange = () => {
      if (!document.hidden) poll();
    };
    poll();
    const timer = window.setInterval(poll, 2500);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const handleStopAll = async () => {
    const activeCount = activeQueue?.active_count ?? 0;
    if (!window.confirm(`Dừng tất cả ${activeCount} job phân tích đang chạy hoặc chờ?`)) {
      return;
    }
    setStoppingAll(true);
    setActionMsg(null);
    try {
      const res = await stopAllJobs();
      setActionMsg({ kind: 'ok', text: `Đã dừng ${res.cancelled} job phân tích trong hàng đợi.` });
      onRefreshHealth();
    } catch (err) {
      setActionMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không dừng được hàng đợi.',
      });
    } finally {
      setStoppingAll(false);
    }
  };

  const handleStartNews = async () => {
    setStartingNews(true);
    setActionMsg(null);
    try {
      setLogTab('news_sync');
      void triggerNewsSync()
        .then(() => fetchNewsStatus().then(setNewsStatus).catch(() => {}))
        .catch((err) => {
          setActionMsg({
            kind: 'error',
            text: err instanceof Error ? err.message : 'Không khởi chạy được quét tin.',
          });
        })
        .finally(() => setStartingNews(false));
      setTimeout(() => {
        void fetchNewsStatus().then(setNewsStatus).catch(() => {});
      }, 300);
    } catch (err) {
      setStartingNews(false);
      setActionMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không khởi chạy được quét tin.',
      });
    }
  };

  const handleStopNews = async () => {
    setStoppingNews(true);
    setActionMsg(null);
    try {
      await stopNewsSync();
      setActionMsg({ kind: 'ok', text: 'Đã gửi yêu cầu dừng quét Tin tức AI.' });
      const s = await fetchNewsStatus().catch(() => null);
      if (s) setNewsStatus(s);
    } catch (err) {
      setActionMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không dừng được quét tin.',
      });
    } finally {
      setStoppingNews(false);
    }
  };

  const handleStopRepo = async () => {
    setStoppingRepo(true);
    setActionMsg(null);
    try {
      await stopRepoSync();
      setActionMsg({ kind: 'ok', text: 'Đã gửi yêu cầu dừng đồng bộ Repo.' });
      onRefreshHealth();
    } catch (err) {
      setActionMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không dừng được đồng bộ Repo.',
      });
    } finally {
      setStoppingRepo(false);
    }
  };

  const handleStopBulk = async () => {
    setStoppingBulk(true);
    setActionMsg(null);
    try {
      await stopNewsBulkTask();
      setActionMsg({ kind: 'ok', text: 'Đã gửi yêu cầu dừng tác vụ AI hàng loạt.' });
      const b = await fetchNewsBulkTaskStatus().catch(() => null);
      if (b) setBulkStatus(b);
    } catch (err) {
      setActionMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không dừng được tác vụ AI hàng loạt.',
      });
    } finally {
      setStoppingBulk(false);
    }
  };

  const services = health?.services ?? [];
  const storage = health?.storage;
  const totalDbBytes = (storage?.db_bytes ?? 0) + (storage?.db_wal_bytes ?? 0);
  const hasActiveQueue = Boolean(
    activeQueue && (activeQueue.running_job || activeQueue.queued_jobs.length > 0),
  );
  const latestRun = syncRuns[0] ?? null;
  const newsRunning = Boolean(newsStatus?.running) || startingNews;
  const bulkRunning = Boolean(bulkStatus?.running);
  const recentCompleted = activeQueue?.recently_completed ?? [];

  const handleCancelClick = async (jobId: string, repoName?: string) => {
    if (!onCancelQueuedJob || cancellingId) return;
    const label = repoName ? `job "${repoName}"` : 'job đang chờ này';
    if (!window.confirm(`Hủy ${label} khỏi hàng đợi?`)) {
      return;
    }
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

  const newsPct =
    newsStatus && newsStatus.running
      ? (() => {
          const total =
            newsStatus.phase === 'summarizing' ? newsStatus.clusterTotal : newsStatus.sourceTotal;
          const current =
            newsStatus.phase === 'summarizing' ? newsStatus.clusterIndex : newsStatus.sourceIndex;
          return total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
        })()
      : 0;

  const bulkPct =
    bulkStatus && bulkStatus.total > 0
      ? Math.min(100, Math.round((bulkStatus.currentIndex / bulkStatus.total) * 100))
      : 0;

  const healthyServicesCount = [...CORE_SERVICES, ...ENGINE_SERVICES].filter((entry) => {
    const svc = findService(entry.key, entry.label);
    return svc?.status === 'ok';
  }).length;
  const totalServicesCount = CORE_SERVICES.length + ENGINE_SERVICES.length;
  const anyTaskRunning = syncing || newsRunning || bulkRunning;
  const pill = (text: string, tone: 'ok' | 'active' | 'warn' | 'muted' = 'muted') => {
    const cls =
      tone === 'ok'
        ? RUN_STATUS_META.ok
        : tone === 'active'
          ? RUN_STATUS_META.running
          : tone === 'warn'
            ? RUN_STATUS_META.partial
            : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]';
    return (
      <span className={`num-tabular rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${cls}`}>
        {text}
      </span>
    );
  };

  return (
    <div className="mx-auto max-w-[1160px] space-y-3 px-4 py-5">
      {/* HEADER */}
      <header className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="type-h1 font-semibold text-[var(--text-primary)]">
              Hệ thống &amp; Logs
            </h2>
            <p className="type-small mt-1 text-[var(--text-secondary)]">
              Bấm từng mục để mở hoặc thu gọn khi cần tra cứu.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleAllSections}
              className="radar-transition-surface inline-flex h-8 items-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              {allOpen ? 'Thu gọn tất cả' : 'Mở tất cả'}
            </button>
            <button
              type="button"
              onClick={() => {
                onRefreshHealth();
                void fetchNewsStatus().then(setNewsStatus).catch(() => {});
                void fetchNewsRuns(20).then((r) => setNewsRuns(r.items ?? [])).catch(() => {});
                void fetchNewsBulkTaskStatus().then(setBulkStatus).catch(() => {});
              }}
              className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <RotateCw size={14} strokeWidth={1.5} />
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
            <span className="num-tabular">
              {storage?.backup_count ?? 0} bản backup 30 ngày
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

      {actionMsg && (
        <div
          role="status"
          className={`flex items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-[12px] ${
            actionMsg.kind === 'error'
              ? 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
              : 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
          }`}
        >
          <span>{actionMsg.text}</span>
          <button
            type="button"
            onClick={() => setActionMsg(null)}
            aria-label="Đóng thông báo"
            className="opacity-70 hover:opacity-100"
          >
            <X size={13} strokeWidth={1.5} />
          </button>
        </div>
      )}

      {/* SECTION 1: LIVE TASK CONTROL CENTER */}
      <CollapsibleSection
        title="Điều khiển tác vụ đang chạy"
        description="Sync repo, quét tin tức AI và tác vụ AI hàng loạt"
        icon={<Activity size={16} strokeWidth={1.5} />}
        badge={pill(anyTaskRunning ? 'Đang chạy' : 'Đang nghỉ', anyTaskRunning ? 'active' : 'muted')}
        open={openSections.tasks}
        onToggle={() => toggleSection('tasks')}
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {/* Card 1: Repo Sync */}
          <div className="flex flex-col justify-between gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                  Đồng bộ Repo
                </span>
                <span
                  className={`rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${
                    syncing
                      ? RUN_STATUS_META.running
                      : latestRun?.status === 'ok'
                        ? RUN_STATUS_META.ok
                        : latestRun?.status === 'failed'
                          ? RUN_STATUS_META.failed
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                  }`}
                >
                  {syncing ? 'Đang chạy' : latestRun ? latestRun.status : 'Đang nghỉ'}
                </span>
              </div>
              <p className="text-[12px] text-[var(--text-secondary)]">
                {syncing
                  ? 'Đang làm mới Kho Repo, ảnh README và kiểm tra release GitHub.'
                  : latestRun
                    ? `Gần nhất: ${formatDateTime(latestRun.started_at)} (${latestRun.new_count} mới, ${latestRun.new_release_count} release)`
                    : 'Chưa ghi nhận lượt đồng bộ.'}
              </p>
              {latestRun?.notes && (
                <p className="truncate text-[11px] text-[var(--text-muted)]" title={latestRun.notes}>
                  {latestRun.notes}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              {syncing ? (
                <button
                  type="button"
                  disabled={stoppingRepo}
                  onClick={() => void handleStopRepo()}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90 disabled:opacity-50"
                >
                  <Square size={11} strokeWidth={2} />
                  <span>{stoppingRepo ? 'Đang dừng…' : 'Dừng sync'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={onTriggerSync}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[8px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-50"
                >
                  <RefreshCw size={13} strokeWidth={1.5} />
                  <span>Sync ngay</span>
                </button>
              )}
            </div>
          </div>

          {/* Card 2: News Sync */}
          <div className="flex flex-col justify-between gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                  Quét Tin tức AI
                </span>
                <span
                  className={`rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${
                    newsRunning
                      ? RUN_STATUS_META.running
                      : newsStatus?.phase === 'error'
                        ? RUN_STATUS_META.failed
                        : newsStatus?.phase === 'done'
                          ? RUN_STATUS_META.ok
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                  }`}
                >
                  {newsStatus ? newsPhaseVi(newsStatus.phase) : 'Đang nghỉ'}
                </span>
              </div>
              <p className="num-tabular text-[12px] text-[var(--text-secondary)]">
                {newsStatus?.running
                  ? newsStatus.phase === 'summarizing'
                    ? `Tóm tắt cụm ${newsStatus.clusterIndex}/${newsStatus.clusterTotal}`
                    : `Nguồn ${newsStatus.sourceIndex}/${newsStatus.sourceTotal}`
                  : newsStatus?.finishedAt
                    ? `Xong lúc ${formatDateTime(newsStatus.finishedAt)} (${newsStatus.itemsKept} tin giữ)`
                    : 'Chưa chạy trong phiên này.'}
              </p>
              {newsStatus?.running && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface)]">
                  <div className="h-full bg-[var(--accent)]" style={{ width: `${newsPct}%` }} />
                </div>
              )}
              {newsStatus?.currentSourceName && newsStatus.running && (
                <p className="truncate text-[11px] text-[var(--text-muted)]">
                  Nguồn: {newsStatus.currentSourceName}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              {newsRunning ? (
                <button
                  type="button"
                  disabled={stoppingNews}
                  onClick={() => void handleStopNews()}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90 disabled:opacity-50"
                >
                  <Square size={11} strokeWidth={2} />
                  <span>{stoppingNews ? 'Đang dừng…' : 'Dừng quét tin'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={newsRunning}
                  onClick={() => void handleStartNews()}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                >
                  <Play size={13} strokeWidth={1.5} />
                  <span>Quét tin ngay</span>
                </button>
              )}
            </div>
          </div>

          {/* Card 3: Bulk AI News Task */}
          <div className="flex flex-col justify-between gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                  Tác vụ AI hàng loạt
                </span>
                <span
                  className={`rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${
                    bulkRunning
                      ? RUN_STATUS_META.running
                      : bulkStatus?.cancelled
                        ? RUN_STATUS_META.partial
                        : bulkStatus && bulkStatus.total > 0
                          ? RUN_STATUS_META.ok
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                  }`}
                >
                  {bulkRunning
                    ? 'Đang chạy'
                    : bulkStatus?.cancelled
                      ? 'Đã dừng'
                      : bulkStatus && bulkStatus.total > 0
                        ? 'Hoàn tất'
                        : 'Đang nghỉ'}
                </span>
              </div>
              <p className="num-tabular text-[12px] text-[var(--text-secondary)]">
                {bulkStatus && bulkStatus.total > 0
                  ? `${bulkStatus.kind === 'deep_dive' ? 'Tìm hiểu sâu' : 'Tóm tắt lại AI'}: ${bulkStatus.currentIndex}/${bulkStatus.total} (xong ${bulkStatus.succeeded}, lỗi ${bulkStatus.failed})`
                  : 'Chọn bài ở tab Quốc tế hoặc Việt Nam để chạy nền.'}
              </p>
              {bulkRunning && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface)]">
                  <div className="h-full bg-[var(--accent)]" style={{ width: `${bulkPct}%` }} />
                </div>
              )}
              {bulkRunning && bulkStatus?.currentTitle && (
                <p className="truncate text-[11px] text-[var(--text-muted)]">
                  {bulkStatus.currentTitle}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              {bulkRunning ? (
                <button
                  type="button"
                  disabled={stoppingBulk}
                  onClick={() => void handleStopBulk()}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90 disabled:opacity-50"
                >
                  <Square size={11} strokeWidth={2} />
                  <span>{stoppingBulk ? 'Đang dừng…' : 'Dừng ngay'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setLogTab('bulk_ai');
                    setOpenSections((prev) => ({ ...prev, logs: true }));
                  }}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <span>Mở log AI</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </CollapsibleSection>

      {/* SECTION 2: FIFO REPO ANALYSIS QUEUE */}
      <CollapsibleSection
        title="Hàng đợi phân tích Repo (FIFO)"
        description={hasActiveQueue && activeQueue ? `${activeQueue.active_count} job đang hoạt động` : 'Hiện đang trống'}
        icon={<ListOrdered size={16} strokeWidth={1.5} />}
        badge={pill(
          hasActiveQueue && activeQueue ? `${activeQueue.active_count} job` : 'Trống',
          hasActiveQueue ? 'active' : 'muted',
        )}
        open={openSections.queue}
        onToggle={() => toggleSection('queue')}
        actions={
          hasActiveQueue && activeQueue ? (
            <button
              type="button"
              disabled={stoppingAll}
              onClick={() => void handleStopAll()}
              className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-2.5 text-[11px] font-medium text-[var(--sem-danger)] hover:opacity-90 disabled:opacity-50"
            >
              <Square size={10} strokeWidth={2} />
              <span>{stoppingAll ? 'Đang dừng…' : 'Dừng tất cả'}</span>
            </button>
          ) : null
        }
      >
        <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          {!hasActiveQueue || !activeQueue ? (
            <div className="px-4 py-3 text-[13px] text-[var(--text-muted)]">
              Hàng đợi phân tích repo hiện đang trống.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {activeQueue.running_job && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-[13px]">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="num-tabular shrink-0 text-[12px] font-medium text-[var(--accent-text)]">
                      #1
                    </span>
                    <Loader2 size={14} strokeWidth={1.5} className="shrink-0 animate-spin text-[var(--accent-text)]" />
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {activeQueue.running_job.repo_full_name}
                    </span>
                    <span className="num-tabular text-[12px] text-[var(--text-muted)]">
                      {activeQueue.running_job.engine} ({activeQueue.running_job.mode})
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
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-[13px]"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="num-tabular shrink-0 text-[12px] text-[var(--text-muted)]">
                        #{pos}
                      </span>
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {job.repo_full_name}
                      </span>
                      <span className="num-tabular text-[12px] text-[var(--text-muted)]">
                        {job.engine} ({job.mode})
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                        Đang chờ
                      </span>
                      {onCancelQueuedJob && (
                        <button
                          type="button"
                          disabled={isCancelling}
                          onClick={() => void handleCancelClick(job.id, job.repo_full_name)}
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
          )}
        </div>
      </CollapsibleSection>

      {/* SECTION 3: INFRASTRUCTURE & AI SERVICES */}
      <CollapsibleSection
        title="Dịch vụ hạ tầng & AI"
        description="Kho Repo, GitHub API, Strata, Agent Bridge và các tích hợp đang bật"
        icon={<Server size={16} strokeWidth={1.5} />}
        badge={
          health
            ? pill(
                `${healthyServicesCount}/${totalServicesCount} OK`,
                healthyServicesCount === totalServicesCount ? 'ok' : 'warn',
              )
            : pill('Chưa có', 'muted')
        }
        open={openSections.services}
        onToggle={() => toggleSection('services')}
      >
        {!health ? (
          <div className="text-[13px] text-[var(--text-muted)]">
            Chưa có dữ liệu health. Bấm “Làm mới” để kiểm tra kết nối.
          </div>
        ) : (
          <div className="space-y-3">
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

            <div className="flex flex-wrap items-center gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[12px]">
              <span className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)]">
                <span>CLI qua Agent Bridge:</span>
                <HelpTip
                  title="CLI engines dự phòng"
                  hint="hermes, agy và opencode chỉ hoạt động khi BRIDGE_MODE=http trên Linux host. Khi dùng Strata local thì không bắt buộc."
                />
              </span>
              {ENGINE_SERVICES.map((entry) => {
                const svc = findService(entry.key, entry.label);
                const meta = STATUS_META[svc?.status ?? 'offline'] ?? STATUS_META.offline;
                return (
                  <span
                    key={entry.key}
                    title={svc?.detail || 'Chưa có thông tin'}
                    className={`inline-flex items-center gap-1.5 rounded-[5px] border px-2 py-0.5 text-[11px] font-medium ${meta.pill}`}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: meta.color }}
                      aria-hidden="true"
                    />
                    <span>{entry.label}</span>
                  </span>
                );
              })}
            </div>

            {health.integrations && health.integrations.length > 0 && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
                {health.integrations.map((intg) => {
                  const tone = !intg.enabled
                    ? 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                    : intg.configured
                      ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                      : 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]';
                  const stateText = !intg.enabled
                    ? 'Đang tắt'
                    : intg.configured
                      ? 'Sẵn sàng'
                      : 'Thiếu cấu hình';
                  return (
                    <div
                      key={intg.key}
                      className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-[12px] font-medium text-[var(--text-primary)]">
                          {intg.name}
                        </span>
                        <span className={`shrink-0 rounded-[4px] border px-1.5 py-0.5 text-[10px] font-medium ${tone}`}>
                          {stateText}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-[11px] text-[var(--text-muted)]" title={intg.detail}>
                        {intg.detail}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </CollapsibleSection>

      {/* SECTION 4: REPO SYNC RUN HISTORY */}
      <CollapsibleSection
        title="Lịch sử đồng bộ Repo"
        description={latestRun ? `Gần nhất: ${formatDateTime(latestRun.started_at)} (${latestRun.status})` : 'Chưa có lượt nào'}
        icon={<History size={16} strokeWidth={1.5} />}
        badge={pill(`${syncRuns.length} lượt`)}
        open={openSections.repo_history}
        onToggle={() => toggleSection('repo_history')}
      >
        <div className="overflow-x-auto rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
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
      </CollapsibleSection>

      {/* SECTION 4B: PERSISTENT NEWS SYNC RUN HISTORY */}
      <CollapsibleSection
        title="Lịch sử quét tin tức (SQLite)"
        description={
          newsRuns[0]
            ? `Gần nhất: ${formatDateTime(newsRuns[0].started_at)} (${newsRuns[0].status})`
            : 'Chưa có lượt quét tin nào được lưu'
        }
        icon={<History size={16} strokeWidth={1.5} />}
        badge={pill(`${newsRuns.length} lượt`)}
        open={openSections.news_history}
        onToggle={() => toggleSection('news_history')}
      >
        <div className="overflow-x-auto rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          {newsRuns.length === 0 ? (
            <div className="p-4 text-[13px] text-[var(--text-muted)]">
              Chưa có lượt quét tin nào được lưu trong SQLite (sẽ bắt đầu ghi từ lần quét tiếp theo sau khi cập nhật bản v11).
            </div>
          ) : (
            <table className="w-full min-w-[820px] border-collapse text-left text-[12px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-[var(--text-secondary)]">
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">Thời gian</th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">Nguồn</th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">Trạng thái</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">Nguồn (lỗi)</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">Tin nạp (bỏ cũ)</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">Đã đăng / Chờ / Ẩn</th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">Ghi chú</th>
                </tr>
              </thead>
              <tbody>
                {newsRuns.map((run) => {
                  const isOpen = expandedNewsRunId === run.id;
                  return (
                    <tr
                      key={run.id}
                      onClick={() => setExpandedNewsRunId(isOpen ? null : run.id)}
                      className="cursor-pointer border-t border-[var(--border-hairline)] align-top text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      title="Bấm để xem/ẩn chi tiết log từng lượt quét"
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
                      <td className="num-tabular whitespace-nowrap px-3 py-2.5 text-right">
                        {run.sources_scanned} ({run.sources_failed})
                      </td>
                      <td className="num-tabular whitespace-nowrap px-3 py-2.5 text-right">
                        {run.items_ingested} ({run.items_skipped_old})
                      </td>
                      <td className="num-tabular whitespace-nowrap px-3 py-2.5 text-right">
                        {run.published_count} / {run.pending_count} / {run.hidden_count}
                      </td>
                      <td className="max-w-[300px] px-3 py-2.5 text-[var(--text-muted)]">
                        <div className="truncate">{run.notes || `${run.logs.length} dòng log`}</div>
                        {isOpen && run.logs.length > 0 && (
                          <ul className="mt-2 space-y-1 border-t border-[var(--border-hairline)] pt-2 text-[11px] text-[var(--text-secondary)]">
                            {run.logs.map((line, i) => (
                              <li key={i} className="break-words">{line}</li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </CollapsibleSection>

      {/* SECTION 5: CATEGORIZED LOG VIEWER (LIVE CONSOLE) */}
      <CollapsibleSection
        title="Nhật ký trực tiếp (Live Console)"
        description="Log phiên hiện tại cho quét tin, tác vụ AI hàng loạt và phân tích Repo"
        icon={<ScrollText size={16} strokeWidth={1.5} />}
        badge={pill(
          `${(newsStatus?.recentLogs.length ?? 0) + (bulkStatus?.recentLogs.length ?? 0) + recentCompleted.length} dòng`,
        )}
        open={openSections.logs}
        onToggle={() => toggleSection('logs')}
        actions={
          <div
            role="tablist"
            aria-label="Phân mục nhật ký"
            className="flex flex-wrap items-center gap-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-[11px]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={logTab === 'news_sync'}
              onClick={() => {
                setLogTab('news_sync');
                setOpenSections((prev) => ({ ...prev, logs: true }));
              }}
              className={`rounded-[6px] px-2 py-1 font-medium ${
                logTab === 'news_sync'
                  ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Quét tin ({newsStatus?.recentLogs.length ?? 0})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={logTab === 'bulk_ai'}
              onClick={() => {
                setLogTab('bulk_ai');
                setOpenSections((prev) => ({ ...prev, logs: true }));
              }}
              className={`rounded-[6px] px-2 py-1 font-medium ${
                logTab === 'bulk_ai'
                  ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              AI hàng loạt ({bulkStatus?.recentLogs.length ?? 0})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={logTab === 'repo_jobs'}
              onClick={() => {
                setLogTab('repo_jobs');
                setOpenSections((prev) => ({ ...prev, logs: true }));
              }}
              className={`rounded-[6px] px-2 py-1 font-medium ${
                logTab === 'repo_jobs'
                  ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Repo ({recentCompleted.length})
            </button>
          </div>
        }
      >
        <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 text-[12px]">
          {logTab === 'news_sync' && (() => {
            const liveLines = newsStatus?.recentLogs ?? [];
            return liveLines.length > 0 ? (
              <ul className="space-y-1.5 text-[var(--text-secondary)]">
                {liveLines.map((line, i) => (
                  <li key={i} className="break-words border-b border-[var(--border-hairline)] pb-1.5 last:border-b-0 last:pb-0">
                    {line}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--text-muted)]">
                <span>
                  {newsRuns[0]
                    ? `Chưa có log live trong phiên này. Lượt quét gần nhất: ${formatDateTime(newsRuns[0].started_at)} (${newsRuns[0].status}).`
                    : 'Chưa có nhật ký quét tin live trong phiên này.'}
                </span>
                {newsRuns[0] && (
                  <button
                    type="button"
                    onClick={() => {
                      setExpandedNewsRunId(newsRuns[0]!.id);
                      setOpenSections((prev) => ({ ...prev, news_history: true }));
                    }}
                    className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-text)] hover:border-[var(--accent-border)]"
                  >
                    Mở lịch sử quét tin
                  </button>
                )}
              </div>
            );
          })()}

          {logTab === 'bulk_ai' && (
            bulkStatus && bulkStatus.recentLogs.length > 0 ? (
              <ul className="space-y-1.5 text-[var(--text-secondary)]">
                {bulkStatus.recentLogs.map((line, i) => (
                  <li key={i} className="break-words border-b border-[var(--border-hairline)] pb-1.5 last:border-b-0 last:pb-0">
                    {line}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[var(--text-muted)]">Chưa có nhật ký tác vụ AI hàng loạt trong phiên này.</p>
            )
          )}

          {logTab === 'repo_jobs' && (
            recentCompleted.length > 0 ? (
              <div className="divide-y divide-[var(--border-hairline)]">
                {recentCompleted.map((job) => (
                  <div
                    key={job.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-medium text-[var(--text-primary)]">
                        {job.repo_full_name}
                      </div>
                      <div className="num-tabular text-[11px] text-[var(--text-muted)]">
                        {job.engine} ({job.mode}) lúc {formatDateTime(job.updated_at)}
                        {job.error ? ` — ${job.error}` : ''}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-[4px] border px-2 py-0.5 text-[11px] font-medium ${
                        job.status === 'done' ? RUN_STATUS_META.ok : RUN_STATUS_META.failed
                      }`}
                    >
                      {job.status === 'done' ? 'Hoàn tất' : 'Lỗi / Đã hủy'}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[var(--text-muted)]">Chưa có job phân tích repo nào vừa hoàn tất.</p>
            )
          )}
        </div>
      </CollapsibleSection>

      {/* SECTION 0: ANALYTICS & READER COMMENTS */}
      <CollapsibleSection
        title="Thống kê Tháng / Quý / Năm & Bình luận độc giả"
        description="Kết hợp số liệu xuất bản trên NAS với lượt xem, thích, chia sẻ và bình luận đồng bộ từ Vercel"
        icon={<BarChart3 size={16} strokeWidth={1.5} />}
        badge={
          <HelpTip
            align="right"
            title="Thống kê Tháng / Quý / Năm"
            hint="Số liệu xuất bản lấy trực tiếp từ SQLite NAS theo kỳ Tháng / Quý / Năm. Bấm 'Đồng bộ Vercel' để kéo bộ đếm tương tác và bình luận mới nhất từ bản public."
          />
        }
        open={openSections.analytics}
        onToggle={() => toggleSection('analytics')}
      >
        <AnalyticsDashboardPanel />
      </CollapsibleSection>

      {/* SECTION 6: READER SHOUTOUTS / FEEDBACK */}
      <CollapsibleSection
        title="Góp ý độc giả (Shoutouts)"
        description="Tin nhắn góp ý nhanh (≤200 ký tự) gửi từ chân trang"
        icon={<MessageSquare size={16} strokeWidth={1.5} />}
        badge={pill(`${shoutoutTotal} góp ý`, shoutoutTotal > 0 ? 'ok' : 'muted')}
        open={openSections.shoutouts}
        onToggle={() => toggleSection('shoutouts')}
      >
        {shoutouts.length === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)]">
            Chưa có góp ý nào được gửi từ ô Shoutout ở chân trang.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            {shoutouts.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-[12.5px]"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                    <span className="font-semibold text-[var(--text-primary)]">{item.author}</span>
                    <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 uppercase">
                      {item.source}
                    </span>
                    {item.page && <span>mục {item.page}</span>}
                    <span className="num-tabular">{formatDateTime(item.created_at)}</span>
                  </div>
                  <p className="break-words text-[var(--text-secondary)]">{item.message}</p>
                </div>
                <button
                  type="button"
                  disabled={deletingShoutoutId === item.id}
                  onClick={() => {
                    if (!window.confirm('Xóa góp ý này?')) return;
                    setDeletingShoutoutId(item.id);
                    void deleteShoutout(item.id)
                      .then(() => {
                        setShoutouts((prev) => prev.filter((s) => s.id !== item.id));
                        setShoutoutTotal((t) => Math.max(0, t - 1));
                      })
                      .catch(() => {})
                      .finally(() => setDeletingShoutoutId(null));
                  }}
                  aria-label="Xóa góp ý"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-muted)] hover:border-[var(--sem-danger-border)] hover:text-[var(--sem-danger)] disabled:opacity-50"
                >
                  <Trash2 size={13} strokeWidth={1.5} />
                </button>
              </div>
            ))}
          </div>
        )}
      </CollapsibleSection>
    </div>
  );
}
