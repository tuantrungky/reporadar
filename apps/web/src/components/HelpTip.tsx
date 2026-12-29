import { useEffect, useRef, useState } from 'react';
import { HelpCircle, X } from 'lucide-react';

interface HelpTipProps {
  title?: string;
  hint: string;
  steps?: string[];
  align?: 'left' | 'right';
}

export function HelpTip({ title, hint, steps, align = 'left' }: HelpTipProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement | null>(null);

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

  return (
    <span ref={wrapRef} className="relative inline-flex items-center align-middle">
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        aria-label={title ? `Hướng dẫn: ${title}` : 'Xem hướng dẫn cài đặt'}
        title={title ? `Hướng dẫn: ${title}` : 'Xem gợi ý'}
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--accent-text)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-border)]"
      >
        <HelpCircle size={13} strokeWidth={1.75} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={title ?? 'Gợi ý cài đặt'}
          onClick={(e) => e.stopPropagation()}
          className={`absolute top-full z-50 mt-1.5 w-[min(300px,82vw)] space-y-2 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-3 text-left text-[12px] font-normal leading-[1.45] text-[var(--text-secondary)] shadow-lg ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <span className="font-semibold text-[var(--text-primary)]">
              {title ?? 'Gợi ý cấu hình'}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Đóng hướng dẫn"
              className="shrink-0 rounded-[4px] p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X size={12} strokeWidth={1.75} />
            </button>
          </div>
          <p>{hint}</p>
          {steps && steps.length > 0 && (
            <ol className="space-y-1.5 border-t border-[var(--border-hairline)] pt-2">
              {steps.map((step, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="num-tabular mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--accent-subtle)] text-[10px] font-semibold text-[var(--accent-text)]">
                    {idx + 1}
                  </span>
                  <span className="text-[var(--text-primary)]">{step}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </span>
  );
}
