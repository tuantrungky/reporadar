import type React from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Check,
  Compass,
  Globe,
  MapPin,
  Search,
  X,
} from 'lucide-react';
import { formatCompactDateVi, translateArtifactType } from '../editorial';
import type { PublicDigestEditionSummary, PublicDigestSnapshot } from '../types';
import type { SortKey } from './RepoStoryCards';

type RootView = 'repo' | 'news' | 'vn' | 'interests';

export interface MobileBottomNavProps {
  rootView: RootView;
  setRootView: (v: RootView) => void;
  savedCount: number;
}

export function MobileBottomNav({
  rootView,
  setRootView,
  savedCount,
}: MobileBottomNavProps) {
  const savedRepoCount = savedCount;
  return (
      <nav
        aria-label="Điều hướng chính"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur-md md:hidden"
      >
        <div className="grid h-14 grid-cols-4">
          {[
            { key: 'repo' as const, label: 'Sáng nay', Icon: Compass },
            { key: 'news' as const, label: 'Quốc tế', Icon: Globe },
            { key: 'vn' as const, label: 'Việt Nam', Icon: MapPin },
            { key: 'interests' as const, label: 'Quan tâm', Icon: Bookmark },
          ].map(({ key, label, Icon }) => {
            const active = rootView === key;
            const badgeCount = key === 'interests' ? savedRepoCount : 0;
            return (
              <button
                key={key}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setRootView(key)}
                className={`relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                  active ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
                }`}
              >
                <span className="relative inline-flex">
                  <Icon
                    size={20}
                    strokeWidth={active ? 2.1 : 1.7}
                    fill={active ? 'currentColor' : 'none'}
                    fillOpacity={active ? 0.2 : 0}
                    aria-hidden="true"
                  />
                  {badgeCount > 0 && (
                    <span className="num-tabular absolute -right-2.5 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[9.5px] font-bold text-[var(--bg-canvas)]">
                      {badgeCount > 99 ? '99+' : badgeCount}
                    </span>
                  )}
                </span>
                <span className="whitespace-nowrap">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

  );
}

export interface MobileEditionSheetProps {
  editions: PublicDigestEditionSummary[];
  selectedDate: string;
  onSelectDate: (date: string) => void;
  onClose: () => void;
  editionSheetStyle?: React.CSSProperties;
  editionSheetHandle: ReturnType<typeof import('../hooks/useSwipeToDismiss').useSwipeToDismiss>['handleProps'];
}

export function MobileEditionSheet({
  editions,
  selectedDate,
  onSelectDate,
  onClose,
  editionSheetStyle,
  editionSheetHandle,
}: MobileEditionSheetProps) {
  return (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Chọn số báo"
          className="fixed inset-0 z-50 flex items-end bg-[var(--bg-overlay)] md:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div
            style={editionSheetStyle}
            className="sheet-slide-up flex max-h-[75dvh] w-full flex-col overflow-hidden rounded-t-[16px] border-t border-[var(--border-strong)] bg-[var(--bg-card)] shadow-2xl"
          >
            <div
              {...editionSheetHandle}
              className="flex shrink-0 flex-col items-center border-b border-[var(--border-hairline)] px-4 pb-2.5 pt-2"
            >
              <span className="mb-2 h-1 w-10 rounded-full bg-[var(--border-strong)]" />
              <div className="flex w-full items-center justify-between">
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">Chọn số báo</h2>
                <button
                  type="button"
                  onClick={() => onClose()}
                  aria-label="Đóng chọn số báo"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="drawer-scroll flex-1 space-y-1.5 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom,0px)+16px)] pt-3">
              <button
                type="button"
                onClick={() => {
                  onSelectDate('latest');
                  onClose();
                }}
                className={`flex min-h-[44px] w-full items-center justify-between rounded-[8px] border px-3 text-[14px] font-medium ${
                  selectedDate === 'latest'
                    ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                }`}
              >
                <span>Số mới nhất</span>
                {selectedDate === 'latest' && <Check size={16} />}
              </button>
              {editions.map((ed) => (
                <button
                  key={ed.date}
                  type="button"
                  onClick={() => {
                    onSelectDate(ed.date);
                    onClose();
                  }}
                  className={`num-tabular flex min-h-[44px] w-full items-center justify-between rounded-[8px] border px-3 text-[14px] font-medium ${
                    selectedDate === ed.date
                      ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                  }`}
                >
                  <span>{formatCompactDateVi(ed.date)}</span>
                  {selectedDate === ed.date && <Check size={16} />}
                </button>
              ))}
            </div>
          </div>
        </div>
  );
}

export interface MobileFilterSheetProps {
  snapshot: PublicDigestSnapshot | null;
  searchQuery: string;
  setSearchQuery: (v: string) => void;
  artifactType: string;
  setArtifactType: (v: string) => void;
  sortBy: SortKey;
  setSortBy: (v: SortKey) => void;
  sortOrder: 'asc' | 'desc';
  setSortOrder: React.Dispatch<React.SetStateAction<'asc' | 'desc'>>;
  hasActiveFilter: boolean;
  onResetFilters: () => void;
  onClose: () => void;
  filterSheetStyle?: React.CSSProperties;
  filterSheetHandle: ReturnType<typeof import('../hooks/useSwipeToDismiss').useSwipeToDismiss>['handleProps'];
}

export function MobileFilterSheet({
  snapshot,
  searchQuery,
  setSearchQuery,
  artifactType,
  setArtifactType,
  sortBy,
  setSortBy,
  sortOrder,
  setSortOrder,
  hasActiveFilter,
  onResetFilters,
  onClose,
  filterSheetStyle,
  filterSheetHandle,
}: MobileFilterSheetProps) {
  return (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Tìm kiếm và lọc bài viết"
          data-mobile-filter-sheet
          className="fixed inset-0 z-50 flex items-end bg-[var(--bg-overlay)] md:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div
            style={filterSheetStyle}
            className="sheet-slide-up flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-[16px] border-t border-[var(--border-strong)] bg-[var(--bg-card)] shadow-2xl"
          >
            <div
              {...filterSheetHandle}
              className="flex shrink-0 flex-col items-center border-b border-[var(--border-hairline)] px-4 pb-2.5 pt-2"
            >
              <span className="mb-2 h-1 w-10 rounded-full bg-[var(--border-strong)]" />
              <div className="flex w-full items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Tìm kiếm &amp; Lọc
                </h2>
                <div className="flex items-center gap-2">
                  {hasActiveFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setArtifactType('');
                        setSortBy('editorial');
                        setSortOrder('desc');
                      }}
                      className="min-h-[44px] px-2 text-[13px] font-medium text-[var(--accent-text)]"
                    >
                      Đặt lại
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onClose()}
                    aria-label="Đóng bộ lọc"
                    className="inline-flex h-11 w-11 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>
            </div>
            <div className="drawer-scroll flex-1 space-y-4 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom,0px)+20px)] pt-3.5">
              <div className="relative">
                <Search
                  size={16}
                  strokeWidth={1.6}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm tên repo, tóm tắt..."
                  aria-label="Tìm kiếm bài viết"
                  className="h-11 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] pl-9 pr-11 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Xóa từ khóa tìm kiếm"
                    className="absolute right-0 top-0 inline-flex h-11 w-11 items-center justify-center text-[var(--text-muted)]"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="m-filter-type" className="text-[13px] font-medium text-[var(--text-secondary)]">
                  Loại
                </label>
                <select
                  id="m-filter-type"
                  value={artifactType}
                  onChange={(e) => setArtifactType(e.target.value)}
                  className="h-11 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] text-[var(--text-primary)]"
                >
                  <option value="">Tất cả loại</option>
                  {(snapshot?.facets.artifact_types ?? []).map((t) => (
                    <option key={t} value={t}>
                      {translateArtifactType(t)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="m-filter-sort" className="text-[13px] font-medium text-[var(--text-secondary)]">
                  Sắp xếp
                </label>
                <div className="flex items-center gap-2">
                  <select
                    id="m-filter-sort"
                    value={sortBy}
                    onChange={(e) => {
                      const next = e.target.value as SortKey;
                      setSortBy(next);
                      setSortOrder(next === 'rank' ? 'asc' : 'desc');
                    }}
                    className="h-11 flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] text-[var(--text-primary)]"
                  >
                    <option value="editorial">Thứ tự biên tập</option>
                    <option value="newest">Mới nhất</option>
                    <option value="fit">Độ phù hợp</option>
                    <option value="rank">Thứ hạng</option>
                    <option value="stars">Sao</option>
                    <option value="stars_1d">+1 ngày</option>
                    <option value="stars_7d">+7 ngày</option>
                  </select>
                  {sortBy !== 'editorial' && (
                    <button
                      type="button"
                      onClick={() => setSortOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
                      aria-label="Đổi chiều sắp xếp"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                    >
                      {sortOrder === 'desc' ? <ArrowDown size={16} /> : <ArrowUp size={16} />}
                    </button>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onClose()}
                className="inline-flex h-11 w-full items-center justify-center rounded-[8px] bg-[var(--btn-primary-bg)] text-[14px] font-semibold text-[var(--btn-primary-text)]"
              >
                Áp dụng
              </button>
            </div>
          </div>
        </div>
  );
}
