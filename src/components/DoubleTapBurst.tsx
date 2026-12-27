import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTheme } from '../context/ThemeContext';
import { isDataSaverEnabled } from '../services/dataSaverService';

export interface DoubleTapBurstItem {
  id: number;
  x: number;
  y: number;
  tilt: number;
}

interface TapPoint {
  time: number;
  x: number;
  y: number;
}

const DOUBLE_TAP_MAX_MS = 300;
const DOUBLE_TAP_MAX_DISTANCE_PX = 30;
const BURST_CLEANUP_MS = 760;

// 6 radial sparks / mini hearts scattering outward from the tap point
const SPARK_OFFSETS = [
  { tx: '-42px', ty: '-36px', rot: '-20deg', delay: '0ms', scale: 0.9 },
  { tx: '40px', ty: '-38px', rot: '22deg', delay: '20ms', scale: 0.85 },
  { tx: '-50px', ty: '6px', rot: '-35deg', delay: '35ms', scale: 0.72 },
  { tx: '48px', ty: '4px', rot: '30deg', delay: '15ms', scale: 0.76 },
  { tx: '-24px', ty: '-54px', rot: '-12deg', delay: '40ms', scale: 0.68 },
  { tx: '22px', ty: '-56px', rot: '16deg', delay: '25ms', scale: 0.72 }
];

function shouldDisableBurstAnimation(): boolean {
  if (typeof window === 'undefined') return true;
  if (isDataSaverEnabled()) return true;
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return true;
    }
  } catch {
    // ignore media query errors
  }
  return false;
}

function triggerShortLikeVibration(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(10);
    }
  } catch {
    // ignore vibration errors on unsupported devices
  }
}

/**
 * Lightweight hook for double-tap detection (<= 300ms, <= 30px)
 * and CSS-only burst state with automatic cleanup.
 */
export function useDoubleTapBurst() {
  const [bursts, setBursts] = useState<Array<DoubleTapBurstItem & { keyId: string }>>([]);
  const lastTapMapRef = useRef<Record<string, TapPoint>>({});
  const timersRef = useRef<number[]>([]);
  const seqRef = useRef<number>(1);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) {
        window.clearTimeout(id);
      }
      timersRef.current = [];
    };
  }, []);

  const triggerBurst = useCallback(
    (clientX: number, clientY: number, containerEl: HTMLElement | null, keyId = 'default') => {
      triggerShortLikeVibration();
      if (shouldDisableBurstAnimation() || !containerEl) return;

      const rect = containerEl.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const id = seqRef.current++;
      const tilt = id % 2 === 0 ? 10 : -10;

      setBursts((prev) => [...prev.slice(-4), { id, x, y, tilt, keyId }]);

      const timer = window.setTimeout(() => {
        setBursts((prev) => prev.filter((item) => item.id !== id));
        timersRef.current = timersRef.current.filter((t) => t !== timer);
      }, BURST_CLEANUP_MS);
      timersRef.current.push(timer);
    },
    []
  );

  const registerTapAndCheckDouble = useCallback(
    (keyId: string, clientX: number, clientY: number): boolean => {
      const now = Date.now();
      const prev = lastTapMapRef.current[keyId];
      if (prev) {
        const dt = now - prev.time;
        const dist = Math.hypot(clientX - prev.x, clientY - prev.y);
        if (dt > 0 && dt <= DOUBLE_TAP_MAX_MS && dist <= DOUBLE_TAP_MAX_DISTANCE_PX) {
          delete lastTapMapRef.current[keyId];
          return true;
        }
      }
      lastTapMapRef.current[keyId] = { time: now, x: clientX, y: clientY };
      return false;
    },
    []
  );

  return {
    bursts,
    triggerBurst,
    registerTapAndCheckDouble
  };
}

/**
 * Check if a click/tap originated inside an interactive control so double-tapping
 * buttons, links, Follow, menus, or video controls never triggers a card like.
 */
export function isInteractiveTapTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'button, a, input, textarea, select, [role="button"], [role="slider"], [data-no-double-tap="true"]'
    )
  );
}

/**
 * Renders big popping heart (or gold star in Christmas theme) + 6 outward sparks
 * using ONLY CSS transform & opacity for silky 60fps on low-end phones.
 */
export const DoubleTapBurstLayer: React.FC<{
  bursts: Array<DoubleTapBurstItem & { keyId: string }>;
  filterKeyId?: string;
}> = ({ bursts, filterKeyId }) => {
  const { isChristmasTheme } = useTheme();
  const visibleBursts = filterKeyId
    ? bursts.filter((item) => item.keyId === filterKeyId)
    : bursts;

  if (visibleBursts.length === 0) return null;

  return (
    <>
      {visibleBursts.map((burst) => (
        <div
          key={burst.id}
          aria-hidden="true"
          className="kelyx-dt-burst-anchor"
          style={{
            left: `${burst.x}px`,
            top: `${burst.y}px`
          }}
        >
          {/* Main center icon: gold star in Christmas theme, heart otherwise */}
          <div
            className="kelyx-dt-main-icon"
            style={{ ['--dt-tilt' as string]: `${burst.tilt}deg` }}
          >
            {isChristmasTheme ? (
              <svg viewBox="0 0 64 64" width="84" height="84" fill="none">
                <path
                  d="M32 4L40.5 21.5L59.8 24.3L45.9 37.9L49.2 57.1L32 48L14.8 57.1L18.1 37.9L4.2 24.3L23.5 21.5L32 4Z"
                  fill="#F5C542"
                  stroke="#B3122A"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
              <svg viewBox="0 0 64 64" width="84" height="84" fill="none">
                <path
                  d="M32 55.5C32 55.5 8 40.4 8 22.8C8 14.8 14.2 8.5 22 8.5C26.7 8.5 30.6 10.9 32 14.2C33.4 10.9 37.3 8.5 42 8.5C49.8 8.5 56 14.8 56 22.8C56 40.4 32 55.5 32 55.5Z"
                  fill="#F43F5E"
                />
              </svg>
            )}
          </div>

          {/* 6 outward sparks / small hearts */}
          {SPARK_OFFSETS.map((spark, idx) => (
            <span
              key={idx}
              className="kelyx-dt-spark"
              style={{
                ['--tx' as string]: spark.tx,
                ['--ty' as string]: spark.ty,
                ['--rot' as string]: spark.rot,
                ['--sc' as string]: String(spark.scale),
                animationDelay: spark.delay
              }}
            >
              {isChristmasTheme || idx % 2 === 1 ? (
                <svg viewBox="0 0 20 20" width="14" height="14" fill="none">
                  <path
                    d="M10 1L12.1 7.9L19 10L12.1 12.1L10 19L7.9 12.1L1 10L7.9 7.9L10 1Z"
                    fill={isChristmasTheme ? (idx % 2 === 0 ? '#F5C542' : '#B3122A') : '#FBBF24'}
                  />
                </svg>
              ) : (
                <svg viewBox="0 0 20 20" width="13" height="13" fill="none">
                  <path
                    d="M10 17.4C10 17.4 2.5 12.6 2.5 7.2C2.5 4.7 4.4 2.8 6.8 2.8C8.3 2.8 9.5 3.6 10 4.6C10.5 3.6 11.7 2.8 13.2 2.8C15.6 2.8 17.5 4.7 17.5 7.2C17.5 12.6 10 17.4 10 17.4Z"
                    fill="#FB7185"
                  />
                </svg>
              )}
            </span>
          ))}
        </div>
      ))}
    </>
  );
};
