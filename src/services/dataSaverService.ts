import { useState, useEffect } from 'react';

export const DATA_SAVER_STORAGE_KEY = 'wavelink_data_saver_v1';
export const DATA_SAVED_BYTES_KEY = 'wavelink_data_saved_bytes_v1';

const recordedSessionSavingsKeys = new Set<string>();

export type VideoQualityTier = '360p' | '480p' | '720p';

export interface AdaptiveVideoQualityProfile {
  tier: VideoQualityTier;
  maxShortSide: number;
  maxLongSide: number;
  bitrateBps: number;
  cloudinaryTransform: string;
  posterWidth: number;
  isSlowConnection: boolean;
  networkLabel: string;
}

function getNetworkConnection(): any {
  if (typeof navigator === 'undefined') return undefined;
  return (
    (navigator as any).connection ||
    (navigator as any).mozConnection ||
    (navigator as any).webkitConnection
  );
}

/**
 * Checks whether the browser/phone reports cellular mobile data or a slow connection
 */
export function isMobileDataOrSlowConnection(): boolean {
  const conn = getNetworkConnection();
  if (!conn) return false;
  if (conn.saveData === true) return true;
  if (conn.type === 'cellular' || conn.type === 'wimax') return true;
  const eff = String(conn.effectiveType || '').toLowerCase();
  if (eff === 'slow-2g' || eff === '2g' || eff === '3g') return true;
  const downlink =
    typeof conn.downlink === 'number' && Number.isFinite(conn.downlink) && conn.downlink > 0
      ? conn.downlink
      : null;
  if (downlink !== null && downlink < 4) return true;
  return false;
}

/**
 * Computes an adaptive video quality profile from live browser Network Information API
 * and the user's Data Saver toggle.
 * - Never forces 1080p playback/loading by default (caps fast connections at 720p).
 * - Caps slower/cellular/Data Saver connections at 480p, and very weak/Save-Data links at 360p.
 */
export function getAdaptiveVideoQualityProfile(
  dataSaverOn: boolean = isDataSaverEnabled()
): AdaptiveVideoQualityProfile {
  const conn = getNetworkConnection();
  const saveData = Boolean(conn?.saveData);
  const effectiveType = String(conn?.effectiveType || '').toLowerCase();
  const connType = String(conn?.type || '').toLowerCase();
  const downlink =
    typeof conn?.downlink === 'number' && Number.isFinite(conn.downlink) && conn.downlink > 0
      ? conn.downlink
      : null;
  const isMobileDevice =
    typeof navigator !== 'undefined' &&
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');

  // Very slow / Save-Data connections -> cap at 360p
  if (
    saveData ||
    effectiveType === 'slow-2g' ||
    effectiveType === '2g' ||
    (downlink !== null && downlink < 1.2)
  ) {
    return {
      tier: '360p',
      maxShortSide: 360,
      maxLongSide: 640,
      bitrateBps: 650_000,
      cloudinaryTransform: 'q_auto:low,w_640,c_limit,br_650k,f_auto',
      posterWidth: 480,
      isSlowConnection: true,
      networkLabel: saveData
        ? 'Save Data (360p)'
        : effectiveType
        ? `${effectiveType.toUpperCase()} (360p)`
        : 'Low Speed (360p)'
    };
  }

  // Slower connections, 3G, cellular, moderate downlink (< 4 Mbps), Data Saver ON, or mobile without NetworkInformation -> cap at 480p
  if (
    dataSaverOn ||
    effectiveType === '3g' ||
    connType === 'cellular' ||
    connType === 'wimax' ||
    (downlink !== null && downlink < 4) ||
    (!conn && isMobileDevice)
  ) {
    return {
      tier: '480p',
      maxShortSide: 480,
      maxLongSide: 854,
      bitrateBps: 1_100_000,
      cloudinaryTransform: 'q_auto:eco,w_854,c_limit,br_1100k,f_auto',
      posterWidth: 640,
      isSlowConnection: true,
      networkLabel: dataSaverOn
        ? 'Data Saver (480p)'
        : effectiveType === '3g'
        ? '3G (480p)'
        : 'Adaptive (480p)'
    };
  }

  // Fast WiFi / strong 4G+ desktop or high-downlink connection -> cap at crisp 720p (never 1080p)
  return {
    tier: '720p',
    maxShortSide: 720,
    maxLongSide: 1280,
    bitrateBps: 2_000_000,
    cloudinaryTransform: 'q_auto:good,w_1280,c_limit,br_2000k,f_auto',
    posterWidth: 854,
    isSlowConnection: false,
    networkLabel: 'Adaptive HD (720p)'
  };
}

/**
 * Reads current Data Saver state from localStorage.
 * Strict opt-in only: default is OFF unless the user explicitly turns on Data Saver in Settings.
 */
