import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  db,
  handleFirestoreError,
  OperationType,
  getCachedUserProfile,
  fetchUserProfileCached
} from '../firebase';
import {
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  startAfter,
  onSnapshot,
  QueryDocumentSnapshot,
  DocumentData,
  doc,
  setDoc,
  updateDoc
} from 'firebase/firestore';
import { CreatorChallenge, Post } from '../types';
import { CrystalBadge } from './CrystalBadge';
import { CreatorTipModal } from './CreatorTipModal';
import { MobileMoneyPaymentModal } from './MobileMoneyPaymentModal';
import { VideoUploadProgressChip } from './VideoUploadProgressChip';
import { CommentsSheet } from './CommentsSheet';
import { ShareSheet } from './ShareSheet';
import { Avatar } from './Avatar';
import { UnifiedPostCard } from './UnifiedPostCard';
import { ActiveChallengeBanner } from './ActiveChallengeBanner';
import { WinnersWallView } from './WinnersWallView';
import { ExploreReelsSkeleton, EmptyState, ErrorState, emitAppToast } from './ui';
import { fetchChallengesCached, getActiveChallengeFromList } from '../services/challengesService';
import {
  InterestPickerModal,
  getSavedUserInterests,
  hasUserCompletedOrSkippedInterests,
  mapUserInterestsToExploreCategories,
  scorePostByInterests
} from './InterestPickerModal';
import {
  EXPLORE_CATEGORIES,
  requestUploadTimeVideoTagging
} from '../services/videoAiTagger';
import { cleanCaption } from '../utils/cleanCaption';
import {
  isMobileDataOrSlowConnection,
  isNearVertical9By16,
  useDataSaver
} from '../services/dataSaverService';
import { formatCompactNumber } from '../utils/safetyFilters';
import {
  cloneVideoFileToMemory,
  inspectAndValidateVideoFile,
  formatVideoFileSize,
  detectFeedMediaType,
  getMaxVideoDurationSeconds,
  resolveVideoUrl,
  MAX_VIDEO_RAW_MB
} from '../utils/mediaStorage';
import { normalizePostDocument } from '../services/postService';
import { resolveMediaDisplayUrl } from '../utils/mediaUrl';
import { enqueueVideoUploadJob, useVideoUploadQueue } from '../services/videoUploadQueue';
import {
  Heart,
  MessageCircle,
  Bookmark,
  Share2,
  HandCoins,
  Volume2,
  VolumeX,
  Plus,
  Check,
  Video as VideoIcon,
  X,
  CheckCircle2,
  Send,
  AlertCircle,
  RefreshCw,
  Scissors,
  Music,
  Flag,
  Search,
  Sparkles,
  ArrowLeft,
  SlidersHorizontal,
  EyeOff,
  Wand2,
  Layers,
  LayoutGrid,
  Play,
  Pause,
  RotateCcw,
  UserPlus,
  UserCheck,
  Film,
  Maximize2,
  Minimize2
} from 'lucide-react';

interface VideosHubViewProps {
  onNavigateToFeed: () => void;
  onExitExplore?: () => void;
  onJoinChallenge?: (challenge: CreatorChallenge) => void;
  onOpenChallengesTab?: () => void;
  onViewProfile?: (userId: string) => void;
  onOpenProfileFromReels?: (userId: string, postId: string, index: number) => void;
  restoreReelTarget?: { postId: string; index: number } | null;
  onClearRestoreReelTarget?: () => void;
}

export interface OpenReelsQueueEventDetail {
  startPost: Post;
  queue: Post[];
}

const SOUND_PREF_STORAGE_KEY = 'wavelink_feed_video_sound_pref';
const SOUND_PREF_EVENT = 'wavelink:video-sound-pref';
const EXPLORE_MOBILE_VIEW_PREF_KEY = 'wavelink_explore_mobile_view';
const EXPLORE_PAGE_SIZE = 10;

// Module-level in-memory session cache so returning from Reels or creator profile costs 0 Firestore reads
interface ExploreSessionCacheState {
  posts: Post[];
  lastVisibleDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
  fetchedCategories: Set<string>;
  fetchedKeywords: Set<string>;
  scrollY: number;
}

const exploreSessionCache: ExploreSessionCacheState = {
  posts: [],
  lastVisibleDoc: null,
  hasMore: true,
  fetchedCategories: new Set<string>(),
  fetchedKeywords: new Set<string>(),
  scrollY: 0
};

let hasUserUnmutedInSession = false;

function getRememberedMuted(): boolean {
  if (typeof window === 'undefined') return true;
  if (hasUserUnmutedInSession) return false;
  try {
    const saved = localStorage.getItem(SOUND_PREF_STORAGE_KEY);
    if (saved === 'unmuted') {
      hasUserUnmutedInSession = true;
      return false;
    }
    if (saved === 'muted') return true;
  } catch {
    // ignore storage error
  }
  return true;
}

function saveRememberedMuted(muted: boolean): void {
  hasUserUnmutedInSession = !muted;
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(SOUND_PREF_STORAGE_KEY, muted ? 'muted' : 'unmuted');
    window.dispatchEvent(new CustomEvent(SOUND_PREF_EVENT, { detail: { muted } }));
  } catch {
    // ignore storage error
  }
}

function isMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth < 768;
}

function getRememberedMobileExploreView(): 'reels' | 'grid' {
  if (typeof window === 'undefined') return 'reels';
  try {
    const saved = localStorage.getItem(EXPLORE_MOBILE_VIEW_PREF_KEY);
    if (saved === 'grid') return 'grid';
  } catch {
    // ignore
  }
  return 'reels';
}

function saveRememberedMobileExploreView(mode: 'reels' | 'grid'): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(EXPLORE_MOBILE_VIEW_PREF_KEY, mode);
  } catch {
    // ignore
  }
}

function isLiteModeOrExplicitDataSaver(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem('wavelink_data_saver_v1') === 'true';
  } catch {
    return false;
  }
}

function isQuotaExceededError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    msg.toLowerCase().includes('quota') ||
    msg.toLowerCase().includes('resource-exhausted') ||
    msg.toLowerCase().includes('resource exhausted')
  );
}

function inferPostCategory(post: Post): string {
  if (post.category && typeof post.category === 'string' && post.category.trim()) {
    const matched = EXPLORE_CATEGORIES.find(
      (c) => c.toLowerCase() === post.category!.trim().toLowerCase()
    );
    if (matched) return matched;
  }
  const text = `${post.content || ''} ${(post.hashtags || []).join(' ')} ${(post.keywords || []).join(' ')} ${post.songTitle || ''}`.toLowerCase();
  if (/(music|muziki|bongo|flava|amapiano|afrobeat|singeli|song|wimbo|dance)/.test(text)) return 'Music';
  if (/(comedy|vichekesho|funny|skit|joke|laugh|cheka|meme)/.test(text)) return 'Comedy';
  if (/(sport|football|soccer|soka|mpira|simba|yanga|goal|gym|afcon)/.test(text)) return 'Sports';
  if (/(fashion|mitindo|style|outfit|kitenge|kanga|dress|urembo)/.test(text)) return 'Fashion';
  if (/(food|chakula|mapishi|cook|recipe|pilau|biryani|nyama|ugali)/.test(text)) return 'Food';
  if (/(travel|safari|zanzibar|serengeti|kilimanjaro|beach|arusha|nairobi)/.test(text)) return 'Travel';
  if (/(tech|coding|code|software|phone|app|laptop|gadget|teknolojia)/.test(text)) return 'Tech';
  if (/(gaming|game|ps5|fifa|eafc|pubg|cod|esports|gamer)/.test(text)) return 'Gaming';
  if (/(art|sanaa|painting|drawing|design|sketch|photography|portrait)/.test(text)) return 'Art';
  if (/(education|elimu|school|shule|chuo|learn|study|tutorial|campus)/.test(text)) return 'Education';
  if (/(lifestyle|maisha|vlog|family|motivation|faith|baraka|biashara)/.test(text)) return 'Lifestyle';
  return 'Other';
}

function isLocalPost(post: Post, userCountryCode?: string): boolean {
  if (userCountryCode && post.countryCode) {
    if (post.countryCode.toLowerCase() === userCountryCode.toLowerCase()) return true;
  }
  const text = `${post.content || ''} ${post.locationTag || ''} ${(post.hashtags || []).join(' ')} ${(post.keywords || []).join(' ')}`.toLowerCase();
  return /(tanzania|dar es salaam|arusha|zanzibar|mwanza|dodoma|kenya|nairobi|mombasa|uganda|kampala|rwanda|kigali|east africa|swahili|bongo|local)/.test(
    text
  );
}

