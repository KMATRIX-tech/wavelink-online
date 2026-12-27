export type ChatThemeKind = 'default' | 'preset' | 'photo';

export interface ChatThemeConfig {
  chatId: string;
  kind: ChatThemeKind;
  presetId?: string;
  /** Compressed JPEG data URL (<= 1080px wide), stored strictly in local IndexedDB. */
  photoDataUrl?: string;
  /** Average luminance of the wallpaper image (0 = black, 1 = white). */
  brightness?: number;
  /** Scrim dim opacity from 0 to 0.85. */
  dim: number;
  /** Optional background blur toggle (off by default). */
  blur: boolean;
  updatedAt: number;
}

export interface ChatWallpaperPreset {
  id: string;
  label: string;
  /** Background CSS color. */
  bgColor: string;
  /** Optional lightweight repeating CSS pattern (no external images). */
  patternCss?: string;
  backgroundSize?: string;
  /** Approximate perceived brightness 0..1 for automatic text/pill contrast. */
  brightness: number;
}

export const CHAT_WALLPAPER_PRESETS: ChatWallpaperPreset[] = [
  {
    id: 'midnight-solid',
    label: 'Midnight',
    bgColor: '#0F172A',
    brightness: 0.08
  },
  {
    id: 'soft-sand',
    label: 'Soft Sand',
    bgColor: '#F5EFE6',
    brightness: 0.92
  },
  {
    id: 'ocean-dots',
    label: 'Ocean Dots',
    bgColor: '#E0F2FE',
    patternCss:
      'radial-gradient(rgba(3, 105, 161, 0.22) 1.5px, transparent 1.5px)',
    backgroundSize: '20px 20px',
    brightness: 0.88
  },
  {
    id: 'sage-grid',
    label: 'Sage Grid',
    bgColor: '#E6F4EA',
    patternCss:
      'linear-gradient(to right, rgba(4, 120, 87, 0.1) 1px, transparent 1px), linear-gradient(to bottom, rgba(4, 120, 87, 0.1) 1px, transparent 1px)',
    backgroundSize: '22px 22px',
    brightness: 0.89
  },
  {
    id: 'blush-stripes',
    label: 'Blush',
    bgColor: '#FCE7F0',
    patternCss:
      'repeating-linear-gradient(45deg, rgba(190, 18, 60, 0.06) 0px, rgba(190, 18, 60, 0.06) 8px, transparent 8px, transparent 16px)',
    brightness: 0.89
  },
  {
    id: 'lavender-weave',
    label: 'Lavender',
    bgColor: '#EDE9FE',
    patternCss:
      'radial-gradient(circle at 8px 8px, rgba(109, 40, 217, 0.16) 1.5px, transparent 1.5px), radial-gradient(circle at 20px 20px, rgba(109, 40, 217, 0.12) 1.5px, transparent 1.5px)',
    backgroundSize: '24px 24px',
    brightness: 0.87
  },
  {
    id: 'charcoal-grid',
    label: 'Charcoal',
    bgColor: '#18181B',
    patternCss:
      'linear-gradient(to right, rgba(255, 255, 255, 0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(255, 255, 255, 0.06) 1px, transparent 1px)',
    backgroundSize: '24px 24px',
    brightness: 0.09
  },
  {
    id: 'forest-dots',
    label: 'Forest',
    bgColor: '#112A22',
    patternCss:
      'radial-gradient(rgba(167, 243, 208, 0.16) 1.25px, transparent 1.25px)',
    backgroundSize: '18px 18px',
    brightness: 0.12
  }
];

export const DEFAULT_CHAT_THEME_CONFIG = (chatId: string): ChatThemeConfig => ({
  chatId,
  kind: 'default',
  dim: 0.35,
  blur: false,
  updatedAt: Date.now()
});

const DB_NAME = 'kelyx_chat_themes_db';
const DB_VERSION = 1;
const STORE_NAME = 'themes';

function openThemesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('Device storage (IndexedDB) is not available.'));
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'chatId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open chat theme storage.'));
  });
}

