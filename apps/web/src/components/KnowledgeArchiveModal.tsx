import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, Loader2, Search, X } from 'lucide-react';
import { reindexKnowledgeBase, searchKnowledgeBase } from '../api';
import type { KnowledgeSearchItem, KnowledgeSearchResponse } from '../types';
import { HorizontalScrollStrip } from './HorizontalScrollStrip';

export interface KnowledgeArchiveModalProps {
  open: boolean;
  onClose: () => void;
  onOpenRepo: (repoId: string) => void;
  onOpenNews: (clusterId: string, region: 'intl' | 'vn' | 'interests') => void;
}

type Scope = 'all' | 'news' | 'repos';
type Region = 'all' | 'intl' | 'vn' | 'interests';

const PAGE_SIZE = 25;

const DATE_FMT = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

const SCOPE_OPTIONS: Array<{ value: Scope; label: string }> = [
  { value: 'all', label: 'Tất cả' },
  { value: 'news', label: 'Tin tức' },
  { value: 'repos', label: 'Repo' },
];

const REGION_OPTIONS: Array<{ value: Region; label: string }> = [
  { value: 'all', label: 'Mọi vùng' },
  { value: 'intl', label: 'Quốc tế' },
  { value: 'vn', label: 'Việt Nam' },
  { value: 'interests', label: 'Quan tâm' },
];

const RANGE_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'Mọi lúc' },
  { value: 7, label: '7 ngày' },
  { value: 30, label: '30 ngày' },
  { value: 90, label: '90 ngày' },
  { value: 365, label: '1 năm' },
];

function formatDate(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return DATE_FMT.format(d);
}

function scoreLabel(item: KnowledgeSearchItem): string {
  if (item.kind === 'repo') {
    const stars =
      typeof item.stars === 'number' ? `★ ${item.stars.toLocaleString('en-US')}` : '★ —';
    return typeof item.fit_score === 'number' ? `${stars} · Fit ${item.fit_score}` : stars;
  }
  return `Điểm ${item.score}`;
}

function kindBadge(item: KnowledgeSearchItem): { label: string; className: string } {
  if (item.kind === 'repo') {
    return {
      label: 'Repo',
      className:
        'rounded border border-[var(--border-strong)] bg-[var(--bg-raised)] px-1.5 py-0.5 font-semibold text-[var(--text-secondary)]',
    };
  }
  if (item.region === 'vn') {
    return {
      label: 'Tin VN',
      className:
        'rounded border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-1.5 py-0.5 font-semibold text-[var(--sem-danger)]',
    };
  }
  if (item.region === 'interests') {
    return {
      label: 'Quan tâm',
      className:
        'rounded border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-1.5 py-0.5 font-semibold text-[var(--sem-positive)]',
    };
  }
  return {
    label: 'Tin QT',
    className:
      'rounded border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-1.5 py-0.5 font-semibold text-[var(--accent-text)]',
  };
}

/**
 * Snippet dùng \u0001 / \u0002 để bọc các từ khoá được khớp.
 * Tách chuỗi và render thành phần tử React — tuyệt đối không dùng dangerouslySetInnerHTML.
 */
function renderSnippet(snippet: string) {
  if (!snippet) return null;
  const parts = snippet.split(/[\u0001\u0002]/);
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <mark
        key={index}
        className="rounded bg-[var(--accent-subtle)] px-0.5 text-[var(--accent-text)]"
      >
        {part}
      </mark>
    ) : (
      <span key={index}>{part}</span>
    ),
  );
}