function extractDisplayHashtags(post: Post, cleanedCaptionText: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  const pushTag = (raw: string) => {
    const clean = raw.trim().replace(/^#+/, '');
    if (!clean || clean.length < 2 || clean.length > 32) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    tags.push(`#${clean}`);
  };
  (post.hashtags || []).forEach(pushTag);
  const inlineMatches = cleanedCaptionText.match(/#([a-zA-Z0-9_]{2,32})/g) || [];
  inlineMatches.forEach(pushTag);
  return tags.slice(0, 6);
}

interface ReelSlideItemProps {
  post: Post;
  isActive: boolean;
  shouldMountVideo: boolean;
  shouldPreloadNext: boolean;
  shouldBlockAutoplay: boolean;
  isMuted: boolean;
  onToggleSound: (e: React.MouseEvent) => void;
  isLiked: boolean;
  isSaved: boolean;
  isCopied: boolean;
  isOwnPost: boolean;
  isFollowingAuthor: boolean;
  onToggleFollow: (post: Post) => void;
  onOpenAuthorProfile: (authorId: string) => void;
  onSelectHashtag: (tag: string) => void;
  onToggleLike: (post: Post) => void;
  onDoubleTapLike: (post: Post) => void;
  onOpenComments: (post: Post) => void;
  onShare: (post: Post) => void;
  onToggleSave: (postId: string) => void;
  onOpenTip: (post: Post) => void;
  onReport: (post: Post) => void;
}

const ReelSlideItem: React.FC<ReelSlideItemProps> = ({
  post,
  isActive,
  shouldMountVideo,
  shouldPreloadNext,
  shouldBlockAutoplay,
  isMuted,
  onToggleSound,
  isLiked,
  isSaved,
  isCopied,
  isOwnPost,
  isFollowingAuthor,
  onToggleFollow,
  onOpenAuthorProfile,
  onSelectHashtag,
  onToggleLike,
  onDoubleTapLike,
  onOpenComments,
  onShare,
  onToggleSave,
  onOpenTip,
  onReport
}) => {
  const initialResolvedVideo = resolveMediaDisplayUrl(post.videoUrl || post.mediaUrl || '');
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() => {
    if (
      initialResolvedVideo &&
      (initialResolvedVideo.startsWith('https://') ||
        initialResolvedVideo.startsWith('http://') ||
        initialResolvedVideo.startsWith('/api/') ||
        initialResolvedVideo.startsWith('blob:'))
    ) {
      return initialResolvedVideo;
    }
    return null;
  });

  const [isBuffering, setIsBuffering] = useState<boolean>(false);
  const [isVideoReady, setIsVideoReady] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(shouldBlockAutoplay);
  const [hasEnded, setHasEnded] = useState<boolean>(false);
  const [progressPct, setProgressPct] = useState<number>(0);
  const [captionExpanded, setCaptionExpanded] = useState<boolean>(false);
  const [tapFlash, setTapFlash] = useState<{ key: number; mode: 'play' | 'pause' } | null>(null);
  const [heartBursts, setHeartBursts] = useState<Array<{ id: number; x: number; y: number }>>([]);
  const [userInitiatedPlay, setUserInitiatedPlay] = useState<boolean>(false);
  const [vidDimensions, setVidDimensions] = useState<{ width: number; height: number }>(() => ({
    width: post.videoWidth || 0,
    height: post.videoHeight || 0
  }));
  const [isLandscapeFullscreen, setIsLandscapeFullscreen] = useState<boolean>(false);

  const mainVideoRef = useRef<HTMLVideoElement | null>(null);
  const slideStageRef = useRef<HTMLDivElement | null>(null);
  const userPausedRef = useRef<boolean>(false);
  const lastTapTimeRef = useRef<number>(0);
  const singleTapTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (post.videoWidth && post.videoHeight && post.videoWidth > 0 && post.videoHeight > 0) {
      setVidDimensions({ width: post.videoWidth, height: post.videoHeight });
    }
  }, [post.id, post.videoWidth, post.videoHeight]);

  useEffect(() => {
    if (!shouldMountVideo) return;
    const directVideo = resolveMediaDisplayUrl(post.videoUrl || post.mediaUrl || '');
    if (
      directVideo &&
      (directVideo.startsWith('https://') ||
        directVideo.startsWith('http://') ||
        directVideo.startsWith('/api/') ||
        directVideo.startsWith('blob:'))
    ) {
      setResolvedSrc(directVideo);
      return;
    }

    let mounted = true;
    resolveVideoUrl(post.id, directVideo || post.videoUrl, post.hasVideoChunks)
      .then((url) => {
        if (mounted && url) {
          setResolvedSrc(resolveMediaDisplayUrl(url));
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [shouldMountVideo, post.id, post.videoUrl, post.mediaUrl, post.hasVideoChunks]);

  useEffect(() => {
    if (mainVideoRef.current) {
      mainVideoRef.current.muted = isMuted;
    }
  }, [isMuted]);

  useEffect(() => {
    const handleFsChange = () => {
      if (typeof document === 'undefined') return;
      const fsEl = document.fullscreenElement || (document as any).webkitFullscreenElement;
      if (!fsEl && isLandscapeFullscreen) {
        setIsLandscapeFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange as EventListener);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange as EventListener);
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
    };
  }, [isLandscapeFullscreen]);

  const pauseReel = useCallback(() => {
    if (mainVideoRef.current && !mainVideoRef.current.paused) {
      mainVideoRef.current.pause();
    }
    setIsBuffering(false);
    setIsPaused(true);
  }, []);

  const playReel = useCallback(() => {
    const vid = mainVideoRef.current;
    if (!vid) return;

    const wantUnmuted = !isMuted && hasUserUnmutedInSession;
    vid.muted = !wantUnmuted;
    setHasEnded(false);

    const playPromise = vid.play();
    if (playPromise !== undefined) {
      playPromise
        .then(() => {
          setIsBuffering(false);
          setIsPaused(false);
        })
        .catch(() => {
          if (mainVideoRef.current) {
            mainVideoRef.current.muted = true;
            mainVideoRef.current
              .play()
              .then(() => {
                setIsBuffering(false);
                setIsPaused(false);
              })
              .catch(() => {
                setIsBuffering(false);
                setIsPaused(true);
              });
          }
        });
    }
  }, [isMuted]);

  useEffect(() => {
    if (!shouldMountVideo || !resolvedSrc) {
      pauseReel();
      return;
    }

    if (isActive) {
      if (shouldBlockAutoplay && !userInitiatedPlay) {
        pauseReel();
        return;
      }
      if (!userPausedRef.current) {
        playReel();
      }
    } else {
      userPausedRef.current = false;
      setUserInitiatedPlay(false);
      setCaptionExpanded(false);
      setHasEnded(false);
      setProgressPct(0);
      pauseReel();
      if (mainVideoRef.current) {
        try {
          mainVideoRef.current.currentTime = 0;
        } catch {}
      }
    }
  }, [isActive, shouldMountVideo, resolvedSrc, shouldBlockAutoplay, userInitiatedPlay, playReel, pauseReel]);

  const showTapIndicator = (mode: 'play' | 'pause') => {
    const key = Date.now();
    setTapFlash({ key, mode });
    window.setTimeout(() => {
      setTapFlash((prev) => (prev && prev.key === key ? null : prev));
    }, 660);
  };

  const triggerHeartBurst = (clientX: number, clientY: number, containerEl: HTMLElement) => {
    const rect = containerEl.getBoundingClientRect();
    const x = Math.max(48, Math.min(rect.width - 48, clientX - rect.left));
    const y = Math.max(80, Math.min(rect.height - 120, clientY - rect.top));
    const id = Date.now() + Math.random();
    setHeartBursts((prev) => [...prev.slice(-3), { id, x, y }]);
    window.setTimeout(() => {
      setHeartBursts((prev) => prev.filter((h) => h.id !== id));
    }, 800);
  };

  const handleReplay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const vid = mainVideoRef.current;
    if (!vid) return;
    try {
      vid.currentTime = 0;
    } catch {}
    userPausedRef.current = false;
    setUserInitiatedPlay(true);
    setHasEnded(false);
    setProgressPct(0);
    playReel();
    showTapIndicator('play');
  };

  const handleVideoSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const now = Date.now();
    const elapsed = now - lastTapTimeRef.current;
    const containerEl = e.currentTarget;
    const tapX = e.clientX;
    const tapY = e.clientY;

    if (elapsed > 0 && elapsed < 270) {
      // Double tap -> Like with big heart burst (cancel pending single tap)
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapTimeRef.current = 0;
      triggerHeartBurst(tapX, tapY, containerEl);
      onDoubleTapLike(post);
      return;
    }

    lastTapTimeRef.current = now;
    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
    }

    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      const vid = mainVideoRef.current;
      if (!vid) return;

      if (vid.paused) {
        userPausedRef.current = false;
        setUserInitiatedPlay(true);
        if (hasEnded) {
          try {
            vid.currentTime = 0;
          } catch {}
        }
        playReel();
        showTapIndicator('play');
      } else {
        userPausedRef.current = true;
        pauseReel();
        showTapIndicator('pause');
      }
    }, 240);
  };

  const handleLoadedMetadata = () => {
    const vid = mainVideoRef.current;
    if (vid && vid.videoWidth > 0 && vid.videoHeight > 0) {
      setVidDimensions({ width: vid.videoWidth, height: vid.videoHeight });
    }
    setIsVideoReady(true);
    setIsBuffering(false);
    if (isActive && !userPausedRef.current && (!shouldBlockAutoplay || userInitiatedPlay)) {
      playReel();
    }
  };

  const handleToggleLandscapeFullscreen = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextState = !isLandscapeFullscreen;
    setIsLandscapeFullscreen(nextState);
    try {
      const targetEl = slideStageRef.current;
      const fsEl = document.fullscreenElement || (document as any).webkitFullscreenElement;
      if (nextState && targetEl && !fsEl) {
        if (typeof targetEl.requestFullscreen === 'function') {
          await targetEl.requestFullscreen().catch(() => {});
        } else if (typeof (targetEl as any).webkitRequestFullscreen === 'function') {
          await (targetEl as any).webkitRequestFullscreen();
        }
        if (typeof window !== 'undefined' && window.innerWidth < 768) {
          await (screen.orientation as any)?.lock?.('landscape').catch(() => {});
        }
      } else if (!nextState && fsEl) {
        await (screen.orientation as any)?.unlock?.();
        if (typeof document.exitFullscreen === 'function') {
          await document.exitFullscreen().catch(() => {});
        } else if (typeof (document as any).webkitExitFullscreen === 'function') {
          await (document as any).webkitExitFullscreen();
        }
      }
    } catch {
      // Safe CSS theater container fallback when Fullscreen API is restricted
    }
  };

  const posterUrl = resolveMediaDisplayUrl(
    post.thumbnailUrl || post.thumbUrl || post.imageUrl || ''
  ) || undefined;
  // Preload ONLY the next video; active/previous stay metadata until played
  const preloadMode: 'auto' | 'metadata' = shouldPreloadNext ? 'auto' : 'metadata';
  const cleanedCaptionText = useMemo(
    () => cleanCaption(post.content || post.text || ''),
    [post.content, post.text]
  );
  const displayHashtags = useMemo(
    () => extractDisplayHashtags(post, cleanedCaptionText),
    [post, cleanedCaptionText]
  );
  const hasExpandableCaption =
    cleanedCaptionText.length > 86 || cleanedCaptionText.includes('\n');

  const cachedAuthor = post.authorId ? getCachedUserProfile(post.authorId) : null;
  const authorDisplayName = cachedAuthor?.displayName || post.authorName || 'Waver';
  const authorDisplayPhoto = resolveMediaDisplayUrl(
    cachedAuthor?.photoURL ||
      post.authorPhotoURL ||
      post.authorPhoto ||
      `https://api.dicebear.com/7.x/shapes/svg?seed=${post.authorId}`
  );
  const authorDisplayEmail = cachedAuthor?.email || post.authorEmail || '';

  const showTapToPlayDataSaver =
    isActive && shouldBlockAutoplay && !userInitiatedPlay && isPaused;

  // Use object-fit: cover ONLY when ratio is within ~10% of 9:16; use object-fit: contain for landscape, square, 4:5, or unknown
  const isVertical9By16 = isNearVertical9By16(vidDimensions.width, vidDimensions.height);
  const isLandscapeVideo =
    vidDimensions.width > 0 &&
    vidDimensions.height > 0 &&
    vidDimensions.width > vidDimensions.height * 1.05;
  const mediaObjectFitClass = isVertical9By16
    ? 'object-cover md:object-contain'
    : 'object-contain';

  return (
    <div
      ref={slideStageRef}
      onClick={handleVideoSurfaceClick}
      className="relative w-full h-full bg-[#0C0A09] overflow-hidden flex items-center justify-center cursor-pointer select-none"
    >
      {/* Loading skeleton shimmer before poster/video renders */}
      {!isVideoReady && (
        <div
          aria-hidden="true"
          className="absolute inset-0 z-[1] bg-gradient-to-b from-stone-900 via-stone-800/95 to-stone-950 animate-pulse pointer-events-none"
        />
      )}

      {/* Subtle top buffering shimmer bar */}
      {isBuffering && isActive && (
        <div
          aria-hidden="true"
          className="absolute top-0 inset-x-0 h-0.5 z-30 bg-white/25 overflow-hidden pointer-events-none"
        >
          <div className="w-1/2 h-full bg-white/85 animate-pulse rounded-full" />
        </div>
      )}

      {/* Blurred, darkened, scaled copy of the thumbnail IMAGE behind contained video (NEVER a second <video> element) */}
      {posterUrl && (
        <div
          aria-hidden="true"
          className="absolute inset-0 z-[1] overflow-hidden pointer-events-none"
        >
          <img
            src={posterUrl}
            alt=""
            className="w-full h-full object-cover scale-110 blur-2xl opacity-65 brightness-50"
          />
          <div className="absolute inset-0 bg-black/35" />
        </div>
      )}

      {/* Main Video Stage: locked aspect-ratio container using CSS variables and flex constraints on PC */}
      <div
        style={
          {
            '--reel-stage-min-w': isLandscapeFullscreen ? '320px' : '360px',
            '--reel-stage-max-w': isLandscapeFullscreen
              ? 'min(1200px, 94vw)'
              : isLandscapeVideo
              ? 'min(760px, 88vw)'
              : 'min(456px, 90vw)',
            '--reel-stage-max-h': 'calc(100dvh - 5.25rem)'
          } as React.CSSProperties
        }
        className="relative z-10 w-full h-full flex items-center justify-center md:pt-12 md:pb-3 md:px-4"
      >
        <div
          className={`relative w-full h-full flex items-center justify-center overflow-hidden bg-black/40 transition-all duration-200 ${
            isLandscapeFullscreen
              ? 'md:w-[var(--reel-stage-max-w)] md:min-w-[var(--reel-stage-min-w)] md:max-w-[var(--reel-stage-max-w)] md:h-[var(--reel-stage-max-h)] md:max-h-[var(--reel-stage-max-h)] md:rounded-3xl'
              : 'md:w-[var(--reel-stage-max-w)] md:min-w-[var(--reel-stage-min-w)] md:max-w-[var(--reel-stage-max-w)] md:h-[var(--reel-stage-max-h)] md:max-h-[var(--reel-stage-max-h)] md:rounded-3xl md:border md:border-white/15'
          } md:shadow-[0_0_48px_rgba(0,0,0,0.55)]`}
        >
          {/* Blurred thumbnail image inside mobile/desktop stage behind contained videos */}
          {posterUrl && !isVertical9By16 && (
            <div aria-hidden="true" className="absolute inset-0 z-[1] overflow-hidden pointer-events-none">
              <img
                src={posterUrl}
                alt=""
                className="w-full h-full object-cover scale-110 blur-2xl opacity-65 brightness-50"
              />
              <div className="absolute inset-0 bg-black/30" />
            </div>
          )}

          {/* Poster thumbnail shown while video loads or when Data Saver blocks autoplay */}
          {posterUrl && (!shouldMountVideo || !isVideoReady || !resolvedSrc || showTapToPlayDataSaver) && (
            <img
              src={posterUrl}
              alt={cleanedCaptionText || 'Video preview'}
              decoding="async"
              onLoad={(e) => {
                const img = e.currentTarget;
                if (
                  img.naturalWidth > 0 &&
                  img.naturalHeight > 0 &&
                  vidDimensions.width === 0 &&
                  vidDimensions.height === 0
                ) {
                  setVidDimensions({ width: img.naturalWidth, height: img.naturalHeight });
                }
              }}
              className={`absolute inset-0 z-[2] w-full h-full ${mediaObjectFitClass} pointer-events-none`}
            />
          )}

          {/* Video element mounted ONLY for current, previous, and next slides */}
          {shouldMountVideo && resolvedSrc && (
            <video
              ref={mainVideoRef}
              src={resolvedSrc}
              poster={posterUrl}
              playsInline
              webkit-playsinline="true"
              loop
              muted={isMuted}
              preload={preloadMode}
              onLoadedMetadata={handleLoadedMetadata}
              onCanPlay={() => {
                setIsVideoReady(true);
                setIsBuffering(false);
              }}
              onWaiting={() => setIsBuffering(true)}
              onPlaying={() => {
                setIsVideoReady(true);
                setIsBuffering(false);
                setIsPaused(false);
                setHasEnded(false);
              }}
              onPause={() => setIsPaused(true)}
              onEnded={() => {
                setHasEnded(true);
                setIsPaused(true);
              }}
              onTimeUpdate={() => {
                const vid = mainVideoRef.current;
                if (!vid) return;
                if (vid.duration && Number.isFinite(vid.duration) && vid.duration > 0) {
                  setProgressPct(Math.min(100, (vid.currentTime / vid.duration) * 100));
                }
              }}
              className={`relative z-[2] w-full h-full transition-transform duration-300 ${
                isLandscapeFullscreen ? 'object-contain' : mediaObjectFitClass
              } pointer-events-none`}
            />
          )}

          {/* Soft Dark Top Gradient for legibility over bright videos */}
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-44 z-[9] bg-gradient-to-b from-black/75 via-black/35 to-transparent pointer-events-none"
          />

          {/* Soft Dark Bottom Gradient for caption & buttons legibility over bright videos */}
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-64 z-[9] bg-gradient-to-t from-black/88 via-black/48 to-transparent pointer-events-none"
          />

          {/* Double-Tap Heart Burst Overlay */}
          {heartBursts.map((burst) => (
            <div
              key={burst.id}
              aria-hidden="true"
              style={{ left: `${burst.x}px`, top: `${burst.y}px` }}
              className="wavelink-reel-heart-burst absolute z-30 pointer-events-none drop-shadow-[0_6px_22px_rgba(244,63,94,0.65)]"
            >
              <Heart size={88} className="text-[#F43F5E] fill-[#F43F5E]" />
            </div>
          ))}

          {/* Single-Tap Brief Play/Pause Icon Flash */}
          {tapFlash && (
            <div
              key={tapFlash.key}
              aria-hidden="true"
              className="wavelink-reel-tap-indicator absolute inset-0 z-25 flex items-center justify-center pointer-events-none"
            >
              <div className="w-16 h-16 rounded-full bg-black/55 backdrop-blur-md border border-white/25 text-white flex items-center justify-center shadow-2xl">
                {tapFlash.mode === 'pause' ? (
                  <Pause size={30} className="fill-white" />
                ) : (
                  <Play size={30} className="fill-white ml-0.5" />
                )}
              </div>
            </div>
          )}

          {/* Tap-to-Play Overlay when Lite Mode / Data Saver blocks autoplay OR when user paused/ended */}
          {(showTapToPlayDataSaver || hasEnded || (isPaused && isActive && userPausedRef.current)) && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 pointer-events-none">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (hasEnded) {
                    handleReplay(e);
                  } else {
                    userPausedRef.current = false;
                    setUserInitiatedPlay(true);
                    playReel();
                    showTapIndicator('play');
                  }
                }}
                aria-label={hasEnded ? 'Replay video' : 'Play video'}
                className="pointer-events-auto min-w-[60px] min-h-[60px] w-16 h-16 rounded-full bg-black/55 hover:bg-black/70 backdrop-blur-md border border-white/30 text-white flex items-center justify-center shadow-2xl transition active:scale-95 cursor-pointer"
              >
                {hasEnded ? (
                  <RotateCcw size={26} />
                ) : (
                  <Play size={28} className="fill-white ml-1" />
                )}
              </button>
              {showTapToPlayDataSaver && (
                <span className="px-3 py-1 rounded-full bg-black/60 backdrop-blur-md border border-white/20 text-[11px] font-bold text-white/95 shadow-md">
                  Data Saver • Tap to play
                </span>
              )}
              {!showTapToPlayDataSaver && !hasEnded && progressPct > 4 && (
                <button
                  type="button"
                  onClick={handleReplay}
                  className="pointer-events-auto min-h-[38px] px-3.5 py-1.5 rounded-full bg-black/60 hover:bg-black/75 backdrop-blur-md border border-white/25 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-md transition active:scale-95 cursor-pointer"
                >
                  <RotateCcw size={13} />
                  <span>Replay</span>
                </button>
              )}
            </div>
          )}

          {/* Top-Left Creator Pill (Avatar, Name, Follow Button) with safe-area padding */}
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              top: 'calc(max(0.5rem, env(safe-area-inset-top, 0px)) + 3.6rem)',
              left: 'max(0.75rem, env(safe-area-inset-left, 0px))'
            }}
            className="absolute md:!top-3.5 right-16 z-20 flex items-center gap-2 pointer-events-none"
          >
            <div className="inline-flex items-center gap-2 pl-1.5 pr-2 py-1 rounded-full bg-black/45 backdrop-blur-md border border-white/20 shadow-lg max-w-full pointer-events-auto">
              <button
                type="button"
                onClick={() => onOpenAuthorProfile(post.authorId)}
                className="flex items-center gap-2 min-w-0 min-h-[36px] text-left cursor-pointer group"
                aria-label={`View ${authorDisplayName}'s profile`}
              >
                <Avatar
                  uid={post.authorId}
                  src={authorDisplayPhoto}
                  alt={authorDisplayName}
                  fallbackName={authorDisplayName}
                  size={34}
                  showStatus={false}
                  ringClassName="ring-1.5 ring-white/85 bg-stone-800 shrink-0"
                />
                <div className="min-w-0 pr-0.5">
                  <div className="flex items-center gap-1 min-w-0">
                    <span className="font-extrabold text-xs sm:text-sm text-white truncate max-w-[125px] sm:max-w-[175px] group-hover:underline">
                      {authorDisplayName}
                    </span>
                    <CrystalBadge email={authorDisplayEmail} name="" size="sm" />
                    {post.aiGenerated && (
                      <span className="px-1.5 py-0.5 rounded-full bg-white/15 text-white/90 text-[9px] font-bold uppercase tracking-wider inline-flex items-center gap-0.5 shrink-0">
                        <Sparkles size={8} />
                        <span>AI</span>
                      </span>
                    )}
                  </div>
                </div>
              </button>

              {!isOwnPost && (
                <button
                  type="button"
                  onClick={() => onToggleFollow(post)}
                  aria-label={
                    isFollowingAuthor
                      ? `Unfollow ${authorDisplayName}`
                      : `Follow ${authorDisplayName}`
                  }
                  className={`min-h-[32px] px-3 py-1 rounded-full text-[11px] font-extrabold flex items-center gap-1 transition active:scale-95 cursor-pointer shrink-0 ${
                    isFollowingAuthor
                      ? 'bg-white/20 text-white border border-white/30'
                      : 'bg-[#2563EB] hover:bg-blue-600 text-white shadow-xs'
                  }`}
                >
                  {isFollowingAuthor ? (
                    <>
                      <UserCheck size={12} />
                      <span>Following</span>
                    </>
                  ) : (
                    <>
                      <UserPlus size={12} />
                      <span>Follow</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Top-Right Mute/Unmute & Fullscreen Controls (symmetrical with Creator Pill, >= 44px tap target) */}
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              top: 'calc(max(0.5rem, env(safe-area-inset-top, 0px)) + 3.6rem)',
              right: 'max(0.75rem, env(safe-area-inset-right, 0px))'
            }}
            className="absolute md:!top-3.5 z-20 flex items-center gap-2 pointer-events-auto"
          >
            <button
              type="button"
              onClick={handleToggleLandscapeFullscreen}
              aria-label={isLandscapeFullscreen ? 'Exit full screen' : 'Full screen'}
              title={isLandscapeFullscreen ? 'Exit full screen' : 'Full screen'}
              className="min-w-[44px] min-h-[44px] rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md border border-white/20 text-white flex items-center justify-center shadow-lg transition active:scale-95 cursor-pointer"
            >
              {isLandscapeFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
            </button>

            <button
              type="button"
              onClick={onToggleSound}
              aria-label={isMuted ? 'Unmute video' : 'Mute video'}
              title={isMuted ? 'Unmute' : 'Mute'}
              className="min-w-[44px] min-h-[44px] rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md border border-white/20 text-white flex items-center justify-center shadow-lg transition active:scale-95 cursor-pointer"
            >
              {isMuted ? <VolumeX size={18} /> : <Volume2 size={18} className="text-[#10B981]" />}
            </button>
          </div>

          {/* Bottom-Left Clean Caption & Clickable Hashtags (2 lines with "more" expand, safe-area padded) */}
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              left: 'max(0.875rem, env(safe-area-inset-left, 0px))',
              bottom: 'calc(max(1rem, env(safe-area-inset-bottom, 0px)) + 0.5rem)'
            }}
            className="absolute right-[4.75rem] md:right-4 z-20 flex flex-col gap-2 text-white pointer-events-auto max-w-[calc(100%-5.75rem)] md:max-w-[calc(100%-2rem)]"
          >
            {cleanedCaptionText && (
              <div className="space-y-1">
                <p
                  className={`text-[13px] sm:text-sm text-white/95 leading-snug break-words drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] ${
                    captionExpanded ? 'max-h-40 overflow-y-auto pr-1' : 'line-clamp-2'
                  }`}
                >
                  {cleanedCaptionText}
                </p>
                {hasExpandableCaption && (
                  <button
                    type="button"
                    onClick={() => setCaptionExpanded((prev) => !prev)}
                    className="text-xs font-extrabold text-white/85 hover:text-white underline-offset-2 hover:underline cursor-pointer"
                  >
                    {captionExpanded ? 'less' : 'more'}
                  </button>
                )}
              </div>
            )}

            {displayHashtags.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {displayHashtags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => onSelectHashtag(tag)}
                    className="px-2 py-0.5 rounded-full bg-black/40 hover:bg-black/65 backdrop-blur-xs border border-white/15 text-[11px] font-bold text-sky-300 transition active:scale-95 cursor-pointer"
                  >
                    {tag}
                  </button>
                ))}
              </div>
            )}

            {post.songTitle && (
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-white/90 truncate max-w-full drop-shadow-xs">
                <Music size={12} className="text-[#10B981] shrink-0" />
                <span className="truncate">
                  {post.songTitle}
                  {post.songArtist ? ` · ${post.songArtist}` : ''}
                </span>
              </div>
            )}
          </div>

          {/* Thin Progress Line pinned to the bottom edge */}
          <div
            aria-hidden="true"
            style={{ bottom: 'env(safe-area-inset-bottom, 0px)' }}
            className="absolute inset-x-0 z-25 h-[3px] bg-white/20 pointer-events-none"
          >
            <div
              className="h-full bg-white/95 transition-[width] duration-150 ease-linear"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Right-Side Column of Round Glass Action Buttons (Like, Comment, Share, Save, Tip + Report) */}
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            right: 'max(0.625rem, env(safe-area-inset-right, 0px))',
            bottom: 'calc(max(1rem, env(safe-area-inset-bottom, 0px)) + 0.5rem)'
          }}
          className="absolute md:static md:ml-3.5 md:self-end md:mb-6 z-20 flex flex-col items-center gap-3 pointer-events-auto"
        >
          <button
            type="button"
            onClick={() => onToggleLike(post)}
            aria-label={isLiked ? 'Unlike video' : 'Like video'}
            className="flex flex-col items-center gap-1 group cursor-pointer min-w-[44px] min-h-[44px]"
          >
            <span
              className={`w-11 h-11 rounded-full flex items-center justify-center border transition active:scale-90 shadow-lg ${
                isLiked
                  ? 'bg-[#F43F5E] border-[#F43F5E] text-white shadow-[#F43F5E]/35'
                  : 'bg-black/45 hover:bg-black/65 backdrop-blur-md border-white/25 text-white'
              }`}
            >
              <Heart size={21} className={isLiked ? 'fill-white' : ''} />
            </span>
            <span className="text-[11px] font-mono font-bold text-white tabular-nums drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]">
              {formatCompactNumber(post.likesCount || 0)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenComments(post)}
            aria-label="Open comments"
            className="flex flex-col items-center gap-1 group cursor-pointer min-w-[44px] min-h-[44px]"
          >
            <span className="w-11 h-11 rounded-full bg-black/45 hover:bg-[#2563EB] backdrop-blur-md border border-white/25 text-white flex items-center justify-center transition active:scale-90 shadow-lg">
              <MessageCircle size={20} />
            </span>
            <span className="text-[11px] font-mono font-bold text-white tabular-nums drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]">
              {formatCompactNumber(post.commentsCount || 0)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onShare(post)}
            aria-label="Share video"
            className="flex flex-col items-center gap-1 group cursor-pointer min-w-[44px] min-h-[44px]"
          >
            <span
              className={`w-11 h-11 rounded-full flex items-center justify-center border transition active:scale-90 shadow-lg ${
                isCopied
                  ? 'bg-[#10B981] border-[#10B981] text-white'
                  : 'bg-black/45 hover:bg-[#0284C7] backdrop-blur-md border-white/25 text-white'
              }`}
            >
              {isCopied ? <Check size={19} /> : <Share2 size={19} />}
            </span>
            <span className="text-[11px] font-mono font-bold text-white tabular-nums drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]">
              {isCopied ? 'Shared' : post.sharesCount ? formatCompactNumber(post.sharesCount) : 'Share'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onToggleSave(post.id)}
            aria-label={isSaved ? 'Remove from saved' : 'Save video'}
            className="flex flex-col items-center gap-1 group cursor-pointer min-w-[44px] min-h-[44px]"
          >
            <span
              className={`w-11 h-11 rounded-full flex items-center justify-center border transition active:scale-90 shadow-lg ${
                isSaved
                  ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-[#2563EB]/35'
                  : 'bg-black/45 hover:bg-black/65 backdrop-blur-md border-white/25 text-white'
              }`}
            >
              <Bookmark size={19} className={isSaved ? 'fill-white' : ''} />
            </span>
            <span className="text-[11px] font-mono font-bold text-white tabular-nums drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]">
              {formatCompactNumber(post.savesCount || 0)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenTip(post)}
            aria-label={`Tip ${authorDisplayName}`}
            className="flex flex-col items-center gap-1 group cursor-pointer min-w-[44px] min-h-[44px]"
          >
            <span className="w-11 h-11 rounded-full bg-gradient-to-tr from-[#0D9488] to-[#2563EB] hover:opacity-95 border border-white/35 text-white flex items-center justify-center transition active:scale-90 shadow-lg shadow-[#0D9488]/30">
              <HandCoins size={19} />
            </span>
            <span className="text-[10px] font-extrabold text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]">
              Tip
            </span>
          </button>

          <button
            type="button"
            onClick={() => onReport(post)}
            aria-label="Report video"
            className="flex flex-col items-center gap-0.5 group cursor-pointer min-w-[44px] min-h-[44px]"
          >
            <span className="w-10 h-10 rounded-full bg-black/40 hover:bg-rose-600/80 backdrop-blur-md border border-white/20 text-white/85 hover:text-white flex items-center justify-center transition active:scale-90 shadow-md">
              <Flag size={15} />
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

