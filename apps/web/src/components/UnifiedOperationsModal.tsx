import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Globe,
  Loader2,
  RefreshCw,
  Sparkles,
  Square,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  fetchNewsStatus,
  generateWeeklyInfographic,
  stopNewsSync,
  triggerUnifiedPublish,
  triggerUnifiedSync,
} from '../api';
import type {
  NewsSyncStatus,
  UnifiedPublishResponse,
  UnifiedPublishTarget,
  UnifiedSyncResponse,
  UnifiedSyncTarget,
  WeeklyTabTarget,
} from '../types';

export type OpsSectionKey = 'sync' | 'publish' | 'weekly';

interface UnifiedOperationsModalProps {
  open: boolean;
  initialSection?: OpsSectionKey;
  syncingRepo: boolean;
  onClose: () => void;
  onStopRepoSync?: () => Promise<void> | void;
  onCompleted?: (kind: OpsSectionKey) => void;
}

const SYNC_OPTIONS: Array<{ key: UnifiedSyncTarget; label: string; desc: string }> = [
  { key: 'repo', label: 'Repo GitHub', desc: 'Đồng bộ xu hướng & release mới' },
  { key: 'intl', label: 'Tin Quốc tế', desc: 'RSS, Hacker News, Reddit, YouTube quốc tế' },
  { key: 'vn', label: 'Tin Việt Nam', desc: 'VnExpress, GenK, Dân trí, Viblo, Tinh tế...' },
];

const PUBLISH_OPTIONS: Array<{ key: UnifiedPublishTarget; label: string; desc: string }> = [
  { key: 'repo', label: 'Repo sáng', desc: 'Watchlist, Top 10 & bài phân tích sâu' },
  { key: 'news', label: 'Tin tức', desc: 'Toàn bộ tin Quốc tế, Việt Nam & Quan tâm đã duyệt' },
  { key: 'weekly', label: 'Infographic tuần', desc: 'Bản tổng hợp 7 ngày mới nhất (4 mục)' },
  { key: 'ui_policy', label: 'Cấu hình UI', desc: '6 công tắc hiển thị & trần Telegram Shoutout' },
];

const WEEKLY_OPTIONS: Array<{ key: WeeklyTabTarget; label: string; desc: string }> = [
  { key: 'repo', label: 'Repo', desc: 'Tiêu đề & lời bình Top repo trong tuần' },
  { key: 'intl', label: 'Quốc tế', desc: 'Điểm nhấn AI / công nghệ thế giới' },
  { key: 'vn', label: 'Việt Nam', desc: 'Bức tranh công nghệ & chuyển đổi số VN' },
  { key: 'interests', label: 'Quan tâm', desc: 'Gợi ý đọc cuối tuần từ mục bạn đã lưu' },
];

function toggleItem<T extends string>(prev: T[], key: T): T[] {
  return prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
}

