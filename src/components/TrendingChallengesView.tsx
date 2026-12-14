import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { db, isFirestoreQuotaError } from '../firebase';
import { ChallengesSkeleton, EmptyState, ErrorState, emitAppToast } from './ui';
import {
  collection,
  query,
  orderBy,
  limit,
  getDocs,
  getDoc,
  doc,
} from 'firebase/firestore';
import {
  Post,
  CreatorChallenge,
  ChallengeEntry,
  ChallengeParticipant,
  ChallengeWinner,
  CreatorSpotlight,
  Announcement,
  CustomBadge,
} from '../types';
import { QuotaExceededBanner } from './QuotaExceededBanner';
import { WinnersWallView } from './WinnersWallView';
import { AdminChallengesManager } from './AdminChallengesManager';
import { BadgeIconGlyph } from './BadgeIconGlyph';
import {
  enterPostIntoChallenge,
  fetchChallengeEntriesPage,
  fetchChallengesCached,
  fetchCustomBadgesCached,
  formatCountdownParts,
  getChallengeNormalizedStatus,
  getChallengePrizeDisplay,
  joinChallenge,
  reportChallengeEntry,
  resolveUnifiedBadge,
  voteOnChallengeEntry,
} from '../services/challengesService';
import { savePostDocument } from '../services/postService';
import { uploadImageToCloudinary, uploadSparkVideoToStorage } from '../utils/mediaStorage';
import {
  DEFAULT_CREATOR_SPOTLIGHT,
  getAfricanCountryMeta,
  formatEventInViewerLocalTime,
} from '../utils/africanCultureConfig';
import { buildChallengeEntryWhatsAppUrl } from '../utils/whatsappShare';
import {
  Award,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Crown,
  Dices,
  ExternalLink,
  FileText,
  Flag,
  Flame,
  Gift,
  Hash,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Settings,
  Share2,
  ShieldCheck,
  Sparkles,
  ThumbsUp,
  TrendingUp,
  Trophy,
  Upload,
  UserCheck,
  Users,
  Video,
  X,
} from 'lucide-react';

interface TrendingChallengesViewProps {
  onSelectHashtag?: (hashtag: string) => void;
  onJoinChallengeWithTag?: (hashtag: string) => void;
  onJoinChallenge?: (challenge: CreatorChallenge) => void;
  onViewProfile?: (userId: string) => void;
  onOpenAdminPanel?: () => void;
}

const DEFAULT_WEEKLY_CHALLENGES: CreatorChallenge[] = [
  {
    id: 'challenge_weekly_default_1',
    title: 'Best Campus & Daily Hustle Moment',
    theme: 'Best Campus & Daily Hustle Moment',
    themeSw: 'Wakati Bora wa Chuo au Mihangaiko ya Kila Siku',
    hashtag: '#WaveHustleTZ',
    description:
      'Share a photo or short video showing your daily hustle, creative work, or campus life! Collect votes from the community to win.',
    rules:
      '1. Post an original photo or video.\n2. Keep it family-friendly and positive.\n3. One vote per person per entry.',
    type: 'any',
    whoCanJoin: 'everyone',
    winnerSelectionMode: 'most_votes',
    prizeType: 'both',
    prizePoints: 500,
    prizeLabel: '500 WavePoints + Challenge Champion Badge',
    maxEntriesPerUser: 2,
    startDate: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    endDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
    deadline: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
    status: 'open',
    participantsCount: 1,
    entriesCount: 0,
    votesCount: 0,
    createdBy: 'admin',
    createdByName: 'WaveLink Host',
    createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
  },
];

// Client-side rate limit helper against spam shares/reactions per post per user (preserved for backward compatibility)
const MAX_SHARES_PER_POST_PER_DAY = 3;

export function canUserCountShareForLeaderboard(userId: string, postId: string): boolean {
  if (typeof window === 'undefined' || !userId || !postId) return false;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const key = `wavelink_share_limit_${today}_${userId}_${postId}`;
    const current = parseInt(localStorage.getItem(key) || '0', 10);
    if (current >= MAX_SHARES_PER_POST_PER_DAY) {
      return false;
    }
    localStorage.setItem(key, String(current + 1));
    return true;
  } catch {
    return true;
  }
}

export function computeAntiSpamPostScore(post: Post): {
  uniqueReactions: number;
  verifiedShares: number;
  comments: number;
  totalScore: number;
} {
  const uniqueReactorIds = new Set<string>();
  if (Array.isArray(post.likes)) {
    post.likes.forEach((uid) => {
      if (uid && uid !== post.authorId) uniqueReactorIds.add(uid);
    });
  }
  if (post.reactions && typeof post.reactions === 'object') {
    Object.values(post.reactions).forEach((arr) => {
      if (Array.isArray(arr)) {
        arr.forEach((uid) => {
          if (uid && uid !== post.authorId) uniqueReactorIds.add(uid);
        });
      }
    });
  }
  const fallbackReactions = Math.min(
    post.likesCount || 0,
    Math.max(uniqueReactorIds.size, Math.min(50, post.likesCount || 0))
  );
  const uniqueReactions = uniqueReactorIds.size > 0 ? uniqueReactorIds.size : fallbackReactions;
  const verifiedShares = Math.min(post.sharesCount || 0, uniqueReactions * 2 + 5);
  const comments = Math.min(post.commentsCount || 0, uniqueReactions * 3 + 10);
  const totalScore = uniqueReactions * 3 + comments * 2 + verifiedShares * 2;
  return { uniqueReactions, verifiedShares, comments, totalScore };
}

