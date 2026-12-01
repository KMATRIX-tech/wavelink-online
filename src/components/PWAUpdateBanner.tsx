import React, { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

export const PWAUpdateBanner: React.FC = () => {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const onUpdateAvailable = (e: Event) => {
      const worker = (e as CustomEvent<ServiceWorker>).detail;
      if (worker) {
        setWaitingWorker(worker);
        setDismissed(false);
      }
    };
    window.addEventListener('wavelink:sw-update-available', onUpdateAvailable);
    return () => {
      window.removeEventListener('wavelink:sw-update-available', onUpdateAvailable);
    };
  }, []);

  if (!waitingWorker || dismissed) return null;

  const handleRefresh = () => {
    try {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      window.location.reload();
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
          New WaveLink update ready
        </p>
        <p className="text-[11px] text-[var(--text-secondary)]">
          Refresh to get the latest fixes and improvements.
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={handleRefresh}
          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer wl-pressable"
        >
          <RefreshCw size={13} />
          <span>Refresh</span>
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
