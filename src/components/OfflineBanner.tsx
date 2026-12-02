import React, { useEffect, useRef, useState } from 'react';
import { WifiOff, CloudUpload } from 'lucide-react';
import { useVideoUploadQueue } from '../services/videoUploadQueue';
import { emitAppToast } from './ui';

export const OfflineBanner: React.FC = () => {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const wasOfflineRef = useRef(false);
  const { jobs: uploadJobs } = useVideoUploadQueue();
  const pendingUploads = uploadJobs.filter(
    (j) =>
      j.status === 'queued' ||
      j.status === 'preparing' ||
      j.status === 'uploading' ||
      j.status === 'saving' ||
      j.status === 'waiting_network'
  ).length;

  useEffect(() => {
    const handleOffline = () => {
      wasOfflineRef.current = true;
      setIsOnline(false);
    };
    const handleOnline = () => {
      setIsOnline(true);
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false;
        emitAppToast('Back online — syncing your changes', 'success');
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="sticky top-0 z-[55] w-full bg-amber-600/95 backdrop-blur-sm text-white px-4 py-1.5 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2.5 shadow-sm wl-item-enter"
    >
      <WifiOff size={14} className="shrink-0" />
      <span>You&rsquo;re offline &mdash; showing saved content</span>
      {pendingUploads > 0 && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/20 text-[11px]">
          <CloudUpload size={12} />
          {pendingUploads} queued
        </span>
      )}
    </div>
  );
};
