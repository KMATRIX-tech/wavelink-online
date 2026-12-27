import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo
} from 'react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db, cleanFirestoreData } from '../firebase';
import { isDataSaverEnabled } from '../services/dataSaverService';
import {
  AppearanceTheme,
  CustomAppBackground,
  CustomBackgroundHistoryItem,
  CustomThemeMix,
  SavedThemeMix
} from '../types';

export interface AppearanceThemeMetadata {
  id: AppearanceTheme;
  name: string;
  nameSw: string;
  description: string;
  descriptionSw: string;
  emoji: string;
  isDark: boolean;
  proOnly: boolean;
  previewBg: string;
  previewCard: string;
  previewText: string;
  previewAccent: string;
  previewSecondary: string;
  previewGradient: string;
}

export const APPEARANCE_THEMES: AppearanceThemeMetadata[] = [
  {
    id: 'ocean',
    name: 'Ocean Waves',
    nameSw: 'Mawimbi ya Bahari',
    description: 'Clean light mode — crisp ocean breeze with signature blue & teal waves',
    descriptionSw: 'Mandhari angavu — rangi za buluu na kijani cha bahari',
    emoji: '☀️',
    isDark: false,
    proOnly: false,
    previewBg: '#F0F7FF',
    previewCard: '#FFFFFF',
    previewText: '#0F172A',
    previewAccent: '#2563EB',
    previewSecondary: '#0D9488',
    previewGradient: 'linear-gradient(135deg, #E0F2FE 0%, #F0FDFA 55%, #EFF6FF 100%)'
  },
  {
    id: 'midnight',
    name: 'Midnight Wave',
    nameSw: 'Wimbi la Usiku',
    description: 'Deep navy dark mode — comfortable night contrast for phones & desktop',
    descriptionSw: 'Mandhari ya giza — muonekano tulivu wa usiku wenye utofauti safi',
    emoji: '🌙',
    isDark: true,
    proOnly: false,
    previewBg: '#090D16',
    previewCard: '#111827',
    previewText: '#F8FAFC',
    previewAccent: '#3B82F6',
    previewSecondary: '#14B8A6',
    previewGradient: 'linear-gradient(135deg, #090D16 0%, #0F172A 55%, #0B192C 100%)'
  }
];

const DARK_THEME_KEYWORDS = new Set([
  'midnight',
  'dark',
  'night',
  'neon',
  'galaxy',
  'racing',
  'amethyst',
  'obsidian'
]);

export type AppColorThemeId =
  | 'classic'
  | 'rose'
  | 'lavender'
  | 'mint'
  | 'ocean'
  | 'sunset'
  | 'peach'
  | 'berry';

export interface AppColorThemeMetadata {
  id: AppColorThemeId;
  label: string;
  swatch: string;
  secondary: string;
  softLight: string;
  softDark: string;
}

// All swatches maintain >= 5.0:1 contrast with white (#FFFFFF) button/bubble text.
export const APP_COLOR_THEMES: AppColorThemeMetadata[] = [
  { id: 'classic', label: 'Classic', swatch: '#2563EB', secondary: '#0D9488', softLight: '#EFF6FF', softDark: '#13233F' },
  { id: 'rose', label: 'Rose', swatch: '#C81E51', secondary: '#9F1239', softLight: '#FFF1F4', softDark: '#31121D' },
  { id: 'lavender', label: 'Lavender', swatch: '#6D28D9', secondary: '#5B21B6', softLight: '#F5F3FF', softDark: '#22163B' },
  { id: 'mint', label: 'Mint', swatch: '#047857', secondary: '#0F766E', softLight: '#ECFDF5', softDark: '#0F2922' },
  { id: 'ocean', label: 'Ocean', swatch: '#0369A1', secondary: '#0E7490', softLight: '#F0F9FF', softDark: '#0E2638' },
  { id: 'sunset', label: 'Sunset', swatch: '#C2410C', secondary: '#B45309', softLight: '#FFF7ED', softDark: '#311B10' },
  { id: 'peach', label: 'Peach', swatch: '#BA4A33', secondary: '#9A3412', softLight: '#FFF4EE', softDark: '#2E1B16' },
  { id: 'berry', label: 'Berry', swatch: '#86198F', secondary: '#701A75', softLight: '#FDF4FF', softDark: '#2A1330' }
];

