import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { db, getAvatar, isPlaceholderAvatarUrl, handleFirestoreError, OperationType } from '../firebase';
import { collection, query, orderBy, limit, onSnapshot } from 'firebase/firestore';
import { Post, Spark } from '../types';
import { SparkViewerModal } from './SparkViewerModal';
import {
  MultiSparkPosterModal,
  groupSparksByAuthor,
  UserSparkGroup
} from './MultiSparkPoster';
import { deleteSparkAndStorageFile } from '../utils/mediaStorage';
import { normalizeSparkDocument } from '../services/postService';
import { useSparkUploadQueue } from '../services/sparkUploadQueue';
import { useBottomSheetLock } from '../utils/sheetLock';
import { useBackCloseLayer } from '../utils/scrollAndBack';
import { SparkUploadQueueBanner } from './SparkUploadQueueBanner';
import {
  Plus,
  Play,
  Loader2,
  X,
  Flame
} from 'lucide-react';
import { Avatar } from './Avatar';
import { useTheme } from '../context/ThemeContext';
import { HollyIcon } from './ChristmasDecorations';

export const WEEKLY_SPARK_THEMES = [
  'Share a quiet moment of gratitude today 🌿',
  'A favorite local meal or tea spot ☕',
  'Something small that made you smile this week ☀️',
  'A view from your neighborhood walk 🌅',
  'A song or creative project inspiring you 🎶',
  'Weekend plans or peaceful rest ahead 🌊',
  'A kind shout-out to someone in the community 🤝'
];

interface SparkTrayProps {
  externalPostsToShare?: Post[] | null;
  onClearExternalPosts?: () => void;
  onStartChat?: (userId: string) => void;
  variant?: 'default' | 'home-dark';
}

interface YourStoryButtonProps {
  currentUser: ReturnType<typeof useAuth>['currentUser'];
  userProfile: ReturnType<typeof useAuth>['userProfile'];
  language: string;
  onOpenPoster: () => void;
  variant?: 'default' | 'home-dark';
}

const YourStoryButton: React.FC<YourStoryButtonProps> = React.memo(
  ({ currentUser, userProfile, language, onOpenPoster, variant = 'default' }) => {
    const { isUploadingAny, overallProgress } = useSparkUploadQueue();
    const { isChristmasTheme } = useTheme();
    const isHomeDark = variant === 'home-dark';
    return (
      <button
        type="button"
        onClick={onOpenPoster}
        className="flex flex-col items-center gap-1.5 shrink-0 group focus:outline-none min-w-[64px] min-h-[44px] cursor-pointer active:scale-95"
        aria-label={language === 'sw' ? 'Ongeza hadithi' : 'Add your story'}
      >
        <div
          className={`relative w-15 h-15 rounded-full p-[2.5px] bg-gradient-to-tr from-[#F97316] via-[#FB7185] to-[#EC4899] ${
            isChristmasTheme ? 'christmas-story-ring' : ''
          } ${
            isUploadingAny ? 'ring-2 ring-[var(--accent-primary)] ring-offset-1' : ''
          }`}
        >
          {isChristmasTheme && (
            <HollyIcon size={14} className="absolute -top-1 -left-1 z-20" />
          )}
          <div className="w-full h-full rounded-full bg-[var(--bg-surface)] flex items-center justify-center overflow-hidden relative">
            {!isPlaceholderAvatarUrl(getAvatar(userProfile || currentUser)) ? (
              <>
                <Avatar
                  uid={currentUser?.uid}
                  src={getAvatar(userProfile || currentUser)}
                  alt="You"
                  fallbackName={userProfile?.displayName || currentUser?.displayName || 'You'}
                  size={52}
                  showStatus={true}
                  onlyWhenVisible={false}
                  targetProfile={userProfile}
                  imageClassName="opacity-90"
                />
                <span
                  className={`absolute bottom-0 right-0 w-5 h-5 rounded-full text-white ring-2 ring-[var(--bg-surface)] flex items-center justify-center z-20 ${
                    isHomeDark ? 'bg-[#F97316]' : 'bg-[var(--accent-primary)]'
                  }`}
                >
                  {isUploadingAny ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <Plus size={12} strokeWidth={3} />
                  )}
                </span>
              </>
            ) : isUploadingAny ? (
              <div className="flex flex-col items-center justify-center text-[var(--text-primary)]">
                <Loader2 size={16} className="animate-spin text-[var(--accent-primary)]" />
                <span className="text-[9px] font-extrabold font-mono tabular-nums">{overallProgress}%</span>
              </div>
            ) : (
              <Plus
                size={22}
                strokeWidth={2.5}
                className="text-[var(--text-primary)]"
              />
            )}
          </div>
        </div>
        <span className="text-xs font-bold text-[var(--text-primary)] max-w-[68px] truncate">
          {isUploadingAny
            ? `${overallProgress}%`
            : language === 'sw'
            ? 'Yako +'
            : 'Your story'}
        </span>
      </button>
    );
  }
);