export async function loadChatTheme(chatId: string): Promise<ChatThemeConfig | null> {
  if (!chatId) return null;
  try {
    const db = await openThemesDb();
    return await new Promise<ChatThemeConfig | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(chatId);
      req.onsuccess = () => {
        const res = req.result as ChatThemeConfig | undefined;
        resolve(res && res.kind !== 'default' ? res : null);
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function saveChatTheme(config: ChatThemeConfig): Promise<void> {
  if (!config.chatId) return;
  const db = await openThemesDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    if (config.kind === 'default') {
      tx.objectStore(STORE_NAME).delete(config.chatId);
    } else {
      tx.objectStore(STORE_NAME).put({
        ...config,
        updatedAt: Date.now()
      });
    }
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Could not save chat theme on this device.'));
    };
  });
}

export async function resetChatTheme(chatId: string): Promise<void> {
  if (!chatId) return;
  try {
    const db = await openThemesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(chatId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // non-fatal
  }
}

export function getPresetById(presetId?: string): ChatWallpaperPreset | null {
  if (!presetId) return null;
  return CHAT_WALLPAPER_PRESETS.find((p) => p.id === presetId) || null;
}

/**
 * Resizes a phone image to at most 1080px wide, compresses it to JPEG,
 * and measures average luminance (0..1) so text colors stay readable.
 * Stored strictly on this device in IndexedDB — never uploaded.
 */
export async function processPhoneWallpaper(
  file: File
): Promise<{ dataUrl: string; brightness: number }> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image.'));
      el.src = objectUrl;
    });

    const maxWidth = 1080;
    const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
    const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
    const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas is not available on this device.');
    }

    // Solid dark base avoids transparent pixels turning muddy
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);

    // Sample on a tiny canvas for fast brightness measurement on low-end phones
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 32;
    sampleCanvas.height = 32;
    const sCtx = sampleCanvas.getContext('2d');
    let brightness = 0.45;
    if (sCtx) {
      sCtx.drawImage(canvas, 0, 0, 32, 32);
      const { data } = sCtx.getImageData(0, 0, 32, 32);
      let total = 0;
      const count = data.length / 4;
      for (let i = 0; i < data.length; i += 4) {
        total += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      }
      brightness = Math.min(1, Math.max(0, total / (count * 255)));
    }

    return { dataUrl, brightness };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Parses a #rgb / #rrggbb / rgb(...) string and returns #FFFFFF or #111827
 * for strongest contrast.
 */
export function getContrastTextColor(cssColor: string): '#FFFFFF' | '#111827' {
  if (!cssColor) return '#FFFFFF';
  const raw = cssColor.trim();
  let r = 37;
  let g = 99;
  let b = 235;

  if (raw.startsWith('#')) {
    let hex = raw.slice(1);
    if (hex.length === 3) {
      hex = hex
        .split('')
        .map((c) => c + c)
        .join('');
    }
    if (hex.length === 6) {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
    }
  } else {
    const match = raw.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
    if (match) {
      r = Number(match[1]);
      g = Number(match[2]);
      b = Number(match[3]);
    }
  }

  const toLinear = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  const contrastWhite = 1.05 / (lum + 0.05);
  const contrastDark = (lum + 0.05) / 0.057;
  return contrastWhite >= contrastDark ? '#FFFFFF' : '#111827';
}

export function readCurrentAccentColor(): string {
  if (typeof window === 'undefined') return '#2563EB';
  try {
    const val = getComputedStyle(document.documentElement)
      .getPropertyValue('--accent-primary')
      .trim();
    return val || '#2563EB';
  } catch {
    return '#2563EB';
  }
}

/**
 * Computes effective wallpaper brightness after the dim scrim (black scrim)
 * so floating labels (date pills, system notices, timestamps) always remain crisp.
 */
export function isEffectiveWallpaperDark(
  config: ChatThemeConfig | null,
  fallbackIsDarkMode: boolean
): boolean {
  if (!config || config.kind === 'default') return fallbackIsDarkMode;
  const preset = config.kind === 'preset' ? getPresetById(config.presetId) : null;
  const baseBrightness =
    config.kind === 'photo'
      ? typeof config.brightness === 'number'
        ? config.brightness
        : 0.5
      : preset
      ? preset.brightness
      : fallbackIsDarkMode
      ? 0.1
      : 0.9;
  const dim = Math.min(0.85, Math.max(0, config.dim ?? 0));
  // Effective brightness after a dark scrim overlay
  const effective = baseBrightness * (1 - dim);
  return effective < 0.52;
}
