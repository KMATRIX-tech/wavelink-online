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

const THEME_STORAGE_KEY = 'wavelink_appearance_theme';
const MODE_STORAGE_KEY = 'wavelink_theme_mode';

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
  const [appearanceTheme, setAppearanceThemeState] = useState<AppearanceTheme>(() =>
    readInitialTheme()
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

  // Apply light/dark attributes and classes immediately whenever theme changes
  useEffect(() => {
    applyThemeToDocument(activeTheme);
  }, [activeTheme]);

  // Load saved appearanceTheme from signed-in user's profile if local preference wasn't explicitly set yet
  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged(async (user) => {
      if (!user) return;
      try {
        const hasLocalChoice = Boolean(localStorage.getItem(THEME_STORAGE_KEY));
        if (hasLocalChoice) return;
        const snap = await getDoc(doc(db, 'users', user.uid));
        const remoteRaw = snap.data()?.appearanceTheme;
        if (typeof remoteRaw === 'string' && remoteRaw.trim()) {
          const normalized = normalizeAppearanceTheme(remoteRaw);
          setAppearanceThemeState(normalized);
          localStorage.setItem(THEME_STORAGE_KEY, normalized);
          localStorage.setItem(MODE_STORAGE_KEY, isDarkAppearanceTheme(normalized) ? 'dark' : 'light');
        }
      } catch {
        // non-fatal
      }
    });
    return () => unsubscribe();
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
      toggleBatterySaver
    ]
  );

  return <ThemeContext.Provider value={themeContextValue}>{children}</ThemeContext.Provider>;
};
