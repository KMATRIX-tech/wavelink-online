import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ImagePlus, RotateCcw, X } from 'lucide-react';
import {
  CHAT_WALLPAPER_PRESETS,
  ChatThemeConfig,
  DEFAULT_CHAT_THEME_CONFIG,
  getContrastTextColor,
  getPresetById,
  isEffectiveWallpaperDark,
  processPhoneWallpaper,
  readCurrentAccentColor,
  resetChatTheme,
  saveChatTheme
} from '../utils/chatThemeStorage';
import { useTheme } from '../context/ThemeContext';

interface ChatThemeModalProps {
  isOpen: boolean;
  chatId: string;
  currentConfig: ChatThemeConfig | null;
  onClose: () => void;
  onApply: (next: ChatThemeConfig | null) => void;
}

export const ChatThemeModal: React.FC<ChatThemeModalProps> = ({
  isOpen,
  chatId,
  currentConfig,
  onClose,
  onApply
}) => {
  const { isDarkTheme, isChristmasTheme } = useTheme();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState<ChatThemeConfig>(() =>
    currentConfig ? { ...currentConfig } : DEFAULT_CHAT_THEME_CONFIG(chatId)
  );
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setDraft(currentConfig ? { ...currentConfig } : DEFAULT_CHAT_THEME_CONFIG(chatId));
    setErrorMsg(null);
  }, [isOpen, chatId, currentConfig]);

  if (!isOpen || typeof document === 'undefined') return null;

  const accentColor = readCurrentAccentColor();
  const ownBubbleText = getContrastTextColor(accentColor);
  const activePreset = draft.kind === 'preset' ? getPresetById(draft.presetId) : null;
  const effectiveDark = isEffectiveWallpaperDark(draft, isDarkTheme);

  const handlePickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setIsProcessing(true);
    try {
      const { dataUrl, brightness } = await processPhoneWallpaper(file);
      // Pick a sensible starting dim so bright photos never wash out chat text
      const suggestedDim = brightness > 0.65 ? 0.45 : brightness > 0.4 ? 0.35 : 0.25;
      setDraft({
        chatId,
        kind: 'photo',
        photoDataUrl: dataUrl,
        brightness,
        dim: suggestedDim,
        blur: false,
        updatedAt: Date.now()
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load that picture.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSave = async () => {
    setErrorMsg(null);
    setIsSaving(true);
    try {
      if (draft.kind === 'default') {
        await resetChatTheme(chatId);
        onApply(null);
      } else {
        await saveChatTheme(draft);
        onApply({ ...draft });
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save chat theme.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = async () => {
    setErrorMsg(null);
    setIsSaving(true);
    try {
      await resetChatTheme(chatId);
      setDraft(DEFAULT_CHAT_THEME_CONFIG(chatId));
      onApply(null);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not reset theme.');
    } finally {
      setIsSaving(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9998] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Chat theme"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[92dvh] rounded-t-3xl sm:rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-base font-extrabold text-[var(--text-primary)]">Chat theme</h3>
            <p className="text-xs text-[var(--text-secondary)]">Only you see this</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat theme"
            className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* Live preview */}
          <div className="relative rounded-2xl border border-[var(--border-hairline)] overflow-hidden h-36 flex flex-col justify-center gap-2 px-3 py-3">
            {/* Wallpaper layer */}
            {draft.kind === 'photo' && draft.photoDataUrl ? (
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-center bg-cover"
                style={{
                  backgroundImage: `url(${draft.photoDataUrl})`,
                  filter: draft.blur ? 'blur(8px)' : 'none',
                  transform: draft.blur ? 'scale(1.08)' : 'none'
                }}
              />
            ) : activePreset ? (
              <div
                aria-hidden="true"
                className="absolute inset-0"
                style={{
                  backgroundColor: activePreset.bgColor,
                  backgroundImage: activePreset.patternCss || 'none',
                  backgroundSize: activePreset.backgroundSize || 'auto',
                  filter: draft.blur ? 'blur(6px)' : 'none',
                  transform: draft.blur ? 'scale(1.06)' : 'none'
                }}
              />
            ) : (
              <div
                aria-hidden="true"
                className="absolute inset-0"
                style={{ backgroundColor: 'var(--bg-surface)' }}
              />
            )}

            {/* Dim overlay */}
            {draft.kind !== 'default' && (
              <div
                aria-hidden="true"
                className="absolute inset-0"
                style={{ backgroundColor: `rgba(0, 0, 0, ${draft.dim})` }}
              />
            )}

            {/* Preview date pill */}
            <div className="relative z-10 flex justify-center">
              <span
                className="px-2.5 py-0.5 rounded-full text-[10px] font-bold"
                style={{
                  backgroundColor: effectiveDark ? 'rgba(15, 23, 42, 0.78)' : 'rgba(255, 255, 255, 0.88)',
                  color: effectiveDark ? '#F8FAFC' : '#0F172A'
                }}
              >
                Today
              </span>
            </div>

            {/* Preview incoming bubble (solid high-contrast surface) */}
            <div className="relative z-10 flex justify-start">
              <div
                className="px-3 py-1.5 rounded-2xl rounded-bl-sm text-xs font-semibold shadow-xs border"
                style={{
                  backgroundColor: isDarkTheme ? '#1E293B' : '#FFFFFF',
                  color: isDarkTheme ? '#F8FAFC' : '#0F172A',
                  borderColor: isDarkTheme ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.12)'
                }}
              >
                Hey! How is it going?
              </div>
            </div>

            {/* Preview outgoing bubble (solid accent color with auto contrast text) */}
            <div className="relative z-10 flex justify-end">
              <div
                className="px-3 py-1.5 rounded-2xl rounded-br-sm text-xs font-semibold shadow-xs"
                style={{
                  backgroundColor: accentColor,
                  color: ownBubbleText
                }}
              >
                Looks crisp and readable
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="px-3.5 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs font-semibold text-rose-600 dark:text-rose-400">
              {errorMsg}
            </div>
          )}

          {/* 8 Built-in wallpapers */}
          <div className="space-y-2.5">
            <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--text-secondary)]">
              Built-in wallpapers
            </p>
            <div className="grid grid-cols-4 gap-2.5">
              {CHAT_WALLPAPER_PRESETS.map((preset) => {
                const selected = draft.kind === 'preset' && draft.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        chatId,
                        kind: 'preset',
                        presetId: preset.id,
                        brightness: preset.brightness,
                        photoDataUrl: undefined,
                        dim: prev.kind === 'default' ? 0.1 : prev.dim
                      }))
                    }
                    className={`flex flex-col items-center gap-1 cursor-pointer group`}
                  >
                    <span
                      className={`relative w-full h-14 rounded-2xl border-2 flex items-center justify-center transition ${
                        selected
                          ? 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/30'
                          : 'border-[var(--border-hairline)]'
                      }`}
                      style={{
                        backgroundColor: preset.bgColor,
                        backgroundImage: preset.patternCss || 'none',
                        backgroundSize: preset.backgroundSize || 'auto'
                      }}
                    >
                      {selected && (
                        <span
                          className="w-6 h-6 rounded-full flex items-center justify-center shadow-xs"
                          style={{ backgroundColor: accentColor, color: ownBubbleText }}
                        >
                          <Check size={14} strokeWidth={2.8} />
                        </span>
                      )}
                    </span>
                    <span className="text-[11px] font-bold text-[var(--text-primary)] truncate max-w-full">
                      {preset.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Choose from my phone */}
          <div className="space-y-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handlePickPhoto}
            />
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => fileInputRef.current?.click()}
              className="w-full px-4 py-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm font-extrabold text-[var(--text-primary)] flex items-center justify-center gap-2 hover:opacity-90 cursor-pointer disabled:opacity-60"
            >
              <ImagePlus size={18} style={{ color: 'var(--accent-primary)' }} />
              <span>{isProcessing ? 'Preparing image...' : 'Choose from my phone'}</span>
            </button>
            <p className="text-[11px] text-[var(--text-secondary)] text-center">
              Only you see this. Saved only on this device (resized to max 1080px).
            </p>
          </div>

          {/* Dim slider & Blur toggle */}
          {draft.kind !== 'default' && (
            <div className="space-y-4 pt-2 border-t border-[var(--border-hairline)]">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-extrabold">
                  <label htmlFor="chat-theme-dim-slider" className="text-[var(--text-primary)]">
                    Dim
                  </label>
                  <span className="text-[var(--text-secondary)] tabular-nums">
                    {Math.round(draft.dim * 100)}%
                  </span>
                </div>
                <input
                  id="chat-theme-dim-slider"
                  type="range"
                  min={0}
                  max={85}
                  step={5}
                  value={Math.round(draft.dim * 100)}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      dim: Number(e.target.value) / 100
                    }))
                  }
                  className="w-full cursor-pointer"
                  style={{ accentColor }}
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-extrabold text-[var(--text-primary)]">Blur</p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Soften the wallpaper behind messages (off by default)
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.blur}
                  onClick={() => setDraft((prev) => ({ ...prev, blur: !prev.blur }))}
                  className="relative w-12 h-7 rounded-full transition-colors shrink-0 cursor-pointer"
                  style={{
                    backgroundColor: draft.blur
                      ? isChristmasTheme
                        ? '#B3122A'
                        : accentColor
                      : isDarkTheme
                      ? '#334155'
                      : '#CBD5E1'
                  }}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                      draft.blur ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            disabled={isSaving}
            onClick={handleReset}
            className="px-3.5 py-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-xs font-extrabold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90 disabled:opacity-50"
          >
            <RotateCcw size={14} />
            <span>Reset to default</span>
          </button>
          <button
            type="button"
            disabled={isSaving || isProcessing}
            onClick={handleSave}
            className="px-5 py-2.5 rounded-2xl text-xs font-extrabold cursor-pointer hover:opacity-95 disabled:opacity-50"
            style={{ backgroundColor: accentColor, color: ownBubbleText }}
          >
            {isSaving ? 'Saving...' : 'Save theme'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
