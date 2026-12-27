import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc
} from 'firebase/firestore';
import { Plus, Search, Smile, Sparkles, Trash2, X } from 'lucide-react';
import { db } from '../firebase';
import { uploadChatFileToCloudinary } from '../utils/mediaStorage';
import {
  BUILT_IN_STICKERS,
  EMOJI_CATEGORIES,
  STICKER_PACK_META,
  renderBuiltInSticker,
  type BuiltInStickerPackId
} from '../data/stickerPacks';

export interface CustomStickerDoc {
  id: string;
  url: string;
  label: string;
  createdAt: string;
}

export interface SelectedStickerPayload {
  kind: 'builtin' | 'custom';
  stickerId: string;
  stickerPack?: string;
  url?: string;
  label: string;
}

interface EmojiStickerPanelProps {
  isOpen: boolean;
  onClose: () => void;
  currentUserId?: string;
  onSelectEmoji: (emoji: string) => void;
  onSelectSticker: (sticker: SelectedStickerPayload) => void;
}

const RECENT_EMOJIS_KEY = 'kelyx_recent_emojis_v1';

function loadRecentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_EMOJIS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(0, 24) : [];
  } catch {
    return [];
  }
}

function saveRecentEmoji(emoji: string, current: string[]): string[] {
  const next = [emoji, ...current.filter((e) => e !== emoji)].slice(0, 24);
  try {
    localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

async function resizeImageToStickerFile(file: File): Promise<File> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxSize = 512;
        const ratio = Math.min(1, maxSize / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const width = Math.max(1, Math.round((img.naturalWidth || maxSize) * ratio));
        const height = Math.max(1, Math.round((img.naturalHeight || maxSize) * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Could not process image.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            if (!blob) {
              reject(new Error('Could not encode sticker image.'));
              return;
            }
            resolve(new File([blob], `sticker_${Date.now()}.webp`, { type: 'image/webp' }));
          },
          'image/webp',
          0.9
        );
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Invalid image file.'));
    };
    img.src = objectUrl;
  });
}

