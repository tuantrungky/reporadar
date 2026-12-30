import { useCallback, useEffect, useRef, useState } from 'react';
import type { TouchEvent as ReactTouchEvent } from 'react';

export interface DrawerBackTrapOptions {
  /** Stable unique identifier for the open drawer item (null when closed). */
  drawerKey: string | null;
  /** True when opened directly via deep link (/r/:owner/:repo or /tin/:id). */
  isDeepLink: boolean;
  /** Query parameter name representing this drawer in the URL (e.g. 'repo' or 'tin'). */
  urlParam: 'repo' | 'tin' | 'weekly';
  /** Raw query parameter value for this drawer item. */
  urlValue: string | null;
  /** Optional extra query parameter to set when pushing (e.g. view=news). */
  extraParams?: Record<string, string | null>;
  /** Called once the drawer should actually unmount/close. */
  onClose: () => void;
}

interface DrawerHistoryState {
  radarDrawerKey?: string;
  [key: string]: unknown;
}

function buildUrlWithParams(
  currentHref: string,
  updates: Record<string, string | null>,
): string {
  const url = new URL(currentHref);
  for (const [key, value] of Object.entries(updates)) {
    if (value === null || value === '') {
      url.searchParams.delete(key);
    } else {
      url.searchParams.set(key, value);
    }
  }
  const search = url.searchParams.toString();
  return `${url.pathname}${search ? `?${search}` : ''}${url.hash}`;
}

