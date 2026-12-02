import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  ExternalLink,
  Eye,
  Film,
  Grid,
  Lock,
  MessageCircle,
  Pin,
  Sparkles,
  UserCheck,
  UserPlus,
  X
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  QueryDocumentSnapshot,
  startAfter,
  where,
  DocumentData
} from 'firebase/firestore';
import {
  db,
  fetchUserProfileCached,
  isFirestoreQuotaError,
  notifyQuotaExceeded
} from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useProfileSheet } from '../context/ProfileSheetContext';
import { Post, UserProfile } from '../types';
import { Avatar } from './Avatar';
import { StyledName } from './StyledName';
import { resolveProfileProgression } from '../config/progressionConfig';
import {
  fetchPinnedPostsByIds,
  getEffectivePinnedPostIds
} from '../services/pinnedPostsService';
import {
  canShowPostViewCount,
  formatViewCount,
  getPostViewCount,
  recordQualifiedProfileView
} from '../services/viewCountService';
import { EmptyState, ErrorState, Skeleton, SkeletonCircle } from './ui/FeedbackStates';
import { emitAppToast } from './ui';
import { toggleFollowUser } from '../services/notificationService';
import { deriveVideoPosterUrl, resolveMediaUrl } from '../utils/mediaUrl';

const POSTS_PAGE_SIZE = 12;

interface ProfileSheetProps {
  onOpenFullProfile: (uid: string) => void;
  onMessageUser: (uid: string) => void;
  onOpenPost?: (post: Post) => void;
  onOpenVideoInReels?: (post: Post, queue: Post[]) => void;
}

