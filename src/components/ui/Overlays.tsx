import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { useBottomSheetLock } from '../../utils/sheetLock';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function useDialogAccessibility(
  isOpen: boolean,
  onClose: () => void,
  containerRef: React.RefObject<HTMLDivElement | null>,
  dismissible: boolean
) {
  useEffect(() => {
    if (!isOpen) return;
    const prevFocused = document.activeElement as HTMLElement | null;
    const container = containerRef.current;

    const focusTimer = window.setTimeout(() => {
      if (!container) return;
      const focusables = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        container.focus();
      }
    }, 10);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissible) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === 'Tab' && container) {
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !container.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !container.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      if (prevFocused && typeof prevFocused.focus === 'function') {
        try {
          prevFocused.focus();
        } catch {
          // ignore
        }
      }
    };
  }, [isOpen, onClose, containerRef, dismissible]);
}

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  description?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  maxWidthClass?: string;
  dismissible?: boolean;
  showCloseButton?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

const MODAL_SIZE_CLASS: Record<'sm' | 'md' | 'lg' | 'xl', string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
};

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  description,
  size = 'md',
  maxWidthClass,
  dismissible = true,
  showCloseButton = true,
  children,
  footer
}) => {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogAccessibility(isOpen, onClose, dialogRef, dismissible);

  if (!isOpen) return null;

  const resolvedSubtitle = subtitle || description;
  const resolvedWidthClass = maxWidthClass || MODAL_SIZE_CLASS[size];

  return (
    <div
      className="fixed inset-0 z-[var(--z-modal,85)] flex items-center justify-center p-4 bg-slate-950/65"
      onClick={(e) => {
        if (dismissible && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className={`wl-modal-enter w-full ${resolvedWidthClass} max-h-[90dvh] flex flex-col rounded-[var(--radius-2xl)] bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)] shadow-[var(--shadow-xl)] overflow-hidden`}
      >
        {(title || showCloseButton) && (
          <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 border-b border-[var(--border-hairline)] shrink-0">
            <div className="min-w-0">
              {title && (
                <h2 id={titleId} className="text-lg font-extrabold tracking-tight leading-snug">
                  {title}
                </h2>
              )}
              {resolvedSubtitle && (
                <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                  {resolvedSubtitle}
                </p>
              )}
            </div>
            {showCloseButton && dismissible && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dialog"
                className="wl-pressable wl-tap-target w-11 h-11 sm:w-9 sm:h-9 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X size={18} />
              </button>
            )}
          </div>
        )}
        <div className="p-5 overflow-y-auto overscroll-contain flex-1 min-h-0">{children}</div>
        {footer && (
          <div className="px-5 py-4 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

export interface BottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  dismissible?: boolean;
  maxHeightClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const BottomSheet: React.FC<BottomSheetProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  dismissible = true,
  maxHeightClass = 'max-h-[86dvh]',
  children,
  footer
}) => {
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement | null>(null);
  useBottomSheetLock(isOpen);
  useDialogAccessibility(isOpen, onClose, sheetRef, dismissible);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[var(--z-sheet,70)] flex items-end sm:items-center justify-center bg-slate-950/60"
      onClick={(e) => {
        if (dismissible && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className={`wl-sheet-enter w-full sm:max-w-lg ${maxHeightClass} flex flex-col rounded-t-[var(--radius-2xl)] sm:rounded-[var(--radius-2xl)] bg-[var(--bg-surface)] text-[var(--text-primary)] border-t sm:border border-[var(--border-hairline)] shadow-[var(--shadow-xl)] overflow-hidden`}
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        {/* Drag affordance bar on mobile */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0" aria-hidden="true">
          <div className="w-10 h-1 rounded-full bg-[var(--border-hairline)]" />
        </div>

        {(title || dismissible) && (
          <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-[var(--border-hairline)] shrink-0">
            <div className="min-w-0">
              {title && (
                <h2 id={titleId} className="text-base font-extrabold tracking-tight truncate">
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">{subtitle}</p>
              )}
            </div>
            {dismissible && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close sheet"
                className="wl-pressable wl-tap-target w-11 h-11 sm:w-9 sm:h-9 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X size={18} />
              </button>
            )}
          </div>
        )}

        <div className="p-4 sm:p-5 overflow-y-auto overscroll-contain flex-1 min-h-0">
          {children}
        </div>

        {footer && (
          <div className="px-4 sm:px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
