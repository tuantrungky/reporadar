import {
  Activity,
  Archive,
  Bookmark,
  Database,
  Loader2,
  LogOut,
  Newspaper,
  Rss,
  Settings,
  Zap,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import type { ActiveQueueSnapshot } from '../types';
import { Keycap } from './Keycap';
import { HorizontalScrollStrip } from './HorizontalScrollStrip';
import { ReaderPreferences } from './ReaderPreferences';
import { ThemePicker } from './ThemePicker';

export type ViewMode = 'split' | 'digest' | 'news' | 'vn_news' | 'interests' | 'directory' | 'system' | 'settings';

interface TopBarProps {
  viewMode: ViewMode;
  onChangeView: (mode: ViewMode) => void;
  bridgeMode: 'mock' | 'http';
  activeQueue?: ActiveQueueSnapshot | null;
  onOpenKnowledge?: () => void;
  onOpenOps?: () => void;
  opsBusy?: boolean;
  showLogout?: boolean;
  onLogout?: () => void;
}

export function TopBar({
  viewMode,
  onChangeView,
  bridgeMode,
  activeQueue,
  onOpenKnowledge,
  onOpenOps,
  opsBusy = false,
  showLogout = false,
  onLogout,
}: TopBarProps) {
  const navBtn = (active: boolean) =>
    `radar-transition-surface inline-flex h-9 sm:h-8 shrink-0 items-center gap-1.5 rounded-[6px] px-2.5 text-[13px] font-medium whitespace-nowrap ${
      active
        ? 'bg-[var(--bg-raised)] text-[var(--text-primary)] border border-[var(--border-strong)]'
        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent'
    }`;

  const currentJob = activeQueue?.running_job ?? activeQueue?.queued_jobs[0] ?? null;

  return (
    <header className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
      {/* Row 1: Brand (left) + Utility controls (pinned right, never orphan-wrapped) */}
      <div className="mx-auto flex min-h-[50px] max-w-[1440px] items-center justify-between gap-2 px-4 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandLogo size={24} />
          <span className="truncate text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            Radar Công Nghệ
          </span>
          <span className="hidden shrink-0 items-center rounded-[4px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--accent-text)] sm:inline-flex">
            T-Radar
          </span>
          <span className="num-tabular hidden shrink-0 items-center rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] md:inline-flex">
            {bridgeMode === 'mock' ? 'Mock mode' : 'Live bridge'}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {activeQueue && activeQueue.active_count > 0 && currentJob && (
            <div
              role="status"
              title={`Đang xử lý hàng đợi (${activeQueue.active_count} job)`}
              className="num-tabular hidden h-8 max-w-[240px] items-center gap-1.5 truncate rounded-[6px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2 text-[12px] text-[var(--accent-text)] md:inline-flex"
            >
              <Loader2 size={13} strokeWidth={1.5} className="shrink-0 animate-spin" />
              <span className="truncate">
                Đang phân tích 1/{activeQueue.active_count} · {currentJob.repo_full_name}
              </span>
            </div>
          )}

          {onOpenOps && (
            <button
              type="button"
              onClick={onOpenOps}
              title="Trung tâm Tác vụ: Quét dữ liệu, Xuất bản Vercel, Infographic tuần"
              aria-label="Mở Trung tâm Tác vụ"
              className="radar-transition-surface inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2.5 text-[12px] font-semibold text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
            >
              {opsBusy ? (
                <Loader2 size={14} strokeWidth={1.75} className="animate-spin" />
              ) : (
                <Zap size={14} strokeWidth={1.75} />
              )}
              <span>Tác vụ</span>
            </button>
          )}

          {onOpenKnowledge && (
            <button
              type="button"
              onClick={onOpenKnowledge}
              title="Mở Kho tri thức & Lưu trữ (Ctrl+K)"
              aria-label="Mở Kho tri thức"
              className="radar-transition-surface inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]"
            >
              <Archive size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
              <span className="hidden sm:inline">Kho tri thức</span>
              <kbd className="num-tabular hidden rounded border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1 py-0.5 text-[10px] text-[var(--text-muted)] lg:inline">
                Ctrl+K
              </kbd>
            </button>
          )}

          <button
            type="button"
            onClick={() => onChangeView('system')}
            title="Hệ thống & Logs"
            aria-label="Hệ thống & Logs"
            aria-pressed={viewMode === 'system'}
            className={`radar-transition-surface inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border px-2 text-[12px] font-medium ${
              viewMode === 'system'
                ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Activity size={14} strokeWidth={1.5} />
            <span className="hidden xl:inline">Hệ thống &amp; Logs</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeView('settings')}
            title="Cài đặt"
            aria-label="Cài đặt"
            aria-pressed={viewMode === 'settings'}
            className={`radar-transition-surface inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border px-2 text-[12px] font-medium ${
              viewMode === 'settings'
                ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Settings size={14} strokeWidth={1.5} />
            <span className="hidden xl:inline">Cài đặt</span>
          </button>

          <ReaderPreferences />

          <ThemePicker />

          {showLogout && onLogout && (
            <button
              type="button"
              onClick={onLogout}
              title="Đăng xuất"
              aria-label="Đăng xuất"
              className="radar-transition-surface inline-flex h-8 shrink-0 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <LogOut size={14} strokeWidth={1.5} />
              <span className="hidden sm:inline">Đăng xuất</span>
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Dedicated full-width navigation strip */}
      <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-4 py-1.5">
          <HorizontalScrollStrip
            as="nav"
            ariaLabel="Chế độ xem"
            className="min-w-0 flex-1"
            innerClassName="gap-1"
            fadeBg="var(--bg-surface)"
          >
            <button
              type="button"
              className={navBtn(viewMode === 'digest' || viewMode === 'split')}
              onClick={() => onChangeView('digest')}
            >
              <Newspaper size={16} strokeWidth={1.5} />
              <span>Repo</span>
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
              className={navBtn(viewMode === 'interests')}
              onClick={() => onChangeView('interests')}
            >
              <Bookmark size={16} strokeWidth={1.5} />
              <span>Quan tâm</span>
            </button>
            <button
              type="button"
              className={navBtn(viewMode === 'directory')}
              onClick={() => onChangeView('directory')}
            >
              <Database size={16} strokeWidth={1.5} />
              <span>Kho Repo</span>
            </button>
          </HorizontalScrollStrip>

          {viewMode === 'split' && (
            <div className="hidden shrink-0 items-center gap-2 text-[12px] text-[var(--text-muted)] xl:flex">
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
          )}
        </div>
      </div>
    </header>
  );
}
