import React, { ReactNode, useState } from 'react';
import { ErrorBoundary } from './ErrorBoundary';
import { getAvatar } from '../firebase';
import {
  ArrowLeft,
  Award,
  BarChart3,
  Bookmark,
  Camera,
  Check,
  ChevronRight,
  Crown,
  Flame,
  Grid,
  Info,
  MessageCircle,
  MoreVertical,
  PhoneCall,
  Settings,
  Share2,
  ShieldCheck,
  Trophy,
  User,
  UserCheck,
  UserPlus,
  Video
} from 'lucide-react';
import { AppearanceTheme, CallRecipient, UserProfile } from '../types';
import { Avatar } from './Avatar';
import { StyledName } from './StyledName';
import { ProfileCoverBanner } from './ProfileCoverModal';
import { HighlightedBadgesInline } from './ProfileGamerSections';
import { getAfricanCountryMeta } from '../utils/africanCultureConfig';
import type { LevelProgressInfo } from '../config/progressionConfig';
import { formatViewCount } from '../services/viewCountService';

export type ProfileSectionId =
  | 'posts'
  | 'achievements'
  | 'challenges'
  | 'insights'
  | 'saved'
  | 'settings'
  | 'admin_tools'
  | 'about';

/* ============================================================================
   SCOPED ERROR BOUNDARY FOR PROFILE & SETTINGS SECTIONS
   Delegates to WaveLink's ErrorBoundary so any crash stays isolated and
   provides Details, Copy details, Try again (remount), Back, and Reset.
============================================================================ */
interface ProfileErrorBoundaryProps {
  children: ReactNode;
  sectionKey?: string | null;
  language?: 'en' | 'sw';
  onBack?: () => void;
}

export const ProfileSectionErrorBoundary: React.FC<ProfileErrorBoundaryProps> = ({
  children,
  sectionKey,
  language,
  onBack
}) => {
  return (
    <ErrorBoundary
      compact
      pageName={sectionKey ? `Profile / ${sectionKey}` : 'Profile Section'}
      resetKey={sectionKey ?? undefined}
      onBack={onBack}
      backLabel={language === 'sw' ? 'Rudi' : 'Back'}
    >
      {children}
    </ErrorBoundary>
  );
};

/* ============================================================================
   1. COMPACT PROFILE HEADER
   Designed to fit cleanly on ONE phone screen alongside the short Profile menu.
============================================================================ */
export interface ProfileCompactHeaderProps {
  profile: UserProfile | null;
  targetUid: string;
  isOwnProfile: boolean;
  isProUser: boolean;
  isVerifiedUser: boolean;
  isAdmin?: boolean;
  activeTheme?: AppearanceTheme;
  language: 'en' | 'sw';
  postsCount: number;
  followersCount: number;
  followingCount: number;
  levelInfo?: LevelProgressInfo | null;
  streak?: number;
  canShowProgression?: boolean;
  highlightedBadgeIds?: string[];
  hasActiveSpark?: boolean;
  isFollowing?: boolean;
  followBusy?: boolean;
  onToggleFollow?: () => void;
  onEditProfile?: () => void;
  onMessage?: () => void;
  onShareProfile?: () => void;
  onOpenCoverPicker?: () => void;
  onOpenAchievements?: (badgeId?: string) => void;
  onOpenPosts?: () => void;
  onOpenFollowers?: () => void;
  onOpenFollowing?: () => void;
  onStartCall?: (recipient: CallRecipient, type: 'voice' | 'video') => void;
  moreMenuItems?: ReactNode;
  backLabel?: string;
  onBack?: () => void;
  compactForSheet?: boolean;
}

