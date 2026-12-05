import React, { Component, ErrorInfo, ReactNode, useState } from 'react';
import {
  AlertTriangle,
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
  RefreshCw,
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
   SCOPED ERROR BOUNDARY FOR PROFILE SECTIONS
   Ensures any error in a single section cannot crash the whole app.
============================================================================ */
interface ProfileErrorBoundaryProps {
  children: ReactNode;
  sectionKey?: string | null;
  language?: 'en' | 'sw';
  onBack?: () => void;
}

interface ProfileErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ProfileSectionErrorBoundary extends Component<
  ProfileErrorBoundaryProps,
  ProfileErrorBoundaryState
> {
  public state: ProfileErrorBoundaryState = {
    hasError: false,
    message: ''
  };

  public static getDerivedStateFromError(error: Error): ProfileErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Could not load this section right now.'
    };
  }

  public componentDidUpdate(prevProps: ProfileErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.sectionKey !== this.props.sectionKey) {
      this.setState({ hasError: false, message: '' });
    }
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('[WaveLink ProfileSectionErrorBoundary]', error, errorInfo);
  }

  public render(): ReactNode {
    if (this.state.hasError) {
      const isSw = this.props.language === 'sw';
      return (
        <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-6 text-center space-y-3">
          <div className="w-11 h-11 rounded-2xl bg-amber-500/15 text-amber-600 mx-auto flex items-center justify-center">
            <AlertTriangle size={20} />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-extrabold text-[var(--text-primary)]">
              {isSw ? 'Sehemu hii imeshindwa kufunguka' : "Couldn't load this section"}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] max-w-sm mx-auto">
              {this.state.message}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={14} />
              <span>{isSw ? 'Jaribu tena' : 'Try again'}</span>
            </button>
            {this.props.onBack && (
              <button
                type="button"
                onClick={this.props.onBack}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft size={14} />
                <span>{isSw ? 'Rudi' : 'Back'}</span>
              </button>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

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
  const displayedAvatar =
    profile?.photoURL ||
    `https://api.dicebear.com/7.x/shapes/svg?seed=${targetUid || 'user'}`;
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
        {/* Top Row: Overlapping Avatar + Name + Badges + @username */}
        <div className="flex items-end gap-3 min-w-0">
          <div className="relative shrink-0 -mt-7 z-10">
            <div
              className={`w-[60px] h-[60px] rounded-full p-[2.5px] bg-gradient-to-br from-[var(--accent-primary)] to-[var(--accent-secondary)] shadow-md ${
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
                imageClassName="border-2 border-[var(--bg-surface)]"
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
                className="absolute -top-1 -right-1.5 z-20 min-w-[26px] h-[19px] px-1.5 rounded-full bg-gradient-to-r from-[var(--accent-primary)] to-[var(--accent-secondary)] text-white border-2 border-[var(--bg-surface)] text-[10px] font-black tabular-nums inline-flex items-center justify-center gap-0.5 shadow-xs cursor-pointer"
              >
                <Crown size={9} />
                <span>{levelInfo.level}</span>
              </button>
            )}

            <span
              className="absolute -bottom-0.5 -left-1 z-20 text-[10px] leading-none bg-[var(--bg-surface)] rounded-full px-1 py-0.5 border border-[var(--border-hairline)] shadow-2xs"
              title={countryMeta.nameEn}
            >
              {countryMeta.flag}
            </span>
          </div>

          <div className="flex-1 min-w-0 pt-0.5">
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              <StyledName
                userId={targetUid || undefined}
                name={displayedName}
                profile={profile}
                size="md"
                showAdminTag={true}
                className="min-w-0"
              />
              {isVerifiedUser && (
                <span
                  className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#2563EB] text-white shrink-0"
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
              <p className="text-xs font-mono font-bold text-[var(--accent-primary)] truncate mt-0.5">
                {displayedUsername}
              </p>
            )}
          </div>
        </div>

        {/* One-line Bio (tap to expand) */}
        {displayedBio ? (
          <button
            type="button"
            onClick={() => {
              if (hasLongBio) setIsBioExpanded((prev) => !prev);
            }}
            className={`w-full text-left text-xs text-[var(--text-primary)] leading-snug ${
              hasLongBio ? 'cursor-pointer' : 'cursor-default'
            }`}
            aria-expanded={hasLongBio ? isBioExpanded : undefined}
          >
            <span className={isBioExpanded ? 'whitespace-pre-wrap break-words' : 'block truncate'}>
              {displayedBio}
            </span>
          </button>
        ) : null}

        {/* Compact Stats Row: Posts, Followers, Following */}
        <div className="wavelink-profile-compact-stats">
          <button
            type="button"
            onClick={onOpenPosts}
            className="wavelink-profile-compact-stat cursor-pointer"
          >
            <span className="text-sm font-black text-[var(--text-primary)] tabular-nums">
              {formatViewCount(postsCount)}
            </span>
            <span className="text-[11px] font-bold text-[var(--text-secondary)]">
              {isSw ? 'Machapisho' : 'Posts'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenFollowers}
            className="wavelink-profile-compact-stat cursor-pointer"
          >
            <span className="text-sm font-black text-[var(--text-primary)] tabular-nums">
              {formatViewCount(followersCount)}
            </span>
            <span className="text-[11px] font-bold text-[var(--text-secondary)]">
              {isSw ? 'Wafuasi' : 'Followers'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenFollowing}
            className="wavelink-profile-compact-stat cursor-pointer"
          >
            <span className="text-sm font-black text-[var(--text-primary)] tabular-nums">
              {formatViewCount(followingCount)}
            </span>
            <span className="text-[11px] font-bold text-[var(--text-secondary)]">
              {isSw ? 'Anaowafuata' : 'Following'}
            </span>
          </button>
        </div>

        {/* Slim Level Bar with Streak */}
        {canShowProgression && levelInfo && (
          <button
            type="button"
            onClick={() => onOpenAchievements?.()}
            className="w-full px-3 py-2 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-center gap-2.5 text-left cursor-pointer hover:border-[var(--accent-primary)]/40 transition"
          >
            <span className="text-[11px] font-black text-[var(--text-primary)] tabular-nums shrink-0">
              Lv {levelInfo.level}
            </span>
            <div className="flex-1 min-w-0 space-y-1">
              <div className="w-full h-1.5 rounded-full bg-[var(--bg-canvas)] overflow-hidden">
                <div
                  className="h-full rounded-full wavelink-gamer-xp-bar-fill"
                  style={{ width: `${Math.max(6, levelInfo.progressPercent)}%` }}
                />
              </div>
            </div>
            <span className="text-[10px] font-bold text-[var(--text-secondary)] tabular-nums shrink-0">
              {levelInfo.xpRemaining.toLocaleString()} XP
            </span>
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[10px] font-black tabular-nums shrink-0">
              <Flame size={10} className="fill-amber-500 text-amber-500" />
              <span>{streak}{isSw ? 's' : 'd'}</span>
            </span>
          </button>
        )}

        {/* Main Action Row (Edit Profile for Owner; Follow + Message for Visitors) */}
        <div className="flex items-center gap-2 pt-0.5">
          {isOwnProfile ? (
            <>
              <button
                type="button"
                onClick={onEditProfile}
                className="flex-1 min-h-[44px] px-4 rounded-2xl bg-[var(--accent-primary)] hover:opacity-95 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 shadow-2xs transition active:scale-98 cursor-pointer"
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
                  className="min-w-[44px] min-h-[44px] rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[var(--text-primary)] inline-flex items-center justify-center hover:border-[var(--accent-primary)]/40 transition active:scale-95 cursor-pointer"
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
                className={`flex-1 min-h-[44px] px-4 rounded-2xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 transition active:scale-98 cursor-pointer ${
                  isFollowing
                    ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-hairline)]'
                    : 'bg-[var(--accent-primary)] text-white shadow-2xs'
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
                className="flex-1 min-h-[44px] px-4 rounded-2xl bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-hairline)] text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 transition active:scale-98 cursor-pointer"
              >
                <MessageCircle size={15} className="text-[var(--accent-primary)]" />
                <span>{isSw ? 'Ujumbe' : 'Message'}</span>
              </button>

              {(onStartCall || moreMenuItems) && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setIsMoreOpen((prev) => !prev)}
                    aria-label="More profile actions"
                    className="min-w-[44px] min-h-[44px] rounded-2xl bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-hairline)] flex items-center justify-center cursor-pointer"
                  >
                    <MoreVertical size={16} />
                  </button>

                  {isMoreOpen && (
                    <div
                      className="absolute right-0 mt-1.5 w-52 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-xl p-1.5 z-40 space-y-1"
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
                            <PhoneCall size={14} className="text-emerald-500" />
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
                            className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-blue-500/10 text-[var(--text-primary)] text-xs font-extrabold flex items-center gap-2 text-left cursor-pointer"
                          >
                            <Video size={14} className="text-[var(--accent-primary)]" />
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