const COLOR_THEME_IDS = new Set<string>(APP_COLOR_THEMES.map((c) => c.id));
const COLOR_THEME_STORAGE_KEY = 'kelyx_color_theme';

export function normalizeColorTheme(raw?: string | null): AppColorThemeId {
  const val = String(raw || '').trim().toLowerCase();
  if (COLOR_THEME_IDS.has(val)) return val as AppColorThemeId;
  return 'classic';
}

function readInitialColorTheme(): AppColorThemeId {
  if (typeof window === 'undefined') return 'classic';
  try {
    return normalizeColorTheme(localStorage.getItem(COLOR_THEME_STORAGE_KEY));
  } catch {
    return 'classic';
  }
}

function applyColorThemeToDocument(colorThemeId: AppColorThemeId): void {
  if (typeof window === 'undefined') return;
  const root = window.document.documentElement;
  if (colorThemeId === 'classic') {
    root.removeAttribute('data-color-theme');
  } else {
    root.setAttribute('data-color-theme', colorThemeId);
  }
}

const THEME_STORAGE_KEY = 'wavelink_appearance_theme';
const MODE_STORAGE_KEY = 'wavelink_theme_mode';
const CHRISTMAS_STORAGE_KEY = 'wavelink_christmas_theme';
const CHRISTMAS_SNOW_STORAGE_KEY = 'wavelink_christmas_snow';

// Available until Dec 31, 2026 at 23:59:59.999 in the user's local time (checked on device clock on load, no timer)
export function checkIsChristmasWindowOpen(): boolean {
  const endMs = new Date(2026, 11, 31, 23, 59, 59, 999).getTime();
  return Date.now() <= endMs;
}

function readInitialChristmasFlag(storageKey: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(storageKey) === 'true';
  } catch {
    return false;
  }
}

function applyChristmasToDocument(enabled: boolean, snowEnabled: boolean): void {
  if (typeof window === 'undefined') return;
  const root = window.document.documentElement;
  if (enabled) {
    root.setAttribute('data-christmas', 'true');
  } else {
    root.removeAttribute('data-christmas');
  }
  if (enabled && snowEnabled) {
    root.setAttribute('data-christmas-snow', 'true');
  } else {
    root.removeAttribute('data-christmas-snow');
  }
}

export function isDarkAppearanceTheme(theme?: AppearanceTheme | string | null): boolean {
  if (!theme) return false;
  return DARK_THEME_KEYWORDS.has(String(theme).trim().toLowerCase());
}

export function normalizeAppearanceTheme(raw?: string | null): AppearanceTheme {
  const val = String(raw || '').trim().toLowerCase();
  if (!val) return 'ocean';
  if (DARK_THEME_KEYWORDS.has(val)) return 'midnight';
  return 'ocean';
}

function readInitialTheme(): AppearanceTheme {
  if (typeof window === 'undefined') return 'ocean';
  try {
    const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    if (savedTheme) return normalizeAppearanceTheme(savedTheme);
    const savedMode = localStorage.getItem(MODE_STORAGE_KEY);
    if (savedMode === 'dark') return 'midnight';
  } catch {
    // ignore storage read errors
  }
  return 'ocean';
}

function applyThemeToDocument(resolvedTheme: AppearanceTheme): void {
  if (typeof window === 'undefined') return;
  const root = window.document.documentElement;
  const isDark = isDarkAppearanceTheme(resolvedTheme);

  root.setAttribute('data-theme', isDark ? 'midnight' : 'ocean');
  root.setAttribute('data-theme-mode', isDark ? 'dark' : 'light');
  root.classList.toggle('dark', isDark);

  const metaThemeColor = window.document.querySelector('meta[name="theme-color"]');
  if (metaThemeColor) {
    metaThemeColor.setAttribute('content', isDark ? '#090D16' : '#2563EB');
  }

  const legacyAttrs = [
    'data-has-custom-bg',
    'data-custom-bg-contrast',
    'data-has-theme-mix',
    'data-card-style',
    'data-corner-roundness',
    'data-theme-font',
    'data-chat-bubble-style',
    'data-nav-style'
  ];
  for (const attr of legacyAttrs) {
    root.removeAttribute(attr);
  }

  const legacyVars = [
    '--accent-primary',
    '--accent-readable-text',
    '--accent-contrast-text',
    '--mix-card-radius',
    '--mix-btn-radius',
    '--mix-font-family'
  ];
  for (const cssVar of legacyVars) {
    root.style.removeProperty(cssVar);
  }
}