export const TrendingChallengesView: React.FC<TrendingChallengesViewProps> = ({
  onSelectHashtag,
  onJoinChallengeWithTag,
  onJoinChallenge,
  onViewProfile,
}) => {
  const { currentUser: user, userProfile, isSuperAdmin } = useAuth();
  const { language } = useLanguage();
  const isSwahili = language === 'sw';

  const isHostOrAdmin = useMemo(() => {
    if (!user) return false;
    if (isSuperAdmin) return true;
    const role = String(userProfile?.role || '').toLowerCase();
    return (
      role === 'admin' ||
      role === 'super_admin' ||
      role === 'subadmin' ||
      role === 'moderator' ||
      Boolean(userProfile?.isSubAdmin) ||
      Boolean(userProfile?.isModerator)
    );
  }, [user, userProfile, isSuperAdmin]);

  // Top-level view mode: Challenge Page vs Host Control Panel
  const [showHostPanel, setShowHostPanel] = useState(false);

  // Challenges & Badges state
  const [challenges, setChallenges] = useState<CreatorChallenge[]>(DEFAULT_WEEKLY_CHALLENGES);
  const [customBadges, setCustomBadges] = useState<CustomBadge[]>([]);
  const [selectedChallengeId, setSelectedChallengeId] = useState<string>('');
  const [loadingChallenges, setLoadingChallenges] = useState(true);

  // Tabs inside Challenge Page: Entries | Rules | Winners | Community
  const [activeTab, setActiveTab] = useState<'entries' | 'rules' | 'winners' | 'community'>('entries');

  // Paginated Entries & Viewer Participation/Voting State
  const [entries, setEntries] = useState<ChallengeEntry[]>([]);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [entriesSort, setEntriesSort] = useState<'votes' | 'newest'>('votes');
  const [entriesOffset, setEntriesOffset] = useState(0);
  const [entriesHasMore, setEntriesHasMore] = useState(false);
  const [myParticipant, setMyParticipant] = useState<ChallengeParticipant | null>(null);
  const [votedEntryIds, setVotedEntryIds] = useState<Set<string>>(new Set());
  const [votingEntryId, setVotingEntryId] = useState<string | null>(null);
  const [voteFeedbackByEntryId, setVoteFeedbackByEntryId] = useState<
    Record<string, { type: 'success' | 'error' | 'info'; text: string }>
  >({});

  // Joining & Quick Entry Modal State
  const [joiningBusy, setJoiningBusy] = useState(false);
  const [showQuickEntryModal, setShowQuickEntryModal] = useState(false);
  const [entryCaption, setEntryCaption] = useState('');
  const [entryMediaUrl, setEntryMediaUrl] = useState('');
  const [entryMediaType, setEntryMediaType] = useState<'image' | 'video' | 'none'>('none');
  const [uploadingEntryMedia, setUploadingEntryMedia] = useState(false);
  const [submittingEntry, setSubmittingEntry] = useState(false);

  // Report Entry Modal State
  const [reportTargetEntry, setReportTargetEntry] = useState<ChallengeEntry | null>(null);
  const [reportReason, setReportReason] = useState('Off-topic or breaks challenge rules');
  const [submittingReport, setSubmittingReport] = useState(false);

  // Toast / Inline Status Message
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [challengesError, setChallengesError] = useState<{ message: string; isQuota: boolean } | null>(null);
  const [entriesError, setEntriesError] = useState<{ message: string; isQuota: boolean } | null>(null);

  // One-time Confetti State for Ended Challenges with a Winner
  const [showWinnerConfetti, setShowWinnerConfetti] = useState(false);

  // Winners Wall Modal
  const [winnersWallChallenge, setWinnersWallChallenge] = useState<CreatorChallenge | null>(null);

  // Community & Trending Secondary Data (loaded lazily only when Community tab is opened)
  const [trendingHashtags, setTrendingHashtags] = useState<Array<{ tag: string; count: number }>>([]);
  const [spotlight, setSpotlight] = useState<CreatorSpotlight>(DEFAULT_CREATOR_SPOTLIGHT);
  const [communityEvents, setCommunityEvents] = useState<Announcement[]>([]);
  const [communityLoaded, setCommunityLoaded] = useState(false);

  const myEntryCardRef = useRef<HTMLDivElement | null>(null);

  const selectedChallenge = useMemo(() => {
    if (challenges.length === 0) return DEFAULT_WEEKLY_CHALLENGES[0];
    if (selectedChallengeId) {
      const found = challenges.find((c) => c.id === selectedChallengeId);
      if (found) return found;
    }
    const openOrVoting = challenges.find((c) => {
      const st = getChallengeNormalizedStatus(c);
      return st === 'open' || st === 'voting';
    });
    return openOrVoting || challenges[0];
  }, [challenges, selectedChallengeId]);

  // Live countdown ticker
  const endIso = selectedChallenge?.endDate || selectedChallenge?.deadline;
  const [countdown, setCountdown] = useState(() => formatCountdownParts(endIso));
  useEffect(() => {
    setCountdown(formatCountdownParts(endIso));
    if (!endIso) return;
    const timer = window.setInterval(() => {
      setCountdown(formatCountdownParts(endIso));
    }, 30000);
    return () => window.clearInterval(timer);
  }, [endIso]);

  // Load challenges & badges from 5-min cache (low Firestore reads)
  const loadChallengesAndBadges = useCallback(async (force = false) => {
    setLoadingChallenges(true);
    setChallengesError(null);
    try {
      const [chList, bList] = await Promise.all([
        fetchChallengesCached(force),
        fetchCustomBadgesCached(force),
      ]);
      if (chList.length > 0) {
        setChallenges(chList);
        setSelectedChallengeId((prev) => {
          if (prev && chList.some((c) => c.id === prev)) return prev;
          const active = chList.find((c) => {
            const st = getChallengeNormalizedStatus(c);
            return st === 'open' || st === 'voting';
          });
          return (active || chList[0]).id;
        });
      }
      setCustomBadges(bList);
    } catch (err: any) {
      const quota = isFirestoreQuotaError(err);
      setChallengesError({
        isQuota: quota,
        message: quota
          ? 'WaveLink hit its temporary database limit. Wait a moment and tap Retry.'
          : err?.message || 'Could not load weekly challenges.',
      });
    } finally {
      setLoadingChallenges(false);
    }
  }, []);

  useEffect(() => {
    loadChallengesAndBadges(false);
  }, [loadChallengesAndBadges]);

  // Load Paginated Entries for the Selected Challenge (12 at a time)
  const loadChallengeEntries = useCallback(
    async (challengeId: string, sort: 'votes' | 'newest', offset: number, append: boolean) => {
      if (!challengeId || challengeId === 'challenge_weekly_default_1') {
        setEntries([]);
        setEntriesHasMore(false);
        setMyParticipant(null);
        return;
      }
      setEntriesLoading(true);
      setEntriesError(null);
      try {
        const res = await fetchChallengeEntriesPage(challengeId, {
          sortBy: sort,
          offset,
          limit: 12,
        });
        setEntries((prev) => (append ? [...prev, ...res.entries] : res.entries));
        setEntriesHasMore(res.hasMore);
        setEntriesOffset(res.nextOffset);
        if (!append) {
          setMyParticipant(res.myParticipant);
          setVotedEntryIds(new Set(res.myVotedEntryIds));
        } else {
          setVotedEntryIds((prev) => {
            const next = new Set(prev);
            res.myVotedEntryIds.forEach((id) => next.add(id));
            return next;
          });
        }
        if (res.challenge) {
          setChallenges((prev) =>
            prev.map((c) => (c.id === res.challenge!.id ? { ...c, ...res.challenge! } : c))
          );
        }
      } catch (err: any) {
        const quota = isFirestoreQuotaError(err);
        setEntriesError({
          isQuota: quota,
          message: quota
            ? 'Database limit reached while loading entries. Tap Retry in a moment.'
            : err?.message || 'Could not load challenge entries.',
        });
        if (!append) setEntries([]);
      } finally {
        setEntriesLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (selectedChallenge?.id) {
      loadChallengeEntries(selectedChallenge.id, entriesSort, 0, false);
    }
  }, [selectedChallenge?.id, entriesSort, loadChallengeEntries]);

  // Trigger confetti ONCE when viewing an ended challenge that has a winner
  const challengeWinners: ChallengeWinner[] = useMemo(() => {
    if (!selectedChallenge) return [];
    if (Array.isArray(selectedChallenge.winners) && selectedChallenge.winners.length > 0) {
      return [...selectedChallenge.winners].sort((a, b) => a.placement - b.placement);
    }
    if (selectedChallenge.winnerUserId) {
      return [
        {
          uid: selectedChallenge.winnerUserId,
          displayName: selectedChallenge.winnerName || 'Challenge Winner',
          username: selectedChallenge.winnerUsername,
          photoURL: selectedChallenge.winnerPhotoURL,
          placement: 1,
          badgeId: selectedChallenge.badgeId || 'weekly_winner',
          awardedAt:
            selectedChallenge.winnerAwardedAt ||
            selectedChallenge.updatedAt ||
            selectedChallenge.createdAt,
        },
      ];
    }
    return [];
  }, [selectedChallenge]);

  const normalizedStatus = useMemo(
    () => getChallengeNormalizedStatus(selectedChallenge),
    [selectedChallenge]
  );

  useEffect(() => {
    if (!selectedChallenge || normalizedStatus !== 'ended' || challengeWinners.length === 0) {
      setShowWinnerConfetti(false);
      return;
    }
    const confettiKey = `wavelink_challenge_winner_confetti_${selectedChallenge.id}`;
    try {
      const alreadyShown = localStorage.getItem(confettiKey);
      if (!alreadyShown) {
        localStorage.setItem(confettiKey, '1');
        setShowWinnerConfetti(true);
        const timer = window.setTimeout(() => setShowWinnerConfetti(false), 4500);
        return () => window.clearTimeout(timer);
      }
    } catch {
      // ignore storage restriction
    }
  }, [selectedChallenge, normalizedStatus, challengeWinners.length]);

  // Lazy load Community & Trending tab only when user clicks it (0 extra Firestore reads on initial load)
  useEffect(() => {
    if (activeTab !== 'community' || communityLoaded) return;
    setCommunityLoaded(true);
    (async () => {
      try {
        const [postsSnap, spotSnap, eventsSnap] = await Promise.all([
          getDocs(query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(20))).catch(
            () => null
          ),
          getDoc(doc(db, 'appConfig', 'creatorSpotlight')).catch(() => null),
          getDocs(
            query(collection(db, 'announcements'), orderBy('createdAt', 'desc'), limit(6))
          ).catch(() => null),
        ]);

        if (postsSnap) {
          const counts = new Map<string, number>();
          postsSnap.docs.forEach((d) => {
            const data = d.data();
            const tags: string[] = Array.isArray(data.hashtags) ? data.hashtags : [];
            tags.forEach((raw) => {
              const t = String(raw || '').trim();
              if (t.startsWith('#') && t.length > 2) {
                counts.set(t, (counts.get(t) || 0) + 1);
              }
            });
          });
          const sortedTags = Array.from(counts.entries())
            .map(([tag, count]) => ({ tag, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 8);
          setTrendingHashtags(sortedTags);
        }

        if (spotSnap && spotSnap.exists()) {
          setSpotlight({ ...DEFAULT_CREATOR_SPOTLIGHT, ...(spotSnap.data() as CreatorSpotlight) });
        }

        if (eventsSnap) {
          setCommunityEvents(
            eventsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as Announcement))
          );
        }
      } catch {
        // non-fatal
      }
    })();
  }, [activeTab, communityLoaded]);

  // Detect user's own entry in this challenge
  const myEntry = useMemo(() => {
    if (!user) return null;
    return entries.find((e) => e.uid === user.uid) || null;
  }, [entries, user]);

  const hasJoined = Boolean(myParticipant) || Boolean(myEntry);
  const hasEntered = Boolean(myEntry) || Number(myParticipant?.postCount || 0) > 0;

  // Step 1 Action: Tap "Join"
  const handleJoinChallenge = async () => {
    if (!user) {
      setStatusBanner({ type: 'error', text: 'Please sign in first to join this challenge.' });
      return;
    }
    if (!selectedChallenge) return;
    setJoiningBusy(true);
    setStatusBanner(null);
    try {
      const res = await joinChallenge(selectedChallenge.id, {
        displayName: userProfile?.displayName || user.displayName || 'Creator',
        username: userProfile?.username || '',
        photoURL: userProfile?.photoURL || user.photoURL || '',
      });
      setMyParticipant(res.participant);
      if (!res.alreadyJoined) {
        setChallenges((prev) =>
          prev.map((c) =>
            c.id === selectedChallenge.id
              ? { ...c, participantsCount: Number(c.participantsCount || 0) + 1 }
              : c
          )
        );
      }
      setStatusBanner({
        type: 'success',
        text: 'You joined! Now tap "Post your entry" to submit your entry.',
      });
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        text: err?.message || 'Could not join challenge. Please try again.',
      });
    } finally {
      setJoiningBusy(false);
    }
  };

  // Step 2 Action: Tap "Post your entry"
  const handleOpenPostEntry = () => {
    if (!selectedChallenge) return;
    if (onJoinChallenge) {
      onJoinChallenge(selectedChallenge);
      return;
    }
    setEntryCaption(`${selectedChallenge.hashtag} `);
    setEntryMediaUrl('');
    setEntryMediaType('none');
    setShowQuickEntryModal(true);
  };

  const handleQuickEntryMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingEntryMedia(true);
    setStatusBanner(null);
    try {
      const isVid = file.type.startsWith('video/');
      let url = '';
      if (isVid) {
        const uploadedVid = await uploadSparkVideoToStorage({
          sparkId: `entry_vid_${Date.now()}`,
          userId: user?.uid || 'anon',
          file,
          isProUser: Boolean(userProfile?.isPro),
        });
        url = uploadedVid.downloadUrl;
      } else {
        const uploadedImg = await uploadImageToCloudinary(file);
        url = uploadedImg.secureUrl;
      }
      if (!url || !url.startsWith('http')) {
        throw new Error('Only secure https:// media links are allowed.');
      }
      setEntryMediaUrl(url);
      setEntryMediaType(isVid ? 'video' : 'image');
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        text: err?.message || 'Media upload failed. Please try again.',
      });
    } finally {
      setUploadingEntryMedia(false);
      e.target.value = '';
    }
  };

  const handleSubmitQuickEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedChallenge) return;
    const reqType = selectedChallenge.type || 'any';
    if (reqType === 'photo' && entryMediaType !== 'image') {
      setStatusBanner({ type: 'error', text: 'This challenge requires a photo entry.' });
      return;
    }
    if (reqType === 'video' && entryMediaType !== 'video') {
      setStatusBanner({ type: 'error', text: 'This challenge requires a video entry.' });
      return;
    }
    if (!entryCaption.trim() && !entryMediaUrl) {
      setStatusBanner({ type: 'error', text: 'Please add a photo, video, or caption for your entry.' });
      return;
    }

    setSubmittingEntry(true);
    setStatusBanner(null);
    try {
      const fullContent = entryCaption.includes(selectedChallenge.hashtag)
        ? entryCaption.trim()
        : `${entryCaption.trim()} ${selectedChallenge.hashtag}`.trim();

      const savedPost = await savePostDocument({
        authorId: user.uid,
        authorName: userProfile?.displayName || user.displayName || 'Creator',
        authorUsername: userProfile?.username || '',
        authorPhotoURL: userProfile?.photoURL || user.photoURL || '',
        content: fullContent,
        text: fullContent,
        mediaType: entryMediaType,
        type: entryMediaType === 'none' ? 'text' : entryMediaType,
        mediaUrl: entryMediaUrl || '',
        imageUrl: entryMediaType === 'image' ? entryMediaUrl : undefined,
        videoUrl: entryMediaType === 'video' ? entryMediaUrl : undefined,
        thumbnailUrl: entryMediaUrl || undefined,
        hashtags: [selectedChallenge.hashtag],
        challengeId: selectedChallenge.id,
        challengeHashtag: selectedChallenge.hashtag,
      });

      const entered = await enterPostIntoChallenge({
        challengeId: selectedChallenge.id,
        postId: savedPost.id,
        content: fullContent,
        mediaType: entryMediaType,
        thumbnailUrl: entryMediaUrl,
        imageUrl: entryMediaType === 'image' ? entryMediaUrl : '',
        authorName: userProfile?.displayName || user.displayName || 'Creator',
        authorUsername: userProfile?.username || '',
        authorPhotoURL: userProfile?.photoURL || user.photoURL || '',
      });

      setMyParticipant(entered.participant);
      setEntries((prev) => [entered.entry, ...prev.filter((item) => item.id !== entered.entry.id)]);
      setShowQuickEntryModal(false);
      setActiveTab('entries');
      setStatusBanner({
        type: 'success',
        text: 'Your entry is live! Share it with friends to get votes.',
      });
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        text: err?.message || 'Could not post your entry. Please try again.',
      });
    } finally {
      setSubmittingEntry(false);
    }
  };

  // Vote on an entry (0ms Optimistic UI + Server-Authoritative rollback on error)
  const handleVoteOnEntry = async (entry: ChallengeEntry) => {
    const entryKey = entry.id || entry.postId;
    if (!user) {
      const msg = 'Please sign in to vote on entries.';
      setStatusBanner({ type: 'error', text: msg });
      setVoteFeedbackByEntryId((prev) => ({ ...prev, [entryKey]: { type: 'error', text: msg } }));
      return;
    }
    if (entry.uid === user.uid) {
      const msg = 'You cannot vote for your own entry.';
      setStatusBanner({ type: 'info', text: msg });
      setVoteFeedbackByEntryId((prev) => ({ ...prev, [entryKey]: { type: 'info', text: msg } }));
      return;
    }
    if (votedEntryIds.has(entryKey) || votingEntryId === entryKey) {
      const msg = 'You already voted for this entry (1 vote per person).';
      setStatusBanner({ type: 'info', text: msg });
      setVoteFeedbackByEntryId((prev) => ({ ...prev, [entryKey]: { type: 'info', text: msg } }));
      return;
    }
    if (!selectedChallenge) return;

    const challengeId = selectedChallenge.id;
    const prevVotes = Number(entry.votesCount ?? entry.likesCount ?? 0);
    const optimisticVotes = prevVotes + 1;

    // 0ms optimistic UI update before Firestore write finishes
    setVotingEntryId(entryKey);
    setStatusBanner(null);
    setVotedEntryIds((prev) => new Set(prev).add(entryKey));
    setEntries((prev) =>
      prev.map((item) =>
        (item.id || item.postId) === entryKey
          ? { ...item, votesCount: optimisticVotes, likesCount: optimisticVotes }
          : item
      )
    );
    setChallenges((prev) =>
      prev.map((c) =>
        c.id === challengeId
          ? { ...c, votesCount: Number(c.votesCount || 0) + 1 }
          : c
      )
    );
    setVoteFeedbackByEntryId((prev) => ({
      ...prev,
      [entryKey]: { type: 'success', text: 'Vote counted!' },
    }));

    try {
      const res = await voteOnChallengeEntry(challengeId, entryKey);
      setEntries((prev) =>
        prev.map((item) =>
          (item.id || item.postId) === entryKey
            ? { ...item, votesCount: res.votesCount, likesCount: res.votesCount }
            : item
        )
      );
      const okMsg = `Vote counted for ${entry.authorName}!`;
      setStatusBanner({ type: 'success', text: okMsg });
    } catch (err: any) {
      // Roll back optimistic vote state cleanly
      setVotedEntryIds((prev) => {
        const next = new Set(prev);
        next.delete(entryKey);
        return next;
      });
      setEntries((prev) =>
        prev.map((item) =>
          (item.id || item.postId) === entryKey
            ? { ...item, votesCount: prevVotes, likesCount: prevVotes }
            : item
        )
      );
      setChallenges((prev) =>
        prev.map((c) =>
          c.id === challengeId
            ? { ...c, votesCount: Math.max(0, Number(c.votesCount || 1) - 1) }
            : c
        )
      );
      const errMsg = "Couldn't save action. Try again.";
      emitAppToast(errMsg, 'error');
      setStatusBanner({ type: 'error', text: err?.message || errMsg });
      setVoteFeedbackByEntryId((prev) => ({
        ...prev,
        [entryKey]: { type: 'error', text: err?.message || errMsg },
      }));
    } finally {
      setVotingEntryId(null);
    }
  };

  // Report an entry
  const handleSubmitEntryReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedChallenge || !reportTargetEntry) return;
    setSubmittingReport(true);
    try {
      await reportChallengeEntry(
        selectedChallenge.id,
        reportTargetEntry.id,
        reportReason.trim()
      );
      setReportTargetEntry(null);
      setStatusBanner({
        type: 'success',
        text: 'Thank you. Your report was sent to the challenge host.',
      });
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        text: err?.message || 'Could not send report.',
      });
    } finally {
      setSubmittingReport(false);
    }
  };

  // Scroll to or open my entry
  const handleViewMyEntry = () => {
    setActiveTab('entries');
    window.setTimeout(() => {
      if (myEntryCardRef.current) {
        myEntryCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 100);
  };

  // Status badge styling: Upcoming | Open | Voting | Ended
  const statusBadgeMeta = useMemo(() => {
    const map = {
      upcoming: {
        label: isSwahili ? 'Inakuja' : 'Upcoming',
        bg: 'rgba(59,130,246,0.22)',
        border: 'rgba(59,130,246,0.5)',
        color: '#93c5fd',
      },
      open: {
        label: isSwahili ? 'Wazi' : 'Open',
        bg: 'rgba(16,185,129,0.22)',
        border: 'rgba(16,185,129,0.5)',
        color: '#6ee7b7',
      },
      voting: {
        label: isSwahili ? 'Kura' : 'Voting',
        bg: 'rgba(245,158,11,0.22)',
        border: 'rgba(245,158,11,0.5)',
        color: '#fcd34d',
      },
      ended: {
        label: isSwahili ? 'Imeisha' : 'Ended',
        bg: 'rgba(239,68,68,0.2)',
        border: 'rgba(239,68,68,0.45)',
        color: '#fca5a5',
      },
      cancelled: {
        label: isSwahili ? 'Imefutwa' : 'Ended',
        bg: 'rgba(148,163,184,0.2)',
        border: 'rgba(148,163,184,0.45)',
        color: '#cbd5e1',
      },
    };
    return map[normalizedStatus] || map.open;
  }, [normalizedStatus, isSwahili]);

  const prizeDisplay = useMemo(
    () => getChallengePrizeDisplay(selectedChallenge, customBadges),
    [selectedChallenge, customBadges]
  );

  const pastChallengesWithWinners = useMemo(
    () =>
      challenges.filter(
        (c) =>
          (Array.isArray(c.winners) && c.winners.length > 0) || Boolean(c.winnerUserId)
      ),
    [challenges]
  );

  const confettiItems = useMemo(() => {
    const palette = ['#f59e0b', '#ec4899', '#8b5cf6', '#10b981', '#38bdf8'];
    return Array.from({ length: 24 }).map((_, idx) => ({
      id: idx,
      left: `${(idx * 41) % 100}%`,
      delay: `${(idx % 6) * 0.18}s`,
      duration: `${2.2 + (idx % 4) * 0.4}s`,
      color: palette[idx % palette.length],
    }));
  }, []);

  return (
    <div className="wl-challenge-shell space-y-5">
      <QuotaExceededBanner />

      {/* One-time Confetti Overlay when viewing an ended challenge with a winner */}
      {showWinnerConfetti ? (
        <div className="pointer-events-none fixed inset-0 overflow-hidden z-[90]" aria-hidden="true">
          <style>{`
            @keyframes wlChallengeWinnerConfetti {
              0% { transform: translateY(-10vh) rotate(0deg); opacity: 1; }
              100% { transform: translateY(105vh) rotate(480deg); opacity: 0; }
            }
          `}</style>
          {confettiItems.map((piece) => (
            <span
              key={piece.id}
              style={{
                position: 'absolute',
                top: '-14px',
                left: piece.left,
                width: '8px',
                height: '13px',
                borderRadius: '2px',
                backgroundColor: piece.color,
                animation: `wlChallengeWinnerConfetti ${piece.duration} ease-out ${piece.delay} forwards`,
              }}
            />
          ))}
        </div>
      ) : null}

      {/* Top Navigation Row: Challenge Switcher + Host Control Panel Button */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar max-w-full py-0.5">
          {challenges.map((ch) => {
            const active = ch.id === selectedChallenge?.id && !showHostPanel;
            const st = getChallengeNormalizedStatus(ch);
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => {
                  setSelectedChallengeId(ch.id);
                  setShowHostPanel(false);
                }}
                className="wl-challenge-tap-btn px-3.5 py-2 text-xs border shrink-0"
                style={{
                  backgroundColor: active ? 'var(--accent-primary, #8b5cf6)' : 'var(--bg-surface)',
                  borderColor: active ? 'var(--accent-primary, #8b5cf6)' : 'var(--border-subtle)',
                  color: active ? '#ffffff' : 'var(--text-primary)',
                }}
              >
                <Trophy className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate max-w-[160px]">{ch.title || ch.theme}</span>
                <span className="px-1.5 py-0.5 rounded text-[10px] uppercase opacity-80 bg-black/20">
                  {st}
                </span>
              </button>
            );
          })}
        </div>

        {isHostOrAdmin ? (
          <button
            type="button"
            onClick={() => setShowHostPanel((v) => !v)}
            className="wl-challenge-tap-btn px-4 py-2 text-xs sm:text-sm border shrink-0"
            style={{
              backgroundColor: showHostPanel ? 'var(--accent-primary)' : 'var(--bg-surface)',
              borderColor: showHostPanel ? 'var(--accent-primary)' : 'var(--border-subtle)',
              color: showHostPanel ? '#ffffff' : 'var(--text-primary)',
            }}
          >
            <Settings className="w-4 h-4 text-amber-400" />
            <span>{showHostPanel ? 'Back to Challenge Page' : 'Host Control Panel'}</span>
          </button>
        ) : null}
      </div>

      {/* Status Toast Banner */}
      {statusBanner ? (
        <div
          className="rounded-2xl border px-4 py-3 text-xs sm:text-sm font-bold flex items-center justify-between gap-3"
          style={{
            backgroundColor:
              statusBanner.type === 'success'
                ? 'rgba(16,185,129,0.14)'
                : statusBanner.type === 'error'
                ? 'rgba(239,68,68,0.14)'
                : 'rgba(59,130,246,0.14)',
            borderColor:
              statusBanner.type === 'success'
                ? 'rgba(16,185,129,0.4)'
                : statusBanner.type === 'error'
                ? 'rgba(239,68,68,0.4)'
                : 'rgba(59,130,246,0.4)',
            color:
              statusBanner.type === 'success'
                ? '#6ee7b7'
                : statusBanner.type === 'error'
                ? '#fca5a5'
                : '#93c5fd',
          }}
        >
          <span>{statusBanner.text}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {/* =====================================================================
          SECTION 2: FOR THE HOST (SIMPLE CONTROL PANEL)
          ===================================================================== */}
      {showHostPanel && isHostOrAdmin ? (
        <AdminChallengesManager
          isAdmin={isHostOrAdmin}
          onViewProfile={onViewProfile}
          initialChallengeId={selectedChallenge?.id || null}
          onChallengesUpdated={() => {
            loadChallengesAndBadges(true);
            if (selectedChallenge?.id) {
              loadChallengeEntries(selectedChallenge.id, entriesSort, 0, false);
            }
          }}
        />
      ) : (
        /* =====================================================================
           SECTION 1: FOR EVERYONE — A CHALLENGE PAGE ANYONE CAN UNDERSTAND
           ===================================================================== */
        <div className="space-y-5">
          {/* ENDED WINNER CARD AT THE TOP (with winner picture, name, and prize, + confetti once) */}
          {normalizedStatus === 'ended' && challengeWinners.length > 0 ? (
            <section
              aria-label="Challenge Winner Announcement"
              className="wl-challenge-card p-5 sm:p-6 border-2 relative overflow-hidden"
              style={{
                borderColor: 'rgba(245,158,11,0.55)',
                background:
                  'linear-gradient(135deg, rgba(245,158,11,0.16) 0%, var(--bg-surface) 70%)',
              }}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  <button
                    type="button"
                    onClick={() => onViewProfile?.(challengeWinners[0].uid)}
                    className="w-16 h-16 rounded-full overflow-hidden border-2 border-amber-400 shrink-0 flex items-center justify-center font-extrabold text-xl shadow-lg"
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                  >
                    {challengeWinners[0].photoURL ? (
                      <img
                        src={challengeWinners[0].photoURL}
                        alt={challengeWinners[0].displayName}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span>
                        {(challengeWinners[0].displayName || 'W').slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </button>

                  <div className="min-w-0">
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold uppercase bg-amber-500/20 text-amber-300 border border-amber-400/40">
                      <Crown className="w-3.5 h-3.5" />
                      <span>Challenge Winner</span>
                    </div>
                    <h2 className="text-lg sm:text-2xl font-black truncate mt-1">
                      {challengeWinners[0].displayName}
                    </h2>
                    <p className="text-xs sm:text-sm font-bold text-amber-300 flex items-center gap-1.5 mt-0.5">
                      <Gift className="w-4 h-4 shrink-0" />
                      <span>Won: {prizeDisplay}</span>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveTab('winners')}
                  className="wl-challenge-tap-btn px-4 py-2.5 text-xs sm:text-sm border shrink-0"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'rgba(245,158,11,0.45)',
                  }}
                >
                  <Trophy className="w-4 h-4 text-amber-400" />
                  <span>See All Winners</span>
                </button>
              </div>
            </section>
          ) : null}

          {/* HERO CARD: Cover Image, Title, Status Badge, Countdown, Big Prize, How It Works (3 steps), Big Join/Enter CTA */}
          {loadingChallenges && !selectedChallenge ? (
            <ChallengesSkeleton />
          ) : challengesError && challenges.length === 0 ? (
            <ErrorState
              isQuotaExceeded={challengesError.isQuota}
              description={challengesError.message}
              onRetry={() => loadChallengesAndBadges(true)}
            />
          ) : selectedChallenge ? (
            <section className="wl-challenge-card shadow-lg">
              {/* Cover Image Banner + Status Badge + Live Countdown */}
              <div className="wl-challenge-hero-cover relative w-full overflow-hidden">
                {selectedChallenge.coverImageUrl ? (
                  <img
                    src={selectedChallenge.coverImageUrl}
                    alt={selectedChallenge.title || selectedChallenge.theme}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div
                    className="w-full h-full"
                    style={{
                      background:
                        'linear-gradient(135deg, var(--accent-primary, #8b5cf6) 0%, var(--accent-secondary, #ec4899) 55%, #f59e0b 100%)',
                    }}
                  />
                )}
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(180deg, rgba(8,12,24,0.35) 0%, rgba(8,12,24,0.88) 100%)',
                  }}
                />

                {/* Top Badges inside Cover: Status (Upcoming | Open | Voting | Ended) & Live Countdown */}
                <div className="absolute top-3.5 left-3.5 right-3.5 flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold uppercase tracking-wider border backdrop-blur-md"
                    style={{
                      backgroundColor: statusBadgeMeta.bg,
                      borderColor: statusBadgeMeta.border,
                      color: statusBadgeMeta.color,
                    }}
                  >
                    <Flame className="w-3.5 h-3.5" />
                    <span>{statusBadgeMeta.label}</span>
                  </span>

                  <span
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold tabular-nums border backdrop-blur-md"
                    style={{
                      backgroundColor: 'rgba(15, 23, 42, 0.78)',
                      borderColor: 'rgba(255, 255, 255, 0.18)',
                      color: '#fcd34d',
                    }}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>{countdown.compact}</span>
                  </span>
                </div>

                {/* Bottom of Cover: Title & Hashtag */}
                <div className="absolute bottom-3.5 left-4 right-4 text-white">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-amber-300 mb-1">
                    <span>{selectedChallenge.hashtag}</span>
                    <span>•</span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5" />
                      {selectedChallenge.participantsCount || entries.length || 0} people joined
                    </span>
                  </div>
                  <h1 className="text-xl sm:text-3xl font-black tracking-tight leading-tight">
                    {isSwahili && selectedChallenge.themeSw
                      ? selectedChallenge.themeSw
                      : selectedChallenge.title || selectedChallenge.theme}
                  </h1>
                </div>
              </div>

              {/* Hero Body */}
              <div className="wl-challenge-hero-body space-y-5">
                {/* THE PRIZE IN BIG TEXT + SMART CTA BUTTON */}
                <div className="wl-challenge-prize-banner wl-challenge-subtle-box">
                  <div className="space-y-1 min-w-0">
                    <p
                      className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <Gift className="w-4 h-4 text-amber-400" />
                      <span>{isSwahili ? 'Zawadi ya Mshindi' : 'Winner Prize'}</span>
                    </p>
                    <p className="text-xl sm:text-2xl font-black text-amber-400 break-words leading-snug">
                      🏆 {prizeDisplay}
                    </p>
                    <p className="text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>
                      {isSwahili && selectedChallenge.descriptionSw
                        ? selectedChallenge.descriptionSw
                        : selectedChallenge.description}
                    </p>
                  </div>

                  {/* BIG JOIN & POST YOUR ENTRY CTA BUTTONS */}
                  <div className="wl-challenge-cta-row shrink-0 flex flex-wrap items-center gap-2">
                    {normalizedStatus === 'ended' || normalizedStatus === 'cancelled' ? (
                      <button
                        type="button"
                        onClick={() => setActiveTab('winners')}
                        className="wl-challenge-tap-btn wl-challenge-cta-primary px-6 py-3 text-sm border"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        <Trophy className="w-4 h-4 text-amber-400" />
                        <span>View Winners</span>
                      </button>
                    ) : (
                      <>
                        {!hasJoined && normalizedStatus !== 'upcoming' && (
                          <button
                            type="button"
                            disabled={joiningBusy}
                            onClick={handleJoinChallenge}
                            className="wl-challenge-tap-btn px-5 py-3.5 text-sm sm:text-base border font-extrabold disabled:opacity-50"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--accent-primary, #8b5cf6)',
                              color: 'var(--text-primary)',
                            }}
                          >
                            {joiningBusy ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Plus className="w-4 h-4" />
                            )}
                            <span>Join Challenge</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={normalizedStatus === 'upcoming'}
                          onClick={async () => {
                            if (!hasJoined && user && selectedChallenge) {
                              await handleJoinChallenge();
                            }
                            handleOpenPostEntry();
                          }}
                          className="wl-challenge-tap-btn wl-challenge-cta-primary px-6 py-3.5 text-sm sm:text-base text-white shadow-lg disabled:opacity-50"
                          style={{
                            background:
                              'linear-gradient(135deg, var(--accent-primary, #8b5cf6), var(--accent-secondary, #ec4899))',
                          }}
                        >
                          <Upload className="w-5 h-5" />
                          <span>
                            {normalizedStatus === 'upcoming' ? 'Opens Soon' : 'Post your entry'}
                          </span>
                        </button>

                        {hasEntered && (
                          <button
                            type="button"
                            onClick={handleViewMyEntry}
                            className="wl-challenge-tap-btn px-4 py-3 text-xs sm:text-sm border"
                            style={{
                              backgroundColor: 'rgba(16,185,129,0.16)',
                              borderColor: 'rgba(16,185,129,0.45)',
                              color: '#6ee7b7',
                            }}
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>My entry</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* "HOW IT WORKS" IN 3 SHORT STEPS WITH ICONS (1. Join, 2. Post your entry, 3. Win) */}
                <div className="space-y-2">
                  <p
                    className="text-xs font-extrabold uppercase tracking-wider"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {isSwahili ? 'Jinsi Inavyofanya Kazi' : 'How it works'}
                  </p>
                  <div className="wl-challenge-steps-grid">
                    <div className="wl-challenge-subtle-box p-3.5 flex items-center gap-3">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 font-extrabold"
                        style={{
                          backgroundColor: 'rgba(139,92,246,0.18)',
                          color: '#c4b5fd',
                        }}
                      >
                        <UserCheck className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-extrabold">1. Join</p>
                        <p className="text-xs opacity-75">Tap Join to enter the challenge</p>
                      </div>
                    </div>

                    <div className="wl-challenge-subtle-box p-3.5 flex items-center gap-3">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 font-extrabold"
                        style={{
                          backgroundColor: 'rgba(236,72,153,0.18)',
                          color: '#f9a8d4',
                        }}
                      >
                        <Camera className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-extrabold">2. Post your entry</p>
                        <p className="text-xs opacity-75">
                          Share your {selectedChallenge.type === 'any' || !selectedChallenge.type ? 'photo, video, or text' : selectedChallenge.type}
                        </p>
                      </div>
                    </div>

                    <div className="wl-challenge-subtle-box p-3.5 flex items-center gap-3">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 font-extrabold"
                        style={{
                          backgroundColor: 'rgba(245,158,11,0.18)',
                          color: '#fcd34d',
                        }}
                      >
                        <Trophy className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-extrabold">3. Win</p>
                        <p className="text-xs opacity-75">Get votes to win the prize & badge</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          ) : null}

          {/* TABS: Entries | Rules | Winners (plus Community) */}
          <div className="flex items-center justify-between gap-2 border-b pb-2 overflow-x-auto no-scrollbar" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center gap-2">
              {(
                [
                  {
                    id: 'entries',
                    label: `Entries (${selectedChallenge?.entriesCount || entries.length || 0})`,
                    Icon: Sparkles,
                  },
                  { id: 'rules', label: 'Rules', Icon: ShieldCheck },
                  {
                    id: 'winners',
                    label: `Winners (${challengeWinners.length})`,
                    Icon: Trophy,
                  },
                  { id: 'community', label: 'Trending', Icon: TrendingUp },
                ] as const
              ).map((tab) => {
                const Icon = tab.Icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className="wl-challenge-tap-btn px-4 py-2.5 text-xs sm:text-sm border shrink-0"
                    style={{
                      backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-surface)',
                      borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                      color: active ? '#ffffff' : 'var(--text-primary)',
                    }}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {activeTab === 'entries' ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setEntriesSort('votes')}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border"
                  style={{
                    backgroundColor:
                      entriesSort === 'votes' ? 'var(--bg-subtle)' : 'transparent',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  Most votes
                </button>
                <button
                  type="button"
                  onClick={() => setEntriesSort('newest')}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border"
                  style={{
                    backgroundColor:
                      entriesSort === 'newest' ? 'var(--bg-subtle)' : 'transparent',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  Newest
                </button>
              </div>
            ) : null}
          </div>

          {/* =================================================================
              TAB 1: ENTRIES (My entries + Paginated 12-at-a-time Entries Gallery + Past Winners)
              ================================================================= */}
          {activeTab === 'entries' ? (
            <div className="space-y-5">
              {/* MY ENTRIES SECTION */}
              {user && selectedChallenge && (
                <section
                  aria-label="My entries"
                  className="wl-challenge-card p-4 sm:p-5 space-y-3 border"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <h3 className="text-sm sm:text-base font-extrabold">
                        {isSwahili ? 'Maingizo Yangu' : 'My entries'}
                      </h3>
                    </div>
                    {normalizedStatus !== 'ended' &&
                      normalizedStatus !== 'cancelled' &&
                      normalizedStatus !== 'upcoming' && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!hasJoined) {
                              await handleJoinChallenge();
                            }
                            handleOpenPostEntry();
                          }}
                          className="wl-challenge-tap-btn px-3.5 py-2 text-xs text-white shadow-xs"
                          style={{
                            background:
                              'linear-gradient(135deg, var(--accent-primary, #8b5cf6), var(--accent-secondary, #ec4899))',
                          }}
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Post your entry</span>
                        </button>
                      )}
                  </div>

                  {entries.filter((e) => e.uid === user.uid).length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {entries
                        .filter((e) => e.uid === user.uid)
                        .map((mine) => {
                          const myVotes = Number(mine.votesCount ?? mine.likesCount ?? 0);
                          const myMedia = mine.thumbnailUrl || mine.imageUrl || '';
                          return (
                            <div
                              key={`my_${mine.id}`}
                              className="rounded-2xl border p-3 flex items-center gap-3"
                              style={{
                                backgroundColor: 'var(--bg-subtle)',
                                borderColor: 'var(--accent-primary, #8b5cf6)',
                              }}
                            >
                              {myMedia ? (
                                <div className="w-16 h-16 rounded-xl overflow-hidden bg-slate-950 shrink-0 flex items-center justify-center">
                                  {mine.mediaType === 'video' ? (
                                    <video
                                      src={myMedia}
                                      muted
                                      playsInline
                                      preload="metadata"
                                      className="w-full h-full object-contain"
                                    />
                                  ) : (
                                    <img
                                      src={myMedia}
                                      alt={mine.excerpt || 'My entry'}
                                      className="w-full h-full object-contain"
                                      loading="lazy"
                                    />
                                  )}
                                </div>
                              ) : null}
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-extrabold truncate">
                                  {mine.excerpt || selectedChallenge.hashtag}
                                </p>
                                <p className="text-sm font-black text-emerald-400 mt-0.5 tabular-nums">
                                  {myVotes} {myVotes === 1 ? 'vote' : 'votes'}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  ) : (
                    <p className="text-xs sm:text-sm opacity-75">
                      {hasJoined
                        ? 'You joined this challenge! Tap "Post your entry" to submit your photo, video, or text.'
                        : 'You have not posted an entry to this challenge yet.'}
                    </p>
                  )}
                </section>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-bold px-1">
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-sky-400" />
                  <span>
                    {selectedChallenge?.participantsCount || entries.length || 0} people joined
                  </span>
                </span>
                <span className="opacity-75">
                  1 vote per person · No self-votes
                </span>
              </div>

              {entriesLoading && entries.length === 0 ? (
                <div className="wl-challenge-entries-grid">
                  {[1, 2, 3].map((n) => (
                    <div
                      key={n}
                      className="h-72 rounded-3xl wl-skeleton"
                    />
                  ))}
                </div>
              ) : entriesError && entries.length === 0 ? (
                <ErrorState
                  isQuotaExceeded={entriesError.isQuota}
                  title="Could not load entries"
                  description={entriesError.message}
                  onRetry={() => {
                    if (selectedChallenge?.id) {
                      void loadChallengeEntries(selectedChallenge.id, entriesSort, 0, false);
                    }
                  }}
                />
              ) : entries.length === 0 ? (
                <EmptyState
                  icon={<Sparkles className="w-7 h-7" />}
                  title="No entries yet"
                  description="Be the first creator to post an entry and kick off the community vote."
                  actionLabel="Post your entry"
                  onAction={async () => {
                    if (!hasJoined) {
                      await handleJoinChallenge();
                    }
                    handleOpenPostEntry();
                  }}
                />
              ) : (
                <>
                  <div className="wl-challenge-entries-grid">
                    {entries.map((entry) => {
                      const isMine = Boolean(user && entry.uid === user.uid);
                      const hasVoted = votedEntryIds.has(entry.id);
                      const votes = Number(entry.votesCount ?? entry.likesCount ?? 0);
                      const mediaSrc = entry.thumbnailUrl || entry.imageUrl || '';

                      return (
                        <article
                          key={entry.id}
                          ref={isMine ? myEntryCardRef : undefined}
                          className="wl-challenge-card flex flex-col justify-between transition-all"
                          style={{
                            borderColor: isMine
                              ? 'var(--accent-primary, #8b5cf6)'
                              : 'var(--border-subtle)',
                          }}
                        >
                          <div>
                            {/* Creator Header: Picture, Name, Report Button */}
                            <div className="p-3.5 flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => onViewProfile?.(entry.uid)}
                                className="flex items-center gap-2.5 min-w-0 text-left"
                              >
                                <div
                                  className="w-10 h-10 rounded-full overflow-hidden border shrink-0 flex items-center justify-center font-bold text-xs"
                                  style={{
                                    borderColor: 'var(--border-subtle)',
                                    backgroundColor: 'var(--bg-subtle)',
                                  }}
                                >
                                  {entry.authorPhotoURL ? (
                                    <img
                                      src={entry.authorPhotoURL}
                                      alt={entry.authorName}
                                      loading="lazy"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <span>
                                      {(entry.authorName || 'C').slice(0, 1).toUpperCase()}
                                    </span>
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="text-sm font-extrabold truncate">
                                    {entry.authorName}
                                    {isMine ? ' (You)' : ''}
                                  </p>
                                  {entry.authorUsername ? (
                                    <p className="text-xs opacity-70 truncate">
                                      @{entry.authorUsername}
                                    </p>
                                  ) : null}
                                </div>
                              </button>

                              {!isMine && user ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReportTargetEntry(entry);
                                    setReportReason('Off-topic or breaks challenge rules');
                                  }}
                                  aria-label="Report entry"
                                  title="Report entry"
                                  className="min-w-[40px] min-h-[40px] rounded-xl inline-flex items-center justify-center opacity-60 hover:opacity-100"
                                >
                                  <Flag className="w-4 h-4" />
                                </button>
                              ) : null}
                            </div>

                            {/* Media or Text Preview (Natural aspect ratio with blurred thumbnail backdrop, never cropped) */}
                            {mediaSrc ? (
                              <div
                                className="relative w-full h-60 overflow-hidden border-y flex items-center justify-center bg-slate-950"
                                style={{
                                  borderColor: 'var(--border-subtle)',
                                }}
                              >
                                <img
                                  src={mediaSrc}
                                  alt=""
                                  aria-hidden="true"
                                  loading="lazy"
                                  decoding="async"
                                  className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl brightness-[0.42] saturate-125 pointer-events-none select-none"
                                />
                                {entry.mediaType === 'video' ? (
                                  <video
                                    src={mediaSrc}
                                    controls
                                    playsInline
                                    preload="metadata"
                                    className="relative z-10 w-full h-full object-contain"
                                  />
                                ) : (
                                  <img
                                    src={mediaSrc}
                                    alt={entry.excerpt || 'Challenge entry'}
                                    className="relative z-10 w-full h-full object-contain"
                                    loading="lazy"
                                  />
                                )}
                              </div>
                            ) : null}

                            {entry.excerpt ? (
                              <div className="p-3.5">
                                <p className="text-xs sm:text-sm line-clamp-3 leading-relaxed">
                                  {entry.excerpt}
                                </p>
                              </div>
                            ) : null}
                          </div>

                          {/* Footer: Server Vote Count & Vote Button */}
                          <div
                            className="p-3.5 border-t space-y-2"
                            style={{ borderColor: 'var(--border-subtle)' }}
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div>
                                <p className="text-base font-black tabular-nums text-emerald-400">
                                  {votes} {votes === 1 ? 'vote' : 'votes'}
                                </p>
                                <p className="text-[11px] opacity-65">Verified count</p>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <a
                                  href={buildChallengeEntryWhatsAppUrl({
                                    challengeTitle:
                                      selectedChallenge?.title ||
                                      selectedChallenge?.theme ||
                                      'WaveLink Challenge',
                                    hashtag: selectedChallenge?.hashtag,
                                    authorName: entry.authorName,
                                    excerpt: entry.excerpt
                                  })}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="wl-challenge-tap-btn min-w-[44px] min-h-[44px] px-3 py-2 text-xs font-extrabold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center justify-center gap-1.5 transition"
                                  title="Share entry on WhatsApp"
                                  aria-label={`Share ${entry.authorName}'s entry on WhatsApp`}
                                >
                                  <Share2 className="w-4 h-4" />
                                  <span className="hidden sm:inline">WhatsApp</span>
                                </a>

                                <button
                                  type="button"
                                  disabled={
                                    isMine ||
                                    hasVoted ||
                                    votingEntryId === entry.id ||
                                    normalizedStatus === 'ended' ||
                                    normalizedStatus === 'cancelled'
                                  }
                                  onClick={() => handleVoteOnEntry(entry)}
                                  className="wl-challenge-tap-btn px-4 py-2.5 text-xs sm:text-sm border cursor-pointer disabled:cursor-not-allowed disabled:opacity-55"
                                  style={{
                                    backgroundColor: hasVoted
                                      ? 'rgba(16,185,129,0.2)'
                                      : isMine
                                      ? 'var(--bg-subtle)'
                                      : 'var(--accent-primary, #8b5cf6)',
                                    borderColor: hasVoted
                                      ? 'rgba(16,185,129,0.5)'
                                      : 'var(--border-subtle)',
                                    color: hasVoted
                                      ? '#6ee7b7'
                                      : isMine
                                      ? 'var(--text-secondary)'
                                      : '#ffffff',
                                  }}
                                >
                                  {votingEntryId === entry.id ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                  ) : hasVoted ? (
                                    <Check className="w-4 h-4" />
                                  ) : (
                                    <ThumbsUp className="w-4 h-4" />
                                  )}
                                  <span>
                                    {hasVoted ? 'Voted' : isMine ? 'Your Entry' : 'Vote'}
                                  </span>
                                </button>
                              </div>
                            </div>

                            {voteFeedbackByEntryId[entry.id] ? (
                              <p
                                className={`text-[11px] font-bold leading-snug ${
                                  voteFeedbackByEntryId[entry.id].type === 'success'
                                    ? 'text-emerald-400'
                                    : voteFeedbackByEntryId[entry.id].type === 'error'
                                    ? 'text-rose-400'
                                    : 'text-sky-400'
                                }`}
                              >
                                {voteFeedbackByEntryId[entry.id].text}
                              </p>
                            ) : null}
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  {entriesHasMore && selectedChallenge ? (
                    <div className="text-center pt-2">
                      <button
                        type="button"
                        disabled={entriesLoading}
                        onClick={() =>
                          loadChallengeEntries(
                            selectedChallenge.id,
                            entriesSort,
                            entriesOffset,
                            true
                          )
                        }
                        className="wl-challenge-tap-btn px-6 py-2.5 text-xs sm:text-sm border"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        {entriesLoading ? 'Loading...' : 'Load More Entries (12 per page)'}
                      </button>
                    </div>
                  ) : null}
                </>
              )}

              {/* PAST WINNERS SECTION BELOW ENTRIES */}
              {pastChallengesWithWinners.length > 0 && (
                <section aria-label="Past winners" className="space-y-2.5 pt-3">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider flex items-center gap-1.5 opacity-85">
                      <Trophy className="w-4 h-4 text-amber-400" />
                      <span>{isSwahili ? 'Washindi wa Zamani' : 'Past winners'}</span>
                    </h3>
                    <button
                      type="button"
                      onClick={() => setActiveTab('winners')}
                      className="text-xs font-extrabold text-[var(--accent-primary)] hover:underline cursor-pointer"
                    >
                      {isSwahili ? 'Ona wote' : 'See all'}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {pastChallengesWithWinners.map((ch) => (
                      <div
                        key={`past_entry_tab_${ch.id}`}
                        className="wl-challenge-card p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-amber-400">{ch.hashtag}</p>
                          <p className="text-sm font-extrabold truncate">{ch.title || ch.theme}</p>
                          <p className="text-xs opacity-75 truncate">
                            Winner: {ch.winners?.[0]?.displayName || ch.winnerName || 'Announced'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setWinnersWallChallenge(ch)}
                          className="wl-challenge-tap-btn px-3 py-2 text-xs border shrink-0"
                          style={{
                            backgroundColor: 'var(--bg-subtle)',
                            borderColor: 'var(--border-subtle)',
                          }}
                        >
                          <Trophy className="w-3.5 h-3.5 text-amber-400" />
                          <span>View</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          ) : null}

          {/* =================================================================
              TAB 2: RULES (Short, plain words with icons)
              ================================================================= */}
          {activeTab === 'rules' && selectedChallenge ? (
            <div className="space-y-4">
              <div className="wl-challenge-card p-5 space-y-3">
                <h3 className="text-base font-extrabold flex items-center gap-2">
                  <FileText className="w-5 h-5 text-amber-400" />
                  <span>Challenge Rules</span>
                </h3>
                <p className="text-sm whitespace-pre-line leading-relaxed opacity-90">
                  {selectedChallenge.rules || selectedChallenge.description}
                </p>
              </div>

              <div className="wl-challenge-rules-grid">
                <div className="wl-challenge-card p-4 flex items-start gap-3">
                  <Users className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-extrabold uppercase opacity-70">Who can join</p>
                    <p className="text-sm font-bold mt-0.5">
                      {selectedChallenge.whoCanJoin === 'followers'
                        ? 'Followers of the host'
                        : 'Everyone on WaveLink'}
                    </p>
                  </div>
                </div>

                <div className="wl-challenge-card p-4 flex items-start gap-3">
                  <Camera className="w-5 h-5 text-pink-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-extrabold uppercase opacity-70">Entry type & limit</p>
                    <p className="text-sm font-bold mt-0.5">
                      {(selectedChallenge.type || 'any').toUpperCase()} · Up to{' '}
                      {selectedChallenge.maxEntriesPerUser || 1}{' '}
                      {(selectedChallenge.maxEntriesPerUser || 1) === 1 ? 'entry' : 'entries'} per person
                    </p>
                  </div>
                </div>

                <div className="wl-challenge-card p-4 flex items-start gap-3">
                  <Trophy className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-extrabold uppercase opacity-70">
                      How the winner is chosen
                    </p>
                    <p className="text-sm font-bold mt-0.5">
                      {selectedChallenge.winnerSelectionMode === 'random_draw'
                        ? 'Random draw across eligible entries'
                        : selectedChallenge.winnerSelectionMode === 'host_pick'
                        ? 'Host picks the winning entry'
                        : 'Most votes from the community'}
                    </p>
                  </div>
                </div>

                <div className="wl-challenge-card p-4 flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-extrabold uppercase opacity-70">
                      Fairness & anti-cheating
                    </p>
                    <p className="text-sm font-bold mt-0.5">
                      1 vote per person · No self-votes
                    </p>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* =================================================================
              TAB 3: WINNERS
              ================================================================= */}
          {activeTab === 'winners' ? (
            <div className="space-y-4">
              {challengeWinners.length === 0 ? (
                <div className="wl-challenge-card p-8 text-center space-y-3">
                  <Trophy className="w-10 h-10 mx-auto text-amber-400 opacity-80" />
                  <p className="text-sm sm:text-base font-bold">
                    Winners have not been announced for this challenge yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('entries')}
                    className="wl-challenge-tap-btn px-5 py-2.5 text-xs sm:text-sm border mx-auto"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    Vote on Entries
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {challengeWinners.map((w) => {
                    const badge = resolveUnifiedBadge(
                      w.badgeId || selectedChallenge?.badgeId || 'weekly_winner',
                      customBadges
                    );
                    return (
                      <div
                        key={`${w.uid}_${w.placement}`}
                        className="wl-challenge-card p-4 space-y-3 border-2"
                        style={{ borderColor: 'rgba(245,158,11,0.45)' }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-extrabold bg-amber-500/20 text-amber-300">
                            <Crown className="w-3.5 h-3.5" />
                            <span>
                              {w.placement === 1
                                ? '1st Place'
                                : w.placement === 2
                                ? '2nd Place'
                                : w.placement === 3
                                ? '3rd Place'
                                : `#${w.placement} Winner`}
                            </span>
                          </span>
                          {w.isManualPick ? (
                            <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-purple-500/20 text-purple-300">
                              Manual pick
                            </span>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => onViewProfile?.(w.uid)}
                            className="w-12 h-12 rounded-full overflow-hidden border-2 border-amber-400 shrink-0 flex items-center justify-center font-bold"
                          >
                            {w.photoURL ? (
                              <img
                                src={w.photoURL}
                                alt={w.displayName}
                                loading="lazy"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span>{(w.displayName || 'W').slice(0, 1).toUpperCase()}</span>
                            )}
                          </button>
                          <div className="min-w-0 flex-1">
                            <p className="text-base font-extrabold truncate">{w.displayName}</p>
                            {w.username ? (
                              <p className="text-xs opacity-70 truncate">@{w.username}</p>
                            ) : null}
                          </div>
                          {badge ? <BadgeIconGlyph badge={badge} size="sm" /> : null}
                        </div>

                        <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                          <Gift className="w-4 h-4" />
                          <span>
                            Prize:{' '}
                            {w.prizePointsAwarded
                              ? `${w.prizePointsAwarded.toLocaleString()} WavePoints`
                              : prizeDisplay}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {pastChallengesWithWinners.length > 0 ? (
                <div className="space-y-2.5 pt-2">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider opacity-75">
                    Past Challenge Winners
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {pastChallengesWithWinners.map((ch) => (
                      <div
                        key={ch.id}
                        className="wl-challenge-card p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-amber-400">{ch.hashtag}</p>
                          <p className="text-sm font-extrabold truncate">{ch.title || ch.theme}</p>
                          <p className="text-xs opacity-75 truncate">
                            Winner: {ch.winners?.[0]?.displayName || ch.winnerName || 'Announced'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setWinnersWallChallenge(ch)}
                          className="wl-challenge-tap-btn px-3 py-2 text-xs border shrink-0"
                          style={{
                            backgroundColor: 'var(--bg-subtle)',
                            borderColor: 'var(--border-subtle)',
                          }}
                        >
                          <Trophy className="w-3.5 h-3.5 text-amber-400" />
                          <span>View</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* =================================================================
              TAB 4: COMMUNITY & TRENDING HASHTAGS (Preserves existing features)
              ================================================================= */}
          {activeTab === 'community' ? (
            <div className="space-y-4">
              {/* Trending Hashtags */}
              <div className="wl-challenge-card p-5 space-y-3">
                <h3 className="text-sm font-extrabold flex items-center gap-2">
                  <Hash className="w-4 h-4 text-sky-400" />
                  <span>Trending Hashtags</span>
                </h3>
                {trendingHashtags.length === 0 ? (
                  <p className="text-xs opacity-70">No trending hashtags right now.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {trendingHashtags.map((item) => (
                      <button
                        key={item.tag}
                        type="button"
                        onClick={() => {
                          onSelectHashtag?.(item.tag);
                          onJoinChallengeWithTag?.(item.tag);
                        }}
                        className="wl-challenge-tap-btn px-3.5 py-2 text-xs border"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        <span>{item.tag}</span>
                        <span className="opacity-65">({item.count})</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Creator Spotlight */}
              {spotlight ? (
                <div className="wl-challenge-card p-5 flex items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-400">
                      Creator Spotlight
                    </span>
                    <h4 className="text-base font-extrabold truncate">{spotlight.displayName}</h4>
                    <p className="text-xs opacity-80 line-clamp-2">
                      {isSwahili
                        ? spotlight.headlineSw || spotlight.bioSw || spotlight.bioEn
                        : spotlight.headlineEn || spotlight.bioEn}
                    </p>
                  </div>
                  {spotlight.userId ? (
                    <button
                      type="button"
                      onClick={() => onViewProfile?.(spotlight.userId!)}
                      className="wl-challenge-tap-btn px-4 py-2 text-xs border shrink-0"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      View Profile
                    </button>
                  ) : null}
                </div>
              ) : null}

              {/* Community Events */}
              {communityEvents.length > 0 ? (
                <div className="wl-challenge-card p-5 space-y-3">
                  <h3 className="text-sm font-extrabold">Community Events</h3>
                  <div className="space-y-2.5">
                    {communityEvents.map((ev) => {
                      const countryMeta = getAfricanCountryMeta(ev.countryCode);
                      const eventIso = (ev as any).eventStartsAtIso || ev.eventDate;
                      return (
                        <div
                          key={ev.id}
                          className="wl-challenge-subtle-box p-3.5 flex flex-col gap-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold">{ev.title}</span>
                            {countryMeta ? (
                              <span className="text-[11px] opacity-75">
                                {countryMeta.flag}{' '}
                                {isSwahili ? countryMeta.nameSw : countryMeta.nameEn}
                              </span>
                            ) : null}
                          </div>
                          <p className="text-xs opacity-80">{ev.content}</p>
                          {eventIso ? (
                            <p className="text-[11px] text-amber-300 font-semibold">
                              {formatEventInViewerLocalTime(eventIso)}
                            </p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {/* =====================================================================
          MODAL: QUICK POST YOUR ENTRY
          ===================================================================== */}
      {showQuickEntryModal && selectedChallenge ? (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setShowQuickEntryModal(false)}
        >
          <form
            onSubmit={handleSubmitQuickEntry}
            className="w-full max-w-md rounded-3xl border p-5 sm:p-6 space-y-4 shadow-2xl"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-amber-400" />
                <span>Post your entry</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowQuickEntryModal(false)}
                className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs opacity-80">
              Entering <strong>{selectedChallenge.title || selectedChallenge.theme}</strong> (
              {selectedChallenge.hashtag})
            </p>

            {selectedChallenge.type !== 'text' ? (
              <div className="space-y-2">
                {entryMediaUrl ? (
                  <div className="relative rounded-2xl overflow-hidden border" style={{ borderColor: 'var(--border-subtle)' }}>
                    {entryMediaType === 'video' ? (
                      <video src={entryMediaUrl} controls playsInline preload="metadata" className="w-full max-h-56 object-cover" />
                    ) : (
                      <img src={entryMediaUrl} alt="Preview" loading="lazy" className="w-full max-h-56 object-cover" />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setEntryMediaUrl('');
                        setEntryMediaType('none');
                      }}
                      className="absolute top-2 right-2 px-2.5 py-1 rounded-lg bg-black/70 text-white text-xs font-bold"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <label
                    className="wl-challenge-tap-btn w-full py-6 border-2 border-dashed cursor-pointer flex-col"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    {uploadingEntryMedia ? (
                      <Loader2 className="w-6 h-6 animate-spin" />
                    ) : (
                      <Upload className="w-6 h-6 text-amber-400" />
                    )}
                    <span className="text-xs font-bold">
                      {uploadingEntryMedia
                        ? 'Uploading secure https:// media...'
                        : 'Tap to upload photo or video'}
                    </span>
                    <input
                      type="file"
                      accept={
                        selectedChallenge.type === 'photo'
                          ? 'image/*'
                          : selectedChallenge.type === 'video'
                          ? 'video/*'
                          : 'image/*,video/*'
                      }
                      onChange={handleQuickEntryMediaUpload}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
            ) : null}

            <div>
              <label className="block text-xs font-bold mb-1">Caption</label>
              <textarea
                rows={3}
                value={entryCaption}
                onChange={(e) => setEntryCaption(e.target.value)}
                placeholder={`Write a short caption with ${selectedChallenge.hashtag}...`}
                className="w-full p-3.5 rounded-xl border text-sm bg-transparent"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowQuickEntryModal(false)}
                className="wl-challenge-tap-btn px-4 py-2 text-xs border"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingEntry || uploadingEntryMedia}
                className="wl-challenge-tap-btn px-5 py-2.5 text-xs sm:text-sm text-white shadow-lg"
                style={{
                  background:
                    'linear-gradient(135deg, var(--accent-primary, #8b5cf6), var(--accent-secondary, #ec4899))',
                }}
              >
                {submittingEntry ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                <span>Submit Entry</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* =====================================================================
          MODAL: REPORT AN ENTRY
          ===================================================================== */}
      {reportTargetEntry ? (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setReportTargetEntry(null)}
        >
          <form
            onSubmit={handleSubmitEntryReport}
            className="w-full max-w-md rounded-3xl border p-5 sm:p-6 space-y-4 shadow-2xl"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold flex items-center gap-2 text-rose-400">
                <Flag className="w-5 h-5" />
                <span>Report Entry by {reportTargetEntry.authorName}</span>
              </h3>
              <button
                type="button"
                onClick={() => setReportTargetEntry(null)}
                className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-sm"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="Off-topic or breaks challenge rules">
                Off-topic or breaks challenge rules
              </option>
              <option value="Copied or stolen media">Copied or stolen media</option>
              <option value="Spam or duplicate entry">Spam or duplicate entry</option>
              <option value="Inappropriate content">Inappropriate content</option>
            </select>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportTargetEntry(null)}
                className="wl-challenge-tap-btn px-4 py-2 text-xs border"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingReport}
                className="wl-challenge-tap-btn px-4 py-2 text-xs bg-rose-600 text-white"
              >
                {submittingReport ? 'Sending...' : 'Submit Report'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      <WinnersWallView
        challenge={winnersWallChallenge}
        onClose={() => setWinnersWallChallenge(null)}
        onViewProfile={onViewProfile}
      />
    </div>
  );
};
