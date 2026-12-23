import { Activity, Columns2, Database, Moon, Newspaper, Radar, Settings, Sun } from 'lucide-react';
import { Keycap } from './Keycap';

export type ViewMode = 'split' | 'digest' | 'directory' | 'system' | 'settings';

interface TopBarProps {
  viewMode: ViewMode;
  onChangeView: (mode: ViewMode) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  bridgeMode: 'mock' | 'http';
}

export function TopBar({
  viewMode,
  onChangeView,
  theme,
  onToggleTheme,
  bridgeMode,
}: TopBarProps) {
  const navBtn = (active: boolean) =>
    `radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-[13px] font-medium whitespace-nowrap ${
      active
        ? 'bg-[var(--bg-raised)] text-[var(--text-primary)] border border-[var(--border-strong)]'
        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent'
    }`;

  return (
    <header className="sticky top-0 z-20 flex min-h-[52px] flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2">
      <div className="flex w-full items-center justify-between gap-2 lg:w-auto">
        <div className="flex items-center gap-2.5 min-w-0">
          <Radar size={16} strokeWidth={1.5} className="text-[var(--accent-text)] shrink-0" />
          <span className="truncate text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            GoodAIList Daily Radar
          </span>
          <span className="num-tabular hidden sm:inline-flex items-center rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
            {bridgeMode === 'mock' ? 'Mock mode' : 'Live bridge'}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
          className="radar-transition-surface inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] lg:hidden"
        >
          {theme === 'dark' ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />}
          <span>{theme === 'dark' ? 'Sáng' : 'Tối'}</span>
        </button>
      </div>

      <nav className="flex max-w-full flex-wrap items-center gap-1" aria-label="Chế độ xem">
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

      <div className="hidden lg:flex items-center gap-3">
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

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
          className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          {theme === 'dark' ? (
            <>
              <Sun size={16} strokeWidth={1.5} />
              <span className="hidden sm:inline">Sáng</span>
            </>
          ) : (
            <>
              <Moon size={16} strokeWidth={1.5} />
              <span className="hidden sm:inline">Tối</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
}
