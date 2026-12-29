import { useCallback, useEffect, useRef, useState } from 'react';

interface UseBackExitGuardOptions {
  hasOpenOverlay: boolean;
  onCloseOverlay: () => void;
}

const GUARD_STATE = { __rrGuard: true } as const;

function isMobileOrTabletDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const uaMobileOrTablet = /Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle/i.test(ua);
  const isIpadDesktopMode = /Macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
  const isStandalone =
    Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches) ||
    Boolean((navigator as unknown as { standalone?: boolean }).standalone);
  const isCoarsePointer = Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
  return uaMobileOrTablet || isIpadDesktopMode || (isStandalone && isCoarsePointer);
}

export function useBackExitGuard({ hasOpenOverlay, onCloseOverlay }: UseBackExitGuardOptions) {
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const bypassingRef = useRef(false);
  const hasOverlayRef = useRef(hasOpenOverlay);
  const closeOverlayRef = useRef(onCloseOverlay);

  useEffect(() => {
    hasOverlayRef.current = hasOpenOverlay;
  }, [hasOpenOverlay]);

  useEffect(() => {
    closeOverlayRef.current = onCloseOverlay;
  }, [onCloseOverlay]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.history) return;
    if (!isMobileOrTabletDevice()) return;

    if (!window.history.state?.__rrGuard) {
      window.history.pushState(GUARD_STATE, '', window.location.href);
    }

    const handlePopState = () => {
      if (bypassingRef.current) return;
      // Landing back ON __rrGuard means a child drawer just closed via history.back(),
      // not an attempt to exit the app.
      if (window.history.state?.__rrGuard) {
        return;
      }
      if (hasOverlayRef.current) {
        closeOverlayRef.current();
        window.history.pushState(GUARD_STATE, '', window.location.href);
        return;
      }
      setShowExitConfirm(true);
      window.history.pushState(GUARD_STATE, '', window.location.href);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const cancelExit = useCallback(() => {
    setShowExitConfirm(false);
  }, []);

  const confirmExit = useCallback(() => {
    setShowExitConfirm(false);
    bypassingRef.current = true;
    if (typeof window !== 'undefined' && window.history) {
      window.history.go(-2);
    }
  }, []);

  return { showExitConfirm, cancelExit, confirmExit };
}
