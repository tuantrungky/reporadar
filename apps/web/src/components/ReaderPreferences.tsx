import { useEffect, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';

export type ReaderFontFamily = 'sans' | 'serif' | 'mono';

const SIZE_PX_STORAGE_KEY = 'radar-font-size-px';
const LEGACY_SIZE_KEY = 'radar-font-size';
const FAMILY_STORAGE_KEY = 'radar-font-family';

const MIN_FONT_PX = 13;
const MAX_FONT_PX = 24;
const DEFAULT_FONT_PX = 16;

function clampFontPx(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_FONT_PX;
  return Math.min(MAX_FONT_PX, Math.max(MIN_FONT_PX, Math.round(value)));
}

function readStoredSizePx(): number {
  try {
    const raw = Number(localStorage.getItem(SIZE_PX_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= MIN_FONT_PX && raw <= MAX_FONT_PX) {
      return Math.round(raw);
    }
    const legacy = localStorage.getItem(LEGACY_SIZE_KEY);
    if (legacy === 'sm') return 15;
    if (legacy === 'md') return 17;
    if (legacy === 'lg') return 19;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_FONT_PX;
}

function readStoredFamily(): ReaderFontFamily {
  try {
    const val = localStorage.getItem(FAMILY_STORAGE_KEY);
    if (val === 'sans' || val === 'serif' || val === 'mono') return val;
  } catch {
    // ignore storage errors
  }
  return 'sans';
}

export function ReaderPreferences() {
  const [open, setOpen] = useState(false);
  const [fontSizePx, setFontSizePx] = useState<number>(readStoredSizePx);
  const [fontFamily, setFontFamily] = useState<ReaderFontFamily>(readStoredFamily);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const clamped = clampFontPx(fontSizePx);
    document.documentElement.style.setProperty('--reader-font-size', `${clamped}px`);
    try {
      localStorage.setItem(SIZE_PX_STORAGE_KEY, String(clamped));
    } catch {
      // ignore
    }
  }, [fontSizePx]);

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
    `radar-transition-surface inline-flex h-10 sm:h-8 flex-1 items-center justify-center rounded-[6px] border px-2 text-[12px] font-medium whitespace-nowrap ${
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
          className="fixed inset-x-3 top-[calc(env(safe-area-inset-top,0px)+58px)] z-40 space-y-3 rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-3.5 shadow-lg sm:absolute sm:inset-auto sm:right-0 sm:top-full sm:mt-2 sm:w-72"
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-medium text-[var(--text-secondary)]">Cỡ chữ toàn app</span>
              <span className="num-tabular font-semibold text-[var(--accent-text)]">
                {fontSizePx}px
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Giảm cỡ chữ"
                disabled={fontSizePx <= MIN_FONT_PX}
                onClick={() => setFontSizePx((v) => clampFontPx(v - 1))}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
              >
                <Minus size={14} strokeWidth={1.75} />
              </button>

              <input
                type="range"
                min={MIN_FONT_PX}
                max={MAX_FONT_PX}
                step={1}
                value={fontSizePx}
                aria-label="Thanh trượt cỡ chữ"
                onChange={(e) => setFontSizePx(clampFontPx(Number(e.target.value)))}
                className="h-2 flex-1 cursor-pointer accent-[var(--accent)]"
              />

              <button
                type="button"
                aria-label="Tăng cỡ chữ"
                disabled={fontSizePx >= MAX_FONT_PX}
                onClick={() => setFontSizePx((v) => clampFontPx(v + 1))}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
              >
                <Plus size={14} strokeWidth={1.75} />
              </button>
            </div>

            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>{MIN_FONT_PX}px</span>
              <button
                type="button"
                onClick={() => setFontSizePx(DEFAULT_FONT_PX)}
                className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
              >
                <RotateCcw size={11} strokeWidth={1.5} />
                <span>Mặc định {DEFAULT_FONT_PX}px</span>
              </button>
              <span>{MAX_FONT_PX}px</span>
            </div>
          </div>

          <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-2.5">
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
                Serif
              </button>
              <button
                type="button"
                onClick={() => setFontFamily('mono')}
                className={optCls(fontFamily === 'mono')}
              >
                Mono
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