export const SparkTray: React.FC<SparkTrayProps> = ({
  externalPostsToShare,
  onClearExternalPosts,
  onStartChat,
  variant = 'default'
}) => {
  const isHomeDark = variant === 'home-dark';
  const { currentUser, userProfile } = useAuth();
  const { language } = useLanguage();
  const { isChristmasTheme } = useTheme();
  const [activeSparks, setActiveSparks] = useState<Spark[]>([]);
  const [viewingGroup, setViewingGroup] = useState<UserSparkGroup | null>(null);
  const [isMultiPosterOpen, setIsMultiPosterOpen] = useState(false);
  const [isSeeAllOpen, setIsSeeAllOpen] = useState(false);

  useBottomSheetLock(isSeeAllOpen, 'spark-see-all');
  useBackCloseLayer('spark_see_all', isSeeAllOpen, () => setIsSeeAllOpen(false));

  const seenStorageKey = `wavelink_seen_sparks_${currentUser?.uid || 'guest'}`;
  const [seenAuthorMap, setSeenAuthorMap] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(`wavelink_seen_sparks_${currentUser?.uid || 'guest'}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      const raw = localStorage.getItem(seenStorageKey);
      setSeenAuthorMap(raw ? JSON.parse(raw) : {});
    } catch {
      setSeenAuthorMap({});
    }
  }, [seenStorageKey]);

  const markGroupSeen = (group: UserSparkGroup) => {
    const latestId = group.sparks[group.sparks.length - 1]?.id || group.latestCreatedAt;
    setSeenAuthorMap((prev) => {
      const next = { ...prev, [group.authorId]: latestId };
      try {
        localStorage.setItem(seenStorageKey, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  };

  // Open MultiSparkPosterModal automatically when external posts are passed from FeedView or custom event
  useEffect(() => {
    if (externalPostsToShare && externalPostsToShare.length > 0) {
      setIsMultiPosterOpen(true);
    }
  }, [externalPostsToShare]);

  useEffect(() => {
    const handleOpenSparkPoster = () => setIsMultiPosterOpen(true);
    const handleSparkCreated = (e: Event) => {
      const created = (e as CustomEvent<Spark>).detail;
      if (!created || !created.id) return;
      setActiveSparks((prev) => {
        if (prev.some((s) => s.id === created.id)) return prev;
        return [created, ...prev];
      });
    };
    window.addEventListener('wavelink:open-spark-poster', handleOpenSparkPoster);
    window.addEventListener('wavelink:spark-created', handleSparkCreated);
    return () => {
      window.removeEventListener('wavelink:open-spark-poster', handleOpenSparkPoster);
      window.removeEventListener('wavelink:spark-created', handleSparkCreated);
    };
  }, []);

  // Single limited query (limit 10) for stories/Sparks, detached when leaving screen
  useEffect(() => {
    const q = query(collection(db, 'sparks'), orderBy('createdAt', 'desc'), limit(10));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const now = Date.now();
        const list: Spark[] = [];
        const expiredList: Spark[] = [];

        snapshot.forEach((docSnap) => {
          const data = normalizeSparkDocument(docSnap.id, docSnap.data() as Record<string, unknown>);
          const expiresAtTime = new Date(data.expiresAt).getTime();
          if (expiresAtTime > now) {
            list.push(data);
          } else {
            expiredList.push(data);
          }
        });

        setActiveSparks(list);

        if (expiredList.length > 0 && currentUser) {
          expiredList.forEach((expiredSpark) => {
            deleteSparkAndStorageFile(expiredSpark, true);
          });
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'sparks');
      }
    );

    return () => unsub();
  }, [currentUser?.uid]);

  // Periodic tick every minute to expire 24-hour Sparks
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setActiveSparks((prev) => {
        const stillActive: Spark[] = [];
        prev.forEach((spark) => {
          if (new Date(spark.expiresAt).getTime() > now) {
            stillActive.push(spark);
          } else {
            deleteSparkAndStorageFile(spark, true);
          }
        });
        return stillActive.length === prev.length ? prev : stillActive;
      });
    }, 60000);

    return () => clearInterval(timer);
  }, []);

  // Group sparks by authorId so multiple posts by the same user appear together as their story
  const userSparkGroups = useMemo(
    () => groupSparksByAuthor(activeSparks, currentUser?.uid),
    [activeSparks, currentUser?.uid]
  );

  // Keep viewingGroup in sync if live data updates
  const activeViewingSparks = useMemo(() => {
    if (!viewingGroup) return null;
    const updatedGroup = userSparkGroups.find((g) => g.authorId === viewingGroup.authorId);
    return updatedGroup ? updatedGroup.sparks : viewingGroup.sparks;
  }, [viewingGroup, userSparkGroups]);

  const getHoursLeft = (expiresAt: string) => {
    const diff = new Date(expiresAt).getTime() - Date.now();
    if (diff <= 0) return '0m';
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    if (hours > 0) return `${hours}h`;
    return `${minutes}m`;
  };

  const handleCloseModal = () => {
    setIsMultiPosterOpen(false);
    if (onClearExternalPosts) onClearExternalPosts();
  };

  const handleSparksCreated = useCallback((createdSparks?: Spark[]) => {
    if (!createdSparks || createdSparks.length === 0) return;
    setActiveSparks((prev) => {
      const existingIds = new Set(prev.map((s) => s.id));
      const fresh = createdSparks.filter((s) => s && s.id && !existingIds.has(s.id));
      if (fresh.length === 0) return prev;
      return [...fresh, ...prev];
    });
  }, []);

  const handleOpenGroup = (group: UserSparkGroup) => {
    markGroupSeen(group);
    setViewingGroup(group);
    setIsSeeAllOpen(false);
  };

  const isGroupSeen = (group: UserSparkGroup) => {
    const latestId = group.sparks[group.sparks.length - 1]?.id || group.latestCreatedAt;
    return seenAuthorMap[group.authorId] === latestId;
  };

  return (
    <>
      <section
        aria-label={language === 'sw' ? 'Hadithi mpya' : 'Fresh stories'}
        className={`wavelink-fresh-stories-section w-full max-w-full overflow-hidden rounded-[26px] ${
          isHomeDark ? 'p-3 sm:p-3.5 space-y-2.5 bg-[#13161F] border border-white/10' : 'p-3.5 sm:p-4 space-y-3'
        }`}
      >
        {/* Section Title + Clear Top "Post Spark" Button + "See all" Link */}
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] tracking-tight truncate">
            {language === 'sw' ? 'Hadithi mpya' : 'Fresh stories'}
          </h2>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsMultiPosterOpen(true)}
              className={`min-h-[34px] px-3 py-1 rounded-full text-white text-xs font-extrabold flex items-center gap-1 active:scale-95 cursor-pointer ${
                isHomeDark
                  ? 'bg-gradient-to-r from-[#F97316] to-[#EC4899]'
                  : 'bg-gradient-to-r from-[#2563EB] to-[#0D9488] shadow-2xs'
              }`}
            >
              <Flame size={13} />
              <span>{language === 'sw' ? 'Tuma Spark' : 'Post Spark'}</span>
            </button>
            {userSparkGroups.length > 0 && (
              <button
                type="button"
                onClick={() => setIsSeeAllOpen(true)}
                className="min-h-[34px] px-2.5 py-1 rounded-full text-xs font-extrabold text-[var(--accent-primary)] hover:underline cursor-pointer"
              >
                {language === 'sw' ? 'Ona zote' : 'See all'}
              </button>
            )}
          </div>
        </div>

        {/* Inline Background Spark Upload Queue Progress */}
        <SparkUploadQueueBanner variant="inline" />

        {/* Horizontal scroll of round story avatars: "+" own story first, bright orange-to-pink ring (unseen) or muted ring (seen) */}
        <div className="flex items-center gap-3.5 overflow-x-auto pt-0.5 pb-1 scrollbar-none max-w-full">
          {/* 1. "+" for my own story first */}
          <YourStoryButton
            currentUser={currentUser}
            userProfile={userProfile}
            language={language}
            onOpenPoster={() => setIsMultiPosterOpen(true)}
            variant={variant}
          />

          {/* 2. Active Stories with Orange-to-Pink Gradient Ring (Unseen) or Muted Ring (Seen) */}
          {userSparkGroups.map((group) => {
            const isMine = group.authorId === currentUser?.uid;
            const postCount = group.sparks.length;
            const latestSpark = group.sparks[group.sparks.length - 1];
            const seen = isGroupSeen(group);

            return (
              <button
                key={group.authorId}
                type="button"
                onClick={() => handleOpenGroup(group)}
                className="flex flex-col items-center gap-1.5 shrink-0 group focus:outline-none min-w-[64px] min-h-[44px] cursor-pointer active:scale-95"
                title={
                  postCount > 1
                    ? `${group.authorName} (${postCount} stories · ${getHoursLeft(group.latestExpiresAt)} left)`
                    : `${group.authorName} (${getHoursLeft(group.latestExpiresAt)} left)`
                }
              >
                <div
                  className={`relative w-15 h-15 rounded-full p-[2.5px] ${
                    seen
                      ? isHomeDark
                        ? 'bg-white/20'
                        : 'bg-slate-300 dark:bg-slate-600'
                      : isChristmasTheme
                      ? 'christmas-story-ring'
                      : 'bg-gradient-to-tr from-[#F97316] via-[#FB7185] to-[#EC4899]'
                  }`}
                >
                  {isChristmasTheme && !seen && (
                    <HollyIcon size={14} className="absolute -top-1 -left-1 z-20" />
                  )}
                  <div className="w-full h-full rounded-full bg-[var(--bg-surface)] p-[1.5px] relative flex items-center justify-center">
                    <Avatar
                      uid={group.authorId}
                      src={
                        latestSpark.mediaType === 'video'
                          ? latestSpark.thumbnailUrl ||
                            getAvatar({ id: group.authorId, displayName: group.authorName, photoURL: group.authorPhotoURL })
                          : getAvatar({ id: group.authorId, displayName: group.authorName, photoURL: group.authorPhotoURL || latestSpark.mediaUrl })
                      }
                      alt={group.authorName}
                      fallbackName={group.authorName}
                      size={50}
                      showStatus={true}
                      imageClassName={latestSpark.mediaType === 'video' ? 'opacity-90' : ''}
                    >
                      {latestSpark.mediaType === 'video' && (
                        <div className="absolute inset-0 bg-black/20 flex items-center justify-center rounded-full pointer-events-none">
                          <Play size={11} className="fill-white text-white" />
                        </div>
                      )}
                    </Avatar>
                  </div>

                  {/* Multi-moment count badge if > 1 */}
                  {postCount > 1 && (
                    <div className="absolute -top-0.5 -right-0.5 px-1.5 min-w-[18px] h-[18px] rounded-full bg-[var(--accent-primary)] border border-[var(--bg-surface)] text-white text-[9px] font-extrabold flex items-center justify-center z-20 tabular-nums">
                      {postCount}
                    </div>
                  )}
                </div>

                <span
                  className={`text-xs max-w-[68px] truncate ${
                    seen
                      ? 'font-medium text-[var(--text-secondary)]'
                      : 'font-bold text-[var(--text-primary)]'
                  }`}
                >
                  {isMine ? (language === 'sw' ? 'Wewe' : 'You') : group.authorName.split(' ')[0]}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* "See all" Stories Modal (Portaled to body so page animations never trap fixed positioning) */}
      {isSeeAllOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="All fresh stories"
            onClick={() => setIsSeeAllOpen(false)}
            className="fixed inset-0 z-[65] bg-black/60 flex items-center justify-center p-4 animate-in fade-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 shadow-2xl space-y-4 max-h-[82dvh] flex flex-col"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                  {language === 'sw' ? 'Hadithi Zote Mpya' : 'All Fresh Stories'}
                </h3>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setIsSeeAllOpen(false);
                      setIsMultiPosterOpen(true);
                    }}
                    className="min-h-[36px] px-3 py-1 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0D9488] text-white text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                  >
                    <Flame size={13} />
                    <span>{language === 'sw' ? 'Tuma Spark' : 'Post Spark'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsSeeAllOpen(false)}
                    className="min-w-[40px] min-h-[40px] rounded-full bg-[var(--bg-subtle)] text-[var(--text-primary)] flex items-center justify-center cursor-pointer"
                    aria-label="Close"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-4 gap-3 overflow-y-auto py-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsSeeAllOpen(false);
                    setIsMultiPosterOpen(true);
                  }}
                  className="flex flex-col items-center gap-1.5 p-2 rounded-2xl hover:bg-[var(--bg-subtle)] transition cursor-pointer"
                >
                  <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-[#A855F7] via-[#EC4899] to-[#F97316] p-[2px]">
                    <div className="w-full h-full rounded-full bg-[var(--bg-surface)] flex items-center justify-center text-[var(--accent-primary)]">
                      <Plus size={22} />
                    </div>
                  </div>
                  <span className="text-xs font-bold text-[var(--text-primary)] truncate max-w-full">
                    {language === 'sw' ? '+ Ongeza' : '+ Post Spark'}
                  </span>
                </button>

                {userSparkGroups.map((group) => {
                  const seen = isGroupSeen(group);
                  return (
                    <button
                      key={group.authorId}
                      type="button"
                      onClick={() => handleOpenGroup(group)}
                      className="flex flex-col items-center gap-1.5 p-2 rounded-2xl hover:bg-[var(--bg-subtle)] transition cursor-pointer"
                    >
                      <div
                        className={`w-14 h-14 rounded-full p-[2.5px] ${
                          seen
                            ? 'bg-slate-300 dark:bg-slate-600'
                            : 'bg-gradient-to-tr from-[#A855F7] via-[#EC4899] to-[#F97316]'
                        }`}
                      >
                        <div className="w-full h-full rounded-full bg-[var(--bg-surface)] flex items-center justify-center">
                          <Avatar
                            uid={group.authorId}
                            src={getAvatar({ id: group.authorId, displayName: group.authorName, photoURL: group.authorPhotoURL })}
                            alt={group.authorName}
                            fallbackName={group.authorName}
                            size={48}
                            showStatus={true}
                          />
                        </div>
                      </div>
                      <span className="text-xs font-bold text-[var(--text-primary)] truncate max-w-full">
                        {group.authorId === currentUser?.uid
                          ? language === 'sw'
                            ? 'Wewe'
                            : 'You'
                          : group.authorName.split(' ')[0]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
        )}

      <MultiSparkPosterModal
        isOpen={isMultiPosterOpen}
        onClose={handleCloseModal}
        onSparkCreated={handleSparksCreated}
        initialPostsToShare={externalPostsToShare || undefined}
      />

      {viewingGroup && activeViewingSparks && activeViewingSparks.length > 0 && (
        <SparkViewerModal
          sparks={activeViewingSparks}
          initialIndex={0}
          onClose={() => setViewingGroup(null)}
          onAddMorePosts={() => {
            setViewingGroup(null);
            setIsMultiPosterOpen(true);
          }}
          onStartChat={onStartChat}
        />
      )}
    </>
  );
};