export interface SaveThemeResult {
  success: boolean;
  error?: string;
}

interface ThemeContextType {
  theme: 'light' | 'dark';
  appearanceTheme: AppearanceTheme;
  previewTheme: AppearanceTheme | null;
  activeTheme: AppearanceTheme;
  isDarkTheme: boolean;
  isSavingTheme: boolean;
  themeSaveError: string | null;
  setAppearanceTheme: (theme: AppearanceTheme) => void;
  setPreviewTheme: (theme: AppearanceTheme | null) => void;
  saveAppearanceTheme: (theme: AppearanceTheme) => Promise<SaveThemeResult>;
  retrySaveTheme: () => Promise<SaveThemeResult>;
  clearThemeSaveError: () => void;
  toggleTheme: () => void;
  isBatterySaver: boolean;
  setBatterySaver: (enabled: boolean) => void;
  toggleBatterySaver: () => void;
  isLiteMode: boolean;
  isAutoLowEffectsDetected: boolean;
  setLiteMode: (enabled: boolean) => void;
  toggleLiteMode: () => void;
  // App accent color theme (8 solid accessible palettes; kept separate from temporary Christmas theme)
  colorTheme: AppColorThemeId;
  saveColorTheme: (colorTheme: AppColorThemeId) => Promise<SaveThemeResult>;
  // Limited-time Christmas theme (available until Dec 31, 2026 23:59:59 local time)
  isChristmasAvailable: boolean;
  isChristmasTheme: boolean;
  setChristmasTheme: (enabled: boolean) => Promise<SaveThemeResult>;
  isFallingSnow: boolean;
  setFallingSnow: (enabled: boolean) => Promise<SaveThemeResult>;
  canShowSnow: boolean;
  // Legacy compatibility stubs (app-wide custom UI themes removed; per-chat themes remain in ChatThemePickerModal)
  customBackground: CustomAppBackground | null;
  customBackgroundHistory: CustomBackgroundHistoryItem[];
  activeCustomBackground: CustomAppBackground | null;
  isCustomBackgroundActive: boolean;
  customBgContrast: 'light' | 'dark' | null;
  isDataSaverBlockingCustomBg: boolean;
  customBgLoadFailed: boolean;
  isSavingCustomBg: boolean;
  customThemeMix: CustomThemeMix | null;
  previewThemeMix: CustomThemeMix | null;
  activeThemeMix: CustomThemeMix | null;
  savedThemeMixes: SavedThemeMix[];
  sharedThemeMixCandidate: CustomThemeMix | null;
  isSavingThemeMix: boolean;
}

export function detectSlowPhoneForLowEffects(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return true;
    }
    const nav = navigator as any;
    if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4) {
      return true;
    }
    if (
      typeof nav.hardwareConcurrency === 'number' &&
      nav.hardwareConcurrency > 0 &&
      nav.hardwareConcurrency <= 4
    ) {
      return true;
    }
    const conn = nav.connection || nav.mozConnection || nav.webkitConnection;
    if (conn) {
      if (conn.saveData === true) return true;
      if (
        typeof conn.effectiveType === 'string' &&
        ['slow-2g', '2g', '3g'].includes(conn.effectiveType.toLowerCase())
      ) {
        return true;
      }
    }
  } catch {
    // ignore hardware inspection errors
  }
  return false;
}

const noop = () => {};
const okAsync = async (): Promise<SaveThemeResult> => ({ success: true });

