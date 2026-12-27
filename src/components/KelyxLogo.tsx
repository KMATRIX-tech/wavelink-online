import React from 'react';
import { useTheme } from '../context/ThemeContext';
import { SantaHatIcon } from './ChristmasDecorations';

export interface KelyxLogoProps {
  /** Size in pixels (width and height of the rounded-square mark). */
  size?: number;
  /** Shape of the accent background. Defaults to rounded square. */
  shape?: 'rounded' | 'circle';
  /** Show the Santa hat on top when the Christmas theme is active. */
  showSantaHat?: boolean;
  /** Optional wrapper class name. */
  className?: string;
  /** Optional custom background color override (defaults to #F97316 normal / #B3122A Christmas). */
  bgColor?: string;
}

/**
 * Flat solid Kelyx logo mark:
 * Bold rounded white "K" (one thick vertical bar + two meeting diagonal strokes)
 * with a tiny four-point spark at the top right, on an accent-colored background.
 * No gradients, no blur, no filters.
 */
export const KelyxLogo: React.FC<KelyxLogoProps> = ({
  size = 32,
  shape = 'rounded',
  showSantaHat = false,
  className = '',
  bgColor
}) => {
  const { isChristmasTheme } = useTheme();
  const resolvedBg = bgColor || (isChristmasTheme ? '#B3122A' : '#F97316');
  const rx = shape === 'circle' ? 50 : 24;

  return (
    <span
      className={`relative inline-flex items-center justify-center shrink-0 select-none ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {showSantaHat && isChristmasTheme && (
        <SantaHatIcon
          className="absolute -top-2.5 -left-1 -rotate-12 z-10"
        />
      )}
      <svg
        viewBox="0 0 100 100"
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Flat solid accent background */}
        <rect x="0" y="0" width="100" height="100" rx={rx} fill={resolvedBg} />
        {/* Bold rounded K: one thick vertical bar + two diagonal strokes meeting it */}
        <line
          x1="31"
          y1="22"
          x2="31"
          y2="78"
          stroke="#FFFFFF"
          strokeWidth="15"
          strokeLinecap="round"
        />
        <line
          x1="64"
          y1="24"
          x2="34"
          y2="51"
          stroke="#FFFFFF"
          strokeWidth="14"
          strokeLinecap="round"
        />
        <line
          x1="36"
          y1="49"
          x2="68"
          y2="78"
          stroke="#FFFFFF"
          strokeWidth="14"
          strokeLinecap="round"
        />
        {/* Tiny four-point spark at the top right of the K */}
        <path
          d="M78 14L80.7 21.3L88 24L80.7 26.7L78 34L75.3 26.7L68 24L75.3 21.3L78 14Z"
          fill={isChristmasTheme ? '#F5C542' : '#FFFFFF'}
        />
      </svg>
    </span>
  );
};
