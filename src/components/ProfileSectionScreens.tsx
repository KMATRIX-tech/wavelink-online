import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bookmark,
  Grid,
  Lightbulb,
  Lock,
  ShieldCheck,
  Sparkles,
  Tag,
  Terminal,
  Trophy,
  Video
} from 'lucide-react';
import { Post, Spark, StoryHighlightItem, UserProfile } from '../types';
import {
  PROFILE_POSTS_PAGE_SIZE,
  getProfileCacheEntry,
  loadProfilePinnedPosts,
  loadProfilePostsPage,
  loadProfileSavedPosts,
  loadProfileSparks,
  loadProfileTaggedPosts,
  prependCachedProfilePost
} from '../services/profileSectionCache';
import { normalizePostDocument, POST_DELETED_EVENT } from '../services/postService';
import { isFirestoreQuotaError } from '../firebase';
import { UnifiedPostCard } from './UnifiedPostCard';
import { PinnedPostsRow } from './PinnedPostsRow';
import { StoryHighlightsBar } from './ProfileSocialModals';
import { ProfileInsightsCard } from './ProfileInsightsCard';
import { ProfileBadgesRow as EarnedBadgesRow } from './ProfileBadgesRow';
import {
  ProfileAboutTab,
  ProfileAchievementsTab,
  ProfileChallengesTab,
  ProfileFavoriteBadgesCard,
  ProfileLevelCard,
  ProfileNextGoalsCard
} from './ProfileGamerSections';
import { EmptyState, ErrorState, Skeleton } from './ui/FeedbackStates';
import { getEffectivePinnedPostIds } from '../services/pinnedPostsService';
import { resolveProfileProgression } from '../config/progressionConfig';

type ProfileProgressionSummary = ReturnType<typeof resolveProfileProgression>;

/* ============================================================================
   SHARED SECTION SKELETON
============================================================================ */
export const ProfileSectionSkeleton: React.FC<{ grid?: boolean }> = ({ grid = false }) => {
  if (grid) {
    return (
      <div className="grid grid-cols-3 gap-2" role="status" aria-busy="true" aria-label="Loading posts">
        {Array.from({ length: 9 }).map((_, idx) => (
          <Skeleton key={idx} className="aspect-square w-full rounded-2xl" />
        ))}
      </div>
    );
  }
  return (
    <div className="space-y-3" role="status" aria-busy="true" aria-label="Loading section">
      <Skeleton className="h-24 w-full rounded-3xl" />
      <Skeleton className="h-36 w-full rounded-3xl" />
    </div>
  );
};

/* ============================================================================
   1. POSTS SECTION (Lazy-loaded, 12 at a time + Load More, Pinned at Top)
============================================================================ */
interface ProfilePostsSectionProps {
  targetUid: string;
  activeProfile: UserProfile | null;
  currentUserId?: string;
  isOwnProfile: boolean;
  isPrivateRestricted: boolean;
  language: 'en' | 'sw';
  onUpdateProfile: (updates: Record<string, any>) => Promise<void>;
  onSelectPostId: (postId: string) => void;
  onTogglePinPost: (postId: string) => Promise<void>;
  onReorderPinnedPosts: (orderedIds: string[]) => Promise<void>;
  onPostsLoaded?: (posts: Post[]) => void;
}