export function isDataSaverEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const saved = localStorage.getItem(DATA_SAVER_STORAGE_KEY);
    return saved === 'true';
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

export type VideoDisplayMode = 'fit' | 'fill';

export const VIDEO_FIT_SESSION_KEY = 'wavelink_video_fit_mode_v1';
export const VIDEO_FIT_SESSION_EVENT = 'wavelink:video-fit-mode';

let sessionVideoDisplayModeMemory: VideoDisplayMode | null = null;

/**
 * Returns the user's manual Fit/Fill choice remembered for the current browser session (if set).
 */
export function getSessionVideoDisplayMode(): VideoDisplayMode | null {
  if (sessionVideoDisplayModeMemory === 'fit' || sessionVideoDisplayModeMemory === 'fill') {
    return sessionVideoDisplayModeMemory;
  }
  if (typeof window === 'undefined') return null;
  try {
    const saved = window.sessionStorage.getItem(VIDEO_FIT_SESSION_KEY);
    if (saved === 'fit' || saved === 'fill') {
      sessionVideoDisplayModeMemory = saved;
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

/**
 * Stores the user's Fit/Fill choice for the current session and notifies all mounted video players.
 */
export function setSessionVideoDisplayMode(mode: VideoDisplayMode | null): void {
  sessionVideoDisplayModeMemory = mode;
  if (typeof window === 'undefined') return;
  try {
    if (mode === 'fit' || mode === 'fill') {
      window.sessionStorage.setItem(VIDEO_FIT_SESSION_KEY, mode);
    } else {
      window.sessionStorage.removeItem(VIDEO_FIT_SESSION_KEY);
    }
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(VIDEO_FIT_SESSION_EVENT, { detail: { mode } }));
}

/**
 * Resolves effective video object-fit mode:
 * 1. User's session Fit/Fill toggle choice (remembered across videos in the session)
 * 2. Uploader's saved choice on the post (`videoDisplayMode`: 'fit' | 'fill')
 * 3. Auto mode: vertical ~9:16 fills ('fill' / object-cover), all other shapes fit ('fit' / object-contain).
 */
export function resolveVideoDisplayMode(options: {
  width?: number;
  height?: number;
  postMode?: VideoDisplayMode | null;
  sessionMode?: VideoDisplayMode | null;
}): VideoDisplayMode {
  if (options.sessionMode === 'fit' || options.sessionMode === 'fill') {
    return options.sessionMode;
  }
  if (options.postMode === 'fit' || options.postMode === 'fill') {
    return options.postMode;
  }
  return isNearVertical9By16(options.width, options.height) ? 'fill' : 'fit';
}

export function useSessionVideoDisplayMode(): VideoDisplayMode | null {
  const [mode, setMode] = useState<VideoDisplayMode | null>(() => getSessionVideoDisplayMode());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleSync = (event: Event) => {
      const detail = (event as CustomEvent<{ mode?: VideoDisplayMode | null }>)?.detail;
      if (detail && 'mode' in detail) {
        setMode(detail.mode ?? null);
      } else {
        setMode(getSessionVideoDisplayMode());
      }
    };
    window.addEventListener(VIDEO_FIT_SESSION_EVENT, handleSync);
    return () => {
      window.removeEventListener(VIDEO_FIT_SESSION_EVENT, handleSync);
    };
  }, []);

  return mode;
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
 * - Strictly blocks autoplay ONLY when Data Saver is explicitly enabled by the user in Settings.
 */
export function shouldBlockVideoAutoplay(dataSaverOn: boolean = isDataSaverEnabled()): boolean {
  return Boolean(dataSaverOn);
}

const CLOUDINARY_VIDEO_TRANSFORM_TOKEN_RE = /^(?:q|w|h|c|br|f|vc|ac|af|fps|eo|so|fl|du|ar|dpr|e)_[^/]+$/i;

function isCloudinaryVideoTransformSegment(segment: string): boolean {
  if (!segment || /^v\d+$/i.test(segment)) return false;
  const parts = segment.split(',').filter(Boolean);
  return parts.length > 0 && parts.every((part) => CLOUDINARY_VIDEO_TRANSFORM_TOKEN_RE.test(part));
}

/**
 * Builds the Cloudinary playback transformation string:
 * - Uses automatic quality & format (`q_auto,f_auto`)
 * - Delivers higher resolution (up to 1080p) on Wi-Fi / fast non-cellular connections
 * - Delivers 720p on mobile data, slower links, or Data Saver
 */
export function getCloudinaryPlaybackTransform(
  dataSaverOn: boolean = isDataSaverEnabled()
): string {
  const isCellularOrSlow = isMobileDataOrSlowConnection();
  if (dataSaverOn) {
    return 'q_auto:eco,f_auto,w_1280,h_1280,c_limit';
  }
  if (isCellularOrSlow) {
    return 'q_auto,f_auto,w_1280,h_1280,c_limit';
  }
  return 'q_auto,f_auto,w_1920,h_1920,c_limit';
}

/**
 * Transforms a Cloudinary video URL adaptively based on network conditions and Data Saver:
 * - Delivers through Cloudinary with automatic quality & format (q_auto, f_auto)
 * - Uses higher resolution (1080p) on Wi-Fi and 720p on mobile data
 */
export function getOptimizedVideoUrl(
  rawUrl?: string | null,
  dataSaverOn: boolean = isDataSaverEnabled(),
  _postId?: string
): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const uploadMarker = '/video/upload/';
  if (!trimmed.includes('res.cloudinary.com') || !trimmed.includes(uploadMarker)) {
    return trimmed;
  }

  // Leave video poster frame URLs untouched
  if (/\.(jpe?g|png|webp|gif)(\?.*)?$/i.test(trimmed)) {
    return trimmed;
  }

  const idx = trimmed.indexOf(uploadMarker);
  const prefix = trimmed.slice(0, idx + uploadMarker.length);
  const rest = trimmed.slice(idx + uploadMarker.length);
  if (!rest) return trimmed;

  const segments = rest.split('/');
  if (segments.some((seg) => isCloudinaryVideoTransformSegment(seg) && /(?:^|,)so_/.test(seg))) {
    return trimmed;
  }

  while (segments.length > 1 && isCloudinaryVideoTransformSegment(segments[0])) {
    segments.shift();
  }

  const transform = getCloudinaryPlaybackTransform(dataSaverOn);
  return `${prefix}${transform}/${segments.join('/')}`;
}

/**
 * Returns sharp high-resolution image URLs:
 * - When Data Saver is OFF (default): returns the full sharp image URL untouched (up to 1920px).
 * - When Data Saver is ON: uses 1080px with q_auto:good so photos stay crisp and never blurry.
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
 * React hook for reading and toggling Data Saver + live adaptive video quality + estimated bytes saved
 */
export function useDataSaver() {
  const [dataSaver, setDataSaverState] = useState<boolean>(() => isDataSaverEnabled());
  const [savedBytes, setSavedBytes] = useState<number>(() => getEstimatedDataSavedBytes());
  const [isMobileData, setIsMobileData] = useState<boolean>(() => isMobileDataOrSlowConnection());
  const [qualityProfile, setQualityProfile] = useState<AdaptiveVideoQualityProfile>(() =>
    getAdaptiveVideoQualityProfile(isDataSaverEnabled())
  );

  useEffect(() => {
    const refreshNetworkProfile = (saverEnabled: boolean) => {
      setIsMobileData(isMobileDataOrSlowConnection());
      const nextProfile = getAdaptiveVideoQualityProfile(saverEnabled);
      setQualityProfile((prev) =>
        prev.tier === nextProfile.tier &&
        prev.networkLabel === nextProfile.networkLabel &&
        prev.isSlowConnection === nextProfile.isSlowConnection
          ? prev
          : nextProfile
      );
    };

    const handleSaverChange = (e: Event) => {
      const detail = (e as CustomEvent<{ enabled: boolean }>).detail;
      const next =
        detail && typeof detail.enabled === 'boolean'
          ? detail.enabled
          : isDataSaverEnabled();
      setDataSaverState((prev) => (prev !== next ? next : prev));
      refreshNetworkProfile(next);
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
      refreshNetworkProfile(isDataSaverEnabled());
    };

    window.addEventListener('wavelink:data-saver-changed', handleSaverChange);
    window.addEventListener('wavelink:data-saved-updated', handleBytesChange);
    window.addEventListener('online', handleConnChange);
    const conn = getNetworkConnection();
    if (conn && typeof conn.addEventListener === 'function') {
      conn.addEventListener('change', handleConnChange);
    }

    return () => {
      window.removeEventListener('wavelink:data-saver-changed', handleSaverChange);
      window.removeEventListener('wavelink:data-saved-updated', handleBytesChange);
      window.removeEventListener('online', handleConnChange);
      if (conn && typeof conn.removeEventListener === 'function') {
        conn.removeEventListener('change', handleConnChange);
      }
    };
  }, []);

  const toggleDataSaver = (next?: boolean) => {
    const target = typeof next === 'boolean' ? next : !dataSaver;
    setDataSaverPreference(target);
    setDataSaverState(target);
    setQualityProfile(getAdaptiveVideoQualityProfile(target));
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
    blockAutoplay: shouldBlockVideoAutoplay(dataSaver),
    qualityProfile,
    qualityTier: qualityProfile.tier,
    maxVideoHeight: qualityProfile.maxShortSide,
    networkLabel: qualityProfile.networkLabel
  };
}

