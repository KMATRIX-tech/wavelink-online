import React from 'react';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  padded?: 'none' | 'sm' | 'md' | 'lg';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  elevated?: boolean;
  subtle?: boolean;
}

const PAD_CLASSES = {
  none: '',
  sm: 'p-3 sm:p-4',
  md: 'p-4 sm:p-5',
  lg: 'p-5 sm:p-6'
};

export const Card = React.forwardRef<HTMLDivElement, CardProps>(
  ({ padded, padding, elevated = false, subtle = false, className = '', children, ...rest }, ref) => {
    const padKey = padding ?? padded ?? 'md';
    return (
      <div
        ref={ref}
        className={`rounded-[var(--radius-xl)] border border-[var(--border-hairline)] text-[var(--text-primary)] ${
          subtle ? 'bg-[var(--bg-subtle)]' : 'bg-[var(--bg-surface)]'
        } ${elevated ? 'shadow-[var(--shadow-md)]' : 'shadow-[var(--shadow-xs)]'} ${
          PAD_CLASSES[padKey]
        } ${className}`}
        {...rest}
      >
        {children}
      </div>
    );
  }
);
Card.displayName = 'Card';

export type BadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';
export type BadgeVariant = BadgeTone | 'default' | 'accent';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  variant?: BadgeVariant;
}

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-hairline)]',
  primary: 'bg-[var(--status-info-bg)] text-[var(--status-info)] border-transparent',
  success: 'bg-[var(--status-success-bg)] text-[var(--status-success)] border-transparent',
  warning: 'bg-[var(--status-warning-bg)] text-[var(--status-warning)] border-transparent',
  danger: 'bg-[var(--status-danger-bg)] text-[var(--status-danger)] border-transparent'
};

export const Badge: React.FC<BadgeProps> = ({
  tone,
  variant,
  className = '',
  children,
  ...rest
}) => {
  const mappedVariant: BadgeTone | undefined =
    variant === 'default'
      ? 'neutral'
      : variant === 'accent'
      ? 'primary'
      : variant;
  const resolvedTone: BadgeTone = tone ?? mappedVariant ?? 'neutral';
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-full)] border text-[11px] font-extrabold leading-tight whitespace-nowrap ${BADGE_TONES[resolvedTone]} ${className}`}
      {...rest}
    >
      {children}
    </span>
  );
};

export interface ChipProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  selected?: boolean;
  icon?: React.ReactNode;
}

export const Chip: React.FC<ChipProps> = ({
  active = false,
  selected = false,
  icon,
  className = '',
  children,
  type = 'button',
  ...rest
}) => {
  const isActive = Boolean(active || selected);
  return (
    <button
      type={type}
      aria-pressed={isActive}
      className={`wl-pressable inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3.5 py-1.5 rounded-[var(--radius-full)] text-xs font-bold whitespace-nowrap cursor-pointer border transition-colors ${
        isActive
          ? 'bg-[var(--accent-primary,#2563EB)] text-[var(--accent-contrast-text,#FFFFFF)] border-transparent shadow-[var(--shadow-xs)]'
          : 'bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]'
      } ${className}`}
      {...rest}
    >
      {icon && <span className="inline-flex shrink-0" aria-hidden="true">{icon}</span>}
      <span>{children}</span>
    </button>
  );
};
