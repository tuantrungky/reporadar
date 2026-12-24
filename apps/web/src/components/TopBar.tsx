import {
  Activity,
  Columns2,
  Database,
  Loader2,
  Newspaper,
  Radar,
  Rss,
  Settings,
} from 'lucide-react';
import type { ActiveQueueSnapshot } from '../types';
import { Keycap } from './Keycap';
import { ReaderPreferences } from './ReaderPreferences';
import { ThemePicker } from './ThemePicker';

export type ViewMode = 'split' | 'digest' | 'news' | 'vn_news' | 'directory' | 'system' | 'settings';

interface TopBarProps {
  viewMode: ViewMode;
  onChangeView: (mode: ViewMode) => void;
  bridgeMode: 'mock' | 'http';
  activeQueue?: ActiveQueueSnapshot | null;
}

export function TopBar({
  viewMode,
  onChangeView,
  bridgeMode,
  activeQueue,
}: TopBarProps) {
  const navBtn = (active: boolean) =>
    `radar-transition-surface inline-flex h-9 sm:h-8 shrink-0 items-center gap-1.5 rounded-[6px] px-2.5 text-[13px] font-medium whitespace-nowrap ${
      active
        ? 'bg-[var(--bg-raised)] text-[var(--text-primary)] border border-[var(--border-strong)]'
        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent'
    }`;

  const currentJob = activeQueue?.running_job ?? activeQueue?.queued_jobs[0] ?? null;

  return (
    <header className="flex min-h-[52px] flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2">
      <div className="flex min-w-0 items-center gap-2.5">
        <Radar size={16} strokeWidth={1.5} className="shrink-0 text-[var(--accent-text)]" />
        <span className="truncate text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
          GoodAIList Daily Radar
        </span>
        <span className="num-tabular hidden sm:inline-flex items-center rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
          {bridgeMode === 'mock' ? 'Mock mode' : 'Live bridge'}
        </span>
      </div>

      <div className="order-2 flex items-center gap-2 lg:order-3">
        {activeQueue && activeQueue.active_count > 0 && currentJob && (
          <div
            role="status"
            title={`Đang xử lý hàng đợi (${activeQueue.active_count} job)`}
            className="num-tabular inline-flex h-8 max-w-[220px] items-center gap-1.5 truncate rounded-[6px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2 text-[12px] text-[var(--accent-text)]"
          >
            <Loader2 size={13} strokeWidth={1.5} className="shrink-0 animate-spin" />
            <span className="truncate">
              Đang phân tích 1/{activeQueue.active_count} · {currentJob.repo_full_name}
            </span>
          </div>
        )}

        <div className="hidden 2xl:flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1">
            <Keycap>j</Keycap>
            <Keycap>k</Keycap>
            <span>chọn</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <Keycap>m</Keycap>
            <span>đã đọc</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <Keycap>w</Keycap>
            <span>watchlist</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <Keycap>i</Keycap>
            <span>bỏ qua</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <Keycap>o</Keycap>
            <span>GitHub</span>
          </span>
        </div>

        <ReaderPreferences />

        <ThemePicker />
      </div>

      <nav
        className="order-3 flex w-full max-w-full flex-nowrap items-center gap-1 overflow-x-auto pb-0.5 lg:order-2 lg:w-auto lg:pb-0"
        aria-label="Chế độ xem"
      >
        <button
          type="button"
          className={navBtn(viewMode === 'digest')}
          onClick={() => onChangeView('digest')}
        >
          <Newspaper size={16} strokeWidth={1.5} />
          <span>Báo sáng</span>
        </button>
        <button
          type="button"
          className={navBtn(viewMode === 'news')}
          onClick={() => onChangeView('news')}
        >
          <Rss size={16} strokeWidth={1.5} />
          <span>Quốc tế</span>
        </button>
        <button
          type="button"
          className={navBtn(viewMode === 'vn_news')}
          onClick={() => onChangeView('vn_news')}
        >
          <Newspaper size={16} strokeWidth={1.5} />
          <span>Việt Nam</span>
        </button>
        <button
          type="button"
          className={navBtn(viewMode === 'directory')}
          onClick={() => onChangeView('directory')}
        >
          <Database size={16} strokeWidth={1.5} />
          <span>Kho GoodAIList</span>
        </button>
        <button
          type="button"
          className={navBtn(viewMode === 'split')}
          onClick={() => onChangeView('split')}
        >
          <Columns2 size={16} strokeWidth={1.5} />
          <span>Split-Pane</span>
        </button>
        <button
          type="button"
          className={navBtn(viewMode === 'system')}
          onClick={() => onChangeView('system')}
        >
          <Activity size={16} strokeWidth={1.5} />
          <span>Hệ thống &amp; Logs</span>
        </button>
        <button
          type="button"
          className={navBtn(viewMode === 'settings')}
          onClick={() => onChangeView('settings')}
        >
          <Settings size={16} strokeWidth={1.5} />
          <span>Cài đặt</span>
        </button>
      </nav>
    </header>
  );
}
