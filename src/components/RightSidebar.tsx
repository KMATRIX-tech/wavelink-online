import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { db, batchCacheUserProfiles } from '../firebase';
import { collection, query, orderBy, limit, getDocs, doc, setDoc, deleteDoc, updateDoc, arrayUnion, arrayRemove } from 'firebase/firestore';
import { ActiveTab, UserProfile, CreatorChallenge } from '../types';
import { LegalModal, LegalDocType } from './LegalModals';
import { triggerHaptic } from '../utils/haptics';
import { Avatar } from './Avatar';
import {
  TrendingUp,
  Trophy,
  UserPlus,
  Clock,
  Sparkles,
  Check,
  ChevronRight,
  ChevronLeft,
  ArrowRight
} from 'lucide-react';

interface RightSidebarProps {
  onNavigateTab: (tab: ActiveTab) => void;
  onSelectHashtag?: (hashtag: string) => void;
  onJoinChallenge?: (hashtag: string) => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
}

const DEFAULT_TRENDING_TAGS = [
  { tag: '#WaveLinkTZ', count: '18.4k waves', growth: '+32%' },
  { tag: '#BongoFlava', count: '14.2k waves', growth: '+28%' },
  { tag: '#WaveHustleTZ', count: '9.8k waves', growth: '+45%' },
  { tag: '#KitengeFashion', count: '6.4k waves', growth: '+19%' },
  { tag: '#AmapianoEast', count: '4.2k waves', growth: '+15%' }
];

const RIGHT_SIDEBAR_CACHE_TTL_MS = 5 * 60 * 1000;
const rightSidebarSessionCache: {
  uid: string | null;
  challenge: CreatorChallenge | null;
  creators: UserProfile[];
  fetchedAt: number;
} = {
  uid: null,
  challenge: null,
  creators: [],
  fetchedAt: 0
};

