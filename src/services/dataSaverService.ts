import { useState, useEffect } from 'react';

export const DATA_SAVER_STORAGE_KEY = 'wavelink_data_saver_v1';
export const DATA_SAVED_BYTES_KEY = 'wavelink_data_saved_bytes_v1';

const recordedSessionSavingsKeys = new Set<string>();

/**
 * Checks whether the browser/phone reports cellular mobile data or a slow connection
 */
export function isMobileDataOrSlowConnection(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection;
  if (!conn) return false;
  if (conn.saveData === true) return true;
  if (conn.type === 'cellular' || conn.type === 'wimax') return true;
  const eff = String(conn.effectiveType || '').toLowerCase();
  if (eff === 'slow-2g' || eff === '2g' || eff === '3g') return true;
  return false;
}

/**
 * Reads current Data Saver (720p) state from localStorage.
 * Default is OFF (1080p full quality) unless the user turns on "Data saver (720p)" in Settings
 * or the browser explicitly reports system Data Saver (conn.saveData === true).
 */
export function isDataSaverEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const saved = localStorage.getItem(DATA_SAVER_STORAGE_KEY);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
    const conn =
      typeof navigator !== 'undefined'
        ? (navigator as any).connection ||
          (navigator as any).mozConnection ||
          (navigator as any).webkitConnection
        : null;
    if (conn && conn.saveData === true) return true;
  } catch {
    // ignore storage errors
  }
  return false;
}

/**
 * Checks whether a media item's aspect ratio (width / height) is within ~10% of vertical 9:16 (0.5625).
 * - Returns true ONLY for vertical 9:16 media (~0.506 to ~0.619), which may use object-fit: cover in vertical reels.
 * - Returns false for landscape (16:9, 4:3), square (1:1), 4:5, or unknown dimensions, which must use object-fit: contain.
 */
export function isNearVertical9By16(width?: number, height?: number): boolean {
  if (!width || !height || width <= 0 || height <= 0) return false;
  const ratio = width / height;
  const target = 9 / 16; // 0.5625
  return Math.abs(ratio - target) / target <= 0.1;
}

/**
 * Updates Data Saver preference in localStorage, DOM attributes, and notifies all listeners
 */
export function setDataSaverPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(DATA_SAVER_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
  if (typeof document !== 'undefined') {
    if (enabled) {
      document.documentElement.setAttribute('data-saver', 'true');
    } else {
      document.documentElement.removeAttribute('data-saver');
    }
  }
  if (typeof window !== 'undefined') {
    setTimeout(() => {
      try {
        window.dispatchEvent(
          new CustomEvent('wavelink:data-saver-changed', { detail: { enabled } })
        );
      } catch {
        // ignore
      }
    }, 0);
  }
}

/**
 * Returns total estimated bytes saved by Data Saver
 */