export function UnifiedOperationsModal({
  open,
  initialSection = 'publish',
  syncingRepo,
  onClose,
  onStopRepoSync,
  onCompleted,
}: UnifiedOperationsModalProps) {
  const [section, setSection] = useState<OpsSectionKey>(initialSection);

  // Sync state
  const [syncTargets, setSyncTargets] = useState<UnifiedSyncTarget[]>(['repo', 'intl', 'vn']);
  const [runningSync, setRunningSync] = useState(false);
  const [syncResult, setSyncResult] = useState<UnifiedSyncResponse | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [newsStatus, setNewsStatus] = useState<NewsSyncStatus | null>(null);

  // Publish state
  const [publishTargets, setPublishTargets] = useState<UnifiedPublishTarget[]>([
    'repo',
    'news',
    'weekly',
    'ui_policy',
  ]);
  const [broadcastTelegram, setBroadcastTelegram] = useState(false);
  const [runningPublish, setRunningPublish] = useState(false);
  const [publishResult, setPublishResult] = useState<UnifiedPublishResponse | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);

  // Weekly AI state
  const [weeklyTabs, setWeeklyTabs] = useState<WeeklyTabTarget[]>([
    'repo',
    'intl',
    'vn',
    'interests',
  ]);
  const [weeklyDays, setWeeklyDays] = useState(7);
  const [weeklyAutoPublish, setWeeklyAutoPublish] = useState(true);
  const [runningWeekly, setRunningWeekly] = useState(false);
  const [weeklyMsg, setWeeklyMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (open) {
      setSection(initialSection);
    }
  }, [open, initialSection]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const poll = () => {
      fetchNewsStatus()
        .then((s) => {
          if (alive) setNewsStatus(s);
        })
        .catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 2500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [open]);

  if (!open) return null;

  const allSyncSelected = syncTargets.length === SYNC_OPTIONS.length;
  const allPublishSelected = publishTargets.length === PUBLISH_OPTIONS.length;
  const allWeeklySelected = weeklyTabs.length === WEEKLY_OPTIONS.length;

  const newsRunning = Boolean(newsStatus?.running);
  const newsPct = newsRunning && newsStatus
    ? (() => {
        const total =
          newsStatus.phase === 'summarizing' ? newsStatus.clusterTotal : newsStatus.sourceTotal;
        const cur =
          newsStatus.phase === 'summarizing' ? newsStatus.clusterIndex : newsStatus.sourceIndex;
        return total > 0 ? Math.min(100, Math.round((cur / total) * 100)) : 0;
      })()
    : 0;

  const handleRunSync = async () => {
    if (syncTargets.length === 0 || runningSync) return;
    setRunningSync(true);
    setSyncError(null);
    setSyncResult(null);
    try {
      const payload = allSyncSelected ? 'all' : syncTargets;
      const res = await triggerUnifiedSync(payload);
      setSyncResult(res);
      onCompleted?.('sync');
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Lỗi khi chạy quét dữ liệu.');
    } finally {
      setRunningSync(false);
    }
  };

  const handleRunPublish = async () => {
    if (publishTargets.length === 0 || runningPublish) return;
    setRunningPublish(true);
    setPublishError(null);
    setPublishResult(null);
    try {
      const res = await triggerUnifiedPublish({
        targets: allPublishSelected ? 'all' : publishTargets,
        broadcast: broadcastTelegram && publishTargets.includes('repo'),
      });
      setPublishResult(res);
      onCompleted?.('publish');
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : 'Lỗi khi xuất bản lên Vercel.');
    } finally {
      setRunningPublish(false);
    }
  };

  const handleRunWeekly = async () => {
    if (weeklyTabs.length === 0 || runningWeekly) return;
    setRunningWeekly(true);
    setWeeklyMsg(null);
    try {
      const res = await generateWeeklyInfographic(
        weeklyDays,
        weeklyAutoPublish,
        allWeeklySelected ? undefined : weeklyTabs,
      );
      if (!res.ok) {
        setWeeklyMsg({ kind: 'error', text: res.error || 'Biên tập AI thất bại.' });
        return;
      }
      const modelLabel = res.snapshot?.model || res.snapshot?.generated_by || 'AI';
      const pubNote = weeklyAutoPublish
        ? res.published?.ok
          ? ' · Đã đẩy lên Vercel'
          : res.published?.error
            ? ` · Chưa đẩy Vercel (${res.published.error})`
            : ''
        : '';
      const tabLabel = allWeeklySelected ? 'tất cả 4 mục' : `${weeklyTabs.length} mục đã chọn`;
      setWeeklyMsg({
        kind: 'ok',
        text: `Đã biên tập xong ${tabLabel} (${weeklyDays} ngày · ${modelLabel})${pubNote}.`,
      });
      onCompleted?.('weekly');
    } catch (err) {
      setWeeklyMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Lỗi khi chạy Biên tập AI Infographic tuần.',
      });
    } finally {
      setRunningWeekly(false);
    }
  };

  const tabBtn = (active: boolean) =>
    `radar-transition-surface inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-[8px] px-2.5 text-[12.5px] font-semibold whitespace-nowrap ${
      active
        ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)] border border-[var(--accent-border)]'
        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] border border-transparent'
    }`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)] p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Trung tâm Tác vụ"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-[14px] border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-2xl">
        {/* Header */}
        <header className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]">
              <Zap size={16} strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-[15px] font-semibold text-[var(--text-primary)]">
                Trung tâm Tác vụ
              </h2>
              <p className="truncate text-[12px] text-[var(--text-muted)]">
                Gom chung Quét dữ liệu, Xuất bản Vercel và Infographic tuần
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng Trung tâm Tác vụ"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </header>

        {/* Segmented Tabs */}
        <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 sm:px-5">
          <div className="flex gap-1.5 overflow-x-auto">
            <button type="button" onClick={() => setSection('publish')} className={tabBtn(section === 'publish')}>
              <Globe size={14} strokeWidth={1.75} />
              <span>Xuất bản Vercel</span>
            </button>
            <button type="button" onClick={() => setSection('sync')} className={tabBtn(section === 'sync')}>
              <RefreshCw size={14} strokeWidth={1.75} className={runningSync || newsRunning || syncingRepo ? 'animate-spin' : ''} />
              <span>Quét dữ liệu</span>
            </button>
            <button type="button" onClick={() => setSection('weekly')} className={tabBtn(section === 'weekly')}>
              <Sparkles size={14} strokeWidth={1.75} />
              <span>Infographic tuần</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
          {/* SECTION: PUBLISH */}
          {section === 'publish' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                  Chọn mục muốn đẩy lên Vercel (Upstash Redis)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setPublishTargets(allPublishSelected ? [] : PUBLISH_OPTIONS.map((o) => o.key))
                  }
                  className="text-[12px] font-semibold text-[var(--accent-text)] hover:underline"
                >
                  {allPublishSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả (All)'}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {PUBLISH_OPTIONS.map((opt) => {
                  const checked = publishTargets.includes(opt.key);
                  return (
                    <label
                      key={opt.key}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-[10px] border p-3 transition-colors ${
                        checked
                          ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => setPublishTargets((prev) => toggleItem(prev, opt.key))}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                      <span className="min-w-0 space-y-0.5">
                        <span className="block text-[13px] font-semibold text-[var(--text-primary)]">
                          {opt.label}
                        </span>
                        <span className="block text-[11.5px] text-[var(--text-muted)]">{opt.desc}</span>
                      </span>
                    </label>
                  );
                })}
              </div>

              {publishTargets.includes('repo') && (
                <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={broadcastTelegram}
                    onChange={(e) => setBroadcastTelegram(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  <span>Gửi kèm bản tin Telegram &ldquo;Sáng nay 5 phút&rdquo; sau khi xuất bản Repo</span>
                </label>
              )}

              {publishError && (
                <div className="rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 py-2 text-[12.5px] text-[var(--sem-danger)]">
                  {publishError}
                </div>
              )}

              {publishResult && (
                <div className="space-y-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[12px]">
                  <div className="font-semibold text-[var(--text-primary)]">Kết quả xuất bản:</div>
                  <ul className="space-y-1">
                    {publishResult.results.repo && (
                      <li className="flex items-center gap-2">
                        {publishResult.results.repo.ok ? (
                          <CheckCircle2 size={14} className="shrink-0 text-[var(--sem-positive)]" />
                        ) : (
                          <XCircle size={14} className="shrink-0 text-[var(--sem-danger)]" />
                        )}
                        <span>
                          <strong>Repo sáng:</strong>{' '}
                          {publishResult.results.repo.ok
                            ? `OK (${publishResult.results.repo.edition_date ?? ''})${publishResult.results.repo.telegram_sent ? ' · Đã gửi Telegram' : ''}`
                            : publishResult.results.repo.error}
                        </span>
                      </li>
                    )}
                    {publishResult.results.news && (
                      <li className="flex items-center gap-2">
                        {publishResult.results.news.ok ? (
                          <CheckCircle2 size={14} className="shrink-0 text-[var(--sem-positive)]" />
                        ) : (
                          <XCircle size={14} className="shrink-0 text-[var(--sem-danger)]" />
                        )}
                        <span>
                          <strong>Tin tức:</strong>{' '}
                          {publishResult.results.news.ok
                            ? publishResult.results.news.skipped
                              ? `Không đổi (${publishResult.results.news.count ?? 0} bài)`
                              : `OK (${publishResult.results.news.count ?? 0} bài · +${publishResult.results.news.added ?? 0} mới / ~${publishResult.results.news.updated ?? 0} cập nhật)`
                            : publishResult.results.news.error}
                        </span>
                      </li>
                    )}
                    {publishResult.results.weekly && (
                      <li className="flex items-center gap-2">
                        {publishResult.results.weekly.ok ? (
                          <CheckCircle2 size={14} className="shrink-0 text-[var(--sem-positive)]" />
                        ) : (
                          <XCircle size={14} className="shrink-0 text-[var(--sem-danger)]" />
                        )}
                        <span>
                          <strong>Infographic tuần:</strong>{' '}
                          {publishResult.results.weekly.ok ? 'OK' : publishResult.results.weekly.error}
                        </span>
                      </li>
                    )}
                    {publishResult.results.ui_policy && (
                      <li className="flex items-center gap-2">
                        {publishResult.results.ui_policy.ok ? (
                          <CheckCircle2 size={14} className="shrink-0 text-[var(--sem-positive)]" />
                        ) : (
                          <XCircle size={14} className="shrink-0 text-[var(--sem-danger)]" />
                        )}
                        <span>
                          <strong>Cấu hình UI:</strong>{' '}
                          {publishResult.results.ui_policy.ok ? 'OK' : publishResult.results.ui_policy.error}
                        </span>
                      </li>
                    )}
                  </ul>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={runningPublish || publishTargets.length === 0}
                  onClick={() => void handleRunPublish()}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[13px] font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-50"
                >
                  {runningPublish ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Globe size={15} />
                  )}
                  <span>
                    {runningPublish
                      ? 'Đang xuất bản…'
                      : allPublishSelected
                        ? 'Xuất bản tất cả (4 mục)'
                        : `Xuất bản (${publishTargets.length} mục)`}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* SECTION: SYNC */}
          {section === 'sync' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                  Chọn khu vực muốn quét dữ liệu mới
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSyncTargets(allSyncSelected ? [] : SYNC_OPTIONS.map((o) => o.key))
                  }
                  className="text-[12px] font-semibold text-[var(--accent-text)] hover:underline"
                >
                  {allSyncSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả (All)'}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {SYNC_OPTIONS.map((opt) => {
                  const checked = syncTargets.includes(opt.key);
                  return (
                    <label
                      key={opt.key}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-[10px] border p-3 transition-colors ${
                        checked
                          ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => setSyncTargets((prev) => toggleItem(prev, opt.key))}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                      <span className="min-w-0 space-y-0.5">
                        <span className="block text-[13px] font-semibold text-[var(--text-primary)]">
                          {opt.label}
                        </span>
                        <span className="block text-[11.5px] text-[var(--text-muted)]">{opt.desc}</span>
                      </span>
                    </label>
                  );
                })}
              </div>

              {(newsRunning || syncingRepo) && (
                <div className="space-y-2 rounded-[10px] border border-[var(--accent-border)] bg-[var(--bg-surface)] p-3 text-[12px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--accent-text)]">
                      <Loader2 size={13} className="animate-spin" />
                      <span>
                        {newsRunning && syncingRepo
                          ? 'Đang quét Repo & Tin tức...'
                          : newsRunning
                            ? `Đang quét tin (${newsPct}%) · ${newsStatus?.currentSourceName || newsStatus?.currentClusterTitle || ''}`
                            : 'Đang đồng bộ Repo GitHub...'}
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      {syncingRepo && onStopRepoSync && (
                        <button
                          type="button"
                          onClick={() => void onStopRepoSync()}
                          className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-2 text-[11px] font-medium text-[var(--sem-danger)]"
                        >
                          <Square size={10} />
                          <span>Dừng Repo</span>
                        </button>
                      )}
                      {newsRunning && (
                        <button
                          type="button"
                          onClick={() => void stopNewsSync()}
                          className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-2 text-[11px] font-medium text-[var(--sem-danger)]"
                        >
                          <Square size={10} />
                          <span>Dừng Tin</span>
                        </button>
                      )}
                    </div>
                  </div>
                  {newsRunning && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-card)]">
                      <div
                        className="h-full rounded-full bg-[var(--accent-text)] transition-all"
                        style={{ width: `${newsPct}%` }}
                      />
                    </div>
                  )}
                </div>
              )}

              {syncError && (
                <div className="rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 py-2 text-[12.5px] text-[var(--sem-danger)]">
                  {syncError}
                </div>
              )}

              {syncResult && (
                <div className="space-y-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[12px]">
                  <div className="font-semibold text-[var(--text-primary)]">Kết quả quét:</div>
                  <ul className="space-y-1">
                    {syncResult.results.repo && (
                      <li className="flex items-center gap-2">
                        {syncResult.results.repo.ok ? (
                          <CheckCircle2 size={14} className="shrink-0 text-[var(--sem-positive)]" />
                        ) : (
                          <XCircle size={14} className="shrink-0 text-[var(--sem-danger)]" />
                        )}
                        <span>
                          <strong>Repo GitHub:</strong>{' '}
                          {syncResult.results.repo.ok ? 'Hoàn tất' : syncResult.results.repo.error}
                        </span>
                      </li>
                    )}
                    {syncResult.results.news && (
                      <li className="flex items-center gap-2">
                        {syncResult.results.news.ok ? (
                          <CheckCircle2 size={14} className="shrink-0 text-[var(--sem-positive)]" />
                        ) : (
                          <XCircle size={14} className="shrink-0 text-[var(--sem-danger)]" />
                        )}
                        <span>
                          <strong>
                            Tin tức ({(syncResult.results.news.regions ?? []).map((r) => (r === 'vn' ? 'VN' : 'QT')).join(' + ')}):
                          </strong>{' '}
                          {syncResult.results.news.ok
                            ? `+${syncResult.results.news.itemsIngested ?? 0} tin thô · ${syncResult.results.news.clustersCreated ?? 0} cụm · ${syncResult.results.news.publishedCount ?? 0} xuất bản`
                            : syncResult.results.news.error}
                        </span>
                      </li>
                    )}
                  </ul>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={runningSync || syncTargets.length === 0}
                  onClick={() => void handleRunSync()}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[13px] font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-50"
                >
                  {runningSync ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <RefreshCw size={15} />
                  )}
                  <span>
                    {runningSync
                      ? 'Đang chạy quét…'
                      : allSyncSelected
                        ? 'Quét tất cả (3 khu vực)'
                        : `Quét dữ liệu (${syncTargets.length} khu vực)`}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* SECTION: WEEKLY INFOGRAPHIC */}
          {section === 'weekly' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                  Chọn mục muốn Biên tập AI lại (mục bỏ chọn giữ nguyên bản cũ)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setWeeklyTabs(allWeeklySelected ? [] : WEEKLY_OPTIONS.map((o) => o.key))
                  }
                  className="text-[12px] font-semibold text-[var(--accent-text)] hover:underline"
                >
                  {allWeeklySelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả (All)'}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {WEEKLY_OPTIONS.map((opt) => {
                  const checked = weeklyTabs.includes(opt.key);
                  return (
                    <label
                      key={opt.key}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-[10px] border p-3 transition-colors ${
                        checked
                          ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => setWeeklyTabs((prev) => toggleItem(prev, opt.key))}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                      <span className="min-w-0 space-y-0.5">
                        <span className="block text-[13px] font-semibold text-[var(--text-primary)]">
                          {opt.label}
                        </span>
                        <span className="block text-[11.5px] text-[var(--text-muted)]">{opt.desc}</span>
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5">
                  {[7, 14, 30].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setWeeklyDays(d)}
                      className={`rounded-[6px] px-2.5 py-1 text-[12px] font-medium ${
                        weeklyDays === d
                          ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {d} ngày
                    </button>
                  ))}
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={weeklyAutoPublish}
                    onChange={(e) => setWeeklyAutoPublish(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  <span>Tự đẩy lên Vercel sau khi biên tập</span>
                </label>
              </div>

              {weeklyMsg && (
                <div
                  className={`rounded-[8px] border px-3 py-2 text-[12.5px] ${
                    weeklyMsg.kind === 'ok'
                      ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                      : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
                  }`}
                >
                  {weeklyMsg.text}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={runningWeekly || weeklyTabs.length === 0}
                  onClick={() => void handleRunWeekly()}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[13px] font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-50"
                >
                  {runningWeekly ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Sparkles size={15} />
                  )}
                  <span>
                    {runningWeekly
                      ? 'Đang biên tập AI…'
                      : allWeeklySelected
                        ? 'Biên tập AI tất cả (4 mục)'
                        : `Biên tập AI (${weeklyTabs.length} mục)`}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