export const ProfilePostsSection: React.FC<ProfilePostsSectionProps> = ({
  targetUid,
  activeProfile,
  currentUserId,
  isOwnProfile,
  isPrivateRestricted,
  language,
  onUpdateProfile,
  onSelectPostId,
  onTogglePinPost,
  onReorderPinnedPosts,
  onPostsLoaded
}) => {
  const isSw = language === 'sw';
  const [filterTab, setFilterTab] = useState<'posts' | 'reels' | 'tagged'>('posts');
  const [posts, setPosts] = useState<Post[]>(() => getProfileCacheEntry(targetUid)?.posts || []);
  const [pinnedPosts, setPinnedPosts] = useState<Post[]>(
    () => getProfileCacheEntry(targetUid)?.pinnedPosts || []
  );
  const [sparks, setSparks] = useState<Spark[]>(() => getProfileCacheEntry(targetUid)?.sparks || []);
  const [taggedPosts, setTaggedPosts] = useState<Post[]>(
    () => getProfileCacheEntry(targetUid)?.taggedPosts || []
  );
  const [loading, setLoading] = useState<boolean>(() => !getProfileCacheEntry(targetUid)?.postsLoaded);
  const [loadingTagged, setLoadingTagged] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMoreFromServer, setHasMoreFromServer] = useState<boolean>(
    () => Boolean(getProfileCacheEntry(targetUid)?.hasMorePosts)
  );
  const [visibleLimit, setVisibleLimit] = useState<number>(PROFILE_POSTS_PAGE_SIZE);
  const [error, setError] = useState<{ message: string; isQuota: boolean } | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [activeHoverPostId, setActiveHoverPostId] = useState<string | null>(null);

  const pinnedIdsKey = getEffectivePinnedPostIds(activeProfile).join(',');

  // Reset local filter when switching viewed user
  useEffect(() => {
    setFilterTab('posts');
    setVisibleLimit(PROFILE_POSTS_PAGE_SIZE);
    setError(null);
    const cached = getProfileCacheEntry(targetUid);
    setPosts(cached?.posts || []);
    setPinnedPosts(cached?.pinnedPosts || []);
    setSparks(cached?.sparks || []);
    setTaggedPosts(cached?.taggedPosts || []);
    setHasMoreFromServer(Boolean(cached?.hasMorePosts));
    setLoading(!cached?.postsLoaded);
  }, [targetUid]);

  // Lazy-load Posts + Pinned + Sparks ONLY when Posts section renders
  useEffect(() => {
    if (!targetUid || isPrivateRestricted) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    const cached = getProfileCacheEntry(targetUid);
    const forceRefresh = retryNonce > 0;

    if (!cached?.postsLoaded || forceRefresh) {
      setLoading(true);
    }
    setError(null);

    const run = async () => {
      try {
        const [{ posts: loadedPosts, hasMore }, loadedSparks] = await Promise.all([
          loadProfilePostsPage(targetUid, { forceRefresh }),
          loadProfileSparks(targetUid)
        ]);
        if (cancelled) return;
        setPosts(loadedPosts);
        setHasMoreFromServer(hasMore);
        setSparks(loadedSparks);
        onPostsLoaded?.(loadedPosts);

        const resolvedPinned = await loadProfilePinnedPosts(targetUid, activeProfile, loadedPosts);
        if (!cancelled) {
          setPinnedPosts(resolvedPinned);
        }
      } catch (err: any) {
        if (!cancelled) {
          const isQuota = isFirestoreQuotaError(err);
          setError({
            isQuota,
            message: isQuota
              ? isSw
                ? 'Ukomo wa maombi ya Firestore umefikiwa kwa muda. Gusa Jaribu Tena.'
                : 'Daily data limit reached temporarily. Tap Retry to reload posts.'
              : isSw
              ? 'Imeshindwa kupakia machapisho.'
              : 'Could not load posts right now.'
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [targetUid, isPrivateRestricted, retryNonce, pinnedIdsKey]);

  // Lazy-load Tagged posts ONLY when user taps the Tagged sub-filter
  useEffect(() => {
    if (filterTab !== 'tagged' || !targetUid || isPrivateRestricted) return;
    const handle = activeProfile?.username;
    if (!handle) {
      setTaggedPosts([]);
      return;
    }
    let cancelled = false;
    const cached = getProfileCacheEntry(targetUid);
    if (!cached?.taggedPosts) {
      setLoadingTagged(true);
    }
    loadProfileTaggedPosts(targetUid, handle)
      .then((rows) => {
        if (!cancelled) setTaggedPosts(rows);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingTagged(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filterTab, targetUid, activeProfile?.username, isPrivateRestricted]);

  // Live-prepend new posts authored by this profile so they appear immediately without refresh
  useEffect(() => {
    if (!targetUid || isPrivateRestricted || typeof window === 'undefined') return;
    const handleNewProfilePost = (ev: Event) => {
      const raw = (ev as CustomEvent<Record<string, any>>)?.detail;
      if (!raw || !raw.id) return;
      const postAuthor = String(raw.authorId || raw.uid || '');
      if (postAuthor !== targetUid) return;
      const normalized = normalizePostDocument(String(raw.id), raw);
      prependCachedProfilePost(targetUid, normalized);
      setPosts((prev) => {
        const next = [normalized, ...prev.filter((p) => p.id !== normalized.id)];
        onPostsLoaded?.(next);
        return next;
      });
    };
    window.addEventListener('wavelink:post-created', handleNewProfilePost);
    window.addEventListener('wavelink:video-post-created', handleNewProfilePost);
    window.addEventListener('wavelink:realtime-top-post', handleNewProfilePost);
    const handleDeletedProfilePost = (ev: Event) => {
      const postId = (ev as CustomEvent<{ postId?: string }>)?.detail?.postId;
      if (!postId) return;
      setPosts((prev) => {
        const next = prev.filter((p) => p.id !== postId);
        onPostsLoaded?.(next);
        return next;
      });
      setPinnedPosts((prev) => prev.filter((p) => p.id !== postId));
      setSparks((prev) => prev.filter((s) => s.id !== postId));
      setTaggedPosts((prev) => prev.filter((p) => p.id !== postId));
    };
    window.addEventListener(POST_DELETED_EVENT, handleDeletedProfilePost);
    return () => {
      window.removeEventListener('wavelink:post-created', handleNewProfilePost);
      window.removeEventListener('wavelink:video-post-created', handleNewProfilePost);
      window.removeEventListener('wavelink:realtime-top-post', handleNewProfilePost);
      window.removeEventListener(POST_DELETED_EVENT, handleDeletedProfilePost);
    };
  }, [targetUid, isPrivateRestricted, onPostsLoaded]);

  const pinnedPostIds = useMemo(() => getEffectivePinnedPostIds(activeProfile), [activeProfile]);

  const sortedPosts = useMemo(() => {
    const toMs = (p: Post) => {
      const ms = new Date(p.createdAt || 0).getTime();
      return Number.isFinite(ms) ? ms : 0;
    };
    return [...posts].sort((a, b) => {
      const aIdx = pinnedPostIds.indexOf(a.id);
      const bIdx = pinnedPostIds.indexOf(b.id);
      if (aIdx !== -1 || bIdx !== -1) {
        if (aIdx !== -1 && bIdx === -1) return -1;
        if (bIdx !== -1 && aIdx === -1) return 1;
        return aIdx - bIdx;
      }
      const timeDiff = toMs(b) - toMs(a);
      if (timeDiff !== 0) return timeDiff;
      return b.id.localeCompare(a.id);
    });
  }, [posts, pinnedPostIds]);

  const reelsPosts = useMemo(
    () => sortedPosts.filter((p) => Boolean(p.videoUrl || p.hasVideoChunks || p.mediaType === 'video')),
    [sortedPosts]
  );

  const activeList = filterTab === 'posts' ? sortedPosts : filterTab === 'reels' ? reelsPosts : taggedPosts;
  const visibleList = activeList.slice(0, visibleLimit);
  const canLoadMore =
    filterTab === 'posts' || filterTab === 'reels'
      ? activeList.length > visibleLimit || hasMoreFromServer
      : activeList.length > visibleLimit;

  const handleLoadMore = async () => {
    const nextLimit = visibleLimit + PROFILE_POSTS_PAGE_SIZE;
    setVisibleLimit(nextLimit);
    if (
      (filterTab === 'posts' || filterTab === 'reels') &&
      activeList.length < nextLimit &&
      hasMoreFromServer &&
      !loadingMore
    ) {
      setLoadingMore(true);
      try {
        const res = await loadProfilePostsPage(targetUid, { loadMore: true });
        setPosts(res.posts);
        setHasMoreFromServer(res.hasMore);
        onPostsLoaded?.(res.posts);
      } catch {
        // ignore transient pagination error
      } finally {
        setLoadingMore(false);
      }
    }
  };

  if (isPrivateRestricted) {
    return (
      <EmptyState
        icon={<Lock size={24} />}
        title={isSw ? 'Akaunti hii ni ya faragha' : 'This account is private'}
        message={
          isSw
            ? 'Mfuate mtumiaji huyu ili kuona machapisho yake.'
            : 'Follow this user to see their posts.'
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <StoryHighlightsBar
        profile={activeProfile}
        activeSparks={sparks}
        isOwnProfile={isOwnProfile}
        language={language}
        onSaveHighlights={async (nextHighlights: StoryHighlightItem[]) => {
          await onUpdateProfile({ storyHighlights: nextHighlights });
        }}
      />

      {/* Sub-filter Pills: Posts | Reels | Tagged */}
      <div
        role="tablist"
        aria-label="Filter posts"
        className="grid grid-cols-3 gap-1.5 p-1.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={filterTab === 'posts'}
          onClick={() => {
            setFilterTab('posts');
            setVisibleLimit(PROFILE_POSTS_PAGE_SIZE);
          }}
          className={`min-h-[44px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
            filterTab === 'posts'
              ? 'bg-[var(--accent-primary)] text-white shadow-2xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Grid size={14} />
          <span>{isSw ? 'Machapisho' : 'Posts'}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={filterTab === 'reels'}
          onClick={() => {
            setFilterTab('reels');
            setVisibleLimit(PROFILE_POSTS_PAGE_SIZE);
          }}
          className={`min-h-[44px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
            filterTab === 'reels'
              ? 'bg-[var(--accent-primary)] text-white shadow-2xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Video size={14} />
          <span>Reels</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={filterTab === 'tagged'}
          onClick={() => {
            setFilterTab('tagged');
            setVisibleLimit(PROFILE_POSTS_PAGE_SIZE);
          }}
          className={`min-h-[44px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
            filterTab === 'tagged'
              ? 'bg-[var(--accent-primary)] text-white shadow-2xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Tag size={14} />
          <span>{isSw ? 'Zilizotajwa' : 'Tagged'}</span>
        </button>
      </div>

      {/* Pinned Posts Always at Top of Posts */}
      {filterTab === 'posts' && (
        <PinnedPostsRow
          pinnedPosts={pinnedPosts}
          isOwnProfile={isOwnProfile}
          viewerUid={currentUserId}
          ownerProfile={activeProfile}
          language={language}
          onSelectPost={(post) => onSelectPostId(post.id)}
          onUnpinPost={isOwnProfile ? onTogglePinPost : undefined}
          onReorderPinned={isOwnProfile ? onReorderPinnedPosts : undefined}
        />
      )}

      {/* Grid Content */}
      {loading || (filterTab === 'tagged' && loadingTagged) ? (
        <ProfileSectionSkeleton grid />
      ) : error ? (
        <ErrorState
          compact
          isQuotaExceeded={error.isQuota}
          message={error.message}
          onRetry={() => setRetryNonce((n) => n + 1)}
        />
      ) : visibleList.length === 0 ? (
        <EmptyState
          compact
          icon={filterTab === 'reels' ? <Video size={22} /> : filterTab === 'tagged' ? <Tag size={22} /> : <Grid size={22} />}
          title={
            filterTab === 'reels'
              ? isSw
                ? 'Hakuna Reels bado'
                : 'No Reels yet'
              : filterTab === 'tagged'
              ? isSw
                ? 'Hakuna zilizotajwa bado'
                : 'No tagged posts yet'
              : isSw
              ? 'Hakuna machapisho bado'
              : 'No posts yet'
          }
          message={
            isOwnProfile && filterTab === 'posts'
              ? isSw
                ? 'Chapisha picha au video yako ya kwanza ionekane hapa.'
                : 'Share your first photo, video, or update to see it appear here.'
              : isSw
              ? 'Hakuna maudhui katika sehemu hii kwa sasa.'
              : 'Nothing has been posted in this tab yet.'
          }
        />
      ) : (
        <div className="space-y-4">
          <div className="wavelink-profile-posts-grid">
            {visibleList.map((post) => {
              const isPinned = pinnedPostIds.includes(post.id) && filterTab === 'posts';
              const isLiked = Boolean(post.likes?.includes(currentUserId || ''));
              return (
                <UnifiedPostCard
                  key={post.id}
                  post={post}
                  isLiked={isLiked}
                  isPinned={isPinned}
                  aspectOverride="square"
                  compact={true}
                  activeHoverPostId={activeHoverPostId}
                  onRequestHoverPlay={setActiveHoverPostId}
                  onOpenVideoInReels={(videoPost) => {
                    const queue = activeList.filter((p) =>
                      Boolean(p.videoUrl || p.hasVideoChunks || p.mediaType === 'video')
                    );
                    window.dispatchEvent(new CustomEvent('wavelink:navigate-tab', { detail: 'videos' }));
                    window.setTimeout(() => {
                      window.dispatchEvent(
                        new CustomEvent('wavelink:open-reels-queue', {
                          detail: {
                            startPost: videoPost,
                            queue: queue.length > 0 ? queue : [videoPost]
                          }
                        })
                      );
                    }, 40);
                  }}
                  onOpenPostDetail={(target) => onSelectPostId(target.id)}
                  onLongPressQuickActions={(target) => onSelectPostId(target.id)}
                />
              );
            })}
          </div>

          {canLoadMore && (
            <div className="text-center pt-1">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void handleLoadMore()}
                className="min-h-[44px] px-6 py-2.5 rounded-2xl bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-hairline)] text-xs font-extrabold transition cursor-pointer disabled:opacity-60"
              >
                {loadingMore
                  ? isSw
                    ? 'Inapakia...'
                    : 'Loading...'
                  : isSw
                  ? 'Onyesha Zaidi'
                  : 'Load more'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
   2. SAVED POSTS SECTION (Lazy-loaded & Cached)
============================================================================ */
interface ProfileSavedSectionProps {
  uid: string;
  savedPostIds: string[];
  language: 'en' | 'sw';
  onSelectPostId: (postId: string) => void;
  onSavedLoaded?: (posts: Post[]) => void;
}

export const ProfileSavedSection: React.FC<ProfileSavedSectionProps> = ({
  uid,
  savedPostIds,
  language,
  onSelectPostId,
  onSavedLoaded
}) => {
  const isSw = language === 'sw';
  const [savedPosts, setSavedPosts] = useState<Post[]>(
    () => getProfileCacheEntry(uid)?.savedPosts || []
  );
  const [loading, setLoading] = useState<boolean>(
    () => savedPostIds.length > 0 && !getProfileCacheEntry(uid)?.savedPosts
  );
  const [error, setError] = useState<{ message: string; isQuota: boolean } | null>(null);
  const [visibleLimit, setVisibleLimit] = useState<number>(PROFILE_POSTS_PAGE_SIZE);
  const [retryNonce, setRetryNonce] = useState(0);
  const [activeHoverPostId, setActiveHoverPostId] = useState<string | null>(null);

  const savedKey = savedPostIds.join(',');

  useEffect(() => {
    if (!uid) return;
    if (savedPostIds.length === 0) {
      setSavedPosts([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    loadProfileSavedPosts(uid, savedPostIds)
      .then((rows) => {
        if (!cancelled) {
          setSavedPosts(rows);
          onSavedLoaded?.(rows);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const isQuota = isFirestoreQuotaError(err);
          setError({
            isQuota,
            message: isQuota
              ? 'Firestore quota reached while loading saved posts.'
              : 'Could not load saved posts right now.'
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [uid, savedKey, retryNonce]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleDeleted = (ev: Event) => {
      const postId = (ev as CustomEvent<{ postId?: string }>)?.detail?.postId;
      if (!postId) return;
      setSavedPosts((prev) => {
        const next = prev.filter((p) => p.id !== postId);
        onSavedLoaded?.(next);
        return next;
      });
    };
    window.addEventListener(POST_DELETED_EVENT, handleDeleted);
    return () => window.removeEventListener(POST_DELETED_EVENT, handleDeleted);
  }, [onSavedLoaded]);

  if (loading) {
    return <ProfileSectionSkeleton grid />;
  }

  if (error) {
    return (
      <ErrorState
        compact
        isQuotaExceeded={error.isQuota}
        message={error.message}
        onRetry={() => setRetryNonce((n) => n + 1)}
      />
    );
  }

  if (savedPosts.length === 0) {
    return (
      <EmptyState
        compact
        icon={<Bookmark size={22} />}
        title={isSw ? 'Hakuna machapisho yaliyohifadhiwa' : 'No saved posts yet'}
        message={
          isSw
            ? 'Gusa alama ya hifadhi kwenye chapisho lolote ukipende kuliona hapa.'
            : 'Tap Save on any post across WaveLink to keep it organized here.'
        }
      />
    );
  }

  const visible = savedPosts.slice(0, visibleLimit);

  return (
    <div className="space-y-4">
      <div className="wavelink-profile-posts-grid">
        {visible.map((post) => (
          <UnifiedPostCard
            key={post.id}
            post={post}
            isLiked={Boolean(post.likes?.includes(uid))}
            aspectOverride="square"
            compact={true}
            activeHoverPostId={activeHoverPostId}
            onRequestHoverPlay={setActiveHoverPostId}
            onOpenVideoInReels={(target) => onSelectPostId(target.id)}
            onOpenPostDetail={(target) => onSelectPostId(target.id)}
            onLongPressQuickActions={(target) => onSelectPostId(target.id)}
          />
        ))}
      </div>

      {savedPosts.length > visibleLimit && (
        <div className="text-center">
          <button
            type="button"
            onClick={() => setVisibleLimit((prev) => prev + PROFILE_POSTS_PAGE_SIZE)}
            className="min-h-[44px] px-6 py-2.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-extrabold text-[var(--text-primary)] cursor-pointer"
          >
            {isSw ? 'Onyesha Zaidi' : 'Load more'}
          </button>
        </div>
      )}
    </div>
  );
};

/* ============================================================================
   3. ACHIEVEMENTS SECTION
============================================================================ */
interface ProfileAchievementsSectionProps {
  profile: UserProfile | null;
  progression: ProfileProgressionSummary;
  isOwnProfile: boolean;
  isSimpleMode: boolean;
  checkedInToday: boolean;
  totalPosts: number;
  language: 'en' | 'sw';
  selectedBadgeId: string | null;
  onSelectBadge: (badgeId: string | null) => void;
  onToggleHighlightBadge: (badgeId: string) => Promise<void>;
  onSelectHighlightedBadgeId: (badgeId: string | null) => Promise<void>;
  onOpenCheckIn: () => void;
  onGoToChallenges: () => void;
}

export const ProfileAchievementsSection: React.FC<ProfileAchievementsSectionProps> = ({
  profile,
  progression,
  isOwnProfile,
  isSimpleMode,
  checkedInToday,
  totalPosts,
  language,
  selectedBadgeId,
  onSelectBadge,
  onToggleHighlightBadge,
  onSelectHighlightedBadgeId,
  onOpenCheckIn,
  onGoToChallenges
}) => {
  return (
    <div className="space-y-4">
      <ProfileLevelCard
        levelInfo={progression.levelInfo}
        streak={progression.streak}
        language={language}
        isSimpleMode={isSimpleMode}
      />

      {isOwnProfile && (
        <ProfileNextGoalsCard
          levelInfo={progression.levelInfo}
          streak={progression.streak}
          checkedInToday={checkedInToday}
          earnedBadgeIds={progression.earnedBadgeIds}
          challengeJoinedCount={progression.challengeStats.joined}
          language={language}
          onOpenCheckIn={onOpenCheckIn}
          onOpenAchievements={() => {}}
          onOpenChallenges={onGoToChallenges}
        />
      )}

      <ProfileFavoriteBadgesCard
        displayedHighlightedBadges={progression.displayedHighlightedBadges}
        earnedCount={progression.earnedBadges.length}
        totalCount={12}
        language={language}
        onOpenAchievements={() => {}}
        onSelectBadge={(id) => onSelectBadge(id)}
      />

      <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 space-y-2">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
          {language === 'sw' ? 'Beji Zilizopatikana' : 'Earned Badges'}
        </h3>
        <EarnedBadgesRow
          profile={profile}
          isOwnProfile={isOwnProfile}
          language={language}
          onSelectHighlightedBadge={onSelectHighlightedBadgeId}
        />
      </div>

      <ProfileAchievementsTab
        earnedBadges={progression.earnedBadges}
        earnedBadgeIds={progression.earnedBadgeIds}
        highlightedBadges={progression.highlightedBadges}
        isOwnProfile={isOwnProfile}
        streak={progression.streak}
        longestStreak={progression.longestStreak}
        daysActive={progression.daysActive}
        totalPosts={totalPosts}
        totalLikesReceived={progression.totalLikesReceived}
        language={language}
        selectedBadgeId={selectedBadgeId}
        onSelectBadge={onSelectBadge}
        onToggleHighlightBadge={onToggleHighlightBadge}
        onGoToChallenges={onGoToChallenges}
      />
    </div>
  );
};

/* ============================================================================
   4. CHALLENGES SECTION
============================================================================ */
interface ProfileChallengesSectionProps {
  progression: ProfileProgressionSummary;
  userPosts: Post[];
  weeklyWinnerChallengeTitle?: string;
  weeklyWinnerHashtag?: string;
  isOwnProfile: boolean;
  language: 'en' | 'sw';
}

export const ProfileChallengesSection: React.FC<ProfileChallengesSectionProps> = ({
  progression,
  userPosts,
  weeklyWinnerChallengeTitle,
  weeklyWinnerHashtag,
  isOwnProfile,
  language
}) => {
  return (
    <ProfileChallengesTab
      challengeStats={progression.challengeStats}
      recentChallenges={progression.recentChallenges}
      userPosts={userPosts}
      weeklyWinnerChallengeTitle={weeklyWinnerChallengeTitle}
      weeklyWinnerHashtag={weeklyWinnerHashtag}
      isOwnProfile={isOwnProfile}
      language={language}
    />
  );
};

/* ============================================================================
   5. INSIGHTS SECTION (Owner)
============================================================================ */
interface ProfileInsightsSectionProps {
  ownerUid: string;
  ownerPosts: Post[];
  language: 'en' | 'sw';
  onSelectPost: (postId: string) => void;
  onOpenFullAnalytics: () => void;
}

export const ProfileInsightsSection: React.FC<ProfileInsightsSectionProps> = ({
  ownerUid,
  ownerPosts,
  language,
  onSelectPost,
  onOpenFullAnalytics
}) => {
  const isSw = language === 'sw';
  return (
    <div className="space-y-4">
      <ProfileInsightsCard
        ownerUid={ownerUid}
        ownerPosts={ownerPosts}
        language={language}
        onSelectPost={onSelectPost}
      />

      <button
        type="button"
        onClick={onOpenFullAnalytics}
        className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--accent-primary)]/40 text-xs sm:text-sm font-extrabold text-[var(--text-primary)] inline-flex items-center justify-center gap-2 transition cursor-pointer"
      >
        <BarChart3 size={16} className="text-[var(--accent-primary)]" />
        <span>
          {isSw ? 'Fungua Takwimu Kamili za Mbunifu' : 'Open Full Creator Analytics'}
        </span>
      </button>
    </div>
  );
};

/* ============================================================================
   6. ABOUT SECTION (Visitors & Owner)
============================================================================ */
export { ProfileAboutTab as ProfileAboutSection };

/* ============================================================================
   7. ADMIN TOOLS SECTION
============================================================================ */
interface ProfileAdminToolsSectionProps {
  isAdmin: boolean;
  isSupportHelper: boolean;
  language: 'en' | 'sw';
  onOpenAdminPanel?: () => void;
  onOpenAdminSub: (
    sub: 'admin_updates' | 'admin_challenges' | 'moderation_queue' | 'developer' | 'upgrades'
  ) => void;
}

export const ProfileAdminToolsSection: React.FC<ProfileAdminToolsSectionProps> = ({
  isAdmin,
  isSupportHelper,
  language,
  onOpenAdminPanel,
  onOpenAdminSub
}) => {
  const isSw = language === 'sw';
  const cards = [
    ...(onOpenAdminPanel
      ? [
          {
            id: 'panel',
            title: isSupportHelper ? 'Support Helper Desk' : isSw ? 'Dashibodi ya Admin' : 'Admin Dashboard',
            subtitle: 'Users, announcements, verification & platform controls',
            icon: <ShieldCheck size={18} />,
            iconBg: 'bg-blue-600 text-white',
            onClick: onOpenAdminPanel
          }
        ]
      : []),
    ...(isAdmin
      ? [
          {
            id: 'updates',
            title: 'Admin Updates Manager',
            subtitle: 'Post platform announcements & release notes',
            icon: <Sparkles size={18} />,
            iconBg: 'bg-indigo-500/15 text-indigo-600',
            onClick: () => onOpenAdminSub('admin_updates')
          },
          {
            id: 'challenges',
            title: 'Challenges & Custom Badges',
            subtitle: 'Create weekly challenges & award winner badges',
            icon: <Trophy size={18} />,
            iconBg: 'bg-amber-500/15 text-amber-600',
            onClick: () => onOpenAdminSub('admin_challenges')
          },
          {
            id: 'moderation',
            title: 'Moderation Queue',
            subtitle: 'Review community flags, safety reports & appeals',
            icon: <ShieldCheck size={18} />,
            iconBg: 'bg-rose-500/15 text-rose-600',
            onClick: () => onOpenAdminSub('moderation_queue')
          },
          {
            id: 'developer',
            title: 'Developer Diagnostics',
            subtitle: 'Run upload self-tests & inspect failed queues',
            icon: <Terminal size={18} />,
            iconBg: 'bg-emerald-500/15 text-emerald-600',
            onClick: () => onOpenAdminSub('developer')
          },
          {
            id: 'upgrades',
            title: 'Community Upgrade Ideas',
            subtitle: 'View and respond to user feedback & suggestions',
            icon: <Lightbulb size={18} />,
            iconBg: 'bg-amber-500/15 text-amber-600',
            onClick: () => onOpenAdminSub('upgrades')
          }
        ]
      : [])
  ];

  return (
    <div className="space-y-2.5">
      {cards.map((card) => (
        <button
          key={card.id}
          type="button"
          onClick={card.onClick}
          className="w-full min-h-[56px] p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--accent-primary)]/40 flex items-center gap-3 text-left transition cursor-pointer"
        >
          <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${card.iconBg}`}>
            {card.icon}
          </span>
          <div className="min-w-0 flex-1">
            <span className="text-sm font-extrabold text-[var(--text-primary)] block truncate">
              {card.title}
            </span>
            <span className="text-xs text-[var(--text-secondary)] block truncate">
              {card.subtitle}
            </span>
          </div>
        </button>
      ))}
    </div>
  );
};
