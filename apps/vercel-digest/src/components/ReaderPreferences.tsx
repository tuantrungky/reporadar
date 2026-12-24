import { useEffect, useRef, useState } from 'react';

export type ReaderFontSize = 'sm' | 'md' | 'lg';
export type ReaderFontFamily = 'sans' | 'serif';

const SIZE_STORAGE_KEY = 'radar-font-size';
const FAMILY_STORAGE_KEY = 'radar-font-family';

function readStoredSize(): ReaderFontSize {
  try {
    const val = localStorage.getItem(SIZE_STORAGE_KEY);
    if (val === 'sm' || val === 'md' || val === 'lg') return val;
  } catch {
    // ignore storage errors
  }
  return 'md';
}

function readStoredFamily(): ReaderFontFamily {
  try {
    const val = localStorage.getItem(FAMILY_STORAGE_KEY);
    if (val === 'sans' || val === 'serif') return val;
  } catch {
    // ignore storage errors
  }
  return 'sans';
}

export function ReaderPreferences() {
  const [open, setOpen] = useState(false);
  const [fontSize, setFontSize] = useState<ReaderFontSize>(readStoredSize);
  const [fontFamily, setFontFamily] = useState<ReaderFontFamily>(readStoredFamily);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    document.documentElement.dataset.fontSize = fontSize;
    try {
      localStorage.setItem(SIZE_STORAGE_KEY, fontSize);
    } catch {
      // ignore
    }
  }, [fontSize]);

  useEffect(() => {
    document.documentElement.dataset.fontFamily = fontFamily;
    try {
      localStorage.setItem(FAMILY_STORAGE_KEY, fontFamily);
    } catch {
      // ignore
    }
  }, [fontFamily]);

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

  const optCls = (active: boolean) =>
    `radar-transition-surface inline-flex h-10 sm:h-8 flex-1 items-center justify-center rounded-[6px] border px-2 text-[12px] font-medium ${
      active
        ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
        : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
    }`;

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Cỡ chữ và phông đọc"
        className="radar-transition-surface inline-flex h-10 sm:h-8 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <span className="font-semibold text-[var(--text-primary)]">Aa</span>
      </button>

      {open && (
        <div
          role="region"
          aria-label="Tùy chỉnh hiển thị chữ"
          className="fixed inset-x-3 top-[calc(env(safe-area-inset-top,0px)+58px)] z-40 space-y-3 rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-3 shadow-lg sm:absolute sm:inset-auto sm:right-0 sm:top-full sm:mt-2 sm:w-64"
        >
          <div className="space-y-1.5">
            <div className="text-[12px] font-medium text-[var(--text-secondary)]">Cỡ chữ bài đọc</div>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => setFontSize('sm')} className={optCls(fontSize === 'sm')}>
                15px
              </button>
              <button type="button" onClick={() => setFontSize('md')} className={optCls(fontSize === 'md')}>
                17px
              </button>
              <button type="button" onClick={() => setFontSize('lg')} className={optCls(fontSize === 'lg')}>
                19px
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[12px] font-medium text-[var(--text-secondary)]">Phông chữ</div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFontFamily('sans')}
                className={optCls(fontFamily === 'sans')}
              >
                Sans
              </button>
              <button
                type="button"
                onClick={() => setFontFamily('serif')}
                className={optCls(fontFamily === 'serif')}
              >
                Serif báo chí
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
