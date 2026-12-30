import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface HorizontalScrollStripProps {
  children: ReactNode;
  className?: string;
  innerClassName?: string;
  fadeBg?: string;
  as?: 'div' | 'nav';
  ariaLabel?: string;
  stepRatio?: number;
}

export function HorizontalScrollStrip({
  children,
  className = '',
  innerClassName = 'gap-1.5',
  fadeBg = 'var(--bg-surface)',
  as = 'div',
  ariaLabel,
  stepRatio = 0.65,
}: HorizontalScrollStripProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const updateEdges = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 2);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;

    updateEdges();
    const rafId = window.requestAnimationFrame(updateEdges);

    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 2) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;

      const canScrollDown = e.deltaY > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      const canScrollUp = e.deltaY < 0 && el.scrollLeft > 0;
      if (!canScrollDown && !canScrollUp) return;

      e.preventDefault();
      el.scrollBy({ left: e.deltaY, behavior: 'auto' });
    };

    el.addEventListener('scroll', updateEdges, { passive: true });
    window.addEventListener('resize', updateEdges);
    el.addEventListener('wheel', onWheel, { passive: false });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => updateEdges());
      resizeObserver.observe(el);
    }

    let mutationObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(() => updateEdges());
      mutationObserver.observe(el, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      el.removeEventListener('scroll', updateEdges);
      window.removeEventListener('resize', updateEdges);
      el.removeEventListener('wheel', onWheel);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [updateEdges]);

  const scrollByStep = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({
      left: dir * Math.max(120, Math.round(el.clientWidth * stepRatio)),
      behavior: 'smooth',
    });
  };

  const Tag = (as === 'nav' ? 'nav' : 'div') as 'div';
  const fadeAttr = canLeft && canRight ? 'both' : canLeft ? 'left' : canRight ? 'right' : 'none';

  return (
    <div className={`relative min-w-0 ${className}`}>
      <Tag
        ref={scrollerRef}
        aria-label={ariaLabel}
        data-fade={fadeAttr}
        className={`swipe-strip flex flex-nowrap items-center scroll-smooth ${innerClassName}`}
      >
        {children}
      </Tag>

      {canLeft && (
        <div
          className="strip-arrow pointer-events-none absolute inset-y-0 left-0 z-10 items-center pr-5"
          style={{ background: `linear-gradient(to right, ${fadeBg} 60%, transparent)` }}
        >
          <button
            type="button"
            aria-label="Cuộn sang trái"
            title="Cuộn sang trái"
            onClick={() => scrollByStep(-1)}
            className="pointer-events-auto radar-transition-surface inline-flex h-[26px] w-[26px] items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-sm hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
          >
            <ChevronLeft size={14} strokeWidth={1.75} />
          </button>
        </div>
      )}

      {canRight && (
        <div
          className="strip-arrow pointer-events-none absolute inset-y-0 right-0 z-10 items-center pl-5"
          style={{ background: `linear-gradient(to left, ${fadeBg} 60%, transparent)` }}
        >
          <button
            type="button"
            aria-label="Cuộn sang phải"
            title="Cuộn sang phải"
            onClick={() => scrollByStep(1)}
            className="pointer-events-auto radar-transition-surface inline-flex h-[26px] w-[26px] items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-sm hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
          >
            <ChevronRight size={14} strokeWidth={1.75} />
          </button>
        </div>
      )}
    </div>
  );
}