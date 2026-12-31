import { ChevronDown, ChevronRight, Loader2, Square } from 'lucide-react';
import type { NewsBulkTaskStatus, NewsSyncStatus } from '../types';
import type { RawPromoteProgress } from './RawItemsModal';

function phaseLabelVi(phase: NewsSyncStatus['phase']): string {
  switch (phase) {
    case 'fetching':
      return 'Đang tải nguồn tin';
    case 'clustering':
      return 'Đang gom cụm & lọc trùng';
    case 'summarizing':
      return 'Đang tóm tắt AI';
    case 'publishing':
      return 'Đang xuất bản Vercel';
    case 'done':
      return 'Hoàn tất quét tin';
    case 'error':
      return 'Quét tin gặp lỗi';
    default:
      return 'Đang chờ';
  }
}


export interface NewsProgressBannersProps {
  syncStatus: NewsSyncStatus | null;
  logsExpanded: boolean;
  setLogsExpanded: (updater: (v: boolean) => boolean) => void;
  stoppingSync: boolean;
  handleStopNewsSync: () => void | Promise<void>;
  promoteProgress: RawPromoteProgress | null;
  showRawModal: boolean;
  setShowRawModal: (open: boolean) => void;
  handleStopPromoteRawItems: () => void;
  bulkTaskStatus: NewsBulkTaskStatus | null;
  bulkLogsExpanded: boolean;
  setBulkLogsExpanded: (updater: (v: boolean) => boolean) => void;
  stoppingBulkTask: boolean;
  handleStopBulkTask: () => void | Promise<void>;
}