export const ProfileCompactHeader: React.FC<ProfileCompactHeaderProps> = ({
  profile,
  targetUid,
  isOwnProfile,
  isProUser,
  isVerifiedUser,
  activeTheme,
  language,
  postsCount,
  followersCount,
  followingCount,
  levelInfo,
  streak = 1,
  canShowProgression = true,
  highlightedBadgeIds = [],
  hasActiveSpark = false,
  isFollowing = false,
  followBusy = false,
  onToggleFollow,
  onEditProfile,
  onMessage,
  onShareProfile,
  onOpenCoverPicker,
  onOpenAchievements,
  onOpenPosts,
  onOpenFollowers,
  onOpenFollowing,
  onStartCall,
  moreMenuItems,
  backLabel,
  onBack,
  compactForSheet = false
}) => {
  const [isBioExpanded, setIsBioExpanded] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const isSw = language === 'sw';

  const displayedName =
    profile?.displayName || profile?.username?.replace(/^@/, '') || 'WaveLink Member';
  const rawHandle = profile?.username || '';
  const displayedUsername = rawHandle
    ? rawHandle.startsWith('@')
      ? rawHandle
      : `@${rawHandle}`
    : '';
  const displayedBio = (profile?.bio || '').trim();
  const displayedAvatar = getAvatar({
    ...(profile || {}),
    id: targetUid || profile?.id,
    displayName: displayedName
  });
  const countryMeta = getAfricanCountryMeta(profile?.countryCode);

  const hasLongBio = displayedBio.length > 48 || displayedBio.includes('\n');

  return (
    <section
      className={`wavelink-profile-compact-card ${
        profile?.kangaBackgroundEnabled ? 'kanga-pattern-subtle' : ''
      }`}
    >
      {/* Compact Cover Banner */}
      <div className={`wavelink-profile-compact-cover ${compactForSheet ? 'h-[68px]' : ''}`}>
        <ProfileCoverBanner
          profile={profile}
          activeTheme={activeTheme}
          isOwnProfile={false}
          isProUser={isProUser}
          language={language}
          onOpenCoverPicker={() => onOpenCoverPicker?.()}
          onOpenUpgradePro={() => {}}
        />

        {onBack && backLabel && (
          <button
            type="button"
            onClick={onBack}
            className="absolute top-2 left-2.5 z-10 min-h-[34px] px-3 py-1 rounded-full bg-black/55 hover:bg-black/75 text-white border border-white/20 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
          >
            <ArrowLeft size={13} />
            <span>{backLabel}</span>
          </button>
        )}

        {isOwnProfile && onOpenCoverPicker && (
          <button
            type="button"
            onClick={onOpenCoverPicker}
            aria-label={isSw ? 'Badili Jalada' : 'Edit Cover'}
            title={isSw ? 'Badili Jalada' : 'Edit Cover'}
            className="absolute top-2 right-2.5 z-10 min-w-[36px] min-h-[36px] px-2.5 rounded-full bg-black/55 hover:bg-black/75 text-white border border-white/20 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
          >
            <Camera size={13} className="text-amber-300 shrink-0" />
            <span className="hidden sm:inline">{isSw ? 'Jalada' : 'Cover'}</span>
          </button>
        )}
      </div>

      <div className="wavelink-profile-compact-inner">
        {/* Top Row: Overlapping Avatar + Name Highlight + Badges + @username */}
        <div className="flex items-end gap-4 min-w-0">
          <div className="relative shrink-0 -mt-8 z-10">
            <div
              className={`w-[72px] h-[72px] rounded-full p-[2.5px] bg-gradient-to-br from-[#FB923C] to-[#EA580C] shadow-sm ${
                hasActiveSpark ? 'wavelink-profile-avatar-ring--story' : ''
              }`}
            >
              <Avatar
                uid={targetUid || undefined}
                src={displayedAvatar}
                alt={displayedName}
                fallbackName={displayedName}
                size="lg"
                showStatus={true}
                onlyWhenVisible={false}
                targetProfile={profile}
                priority={true}
                className="!w-full !h-full"
                imageClassName="border-2 border-white dark:border-[#111827]"
              />
            </div>

            {canShowProgression && levelInfo && (
              <button
                type="button"
                onClick={() => onOpenAchievements?.()}
                aria-label={`Level ${levelInfo.level}`}
                title={
                  isSw
                    ? `Ngazi ${levelInfo.level} (${levelInfo.tierNameSw})`
                    : `Level ${levelInfo.level} (${levelInfo.tierName})`
                }
                className="absolute -top-1 -right-1.5 z-20 min-w-[26px] h-[20px] px-1.5 rounded-full bg-gradient-to-r from-[#EA580C] to-[#C2410C] text-white border-2 border-white dark:border-[#111827] text-[10px] font-black tabular-nums inline-flex items-center justify-center gap-0.5 shadow-2xs cursor-pointer"
              >
                <Crown size={9} />
                <span>{levelInfo.level}</span>
              </button>
            )}

            <span
              className="absolute -bottom-0.5 -left-1 z-20 text-[10px] leading-none bg-white dark:bg-[#1E293B] rounded-full px-1.5 py-0.5 border border-[#FED7AA] dark:border-orange-400/35 shadow-2xs"
              title={countryMeta.nameEn}
            >
              {countryMeta.flag}
            </span>
          </div>

          <div className="flex-1 min-w-0 pt-2 space-y-2">
            <div className="inline-flex items-center gap-1.5 flex-wrap max-w-full min-w-0 px-2.5 py-1 rounded-xl bg-[#FFF7ED] dark:bg-orange-500/15 border border-[#FED7AA] dark:border-orange-400/30">
              <StyledName
                userId={targetUid || undefined}
                name={displayedName}
                profile={profile}
                size="md"
                showAdminTag={true}
                className="min-w-0"
                nameClassName={
                  profile?.proAccentColor
                    ? ''
                    : '!text-[#9A3412] dark:!text-[#FDBA74]'
                }
              />
              {isVerifiedUser && (
                <span
                  className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#D9480F] text-white shrink-0"
                  title={isSw ? 'Akaunti Imethibitishwa' : 'Verified'}
                >
                  <Check size={10} strokeWidth={3} />
                </span>
              )}
              {canShowProgression && highlightedBadgeIds.length > 0 && (
                <HighlightedBadgesInline
                  badgeIds={highlightedBadgeIds.slice(0, 3)}
                  language={language}
                  onSelectBadge={(bId) => onOpenAchievements?.(bId)}
                />
              )}
            </div>

            {displayedUsername && (
              <p className="text-xs font-mono font-bold text-[#C2410C] dark:text-[#FB923C] truncate px-0.5">
                {displayedUsername}
              </p>
            )}
          </div>
        </div>

        {/* Clean Bio Block (tap to expand if long) */}
        {displayedBio ? (
          <button
            type="button"
            onClick={() => {
              if (hasLongBio) setIsBioExpanded((prev) => !prev);
            }}
            className={`w-full text-left px-3.5 py-2.5 rounded-2xl bg-[#FFFAF5] dark:bg-white/[0.04] border border-[#F3E5D8] dark:border-orange-400/15 text-[13px] text-[#1C1917] dark:text-[#F8FAFC] leading-relaxed ${
              hasLongBio ? 'cursor-pointer' : 'cursor-default'
            }`}
            aria-expanded={hasLongBio ? isBioExpanded : undefined}
          >
            <span className={isBioExpanded ? 'whitespace-pre-wrap break-words' : 'block truncate'}>
              {displayedBio}
            </span>
          </button>
        ) : null}

        {/* Clearly Separated Stats Row: Posts, Followers, Following */}
        <div className="wavelink-profile-compact-stats">
          <button
            type="button"
            onClick={onOpenPosts}
            className="wavelink-profile-compact-stat cursor-pointer"
          >
            <span className="text-[15px] font-black text-[#1C1917] dark:text-[#F8FAFC] tabular-nums">
              {formatViewCount(postsCount)}
            </span>
            <span className="text-[11px] font-bold text-[#57534E] dark:text-slate-300">
              {isSw ? 'Machapisho' : 'Posts'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenFollowers}
            className="wavelink-profile-compact-stat bg-[#FFF7ED] dark:bg-orange-500/15 border border-[#FED7AA] dark:border-orange-400/35 cursor-pointer"
          >
            <span className="text-[15px] font-black text-[#C2410C] dark:text-[#FB923C] tabular-nums">
              {formatViewCount(followersCount)}
            </span>
            <span className="text-[11px] font-extrabold text-[#9A3412] dark:text-[#FDBA74]">
              {isSw ? 'Wafuasi' : 'Followers'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenFollowing}
            className="wavelink-profile-compact-stat cursor-pointer"
          >
            <span className="text-[15px] font-black text-[#C2410C] dark:text-[#FB923C] tabular-nums">
              {formatViewCount(followingCount)}
            </span>
            <span className="text-[11px] font-bold text-[#57534E] dark:text-slate-300">
              {isSw ? 'Anaowafuata' : 'Following'}
            </span>
          </button>
        </div>

        {/* Slim Level Bar with Streak */}
        {canShowProgression && levelInfo && (
          <button
            type="button"
            onClick={() => onOpenAchievements?.()}
            className="w-full px-3.5 py-2.5 rounded-2xl bg-[#FFFBF7] dark:bg-white/[0.04] border border-[#F3E5D8] dark:border-orange-400/20 flex items-center gap-3 text-left cursor-pointer hover:border-[#FDBA74] dark:hover:border-orange-400/40 transition"
          >
            <span className="text-[11px] font-black text-[#C2410C] dark:text-[#FB923C] tabular-nums shrink-0">
              Lv {levelInfo.level}
            </span>
            <div className="flex-1 min-w-0 space-y-1">
              <div className="w-full h-1.5 rounded-full bg-[#FDE8D7] dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#F97316] to-[#EA580C]"
                  style={{ width: `${Math.max(6, levelInfo.progressPercent)}%` }}
                />
              </div>
            </div>
            <span className="text-[10px] font-bold text-[#57534E] dark:text-slate-300 tabular-nums shrink-0">
              {levelInfo.xpRemaining.toLocaleString()} XP
            </span>
            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-lg bg-[#FFF7ED] dark:bg-orange-500/20 border border-[#FED7AA] dark:border-orange-400/30 text-[#C2410C] dark:text-[#FDBA74] text-[10px] font-black tabular-nums shrink-0">
              <Flame size={10} className="fill-[#EA580C] text-[#EA580C] dark:fill-[#FB923C] dark:text-[#FB923C]" />
              <span>{streak}{isSw ? 's' : 'd'}</span>
            </span>
          </button>
        )}

        {/* Main Action Row (Edit Profile for Owner; Follow + Message for Visitors) */}
        <div className="flex items-center gap-2.5 pt-1">
          {isOwnProfile ? (
            <>
              <button
                type="button"
                onClick={onEditProfile}
                className="flex-1 min-h-[44px] px-4 rounded-2xl bg-[#D9480F] hover:bg-[#C2410C] text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-2xs transition active:scale-98 cursor-pointer"
              >
                <User size={15} />
                <span>{isSw ? 'Hariri wasifu' : 'Edit profile'}</span>
              </button>
              {onShareProfile && (
                <button
                  type="button"
                  onClick={onShareProfile}
                  aria-label={isSw ? 'Shiriki wasifu' : 'Share profile'}
                  title={isSw ? 'Shiriki wasifu' : 'Share profile'}
                  className="min-w-[44px] min-h-[44px] rounded-2xl bg-[#FFF7ED] dark:bg-orange-500/15 border border-[#FDBA74] dark:border-orange-400/35 text-[#C2410C] dark:text-[#FB923C] inline-flex items-center justify-center hover:bg-[#FFEDD5] dark:hover:bg-orange-500/25 transition active:scale-95 cursor-pointer"
                >
                  <Share2 size={16} />
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={followBusy}
                onClick={onToggleFollow}
                className={`flex-1 min-h-[44px] px-4 rounded-2xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 transition active:scale-98 cursor-pointer ${
                  isFollowing
                    ? 'bg-[#FFF7ED] dark:bg-orange-500/15 text-[#9A3412] dark:text-[#FDBA74] border border-[#FDBA74] dark:border-orange-400/35'
                    : 'bg-[#D9480F] hover:bg-[#C2410C] text-white shadow-2xs'
                }`}
              >
                {isFollowing ? <UserCheck size={15} /> : <UserPlus size={15} />}
                <span>
                  {isFollowing ? (isSw ? 'Unafuata' : 'Following') : isSw ? 'Fuata' : 'Follow'}
                </span>
              </button>

              <button
                type="button"
                onClick={onMessage}
                className="flex-1 min-h-[44px] px-4 rounded-2xl bg-[#FFF7ED] dark:bg-white/[0.06] hover:bg-[#FFEDD5] dark:hover:bg-white/[0.1] text-[#9A3412] dark:text-[#FDBA74] border border-[#F3E5D8] dark:border-orange-400/30 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 transition active:scale-98 cursor-pointer"
              >
                <MessageCircle size={15} className="text-[#C2410C] dark:text-[#FB923C]" />
                <span>{isSw ? 'Ujumbe' : 'Message'}</span>
              </button>

              {(onStartCall || moreMenuItems) && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setIsMoreOpen((prev) => !prev)}
                    aria-label="More profile actions"
                    className="min-w-[44px] min-h-[44px] rounded-2xl bg-[#FFF7ED] dark:bg-white/[0.06] text-[#C2410C] dark:text-[#FB923C] border border-[#F3E5D8] dark:border-orange-400/30 flex items-center justify-center cursor-pointer"
                  >
                    <MoreVertical size={16} />
                  </button>

                  {isMoreOpen && (
                    <div
                      className="absolute right-0 mt-1.5 w-52 rounded-2xl bg-white dark:bg-[#111827] border border-[#F3E5D8] dark:border-orange-400/25 shadow-xl p-1.5 z-40 space-y-1"
                      onClick={() => setIsMoreOpen(false)}
                    >
                      {onStartCall && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              onStartCall(
                                {
                                  id: targetUid,
                                  name: displayedName,
                                  username: displayedUsername,
                                  photoURL: displayedAvatar
                                },
                                'voice'
                              )
                            }
                            className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-emerald-500/10 text-[var(--text-primary)] text-xs font-extrabold flex items-center gap-2 text-left cursor-pointer"
                          >
                            <PhoneCall size={14} className="text-emerald-600 dark:text-emerald-400" />
                            <span>{isSw ? 'Simu ya Sauti' : 'Voice Call'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onStartCall(
                                {
                                  id: targetUid,
                                  name: displayedName,
                                  username: displayedUsername,
                                  photoURL: displayedAvatar
                                },
                                'video'
                              )
                            }
                            className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-orange-500/10 text-[var(--text-primary)] text-xs font-extrabold flex items-center gap-2 text-left cursor-pointer"
                          >
                            <Video size={14} className="text-[#C2410C] dark:text-[#FB923C]" />
                            <span>{isSw ? 'Simu ya Video' : 'Video Call'}</span>
                          </button>
                        </>
                      )}
                      {moreMenuItems}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
};

/* ============================================================================
   2. SHORT PROFILE MENU (Owner / Visitor tiles on mobile, nav rows on desktop)
============================================================================ */
export interface ProfileMenuRowConfig {
  id: ProfileSectionId;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  iconBg: string;
}

export interface ProfileHomeMenuProps {
  isOwnProfile: boolean;
  isAdmin: boolean;
  canShowProgression: boolean;
  language: 'en' | 'sw';
  postsCount?: number | null;
  badgesCount: number;
  insightsViewsCount?: number | null;
  savedCount: number;
  challengeJoinedCount: number;
  activeSection: ProfileSectionId | null;
  onSelectSection: (section: ProfileSectionId) => void;
}

export const ProfileHomeMenu: React.FC<ProfileHomeMenuProps> = ({
  isOwnProfile,
  isAdmin,
  canShowProgression,
  language,
  postsCount,
  badgesCount,
  insightsViewsCount,
  savedCount,
  challengeJoinedCount,
  activeSection,
  onSelectSection
}) => {
  const isSw = language === 'sw';

  const postsSub =
    typeof postsCount === 'number'
      ? isSw
        ? `${postsCount} machapisho`
        : `${postsCount} ${postsCount === 1 ? 'post' : 'posts'}`
      : isSw
      ? 'Picha na Reels'
      : 'Photos & Reels';

  const badgesSub = isSw
    ? `${badgesCount} beji`
    : `${badgesCount} ${badgesCount === 1 ? 'badge' : 'badges'}`;

  const insightsSub =
    typeof insightsViewsCount === 'number'
      ? `${formatViewCount(insightsViewsCount)} ${isSw ? 'mitazamo' : 'views'}`
      : isSw
      ? 'Takwimu za watazamaji'
      : 'Views & reach';

  const savedSub = isSw
    ? `${savedCount} zimehifadhiwa`
    : `${savedCount} saved`;

  const challengesSub =
    challengeJoinedCount > 0
      ? `${challengeJoinedCount} ${isSw ? 'yaliyojiunga' : 'joined'}`
      : isSw
      ? 'Mashindano ya wiki'
      : 'Weekly trophies';

  const ownerItems: ProfileMenuRowConfig[] = [
    {
      id: 'posts',
      title: isSw ? 'Machapisho' : 'Posts',
      subtitle: postsSub,
      icon: <Grid size={17} />,
      iconBg: 'bg-blue-500/15 text-[#2563EB]'
    },
    ...(canShowProgression
      ? [
          {
            id: 'achievements' as const,
            title: isSw ? 'Mafanikio' : 'Achievements',
            subtitle: badgesSub,
            icon: <Award size={17} />,
            iconBg: 'bg-amber-500/15 text-amber-600'
          },
          {
            id: 'challenges' as const,
            title: isSw ? 'Mashindano' : 'Challenges',
            subtitle: challengesSub,
            icon: <Trophy size={17} />,
            iconBg: 'bg-teal-500/15 text-[#0D9488]'
          }
        ]
      : []),
    {
      id: 'insights',
      title: isSw ? 'Takwimu' : 'Insights',
      subtitle: insightsSub,
      icon: <BarChart3 size={17} />,
      iconBg: 'bg-indigo-500/15 text-indigo-600'
    },
    {
      id: 'saved',
      title: isSw ? 'Zilizohifadhiwa' : 'Saved',
      subtitle: savedSub,
      icon: <Bookmark size={17} />,
      iconBg: 'bg-violet-500/15 text-violet-600'
    },
    {
      id: 'settings',
      title: isSw ? 'Mipangilio' : 'Settings',
      subtitle: isSw ? 'Akaunti, faragha, mandhari' : 'Account, privacy, themes',
      icon: <Settings size={17} />,
      iconBg: 'bg-sky-500/15 text-sky-600'
    },
    ...(isAdmin
      ? [
          {
            id: 'admin_tools' as const,
            title: isSw ? 'Zana za Admin' : 'Admin tools',
            subtitle: isSw ? 'Usimamizi na mfumo' : 'Moderation & updates',
            icon: <ShieldCheck size={17} />,
            iconBg: 'bg-emerald-500/15 text-emerald-600'
          }
        ]
      : [])
  ];

  const visitorItems: ProfileMenuRowConfig[] = [
    {
      id: 'posts',
      title: isSw ? 'Machapisho' : 'Posts',
      subtitle: postsSub,
      icon: <Grid size={17} />,
      iconBg: 'bg-blue-500/15 text-[#2563EB]'
    },
    ...(canShowProgression
      ? [
          {
            id: 'achievements' as const,
            title: isSw ? 'Mafanikio' : 'Achievements',
            subtitle: badgesSub,
            icon: <Award size={17} />,
            iconBg: 'bg-amber-500/15 text-amber-600'
          },
          {
            id: 'challenges' as const,
            title: isSw ? 'Mashindano' : 'Challenges',
            subtitle: challengesSub,
            icon: <Trophy size={17} />,
            iconBg: 'bg-teal-500/15 text-[#0D9488]'
          }
        ]
      : []),
    {
      id: 'about',
      title: isSw ? 'Kuhusu' : 'About',
      subtitle: isSw ? 'Maelezo na tarehe ya kujiunga' : 'Bio, join date & level',
      icon: <Info size={17} />,
      iconBg: 'bg-stone-500/15 text-[var(--text-secondary)]'
    }
  ];

  const items = isOwnProfile ? ownerItems : visitorItems;

  return (
    <nav
      aria-label={isSw ? 'Menyu ya Wasifu' : 'Profile sections menu'}
      className="wavelink-profile-home-menu"
    >
      {items.map((item) => {
        const isActive = activeSection === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectSection(item.id)}
            aria-current={isActive ? 'page' : undefined}
            className={`wavelink-profile-home-tile ${
              isActive ? 'wavelink-profile-home-tile--active' : ''
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <span
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${item.iconBg}`}
              >
                {item.icon}
              </span>
              <div className="min-w-0 text-left">
                <span className="text-[13px] font-extrabold text-[var(--text-primary)] block truncate leading-tight">
                  {item.title}
                </span>
                <span className="text-[11px] font-medium text-[var(--text-secondary)] block truncate mt-0.5 leading-tight">
                  {item.subtitle}
                </span>
              </div>
            </div>
            <ChevronRight
              size={15}
              className={`shrink-0 transition-transform ${
                isActive ? 'text-[var(--accent-primary)] translate-x-0.5' : 'text-[var(--text-secondary)]'
              }`}
            />
          </button>
        );
      })}
    </nav>
  );
};
