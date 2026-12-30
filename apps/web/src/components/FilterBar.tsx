import { Columns2, Newspaper, Search, X } from 'lucide-react';
import type { TabKey } from '../types';
import { HorizontalScrollStrip } from './HorizontalScrollStrip';

interface FilterBarProps {
  activeTab: TabKey;
  counts: Record<TabKey, number>;
  onSelectTab: (tab: TabKey) => void;
  artifactType: string;
  onChangeArtifactType: (val: string) => void;
  layer: string;
  onChangeLayer: (val: string) => void;
  searchQuery: string;
  onChangeSearchQuery: (val: string) => void;
  syncDate: string;
  onChangeSyncDate: (val: string) => void;
  filterOptions: {
    artifact_types: string[];
    layers: string[];
    dates: string[];
  };
  onSwitchToDigest?: () => void;
}

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'new_today', label: 'Mới hôm nay' },
  { key: 'new_release', label: 'Release mới' },
  { key: 'fit_high', label: 'Hợp stack (≥70)' },
  { key: 'unread', label: 'Chưa đọc' },
  { key: 'watchlist', label: 'Watchlist' },
  { key: 'all', label: 'Tất cả' },
  { key: 'ignored', label: 'Đã bỏ qua' },
];

export function FilterBar({
  activeTab,
  counts,
  onSelectTab,
  artifactType,
  onChangeArtifactType,
  layer,
  onChangeLayer,
  searchQuery,
  onChangeSearchQuery,
  syncDate,
  onChangeSyncDate,
  filterOptions,
  onSwitchToDigest,
}: FilterBarProps) {
  return (
    <section
      aria-label="Bộ lọc danh sách"
      className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <HorizontalScrollStrip
          className="min-w-0 flex-1"
          fadeBg="var(--bg-surface)"
          innerClassName="gap-1.5 pb-0.5"
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => onSelectTab(tab.key)}
                className={`radar-transition-surface inline-flex h-10 sm:h-8 shrink-0 items-center gap-1.5 rounded-[6px] border px-2.5 text-[13px] font-medium whitespace-nowrap ${
                  active
                    ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--text-primary)]'
                    : 'border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`num-tabular rounded-[4px] px-1.5 py-0.5 text-[11px] leading-none ${
                    active
                      ? 'bg-[var(--bg-card)] text-[var(--accent-text)]'
                      : 'bg-[var(--bg-raised)] text-[var(--text-muted)]'
                  }`}
                >
                  {counts[tab.key] ?? 0}
                </span>
              </button>
            );
          })}
        </HorizontalScrollStrip>

        {onSwitchToDigest && (
          <div
            role="group"
            aria-label="Chế độ xem Repo"
            className="hidden shrink-0 items-center rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5 sm:inline-flex"
          >
            <button
              type="button"
              onClick={onSwitchToDigest}
              className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Newspaper size={13} strokeWidth={1.5} />
              <span>Tạp chí</span>
            </button>
            <button
              type="button"
              aria-pressed="true"
              className="inline-flex h-7 items-center gap-1 rounded-[5px] bg-[var(--accent-subtle)] px-2 text-[12px] font-medium text-[var(--accent-text)]"
            >
              <Columns2 size={13} strokeWidth={1.5} />
              <span>Split-Pane</span>
            </button>
          </div>
        )}
      </div>

      <div className="mt-2 grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <div className="relative w-full min-w-0 sm:w-[260px]">
          <Search
            size={16}
            strokeWidth={1.5}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onChangeSearchQuery(e.target.value)}
            placeholder="Tìm repo, tóm tắt, nhóm"
            aria-label="Tìm kiếm repo"
            className="radar-transition-surface h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] pl-8 pr-7 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] hover:border-[var(--border-strong)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onChangeSearchQuery('')}
              aria-label="Xóa từ khóa tìm kiếm"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          )}
        </div>

        <select
          value={artifactType}
          onChange={(e) => onChangeArtifactType(e.target.value)}
          aria-label="Lọc theo Artifact Type"
          className="h-10 sm:h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[16px] sm:text-[13px] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
        >
          <option value="">Artifact Type: Tất cả</option>
          {filterOptions.artifact_types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <select
          value={layer}
          onChange={(e) => onChangeLayer(e.target.value)}
          aria-label="Lọc theo Layer"
          className="h-10 sm:h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[16px] sm:text-[13px] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
        >
          <option value="">Layer: Tất cả</option>
          {filterOptions.layers.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>

        <select
          value={syncDate}
          onChange={(e) => onChangeSyncDate(e.target.value)}
          aria-label="Chọn ngày sync"
          className="num-tabular h-10 sm:h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[16px] sm:text-[13px] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
        >
          <option value="">Ngày sync: Mới nhất</option>
          {filterOptions.dates.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>
    </section>
  );
}
