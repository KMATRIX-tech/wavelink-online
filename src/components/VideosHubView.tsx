import React, {
  Component,
  ErrorInfo,
  ReactNode,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useMemo
} from 'react';
import { useAuth } from '../context/AuthContext';
import {
  db,
  isFirestoreQuotaError,
  getCachedUserProfile,
  fetchUserProfileCached,
  formatVideoUploadError
} from '../firebase';
import { getUserRestrictionStatus } from '../utils/contentModeration';
import { validateAndModerateText } from '../services/moderationService';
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
import { useBackCloseLayer } from '../utils/scrollAndBack';
import {
  getOptimizedVideoUrl,
  isLiteModeActive,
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
import {
  normalizePostDocument,
  getRecentlyCreatedPosts,
  mergeRecentlyCreatedPosts
} from '../services/postService';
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
  LayoutGrid,
  Play,
  Pause,
  RotateCcw,
  UserPlus,
  UserCheck,
  Film,
  Maximize2,
  Minimize2,
  ChevronUp,
  ChevronDown,
  Loader2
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

const SOUND_SESSION_STORAGE_KEY = 'wavelink_reels_session_unmuted_v1';
const SOUND_PREF_EVENT = 'wavelink:video-sound-pref';
const EXPLORE_PAGE_SIZE = 10;

// Module-level in-memory session cache so leaving Explore and returning costs 0 Firestore reads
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

function fisherYatesShuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

let hasUserUnmutedInSession = false;

function getRememberedMuted(): boolean {
  if (typeof window === 'undefined') return true;
  if (hasUserUnmutedInSession) return false;
  try {
    if (sessionStorage.getItem(SOUND_SESSION_STORAGE_KEY) === 'unmuted') {
      hasUserUnmutedInSession = true;
      return false;
    }
  } catch {
    // ignore storage error
  }
  return true;
}

function saveRememberedMuted(muted: boolean): void {
  hasUserUnmutedInSession = !muted;
  if (typeof window === 'undefined') return;
  try {
    if (muted) {
      sessionStorage.removeItem(SOUND_SESSION_STORAGE_KEY);
    } else {
      sessionStorage.setItem(SOUND_SESSION_STORAGE_KEY, 'unmuted');
    }
    window.dispatchEvent(new CustomEvent(SOUND_PREF_EVENT, { detail: { muted } }));
  } catch {
    // ignore storage error
  }
}

function isQuotaExceededError(err: unknown): boolean {
  if (isFirestoreQuotaError(err)) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    msg.toLowerCase().includes('quota') ||
    msg.toLowerCase().includes('resource-exhausted') ||
    msg.toLowerCase().includes('resource exhausted')
  );
}

// Scoped ErrorBoundary so any Explore/Reels crash recovers cleanly without taking down WaveLink
interface ExploreErrorBoundaryProps {
  children: ReactNode;
  onExit: () => void;
}
interface ExploreErrorBoundaryState {
  hasError: boolean;
}
class ExploreReelsErrorBoundary extends Component<
  ExploreErrorBoundaryProps,
  ExploreErrorBoundaryState
> {
  public state: ExploreErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): ExploreErrorBoundaryState {
    return { hasError: true };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ExploreReelsErrorBoundary]:', error, info);
  }

  public render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          style={{ height: '100dvh' }}
          className="fixed inset-0 z-40 w-full bg-[#0C0A09] text-white flex flex-col items-center justify-center gap-4 px-6 text-center"
        >
          <div className="w-14 h-14 rounded-full bg-white/10 border border-white/20 flex items-center justify-center">
            <AlertCircle size={26} className="text-amber-400" />
          </div>
          <div className="space-y-1 max-w-xs">
            <h3 className="text-base font-extrabold">Explore had a hiccup</h3>
            <p className="text-xs text-white/70 leading-relaxed">
              Something interrupted the video player. Tap Retry to reload Reels or return Home.
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false })}
              className="min-h-[44px] px-5 py-2 rounded-full bg-[#2563EB] text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={14} />
              <span>Retry</span>
            </button>
            <button
              type="button"
              onClick={this.props.onExit}
              className="min-h-[44px] px-5 py-2 rounded-full bg-white/15 border border-white/25 text-white text-xs font-extrabold cursor-pointer"
            >
              Back Home
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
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
  isLiteMode: boolean;
  isMuted: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  onGoPrev: () => void;
  onGoNext: () => void;
  onVideoFailedSkip: (postId: string) => void;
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
  registerActiveTogglePlay?: (fn: (() => void) | null) => void;
}

