import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * Lightweight FLIP animation hook animating only `transform` + `opacity`
 * when Bento grid items reorder or filter, respecting `prefers-reduced-motion`.
 */
export function useFlipAnimation(orderSignature: string) {
  const nodesRef = useRef<Map<string, HTMLElement>>(new Map());
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());

  const registerRef = useCallback(
    (key: string) => (el: HTMLElement | null) => {
      if (el) {
        nodesRef.current.set(key, el);
      } else {
        nodesRef.current.delete(key);
      }
    },
    [],
  );

  useLayoutEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const nextRects = new Map<string, DOMRect>();
    for (const [key, el] of nodesRef.current.entries()) {
      nextRects.set(key, el.getBoundingClientRect());
    }

    if (!reduced && prevRectsRef.current.size > 0) {
      for (const [key, nextRect] of nextRects.entries()) {
        const el = nodesRef.current.get(key);
        const prevRect = prevRectsRef.current.get(key);
        if (!el || !prevRect) continue;

        const dx = prevRect.left - nextRect.left;
        const dy = prevRect.top - nextRect.top;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;

        el.style.transition = 'none';
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;

        requestAnimationFrame(() => {
          el.style.transitionProperty = 'transform, opacity';
          el.style.transitionDuration = '240ms';
          el.style.transitionTimingFunction = 'cubic-bezier(0.22, 1, 0.36, 1)';
          el.style.transform = 'translate3d(0, 0, 0)';
        });
      }
    }

    prevRectsRef.current = nextRects;
  }, [orderSignature]);

  return { registerRef };
}