const ThemeContext = createContext<ThemeContextType>({
  theme: 'light',
  appearanceTheme: 'ocean',
  previewTheme: null,
  activeTheme: 'ocean',
  isDarkTheme: false,
  isSavingTheme: false,
  themeSaveError: null,
  setAppearanceTheme: noop,
  setPreviewTheme: noop,
  saveAppearanceTheme: okAsync,
  retrySaveTheme: okAsync,
  clearThemeSaveError: noop,
  toggleTheme: noop,
  isBatterySaver: false,
  setBatterySaver: noop,
  toggleBatterySaver: noop,
  isLiteMode: false,
  isAutoLowEffectsDetected: false,
  setLiteMode: noop,
  toggleLiteMode: noop,
  colorTheme: 'classic',
  saveColorTheme: okAsync,
  isChristmasAvailable: false,
  isChristmasTheme: false,
  setChristmasTheme: okAsync,
  isFallingSnow: false,
  setFallingSnow: okAsync,
  canShowSnow: false,
  customBackground: null,
  customBackgroundHistory: [],
  activeCustomBackground: null,
  isCustomBackgroundActive: false,
  customBgContrast: null,
  isDataSaverBlockingCustomBg: false,
  customBgLoadFailed: false,
  isSavingCustomBg: false,
  customThemeMix: null,
  previewThemeMix: null,
  activeThemeMix: null,
  savedThemeMixes: [],
  sharedThemeMixCandidate: null,
  isSavingThemeMix: false
});

