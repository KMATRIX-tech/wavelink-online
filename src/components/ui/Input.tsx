import React, { useId } from 'react';
import { Search, X } from 'lucide-react';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
  error?: string;
  leftIcon?: React.ReactNode;
  rightElement?: React.ReactNode;
  containerClassName?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      label,
      helperText,
      error,
      leftIcon,
      rightElement,
      containerClassName = '',
      className = '',
      id,
      ...rest
    },
    ref
  ) => {
    const autoId = useId();
    const inputId = id || autoId;
    const hintId = `${inputId}-hint`;
    const hasHint = Boolean(error || helperText);

    return (
      <div className={`w-full space-y-1.5 ${containerClassName}`}>
        {label && (
          <label
            htmlFor={inputId}
            className="block text-xs font-bold text-[var(--text-secondary)]"
          >
            {label}
          </label>
        )}
        <div className="relative flex items-center">
          {leftIcon && (
            <span
              className="pointer-events-none absolute left-3.5 text-[var(--text-secondary)] inline-flex"
              aria-hidden="true"
            >
              {leftIcon}
            </span>
          )}
          <input
            ref={ref}
            id={inputId}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={hasHint ? hintId : undefined}
            className={`w-full min-h-[44px] text-base sm:text-sm rounded-[var(--radius-md)] bg-[var(--bg-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 border transition-colors ${
              error ? 'border-rose-500' : 'border-[var(--border-hairline)] focus:border-[var(--accent-primary,#2563EB)]'
            } ${leftIcon ? 'pl-10' : 'pl-3.5'} ${rightElement ? 'pr-11' : 'pr-3.5'} py-2.5 ${className}`}
            {...rest}
          />
          {rightElement && (
            <div className="absolute right-2 inline-flex items-center">{rightElement}</div>
          )}
        </div>
        {hasHint && (
          <p
            id={hintId}
            className={`text-xs font-medium ${
              error ? 'text-[var(--status-danger)]' : 'text-[var(--text-secondary)]'
            }`}
          >
            {error || helperText}
          </p>
        )}
      </div>
    );
  }
);
Input.displayName = 'Input';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  helperText?: string;
  error?: string;
  containerClassName?: string;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, helperText, error, containerClassName = '', className = '', id, ...rest }, ref) => {
    const autoId = useId();
    const inputId = id || autoId;
    const hintId = `${inputId}-hint`;
    const hasHint = Boolean(error || helperText);

    return (
      <div className={`w-full space-y-1.5 ${containerClassName}`}>
        {label && (
          <label
            htmlFor={inputId}
            className="block text-xs font-bold text-[var(--text-secondary)]"
          >
            {label}
          </label>
        )}
        <textarea
          ref={ref}
          id={inputId}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={hasHint ? hintId : undefined}
          className={`w-full min-h-[96px] text-base sm:text-sm rounded-[var(--radius-md)] bg-[var(--bg-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/70 border px-3.5 py-2.5 transition-colors ${
            error ? 'border-rose-500' : 'border-[var(--border-hairline)] focus:border-[var(--accent-primary,#2563EB)]'
          } ${className}`}
          {...rest}
        />
        {hasHint && (
          <p
            id={hintId}
            className={`text-xs font-medium ${
              error ? 'text-[var(--status-danger)]' : 'text-[var(--text-secondary)]'
            }`}
          >
            {error || helperText}
          </p>
        )}
      </div>
    );
  }
);
Textarea.displayName = 'Textarea';

export interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}

export const SearchInput: React.FC<SearchInputProps> = ({
  value,
  onChange,
  placeholder = 'Search...',
  ariaLabel = 'Search',
  className = ''
}) => {
  return (
    <Input
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={ariaLabel}
      leftIcon={<Search size={16} />}
      className={className}
      rightElement={
        value ? (
          <button
            type="button"
            onClick={() => onChange('')}
            aria-label="Clear search"
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer"
          >
            <X size={15} />
          </button>
        ) : undefined
      }
    />
  );
};
