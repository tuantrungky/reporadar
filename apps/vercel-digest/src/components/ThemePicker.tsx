import { useEffect, useRef, useState } from 'react';
import { Check, CloudSun, Monitor, Moon, Sun, Sunset } from 'lucide-react';

export type ThemePref = 'auto' | 'paper' | 'mist' | 'dusk' | 'night';
export type ResolvedTheme = 'paper' | 'mist' | 'dusk' | 'night';

const STORAGE_KEY = 'radar-theme-pref';
const THEME_CHANGE_EVENT = 'radar:theme-pref-change';

export const THEME_OPTIONS: Array<{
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

export function readStoredThemePref(): ThemePref {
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

export function resolveTheme(pref: ThemePref): ResolvedTheme {
  if (pref !== 'auto') return pref;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'paper';
  }
  return 'paper';
}

export function applyThemeToDocument(resolved: ResolvedTheme): void {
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

export function persistThemePref(pref: ThemePref): ResolvedTheme {
  const nextResolved = resolveTheme(pref);
  applyThemeToDocument(nextResolved);
  try {
    localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<ThemePref>(THEME_CHANGE_EVENT, { detail: pref }));
  }
  return nextResolved;
}

export function useThemePref(): [ThemePref, ResolvedTheme, (pref: ThemePref) => void] {
  const [pref, setPrefState] = useState<ThemePref>(readStoredThemePref);
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolveTheme(readStoredThemePref()));

  useEffect(() => {
    const nextResolved = resolveTheme(pref);
    setResolved(nextResolved);
    applyThemeToDocument(nextResolved);

    if (pref !== 'auto' || typeof window === 'undefined' || !window.matchMedia) {
      return;
    }

    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => {
      const autoTheme: ResolvedTheme = e.matches ? 'night' : 'paper';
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
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<ThemePref>).detail;
      if (detail) {
        setPrefState(detail);
        setResolved(resolveTheme(detail));
      }
    };
    window.addEventListener(THEME_CHANGE_EVENT, onCustom);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onCustom);
  }, []);

  const setPref = (next: ThemePref) => {
    setPrefState(next);
    setResolved(persistThemePref(next));
  };

  return [pref, resolved, setPref];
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
  const [pref, resolved, setPref] = useThemePref();
  const wrapRef = useRef<HTMLDivElement | null>(null);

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
    <div ref={wrapRef} className="relative hidden md:block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`Chọn giao diện đọc (đang dùng ${currentOpt.label})`}
        className="radar-transition-surface inline-flex h-11 w-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] xl:h-8 xl:w-auto xl:px-2.5"
      >
        <ThemeIcon pref={pref} />
        <span className="hidden whitespace-nowrap xl:inline">{currentOpt.label}</span>
      </button>

      {open && (
        <div
          role="region"
          aria-label="Giao diện đọc"
          className="absolute right-0 top-full z-40 mt-2 w-60 space-y-1 rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-2 shadow-lg"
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
                className={`radar-transition-surface flex min-h-[44px] xl:min-h-[36px] w-full items-center justify-between gap-2.5 rounded-[var(--r-chip)] border px-2.5 py-2 text-left text-[13px] ${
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
                    <span className="block whitespace-nowrap font-medium leading-tight">{opt.label}</span>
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
