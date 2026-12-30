import { ChevronLeft, ChevronRight } from 'lucide-react';

export const PAGE_SIZE_OPTIONS = [10, 20, 30, 50] as const;
export type PageSizeOption = (typeof PAGE_SIZE_OPTIONS)[number];
export const PAGE_SIZE_STORAGE_KEY = 'radar-page-size';

export function readStoredPageSize(): PageSizeOption {
  try {
    const raw = Number(localStorage.getItem(PAGE_SIZE_STORAGE_KEY));
    if (raw === 10 || raw === 20 || raw === 30 || raw === 50) return raw;
  } catch {
    // ignore storage errors
  }
  return 20;
}

export function persistPageSize(size: PageSizeOption): void {
  try {
    localStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(size));
  } catch {
    // ignore storage errors
  }
}

interface PaginationBarProps {
  totalItems: number;
  page: number;
  pageSize: PageSizeOption;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: PageSizeOption) => void;
}

export function PaginationBar({
  totalItems,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: PaginationBarProps) {
  if (totalItems === 0) return null;

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(totalItems, safePage * pageSize);

  return (
    <nav
      aria-label="Phân trang"
      className="type-meta flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-4 text-[var(--text-secondary)]"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="num-tabular text-[var(--text-muted)]">
          Hiển thị {start} đến {end} / {totalItems} bài
        </span>
        <label htmlFor="page-size-select" className="sr-only">
          Số bài mỗi trang
        </label>
        <select
          id="page-size-select"
          value={pageSize}
          onChange={(e) => {
            const next = Number(e.target.value) as PageSizeOption;
            if (PAGE_SIZE_OPTIONS.includes(next)) {
              onPageSizeChange(next);
            }
          }}
          aria-label="Số bài mỗi trang"
          className="num-tabular min-h-[44px] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[16px] text-[var(--text-primary)] md:min-h-[36px] md:px-2 md:text-[12px]"
        >
          {PAGE_SIZE_OPTIONS.map((size) => (
            <option key={size} value={size}>
              {size} bài/trang
            </option>
          ))}
        </select>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            aria-label="Trang trước"
            className="radar-transition-surface inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 md:min-h-[36px] md:px-2.5"
          >
            <ChevronLeft size={14} strokeWidth={1.5} />
            <span>Trước</span>
          </button>

          <span className="num-tabular px-2 text-[var(--text-primary)]">
            {safePage} / {totalPages}
          </span>

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            aria-label="Trang sau"
            className="radar-transition-surface inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 md:min-h-[36px] md:px-2.5"
          >
            <span>Sau</span>
            <ChevronRight size={14} strokeWidth={1.5} />
          </button>
        </div>
      )}
    </nav>
  );
}
