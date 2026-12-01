import React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'subtle' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  fullWidth?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--accent-primary,#2563EB)] text-[var(--accent-contrast-text,#FFFFFF)] hover:opacity-95 shadow-[var(--shadow-sm)] border border-transparent',
  secondary:
    'bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)] shadow-[var(--shadow-xs)]',
  subtle:
    'bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-hairline)] hover:opacity-90',
  ghost:
    'bg-transparent text-[var(--text-primary)] border border-transparent hover:bg-[var(--bg-subtle)]',
  danger:
    'bg-rose-600 text-white hover:bg-rose-700 border border-transparent shadow-[var(--shadow-xs)]'
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-[40px] sm:min-h-[36px] px-3.5 py-2 text-xs rounded-[var(--radius-md)] gap-1.5',
  md: 'min-h-[44px] px-4 py-2.5 text-sm rounded-[var(--radius-md)] gap-2',
  lg: 'min-h-[48px] px-5 py-3 text-base rounded-[var(--radius-lg)] gap-2'
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      loading = false,
      leftIcon,
      rightIcon,
      fullWidth = false,
      disabled,
      className = '',
      type = 'button',
      children,
      ...rest
    },
    ref
  ) => {
    const isDisabled = Boolean(disabled || loading);
    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        className={`wl-pressable inline-flex items-center justify-center font-bold select-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          VARIANT_CLASSES[variant]
        } ${SIZE_CLASSES[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
        {...rest}
      >
        {loading ? (
          <Loader2 size={16} className="animate-spin shrink-0" aria-hidden="true" />
        ) : (
          leftIcon && <span className="inline-flex shrink-0" aria-hidden="true">{leftIcon}</span>
        )}
        <span className="truncate">{children}</span>
        {!loading && rightIcon && (
          <span className="inline-flex shrink-0" aria-hidden="true">{rightIcon}</span>
        )}
      </button>
    );
  }
);
Button.displayName = 'Button';

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  'aria-label': string;
  variant?: 'ghost' | 'subtle' | 'secondary' | 'primary' | 'danger';
  size?: 'sm' | 'md' | 'lg';
}

const ICON_SIZE_CLASSES = {
  sm: 'w-11 h-11 sm:w-9 sm:h-9 rounded-[var(--radius-md)]',
  md: 'w-11 h-11 rounded-[var(--radius-md)]',
  lg: 'w-12 h-12 rounded-[var(--radius-lg)]'
};

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      variant = 'ghost',
      size = 'md',
      className = '',
      type = 'button',
      children,
      ...rest
    },
    ref
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        className={`wl-pressable wl-tap-target inline-flex items-center justify-center shrink-0 cursor-pointer select-none disabled:opacity-50 disabled:cursor-not-allowed ${
          VARIANT_CLASSES[variant]
        } ${ICON_SIZE_CLASSES[size]} ${className}`}
        {...rest}
      >
        {children}
      </button>
    );
  }
);
IconButton.displayName = 'IconButton';
