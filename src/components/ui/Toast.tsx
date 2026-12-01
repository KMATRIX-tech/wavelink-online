import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
  durationMs?: number;
}

const TOAST_EVENT = 'wavelink:ui-toast';

export function emitAppToast(
  message: string,
  tone: ToastTone = 'success',
  durationMs = 2800
): void {
  if (typeof window === 'undefined' || !message) return;
  window.dispatchEvent(
    new CustomEvent<ToastItem>(TOAST_EVENT, {
      detail: {
        id: `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        message,
        tone,
        durationMs
      }
    })
  );
}

export const Toast: React.FC<{
  item: ToastItem;
  onDismiss: (id: string) => void;
}> = ({ item, onDismiss }) => {
  const Icon =
    item.tone === 'error'
      ? AlertCircle
      : item.tone === 'info'
      ? Info
      : CheckCircle2;

  const toneAccent =
    item.tone === 'error'
      ? 'text-[var(--status-danger)]'
      : item.tone === 'info'
      ? 'text-[var(--status-info)]'
      : 'text-[var(--status-success)]';

  return (
    <div
      role="status"
      aria-live="polite"
      className="wl-item-enter pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-[var(--radius-lg)] bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)] shadow-[var(--shadow-lg)] max-w-sm w-full"
    >
      <Icon size={18} className={`shrink-0 ${toneAccent}`} aria-hidden="true" />
      <span className="text-sm font-semibold flex-1 min-w-0 leading-snug">{item.message}</span>
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        aria-label="Dismiss notification"
        className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] shrink-0 cursor-pointer"
      >
        <X size={15} />
      </button>
    </div>
  );
};

export const ToastHost: React.FC = () => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();

    const handleToast = (e: Event) => {
      const detail = (e as CustomEvent<ToastItem>).detail;
      if (!detail?.message) return;
      setToasts((prev) => [...prev.slice(-2), detail]);
      const timer = setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== detail.id));
        timers.delete(detail.id);
      }, detail.durationMs || 2800);
      timers.set(detail.id, timer);
    };

    window.addEventListener(TOAST_EVENT, handleToast as EventListener);
    return () => {
      window.removeEventListener(TOAST_EVENT, handleToast as EventListener);
      timers.forEach((timer) => clearTimeout(timer));
    };
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-label="Notifications"
      className="fixed top-4 right-4 left-4 sm:left-auto z-[var(--z-toast,95)] flex flex-col items-center sm:items-end gap-2 pointer-events-none"
      style={{ top: 'max(1rem, env(safe-area-inset-top, 0px))' }}
    >
      {toasts.map((item) => (
        <Toast
          key={item.id}
          item={item}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      ))}
    </div>
  );
};
