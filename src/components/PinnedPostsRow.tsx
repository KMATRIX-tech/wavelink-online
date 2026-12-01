import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  Film,
  GripVertical,
  Pin,
  PinOff
} from 'lucide-react';
import { Post, UserProfile } from '../types';
import { deriveVideoPosterUrl, resolveMediaUrl } from '../utils/mediaUrl';
import {
  canShowPostViewCount,
  formatViewCount,
  getPostViewCount
} from '../services/viewCountService';
import { MAX_PINNED_POSTS } from '../services/pinnedPostsService';

interface PinnedPostsRowProps {
  pinnedPosts: Post[];
  isOwnProfile: boolean;
  viewerUid?: string | null;
  ownerProfile?: UserProfile | null;
  language?: 'en' | 'sw';
  onSelectPost: (post: Post) => void;
  onUnpinPost?: (postId: string) => Promise<void>;
  onReorderPinned?: (orderedIds: string[]) => Promise<void>;
}

export const PinnedPostsRow: React.FC<PinnedPostsRowProps> = ({
  pinnedPosts,
  isOwnProfile,
  viewerUid,
  ownerProfile,
  language = 'en',
  onSelectPost,
  onUnpinPost,
  onReorderPinned
}) => {
  const [editMode, setEditMode] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [savingOrder, setSavingOrder] = useState(false);

  if (!isOwnProfile && pinnedPosts.length === 0) {
    return null;
  }

  const moveIndex = async (fromIndex: number, toIndex: number) => {
    if (!onReorderPinned || savingOrder) return;
    if (toIndex < 0 || toIndex >= pinnedPosts.length || fromIndex === toIndex) return;
    const ids = pinnedPosts.map((p) => p.id);
    const [moved] = ids.splice(fromIndex, 1);
    ids.splice(toIndex, 0, moved);
    setSavingOrder(true);
    try {
      await onReorderPinned(ids);
    } finally {
      setSavingOrder(false);
    }
  };

  const handleDropOn = async (targetId: string) => {
    if (!draggingId || draggingId === targetId) {
      setDraggingId(null);
      return;
    }
    const fromIdx = pinnedPosts.findIndex((p) => p.id === draggingId);
    const toIdx = pinnedPosts.findIndex((p) => p.id === targetId);
    setDraggingId(null);
    if (fromIdx >= 0 && toIdx >= 0) {
      await moveIndex(fromIdx, toIdx);
    }
  };

  return (
    <section
      aria-label="Pinned posts"
      className="w-full rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 space-y-3"
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Pin size={14} className="text-amber-500 shrink-0" />
          <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
            {language === 'sw' ? 'Zilizobandikwa' : 'Pinned'}
          </h3>
          <span className="text-xs font-bold text-[var(--text-secondary)] tabular-nums">
            {pinnedPosts.length}/{MAX_PINNED_POSTS}
          </span>
        </div>

        {isOwnProfile && pinnedPosts.length > 0 && (
          <button
            type="button"
            disabled={savingOrder}
            onClick={() => setEditMode((prev) => !prev)}
            className={`min-h-[36px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border transition cursor-pointer ${
              editMode
                ? 'bg-[var(--accent-primary,#2563EB)] text-white border-transparent'
                : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-hairline)] hover:opacity-90'
            }`}
          >
            {editMode ? <Check size={13} /> : <GripVertical size={13} />}
            <span>
              {editMode
                ? language === 'sw'
                  ? 'Maliza'
                  : 'Done'
                : language === 'sw'
                ? 'Panga'
                : 'Edit order'}
            </span>
          </button>
        )}
      </div>

      {pinnedPosts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-4 text-xs font-medium text-[var(--text-secondary)]">
          {language === 'sw'
            ? 'Hakuna kilichobandikwa bado. Tumia menyu ya "..." kwenye chapisho lako lolote kubandika hadi 3.'
            : 'Nothing pinned yet. Open the "..." menu on up to 3 of your posts to pin them here.'}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2.5">
          {pinnedPosts.map((post, idx) => {
            const isVideo = Boolean(
              post.videoUrl || post.hasVideoChunks || post.mediaType === 'video'
            );
            const poster = isVideo
              ? deriveVideoPosterUrl(post)
              : resolveMediaUrl(post.imageUrls?.[0] || post.imageUrl || post.mediaUrl);
            const excerpt = (post.text || post.content || post.caption || '').trim();
            const showViews = canShowPostViewCount({
              post,
              viewerUid,
              authorProfile: ownerProfile
            });
            const views = getPostViewCount(post);

            return (
              <div
                key={`pinned-row-${post.id}`}
                draggable={editMode && isOwnProfile}
                onDragStart={() => setDraggingId(post.id)}
                onDragOver={(e) => {
                  if (editMode) e.preventDefault();
                }}
                onDrop={() => void handleDropOn(post.id)}
                onDragEnd={() => setDraggingId(null)}
                className={`relative rounded-2xl overflow-hidden border transition ${
                  draggingId === post.id
                    ? 'opacity-50 border-[var(--accent-primary,#2563EB)] scale-95'
                    : 'border-[var(--border-hairline)]'
                } bg-[var(--bg-subtle)]`}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (!editMode) onSelectPost(post);
                  }}
                  className="relative aspect-square w-full block text-left cursor-pointer"
                >
                  {poster ? (
                    <img
                      src={poster}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full p-2.5 flex items-center justify-center bg-gradient-to-br from-blue-600 to-teal-600 text-white">
                      <p className="text-[11px] font-bold line-clamp-4 text-center leading-snug break-words">
                        {excerpt || 'Pinned post'}
                      </p>
                    </div>
                  )}

                  {/* Top-left Pin icon + position */}
                  <div className="absolute top-1.5 left-1.5 flex items-center gap-1 pointer-events-none">
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[9px] font-extrabold inline-flex items-center gap-0.5 shadow-xs">
                      <Pin size={9} />
                      <span>#{idx + 1}</span>
                    </span>
                    {isVideo && (
                      <span className="w-5 h-5 rounded-full bg-black/60 text-white flex items-center justify-center">
                        <Film size={10} />
                      </span>
                    )}
                  </div>

                  {/* Bottom view count (owner or public video opt-in) */}
                  {showViews && !editMode && (
                    <div className="absolute inset-x-0 bottom-0 px-2 py-1 bg-gradient-to-t from-black/75 via-black/35 to-transparent flex items-center gap-1 text-white pointer-events-none">
                      <Eye size={10} />
                      <span className="text-[10px] font-bold tabular-nums">
                        {formatViewCount(views)}
                      </span>
                    </div>
                  )}
                </button>

                {/* Edit-mode controls: Reorder Left/Right + Unpin (>= 44px accessible targets) */}
                {editMode && isOwnProfile && (
                  <div className="p-1.5 bg-[var(--bg-surface)] border-t border-[var(--border-hairline)] flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0 || savingOrder}
                        onClick={() => void moveIndex(idx, idx - 1)}
                        aria-label="Move pinned post earlier"
                        className="w-9 h-9 rounded-lg bg-[var(--bg-subtle)] text-[var(--text-primary)] disabled:opacity-35 flex items-center justify-center cursor-pointer"
                      >
                        <ArrowLeft size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === pinnedPosts.length - 1 || savingOrder}
                        onClick={() => void moveIndex(idx, idx + 1)}
                        aria-label="Move pinned post later"
                        className="w-9 h-9 rounded-lg bg-[var(--bg-subtle)] text-[var(--text-primary)] disabled:opacity-35 flex items-center justify-center cursor-pointer"
                      >
                        <ArrowRight size={14} />
                      </button>
                    </div>
                    {onUnpinPost && (
                      <button
                        type="button"
                        disabled={savingOrder}
                        onClick={() => void onUnpinPost(post.id)}
                        aria-label="Unpin post"
                        className="w-9 h-9 rounded-lg bg-rose-500/10 text-rose-600 flex items-center justify-center cursor-pointer"
                      >
                        <PinOff size={14} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
