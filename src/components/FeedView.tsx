import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { awardProgressionAction } from '../services/progressionService';
import {
  scorePostByInterests,
  scoreCreatorByInterests
} from './InterestPickerModal';
import {
  AFRICAN_COUNTRIES,
  PAN_AFRICAN_LANGUAGES,
  getAfricanCountryMeta,
  getKangaFrameClass,
  doesPostMatchCountry,
  formatLocalPrice,
  useAfricanRegion
} from '../utils/africanCultureConfig';
import {
  db,
  handleFirestoreError,
  OperationType,
  getAuthHeaders,
  batchCacheUserProfiles,
  notifyQuotaExceeded,
  isFirestoreQuotaError,
  getAvatar,
  resolveUserAvatarUrl,
  getBestAuthUserPhotoUrl,
  getCachedUserProfile,
  isRealUserPhotoUrl
} from '../firebase';
import {
  collection,
  query,
  orderBy,
  onSnapshot,
  getDocs,
  getDoc,
  startAfter,
  doc,
  setDoc,
  deleteDoc,
  addDoc,
  updateDoc,
  limit,
  arrayUnion,
  arrayRemove,
  type QueryDocumentSnapshot,
  type DocumentData
} from 'firebase/firestore';
import { Post, PostComment, Announcement, ReactionType, UserProfile } from '../types';
import {
  normalizePostDocument,
  mergeRecentlyCreatedPosts,
  isRecentlyCreatedPost,
  removeRecentlyCreatedPost,
  deletePostPermanently,
  getDeletedPostIds,
  isPostDeleted,
  recordDeletedPostId,
  FEED_RESET_EVENT,
  POST_DELETED_EVENT,
  type FeedResetReason
} from '../services/postService';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import {
  syncChallengePostLike,
} from '../services/challengesService';
import type { CreatorChallenge } from '../types';
import { QuotaExceededBanner } from './QuotaExceededBanner';
import { CrystalBadge } from './CrystalBadge';
import { VideoPlayer } from './VideoPlayer';
import { PostBody, formatRelativeTime } from './PostBody';
import { Avatar } from './Avatar';
import { SensitiveMediaGate } from './SensitiveMediaGate';
import { getMediaSafetyVisibility } from '../utils/contentModeration';
import { resolveMediaDisplayUrl } from '../utils/mediaUrl';
import { SongPlayerCard } from './SongPlayerCard';
import { SparkTray } from './SparkTray';
import { useTheme } from '../context/ThemeContext';
import { ChristmasBanner, ChristmasTreeIcon } from './ChristmasDecorations';
import { KelyxLogo } from './KelyxLogo';
import {
  DoubleTapBurstLayer,
  useDoubleTapBurst,
  isInteractiveTapTarget
} from './DoubleTapBurst';
import { RichEventCard } from './RichEventCard';
import { ImageLightboxModal, LightboxState } from './ImageLightboxModal';
import { useBottomSheetLock } from '../utils/sheetLock';
import { AddToHomeScreenHintCard } from './PWAInstallButton';
import { CommentsSheet } from './CommentsSheet';
import { ShareSheet } from './ShareSheet';
import { checkClientSpam, checkWordFilter, formatCompactNumber } from '../utils/safetyFilters';
import { validateAndModerateText } from '../services/moderationService';
import { ReportContentModal } from './ReportContentModal';
import { FeedSkeletonList, EmptyState, ErrorState, emitAppToast } from './ui';
import { usePullToRefresh } from '../hooks/usePullToRefresh';
import { clearFeedSnapshot } from '../utils/offlineCache';
import { TodayView } from './TodayView';
import {
  useBackCloseLayer,
  saveScrollPosition,
  restoreScrollPosition
} from '../utils/scrollAndBack';
import {
  ThumbsUp,
  Heart,
  MessageCircle,
  Share2,
  Trash2,
  Send,
  Waves,
  Check,
  ShieldCheck,
  Megaphone,
  HelpCircle,
  X,
  Sparkles,
  Flame,
  Bookmark,
  Play,
  Film,
  Clapperboard,
  Music,
  Camera,
  Zap,
  Disc,
  Wand2,
  Edit2,
  Eye,
  HandCoins,
  Rocket,
  ShoppingBag,
  ExternalLink,
  Tag,
  Coins,
  PlusCircle,
  Hash,
  AtSign,
  CalendarDays,
  CheckCircle2,
  Mic,
  Flag,
  Ban,
  Download,
  RotateCcw,
  Trophy,
  Globe,
  Users,
  Lock,
  RefreshCw,
  MoreHorizontal,
  Search,
  ArrowUpRight,
  Layers,
  ChevronDown,
  ChevronUp,
  EyeOff,
  Volume2,
  VolumeX,
  UserPlus,
  UserCheck,
  ChevronLeft,
  ChevronRight,
  Pin
} from 'lucide-react';
import {
  getEffectivePinnedPostIds,
  pinPostForOwner,
  removeDeletedPostFromPinned,
  unpinPostForOwner
} from '../services/pinnedPostsService';
import {
  canShowPostViewCount,
  formatViewCount,
  getPostViewCount,
  recordQualifiedPostView
} from '../services/viewCountService';
import { sendWelinkChatMessage } from '../services/geminiService';
import { getCachedWelinkResponse, setCachedWelinkResponse } from '../services/welinkCache';
import { triggerCelebration } from './CelebrationBanner';
import { CreatorTipModal } from './CreatorTipModal';
import { PostBoostModal } from './PostBoostModal';
import { RightSidebar } from './RightSidebar';
import {
  PostSkeleton,
  AnnouncementSkeleton,
  CommentSkeleton
} from './PostSkeleton';
import { LegalFooter } from './LegalModals';
import { sendNotification } from '../services/notificationService';
import {
  preloadUpcomingFeedPosts,
  getPreloadedMediaInfo,
  PreloadedMediaInfo
} from '../services/preloadService';
import { sanitizeUserText, SUPPORT_BOT_ID } from '../utils/security';
import { VideoUploadProgressChip, VideoUploadingFeedPostList } from './VideoUploadProgressChip';
import { UnifiedPostCard } from './UnifiedPostCard';
import { cleanCaption } from '../utils/cleanCaption';
import { downloadPost, sharePost } from '../utils/share.js';

const PEOPLE_CARD_BG_COLORS = [
  '#1D4ED8',
  '#0F766E',
  '#C2410C',
  '#6D28D9',
  '#BE123C',
  '#0369A1',
];

const TEXT_POST_BG_COLORS = [
  '#1E3A8A',
  '#9A3412',
  '#115E59',
  '#5B21B6',
  '#9F1239',
  '#075985',
];

function pickDeterministicColor(seed: string, palette: string[]): string {
  if (!seed) return palette[0];
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return palette[Math.abs(hash) % palette.length];
}

