import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { performCacheBustedReload } from '../utils/lazyWithRetry';

export const PWAUpdateBanner: React.FC = () => {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const didReloadRef = useRef(false);

  useEffect(() => {
    const onUpdateAvailable = (e: Event) => {
      const worker = (e as CustomEvent<ServiceWorker>).detail;
      if (worker) {
        setWaitingWorker(worker);
        setDismissed(false);
        setIsUpdating(false);
      }
    };

    const onControllerChange = () => {
      // Only auto-reload on controllerchange if user requested refresh OR we had an update pending
      if (didReloadRef.current) return;
      if (isUpdating) {
        didReloadRef.current = true;
        performCacheBustedReload();
      }
    };

    window.addEventListener('wavelink:sw-update-available', onUpdateAvailable);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    }

    return () => {
      window.removeEventListener('wavelink:sw-update-available', onUpdateAvailable);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      }
    };
  }, [isUpdating]);

  if (!waitingWorker || dismissed) return null;

  const handleRefresh = () => {
    if (isUpdating) return;
    setIsUpdating(true);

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
      className="fixed bottom-20 lg:bottom-5 left-1/2 -translate-x-1/2 z-[65] w-[calc(100%-24px)] max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--accent-primary)]/40 shadow-2xl px-4 py-3 flex items-center justify-between gap-3 wl-sheet-enter"
    >
      <div className="min-w-0">
        <p className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)]">
          New version available
        </p>
        <p className="text-[11px] text-[var(--text-secondary)]">
          Tap Refresh to load the latest WaveLink update.
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          disabled={isUpdating}
          onClick={handleRefresh}
          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-75 wl-pressable"
        >
          <RefreshCw size={13} className={isUpdating ? 'animate-spin' : ''} />
          <span>{isUpdating ? 'Refreshing...' : 'Refresh'}</span>
        </button>
        <button
          type="button"
          aria-label="Dismiss update notice"
          onClick={() => setDismissed(true)}
          className="min-w-[36px] min-h-[36px] rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] flex items-center justify-center cursor-pointer"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
};