function isInsideHorizontalScroller(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  let el: Element | null = target;
  while (el) {
    const tag = el.tagName;
    if (tag === 'PRE' || tag === 'CODE' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
      return true;
    }
    if (el.classList.contains('table-scroll') || el.classList.contains('overflow-x-auto')) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

const SWIPE_CLOSE_THRESHOLD_PX = 84;
const SWIPE_EDGE_START_PX = 40;
const SWIPE_DIRECTION_LOCK_PX = 10;

export function useDrawerBackTrap({
  drawerKey,
  isDeepLink,
  urlParam,
  urlValue,
  extraParams,
  onClose,
}: DrawerBackTrapOptions) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const pushedRef = useRef(false);
  const closingRef = useRef(false);
  const dragOffsetRef = useRef(0);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const touchStartRef = useRef<{
    x: number;
    y: number;
    fromEdge: boolean;
    locked: 'horizontal' | 'vertical' | null;
  } | null>(null);

  // Body scroll lock preserving exact scroll position on iOS/Android
  useEffect(() => {
    if (!drawerKey) return;
    const savedScrollY = window.scrollY;
    const prevStyle = {
      position: document.body.style.position,
      top: document.body.style.top,
      left: document.body.style.left,
      right: document.body.style.right,
      width: document.body.style.width,
      overflowY: document.body.style.overflowY,
    };

    document.body.style.position = 'fixed';
    document.body.style.top = `-${savedScrollY}px`;
    document.body.style.left = '0';
    document.body.style.right = '0';
    document.body.style.width = '100%';
    document.body.style.overflowY = 'hidden';

    return () => {
      document.body.style.position = prevStyle.position;
      document.body.style.top = prevStyle.top;
      document.body.style.left = prevStyle.left;
      document.body.style.right = prevStyle.right;
      document.body.style.width = prevStyle.width;
      document.body.style.overflowY = prevStyle.overflowY;
      window.scrollTo(0, savedScrollY);
    };
  }, [drawerKey]);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setDragOffsetX(0);
    setIsDragging(false);

    if (pushedRef.current) {
      pushedRef.current = false;
      const state = window.history.state as DrawerHistoryState | null;
      if (state?.radarDrawerKey) {
        window.history.back();
        // Safety fallback: if a WebKit standalone PWA stalls history.back(), close anyway.
        window.setTimeout(() => {
          onCloseRef.current();
          closingRef.current = false;
        }, 260);
        return;
      }
    }

    try {
      const nextUrl = buildUrlWithParams(window.location.href, {
        [urlParam]: null,
      });
      const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl !== currentUrl) {
        window.history.replaceState(null, '', nextUrl);
      }
    } catch {
      // ignore
    }
    onCloseRef.current();
    closingRef.current = false;
  }, [urlParam]);

  // Single history entry owned exclusively by this drawer (with distinct URL for iOS PWA)
  useEffect(() => {
    if (!drawerKey || !urlValue) {
      pushedRef.current = false;
      closingRef.current = false;
      setDragOffsetX(0);
      setIsDragging(false);
      return;
    }

    closingRef.current = false;
    setDragOffsetX(0);
    setIsDragging(false);

    const existingState = window.history.state as DrawerHistoryState | null;
    if (!isDeepLink) {
      if (existingState?.radarDrawerKey === drawerKey) {
        // Guard against duplicate pushes (e.g. React StrictMode double mount in dev).
        pushedRef.current = true;
      } else {
        try {
          const nextUrl = buildUrlWithParams(window.location.href, {
            ...(extraParams ?? {}),
            [urlParam]: urlValue,
          });
          const nextState: DrawerHistoryState = {
            ...(existingState ?? {}),
            radarDrawerKey: drawerKey,
          };
          window.history.pushState(nextState, '', nextUrl);
          pushedRef.current = true;
        } catch {
          pushedRef.current = false;
        }
      }
    } else {
      pushedRef.current = false;
    }

    const onPopState = () => {
      // OS swipe-back or hardware back button pressed: close immediately on the FIRST swipe.
      pushedRef.current = false;
      closingRef.current = true;
      setDragOffsetX(0);
      setIsDragging(false);
      onCloseRef.current();
      closingRef.current = false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        requestClose();
      }
    };

    window.addEventListener('popstate', onPopState);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [drawerKey, extraParams, isDeepLink, requestClose, urlParam, urlValue]);

  const onTouchStart = useCallback((e: ReactTouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    if (isInsideHorizontalScroller(e.target)) {
      touchStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      fromEdge: touch.clientX <= SWIPE_EDGE_START_PX,
      locked: null,
    };
  }, []);

  const onTouchMove = useCallback((e: ReactTouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    if (!start || e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (!touch) return;

    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;

    if (!start.locked) {
      if (Math.abs(dx) < SWIPE_DIRECTION_LOCK_PX && Math.abs(dy) < SWIPE_DIRECTION_LOCK_PX) {
        return;
      }
      // Require stronger horizontal intent unless gesture begins from the left edge.
      const ratio = start.fromEdge ? 1.15 : 1.65;
      if (dx > 0 && dx > Math.abs(dy) * ratio) {
        start.locked = 'horizontal';
        setIsDragging(true);
      } else {
        start.locked = 'vertical';
        return;
      }
    }

    if (start.locked === 'horizontal') {
      const clamped = Math.max(0, dx);
      dragOffsetRef.current = clamped;
      setDragOffsetX(clamped);
    }
  }, []);

  const finishTouch = useCallback(() => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const distance = dragOffsetRef.current;
    dragOffsetRef.current = 0;

    if (!start || start.locked !== 'horizontal') {
      setDragOffsetX(0);
      setIsDragging(false);
      return;
    }
    setIsDragging(false);
    if (distance >= SWIPE_CLOSE_THRESHOLD_PX) {
      setDragOffsetX(window.innerWidth);
      window.setTimeout(() => requestClose(), 120);
    } else {
      setDragOffsetX(0);
    }
  }, [requestClose]);

  const panelStyle =
    dragOffsetX > 0 || isDragging
      ? {
          transform: `translate3d(${dragOffsetX}px, 0, 0)`,
          transition: isDragging ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
        }
      : {
          transform: 'translate3d(0, 0, 0)',
          transition: 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
        };

  return {
    requestClose,
    panelStyle,
    swipeHandlers: {
      onTouchStart,
      onTouchMove,
      onTouchEnd: finishTouch,
      onTouchCancel: finishTouch,
    },
  };
}