export const RightSidebar: React.FC<RightSidebarProps> = ({
  onNavigateTab,
  onSelectHashtag,
  onJoinChallenge,
  isCollapsed: controlledCollapsed,
  onToggleCollapse
}) => {
  const { currentUser, userProfile, updateUserProfile } = useAuth();
  const { t } = useLanguage();
  const [legalDoc, setLegalDoc] = useState<LegalDocType | null>(null);

  const [activeChallenge, setActiveChallenge] = useState<CreatorChallenge | null>(() =>
    rightSidebarSessionCache.challenge
  );
  const [suggestedCreators, setSuggestedCreators] = useState<UserProfile[]>(() =>
    rightSidebarSessionCache.uid === (currentUser?.uid || null)
      ? rightSidebarSessionCache.creators
      : []
  );
  const [followedIds, setFollowedIds] = useState<string[]>(userProfile?.followingIds || []);

  const [internalCollapsed, setInternalCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('wavelink_right_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const isCollapsed = controlledCollapsed !== undefined ? controlledCollapsed : internalCollapsed;

  useEffect(() => {
    try {
      localStorage.setItem('wavelink_right_sidebar_collapsed', String(isCollapsed));
    } catch {
      // ignore
    }
  }, [isCollapsed]);

  const handleToggleCollapse = () => {
    if (onToggleCollapse) {
      onToggleCollapse();
    } else {
      setInternalCollapsed((prev) => !prev);
    }
  };

  useEffect(() => {
    if (userProfile?.followingIds) {
      setFollowedIds(userProfile.followingIds);
    }
  }, [userProfile?.followingIds]);

  // Load weekly challenge & suggested creators once per cache window
  useEffect(() => {
    const uid = currentUser?.uid || null;
    if (
      rightSidebarSessionCache.uid === uid &&
      rightSidebarSessionCache.challenge &&
      Date.now() - rightSidebarSessionCache.fetchedAt < RIGHT_SIDEBAR_CACHE_TTL_MS
    ) {
      setActiveChallenge(rightSidebarSessionCache.challenge);
      setSuggestedCreators(rightSidebarSessionCache.creators);
      return;
    }

    let isMounted = true;

    const loadData = async () => {
      let resolvedChallenge: CreatorChallenge | null = null;
      let resolvedCreators: UserProfile[] = [];

      // 1. Weekly challenge
      try {
        const qChallenge = query(collection(db, 'creator_challenges'), orderBy('createdAt', 'desc'), limit(1));
        const snapChallenge = await getDocs(qChallenge);
        if (!isMounted) return;
        if (!snapChallenge.empty) {
          const d = snapChallenge.docs[0];
          resolvedChallenge = { id: d.id, ...d.data() } as CreatorChallenge;
        } else {
          resolvedChallenge = {
            id: 'default_weekly',
            theme: 'Best Campus & Daily Hustle Moment',
            themeSw: 'Wakati Bora wa Chuo au Mihangaiko ya Kila Siku',
            hashtag: '#WaveHustleTZ',
            description: 'Share a photo or reel showing your daily hustle or school life.',
            deadline: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
            status: 'active',
            createdBy: 'admin',
            createdAt: new Date().toISOString()
          };
        }
      } catch {
        resolvedChallenge = {
          id: 'default_weekly',
          theme: 'Best Campus & Daily Hustle Moment',
          themeSw: 'Wakati Bora wa Chuo au Mihangaiko ya Kila Siku',
          hashtag: '#WaveHustleTZ',
          description: 'Share a photo or reel showing your daily hustle or school life.',
          deadline: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
          status: 'active',
          createdBy: 'admin',
          createdAt: new Date().toISOString()
        };
      }

      // 2. Trending & Suggested creators (single light query limit(8), cached)
      if (uid) {
        try {
          const qUsers = query(collection(db, 'users'), limit(8));
          const snapUsers = await getDocs(qUsers);
          if (!isMounted) return;
          const allOthers: UserProfile[] = [];
          snapUsers.forEach((d) => {
            const u = { ...(d.data() as UserProfile), id: d.id };
            if (u.id !== uid) {
              allOthers.push(u);
            }
          });
          batchCacheUserProfiles(allOthers);
          resolvedCreators = allOthers;
        } catch {
          // ignore
        }
      }

      if (!isMounted) return;
      rightSidebarSessionCache.uid = uid;
      rightSidebarSessionCache.challenge = resolvedChallenge;
      rightSidebarSessionCache.creators = resolvedCreators;
      rightSidebarSessionCache.fetchedAt = Date.now();
      setActiveChallenge(resolvedChallenge);
      setSuggestedCreators(resolvedCreators);
    };

    loadData();
    return () => {
      isMounted = false;
    };
  }, [currentUser?.uid]);

  const handleToggleFollow = async (creator: UserProfile) => {
    if (!currentUser?.uid) return;
    triggerHaptic('light');
    const isCurrentlyFollowing = followedIds.includes(creator.id);
    const nextFollowed = isCurrentlyFollowing
      ? followedIds.filter((id) => id !== creator.id)
      : [...followedIds, creator.id];

    setFollowedIds(nextFollowed);

    try {
      await updateUserProfile({ followingIds: nextFollowed });
      const followDocId = `${currentUser.uid}_${creator.id}`;
      const legacyFollowDocId = `follow_${currentUser.uid}_${creator.id}`;
      const followRef = doc(db, 'follows', followDocId);
      const legacyFollowRef = doc(db, 'follows', legacyFollowDocId);

      if (isCurrentlyFollowing) {
        await Promise.all([
          deleteDoc(followRef).catch(() => {}),
          deleteDoc(legacyFollowRef).catch(() => {})
        ]);
      } else {
        await setDoc(
          followRef,
          {
            id: followDocId,
            followerId: currentUser.uid,
            followerName: userProfile?.displayName || currentUser.displayName || 'Waver',
            followingId: creator.id,
            targetUserId: creator.id,
            targetUserName: creator.displayName || undefined,
            createdAt: new Date().toISOString()
          },
          { merge: true }
        ).catch(() => {});
      }
    } catch {
      setFollowedIds(followedIds);
    }
  };

  const trendingCreatorsList = [...suggestedCreators]
    .sort(
      (a, b) =>
        ((b.wavePoints || 0) + (b.loginStreak || 0) * 10) -
        ((a.wavePoints || 0) + (a.loginStreak || 0) * 10)
    )
    .slice(0, 3);

  const suggestedPeopleList = suggestedCreators
    .filter((u) => !followedIds.includes(u.id))
    .slice(0, 4);

  return (
    <aside
      aria-label="Trending creators, suggested people, and trending tags"
      className={`wavelink-right-panel hidden lg:block shrink-0 sticky top-16 h-[calc(100dvh-4.5rem)] transition-all duration-300 ease-in-out ${
        isCollapsed ? 'wavelink-right-panel--collapsed' : 'wavelink-right-panel--expanded'
      }`}
    >
      {isCollapsed ? (
        /* Slim Collapsed Strip */
        <div className="flex flex-col items-center gap-3 py-4 px-2 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl shadow-2xs">
          <button
            type="button"
            onClick={handleToggleCollapse}
            aria-label="Expand right panel"
            title="Expand Trending & Suggestions"
            className="w-10 h-10 rounded-xl bg-[var(--bg-subtle)] hover:border-[var(--accent-primary)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] flex items-center justify-center transition active:scale-95 cursor-pointer"
          >
            <ChevronLeft size={16} />
          </button>
          <div className="w-5 h-px bg-[var(--border-hairline)]" />
          <button
            type="button"
            onClick={handleToggleCollapse}
            title="Trending Creators"
            className="w-10 h-10 rounded-xl bg-[var(--bg-subtle)] text-[var(--accent-primary)] flex items-center justify-center transition cursor-pointer"
          >
            <Trophy size={16} />
          </button>
          <button
            type="button"
            onClick={handleToggleCollapse}
            title="Suggested People"
            className="w-10 h-10 rounded-xl bg-[var(--bg-subtle)] text-[var(--accent-secondary)] flex items-center justify-center transition cursor-pointer"
          >
            <UserPlus size={16} />
          </button>
          <button
            type="button"
            onClick={handleToggleCollapse}
            title="Trending Tags"
            className="w-10 h-10 rounded-xl bg-[var(--bg-subtle)] text-[var(--accent-primary)] flex items-center justify-center transition cursor-pointer"
          >
            <TrendingUp size={16} />
          </button>
        </div>
      ) : (
        /* Full Right Panel: Trending Creators, Suggested People, Trending Tags */
        <div className="h-full overflow-y-auto space-y-3.5 py-1 pr-1 pl-1 scrollbar-none">
          {/* Collapse Header */}
          <div className="flex items-center justify-between px-3.5 py-2 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-2xs">
            <span className="text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1.5">
              <TrendingUp size={14} className="text-[var(--accent-primary)]" />
              <span>Discover</span>
            </span>
            <button
              type="button"
              onClick={handleToggleCollapse}
              aria-label="Collapse right sidebar"
              className="min-h-[32px] px-2 text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-0.5 cursor-pointer"
            >
              <span>Hide</span>
              <ChevronRight size={13} />
            </button>
          </div>

          {/* 1. Trending Creators Card */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-4 shadow-2xs space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Trophy size={15} className="text-amber-500" />
                <h3 className="font-extrabold text-xs sm:text-sm text-[var(--text-primary)]">
                  Trending creators
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('directory')}
                className="text-xs font-bold text-[var(--accent-primary)] hover:underline cursor-pointer"
              >
                All
              </button>
            </div>

            {trendingCreatorsList.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] py-1">
                Creators will appear here as posts gain likes.
              </p>
            ) : (
              <div className="space-y-2">
                {trendingCreatorsList.map((creator, idx) => (
                  <button
                    key={`trend_${creator.id}`}
                    type="button"
                    onClick={() => {
                      window.dispatchEvent(
                        new CustomEvent('wavelink:navigate-profile', {
                          detail: { userId: creator.id, username: creator.username }
                        })
                      );
                    }}
                    className="w-full p-2 rounded-2xl hover:bg-[var(--bg-subtle)] transition flex items-center justify-between gap-2 text-left cursor-pointer group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        uid={creator.id}
                        src={
                          creator.photoURL ||
                          `https://api.dicebear.com/7.x/shapes/svg?seed=${creator.id}`
                        }
                        alt={creator.displayName}
                        fallbackName={creator.displayName}
                        size={34}
                        showStatus={true}
                        targetProfile={creator}
                        ringClassName="ring-2 ring-[var(--accent-primary)]/30"
                      />
                      <div className="min-w-0">
                        <span className="text-xs font-extrabold text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] block truncate">
                          {creator.displayName || 'Wave Creator'}
                        </span>
                        <span className="text-[11px] text-[var(--text-secondary)] block truncate">
                          {creator.username ||
                            `@${creator.displayName?.toLowerCase().replace(/\s+/g, '') || 'creator'}`}
                        </span>
                      </div>
                    </div>
                    <span className="text-[11px] font-mono font-bold text-[var(--accent-primary)] tabular-nums shrink-0">
                      #{idx + 1}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 2. Suggested People Card */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-4 shadow-2xs space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <UserPlus size={15} className="text-[var(--accent-secondary)]" />
                <h3 className="font-extrabold text-xs sm:text-sm text-[var(--text-primary)]">
                  Suggested people
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('directory')}
                className="text-xs font-bold text-[var(--accent-primary)] hover:underline cursor-pointer"
              >
                All
              </button>
            </div>

            {suggestedPeopleList.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] py-1">
                You are following everyone suggested right now.
              </p>
            ) : (
              <div className="space-y-2">
                {suggestedPeopleList.map((creator) => {
                  const isFollowing = followedIds.includes(creator.id);
                  return (
                    <div
                      key={creator.id}
                      className="flex items-center justify-between gap-2 py-1"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          window.dispatchEvent(
                            new CustomEvent('wavelink:navigate-profile', {
                              detail: { userId: creator.id, username: creator.username }
                            })
                          );
                        }}
                        className="flex items-center gap-2 min-w-0 text-left group cursor-pointer"
                      >
                        <Avatar
                          uid={creator.id}
                          src={
                            creator.photoURL ||
                            `https://api.dicebear.com/7.x/shapes/svg?seed=${creator.id}`
                          }
                          alt={creator.displayName}
                          fallbackName={creator.displayName}
                          size={34}
                          showStatus={true}
                          targetProfile={creator}
                          ringClassName="ring-2 ring-[var(--accent-primary)]/25"
                        />
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] block truncate">
                            {creator.displayName || 'Wave Creator'}
                          </span>
                          <span className="text-[11px] text-[var(--text-secondary)] block truncate">
                            {creator.username ||
                              `@${creator.displayName?.toLowerCase().replace(/\s+/g, '') || 'creator'}`}
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleToggleFollow(creator)}
                        className={`min-h-[36px] py-1.5 px-3 rounded-xl text-xs font-extrabold transition shrink-0 cursor-pointer ${
                          isFollowing
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                            : 'bg-[var(--accent-primary)] text-white hover:opacity-95 shadow-2xs'
                        }`}
                      >
                        {isFollowing ? (
                          <span className="inline-flex items-center gap-1">
                            <Check size={11} />
                            <span>Following</span>
                          </span>
                        ) : (
                          'Follow'
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 3. Trending Tags Card */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-4 shadow-2xs space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <TrendingUp size={15} className="text-[var(--accent-primary)]" />
                <h3 className="font-extrabold text-xs sm:text-sm text-[var(--text-primary)]">
                  Trending tags
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('trending')}
                className="text-xs font-bold text-[var(--accent-primary)] hover:underline flex items-center gap-0.5 cursor-pointer"
              >
                <span>All</span>
                <ArrowRight size={11} />
              </button>
            </div>

            <div className="space-y-1.5">
              {DEFAULT_TRENDING_TAGS.map((item) => (
                <button
                  key={item.tag}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    if (onSelectHashtag) {
                      onSelectHashtag(item.tag);
                    } else {
                      onNavigateTab('feed');
                    }
                  }}
                  className="w-full text-left py-2 px-2.5 rounded-2xl hover:bg-[var(--bg-subtle)] transition group cursor-pointer flex items-center justify-between"
                >
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] block truncate">
                      {item.tag}
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)] block tabular-nums">
                      {item.count}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                    {item.growth}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* 4. Weekly Creator Challenge Card */}
          {activeChallenge && (
            <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-4 shadow-2xs space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Sparkles size={14} className="text-amber-500" />
                  <span className="text-xs font-extrabold text-[var(--text-primary)]">
                    {t('trends.weekly_challenge')}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] font-medium">
                  <Clock size={10} />
                  <span>5d left</span>
                </span>
              </div>

              <div>
                <h4 className="font-extrabold text-xs sm:text-sm text-[var(--text-primary)] leading-snug">
                  {activeChallenge.theme}
                </h4>
                <span className="inline-block mt-0.5 text-xs font-bold text-[var(--accent-primary)]">
                  {activeChallenge.hashtag}
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium');
                  if (onJoinChallenge) {
                    onJoinChallenge(activeChallenge.hashtag);
                  } else if (onSelectHashtag) {
                    onSelectHashtag(activeChallenge.hashtag);
                  }
                }}
                style={{
                  background:
                    'linear-gradient(135deg, var(--accent-primary), var(--accent-secondary))'
                }}
                className="w-full min-h-[40px] py-2 px-3 rounded-2xl hover:opacity-95 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 transition active:scale-95 shadow-2xs cursor-pointer"
              >
                <Sparkles size={12} />
                <span>{t('trends.join_challenge')}</span>
              </button>
            </div>
          )}

          {/* Quiet Footer Links */}
          <div className="px-2 pt-2 pb-4 text-[11px] text-[var(--text-secondary)] space-y-1">
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              <button
                type="button"
                onClick={() => setLegalDoc('privacy')}
                className="hover:underline hover:text-[var(--text-primary)] cursor-pointer"
              >
                Privacy
              </button>
              <button
                type="button"
                onClick={() => setLegalDoc('terms')}
                className="hover:underline hover:text-[var(--text-primary)] cursor-pointer"
              >
                Terms
              </button>
              <button
                type="button"
                onClick={() => setLegalDoc('refund')}
                className="hover:underline hover:text-[var(--text-primary)] cursor-pointer"
              >
                Refund
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('announcements')}
                className="hover:underline hover:text-[var(--text-primary)] cursor-pointer"
              >
                Notice Board
              </button>
            </div>
            <p className="text-[10px] text-[var(--text-secondary)]">WaveLink © 2026. Empowering African Creators.</p>
          </div>
        </div>
      )}

      {legalDoc && (
        <LegalModal
          isOpen={true}
          initialDoc={legalDoc}
          onClose={() => setLegalDoc(null)}
        />
      )}
    </aside>
  );
};