function getInitialsFromName(name?: string | null): string {
  const clean = (name || '').trim();
  if (!clean) return 'U';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

const FEED_SESSION_CACHE_TTL_MS = 2 * 60 * 1000;
const feedSessionCache: {
  uid: string | null;
  posts: Post[];
  postsFetchedAt: number;
  lastVisibleDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMorePosts: boolean;
  trendingCreatorPost: Post | null;
  trendingFetchedAt: number;
  latestAnnouncement: Announcement | null;
  pinnedAnnouncement: Announcement | null;
  announcementsFetchedAt: number;
  suggestedMembers: UserProfile[];
  suggestedFetchedAt: number;
} = {
  uid: null,
  posts: [],
  postsFetchedAt: 0,
  lastVisibleDoc: null,
  hasMorePosts: true,
  trendingCreatorPost: null,
  trendingFetchedAt: 0,
  latestAnnouncement: null,
  pinnedAnnouncement: null,
  announcementsFetchedAt: 0,
  suggestedMembers: [],
  suggestedFetchedAt: 0
};

let isModuleFeedPostListenerAttached = false;
if (typeof window !== 'undefined' && !isModuleFeedPostListenerAttached) {
  isModuleFeedPostListenerAttached = true;
  const syncFeedSessionOnPostEvent = (ev: Event) => {
    const raw = (ev as CustomEvent<Record<string, any>>)?.detail;
    if (!raw || !raw.id) return;
    const created = normalizePostDocument(String(raw.id), raw);
    if (created.isArchived) return;
    if (feedSessionCache.posts[0]?.id === created.id) return;
    const next = [created, ...feedSessionCache.posts.filter((p) => p.id !== created.id)];
    feedSessionCache.posts = next;
    feedSessionCache.postsFetchedAt = Date.now();
  };
  const resetModuleFeedSession = () => {
    feedSessionCache.posts = [];
    feedSessionCache.postsFetchedAt = 0;
    feedSessionCache.lastVisibleDoc = null;
    feedSessionCache.hasMorePosts = false;
    feedSessionCache.trendingCreatorPost = null;
    feedSessionCache.trendingFetchedAt = 0;
    clearFeedSnapshot();
  };
  window.addEventListener('wavelink:video-post-created', syncFeedSessionOnPostEvent);
  window.addEventListener('wavelink:post-created', syncFeedSessionOnPostEvent);
  window.addEventListener('wavelink:realtime-top-post', syncFeedSessionOnPostEvent);
  window.addEventListener(FEED_RESET_EVENT, resetModuleFeedSession);
}

interface FeedViewProps {
  onNavigateTab?: (tab: string) => void;
  initialFilterTag?: string | null;
  onClearFilterTag?: () => void;
  initialFocusPostId?: string | null;
  onClearFocusPostId?: () => void;
  onOpenWelink?: (mode?: 'chat' | 'image' | 'voice') => void;
  onStartChat?: (userId: string) => void;
  hasNewPosts?: boolean;
  onLoadNewPosts?: () => void;
  hasUnreadNotifications?: boolean;
  unreadNotificationCount?: number;
  joiningChallenge?: CreatorChallenge | null;
  onClearJoiningChallenge?: () => void;
  onJoinChallenge?: (challenge: CreatorChallenge) => void;
}

export const FeedView: React.FC<FeedViewProps> = ({
  onNavigateTab,
  initialFilterTag,
  onClearFilterTag,
  initialFocusPostId,
  onClearFocusPostId,
  onOpenWelink,
  onStartChat,
  hasNewPosts = false,
  onLoadNewPosts,
  hasUnreadNotifications = false,
  unreadNotificationCount = 0,
  joiningChallenge = null,
  onClearJoiningChallenge,
  onJoinChallenge
}) => {
  const {
    currentUser,
    userProfile,
    isAdmin,
    toggleSavePost,
    updateUserProfile,
    toggleBlockUser,
    reportContent,
    recordAdminAuditLog
  } = useAuth();

  const isProTier = true;
  const isProUser = true;
  const { t, language, setLanguage } = useLanguage();
  const { isChristmasTheme } = useTheme();
  const {
    countryCode,
    countryMeta,
    currency,
    panAfricanLang,
    setCountryCode
  } = useAfricanRegion(
    userProfile?.countryCode,
    userProfile?.preferredCurrency,
    userProfile?.panAfricanLanguage
  );
  const activeCountryCode = userProfile?.countryCode || countryCode;
  const activeCountryMeta = getAfricanCountryMeta(activeCountryCode);
  const activeCurrency = userProfile?.preferredCurrency || currency;
  const activePanLangMeta =
    PAN_AFRICAN_LANGUAGES.find((l) => l.code === (userProfile?.panAfricanLanguage || panAfricanLang)) ||
    PAN_AFRICAN_LANGUAGES[0];

  const [homeTab, setHomeTab] = useState<'feed' | 'today'>('feed');
  const [feedMode, setFeedMode] = useState<'all' | 'local' | 'following' | 'trending' | 'saved'>('all');
  const [feedSearchQuery, setFeedSearchQuery] = useState('');
  const [isSearchFocused, setIsSearchFocused] = useState(false);

  // Switch back to Feed automatically when entering a challenge or jumping to a hashtag/post
  useEffect(() => {
    if (joiningChallenge || initialFilterTag || initialFocusPostId) {
      setHomeTab('feed');
    }
  }, [joiningChallenge, initialFilterTag, initialFocusPostId]);
  const [trendingCreatorPost, setTrendingCreatorPost] = useState<Post | null>(null);
  const [isLoadingTrendingCreator, setIsLoadingTrendingCreator] = useState(true);
  const [activeGridActionPostId, setActiveGridActionPostId] = useState<string | null>(null);
  const [activeHoverGridPostId, setActiveHoverGridPostId] = useState<string | null>(null);
  const [hiddenPostIds, setHiddenPostIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(`wavelink_hidden_posts_${currentUser?.uid || 'guest'}`);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const longPressTimerRef = useRef<number | null>(null);
  const lastTapTimeRef = useRef<Record<string, number>>({});
  const lastScrollYRef = useRef<number>(0);

  const [highlightedPostId, setHighlightedPostId] = useState<string | null>(null);
  const [showCountryPickerBar, setShowCountryPickerBar] = useState(false);

  // Scroll to and highlight a deep-linked post when opened from a push notification
  useEffect(() => {
    if (!initialFocusPostId) return;
    let active = true;
    const focusPost = async () => {
      try {
        const el = document.querySelector(`[data-post-id="${CSS.escape(initialFocusPostId)}"]`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          setHighlightedPostId(initialFocusPostId);
          setTimeout(() => {
            if (active) setHighlightedPostId(null);
          }, 3500);
          onClearFocusPostId?.();
          return;
        }
        // Fetch the post directly if not yet in the loaded window
        const snap = await getDoc(doc(db, 'posts', initialFocusPostId));
        if (active && snap.exists()) {
          const loaded = normalizePostDocument(snap.id, snap.data() as Record<string, any>);
          setPosts((prev) => (prev.some((p) => p.id === loaded.id) ? prev : [loaded, ...prev]));
          setTimeout(() => {
            const target = document.querySelector(`[data-post-id="${CSS.escape(initialFocusPostId)}"]`);
            if (target) {
              target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
            setHighlightedPostId(initialFocusPostId);
            setTimeout(() => setHighlightedPostId(null), 3500);
            onClearFocusPostId?.();
          }, 180);
        } else {
          onClearFocusPostId?.();
        }
      } catch {
        onClearFocusPostId?.();
      }
    };
    const timer = setTimeout(focusPost, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [initialFocusPostId, onClearFocusPostId]);
  const [reportingPost, setReportingPost] = useState<Post | null>(null);
  const userInterests = userProfile?.interests || [];

  const [posts, setPosts] = useState<Post[]>([]);
  // Interactive discovery filter from hashtags, mentions, or search
  const [internalFilterTag, setInternalFilterTag] = useState<string | null>(null);

  useEffect(() => {
    setInternalFilterTag(initialFilterTag || null);
  }, [initialFilterTag]);

  useEffect(() => {
    const handleHashtagEvent = (e: Event) => {
      const tag = (e as CustomEvent<string>).detail;
      if (tag) {
        setInternalFilterTag(tag);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    };
    const handleMentionEvent = (e: Event) => {
      const mention = (e as CustomEvent<string>).detail;
      if (mention) {
        const query = mention.startsWith('@') ? mention : `@${mention}`;
        setInternalFilterTag(query);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    };
    window.addEventListener('wavelink:hashtag', handleHashtagEvent);
    window.addEventListener('wavelink:mention', handleMentionEvent);
    return () => {
      window.removeEventListener('wavelink:hashtag', handleHashtagEvent);
      window.removeEventListener('wavelink:mention', handleMentionEvent);
    };
  }, []);
  const [latestAnnouncement, setLatestAnnouncement] = useState<Announcement | null>(null);
  const [pinnedAnnouncement, setPinnedAnnouncement] = useState<Announcement | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingAnnouncements, setIsLoadingAnnouncements] = useState(true);
  const [isLoadingSuggested, setIsLoadingSuggested] = useState(true);
  const [loadingCommentsMap, setLoadingCommentsMap] = useState<Record<string, boolean>>({});

  // Post editing state
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editPostContent, setEditPostContent] = useState('');
  const [isSavingPostEdit, setIsSavingPostEdit] = useState(false);
  const [postNotice, setPostNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Monetization modals, Post Detail reader & Multi-Spark post sharing
  const [tippingPost, setTippingPost] = useState<Post | null>(null);
  const [boostingPost, setBoostingPost] = useState<Post | null>(null);
  const [postsForSpark, setPostsForSpark] = useState<Post[] | null>(null);
  const [focusedPost, setFocusedPost] = useState<Post | null>(null);
  const [lightboxState, setLightboxState] = useState<LightboxState | null>(null);
  const [detailReadProgress, setDetailReadProgress] = useState<number>(0);

  // Feed Reading Progress state (0–100% and count of waves consumed)
  const [feedReadProgress, setFeedReadProgress] = useState<number>(0);
  const [consumedPostsCount, setConsumedPostsCount] = useState<number>(0);
  const [preloadedDimensions, setPreloadedDimensions] = useState<Record<string, PreloadedMediaInfo>>({});
  const [visibleFeedPostIds, setVisibleFeedPostIds] = useState<string[]>([]);

  // Comments & Share Sheet state
  const [expandedComments, setExpandedComments] = useState<Record<string, boolean>>({});
  const [commentsMap, setCommentsMap] = useState<Record<string, PostComment[]>>({});
  const [commentInput, setCommentInput] = useState<Record<string, string>>({});
  const [activeCommentsPost, setActiveCommentsPost] = useState<Post | null>(null);
  const [activeSharePost, setActiveSharePost] = useState<Post | null>(null);
  const [openPostMenuId, setOpenPostMenuId] = useState<string | null>(null);
  const [activeAiInfoPost, setActiveAiInfoPost] = useState<Post | null>(null);
  const [aiInfoSummaryMap, setAiInfoSummaryMap] = useState<
    Record<string, { loading: boolean; text: string; tags: string[] }>
  >({});
  const [carouselIndices, setCarouselIndices] = useState<Record<string, number>>({});
  const [expandedFeedCaptions, setExpandedFeedCaptions] = useState<Record<string, boolean>>({});
  const [feedMediaNaturalSizes, setFeedMediaNaturalSizes] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const {
    bursts: doubleTapBursts,
    triggerBurst: triggerDoubleTapBurst,
    registerTapAndCheckDouble: checkDoubleTap
  } = useDoubleTapBurst();
  const handleDoubleTapLikePost = (post: Post, isCurrentlyHearted?: boolean) => {
    const livePost = postsRef.current.find((p) => p.id === post.id) || post;
    const alreadyLiked = isCurrentlyHearted ?? getReactionData(livePost).active.heart;
    const liveAlreadyLiked = getReactionData(livePost).active.heart;
    if (!alreadyLiked && !liveAlreadyLiked) {
      void handleToggleReaction(livePost, 'heart');
    }
  };
  const handlePostCardClick = (
    e: React.MouseEvent<HTMLElement>,
    post: Post,
    isCurrentlyHearted: boolean
  ) => {
    if (isInteractiveTapTarget(e.target)) return;
    if (checkDoubleTap(post.id, e.clientX, e.clientY)) {
      triggerDoubleTapBurst(e.clientX, e.clientY, e.currentTarget, post.id);
      handleDoubleTapLikePost(post, isCurrentlyHearted);
    }
  };
  const [speakingPostId, setSpeakingPostId] = useState<string | null>(null);
  const [pendingLikeIds, setPendingLikeIds] = useState<Record<string, boolean>>({});
  const [pendingSaveIds, setPendingSaveIds] = useState<Record<string, boolean>>({});
  const [pendingFollowIds, setPendingFollowIds] = useState<Record<string, boolean>>({});
  const [submittingCommentMap, setSubmittingCommentMap] = useState<Record<string, boolean>>({});
  const [confirmedInlineCommentIds, setConfirmedInlineCommentIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toastNotice, setToastNotice] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [feedLoadError, setFeedLoadError] = useState<{ message: string; isQuota: boolean } | null>(null);
  const toastTimeoutRef = useRef<any>(null);

  // Predictable Back Button & Scroll Memory for Feed overlays, sheets, and lightboxes
  useBackCloseLayer('feed_focused_post', Boolean(focusedPost), () => setFocusedPost(null));
  useBackCloseLayer('feed_comments_sheet', Boolean(activeCommentsPost), () => setActiveCommentsPost(null));
  useBackCloseLayer('feed_share_sheet', Boolean(activeSharePost), () => setActiveSharePost(null));
  useBackCloseLayer('feed_ai_info', Boolean(activeAiInfoPost), () => setActiveAiInfoPost(null));
  useBackCloseLayer('feed_report_modal', Boolean(reportingPost), () => setReportingPost(null));
  useBackCloseLayer('feed_tip_modal', Boolean(tippingPost), () => setTippingPost(null));
  useBackCloseLayer('feed_boost_modal', Boolean(boostingPost), () => setBoostingPost(null));
  useBackCloseLayer('feed_spark_modal', Boolean(postsForSpark), () => setPostsForSpark(null));
  useBackCloseLayer('feed_lightbox', Boolean(lightboxState), () => setLightboxState(null));

  const prevFocusedPostRef = useRef<Post | null>(null);
  useEffect(() => {
    if (focusedPost && !prevFocusedPostRef.current) {
      saveScrollPosition('feed_before_modal');
    } else if (!focusedPost && prevFocusedPostRef.current) {
      restoreScrollPosition('feed_before_modal');
    }
    prevFocusedPostRef.current = focusedPost;
  }, [focusedPost]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {}
      }
    };
  }, []);

  const handleToggleListenPost = (post: Post) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      showToast('Voice playback is not supported in this browser.', 'error');
      return;
    }
    try {
      if (speakingPostId === post.id) {
        window.speechSynthesis.cancel();
        setSpeakingPostId(null);
        return;
      }
      window.speechSynthesis.cancel();
      const cleaned = cleanCaption(post.content || post.text || '');
      const spokenText = cleaned
        ? `${post.authorName || 'Creator'} says: ${cleaned}`
        : `Post shared by ${post.authorName || 'Creator'} on WaveLink.`;
      const utterance = new SpeechSynthesisUtterance(spokenText);
      utterance.lang = language === 'sw' ? 'sw-TZ' : 'en-US';
      utterance.onend = () => setSpeakingPostId((prev) => (prev === post.id ? null : prev));
      utterance.onerror = () => setSpeakingPostId((prev) => (prev === post.id ? null : prev));
      setSpeakingPostId(post.id);
      window.speechSynthesis.speak(utterance);
    } catch {
      setSpeakingPostId(null);
    }
  };

  useBottomSheetLock(Boolean(focusedPost || activeAiInfoPost), 'feed-detail-sheet');

  // Open AI Info glass sheet & load WELINK AI summary ONLY on tap (zero Firestore reads)
  const handleOpenAiInfo = async (post: Post) => {
    setActiveAiInfoPost(post);
    if (aiInfoSummaryMap[post.id]?.text || aiInfoSummaryMap[post.id]?.loading) {
      return;
    }

    const rawCaption = cleanCaption(post.content);
    const extractedTags = Array.from(
      new Set(rawCaption.match(/#[a-zA-Z0-9_]+/g) || ['#WaveLink', '#EastAfrica'])
    ).slice(0, 5);

    const cacheKey = `ai_post_summary_${post.id}_${language}`;
    const cached = await getCachedWelinkResponse(cacheKey);
    if (cached?.reply) {
      setAiInfoSummaryMap((prev) => ({
        ...prev,
        [post.id]: { loading: false, text: cached.reply, tags: extractedTags },
      }));
      return;
    }

    setAiInfoSummaryMap((prev) => ({
      ...prev,
      [post.id]: { loading: true, text: '', tags: extractedTags },
    }));

    const mediaKind =
      post.videoUrl || post.hasVideoChunks || post.mediaType === 'video'
        ? 'video wave'
        : post.imageUrl || post.imageUrls?.length
        ? 'photo wave'
        : 'community wave';
    const prompt =
      language === 'sw'
        ? `Fupisha kwa sentensi 2 fupi na za kirafiki kuhusu ${mediaKind} hii iliyochapishwa na ${post.authorName}${post.locationTag ? ` (${post.locationTag})` : ''}: "${rawCaption || 'Chapisho la video/picha kwenye Kelyx'}".`
        : `Give a warm, concise 2-sentence summary and cultural context for this ${mediaKind} by ${post.authorName}${post.locationTag ? ` (${post.locationTag})` : ''}: "${rawCaption || 'Visual wave shared on Kelyx'}".`;

    try {
      const res = await sendWelinkChatMessage({
        messages: [{ role: 'user', text: prompt }],
      });
      const cleanText =
        res?.reply?.trim() ||
        (language === 'sw'
          ? `${post.authorName} ameshiriki ${mediaKind} kwenye Kelyx${rawCaption ? `: "${rawCaption.slice(0, 140)}"` : '.'}`
          : `${post.authorName} shared a ${mediaKind} on Kelyx${rawCaption ? `: "${rawCaption.slice(0, 140)}"` : '.'}`);
      await setCachedWelinkResponse({
        key: cacheKey,
        userScope: currentUser?.uid || userProfile?.id || 'guest',
        prompt,
        reply: cleanText,
        model: res?.model || 'gemini-3.8-flash',
      });
      setAiInfoSummaryMap((prev) => ({
        ...prev,
        [post.id]: { loading: false, text: cleanText, tags: extractedTags },
      }));
    } catch {
      const fallbackText =
        language === 'sw'
          ? `${post.authorName} ameshiriki ${mediaKind} kwenye Kelyx${rawCaption ? `: "${rawCaption.slice(0, 140)}"` : '.'}`
          : `${post.authorName} shared a ${mediaKind} on Kelyx${rawCaption ? `: "${rawCaption.slice(0, 140)}"` : '.'}`;
      setAiInfoSummaryMap((prev) => ({
        ...prev,
        [post.id]: { loading: false, text: fallbackText, tags: extractedTags },
      }));
    }
  };

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToastNotice({ message, type });
    toastTimeoutRef.current = setTimeout(() => {
      setToastNotice(null);
    }, 2800);
  };

  const handleDownloadPost = async (post: Post) => {
    try {
      const res = await downloadPost(post);
      showToast(res?.message || 'Downloaded!', 'success');
    } catch (err: any) {
      showToast(err?.message || "Couldn't download", 'error');
    }
  };

  const handleSharePost = (post: Post) => {
    setActiveSharePost(post);
  };

  const handleCommentCountChange = (postId: string, newCount: number) => {
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, commentsCount: newCount } : p))
    );
    setActiveCommentsPost((prev) =>
      prev && prev.id === postId ? { ...prev, commentsCount: newCount } : prev
    );
    setFocusedPost((prev) =>
      prev && prev.id === postId ? { ...prev, commentsCount: newCount } : prev
    );
  };

  const handleShareCountChange = (postId: string, newCount: number) => {
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, sharesCount: newCount } : p))
    );
    setActiveSharePost((prev) =>
      prev && prev.id === postId ? { ...prev, sharesCount: newCount } : prev
    );
    setFocusedPost((prev) =>
      prev && prev.id === postId ? { ...prev, sharesCount: newCount } : prev
    );
  };

  // Reaction animation & optimistic state
  const [animatingReactions, setAnimatingReactions] = useState<Record<string, boolean>>({});
  const [floatingBursts, setFloatingBursts] = useState<Record<string, number>>({});

  const [suggestedMembers, setSuggestedMembers] = useState<UserProfile[]>([]);
  const [failedSuggestedPhotoIds, setFailedSuggestedPhotoIds] = useState<Record<string, boolean>>({});
  const [followedIds, setFollowedIds] = useState<string[]>(userProfile?.followingIds || []);

  // Feed Pagination & Refresh State (12 posts at a time + startAfter)
  const [lastVisibleDoc, setLastVisibleDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMorePosts, setHasMorePosts] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const loadMoreTriggerRef = useRef<HTMLDivElement | null>(null);
  const deletedPostIdsRef = useRef<Set<string>>(getDeletedPostIds());
  const [pendingDeletePost, setPendingDeletePost] = useState<Post | null>(null);
  const [isDeletingPost, setIsDeletingPost] = useState<boolean>(false);
  const hasPaginatedRef = useRef<boolean>(false);
  const postsRef = useRef<Post[]>([]);
  postsRef.current = posts;

  useEffect(() => {
    if (userProfile?.followingIds) {
      setFollowedIds(userProfile.followingIds);
    }
  }, [userProfile?.followingIds]);

  // Suggested community members: load once per session cache window (limit 8)
  useEffect(() => {
    if (!currentUser?.uid) {
      setIsLoadingSuggested(false);
      return;
    }
    if (
      feedSessionCache.uid === currentUser.uid &&
      feedSessionCache.suggestedMembers.length > 0 &&
      Date.now() - feedSessionCache.suggestedFetchedAt < 5 * 60 * 1000
    ) {
      setSuggestedMembers(feedSessionCache.suggestedMembers);
      setIsLoadingSuggested(false);
      return;
    }
    let isMounted = true;
    const fetchSuggested = async () => {
      setIsLoadingSuggested(true);
      try {
        const q = query(collection(db, 'users'), limit(8));
        const snap = await getDocs(q);
        if (!isMounted) return;
        const candidates: UserProfile[] = [];
        snap.forEach((d) => {
          const u = { ...(d.data() as UserProfile), id: d.id };
          if (u.id !== currentUser.uid) {
            candidates.push(u);
          }
        });
        batchCacheUserProfiles(candidates);
        const ranked = [...candidates]
          .sort((a, b) => {
            const scoreB = scoreCreatorByInterests(b, userProfile?.interests || []);
            const scoreA = scoreCreatorByInterests(a, userProfile?.interests || []);
            return scoreB - scoreA;
          })
          .slice(0, 8);
        feedSessionCache.uid = currentUser.uid;
        feedSessionCache.suggestedMembers = ranked;
        feedSessionCache.suggestedFetchedAt = Date.now();
        setSuggestedMembers(ranked);
      } catch (err) {
        if (isFirestoreQuotaError(err)) notifyQuotaExceeded(err);
      } finally {
        if (isMounted) setIsLoadingSuggested(false);
      }
    };
    fetchSuggested();
    return () => {
      isMounted = false;
    };
  }, [currentUser?.uid, userProfile?.interests]);

  const handleFollowMember = async (targetUser: UserProfile | { id: string; displayName?: string }) => {
    if (!currentUser || !targetUser?.id || targetUser.id === currentUser.uid) return;
    if (pendingFollowIds[targetUser.id]) return;
    setPendingFollowIds((prev) => ({ ...prev, [targetUser.id]: true }));

    const previousFollowedIds = [...followedIds];
    const isAlreadyFollowing = previousFollowedIds.includes(targetUser.id);
    const nextFollowing = isAlreadyFollowing
      ? previousFollowedIds.filter((id) => id !== targetUser.id)
      : [...previousFollowedIds, targetUser.id];

    // 0ms optimistic UI update
    setFollowedIds(nextFollowing);

    if (!isAlreadyFollowing) {
      const cachedTarget = getCachedUserProfile(targetUser.id) || (targetUser as UserProfile);
      if (cachedTarget) {
        try {
          const { getTeenRestrictionState, submitTeenFollowRequest } = await import(
            '../services/parentalService'
          );
          const targetTeen = getTeenRestrictionState(cachedTarget);
          if (targetTeen.isTeen && targetTeen.requireFollowerApproval) {
            setFollowedIds(previousFollowedIds);
            await submitTeenFollowRequest(targetUser.id);
            showToast('Follow request sent!', 'success');
            setPendingFollowIds((prev) => ({ ...prev, [targetUser.id]: false }));
            return;
          }
        } catch {
          // continue standard follow
        }
      }
    }
    try {
      await updateUserProfile({ followingIds: nextFollowing });
      const followDocId = `${currentUser.uid}_${targetUser.id}`;
      const legacyFollowDocId = `follow_${currentUser.uid}_${targetUser.id}`;
      if (!isAlreadyFollowing) {
        triggerCelebration('follow');
        await setDoc(
          doc(db, 'follows', followDocId),
          {
            id: followDocId,
            followerId: currentUser.uid,
            followerName: userProfile?.displayName || currentUser.displayName || 'Waver',
            followingId: targetUser.id,
            targetUserId: targetUser.id,
            targetUserName: targetUser.displayName || undefined,
            createdAt: new Date().toISOString()
          },
          { merge: true }
        );
      } else {
        await Promise.all([
          deleteDoc(doc(db, 'follows', followDocId)).catch(() => {}),
          deleteDoc(doc(db, 'follows', legacyFollowDocId)).catch(() => {})
        ]);
      }
    } catch (err) {
      setFollowedIds(previousFollowedIds);
      emitAppToast("Couldn't save action. Try again.", 'error');
      showToast("Couldn't save action. Try again.", 'error');
      console.warn('Follow update notice:', err);
    } finally {
      setPendingFollowIds((prev) => ({ ...prev, [targetUser.id]: false }));
    }
  };

  // Trending Creator Loader: single limited query (limit(1)) ordered by likesCount desc with session cache
  const loadTrendingCreatorPost = async (forceRefresh = false) => {
    if (
      !forceRefresh &&
      feedSessionCache.uid === (currentUser?.uid || null) &&
      feedSessionCache.trendingCreatorPost &&
      Date.now() - feedSessionCache.trendingFetchedAt < FEED_SESSION_CACHE_TTL_MS
    ) {
      setTrendingCreatorPost(feedSessionCache.trendingCreatorPost);
      setIsLoadingTrendingCreator(false);
      return;
    }
    setIsLoadingTrendingCreator(true);
    try {
      const trendingQuery = query(collection(db, 'posts'), orderBy('likesCount', 'desc'), limit(1));
      const snap = await getDocs(trendingQuery);
      if (!snap.empty) {
        const d = snap.docs[0];
        const postObj = normalizePostDocument(d.id, d.data() as Record<string, any>);
        if (postObj.isArchived) {
          feedSessionCache.trendingCreatorPost = null;
          setTrendingCreatorPost(null);
        } else {
          feedSessionCache.uid = currentUser?.uid || null;
          feedSessionCache.trendingCreatorPost = postObj;
          feedSessionCache.trendingFetchedAt = Date.now();
          setTrendingCreatorPost(postObj);
        }
      }
    } catch (error) {
      if (isFirestoreQuotaError(error)) notifyQuotaExceeded(error);
    } finally {
      setIsLoadingTrendingCreator(false);
    }
  };

  const handleHidePost = (postId: string) => {
    const nextHidden = Array.from(new Set([...hiddenPostIds, postId]));
    setHiddenPostIds(nextHidden);
    try {
      localStorage.setItem(
        `wavelink_hidden_posts_${currentUser?.uid || 'guest'}`,
        JSON.stringify(nextHidden)
      );
    } catch {
      // ignore storage errors
    }
    setActiveGridActionPostId(null);
    showToast(language === 'sw' ? 'Chapisho limefichwa' : 'Post hidden from your feed', 'success');
  };

  // Single Unified Feed Loader: 12 posts at a time using getDocs + in-memory session cache on tab switch
  const loadInitialPosts = async (showRefreshSpinner = false) => {
    const uid = currentUser?.uid || null;
    if (
      !showRefreshSpinner &&
      feedSessionCache.uid === uid &&
      feedSessionCache.posts.length > 0 &&
      Date.now() - feedSessionCache.postsFetchedAt < FEED_SESSION_CACHE_TTL_MS
    ) {
      const syncedCached = mergeRecentlyCreatedPosts(feedSessionCache.posts).filter(
        (p) => !deletedPostIdsRef.current.has(p.id)
      );
      feedSessionCache.posts = syncedCached;
      hasPaginatedRef.current = syncedCached.length > 12;
      setFeedLoadError(null);
      setPosts(syncedCached);
      setLastVisibleDoc(feedSessionCache.lastVisibleDoc);
      setHasMorePosts(feedSessionCache.hasMorePosts);
      setIsLoading(false);
      setIsRefreshing(false);
      return;
    }

    setFeedLoadError(null);
    if (showRefreshSpinner) setIsRefreshing(true);
    else setIsLoading(true);
    try {
      const postsQuery = query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(12));
      const snapshot = await getDocs(postsQuery);
      const docs: Post[] = [];
      snapshot.forEach((docSnap) => {
        if (!deletedPostIdsRef.current.has(docSnap.id)) {
          const normalized = normalizePostDocument(docSnap.id, docSnap.data() as Record<string, any>);
          if (!normalized.isArchived) {
            docs.push(normalized);
          }
        }
      });
      const syncedDocs = mergeRecentlyCreatedPosts(docs).filter(
        (p) => !deletedPostIdsRef.current.has(p.id) && p.isArchived !== true
      );
      const lastDoc = snapshot.docs[snapshot.docs.length - 1] || null;
      const hasMore = snapshot.docs.length === 12;
      hasPaginatedRef.current = false;
      feedSessionCache.uid = uid;
      feedSessionCache.posts = syncedDocs;
      feedSessionCache.postsFetchedAt = Date.now();
      feedSessionCache.lastVisibleDoc = lastDoc;
      feedSessionCache.hasMorePosts = hasMore;

      setPosts(syncedDocs);
      setLastVisibleDoc(lastDoc);
      setHasMorePosts(hasMore);
    } catch (error: any) {
      console.warn('Feed posts fetch notice:', error);
      const quota = isFirestoreQuotaError(error);
      if (quota) {
        notifyQuotaExceeded(error);
      }
      setFeedLoadError({
        isQuota: quota,
        message: quota
          ? 'Kelyx hit its temporary database limit. Wait a moment and tap Retry.'
          : typeof navigator !== 'undefined' && !navigator.onLine
          ? 'You are offline right now. Reconnect and tap Retry.'
          : error?.message || 'Could not load posts right now.',
      });
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  // Load more posts: fetches next 12 posts using startAfter(lastVisibleDoc) into the same unified grid
  const loadMorePosts = async () => {
    if (isLoadingMore || !hasMorePosts || !lastVisibleDoc) return;
    setIsLoadingMore(true);
    try {
      const nextQuery = query(
        collection(db, 'posts'),
        orderBy('createdAt', 'desc'),
        startAfter(lastVisibleDoc),
        limit(12)
      );
      const snapshot = await getDocs(nextQuery);
      if (!snapshot.empty) {
        const newDocs: Post[] = [];
        snapshot.forEach((docSnap) => {
          if (!deletedPostIdsRef.current.has(docSnap.id)) {
            const normalized = normalizePostDocument(docSnap.id, docSnap.data() as Record<string, any>);
            if (!normalized.isArchived) {
              newDocs.push(normalized);
            }
          }
        });
        const nextLastDoc = snapshot.docs[snapshot.docs.length - 1] || null;
        const nextHasMore = snapshot.docs.length === 12;
        hasPaginatedRef.current = true;

        const basePrev =
          postsRef.current.length > 0
            ? postsRef.current
            : feedSessionCache.uid === (currentUser?.uid || null)
            ? feedSessionCache.posts
            : [];
        const existingIds = new Set(basePrev.map((p) => p.id));
        const uniqueNew = newDocs.filter((p) => !existingIds.has(p.id));
        const merged = [...basePrev, ...uniqueNew];

        feedSessionCache.posts = merged;
        feedSessionCache.lastVisibleDoc = nextLastDoc;
        feedSessionCache.hasMorePosts = nextHasMore;

        setPosts(merged);
        setLastVisibleDoc(nextLastDoc);
        setHasMorePosts(nextHasMore);
      } else {
        feedSessionCache.hasMorePosts = false;
        setHasMorePosts(false);
      }
    } catch (error) {
      console.warn('Load more posts notice:', error);
      if (isFirestoreQuotaError(error)) {
        notifyQuotaExceeded(error);
      }
    } finally {
      setIsLoadingMore(false);
    }
  };

  // Initial load on mount + instant offline snapshot hydration + bounded real-time feed listener + deep-link support
  useEffect(() => {
    const uid = currentUser?.uid || null;
    if (feedSessionCache.uid !== uid) {
      feedSessionCache.uid = uid;
      feedSessionCache.posts = [];
      feedSessionCache.postsFetchedAt = 0;
      feedSessionCache.lastVisibleDoc = null;
      feedSessionCache.hasMorePosts = true;
      feedSessionCache.trendingCreatorPost = null;
      feedSessionCache.trendingFetchedAt = 0;
      feedSessionCache.announcementsFetchedAt = 0;
      feedSessionCache.suggestedMembers = [];
      feedSessionCache.suggestedFetchedAt = 0;
      hasPaginatedRef.current = false;
    }

    if (
      feedSessionCache.posts.length > 0 &&
      Date.now() - feedSessionCache.postsFetchedAt < FEED_SESSION_CACHE_TTL_MS
    ) {
      const syncedCached = mergeRecentlyCreatedPosts(feedSessionCache.posts).filter(
        (p) => !deletedPostIdsRef.current.has(p.id) && !isPostDeleted(p.id) && p.isArchived !== true
      );
      feedSessionCache.posts = syncedCached;
      hasPaginatedRef.current = syncedCached.length > 12;
      setPosts(syncedCached);
      setLastVisibleDoc(feedSessionCache.lastVisibleDoc);
      setHasMorePosts(feedSessionCache.hasMorePosts);
      setIsLoading(false);
    } else {
      setIsLoading(true);
    }

    // Bounded real-time listener on the newest 12 posts so newly created posts reconcile cleanly without manual refresh
    const liveFeedQuery = query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(12));
    const unsubscribeLiveFeed = onSnapshot(
      liveFeedQuery,
      (snapshot) => {
        const liveTopDocs: Post[] = [];
        snapshot.forEach((docSnap) => {
          if (!deletedPostIdsRef.current.has(docSnap.id)) {
            const normalized = normalizePostDocument(docSnap.id, docSnap.data() as Record<string, any>);
            if (!normalized.isArchived) {
              liveTopDocs.push(normalized);
            }
          }
        });
        const liveLastDoc = snapshot.docs[snapshot.docs.length - 1] || null;
        const liveHasMore = snapshot.docs.length === 12;

        const basePrev =
          postsRef.current.length > 0
            ? postsRef.current
            : feedSessionCache.uid === uid
            ? feedSessionCache.posts
            : [];
        const liveIds = new Set(liveTopDocs.map((p) => p.id));
        const liveTimestampList = liveTopDocs
          .map((p) => new Date(p.createdAt || 0).getTime())
          .filter((ms) => Number.isFinite(ms) && ms > 0);
        const oldestLiveMs =
          liveTimestampList.length > 0 ? Math.min(...liveTimestampList) : 0;

        // Preserve displaced bottom-of-window posts (<= oldestLiveMs) and paginated posts without losing or duplicating
        const olderPaginated = basePrev.filter((p) => {
          if (
            liveIds.has(p.id) ||
            deletedPostIdsRef.current.has(p.id) ||
            isRecentlyCreatedPost(p.id)
          ) {
            return false;
          }
          const ms = new Date(p.createdAt || 0).getTime();
          if (snapshot.docs.length >= 12) {
            return !Number.isFinite(ms) || oldestLiveMs === 0 || ms <= oldestLiveMs;
          }
          return oldestLiveMs > 0 && Number.isFinite(ms) && ms < oldestLiveMs;
        });

        const merged = mergeRecentlyCreatedPosts([...liveTopDocs, ...olderPaginated]).filter(
          (p) => !deletedPostIdsRef.current.has(p.id) && p.isArchived !== true
        );

        const shouldAdvanceCursor = !hasPaginatedRef.current && olderPaginated.length === 0;
        const nextLastDoc = shouldAdvanceCursor
          ? liveLastDoc
          : feedSessionCache.lastVisibleDoc || liveLastDoc;
        const nextHasMore = shouldAdvanceCursor
          ? liveHasMore
          : feedSessionCache.lastVisibleDoc
          ? feedSessionCache.hasMorePosts
          : liveHasMore;

        feedSessionCache.uid = uid;
        feedSessionCache.posts = merged;
        feedSessionCache.postsFetchedAt = Date.now();
        feedSessionCache.lastVisibleDoc = nextLastDoc;
        feedSessionCache.hasMorePosts = nextHasMore;

        setPosts(merged);
        setLastVisibleDoc(nextLastDoc);
        setHasMorePosts(nextHasMore);
        setFeedLoadError(null);
        setIsLoading(false);
        setIsRefreshing(false);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'posts');
        } catch {
          // Handled via quota/offline error state below
        }
        const quota = isFirestoreQuotaError(error);
        if (quota) {
          notifyQuotaExceeded(error);
        }
        setFeedLoadError({
          isQuota: quota,
          message: quota
            ? 'Kelyx hit its temporary database limit. Wait a moment and tap Retry.'
            : typeof navigator !== 'undefined' && !navigator.onLine
            ? 'You are offline right now. Reconnect and tap Retry.'
            : (error as Error)?.message || 'Could not load posts right now.',
        });
        setIsLoading(false);
      }
    );

    loadTrendingCreatorPost();

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const sharedPostId = params.get('post');
      if (sharedPostId) {
        getDoc(doc(db, 'posts', sharedPostId))
          .then((snap) => {
            if (snap.exists()) {
              const sharedPost = normalizePostDocument(snap.id, snap.data() as Record<string, any>);
              setPosts((prev) => {
                const next = [sharedPost, ...prev.filter((p) => p.id !== sharedPost.id)];
                feedSessionCache.posts = next;
                return next;
              });
              setFocusedPost(sharedPost);
            }
          })
          .catch(() => {});
      }
    }

    const handleInstantPostCreated = (ev: Event) => {
      const raw = (ev as CustomEvent<Record<string, any>>)?.detail;
      if (raw && raw.id && !deletedPostIdsRef.current.has(String(raw.id))) {
        const created = normalizePostDocument(String(raw.id), raw);
        if (created.isArchived) return;
        const basePrev =
          postsRef.current.length > 0
            ? postsRef.current
            : feedSessionCache.uid === uid
            ? feedSessionCache.posts
            : [];
        const next = [created, ...basePrev.filter((p) => p.id !== created.id)];
        feedSessionCache.posts = next;
        feedSessionCache.postsFetchedAt = Date.now();
        setPosts(next);
        setFeedLoadError(null);
        setIsLoading(false);
        if (
          (ev.type === 'wavelink:post-created' || ev.type === 'wavelink:video-post-created') &&
          created.authorId === currentUser?.uid
        ) {
          setFeedMode((prevMode) => (prevMode === 'saved' ? 'all' : prevMode));
        }
      }
    };
    const handleFeedReset = (ev: Event) => {
      const detail = (ev as CustomEvent<{ reason?: FeedResetReason }>)?.detail;
      feedSessionCache.posts = [];
      feedSessionCache.postsFetchedAt = 0;
      feedSessionCache.lastVisibleDoc = null;
      feedSessionCache.hasMorePosts = false;
      feedSessionCache.trendingCreatorPost = null;
      feedSessionCache.trendingFetchedAt = 0;
      hasPaginatedRef.current = false;
      setPosts([]);
      setTrendingCreatorPost(null);
      setFocusedPost(null);
      setLastVisibleDoc(null);
      setHasMorePosts(false);
      setFeedLoadError(null);
      setIsLoading(false);
      setIsRefreshing(false);
      if (detail?.reason === 'restore') {
        void loadInitialPosts(true);
        void loadTrendingCreatorPost(true);
      }
    };
    const handlePostDeleted = (ev: Event) => {
      const postId = String((ev as CustomEvent<{ postId?: string }>)?.detail?.postId || '');
      if (!postId) return;
      deletedPostIdsRef.current.add(postId);
      const remaining = postsRef.current.filter((p) => p.id !== postId);
      feedSessionCache.posts = remaining;
      setPosts(remaining);
      setFocusedPost((prev) => (prev?.id === postId ? null : prev));
      setTrendingCreatorPost((prev) => (prev?.id === postId ? null : prev));
      setActiveGridActionPostId((prev) => (prev === postId ? null : prev));
      setActiveCommentsPost((prev) => (prev?.id === postId ? null : prev));
    };
    window.addEventListener('wavelink:video-post-created', handleInstantPostCreated);
    window.addEventListener('wavelink:post-created', handleInstantPostCreated);
    window.addEventListener('wavelink:realtime-top-post', handleInstantPostCreated);
    window.addEventListener(FEED_RESET_EVENT, handleFeedReset);
    window.addEventListener(POST_DELETED_EVENT, handlePostDeleted);

    return () => {
      unsubscribeLiveFeed();
      window.removeEventListener('wavelink:video-post-created', handleInstantPostCreated);
      window.removeEventListener('wavelink:post-created', handleInstantPostCreated);
      window.removeEventListener('wavelink:realtime-top-post', handleInstantPostCreated);
      window.removeEventListener(FEED_RESET_EVENT, handleFeedReset);
      window.removeEventListener(POST_DELETED_EVENT, handlePostDeleted);
    };
  }, [currentUser?.uid]);

  // Infinite scroll observer: trigger loadMorePosts when user scrolls near the end
  useEffect(() => {
    const trigger = loadMoreTriggerRef.current;
    if (!trigger) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMorePosts && !isLoadingMore && !isLoading) {
          loadMorePosts();
        }
      },
      { rootMargin: '300px' }
    );

    observer.observe(trigger);
    return () => observer.disconnect();
  }, [hasMorePosts, isLoadingMore, isLoading, lastVisibleDoc]);

  // Subscribe to RTDB presence ONLY for the 1–3 feed posts currently visible on screen
  useEffect(() => {
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
      setVisibleFeedPostIds(posts.slice(0, 3).map((p) => p.id));
      return;
    }

    const ratioByPostId = new Map<string, number>();
    let rafId: number | null = null;

    const flushVisibleTopThree = () => {
      rafId = null;
      const topIds = Array.from(ratioByPostId.entries())
        .filter(([, ratio]) => ratio > 0.05)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([id]) => id);

      setVisibleFeedPostIds((prev) => {
        if (prev.length === topIds.length && prev.every((id, idx) => id === topIds[idx])) {
          return prev;
        }
        return topIds;
      });
    };

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const postId = (entry.target as HTMLElement).getAttribute('data-post-id');
          if (!postId) return;
          if (entry.isIntersecting) {
            ratioByPostId.set(postId, entry.intersectionRatio || 0.1);
          } else {
            ratioByPostId.delete(postId);
          }
        });
        if (!rafId) {
          rafId = window.requestAnimationFrame(flushVisibleTopThree);
        }
      },
      { threshold: [0, 0.15, 0.4, 0.7] }
    );

    const observeTimer = window.setTimeout(() => {
      const elements = document.querySelectorAll<HTMLElement>(
        'article[data-wave-feed-item="true"][data-post-id]'
      );
      elements.forEach((el) => observer.observe(el));
    }, 60);

    return () => {
      window.clearTimeout(observeTimer);
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [posts, feedMode, internalFilterTag]);

  // Fetch announcements for pinned banner and right sidebar: load once per session cache window (limit 5)
  useEffect(() => {
    if (
      feedSessionCache.uid === (currentUser?.uid || null) &&
      feedSessionCache.announcementsFetchedAt > 0 &&
      Date.now() - feedSessionCache.announcementsFetchedAt < FEED_SESSION_CACHE_TTL_MS
    ) {
      setLatestAnnouncement(feedSessionCache.latestAnnouncement);
      setPinnedAnnouncement(feedSessionCache.pinnedAnnouncement);
      setIsLoadingAnnouncements(false);
      return;
    }

    let isMounted = true;
    setIsLoadingAnnouncements(true);
    const fetchAnnouncements = async () => {
      try {
        const q = query(collection(db, 'announcements'), orderBy('createdAt', 'desc'), limit(5));
        const snap = await getDocs(q);
        if (!isMounted) return;
        let latest: Announcement | null = null;
        let pinned: Announcement | null = null;
        snap.forEach((d) => {
          const item = { id: d.id, ...d.data() } as Announcement;
          if (!latest) latest = item;
          if (!pinned && item.isPinned) pinned = item;
        });
        feedSessionCache.uid = currentUser?.uid || null;
        feedSessionCache.latestAnnouncement = latest;
        feedSessionCache.pinnedAnnouncement = pinned;
        feedSessionCache.announcementsFetchedAt = Date.now();
        setLatestAnnouncement(latest);
        setPinnedAnnouncement(pinned);
      } catch (err) {
        console.warn('Announcements fetch notice:', err);
        if (isFirestoreQuotaError(err)) notifyQuotaExceeded(err);
      } finally {
        if (isMounted) setIsLoadingAnnouncements(false);
      }
    };
    fetchAnnouncements();
    return () => {
      isMounted = false;
    };
  }, [currentUser?.uid]);

  // RSVP toggle for announcement card
  const handleToggleAnnouncementRsvp = async (id: string) => {
    if (!currentUser) return;
    const target = pinnedAnnouncement?.id === id ? pinnedAnnouncement : latestAnnouncement;
    if (!target) return;
    const isGoing = target.rsvpUserIds?.includes(currentUser.uid);
    try {
      await updateDoc(doc(db, 'announcements', id), {
        rsvpUserIds: isGoing ? arrayRemove(currentUser.uid) : arrayUnion(currentUser.uid)
      });
    } catch (err) {
      console.error('Failed to update RSVP:', err);
    }
  };

  // Toggle comments expander: loads comments once on demand with limit(30)
  const toggleComments = async (postId: string) => {
    const willOpen = !expandedComments[postId];
    setExpandedComments((prev) => ({ ...prev, [postId]: willOpen }));

    if (willOpen && commentsMap[postId] === undefined) {
      setLoadingCommentsMap((lm) => ({ ...lm, [postId]: true }));
      try {
        const commentsRef = collection(db, 'posts', postId, 'comments');
        const q = query(commentsRef, orderBy('createdAt', 'asc'), limit(30));
        const snap = await getDocs(q);
        const list: PostComment[] = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() } as PostComment));
        setCommentsMap((prev) => ({ ...prev, [postId]: list }));
      } catch (err) {
        console.warn('Comments fetch notice:', err);
        if (isFirestoreQuotaError(err)) notifyQuotaExceeded(err);
      } finally {
        setLoadingCommentsMap((lm) => ({ ...lm, [postId]: false }));
      }
    }
  };

  // Helper to resolve current reaction arrays & counts (with backwards-compatibility for existing post.likes)
  const getReactionData = (post: Post) => {
    const likeUsers = post.reactions?.like || [];
    const heartUsers =
      post.reactions?.heart !== undefined ? post.reactions.heart : post.likes || [];
    const fireUsers = post.reactions?.fire || [];

    const likeCount =
      post.reactionCounts?.like !== undefined ? post.reactionCounts.like : likeUsers.length;
    const heartCount =
      post.reactionCounts?.heart !== undefined
        ? post.reactionCounts.heart
        : post.reactions?.heart !== undefined
        ? heartUsers.length
        : Math.max(post.likesCount || 0, heartUsers.length);
    const fireCount =
      post.reactionCounts?.fire !== undefined ? post.reactionCounts.fire : fireUsers.length;

    const uid = currentUser?.uid || '';
    return {
      likeUsers,
      heartUsers,
      fireUsers,
      counts: {
        like: likeCount,
        heart: heartCount,
        fire: fireCount,
        total: likeCount + heartCount + fireCount
      },
      active: {
        like: Boolean(uid && likeUsers.includes(uid)),
        heart: Boolean(uid && heartUsers.includes(uid)),
        fire: Boolean(uid && fireUsers.includes(uid))
      }
    };
  };

  // Toggle Reaction (like, heart, fire) in Firestore with optimistic UI, button lock & rollback on error
  const handleToggleReaction = async (rawPost: Post, type: ReactionType) => {
    if (!currentUser) return;
    const lockKey = `${rawPost.id}_${type}`;
    if (pendingLikeIds[lockKey]) return;

    const animKey = `${rawPost.id}_${type}`;
    setAnimatingReactions((prev) => ({ ...prev, [animKey]: true }));
    setTimeout(() => {
      setAnimatingReactions((prev) => ({ ...prev, [animKey]: false }));
    }, 650);

    const { likeUsers, heartUsers, fireUsers, counts, active } = getReactionData(rawPost);
    const isCurrentlyActive = active[type];

    if (!isCurrentlyActive) {
      triggerCelebration('like');
      setFloatingBursts((prev) => ({ ...prev, [animKey]: Date.now() }));
      setTimeout(() => {
        setFloatingBursts((prev) => {
          const next = { ...prev };
          delete next[animKey];
          return next;
        });
      }, 720);
    }

    const uid = currentUser.uid;
    const nextLikes =
      type === 'like'
        ? isCurrentlyActive
          ? likeUsers.filter((id) => id !== uid)
          : [...likeUsers, uid]
        : likeUsers;

    const nextHearts =
      type === 'heart'
        ? isCurrentlyActive
          ? heartUsers.filter((id) => id !== uid)
          : [...heartUsers, uid]
        : heartUsers;

    const nextFires =
      type === 'fire'
        ? isCurrentlyActive
          ? fireUsers.filter((id) => id !== uid)
          : [...fireUsers, uid]
        : fireUsers;

    // Persist reaction update directly to Firestore
    const previousReactions = rawPost.reactions;
    const previousReactionCounts = rawPost.reactionCounts;
    const previousLikes = rawPost.likes;
    const previousLikesCount = rawPost.likesCount;

    const updatedReactions = {
      like: nextLikes,
      heart: nextHearts,
      fire: nextFires
    };
    const updatedReactionCounts = {
      like: nextLikes.length,
      heart: nextHearts.length,
      fire: nextFires.length
    };

    setPendingLikeIds((prev) => ({ ...prev, [lockKey]: true }));

    // Instant optimistic update on feed posts
    const applyOptimisticPatch = (p: Post): Post =>
      p.id === rawPost.id
        ? {
            ...p,
            reactions: updatedReactions,
            reactionCounts: updatedReactionCounts,
            likes: nextHearts,
            likesCount: nextHearts.length
          }
        : p;

    setPosts((prev) => prev.map(applyOptimisticPatch));
    setTrendingCreatorPost((prev) => (prev && prev.id === rawPost.id ? applyOptimisticPatch(prev) : prev));
    setFocusedPost((prev) => (prev && prev.id === rawPost.id ? applyOptimisticPatch(prev) : prev));

    try {
      await updateDoc(doc(db, 'posts', rawPost.id), {
        reactions: updatedReactions,
        reactionCounts: updatedReactionCounts,
        likes: nextHearts,
        likesCount: nextHearts.length
      });

      // Dispatch notification to post author when adding a reaction
      if (!isCurrentlyActive && rawPost.authorId && rawPost.authorId !== currentUser.uid) {
        const reactionLabels: Record<ReactionType, { emoji: string; verb: string; title: string }> = {
          like: { emoji: '👍', verb: 'liked', title: 'New Like on Your Wave! 👍' },
          heart: { emoji: '❤️', verb: 'loved', title: 'Wave Loved! ❤️' },
          fire: { emoji: '🔥', verb: 'hyped', title: 'Your Wave Is On Fire! 🔥' }
        };
        const meta = reactionLabels[type];
        sendNotification({
          recipientId: rawPost.authorId,
          type: 'post_like',
          title: meta.title,
          body: `${userProfile?.displayName || currentUser.displayName || 'A waver'} ${meta.verb} your wave ${meta.emoji}`,
          entityId: rawPost.id,
          actorId: currentUser.uid,
          actorName: userProfile?.displayName || currentUser.displayName || 'A waver',
          actorPhotoURL: getBestAuthUserPhotoUrl(currentUser, userProfile) || undefined
        });
      }

      // Anti-cheat verified challenge like counter sync
      if (rawPost.challengeId && (type === 'heart' || type === 'like')) {
        void syncChallengePostLike(
          rawPost.challengeId,
          rawPost.id,
          isCurrentlyActive ? 'unlike' : 'like'
        );
      }
    } catch (error) {
      // Roll back optimistic state on error
      const rollbackPatch = (p: Post): Post =>
        p.id === rawPost.id
          ? {
              ...p,
              reactions: previousReactions,
              reactionCounts: previousReactionCounts,
              likes: previousLikes,
              likesCount: previousLikesCount
            }
          : p;
      setPosts((prev) => prev.map(rollbackPatch));
      setTrendingCreatorPost((prev) => (prev && prev.id === rawPost.id ? rollbackPatch(prev) : prev));
      setFocusedPost((prev) => (prev && prev.id === rawPost.id ? rollbackPatch(prev) : prev));
      emitAppToast("Couldn't save action. Try again.", 'error');
      showToast("Couldn't save action. Try again.", 'error');
      handleFirestoreError(error, OperationType.UPDATE, `posts/${rawPost.id}`);
    } finally {
      setPendingLikeIds((prev) => ({ ...prev, [lockKey]: false }));
    }
  };

  // Save / Bookmark post with optimistic lock & rollback
  const handleToggleSave = async (postId: string) => {
    if (pendingSaveIds[postId]) return;
    setPendingSaveIds((prev) => ({ ...prev, [postId]: true }));
    const wasSaved = Boolean((userProfile?.savedPostIds || []).includes(postId));
    const delta = wasSaved ? -1 : 1;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId ? { ...p, savesCount: Math.max(0, (p.savesCount || 0) + delta) } : p
      )
    );
    setFocusedPost((prev) =>
      prev && prev.id === postId
        ? { ...prev, savesCount: Math.max(0, (prev.savesCount || 0) + delta) }
        : prev
    );
    try {
      await toggleSavePost(postId);
    } catch {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId ? { ...p, savesCount: Math.max(0, (p.savesCount || 0) - delta) } : p
        )
      );
      setFocusedPost((prev) =>
        prev && prev.id === postId
          ? { ...prev, savesCount: Math.max(0, (prev.savesCount || 0) - delta) }
          : prev
      );
      emitAppToast("Couldn't save action. Try again.", 'error');
      showToast("Couldn't save action. Try again.", 'error');
    } finally {
      setPendingSaveIds((prev) => ({ ...prev, [postId]: false }));
    }
  };

  // Start editing post (Pro or Admin privilege)
  const handleStartEditPost = (post: Post) => {
    setEditingPostId(post.id);
    setEditPostContent(post.content || '');
  };

  // Save edited post
  const handleSavePostEdit = async (postId: string) => {
    const cleanContent = sanitizeUserText(editPostContent, 2000);
    if (!cleanContent) return;
    setIsSavingPostEdit(true);
    try {
      await updateDoc(doc(db, 'posts', postId), {
        content: cleanContent,
        isEdited: true,
        updatedAt: new Date().toISOString()
      });
      setEditingPostId(null);
      setEditPostContent('');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `posts/${postId}`);
    } finally {
      setIsSavingPostEdit(false);
    }
  };

  // Delete post permanently (author or admin only; removes comments, likes, reels copy, caches & Cloudinary media)
  const handleConfirmDeletePost = async () => {
    const targetPost = pendingDeletePost;
    if (!targetPost) return;
    const postId = targetPost.id;
    const isAuthor = Boolean(
      currentUser?.uid &&
        (targetPost.authorId === currentUser.uid ||
          (targetPost as Post & { uid?: string }).uid === currentUser.uid)
    );
    if (!currentUser || (!isAuthor && !isAdmin)) {
      setPendingDeletePost(null);
      showToast(
        language === 'sw'
          ? 'Mwandishi au msimamizi pekee anaweza kufuta chapisho hili.'
          : 'Only the author or an admin can delete this post.',
        'error'
      );
      return;
    }

    setIsDeletingPost(true);
    try {
      recordDeletedPostId(postId);
      deletedPostIdsRef.current.add(postId);
      const result = await deletePostPermanently(targetPost);
      const remaining = postsRef.current.filter((p) => p.id !== postId);
      feedSessionCache.posts = remaining;
      setPosts(remaining);
      setFocusedPost((prev) => (prev?.id === postId ? null : prev));
      setTrendingCreatorPost((prev) => (prev?.id === postId ? null : prev));
      setPendingDeletePost(null);

      if (currentUser?.uid && targetPost.authorId === currentUser.uid) {
        const nextPinned = await removeDeletedPostFromPinned(currentUser.uid, postId, userProfile);
        if (nextPinned) {
          updateUserProfile({ pinnedPostIds: nextPinned }).catch(() => {});
        }
      }
      if (isAdmin && targetPost.authorId !== currentUser?.uid) {
        await recordAdminAuditLog({
          action: 'delete_post',
          targetId: targetPost.authorId,
          targetLabel: targetPost.authorEmail,
          details: `Admin deleted post ${postId}`
        }).catch(() => {});
      }
      setPostNotice({
        type: 'success',
        text:
          result.missingEnvVars.length > 0
            ? `Post deleted. Cloudinary cleanup skipped (missing ${result.missingEnvVars.join(', ')}).`
            : language === 'sw'
            ? 'Chapisho limefutwa kabisa.'
            : 'Post permanently deleted.'
      });
      setTimeout(() => setPostNotice(null), 4000);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `posts/${postId}`);
    } finally {
      setIsDeletingPost(false);
    }
  };

  // Pin / Unpin own post (max 3) directly from feed "..." menu
  const handleTogglePinFromFeed = async (postId: string) => {
    if (!currentUser?.uid) return;
    const currentPinned = getEffectivePinnedPostIds(userProfile);
    const alreadyPinned = currentPinned.includes(postId);
    try {
      const res = alreadyPinned
        ? await unpinPostForOwner(currentUser.uid, postId, currentPinned)
        : await pinPostForOwner(currentUser.uid, postId, currentPinned);
      if (!res.ok) {
        showToast(res.message || 'You can pin up to 3 posts. Unpin one first.', 'error');
        return;
      }
      updateUserProfile({ pinnedPostIds: res.pinnedPostIds }).catch(() => {});
      showToast(
        alreadyPinned
          ? language === 'sw'
            ? 'Chapisho limeondolewa kwenye vipendwa.'
            : 'Post unpinned from profile.'
          : language === 'sw'
          ? 'Chapisho limebandikwa kwenye wasifu wako!'
          : 'Pinned to your profile!',
        'success'
      );
    } catch {
      showToast(language === 'sw' ? 'Imeshindwa kubandika.' : 'Could not update pinned posts.', 'error');
    }
  };

  // Qualified view tracking for non-video feed posts (>= 50% visible on screen for >= 1 second)
  useEffect(() => {
    if (!currentUser?.uid || posts.length === 0 || typeof IntersectionObserver === 'undefined') return;
    const timers = new Map<string, number>();
    const postById = new Map<string, Post>();
    posts.forEach((p) => postById.set(p.id, p));

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const postId = (entry.target as HTMLElement).dataset.postId;
          if (!postId) continue;
          const post = postById.get(postId);
          if (!post || post.authorId === currentUser.uid) continue;
          const isVideo = Boolean(
            post.videoUrl || post.hasVideoChunks || post.mediaType === 'video' || post.type === 'video'
          );
          if (isVideo) continue; // Video views are tracked by >= 3s playback in VideoPlayer

          if (
            entry.isIntersecting &&
            entry.intersectionRatio >= 0.5 &&
            document.visibilityState === 'visible'
          ) {
            if (!timers.has(postId)) {
              const t = window.setTimeout(() => {
                timers.delete(postId);
                if (document.visibilityState === 'visible') {
                  recordQualifiedPostView(post, currentUser.uid);
                }
              }, 1000);
              timers.set(postId, t);
            }
          } else {
            const existing = timers.get(postId);
            if (existing !== undefined) {
              window.clearTimeout(existing);
              timers.delete(postId);
            }
          }
        }
      },
      { threshold: [0, 0.5, 0.75] }
    );

    const nodes = document.querySelectorAll<HTMLElement>('article[data-wave-feed-item="true"][data-post-id]');
    nodes.forEach((n) => observer.observe(n));

    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
      observer.disconnect();
    };
  }, [currentUser?.uid, posts]);

  // Compute overlapping avatars & "Liked by Name & others" from in-memory feed/reaction data (zero extra Firestore reads)
  const getLikedByInfo = (post: Post) => {
    const { likeUsers, heartUsers, fireUsers, counts } = getReactionData(post);
    const allReactors = Array.from(new Set([...heartUsers, ...likeUsers, ...fireUsers]));
    const totalReactions = Math.max(counts.total, allReactors.length);

    // Build a quick lookup from already-loaded posts & suggestedMembers in memory
    const knownProfiles = new Map<string, { name: string; avatar: string }>();
    if (currentUser?.uid) {
      knownProfiles.set(currentUser.uid, {
        name: userProfile?.displayName || currentUser.displayName || 'You',
        avatar: getAvatar(userProfile || currentUser),
      });
    }
    posts.forEach((p) => {
      if (p.authorId && p.authorName && !knownProfiles.has(p.authorId)) {
        knownProfiles.set(p.authorId, {
          name: p.authorName.split(' ')[0] || p.authorName,
          avatar: getAvatar({ id: p.authorId, displayName: p.authorName, photoURL: p.authorPhotoURL }),
        });
      }
    });
    suggestedMembers.forEach((m) => {
      if (m.id && m.displayName && !knownProfiles.has(m.id)) {
        knownProfiles.set(m.id, {
          name: m.displayName.split(' ')[0] || m.displayName,
          avatar: getAvatar(m),
        });
      }
    });

    const matchedUsers = allReactors
      .map((uid) => knownProfiles.get(uid))
      .filter((u): u is { name: string; avatar: string } => Boolean(u));

    const firstLikerName =
      matchedUsers[0]?.name ||
      (totalReactions > 0
        ? suggestedMembers[0]?.displayName?.split(' ')[0] ||
          post.authorName.split(' ')[0] ||
          'Waver'
        : null);

    const avatarList: string[] = [];
    matchedUsers.slice(0, 2).forEach((u) => avatarList.push(u.avatar));
    if (avatarList.length < 2 && totalReactions > 0) {
      const fallbackSeeds = [
        allReactors[0] || `${post.id}_a`,
        allReactors[1] || `${post.id}_b`,
      ];
      while (avatarList.length < Math.min(2, Math.max(1, totalReactions))) {
        const seed = fallbackSeeds[avatarList.length] || `${post.id}_${avatarList.length}`;
        avatarList.push(`https://api.dicebear.com/7.x/shapes/svg?seed=${seed}`);
      }
    }

    return {
      totalReactions,
      firstLikerName,
      avatars: avatarList.slice(0, 2),
    };
  };

  // Reusable Glass Pill Reaction Bar Group (Heart ❤️ primary + Like 👍 + Fire 🔥) with spring animation & glow
  const renderReactionBar = (post: Post) => {
    const { counts, active } = getReactionData(post);
    const likeAnim = animatingReactions[`${post.id}_like`];
    const heartAnim = animatingReactions[`${post.id}_heart`];
    const fireAnim = animatingReactions[`${post.id}_fire`];

    const likeBurst = floatingBursts[`${post.id}_like`];
    const heartBurst = floatingBursts[`${post.id}_heart`];
    const fireBurst = floatingBursts[`${post.id}_fire`];

    const primaryHeartCount = Math.max(counts.heart, counts.total);
    const isHeartOrLikeActive = active.heart || active.like;

    return (
      <div className="inline-flex items-center gap-2 flex-wrap">
        {/* PRIMARY HEART GLASS PILL (Heart + Count with spring animation and rose glow on press) */}
        <button
          type="button"
          onClick={() => handleToggleReaction(post, 'heart')}
          title={language === 'sw' ? 'Penda chapisho' : 'Love wave'}
          aria-label={`Like post (${primaryHeartCount})`}
          className={`wavelink-glass-action-pill relative min-h-[40px] px-3.5 py-1.5 rounded-full inline-flex items-center gap-1.5 text-xs font-extrabold select-none cursor-pointer transition-transform active:scale-95 ${
            isHeartOrLikeActive ? 'wavelink-glass-action-pill--heart-active' : ''
          }`}
        >
          {(heartBurst || likeBurst) && (
            <span
              key={heartBurst || likeBurst}
              className="pointer-events-none absolute -top-1 left-1/2 text-sm animate-reaction-float z-20"
            >
              ❤️
            </span>
          )}
          <Heart
            size={15}
            className={`transition-transform ${
              heartAnim || likeAnim ? 'animate-reaction-heart' : ''
            } ${
              isHeartOrLikeActive
                ? 'fill-[#F43F5E] text-[#F43F5E] drop-shadow-[0_0_8px_rgba(244,63,94,0.65)]'
                : 'text-[#F43F5E]'
            }`}
          />
          <span className="font-mono tabular-nums">
            {formatCompactNumber(primaryHeartCount)}
          </span>
        </button>

        {/* FIRE (Hype) Glass Pill */}
        {counts.fire > 0 || active.fire ? (
          <button
            type="button"
            onClick={() => handleToggleReaction(post, 'fire')}
            title="Fire Wave"
            aria-label={`Fire post (${counts.fire})`}
            className={`wavelink-glass-action-pill relative min-h-[40px] px-3 py-1.5 rounded-full inline-flex items-center gap-1 text-xs font-extrabold select-none cursor-pointer transition-transform active:scale-95 ${
              active.fire ? 'ring-1 ring-orange-400/60 text-orange-500' : ''
            }`}
          >
            {fireBurst && (
              <span
                key={fireBurst}
                className="pointer-events-none absolute -top-1 left-1/2 text-sm animate-reaction-float z-20"
              >
                🔥
              </span>
            )}
            <Flame
              size={14}
              className={`transition-transform ${fireAnim ? 'animate-reaction-fire' : ''} ${
                active.fire ? 'fill-orange-500 text-orange-500' : 'text-orange-500'
              }`}
            />
            <span className="font-mono tabular-nums">{formatCompactNumber(counts.fire)}</span>
          </button>
        ) : null}
      </div>
    );
  };


  // Add Comment with optimistic UI & in-flight lock
  const handleAddComment = async (postId: string) => {
    const text = sanitizeUserText(commentInput[postId] || '', 800);
    if (!text || !currentUser || submittingCommentMap[postId]) return;

    setSubmittingCommentMap((prev) => ({ ...prev, [postId]: true }));
    const modVerdict = await validateAndModerateText(text, 'comment', userProfile);
    if (!modVerdict.allowed) {
      setPostNotice({ type: 'error', text: modVerdict.friendlyMessage });
      setSubmittingCommentMap((prev) => ({ ...prev, [postId]: false }));
      return;
    }

    const optimisticComment: PostComment = {
      id: `temp_${Date.now()}`,
      postId,
      authorId: currentUser.uid,
      authorEmail: currentUser.email || '',
      authorName: userProfile?.displayName || currentUser.displayName || 'Waver',
      authorUsername: userProfile?.username || `@${currentUser.email?.split('@')[0] || 'waver'}`,
      authorPhotoURL: resolveUserAvatarUrl(
        currentUser.uid,
        getBestAuthUserPhotoUrl(currentUser, userProfile),
        userProfile
      ),
      content: text,
      createdAt: new Date().toISOString(),
      clientStatus: 'sending'
    };

    const previousInput = commentInput[postId] || '';
    setCommentInput((prev) => ({ ...prev, [postId]: '' }));
    setCommentsMap((prev) => ({
      ...prev,
      [postId]: [...(prev[postId] || []), optimisticComment]
    }));
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, commentsCount: (p.commentsCount || 0) + 1 } : p))
    );
    setFocusedPost((prev) =>
      prev && prev.id === postId
        ? { ...prev, commentsCount: (prev.commentsCount || 0) + 1 }
        : prev
    );

    try {
      const commentData = {
        postId,
        authorId: currentUser.uid,
        authorEmail: currentUser.email || '',
        authorName: optimisticComment.authorName,
        authorUsername: optimisticComment.authorUsername,
        authorPhotoURL: optimisticComment.authorPhotoURL,
        content: text,
        moderationChecked: true,
        moderationCheckedAt: modVerdict.moderationCheckedAt || new Date().toISOString(),
        createdAt: optimisticComment.createdAt
      };

      const createdRef = await addDoc(collection(db, 'posts', postId, 'comments'), commentData);
      setCommentsMap((prev) => ({
        ...prev,
        [postId]: (prev[postId] || []).map((c) =>
          c.id === optimisticComment.id ? { ...c, id: createdRef.id, clientStatus: 'sent' } : c
        )
      }));
      setConfirmedInlineCommentIds((prev) => ({ ...prev, [createdRef.id]: true }));
      setTimeout(() => {
        setConfirmedInlineCommentIds((prev) => {
          const next = { ...prev };
          delete next[createdRef.id];
          return next;
        });
      }, 2500);

      const post = posts.find((p) => p.id === postId);
      const newCount = (post?.commentsCount || 0) + 1;
      await updateDoc(doc(db, 'posts', postId), {
        commentsCount: newCount
      });

      // Dispatch post_comment notification to author
      if (post && post.authorId && post.authorId !== currentUser.uid) {
        sendNotification({
          recipientId: post.authorId,
          type: 'post_comment',
          title: 'New Comment on Wave 💬',
          body: `${userProfile?.displayName || currentUser.displayName || 'A waver'} commented: "${text.substring(0, 50)}${text.length > 50 ? '...' : ''}"`,
          entityId: postId,
          actorId: currentUser.uid,
          actorName: userProfile?.displayName || currentUser.displayName || 'A waver',
          actorPhotoURL: getBestAuthUserPhotoUrl(currentUser, userProfile) || undefined
        });
      }

      awardProgressionAction('comment_created').catch(() => {});
    } catch (error) {
      setCommentInput((prev) => ({ ...prev, [postId]: previousInput }));
      setCommentsMap((prev) => ({
        ...prev,
        [postId]: (prev[postId] || []).filter((c) => c.id !== optimisticComment.id)
      }));
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId ? { ...p, commentsCount: Math.max(0, (p.commentsCount || 1) - 1) } : p
        )
      );
      setFocusedPost((prev) =>
        prev && prev.id === postId
          ? { ...prev, commentsCount: Math.max(0, (prev.commentsCount || 1) - 1) }
          : prev
      );
      emitAppToast("Couldn't save action. Try again.", 'error');
      showToast("Couldn't save action. Try again.", 'error');
      handleFirestoreError(error, OperationType.CREATE, `posts/${postId}/comments`);
    } finally {
      setSubmittingCommentMap((prev) => ({ ...prev, [postId]: false }));
    }
  };

  const copyPostLink = (postId: string) => {
    navigator.clipboard.writeText(`${window.location.origin}/#post-${postId}`);
    setCopiedId(postId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const blockedIds = userProfile?.blockedUserIds || [];
  const mutedIds = userProfile?.mutedUserIds || [];

  const isPostVisibleToViewer = (p: Post): boolean => {
    if (p.isArchived) return false;
    if (hiddenPostIds.includes(p.id)) return false;
    if (userProfile?.hideAiGenerated && p.aiGenerated) return false;
    if (blockedIds.includes(p.authorId)) return false;
    if (mutedIds.includes(p.authorId)) return false;
    const authorCached = p.authorId ? getCachedUserProfile(p.authorId) : null;
    if (currentUser?.uid && (authorCached?.blockedUserIds || []).includes(currentUser.uid)) {
      return false;
    }
    if (p.authorId !== currentUser?.uid && !isAdmin) {
      const audience = p.audience || 'public';
      if (audience === 'followers') {
        const viewerFollowsAuthor =
          followedIds.includes(p.authorId) ||
          (userProfile?.followingIds || []).includes(p.authorId);
        if (!viewerFollowsAuthor) return false;
      } else if (audience === 'close_friends') {
        const isCloseFriend =
          Boolean(currentUser?.uid) &&
          (authorCached?.closeFriendIds || []).includes(currentUser!.uid);
        if (!isCloseFriend) return false;
      }
    }
    if (p.isHidden && p.authorId !== currentUser?.uid && !isAdmin) {
      return false;
    }
    return true;
  };

  // Stable chronological ordering so every new post (yours or other users') appears at the top immediately
  // and already-shown posts never jump around or hide on re-renders.
  const getPostTimeMs = (p: Post) => {
    const ms = new Date(p.createdAt || 0).getTime();
    return Number.isFinite(ms) ? ms : 0;
  };

  const sortedPosts = [...posts]
    .filter((p) => !deletedPostIdsRef.current.has(p.id) && !isPostDeleted(p.id) && isPostVisibleToViewer(p))
    .filter((p) => {
      if (feedMode === 'following') {
        return followedIds.includes(p.authorId) || p.authorId === currentUser?.uid;
      }
      if (feedMode === 'saved') {
        return (userProfile?.savedPostIds || []).includes(p.id);
      }
      return true;
    })
    .sort((a, b) => {
      if (feedMode === 'trending') {
        const scoreA = (a.likesCount || 0) + (a.commentsCount || 0) * 2 + (a.sharesCount || 0) * 2;
        const scoreB = (b.likesCount || 0) + (b.commentsCount || 0) * 2 + (b.sharesCount || 0) * 2;
        if (scoreB !== scoreA) return scoreB - scoreA;
      }
      if (feedMode === 'local') {
        const aLocal = doesPostMatchCountry(a, activeCountryCode);
        const bLocal = doesPostMatchCountry(b, activeCountryCode);
        if (aLocal && !bLocal) return -1;
        if (!aLocal && bLocal) return 1;
      }
      const timeDiff = getPostTimeMs(b) - getPostTimeMs(a);
      if (timeDiff !== 0) return timeDiff;
      return b.id.localeCompare(a.id);
    });

  const activeFilter = (feedSearchQuery.trim() || internalFilterTag || initialFilterTag || null);

  // If hashtag, mention, or search filter is active (matches AI keywords, category, cleaned caption, and creator)
  const filteredSortedPosts = activeFilter
    ? sortedPosts.filter((p) => {
        const q = activeFilter.toLowerCase().replace(/^[@#]/, '');
        return (
          cleanCaption(p.content).toLowerCase().includes(q) ||
          p.category?.toLowerCase().includes(q) ||
          (p.keywords || []).some((kw) => kw.toLowerCase().includes(q)) ||
          (p.hashtags || []).some((ht) => ht.toLowerCase().includes(q)) ||
          p.authorUsername?.toLowerCase().includes(q) ||
          p.authorName?.toLowerCase().includes(q) ||
          p.locationTag?.toLowerCase().includes(q)
        );
      })
    : sortedPosts;

  // Choose Trending Creator by highest engagement this week (from the single limit(1) query + loaded posts)
  const bestTrendingCreatorPost: Post | null = (() => {
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const pool = [
      ...(trendingCreatorPost ? [trendingCreatorPost] : []),
      ...posts,
    ].filter((p) => p && !p.isSponsored && isPostVisibleToViewer(p));
    if (pool.length === 0) return null;
    const uniqueById = Array.from(new Map(pool.map((p) => [p.id, p])).values());
    const weeklyPool = uniqueById.filter((p) => {
      const ts = new Date(p.createdAt || 0).getTime();
      return Number.isFinite(ts) && ts >= weekAgo;
    });
    const candidates = weeklyPool.length > 0 ? weeklyPool : uniqueById;
    return [...candidates].sort((a, b) => {
      const hasMediaA = Boolean(a.imageUrl || a.imageUrls?.length || a.videoUrl || a.thumbnailUrl) ? 1 : 0;
      const hasMediaB = Boolean(b.imageUrl || b.imageUrls?.length || b.videoUrl || b.thumbnailUrl) ? 1 : 0;
      if (hasMediaB !== hasMediaA) return hasMediaB - hasMediaA;
      const engA = (a.likesCount || 0) + (a.commentsCount || 0) * 2 + (a.sharesCount || 0) * 2;
      const engB = (b.likesCount || 0) + (b.commentsCount || 0) * 2 + (b.sharesCount || 0) * 2;
      return engB - engA;
    })[0] || null;
  })();

  // Unified Home masonry items (excluding the featured hero card when unfiltered so it isn't duplicated at the top)
  const unifiedFeedPosts = filteredSortedPosts.filter((p) =>
    !activeFilter && bestTrendingCreatorPost ? p.id !== bestTrendingCreatorPost.id : true
  );

  // Open full-screen Reels starting at tapped video with all loaded Home videos as swipe queue
  const handleOpenHomeVideoInReels = (videoPost: Post) => {
    const allVideos = [
      ...(bestTrendingCreatorPost ? [bestTrendingCreatorPost] : []),
      ...filteredSortedPosts,
    ].filter((p) => Boolean(p.videoUrl || p.hasVideoChunks || p.mediaType === 'video'));
    const uniqueQueue = Array.from(new Map(allVideos.map((v) => [v.id, v])).values());
    onNavigateTab?.('videos');
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent('wavelink:open-reels-queue', {
          detail: {
            startPost: videoPost,
            queue: uniqueQueue.length > 0 ? uniqueQueue : [videoPost],
          },
        })
      );
    }, 40);
  };

  const combinedFeed: Post[] = [...filteredSortedPosts];

  const handleMediaDimensionsReady = (url: string, info: PreloadedMediaInfo) => {
    setPreloadedDimensions((prev) => {
      if (prev[url]) return prev;
      return { ...prev, [url]: info };
    });
  };

  // Preload initial feed items and next 3 upcoming posts as soon as feed data arrives
  useEffect(() => {
    if (isLoading || combinedFeed.length === 0) return;
    preloadUpcomingFeedPosts(combinedFeed, 0, 3, handleMediaDimensionsReady);
  }, [combinedFeed.length, isLoading]);

  // Track window scroll progress, dispatch scroll direction for bottom bar auto-hide, and preload next 3 posts
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const updateReadingProgress = () => {
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      const delta = scrollTop - lastScrollYRef.current;
      if (Math.abs(delta) > 10) {
        const direction = scrollTop > 72 && delta > 0 ? 'down' : 'up';
        window.dispatchEvent(
          new CustomEvent('wavelink:feed-scroll-direction', { detail: { direction } })
        );
        lastScrollYRef.current = scrollTop;
      } else if (scrollTop <= 16) {
        window.dispatchEvent(
          new CustomEvent('wavelink:feed-scroll-direction', { detail: { direction: 'up' } })
        );
      }

      const docHeight = Math.max(
        document.documentElement.scrollHeight,
        document.body.scrollHeight
      );
      const winHeight = window.innerHeight || 1;
      const maxScrollable = Math.max(1, docHeight - winHeight);
      const rawPercent = Math.min(100, Math.max(0, Math.round((scrollTop / maxScrollable) * 100)));
      setFeedReadProgress(scrollTop <= 8 ? 0 : rawPercent);

      const postElements = document.querySelectorAll('[data-wave-feed-item="true"]');
      if (postElements.length === 0) {
        setConsumedPostsCount(0);
        return;
      }
      const viewportThreshold = winHeight * 0.65;
      let viewed = 0;
      let lastVisibleIdx = 0;
      postElements.forEach((el, idx) => {
        const rect = el.getBoundingClientRect();
        if (rect.top < viewportThreshold) {
          viewed += 1;
          lastVisibleIdx = idx;
        }
      });
      setConsumedPostsCount(Math.min(postElements.length, viewed));

      // Smart lookahead: preload the next 3 upcoming posts after the current visible item
      preloadUpcomingFeedPosts(combinedFeed, lastVisibleIdx + 1, 3, handleMediaDimensionsReady);
    };

    updateReadingProgress();
    window.addEventListener('scroll', updateReadingProgress, { passive: true });
    window.addEventListener('resize', updateReadingProgress, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateReadingProgress);
      window.removeEventListener('resize', updateReadingProgress);
    };
  }, [combinedFeed.length, isLoading]);

  const handleOpenPostDetail = (post: Post) => {
    setFocusedPost(post);
    setDetailReadProgress(15);
    if (!expandedComments[post.id]) {
      toggleComments(post.id);
    }
  };

  // Quick search suggestions for the header search pill
  const searchMatchingCreators = (() => {
    const q = feedSearchQuery.trim().toLowerCase();
    const qNoSpace = q.replace(/\s+/g, '');
    if (!qNoSpace) return [];
    const map = new Map<string, { id: string; name: string; username: string; photoURL?: string }>();
    posts.forEach((p) => {
      if (!p.authorId || p.isSponsored || p.authorId === currentUser?.uid) return;
      const aName = (p.authorName || 'User').trim() || 'User';
      const aNameLower = aName.toLowerCase();
      const aUserLower = (p.authorUsername || '').toLowerCase();
      if (
        aNameLower.includes(q) ||
        aNameLower.replace(/\s+/g, '').includes(qNoSpace) ||
        aUserLower.includes(q) ||
        aUserLower.replace(/\s+/g, '').includes(qNoSpace)
      ) {
        if (!map.has(p.authorId)) {
          map.set(p.authorId, {
            id: p.authorId,
            name: aName,
            username: p.authorUsername || `@${aNameLower.replace(/\s+/g, '')}`,
            photoURL: p.authorPhotoURL
          });
        }
      }
    });
    return Array.from(map.values()).slice(0, 4);
  })();

  const handleGridCardTouchStart = (postId: string) => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
    }
    longPressTimerRef.current = window.setTimeout(() => {
      setActiveGridActionPostId(postId);
    }, 480);
  };

  const handleGridCardTouchEnd = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleGridCardClick = (post: Post) => {
    if (activeGridActionPostId === post.id) return;
    const now = Date.now();
    const lastTap = lastTapTimeRef.current[post.id] || 0;
    if (now - lastTap <= 300) {
      // Double tap to like only (never unlike)
      lastTapTimeRef.current[post.id] = 0;
      if (!getReactionData(post).active.heart) {
        void handleToggleReaction(post, 'heart');
      }
      return;
    }
    lastTapTimeRef.current[post.id] = now;
    handleOpenPostDetail(post);
  };

  const getPostPrimaryThumbnail = (p: Post): string | null => {
    if (p.thumbnailUrl && p.thumbnailUrl.startsWith('https://')) {
      return resolveMediaDisplayUrl(p.thumbnailUrl);
    }
    const rawImg =
      (p.imageUrls && p.imageUrls.length > 0 ? p.imageUrls[0] : p.imageUrl) || null;
    if (rawImg && rawImg.startsWith('https://')) {
      return resolveMediaDisplayUrl(rawImg);
    }
    return null;
  };

  const feedPullToRefresh = usePullToRefresh({
    onRefresh: async () => {
      onLoadNewPosts?.();
      await Promise.all([loadInitialPosts(true), loadTrendingCreatorPost()]);
      emitAppToast(language === 'sw' ? 'Mlisho umesasishwa' : 'Feed refreshed', 'info');
    },
    disabled: Boolean(focusedPost || activeAiInfoPost || activeCommentsPost || activeSharePost || lightboxState),
  });

  return (
    <div
      className="wavelink-feed-container wavelink-home-dark relative"
      {...feedPullToRefresh.bindTouchHandlers}
    >
      {/* 1. Solid dark backdrop (no stacked blur layers) */}
      <div className="wavelink-feed-vivid-bg" aria-hidden="true" />

      {/* Top Viewport Visual Reading Progress Bar */}
      <div
        role="progressbar"
        aria-label="Feed reading progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={feedReadProgress}
        className="fixed top-0 left-0 right-0 z-40 h-1 bg-[#13161F] pointer-events-none overflow-hidden"
      >
        <div
          className="h-full bg-gradient-to-r from-[#F97316] to-[#EC4899] transition-all duration-150 ease-out"
          style={{ width: `${feedReadProgress}%` }}
        />
      </div>

      {/* Pull-to-Refresh Indicator */}
      {(feedPullToRefresh.pullDistance > 8 || feedPullToRefresh.isRefreshing) && (
        <div
          className="relative z-20 flex items-center justify-center overflow-hidden"
          style={{
            height: `${Math.max(feedPullToRefresh.pullDistance, feedPullToRefresh.isRefreshing ? 44 : 0)}px`,
          }}
          aria-live="polite"
        >
          <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#13161F] border border-white/10 text-xs font-bold text-slate-300">
            <RefreshCw
              size={14}
              className={feedPullToRefresh.isRefreshing ? 'animate-spin text-[#F97316]' : ''}
            />
            <span>
              {feedPullToRefresh.isRefreshing
                ? language === 'sw' ? 'Inasasisha…' : 'Refreshing…'
                : feedPullToRefresh.isReadyToRefresh
                ? language === 'sw' ? 'Achia kusasisha' : 'Release to refresh'
                : language === 'sw' ? 'Vuta chini kusasisha' : 'Pull to refresh'}
            </span>
          </span>
        </div>
      )}

      <div className="wavelink-feed-row relative z-10">
        {/* Center Main Feed */}
        <div className="wavelink-feed-column overflow-hidden">
          {/* Floating "↑ New posts" Pill */}
          {hasNewPosts && (
            <div className="sticky top-3 z-30 flex justify-center pointer-events-none my-1">
              <button
                type="button"
                onClick={() => {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                  onLoadNewPosts?.();
                  if (posts.length === 0) {
                    void loadInitialPosts(true);
                  }
                }}
                className="pointer-events-auto min-h-[42px] px-4 py-2 rounded-full bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-extrabold flex items-center gap-2 border border-white/20 cursor-pointer active:scale-95"
              >
                <span className="w-2 h-2 rounded-full bg-white" />
                <span>{language === 'sw' ? '↑ Machapisho mapya' : '↑ New posts'}</span>
              </button>
            </div>
          )}

          {/* Home Sub-Tabs: Feed | Today */}
          <div
            role="tablist"
            aria-label="Home view"
            className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#13161F] border border-white/10"
          >
            <button
              type="button"
              role="tab"
              aria-selected={homeTab === 'feed'}
              onClick={() => setHomeTab('feed')}
              className={`min-h-[38px] rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 cursor-pointer ${
                homeTab === 'feed'
                  ? 'bg-[#F97316] text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Waves size={15} />
              <span>{language === 'sw' ? 'Mlisho' : 'Feed'}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={homeTab === 'today'}
              onClick={() => setHomeTab('today')}
              className={`min-h-[38px] rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 cursor-pointer ${
                homeTab === 'today'
                  ? 'bg-[#F97316] text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Sparkles size={15} />
              <span>{language === 'sw' ? 'Leo' : 'Today'}</span>
            </button>
          </div>

          {homeTab === 'today' ? (
            <TodayView
              onNavigateTab={onNavigateTab}
              onStartChat={onStartChat}
              onJoinChallenge={(challenge) => {
                setHomeTab('feed');
                onJoinChallenge?.(challenge);
              }}
              onSwitchToFeed={() => setHomeTab('feed')}
            />
          ) : (
            <>
          {/* 1. STORIES / SPARK BAR RIGHT AT THE TOP OF HOME FEED */}
          <ChristmasBanner language={language} />
          <VideoUploadProgressChip variant="feed-inline" />

          <div className="w-full max-w-full overflow-hidden">
            <SparkTray
              variant="home-dark"
              externalPostsToShare={postsForSpark}
              onClearExternalPosts={() => setPostsForSpark(null)}
              onStartChat={onStartChat}
            />
          </div>

          {/* 2. PEOPLE YOU MAY LIKE — Tall rounded photo cards (~150x210px) */}
          {(isLoadingSuggested || suggestedMembers.length > 0) && (
            <section aria-label={language === 'sw' ? 'Watu unaoweza kuwapenda' : 'People you may like'} className="space-y-2.5 pt-0.5">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <h2 className="text-sm sm:text-base font-extrabold text-white tracking-tight truncate">
                  {language === 'sw' ? 'Watu unaoweza kuwapenda' : 'People you may like'}
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigateTab?.('directory')}
                  className="text-xs font-extrabold text-[#FB923C] hover:underline cursor-pointer shrink-0"
                >
                  {language === 'sw' ? 'Ona wote' : 'See all'}
                </button>
              </div>

              {isLoadingSuggested && suggestedMembers.length === 0 ? (
                <div className="flex items-center gap-3 overflow-x-auto pb-1 scrollbar-none">
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="w-[150px] h-[210px] shrink-0 rounded-3xl bg-[#13161F] border border-white/10"
                    />
                  ))}
                </div>
              ) : (
                <div className="flex items-stretch gap-3 overflow-x-auto pb-1 scrollbar-none max-w-full">
                  {suggestedMembers.map((person) => {
                    const personName = person.displayName || person.username || 'User';
                    const isFollowing = followedIds.includes(person.id);
                    const isPending = Boolean(pendingFollowIds[person.id]);
                    const personAvatarUrl = getAvatar(person);
                    const hasRealPhoto =
                      isRealUserPhotoUrl(personAvatarUrl) && !failedSuggestedPhotoIds[person.id];

                    return (
                      <div
                        key={person.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          window.dispatchEvent(
                            new CustomEvent('wavelink:open-profile', {
                              detail: { userId: person.id, username: person.username }
                            })
                          );
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            window.dispatchEvent(
                              new CustomEvent('wavelink:open-profile', {
                                detail: { userId: person.id, username: person.username }
                              })
                            );
                          }
                        }}
                        style={
                          !hasRealPhoto
                            ? { backgroundColor: pickDeterministicColor(person.id, PEOPLE_CARD_BG_COLORS) }
                            : undefined
                        }
                        className="relative shrink-0 w-[150px] h-[210px] rounded-3xl overflow-hidden bg-[#13161F] border border-white/10 select-none cursor-pointer active:scale-[0.98]"
                      >
                        {hasRealPhoto ? (
                          <img
                            src={resolveMediaDisplayUrl(personAvatarUrl)}
                            alt={personName}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedSuggestedPhotoIds((prev) => ({
                                ...prev,
                                [person.id]: true
                              }))
                            }
                            className="w-full h-full object-cover block"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center pb-6">
                            <span className="text-4xl font-extrabold tracking-tight text-white">
                              {getInitialsFromName(personName)}
                            </span>
                          </div>
                        )}

                        {/* Small Follow pill at top right */}
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleFollowMember(person);
                          }}
                          className={`absolute top-2.5 right-2.5 z-10 min-h-[28px] px-2.5 py-1 rounded-full text-[11px] font-extrabold cursor-pointer disabled:opacity-60 ${
                            isFollowing
                              ? 'bg-black/75 text-white border border-white/25'
                              : 'bg-[#F97316] text-white'
                          }`}
                        >
                          {isFollowing
                            ? language === 'sw'
                              ? 'Unamfuata'
                              : 'Following'
                            : language === 'sw'
                            ? 'Fuata'
                            : 'Follow'}
                        </button>

                        {/* Soft dark fade + name at bottom */}
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/90 via-black/45 to-transparent" />
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 p-3 z-10">
                          <p className="text-sm font-extrabold text-white leading-tight line-clamp-2">
                            {personName}
                          </p>
                          {person.username && (
                            <p className="text-[11px] text-white/75 truncate mt-0.5">
                              {person.username.startsWith('@') ? person.username : `@${person.username}`}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 3. PINNED NOTICE (if any) */}
          {isLoadingAnnouncements ? (
            <AnnouncementSkeleton />
          ) : (
            (pinnedAnnouncement || latestAnnouncement) && (
              <div className="w-full max-w-full">
                <RichEventCard
                  announcement={(pinnedAnnouncement || latestAnnouncement)!}
                  isFeedBanner={true}
                  darkSurface={true}
                  onRsvp={handleToggleAnnouncementRsvp}
                />
              </div>
            )
          )}

          {/* Active Hashtag or Mention Filter Banner */}
          {activeFilter && (
            <div className="p-3 rounded-2xl bg-gradient-to-r from-[#F97316] to-[#EC4899] text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 rounded-xl bg-black/20 text-white shrink-0">
                  {activeFilter.startsWith('@') ? <AtSign size={16} /> : <Hash size={16} />}
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs sm:text-sm font-extrabold truncate">
                    {language === 'sw' ? 'Inachuja:' : 'Filtered by'}{' '}
                    <span className="underline">{activeFilter}</span> ({filteredSortedPosts.length})
                  </h4>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInternalFilterTag(null);
                  setFeedSearchQuery('');
                  if (onClearFilterTag) onClearFilterTag();
                }}
                className="min-h-[36px] px-3 py-1 rounded-full bg-black/25 hover:bg-black/35 text-white font-bold text-xs flex items-center gap-1 active:scale-95 shrink-0 cursor-pointer"
              >
                <span>{language === 'sw' ? 'Futa' : 'Clear'}</span>
                <X size={13} />
              </button>
            </div>
          )}

          {/* Status Notice Toast */}
          {postNotice && (
            <div
              role={postNotice.type === 'error' ? 'alert' : 'status'}
              aria-live="polite"
              className={`p-3 rounded-2xl text-xs font-bold flex items-center justify-between gap-2 border ${
                postNotice.type === 'success'
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <CheckCircle2
                  size={15}
                  className={`shrink-0 ${
                    postNotice.type === 'success' ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                />
                <span className="break-words">{postNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setPostNotice(null)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {/* 4. MAIN POSTS FEED */}
          <section aria-label="Made for you feed" className="space-y-3.5">
            <QuotaExceededBanner onRetry={() => loadInitialPosts(true)} />

            {/* Compact Feed Mode Switcher (All / Following / Local / Trending) + Search Pill */}
            <div className="space-y-2">
              <div className="w-full bg-[#13161F] border border-white/10 p-1 rounded-2xl flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() => setFeedMode('all')}
                  className={`flex-1 min-h-[36px] py-1.5 px-2.5 rounded-xl font-extrabold text-xs cursor-pointer text-center truncate ${
                    feedMode === 'all'
                      ? 'bg-[#F97316] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t('feed.tabAll')}
                </button>

                <button
                  type="button"
                  onClick={() => setFeedMode('following')}
                  className={`flex-1 min-h-[36px] py-1.5 px-2.5 rounded-xl font-extrabold text-xs cursor-pointer text-center truncate ${
                    feedMode === 'following'
                      ? 'bg-[#F97316] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t('feed.tabFollowing')}
                </button>

                <button
                  type="button"
                  onClick={() => setFeedMode('local')}
                  className={`flex-1 min-h-[36px] py-1.5 px-2.5 rounded-xl font-extrabold text-xs cursor-pointer text-center truncate flex items-center justify-center gap-1 ${
                    feedMode === 'local'
                      ? 'bg-[#F97316] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <span>{activeCountryMeta.flag}</span>
                  <span>{t('feed.tabLocal')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setFeedMode('trending')}
                  className={`flex-1 min-h-[36px] py-1.5 px-2.5 rounded-xl font-extrabold text-xs cursor-pointer text-center truncate flex items-center justify-center gap-1 ${
                    feedMode === 'trending'
                      ? 'bg-[#F97316] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Flame size={13} className={feedMode === 'trending' ? 'text-white' : 'text-[#FB923C]'} />
                  <span>{t('nav.trending_short')}</span>
                </button>
              </div>

              <div className="relative">
                <div className="wavelink-feed-search-pill flex items-center gap-2.5 min-h-[40px] px-3.5 py-1.5 rounded-full border border-white/10 bg-[#13161F] focus-within:ring-2 focus-within:ring-[#F97316]">
                  <Search size={16} className="text-slate-400 shrink-0" />
                  <input
                    type="search"
                    value={feedSearchQuery}
                    onFocus={() => setIsSearchFocused(true)}
                    onBlur={() => window.setTimeout(() => setIsSearchFocused(false), 180)}
                    onChange={(e) => setFeedSearchQuery(e.target.value)}
                    placeholder={
                      language === 'sw'
                        ? 'Tafuta watu, mitindo na mawazo'
                        : 'Search people, trends and ideas'
                    }
                    aria-label="Search people, trends and ideas"
                    className="w-full bg-transparent text-sm font-semibold text-white placeholder:text-slate-400 focus:outline-none"
                  />
                  {feedSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setFeedSearchQuery('')}
                      aria-label="Clear search"
                      className="min-w-[30px] min-h-[30px] rounded-full flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>

                {isSearchFocused && feedSearchQuery.trim().length > 0 && (
                  <div className="mt-1.5 rounded-2xl border border-white/15 bg-[#13161F] p-2.5 space-y-2 z-30 relative">
                    {searchMatchingCreators.length > 0 && (
                      <div>
                        <span className="px-2 text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                          {language === 'sw' ? 'Wabunifu' : 'Creators'}
                        </span>
                        <div className="mt-1 space-y-1">
                          {searchMatchingCreators.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setFeedSearchQuery(c.username);
                                setIsSearchFocused(false);
                              }}
                              className="w-full min-h-[44px] px-2.5 py-1.5 rounded-xl hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 text-left transition cursor-pointer"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <Avatar
                                  uid={c.id}
                                  src={getAvatar({ id: c.id, displayName: c.name, photoURL: c.photoURL })}
                                  alt={c.name}
                                  fallbackName={c.name}
                                  size={32}
                                  showStatus={true}
                                />
                                <div className="min-w-0">
                                  <p className="text-xs font-extrabold text-[var(--text-primary)] truncate">
                                    {c.name}
                                  </p>
                                  <p className="text-[11px] font-mono text-[var(--text-secondary)] truncate">
                                    {c.username}
                                  </p>
                                </div>
                              </div>
                              <span className="text-[11px] font-bold text-[var(--accent-primary)]">
                                {language === 'sw' ? 'Tazama' : 'Filter'}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="flex items-center justify-between px-2 pt-1 border-t border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]">
                      <span>
                        {language === 'sw'
                          ? `Inachuja machapisho kwa "${feedSearchQuery.trim()}"`
                          : `Filtering feed for "${feedSearchQuery.trim()}"`}
                      </span>
                      <span className="font-mono font-bold text-[var(--accent-primary)]">
                        {filteredSortedPosts.length}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Section Header, Filter Reset & Quick Refresh button */}
            <div className="flex items-center justify-between gap-2 pb-1 px-1">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-base sm:text-lg font-extrabold text-[var(--text-primary)] tracking-tight truncate">
                  {activeFilter
                    ? `${language === "sw" ? "Matokeo ya" : "Results for"} ${activeFilter}`
                    : feedMode === "following"
                    ? language === "sw"
                      ? "Unaowafuata"
                      : "Following"
                    : feedMode === "local"
                    ? `${activeCountryMeta.flag} ${language === "sw" ? "Hapa Karibu" : "Local Waves"}`
                    : feedMode === "trending"
                    ? language === "sw"
                      ? "Vinavyovuma"
                      : "Trending"
                    : feedMode === "saved"
                    ? language === "sw"
                      ? "Zilizohifadhiwa"
                      : "Saved Waves"
                    : language === "sw"
                    ? "Imeundwa Kwa Ajili Yako"
                    : "Made for you"}
                </h2>
                {activeFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setInternalFilterTag(null);
                      setFeedSearchQuery("");
                    }}
                    className="text-xs font-extrabold text-[var(--accent-primary)] hover:underline cursor-pointer shrink-0"
                  >
                    {language === "sw" ? "Onyesha zote" : "Reset"}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  void loadInitialPosts(true);
                  void loadTrendingCreatorPost();
                }}
                disabled={isRefreshing || isLoading}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#13161F] border border-white/10 text-white text-xs font-bold active:opacity-80 cursor-pointer disabled:opacity-50 shrink-0"
                title={language === "sw" ? "Onyesha upya mlisho" : "Refresh feed"}
              >
                <RefreshCw size={13} className={isRefreshing ? "animate-spin text-[#F97316]" : ""} />
                <span>
                  {isRefreshing
                    ? language === "sw"
                      ? "Inaonyesha..."
                      : "Refreshing..."
                    : language === "sw"
                    ? "Onyesha Upya"
                    : "Refresh"}
                </span>
              </button>
            </div>

            <VideoUploadingFeedPostList />
            <AddToHomeScreenHintCard compact />

            {isLoading && filteredSortedPosts.length === 0 ? (
              <FeedSkeletonList count={3} />
            ) : feedLoadError && filteredSortedPosts.length === 0 ? (
              <ErrorState
                isQuotaExceeded={feedLoadError.isQuota}
                title={language === 'sw' ? 'Imeshindwa kupakia mlisho' : 'Could not load feed'}
                description={feedLoadError.message}
                onRetry={() => loadInitialPosts(true)}
              />
            ) : filteredSortedPosts.length === 0 ? (
              <EmptyState
                icon={isChristmasTheme ? <ChristmasTreeIcon size={32} /> : <KelyxLogo size={32} />}
                title={
                  feedSearchQuery.trim()
                    ? `No posts matching "${feedSearchQuery.trim()}"`
                    : isChristmasTheme
                    ? 'Merry Christmas from Kelyx'
                    : language === 'sw'
                    ? 'Hakuna machapisho bado. Kuwa wa kwanza kuchapisha.'
                    : 'No posts yet. Be the first to post.'
                }
                description={
                  feedSearchQuery.trim()
                    ? 'Try a different keyword or clear your search filter.'
                    : language === 'sw'
                    ? 'Shiriki chapisho au tafuta watu wa kuwafuata.'
                    : 'Share a moment with the community or find people to follow.'
                }
                actionLabel={
                  feedSearchQuery.trim()
                    ? 'Clear Search'
                    : feedMode === 'following'
                    ? 'Find people to follow'
                    : language === 'sw'
                    ? 'Tafuta Watu'
                    : 'Find people to follow'
                }
                onAction={() => {
                  if (feedSearchQuery.trim()) {
                    setFeedSearchQuery('');
                  } else {
                    onNavigateTab?.('directory');
                  }
                }}
              />
            ) : (
              <div className="space-y-4">
                {(() => {
                  const orderedStream = filteredSortedPosts;

                  return orderedStream.map((post) => {
                    const reactionInfo = getReactionData(post);
                    const isHearted = Boolean(
                      reactionInfo.active.heart || reactionInfo.active.like
                    );
                    const primaryLikeCount = Math.max(
                      reactionInfo.counts.heart,
                      reactionInfo.counts.total
                    );
                    const isAuthor = post.authorId === currentUser?.uid;
                    const isFollowingAuthor = Boolean(
                      post.authorId && followedIds.includes(post.authorId)
                    );
                    const cachedAuthor = post.authorId ? getCachedUserProfile(post.authorId) : null;
                    const authorDisplayName =
                      cachedAuthor?.displayName || post.authorName || 'Creator';
                    const authorDisplayPhoto = getAvatar({
                      ...(cachedAuthor || {}),
                      id: post.authorId,
                      displayName: authorDisplayName,
                      photoURL: cachedAuthor?.photoURL || post.authorPhotoURL || post.authorPhoto
                    });

                    const isVideoPost = Boolean(
                      post.videoUrl ||
                        post.hasVideoChunks ||
                        post.type === 'video' ||
                        post.mediaType === 'video'
                    );
                    const photoList = (
                      post.imageUrls && post.imageUrls.length > 0
                        ? post.imageUrls
                        : post.imageUrl
                        ? [post.imageUrl]
                        : !isVideoPost && post.mediaUrl
                        ? [post.mediaUrl]
                        : []
                    )
                      .map((u) => resolveMediaDisplayUrl(u))
                      .filter(Boolean);
                    const isPhotoPost = !isVideoPost && photoList.length > 0;
                    const isTextOnlyPost = !isVideoPost && !isPhotoPost;

                    const activeCarouselIdx = Math.min(
                      Math.max(0, carouselIndices[post.id] || 0),
                      Math.max(0, photoList.length - 1)
                    );
                    const activePhotoUrl = photoList[activeCarouselIdx] || '';
                    const backdropThumbUrl = resolveMediaDisplayUrl(
                      post.thumbnailUrl || post.thumbUrl || photoList[activeCarouselIdx] || ''
                    );

                    const cleanedText = cleanCaption(post.content || post.text || '');
                    const extractedHashtags = Array.from(
                      new Set([
                        ...((post.hashtags || []).map((t) =>
                          t.startsWith('#') ? t : `#${t}`
                        )),
                        ...(cleanedText.match(/#[a-zA-Z0-9_]+/g) || [])
                      ])
                    ).slice(0, 6);
                    const captionWithoutHashtags = cleanedText
                      .replace(/(?:^|\s)#[a-zA-Z0-9_]+/g, ' ')
                      .replace(/\s+/g, ' ')
                      .trim();
                    const isCaptionExpanded = Boolean(expandedFeedCaptions[post.id]);
                    const hasLongCaption =
                      captionWithoutHashtags.length > 90 ||
                      cleanedText.includes('\n');
                    const isLikeLocked = Boolean(pendingLikeIds[`${post.id}_heart`]);
                    const isFollowLocked = Boolean(
                      post.authorId && pendingFollowIds[post.authorId]
                    );

                    const openAuthorProfile = () => {
                      if (!post.authorId) return;
                      window.dispatchEvent(
                        new CustomEvent('wavelink:open-profile', {
                          detail: {
                            userId: post.authorId,
                            username: post.authorUsername
                          }
                        })
                      );
                    };

                    if (isTextOnlyPost) {
                      return (
                        <article
                          key={post.id}
                          data-wave-feed-item="true"
                          data-post-id={post.id}
                          onClick={(e) => handlePostCardClick(e, post, isHearted)}
                          style={{
                            backgroundColor: pickDeterministicColor(post.id, TEXT_POST_BG_COLORS)
                          }}
                          className={`relative rounded-[28px] p-5 border text-white flex flex-col justify-between gap-4 min-h-[210px] overflow-hidden ${
                            highlightedPostId === post.id
                              ? 'border-[#F97316] ring-2 ring-[#F97316]'
                              : 'border-white/10'
                          }`}
                        >
                          <DoubleTapBurstLayer bursts={doubleTapBursts} filterKeyId={post.id} />
                          {/* Top Row: Author + Time + Follow + More */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={openAuthorProfile}
                                className="shrink-0 cursor-pointer"
                                aria-label={`View ${authorDisplayName}'s profile`}
                              >
                                <Avatar
                                  uid={post.authorId}
                                  src={authorDisplayPhoto}
                                  alt={authorDisplayName}
                                  fallbackName={authorDisplayName}
                                  size={36}
                                  showStatus={visibleFeedPostIds.includes(post.id)}
                                  targetProfile={cachedAuthor || undefined}
                                />
                              </button>

                              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                <button
                                  type="button"
                                  onClick={openAuthorProfile}
                                  className="text-left min-w-0 cursor-pointer hover:underline"
                                >
                                  <CrystalBadge
                                    userId={post.authorId}
                                    email={post.authorEmail}
                                    name={authorDisplayName}
                                    highlightedBadgeId={post.authorHighlightedBadgeId}
                                    isBot={post.authorId === SUPPORT_BOT_ID}
                                    size="sm"
                                  />
                                </button>
                                <span className="text-white/70 text-xs">·</span>
                                <span className="text-xs font-semibold text-white/80 whitespace-nowrap">
                                  {formatRelativeTime(post.createdAt)}
                                </span>
                                {post.isBoosted && (
                                  <span className="text-[10px] font-extrabold text-amber-300">
                                    · Boosted
                                  </span>
                                )}
                                {!isAuthor && post.authorId && !isFollowingAuthor && (
                                  <button
                                    type="button"
                                    disabled={isFollowLocked}
                                    onClick={() =>
                                      void handleFollowMember({
                                        id: post.authorId,
                                        displayName: authorDisplayName
                                      })
                                    }
                                    className="ml-1 px-2.5 py-0.5 rounded-full bg-black/25 text-white text-[11px] font-extrabold hover:bg-black/40 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                  >
                                    {language === 'sw' ? 'Fuata' : 'Follow'}
                                  </button>
                                )}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => setActiveGridActionPostId(post.id)}
                              aria-label="More options"
                              title="More options"
                              className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-full bg-black/25 border border-white/15 flex items-center justify-center text-white cursor-pointer shrink-0"
                            >
                              <MoreHorizontal size={18} />
                            </button>
                          </div>

                          {/* Body + Right Round Action Column */}
                          <div className="flex items-end justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-2">
                              <p
                                onClick={() => handleOpenPostDetail(post)}
                                className="text-lg sm:text-xl font-extrabold leading-snug text-white whitespace-pre-wrap break-words cursor-pointer"
                              >
                                {captionWithoutHashtags || cleanedText}
                              </p>

                              {extractedHashtags.length > 0 && (
                                <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5">
                                  {extractedHashtags.map((tag) => (
                                    <button
                                      key={tag}
                                      type="button"
                                      onClick={() => {
                                        setInternalFilterTag(tag);
                                        window.scrollTo({ top: 0, behavior: 'smooth' });
                                      }}
                                      className="text-xs font-bold text-white/85 hover:underline cursor-pointer"
                                    >
                                      {tag}
                                    </button>
                                  ))}
                                </div>
                              )}

                              <button
                                type="button"
                                onClick={() => setActiveCommentsPost(post)}
                                className="text-xs font-semibold text-white/80 hover:text-white cursor-pointer"
                              >
                                {(post.commentsCount || 0) > 0
                                  ? language === 'sw'
                                    ? `Tazama maoni yote ${post.commentsCount}`
                                    : `View all ${post.commentsCount} comment${post.commentsCount === 1 ? '' : 's'}`
                                  : language === 'sw'
                                  ? 'Ongeza maoni...'
                                  : 'Add a comment...'}
                              </button>
                            </div>

                            {/* Small Round Like, Comment & Share Buttons on Right */}
                            <div className="flex flex-col items-center gap-2 shrink-0">
                              <div className="flex flex-col items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={isLikeLocked}
                                  onClick={() => void handleToggleReaction(post, 'heart')}
                                  aria-label={isHearted ? 'Unlike post' : 'Like post'}
                                  className={`w-10 h-10 min-w-[40px] min-h-[40px] rounded-full border flex items-center justify-center cursor-pointer disabled:opacity-60 ${
                                    isHearted
                                      ? 'bg-[#F43F5E] border-[#F43F5E] text-white'
                                      : 'bg-black/25 border-white/20 text-white'
                                  }`}
                                >
                                  <Heart size={18} className={isHearted ? 'fill-white text-white' : ''} />
                                </button>
                                {primaryLikeCount > 0 && (
                                  <span className="text-[11px] font-bold text-white tabular-nums">
                                    {formatCompactNumber(primaryLikeCount)}
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-col items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => setActiveCommentsPost(post)}
                                  aria-label="Open comments"
                                  className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-full bg-black/25 border border-white/20 text-white flex items-center justify-center cursor-pointer"
                                >
                                  <MessageCircle size={18} />
                                </button>
                                {(post.commentsCount || 0) > 0 && (
                                  <span className="text-[11px] font-bold text-white tabular-nums">
                                    {formatCompactNumber(post.commentsCount || 0)}
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-col items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => handleSharePost(post)}
                                  aria-label="Share post"
                                  className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-full bg-black/25 border border-white/20 text-white flex items-center justify-center cursor-pointer"
                                >
                                  <Share2 size={17} />
                                </button>
                                {(post.sharesCount || 0) > 0 && (
                                  <span className="text-[11px] font-bold text-white tabular-nums">
                                    {formatCompactNumber(post.sharesCount || 0)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {post.songPreviewUrl && post.songTitle && (
                            <SongPlayerCard
                              title={post.songTitle}
                              artist={post.songArtist || ''}
                              albumArt={post.songAlbumArt}
                              previewUrl={post.songPreviewUrl}
                              albumName={post.songAlbumName}
                              defaultMuted={false}
                              startTime={post.songStartTime}
                              volume={post.songVolume}
                            />
                          )}
                        </article>
                      );
                    }

                    const isWideFeedVideo =
                      isVideoPost &&
                      Boolean(
                        post.videoWidth &&
                          post.videoHeight &&
                          post.videoWidth > post.videoHeight
                      );

                    return (
                      <div key={post.id} data-wave-feed-item="true" data-post-id={post.id} className="space-y-2">
                        <article
                          onClick={(e) => {
                            if (isVideoPost) {
                              handlePostCardClick(e, post, isHearted);
                            }
                          }}
                          className={`relative w-full ${
                            isWideFeedVideo ? 'aspect-video' : 'aspect-[4/5]'
                          } rounded-[28px] overflow-hidden bg-[#0B101B] border ${
                            highlightedPostId === post.id
                              ? 'border-[#F97316] ring-2 ring-[#F97316]'
                              : 'border-white/10'
                          }`}
                        >
                          <DoubleTapBurstLayer bursts={doubleTapBursts} filterKeyId={post.id} />
                          {/* Full-bleed Photo or Video Media in Fixed 4:5 (tall) or 16:9 (wide) Aspect Ratio */}
                          {isVideoPost && (
                            <SensitiveMediaGate
                              mediaSafety={post.mediaSafety}
                              userProfile={userProfile}
                              className="w-full h-full"
                            >
                              <VideoPlayer
                                postId={post.id}
                                authorId={post.authorId}
                                videoUrl={resolveMediaDisplayUrl(post.videoUrl || post.mediaUrl || '')}
                                hasVideoChunks={post.hasVideoChunks}
                                thumbnailUrl={backdropThumbUrl || undefined}
                                duration={post.duration ?? post.videoDurationSeconds}
                                videoWidth={post.videoWidth}
                                videoHeight={post.videoHeight}
                                aspectRatio={post.aspectRatio}
                                videoDisplayMode={post.videoDisplayMode}
                                showGlassOverlays={false}
                                fullQualityPoster={true}
                                fillCard={true}
                                onOpenAiInfo={() => void handleOpenAiInfo(post)}
                                canDelete={Boolean(
                                  currentUser &&
                                    (isAuthor ||
                                      (post as Post & { uid?: string }).uid === currentUser.uid ||
                                      isAdmin)
                                )}
                                onDelete={() => setPendingDeletePost(post)}
                              />
                            </SensitiveMediaGate>
                          )}

                          {isPhotoPost && (
                            <SensitiveMediaGate
                              mediaSafety={post.mediaSafety}
                              userProfile={userProfile}
                              className="w-full h-full"
                            >
                              <div
                                onClick={(e) => {
                                  if (checkDoubleTap(post.id, e.clientX, e.clientY)) {
                                    triggerDoubleTapBurst(
                                      e.clientX,
                                      e.clientY,
                                      e.currentTarget,
                                      post.id
                                    );
                                    handleDoubleTapLikePost(post, isHearted);
                                    return;
                                  }
                                  setLightboxState({
                                    images: photoList,
                                    initialIndex: activeCarouselIdx,
                                    caption: cleanedText,
                                    authorName: authorDisplayName,
                                    authorUsername: post.authorUsername,
                                    authorPhotoURL: authorDisplayPhoto,
                                    postId: post.id,
                                    isLiked: isHearted,
                                    onDoubleTapLike: () => handleDoubleTapLikePost(post)
                                  });
                                }}
                                className="relative w-full h-full bg-[#13161F] overflow-hidden select-none cursor-pointer"
                              >
                                <img
                                  src={activePhotoUrl}
                                  alt={captionWithoutHashtags || `Photo by ${authorDisplayName}`}
                                  loading="lazy"
                                  decoding="async"
                                  className="w-full h-full object-cover block"
                                />

                                {/* Multi-Photo Carousel Controls */}
                                {photoList.length > 1 && (
                                  <>
                                    <span className="absolute top-3.5 right-3.5 z-20 px-2.5 py-1 rounded-full bg-black/65 border border-white/15 text-white text-[11px] font-mono font-bold">
                                      {activeCarouselIdx + 1}/{photoList.length}
                                    </span>
                                    {activeCarouselIdx > 0 && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setCarouselIndices((prev) => ({
                                            ...prev,
                                            [post.id]: Math.max(0, activeCarouselIdx - 1)
                                          }));
                                        }}
                                        aria-label="Previous photo"
                                        className="absolute left-3 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/65 border border-white/15 text-white flex items-center justify-center cursor-pointer"
                                      >
                                        <ChevronLeft size={18} />
                                      </button>
                                    )}
                                    {activeCarouselIdx < photoList.length - 1 && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setCarouselIndices((prev) => ({
                                            ...prev,
                                            [post.id]: Math.min(
                                              photoList.length - 1,
                                              activeCarouselIdx + 1
                                            )
                                          }));
                                        }}
                                        aria-label="Next photo"
                                        className="absolute right-3 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/65 border border-white/15 text-white flex items-center justify-center cursor-pointer"
                                      >
                                        <ChevronRight size={18} />
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            </SensitiveMediaGate>
                          )}

                          {/* Top-Left "..." More Options Button */}
                          <div className="absolute top-3.5 left-3.5 z-20 flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveGridActionPostId(post.id);
                              }}
                              aria-label="More options"
                              title="More options"
                              className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-full bg-black/65 border border-white/15 flex items-center justify-center text-white cursor-pointer"
                            >
                              <MoreHorizontal size={18} />
                            </button>

                            {isPhotoPost && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleOpenAiInfo(post);
                                }}
                                aria-label="Open WELINK AI info summary"
                                className="min-h-[38px] px-2.5 py-1 rounded-full bg-black/65 border border-white/15 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <Sparkles size={12} className="text-amber-300 shrink-0" />
                                <span>AI info</span>
                              </button>
                            )}
                          </div>

                          {/* Single Simple Soft Dark Fade at Bottom */}
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0 bottom-0 h-[56%] z-10 bg-gradient-to-t from-black/90 via-black/45 to-transparent"
                          />

                          {/* Bottom-Left: Author Name, Relative Time, Caption & Comments */}
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="absolute left-4 right-16 bottom-4 z-20 space-y-1.5"
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-wrap">
                              <button
                                type="button"
                                onClick={openAuthorProfile}
                                className="shrink-0 cursor-pointer"
                                aria-label={`View ${authorDisplayName}'s profile`}
                              >
                                <Avatar
                                  uid={post.authorId}
                                  src={authorDisplayPhoto}
                                  alt={authorDisplayName}
                                  fallbackName={authorDisplayName}
                                  size={32}
                                  showStatus={visibleFeedPostIds.includes(post.id)}
                                  targetProfile={cachedAuthor || undefined}
                                />
                              </button>

                              <button
                                type="button"
                                onClick={openAuthorProfile}
                                className="text-left min-w-0 cursor-pointer hover:underline"
                              >
                                <CrystalBadge
                                  userId={post.authorId}
                                  email={post.authorEmail}
                                  name={authorDisplayName}
                                  highlightedBadgeId={post.authorHighlightedBadgeId}
                                  isBot={post.authorId === SUPPORT_BOT_ID}
                                  size="sm"
                                />
                              </button>

                              <span className="text-white/70 text-xs">·</span>
                              <span className="text-xs font-semibold text-white/80 whitespace-nowrap">
                                {formatRelativeTime(post.createdAt)}
                              </span>

                              {post.isBoosted && (
                                <span className="text-[10px] font-extrabold text-amber-300">
                                  · Boosted
                                </span>
                              )}

                              {!isAuthor && post.authorId && !isFollowingAuthor && (
                                <button
                                  type="button"
                                  disabled={isFollowLocked}
                                  onClick={() =>
                                    void handleFollowMember({
                                      id: post.authorId,
                                      displayName: authorDisplayName
                                    })
                                  }
                                  className="px-2.5 py-0.5 rounded-full bg-[#F97316] text-white text-[11px] font-extrabold disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                >
                                  {language === 'sw' ? 'Fuata' : 'Follow'}
                                </button>
                              )}
                            </div>

                            {captionWithoutHashtags && (
                              <div className="text-sm text-white/95 leading-snug">
                                <p
                                  className={
                                    isCaptionExpanded
                                      ? 'whitespace-pre-wrap break-words'
                                      : 'line-clamp-2 break-words'
                                  }
                                >
                                  {captionWithoutHashtags}
                                </p>
                                {hasLongCaption && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedFeedCaptions((prev) => ({
                                        ...prev,
                                        [post.id]: !prev[post.id]
                                      }))
                                    }
                                    className="text-xs font-bold text-white/75 hover:text-white mt-0.5 cursor-pointer"
                                  >
                                    {isCaptionExpanded
                                      ? language === 'sw'
                                        ? 'ficha'
                                        : 'less'
                                      : language === 'sw'
                                      ? 'zaidi'
                                      : 'more'}
                                  </button>
                                )}
                              </div>
                            )}

                            {extractedHashtags.length > 0 && (
                              <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5">
                                {extractedHashtags.map((tag) => (
                                  <button
                                    key={tag}
                                    type="button"
                                    onClick={() => {
                                      setInternalFilterTag(tag);
                                      window.scrollTo({ top: 0, behavior: 'smooth' });
                                    }}
                                    className="text-xs font-bold text-[#FB923C] hover:underline cursor-pointer"
                                  >
                                    {tag}
                                  </button>
                                ))}
                              </div>
                            )}

                            {(post.commentsCount || 0) > 0 && (
                              <button
                                type="button"
                                onClick={() => setActiveCommentsPost(post)}
                                className="text-xs font-semibold text-white/75 hover:text-white cursor-pointer"
                              >
                                {language === 'sw'
                                  ? `Tazama maoni yote ${post.commentsCount}`
                                  : `View all ${post.commentsCount} comment${post.commentsCount === 1 ? '' : 's'}`}
                              </button>
                            )}
                          </div>

                          {/* Right Side: Like, Comment & Share as Small Round Buttons */}
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="absolute right-3 bottom-4 z-20 flex flex-col items-center gap-2.5"
                          >
                            <div className="flex flex-col items-center gap-0.5">
                              <button
                                type="button"
                                disabled={isLikeLocked}
                                onClick={() => void handleToggleReaction(post, 'heart')}
                                aria-label={isHearted ? 'Unlike post' : 'Like post'}
                                className={`w-10 h-10 min-w-[40px] min-h-[40px] rounded-full border flex items-center justify-center cursor-pointer disabled:opacity-60 ${
                                  isHearted
                                    ? 'bg-[#F43F5E] border-[#F43F5E] text-white'
                                    : 'bg-black/65 border-white/20 text-white'
                                }`}
                              >
                                <Heart size={18} className={isHearted ? 'fill-white text-white' : ''} />
                              </button>
                              {primaryLikeCount > 0 && (
                                <span className="text-[11px] font-bold text-white tabular-nums">
                                  {formatCompactNumber(primaryLikeCount)}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-col items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => setActiveCommentsPost(post)}
                                aria-label="Open comments"
                                className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-full bg-black/65 border border-white/20 text-white flex items-center justify-center cursor-pointer"
                              >
                                <MessageCircle size={18} />
                              </button>
                              {(post.commentsCount || 0) > 0 && (
                                <span className="text-[11px] font-bold text-white tabular-nums">
                                  {formatCompactNumber(post.commentsCount || 0)}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-col items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => handleSharePost(post)}
                                aria-label="Share post"
                                className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-full bg-black/65 border border-white/20 text-white flex items-center justify-center cursor-pointer"
                              >
                                <Share2 size={17} />
                              </button>
                              {(post.sharesCount || 0) > 0 && (
                                <span className="text-[11px] font-bold text-white tabular-nums">
                                  {formatCompactNumber(post.sharesCount || 0)}
                                </span>
                              )}
                            </div>
                          </div>
                        </article>

                        {post.songPreviewUrl && post.songTitle && (
                          <SongPlayerCard
                            title={post.songTitle}
                            artist={post.songArtist || ''}
                            albumArt={post.songAlbumArt}
                            previewUrl={post.songPreviewUrl}
                            albumName={post.songAlbumName}
                            defaultMuted={isVideoPost}
                            startTime={post.songStartTime}
                            volume={post.songVolume}
                          />
                        )}
                      </div>
                    );
                  });
                })()}
              </div>
            )}

            {/* Long-Press Quick Actions Sheet (Preserves AI Info, Tip, Comments, Save, Share, Boost, Hide, Delete, Report) */}
            {activeGridActionPostId &&
              (() => {
                const actionPost =
                  posts.find((p) => p.id === activeGridActionPostId) ||
                  (bestTrendingCreatorPost?.id === activeGridActionPostId
                    ? bestTrendingCreatorPost
                    : null);
                if (!actionPost) return null;
                const isSaved = (userProfile?.savedPostIds || []).includes(actionPost.id);
                const isAuthor = Boolean(
                  currentUser?.uid &&
                    (actionPost.authorId === currentUser.uid ||
                      (actionPost as Post & { uid?: string }).uid === currentUser.uid)
                );
                const canDelete = Boolean(currentUser && (isAuthor || isAdmin));
                return (
                  <div
                    role="dialog"
                    aria-modal="true"
                    onClick={() => setActiveGridActionPostId(null)}
                    className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-3 animate-in fade-in"
                  >
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="w-full max-w-sm rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 space-y-1.5 shadow-2xl"
                    >
                      <div className="flex items-center justify-between pb-2 border-b border-[var(--border-hairline)]">
                        <span className="text-xs font-extrabold text-[var(--text-secondary)] uppercase tracking-wider">
                          {language === "sw" ? "Chaguo za Haraka" : "Quick Actions"}
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveGridActionPostId(null)}
                          className="p-1.5 rounded-full hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)] cursor-pointer"
                        >
                          <X size={15} />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setActiveGridActionPostId(null);
                          void handleOpenAiInfo(actionPost);
                        }}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-[var(--bg-subtle)] flex items-center gap-3 text-sm font-bold text-[var(--text-primary)] cursor-pointer"
                      >
                        <Sparkles size={16} className="text-[#0D9488]" />
                        <span>{language === "sw" ? "Maelezo ya AI" : "AI info"}</span>
                      </button>

                      {!isAuthor && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveGridActionPostId(null);
                            setTippingPost(actionPost);
                          }}
                          className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-[var(--bg-subtle)] flex items-center gap-3 text-sm font-bold text-[var(--text-primary)] cursor-pointer"
                        >
                          <HandCoins size={16} className="text-amber-500" />
                          <span>{language === "sw" ? "Tuma Bakshishi" : "Tip Creator"}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setActiveGridActionPostId(null);
                          setActiveCommentsPost(actionPost);
                        }}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-[var(--bg-subtle)] flex items-center gap-3 text-sm font-bold text-[var(--text-primary)] cursor-pointer"
                      >
                        <MessageCircle size={16} className="text-[#2563EB]" />
                        <span>{language === "sw" ? "Maoni" : "Comments"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          void handleToggleSave(actionPost.id);
                          setActiveGridActionPostId(null);
                        }}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-[var(--bg-subtle)] flex items-center gap-3 text-sm font-bold text-[var(--text-primary)] cursor-pointer"
                      >
                        <Bookmark
                          size={16}
                          className={isSaved ? "fill-amber-400 text-amber-400" : ""}
                        />
                        <span>
                          {isSaved
                            ? language === "sw"
                              ? "Ondoa kwenye Hifadhi"
                              : "Unsave"
                            : language === "sw"
                            ? "Hifadhi"
                            : "Save"}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setActiveGridActionPostId(null);
                          handleSharePost(actionPost);
                        }}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-[var(--bg-subtle)] flex items-center gap-3 text-sm font-bold text-[var(--text-primary)] cursor-pointer"
                      >
                        <Share2 size={16} />
                        <span>{language === "sw" ? "Shiriki" : "Share"}</span>
                      </button>

                      {isAuthor && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveGridActionPostId(null);
                            void handleTogglePinFromFeed(actionPost.id);
                          }}
                          className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-[var(--bg-subtle)] flex items-center gap-3 text-sm font-bold text-[var(--text-primary)] cursor-pointer"
                        >
                          <Pin size={16} className="text-amber-500" />
                          <span>
                            {getEffectivePinnedPostIds(userProfile).includes(actionPost.id)
                              ? language === 'sw'
                                ? 'Ondoa kwenye Wasifu'
                                : 'Unpin from profile'
                              : language === 'sw'
                              ? 'Bandika kwenye Wasifu'
                              : 'Pin to profile'}
                          </span>
                        </button>
                      )}

                      {isAuthor && !actionPost.isBoosted && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveGridActionPostId(null);
                            setBoostingPost(actionPost);
                          }}
                          className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-[var(--bg-subtle)] flex items-center gap-3 text-sm font-bold text-[var(--text-primary)] cursor-pointer"
                        >
                          <Rocket size={16} className="text-amber-500" />
                          <span>{language === "sw" ? "Kuza Chapisho" : "Boost Post"}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleHidePost(actionPost.id)}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-[var(--bg-subtle)] flex items-center gap-3 text-sm font-bold text-[var(--text-primary)] cursor-pointer"
                      >
                        <EyeOff size={16} />
                        <span>{language === "sw" ? "Ficha" : "Hide"}</span>
                      </button>

                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveGridActionPostId(null);
                            setPendingDeletePost(actionPost);
                          }}
                          className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-rose-500/10 flex items-center gap-3 text-sm font-bold text-rose-500 cursor-pointer"
                        >
                          <Trash2 size={16} />
                          <span>{language === "sw" ? "Futa Chapisho" : "Delete"}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setActiveGridActionPostId(null);
                          setReportingPost(actionPost);
                        }}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl hover:bg-rose-500/10 flex items-center gap-3 text-sm font-bold text-rose-500 cursor-pointer"
                      >
                        <Flag size={16} />
                        <span>{language === "sw" ? "Ripoti" : "Report"}</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

            {/* Unified Infinite Scroll Trigger & Load More Button (appends to the SAME UnifiedPostCard grid) */}
            <div ref={loadMoreTriggerRef} className="py-6 flex flex-col items-center justify-center gap-2">
              {isLoadingMore && (
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
                  <RefreshCw size={14} className="animate-spin text-[var(--accent-secondary)]" />
                  <span>
                    {language === "sw"
                      ? "Inapakia machapisho 12 zaidi..."
                      : "Loading 12 more waves..."}
                  </span>
                </div>
              )}
              {!hasMorePosts && posts.length > 0 && (
                <div className="text-center py-2 text-xs text-[var(--text-secondary)] font-medium">
                  {language === "sw"
                    ? "Umeona machapisho yote ya hivi karibuni ✨"
                    : "You are all caught up ✨"}
                </div>
              )}
              {hasMorePosts && !isLoadingMore && (
                <button
                  type="button"
                  onClick={loadMorePosts}
                  className="min-h-[42px] px-5 py-2 rounded-full bg-[#13161F] border border-white/10 hover:border-[#F97316] text-white text-xs font-extrabold active:scale-95 cursor-pointer"
                >
                  {language === "sw" ? "Pakia Zaidi (12 Zaidi)" : "Load More Waves"}
                </button>
              )}
            </div>
          </section>

          {/* Legal Footer for Privacy, Terms & Refund policies */}
          <LegalFooter className="mt-6" />
            </>
          )}
        </div>

        {/* Right Sidebar: 3rd Column on Desktop (Trending, Weekly Challenge, Suggested Creators) */}
        <RightSidebar
          onNavigateTab={(tab) => onNavigateTab && onNavigateTab(tab as any)}
          onSelectHashtag={(tag) => setInternalFilterTag(tag)}
          onJoinChallenge={() => {
            onNavigateTab?.('studio');
          }}
        />
      </div>

      {/* Creator Tipping Modal */}
      {tippingPost && (
        <CreatorTipModal
          post={tippingPost}
          isOpen={true}
          onClose={() => setTippingPost(null)}
          onSuccess={() => {
            // refresh or keep
          }}
        />
      )}

      {/* Post Boost Modal */}
      {boostingPost && (
        <PostBoostModal
          post={boostingPost}
          isOpen={true}
          onClose={() => setBoostingPost(null)}
          onSuccess={() => {
            // refresh or keep
          }}
        />
      )}

      {/* Layer 4 Report, Mute & Block Modal */}
      <ReportContentModal
        isOpen={Boolean(reportingPost)}
        target={
          reportingPost
            ? {
                targetType: reportingPost.mediaType === 'video' ? 'reel' : 'post',
                targetId: reportingPost.id,
                targetAuthorId: reportingPost.authorId,
                targetAuthorName: reportingPost.authorName,
                postId: reportingPost.id,
                targetSummary: reportingPost.content || reportingPost.authorName
              }
            : null
        }
        currentUid={currentUser?.uid}
        isAuthorBlocked={Boolean(reportingPost && blockedIds.includes(reportingPost.authorId))}
        isAuthorMuted={Boolean(reportingPost && mutedIds.includes(reportingPost.authorId))}
        onClose={() => setReportingPost(null)}
        onReportSubmitted={(res) => {
          setPostNotice({ type: 'success', text: res.message });
          setTimeout(() => setPostNotice(null), 5000);
        }}
        onMuteChanged={(_, muted) => {
          setPostNotice({
            type: 'success',
            text: muted ? 'User muted. Their posts will no longer appear in your feed.' : 'User unmuted.'
          });
          setTimeout(() => setPostNotice(null), 4000);
        }}
        onBlockChanged={(_, blocked) => {
          setPostNotice({
            type: 'success',
            text: blocked ? 'User blocked.' : 'User unblocked.'
          });
          setTimeout(() => setPostNotice(null), 4000);
        }}
      />

      {/* Post Detail Reader Modal with Top Visual Reading Progress Bar */}
      {focusedPost && (
        <div
          className="fixed inset-0 z-[80] bg-slate-950/75 flex items-center justify-center p-3 sm:p-5"
          onClick={() => setFocusedPost(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[88dvh] bg-[var(--bg-surface)] text-[var(--text-primary)] rounded-3xl border border-[var(--border-hairline)] shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top Visual Reading Progress Bar for Post Detail View */}
            <div className="w-full h-1.5 bg-[var(--bg-subtle)] overflow-hidden shrink-0">
              <div
                className="h-full bg-gradient-to-r from-[#2563EB] via-[#0D9488] to-[#10B981] transition-all duration-150"
                style={{ width: `${detailReadProgress}%` }}
              />
            </div>

            {/* Reader Modal Header */}
            <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3 shrink-0 bg-[var(--bg-subtle)]/60">
              <div className="flex items-center gap-2.5 min-w-0">
                <Eye size={16} className="text-[#2563EB] shrink-0" />
                <span className="text-xs font-extrabold text-[var(--text-primary)] truncate">
                  Wave Reader • {focusedPost.authorName}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-blue-500/15 text-[#2563EB] dark:text-blue-400 font-mono font-bold text-[11px]">
                  {detailReadProgress}% read
                </span>
              </div>
              <button
                type="button"
                onClick={() => setFocusedPost(null)}
                className="p-1.5 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition"
                title="Close Reader"
              >
                <X size={18} />
              </button>
            </div>

            {/* Scrollable Post Detail & Thread Content */}
            <div
              onScroll={(e) => {
                const el = e.currentTarget;
                const maxScroll = el.scrollHeight - el.clientHeight;
                if (maxScroll <= 4) {
                  setDetailReadProgress(100);
                } else {
                  const pct = Math.min(100, Math.max(10, Math.round((el.scrollTop / maxScroll) * 100)));
                  setDetailReadProgress(pct);
                }
              }}
              className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center gap-3">
                <Avatar
                  uid={focusedPost.authorId}
                  src={getAvatar({ id: focusedPost.authorId, displayName: focusedPost.authorName, photoURL: focusedPost.authorPhotoURL })}
                  alt={focusedPost.authorName}
                  fallbackName={focusedPost.authorName}
                  size={44}
                  showStatus={true}
                  onlyWhenVisible={false}
                  ringClassName="ring-2 ring-[#2563EB]/20"
                />
                <div>
                  <CrystalBadge
                    userId={focusedPost.authorId}
                    email={focusedPost.authorEmail}
                    name={focusedPost.authorName}
                    highlightedBadgeId={focusedPost.authorHighlightedBadgeId}
                    isBot={focusedPost.authorId === SUPPORT_BOT_ID}
                    size="md"
                  />
                  <div className="text-xs text-[var(--text-secondary)] font-mono mt-0.5">
                    {new Date(focusedPost.createdAt).toLocaleString()}
                  </div>
                </div>
              </div>

              {cleanCaption(focusedPost.content) && (
                <PostBody
                  postId={focusedPost.id}
                  authorId={focusedPost.authorId}
                  content={focusedPost.content}
                  authorName={focusedPost.authorName}
                  createdAt={focusedPost.createdAt}
                  isEdited={focusedPost.isEdited}
                  isSaved={(userProfile?.savedPostIds || []).includes(focusedPost.id)}
                  onToggleSave={handleToggleSave}
                  onSaveContent={(newContent) => {
                    setFocusedPost((prev) => (prev ? { ...prev, content: newContent, isEdited: true } : null));
                    setPosts((prev) =>
                      prev.map((p) => (p.id === focusedPost.id ? { ...p, content: newContent, isEdited: true } : p))
                    );
                  }}
                  className="mb-4"
                  textClassName="text-[var(--text-primary)]"
                />
              )}

              {(focusedPost.videoUrl || focusedPost.hasVideoChunks || focusedPost.mediaType === 'video') && (
                <VideoPlayer
                  postId={focusedPost.id}
                  videoUrl={focusedPost.videoUrl}
                  hasVideoChunks={focusedPost.hasVideoChunks}
                  thumbnailUrl={focusedPost.thumbnailUrl || focusedPost.imageUrl}
                  duration={focusedPost.duration ?? focusedPost.videoDurationSeconds}
                  videoWidth={focusedPost.videoWidth}
                  videoHeight={focusedPost.videoHeight}
                  aspectRatio={focusedPost.aspectRatio}
                  videoDisplayMode={focusedPost.videoDisplayMode}
                  canDelete={Boolean(
                    currentUser &&
                      (focusedPost.authorId === currentUser.uid ||
                        (focusedPost as Post & { uid?: string }).uid === currentUser.uid ||
                        isAdmin)
                  )}
                  onDelete={() => setPendingDeletePost(focusedPost)}
                />
              )}

              {(focusedPost.imageUrl || (focusedPost.imageUrls && focusedPost.imageUrls.length > 0)) && !focusedPost.videoUrl && !focusedPost.hasVideoChunks && focusedPost.mediaType !== 'video' && (
                <div
                  onClick={() => {
                    const imgs =
                      focusedPost.imageUrls && focusedPost.imageUrls.length > 0
                        ? focusedPost.imageUrls
                        : focusedPost.imageUrl
                        ? [focusedPost.imageUrl]
                        : [];
                    if (imgs.length > 0) {
                      setLightboxState({
                        images: imgs,
                        initialIndex: 0,
                        caption: cleanCaption(focusedPost.content),
                        authorName: focusedPost.authorName,
                        authorUsername: focusedPost.authorUsername,
                        authorPhotoURL: focusedPost.authorPhotoURL
                      });
                    }
                  }}
                  className="rounded-2xl overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-subtle)] cursor-zoom-in group"
                >
                  <img
                    src={focusedPost.imageUrls?.[0] || focusedPost.imageUrl}
                    alt="Post media"
                    loading="lazy"
                    className="w-full h-auto max-h-[480px] object-contain mx-auto transition-transform duration-300 group-hover:scale-[1.01]"
                  />
                </div>
              )}

              {focusedPost.songPreviewUrl && focusedPost.songTitle && (
                <SongPlayerCard
                  title={focusedPost.songTitle}
                  artist={focusedPost.songArtist || ''}
                  albumArt={focusedPost.songAlbumArt}
                  previewUrl={focusedPost.songPreviewUrl}
                  albumName={focusedPost.songAlbumName}
                  defaultMuted={Boolean(
                    focusedPost.videoUrl ||
                      focusedPost.hasVideoChunks ||
                      focusedPost.mediaType === 'video'
                  )}
                  startTime={focusedPost.songStartTime}
                  volume={focusedPost.songVolume}
                />
              )}

              {/* Full Interactive Action Bar inside Detail Modal (Like, Comment, AI Info, Tip, Save, Share, Download) */}
              {(() => {
                const liveFocused = posts.find((p) => p.id === focusedPost.id) || focusedPost;
                const rData = getReactionData(liveFocused);
                const isLikedAny = rData.active.heart || rData.active.like || rData.active.fire;
                const totalLikes = rData.counts.heart + rData.counts.like + rData.counts.fire;
                const isSaved = (userProfile?.savedPostIds || []).includes(liveFocused.id);
                const isAuthor = liveFocused.authorId === currentUser?.uid;
                return (
                  <div className="flex items-center justify-between py-2.5 border-y border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-secondary)] flex-wrap gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => void handleToggleReaction(liveFocused, 'heart')}
                        className={`flex items-center gap-1.5 py-1.5 px-3 rounded-xl font-bold transition active:scale-95 cursor-pointer ${
                          isLikedAny
                            ? 'bg-rose-500/15 text-rose-500 border border-rose-500/30'
                            : 'hover:bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                        }`}
                      >
                        <Heart size={14} className={isLikedAny ? 'fill-current' : ''} />
                        <span className="font-mono">{totalLikes}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleToggleSave(liveFocused.id)}
                        className={`flex items-center gap-1.5 py-1.5 px-3 rounded-xl font-bold transition active:scale-95 cursor-pointer ${
                          isSaved
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30'
                            : 'hover:bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                        }`}
                      >
                        <Bookmark size={14} className={isSaved ? 'fill-current' : ''} />
                        <span>{isSaved ? 'Saved' : 'Save'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleOpenAiInfo(liveFocused)}
                        className="flex items-center gap-1.5 py-1.5 px-3 rounded-xl bg-blue-500/12 hover:bg-blue-500/20 text-[#2563EB] dark:text-blue-400 font-bold transition active:scale-95 cursor-pointer"
                      >
                        <Sparkles size={14} className="text-[#0D9488]" />
                        <span>AI info</span>
                      </button>

                      {!isAuthor && (
                        <button
                          type="button"
                          onClick={() => setTippingPost(liveFocused)}
                          className="flex items-center gap-1.5 py-1.5 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 font-bold transition active:scale-95 cursor-pointer"
                        >
                          <HandCoins size={14} />
                          <span>Tip</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleDownloadPost(liveFocused)}
                        className="flex items-center gap-1.5 py-1.5 px-3 rounded-xl hover:bg-[var(--bg-subtle)] text-[var(--text-primary)] transition active:scale-95 cursor-pointer"
                        title="Download post image or text"
                      >
                        <Download size={14} />
                        <span>Download</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSharePost(liveFocused)}
                        className="flex items-center gap-1.5 py-1.5 px-3 rounded-xl hover:bg-[var(--bg-subtle)] text-[#2563EB] dark:text-blue-400 font-bold transition active:scale-95 cursor-pointer"
                        title="Share wave"
                      >
                        <Share2 size={14} />
                        <span>Share</span>
                      </button>
                      {Boolean(currentUser && (isAuthor || isAdmin)) && (
                        <button
                          type="button"
                          onClick={() => setPendingDeletePost(liveFocused)}
                          className="flex items-center gap-1.5 py-1.5 px-3 rounded-xl hover:bg-rose-500/10 text-rose-500 font-bold transition active:scale-95 cursor-pointer"
                          title={language === 'sw' ? 'Futa Chapisho' : 'Delete Post'}
                        >
                          <Trash2 size={14} />
                          <span>{language === 'sw' ? 'Futa' : 'Delete'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                  Replies ({(commentsMap[focusedPost.id] || []).length})
                </h4>
                {/* Reply input directly inside Post Detail Modal */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={commentInput[focusedPost.id] || ''}
                    onChange={(e) =>
                      setCommentInput((prev) => ({ ...prev, [focusedPost.id]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleAddComment(focusedPost.id);
                    }}
                    placeholder={language === 'sw' ? 'Andika maoni mazuri...' : 'Write a warm comment...'}
                    className="flex-1 px-3.5 py-2 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-xs text-[var(--text-primary)] placeholder-[var(--text-secondary)]/70 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddComment(focusedPost.id)}
                    disabled={!commentInput[focusedPost.id]?.trim()}
                    className="p-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-40 text-white transition cursor-pointer"
                  >
                    <Send size={14} />
                  </button>
                </div>
                {(commentsMap[focusedPost.id] || []).length === 0 ? (
                  <p className="text-xs text-[var(--text-secondary)] italic">No replies yet on this wave.</p>
                ) : (
                  <div className="space-y-2.5">
                    {(commentsMap[focusedPost.id] || []).map((comment) => (
                      <div
                        key={comment.id}
                        className="flex items-start gap-2.5 p-3 rounded-2xl bg-[var(--bg-subtle)] text-xs"
                      >
                        <Avatar
                          uid={comment.authorId}
                          src={getAvatar({ id: comment.authorId, displayName: comment.authorName, photoURL: comment.authorPhotoURL })}
                          alt={comment.authorName}
                          fallbackName={comment.authorName}
                          size={28}
                          showStatus={true}
                          className="mt-0.5"
                        />
                        <div className="flex-1">
                          <div className="flex items-center justify-between">
                            <CrystalBadge
                              userId={comment.authorId}
                              email={comment.authorEmail}
                              name={comment.authorName}
                              highlightedBadgeId={comment.authorHighlightedBadgeId}
                              size="sm"
                            />
                            <span className="text-[10px] text-[var(--text-secondary)] font-mono inline-flex items-center gap-1">
                              {comment.clientStatus === 'sending' || comment.id.startsWith('temp_') ? (
                                <span className="text-sky-500 font-bold">Sending...</span>
                              ) : confirmedInlineCommentIds[comment.id] ? (
                                <span className="text-emerald-500 font-bold">Sent</span>
                              ) : (
                                new Date(comment.createdAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit'
                                })
                              )}
                            </span>
                          </div>
                          <p className="mt-1 text-[var(--text-primary)] leading-relaxed">{comment.content}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notice for Download & Share actions */}
      {toastNotice && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-2xl shadow-xl text-xs font-bold transition-all transform animate-in fade-in slide-in-from-bottom-2 ${
            toastNotice.type === 'error'
              ? 'bg-rose-600 text-white shadow-rose-900/20'
              : 'bg-slate-900 text-white shadow-slate-900/30'
          }`}
        >
          {toastNotice.type === 'error' ? (
            <X size={15} className="shrink-0 text-rose-200" />
          ) : (
            <Check size={15} className="shrink-0 text-emerald-400" />
          )}
          <span>{toastNotice.message}</span>
        </div>
      )}
      {/* Frosted-Glass WELINK AI Info Sheet (Loaded ONLY on tap, zero Firestore reads) */}
      {activeAiInfoPost && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="WELINK AI Wave Summary"
          onClick={() => setActiveAiInfoPost(null)}
          className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 animate-in fade-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="wavelink-share-sheet w-full sm:max-w-md rounded-t-[28px] sm:rounded-[28px] p-5 space-y-4 border border-white/25 shadow-2xl"
            style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom, 0px))' }}
          >
            <div className="wavelink-sheet-drag-handle sm:hidden" />

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-[#2563EB] to-[#0D9488] text-white flex items-center justify-center shadow-sm shrink-0">
                  <Sparkles size={16} />
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#0D9488] block">
                    WELINK AI · Wave Insight
                  </span>
                  <h3 className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] truncate">
                    {activeAiInfoPost.authorName}
                  </h3>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveAiInfoPost(null)}
                aria-label="Close AI info"
                className="w-9 h-9 min-w-[36px] min-h-[36px] rounded-full bg-slate-200/70 dark:bg-white/10 text-[var(--text-primary)] flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* AI Summary Card */}
            <div className="p-3.5 rounded-2xl bg-white/65 dark:bg-white/10 border border-white/40 dark:border-white/15 space-y-2.5">
              {aiInfoSummaryMap[activeAiInfoPost.id]?.loading ? (
                <div className="flex items-center gap-2.5 py-3 text-xs font-bold text-[var(--text-secondary)]">
                  <RefreshCw size={15} className="animate-spin text-[#2563EB]" />
                  <span>
                    {language === 'sw'
                      ? 'WELINK AI inatayarisha muhtasari wa chapisho...'
                      : 'WELINK AI is summarizing this wave...'}
                  </span>
                </div>
              ) : (
                <p className="text-sm text-[var(--text-primary)] leading-relaxed font-medium">
                  {aiInfoSummaryMap[activeAiInfoPost.id]?.text ||
                    activeAiInfoPost.content ||
                    (language === 'sw'
                      ? `Chapisho la ${activeAiInfoPost.authorName} kwenye WaveLink.`
                      : `Wave shared by ${activeAiInfoPost.authorName} on WaveLink.`)}
                </p>
              )}

              {/* Hashtag Glass Chips */}
              {(aiInfoSummaryMap[activeAiInfoPost.id]?.tags || []).length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap pt-1">
                  {(aiInfoSummaryMap[activeAiInfoPost.id]?.tags || []).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        setActiveAiInfoPost(null);
                        setInternalFilterTag(tag);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="wavelink-glass-chip px-2.5 py-0.5 rounded-full text-xs font-bold text-[#2563EB] dark:text-sky-300 transition-transform active:scale-95 cursor-pointer"
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Quick Stats Pill Row matching the reference right-hand card */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="wavelink-glass-action-pill px-3 py-1 rounded-full text-xs font-extrabold">
                  ❤️ {getReactionData(activeAiInfoPost).counts.total.toLocaleString()} Likes
                </span>
                <span className="wavelink-glass-action-pill px-3 py-1 rounded-full text-xs font-extrabold">
                  💬 {(activeAiInfoPost.commentsCount || 0).toLocaleString()} Comments
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  const target = activeAiInfoPost;
                  setActiveAiInfoPost(null);
                  window.dispatchEvent(
                    new CustomEvent('wavelink:open-profile', {
                      detail: { userId: target.authorId, username: target.authorUsername },
                    })
                  );
                }}
                className="px-3.5 py-1.5 rounded-full bg-gradient-to-r from-[#2563EB] to-[#0D9488] text-white text-xs font-extrabold shadow-xs transition-transform active:scale-95 cursor-pointer"
              >
                {language === 'sw' ? 'Tazama Wasifu' : 'View Profile'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Frosted-Glass Comments Sheet (Mobile Bottom Sheet / Desktop Right-Side Panel) */}
      <CommentsSheet
        post={activeCommentsPost}
        isOpen={Boolean(activeCommentsPost)}
        onClose={() => setActiveCommentsPost(null)}
        onCommentCountChange={handleCommentCountChange}
      />

      {/* Frosted-Glass Share Sheet (Mobile Bottom Sheet / Desktop Centered Modal) */}
      <ShareSheet
        post={activeSharePost}
        isOpen={Boolean(activeSharePost)}
        onClose={() => setActiveSharePost(null)}
        onShareCountChange={handleShareCountChange}
      />

      {/* Full-Screen Pinch-to-Zoom Image Lightbox Viewer */}
      <ImageLightboxModal
        lightbox={lightboxState}
        onClose={() => setLightboxState(null)}
      />

      {/* In-app Permanent Delete Confirmation Dialog */}
      <ConfirmDeleteModal
        isOpen={Boolean(pendingDeletePost)}
        title={
          pendingDeletePost?.type === 'video' || pendingDeletePost?.mediaType === 'video'
            ? language === 'sw'
              ? 'Futa video kabisa?'
              : 'Delete video permanently?'
            : language === 'sw'
            ? 'Futa chapisho kabisa?'
            : 'Delete post permanently?'
        }
        description={
          language === 'sw'
            ? 'Hatua hii haiwezi kubatilishwa. Chapisho, maoni, likes, nakala ya Reels, na faili ya media vitafutwa kabisa.'
            : 'This action cannot be undone. The post, its comments, likes, any Reels copy, and media file will be permanently removed.'
        }
        confirmLabel={language === 'sw' ? 'Futa kabisa' : 'Delete permanently'}
        cancelLabel={language === 'sw' ? 'Ghairi' : 'Cancel'}
        isDeleting={isDeletingPost}
        onCancel={() => {
          if (!isDeletingPost) setPendingDeletePost(null);
        }}
        onConfirm={handleConfirmDeletePost}
      />
    </div>
  );
};

