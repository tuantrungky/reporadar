import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  Square,
  X,
} from 'lucide-react';
import { fetchRawNewsItems } from '../api';
import type { NewsRegion, RawItemReason, RawNewsItem, RawNewsItemsResponse } from '../types';
import { ActionMenu } from './ActionMenu';
import { HorizontalScrollStrip } from './HorizontalScrollStrip';

export type RawPromoteItemState = 'queued' | 'running' | 'promoted' | 'skipped' | 'failed';

export interface RawPromoteProgress {
  running: boolean;
  currentIndex: number;
  total: number;
  currentTitle: string;
  promoted: number;
  skipped: number;
  failed: number;
  cancelled: boolean;
  itemStates: Record<string, RawPromoteItemState>;
}

interface RawItemsModalProps {
  open: boolean;
  defaultRegion: 'all' | NewsRegion;
  promoteProgress: RawPromoteProgress | null;
  onClose: () => void;
  onStartPromote: (items: RawNewsItem[]) => void;
  onStopPromote: () => void;
}

function formatDateVi(iso: string | null): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

function itemStateBadge(state: RawPromoteItemState): { label: string; cls: string } {
  switch (state) {
    case 'running':
      return {
        label: 'Đang tóm tắt',
        cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]',
      };
    case 'promoted':
      return {
        label: 'Đã thêm',
        cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
      };
    case 'skipped':
      return {
        label: 'Bỏ qua',
        cls: 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]',
      };
    case 'failed':
      return {
        label: 'Lỗi',
        cls: 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]',
      };
    default:
      return {
        label: 'Chờ lượt',
        cls: 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]',
      };
  }
}

const MAX_PROMOTE_BATCH = 60;
const DEFAULT_RAW_LIMIT = 200;
const MAX_RAW_LIMIT = 500;