const ReelSlideItem: React.FC<ReelSlideItemProps> = ({
  post,
  isActive,
  shouldMountVideo,
  shouldPreloadNext,
  shouldBlockAutoplay,
  isLiteMode,
  isMuted,
  hasPrev,
  hasNext,
  onGoPrev,
  onGoNext,
  onVideoFailedSkip,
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
  onReport,
  registerActiveTogglePlay
}) => {
  const { enabled: isDataSaverOn, qualityTier } = useDataSaver();
  const initialResolvedVideo = resolveMediaDisplayUrl(post.videoUrl || post.mediaUrl || '');
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() => {
    if (
      initialResolvedVideo &&
      (initialResolvedVideo.startsWith('https://') ||
        initialResolvedVideo.startsWith('http://') ||
        initialResolvedVideo.startsWith('/api/') ||
        initialResolvedVideo.startsWith('blob:'))
    ) {
      return getOptimizedVideoUrl(initialResolvedVideo, isDataSaverOn) || initialResolvedVideo;
    }
    return null;
  });

  const [isBuffering, setIsBuffering] = useState<boolean>(false);
  const [isVideoReady, setIsVideoReady] = useState<boolean>(false);
  const [hasVideoError, setHasVideoError] = useState<boolean>(false);
  const [videoRetryNonce, setVideoRetryNonce] = useState<number>(0);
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
  const autoSkippedOnErrorRef = useRef<boolean>(false);

  useEffect(() => {
    if (post.videoWidth && post.videoHeight && post.videoWidth > 0 && post.videoHeight > 0) {
      setVidDimensions({ width: post.videoWidth, height: post.videoHeight });
    }
    setHasVideoError(false);
    setIsVideoReady(false);
    autoSkippedOnErrorRef.current = false;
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
      setResolvedSrc(getOptimizedVideoUrl(directVideo, isDataSaverOn) || directVideo);
      return;
    }

    let mounted = true;
    resolveVideoUrl(post.id, directVideo || post.videoUrl, post.hasVideoChunks)
      .then((url) => {
        if (!mounted) return;
        if (url) {
          const normalized = resolveMediaDisplayUrl(url);
          setResolvedSrc(getOptimizedVideoUrl(normalized, isDataSaverOn) || normalized);
        } else {
          setHasVideoError(true);
        }
      })
      .catch(() => {
        if (mounted) setHasVideoError(true);
      });
    return () => {
      mounted = false;
    };
  }, [shouldMountVideo, post.id, post.videoUrl, post.mediaUrl, post.hasVideoChunks, videoRetryNonce, isDataSaverOn, qualityTier]);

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

  // Auto-skip cleanly to next video once if active video fails to load
  useEffect(() => {
    if (!isActive || !hasVideoError || !hasNext || autoSkippedOnErrorRef.current) return;
    const timer = window.setTimeout(() => {
      if (isActive && hasVideoError && !autoSkippedOnErrorRef.current) {
        autoSkippedOnErrorRef.current = true;
        onVideoFailedSkip(post.id);
      }
    }, 950);
    return () => window.clearTimeout(timer);
  }, [isActive, hasVideoError, hasNext, post.id, onVideoFailedSkip]);

  const pauseReel = useCallback(() => {
    if (mainVideoRef.current && !mainVideoRef.current.paused) {
      mainVideoRef.current.pause();
    }
    setIsBuffering(false);
    setIsPaused(true);
  }, []);

  const playReel = useCallback(() => {
    const vid = mainVideoRef.current;
    if (!vid || hasVideoError) return;

    const wantUnmuted = !isMuted && hasUserUnmutedInSession;
    vid.muted = !wantUnmuted;
    setHasEnded(false);

    const playPromise = vid.play();
    if (playPromise !== undefined) {
      playPromise
        .then(() => {
          setIsBuffering(false);
          setIsPaused(false);
          setHasVideoError(false);
        })
        .catch(() => {
          if (mainVideoRef.current) {
            mainVideoRef.current.muted = true;
            mainVideoRef.current
              .play()
              .then(() => {
                setIsBuffering(false);
                setIsPaused(false);
                setHasVideoError(false);
              })
              .catch(() => {
                setIsBuffering(false);
                setIsPaused(true);
              });
          }
        });
    }
  }, [isMuted, hasVideoError]);

  useEffect(() => {
    if (!shouldMountVideo || !resolvedSrc || hasVideoError) {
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
  }, [
    isActive,
    shouldMountVideo,
    resolvedSrc,
    hasVideoError,
    shouldBlockAutoplay,
    userInitiatedPlay,
    playReel,
    pauseReel
  ]);

  const showTapIndicator = useCallback((mode: 'play' | 'pause') => {
    const key = Date.now();
    setTapFlash({ key, mode });
    window.setTimeout(() => {
      setTapFlash((prev) => (prev && prev.key === key ? null : prev));
    }, 660);
  }, []);

  const toggleActivePlayPause = useCallback(() => {
    const vid = mainVideoRef.current;
    if (!vid || hasVideoError) return;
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
  }, [hasVideoError, hasEnded, playReel, pauseReel, showTapIndicator]);

  useEffect(() => {
    if (!registerActiveTogglePlay) return;
    if (isActive) {
      registerActiveTogglePlay(toggleActivePlayPause);
      return () => registerActiveTogglePlay(null);
    }
  }, [isActive, registerActiveTogglePlay, toggleActivePlayPause]);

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

  const handleRetryFailedVideo = (e: React.MouseEvent) => {
    e.stopPropagation();
    autoSkippedOnErrorRef.current = true; // Do not auto-skip if user explicitly tapped Retry
    setHasVideoError(false);
    setIsVideoReady(false);
    setIsBuffering(true);
    setVideoRetryNonce((n) => n + 1);
    const vid = mainVideoRef.current;
    if (vid) {
      try {
        vid.load();
      } catch {}
    }
    window.setTimeout(() => {
      playReel();
    }, 60);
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
    if (hasVideoError) {
      handleRetryFailedVideo(e);
      return;
    }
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
      toggleActivePlayPause();
    }, 240);
  };

  const handleLoadedMetadata = () => {
    const vid = mainVideoRef.current;
    if (vid && vid.videoWidth > 0 && vid.videoHeight > 0) {
      setVidDimensions({ width: vid.videoWidth, height: vid.videoHeight });
    }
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
      // Safe CSS fallback
    }
  };

  const posterUrl =
    resolveMediaDisplayUrl(post.thumbnailUrl || post.thumbUrl || post.imageUrl || '') || undefined;

  // Preload ONLY the next video, and ONLY on fast non-Lite/non-Data-Saver connections
  const isSlowNet = isMobileDataOrSlowConnection();
  const preloadMode: 'auto' | 'metadata' =
    shouldPreloadNext && !shouldBlockAutoplay && !isLiteMode && !isSlowNet ? 'auto' : 'metadata';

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
    isActive && shouldBlockAutoplay && !userInitiatedPlay && isPaused && !hasVideoError;

  // Use object-contain for all videos so the full video frame is displayed correctly without cropping edges
  const mediaObjectFitClass = 'object-contain';

  return (
    <div
      ref={slideStageRef}
      onClick={handleVideoSurfaceClick}
      className="relative w-full h-full bg-[#0C0A09] overflow-hidden flex items-center justify-center cursor-pointer select-none"
    >
      {/* Full-bleed blurred dark thumbnail backdrop behind stage (skipped in Lite mode) */}
      {posterUrl && !isLiteMode && (
        <div
          aria-hidden="true"
          className="hidden md:block absolute inset-0 z-[1] overflow-hidden pointer-events-none"
        >
          <img
            src={posterUrl}
            alt=""
            className="w-full h-full object-cover scale-110 blur-3xl opacity-35 brightness-40"
          />
          <div className="absolute inset-0 bg-black/50" />
        </div>
      )}

      {/* Centered Stage Row: Desktop Up/Down Buttons (left) + Centered 9:16 Video Frame + Action Column (right) */}
      <div className="relative z-10 w-full h-full flex items-center justify-center md:px-6">
        {/* Desktop Up / Down Arrow Buttons beside the 9:16 frame (>= 44px tap targets) */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="hidden md:flex flex-col items-center gap-3 mr-4 z-20 shrink-0"
        >
          <button
            type="button"
            disabled={!hasPrev}
            onClick={onGoPrev}
            aria-label="Previous video"
            title="Previous video (ArrowUp / K)"
            className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-full bg-black/55 hover:bg-black/80 border border-white/20 text-white flex items-center justify-center shadow-lg transition active:scale-95 disabled:opacity-30 cursor-pointer"
          >
            <ChevronUp size={22} />
          </button>
          <button
            type="button"
            disabled={!hasNext}
            onClick={onGoNext}
            aria-label="Next video"
            title="Next video (ArrowDown / J)"
            className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-full bg-black/55 hover:bg-black/80 border border-white/20 text-white flex items-center justify-center shadow-lg transition active:scale-95 disabled:opacity-30 cursor-pointer"
          >
            <ChevronDown size={22} />
          </button>
        </div>

        {/* 9:16 Video Frame: full 100dvh on mobile, centered 9:16 rounded frame (max-h: calc(100dvh - 48px)) on desktop */}
        <div
          className={`relative w-full h-full flex items-center justify-center overflow-hidden bg-black md:wavelink-reel-desktop-frame ${
            isLandscapeFullscreen
              ? 'md:!w-[min(1200px,92vw)] md:!max-w-[min(1200px,92vw)] md:!aspect-auto md:h-[calc(100dvh-48px)] md:rounded-3xl'
              : 'md:border md:border-white/15 md:shadow-[0_0_52px_rgba(0,0,0,0.65)]'
          }`}
        >
          {/* Blurred darkened thumbnail behind contained videos */}
          {posterUrl && !isLiteMode && (
            <div
              aria-hidden="true"
              className="absolute inset-0 z-[1] overflow-hidden pointer-events-none"
            >
              <img
                src={posterUrl}
                alt=""
                className="w-full h-full object-cover scale-110 blur-2xl opacity-70 brightness-50"
              />
              <div className="absolute inset-0 bg-black/35" />
            </div>
          )}

          {/* Poster thumbnail shown until first real frame renders OR when Data Saver blocks autoplay */}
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

          {/* Subtle first-frame loader / buffering spinner while video loads */}
          {isActive &&
            !hasVideoError &&
            (!isVideoReady || isBuffering) &&
            !showTapToPlayDataSaver && (
              <div
                aria-hidden="true"
                className="absolute inset-0 z-[8] flex items-center justify-center pointer-events-none"
              >
                <div className="w-11 h-11 rounded-full bg-black/50 backdrop-blur-sm border border-white/20 flex items-center justify-center text-white shadow-lg">
                  <Loader2 size={22} className="animate-spin" />
                </div>
              </div>
            )}

          {/* Video element mounted ONLY for [activeIndex - 1, activeIndex, activeIndex + 1] */}
          {shouldMountVideo && resolvedSrc && !hasVideoError && (
            <video
              key={`${post.id}_${videoRetryNonce}`}
              ref={mainVideoRef}
              src={resolvedSrc}
              poster={posterUrl}
              playsInline
              webkit-playsinline="true"
              loop
              muted={isMuted}
              preload={preloadMode}
              onLoadedMetadata={handleLoadedMetadata}
              onLoadedData={() => {
                setIsVideoReady(true);
                setIsBuffering(false);
                setHasVideoError(false);
              }}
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
                setHasVideoError(false);
              }}
              onPause={() => setIsPaused(true)}
              onEnded={() => {
                setHasEnded(true);
                setIsPaused(true);
              }}
              onError={() => {
                setIsBuffering(false);
                setIsPaused(true);
                setHasVideoError(true);
              }}
              onTimeUpdate={() => {
                const vid = mainVideoRef.current;
                if (!vid) return;
                if (vid.duration && Number.isFinite(vid.duration) && vid.duration > 0) {
                  setProgressPct(Math.min(100, (vid.currentTime / vid.duration) * 100));
                }
              }}
              className={`relative z-[3] w-full h-full ${
                isLandscapeFullscreen ? 'object-contain' : mediaObjectFitClass
              } pointer-events-none`}
            />
          )}

          {/* Soft Dark Top & Bottom Gradients for >= 4.5:1 overlay legibility */}
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-40 z-[9] bg-gradient-to-b from-black/75 via-black/30 to-transparent pointer-events-none"
          />
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-64 z-[9] bg-gradient-to-t from-black/90 via-black/45 to-transparent pointer-events-none"
          />

          {/* Failed Video Overlay: "Couldn't load, tap to retry" */}
          {hasVideoError && (
            <div className="absolute inset-0 z-25 flex flex-col items-center justify-center gap-3 px-6 text-center bg-black/55">
              <button
                type="button"
                onClick={handleRetryFailedVideo}
                className="min-h-[44px] px-4 py-2.5 rounded-full bg-black/80 hover:bg-black/95 border border-white/25 text-white text-xs font-extrabold flex items-center gap-2 shadow-xl transition active:scale-95 cursor-pointer"
              >
                <RotateCcw size={15} className="text-amber-400" />
                <span>Couldn&apos;t load, tap to retry</span>
              </button>
            </div>
          )}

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

          {/* Tap-to-Play Overlay when Data Saver blocks autoplay OR user paused/ended */}
          {!hasVideoError &&
            (showTapToPlayDataSaver ||
              hasEnded ||
              (isPaused && isActive && userPausedRef.current)) && (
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

          {/* Mute / Unmute & Expand Buttons (sits cleanly below top chips bar on mobile, top-right inside desktop 9:16 frame) */}
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              top: 'calc(max(0.5rem, env(safe-area-inset-top, 0px)) + 5.75rem)',
              right: 'max(0.75rem, env(safe-area-inset-right, 0px))'
            }}
            className="absolute md:!top-3.5 md:!right-3.5 z-20 flex items-center gap-2 pointer-events-auto"
          >
            <button
              type="button"
              onClick={handleToggleLandscapeFullscreen}
              aria-label={isLandscapeFullscreen ? 'Exit wide frame' : 'Expand frame'}
              title={isLandscapeFullscreen ? 'Exit wide frame' : 'Expand frame'}
              className="hidden md:flex min-w-[44px] min-h-[44px] rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md border border-white/20 text-white items-center justify-center shadow-lg transition active:scale-95 cursor-pointer"
            >
              {isLandscapeFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
            </button>

            <button
              type="button"
              onClick={onToggleSound}
              aria-label={isMuted ? 'Unmute video' : 'Mute video'}
              title={isMuted ? 'Unmute (M)' : 'Mute (M)'}
              className="min-w-[44px] min-h-[44px] rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md border border-white/20 text-white flex items-center justify-center shadow-lg transition active:scale-95 cursor-pointer"
            >
              {isMuted ? (
                <VolumeX size={18} />
              ) : (
                <Volume2 size={18} className="text-[#10B981]" />
              )}
            </button>
          </div>

          {/* Bottom-Left Overlay: Creator Avatar + Name (tap opens profile), Follow, Clean Caption (2 lines + more), Hashtags */}
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              left: 'max(0.875rem, env(safe-area-inset-left, 0px))',
              bottom: 'calc(max(1rem, env(safe-area-inset-bottom, 0px)) + 0.5rem)'
            }}
            className="absolute right-[4.75rem] md:right-4 z-20 flex flex-col gap-2 text-white pointer-events-auto max-w-[calc(100%-5.75rem)] md:max-w-[calc(100%-2rem)]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => onOpenAuthorProfile(post.authorId)}
                className="flex items-center gap-2 min-w-0 min-h-[44px] text-left cursor-pointer group"
                aria-label={`View ${authorDisplayName}'s profile`}
              >
                <Avatar
                  uid={post.authorId}
                  src={authorDisplayPhoto}
                  alt={authorDisplayName}
                  fallbackName={authorDisplayName}
                  size={38}
                  showStatus={false}
                  ringClassName="ring-2 ring-white/90 bg-stone-800 shrink-0"
                />
                <div className="min-w-0 flex items-center gap-1">
                  <span className="font-extrabold text-sm text-white truncate max-w-[140px] sm:max-w-[190px] group-hover:underline drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]">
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
                  className={`min-h-[34px] px-3.5 py-1 rounded-full text-xs font-extrabold flex items-center gap-1 transition active:scale-95 cursor-pointer shrink-0 ${
                    isFollowingAuthor
                      ? 'bg-white/20 text-white border border-white/35 backdrop-blur-sm'
                      : 'bg-[#2563EB] hover:bg-blue-600 text-white shadow-sm'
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
                    className="text-xs font-extrabold text-white/90 hover:text-white underline-offset-2 hover:underline cursor-pointer"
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
                    className="px-2 py-0.5 rounded-full bg-black/45 hover:bg-black/70 backdrop-blur-xs border border-white/15 text-[11px] font-bold text-sky-300 transition active:scale-95 cursor-pointer"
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

          {/* Thin Progress Line pinned to bottom edge */}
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

        {/* Right-Side Vertical Column of Round Buttons: Like, Comment, Share, Save, Tip (+ Report) */}
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            right: 'max(0.625rem, env(safe-area-inset-right, 0px))',
            bottom: 'calc(max(1rem, env(safe-area-inset-bottom, 0px)) + 0.5rem)'
          }}
          className="absolute md:static md:ml-4 md:self-end md:mb-6 z-20 flex flex-col items-center gap-3 pointer-events-auto"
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
              {isCopied
                ? 'Shared'
                : post.sharesCount
                ? formatCompactNumber(post.sharesCount)
                : 'Share'}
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
            <span className="w-11 h-11 rounded-full bg-black/40 hover:bg-rose-600/80 backdrop-blur-md border border-white/20 text-white/85 hover:text-white flex items-center justify-center transition active:scale-90 shadow-md">
              <Flag size={16} />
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

  const isLiteMode =
    isLiteModeActive() ||
    (typeof document !== 'undefined' && document.documentElement.classList.contains('wl-lite'));

  // Always open Explore directly into the full-screen single-video Reels experience (mobile + desktop)
  const [viewMode, setViewMode] = useState<'explore' | 'reels'>('reels');
  const reelsEntryOriginRef = useRef<'explore-tab' | 'grid'>('explore-tab');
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

  // Explore Posts state (seeded from in-memory session cache + newly created posts for 0 extra Firestore reads)
  const [explorePosts, setExplorePosts] = useState<Post[]>(() =>
    mergeRecentlyCreatedPosts(exploreSessionCache.posts)
  );
  const [reelsShuffleSeed, setReelsShuffleSeed] = useState<number>(() => Math.random());
  const reelShuffleRankRef = useRef<{ seed: number; ranks: Map<string, number> }>({
    seed: -1,
    ranks: new Map()
  });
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
  const isPublishingVideoRef = useRef<boolean>(false);
  const uploadErrorBannerRef = useRef<HTMLDivElement | null>(null);
  const pagerRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Map<number, HTMLElement>>(new Map());
  const autoVideoTopUpCountRef = useRef<number>(0);
  const activeTogglePlayRef = useRef<(() => void) | null>(null);
  const wheelLockUntilRef = useRef<number>(0);
  const suppressObserverUntilRef = useRef<number>(restoreReelTarget ? performance.now() + 200 : 0);
  const prevFilterKeyRef = useRef<string>('');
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

  // Load initial Explore page (limit 10) ONLY if session cache is empty
  const loadInitialExplorePosts = useCallback(async (forceRefresh = false) => {
    if (!forceRefresh && exploreSessionCache.posts.length > 0) {
      const synced = mergeRecentlyCreatedPosts(exploreSessionCache.posts);
      exploreSessionCache.posts = synced;
      setExplorePosts(synced);
      setLastVisibleDoc(exploreSessionCache.lastVisibleDoc);
      setHasMorePosts(exploreSessionCache.hasMore);
      setIsLoading(false);
      return;
    }

    if (forceRefresh) {
      setReelsShuffleSeed(Math.random());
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
      const syncedList = mergeRecentlyCreatedPosts(list);
      exploreSessionCache.posts = syncedList;
      const lastDoc = snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null;
      const hasMore = snapshot.docs.length >= EXPLORE_PAGE_SIZE;
      exploreSessionCache.lastVisibleDoc = lastDoc;
      exploreSessionCache.hasMore = hasMore;

      setExplorePosts(syncedList);
      setLastVisibleDoc(lastDoc);
      setHasMorePosts(hasMore);
    } catch (error) {
      if (isQuotaExceededError(error)) {
        setQuotaErrorBanner(
          'Daily database read quota reached. Showing cached Explore videos — tap Retry shortly.'
        );
      } else {
        setQuotaErrorBanner('Could not load videos right now. Tap Retry to try again.');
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
          'Daily database read quota reached. Showing cached Explore videos — tap Retry shortly.'
        );
      } else {
        setQuotaErrorBanner('Could not load more videos right now. Tap Retry to try again.');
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

    // Fisher-Yates randomized order seeded per visit/refresh so Reels aren't in a static order,
    // while keeping newly created session uploads at the very top and avoiding mid-watch jumps on likes/pagination.
    if (reelShuffleRankRef.current.seed !== reelsShuffleSeed) {
      reelShuffleRankRef.current = {
        seed: reelsShuffleSeed,
        ranks: new Map()
      };
    }
    const rankMap = reelShuffleRankRef.current.ranks;
    const recentCreatedIds = new Set(getRecentlyCreatedPosts().map((p) => p.id));
    const unseenIds = eligible.map((p) => p.id).filter((id) => !rankMap.has(id));
    if (unseenIds.length > 0) {
      const shuffledBatch = fisherYatesShuffle(unseenIds);
      const baseOffset = rankMap.size;
      shuffledBatch.forEach((id, idx) => {
        rankMap.set(id, baseOffset + idx);
      });
    }

    const compareRandomized = (a: Post, b: Post): number => {
      const aIsNew = recentCreatedIds.has(a.id);
      const bIsNew = recentCreatedIds.has(b.id);
      if (aIsNew !== bIsNew) return aIsNew ? -1 : 1;
      if (aIsNew && bIsNew) {
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      }
      const rankA = rankMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const rankB = rankMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      return rankA - rankB;
    };

    if (selectedCategory === 'All' && searchTokens.length === 0) {
      if (userInterestCategories.length > 0) {
        const interestMatched: Post[] = [];
        const otherVideos: Post[] = [];

        for (const post of eligible) {
          const cat = inferPostCategory(post);
          const score = scorePostByInterests(post, userInterests);
          if (userInterestCategories.includes(cat) || score >= 3) {
            interestMatched.push(post);
          } else {
            otherVideos.push(post);
          }
        }

        interestMatched.sort(compareRandomized);
        otherVideos.sort(compareRandomized);
        return [...interestMatched, ...otherVideos];
      }

      return [...eligible].sort(compareRandomized);
    }

    return [...eligible].sort(compareRandomized);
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
    userInterestCategories,
    reelsShuffleSeed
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

    const currentFilterKey = `${selectedCategory}::${searchQuery.trim()}::${hideAiGenerated}`;
    const filterChanged =
      prevFilterKeyRef.current !== '' && prevFilterKeyRef.current !== currentFilterKey;
    prevFilterKeyRef.current = currentFilterKey;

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
      suppressObserverUntilRef.current = performance.now() + 200;
      pendingScrollRestoreIdxRef.current = targetIdx;
      setReelsQueue(exploreVideoQueue);
      setActiveIndex(targetIdx);
      onClearRestoreReelTarget?.();
      return;
    }

    if (filterChanged) {
      suppressObserverUntilRef.current = performance.now() + 140;
      pendingScrollRestoreIdxRef.current = 0;
      setReelsQueue(exploreVideoQueue);
      setActiveIndex(0);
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
          suppressObserverUntilRef.current = performance.now() + 140;
          pendingScrollRestoreIdxRef.current = nextIdx;
          setActiveIndex(nextIdx);
        }
        return;
      }
    }

    // Fresh start or current video filtered out: jump cleanly to top of queue
    suppressObserverUntilRef.current = performance.now() + 140;
    pendingScrollRestoreIdxRef.current = 0;
    setReelsQueue(exploreVideoQueue);
    setActiveIndex(0);
  }, [
    viewMode,
    exploreVideoQueue,
    restoreReelTarget,
    onClearRestoreReelTarget,
    selectedCategory,
    searchQuery,
    hideAiGenerated
  ]);

  // If the first page of 10 mixed posts has fewer than 3 videos while in Reels mode, fetch up to 2 extra pages
  useEffect(() => {
    if (viewMode !== 'reels') return;
    if (isLoading || isLoadingMore || !hasMorePosts || quotaErrorBanner) return;
    if (selectedCategory !== 'All' || searchQuery.trim().length > 0) return;
    if (exploreVideoQueue.length < 3 && autoVideoTopUpCountRef.current < 2) {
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

  // Hide mobile floating pill bottom bar + floating blue assistant immediately before paint while Reels is open
  useLayoutEffect(() => {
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

  // Sheet open state inside Reels (Back closes top sheet FIRST before leaving Explore)
  const hasOpenSheetInReels = Boolean(
    activeCommentsPost ||
      activeSharePost ||
      tippingPost ||
      quickActionPost ||
      isSearchOpenInReels ||
      isInterestModalOpen ||
      showUploadBox ||
      selectedDetailPost ||
      isPaymentModalOpen ||
      winnersWallChallenge
  );
  const hasOpenSheetInReelsRef = useRef(hasOpenSheetInReels);
  hasOpenSheetInReelsRef.current = hasOpenSheetInReels;

  useBackCloseLayer('reels_comments_sheet', Boolean(activeCommentsPost), () =>
    setActiveCommentsPost(null)
  );
  useBackCloseLayer('reels_share_sheet', Boolean(activeSharePost), () =>
    setActiveSharePost(null)
  );
  useBackCloseLayer('reels_tip_modal', Boolean(tippingPost), () => setTippingPost(null));
  useBackCloseLayer('reels_quick_actions', Boolean(quickActionPost), () =>
    setQuickActionPost(null)
  );
  useBackCloseLayer('reels_search_sheet', isSearchOpenInReels, () =>
    setIsSearchOpenInReels(false)
  );
  useBackCloseLayer('reels_interests_modal', isInterestModalOpen, () =>
    setIsInterestModalOpen(false)
  );
  useBackCloseLayer('reels_upload_modal', showUploadBox, () => setShowUploadBox(false));
  useBackCloseLayer('reels_detail_modal', Boolean(selectedDetailPost), () =>
    setSelectedDetailPost(null)
  );
  useBackCloseLayer('reels_payment_modal', isPaymentModalOpen, () =>
    setIsPaymentModalOpen(false)
  );
  useBackCloseLayer('reels_winners_modal', Boolean(winnersWallChallenge), () =>
    setWinnersWallChallenge(null)
  );

  const closeAllReelsSheets = useCallback(() => {
    setActiveCommentsPost(null);
    setActiveSharePost(null);
    setTippingPost(null);
    setQuickActionPost(null);
    setIsSearchOpenInReels(false);
    setIsInterestModalOpen(false);
    setShowUploadBox(false);
    setSelectedDetailPost(null);
    setIsPaymentModalOpen(false);
    setWinnersWallChallenge(null);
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

  // Top-left Back arrow inside Reels (closes open sheets first, then pops App.tsx tab history cleanly)
  const handleBackButtonInReels = useCallback(() => {
    if (activeCommentsPost) {
      setActiveCommentsPost(null);
      return;
    }
    if (activeSharePost) {
      setActiveSharePost(null);
      return;
    }
    if (tippingPost) {
      setTippingPost(null);
      return;
    }
    if (quickActionPost) {
      setQuickActionPost(null);
      return;
    }
    if (isSearchOpenInReels) {
      setIsSearchOpenInReels(false);
      return;
    }
    if (isInterestModalOpen) {
      setIsInterestModalOpen(false);
      return;
    }
    if (showUploadBox) {
      setShowUploadBox(false);
      return;
    }
    if (selectedDetailPost) {
      setSelectedDetailPost(null);
      return;
    }
    if (reelsEntryOriginRef.current === 'grid') {
      exitReelsDirect();
      return;
    }
    if (
      typeof window !== 'undefined' &&
      window.history.state?.wavelinkTab === 'videos' &&
      window.history.state?.wavelinkHasBack &&
      window.history.length > 1
    ) {
      window.history.back();
      return;
    }
    exitReelsDirect();
  }, [
    activeCommentsPost,
    activeSharePost,
    tippingPost,
    quickActionPost,
    isSearchOpenInReels,
    isInterestModalOpen,
    showUploadBox,
    selectedDetailPost,
    exitReelsDirect
  ]);

  // Switch from Reels -> Explore Grid (when explicitly chosen inside Search & Filters)
  const handleSwitchToGridFromReels = useCallback(() => {
    closeAllReelsSheets();
    reelsEntryOriginRef.current = 'grid';
    setViewMode('explore');
  }, [closeAllReelsSheets]);

  // Switch from Explore Grid -> Full-Screen Reels (re-shuffle queue with Fisher-Yates)
  const handleSwitchToReelsFromGrid = useCallback(() => {
    reelsEntryOriginRef.current = 'explore-tab';
    setActiveHoverPostId(null);
    setReelsShuffleSeed(Math.random());
    setActiveIndex(0);
    pendingScrollRestoreIdxRef.current = 0;
    setViewMode('reels');
  }, []);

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

  // Programmatic smooth or instant 1-slide navigation (used by wheel, keyboard, arrows, and auto-skip)
  const goToReelIndex = useCallback(
    (targetIdx: number, behavior: ScrollBehavior = 'smooth') => {
      const root = pagerRef.current;
      const total = reelsQueueRef.current.length;
      if (!root || total === 0 || root.clientHeight <= 0) return;
      const clamped = Math.min(Math.max(0, targetIdx), total - 1);
      setActiveIndex(clamped);
      root.scrollTo({
        top: clamped * root.clientHeight,
        behavior
      });
      if (
        clamped >= total - 3 &&
        hasMorePosts &&
        !isLoadingMore &&
        !quotaErrorBanner
      ) {
        void loadMoreExplorePosts();
      }
    },
    [hasMorePosts, isLoadingMore, quotaErrorBanner, loadMoreExplorePosts]
  );

  // Scroll Reels pager synchronously before paint when entering Reels, changing filter, or restoring saved position from profile
  useLayoutEffect(() => {
    if (viewMode !== 'reels') return;
    const targetIdx = pendingScrollRestoreIdxRef.current;
    if (targetIdx === null) return;
    const root = pagerRef.current;
    if (!root || reelsQueue.length === 0 || root.clientHeight <= 0) return;

    const clamped = Math.min(Math.max(0, targetIdx), reelsQueue.length - 1);
    pendingScrollRestoreIdxRef.current = null;
    suppressObserverUntilRef.current = performance.now() + 140;
    root.scrollTop = clamped * root.clientHeight;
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

  // Observe which reel slide is >60% visible (autoplay threshold >= 0.61) and prefetch next 10-video page when 3 from end
  useEffect(() => {
    if (viewMode !== 'reels') return;
    const root = pagerRef.current;
    if (!root || reelsQueue.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (performance.now() < suppressObserverUntilRef.current) return;
        let bestIdx = -1;
        let bestRatio = 0;
        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.intersectionRatio > 0.6) {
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
        threshold: [0.61, 0.8]
      }
    );

    slideRefs.current.forEach((el) => {
      observer.observe(el);
    });

    return () => observer.disconnect();
  }, [viewMode, reelsQueue.length, hasMorePosts, isLoadingMore, quotaErrorBanner, loadMoreExplorePosts]);

  // Desktop mouse wheel: move cleanly 1 video at a time (debounced ~260ms)
  useEffect(() => {
    if (viewMode !== 'reels') return;
    const root = pagerRef.current;
    if (!root) return;

    const handleWheel = (e: WheelEvent) => {
      if (typeof window === 'undefined' || window.innerWidth < 768) return;
      if (hasOpenSheetInReelsRef.current) return;
      // Allow scrolling inside an expanded caption box without hijacking wheel
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.overflow-y-auto')) return;
      if (Math.abs(e.deltaY) < 18) return;

      e.preventDefault();
      const now = Date.now();
      if (now < wheelLockUntilRef.current) return;
      wheelLockUntilRef.current = now + 280;

      const delta = e.deltaY > 0 ? 1 : -1;
      goToReelIndex(activeIndexRef.current + delta, 'smooth');
    };

    root.addEventListener('wheel', handleWheel, { passive: false });
    return () => root.removeEventListener('wheel', handleWheel);
  }, [viewMode, reelsQueue.length, goToReelIndex]);

  const scrollSettleTimerRef = useRef<number | null>(null);
  const handlePagerScroll = () => {
    if (scrollSettleTimerRef.current !== null) {
      window.clearTimeout(scrollSettleTimerRef.current);
    }
    scrollSettleTimerRef.current = window.setTimeout(() => {
      const root = pagerRef.current;
      if (!root || root.clientHeight <= 0) return;
      const settledIdx = Math.round(root.scrollTop / root.clientHeight);
      const distFromSnap = Math.abs(root.scrollTop - settledIdx * root.clientHeight);
      // Only activate once settled >60% within the snap slot
      if (
        distFromSnap <= root.clientHeight * 0.35 &&
        settledIdx >= 0 &&
        settledIdx < reelsQueue.length &&
        settledIdx !== activeIndex
      ) {
        setActiveIndex(settledIdx);
        if (
          settledIdx >= reelsQueue.length - 3 &&
          hasMorePosts &&
          !isLoadingMore &&
          !quotaErrorBanner
        ) {
          void loadMoreExplorePosts();
        }
      }
    }, 110);
  };

  useEffect(() => {
    return () => {
      if (scrollSettleTimerRef.current !== null) {
        window.clearTimeout(scrollSettleTimerRef.current);
      }
    };
  }, []);

  const handleToggleSound = useCallback(
    (e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      const nextMuted = !isMuted;
      setIsMuted(nextMuted);
      saveRememberedMuted(nextMuted);
    },
    [isMuted]
  );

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
        if (isQuotaExceededError(error)) {
          setQuotaErrorBanner(
            'Daily database quota reached. Tap Retry shortly.'
          );
        }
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
    const inputEl = e.target;
    const rawFile = inputEl.files?.[0];
    if (!rawFile) return;

    try {
      if (rawFile.size <= 0) {
        const msg =
          'This video file looks empty or is still stored in cloud backup (0 bytes). Download it to your device and try again.';
        console.error('[VideosHubView] Rejected 0-byte video file:', {
          name: rawFile.name,
          type: rawFile.type,
          size: rawFile.size
        });
        setUploadError(msg);
        setSizeLimitWarning({ message: msg, canUpgrade: false });
        emitAppToast(msg, 'error');
        return;
      }

      if (detectFeedMediaType(rawFile) !== 'video') {
        const msg = 'Please select a supported video file (MP4, MOV, M4V, WebM, 3GP, or MKV).';
        console.error('[VideosHubView] Unsupported media type for Reel upload:', {
          name: rawFile.name,
          type: rawFile.type,
          size: rawFile.size
        });
        setUploadError(msg);
        setSizeLimitWarning({
          message: msg,
          canUpgrade: false
        });
        emitAppToast(msg, 'error');
        return;
      }

      const inspection = await inspectAndValidateVideoFile(rawFile, isProTier);
      if (inspection.tooLarge || (!inspection.valid && !inspection.needsTrim)) {
        const msg =
          inspection.error ||
          `This video is larger than the ${MAX_VIDEO_RAW_MB} MB maximum size limit. Please choose a smaller video.`;
        console.error('[VideosHubView] Video inspection failed:', {
          name: rawFile.name,
          size: rawFile.size,
          type: rawFile.type,
          inspection
        });
        setUploadError(msg);
        setSizeLimitWarning({
          message: msg,
          canUpgrade: false
        });
        emitAppToast(msg, 'error');
        return;
      }

      const safeFile = await cloneVideoFileToMemory(rawFile);
      const nextPreviewUrl = URL.createObjectURL(safeFile);
      if (videoPreviewUrl && videoPreviewUrl.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(videoPreviewUrl);
        } catch {
          // ignore
        }
      }

      const rawDur = Math.max(1, Math.round(inspection.durationSeconds || 30));
      setSelectedVideoFile(safeFile);
      setVideoPreviewUrl(nextPreviewUrl);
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
    } catch (err: any) {
      const msg =
        err?.message ||
        'Could not read that video from your device. Ensure it is downloaded locally and try again.';
      console.error('[VideosHubView] Video file selection error:', {
        err,
        fileName: rawFile.name,
        fileType: rawFile.type,
        fileSize: rawFile.size
      });
      setUploadError(msg);
      setSizeLimitWarning({ message: msg, canUpgrade: false });
      emitAppToast(msg, 'error');
    } finally {
      try {
        inputEl.value = '';
      } catch {
        // ignore
      }
    }
  };

  const handlePublishVideoToFirestore = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isPublishingVideoRef.current || isUploadingVideo) {
      console.warn('[VideosHubView] Ignored duplicate reel publish submit.');
      return;
    }

    if (!currentUser) {
      const msg = 'Your session expired. Please sign in again before publishing a Reel.';
      console.error('[VideosHubView] Cannot publish Reel: missing currentUser.');
      setUploadError(msg);
      emitAppToast(msg, 'error');
      return;
    }

    if (!selectedVideoFile) {
      const msg = 'Please select a video file before publishing.';
      console.error('[VideosHubView] Cannot publish Reel: selectedVideoFile is null.');
      setUploadError(msg);
      emitAppToast(msg, 'error');
      return;
    }

    if (selectedVideoFile.size <= 0) {
      const msg = 'Selected video file is empty (0 bytes). Please choose the video again.';
      console.error('[VideosHubView] Cannot publish Reel: selectedVideoFile is 0 bytes.');
      setUploadError(msg);
      emitAppToast(msg, 'error');
      return;
    }

    const restriction = getUserRestrictionStatus(userProfile);
    if (restriction.isRestricted) {
      const msg = restriction.isPermanentlyBanned
        ? 'Your account is permanently restricted from posting.'
        : restriction.isSuspended
        ? `Your account is temporarily suspended (${restriction.remainingText} remaining).`
        : `You are temporarily muted for ${restriction.remainingText}.`;
      console.warn('[VideosHubView] Blocked reel publish due to user restriction:', restriction);
      setUploadError(msg);
      emitAppToast(msg, 'error');
      uploadErrorBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }

    const clipDur = Math.max(1, videoTrimEnd - videoTrimStart);
    if (clipDur > maxVideoSeconds + 0.5) {
      const msg = isProTier
        ? 'Pro videos can be up to 90 seconds. Please trim your clip to 90 seconds or less.'
        : 'Free accounts can upload videos up to 60 seconds (90s for Pro). Please trim your clip to 60 seconds or less.';
      console.warn('[VideosHubView] Blocked reel publish: clip duration exceeds limit.', {
        clipDur,
        maxVideoSeconds
      });
      setUploadError(msg);
      emitAppToast(msg, 'error');
      setVideoTrimEnd(Math.min(videoDuration, videoTrimStart + maxVideoSeconds));
      uploadErrorBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }

    isPublishingVideoRef.current = true;
    setIsUploadingVideo(true);
    setUploadProgress(10);
    setUploadError(null);
    setUploadNotice(null);

    try {
      const cleanedCaption = cleanCaption(videoCaption);

      if (cleanedCaption.trim()) {
        const modVerdict = await validateAndModerateText(cleanedCaption, 'post', userProfile);
        if (!modVerdict.allowed) {
          console.warn('[VideosHubView] Reel caption blocked by moderation:', modVerdict);
          setUploadError(modVerdict.friendlyMessage);
          emitAppToast(modVerdict.friendlyMessage, 'error');
          uploadErrorBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          return;
        }
      }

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
        content: cleanedCaption,
        trimStart: videoTrimStart,
        trimEnd: videoTrimEnd,
        isProUser: isProTier,
        onError: (errMsg) => {
          console.error('[VideosHubView] Background Reel upload job failed:', errMsg);
          setUploadError(errMsg);
          emitAppToast(errMsg, 'error');
        }
      });

      if (videoPreviewUrl && videoPreviewUrl.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(videoPreviewUrl);
        } catch {
          // ignore
        }
      }
      setSelectedVideoFile(null);
      setVideoPreviewUrl(null);
      setVideoCaption('');
      setShowUploadBox(false);
      setSizeLimitWarning(null);
      setUploadNotice('Uploading & AI-tagging video — keep browsing!');
      setTimeout(() => setUploadNotice(null), 4000);
    } catch (err: any) {
      const msg = formatVideoUploadError(err, {
        fileSize: selectedVideoFile?.size,
        maxAllowedSeconds: maxVideoSeconds,
        isProUser: isProTier
      });
      console.error('[VideosHubView] Reel publish threw unexpected error:', {
        err,
        fileName: selectedVideoFile?.name,
        fileType: selectedVideoFile?.type,
        fileSize: selectedVideoFile?.size
      });
      setUploadError(msg);
      emitAppToast(msg, 'error');
      uploadErrorBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } finally {
      isPublishingVideoRef.current = false;
      setIsUploadingVideo(false);
      setUploadProgress(0);
    }
  };

  // Keyboard shortcuts inside Reels: ArrowUp/K (prev), ArrowDown/J (next), Space (play/pause), M (mute), L (like), C (comments), Escape (back)
  useEffect(() => {
    if (viewMode !== 'reels') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );

      if (e.key === 'Escape') {
        e.preventDefault();
        handleBackButtonInReels();
        return;
      }
      if (isTyping || hasOpenSheetInReelsRef.current) return;

      const currentPost = reelsQueueRef.current[activeIndexRef.current];
      const key = e.key.toLowerCase();

      if (e.key === 'ArrowDown' || key === 'j') {
        e.preventDefault();
        goToReelIndex(activeIndexRef.current + 1, 'smooth');
      } else if (e.key === 'ArrowUp' || key === 'k') {
        e.preventDefault();
        goToReelIndex(activeIndexRef.current - 1, 'smooth');
      } else if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        activeTogglePlayRef.current?.();
      } else if (key === 'm') {
        e.preventDefault();
        handleToggleSound();
      } else if (key === 'l' && currentPost) {
        e.preventDefault();
        void handleToggleLike(currentPost);
      } else if (key === 'c' && currentPost) {
        e.preventDefault();
        setActiveCommentsPost(currentPost);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [viewMode, goToReelIndex, handleBackButtonInReels, handleToggleSound, handleToggleLike]);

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
    <ExploreReelsErrorBoundary onExit={onExitExplore || onNavigateToFeed}>
    <div className="relative w-full min-h-full select-none">
      <input
        type="file"
        ref={videoInputRef}
        accept="video/*,.mp4,.mov,.m4v,.webm,.3gp,.mkv"
        onChange={handleVideoFileChange}
        className="hidden"
      />

      {/* =====================================================================
          1. VISUAL EXPLORE MASONRY PAGE (only mounted when user explicitly opens Grid view)
          ===================================================================== */}
      {viewMode === 'explore' && (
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

          {/* Action Pills: Reels Switch, Interests, Hide AI Toggle, Admin Backfill, New Reel */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
            <button
              type="button"
              onClick={handleSwitchToReelsFromGrid}
              className="min-h-[44px] px-3.5 py-2 rounded-2xl bg-[var(--accent-primary)] text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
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
        {(activeOrFailedVideoJobs.length > 0 ||
          uploadNotice ||
          sizeLimitWarning ||
          (!showUploadBox && uploadError) ||
          quotaErrorBanner) && (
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

            {!showUploadBox && (sizeLimitWarning || uploadError) && (
              <div
                role="alert"
                className="p-3 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-[var(--text-primary)] text-xs flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle size={15} className="text-rose-500 shrink-0" />
                  <span className="font-semibold">
                    {sizeLimitWarning?.message || uploadError}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {sizeLimitWarning?.canUpgrade && (
                    <button
                      type="button"
                      onClick={() => setIsPaymentModalOpen(true)}
                      className="px-2.5 py-1 rounded-xl bg-[var(--accent-primary)] text-white text-[11px] font-bold cursor-pointer"
                    >
                      Upgrade Pro
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Dismiss video error"
                    onClick={() => {
                      setSizeLimitWarning(null);
                      setUploadError(null);
                    }}
                    className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                </div>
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
      )}

      {/* =====================================================================
          2. FULL-SCREEN VERTICAL REELS EXPERIENCE (100dvh, scroll-snap mandatory)
          ===================================================================== */}
      {viewMode === 'reels' && (
        <div
          style={{ height: '100dvh', maxHeight: '100dvh' }}
          className={`fixed inset-0 z-40 w-full bg-[#0C0A09] overflow-hidden select-none transition-[padding] duration-200 ${
            activeCommentsPost ? 'lg:pr-[clamp(23.75rem,28vw,26.25rem)]' : ''
          }`}
        >
          {/* Compact Safe-Area Top Bar: Back Arrow (left) + Search Icon (right) + Category Chips underneath */}
          <div
            style={{
              paddingTop: 'max(0.5rem, env(safe-area-inset-top, 0px))',
              paddingLeft: 'max(0.75rem, env(safe-area-inset-left, 0px))',
              paddingRight: 'max(0.75rem, env(safe-area-inset-right, 0px))'
            }}
            className="absolute top-0 inset-x-0 z-30 pb-2 flex flex-col gap-2 pointer-events-none"
          >
            <div className="w-full max-w-full flex items-center justify-between gap-2">
              {/* Top-Left: Back Arrow (>= 44px tap target) */}
              <button
                type="button"
                onClick={handleBackButtonInReels}
                aria-label="Back"
                title="Back (Esc)"
                className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 backdrop-blur-md border border-white/20 text-white flex items-center justify-center shadow-lg transition active:scale-95 pointer-events-auto cursor-pointer shrink-0"
              >
                <ArrowLeft size={19} />
              </button>

              {/* Top-Right: Search Icon (>= 44px tap target) */}
              <button
                type="button"
                onClick={() => setIsSearchOpenInReels((prev) => !prev)}
                aria-label={isSearchOpenInReels ? 'Close search' : 'Search videos'}
                title="Search videos"
                className={`min-w-[44px] min-h-[44px] w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center shadow-lg transition active:scale-95 pointer-events-auto cursor-pointer shrink-0 ${
                  isSearchOpenInReels || searchQuery.trim().length > 0
                    ? 'bg-[#2563EB] border-[#2563EB] text-white'
                    : 'bg-black/45 hover:bg-black/70 border-white/20 text-white'
                }`}
              >
                <Search size={18} />
              </button>
            </div>

            {/* Horizontally Scrollable Category Chips underneath Back & Search */}
            <div
              role="tablist"
              aria-label="Explore video categories"
              className="w-full max-w-2xl mx-auto flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 pointer-events-auto"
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
                        : 'bg-black/45 hover:bg-black/65 text-white/95 border-white/20'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            {/* Clean Search & Quick Filters Sheet inside Reels */}
            {isSearchOpenInReels && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md mx-auto pointer-events-auto p-2.5 rounded-2xl bg-black/85 backdrop-blur-xl border border-white/20 shadow-2xl space-y-2"
              >
                <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15">
                  <Search size={16} className="text-white/75 shrink-0" />
                  <input
                    type="search"
                    autoFocus
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search videos, #hashtags, topics or @creators..."
                    className="flex-1 min-w-0 min-h-[38px] bg-transparent text-sm text-white placeholder:text-white/60 focus:outline-none"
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
                    aria-label="Close search"
                    onClick={() => setIsSearchOpenInReels(false)}
                    className="min-h-[32px] px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold cursor-pointer shrink-0"
                  >
                    Done
                  </button>
                </div>

                {/* Preserved existing Explore tools cleanly tucked inside Search sheet */}
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsSearchOpenInReels(false);
                      videoInputRef.current?.click();
                    }}
                    className="min-h-[36px] px-3 py-1 rounded-full bg-[#2563EB] text-white text-[11px] font-extrabold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus size={13} />
                    <span>New Reel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsSearchOpenInReels(false);
                      setIsInterestModalOpen(true);
                    }}
                    className="min-h-[36px] px-3 py-1 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <SlidersHorizontal size={12} />
                    <span>Interests</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleHideAi}
                    className={`min-h-[36px] px-3 py-1 rounded-full border text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0 ${
                      hideAiGenerated
                        ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                        : 'bg-white/10 hover:bg-white/20 border-white/15 text-white'
                    }`}
                  >
                    <EyeOff size={12} />
                    <span>{hideAiGenerated ? 'AI Hidden' : 'Hide AI'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSwitchToGridFromReels}
                    className="min-h-[36px] px-3 py-1 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <LayoutGrid size={12} />
                    <span>Grid</span>
                  </button>
                </div>
              </div>
            )}

            {/* Friendly Video Selection / Upload Feedback inside Reels */}
            {!showUploadBox && (sizeLimitWarning || uploadError || uploadNotice) && (
              <div
                role="alert"
                onClick={(e) => e.stopPropagation()}
                className={`w-full max-w-md mx-auto pointer-events-auto px-3.5 py-2.5 rounded-2xl backdrop-blur-xl text-white text-xs flex items-center justify-between gap-2 shadow-xl border ${
                  sizeLimitWarning || uploadError
                    ? 'bg-rose-950/90 border-rose-400/60'
                    : 'bg-emerald-950/90 border-emerald-400/50'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {sizeLimitWarning || uploadError ? (
                    <AlertCircle size={15} className="text-rose-300 shrink-0" />
                  ) : (
                    <CheckCircle2 size={15} className="text-emerald-300 shrink-0" />
                  )}
                  <span className="font-semibold leading-snug">
                    {sizeLimitWarning?.message || uploadError || uploadNotice}
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Dismiss notice"
                  onClick={() => {
                    setSizeLimitWarning(null);
                    setUploadError(null);
                    setUploadNotice(null);
                  }}
                  className="p-1 text-white/75 hover:text-white shrink-0 cursor-pointer"
                >
                  <X size={14} />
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
                    : 'No videos yet'}
                </h3>
                <p className="text-xs text-white/70 leading-relaxed">
                  {quotaErrorBanner
                    ? 'Database quota was reached. Tap Retry or try again shortly.'
                    : 'Try another category, clear your search, or upload the first video.'}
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
                  onClick={() => videoInputRef.current?.click()}
                  className="min-h-[44px] px-5 py-2 rounded-full bg-[#2563EB] text-white text-xs font-extrabold cursor-pointer"
                >
                  New Reel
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
                // Virtualization: render ONLY [currentIndex - 1, currentIndex, currentIndex + 1]; unmount all others cleanly
                const isInWindow = Math.abs(idx - activeIndex) <= 1;
                const isLiked = Boolean(post.likes?.includes(currentUser?.uid || ''));
                const isSaved = Boolean((userProfile?.savedPostIds || []).includes(post.id));
                const isOwnPost = Boolean(currentUser?.uid && post.authorId === currentUser.uid);
                const isFollowingAuthor = Boolean(
                  post.authorId && followedIds.includes(post.authorId)
                );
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
                    className="wavelink-reel-slide bg-[#0C0A09]"
                  >
                    {isInWindow ? (
                      <ReelSlideItem
                        post={post}
                        isActive={idx === activeIndex}
                        shouldMountVideo={true}
                        shouldPreloadNext={shouldPreloadNext}
                        shouldBlockAutoplay={shouldBlockReelAutoplay}
                        isLiteMode={isLiteMode}
                        isMuted={isMuted}
                        hasPrev={idx > 0}
                        hasNext={idx < reelsQueue.length - 1}
                        onGoPrev={() => goToReelIndex(idx - 1, 'smooth')}
                        onGoNext={() => goToReelIndex(idx + 1, 'smooth')}
                        onVideoFailedSkip={(failedId) => {
                          if (
                            reelsQueueRef.current[activeIndexRef.current]?.id === failedId &&
                            activeIndexRef.current < reelsQueueRef.current.length - 1
                          ) {
                            goToReelIndex(activeIndexRef.current + 1, 'smooth');
                          }
                        }}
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
                        registerActiveTogglePlay={(fn) => {
                          activeTogglePlayRef.current = fn;
                        }}
                      />
                    ) : null}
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
              <div
                ref={uploadErrorBannerRef}
                role="alert"
                className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-700">
                  <AlertCircle size={16} className="shrink-0 text-rose-600" />
                  <span>{uploadError}</span>
                </div>
                <button
                  type="button"
                  disabled={isUploadingVideo}
                  onClick={() => handlePublishVideoToFirestore()}
                  className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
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
    </ExploreReelsErrorBoundary>
  );
};
