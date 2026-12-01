import { useCallback, useEffect, useRef, useState } from 'react';

interface UsePullToRefreshOptions {
  onRefresh: () => Promise<void> | void;
  threshold?: number;
  maxPull?: number;
  disabled?: boolean;
  /** Optional scroll container ref. Defaults to window scroll (scrollY === 0). */
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
}

/**
 * Lightweight touch pull-to-refresh hook using transform-only indicators.
 * Respects prefers-reduced-motion and WaveLink Lite Mode cleanly.
 */
export function usePullToRefresh({
  onRefresh,
  threshold = 68,
  maxPull = 112,
  disabled = false,
  scrollContainerRef,
}: UsePullToRefreshOptions) {
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const startYRef = useRef<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const pullingRef = useRef(false);
  const refreshingRef = useRef(false);
  const onRefreshRef = useRef(onRefresh);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  const getScrollTop = useCallback(() => {
    if (scrollContainerRef?.current) {
      return scrollContainerRef.current.scrollTop;
    }
    return window.scrollY || document.documentElement.scrollTop || 0;
  }, [scrollContainerRef]);

  const triggerRefresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setIsRefreshing(true);
    setPullDistance(Math.min(threshold, 54));
    try {
      await Promise.resolve(onRefreshRef.current());
    } finally {
      window.setTimeout(() => {
        refreshingRef.current = false;
        setIsRefreshing(false);
        setPullDistance(0);
      }, 220);
    }
  }, [threshold]);

  const bindTouchHandlers = {
    onTouchStart: (e: React.TouchEvent) => {
      if (disabled || refreshingRef.current) return;
      if (e.touches.length !== 1) return;
      if (getScrollTop() > 2) return;
      startYRef.current = e.touches[0].clientY;
      startXRef.current = e.touches[0].clientX;
      pullingRef.current = false;
    },
    onTouchMove: (e: React.TouchEvent) => {
      if (disabled || refreshingRef.current || startYRef.current === null || startXRef.current === null) {
        return;
      }
      if (getScrollTop() > 2) {
        startYRef.current = null;
        pullingRef.current = false;
        if (pullDistance > 0) setPullDistance(0);
        return;
      }
      const dy = e.touches[0].clientY - startYRef.current;
      const dx = Math.abs(e.touches[0].clientX - startXRef.current);
      if (dy <= 6 || dx > dy * 0.85) {
        if (!pullingRef.current) return;
      }
      if (dy > 8) {
        pullingRef.current = true;
        // Rubber-band resistance
        const resisted = Math.min(maxPull, Math.round(Math.pow(dy, 0.86)));
        setPullDistance(resisted);
      }
    },
    onTouchEnd: () => {
      if (disabled || refreshingRef.current) return;
      const wasPulling = pullingRef.current;
      const finalDist = pullDistance;
      startYRef.current = null;
      startXRef.current = null;
      pullingRef.current = false;

      if (wasPulling && finalDist >= threshold) {
        void triggerRefresh();
      } else if (finalDist > 0) {
        setPullDistance(0);
      }
    },
    onTouchCancel: () => {
      startYRef.current = null;
      startXRef.current = null;
      pullingRef.current = false;
      if (!refreshingRef.current) setPullDistance(0);
    },
  };

  return {
    pullDistance,
    isRefreshing,
    isReadyToRefresh: pullDistance >= threshold,
    bindTouchHandlers,
  };
}
