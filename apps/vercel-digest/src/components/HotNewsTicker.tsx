import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Flame, X } from 'lucide-react';

export interface TickerItem {
  id: string;
  kind: 'news' | 'repo';
  region: 'intl' | 'vn' | 'repo';
  title: string;
  source: string;
  score: number | null;
  updated_at: string;
}

const HIDE_KEY = 'reporadar_ticker_hidden';

function regionBadge(region: TickerItem['region']): { label: string; cls: string } {
  if (region === 'vn') {
    return {
      label: 'VN',
      cls: 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]',
    };
  }
  if (region === 'repo') {
    return {
      label: 'Repo',
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
    };
  }
  return {
    label: 'QT',
    cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]',
  };
}

export function HotNewsTicker({
  items,
  onSelectItem,
  maxWidthClass = 'max-w-[1440px]',
}: {
  items: TickerItem[];
  onSelectItem: (item: TickerItem) => void;
  maxWidthClass?: string;
}) {
  const [hidden, setHidden] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(HIDE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (items.length <= 1 || paused || hidden) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const id = window.setInterval(() => {
      setActiveIdx((i) => (i + 1) % items.length);
    }, 5000);
    return () => window.clearInterval(id);
  }, [hidden, items.length, paused]);

  useEffect(() => {
    if (activeIdx >= items.length) setActiveIdx(0);
  }, [activeIdx, items.length]);

  if (items.length === 0) return null;

  const setHide = (val: boolean) => {
    setHidden(val);
    try {
      if (val) window.sessionStorage.setItem(HIDE_KEY, '1');
      else window.sessionStorage.removeItem(HIDE_KEY);
    } catch {
      // ignore
    }
  };

  if (hidden) {
    return (
      <div className={`mx-auto hidden ${maxWidthClass} justify-end px-4 pt-1.5 md:flex`}>
        <button
          type="button"
          onClick={() => setHide(false)}
          className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
        >
          <Flame size={11} className="text-[var(--sem-danger)]" />
          <span>Hiện Tin nóng ({items.length})</span>
        </button>
      </div>
    );
  }

  const active = items[activeIdx] ?? items[0]!;
  const activeBadge = regionBadge(active.region);

  const stepPrev = () => setActiveIdx((i) => (i - 1 + items.length) % items.length);
  const stepNext = () => setActiveIdx((i) => (i + 1) % items.length);

  return (
    <div
      role="region"
      aria-label="Tin nóng mới nhất"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="radar-ticker-wrap hidden border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] md:block"
    >
      <div className={`mx-auto flex h-10 ${maxWidthClass} items-center gap-2 px-4`}>
        <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-[4px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-1.5 text-[10px] font-semibold tracking-[0.04em] text-[var(--sem-danger)]">
          <Flame size={11} strokeWidth={2} />
          <span>TIN NÓNG</span>
        </span>

        {/* Coarse pointer (iPad touch): static readable rotating item, no marquee */}
        <button
          type="button"
          onClick={() => onSelectItem(active)}
          className="flex min-h-[32px] min-w-0 flex-1 items-center gap-1.5 text-left text-[12px] text-[var(--text-primary)] hover:text-[var(--accent-text)] [@media(hover:hover)_and_(pointer:fine)]:hidden"
        >
          <span className={`shrink-0 rounded-[3px] border px-1 text-[10px] font-medium ${activeBadge.cls}`}>
            {activeBadge.label}
          </span>
          <span className="truncate font-medium">{active.title}</span>
        </button>

        {/* Desktop fine pointer: Smooth broadcast marquee (pauses on hover/focus) */}
        <div className="relative hidden min-w-0 flex-1 overflow-hidden [@media(hover:hover)_and_(pointer:fine)]:block">
          <div className="radar-marquee-track gap-6">
            {[0, 1].map((dup) => (
              <div
                key={dup}
                aria-hidden={dup === 1}
                className="flex shrink-0 items-center gap-6 pr-6"
              >
                {items.map((item) => {
                  const badge = regionBadge(item.region);
                  return (
                    <button
                      key={`${dup}-${item.kind}-${item.id}`}
                      type="button"
                      tabIndex={dup === 1 ? -1 : 0}
                      onClick={() => onSelectItem(item)}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-[12px] text-[var(--text-primary)] hover:text-[var(--accent-text)]"
                    >
                      <span className={`shrink-0 rounded-[3px] border px-1 text-[10px] font-medium ${badge.cls}`}>
                        {badge.label}
                      </span>
                      <span className="max-w-[380px] truncate font-medium lg:max-w-[460px]">
                        {item.title}
                      </span>
                      <span className="text-[var(--text-muted)]">•</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={stepPrev}
            aria-label="Tin nóng trước"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] [@media(hover:hover)_and_(pointer:fine)]:hidden"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            onClick={stepNext}
            aria-label="Tin nóng tiếp theo"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] [@media(hover:hover)_and_(pointer:fine)]:hidden"
          >
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            onClick={() => setHide(true)}
            title="Thu gọn thanh tin nóng"
            aria-label="Thu gọn thanh tin nóng"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}
