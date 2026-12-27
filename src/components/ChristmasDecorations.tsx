import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useDataSaver } from '../services/dataSaverService';

const CHRISTMAS_BANNER_DISMISS_KEY = 'wavelink_christmas_banner_dismissed_date';

function getLocalDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Tiny Santa hat SVG positioned atop the "K" logo letter when Christmas theme is active.
 */
export const SantaHatIcon: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    viewBox="0 0 24 20"
    width="16"
    height="14"
    fill="none"
    aria-hidden="true"
    className={`pointer-events-none select-none shrink-0 ${className}`}
  >
    {/* Red hat body */}
    <path
      d="M4 14C4.5 7 9.5 3.2 15.8 3.2C18.5 3.2 20.5 4.8 21.5 7.4C19.5 6.4 17.5 6.2 15.5 7.2L14 14H4Z"
      fill="#B3122A"
    />
    {/* Hat brim */}
    <rect x="2.5" y="12.5" width="13.5" height="3.8" rx="1.9" fill="#FFFDF9" stroke="#E5E7EB" strokeWidth="0.6" />
    {/* Pom-pom */}
    <circle cx="21.2" cy="8.2" r="2.1" fill="#FFFDF9" stroke="#E5E7EB" strokeWidth="0.6" />
  </svg>
);

/**
 * Tiny holly icon for story rings / avatars.
 */
export const HollyIcon: React.FC<{ className?: string; size?: number }> = ({
  className = '',
  size = 14
}) => (
  <svg
    viewBox="0 0 20 20"
    width={size}
    height={size}
    fill="none"
    aria-hidden="true"
    className={`pointer-events-none select-none ${className}`}
  >
    <path
      d="M10 11C7.5 9 4.2 8.8 2.2 10.6C3.2 12.6 4.8 13.8 6.8 14C8.4 14.2 9.4 13 10 11Z"
      fill="#14532D"
    />
    <path
      d="M10 11C12.5 9 15.8 8.8 17.8 10.6C16.8 12.6 15.2 13.8 13.2 14C11.6 14.2 10.6 13 10 11Z"
      fill="#166534"
    />
    <circle cx="10" cy="10.2" r="1.9" fill="#B3122A" />
    <circle cx="8.2" cy="12" r="1.5" fill="#DC2626" />
    <circle cx="11.8" cy="12" r="1.5" fill="#B3122A" />
  </svg>
);

/**
 * Small Christmas tree icon for loading screen & empty states.
 */
export const ChristmasTreeIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 28,
  className = ''
}) => (
  <svg
    viewBox="0 0 32 32"
    width={size}
    height={size}
    fill="none"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    {/* Gold star */}
    <path
      d="M16 2.5L17.4 5.6L20.8 5.9L18.2 8.1L19 11.4L16 9.6L13 11.4L13.8 8.1L11.2 5.9L14.6 5.6L16 2.5Z"
      fill="#F5C542"
    />
    {/* Pine tree layers */}
    <path d="M16 8.5L22.5 16H9.5L16 8.5Z" fill="#14532D" />
    <path d="M16 13L24.5 21.5H7.5L16 13Z" fill="#166534" />
    <path d="M16 17.5L26 26H6L16 17.5Z" fill="#14532D" />
    {/* Ornaments */}
    <circle cx="14" cy="19.5" r="1.3" fill="#B3122A" />
    <circle cx="19" cy="22.8" r="1.3" fill="#F5C542" />
    <circle cx="12.5" cy="23.8" r="1.1" fill="#F5C542" />
    <circle cx="17.8" cy="15.2" r="1.1" fill="#B3122A" />
    {/* Trunk */}
    <rect x="14" y="26" width="4" height="3.8" rx="1" fill="#78350F" />
  </svg>
);

/**
 * Small gold star for the Christmas red "+" bottom nav button.
 */
export const GoldStarIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 11,
  className = ''
}) => (
  <svg
    viewBox="0 0 16 16"
    width={size}
    height={size}
    fill="none"
    aria-hidden="true"
    className={`pointer-events-none select-none ${className}`}
  >
    <path
      d="M8 1L9.9 5.3L14.6 5.7L11 8.8L12.1 13.4L8 10.9L3.9 13.4L5 8.8L1.4 5.7L6.1 5.3L8 1Z"
      fill="#F5C542"
    />
  </svg>
);

/**
 * Compact dismissible banner at the top of Home, shown once per calendar day.
 */
