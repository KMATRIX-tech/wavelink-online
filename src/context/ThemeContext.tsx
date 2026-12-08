import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo
} from 'react';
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
    description: 'WaveLink default — crisp ocean breeze with signature blue & teal waves',
    descriptionSw: 'Chaguo kuu la WaveLink — rangi za buluu na kijani cha bahari',
    emoji: '🌊',
    isDark: false,
    proOnly: false,
    previewBg: '#F0F7FF',
    previewCard: '#FFFFFF',
    previewText: '#0F172A',
    previewAccent: '#2563EB',
    previewSecondary: '#0D9488',
    previewGradient: 'linear-gradient(135deg, #E0F2FE 0%, #F0FDFA 55%, #EFF6FF 100%)'
  }
];

export function isDarkAppearanceTheme(_theme?: AppearanceTheme): boolean {
  return false;
}

export function normalizeAppearanceTheme(_raw?: string | null): AppearanceTheme {
  return 'ocean';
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

  // Lock global app shell to the clean light Ocean default and strip any legacy custom UI theme flags
  useEffect(() => {
    const root = window.document.documentElement;
    root.setAttribute('data-theme', 'ocean');
    root.setAttribute('data-theme-mode', 'light');
    root.classList.remove('dark');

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
  }, []);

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

  const themeContextValue = useMemo<ThemeContextType>(
    () => ({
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
      isBatterySaver,
      setBatterySaver,
      toggleBatterySaver,
      isLiteMode: isBatterySaver,
      isAutoLowEffectsDetected,
      setLiteMode: setBatterySaver,
      toggleLiteMode: toggleBatterySaver,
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
    [isBatterySaver, isAutoLowEffectsDetected, setBatterySaver, toggleBatterySaver]
  );

  return <ThemeContext.Provider value={themeContextValue}>{children}</ThemeContext.Provider>;
};