export function getEstimatedDataSavedBytes(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = localStorage.getItem(DATA_SAVED_BYTES_KEY);
    const parsed = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

let pendingBytesUpdateTimer: ReturnType<typeof setTimeout> | null = null;
let pendingBytesToDispatch = 0;

function scheduleBytesUpdateEvent(bytes: number): void {
  if (typeof window === 'undefined') return;
  pendingBytesToDispatch = bytes;
  if (pendingBytesUpdateTimer !== null) return;
  pendingBytesUpdateTimer = setTimeout(() => {
    pendingBytesUpdateTimer = null;
    try {
      window.dispatchEvent(
        new CustomEvent('wavelink:data-saved-updated', {
          detail: { bytes: pendingBytesToDispatch }
        })
      );
    } catch {
      // ignore
    }
  }, 50);
}

/**
 * Records estimated bytes saved (deduplicated per media item per session)
 */
export function recordDataSavedBytes(bytes: number, mediaKey?: string): number {
  if (typeof window === 'undefined' || !Number.isFinite(bytes) || bytes <= 0) {
    return getEstimatedDataSavedBytes();
  }
  if (mediaKey) {
    if (recordedSessionSavingsKeys.has(mediaKey)) {
      return getEstimatedDataSavedBytes();
    }
    recordedSessionSavingsKeys.add(mediaKey);
  }
  const current = getEstimatedDataSavedBytes();
  const next = current + Math.round(bytes);
  try {
    localStorage.setItem(DATA_SAVED_BYTES_KEY, String(next));
  } catch {
    // ignore
  }
  scheduleBytesUpdateEvent(next);
  return next;
}

/**
 * Formats bytes into a friendly human-readable string (e.g., "420 KB" or "12.4 MB")
 */
export function formatDataSaved(bytes: number, lang: 'en' | 'sw' = 'en'): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return lang === 'sw' ? '0 KB zimeokolewa' : '0 KB saved';
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${Math.max(1, Math.round(kb))} KB ${lang === 'sw' ? 'zimeokolewa' : 'saved'}`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb.toFixed(1)} MB ${lang === 'sw' ? 'zimeokolewa' : 'saved'}`;
  }
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB ${lang === 'sw' ? 'zimeokolewa' : 'saved'}`;
}

/**
 * Checks whether Lite Mode is currently active on the document or in storage.
 */
export function isLiteModeActive(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.getAttribute('data-lite-mode') === 'true') {
    return true;
  }
  if (typeof window !== 'undefined') {
    try {
      const manual = localStorage.getItem('wavelink_lite_mode_manual');
      if (manual === 'true') return true;
      if (manual === 'false') return false;
      if (localStorage.getItem('wavelink_lite_mode') === 'true') return true;
    } catch {
      // ignore
    }
  }
  return false;
}

/**
 * Determines whether video autoplay should be blocked:
 * - Block autoplay when Data Saver OR Lite Mode is enabled, or when browser reports saveData / 2g / 3g
 */
export function shouldBlockVideoAutoplay(dataSaverOn: boolean = isDataSaverEnabled()): boolean {
  if (dataSaverOn || isLiteModeActive()) return true;
  if (typeof navigator !== 'undefined') {
    const conn = (navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection;
    if (conn) {
      if (conn.saveData === true) return true;
      const eff = String(conn.effectiveType || '').toLowerCase();
      if (eff === 'slow-2g' || eff === '2g' || eff === '3g') return true;
    }
  }
  return false;
}

/**
 * Transforms a video URL:
 * - When Data Saver is OFF (default): returns original resolution up to 1080p untouched.
 * - When "Data saver (720p)" is ON: caps Cloudinary stream at 720p (~2 Mbps, q_auto:good) without side-effects during render.
 */
export function getOptimizedVideoUrl(
  rawUrl?: string | null,
  dataSaverOn: boolean = isDataSaverEnabled(),
  _postId?: string
): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (!dataSaverOn) return trimmed;

  // Transform Cloudinary video URLs to 720p good bitrate when Data saver (720p) is enabled
  if (trimmed.includes('res.cloudinary.com') && trimmed.includes('/video/upload/')) {
    if (!trimmed.includes('w_1280') && !trimmed.includes('q_auto')) {
      return trimmed.replace(
        '/video/upload/',
        '/video/upload/q_auto:good,w_1280,c_limit,br_2000k,f_mp4/'
      );
    }
  }
  return trimmed;
}

/**
 * Returns sharp high-resolution image URLs:
 * - When Data Saver is OFF (default): returns the full sharp image URL untouched (up to 1920px / 1080p retina).
 * - When "Data saver (720p)" is ON: uses 1080px with q_auto:good so photos stay crisp and never blurry.
 */
export function getOptimizedImagePreviewUrl(
  rawUrl?: string | null,
  dataSaverOn: boolean = isDataSaverEnabled(),
  isFullQualityRequested: boolean = false
): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || !dataSaverOn || isFullQualityRequested) return trimmed;

  // Cloudinary image URL transformation (crisp 1080w even in Data Saver)
  if (trimmed.includes('res.cloudinary.com') && trimmed.includes('/image/upload/')) {
    if (!trimmed.includes('w_1080') && !trimmed.includes('q_auto')) {
      return trimmed.replace(
        '/image/upload/',
        '/image/upload/w_1080,c_limit,q_auto:good,f_auto/'
      );
    }
  }

  // Unsplash image URL transformation
  if (trimmed.includes('images.unsplash.com')) {
    try {
      const u = new URL(trimmed);
      u.searchParams.set('w', '1080');
      u.searchParams.set('q', '85');
      u.searchParams.set('auto', 'format');
      return u.toString();
    } catch {
      return trimmed;
    }
  }

  return trimmed;
}

/**
 * React hook for reading and toggling Data Saver + live estimated bytes saved
 */
export function useDataSaver() {
  const [dataSaver, setDataSaverState] = useState<boolean>(() => isDataSaverEnabled());
  const [savedBytes, setSavedBytes] = useState<number>(() => getEstimatedDataSavedBytes());
  const [isMobileData, setIsMobileData] = useState<boolean>(() => isMobileDataOrSlowConnection());

  useEffect(() => {
    const handleSaverChange = (e: Event) => {
      const detail = (e as CustomEvent<{ enabled: boolean }>).detail;
      const next =
        detail && typeof detail.enabled === 'boolean'
          ? detail.enabled
          : isDataSaverEnabled();
      setDataSaverState((prev) => (prev !== next ? next : prev));
    };

    const handleBytesChange = (e: Event) => {
      const detail = (e as CustomEvent<{ bytes: number }>).detail;
      const next =
        detail && typeof detail.bytes === 'number'
          ? detail.bytes
          : getEstimatedDataSavedBytes();
      setSavedBytes((prev) => (prev !== next ? next : prev));
    };

    const handleConnChange = () => {
      setIsMobileData(isMobileDataOrSlowConnection());
    };

    window.addEventListener('wavelink:data-saver-changed', handleSaverChange);
    window.addEventListener('wavelink:data-saved-updated', handleBytesChange);
    const conn = (navigator as any)?.connection;
    if (conn && typeof conn.addEventListener === 'function') {
      conn.addEventListener('change', handleConnChange);
    }

    return () => {
      window.removeEventListener('wavelink:data-saver-changed', handleSaverChange);
      window.removeEventListener('wavelink:data-saved-updated', handleBytesChange);
      if (conn && typeof conn.removeEventListener === 'function') {
        conn.removeEventListener('change', handleConnChange);
      }
    };
  }, []);

  const toggleDataSaver = (next?: boolean) => {
    const target = typeof next === 'boolean' ? next : !dataSaver;
    setDataSaverPreference(target);
    setDataSaverState(target);
  };

  const currentLang: 'en' | 'sw' =
    typeof window !== 'undefined' && localStorage.getItem('wavelink_language_pref') === 'sw'
      ? 'sw'
      : 'en';

  return {
    enabled: dataSaver,
    isDataSaver: dataSaver,
    setEnabled: toggleDataSaver,
    setDataSaver: toggleDataSaver,
    estimatedSavedBytes: savedBytes,
    formattedSaved: formatDataSaved(savedBytes, currentLang),
    isMobileData,
    blockAutoplay: shouldBlockVideoAutoplay(dataSaver)
  };
}