export const VideosHubView: React.FC<VideosHubViewProps> = ({
  onNavigateToFeed,
  onExitExplore,
  onJoinChallenge,
  onOpenChallengesTab,
  onViewProfile,
  onOpenProfileFromReels,
  restoreReelTarget,
  onClearRestoreReelTarget
}) => {
  const {
    currentUser,
    userProfile,
    isAdmin,
    isProEffective,
    toggleSavePost,
    reportContent,
    updateUserProfile,
    showGlobalToast
  } = useAuth();
  const isProTier = Boolean(isProEffective || isAdmin);
  const maxVideoSeconds = getMaxVideoDurationSeconds(isProTier);
  const { jobs: videoUploadJobs } = useVideoUploadQueue();
  const activeOrFailedVideoJobs = videoUploadJobs.filter((j) => j.status !== 'completed');
  const dataSaverState = useDataSaver();
  const shouldBlockReelAutoplay = useMemo(
    () => Boolean(dataSaverState.enabled),
    [dataSaverState.enabled]
  );

  // Active Weekly Challenge banner (uses shared 5-min memory/localStorage cache — 0 extra reads)
  const [activeExploreChallenge, setActiveExploreChallenge] = useState<CreatorChallenge | null>(null);
  const [winnersWallChallenge, setWinnersWallChallenge] = useState<CreatorChallenge | null>(null);

  useEffect(() => {
    let active = true;
    fetchChallengesCached(false)
      .then((list) => {
        if (!active) return;
        setActiveExploreChallenge(getActiveChallengeFromList(list));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Explore vs Full-Screen Reels Player state
  // On mobile (<768px), open straight into Full-Screen Reels unless user explicitly chose Grid view (remembered in localStorage)
  // On desktop (>=768px), keep Explore Grid layout unchanged as default
  const [viewMode, setViewMode] = useState<'explore' | 'reels'>(() => {
    if (restoreReelTarget) return 'reels';
    if (isMobileViewport() && getRememberedMobileExploreView() !== 'grid') {
      return 'reels';
    }
    return 'explore';
  });
  const reelsEntryOriginRef = useRef<'explore-tab' | 'grid'>(
    restoreReelTarget || (isMobileViewport() && getRememberedMobileExploreView() !== 'grid')
      ? 'explore-tab'
      : 'grid'
  );
  const [reelsQueue, setReelsQueue] = useState<Post[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(() =>
    restoreReelTarget ? Math.max(0, restoreReelTarget.index) : 0
  );
  const savedScrollYRef = useRef<number>(exploreSessionCache.scrollY);
  const [isSearchOpenInReels, setIsSearchOpenInReels] = useState<boolean>(false);
  const [followedIds, setFollowedIds] = useState<string[]>(() => userProfile?.followingIds || []);
  const [, setAuthorCacheTick] = useState<number>(0);

  useEffect(() => {
    if (userProfile?.followingIds) {
      setFollowedIds(userProfile.followingIds);
    }
  }, [userProfile?.followingIds]);

  // Explore Posts state (seeded from in-memory session cache for 0 extra Firestore reads)
  const [explorePosts, setExplorePosts] = useState<Post[]>(() => exploreSessionCache.posts);
  const [lastVisibleDoc, setLastVisibleDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(
    () => exploreSessionCache.lastVisibleDoc
  );
  const [hasMorePosts, setHasMorePosts] = useState<boolean>(() => exploreSessionCache.hasMore);
  const [isLoading, setIsLoading] = useState<boolean>(() => exploreSessionCache.posts.length === 0);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [quotaErrorBanner, setQuotaErrorBanner] = useState<string | null>(null);

  // Explore Category, Search, AI Filter & Hover Preview state
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeHoverPostId, setActiveHoverPostId] = useState<string | null>(null);
  const [hideAiGenerated, setHideAiGenerated] = useState<boolean>(() => {
    if (userProfile?.hideAiGenerated !== undefined) return Boolean(userProfile.hideAiGenerated);
    try {
      return localStorage.getItem('wavelink_hide_ai_generated') === '1';
    } catch {
      return false;
    }
  });
  const [hiddenPostIds, setHiddenPostIds] = useState<string[]>([]);

  // Pick-Your-Interests modal state (opens automatically on first visit to Explore if not completed)
  const [isInterestModalOpen, setIsInterestModalOpen] = useState<boolean>(false);

  // Selected Photo / Text Post Detail Modal state
  const [selectedDetailPost, setSelectedDetailPost] = useState<Post | null>(null);
  const [quickActionPost, setQuickActionPost] = useState<Post | null>(null);

  // Admin AI Tagging Backfill Tool state
  const [showBackfillPanel, setShowBackfillPanel] = useState<boolean>(false);
  const [isBackfilling, setIsBackfilling] = useState<boolean>(false);
  const [backfillStats, setBackfillStats] = useState<{
    processed: number;
    tagged: number;
    skipped: number;
    readsUsed: number;
    writesUsed: number;
    statusText: string;
  }>({
    processed: 0,
    tagged: 0,
    skipped: 0,
    readsUsed: 0,
    writesUsed: 0,
    statusText: 'Ready to tag untagged videos in batches of 10.'
  });

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState<boolean>(() => getRememberedMuted());
  const [activeCommentsPost, setActiveCommentsPost] = useState<Post | null>(null);
  const [activeSharePost, setActiveSharePost] = useState<Post | null>(null);
  const [tippingPost, setTippingPost] = useState<Post | null>(null);

  // Video Uploader state
  const [showUploadBox, setShowUploadBox] = useState(false);
  const [videoCaption, setVideoCaption] = useState('');
  const [selectedVideoFile, setSelectedVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState<number>(30);
  const [videoTrimStart, setVideoTrimStart] = useState<number>(0);
  const [videoTrimEnd, setVideoTrimEnd] = useState<number>(30);
  const [isUploadingVideo, setIsUploadingVideo] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatusText] = useState('Preparing video...');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [sizeLimitWarning, setSizeLimitWarning] = useState<{
    message: string;
    canUpgrade: boolean;
  } | null>(null);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);

  const videoInputRef = useRef<HTMLInputElement>(null);
  const pagerRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Map<number, HTMLElement>>(new Map());
  const autoVideoTopUpCountRef = useRef<number>(0);
  const ignoreNextPopstateRef = useRef<boolean>(false);
  const prevSheetOpenInReelsRef = useRef<boolean>(false);
  const pendingScrollRestoreIdxRef = useRef<number | null>(
    restoreReelTarget ? Math.max(0, restoreReelTarget.index) : null
  );

  // Prompt user to choose interests on first visit to Explore
  useEffect(() => {
    if (!currentUser?.uid) return;
    if (!hasUserCompletedOrSkippedInterests(currentUser.uid, userProfile)) {
      setIsInterestModalOpen(true);
    }
  }, [currentUser?.uid, userProfile]);

  useEffect(() => {
    const handleSoundPref = (e: Event) => {
      const customEvent = e as CustomEvent<{ muted: boolean }>;
      if (customEvent.detail && typeof customEvent.detail.muted === 'boolean') {
        setIsMuted(customEvent.detail.muted);
      }
    };
    window.addEventListener(SOUND_PREF_EVENT, handleSoundPref);
    return () => window.removeEventListener(SOUND_PREF_EVENT, handleSoundPref);
  }, []);

  const mergePostsIntoSessionCache = useCallback((incoming: Post[]) => {
    if (incoming.length === 0) return;
    setExplorePosts((prev) => {
      const map = new Map<string, Post>();
      for (const p of prev) map.set(p.id, p);
      for (const p of incoming) map.set(p.id, p);
      const merged = Array.from(map.values()).sort((a, b) =>
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      );
      exploreSessionCache.posts = merged;
      return merged;
    });
  }, []);

  // Load initial Explore page (limit 14) ONLY if session cache is empty
  const loadInitialExplorePosts = useCallback(async (forceRefresh = false) => {
    if (!forceRefresh && exploreSessionCache.posts.length > 0) {
      setExplorePosts(exploreSessionCache.posts);
      setLastVisibleDoc(exploreSessionCache.lastVisibleDoc);
      setHasMorePosts(exploreSessionCache.hasMore);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setQuotaErrorBanner(null);
    try {
      const q = query(
        collection(db, 'posts'),
        orderBy('createdAt', 'desc'),
        limit(EXPLORE_PAGE_SIZE)
      );
      const snapshot = await getDocs(q);
      const list: Post[] = [];
      snapshot.forEach((d) => {
        list.push(normalizePostDocument(d.id, d.data() as Record<string, any>));
      });
      exploreSessionCache.posts = list;
      const lastDoc = snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null;
      const hasMore = snapshot.docs.length >= EXPLORE_PAGE_SIZE;
      exploreSessionCache.lastVisibleDoc = lastDoc;
      exploreSessionCache.hasMore = hasMore;

      setExplorePosts(list);
      setLastVisibleDoc(lastDoc);
      setHasMorePosts(hasMore);
    } catch (error) {
      if (isQuotaExceededError(error)) {
        setQuotaErrorBanner(
          'Daily database read quota reached. Showing cached Explore posts — please try again shortly.'
        );
      } else {
        handleFirestoreError(error, OperationType.LIST, 'posts');
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loadMoreExplorePosts = useCallback(async () => {
    if (!lastVisibleDoc || isLoadingMore || !hasMorePosts) return;
    setIsLoadingMore(true);
    setQuotaErrorBanner(null);
    try {
      const q = query(
        collection(db, 'posts'),
        orderBy('createdAt', 'desc'),
        startAfter(lastVisibleDoc),
        limit(EXPLORE_PAGE_SIZE)
      );
      const snapshot = await getDocs(q);
      const list: Post[] = [];
      snapshot.forEach((d) => {
        list.push(normalizePostDocument(d.id, d.data() as Record<string, any>));
      });
      if (list.length > 0) {
        mergePostsIntoSessionCache(list);
      }
      const nextLastDoc =
        snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : lastVisibleDoc;
      const more = snapshot.docs.length >= EXPLORE_PAGE_SIZE;
      exploreSessionCache.lastVisibleDoc = nextLastDoc;
      exploreSessionCache.hasMore = more;
      setLastVisibleDoc(nextLastDoc);
      setHasMorePosts(more);
    } catch (error) {
      if (isQuotaExceededError(error)) {
        setQuotaErrorBanner(
          'Daily database read quota reached. Showing cached posts in memory.'
        );
      } else {
        handleFirestoreError(error, OperationType.LIST, 'posts');
      }
    } finally {
      setIsLoadingMore(false);
    }
  }, [lastVisibleDoc, isLoadingMore, hasMorePosts, mergePostsIntoSessionCache]);

  useEffect(() => {
    void loadInitialExplorePosts(false);
  }, [loadInitialExplorePosts]);

  // Targeted 1-page query when a user taps a specific category chip (cached per session so each chip queries at most once)
  useEffect(() => {
    if (selectedCategory === 'All' || selectedCategory === 'Local') return;
    if (exploreSessionCache.fetchedCategories.has(selectedCategory)) return;

    const runCategoryQuery = async () => {
      exploreSessionCache.fetchedCategories.add(selectedCategory);
      try {
        const q = query(
          collection(db, 'posts'),
          where('category', '==', selectedCategory),
          limit(EXPLORE_PAGE_SIZE)
        );
        const snap = await getDocs(q);
        const found: Post[] = [];
        snap.forEach((d) => found.push(normalizePostDocument(d.id, d.data() as Record<string, any>)));
        if (found.length > 0) {
          mergePostsIntoSessionCache(found);
        }
      } catch (err) {
        if (isQuotaExceededError(err)) {
          setQuotaErrorBanner(
            'Daily database read quota reached. Filtering from cached Explore posts.'
          );
        }
      }
    };
    void runCategoryQuery();
  }, [selectedCategory, mergePostsIntoSessionCache]);

  // Targeted keyword array-contains query when user searches a keyword (debounced 450ms, cached per token, 0 Gemini calls)
  useEffect(() => {
    const cleanTerm = searchQuery.trim().toLowerCase().replace(/^[@#]/, '');
    if (cleanTerm.length < 3) return;
    const primaryToken = cleanTerm.split(/\s+/)[0];
    if (!primaryToken || primaryToken.length < 3) return;
    if (exploreSessionCache.fetchedKeywords.has(primaryToken)) return;

    const timer = window.setTimeout(async () => {
      exploreSessionCache.fetchedKeywords.add(primaryToken);
      try {
        const q = query(
          collection(db, 'posts'),
          where('keywords', 'array-contains', primaryToken),
          limit(EXPLORE_PAGE_SIZE)
        );
        const snap = await getDocs(q);
        const found: Post[] = [];
        snap.forEach((d) => found.push(normalizePostDocument(d.id, d.data() as Record<string, any>)));
        if (found.length > 0) {
          mergePostsIntoSessionCache(found);
        }
      } catch {
        // Client-side search over cached posts continues seamlessly
      }
    }, 450);

    return () => window.clearTimeout(timer);
  }, [searchQuery, mergePostsIntoSessionCache]);

  // Listen for newly uploaded video posts and external "open in reels" requests
  useEffect(() => {
    const handleVideoPostCreated = (event: Event) => {
      const customEvent = event as CustomEvent<Post>;
      const created = customEvent.detail;
      if (!created || !created.id) return;
      mergePostsIntoSessionCache([created]);
    };

    const handleOpenReelsQueue = (event: Event) => {
      const customEvent = event as CustomEvent<OpenReelsQueueEventDetail>;
      const detail = customEvent.detail;
      if (!detail || !detail.startPost) return;
      const queue =
        detail.queue && detail.queue.length > 0 ? detail.queue : [detail.startPost];
      const idx = Math.max(
        0,
        queue.findIndex((p) => p.id === detail.startPost.id)
      );
      savedScrollYRef.current = window.scrollY;
      exploreSessionCache.scrollY = window.scrollY;
      reelsEntryOriginRef.current = 'grid';
      externalQueueOverrideRef.current = true;
      setActiveHoverPostId(null);
      setReelsQueue(queue);
      setActiveIndex(idx);
      pendingScrollRestoreIdxRef.current = idx;
      setViewMode('reels');
    };

    window.addEventListener('wavelink:video-post-created', handleVideoPostCreated);
    window.addEventListener('wavelink:post-created', handleVideoPostCreated);
    window.addEventListener('wavelink:realtime-top-post', handleVideoPostCreated);
    window.addEventListener('wavelink:open-reels-queue', handleOpenReelsQueue);
    return () => {
      window.removeEventListener('wavelink:video-post-created', handleVideoPostCreated);
      window.removeEventListener('wavelink:post-created', handleVideoPostCreated);
      window.removeEventListener('wavelink:realtime-top-post', handleVideoPostCreated);
      window.removeEventListener('wavelink:open-reels-queue', handleOpenReelsQueue);
    };
  }, [mergePostsIntoSessionCache]);

  const userInterests = useMemo(
    () => getSavedUserInterests(currentUser?.uid, userProfile?.interests),
    [currentUser?.uid, userProfile?.interests]
  );

  const userInterestCategories = useMemo(
    () => mapUserInterestsToExploreCategories(userInterests),
    [userInterests]
  );

  // Filter & rank Explore posts by visibility, AI filter, selected category, search keywords, and user interests
  const visibleExplorePosts = useMemo(() => {
    const blockedIds = userProfile?.blockedUserIds || [];
    const mutedIds = userProfile?.mutedUserIds || [];
    const qLower = searchQuery.trim().toLowerCase();
    const searchTokens = qLower
      .replace(/[@#]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const eligible = explorePosts.filter((post) => {
      if (hiddenPostIds.includes(post.id)) return false;
      if (post.isHidden && post.authorId !== currentUser?.uid && !isAdmin) return false;
      if (blockedIds.includes(post.authorId)) return false;
      if (mutedIds.includes(post.authorId)) return false;
      const authorCached = post.authorId ? getCachedUserProfile(post.authorId) : null;
      if (currentUser?.uid && (authorCached?.blockedUserIds || []).includes(currentUser.uid)) {
        return false;
      }
      if (post.authorId !== currentUser?.uid && !isAdmin) {
        const audience = post.audience || 'public';
        if (audience === 'followers' && !(userProfile?.followingIds || []).includes(post.authorId)) {
          return false;
        }
        if (
          audience === 'close_friends' &&
          (!currentUser?.uid || !(authorCached?.closeFriendIds || []).includes(currentUser.uid))
        ) {
          return false;
        }
      }

      if (hideAiGenerated && post.aiGenerated) {
        return false;
      }

      // Search box matches AI keywords, category, caption, hashtags, and creator name/username
      // (Note: when searching, videos outside user's interests still appear if they match the search!)
      if (searchTokens.length > 0) {
        const postCategory = inferPostCategory(post).toLowerCase();
        const postKeywords = (post.keywords || []).map((k) => k.toLowerCase());
        const postHashtags = (post.hashtags || []).map((h) => h.toLowerCase());
        const cleanText = cleanCaption(post.content || post.text).toLowerCase();
        const creatorText = `${post.authorName || ''} ${post.authorUsername || ''}`.toLowerCase();

        return searchTokens.every(
          (tok) =>
            postCategory.includes(tok) ||
            postKeywords.some((kw) => kw.includes(tok)) ||
            postHashtags.some((ht) => ht.includes(tok)) ||
            cleanText.includes(tok) ||
            creatorText.includes(tok)
        );
      }

      // When a specific category chip is selected, show ONLY posts in that category
      if (selectedCategory === 'Local') {
        return isLocalPost(post, userProfile?.countryCode);
      }
      if (selectedCategory !== 'All') {
        const postCat = inferPostCategory(post);
        return postCat.toLowerCase() === selectedCategory.toLowerCase();
      }

      return true;
    });

    // When on "All" ("Made for you") with no active search query, rank posts matching user's interests
    // mixed with trending posts (~30%) for variety (or newest + most liked if no interests saved)
    if (selectedCategory === 'All' && searchTokens.length === 0) {
      if (userInterestCategories.length > 0) {
        const interestMatched: Post[] = [];
        const trendingOther: Post[] = [];

        for (const post of eligible) {
          const cat = inferPostCategory(post);
          const score = scorePostByInterests(post, userInterests);
          if (userInterestCategories.includes(cat) || score >= 3) {
            interestMatched.push(post);
          } else {
            trendingOther.push(post);
          }
        }

        trendingOther.sort(
          (a, b) =>
            (b.likesCount || 0) * 2 +
            (b.commentsCount || 0) * 3 -
            ((a.likesCount || 0) * 2 + (a.commentsCount || 0) * 3)
        );

        // Interleave 2 interest-matched posts with 1 trending post for discovery variety
        const mixed: Post[] = [];
        let iIdx = 0;
        let tIdx = 0;
        while (iIdx < interestMatched.length || tIdx < trendingOther.length) {
          for (let k = 0; k < 2 && iIdx < interestMatched.length; k++) {
            mixed.push(interestMatched[iIdx++]);
          }
          if (tIdx < trendingOther.length) {
            mixed.push(trendingOther[tIdx++]);
          }
        }
        return mixed;
      }

      // No saved interests yet: blend newest + most liked
      return [...eligible].sort((a, b) => {
        const scoreA = (a.likesCount || 0) * 2 + (a.commentsCount || 0) * 3;
        const scoreB = (b.likesCount || 0) * 2 + (b.commentsCount || 0) * 3;
        const timeA = Date.parse(String(a.createdAt || '')) || 0;
        const timeB = Date.parse(String(b.createdAt || '')) || 0;
        // Blend recency (hours) with engagement so newest popular videos lead
        const rankA = timeA / 3_600_000 + Math.min(48, scoreA * 1.5);
        const rankB = timeB / 3_600_000 + Math.min(48, scoreB * 1.5);
        return rankB - rankA;
      });
    }

    return eligible;
  }, [
    explorePosts,
    hiddenPostIds,
    currentUser?.uid,
    isAdmin,
    userProfile?.blockedUserIds,
    userProfile?.mutedUserIds,
    userProfile?.followingIds,
    userProfile?.countryCode,
    hideAiGenerated,
    searchQuery,
    selectedCategory,
    userInterests,
    userInterestCategories
  ]);

  // Videos-only queue extracted from visible Explore list for swipe navigation in Reels (no photos or text posts)
  const exploreVideoQueue = useMemo(
    () =>
      visibleExplorePosts.filter((p) =>
        Boolean(p.videoUrl || p.hasVideoChunks || p.mediaType === 'video')
      ),
    [visibleExplorePosts]
  );

  const reelsQueueRef = useRef<Post[]>(reelsQueue);
  reelsQueueRef.current = reelsQueue;
  const activeIndexRef = useRef<number>(activeIndex);
  activeIndexRef.current = activeIndex;
  const externalQueueOverrideRef = useRef<boolean>(false);

  // Auto-sync reelsQueue with exploreVideoQueue when in Reels mode (initial load, pagination, category/search filter, restore from profile)
  useEffect(() => {
    if (viewMode !== 'reels') {
      externalQueueOverrideRef.current = false;
      return;
    }
    if (externalQueueOverrideRef.current) return;

    if (exploreVideoQueue.length === 0) {
      setReelsQueue([]);
      return;
    }

    // Restoring exact video position after returning from a creator profile
    if (restoreReelTarget) {
      const foundIdx = exploreVideoQueue.findIndex((v) => v.id === restoreReelTarget.postId);
      const targetIdx =
        foundIdx >= 0
          ? foundIdx
          : Math.min(Math.max(0, restoreReelTarget.index), exploreVideoQueue.length - 1);
      pendingScrollRestoreIdxRef.current = targetIdx;
      setReelsQueue(exploreVideoQueue);
      setActiveIndex(targetIdx);
      onClearRestoreReelTarget?.();
      return;
    }

    // Preserve the current visible video if it is still in the updated queue (e.g. after load-more pagination)
    const prevQueue = reelsQueueRef.current;
    const prevIdx = activeIndexRef.current;
    const currentPostId = prevQueue[prevIdx]?.id;
    if (currentPostId) {
      const nextIdx = exploreVideoQueue.findIndex((v) => v.id === currentPostId);
      if (nextIdx >= 0) {
        setReelsQueue(exploreVideoQueue);
        if (nextIdx !== prevIdx) {
          setActiveIndex(nextIdx);
        }
        return;
      }
    }

    // Filter/category/search changed or fresh start: jump cleanly to top of queue
    setReelsQueue(exploreVideoQueue);
    setActiveIndex(0);
    pendingScrollRestoreIdxRef.current = 0;
  }, [viewMode, exploreVideoQueue, restoreReelTarget, onClearRestoreReelTarget]);

  // If the first page of 10 mixed posts has fewer than 3 videos while in Reels mode, fetch at most 1 extra page automatically
  useEffect(() => {
    if (viewMode !== 'reels') return;
    if (isLoading || isLoadingMore || !hasMorePosts || quotaErrorBanner) return;
    if (selectedCategory !== 'All' || searchQuery.trim().length > 0) return;
    if (exploreVideoQueue.length < 3 && autoVideoTopUpCountRef.current < 1) {
      autoVideoTopUpCountRef.current += 1;
      void loadMoreExplorePosts();
    }
  }, [
    viewMode,
    isLoading,
    isLoadingMore,
    hasMorePosts,
    quotaErrorBanner,
    selectedCategory,
    searchQuery,
    exploreVideoQueue.length,
    loadMoreExplorePosts
  ]);

  // Big top featured card: pick top-engaged video or photo from the current visible list
  const featuredExplorePost = useMemo(() => {
    if (searchQuery.trim().length > 0) return null;
    const visualCandidates = visibleExplorePosts.filter((p) =>
      Boolean(
        p.videoUrl ||
          p.hasVideoChunks ||
          p.mediaType === 'video' ||
          p.imageUrl ||
          (p.imageUrls && p.imageUrls.length > 0)
      )
    );
    if (visualCandidates.length === 0) return null;
    return [...visualCandidates].sort(
      (a, b) =>
        (b.likesCount || 0) * 2 +
        (b.commentsCount || 0) * 3 -
        ((a.likesCount || 0) * 2 + (a.commentsCount || 0) * 3)
    )[0];
  }, [visibleExplorePosts, searchQuery]);

  const gridExplorePosts = useMemo(() => {
    if (!featuredExplorePost) return visibleExplorePosts;
    return visibleExplorePosts.filter((p) => p.id !== featuredExplorePost.id);
  }, [visibleExplorePosts, featuredExplorePost]);

  // (b) Smoothly hide mobile floating pill bottom bar + floating blue assistant (mobile & desktop) while Reels is open
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (viewMode === 'reels') {
      document.documentElement.setAttribute('data-explore-reels-open', 'true');
    } else {
      document.documentElement.removeAttribute('data-explore-reels-open');
    }
    return () => {
      document.documentElement.removeAttribute('data-explore-reels-open');
    };
  }, [viewMode]);

  // Sheet open state inside Reels (for Back priority: close sheet first, then leave Explore)
  const hasOpenSheetInReels = Boolean(
    activeCommentsPost ||
      activeSharePost ||
      tippingPost ||
      quickActionPost ||
      isSearchOpenInReels ||
      isInterestModalOpen ||
      showUploadBox ||
      selectedDetailPost
  );
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;
  const hasOpenSheetInReelsRef = useRef(hasOpenSheetInReels);
  hasOpenSheetInReelsRef.current = hasOpenSheetInReels;

  const closeAllReelsSheets = useCallback(() => {
    setActiveCommentsPost(null);
    setActiveSharePost(null);
    setTippingPost(null);
    setQuickActionPost(null);
    setIsSearchOpenInReels(false);
    setIsInterestModalOpen(false);
    setShowUploadBox(false);
    setSelectedDetailPost(null);
  }, []);

  const exitReelsDirect = useCallback(() => {
    closeAllReelsSheets();
    if (reelsEntryOriginRef.current === 'grid') {
      setViewMode('explore');
      const targetY = savedScrollYRef.current;
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
      });
      return;
    }
    if (onExitExplore) {
      onExitExplore();
    } else {
      onNavigateToFeed();
    }
  }, [closeAllReelsSheets, onExitExplore, onNavigateToFeed]);

  // (c) History API: push ONE entry when entering Explore Reels (never pushed on swipe between videos)
  useEffect(() => {
    if (typeof window === 'undefined' || viewMode !== 'reels') return;
    const currentNav = window.history.state?.wavelinkNav;
    if (currentNav !== 'explore_reels' && currentNav !== 'explore_reels_sheet') {
      try {
        window.history.pushState(
          { wavelinkNav: 'explore_reels', origin: reelsEntryOriginRef.current },
          ''
        );
      } catch {
        // ignore history error
      }
    }
  }, [viewMode]);

  // Push ONE transient sheet entry when any sheet opens inside Reels, and pop cleanly if closed via X/backdrop
  useEffect(() => {
    if (typeof window === 'undefined' || viewMode !== 'reels') {
      prevSheetOpenInReelsRef.current = false;
      return;
    }
    const wasOpen = prevSheetOpenInReelsRef.current;
    prevSheetOpenInReelsRef.current = hasOpenSheetInReels;

    if (!wasOpen && hasOpenSheetInReels) {
      if (window.history.state?.wavelinkNav !== 'explore_reels_sheet') {
        try {
          window.history.pushState({ wavelinkNav: 'explore_reels_sheet' }, '');
        } catch {
          // ignore
        }
      }
    } else if (wasOpen && !hasOpenSheetInReels) {
      if (window.history.state?.wavelinkNav === 'explore_reels_sheet') {
        ignoreNextPopstateRef.current = true;
        window.history.back();
      }
    }
  }, [viewMode, hasOpenSheetInReels]);

  // Handle Android hardware back, 3-button nav back, iOS/Samsung swipe-back, and browser back
  useEffect(() => {
    const handlePopState = () => {
      if (ignoreNextPopstateRef.current) {
        ignoreNextPopstateRef.current = false;
        return;
      }
      if (viewModeRef.current !== 'reels') return;

      // Priority 1: If any bottom sheet or search overlay is open, close it first and stay on Reels
      if (hasOpenSheetInReelsRef.current) {
        prevSheetOpenInReelsRef.current = false;
        closeAllReelsSheets();
        return;
      }

      // Priority 2: Leave Explore Reels cleanly (back to Home or Explore Grid)
      exitReelsDirect();
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [closeAllReelsSheets, exitReelsDirect]);

  // Top-left Back arrow inside Reels (unified with hardware back when history state is present)
  const handleBackButtonInReels = useCallback(() => {
    if (hasOpenSheetInReelsRef.current) {
      closeAllReelsSheets();
      return;
    }
    if (
      typeof window !== 'undefined' &&
      (window.history.state?.wavelinkNav === 'explore_reels' ||
        window.history.state?.wavelinkNav === 'explore_reels_sheet')
    ) {
      window.history.back();
      return;
    }
    exitReelsDirect();
  }, [closeAllReelsSheets, exitReelsDirect]);

  // Switch from Reels -> Explore Grid (remembered in localStorage)
  const handleSwitchToGridFromReels = useCallback(() => {
    saveRememberedMobileExploreView('grid');
    closeAllReelsSheets();
    reelsEntryOriginRef.current = 'grid';
    if (
      typeof window !== 'undefined' &&
      window.history.state?.wavelinkNav === 'explore_reels'
    ) {
      ignoreNextPopstateRef.current = true;
      window.history.back();
    }
    setViewMode('explore');
  }, [closeAllReelsSheets]);

  // Switch from Explore Grid -> Full-Screen Reels on mobile (remembered in localStorage)
  const handleSwitchToReelsFromGrid = useCallback(() => {
    saveRememberedMobileExploreView('reels');
    reelsEntryOriginRef.current = 'explore-tab';
    setActiveHoverPostId(null);
    setReelsQueue(exploreVideoQueue);
    setActiveIndex(0);
    pendingScrollRestoreIdxRef.current = 0;
    setViewMode('reels');
  }, [exploreVideoQueue]);

  // Open full-screen Reels starting at the exact tapped video from Explore Grid
  const handleOpenVideoInReels = useCallback(
    (targetVideoPost: Post) => {
      savedScrollYRef.current = window.scrollY;
      exploreSessionCache.scrollY = window.scrollY;
      setActiveHoverPostId(null);
      reelsEntryOriginRef.current = 'grid';

      const queue =
        exploreVideoQueue.length > 0 &&
        exploreVideoQueue.some((v) => v.id === targetVideoPost.id)
          ? exploreVideoQueue
          : [targetVideoPost, ...exploreVideoQueue.filter((v) => v.id !== targetVideoPost.id)];

      const startIdx = Math.max(
        0,
        queue.findIndex((v) => v.id === targetVideoPost.id)
      );
      setReelsQueue(queue);
      setActiveIndex(startIdx);
      pendingScrollRestoreIdxRef.current = startIdx;
      setViewMode('reels');
    },
    [exploreVideoQueue]
  );

  // Scroll Reels pager to activeIndex when entering Reels or restoring saved position from profile
  useEffect(() => {
    if (viewMode !== 'reels') return;
    const targetIdx = pendingScrollRestoreIdxRef.current;
    if (targetIdx === null) return;
    const root = pagerRef.current;
    if (!root || reelsQueue.length === 0) return;

    const clamped = Math.min(Math.max(0, targetIdx), reelsQueue.length - 1);
    pendingScrollRestoreIdxRef.current = null;
    window.requestAnimationFrame(() => {
      if (root.clientHeight > 0) {
        root.scrollTo({
          top: clamped * root.clientHeight,
          behavior: 'instant' as ScrollBehavior
        });
      }
    });
  }, [viewMode, reelsQueue.length, activeIndex]);

  // ONE single-doc real-time listener ONLY for the currently visible video's live counts — detached immediately when swiping away
  const activeVisibleReel = viewMode === 'reels' ? reelsQueue[activeIndex] || null : null;
  const activeVisibleReelId = activeVisibleReel?.id || null;
  const activeVisibleAuthorId = activeVisibleReel?.authorId || null;

  useEffect(() => {
    if (viewMode !== 'reels' || !activeVisibleReelId) return;

    const unsubscribe = onSnapshot(
      doc(db, 'posts', activeVisibleReelId),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as Record<string, any>;
        const patchLiveCounts = (item: Post): Post => {
          if (item.id !== activeVisibleReelId) return item;
          return {
            ...item,
            likes: Array.isArray(data.likes) ? data.likes : item.likes,
            likesCount:
              typeof data.likesCount === 'number' ? data.likesCount : item.likesCount,
            commentsCount:
              typeof data.commentsCount === 'number' ? data.commentsCount : item.commentsCount,
            savesCount:
              typeof data.savesCount === 'number' ? data.savesCount : item.savesCount,
            sharesCount:
              typeof data.sharesCount === 'number' ? data.sharesCount : item.sharesCount
          };
        };

        setExplorePosts((prev) => {
          const next = prev.map(patchLiveCounts);
          exploreSessionCache.posts = next;
          return next;
        });
        setReelsQueue((prev) => prev.map(patchLiveCounts));
      },
      (err) => {
        if (isQuotaExceededError(err)) {
          setQuotaErrorBanner(
            'Daily database read quota reached. Showing cached Explore videos — tap Retry shortly.'
          );
        }
      }
    );

    return () => {
      unsubscribe();
    };
  }, [viewMode, activeVisibleReelId]);

  // Cache visible creator's profile once per session (0 duplicate reads if already cached)
  useEffect(() => {
    if (viewMode !== 'reels' || !activeVisibleAuthorId) return;
    if (getCachedUserProfile(activeVisibleAuthorId)) return;
    let mounted = true;
    fetchUserProfileCached(activeVisibleAuthorId)
      .then((profile) => {
        if (mounted && profile) {
          setAuthorCacheTick((t) => t + 1);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [viewMode, activeVisibleAuthorId]);

  // Observe which reel slide is >60% visible (autoplay threshold >= 0.6) and load next 10-video page when 3 from end
  useEffect(() => {
    if (viewMode !== 'reels') return;
    const root = pagerRef.current;
    if (!root || reelsQueue.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            const idxAttr = entry.target.getAttribute('data-reel-index');
            const idx = idxAttr !== null ? Number(idxAttr) : -1;
            if (idx >= 0 && entry.intersectionRatio > bestRatio) {
              bestRatio = entry.intersectionRatio;
              bestIdx = idx;
            }
          }
        });
        if (bestIdx !== -1) {
          setActiveIndex((prev) => (prev === bestIdx ? prev : bestIdx));
          if (
            bestIdx >= reelsQueue.length - 3 &&
            hasMorePosts &&
            !isLoadingMore &&
            !quotaErrorBanner
          ) {
            void loadMoreExplorePosts();
          }
        }
      },
      {
        root,
        threshold: [0.6, 0.75, 0.9]
      }
    );

    slideRefs.current.forEach((el) => {
      observer.observe(el);
    });

    return () => observer.disconnect();
  }, [viewMode, reelsQueue.length, hasMorePosts, isLoadingMore, quotaErrorBanner, loadMoreExplorePosts]);

  const handlePagerScroll = () => {
    const root = pagerRef.current;
    if (!root || root.clientHeight <= 0) return;
    const nextIdx = Math.round(root.scrollTop / root.clientHeight);
    if (nextIdx >= 0 && nextIdx < reelsQueue.length && nextIdx !== activeIndex) {
      setActiveIndex(nextIdx);
      if (
        nextIdx >= reelsQueue.length - 3 &&
        hasMorePosts &&
        !isLoadingMore &&
        !quotaErrorBanner
      ) {
        void loadMoreExplorePosts();
      }
    }
  };

  const handleToggleSound = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    saveRememberedMuted(nextMuted);
  };

  const pendingLikeIdsRef = useRef<Set<string>>(new Set());
  const pendingFollowIdsRef = useRef<Set<string>>(new Set());
  const pendingSaveIdsRef = useRef<Set<string>>(new Set());

  const handleToggleLike = useCallback(
    async (post: Post) => {
      if (!currentUser) return;
      if (pendingLikeIdsRef.current.has(post.id)) return;
      pendingLikeIdsRef.current.add(post.id);

      const previousLikes = Array.isArray(post.likes) ? [...post.likes] : [];
      const previousLikesCount = typeof post.likesCount === 'number' ? post.likesCount : previousLikes.length;
      const isLiked = previousLikes.includes(currentUser.uid);
      const updatedLikes = isLiked
        ? previousLikes.filter((id) => id !== currentUser.uid)
        : [...previousLikes, currentUser.uid];
      const nextLikesCount = updatedLikes.length;

      const patchPost = (item: Post) =>
        item.id === post.id ? { ...item, likes: updatedLikes, likesCount: nextLikesCount } : item;

      setExplorePosts((prev) => {
        const next = prev.map(patchPost);
        exploreSessionCache.posts = next;
        return next;
      });
      setReelsQueue((prev) => prev.map(patchPost));
      setSelectedDetailPost((prev) => (prev && prev.id === post.id ? patchPost(prev) : prev));

      try {
        await updateDoc(doc(db, 'posts', post.id), {
          likes: updatedLikes,
          likesCount: nextLikesCount
        });
      } catch (error) {
        // Roll back optimistic state on error
        const rollbackPost = (item: Post) =>
          item.id === post.id
            ? { ...item, likes: previousLikes, likesCount: previousLikesCount }
            : item;
        setExplorePosts((prev) => {
          const next = prev.map(rollbackPost);
          exploreSessionCache.posts = next;
          return next;
        });
        setReelsQueue((prev) => prev.map(rollbackPost));
        setSelectedDetailPost((prev) => (prev && prev.id === post.id ? rollbackPost(prev) : prev));
        emitAppToast("Couldn't save action. Try again.", 'error');
        handleFirestoreError(error, OperationType.UPDATE, `posts/${post.id}`);
      } finally {
        pendingLikeIdsRef.current.delete(post.id);
      }
    },
    [currentUser]
  );

  // Double-tap always likes (never unlikes) if not yet liked
  const handleDoubleTapLikeReel = useCallback(
    (post: Post) => {
      if (!currentUser) return;
      const alreadyLiked = Boolean(post.likes?.includes(currentUser.uid));
      if (!alreadyLiked) {
        void handleToggleLike(post);
      }
    },
    [currentUser, handleToggleLike]
  );

  // Follow / Unfollow creator directly from top-left creator pill in Reels
  const handleToggleFollowAuthor = useCallback(
    async (post: Post) => {
      if (!currentUser || !post.authorId || post.authorId === currentUser.uid) return;
      const targetUid = post.authorId;
      if (pendingFollowIdsRef.current.has(targetUid)) return;
      pendingFollowIdsRef.current.add(targetUid);

      const previousFollowedIds = [...followedIds];
      const isAlreadyFollowing = previousFollowedIds.includes(targetUid);
      const nextFollowing = isAlreadyFollowing
        ? previousFollowedIds.filter((id) => id !== targetUid)
        : [...previousFollowedIds, targetUid];

      // 0ms optimistic update
      setFollowedIds(nextFollowing);

      if (!isAlreadyFollowing) {
        const cachedAuthor = getCachedUserProfile(targetUid);
        if (cachedAuthor) {
          try {
            const { getTeenRestrictionState, submitTeenFollowRequest } = await import(
              '../services/parentalService'
            );
            const targetTeen = getTeenRestrictionState(cachedAuthor);
            if (targetTeen.isTeen && targetTeen.requireFollowerApproval) {
              setFollowedIds(previousFollowedIds);
              await submitTeenFollowRequest(targetUid);
              showGlobalToast('Follow request sent.');
              pendingFollowIdsRef.current.delete(targetUid);
              return;
            }
          } catch {
            // continue normal follow
          }
        }
      }

      try {
        await updateUserProfile({ followingIds: nextFollowing });
        if (!isAlreadyFollowing) {
          await setDoc(doc(db, 'follows', `${currentUser.uid}_${targetUid}`), {
            followerId: currentUser.uid,
            followingId: targetUid,
            createdAt: new Date().toISOString()
          });
        }
      } catch (err) {
        setFollowedIds(previousFollowedIds);
        emitAppToast("Couldn't save action. Try again.", 'error');
        console.warn('Follow update notice:', err);
      } finally {
        pendingFollowIdsRef.current.delete(targetUid);
      }
    },
    [currentUser, followedIds, updateUserProfile, showGlobalToast]
  );

  const handleOpenCreatorProfileFromReel = useCallback(
    (authorId: string) => {
      if (!authorId) return;
      const currentPost = reelsQueue[activeIndex];
      if (onOpenProfileFromReels && currentPost) {
        onOpenProfileFromReels(authorId, currentPost.id, activeIndex);
      } else if (onViewProfile) {
        onViewProfile(authorId);
      }
    },
    [reelsQueue, activeIndex, onOpenProfileFromReels, onViewProfile]
  );

  const handleToggleHideAi = async () => {
    const next = !hideAiGenerated;
    setHideAiGenerated(next);
    try {
      localStorage.setItem('wavelink_hide_ai_generated', next ? '1' : '0');
    } catch {}
    if (currentUser?.uid) {
      updateUserProfile({ hideAiGenerated: next }).catch(() => {});
    }
  };

  // Admin Backfill Tool: tags existing untagged videos in batches of 10 with a delay, skipping already-tagged posts
  const handleRunAdminBackfillBatch = async () => {
    if (!isAdmin || isBackfilling) return;
    setIsBackfilling(true);
    setBackfillStats((prev) => ({
      ...prev,
      statusText: 'Querying up to 10 posts from Firestore (10 reads)...'
    }));

    try {
      // Find untagged videos from current cache first, or fetch a batch of 10 posts
      let candidates = explorePosts
        .filter(
          (p) =>
            Boolean(p.videoUrl || p.hasVideoChunks || p.mediaType === 'video') &&
            (!p.taggedAt || !p.category)
        )
        .slice(0, 10);

      let batchReads = 0;
      if (candidates.length === 0) {
        const q = query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(10));
        const snap = await getDocs(q);
        batchReads = snap.docs.length;
        const fetched: Post[] = [];
        snap.forEach((d) => fetched.push(normalizePostDocument(d.id, d.data() as Record<string, any>)));
        mergePostsIntoSessionCache(fetched);
        candidates = fetched.filter(
          (p) =>
            Boolean(p.videoUrl || p.hasVideoChunks || p.mediaType === 'video') &&
            (!p.taggedAt || !p.category)
        );
      }

      if (candidates.length === 0) {
        setBackfillStats((prev) => ({
          ...prev,
          readsUsed: prev.readsUsed + batchReads,
          statusText: 'All loaded video posts are already tagged! (0 writes needed)'
        }));
        setIsBackfilling(false);
        return;
      }

      let taggedCount = 0;
      let skippedCount = 0;
      let writesCount = 0;

      for (let i = 0; i < candidates.length; i++) {
        const post = candidates[i];
        if (post.taggedAt && post.category) {
          skippedCount += 1;
          continue;
        }

        setBackfillStats((prev) => ({
          ...prev,
          statusText: `Tagging video ${i + 1} of ${candidates.length} via Gemini...`
        }));

        const tagRes = await requestUploadTimeVideoTagging({
          postId: post.id,
          videoUrl: post.videoUrl,
          caption: post.content,
          persistToPost: true
        });

        writesCount += 1;
        taggedCount += 1;

        const updatedPost: Post = {
          ...post,
          content: cleanCaption(post.content),
          category: tagRes.category,
          keywords: tagRes.keywords,
          language: tagRes.language,
          aiGenerated: tagRes.aiGenerated,
          aiConfidence: tagRes.aiConfidence,
          taggedAt: tagRes.taggedAt || new Date().toISOString()
        };
        mergePostsIntoSessionCache([updatedPost]);

        setBackfillStats((prev) => ({
          processed: prev.processed + 1,
          tagged: prev.tagged + 1,
          skipped: prev.skipped,
          readsUsed: prev.readsUsed + (i === 0 ? batchReads : 0),
          writesUsed: prev.writesUsed + 1,
          statusText: `Tagged ${i + 1}/${candidates.length} (${tagRes.category})`
        }));

        // 2.2s delay between items to respect Gemini & Firestore rate limits
        if (i < candidates.length - 1) {
          await new Promise((res) => window.setTimeout(res, 2200));
        }
      }

      setBackfillStats((prev) => ({
        ...prev,
        skipped: prev.skipped + skippedCount,
        statusText: `Batch complete: ${taggedCount} tagged, ${skippedCount} skipped (${batchReads} reads, ${writesCount} writes).`
      }));
    } catch (err: any) {
      setBackfillStats((prev) => ({
        ...prev,
        statusText: `Backfill paused: ${err?.message || 'Unable to complete batch'}`
      }));
    } finally {
      setIsBackfilling(false);
    }
  };

  const handleToggleSave = async (postId: string) => {
    if (pendingSaveIdsRef.current.has(postId)) return;
    pendingSaveIdsRef.current.add(postId);
    const wasSaved = Boolean((userProfile?.savedPostIds || []).includes(postId));
    const delta = wasSaved ? -1 : 1;
    const patchSaveCount = (item: Post) =>
      item.id === postId
        ? { ...item, savesCount: Math.max(0, (item.savesCount || 0) + delta) }
        : item;
    const rollbackSaveCount = (item: Post) =>
      item.id === postId
        ? { ...item, savesCount: Math.max(0, (item.savesCount || 0) - delta) }
        : item;
    setExplorePosts((prev) => prev.map(patchSaveCount));
    setReelsQueue((prev) => prev.map(patchSaveCount));
    try {
      await toggleSavePost(postId);
    } catch {
      setExplorePosts((prev) => prev.map(rollbackSaveCount));
      setReelsQueue((prev) => prev.map(rollbackSaveCount));
      emitAppToast("Couldn't save action. Try again.", 'error');
    } finally {
      pendingSaveIdsRef.current.delete(postId);
    }
  };

  const handleShare = (post: Post) => {
    setActiveSharePost(post);
  };

  const handleCommentCountChange = useCallback((postId: string, newCount: number) => {
    const patch = (p: Post) => (p.id === postId ? { ...p, commentsCount: newCount } : p);
    setExplorePosts((prev) => {
      const next = prev.map(patch);
      exploreSessionCache.posts = next;
      return next;
    });
    setReelsQueue((prev) => prev.map(patch));
    setActiveCommentsPost((prev) =>
      prev && prev.id === postId ? { ...prev, commentsCount: newCount } : prev
    );
  }, []);

  const handleShareCountChange = useCallback((postId: string, newCount: number) => {
    const patch = (p: Post) => (p.id === postId ? { ...p, sharesCount: newCount } : p);
    setExplorePosts((prev) => {
      const next = prev.map(patch);
      exploreSessionCache.posts = next;
      return next;
    });
    setReelsQueue((prev) => prev.map(patch));
    setActiveSharePost((prev) =>
      prev && prev.id === postId ? { ...prev, sharesCount: newCount } : prev
    );
    setCopiedId(postId);
    setTimeout(() => setCopiedId((prev) => (prev === postId ? null : prev)), 2000);
  }, []);

  const handleVideoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = e.target.files?.[0];
    if (!rawFile || detectFeedMediaType(rawFile) !== 'video') return;

    const inspection = await inspectAndValidateVideoFile(rawFile, isProTier);
    if (inspection.tooLarge || (!inspection.valid && !inspection.needsTrim)) {
      e.target.value = '';
      setSizeLimitWarning({
        message:
          inspection.error ||
          `This video is larger than the ${MAX_VIDEO_RAW_MB} MB maximum size limit. Please choose a smaller video.`,
        canUpgrade: false
      });
      return;
    }

    const safeFile = await cloneVideoFileToMemory(rawFile);
    e.target.value = '';
    const rawDur = Math.max(1, Math.round(inspection.durationSeconds || 30));
    setSelectedVideoFile(safeFile);
    setVideoPreviewUrl(URL.createObjectURL(safeFile));
    setVideoDuration(rawDur);
    setVideoTrimStart(0);
    setVideoTrimEnd(Math.min(maxVideoSeconds, rawDur));
    setUploadError(null);
    setShowUploadBox(true);

    if (inspection.needsTrim || rawDur > maxVideoSeconds) {
      setSizeLimitWarning({
        message: isProTier
          ? `Pro videos can be up to 90 seconds (yours is ${rawDur}s). Use the trim controls below to select up to 90 seconds.`
          : `Free accounts can upload videos up to 60 seconds, or up to 90 seconds with Pro (yours is ${rawDur}s). Trim below to ${maxVideoSeconds}s or upgrade to Pro.`,
        canUpgrade: !isProTier && rawDur <= 90
      });
    } else {
      setSizeLimitWarning(null);
    }
  };

  const handlePublishVideoToFirestore = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!currentUser || !selectedVideoFile) return;

    const clipDur = Math.max(1, videoTrimEnd - videoTrimStart);
    if (clipDur > maxVideoSeconds + 0.5) {
      setUploadError(
        isProTier
          ? 'Pro videos can be up to 90 seconds. Please trim your clip to 90 seconds or less.'
          : 'Free accounts can upload videos up to 60 seconds (90s for Pro). Please trim your clip to 60 seconds or less.'
      );
      setVideoTrimEnd(Math.min(videoDuration, videoTrimStart + maxVideoSeconds));
      return;
    }

    setIsUploadingVideo(true);
    setUploadProgress(10);
    setUploadError(null);
    setUploadNotice(null);

    const emailPrefix = currentUser.email ? currentUser.email.split('@')[0] : 'waver';
    enqueueVideoUploadJob({
      file: selectedVideoFile,
      authorId: currentUser.uid,
      authorEmail: currentUser.email || '',
      authorName: userProfile?.displayName || currentUser.displayName || 'Waver',
      authorUsername: userProfile?.username || `@${emailPrefix}`,
      authorPhotoURL:
        userProfile?.photoURL ||
        currentUser.photoURL ||
        `https://api.dicebear.com/7.x/shapes/svg?seed=${currentUser.uid}`,
      content: cleanCaption(videoCaption),
      trimStart: videoTrimStart,
      trimEnd: videoTrimEnd,
      isProUser: isProTier
    });

    setSelectedVideoFile(null);
    setVideoPreviewUrl(null);
    setVideoCaption('');
    setShowUploadBox(false);
    setSizeLimitWarning(null);
    setIsUploadingVideo(false);
    setUploadNotice('Uploading & AI-tagging video — keep browsing!');
    setTimeout(() => setUploadNotice(null), 4000);
  };

  const allCategoryChips = useMemo(
    () => [
      'All',
      'Art',
      'Fashion',
      'Travel',
      'Music',
      'Sports',
      'Food',
      'Comedy',
      'Tech',
      'Local',
      ...EXPLORE_CATEGORIES.filter(
        (c) =>
          !['Art', 'Fashion', 'Travel', 'Music', 'Sports', 'Food', 'Comedy', 'Tech'].includes(c)
      )
    ],
    []
  );

  return (
    <div className="relative w-full min-h-full select-none">
      <input
        type="file"
        ref={videoInputRef}
        accept="video/*"
        onChange={handleVideoFileChange}
        className="hidden"
      />

      {/* =====================================================================
          1. VISUAL EXPLORE MASONRY PAGE (Mobile 2-col / Desktop 4-5 col up to 1400px)
          ===================================================================== */}
      <div className="wavelink-explore-shell space-y-4">
        {/* Explore Header: Search Bar + Interests Button + AI Filter + Upload Reel */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          {/* Search by AI Keywords, Category, Caption & Creator */}
          <div className="relative flex-1 min-w-0">
            <Search
              size={16}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] pointer-events-none"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search topics, AI keywords, places or @creators..."
              className="w-full min-h-[44px] pl-10 pr-9 py-2.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs sm:text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent-primary)] shadow-2xs"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {/* Action Pills: Mobile Reels Switch, Interests, Hide AI Toggle, Admin Backfill, New Reel */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
            <button
              type="button"
              onClick={handleSwitchToReelsFromGrid}
              className="md:hidden min-h-[44px] px-3.5 py-2 rounded-2xl bg-[var(--accent-primary)] text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Film size={14} />
              <span>Reels</span>
            </button>

            <button
              type="button"
              onClick={() => setIsInterestModalOpen(true)}
              className="min-h-[40px] px-3 py-2 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-xs font-extrabold flex items-center gap-1.5 hover:border-[var(--accent-primary)] transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal size={13} className="text-[var(--accent-primary)]" />
              <span>Interests</span>
              {userInterestCategories.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] text-[10px] font-black">
                  {userInterestCategories.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleToggleHideAi}
              title={hideAiGenerated ? 'Showing human-only content' : 'Filter AI-generated content'}
              className={`min-h-[40px] px-3 py-2 rounded-2xl border text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                hideAiGenerated
                  ? 'bg-[var(--accent-primary)] text-white border-transparent'
                  : 'bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <EyeOff size={13} />
              <span>{hideAiGenerated ? 'AI Hidden' : 'Hide AI'}</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowBackfillPanel((prev) => !prev)}
                className="min-h-[40px] px-3 py-2 rounded-2xl bg-amber-500/15 border border-amber-500/35 text-amber-600 dark:text-amber-300 text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
              >
                <Wand2 size={13} />
                <span>AI Backfill</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => videoInputRef.current?.click()}
              style={{ background: 'var(--accent-gradient)' }}
              className="min-h-[40px] px-3.5 py-2 rounded-2xl text-white font-extrabold text-xs flex items-center gap-1.5 shadow-sm transition active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus size={15} strokeWidth={2.5} />
              <span>New Reel</span>
            </button>
          </div>
        </div>

        {/* Active Weekly Challenge Banner at top of Explore (shared cache, 0 extra reads) */}
        {activeExploreChallenge && (
          <ActiveChallengeBanner
            challenge={activeExploreChallenge}
            compact
            onJoinWithPost={(ch) => {
              if (onJoinChallenge) {
                onJoinChallenge(ch);
              } else {
                onNavigateToFeed();
              }
            }}
            onOpenWinnersWall={(ch) => setWinnersWallChallenge(ch)}
            onExploreAllChallenges={onOpenChallengesTab}
          />
        )}

        {/* Admin-Only AI Tagging Backfill Panel */}
        {isAdmin && showBackfillPanel && (
          <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-amber-500/40 space-y-2.5 shadow-sm">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Wand2 size={16} className="text-amber-500 shrink-0" />
                <h4 className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)]">
                  Admin AI Video Tagging Backfill (Batches of 10)
                </h4>
              </div>
              <button
                type="button"
                disabled={isBackfilling}
                onClick={handleRunAdminBackfillBatch}
                className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={12} className={isBackfilling ? 'animate-spin' : ''} />
                <span>{isBackfilling ? 'Tagging Batch...' : 'Run Next Batch (10 Videos)'}</span>
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
              {backfillStats.statusText} • Skips already-tagged posts (<code>taggedAt</code> set) • Cost per batch: at most <strong>10 Firestore reads + 10 Firestore writes</strong> and 1 Gemini call per untagged video (2.2s delay between items).
            </p>
            <div className="flex items-center gap-4 text-[11px] font-mono text-[var(--text-secondary)]">
              <span>Tagged: <strong>{backfillStats.tagged}</strong></span>
              <span>Skipped: <strong>{backfillStats.skipped}</strong></span>
              <span>Reads: <strong>{backfillStats.readsUsed}</strong></span>
              <span>Writes: <strong>{backfillStats.writesUsed}</strong></span>
            </div>
          </div>
        )}

        {/* Upload Progress / Notice Banner */}
        {(activeOrFailedVideoJobs.length > 0 || uploadNotice || sizeLimitWarning || quotaErrorBanner) && (
          <div className="space-y-2">
            <VideoUploadProgressChip variant="feed-inline" />

            {uploadNotice && (
              <div className="p-3 rounded-2xl bg-emerald-950/90 border border-emerald-500/40 text-emerald-100 text-xs font-bold flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 size={15} className="text-[#10B981] shrink-0" />
                  <span className="truncate">{uploadNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setUploadNotice(null)}
                  className="p-1 text-emerald-300 hover:text-white cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
            )}

            {quotaErrorBanner && (
              <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-500/35 text-[var(--text-primary)] text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle size={15} className="text-amber-500 shrink-0" />
                  <span className="font-semibold">{quotaErrorBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => loadInitialExplorePosts(true)}
                  className="px-3 py-1 rounded-xl bg-[var(--accent-primary)] text-white text-[11px] font-bold shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}
          </div>
        )}

        {/* Horizontal Category Chips: All, Art, Fashion, Travel, Music, Sports, Food, Comedy, Tech, Gaming, Education, Lifestyle, Other */}
        <div
          role="tablist"
          aria-label="Explore categories"
          className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1"
        >
          {allCategoryChips.map((cat) => {
            const isSelected = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setSelectedCategory(cat)}
                style={
                  isSelected
                    ? {
                        backgroundColor: 'var(--accent-primary)',
                        color: 'var(--accent-contrast-text, #FFFFFF)'
                      }
                    : undefined
                }
                className={`min-h-[38px] px-4 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap transition active:scale-95 cursor-pointer shrink-0 ${
                  isSelected
                    ? 'shadow-xs'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-hairline)] hover:text-[var(--text-primary)]'
                }`}
              >
                {cat === 'All' ? 'All • Made for you' : cat}
              </button>
            );
          })}
        </div>

        {/* Big Top Featured Card (Visual Media Only — Zero Text Overlay, Tap Video Opens Reels) */}
        {featuredExplorePost && (
          <div className="w-full">
            <UnifiedPostCard
              post={featuredExplorePost}
              isLiked={Boolean(featuredExplorePost.likes?.includes(currentUser?.uid || ''))}
              isFeatured={true}
              activeHoverPostId={activeHoverPostId}
              onRequestHoverPlay={setActiveHoverPostId}
              onOpenVideoInReels={handleOpenVideoInReels}
              onOpenPostDetail={(post) => setSelectedDetailPost(post)}
              onToggleLike={handleToggleLike}
              onDoubleTapLike={handleToggleLike}
              onLongPressQuickActions={(post) => setQuickActionPost(post)}
            />
          </div>
        )}

        {/* Main Explore Masonry Grid (2 columns on mobile, 4-5 columns on desktop up to 1400px) */}
        {isLoading && explorePosts.length === 0 ? (
          <ExploreReelsSkeleton />
        ) : quotaErrorBanner && visibleExplorePosts.length === 0 ? (
          <ErrorState
            isQuotaExceeded={true}
            description={quotaErrorBanner}
            onRetry={() => loadInitialExplorePosts(true)}
          />
        ) : visibleExplorePosts.length === 0 ? (
          <EmptyState
            icon={<VideoIcon size={24} />}
            title={
              searchQuery
                ? `No matches found for "${searchQuery}"`
                : selectedCategory !== 'All'
                ? `No posts in ${selectedCategory} yet`
                : 'No Explore posts yet'
            }
            description={
              searchQuery || selectedCategory !== 'All'
                ? 'Try clearing your search or switching back to All categories.'
                : 'Upload the first reel or photo to light up Explore.'
            }
            actionLabel={searchQuery || selectedCategory !== 'All' ? 'Reset Filters' : 'Refresh Explore'}
            onAction={() => {
              if (searchQuery || selectedCategory !== 'All') {
                setSearchQuery('');
                setSelectedCategory('All');
              } else {
                void loadInitialExplorePosts(true);
              }
            }}
          />
        ) : (
          <div className="wavelink-explore-masonry">
            {gridExplorePosts.map((post) => {
              const isLiked = Boolean(post.likes?.includes(currentUser?.uid || ''));
              return (
                <UnifiedPostCard
                  key={post.id}
                  post={post}
                  isLiked={isLiked}
                  activeHoverPostId={activeHoverPostId}
                  onRequestHoverPlay={setActiveHoverPostId}
                  onOpenVideoInReels={handleOpenVideoInReels}
                  onOpenPostDetail={(target) => setSelectedDetailPost(target)}
                  onToggleLike={handleToggleLike}
                  onDoubleTapLike={handleToggleLike}
                  onLongPressQuickActions={(target) => setQuickActionPost(target)}
                />
              );
            })}
          </div>
        )}

        {/* Load More Pagination Button (Zero Real-Time Listeners) */}
        {hasMorePosts && visibleExplorePosts.length > 0 && (
          <div className="pt-2 pb-6 flex justify-center">
            <button
              type="button"
              disabled={isLoadingMore}
              onClick={loadMoreExplorePosts}
              className="min-h-[44px] px-6 py-2.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--accent-primary)] text-[var(--text-primary)] text-xs font-extrabold flex items-center gap-2 shadow-2xs transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={14} className={isLoadingMore ? 'animate-spin' : ''} />
              <span>{isLoadingMore ? 'Loading more...' : 'Load More on Explore'}</span>
            </button>
          </div>
        )}
      </div>

      {/* =====================================================================
          2. FULL-SCREEN VERTICAL REELS EXPERIENCE (100dvh, scroll-snap mandatory)
          ===================================================================== */}
      {viewMode === 'reels' && (
        <div
          style={{ height: '100dvh', maxHeight: '100dvh' }}
          className="fixed inset-0 z-40 w-full bg-[#0C0A09] overflow-hidden select-none"
        >
          {/* Compact Safe-Area Top Bar: Round Back Arrow + Scrollable Category Chips + Search + Grid Toggle */}
          <div
            style={{
              paddingTop: 'max(0.5rem, env(safe-area-inset-top, 0px))',
              paddingLeft: 'max(0.625rem, env(safe-area-inset-left, 0px))',
              paddingRight: 'max(0.625rem, env(safe-area-inset-right, 0px))'
            }}
            className="absolute top-0 inset-x-0 z-30 pb-2 flex flex-col gap-2 pointer-events-none"
          >
            <div className="w-full max-w-full flex items-center gap-1.5 min-w-0">
              {/* Small Round Back Arrow (>= 44px tap target) */}
              <button
                type="button"
                onClick={handleBackButtonInReels}
                aria-label="Back"
                className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 backdrop-blur-md border border-white/20 text-white flex items-center justify-center shadow-lg transition active:scale-95 pointer-events-auto cursor-pointer shrink-0"
              >
                <ArrowLeft size={19} />
              </button>

              {/* Horizontally Scrollable Glass Category Chips */}
              <div
                role="tablist"
                aria-label="Explore video categories"
                className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 pointer-events-auto"
              >
                {allCategoryChips.map((cat) => {
                  const isSelected = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => setSelectedCategory(cat)}
                      className={`min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap transition active:scale-95 cursor-pointer shrink-0 backdrop-blur-md border ${
                        isSelected
                          ? 'bg-white text-stone-950 border-white shadow-md'
                          : 'bg-black/40 hover:bg-black/60 text-white/95 border-white/20'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              {/* Right Controls: Search Icon + Grid View Switch */}
              <div className="flex items-center gap-1.5 shrink-0 pointer-events-auto">
                <button
                  type="button"
                  onClick={() => setIsSearchOpenInReels((prev) => !prev)}
                  aria-label={isSearchOpenInReels ? 'Close search' : 'Search videos'}
                  title="Search videos"
                  className={`min-w-[44px] min-h-[44px] w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center shadow-lg transition active:scale-95 cursor-pointer ${
                    isSearchOpenInReels || searchQuery.trim().length > 0
                      ? 'bg-[#2563EB] border-[#2563EB] text-white'
                      : 'bg-black/45 hover:bg-black/70 border-white/20 text-white'
                  }`}
                >
                  <Search size={18} />
                </button>

                <button
                  type="button"
                  onClick={handleSwitchToGridFromReels}
                  aria-label="Switch to Explore Grid view"
                  title="Grid view"
                  className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 backdrop-blur-md border border-white/20 text-white flex items-center justify-center shadow-lg transition active:scale-95 cursor-pointer"
                >
                  <LayoutGrid size={18} />
                </button>
              </div>
            </div>

            {/* Expandable Glass Search Bar inside Reels */}
            {isSearchOpenInReels && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md mx-auto pointer-events-auto flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/75 backdrop-blur-xl border border-white/25 shadow-2xl"
              >
                <Search size={16} className="text-white/75 shrink-0" />
                <input
                  type="search"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search videos, #hashtags, topics or @creators..."
                  className="flex-1 min-w-0 min-h-[36px] bg-transparent text-sm text-white placeholder:text-white/60 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery('')}
                    className="min-w-[36px] min-h-[36px] rounded-full hover:bg-white/15 text-white/80 flex items-center justify-center cursor-pointer"
                  >
                    <X size={15} />
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Close search bar"
                  onClick={() => setIsSearchOpenInReels(false)}
                  className="px-2.5 py-1 rounded-full bg-white/15 text-white text-[11px] font-bold cursor-pointer shrink-0"
                >
                  Done
                </button>
              </div>
            )}

            {/* Friendly Quota Retry Banner inside Reels */}
            {quotaErrorBanner && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md mx-auto pointer-events-auto px-3.5 py-2.5 rounded-2xl bg-black/80 backdrop-blur-xl border border-amber-400/50 text-white text-xs flex items-center justify-between gap-2 shadow-xl"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle size={15} className="text-amber-400 shrink-0" />
                  <span className="font-semibold leading-snug">{quotaErrorBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => loadInitialExplorePosts(true)}
                  className="min-h-[36px] px-3 py-1 rounded-full bg-[#2563EB] text-white text-xs font-extrabold shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}
          </div>

          {/* Full-Screen Vertical Snap Video Pager */}
          {isLoading && reelsQueue.length === 0 ? (
            <div className="w-full h-full flex flex-col justify-end p-6 pb-20 bg-gradient-to-b from-stone-900 via-stone-950 to-black relative">
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="w-12 h-12 rounded-full border-3 border-white/25 border-t-white animate-spin" />
              </div>
              <div className="space-y-3 max-w-[70%] relative z-10">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-full bg-white/15 animate-pulse" />
                  <div className="h-3.5 w-28 rounded-full bg-white/15 animate-pulse" />
                </div>
                <div className="h-3 w-52 rounded-full bg-white/10 animate-pulse" />
                <div className="h-3 w-36 rounded-full bg-white/10 animate-pulse" />
              </div>
            </div>
          ) : reelsQueue.length === 0 ? (
            <div className="w-full h-full flex flex-col items-center justify-center gap-4 px-6 text-center bg-gradient-to-b from-stone-900 via-stone-950 to-black text-white">
              <div className="w-14 h-14 rounded-full bg-white/10 border border-white/20 flex items-center justify-center">
                <VideoIcon size={26} className="text-white/85" />
              </div>
              <div className="space-y-1 max-w-xs">
                <h3 className="text-base font-extrabold">
                  {searchQuery.trim()
                    ? `No videos found for "${searchQuery.trim()}"`
                    : selectedCategory !== 'All'
                    ? `No ${selectedCategory} videos yet`
                    : 'No videos available yet'}
                </h3>
                <p className="text-xs text-white/70 leading-relaxed">
                  {quotaErrorBanner
                    ? 'Database quota was reached. Tap Retry or try again shortly.'
                    : 'Try another category, clear your search, or browse all posts in Grid view.'}
                </p>
              </div>
              <div className="flex items-center justify-center gap-2.5 flex-wrap">
                {(searchQuery.trim() || selectedCategory !== 'All') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedCategory('All');
                    }}
                    className="min-h-[44px] px-5 py-2 rounded-full bg-white text-stone-950 text-xs font-extrabold cursor-pointer"
                  >
                    Show All Videos
                  </button>
                )}
                {quotaErrorBanner && (
                  <button
                    type="button"
                    onClick={() => loadInitialExplorePosts(true)}
                    className="min-h-[44px] px-5 py-2 rounded-full bg-[#2563EB] text-white text-xs font-extrabold cursor-pointer"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSwitchToGridFromReels}
                  className="min-h-[44px] px-5 py-2 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-extrabold cursor-pointer"
                >
                  Open Grid View
                </button>
              </div>
            </div>
          ) : (
            <div
              ref={pagerRef}
              onScroll={handlePagerScroll}
              className="wavelink-reels-pager wavelink-reels-pager--fullscreen"
            >
              {reelsQueue.map((post, idx) => {
                const isLiked = Boolean(post.likes?.includes(currentUser?.uid || ''));
                const isSaved = Boolean((userProfile?.savedPostIds || []).includes(post.id));
                const isOwnPost = Boolean(currentUser?.uid && post.authorId === currentUser.uid);
                const isFollowingAuthor = Boolean(
                  post.authorId && followedIds.includes(post.authorId)
                );
                // Mount ONLY current, previous, and next video elements
                const shouldMountVideo = Math.abs(idx - activeIndex) <= 1;
                // Preload ONLY the next video
                const shouldPreloadNext = idx === activeIndex + 1;

                return (
                  <section
                    key={post.id}
                    data-reel-index={idx}
                    ref={(el) => {
                      if (el) {
                        slideRefs.current.set(idx, el);
                      } else {
                        slideRefs.current.delete(idx);
                      }
                    }}
                    className="wavelink-reel-slide"
                  >
                    <ReelSlideItem
                      post={post}
                      isActive={idx === activeIndex}
                      shouldMountVideo={shouldMountVideo}
                      shouldPreloadNext={shouldPreloadNext}
                      shouldBlockAutoplay={shouldBlockReelAutoplay}
                      isMuted={isMuted}
                      onToggleSound={handleToggleSound}
                      isLiked={isLiked}
                      isSaved={isSaved}
                      isCopied={copiedId === post.id}
                      isOwnPost={isOwnPost}
                      isFollowingAuthor={isFollowingAuthor}
                      onToggleFollow={handleToggleFollowAuthor}
                      onOpenAuthorProfile={handleOpenCreatorProfileFromReel}
                      onSelectHashtag={(tag) => {
                        setSearchQuery(tag);
                        setIsSearchOpenInReels(true);
                      }}
                      onToggleLike={handleToggleLike}
                      onDoubleTapLike={handleDoubleTapLikeReel}
                      onOpenComments={(targetPost) => setActiveCommentsPost(targetPost)}
                      onShare={handleShare}
                      onToggleSave={handleToggleSave}
                      onOpenTip={(targetPost) => setTippingPost(targetPost)}
                      onReport={async (targetPost) => {
                        await reportContent({
                          targetType: 'video',
                          targetId: targetPost.id,
                          targetSummary: `${targetPost.authorName}: ${(cleanCaption(targetPost.content || targetPost.text) || 'Video Reel').slice(0, 80)}`,
                          reason: 'Reported from Reels Hub for safety review'
                        });
                        showGlobalToast('Video reported to WaveLink Safety Team.');
                      }}
                    />
                  </section>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          3. PHOTO & TEXT-ONLY POST DETAIL VIEW MODAL
          ===================================================================== */}
      {selectedDetailPost && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedDetailPost(null)}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 animate-fade-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)] rounded-3xl overflow-hidden shadow-2xl max-h-[90dvh] flex flex-col"
          >
            <div className="p-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar
                  uid={selectedDetailPost.authorId}
                  src={selectedDetailPost.authorPhotoURL}
                  fallbackName={selectedDetailPost.authorName}
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-extrabold text-sm truncate">
                      {selectedDetailPost.authorName}
                    </span>
                    <CrystalBadge email={selectedDetailPost.authorEmail} name="" size="sm" />
                  </div>
                  <span className="text-[11px] text-[var(--text-secondary)] font-mono block truncate">
                    {selectedDetailPost.authorUsername || '@waver'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetailPost(null)}
                className="p-2 rounded-xl bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="overflow-y-auto p-4 space-y-4">
              {((selectedDetailPost.imageUrls && selectedDetailPost.imageUrls.length > 0) ||
                selectedDetailPost.imageUrl) && (
                <div className="space-y-2">
                  {(selectedDetailPost.imageUrls && selectedDetailPost.imageUrls.length > 0
                    ? selectedDetailPost.imageUrls
                    : [selectedDetailPost.imageUrl!]
                  ).map((imgUrl, i) => (
                    <img
                      key={i}
                      src={imgUrl}
                      alt=""
                      className="w-full max-h-[60dvh] object-contain rounded-2xl bg-black/5"
                    />
                  ))}
                </div>
              )}

              {cleanCaption(selectedDetailPost.content || selectedDetailPost.text) && (
                <p className="text-sm sm:text-base text-[var(--text-primary)] whitespace-pre-wrap leading-relaxed">
                  {cleanCaption(selectedDetailPost.content || selectedDetailPost.text)}
                </p>
              )}

              <div className="pt-2 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleLike(selectedDetailPost)}
                    className={`min-h-[40px] px-3.5 py-2 rounded-2xl text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer ${
                      selectedDetailPost.likes?.includes(currentUser?.uid || '')
                        ? 'bg-rose-500 text-white'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                    }`}
                  >
                    <Heart
                      size={15}
                      className={
                        selectedDetailPost.likes?.includes(currentUser?.uid || '')
                          ? 'fill-current'
                          : ''
                      }
                    />
                    <span>{formatCompactNumber(selectedDetailPost.likesCount || 0)}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedDetailPost;
                      setSelectedDetailPost(null);
                      setActiveCommentsPost(target);
                    }}
                    className="min-h-[40px] px-3.5 py-2 rounded-2xl bg-[var(--bg-subtle)] text-[var(--text-primary)] text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <MessageCircle size={15} />
                    <span>
                      Comments ({formatCompactNumber(selectedDetailPost.commentsCount || 0)})
                    </span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleSave(selectedDetailPost.id)}
                    className="p-2.5 rounded-2xl bg-[var(--bg-subtle)] text-[var(--text-primary)] cursor-pointer"
                  >
                    <Bookmark
                      size={15}
                      className={
                        (userProfile?.savedPostIds || []).includes(selectedDetailPost.id)
                          ? 'fill-current text-[var(--accent-primary)]'
                          : ''
                      }
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShare(selectedDetailPost)}
                    className="p-2.5 rounded-2xl bg-[var(--bg-subtle)] text-[var(--text-primary)] cursor-pointer"
                  >
                    <Share2 size={15} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Long-Press Quick Actions Sheet */}
      {quickActionPost && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setQuickActionPost(null)}
          className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-3 animate-fade-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 space-y-2 shadow-2xl"
          >
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border-hairline)]">
              <span className="text-xs font-extrabold text-[var(--text-secondary)] uppercase tracking-wider">
                Quick Actions
              </span>
              <button
                type="button"
                onClick={() => setQuickActionPost(null)}
                className="p-1.5 rounded-full hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                void handleToggleSave(quickActionPost.id);
                setQuickActionPost(null);
              }}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-[var(--bg-subtle)] flex items-center gap-3 text-sm font-bold text-[var(--text-primary)] cursor-pointer"
            >
              <Bookmark size={16} />
              <span>
                {(userProfile?.savedPostIds || []).includes(quickActionPost.id)
                  ? 'Remove from Saved'
                  : 'Save Post'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = quickActionPost;
                setQuickActionPost(null);
                handleShare(target);
              }}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-[var(--bg-subtle)] flex items-center gap-3 text-sm font-bold text-[var(--text-primary)] cursor-pointer"
            >
              <Share2 size={16} />
              <span>Share Post</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setHiddenPostIds((prev) => [...prev, quickActionPost.id]);
                setQuickActionPost(null);
              }}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-[var(--bg-subtle)] flex items-center gap-3 text-sm font-bold text-[var(--text-primary)] cursor-pointer"
            >
              <EyeOff size={16} />
              <span>Hide from Explore</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                const target = quickActionPost;
                setQuickActionPost(null);
                await reportContent({
                  targetType: 'post',
                  targetId: target.id,
                  targetSummary: `${target.authorName}: ${(target.content || 'Post').slice(0, 80)}`,
                  reason: 'Reported from Explore quick actions'
                });
                showGlobalToast('Reported to WaveLink Safety Team.');
              }}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-rose-500/10 flex items-center gap-3 text-sm font-bold text-rose-500 cursor-pointer"
            >
              <Flag size={16} />
              <span>Report Content</span>
            </button>
          </div>
        </div>
      )}

      {/* Pick Your Interests Modal (First Visit & Interests Button) */}
      <InterestPickerModal
        isOpen={isInterestModalOpen}
        onClose={() => setIsInterestModalOpen(false)}
      />

      {/* Comments Sheet */}
      <CommentsSheet
        post={activeCommentsPost}
        isOpen={Boolean(activeCommentsPost)}
        onClose={() => setActiveCommentsPost(null)}
        onCommentCountChange={handleCommentCountChange}
      />

      {/* Share Sheet */}
      <ShareSheet
        post={activeSharePost}
        isOpen={Boolean(activeSharePost)}
        onClose={() => setActiveSharePost(null)}
        onShareCountChange={handleShareCountChange}
      />

      {/* Upload Reel Modal */}
      {showUploadBox && selectedVideoFile && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm animate-fade-in"
          onClick={() => {
            if (!isUploadingVideo) {
              setShowUploadBox(false);
              setSelectedVideoFile(null);
              setVideoPreviewUrl(null);
            }
          }}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handlePublishVideoToFirestore}
            className="w-full max-w-lg bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)] rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 max-h-[88dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-extrabold text-base flex items-center gap-2">
                  <VideoIcon size={18} className="text-[#2563EB]" />
                  <span>Publish Video Reel</span>
                </h3>
                <span className="text-xs font-mono text-[var(--text-secondary)]">
                  {formatVideoFileSize(selectedVideoFile.size)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowUploadBox(false);
                  setSelectedVideoFile(null);
                  setVideoPreviewUrl(null);
                }}
                className="p-1.5 rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                <X size={16} />
              </button>
            </div>

            {sizeLimitWarning && (
              <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 text-xs flex items-center justify-between gap-2">
                <span className="font-semibold">{sizeLimitWarning.message}</span>
                {videoDuration > maxVideoSeconds && (
                  <button
                    type="button"
                    onClick={() => {
                      setVideoTrimStart(0);
                      setVideoTrimEnd(maxVideoSeconds);
                      setSizeLimitWarning(null);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-[#2563EB] text-white font-bold text-xs flex items-center gap-1 shrink-0"
                  >
                    <Scissors size={12} />
                    <span>Trim to {maxVideoSeconds}s</span>
                  </button>
                )}
              </div>
            )}

            {videoPreviewUrl && (
              <div className="rounded-2xl overflow-hidden bg-slate-950 border border-slate-200">
                <video
                  src={videoPreviewUrl}
                  controls
                  playsInline
                  className="w-full max-h-64 object-contain"
                />
                <div className="p-3 bg-slate-900 border-t border-white/10 text-white space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span>
                      Clip length:{' '}
                      <span className="text-blue-400 font-mono">
                        {Math.max(1, Math.round(videoTrimEnd - videoTrimStart))}s
                      </span>{' '}
                      / {maxVideoSeconds}s max ({isProTier ? 'Pro' : 'Free'})
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-[11px]">
                    <div>
                      <div className="flex justify-between text-slate-300 mb-0.5">
                        <span>Start</span>
                        <span className="font-mono">{videoTrimStart}s</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0, videoDuration - 1)}
                        step={1}
                        value={videoTrimStart}
                        onChange={(e) => {
                          const nextStart = Number(e.target.value);
                          setVideoTrimStart(nextStart);
                          if (videoTrimEnd <= nextStart) {
                            setVideoTrimEnd(Math.min(videoDuration, nextStart + 1));
                          } else if (videoTrimEnd - nextStart > maxVideoSeconds) {
                            setVideoTrimEnd(Math.min(videoDuration, nextStart + maxVideoSeconds));
                          }
                        }}
                        className="w-full accent-[#2563EB]"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-slate-300 mb-0.5">
                        <span>End</span>
                        <span className="font-mono">{videoTrimEnd}s</span>
                      </div>
                      <input
                        type="range"
                        min={Math.min(videoDuration, videoTrimStart + 1)}
                        max={Math.min(videoDuration, videoTrimStart + maxVideoSeconds)}
                        step={1}
                        value={videoTrimEnd}
                        onChange={(e) => setVideoTrimEnd(Number(e.target.value))}
                        className="w-full accent-[#10B981]"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            <input
              type="text"
              value={videoCaption}
              onChange={(e) => setVideoCaption(e.target.value)}
              placeholder="Write a caption for your reel (AI auto-tags category & keywords)..."
              className="w-full px-4 py-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-xs sm:text-sm text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
            />

            {isUploadingVideo && (
              <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-bold text-[#0F172A]">
                  <span>{uploadStatusText}</span>
                  <span className="font-mono text-[#2563EB] font-black">{uploadProgress}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-blue-100 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#2563EB] to-[#10B981] transition-all duration-200"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            {uploadError && (
              <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-700">
                  <AlertCircle size={16} className="shrink-0 text-rose-600" />
                  <span>{uploadError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handlePublishVideoToFirestore()}
                  className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 shrink-0"
                >
                  <RefreshCw size={13} />
                  <span>Retry</span>
                </button>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowUploadBox(false);
                  setSelectedVideoFile(null);
                  setVideoPreviewUrl(null);
                  setUploadError(null);
                }}
                className="px-4 py-2.5 rounded-2xl bg-[var(--bg-subtle)] text-[var(--text-secondary)] text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isUploadingVideo}
                className="px-6 py-2.5 rounded-2xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-extrabold flex items-center gap-2 shadow-sm disabled:opacity-50"
              >
                <Send size={14} />
                <span>
                  {isUploadingVideo ? `Uploading (${uploadProgress}%)...` : 'Publish Reel'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {tippingPost && (
        <CreatorTipModal
          post={tippingPost}
          isOpen={Boolean(tippingPost)}
          onClose={() => setTippingPost(null)}
        />
      )}

      {isPaymentModalOpen && (
        <MobileMoneyPaymentModal
          onClose={() => setIsPaymentModalOpen(false)}
          onSuccess={() => {
            setIsPaymentModalOpen(false);
            setSizeLimitWarning(null);
          }}
        />
      )}

      <WinnersWallView
        challenge={winnersWallChallenge}
        onClose={() => setWinnersWallChallenge(null)}
        onViewProfile={onViewProfile}
      />
    </div>
  );
};
