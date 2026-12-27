import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { performCacheBustedReload } from '../utils/lazyWithRetry';

export const PWAUpdateBanner: React.FC = () => {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const isUpdatingRef = useRef(false);
  const didReloadRef = useRef(false);

  useEffect(() => {
    let active = true;

    const applyWaitingWorker = (worker: ServiceWorker | null | undefined) => {
      if (!active || !worker) return;
      setWaitingWorker(worker);
      setDismissed(false);
      isUpdatingRef.current = false;
      setIsUpdating(false);
    };

    try {
      const preDetectedWorker = (window as any).__wavelinkWaitingSW as ServiceWorker | undefined;
      if (preDetectedWorker && preDetectedWorker.state !== 'redundant') {
        applyWaitingWorker(preDetectedWorker);
      }
    } catch {
      // ignore
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistration('/')
        .then((reg) => {
          if (!active || !reg) return;
          if (reg.waiting && navigator.serviceWorker.controller) {
            applyWaitingWorker(reg.waiting);
          } else if (reg.installing && navigator.serviceWorker.controller) {
            const installingWorker = reg.installing;
            installingWorker.addEventListener('statechange', () => {
              if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
                applyWaitingWorker(reg.waiting || installingWorker);
              }
            });
          }
        })
        .catch(() => {});
    }

    const onUpdateAvailable = (e: Event) => {
      const worker = (e as CustomEvent<ServiceWorker>).detail;
      applyWaitingWorker(worker);
    };

    const onControllerChange = () => {
      try {
        (window as any).__wavelinkWaitingSW = null;
      } catch {
        // ignore
      }
      // Only auto-reload on controllerchange if user requested refresh
      if (didReloadRef.current) return;
      if (isUpdatingRef.current) {
        didReloadRef.current = true;
        performCacheBustedReload();
      }
    };

    window.addEventListener('wavelink:sw-update-available', onUpdateAvailable);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    }

    return () => {
      active = false;
      window.removeEventListener('wavelink:sw-update-available', onUpdateAvailable);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      }
    };
  }, []);

  if (!waitingWorker || dismissed) return null;

  const handleRefresh = () => {
    if (isUpdatingRef.current) return;
    isUpdatingRef.current = true;
    setIsUpdating(true);

    try {
      (window as any).__wavelinkWaitingSW = null;
    } catch {
      // ignore
    }

    const finishReload = () => {
      if (didReloadRef.current) return;
      didReloadRef.current = true;
      performCacheBustedReload();
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', finishReload, { once: true });
    }

    try {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
      // Fallback reload if SW was already activating/activated without emitting controllerchange
      window.setTimeout(finishReload, 1500);
    } catch {
      finishReload();
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-2 left-1/2 -translate-x-1/2 z-[75] w-[calc(100%-24px)] max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--accent-primary)]/40 shadow-lg px-3.5 py-2.5 flex items-center justify-between gap-2.5 safe-area-top"
    >
      <p className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)] truncate">
        New update available
      </p>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="min-h-[34px] px-2.5 py-1 rounded-xl text-xs font-bold text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
        >
          Later
        </button>
        <button
          type="button"
          disabled={isUpdating}
          onClick={handleRefresh}
          className="min-h-[34px] px-3 py-1 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-75"
        >
          <RefreshCw size={12} className={isUpdating ? 'animate-spin' : ''} />
          <span>{isUpdating ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>
    </div>
  );
};
