import { useEffect, useRef, useState } from 'react';
import { Check, CloudSun, Monitor, Moon, Sun, Sunset } from 'lucide-react';

export type ThemePref = 'auto' | 'paper' | 'mist' | 'dusk' | 'night';
export type ResolvedTheme = 'paper' | 'mist' | 'dusk' | 'night';

const STORAGE_KEY = 'radar-theme-pref';

const THEME_OPTIONS: Array<{
  key: ThemePref;
  label: string;
  note: string;
}> = [
  { key: 'auto', label: 'Tự động', note: 'Theo hệ thống' },
  { key: 'paper', label: 'Giấy', note: 'Sáng ấm' },
  { key: 'mist', label: 'Sương', note: 'Sáng dịu' },
  { key: 'dusk', label: 'Hoàng hôn', note: 'Tối vừa' },
  { key: 'night', label: 'Đêm', note: 'Tối sâu' },
];

function readStoredThemePref(): ThemePref {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (
      val === 'auto' ||
      val === 'paper' ||
      val === 'mist' ||
      val === 'dusk' ||
      val === 'night'
    ) {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

function resolveTheme(pref: ThemePref): ResolvedTheme {
  if (pref !== 'auto') return pref;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dusk' : 'paper';
  }
  return 'dusk';
}

function applyThemeToDocument(resolved: ResolvedTheme): void {
  const root = document.documentElement;
  root.classList.add('theme-switching');
  root.dataset.theme = resolved;

  const computedBg = getComputedStyle(root).getPropertyValue('--bg').trim();
  if (computedBg) {
    document.querySelectorAll('meta[name="theme-color"]').forEach((el) => {
      el.setAttribute('content', computedBg);
    });
  }

  requestAnimationFrame(() => {
    requestAnimationFrame(() => root.classList.remove('theme-switching'));
  });
}

function ThemeIcon({ pref }: { pref: ThemePref }) {
  if (pref === 'paper') return <Sun size={15} strokeWidth={1.5} />;
  if (pref === 'mist') return <CloudSun size={15} strokeWidth={1.5} />;
  if (pref === 'dusk') return <Sunset size={15} strokeWidth={1.5} />;
  if (pref === 'night') return <Moon size={15} strokeWidth={1.5} />;
  return <Monitor size={15} strokeWidth={1.5} />;
}

export function ThemePicker() {
  const [open, setOpen] = useState(false);
  const [pref, setPref] = useState<ThemePref>(readStoredThemePref);
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolveTheme(readStoredThemePref()));
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const nextResolved = resolveTheme(pref);
    setResolved(nextResolved);
    applyThemeToDocument(nextResolved);
    try {
      localStorage.setItem(STORAGE_KEY, pref);
    } catch {
      // ignore storage errors
    }

    if (pref !== 'auto' || typeof window === 'undefined' || !window.matchMedia) {
      return;
    }

    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => {
      const autoTheme: ResolvedTheme = e.matches ? 'dusk' : 'paper';
      setResolved(autoTheme);
      applyThemeToDocument(autoTheme);
    };

    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, [pref]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const currentOpt = THEME_OPTIONS.find((o) => o.key === pref) ?? THEME_OPTIONS[0];

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`Chọn giao diện đọc (đang dùng ${currentOpt.label})`}
        className="radar-transition-surface inline-flex h-10 w-10 sm:h-8 sm:w-auto items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] sm:px-2.5 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <ThemeIcon pref={pref} />
        <span className="hidden sm:inline">{currentOpt.label}</span>
      </button>

      {open && (
        <div
          role="region"
          aria-label="Giao diện đọc"
          className="fixed inset-x-3 top-[calc(env(safe-area-inset-top,0px)+58px)] z-40 space-y-1 rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-2 shadow-lg sm:absolute sm:inset-auto sm:right-0 sm:top-full sm:mt-2 sm:w-60"
        >
          <div className="px-2 py-1 text-[12px] font-medium text-[var(--text-muted)]">
            Giao diện đọc
          </div>
          {THEME_OPTIONS.map((opt) => {
            const active = pref === opt.key;
            const swatchTheme: ResolvedTheme = opt.key === 'auto' ? resolved : opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setPref(opt.key);
                  setOpen(false);
                }}
                className={`radar-transition-surface flex w-full items-center justify-between gap-2.5 rounded-[8px] border px-2.5 py-2 text-left text-[13px] ${
                  active
                    ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'border-transparent text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span
                    data-swatch-theme={swatchTheme}
                    aria-hidden="true"
                    className="inline-flex h-5 shrink-0 overflow-hidden rounded-[4px] border border-[var(--border-strong)]"
                  >
                    <span className="w-2.5" style={{ backgroundColor: 'var(--sw-bg)' }} />
                    <span className="w-2.5" style={{ backgroundColor: 'var(--sw-surface)' }} />
                    <span className="w-2.5" style={{ backgroundColor: 'var(--sw-accent)' }} />
                  </span>
                  <span className="min-w-0">
                    <span className="block font-medium leading-tight">{opt.label}</span>
                    <span className="block text-[11px] text-[var(--text-muted)]">{opt.note}</span>
                  </span>
                </span>
                {active && <Check size={14} strokeWidth={1.75} className="shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