export const useTheme = () => useContext(ThemeContext);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isAutoLowEffectsDetected] = useState<boolean>(() => detectSlowPhoneForLowEffects());
  // Checked once on app open using device clock (no timer/interval)
  const [isChristmasAvailable] = useState<boolean>(() => checkIsChristmasWindowOpen());
  const [christmasThemePref, setChristmasThemePref] = useState<boolean>(() =>
    checkIsChristmasWindowOpen() ? readInitialChristmasFlag(CHRISTMAS_STORAGE_KEY) : false
  );
  const [fallingSnowPref, setFallingSnowPref] = useState<boolean>(() =>
    checkIsChristmasWindowOpen() ? readInitialChristmasFlag(CHRISTMAS_SNOW_STORAGE_KEY) : false
  );
  const [appearanceTheme, setAppearanceThemeState] = useState<AppearanceTheme>(() =>
    readInitialTheme()
  );
  const [colorTheme, setColorThemeState] = useState<AppColorThemeId>(() =>
    readInitialColorTheme()
  );
  const [previewTheme, setPreviewThemeState] = useState<AppearanceTheme | null>(null);
  const [isSavingTheme, setIsSavingTheme] = useState(false);
  const [themeSaveError, setThemeSaveError] = useState<string | null>(null);

  const [isBatterySaver, setIsBatterySaverState] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const manualOverride = localStorage.getItem('wavelink_lite_mode_manual');
      if (manualOverride === 'true' || manualOverride === 'false') {
        return manualOverride === 'true';
      }
      const savedLite = localStorage.getItem('wavelink_lite_mode');
      const savedBattery = localStorage.getItem('wavelink_battery_saver');
      if (savedLite === 'true' || savedBattery === 'true') {
        return true;
      }
      return detectSlowPhoneForLowEffects();
    }
    return false;
  });

  const activeTheme = useMemo(
    () => normalizeAppearanceTheme(previewTheme || appearanceTheme),
    [previewTheme, appearanceTheme]
  );
  const isDarkTheme = useMemo(() => isDarkAppearanceTheme(activeTheme), [activeTheme]);

  const prefersReducedMotion = useMemo(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  }, []);

  const canShowSnow = useMemo(
    () => !prefersReducedMotion && !isAutoLowEffectsDetected && !isBatterySaver && !isDataSaverEnabled(),
    [prefersReducedMotion, isAutoLowEffectsDetected, isBatterySaver]
  );
  const isChristmasTheme = isChristmasAvailable && christmasThemePref;
  const isFallingSnow = isChristmasTheme && fallingSnowPref && canShowSnow;

  // Apply light/dark attributes and classes immediately whenever theme changes
  useEffect(() => {
    applyThemeToDocument(activeTheme);
  }, [activeTheme]);

  // Apply app color theme attribute immediately whenever colorTheme changes
  useEffect(() => {
    applyColorThemeToDocument(colorTheme);
  }, [colorTheme]);

  // Apply/remove Christmas attributes cleanly (and force cleanup if expired)
  useEffect(() => {
    if (!isChristmasAvailable && christmasThemePref) {
      setChristmasThemePref(false);
      setFallingSnowPref(false);
      try {
        localStorage.removeItem(CHRISTMAS_STORAGE_KEY);
        localStorage.removeItem(CHRISTMAS_SNOW_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
    applyChristmasToDocument(isChristmasTheme, isFallingSnow);
  }, [isChristmasAvailable, isChristmasTheme, isFallingSnow, christmasThemePref]);

  // Load saved appearanceTheme and Christmas preference from signed-in user's profile
  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged(async (user) => {
      if (!user) return;
      try {
        const hasLocalChoice = Boolean(localStorage.getItem(THEME_STORAGE_KEY));
        const hasLocalColor = localStorage.getItem(COLOR_THEME_STORAGE_KEY) !== null;
        const hasLocalChristmas = localStorage.getItem(CHRISTMAS_STORAGE_KEY) !== null;
        if (hasLocalChoice && hasLocalColor && hasLocalChristmas) return;
        const snap = await getDoc(doc(db, 'users', user.uid));
        const data = snap.data();
        if (!hasLocalChoice) {
          const remoteRaw = data?.appearanceTheme;
          if (typeof remoteRaw === 'string' && remoteRaw.trim()) {
            const normalized = normalizeAppearanceTheme(remoteRaw);
            setAppearanceThemeState(normalized);
            localStorage.setItem(THEME_STORAGE_KEY, normalized);
            localStorage.setItem(MODE_STORAGE_KEY, isDarkAppearanceTheme(normalized) ? 'dark' : 'light');
          }
        }
        if (!hasLocalColor && typeof data?.accentColorTheme === 'string' && data.accentColorTheme.trim()) {
          const normalizedColor = normalizeColorTheme(data.accentColorTheme);
          setColorThemeState(normalizedColor);
          localStorage.setItem(COLOR_THEME_STORAGE_KEY, normalizedColor);
          applyColorThemeToDocument(normalizedColor);
        }
        if (isChristmasAvailable && !hasLocalChristmas && typeof data?.christmasThemeEnabled === 'boolean') {
          setChristmasThemePref(data.christmasThemeEnabled);
          localStorage.setItem(CHRISTMAS_STORAGE_KEY, data.christmasThemeEnabled ? 'true' : 'false');
          if (typeof data?.christmasSnowEnabled === 'boolean') {
            setFallingSnowPref(data.christmasSnowEnabled);
            localStorage.setItem(CHRISTMAS_SNOW_STORAGE_KEY, data.christmasSnowEnabled ? 'true' : 'false');
          }
        }
      } catch {
        // non-fatal
      }
    });
    return () => unsubscribe();
  }, [isChristmasAvailable]);

  useEffect(() => {
    const root = window.document.documentElement;
    if (isBatterySaver) {
      root.setAttribute('data-battery-saver', 'true');
      root.setAttribute('data-lite-mode', 'true');
      root.setAttribute('data-low-effects', 'true');
    } else {
      root.removeAttribute('data-battery-saver');
      root.removeAttribute('data-lite-mode');
      root.removeAttribute('data-low-effects');
    }
    try {
      localStorage.setItem('wavelink_battery_saver', isBatterySaver ? 'true' : 'false');
      localStorage.setItem('wavelink_lite_mode', isBatterySaver ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
  }, [isBatterySaver]);

  const persistLocalTheme = useCallback((normalized: AppearanceTheme) => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, normalized);
      localStorage.setItem(
        MODE_STORAGE_KEY,
        isDarkAppearanceTheme(normalized) ? 'dark' : 'light'
      );
    } catch {
      // ignore storage errors
    }
  }, []);

  const setAppearanceTheme = useCallback(
    (nextTheme: AppearanceTheme) => {
      const normalized = normalizeAppearanceTheme(nextTheme);
      setAppearanceThemeState(normalized);
      setPreviewThemeState(null);
      persistLocalTheme(normalized);
      applyThemeToDocument(normalized);
    },
    [persistLocalTheme]
  );

  const setPreviewTheme = useCallback((nextPreview: AppearanceTheme | null) => {
    setPreviewThemeState(nextPreview ? normalizeAppearanceTheme(nextPreview) : null);
  }, []);

  const saveAppearanceTheme = useCallback(
    async (nextTheme: AppearanceTheme): Promise<SaveThemeResult> => {
      const normalized = normalizeAppearanceTheme(nextTheme);
      setAppearanceThemeState(normalized);
      setPreviewThemeState(null);
      setThemeSaveError(null);
      persistLocalTheme(normalized);
      applyThemeToDocument(normalized);

      const user = auth.currentUser;
      if (!user) {
        return { success: true };
      }

      setIsSavingTheme(true);
      try {
        await setDoc(
          doc(db, 'users', user.uid),
          cleanFirestoreData({
            appearanceTheme: normalized,
            updatedAt: new Date().toISOString()
          }),
          { merge: true }
        );
        return { success: true };
      } catch (err: any) {
        const msg = err?.message || 'Could not sync theme preference to cloud';
        setThemeSaveError(msg);
        return { success: true, error: msg };
      } finally {
        setIsSavingTheme(false);
      }
    },
    [persistLocalTheme]
  );

  const retrySaveTheme = useCallback(async (): Promise<SaveThemeResult> => {
    return saveAppearanceTheme(appearanceTheme);
  }, [appearanceTheme, saveAppearanceTheme]);

  const clearThemeSaveError = useCallback(() => {
    setThemeSaveError(null);
  }, []);

  const toggleTheme = useCallback(() => {
    const next: AppearanceTheme = isDarkAppearanceTheme(appearanceTheme) ? 'ocean' : 'midnight';
    void saveAppearanceTheme(next);
  }, [appearanceTheme, saveAppearanceTheme]);

  const setBatterySaver = useCallback((enabled: boolean) => {
    setIsBatterySaverState(enabled);
    try {
      localStorage.setItem('wavelink_lite_mode_manual', enabled ? 'true' : 'false');
    } catch {
      // ignore
    }
  }, []);

  const toggleBatterySaver = useCallback(() => {
    setIsBatterySaverState((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('wavelink_lite_mode_manual', next ? 'true' : 'false');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const saveColorTheme = useCallback(async (nextId: AppColorThemeId): Promise<SaveThemeResult> => {
    const normalized = normalizeColorTheme(nextId);
    applyColorThemeToDocument(normalized);
    setColorThemeState(normalized);
    setThemeSaveError(null);
    try {
      localStorage.setItem(COLOR_THEME_STORAGE_KEY, normalized);
    } catch {
      // ignore storage errors
    }

    const user = auth.currentUser;
    if (!user) return { success: true };

    setIsSavingTheme(true);
    try {
      await setDoc(
        doc(db, 'users', user.uid),
        cleanFirestoreData({
          accentColorTheme: normalized,
          updatedAt: new Date().toISOString()
        }),
        { merge: true }
      );
      return { success: true };
    } catch (err: any) {
      const msg = err?.message || 'Could not sync color theme to cloud';
      setThemeSaveError(msg);
      return { success: true, error: msg };
    } finally {
      setIsSavingTheme(false);
    }
  }, []);

  const setChristmasTheme = useCallback(
    async (enabled: boolean): Promise<SaveThemeResult> => {
      const nextEnabled = isChristmasAvailable && Boolean(enabled);
      setChristmasThemePref(nextEnabled);
      if (!nextEnabled) {
        setFallingSnowPref(false);
      }
      try {
        localStorage.setItem(CHRISTMAS_STORAGE_KEY, nextEnabled ? 'true' : 'false');
        if (!nextEnabled) {
          localStorage.setItem(CHRISTMAS_SNOW_STORAGE_KEY, 'false');
        }
      } catch {
        // ignore storage errors
      }
      applyChristmasToDocument(nextEnabled, nextEnabled && fallingSnowPref && canShowSnow);

      const user = auth.currentUser;
      if (!user) return { success: true };

      setIsSavingTheme(true);
      try {
        const payload: Record<string, any> = {
          christmasThemeEnabled: nextEnabled,
          updatedAt: new Date().toISOString()
        };
        if (!nextEnabled) payload.christmasSnowEnabled = false;
        await setDoc(doc(db, 'users', user.uid), cleanFirestoreData(payload), { merge: true });
        return { success: true };
      } catch (err: any) {
        const msg = err?.message || 'Could not sync theme preference to cloud';
        setThemeSaveError(msg);
        return { success: true, error: msg };
      } finally {
        setIsSavingTheme(false);
      }
    },
    [isChristmasAvailable, fallingSnowPref, canShowSnow]
  );

  const setFallingSnow = useCallback(
    async (enabled: boolean): Promise<SaveThemeResult> => {
      const nextSnow = isChristmasTheme && canShowSnow && Boolean(enabled);
      setFallingSnowPref(nextSnow);
      try {
        localStorage.setItem(CHRISTMAS_SNOW_STORAGE_KEY, nextSnow ? 'true' : 'false');
      } catch {
        // ignore storage errors
      }
      applyChristmasToDocument(isChristmasTheme, nextSnow);

      const user = auth.currentUser;
      if (!user) return { success: true };

      try {
        await setDoc(
          doc(db, 'users', user.uid),
          cleanFirestoreData({
            christmasSnowEnabled: nextSnow,
            updatedAt: new Date().toISOString()
          }),
          { merge: true }
        );
        return { success: true };
      } catch {
        return { success: true };
      }
    },
    [isChristmasTheme, canShowSnow]
  );

  const themeContextValue = useMemo<ThemeContextType>(
    () => ({
      theme: isDarkTheme ? 'dark' : 'light',
      appearanceTheme,
      previewTheme,
      activeTheme,
      isDarkTheme,
      isSavingTheme,
      themeSaveError,
      setAppearanceTheme,
      setPreviewTheme,
      saveAppearanceTheme,
      retrySaveTheme,
      clearThemeSaveError,
      toggleTheme,
      isBatterySaver,
      setBatterySaver,
      toggleBatterySaver,
      isLiteMode: isBatterySaver,
      isAutoLowEffectsDetected,
      setLiteMode: setBatterySaver,
      toggleLiteMode: toggleBatterySaver,
      colorTheme,
      saveColorTheme,
      isChristmasAvailable,
      isChristmasTheme,
      setChristmasTheme,
      isFallingSnow,
      setFallingSnow,
      canShowSnow,
      customBackground: null,
      customBackgroundHistory: [],
      activeCustomBackground: null,
      isCustomBackgroundActive: false,
      customBgContrast: null,
      isDataSaverBlockingCustomBg: false,
      customBgLoadFailed: false,
      isSavingCustomBg: false,
      customThemeMix: null,
      previewThemeMix: null,
      activeThemeMix: null,
      savedThemeMixes: [],
      sharedThemeMixCandidate: null,
      isSavingThemeMix: false
    }),
    [
      isDarkTheme,
      appearanceTheme,
      previewTheme,
      activeTheme,
      isSavingTheme,
      themeSaveError,
      setAppearanceTheme,
      setPreviewTheme,
      saveAppearanceTheme,
      retrySaveTheme,
      clearThemeSaveError,
      toggleTheme,
      isBatterySaver,
      isAutoLowEffectsDetected,
      setBatterySaver,
      toggleBatterySaver,
      colorTheme,
      saveColorTheme,
      isChristmasAvailable,
      isChristmasTheme,
      setChristmasTheme,
      isFallingSnow,
      setFallingSnow,
      canShowSnow
    ]
  );

  return <ThemeContext.Provider value={themeContextValue}>{children}</ThemeContext.Provider>;
};
