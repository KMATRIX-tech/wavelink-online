import React, { useEffect, useRef, useState } from 'react';
import { Eye, Heart, Layers, Pin, Play } from 'lucide-react';
import type { Post } from '../types';
import { getCachedUserProfile } from '../firebase';
import { cleanCaption } from '../utils/cleanCaption';
import { useAuth } from '../context/AuthContext';
import { SensitiveMediaGate } from './SensitiveMediaGate';
import { getMediaSafetyVisibility } from '../utils/contentModeration';
import { resolveMediaDisplayUrl } from '../utils/mediaUrl';
import { openProfileSheet } from '../context/ProfileSheetContext';
import {
  canShowPostViewCount,
  formatViewCount,
  getPostViewCount,
  usePostViewTracker
} from '../services/viewCountService';
import {
  getAdaptiveVideoQualityProfile,
  getOptimizedVideoUrl,
  useDataSaver
} from '../services/dataSaverService';

export interface UnifiedPostCardProps {
  post: Post;
  isLiked?: boolean;
  isFeatured?: boolean;
  isPinned?: boolean;
  compact?: boolean;
  aspectOverride?: 'auto' | 'square' | '4:5' | '9:16';
  badgeLabel?: string;
  activeHoverPostId?: string | null;
  onRequestHoverPlay?: (postId: string | null) => void;
  onOpenVideoInReels: (post: Post) => void;
  onOpenPostDetail: (post: Post) => void;
  onToggleLike?: (post: Post) => void;
  onDoubleTapLike?: (post: Post) => void;
  onLongPressQuickActions?: (post: Post) => void;
}

const TEXT_CARD_PALETTE = [
  'linear-gradient(135deg, #2563EB 0%, #0D9488 100%)',
  'linear-gradient(135deg, #7C3AED 0%, #EC4899 100%)',
  'linear-gradient(135deg, #EA580C 0%, #F59E0B 100%)',
  'linear-gradient(135deg, #0F172A 0%, #1E293B 100%)',
  'linear-gradient(135deg, #059669 0%, #10B981 100%)',
  'linear-gradient(135deg, #E11D48 0%, #FB7185 100%)',
];

function getDeterministicTextBg(post: Post): string {
  if (post.textBgColor && typeof post.textBgColor === 'string') {
    return post.textBgColor;
  }
  const seed = String(post.id || post.authorId || 'wave');
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return TEXT_CARD_PALETTE[hash % TEXT_CARD_PALETTE.length];
}

