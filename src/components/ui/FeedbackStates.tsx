import React from 'react';
import { AlertTriangle, RefreshCw, Gauge } from 'lucide-react';
import { Button } from './Button';
import { useTheme } from '../../context/ThemeContext';
import { ChristmasTreeIcon } from '../ChristmasDecorations';

/* ============================================================================
   BASE SKELETON PRIMITIVES
   ============================================================================ */

export const Skeleton: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div className={`wl-skeleton ${className}`} aria-hidden="true" />
);

export const SkeletonCircle: React.FC<{ size?: number; className?: string }> = ({
  size = 40,
  className = ''
}) => (
  <div
    className={`wl-skeleton rounded-full shrink-0 ${className}`}
    style={{ width: size, height: size }}
    aria-hidden="true"
  />
);

/* ============================================================================
   SCREEN-SPECIFIC SKELETON LOADERS
   ============================================================================ */

export const FeedSkeletonList: React.FC<{ count?: number }> = ({ count = 3 }) => (
  <div className="space-y-4 w-full" role="status" aria-busy="true" aria-label="Loading feed">
    {Array.from({ length: count }).map((_, i) => (
      <div
        key={`wl-feed-skel-${i}`}
        className="rounded-[var(--radius-xl)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 sm:p-5 space-y-4"
      >
        <div className="flex items-center gap-3">
          <SkeletonCircle size={40} />
          <div className="space-y-2 flex-1 min-w-0">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3 w-24" />
          </div>
        </div>
        <div className="space-y-2">
          <Skeleton className="h-3.5 w-11/12" />
          <Skeleton className="h-3.5 w-3/4" />
        </div>
        {i % 2 === 0 && <Skeleton className="h-56 sm:h-72 w-full rounded-[var(--radius-lg)]" />}
        <div className="flex items-center justify-between pt-2 border-t border-[var(--border-hairline)]">
          <div className="flex items-center gap-2">
            <Skeleton className="h-8 w-20 rounded-full" />
            <Skeleton className="h-8 w-16 rounded-full" />
            <Skeleton className="h-8 w-14 rounded-full" />
          </div>
          <Skeleton className="h-8 w-16 rounded-full" />
        </div>
      </div>
    ))}
  </div>
);

export const ExploreReelsSkeleton: React.FC = () => (
  <div
    className="w-full min-h-[75dvh] p-4 space-y-4"
    role="status"
    aria-busy="true"
    aria-label="Loading explore videos"
  >
    <div className="flex items-center gap-2 overflow-hidden">
      {Array.from({ length: 5 }).map((_, i) => (
        <Skeleton key={i} className="h-9 w-20 rounded-full shrink-0" />
      ))}
    </div>
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
      {Array.from({ length: 8 }).map((_, i) => (
        <Skeleton key={i} className="aspect-[9/14] w-full rounded-[var(--radius-xl)]" />
      ))}
    </div>
  </div>
);

export const ChatInboxSkeletonList: React.FC<{ count?: number }> = ({ count = 6 }) => (
  <div className="space-y-2 p-3" role="status" aria-busy="true" aria-label="Loading conversations">
    {Array.from({ length: count }).map((_, i) => (
      <div
        key={`wl-chat-skel-${i}`}
        className="flex items-center gap-3 p-3 rounded-[var(--radius-lg)] bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
      >
        <SkeletonCircle size={48} />
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-12" />
          </div>
          <Skeleton className="h-3 w-4/5" />
        </div>
      </div>
    ))}
  </div>
);

export const CommentsSkeletonList: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <div className="space-y-3 py-2" role="status" aria-busy="true" aria-label="Loading comments">
    {Array.from({ length: count }).map((_, i) => (
      <div key={`wl-cmt-skel-${i}`} className="flex items-start gap-2.5">
        <SkeletonCircle size={32} />
        <div className="flex-1 space-y-1.5 rounded-[var(--radius-md)] bg-[var(--bg-subtle)] p-3">
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="h-3 w-11/12" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      </div>
    ))}
  </div>
);

export const ProfileSkeleton: React.FC = () => (
  <div
    className="w-full max-w-4xl mx-auto p-4 space-y-4"
    role="status"
    aria-busy="true"
    aria-label="Loading profile"
  >
    <div className="rounded-[var(--radius-2xl)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] overflow-hidden">
      <Skeleton className="h-36 sm:h-48 w-full rounded-none" />
      <div className="p-5 space-y-4">
        <div className="flex items-end justify-between -mt-14">
          <SkeletonCircle size={84} className="ring-4 ring-[var(--bg-surface)]" />
          <div className="flex gap-2">
            <Skeleton className="h-10 w-24 rounded-full" />
            <Skeleton className="h-10 w-24 rounded-full" />
          </div>
        </div>
        <div className="space-y-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-3.5 w-3/4" />
        </div>
      </div>
    </div>
    <FeedSkeletonList count={2} />
  </div>
);

export const ChallengesSkeleton: React.FC = () => (
  <div
    className="w-full max-w-5xl mx-auto p-4 space-y-4"
    role="status"
    aria-busy="true"
    aria-label="Loading challenges"
  >
    <Skeleton className="h-52 w-full rounded-[var(--radius-2xl)]" />
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={`wl-ch-skel-${i}`}
          className="rounded-[var(--radius-xl)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 space-y-3"
        >
          <Skeleton className="h-36 w-full rounded-[var(--radius-lg)]" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
          <Skeleton className="h-10 w-full rounded-[var(--radius-md)]" />
        </div>
      ))}
    </div>
  </div>
);

