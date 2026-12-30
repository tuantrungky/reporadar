import { useEffect, useState, type RefObject } from 'react';
import { ArrowUp } from 'lucide-react';

interface BackToTopButtonProps {
  /** Optional scroll container ref (e.g. inside a drawer). Defaults to window. */
  containerRef?: RefObject<HTMLElement | null>;
  label?: string;
}

const SHOW_AFTER_PX = 360;

export function BackToTopButton({
  containerRef,
  label = 'Lên đầu trang',
}: BackToTopButtonProps) {
  const [visible, setVisible] = useState(false);
  const [obscuredByCta, setObscuredByCta] = useState(false);

  useEffect(() => {
    const el = containerRef?.current ?? null;
    const readOffset = () => (el ? el.scrollTop : window.scrollY);
    const onScroll = () => setVisible(readOffset() > SHOW_AFTER_PX);

    onScroll();
    const target: Window | HTMLElement = el ?? window;
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => target.removeEventListener('scroll', onScroll);
  }, [containerRef]);

  useEffect(() => {
    if (containerRef || typeof IntersectionObserver === 'undefined') {
      setObscuredByCta(false);
      return;
    }
    let observer: IntersectionObserver | null = null;
    const attach = () => {
      const anchor = document.querySelector('[data-cta-anchor="shoutout-submit"]');
      if (!anchor) return false;
      observer = new IntersectionObserver(
        (entries) => {
          setObscuredByCta(entries.some((entry) => entry.isIntersecting));
        },
        { threshold: 0.05 },
      );
      observer.observe(anchor);
      return true;
    };
    if (!attach()) {
      const mo = new MutationObserver(() => {
        if (attach()) mo.disconnect();
      });
      mo.observe(document.body, { childList: true, subtree: true });
      return () => {
        mo.disconnect();
        observer?.disconnect();
      };
    }
    return () => observer?.disconnect();
  }, [containerRef]);

  if (!visible || obscuredByCta) return null;

  const scrollToTop = () => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = prefersReduced ? 'auto' : 'smooth';
    const el = containerRef?.current ?? null;
    if (el) {
      el.scrollTo({ top: 0, behavior });
    } else {
      window.scrollTo({ top: 0, behavior });
    }
  };

  return (
    <button
      type="button"
      onClick={scrollToTop}
      aria-label={label}
      title={label}
      className="radar-transition-surface fixed bottom-[calc(env(safe-area-inset-bottom,0px)+72px)] right-4 z-30 inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-lg hover:bg-[var(--bg-hover)] md:bottom-4"
    >
      <ArrowUp size={18} strokeWidth={1.75} />
    </button>
  );
}
