import { useCallback, useRef, useState } from 'react';
import type { TouchEvent as ReactTouchEvent } from 'react';

export interface SwipeToDismissOptions {
  onDismiss: () => void;
  thresholdPx?: number;
}

export function useSwipeToDismiss({
  onDismiss,
  thresholdPx = 90,
}: SwipeToDismissOptions) {
  const startYRef = useRef<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const offsetRef = useRef(0);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const onTouchStart = useCallback((e: ReactTouchEvent<HTMLElement>) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    if (!t) return;
    startYRef.current = t.clientY;
    startXRef.current = t.clientX;
    offsetRef.current = 0;
  }, []);

  const onTouchMove = useCallback((e: ReactTouchEvent<HTMLElement>) => {
    if (startYRef.current === null || startXRef.current === null || e.touches.length !== 1) {
      return;
    }
    const t = e.touches[0];
    if (!t) return;
    const dy = t.clientY - startYRef.current;
    const dx = Math.abs(t.clientX - startXRef.current);
    if (dy <= 0 || dx > dy * 1.2) {
      if (offsetRef.current > 0) {
        offsetRef.current = 0;
        setDragOffsetY(0);
      }
      return;
    }
    offsetRef.current = dy;
    setIsDragging(true);
    setDragOffsetY(dy);
  }, []);

  const finish = useCallback(() => {
    const distance = offsetRef.current;
    startYRef.current = null;
    startXRef.current = null;
    offsetRef.current = 0;
    setIsDragging(false);
    if (distance >= thresholdPx) {
      setDragOffsetY(0);
      onDismiss();
    } else {
      setDragOffsetY(0);
    }
  }, [onDismiss, thresholdPx]);

  const panelStyleY =
    dragOffsetY > 0 || isDragging
      ? {
          transform: `translate3d(0, ${dragOffsetY}px, 0)`,
          transition: isDragging ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
        }
      : undefined;

  return {
    dragOffsetY,
    isDragging,
    panelStyleY,
    handleProps: {
      onTouchStart,
      onTouchMove,
      onTouchEnd: finish,
      onTouchCancel: finish,
    },
  };
}
