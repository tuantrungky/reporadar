import { useEffect, useState } from 'react';

export const COMPACT_MODE_STORAGE_KEY = 'radar-compact-mode';
const COMPACT_CHANGE_EVENT = 'radar:compact-mode-change';

export function readCompactMode(): boolean {
  try {
    return window.localStorage.getItem(COMPACT_MODE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeCompactMode(enabled: boolean): void {
  try {
    if (enabled) {
      window.localStorage.setItem(COMPACT_MODE_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(COMPACT_MODE_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<boolean>(COMPACT_CHANGE_EVENT, { detail: enabled }));
  }
}

export function useCompactMode(): [boolean, (enabled: boolean) => void] {
  const [compact, setCompactState] = useState<boolean>(() =>
    typeof window === 'undefined' ? false : readCompactMode(),
  );

  useEffect(() => {
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      if (typeof detail === 'boolean') setCompactState(detail);
      else setCompactState(readCompactMode());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === COMPACT_MODE_STORAGE_KEY) {
        setCompactState(e.newValue === '1');
      }
    };
    window.addEventListener(COMPACT_CHANGE_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(COMPACT_CHANGE_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setCompact = (enabled: boolean) => {
    setCompactState(enabled);
    writeCompactMode(enabled);
  };

  return [compact, setCompact];
}