function isDataSaverOrLowEffectsActive(): boolean {
  if (typeof window === 'undefined') return true;
  const htmlEl = document.documentElement;
  if (
    htmlEl.getAttribute('data-saver') === 'true' ||
    htmlEl.getAttribute('data-data-saver') === 'true'
  ) {
    return true;
  }
  try {
    if (
      localStorage.getItem('wavelink_data_saver_v1') === 'true' ||
      localStorage.getItem('wavelink_data_saver') === 'true'
    ) {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

function canDesktopHoverPreview(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  if (!window.matchMedia('(min-width: 1024px) and (hover: hover) and (pointer: fine)').matches) {
    return false;
  }
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if (isDataSaverOrLowEffectsActive()) return false;
  return true;
}

function canMobileCenteredPreview(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  if (!window.matchMedia('(max-width: 767px)').matches) return false;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if (isDataSaverOrLowEffectsActive()) return false;
  return true;
}

// Singleton coordinator so only ONE video card plays at a time across desktop hover or mobile centered preview
let activeGlobalPreviewPostId: string | null = null;
const globalPreviewListeners = new Set<(activeId: string | null) => void>();

function setGlobalActivePreviewPostId(postId: string | null): void {
  if (activeGlobalPreviewPostId === postId) return;
  activeGlobalPreviewPostId = postId;
  globalPreviewListeners.forEach((fn) => {
    try {
      fn(activeGlobalPreviewPostId);
    } catch {}
  });
}

export function formatShortDurationBadge(seconds?: number): string {
  const s = Math.max(1, Math.round(seconds || 15));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function resolveCreatorHandle(post: Post): string {
  const rawUsername =
    getCachedUserProfile(post.authorId)?.username ||
    post.authorUsername ||
    post.authorName ||
    'creator';
  const cleaned = String(rawUsername).trim().replace(/^@+/, '').replace(/\s+/g, '_').toLowerCase();
  return `@${cleaned || 'creator'}`;
}

function resolveCardAspectRatioClass(
  post: Post,
  isFeatured?: boolean,
  aspectOverride: UnifiedPostCardProps['aspectOverride'] = 'auto'
): string {
  if (isFeatured) {
    return 'aspect-[16/10] sm:aspect-[16/9]';
  }
  if (aspectOverride === 'square') return 'wavelink-explore-ratio--1-1';
  if (aspectOverride === '4:5') return 'wavelink-explore-ratio--4-5';
  if (aspectOverride === '9:16') return 'wavelink-explore-ratio--9-16';

  if (post.aspectRatio === '1:1') return 'wavelink-explore-ratio--1-1';
  if (post.aspectRatio === '4:5') return 'wavelink-explore-ratio--4-5';
  if (post.aspectRatio === '9:16') return 'wavelink-explore-ratio--9-16';

  const w = post.videoWidth || 0;
  const h = post.videoHeight || 0;
  if (w > 0 && h > 0) {
    const ratio = w / h;
    if (ratio >= 1.25) return 'aspect-[16/9]';
    if (ratio >= 0.92 && ratio <= 1.08) return 'wavelink-explore-ratio--1-1';
    if (ratio > 0.72) return 'wavelink-explore-ratio--4-5';
    return 'wavelink-explore-ratio--9-16';
  }

  const isVideo = Boolean(
    post.videoUrl ||
      post.hasVideoChunks ||
      post.type === 'video' ||
      post.mediaType === 'video'
  );
  return isVideo ? 'wavelink-explore-ratio--9-16' : 'wavelink-explore-ratio--4-5';
}

export function deriveVideoPosterUrl(post: Post): string | undefined {
  const thumb = resolveMediaDisplayUrl(post.thumbUrl || post.thumbnailUrl);
  if (thumb) {
    return thumb;
  }
  const img = resolveMediaDisplayUrl(post.imageUrl);
  if (img) {
    return img;
  }
  const vidUrl = resolveMediaDisplayUrl(post.mediaUrl || post.videoUrl || '');
  if (vidUrl && vidUrl.includes('res.cloudinary.com')) {
    const posterWidth = getAdaptiveVideoQualityProfile().posterWidth;
    return vidUrl
      .replace('/video/upload/', `/video/upload/so_1.0,w_${posterWidth},c_limit,q_auto:good/`)
      .replace(/\.[a-zA-Z0-9]+(\?.*)?$/, '.jpg');
  }
  return undefined;
}

/**
 * Single shared post card component used everywhere across WaveLink:
 * Home feed, Explore, Following, Local, Search results, Profile grids,
 * Hashtag views, Saved posts, Challenge entries, and Reels grids.
 *
 * Part 3 Clean Feed Card Rules:
 * - Never shows a filename or auto-generated caption ("Shared a new video reel: lvtemp_...mp4").
 * - Media cards show ONLY the media, a small duration badge for videos, a small heart,
 *   and the creator's @handle in a tiny label over a soft gradient at the bottom.
 * - Text-only posts are shown as colorful rounded text cards, clamped to 4 lines.
 * - Desktop: 150ms hover delay before playing muted looping preview (`preload="none"` until hovered; only one plays at a time).
 * - Mobile: plays muted preview only when centered on screen, connection is not slow, and Data Saver / Low-effects mode is off.
 */
export const UnifiedPostCard: React.FC<UnifiedPostCardProps> = React.memo(
  ({
    post,
    isLiked = false,
    isFeatured = false,
    isPinned = false,
    compact = false,
    aspectOverride = 'auto',
    badgeLabel,
    activeHoverPostId = null,
    onRequestHoverPlay,
    onOpenVideoInReels,
    onOpenPostDetail,
    onToggleLike,
    onDoubleTapLike,
    onLongPressQuickActions,
  }) => {
    const { enabled: isDataSaverOn } = useDataSaver();
    const rawResolvedVideoUrl =
      post.type === 'video' || post.mediaType === 'video' || post.videoUrl
        ? resolveMediaDisplayUrl(post.mediaUrl || post.videoUrl || '')
        : '';
    const resolvedVideoUrl = rawResolvedVideoUrl
      ? getOptimizedVideoUrl(rawResolvedVideoUrl, isDataSaverOn) || rawResolvedVideoUrl
      : '';
    const isVideo = Boolean(
      resolvedVideoUrl || post.hasVideoChunks || post.type === 'video' || post.mediaType === 'video'
    );
    const photoList = (
      post.imageUrls && post.imageUrls.length > 0
        ? post.imageUrls
        : post.imageUrl
        ? [post.imageUrl]
        : !isVideo && post.mediaUrl
        ? [post.mediaUrl]
        : []
    )
      .map((u) => resolveMediaDisplayUrl(u))
      .filter(Boolean);
    const isPhoto = !isVideo && photoList.length > 0;
    const isTextOnly = !isVideo && !isPhoto;

    const cardRef = useRef<HTMLDivElement | null>(null);
    const hoverTimerRef = useRef<number | null>(null);
    const longPressTimerRef = useRef<number | null>(null);
    const lastTapRef = useRef<number>(0);
    const longPressTriggeredRef = useRef<boolean>(false);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const [isVideoReady, setIsVideoReady] = useState(false);
    const [mediaDims, setMediaDims] = useState<{ width: number; height: number }>(() => ({
      width: post.videoWidth || 0,
      height: post.videoHeight || 0
    }));
    const [globalPreviewId, setGlobalPreviewId] = useState<string | null>(
      () => activeGlobalPreviewPostId
    );

    const { currentUser, userProfile } = useAuth();
    const mediaVisibility = getMediaSafetyVisibility(post.mediaSafety, userProfile);
    const creatorHandle = resolveCreatorHandle(post);
    const cachedAuthor = post.authorId ? getCachedUserProfile(post.authorId) : null;
    const showViewCount = canShowPostViewCount({
      post,
      viewerUid: currentUser?.uid,
      authorProfile: cachedAuthor || (post.authorId === currentUser?.uid ? userProfile : null)
    });
    const resolvedViewCount = getPostViewCount(post);

    usePostViewTracker({
      post,
      viewerUid: currentUser?.uid,
      elementRef: cardRef,
      videoRef,
      isVideo,
      enabled: mediaVisibility === 'show'
    });

    // Subscribe to global single-active-preview coordinator
    useEffect(() => {
      if (!isVideo) return;
      const listener = (activeId: string | null) => {
        setGlobalPreviewId(activeId);
      };
      globalPreviewListeners.add(listener);
      return () => {
        globalPreviewListeners.delete(listener);
        if (activeGlobalPreviewPostId === post.id) {
          setGlobalActivePreviewPostId(null);
        }
      };
    }, [isVideo, post.id]);

    // Mobile centered preview IntersectionObserver (only when card is centered on screen & not in Data Saver / Low-effects)
    useEffect(() => {
      if (!isVideo || !resolvedVideoUrl || mediaVisibility !== 'show') return;
      const el = cardRef.current;
      if (!el || typeof IntersectionObserver === 'undefined') return;

      const observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          if (!canMobileCenteredPreview()) {
            if (activeGlobalPreviewPostId === post.id) {
              setGlobalActivePreviewPostId(null);
            }
            return;
          }
          if (entry.isIntersecting && entry.intersectionRatio >= 0.55) {
            setGlobalActivePreviewPostId(post.id);
            if (onRequestHoverPlay) onRequestHoverPlay(post.id);
          } else if (activeGlobalPreviewPostId === post.id) {
            setGlobalActivePreviewPostId(null);
            if (onRequestHoverPlay) onRequestHoverPlay(null);
          }
        },
        {
          // Center band of viewport
          rootMargin: '-28% 0px -28% 0px',
          threshold: [0, 0.55, 0.85],
        }
      );

      observer.observe(el);
      return () => {
        observer.disconnect();
      };
    }, [isVideo, resolvedVideoUrl, mediaVisibility, post.id, onRequestHoverPlay]);

    const isPreviewActive = Boolean(
      isVideo &&
        resolvedVideoUrl &&
        mediaVisibility === 'show' &&
        (globalPreviewId === post.id || (activeHoverPostId && activeHoverPostId === post.id))
    );

    useEffect(() => {
      return () => {
        if (hoverTimerRef.current) {
          window.clearTimeout(hoverTimerRef.current);
        }
        if (longPressTimerRef.current) {
          window.clearTimeout(longPressTimerRef.current);
        }
      };
    }, []);

    useEffect(() => {
      const videoEl = videoRef.current;
      if (!isPreviewActive) {
        setIsVideoReady(false);
        if (videoEl) {
          try {
            videoEl.pause();
            videoEl.removeAttribute('src');
            videoEl.load();
          } catch {}
        }
        return;
      }

      if (videoEl && resolvedVideoUrl) {
        try {
          if (videoEl.getAttribute('src') !== resolvedVideoUrl) {
            videoEl.setAttribute('src', resolvedVideoUrl);
          }
          videoEl.muted = true;
          const playPromise = videoEl.play();
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(() => {
              setIsVideoReady(false);
            });
          }
        } catch {
          setIsVideoReady(false);
        }
      }
    }, [isPreviewActive, resolvedVideoUrl]);

    // Desktop hover preview: wait 150ms before starting so quickly moving the mouse doesn't start many videos
    const handleMouseEnter = () => {
      if (!isVideo || !resolvedVideoUrl || !canDesktopHoverPreview()) return;
      if (hoverTimerRef.current) {
        window.clearTimeout(hoverTimerRef.current);
      }
      hoverTimerRef.current = window.setTimeout(() => {
        setGlobalActivePreviewPostId(post.id);
        if (onRequestHoverPlay) {
          onRequestHoverPlay(post.id);
        }
      }, 150);
    };

    const handleMouseLeave = () => {
      if (hoverTimerRef.current) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
      if (activeGlobalPreviewPostId === post.id) {
        setGlobalActivePreviewPostId(null);
      }
      if (onRequestHoverPlay && activeHoverPostId === post.id) {
        onRequestHoverPlay(null);
      }
    };

    const handlePointerDown = () => {
      longPressTriggeredRef.current = false;
      if (!onLongPressQuickActions) return;
      if (longPressTimerRef.current) {
        window.clearTimeout(longPressTimerRef.current);
      }
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTriggeredRef.current = true;
        onLongPressQuickActions(post);
      }, 520);
    };

    const clearLongPress = () => {
      if (longPressTimerRef.current) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    };

    const handleCardClick = () => {
      if (longPressTriggeredRef.current) {
        longPressTriggeredRef.current = false;
        return;
      }
      const now = Date.now();
      if (now - lastTapRef.current < 260 && (onDoubleTapLike || onToggleLike)) {
        if (onDoubleTapLike) {
          onDoubleTapLike(post);
        } else if (onToggleLike) {
          onToggleLike(post);
        }
        lastTapRef.current = 0;
        return;
      }
      lastTapRef.current = now;

      if (isVideo) {
        onOpenVideoInReels(post);
      } else {
        onOpenPostDetail(post);
      }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (isVideo) {
          onOpenVideoInReels(post);
        } else {
          onOpenPostDetail(post);
        }
      }
    };

    // 1. TEXT-ONLY VARIANT: Colorful rounded text card, clamped to 4 lines, with tiny @handle & small heart
    if (isTextOnly) {
      const cleanExcerpt = cleanCaption(post.text || post.content || post.caption);
      const bgStyle = getDeterministicTextBg(post);
      const squareClass =
        aspectOverride === 'square'
          ? 'aspect-square'
          : 'min-h-[168px] sm:min-h-[190px]';

      return (
        <div
          ref={cardRef}
          role="button"
          tabIndex={0}
          data-wave-feed-item="true"
          data-post-id={post.id}
          onClick={handleCardClick}
          onKeyDown={handleKeyDown}
          onPointerDown={handlePointerDown}
          onPointerUp={clearLongPress}
          onPointerLeave={clearLongPress}
          onPointerCancel={clearLongPress}
          onContextMenu={(e) => {
            if (onLongPressQuickActions) {
              e.preventDefault();
              onLongPressQuickActions(post);
            }
          }}
          style={{ background: bgStyle }}
          className={`wavelink-explore-card relative rounded-3xl overflow-hidden ${
            compact ? 'p-3.5' : 'p-5'
          } ${squareClass} flex flex-col justify-between cursor-pointer select-none group shadow-md`}
        >
          {/* Top row: optional Pinned badge + small heart */}
          <div className="flex items-center justify-between gap-2 z-10">
            <div className="flex items-center gap-1.5">
              {isPinned && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[9px] font-extrabold inline-flex items-center gap-1 shadow-xs">
                  <Pin size={9} />
                </span>
              )}
            </div>
            {onToggleLike && (
              <button
                type="button"
                data-liked={isLiked ? 'true' : 'false'}
                aria-label={isLiked ? 'Unlike post' : 'Like post'}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleLike(post);
                }}
                className={`w-7 h-7 rounded-full flex items-center justify-center transition cursor-pointer ${
                  isLiked
                    ? 'bg-rose-500 text-white shadow-xs'
                    : 'bg-black/30 text-white/90 hover:bg-black/50'
                }`}
              >
                <Heart size={12} className={isLiked ? 'fill-current' : ''} />
              </button>
            )}
          </div>

          {/* Center text clamped to 4 lines */}
          <div className="my-auto py-3 z-10">
            {cleanExcerpt ? (
              <p
                className={`${
                  compact ? 'text-xs' : 'text-sm sm:text-base'
                } font-extrabold text-white text-center line-clamp-4 leading-snug break-words drop-shadow-xs`}
              >
                {cleanExcerpt}
              </p>
            ) : null}
          </div>

          {/* Bottom soft gradient + tiny creator @handle + optional owner view count */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/55 via-black/20 to-transparent" />
          <div className="relative z-10 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (post.authorId) openProfileSheet({ uid: post.authorId });
              }}
              className="text-[11px] font-bold text-white/95 truncate drop-shadow-xs hover:underline cursor-pointer"
            >
              {creatorHandle}
            </button>
            {showViewCount && (
              <span
                title="Views"
                className="inline-flex items-center gap-1 text-[10px] font-bold text-white/95 shrink-0 tabular-nums drop-shadow-xs"
              >
                <Eye size={11} />
                <span>{formatViewCount(resolvedViewCount)}</span>
              </span>
            )}
          </div>
        </div>
      );
    }

    // 2. VIDEO OR PHOTO VARIANT:
    // Shows media in its original aspect ratio (never zoomed/cropped), with blurred darkened thumbnail image backdrop behind contained media.
    const ratioClass = resolveCardAspectRatioClass(post, isFeatured, aspectOverride);
    const posterUrl = isVideo ? deriveVideoPosterUrl(post) : photoList[0];
    const durationText = formatShortDurationBadge(post.duration || post.videoDurationSeconds);

    // Use object-cover ONLY when ratio is within ~10% of 9:16 in 9:16 cards; otherwise object-contain so landscape & square media are never cropped
    const mediaRatio =
      mediaDims.width > 0 && mediaDims.height > 0 ? mediaDims.width / mediaDims.height : 0;
    const isNear9By16 = mediaRatio > 0 && Math.abs(mediaRatio - 9 / 16) / (9 / 16) <= 0.1;
    const useCoverInCard =
      ratioClass.includes('9-16') && isNear9By16;
    const fitClass = useCoverInCard ? 'object-cover' : 'object-contain';

    return (
      <div
        ref={cardRef}
        role="button"
        tabIndex={0}
        data-wave-feed-item="true"
        data-post-id={post.id}
        onClick={handleCardClick}
        onKeyDown={handleKeyDown}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onPointerDown={handlePointerDown}
        onPointerUp={clearLongPress}
        onPointerCancel={clearLongPress}
        onContextMenu={(e) => {
          if (onLongPressQuickActions) {
            e.preventDefault();
            onLongPressQuickActions(post);
          }
        }}
        className={`wavelink-explore-card ${ratioClass} cursor-pointer select-none group bg-slate-900`}
      >
        <SensitiveMediaGate
          mediaSafety={post.mediaSafety}
          userProfile={userProfile}
          compact={true}
          className="absolute inset-0 w-full h-full"
        >
          {/* Blurred, darkened, scaled copy of the thumbnail IMAGE behind contained media */}
          {posterUrl && !useCoverInCard && (
            <div aria-hidden="true" className="absolute inset-0 overflow-hidden pointer-events-none">
              <img
                src={posterUrl}
                alt=""
                loading="lazy"
                decoding="async"
                className="w-full h-full object-cover scale-110 blur-xl opacity-65 brightness-50"
              />
              <div className="absolute inset-0 bg-black/30" />
            </div>
          )}

          {posterUrl ? (
            <img
              src={posterUrl}
              alt=""
              loading="lazy"
              decoding="async"
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0 && mediaDims.width === 0) {
                  setMediaDims({ width: img.naturalWidth, height: img.naturalHeight });
                }
              }}
              className={`absolute inset-0 w-full h-full ${fitClass} transition-transform duration-300 group-hover:scale-[1.01] ${
                isPreviewActive && isVideoReady ? 'opacity-0' : 'opacity-100'
              }`}
            />
          ) : isVideo && resolvedVideoUrl ? (
            <video
              src={`${resolvedVideoUrl}#t=0.5`}
              muted
              playsInline
              preload="metadata"
              onLoadedMetadata={(e) => {
                const vid = e.currentTarget;
                if (vid.videoWidth > 0 && vid.videoHeight > 0) {
                  setMediaDims({ width: vid.videoWidth, height: vid.videoHeight });
                }
              }}
              className={`absolute inset-0 w-full h-full ${fitClass} pointer-events-none`}
            />
          ) : (
            <div
              className="absolute inset-0 w-full h-full"
              style={{ background: 'linear-gradient(135deg, #2563EB 0%, #0D9488 100%)' }}
            />
          )}

          {/* Muted Looping Preview Video (preload="none" until hovered on desktop or centered on mobile) */}
          {isVideo && (
            <video
              ref={videoRef}
              muted
              loop
              playsInline
              preload="none"
              onLoadedMetadata={(e) => {
                const vid = e.currentTarget;
                if (vid.videoWidth > 0 && vid.videoHeight > 0) {
                  setMediaDims({ width: vid.videoWidth, height: vid.videoHeight });
                }
              }}
              onPlaying={() => setIsVideoReady(true)}
              className={`absolute inset-0 w-full h-full ${fitClass} pointer-events-none transition-opacity duration-200 ${
                isPreviewActive && isVideoReady ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}
        </SensitiveMediaGate>

        {/* Top-left small duration badge for videos (or multi-photo icon) */}
        <div className="absolute top-2.5 left-2.5 z-10 flex items-center gap-1.5 pointer-events-none">
          {isPinned && (
            <span
              title="Pinned"
              className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[9px] font-extrabold flex items-center gap-0.5 shadow-xs"
            >
              <Pin size={9} />
            </span>
          )}
          {isVideo && (
            <span className="px-2 py-0.5 rounded-full bg-black/55 text-white text-[10px] font-bold font-mono flex items-center gap-1 shadow-xs">
              <Play size={9} className="fill-white" />
              <span>{durationText}</span>
            </span>
          )}
          {!isVideo && photoList.length > 1 && (
            <span className="p-1.5 rounded-full bg-black/55 text-white flex items-center justify-center shadow-xs">
              <Layers size={11} />
            </span>
          )}
        </div>

        {/* Top-right small heart button */}
        {onToggleLike && (
          <button
            type="button"
            data-liked={isLiked ? 'true' : 'false'}
            aria-label={isLiked ? 'Unlike' : 'Like'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleLike(post);
            }}
            className={`wavelink-explore-heart-btn absolute top-2 right-2 z-10 ${
              compact ? 'w-7 h-7' : 'w-8 h-8'
            } rounded-full flex items-center justify-center cursor-pointer ${
              isLiked
                ? 'bg-rose-500 text-white shadow-sm'
                : 'bg-black/45 text-white/90 hover:bg-black/65'
            }`}
          >
            <Heart size={compact ? 11 : 13} className={isLiked ? 'fill-current' : ''} />
          </button>
        )}

        {/* Bottom soft gradient + creator's @handle + optional owner/public-video view count */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/65 via-black/25 to-transparent z-10 flex items-end justify-between gap-2 px-3 pb-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (post.authorId) openProfileSheet({ uid: post.authorId });
            }}
            className="pointer-events-auto text-[11px] font-bold text-white/95 truncate drop-shadow-xs hover:underline cursor-pointer"
          >
            {creatorHandle}
          </button>
          {showViewCount && (
            <span
              title="Views"
              className="inline-flex items-center gap-1 text-[10px] font-bold text-white/95 shrink-0 tabular-nums drop-shadow-xs"
            >
              <Eye size={11} />
              <span>{formatViewCount(resolvedViewCount)}</span>
            </span>
          )}
        </div>
      </div>
    );
  }
);
