import { useEffect, useRef } from 'react';

const SCROLL_MEMORY_KEY = 'wavelink_scroll_memory_v1';
const memoryMap = new Map<string, number>();

// Hydrate from sessionStorage once
try {
  const raw = sessionStorage.getItem(SCROLL_MEMORY_KEY);
  if (raw) {
    const parsed = JSON.parse(raw) as Record<string, number>;
    Object.entries(parsed).forEach(([k, v]) => {
      if (typeof v === 'number' && Number.isFinite(v)) {
        memoryMap.set(k, v);
      }
    });
  }
} catch {
  // Ignore sessionStorage errors
}

function persistScrollMemory() {
  try {
    const obj: Record<string, number> = {};
    memoryMap.forEach((v, k) => {
      obj[k] = v;
    });
    sessionStorage.setItem(SCROLL_MEMORY_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Save scroll offset for a named view/container key.
 */
export function saveScrollPosition(key: string, explicitOffset?: number, container?: HTMLElement | null): void {
  if (!key) return;
  const offset =
    typeof explicitOffset === 'number'
      ? explicitOffset
      : container
        ? container.scrollTop
        : typeof window !== 'undefined'
          ? window.scrollY || document.documentElement.scrollTop || 0
          : 0;
  memoryMap.set(key, Math.max(0, Math.round(offset)));
  persistScrollMemory();
}

/**
 * Retrieve saved scroll offset for a named view/container key.
 */
export function getSavedScrollPosition(key: string): number | undefined {
  return memoryMap.get(key);
}

/**
 * Restore scroll offset for either window or a specific scrollable container.
 */
export function restoreScrollPosition(key: string, container?: HTMLElement | null): void {
  const saved = memoryMap.get(key);
  if (typeof saved !== 'number') return;
  const apply = () => {
    if (container) {
      container.scrollTop = saved;
    } else if (typeof window !== 'undefined') {
      window.scrollTo({ top: saved, behavior: 'instant' as ScrollBehavior });
    }
  };
  apply();
  if (typeof window !== 'undefined') {
    window.requestAnimationFrame(apply);
  }
}

/**
 * LIFO modal/sheet/overlay back-button stack.
 * When any modal, sheet, image viewer, or full-screen overlay is open,
 * Android hardware back / gesture back / browser back closes the topmost
 * overlay first instead of navigating away from the current screen.
 */
interface BackLayerEntry {
  id: string;
  close: () => void;
}

const activeBackLayers: BackLayerEntry[] = [];
let isHandlingPopState = false;
let pendingCleanupPopCount = 0;
let listenerAttached = false;

function ensureGlobalPopStateListener() {
  if (listenerAttached || typeof window === 'undefined') return;
  listenerAttached = true;

  window.addEventListener(
    'popstate',
    (event) => {
      if (pendingCleanupPopCount > 0) {
        pendingCleanupPopCount -= 1;
        event.stopImmediatePropagation();
        return;
      }
      if (activeBackLayers.length > 0) {
        event.stopImmediatePropagation();
        const topLayer = activeBackLayers.pop();
        if (topLayer) {
          isHandlingPopState = true;
          try {
            topLayer.close();
          } finally {
            window.setTimeout(() => {
              isHandlingPopState = false;
            }, 0);
          }
        }
      }
    },
    true // capture phase so overlays intercept before route/tab popstate handlers
  );
}

export function hasActiveBackLayer(): boolean {
  return activeBackLayers.length > 0 || pendingCleanupPopCount > 0;
}

export function useBackCloseLayer(layerId: string, isOpen: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    ensureGlobalPopStateListener();

    const uniqueId = `${layerId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const entry: BackLayerEntry = {
      id: uniqueId,
      close: () => onCloseRef.current(),
    };

    activeBackLayers.push(entry);
    try {
      const currentState = window.history.state && typeof window.history.state === 'object' ? window.history.state : {};
      window.history.pushState({ ...currentState, __wlOverlayId: uniqueId }, '');
    } catch {
      // Ignore history error in restricted environments
    }

    return () => {
      const idx = activeBackLayers.findIndex((item) => item.id === uniqueId);
      if (idx !== -1) {
        activeBackLayers.splice(idx, 1);
        // If closed programmatically via UI close button (not via browser Back),
        // clean up the pushed history state without popping any underlying layer.
        if (!isHandlingPopState && window.history.state?.__wlOverlayId === uniqueId) {
          pendingCleanupPopCount += 1;
          window.setTimeout(() => {
            if (pendingCleanupPopCount > 0) {
              pendingCleanupPopCount = Math.max(0, pendingCleanupPopCount - 1);
            }
          }, 250);
          try {
            window.history.back();
          } catch {
            pendingCleanupPopCount = Math.max(0, pendingCleanupPopCount - 1);
          }
        }
      }
    };
  }, [isOpen, layerId]);
}