export function KnowledgeArchiveModal(props: KnowledgeArchiveModalProps) {
  const { open, onClose, onOpenRepo, onOpenNews } = props;

  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const [region, setRegion] = useState<Region>('all');
  const [days, setDays] = useState(0);
  const [onlyArchived, setOnlyArchived] = useState(false);
  const [offset, setOffset] = useState(0);

  const [data, setData] = useState<KnowledgeSearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reindexing, setReindexing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestRef = useRef(0);

  // Debounce từ khoá tìm kiếm (250ms)
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, open]);

  // Tự động focus ô tìm kiếm khi mở
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Đóng bằng phím Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Khoá cuộn trang nền
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  // Tự ẩn thông báo đồng bộ sau một thời gian
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Tải kết quả tìm kiếm
  useEffect(() => {
    if (!open) return;
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setLoading(true);
    setError(null);

    searchKnowledgeBase({
      q: debouncedQuery || undefined,
      scope,
      region,
      include_archived: true,
      only_archived: onlyArchived,
      days,
      limit: PAGE_SIZE,
      offset,
    })
      .then((response) => {
        if (requestRef.current !== requestId) return;
        setData(response);
      })
      .catch((err: unknown) => {
        if (requestRef.current !== requestId) return;
        setError(
          err instanceof Error ? err.message : 'Không tải được dữ liệu kho tri thức.',
        );
      })
      .finally(() => {
        if (requestRef.current !== requestId) return;
        setLoading(false);
      });
  }, [open, debouncedQuery, scope, region, days, onlyArchived, offset, reloadKey]);

  const handleReindex = useCallback(async () => {
    if (reindexing) return;
    setReindexing(true);
    setError(null);
    try {
      const result = await reindexKnowledgeBase();
      setNotice(
        `Đã lập chỉ mục ${result.newsIndexed} tin, ${result.reposIndexed} repo (${result.latencyMs} ms)`,
      );
      setReloadKey((key) => key + 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Đồng bộ chỉ mục thất bại.');
    } finally {
      setReindexing(false);
    }
  }, [reindexing]);

  const handleItemClick = (item: KnowledgeSearchItem) => {
    if (item.kind === 'repo') {
      onOpenRepo(item.id);
    } else {
      onOpenNews(item.id, item.region ?? 'intl');
    }
    onClose();
  };

  if (!open) return null;

  const stats = data?.stats;
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const from = items.length === 0 ? 0 : offset + 1;
  const to = offset + items.length;

  const pillBase =
    'radar-transition-surface shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium';
  const pillActive =
    'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]';
  const pillIdle =
    'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)] p-0 sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Kho tri thức & Lưu trữ"
        className="flex h-full w-full max-w-5xl flex-col overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl sm:h-[min(88vh,920px)] sm:rounded-2xl"
      >
        {/* Header */}
        <header className="flex shrink-0 flex-col gap-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <Archive className="h-5 w-5 shrink-0 text-[var(--accent)]" />
            <h2 className="truncate text-sm font-semibold text-[var(--text-primary)] sm:text-base">
              Kho tri thức &amp; Lưu trữ
            </h2>
            <span className="shrink-0 rounded border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--accent-text)]">
              FTS5
            </span>

            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={handleReindex}
                disabled={reindexing}
                className="radar-transition-surface inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {reindexing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Archive className="h-3.5 w-3.5" />
                )}
                Đồng bộ chỉ mục
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Đóng"
                className="radar-transition-surface shrink-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="num-tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
              {stats?.totalNews ?? 0} tin
            </span>
            <span className="num-tabular rounded-full border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-2 py-0.5 text-[11px] text-[var(--sem-warning)]">
              {stats?.archivedNews ?? 0} lưu trữ
            </span>
            <span className="num-tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
              {stats?.totalRepos ?? 0} repo
            </span>
            {notice && (
              <span
                aria-live="polite"
                className="rounded-full border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-2 py-0.5 text-[11px] text-[var(--sem-positive)]"
              >
                {notice}
              </span>
            )}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Tìm không dấu tiếng Việt trong toàn bộ bài viết, phân tích sâu & repo…"
              className="radar-transition-surface w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] py-2 pl-9 pr-9 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)] focus:outline-none"
            />
            {query.length > 0 && (
              <button
                type="button"
                aria-label="Xoá từ khoá"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                className="radar-transition-surface absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <HorizontalScrollStrip fadeBg="var(--bg-card)" innerClassName="gap-2">
            {SCOPE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => {
                  setScope(option.value);
                  setOffset(0);
                }}
                className={`${pillBase} ${scope === option.value ? pillActive : pillIdle}`}
              >
                {option.label}
              </button>
            ))}

            {scope !== 'repos' &&
              REGION_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => {
                    setRegion(option.value);
                    setOffset(0);
                  }}
                  className={`${pillBase} ${region === option.value ? pillActive : pillIdle}`}
                >
                  {option.label}
                </button>
              ))}

            <select
              value={days}
              onChange={(event) => {
                setDays(Number(event.target.value));
                setOffset(0);
              }}
              aria-label="Khoảng thời gian"
              className="radar-transition-surface shrink-0 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] focus:border-[var(--accent-border)] focus:outline-none"
            >
              {RANGE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>

            {scope !== 'repos' && (
              <label className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]">
                <input
                  type="checkbox"
                  checked={onlyArchived}
                  onChange={() => {
                    setOnlyArchived((value) => !value);
                    setOffset(0);
                  }}
                  className="h-3.5 w-3.5 accent-[var(--accent)]"
                />
                Chỉ bài lưu trữ cũ
              </label>
            )}
          </HorizontalScrollStrip>
        </header>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-5">
          {error && (
            <div className="mb-3 rounded-lg border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 py-2 text-xs text-[var(--sem-danger)]">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Đang tìm trong kho tri thức…
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 text-center text-sm text-[var(--text-muted)]">
              Chưa tìm thấy kết quả nào. Hãy thử từ khoá ngắn hơn, mở rộng phạm vi hoặc bỏ lọc
              thời gian.
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {items.map((item) => {
                const badge = kindBadge(item);
                return (
                  <li key={`${item.kind}-${item.id}`}>
                    <button
                      type="button"
                      onClick={() => handleItemClick(item)}
                      className="radar-transition-surface block w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-2.5 text-left hover:border-[var(--accent-border)] hover:bg-[var(--bg-hover)]"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span className={badge.className}>{badge.label}</span>
                        {item.is_archived && (
                          <span className="rounded border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-1.5 py-0.5 font-semibold text-[var(--sem-warning)]">
                            Lưu trữ
                          </span>
                        )}
                        {item.category && (
                          <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[var(--text-muted)]">
                            {item.category}
                          </span>
                        )}
                        <span className="num-tabular ml-auto text-[var(--text-muted)]">
                          {formatDate(item.date)}
                        </span>
                        <span className="num-tabular font-semibold text-[var(--text-secondary)]">
                          {scoreLabel(item)}
                        </span>
                      </div>

                      <div className="mt-1 text-sm font-semibold leading-snug text-[var(--text-primary)]">
                        {item.title}
                      </div>

                      {item.snippet && (
                        <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                          {renderSnippet(item.snippet)}
                        </p>
                      )}

                      {item.kind === 'news' && item.tags.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {item.tags.slice(0, 4).map((tag) => (
                            <span
                              key={tag}
                              className="rounded border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer */}
        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-2.5 sm:px-5">
          <span className="num-tabular text-xs text-[var(--text-muted)]">
            Hiển thị {from}–{to} / {total}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={offset === 0 || loading}
              onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))}
              className="radar-transition-surface rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Trước
            </button>
            <button
              type="button"
              disabled={!data?.hasMore || loading}
              onClick={() => setOffset((value) => value + PAGE_SIZE)}
              className="radar-transition-surface rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Sau
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}