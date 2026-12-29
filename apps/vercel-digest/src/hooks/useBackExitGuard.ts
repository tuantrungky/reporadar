import { useCallback, useEffect, useRef, useState } from 'react';

interface UseBackExitGuardOptions {
  hasOpenOverlay: boolean;
  onCloseOverlay: () => void;
}

const GUARD_STATE = { __rrGuard: true } as const;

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
    if (!window.history.state?.__rrGuard) {
      window.history.pushState(GUARD_STATE, '', window.location.href);
    }

    const handlePopState = () => {
      if (bypassingRef.current) return;
      if (hasOverlayRef.current) {
        // Drawer-owned back press: let useDrawerBackTrap close the overlay and
        // land cleanly back on our __rrGuard entry without double-pushing.
        if (window.history.state?.__rrGuard) {
          return;
        }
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