export function NewsProgressBanners({
  syncStatus,
  logsExpanded,
  setLogsExpanded,
  stoppingSync,
  handleStopNewsSync,
  promoteProgress,
  showRawModal,
  setShowRawModal,
  handleStopPromoteRawItems,
  bulkTaskStatus,
  bulkLogsExpanded,
  setBulkLogsExpanded,
  stoppingBulkTask,
  handleStopBulkTask,
}: NewsProgressBannersProps) {
  return (
    <>
      {/* Live Sync Progress Bar */}
      {syncStatus && (syncStatus.running || syncStatus.phase !== 'idle') && (
        <section
          aria-label="Tiến độ quét tin tức"
          className="space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[12px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {syncStatus.running && (
                <Loader2 size={14} strokeWidth={1.5} className="shrink-0 animate-spin text-[var(--accent-text)]" />
              )}
              <span className="font-medium text-[var(--text-primary)]">
                {phaseLabelVi(syncStatus.phase)}
              </span>
              {syncStatus.running && syncStatus.phase === 'fetching' && syncStatus.sourceTotal > 0 && (
                <span className="num-tabular truncate text-[var(--text-secondary)]">
                  {syncStatus.sourceIndex}/{syncStatus.sourceTotal}: {syncStatus.currentSourceName}
                </span>
              )}
              {syncStatus.running && syncStatus.phase === 'summarizing' && syncStatus.clusterTotal > 0 && (
                <span className="num-tabular truncate text-[var(--text-secondary)]">
                  {syncStatus.clusterIndex}/{syncStatus.clusterTotal}: {syncStatus.currentClusterTitle}
                </span>
              )}
            </div>

            <div className="num-tabular flex flex-wrap items-center gap-3 text-[var(--text-muted)]">
              <span>Giữ {syncStatus.itemsKept} tin</span>
              <span>Bỏ cũ {syncStatus.itemsSkippedOld}</span>
              <span>Nguồn OK {syncStatus.sourcesOk}</span>
              {syncStatus.sourcesFailed > 0 && (
                <span className="text-[var(--sem-danger)]">Lỗi {syncStatus.sourcesFailed}</span>
              )}
              {syncStatus.running && (
                <button
                  type="button"
                  disabled={stoppingSync}
                  onClick={() => void handleStopNewsSync()}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-2.5 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90 disabled:opacity-50"
                >
                  <Square size={11} strokeWidth={2} />
                  <span>{stoppingSync ? 'Đang dừng…' : 'Dừng quét'}</span>
                </button>
              )}
              {syncStatus.recentLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLogsExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
                >
                  {logsExpanded ? <ChevronDown size={13} strokeWidth={1.5} /> : <ChevronRight size={13} strokeWidth={1.5} />}
                  <span>Nhật ký ({syncStatus.recentLogs.length})</span>
                </button>
              )}
            </div>
          </div>

          {syncStatus.running && (() => {
            const total =
              syncStatus.phase === 'summarizing' ? syncStatus.clusterTotal : syncStatus.sourceTotal;
            const current =
              syncStatus.phase === 'summarizing' ? syncStatus.clusterIndex : syncStatus.sourceIndex;
            const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
            return (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-card)]">
                <div
                  className="h-full bg-[var(--accent)]"
                  style={{ width: `${pct}%` }}
                />
              </div>
            );
          })()}

          {syncStatus.lastError && !syncStatus.running && syncStatus.phase === 'error' && (
            <p className="text-[var(--sem-danger)]">{syncStatus.lastError}</p>
          )}

          {logsExpanded && syncStatus.recentLogs.length > 0 && (
            <ul className="space-y-0.5 border-t border-[var(--border-hairline)] pt-2 text-[11px] text-[var(--text-secondary)]">
              {syncStatus.recentLogs.map((line, i) => (
                <li key={i} className="truncate">
                  {line}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {promoteProgress && promoteProgress.running && (
        <section
          aria-label="Tiến độ đưa tin thô vào Chờ duyệt"
          className="space-y-2 rounded-[10px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3.5 py-2.5 text-[12px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Loader2 size={14} strokeWidth={1.5} className="shrink-0 animate-spin text-[var(--accent-text)]" />
              <span className="num-tabular font-medium text-[var(--text-primary)]">
                Đang duyệt &amp; đăng từ kho tin thô {promoteProgress.currentIndex}/{promoteProgress.total}
              </span>
              {promoteProgress.currentTitle && (
                <span className="truncate text-[var(--text-secondary)]">
                  {promoteProgress.currentTitle}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {!showRawModal && (
                <button
                  type="button"
                  onClick={() => setShowRawModal(true)}
                  className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  Xem tiến độ
                </button>
              )}
              <button
                type="button"
                onClick={handleStopPromoteRawItems}
                className="rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-2.5 py-1 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90"
              >
                Dừng lọc tin thô
              </button>
            </div>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-card)]">
            <div
              className="h-full bg-[var(--accent)]"
              style={{
                width: `${Math.min(
                  100,
                  Math.round(
                    (promoteProgress.currentIndex / Math.max(1, promoteProgress.total)) * 100,
                  ),
                )}%`,
              }}
            />
          </div>
        </section>
      )}

      {bulkTaskStatus && bulkTaskStatus.running && (
        <section
          aria-label="Tiến độ tác vụ hàng loạt chạy nền"
          className="space-y-2 rounded-[10px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3.5 py-2.5 text-[12px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Loader2 size={14} strokeWidth={1.5} className="shrink-0 animate-spin text-[var(--accent-text)]" />
              <span className="num-tabular font-medium text-[var(--text-primary)]">
                {bulkTaskStatus.kind === 'deep_dive'
                  ? `Đang tìm hiểu sâu (nền server) ${bulkTaskStatus.currentIndex}/${bulkTaskStatus.total}`
                  : `Đang tóm tắt lại AI (nền server) ${bulkTaskStatus.currentIndex}/${bulkTaskStatus.total}`}
              </span>
              {bulkTaskStatus.currentTitle && (
                <span className="truncate text-[var(--text-secondary)]">
                  {bulkTaskStatus.currentTitle}
                </span>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <span className="num-tabular text-[11px] text-[var(--text-muted)]">
                Xong: {bulkTaskStatus.succeeded}
                {bulkTaskStatus.fallbackCount > 0 ? ` · Dự phòng: ${bulkTaskStatus.fallbackCount}` : ''}
                {bulkTaskStatus.failed > 0 ? ` · Lỗi: ${bulkTaskStatus.failed}` : ''}
              </span>
              {bulkTaskStatus.recentLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setBulkLogsExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
                >
                  {bulkLogsExpanded ? (
                    <ChevronDown size={13} strokeWidth={1.5} />
                  ) : (
                    <ChevronRight size={13} strokeWidth={1.5} />
                  )}
                  <span>Nhật ký ({bulkTaskStatus.recentLogs.length})</span>
                </button>
              )}
              <button
                type="button"
                disabled={stoppingBulkTask}
                onClick={() => void handleStopBulkTask()}
                className="rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-2.5 py-1 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90 disabled:opacity-50"
              >
                {stoppingBulkTask ? 'Đang dừng…' : 'Dừng tác vụ AI'}
              </button>
            </div>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-card)]">
            <div
              className="h-full bg-[var(--accent)]"
              style={{
                width: `${Math.min(
                  100,
                  Math.round(
                    (bulkTaskStatus.currentIndex / Math.max(1, bulkTaskStatus.total)) * 100,
                  ),
                )}%`,
              }}
            />
          </div>
          {bulkLogsExpanded && bulkTaskStatus.recentLogs.length > 0 && (
            <ul className="space-y-0.5 border-t border-[var(--border-hairline)] pt-2 text-[11px] text-[var(--text-secondary)]">
              {bulkTaskStatus.recentLogs.map((line, i) => (
                <li key={i} className="truncate">
                  {line}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

    </>
  );
}