export function RawItemsModal({
  open,
  defaultRegion,
  promoteProgress,
  onClose,
  onStartPromote,
  onStopPromote,
}: RawItemsModalProps) {
  const [data, setData] = useState<RawNewsItemsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [regionFilter, setRegionFilter] = useState<'all' | NewsRegion>(defaultRegion);
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'heat' | 'newest' | 'engagement'>('heat');
  const [mediaFilter, setMediaFilter] = useState<'all' | 'article' | 'video'>('all');
  const [reasonFilter, setReasonFilter] = useState<'all' | RawItemReason>('all');
  const [query, setQuery] = useState('');
  const [rawLimit, setRawLimit] = useState(DEFAULT_RAW_LIMIT);
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const promoting = Boolean(promoteProgress?.running);

  useEffect(() => {
    if (open) {
      setRegionFilter(defaultRegion);
      setSourceFilter('all');
      setRawLimit(DEFAULT_RAW_LIMIT);
      if (!promoteProgress?.running) {
        setSelectedIds(new Set());
      }
      setErrorMsg(null);
    }
  }, [defaultRegion, open, promoteProgress?.running]);

  const loadRaw = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchRawNewsItems({
        region: regionFilter,
        source_id: sourceFilter,
        sort: sortBy,
        media_type: mediaFilter,
        reason: reasonFilter,
        q: query.trim() || undefined,
        limit: rawLimit,
      });
      setData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không tải được kho tin thô.');
    } finally {
      setLoading(false);
    }
  }, [mediaFilter, open, query, rawLimit, reasonFilter, regionFilter, sortBy, sourceFilter]);

  useEffect(() => {
    void loadRaw();
  }, [loadRaw]);

  useEffect(() => {
    setSelectedIds(new Set());
    setRawLimit(DEFAULT_RAW_LIMIT);
  }, [regionFilter, sourceFilter, sortBy, mediaFilter, reasonFilter, query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const visibleCounts = useMemo(() => {
    if (!data) return [];
    return data.source_counts.filter((sc) =>
      regionFilter === 'all' ? true : sc.region === regionFilter,
    );
  }, [data, regionFilter]);

  if (!open) return null;

  const items: RawNewsItem[] = data?.items ?? [];

  const toggleId = (id: string) => {
    if (promoting) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_PROMOTE_BATCH) next.add(id);
      return next;
    });
  };

  const pickTopN = (count: number) => {
    if (promoting) return;
    const next = new Set<string>();
    for (const item of items.slice(0, Math.min(count, MAX_PROMOTE_BATCH))) {
      next.add(item.id);
    }
    setSelectedIds(next);
  };

  const handleStart = () => {
    const picked = items.filter((it) => selectedIds.has(it.id));
    if (picked.length === 0) return;
    setSelectedIds(new Set());
    onStartPromote(picked);
  };

  const pct =
    promoteProgress && promoteProgress.total > 0
      ? Math.min(100, Math.round((promoteProgress.currentIndex / promoteProgress.total) * 100))
      : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kho tin thô chưa gom cụm"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)] p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-lg">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="min-w-0">
            <h2 className="type-title font-semibold text-[var(--text-primary)]">
              Chọn thêm tin từ kho vừa quét
            </h2>
            <p className="type-meta text-[var(--text-muted)]">
              Tối đa {MAX_PROMOTE_BATCH} bài mỗi lượt. Bạn có thể đóng cửa sổ này bất cứ lúc nào; tiến độ vẫn chạy nền và hiện ở đầu trang.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng kho tin thô"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </header>

        {promoteProgress && (
          <div
            role="status"
            aria-live="polite"
            className="shrink-0 space-y-2 border-b border-[var(--border-hairline)] bg-[var(--accent-subtle)] px-4 py-2.5 text-[12px]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                {promoteProgress.running ? (
                  <Loader2 size={14} strokeWidth={1.5} className="shrink-0 animate-spin text-[var(--accent-text)]" />
                ) : (
                  <Check size={14} strokeWidth={1.75} className="shrink-0 text-[var(--sem-positive)]" />
                )}
                <span className="num-tabular font-medium text-[var(--text-primary)]">
                  {promoteProgress.running
                    ? `Đang tóm tắt ${promoteProgress.currentIndex}/${promoteProgress.total}`
                    : promoteProgress.cancelled
                      ? `Đã dừng (${promoteProgress.promoted}/${promoteProgress.total} đã thêm)`
                      : `Hoàn tất: ${promoteProgress.promoted} đã thêm`}
                </span>
                {promoteProgress.running && promoteProgress.currentTitle && (
                  <span className="truncate text-[var(--text-secondary)]">
                    {promoteProgress.currentTitle}
                  </span>
                )}
              </div>
              <div className="num-tabular flex shrink-0 items-center gap-2 text-[11px] text-[var(--text-muted)]">
                <span>Thêm: {promoteProgress.promoted}</span>
                {promoteProgress.skipped > 0 && <span>Bỏ qua: {promoteProgress.skipped}</span>}
                {promoteProgress.failed > 0 && (
                  <span className="text-[var(--sem-danger)]">Lỗi: {promoteProgress.failed}</span>
                )}
              </div>
            </div>
            {promoteProgress.running && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-card)]">
                <div className="h-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
              </div>
            )}
          </div>
        )}

        <div className="shrink-0 space-y-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'intl', 'vn'] as const).map((r) => (
              <button
                key={r}
                type="button"
                disabled={promoting}
                onClick={() => {
                  setRegionFilter(r);
                  setSourceFilter('all');
                }}
                className={`rounded-[6px] border px-2.5 py-1 text-[12px] font-medium disabled:opacity-50 ${
                  regionFilter === r
                    ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                }`}
              >
                {r === 'all' ? 'Tất cả' : r === 'intl' ? 'Quốc tế' : 'Việt Nam'}
              </button>
            ))}

            <div className="relative h-9 min-w-[180px] flex-1 sm:h-8">
              <Search
                size={13}
                strokeWidth={1.5}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              />
              <input
                type="search"
                value={query}
                disabled={promoting}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm tiêu đề trong kho…"
                className="h-full w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] pl-8 pr-2 text-[16px] text-[var(--text-primary)] disabled:opacity-60 sm:text-[12px]"
              />
            </div>
          </div>

          {visibleCounts.length > 0 && (
            <div className="flex items-start gap-2">
              {sourcesExpanded ? (
                <div className="flex max-h-36 min-w-0 flex-1 flex-wrap items-center gap-1.5 overflow-y-auto pr-1">
                  <button
                    type="button"
                    disabled={promoting}
                    onClick={() => setSourceFilter('all')}
                    className={`shrink-0 whitespace-nowrap rounded-[6px] border px-2 py-1 text-[12px] disabled:opacity-50 ${
                      sourceFilter === 'all'
                        ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                    }`}
                  >
                    Mọi nguồn
                  </button>
                  {visibleCounts.map((sc) => (
                    <button
                      key={`${sc.source_id}-${sc.region}`}
                      type="button"
                      disabled={promoting}
                      onClick={() => setSourceFilter(sc.source_id)}
                      className={`num-tabular shrink-0 whitespace-nowrap rounded-[6px] border px-2 py-1 text-[12px] disabled:opacity-50 ${
                        sourceFilter === sc.source_id
                          ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {sc.source_name} ({sc.count})
                    </button>
                  ))}
                </div>
              ) : (
                <HorizontalScrollStrip
                  className="min-w-0 flex-1"
                  innerClassName="gap-1.5 pb-0.5"
                  fadeBg="var(--bg-surface)"
                >
                  <button
                    type="button"
                    disabled={promoting}
                    onClick={() => setSourceFilter('all')}
                    className={`shrink-0 whitespace-nowrap rounded-[6px] border px-2 py-1 text-[12px] disabled:opacity-50 ${
                      sourceFilter === 'all'
                        ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                    }`}
                  >
                    Mọi nguồn
                  </button>
                  {visibleCounts.map((sc) => (
                    <button
                      key={`${sc.source_id}-${sc.region}`}
                      type="button"
                      disabled={promoting}
                      onClick={() => setSourceFilter(sc.source_id)}
                      className={`num-tabular shrink-0 whitespace-nowrap rounded-[6px] border px-2 py-1 text-[12px] disabled:opacity-50 ${
                        sourceFilter === sc.source_id
                          ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {sc.source_name} ({sc.count})
                    </button>
                  ))}
                </HorizontalScrollStrip>
              )}

              {visibleCounts.length > 4 && (
                <button
                  type="button"
                  onClick={() => setSourcesExpanded((v) => !v)}
                  aria-expanded={sourcesExpanded}
                  className="radar-transition-surface inline-flex h-[26px] shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  {sourcesExpanded ? (
                    <>
                      <ChevronUp size={13} strokeWidth={1.75} />
                      <span>Thu gọn</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown size={13} strokeWidth={1.75} />
                      <span className="num-tabular">Tất cả ({visibleCounts.length})</span>
                    </>
                  )}
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <select
              aria-label="Sắp xếp kho tin thô"
              value={sortBy}
              disabled={promoting}
              onChange={(e) => setSortBy(e.target.value as 'heat' | 'newest' | 'engagement')}
              className="h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[12px] text-[var(--text-primary)] disabled:opacity-50"
            >
              <option value="heat">Nóng nhất (Heat)</option>
              <option value="newest">Mới nhất</option>
              <option value="engagement">Tương tác cao</option>
            </select>

            <select
              aria-label="Lọc định dạng"
              value={mediaFilter}
              disabled={promoting}
              onChange={(e) => setMediaFilter(e.target.value as 'all' | 'article' | 'video')}
              className="h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[12px] text-[var(--text-primary)] disabled:opacity-50"
            >
              <option value="all">Mọi định dạng</option>
              <option value="article">Bài viết</option>
              <option value="video">Video</option>
            </select>

            <select
              aria-label="Lọc lý do trong kho thô"
              value={reasonFilter}
              disabled={promoting}
              onChange={(e) => setReasonFilter(e.target.value as 'all' | RawItemReason)}
              className="h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[12px] text-[var(--text-primary)] disabled:opacity-50"
            >
              <option value="all">Mọi lý do</option>
              <option value="cap_waiting">Chờ suất (vượt cap)</option>
              <option value="expired_window">Quá hạn</option>
              <option value="ai_slop">Nghi AI slop</option>
            </select>

            <button
              type="button"
              disabled={loading}
              onClick={() => void loadRaw()}
              className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <RefreshCw size={12} strokeWidth={1.5} className={loading ? 'animate-spin' : ''} />
              <span>Làm mới</span>
            </button>

            <ActionMenu
              size="sm"
              align="left"
              label="Chọn nhanh"
              disabled={promoting}
              items={[
                {
                  key: 'top5',
                  label: 'Chọn 5 tin hàng đầu',
                  icon: <Check size={13} strokeWidth={1.5} />,
                  onSelect: () => pickTopN(5),
                },
                {
                  key: 'top10',
                  label: 'Chọn 10 tin hàng đầu',
                  icon: <Check size={13} strokeWidth={1.5} />,
                  onSelect: () => pickTopN(10),
                },
                {
                  key: 'top20',
                  label: 'Chọn 20 tin hàng đầu',
                  icon: <Check size={13} strokeWidth={1.5} />,
                  onSelect: () => pickTopN(20),
                },
                {
                  key: 'top40',
                  label: 'Chọn 40 tin hàng đầu',
                  icon: <Check size={13} strokeWidth={1.5} />,
                  onSelect: () => pickTopN(40),
                },
                {
                  key: 'top60',
                  label: 'Chọn 60 tin hàng đầu',
                  icon: <Check size={13} strokeWidth={1.5} />,
                  onSelect: () => pickTopN(60),
                },
              ]}
            />
            {selectedIds.size > 0 && !promoting && (
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Bỏ chọn ({selectedIds.size})
              </button>
            )}
          </div>
        </div>

        <div className="drawer-scroll min-h-0 flex-1 overflow-y-auto px-4 py-2">
          {errorMsg && (
            <div className="my-2 rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 py-2 text-[12px] text-[var(--sem-danger)]">
              {errorMsg}
            </div>
          )}

          {loading ? (
            <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
              Đang tải kho tin thô…
            </div>
          ) : items.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
              Không có tin thô chưa gom cụm nào khớp bộ lọc.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {items.map((item) => {
                const checked = selectedIds.has(item.id);
                const runState = promoteProgress?.itemStates[item.id];
                const stateBadge = runState ? itemStateBadge(runState) : null;
                return (
                  <label
                    key={item.id}
                    className="flex cursor-pointer items-start gap-2.5 py-2.5 hover:bg-[var(--bg-surface)]/50"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={promoting}
                      onChange={() => toggleId(item.id)}
                      className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="type-meta flex flex-wrap items-center gap-1.5 text-[var(--text-muted)]">
                        <span className="font-medium text-[var(--text-secondary)]">
                          {item.source_name}
                        </span>
                        {item.author && <span>{item.author}</span>}
                        <span className="num-tabular">
                          {formatDateVi(item.published_at ?? item.fetched_at)}
                        </span>
                        {typeof item.heat_score === 'number' && (
                          <span
                            className={`num-tabular inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${
                              item.heat_score >= 70
                                ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                                : item.heat_score >= 50
                                  ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                            }`}
                          >
                            Heat {item.heat_score}
                          </span>
                        )}
                        {item.engagement_score > 0 && (
                          <span className="num-tabular inline-flex items-center rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                            ↑ {item.engagement_score}
                          </span>
                        )}
                        {typeof item.source_weight === 'number' && (
                          <span className="num-tabular inline-flex items-center rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                            w={item.source_weight.toFixed(1)}
                          </span>
                        )}
                        {item.raw_reason_label && (
                          <span
                            className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${
                              item.raw_reason === 'ai_slop'
                                ? 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
                                : item.raw_reason === 'expired_window'
                                  ? 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
                                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                            }`}
                          >
                            {item.raw_reason_label}
                          </span>
                        )}
                        {stateBadge && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${stateBadge.cls}`}
                          >
                            {runState === 'running' && (
                              <Loader2 size={10} strokeWidth={2} className="animate-spin" />
                            )}
                            <span>{stateBadge.label}</span>
                          </span>
                        )}
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          aria-label="Mở liên kết gốc"
                          className="ml-auto inline-flex items-center text-[var(--accent-text)]"
                        >
                          <ExternalLink size={12} strokeWidth={1.5} />
                        </a>
                      </div>
                      <div className="type-small font-medium text-[var(--text-primary)]">
                        {item.title}
                      </div>
                      {item.summary_raw && (
                        <p className="type-meta line-clamp-2 text-[var(--text-muted)]">
                          {item.summary_raw}
                        </p>
                      )}
                    </div>
                  </label>
                );
              })}
              {items.length >= rawLimit && rawLimit < MAX_RAW_LIMIT && (data?.total ?? 0) > items.length && (
                <div className="py-3 text-center">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => setRawLimit(MAX_RAW_LIMIT)}
                    className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--accent-text)] hover:border-[var(--accent-border)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                  >
                    <span>Tải thêm (tới {MAX_RAW_LIMIT} tin)</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3">
          <span className="num-tabular type-meta text-[var(--text-muted)]">
            {promoting && promoteProgress
              ? `Đang xử lý ${promoteProgress.currentIndex}/${promoteProgress.total} bài`
              : `Đã chọn ${selectedIds.size}/${MAX_PROMOTE_BATCH} bài`}
          </span>
          <div className="flex items-center gap-2">
            {promoting && (
              <button
                type="button"
                onClick={onStopPromote}
                className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90"
              >
                <Square size={12} strokeWidth={1.75} />
                <span>Dừng</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {promoting ? 'Thu gọn (chạy nền)' : 'Đóng'}
            </button>
            <button
              type="button"
              disabled={promoting || selectedIds.size === 0}
              onClick={handleStart}
              className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--btn-primary-bg)] px-3.5 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-50"
            >
              {promoting && <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />}
              <span>
                {promoting
                  ? 'Đang tóm tắt & đăng…'
                  : `Duyệt & đăng ngay (${selectedIds.size})`}
              </span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