export const EmojiStickerPanel: React.FC<EmojiStickerPanelProps> = ({
  isOpen,
  onClose,
  currentUserId,
  onSelectEmoji,
  onSelectSticker
}) => {
  const [activeTab, setActiveTab] = useState<'emoji' | 'stickers'>('emoji');
  const [emojiSearch, setEmojiSearch] = useState('');
  const [emojiCategory, setEmojiCategory] = useState<string>('smileys');
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() => loadRecentEmojis());
  const [activePack, setActivePack] = useState<BuiltInStickerPackId | 'custom'>('reactions');
  const [customStickers, setCustomStickers] = useState<CustomStickerDoc[]>([]);
  const [isLoadingCustom, setIsLoadingCustom] = useState(false);
  const [isUploadingSticker, setIsUploadingSticker] = useState(false);
  const [stickerError, setStickerError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen || activeTab !== 'stickers' || !currentUserId) return;
    let cancelled = false;
    setIsLoadingCustom(true);
    setStickerError(null);
    const colRef = collection(db, 'users', currentUserId, 'customStickers');
    const q = query(colRef, orderBy('createdAt', 'desc'), limit(50));
    getDocs(q)
      .then((snap) => {
        if (cancelled) return;
        const rows: CustomStickerDoc[] = snap.docs
          .map((d) => {
            const data = d.data() || {};
            return {
              id: d.id,
              url: typeof data.url === 'string' ? data.url : '',
              label: typeof data.label === 'string' ? data.label : 'Sticker',
              createdAt: typeof data.createdAt === 'string' ? data.createdAt : ''
            };
          })
          .filter((r) => Boolean(r.url));
        setCustomStickers(rows);
      })
      .catch(() => {
        if (!cancelled) setStickerError('Could not load saved stickers.');
      })
      .finally(() => {
        if (!cancelled) setIsLoadingCustom(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeTab, currentUserId]);

  const filteredEmojis = useMemo(() => {
    const q = emojiSearch.trim().toLowerCase();
    if (q) {
      const seen = new Set<string>();
      const out: string[] = [];
      EMOJI_CATEGORIES.forEach((cat) => {
        cat.items.forEach((item) => {
          if (item.k.toLowerCase().includes(q) && !seen.has(item.e)) {
            seen.add(item.e);
            out.push(item.e);
          }
        });
      });
      return out;
    }
    if (emojiCategory === 'recent') return recentEmojis;
    return EMOJI_CATEGORIES.find((c) => c.id === emojiCategory)?.items.map((i) => i.e) || [];
  }, [emojiSearch, emojiCategory, recentEmojis]);

  const handleEmojiPick = (emoji: string) => {
    setRecentEmojis((prev) => saveRecentEmoji(emoji, prev));
    onSelectEmoji(emoji);
  };

  const handleCustomPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !currentUserId) return;

    setStickerError(null);
    setIsUploadingSticker(true);
    try {
      const resized = await resizeImageToStickerFile(file);
      const uploaded = await uploadChatFileToCloudinary(resized);
      if (!uploaded?.secureUrl) {
        throw new Error('Upload failed.');
      }
      const stickerId = `stk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const newSticker: CustomStickerDoc = {
        id: stickerId,
        url: uploaded.secureUrl,
        label: 'My sticker',
        createdAt: new Date().toISOString()
      };
      await setDoc(doc(db, 'users', currentUserId, 'customStickers', stickerId), newSticker);
      setCustomStickers((prev) => [newSticker, ...prev]);
      setActivePack('custom');
    } catch (err: any) {
      setStickerError(err?.message || 'Could not create sticker.');
    } finally {
      setIsUploadingSticker(false);
    }
  };

  const handleDeleteCustomSticker = async (stickerId: string) => {
    if (!currentUserId) return;
    setCustomStickers((prev) => prev.filter((s) => s.id !== stickerId));
    try {
      await deleteDoc(doc(db, 'users', currentUserId, 'customStickers', stickerId));
    } catch {
      // keep UI responsive; ignore delete errors
    }
  };

  if (!isOpen) return null;

  return (
    <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] flex flex-col shrink-0 h-[270px] max-h-[42dvh]">
      {/* Top tab switcher */}
      <div className="px-3 py-2 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('emoji')}
            className={`px-3 py-1.5 rounded-full text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition ${
              activeTab === 'emoji'
                ? 'bg-[var(--accent-primary)] text-white'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
            }`}
          >
            <Smile size={14} />
            <span>Emoji</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('stickers')}
            className={`px-3 py-1.5 rounded-full text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition ${
              activeTab === 'stickers'
                ? 'bg-[var(--accent-primary)] text-white'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
            }`}
          >
            <Sparkles size={14} />
            <span>Stickers</span>
          </button>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close emoji and stickers panel"
          className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
        >
          <X size={16} />
        </button>
      </div>

      {activeTab === 'emoji' ? (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Search + categories */}
          <div className="px-3 pt-2 pb-1.5 flex items-center gap-2 shrink-0">
            <div className="relative flex-1">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
              <input
                type="text"
                value={emojiSearch}
                onChange={(e) => setEmojiSearch(e.target.value)}
                placeholder="Search emoji..."
                className="w-full py-1.5 pl-8 pr-2.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-xs text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-hidden"
              />
            </div>
          </div>

          {!emojiSearch.trim() && (
            <div className="px-3 pb-1.5 flex items-center gap-1 overflow-x-auto shrink-0">
              {recentEmojis.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEmojiCategory('recent')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer ${
                    emojiCategory === 'recent'
                      ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  Recent
                </button>
              )}
              {EMOJI_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setEmojiCategory(cat.id)}
                  className={`px-2 py-1 rounded-lg text-sm shrink-0 cursor-pointer ${
                    emojiCategory === cat.id
                      ? 'bg-[var(--accent-primary)]/15'
                      : 'hover:bg-[var(--bg-subtle)]'
                  }`}
                  title={cat.label}
                  aria-label={cat.label}
                >
                  {cat.icon}
                </button>
              ))}
            </div>
          )}

          {/* Emoji grid */}
          <div className="flex-1 overflow-y-auto px-3 pb-3">
            {filteredEmojis.length === 0 ? (
              <p className="py-6 text-center text-xs text-[var(--text-secondary)]">
                No matching emojis
              </p>
            ) : (
              <div className="grid grid-cols-7 sm:grid-cols-9 gap-1">
                {filteredEmojis.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => handleEmojiPick(emoji)}
                    className="h-10 rounded-xl flex items-center justify-center text-2xl hover:bg-[var(--bg-subtle)] active:scale-90 transition cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Sticker pack tabs */}
          <div className="px-3 pt-2 pb-1.5 flex items-center gap-1.5 overflow-x-auto shrink-0">
            <button
              type="button"
              onClick={() => setActivePack('custom')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer ${
                activePack === 'custom'
                  ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              My Stickers
            </button>
            {STICKER_PACK_META.map((pack) => (
              <button
                key={pack.id}
                type="button"
                onClick={() => setActivePack(pack.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer ${
                  activePack === pack.id
                    ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                {pack.label}
              </button>
            ))}
          </div>

          {stickerError && (
            <p className="px-3 pb-1 text-[11px] font-semibold text-rose-500 shrink-0">
              {stickerError}
            </p>
          )}

          {/* Sticker grid */}
          <div className="flex-1 overflow-y-auto px-3 pb-3">
            {activePack === 'custom' ? (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleCustomPhotoUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isUploadingSticker || !currentUserId}
                  onClick={() => fileInputRef.current?.click()}
                  className="aspect-square rounded-2xl border-2 border-dashed border-[var(--border-hairline)] bg-[var(--bg-subtle)] flex flex-col items-center justify-center gap-1 text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:border-[var(--accent-primary)] cursor-pointer disabled:opacity-50"
                >
                  <Plus size={20} />
                  <span className="text-[10px] font-bold text-center px-1">
                    {isUploadingSticker ? 'Saving...' : 'Add photo'}
                  </span>
                </button>
                {isLoadingCustom && customStickers.length === 0 ? (
                  <div className="col-span-2 flex items-center justify-center text-xs text-[var(--text-secondary)]">
                    Loading...
                  </div>
                ) : (
                  customStickers.map((stk) => (
                    <div key={stk.id} className="relative group aspect-square">
                      <button
                        type="button"
                        onClick={() =>
                          onSelectSticker({
                            kind: 'custom',
                            stickerId: stk.id,
                            stickerPack: 'custom',
                            url: stk.url,
                            label: stk.label
                          })
                        }
                        className="w-full h-full rounded-2xl bg-[var(--bg-subtle)] overflow-hidden p-1 hover:opacity-90 active:scale-95 transition cursor-pointer"
                      >
                        <img
                          src={stk.url}
                          alt={stk.label}
                          className="w-full h-full object-contain rounded-xl"
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomSticker(stk.id)}
                        aria-label="Remove sticker"
                        className="absolute top-1 right-1 w-6 h-6 rounded-full bg-black/65 text-white flex items-center justify-center opacity-80 sm:opacity-0 sm:group-hover:opacity-100 cursor-pointer"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {BUILT_IN_STICKERS.filter((s) => s.pack === activePack).map((stk) => (
                  <button
                    key={stk.id}
                    type="button"
                    onClick={() =>
                      onSelectSticker({
                        kind: 'builtin',
                        stickerId: stk.id,
                        stickerPack: stk.pack,
                        label: stk.label
                      })
                    }
                    className="rounded-2xl p-1.5 hover:bg-[var(--bg-subtle)] active:scale-95 transition flex flex-col items-center justify-center gap-0.5 cursor-pointer"
                    title={stk.label}
                  >
                    {renderBuiltInSticker(stk.id, 62)}
                    <span className="text-[10px] font-semibold text-[var(--text-secondary)]">
                      {stk.label}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