export const NotificationsSkeletonList: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <div
    className="space-y-2 p-2"
    role="status"
    aria-busy="true"
    aria-label="Loading notifications"
  >
    {Array.from({ length: count }).map((_, i) => (
      <div
        key={`wl-notif-skel-${i}`}
        className="flex items-start gap-2.5 p-2.5 rounded-[var(--radius-md)] bg-[var(--bg-subtle)]/60"
      >
        <SkeletonCircle size={36} />
        <div className="flex-1 space-y-1.5">
          <Skeleton className="h-3.5 w-11/12" />
          <Skeleton className="h-3 w-20" />
        </div>
      </div>
    ))}
  </div>
);

export const AdminPanelSkeleton: React.FC = () => (
  <div
    className="w-full max-w-6xl mx-auto p-4 space-y-4"
    role="status"
    aria-busy="true"
    aria-label="Loading admin panel"
  >
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {Array.from({ length: 4 }).map((_, i) => (
        <div
          key={`wl-adm-stat-${i}`}
          className="rounded-[var(--radius-xl)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 space-y-2"
        >
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-7 w-16" />
        </div>
      ))}
    </div>
    <div className="rounded-[var(--radius-xl)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 space-y-3">
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={`wl-adm-row-${i}`} className="flex items-center justify-between gap-3 py-2">
          <div className="flex items-center gap-3 flex-1">
            <SkeletonCircle size={36} />
            <div className="space-y-1.5 flex-1">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3 w-24" />
            </div>
          </div>
          <Skeleton className="h-9 w-20 rounded-[var(--radius-md)]" />
        </div>
      ))}
    </div>
  </div>
);

/* ============================================================================
   FRIENDLY EMPTY STATE (Icon + 1 line + Clear Action Button)
   ============================================================================ */

export interface EmptyStateProps {
  icon: React.ReactNode;
  title?: string;
  message?: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  compact?: boolean;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  message,
  description,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
  compact = false,
  className = ''
}) => {
  const { isChristmasTheme } = useTheme();
  const resolvedMessage = message || description || '';
  return (
  <div
    className={`w-full rounded-[var(--radius-xl)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] flex flex-col items-center justify-center text-center ${
      compact ? 'px-4 py-7 gap-2.5' : 'px-6 py-10 gap-3'
    } ${className}`}
  >
    <div
      className="w-12 h-12 rounded-[var(--radius-lg)] bg-[var(--bg-subtle)] text-[var(--accent-primary,#2563EB)] flex items-center justify-center"
      aria-hidden="true"
    >
      {isChristmasTheme ? <ChristmasTreeIcon size={28} /> : icon}
    </div>
    {title && (
      <h3 className="text-base font-extrabold text-[var(--text-primary)] tracking-tight">
        {title}
      </h3>
    )}
    {resolvedMessage && (
      <p className="text-sm text-[var(--text-secondary)] max-w-sm leading-relaxed">{resolvedMessage}</p>
    )}
    {isChristmasTheme && title !== 'Merry Christmas from Kelyx' && (
      <p className="text-xs font-bold text-[#B3122A] dark:text-[#F5C542]">
        Merry Christmas from Kelyx
      </p>
    )}
    {(actionLabel || secondaryActionLabel) && (
      <div className="flex items-center justify-center gap-2.5 flex-wrap pt-1">
        {actionLabel && onAction && (
          <Button variant="primary" size="md" onClick={onAction}>
            {actionLabel}
          </Button>
        )}
        {secondaryActionLabel && onSecondaryAction && (
          <Button variant="secondary" size="md" onClick={onSecondaryAction}>
            {secondaryActionLabel}
          </Button>
        )}
      </div>
    )}
  </div>
  );
};

/* ============================================================================
   ERROR STATE WITH RETRY (Includes Firestore Quota Exceeded handling)
   ============================================================================ */

export interface ErrorStateProps {
  title?: string;
  message?: string;
  description?: string;
  isQuotaExceeded?: boolean;
  onRetry?: () => void;
  retryLabel?: string;
  compact?: boolean;
  className?: string;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title,
  message,
  description,
  isQuotaExceeded = false,
  onRetry,
  retryLabel = 'Try again',
  compact = false,
  className = ''
}) => {
  const resolvedTitle =
    title || (isQuotaExceeded ? 'Daily service limit reached' : 'Something went wrong');
  const resolvedMessage =
    message ||
    description ||
    (isQuotaExceeded
      ? 'Kelyx is busy right now due to Firestore quota limits. Cached content stays available—please try again shortly.'
      : 'We could not load this content right now. Check your connection and try again.');

  return (
    <div
      role="alert"
      className={`w-full rounded-[var(--radius-xl)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] flex flex-col items-center justify-center text-center ${
        compact ? 'px-4 py-6 gap-2.5' : 'px-6 py-9 gap-3'
      } ${className}`}
    >
      <div
        className={`w-12 h-12 rounded-[var(--radius-lg)] flex items-center justify-center ${
          isQuotaExceeded
            ? 'bg-[var(--status-warning-bg)] text-[var(--status-warning)]'
            : 'bg-[var(--status-danger-bg)] text-[var(--status-danger)]'
        }`}
        aria-hidden="true"
      >
        {isQuotaExceeded ? <Gauge size={22} /> : <AlertTriangle size={22} />}
      </div>
      <h3 className="text-base font-extrabold text-[var(--text-primary)]">{resolvedTitle}</h3>
      <p className="text-sm text-[var(--text-secondary)] max-w-md leading-relaxed">
        {resolvedMessage}
      </p>
      {onRetry && (
        <Button
          variant="primary"
          size="md"
          onClick={onRetry}
          leftIcon={<RefreshCw size={15} />}
          className="mt-1"
        >
          {retryLabel}
        </Button>
      )}
    </div>
  );
};