export const ProfileSheet: React.FC<ProfileSheetProps> = ({
  onOpenFullProfile,
  onMessageUser,
  onOpenPost,
  onOpenVideoInReels
}) => {
  const { currentUser, userProfile, updateUserProfile } = useAuth();
  const { stack, closeTopProfile, closeAllProfiles } = useProfileSheet();

  const currentTarget = stack.length > 0 ? stack[stack.length - 1] : null;
  const isOpen = Boolean(currentTarget);

  const [resolvedUid, setResolvedUid] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<{ message: string; isQuota: boolean } | null>(null);

  const [pinnedPosts, setPinnedPosts] = useState<Post[]>([]);
  const [pinnedLoading, setPinnedLoading] = useState(false);

  const [posts, setPosts] = useState<Post[]>([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [postsError, setPostsError] = useState<{ message: string; isQuota: boolean } | null>(null);
  const lastPostDocRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);

  const [followBusy, setFollowBusy] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  // Mobile swipe-down state
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const dragStartYRef = useRef<number | null>(null);
  const dragStartTimeRef = useRef<number>(0);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  const isLiteMode =
    typeof document !== 'undefined' && document.documentElement.classList.contains('wl-lite');

  const isOwnProfile = Boolean(resolvedUid && currentUser?.uid && resolvedUid === currentUser.uid);

  const myFollowingIds = useMemo(
    () => (Array.isArray(userProfile?.followingIds) ? userProfile.followingIds : []),
    [userProfile?.followingIds]
  );
  const isFollowing = Boolean(resolvedUid && myFollowingIds.includes(resolvedUid));

  const isMutuallyBlocked = useMemo(() => {
    if (!resolvedUid || !currentUser?.uid || resolvedUid === currentUser.uid) return false;
    const myBlocked = Array.isArray(userProfile?.blockedUserIds) ? userProfile.blockedUserIds : [];
    const theirBlocked = Array.isArray(profile?.blockedUserIds) ? profile.blockedUserIds : [];
    return myBlocked.includes(resolvedUid) || theirBlocked.includes(currentUser.uid);
  }, [resolvedUid, currentUser?.uid, userProfile?.blockedUserIds, profile?.blockedUserIds]);

  const isPrivateRestricted = useMemo(() => {
    if (isOwnProfile || !profile) return false;
    const vis = profile.privacySettings?.profileVisibility || 'public';
    if (vis === 'private' && !isFollowing) return true;
    if (vis === 'followers' && !isFollowing) return true;
    return false;
  }, [isOwnProfile, profile, isFollowing]);

  // Lock body scroll subtly while sheet is open without losing underlying scroll position
  useEffect(() => {
    if (!isOpen) return;
    setDragOffsetY(0);
  }, [isOpen, currentTarget?.uid, currentTarget?.username]);

  // Resolve target profile (uses fetchUserProfileCached -> 1 read max, or username lookup -> 1 doc read)
  useEffect(() => {
    if (!currentTarget) {
      setResolvedUid(null);
      setProfile(null);
      setPinnedPosts([]);
      setPosts([]);
      setHasMore(false);
      setProfileError(null);
      setPostsError(null);
      lastPostDocRef.current = null;
      return;
    }

    let cancelled = false;
    setProfileError(null);
    setPostsError(null);
    setPinnedPosts([]);
    setPosts([]);
    setHasMore(false);
    lastPostDocRef.current = null;

    if (currentTarget.initialProfile) {
      setProfile({
        ...(currentTarget.initialProfile as UserProfile),
        id: currentTarget.uid || currentTarget.initialProfile.id || ''
      });
    } else {
      setProfile(null);
    }

    const loadProfile = async () => {
      setProfileLoading(true);
      try {
        let uid = currentTarget.uid?.trim() || '';

        // Resolve @username -> uid via /usernames/{lower} (1 cheap getDoc)
        if (!uid && currentTarget.username) {
          const lower = currentTarget.username.trim().replace(/^@+/, '').toLowerCase();
          if (lower) {
            const unameSnap = await getDoc(doc(db, 'usernames', lower));
            if (unameSnap.exists()) {
              uid = String(unameSnap.data()?.uid || '').trim();
            } else {
              // Fallback query by usernameLower (limit 1)
              const q = query(
                collection(db, 'users'),
                where('usernameLower', '==', lower),
                limit(1)
              );
              const snap = await getDocs(q);
              if (!snap.empty) {
                uid = snap.docs[0].id;
              }
            }
          }
        }

        if (!uid) {
          if (!cancelled) {
            setResolvedUid(null);
            setProfile(null);
            setProfileError({ message: 'We could not find that profile.', isQuota: false });
          }
          return;
        }

        if (!cancelled) setResolvedUid(uid);

        // If viewing own profile, use in-memory userProfile with 0 reads
        if (currentUser?.uid && uid === currentUser.uid && userProfile) {
          if (!cancelled) {
            setProfile(userProfile);
          }
          return;
        }

        const fetched = await fetchUserProfileCached(uid);
        if (!cancelled) {
          if (fetched) {
            setProfile(fetched);
          } else {
            setProfileError({ message: 'This account is no longer available.', isQuota: false });
          }
        }
      } catch (err) {
        const isQuota = isFirestoreQuotaError(err);
        if (isQuota) notifyQuotaExceeded(err);
        if (!cancelled) {
          setProfileError({
            message: isQuota
              ? 'Firestore daily quota reached. Please try again shortly.'
              : 'Could not load profile details right now.',
            isQuota
          });
        }
      } finally {
        if (!cancelled) setProfileLoading(false);
      }
    };

    void loadProfile();
    return () => {
      cancelled = true;
    };
  }, [currentTarget, currentUser?.uid, userProfile, retryToken]);

  // Count a profile view once profile resolves, is not own profile, and not mutually blocked
  useEffect(() => {
    if (!isOpen || !resolvedUid || !profile || !currentUser?.uid) return;
    if (resolvedUid === currentUser.uid) return;
    if (isMutuallyBlocked) return;
    recordQualifiedProfileView(resolvedUid, currentUser.uid);
  }, [isOpen, resolvedUid, profile, currentUser?.uid, isMutuallyBlocked]);

  // Fetch pinned posts (1 query) + first 12 posts (1 paginated getDocs query, NO onSnapshot)
  useEffect(() => {
    if (!isOpen || !resolvedUid || !profile) return;
    if (isMutuallyBlocked || isPrivateRestricted) {
      setPinnedPosts([]);
      setPosts([]);
      setHasMore(false);
      return;
    }

    let cancelled = false;

    const loadPinned = async () => {
      const pinnedIds = getEffectivePinnedPostIds(profile);
      if (pinnedIds.length === 0) {
        setPinnedPosts([]);
        return;
      }
      setPinnedLoading(true);
      try {
        const fetchedPinned = await fetchPinnedPostsByIds(pinnedIds);
        if (!cancelled) setPinnedPosts(fetchedPinned);
      } catch (err) {
        if (isFirestoreQuotaError(err)) notifyQuotaExceeded(err);
      } finally {
        if (!cancelled) setPinnedLoading(false);
      }
    };

    const loadFirstPostsPage = async () => {
      setPostsLoading(true);
      setPostsError(null);
      lastPostDocRef.current = null;
      try {
        let snap;
        try {
          snap = await getDocs(
            query(
              collection(db, 'posts'),
              where('authorId', '==', resolvedUid),
              orderBy('createdAt', 'desc'),
              limit(POSTS_PAGE_SIZE)
            )
          );
        } catch (indexErr: any) {
          // Graceful fallback if composite index (authorId + createdAt) is building
          if (
            indexErr?.code === 'failed-precondition' ||
            String(indexErr?.message || '').toLowerCase().includes('index')
          ) {
            snap = await getDocs(
              query(
                collection(db, 'posts'),
                where('authorId', '==', resolvedUid),
                limit(POSTS_PAGE_SIZE)
              )
            );
          } else {
            throw indexErr;
          }
        }

        if (cancelled) return;
        const rows = snap.docs
          .map((d) => ({ ...(d.data() as Post), id: d.id }))
          .filter(
            (p) =>
              p.isHidden !== true &&
              p.moderationStatus !== 'auto_hidden' &&
              p.moderationStatus !== 'hidden_by_staff'
          )
          .sort(
            (a, b) =>
              new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
          );

        setPosts(rows);
        lastPostDocRef.current = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
        setHasMore(snap.docs.length === POSTS_PAGE_SIZE);
      } catch (err) {
        const isQuota = isFirestoreQuotaError(err);
        if (isQuota) notifyQuotaExceeded(err);
        if (!cancelled) {
          setPostsError({
            message: isQuota
              ? 'Firestore daily quota reached while loading posts.'
              : 'Could not load posts right now.',
            isQuota
          });
        }
      } finally {
        if (!cancelled) setPostsLoading(false);
      }
    };

    void Promise.all([loadPinned(), loadFirstPostsPage()]);
    return () => {
      cancelled = true;
    };
  }, [isOpen, resolvedUid, profile, isMutuallyBlocked, isPrivateRestricted, retryToken]);

  const handleLoadMorePosts = useCallback(async () => {
    if (!resolvedUid || loadingMore || !hasMore || !lastPostDocRef.current) return;
    setLoadingMore(true);
    try {
      const snap = await getDocs(
        query(
          collection(db, 'posts'),
          where('authorId', '==', resolvedUid),
          orderBy('createdAt', 'desc'),
          startAfter(lastPostDocRef.current),
          limit(POSTS_PAGE_SIZE)
        )
      );
      const nextRows = snap.docs
        .map((d) => ({ ...(d.data() as Post), id: d.id }))
        .filter(
          (p) =>
            p.isHidden !== true &&
            p.moderationStatus !== 'auto_hidden' &&
            p.moderationStatus !== 'hidden_by_staff'
        );
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...nextRows.filter((p) => !seen.has(p.id))];
      });
      lastPostDocRef.current = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
      setHasMore(snap.docs.length === POSTS_PAGE_SIZE);
    } catch (err) {
      const isQuota = isFirestoreQuotaError(err);
      if (isQuota) notifyQuotaExceeded(err);
      setHasMore(false);
    } finally {
      setLoadingMore(false);
    }
  }, [resolvedUid, loadingMore, hasMore]);

  const handleToggleFollow = async () => {
    if (!resolvedUid || !currentUser?.uid || isOwnProfile || followBusy) return;
    setFollowBusy(true);
    const wasFollowing = isFollowing;
    const nextFollowing = wasFollowing
      ? myFollowingIds.filter((id) => id !== resolvedUid)
      : Array.from(new Set([...myFollowingIds, resolvedUid]));
    try {
      await updateUserProfile({ followingIds: nextFollowing });
      await toggleFollowUser(
        currentUser.uid,
        userProfile?.displayName || currentUser.displayName || 'Waver',
        resolvedUid,
        profile?.displayName,
        wasFollowing
      );
    } catch {
      await updateUserProfile({ followingIds: myFollowingIds }).catch(() => {});
      emitAppToast("Couldn't save action. Try again.", 'error');
    } finally {
      setFollowBusy(false);
    }
  };

  const handleMessageClick = () => {
    if (!resolvedUid) return;
    closeAllProfiles();
    onMessageUser(resolvedUid);
  };

  const handleOpenFullClick = () => {
    if (!resolvedUid) return;
    closeAllProfiles();
    onOpenFullProfile(resolvedUid);
  };

  const handleSelectPostTile = (post: Post) => {
    const isVideo = Boolean(post.videoUrl || post.hasVideoChunks || post.mediaType === 'video');
    if (isVideo && onOpenVideoInReels) {
      const queue = [...pinnedPosts, ...posts].filter((p) =>
        Boolean(p.videoUrl || p.hasVideoChunks || p.mediaType === 'video')
      );
      const uniqueQueue = Array.from(new Map(queue.map((p) => [p.id, p])).values());
      closeAllProfiles();
      onOpenVideoInReels(post, uniqueQueue.length > 0 ? uniqueQueue : [post]);
      return;
    }
    if (onOpenPost) {
      closeAllProfiles();
      onOpenPost(post);
    } else if (resolvedUid) {
      closeAllProfiles();
      onOpenFullProfile(resolvedUid);
    }
  };

  // Swipe-down touch handlers for mobile sheet
  const handleTouchStart = (e: React.TouchEvent) => {
    if (scrollBodyRef.current && scrollBodyRef.current.scrollTop > 4) return;
    dragStartYRef.current = e.touches[0]?.clientY ?? null;
    dragStartTimeRef.current = Date.now();
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (dragStartYRef.current === null) return;
    const delta = (e.touches[0]?.clientY ?? 0) - dragStartYRef.current;
    if (delta > 0) {
      setDragOffsetY(Math.min(delta, 360));
    }
  };

  const handleTouchEnd = () => {
    if (dragStartYRef.current === null) return;
    const elapsed = Math.max(1, Date.now() - dragStartTimeRef.current);
    const velocity = dragOffsetY / elapsed;
    dragStartYRef.current = null;
    if (dragOffsetY >= 90 || velocity > 0.55) {
      setDragOffsetY(0);
      closeTopProfile();
    } else {
      setDragOffsetY(0);
    }
  };

  if (!isOpen) return null;

  const displayedName =
    profile?.displayName ||
    currentTarget?.initialProfile?.displayName ||
    profile?.username?.replace(/^@/, '') ||
    'WaveLink Member';
  const displayedUsername = profile?.username
    ? profile.username.startsWith('@')
      ? profile.username
      : `@${profile.username}`
    : currentTarget?.username
    ? `@${currentTarget.username.replace(/^@/, '')}`
    : '';
  const progression = profile ? resolveProfileProgression(profile, posts.length, 0, 0) : null;
  const pinnedIdSet = new Set(pinnedPosts.map((p) => p.id));
  const nonPinnedPosts = posts.filter((p) => !pinnedIdSet.has(p.id));

  return (
    <div
      className="fixed inset-0 z-[85] flex items-end md:items-stretch md:justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={`${displayedName} profile`}
    >
      {/* Backdrop */}
      <div
        onClick={closeTopProfile}
        aria-hidden="true"
        className={`fixed inset-0 transition-opacity duration-200 ${
          isLiteMode ? 'bg-black/65' : 'bg-black/50 backdrop-blur-[2px]'
        }`}
      />

      {/* Sheet Container: Mobile ~85dvh bottom sheet; Desktop (md:) 440px right-side panel */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={
          dragOffsetY > 0
            ? { transform: `translate3d(0, ${dragOffsetY}px, 0)`, transition: 'none' }
            : undefined
        }
        className={`relative z-10 w-full h-[85dvh] max-h-[88dvh] md:h-full md:max-h-full md:w-[440px] md:max-w-[92vw] flex flex-col overflow-hidden rounded-t-3xl md:rounded-t-none md:rounded-l-3xl bg-[var(--bg-surface)] text-[var(--text-primary)] border-t md:border-t-0 md:border-l border-[var(--border-hairline)] shadow-2xl ${
          isLiteMode ? '' : 'transition-transform duration-200 ease-out'
        }`}
      >
        {/* Mobile drag handle */}
        <div className="md:hidden flex justify-center pt-2.5 pb-1 shrink-0 cursor-grab active:cursor-grabbing">
          <div className="w-10 h-1.5 rounded-full bg-[var(--border-strong,#CBD5E1)]" />
        </div>

        {/* Top bar */}
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--border-hairline)] shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            {stack.length > 1 && (
              <button
                type="button"
                onClick={closeTopProfile}
                aria-label="Back to previous profile"
                className="w-11 h-11 rounded-full flex items-center justify-center hover:bg-[var(--bg-subtle)] text-[var(--text-primary)] shrink-0 cursor-pointer"
              >
                <ArrowLeft size={20} />
              </button>
            )}
            <span className="text-sm font-extrabold text-[var(--text-primary)] truncate">
              {displayedUsername || displayedName}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {resolvedUid && !isMutuallyBlocked && (
              <button
                type="button"
                onClick={handleOpenFullClick}
                className="min-h-[44px] px-3 rounded-xl text-xs font-extrabold text-[var(--accent-primary,#2563EB)] hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>Open full profile</span>
                <ExternalLink size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={closeTopProfile}
              aria-label="Close profile sheet"
              className="w-11 h-11 rounded-full flex items-center justify-center hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Scrollable Sheet Body */}
        <div
          ref={scrollBodyRef}
          className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-5"
        >
          {/* Loading Skeleton */}
          {profileLoading && !profile ? (
            <div className="space-y-5" role="status" aria-busy="true" aria-label="Loading profile">
              <div className="flex items-center gap-3.5">
                <SkeletonCircle size={68} />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-5 w-40" />
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="h-3 w-20" />
                </div>
              </div>
              <Skeleton className="h-10 w-full rounded-xl" />
              <div className="grid grid-cols-3 gap-2">
                {Array.from({ length: 6 }).map((_, i) => (
                  <Skeleton key={i} className="aspect-square w-full rounded-xl" />
                ))}
              </div>
            </div>
          ) : profileError ? (
            <ErrorState
              compact
              isQuotaExceeded={profileError.isQuota}
              message={profileError.message}
              onRetry={() => setRetryToken((t) => t + 1)}
            />
          ) : isMutuallyBlocked ? (
            <EmptyState
              compact
              icon={<Ban size={22} />}
              title="Profile unavailable"
              message="You cannot view this profile because one of you has blocked the other."
              actionLabel="Close"
              onAction={closeTopProfile}
            />
          ) : (
            <>
              {/* Profile Header: Avatar + presence dot + StyledName + Level + Bio */}
              <div className="space-y-3">
                <div className="flex items-start gap-3.5">
                  <Avatar
                    uid={resolvedUid || undefined}
                    src={profile?.photoURL || currentTarget?.initialProfile?.photoURL}
                    alt={displayedName}
                    size="xl"
                    showStatus={true}
                    targetProfile={profile}
                  />
                  <div className="flex-1 min-w-0 space-y-1">
                    <StyledName
                      userId={resolvedUid || undefined}
                      name={displayedName}
                      profile={profile}
                      size="lg"
                    />
                    <div className="flex items-center gap-2 flex-wrap">
                      {displayedUsername && (
                        <span className="text-xs font-semibold text-[var(--text-secondary)] truncate">
                          {displayedUsername}
                        </span>
                      )}
                      {progression && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-hairline)]">
                          <Sparkles size={11} className="text-amber-500" />
                          <span>Lv. {progression.levelInfo.level}</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {profile?.bio && (
                  <p className="text-sm text-[var(--text-primary)] leading-relaxed break-words">
                    {profile.bio}
                  </p>
                )}

                {/* Action buttons (>= 44px tap targets) */}
                {!isOwnProfile && resolvedUid ? (
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={followBusy}
                      onClick={handleToggleFollow}
                      className={`min-h-[44px] px-4 rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-2 transition cursor-pointer ${
                        isFollowing
                          ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-hairline)] hover:opacity-90'
                          : 'bg-[var(--accent-primary,#2563EB)] text-white hover:opacity-95'
                      }`}
                    >
                      {isFollowing ? <UserCheck size={16} /> : <UserPlus size={16} />}
                      <span>{isFollowing ? 'Following' : 'Follow'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleMessageClick}
                      className="min-h-[44px] px-4 rounded-xl text-sm font-extrabold bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-hairline)] hover:opacity-90 inline-flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      <MessageCircle size={16} />
                      <span>Message</span>
                    </button>
                  </div>
                ) : isOwnProfile && resolvedUid ? (
                  <button
                    type="button"
                    onClick={handleOpenFullClick}
                    className="w-full min-h-[44px] px-4 rounded-xl text-sm font-extrabold bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-hairline)] hover:opacity-90 inline-flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <ExternalLink size={15} />
                    <span>Open full profile &amp; Insights</span>
                  </button>
                ) : null}
              </div>

              {/* Private Account Gate */}
              {isPrivateRestricted ? (
                <EmptyState
                  compact
                  icon={<Lock size={22} />}
                  title="This account is private"
                  message="Follow to see posts"
                  actionLabel={isFollowing ? undefined : 'Follow'}
                  onAction={isFollowing ? undefined : handleToggleFollow}
                />
              ) : (
                <>
                  {/* Pinned Row */}
                  {(pinnedLoading || pinnedPosts.length > 0 || isOwnProfile) && (
                    <section className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                          <Pin size={12} className="text-amber-500" />
                          <span>Pinned</span>
                        </h3>
                        {pinnedPosts.length > 0 && (
                          <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                            {pinnedPosts.length}/3
                          </span>
                        )}
                      </div>

                      {pinnedLoading ? (
                        <div className="grid grid-cols-3 gap-2">
                          {Array.from({ length: 3 }).map((_, idx) => (
                            <Skeleton key={idx} className="aspect-square rounded-xl" />
                          ))}
                        </div>
                      ) : pinnedPosts.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-3 text-xs font-medium text-[var(--text-secondary)]">
                          Nothing pinned yet
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-2">
                          {pinnedPosts.map((post) => (
                            <SheetPostTile
                              key={`pin-${post.id}`}
                              post={post}
                              isPinned={true}
                              showViews={canShowPostViewCount({
                                post,
                                viewerUid: currentUser?.uid,
                                authorProfile: profile
                              })}
                              onSelect={() => handleSelectPostTile(post)}
                            />
                          ))}
                        </div>
                      )}
                    </section>
                  )}

                  {/* Posts Grid (12 at a time, Load more) */}
                  <section className="space-y-2.5 pb-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                        <Grid size={12} />
                        <span>Posts</span>
                      </h3>
                    </div>

                    {postsLoading ? (
                      <div className="grid grid-cols-3 gap-2" role="status" aria-busy="true">
                        {Array.from({ length: 9 }).map((_, i) => (
                          <Skeleton key={i} className="aspect-square rounded-xl" />
                        ))}
                      </div>
                    ) : postsError ? (
                      <ErrorState
                        compact
                        isQuotaExceeded={postsError.isQuota}
                        message={postsError.message}
                        onRetry={() => setRetryToken((t) => t + 1)}
                      />
                    ) : nonPinnedPosts.length === 0 && pinnedPosts.length === 0 ? (
                      <EmptyState
                        compact
                        icon={<Grid size={20} />}
                        title="No posts yet"
                        message={
                          isOwnProfile
                            ? 'Share your first post to see it appear here.'
                            : 'This member has not shared any posts yet.'
                        }
                      />
                    ) : (
                      <>
                        <div className="grid grid-cols-3 gap-2">
                          {nonPinnedPosts.map((post) => (
                            <SheetPostTile
                              key={post.id}
                              post={post}
                              isPinned={false}
                              showViews={canShowPostViewCount({
                                post,
                                viewerUid: currentUser?.uid,
                                authorProfile: profile
                              })}
                              onSelect={() => handleSelectPostTile(post)}
                            />
                          ))}
                        </div>

                        {hasMore && (
                          <button
                            type="button"
                            disabled={loadingMore}
                            onClick={handleLoadMorePosts}
                            className="w-full min-h-[44px] mt-2 rounded-xl bg-[var(--bg-subtle)] hover:opacity-90 border border-[var(--border-hairline)] text-xs font-extrabold text-[var(--text-primary)] transition cursor-pointer"
                          >
                            {loadingMore ? 'Loading more…' : 'Load more'}
                          </button>
                        )}
                      </>
                    )}
                  </section>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

interface SheetPostTileProps {
  post: Post;
  isPinned: boolean;
  showViews: boolean;
  onSelect: () => void;
}

const SheetPostTile: React.FC<SheetPostTileProps> = ({ post, isPinned, showViews, onSelect }) => {
  const isVideo = Boolean(post.videoUrl || post.hasVideoChunks || post.mediaType === 'video');
  const posterUrl = isVideo
    ? deriveVideoPosterUrl(post)
    : resolveMediaUrl(post.imageUrls?.[0] || post.imageUrl || post.mediaUrl);
  const viewCount = getPostViewCount(post);
  const excerpt = (post.text || post.content || post.caption || '').trim();

  return (
    <button
      type="button"
      onClick={onSelect}
      className="relative aspect-square w-full rounded-xl overflow-hidden bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-left group focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary,#2563EB)] cursor-pointer"
    >
      {posterUrl ? (
        <img
          src={posterUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="w-full h-full p-2 flex items-center justify-center bg-gradient-to-br from-blue-600 to-teal-600 text-white">
          <p className="text-[11px] font-bold line-clamp-4 text-center leading-snug break-words">
            {excerpt || 'Post'}
          </p>
        </div>
      )}

      {/* Top badges */}
      <div className="absolute top-1.5 left-1.5 flex items-center gap-1 pointer-events-none">
        {isPinned && (
          <span
            title="Pinned post"
            className="w-5 h-5 rounded-full bg-amber-500 text-white flex items-center justify-center shadow-xs"
          >
            <Pin size={10} />
          </span>
        )}
        {isVideo && (
          <span className="w-5 h-5 rounded-full bg-black/60 text-white flex items-center justify-center">
            <Film size={10} />
          </span>
        )}
      </div>

      {/* Bottom view count (owner or public video opt-in) */}
      {showViews && (
        <div className="absolute inset-x-0 bottom-0 px-1.5 py-1 bg-gradient-to-t from-black/75 via-black/35 to-transparent flex items-center gap-1 text-white pointer-events-none">
          <Eye size={10} className="shrink-0" />
          <span className="text-[10px] font-bold tabular-nums">{formatViewCount(viewCount)}</span>
        </div>
      )}
    </button>
  );
};
