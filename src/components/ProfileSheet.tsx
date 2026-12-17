import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Ban, ExternalLink, Lock, X } from 'lucide-react';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import {
  db,
  fetchUserProfileCached,
  isFirestoreQuotaError,
  notifyQuotaExceeded
} from '../firebase';
import { getLocalDateKey, useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { useSimpleMode } from '../context/SimpleModeContext';
import { useProfileSheet } from '../context/ProfileSheetContext';
import { Post, UserProfile } from '../types';
import { canVisitorViewProgression, resolveProfileProgression } from '../config/progressionConfig';
import { getAfricanCountryMeta } from '../utils/africanCultureConfig';
import {
  pinPostForOwner,
  reorderPinnedPostsForOwner,
  unpinPostForOwner
} from '../services/pinnedPostsService';
import { recordQualifiedProfileView } from '../services/viewCountService';
import { EmptyState, ErrorState, Skeleton, SkeletonCircle } from './ui/FeedbackStates';
import { emitAppToast } from './ui';
import { toggleFollowUser } from '../services/notificationService';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { useBackCloseLayer } from '../utils/scrollAndBack';
import {
  ProfileCompactHeader,
  ProfileHomeMenu,
  ProfileSectionErrorBoundary,
  type ProfileSectionId
} from './ProfileCompactHeader';
import { ProfileSectionSkeleton } from './ProfileSectionScreens';
import { getProfileCacheEntry } from '../services/profileSectionCache';
import { isPostDeleted, POST_DELETED_EVENT } from '../services/postService';

const LazyProfilePostsSection = lazyWithRetry(
  () => import('./ProfileSectionScreens').then((m) => ({ default: m.ProfilePostsSection })),
  'sheet-profile-posts'
);
const LazyProfileAchievementsSection = lazyWithRetry(
  () => import('./ProfileSectionScreens').then((m) => ({ default: m.ProfileAchievementsSection })),
  'sheet-profile-achievements'
);
const LazyProfileChallengesSection = lazyWithRetry(
  () => import('./ProfileSectionScreens').then((m) => ({ default: m.ProfileChallengesSection })),
  'sheet-profile-challenges'
);
const LazyProfileInsightsSection = lazyWithRetry(
  () => import('./ProfileSectionScreens').then((m) => ({ default: m.ProfileInsightsSection })),
  'sheet-profile-insights'
);
const LazyProfileSavedSection = lazyWithRetry(
  () => import('./ProfileSectionScreens').then((m) => ({ default: m.ProfileSavedSection })),
  'sheet-profile-saved'
);
const LazyProfileAboutSection = lazyWithRetry(
  () => import('./ProfileSectionScreens').then((m) => ({ default: m.ProfileAboutSection })),
  'sheet-profile-about'
);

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
  const { appearanceTheme } = useTheme();
  const { language } = useLanguage();
  const { isSimpleMode } = useSimpleMode();
  const { stack, closeTopProfile, closeAllProfiles } = useProfileSheet();

  const currentTarget = stack.length > 0 ? stack[stack.length - 1] : null;
  const isOpen = Boolean(currentTarget);
  const langCode: 'en' | 'sw' = language === 'sw' ? 'sw' : 'en';
  const isSw = langCode === 'sw';

  const [resolvedUid, setResolvedUid] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<{ message: string; isQuota: boolean } | null>(null);
  const [loadedPosts, setLoadedPosts] = useState<Post[]>([]);
  const [selectedBadgeId, setSelectedBadgeId] = useState<string | null>(null);
  const [sheetSection, setSheetSection] = useState<ProfileSectionId | null>(null);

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

  // Remember nothing about which section was open when leaving/switching targets
  useEffect(() => {
    setSheetSection(null);
    setSelectedBadgeId(null);
    setDragOffsetY(0);
    if (scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }
  }, [isOpen, currentTarget?.uid, currentTarget?.username]);

  // Scroll to top cleanly when opening a section inside the sheet
  useEffect(() => {
    if (scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }
  }, [sheetSection]);

  // Remove deleted posts immediately across open ProfileSheet drawers
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleDeleted = (ev: Event) => {
      const postId = (ev as CustomEvent<{ postId?: string }>)?.detail?.postId;
      if (!postId) return;
      setLoadedPosts((prev) => prev.filter((p) => p.id !== postId));
    };
    window.addEventListener(POST_DELETED_EVENT, handleDeleted);
    return () => window.removeEventListener(POST_DELETED_EVENT, handleDeleted);
  }, []);

  // Hardware Back / Browser Back / Swipe Back steps 1 level up from section -> ProfileSheet Home
  useBackCloseLayer('profile-sheet-section', isOpen && sheetSection !== null, () => {
    setSheetSection(null);
  });

  // Resolve target profile (uses fetchUserProfileCached -> 1 read max, or 0 reads for own profile)
  useEffect(() => {
    if (!currentTarget) {
      setResolvedUid(null);
      setProfile(null);
      setLoadedPosts([]);
      setProfileError(null);
      return;
    }

    let cancelled = false;
    setProfileError(null);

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

        if (!uid && currentTarget.username) {
          const lower = currentTarget.username.trim().replace(/^@+/, '').toLowerCase();
          if (lower) {
            const unameSnap = await getDoc(doc(db, 'usernames', lower));
            if (unameSnap.exists()) {
              uid = String(unameSnap.data()?.uid || '').trim();
            } else {
              const q = query(
                collection(db, 'users'),
                where('usernameLower', '==', lower),
                limit(1)
              );
              let snap = await getDocs(q);
              if (snap.empty) {
                snap = await getDocs(
                  query(
                    collection(db, 'users'),
                    where('username', 'in', [lower, `@${lower}`]),
                    limit(1)
                  )
                );
              }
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

        if (!cancelled) {
          setResolvedUid(uid);
          const cachedPosts = getProfileCacheEntry(uid)?.posts;
          setLoadedPosts((cachedPosts || []).filter((p) => !isPostDeleted(p.id)));
        }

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

  // Helper that cleanly unwinds an open section back layer before popping/closing the sheet stack
  const runAfterUnwindingSection = (action: () => void) => {
    if (sheetSection !== null) {
      setSheetSection(null);
      window.setTimeout(action, 20);
    } else {
      action();
    }
  };

  const handleCloseSheet = () => {
    runAfterUnwindingSection(() => closeTopProfile());
  };

  const handleOpenFullClick = () => {
    if (!resolvedUid) return;
    runAfterUnwindingSection(() => {
      closeAllProfiles();
      onOpenFullProfile(resolvedUid);
    });
  };

  const handleMessageClick = () => {
    if (!resolvedUid) return;
    runAfterUnwindingSection(() => {
      closeAllProfiles();
      onMessageUser(resolvedUid);
    });
  };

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
        userProfile?.displayName || currentUser.displayName || 'User',
        resolvedUid,
        profile?.displayName || 'User',
        wasFollowing
      );
    } catch {
      await updateUserProfile({ followingIds: myFollowingIds }).catch(() => {});
      emitAppToast("Couldn't save action. Try again.", 'error');
    } finally {
      setFollowBusy(false);
    }
  };

  const handleSelectPostById = (postId: string) => {
    const cacheEntry = resolvedUid ? getProfileCacheEntry(resolvedUid) : undefined;
    const allKnownPosts = [
      ...(cacheEntry?.pinnedPosts || []),
      ...(cacheEntry?.posts || []),
      ...(cacheEntry?.savedPosts || []),
      ...(cacheEntry?.taggedPosts || []),
      ...loadedPosts
    ];
    const post = allKnownPosts.find((p) => p.id === postId);
    if (!post) {
      handleOpenFullClick();
      return;
    }

    const isVideo = Boolean(post.videoUrl || post.hasVideoChunks || post.mediaType === 'video');
    if (isVideo && onOpenVideoInReels) {
      const queue = allKnownPosts.filter((p) =>
        Boolean(p.videoUrl || p.hasVideoChunks || p.mediaType === 'video')
      );
      const uniqueQueue = Array.from(new Map(queue.map((p) => [p.id, p])).values());
      runAfterUnwindingSection(() => {
        closeAllProfiles();
        onOpenVideoInReels(post, uniqueQueue.length > 0 ? uniqueQueue : [post]);
      });
      return;
    }

    if (onOpenPost) {
      runAfterUnwindingSection(() => {
        closeAllProfiles();
        onOpenPost(post);
      });
      return;
    }

    handleOpenFullClick();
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
      handleCloseSheet();
    } else {
      setDragOffsetY(0);
    }
  };

  if (!isOpen) return null;

  const displayedName =
    profile?.displayName ||
    currentTarget?.initialProfile?.displayName ||
    profile?.username?.replace(/^@/, '') ||
    'User';
  const displayedUsername = profile?.username
    ? profile.username.startsWith('@')
      ? profile.username
      : `@${profile.username}`
    : currentTarget?.username
    ? `@${currentTarget.username.replace(/^@/, '')}`
    : '';
  const displayedBio = (profile?.bio || '').trim();
  const effectivePostsCount =
    loadedPosts.length > 0
      ? loadedPosts.length
      : typeof (profile as any)?.postsCount === 'number'
      ? (profile as any).postsCount
      : 0;
  const followersCount = Array.isArray((profile as any)?.followerIds)
    ? (profile as any).followerIds.length
    : typeof (profile as any)?.followersCount === 'number'
    ? (profile as any).followersCount
    : 0;
  const followingCount = Array.isArray(profile?.followingIds) ? profile.followingIds.length : 0;

  const progression = resolveProfileProgression(profile, effectivePostsCount, 0, 0);
  const canShowProgression = isOwnProfile
    ? true
    : canVisitorViewProgression({
        viewerUid: currentUser?.uid,
        viewerFollowingIds: myFollowingIds,
        targetProfile: profile
      }).allowed;
  const checkedInToday = profile?.lastDailyRewardDate === getLocalDateKey();
  const countryMeta = getAfricanCountryMeta(profile?.countryCode);
  const cacheEntry = resolvedUid ? getProfileCacheEntry(resolvedUid) : undefined;
  const postsMenuCount =
    loadedPosts.length > 0 || cacheEntry?.postsLoaded
      ? loadedPosts.length
      : typeof (profile as any)?.postsCount === 'number'
      ? (profile as any).postsCount
      : null;

  const getSectionTitle = (sec: ProfileSectionId): string => {
    switch (sec) {
      case 'posts':
        return isSw ? 'Machapisho' : 'Posts';
      case 'achievements':
        return isSw ? 'Mafanikio' : 'Achievements';
      case 'challenges':
        return isSw ? 'Mashindano' : 'Challenges';
      case 'insights':
        return isSw ? 'Takwimu' : 'Insights';
      case 'saved':
        return isSw ? 'Zilizohifadhiwa' : 'Saved';
      case 'about':
        return isSw ? 'Kuhusu' : 'About';
      default:
        return displayedUsername || displayedName;
    }
  };

  const handleSelectMenuSection = (section: ProfileSectionId) => {
    if (section === 'settings' || section === 'admin_tools') {
      handleOpenFullClick();
      return;
    }
    setSheetSection(section);
  };

  const renderSheetSectionContent = () => {
    if (!resolvedUid || !sheetSection) return null;
    switch (sheetSection) {
      case 'posts':
        return (
          <LazyProfilePostsSection
            targetUid={resolvedUid}
            activeProfile={profile}
            currentUserId={currentUser?.uid}
            isOwnProfile={isOwnProfile}
            isPrivateRestricted={isPrivateRestricted}
            language={langCode}
            onUpdateProfile={updateUserProfile}
            onSelectPostId={handleSelectPostById}
            onTogglePinPost={async (postId) => {
              if (!isOwnProfile || !currentUser?.uid) return;
              const currentPinned = profile?.pinnedPostIds || [];
              if (currentPinned.includes(postId)) {
                const res = await unpinPostForOwner(currentUser.uid, postId, currentPinned);
                await updateUserProfile({
                  pinnedPostIds: res.pinnedPostIds,
                  pinnedPostId: res.pinnedPostIds[0] || ''
                });
              } else {
                const res = await pinPostForOwner(currentUser.uid, postId, currentPinned);
                if (!res.ok && res.message) {
                  emitAppToast(res.message, 'error');
                  return;
                }
                await updateUserProfile({
                  pinnedPostIds: res.pinnedPostIds,
                  pinnedPostId: res.pinnedPostIds[0] || ''
                });
              }
            }}
            onReorderPinnedPosts={async (orderedIds) => {
              if (!isOwnProfile || !currentUser?.uid) return;
              const clean = await reorderPinnedPostsForOwner(currentUser.uid, orderedIds);
              await updateUserProfile({
                pinnedPostIds: clean,
                pinnedPostId: clean[0] || ''
              });
            }}
            onPostsLoaded={(rows) => setLoadedPosts(rows)}
          />
        );

      case 'achievements':
        return (
          <LazyProfileAchievementsSection
            profile={profile}
            progression={progression}
            isOwnProfile={isOwnProfile}
            isSimpleMode={isSimpleMode}
            checkedInToday={checkedInToday}
            totalPosts={effectivePostsCount}
            language={langCode}
            selectedBadgeId={selectedBadgeId}
            onSelectBadge={setSelectedBadgeId}
            onToggleHighlightBadge={async (badgeId) => {
              if (!isOwnProfile) return;
              const cur = Array.isArray(userProfile?.highlightedBadges)
                ? userProfile.highlightedBadges
                : [];
              const next = cur.includes(badgeId)
                ? cur.filter((id) => id !== badgeId)
                : cur.length >= 3
                ? [...cur.slice(1), badgeId]
                : [...cur, badgeId];
              await updateUserProfile({ highlightedBadges: next });
            }}
            onSelectHighlightedBadgeId={async (badgeId) => {
              if (!isOwnProfile) return;
              await updateUserProfile({ highlightedBadgeId: badgeId });
            }}
            onOpenCheckIn={handleOpenFullClick}
            onGoToChallenges={() => setSheetSection('challenges')}
          />
        );

      case 'challenges':
        return (
          <LazyProfileChallengesSection
            progression={progression}
            userPosts={loadedPosts}
            weeklyWinnerChallengeTitle={profile?.weeklyWinnerChallengeTitle}
            weeklyWinnerHashtag={profile?.weeklyWinnerHashtag}
            isOwnProfile={isOwnProfile}
            language={langCode}
          />
        );

      case 'insights':
        return currentUser?.uid ? (
          <LazyProfileInsightsSection
            ownerUid={currentUser.uid}
            ownerPosts={loadedPosts}
            language={langCode}
            onSelectPost={handleSelectPostById}
            onOpenFullAnalytics={handleOpenFullClick}
          />
        ) : null;

      case 'saved':
        return (
          <LazyProfileSavedSection
            uid={resolvedUid}
            savedPostIds={userProfile?.savedPostIds || []}
            language={langCode}
            onSelectPostId={handleSelectPostById}
          />
        );

      case 'about':
        return (
          <LazyProfileAboutSection
            profile={profile}
            displayedName={displayedName}
            displayedUsername={displayedUsername}
            displayedBio={displayedBio}
            countryLabel={countryMeta.nameEn}
            countryFlag={countryMeta.flag}
            language={langCode}
            isOwnProfile={isOwnProfile}
            onEditProfile={handleOpenFullClick}
            onOpenPrivacy={handleOpenFullClick}
          />
        );

      default:
        return null;
    }
  };

  return (
    <div
      className="fixed inset-0 z-[85] flex items-end md:items-stretch md:justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={`${displayedName} profile`}
    >
      {/* Backdrop */}
      <div
        onClick={handleCloseSheet}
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
        <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-[var(--border-hairline)] shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            {sheetSection !== null ? (
              <button
                type="button"
                onClick={() => setSheetSection(null)}
                aria-label={isSw ? 'Rudi kwenye wasifu' : 'Back to profile menu'}
                className="w-11 h-11 rounded-full flex items-center justify-center hover:bg-[var(--bg-subtle)] text-[var(--text-primary)] shrink-0 cursor-pointer"
              >
                <ArrowLeft size={20} />
              </button>
            ) : stack.length > 1 ? (
              <button
                type="button"
                onClick={handleCloseSheet}
                aria-label="Back to previous profile"
                className="w-11 h-11 rounded-full flex items-center justify-center hover:bg-[var(--bg-subtle)] text-[var(--text-primary)] shrink-0 cursor-pointer"
              >
                <ArrowLeft size={20} />
              </button>
            ) : null}
            <span className="text-sm font-extrabold text-[var(--text-primary)] truncate">
              {sheetSection !== null ? getSectionTitle(sheetSection) : displayedUsername || displayedName}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {resolvedUid && !isMutuallyBlocked && (
              <button
                type="button"
                onClick={handleOpenFullClick}
                className="min-h-[44px] px-3 rounded-xl text-xs font-extrabold text-[var(--accent-primary,#2563EB)] hover:bg-[var(--bg-subtle)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>{isSw ? 'Fungua wasifu' : 'Open full profile'}</span>
                <ExternalLink size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={handleCloseSheet}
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
          className="flex-1 overflow-y-auto overscroll-contain px-4 py-3 space-y-3"
        >
          {profileLoading && !profile ? (
            <div className="space-y-4" role="status" aria-busy="true" aria-label="Loading profile">
              <div className="flex items-center gap-3.5">
                <SkeletonCircle size={60} />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-5 w-40" />
                  <Skeleton className="h-3.5 w-28" />
                </div>
              </div>
              <Skeleton className="h-10 w-full rounded-xl" />
              <div className="grid grid-cols-2 gap-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-14 w-full rounded-2xl" />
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
              onAction={handleCloseSheet}
            />
          ) : sheetSection !== null ? (
            <div className="wavelink-profile-slide-screen pb-4">
              <ProfileSectionErrorBoundary
                sectionKey={`${resolvedUid}-${sheetSection}`}
                language={langCode}
                onBack={() => setSheetSection(null)}
              >
                <Suspense
                  fallback={
                    <ProfileSectionSkeleton
                      grid={sheetSection === 'posts' || sheetSection === 'saved'}
                    />
                  }
                >
                  {renderSheetSectionContent()}
                </Suspense>
              </ProfileSectionErrorBoundary>
            </div>
          ) : (
            <>
              <ProfileCompactHeader
                profile={profile}
                targetUid={resolvedUid || ''}
                isOwnProfile={isOwnProfile}
                isProUser={Boolean(profile?.isPro)}
                isVerifiedUser={Boolean((profile as any)?.isVerified || (profile as any)?.verifiedBadge)}
                activeTheme={appearanceTheme}
                language={langCode}
                postsCount={effectivePostsCount}
                followersCount={followersCount}
                followingCount={followingCount}
                levelInfo={progression.levelInfo}
                streak={progression.streak}
                canShowProgression={canShowProgression}
                highlightedBadgeIds={progression.displayedHighlightedBadges}
                hasActiveSpark={false}
                isFollowing={isFollowing}
                followBusy={followBusy}
                onToggleFollow={handleToggleFollow}
                onEditProfile={handleOpenFullClick}
                onMessage={handleMessageClick}
                onOpenAchievements={(badgeId) => {
                  setSelectedBadgeId(badgeId || null);
                  setSheetSection('achievements');
                }}
                onOpenPosts={() => setSheetSection('posts')}
                compactForSheet={true}
              />

              {isPrivateRestricted ? (
                <EmptyState
                  compact
                  icon={<Lock size={22} />}
                  title={isSw ? 'Akaunti hii ni ya faragha' : 'This account is private'}
                  message={isSw ? 'Fuata ili kuona machapisho' : 'Follow to see posts'}
                  actionLabel={isFollowing ? undefined : isSw ? 'Fuata' : 'Follow'}
                  onAction={isFollowing ? undefined : handleToggleFollow}
                />
              ) : (
                <ProfileHomeMenu
                  isOwnProfile={isOwnProfile}
                  isAdmin={false}
                  canShowProgression={canShowProgression}
                  language={langCode}
                  postsCount={postsMenuCount}
                  badgesCount={progression.earnedBadges.length}
                  insightsViewsCount={null}
                  savedCount={userProfile?.savedPostIds?.length || 0}
                  challengeJoinedCount={progression.challengeStats.joined}
                  activeSection={null}
                  onSelectSection={handleSelectMenuSection}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