export const ChristmasBanner: React.FC<{ language?: string }> = ({ language = 'en' }) => {
  const { isChristmasTheme } = useTheme();
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return localStorage.getItem(CHRISTMAS_BANNER_DISMISS_KEY) === getLocalDateKey();
    } catch {
      return false;
    }
  });

  if (!isChristmasTheme || dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(CHRISTMAS_BANNER_DISMISS_KEY, getLocalDateKey());
    } catch {
      // ignore storage errors
    }
  };

  return (
    <div
      role="status"
      className="w-full rounded-2xl border px-3.5 py-2 flex items-center justify-between gap-2.5 text-xs sm:text-sm font-bold christmas-home-banner"
    >
      <div className="flex items-center gap-2 min-w-0">
        <ChristmasTreeIcon size={20} />
        <span className="truncate">
          {language === 'sw'
            ? 'Merry Christmas and Happy New Year from Kelyx'
            : 'Merry Christmas and Happy New Year from Kelyx'}
        </span>
      </div>
      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Dismiss Christmas banner"
        className="w-7 h-7 min-w-[28px] rounded-full flex items-center justify-center opacity-80 hover:opacity-100 cursor-pointer shrink-0"
      >
        <X size={14} />
      </button>
    </div>
  );
};

// Fixed configuration for 20 subtle CSS-only snowflakes (max 25, zero JS loop)
const SNOWFLAKES = [
  { left: '4%', size: 4, dur: '11s', delay: '0s', opacity: 0.75 },
  { left: '9%', size: 3, dur: '14s', delay: '-3s', opacity: 0.6 },
  { left: '14%', size: 5, dur: '12s', delay: '-6s', opacity: 0.7 },
  { left: '19%', size: 3, dur: '15s', delay: '-2s', opacity: 0.55 },
  { left: '25%', size: 4, dur: '13s', delay: '-8s', opacity: 0.75 },
  { left: '31%', size: 3, dur: '16s', delay: '-5s', opacity: 0.5 },
  { left: '36%', size: 5, dur: '11.5s', delay: '-1s', opacity: 0.7 },
  { left: '42%', size: 3, dur: '14.5s', delay: '-9s', opacity: 0.6 },
  { left: '48%', size: 4, dur: '12.5s', delay: '-4s', opacity: 0.7 },
  { left: '53%', size: 3, dur: '15.5s', delay: '-7s', opacity: 0.55 },
  { left: '59%', size: 5, dur: '13.5s', delay: '-2.5s', opacity: 0.65 },
  { left: '64%', size: 3, dur: '12s', delay: '-6.5s', opacity: 0.55 },
  { left: '70%', size: 4, dur: '14s', delay: '-1.5s', opacity: 0.75 },
  { left: '75%', size: 3, dur: '16.5s', delay: '-10s', opacity: 0.5 },
  { left: '80%', size: 5, dur: '11.8s', delay: '-4.5s', opacity: 0.7 },
  { left: '85%', size: 3, dur: '13.2s', delay: '-8.5s', opacity: 0.6 },
  { left: '90%', size: 4, dur: '15s', delay: '-3.5s', opacity: 0.65 },
  { left: '95%', size: 3, dur: '12.8s', delay: '-7.5s', opacity: 0.55 },
  { left: '22%', size: 3, dur: '17s', delay: '-11s', opacity: 0.5 },
  { left: '67%', size: 3, dur: '16s', delay: '-12s', opacity: 0.5 }
];

/**
 * Optional CSS-only falling snow overlay (max 20 flakes, OFF by default).
 * Automatically disabled when Data Saver, reduced motion, or low-end phone is detected,
 * and paused when the browser tab is hidden via visibilitychange attribute on <html>.
 */
export const ChristmasSnowOverlay: React.FC = () => {
  const { isChristmasTheme, isFallingSnow, canShowSnow } = useTheme();
  const { enabled: isDataSaverOn } = useDataSaver();

  const shouldRender = isChristmasTheme && isFallingSnow && canShowSnow && !isDataSaverOn;

  useEffect(() => {
    if (!shouldRender) return;
    const root = document.documentElement;
    const syncVisibility = () => {
      if (document.hidden) {
        root.setAttribute('data-tab-hidden', 'true');
      } else {
        root.removeAttribute('data-tab-hidden');
      }
    };
    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      root.removeAttribute('data-tab-hidden');
    };
  }, [shouldRender]);

  if (!shouldRender) return null;

  return (
    <div className="christmas-snow-layer" aria-hidden="true">
      {SNOWFLAKES.map((flake, idx) => (
        <span
          key={idx}
          className="christmas-snowflake"
          style={{
            left: flake.left,
            width: `${flake.size}px`,
            height: `${flake.size}px`,
            opacity: flake.opacity,
            animationDuration: flake.dur,
            animationDelay: flake.delay
          }}
        />
      ))}
    </div>
  );
};
