import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Minus, Plus, RotateCcw, X } from 'lucide-react';
import { useCompactMode } from '../lib/compactMode';
import { useSwipeToDismiss } from '../hooks/useSwipeToDismiss';
import { THEME_OPTIONS, useThemePref, type ResolvedTheme } from './ThemePicker';

export type ReaderFontFamily = 'sans' | 'serif';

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
    if (val === 'sans' || val === 'serif') return val;
  } catch {
    // ignore storage errors
  }
  return 'sans';
}

export function ReaderPreferences() {
  const [open, setOpen] = useState(false);
  const [fontSizePx, setFontSizePx] = useState<number>(readStoredSizePx);
  const [fontFamily, setFontFamily] = useState<ReaderFontFamily>(readStoredFamily);
  const [compactMode, setCompactMode] = useCompactMode();
  const [themePref, resolvedTheme, setThemePref] = useThemePref();
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : false,
  );
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const mobileSheetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  const { panelStyleY, handleProps } = useSwipeToDismiss({
    onDismiss: () => setOpen(false),
  });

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
      const target = e.target as Node;
      if (
        wrapRef.current &&
        !wrapRef.current.contains(target) &&
        !(mobileSheetRef.current && mobileSheetRef.current.contains(target))
      ) {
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
    `radar-transition-surface inline-flex h-11 xl:h-8 flex-1 items-center justify-center rounded-[var(--r-chip)] border px-2 text-[13px] xl:text-[12px] font-medium whitespace-nowrap ${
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
        aria-label="Cỡ chữ, giao diện và chế độ đọc gọn"
        className="radar-transition-surface inline-flex h-11 w-11 xl:h-8 xl:w-auto items-center justify-center gap-1 whitespace-nowrap rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-card)] xl:px-2.5 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <span className="font-semibold text-[var(--text-primary)]">Aa</span>
      </button>

      {open && !isDesktop && typeof document !== 'undefined' &&
        createPortal(
              <div ref={mobileSheetRef} className="md:hidden">
                <div
                  aria-hidden="true"
                  onClick={() => setOpen(false)}
                  className="fixed inset-0 z-40 bg-[var(--bg-overlay)]"
                />
                <div
                  role="region"
                  aria-label="Tùy chỉnh hiển thị đọc"
                  style={panelStyleY}
                  className="sheet-slide-up fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto rounded-t-[16px] border-t border-[var(--border-strong)] bg-[var(--bg-card)] px-4 pb-[calc(env(safe-area-inset-bottom,0px)+16px)] pt-2 shadow-2xl"
                >
                  <div {...handleProps} className="flex flex-col items-center pb-2">
                    <span className="mb-2 h-1 w-10 rounded-full bg-[var(--border-strong)]" />
                    <div className="flex w-full items-center justify-between">
                      <span className="text-[15px] font-semibold text-[var(--text-primary)]">
                        Cài đặt hiển thị đọc
                      </span>
                      <button
                        type="button"
                        onClick={() => setOpen(false)}
                        aria-label="Đóng tùy chỉnh hiển thị"
                        className="inline-flex h-11 w-11 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                      >
                        <X size={18} />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-3.5">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[12.5px]">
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
                          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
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
                          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                        >
                          <Plus size={14} strokeWidth={1.75} />
                        </button>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                        <span>{MIN_FONT_PX}px</span>
                        <button
                          type="button"
                          onClick={() => setFontSizePx(DEFAULT_FONT_PX)}
                          className="inline-flex min-h-[44px] items-center gap-1 px-2 text-[var(--accent-text)] hover:underline"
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
                          aria-pressed={fontFamily === 'sans'}
                          onClick={() => setFontFamily('sans')}
                          className={optCls(fontFamily === 'sans')}
                        >
                          Sans
                        </button>
                        <button
                          type="button"
                          aria-pressed={fontFamily === 'serif'}
                          onClick={() => setFontFamily('serif')}
                          className={optCls(fontFamily === 'serif')}
                        >
                          Serif báo chí
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-2.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={compactMode}
                        onClick={() => setCompactMode(!compactMode)}
                        className="radar-transition-surface flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-left hover:bg-[var(--bg-hover)]"
                      >
                        <span className="min-w-0">
                          <span className="block text-[13px] font-medium text-[var(--text-primary)]">
                            Chế độ Đọc gọn (Compact)
                          </span>
                          <span className="block text-[11px] text-[var(--text-muted)]">
                            Ẩn dòng tóm tắt ngắn, chỉ hiện tiêu đề
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                            compactMode ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full bg-[var(--bg-canvas)] transition-transform ${
                              compactMode ? 'translate-x-6' : 'translate-x-1'
                            }`}
                          />
                        </span>
                      </button>
                    </div>

                    <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-2.5">
                      <div className="text-[12px] font-medium text-[var(--text-secondary)]">
                        Giao diện đọc
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {THEME_OPTIONS.map((opt) => {
                          const active = themePref === opt.key;
                          const swatchTheme: ResolvedTheme = opt.key === 'auto' ? resolvedTheme : opt.key;
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setThemePref(opt.key)}
                              className={`radar-transition-surface flex min-h-[44px] items-center justify-between gap-2 rounded-[8px] border px-2.5 py-2 text-left text-[13px] ${
                                active
                                  ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <span
                                  data-swatch-theme={swatchTheme}
                                  aria-hidden="true"
                                  className="inline-flex h-4 shrink-0 overflow-hidden rounded-[3px] border border-[var(--border-strong)]"
                                >
                                  <span className="w-2" style={{ backgroundColor: 'var(--sw-bg)' }} />
                                  <span className="w-2" style={{ backgroundColor: 'var(--sw-surface)' }} />
                                  <span className="w-2" style={{ backgroundColor: 'var(--sw-accent)' }} />
                                </span>
                                <span className="truncate font-medium">{opt.label}</span>
                              </span>
                              {active && <Check size={14} strokeWidth={1.75} className="shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>,
              document.body,
            )}

          {/* Desktop/Tablet (md+): Popover dropdown */}
      {open && isDesktop && (
          <div
            role="region"
            aria-label="Tùy chỉnh hiển thị đọc"
            className="space-y-3.5 rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-3.5 shadow-lg md:absolute md:right-0 md:top-full md:z-40 md:mt-2 md:block md:w-72"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[12.5px]">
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
                  className="inline-flex h-11 w-11 xl:h-9 xl:w-9 shrink-0 items-center justify-center rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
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
                  className="inline-flex h-11 w-11 xl:h-9 xl:w-9 shrink-0 items-center justify-center rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                >
                  <Plus size={14} strokeWidth={1.75} />
                </button>
              </div>
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>{MIN_FONT_PX}px</span>
                <button
                  type="button"
                  onClick={() => setFontSizePx(DEFAULT_FONT_PX)}
                  className="inline-flex min-h-[44px] xl:min-h-[32px] items-center gap-1 px-2 text-[var(--accent-text)] hover:underline"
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
                  aria-pressed={fontFamily === 'sans'}
                  onClick={() => setFontFamily('sans')}
                  className={optCls(fontFamily === 'sans')}
                >
                  Sans
                </button>
                <button
                  type="button"
                  aria-pressed={fontFamily === 'serif'}
                  onClick={() => setFontFamily('serif')}
                  className={optCls(fontFamily === 'serif')}
                >
                  Serif báo chí
                </button>
              </div>
            </div>

            <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-2.5">
              <button
                type="button"
                role="switch"
                aria-checked={compactMode}
                onClick={() => setCompactMode(!compactMode)}
                className="radar-transition-surface flex min-h-[44px] xl:min-h-[38px] w-full items-center justify-between gap-3 rounded-[var(--r-chip)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-left hover:bg-[var(--bg-hover)]"
              >
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-medium text-[var(--text-primary)]">
                    Chế độ Đọc gọn (Compact)
                  </span>
                  <span className="block text-[11px] text-[var(--text-muted)]">
                    Ẩn dòng tóm tắt ngắn, chỉ hiện tiêu đề
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    compactMode ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--bg-canvas)] transition-transform ${
                      compactMode ? 'translate-x-4' : 'translate-x-1'
                    }`}
                  />
                </span>
              </button>
            </div>
          </div>
      )}
    </div>
  );
}
