import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Loader2, Search, Square, X } from 'lucide-react';
import { fetchRawNewsItems, promoteRawNewsItems } from '../api';
import type { NewsRegion, RawNewsItem, RawNewsItemsResponse } from '../types';

interface RawItemsModalProps {
  open: boolean;
  defaultRegion: 'all' | NewsRegion;
  onClose: () => void;
  onPromoted: (summary: { promoted: number; skipped: number; failed: number }) => void;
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

export function RawItemsModal({
  open,
  defaultRegion,
  onClose,
  onPromoted,
}: RawItemsModalProps) {
  const [data, setData] = useState<RawNewsItemsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [regionFilter, setRegionFilter] = useState<'all' | NewsRegion>(defaultRegion);
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [promoting, setPromoting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const promoteAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (open) {
      setRegionFilter(defaultRegion);
      setSourceFilter('all');
      setSelectedIds(new Set());
      setErrorMsg(null);
    }
  }, [defaultRegion, open]);

  const loadRaw = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchRawNewsItems({
        region: regionFilter,
        source_id: sourceFilter,
        q: query.trim() || undefined,
        limit: 120,
      });
      setData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không tải được kho tin thô.');
    } finally {
      setLoading(false);
    }
  }, [open, query, regionFilter, sourceFilter]);

  useEffect(() => {
    void loadRaw();
  }, [loadRaw]);

  const visibleCounts = useMemo(() => {
    if (!data) return [];
    return data.source_counts.filter((sc) =>
      regionFilter === 'all' ? true : sc.region === regionFilter,
    );
  }, [data, regionFilter]);

  if (!open) return null;

  const items: RawNewsItem[] = data?.items ?? [];

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < 20) next.add(id);
      return next;
    });
  };

  const pickTopN = (count: number) => {
    const next = new Set<string>();
    for (const item of items.slice(0, Math.min(count, 20))) {
      next.add(item.id);
    }
    setSelectedIds(next);
  };

  const handleStopPromote = () => {
    promoteAbortRef.current?.abort();
  };

  const handlePromote = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const ac = new AbortController();
    promoteAbortRef.current = ac;
    setPromoting(true);
    setErrorMsg(null);
    try {
      const res = await promoteRawNewsItems(ids, ac.signal);
      setSelectedIds(new Set());
      onPromoted({ promoted: res.promoted, skipped: res.skipped, failed: res.failed });
      onClose();
    } catch (err) {
      if (ac.signal.aborted) {
        setErrorMsg('Đã dừng đưa tin vào Chờ duyệt.');
        void loadRaw();
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể đưa tin vào Chờ duyệt.');
      }
    } finally {
      promoteAbortRef.current = null;
      setPromoting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kho tin thô chưa gom cụm"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)] p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !promoting) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-lg">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="min-w-0">
            <h2 className="type-title font-semibold text-[var(--text-primary)]">
              Chọn thêm tin từ kho vừa quét
            </h2>
            <p className="type-meta text-[var(--text-muted)]">
              Tối đa 20 bài mỗi lượt. Các bài chọn sẽ được Strata tóm tắt và đưa vào Chờ duyệt.
            </p>
          </div>
          <button
            type="button"
            disabled={promoting}
            onClick={onClose}
            aria-label="Đóng kho tin thô"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </header>

        <div className="shrink-0 space-y-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'intl', 'vn'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setRegionFilter(r);
                  setSourceFilter('all');
                }}
                className={`rounded-[6px] border px-2.5 py-1 text-[12px] font-medium ${
                  regionFilter === r
                    ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                }`}
              >
                {r === 'all' ? 'Tất cả' : r === 'intl' ? 'Quốc tế' : 'Việt Nam'}
              </button>
            ))}

            <div className="relative h-9 sm:h-8 min-w-[180px] flex-1">
              <Search
                size={13}
                strokeWidth={1.5}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm tiêu đề trong kho…"
                className="h-full w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] pl-8 pr-2 text-[16px] sm:text-[12px] text-[var(--text-primary)]"
              />
            </div>
          </div>

          {visibleCounts.length > 0 && (
            <div className="scrollbar-none flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setSourceFilter('all')}
                className={`shrink-0 whitespace-nowrap rounded-[6px] border px-2 py-1 text-[12px] ${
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
                  onClick={() => setSourceFilter(sc.source_id)}
                  className={`num-tabular shrink-0 whitespace-nowrap rounded-[6px] border px-2 py-1 text-[12px] ${
                    sourceFilter === sc.source_id
                      ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                  }`}
                >
                  {sc.source_name} ({sc.count})
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <button
              type="button"
              onClick={() => pickTopN(3)}
              className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              Chọn 3 mới nhất
            </button>
            <button
              type="button"
              onClick={() => pickTopN(5)}
              className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              Chọn 5 mới nhất
            </button>
            {selectedIds.size > 0 && (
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
                        {item.author && (
                          <>
                            <span>·</span>
                            <span>{item.author}</span>
                          </>
                        )}
                        <span>·</span>
                        <span className="num-tabular">
                          {formatDateVi(item.published_at ?? item.fetched_at)}
                        </span>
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
            </div>
          )}
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3">
          <span className="num-tabular type-meta text-[var(--text-muted)]">
            Đã chọn {selectedIds.size}/20 bài
          </span>
          <div className="flex items-center gap-2">
            {promoting && (
              <button
                type="button"
                onClick={handleStopPromote}
                className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90"
              >
                <Square size={12} strokeWidth={1.75} />
                <span>Dừng</span>
              </button>
            )}
            <button
              type="button"
              disabled={promoting}
              onClick={onClose}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[12px] font-medium text-[var(--text-secondary)]"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={promoting || selectedIds.size === 0}
              onClick={() => void handlePromote()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--btn-primary-bg)] px-3.5 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-50"
            >
              {promoting && <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />}
              <span>
                {promoting
                  ? 'Đang tóm tắt AI…'
                  : `Đưa vào Chờ duyệt (${selectedIds.size})`}
              </span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
