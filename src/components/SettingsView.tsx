import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth, DAILY_REWARD_SCHEDULE, getLocalDateKey, isReauthRequiredError } from '../context/AuthContext';
import { useTheme, APPEARANCE_THEMES, APP_COLOR_THEMES } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { useSimpleMode } from '../context/SimpleModeContext';
import { useDataSaver } from '../services/dataSaverService';
import { INTEREST_CATALOG } from './InterestPickerModal';
import {
  AFRICAN_COUNTRIES,
  PAN_AFRICAN_LANGUAGES,
  KANGA_PATTERN_FRAMES,
  getAfricanCountryMeta,
  formatLocalPrice,
  useAfricanRegion
} from '../utils/africanCultureConfig';
import { ProfileSkeleton } from './ui';
import { saveProfileSnapshot, loadProfileSnapshot } from '../utils/offlineCache';
import {
  AppearanceTheme,
  UserPrivacySettings,
  UserTermsAgreement,
  EastAfricanCurrency,
  Post,
  UserProfile,
  CallRecipient
} from '../types';
import { DailyRewardModal } from './DailyRewardModal';
import {
  ArrowLeft,
  AtSign,
  Ban,
  BookOpen,
  Check,
  CheckCircle2,
  Crown,
  Eye,
  EyeOff,
  Flag,
  Globe,
  Heart,
  KeyRound,
  Lightbulb,
  Lock,
  LogOut,
  Mail,
  MessageCircle,
  MessageSquare,
  PhoneCall,
  RotateCcw,
  Save,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Trophy,
  Upload,
  User,
  UserCheck,
  Users,
  VolumeX,
  X,
  AlertCircle
} from 'lucide-react';
import { isTeenAccountActive } from '../config/ageConfig';
import {
  getEffectivePinnedPostIds,
  pinPostForOwner,
  reorderPinnedPostsForOwner,
  unpinPostForOwner
} from '../services/pinnedPostsService';
import { recordQualifiedProfileView } from '../services/viewCountService';

import { sharePost } from '../utils/share.js';
import { LegalModal, LegalDocType } from './LegalModals';
import {
  compressProfileImageToBlob,
  optimizeCloudinaryThumbnailUrl,
  ProfileStorageUploadError,
  uploadProfileImageToCloudinary,
  validateProfileImageFile
} from '../utils/mediaStorage';
import { validateStrongPassword } from '../utils/security';
import { sanitizeUserFacingError } from '../utils/safetyFilters';
import { extractBestFirestorePhoto } from '../utils/profilePhotoSelfCheck';
import {
  db,
  formatCloudinaryUploadError,
  formatEmailVerificationError,
  extractSafeFirebaseAuthCode,
  fetchUserProfileCached,
  getAvatar,
  getCachedUserProfile,
  isRealUserPhotoUrl,
  sanitizeShortHttpsUrl
} from '../firebase';
import {
  collection,
  doc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  setDoc
} from 'firebase/firestore';
import { UpgradeFeedbackItem, UpgradeCategory } from '../types';
import { recordUpgradeFeedback } from '../services/upgradeFeedbackService';

import { ProfileCoverModal } from './ProfileCoverModal';
import { Avatar } from './Avatar';
import {
  FollowersListModal,
  ProfilePostViewerModal
} from './ProfileSocialModals';
import { ProfileBadgesRow as EarnedBadgesRow } from './ProfileBadgesRow';
import { ReportContentModal, type ReportModalTarget } from './ReportContentModal';
import { validateAndModerateText, toggleMuteUser } from '../services/moderationService';
import {
  resolveProfileProgression,
  canVisitorViewProgression
} from '../config/progressionConfig';
import {
  ProfileLevelUpBanner,
  ProfileQuotaRetryBanner
} from './ProfileGamerSections';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { useBackCloseLayer } from '../utils/scrollAndBack';
import {
  ProfileCompactHeader,
  ProfileHomeMenu,
  ProfileSectionErrorBoundary,
  type ProfileSectionId
} from './ProfileCompactHeader';
import { ProfileSectionSkeleton } from './ProfileSectionScreens';
import {
  getProfileCacheEntry,
  loadProfileFollowers,
  updateCachedProfilePost
} from '../services/profileSectionCache';
import { isPostDeleted, POST_DELETED_EVENT } from '../services/postService';

// Lazy-load Profile section screens ONLY when opened
const LazyProfilePostsSection = lazyWithRetry(
  () => import('./ProfileSectionScreens').then((m) => ({ default: m.ProfilePostsSection })),
  'profile-posts'
);
const LazyProfileSavedSection = lazyWithRetry(
  () => import('./ProfileSectionScreens').then((m) => ({ default: m.ProfileSavedSection })),
  'profile-saved'
);
const LazyProfileAchievementsSection = lazyWithRetry(
  () => import('./ProfileSectionScreens').then((m) => ({ default: m.ProfileAchievementsSection })),
  'profile-achievements'
);
const LazyProfileChallengesSection = lazyWithRetry(
  () => import('./ProfileSectionScreens').then((m) => ({ default: m.ProfileChallengesSection })),
  'profile-challenges'
);
const LazyProfileInsightsSection = lazyWithRetry(
  () => import('./ProfileSectionScreens').then((m) => ({ default: m.ProfileInsightsSection })),
  'profile-insights'
);
const LazyProfileAboutSection = lazyWithRetry(
  () => import('./ProfileSectionScreens').then((m) => ({ default: m.ProfileAboutSection })),
  'profile-about'
);
const LazyProfileAdminToolsSection = lazyWithRetry(
  () => import('./ProfileSectionScreens').then((m) => ({ default: m.ProfileAdminToolsSection })),
  'profile-admin-tools'
);
const LazySettingsHubDirectory = lazyWithRetry(
  () => import('./SettingsHubDirectory').then((m) => ({ default: m.SettingsHubDirectory })),
  'profile-settings-hub'
);
import { getSettingsGroupsMeta, type SettingsGroupId } from './SettingsHubDirectory';
const LazyProfileNameStylePanel = lazyWithRetry(
  () => import('./ProfileNameStylePanel').then((m) => ({ default: m.ProfileNameStylePanel })),
  'profile-name-style'
);
const LazyCreatorAnalyticsView = lazyWithRetry(
  () => import('./CreatorAnalyticsView').then((m) => ({ default: m.CreatorAnalyticsView })),
  'profile-creator-stats'
);
const LazyNotificationSettingsPanel = lazyWithRetry(
  () => import('./NotificationSettingsPanel').then((m) => ({ default: m.NotificationSettingsPanel })),
  'profile-notifications-panel'
);
const LazyAdminUpdatesManager = lazyWithRetry(
  () => import('./AdminUpdatesManager').then((m) => ({ default: m.AdminUpdatesManager })),
  'profile-admin-updates'
);
const LazyAdminChallengesManager = lazyWithRetry(
  () => import('./AdminChallengesManager').then((m) => ({ default: m.AdminChallengesManager })),
  'profile-admin-challenges'
);
const LazyModerationQueuePanel = lazyWithRetry(
  () => import('./ModerationQueuePanel').then((m) => ({ default: m.ModerationQueuePanel })),
  'profile-moderation-queue'
);
const LazyDeveloperDiagnosticsPanel = lazyWithRetry(
  () => import('./DeveloperDiagnosticsPanel').then((m) => ({ default: m.DeveloperDiagnosticsPanel })),
  'profile-developer-diagnostics'
);
const LazySupportDeskView = lazyWithRetry(
  () => import('./SupportDeskView').then((m) => ({ default: m.SupportDeskView })),
  'profile-support-desk'
);
const LazySecurityCenterPanel = lazyWithRetry(
  () => import('./SecurityCenterPanel').then((m) => ({ default: m.SecurityCenterPanel })),
  'profile-security-center'
);

interface SettingsViewProps {
  onOpenAdminPanel?: () => void;
  viewedUserId?: string | null;
  onSelectUserProfile?: (userId: string | null) => void;
  onStartChatWithUser?: (userId: string) => void;
  onStartCallWithUser?: (recipient: CallRecipient, callType: 'voice' | 'video') => void;
  initialSettingsSection?: string | null;
  onClearInitialSettingsSection?: () => void;
  parentVerifyToken?: string | null;
  parentVerifyTeenUid?: string | null;
  onClearParentVerify?: () => void;
  onBackFromProfile?: () => void;
  hasExternalSettingsReturn?: boolean;
  onExitExternalSettings?: () => void;
}

type SettingsSubSection =
  | 'edit_profile'
  | 'name_style'
  | 'appearance'
  | 'stats'
  | 'notifications'
  | 'privacy'
  | 'security'
  | 'terms'
  | 'support'
  | 'upgrades'
  | 'admin_updates'
  | 'admin_challenges'
  | 'moderation_queue'
  | 'developer'
  | null;

const SETTINGS_SUB_TO_GROUP: Partial<Record<Exclude<SettingsSubSection, null>, SettingsGroupId>> = {
  edit_profile: 'account',
  stats: 'account',
  privacy: 'privacy',
  security: 'privacy',
  notifications: 'notifications',
  appearance: 'appearance',
  name_style: 'name_style',
  support: 'help',
  terms: 'about'
};

const DEFAULT_PRIVACY_SETTINGS: UserPrivacySettings = {
  profileVisibility: 'public',
  showOnlineStatus: true,
  showLastSeen: true,
  onlineStatusAudience: 'everyone',
  allowDirectMessages: 'everyone',
  allowCalls: 'everyone',
  sparkVisibility: 'everyone',
  showReadReceipts: true,
  showLastSeenAndReadReceipts: true,
  allowSearchByEmail: true,
  showAchievementsAndChallenges: true,
  showPublicViewCounts: false,
  isTeenAccount: false,
  dataSharingConsent: false
};

const DEFAULT_TERMS_AGREEMENT: UserTermsAgreement = {
  accepted: true,
  communityCodeAccepted: true,
  acceptedVersion: '2026.1',
  selectedSection: 'terms',
  acceptedAt: new Date().toISOString()
};

const AGREEMENT_SECTIONS: {
  id: UserTermsAgreement['selectedSection'];
  title: string;
  badge: string;
  summary: string;
  clauses: { heading: string; body: string }[];
}[] = [
  {
    id: 'terms',
    title: '1. Standard Terms of Service Agreement',
    badge: 'Core Platform Agreement',
    summary: 'Governs your Kelyx account, content ownership, and use of social features.',
    clauses: [
      {
        heading: 'Account Eligibility & Responsibility',
        body: 'By creating and using a Kelyx account, you confirm that the profile details you provide are accurate and that you are responsible for safeguarding your account password and session security.'
      },
      {
        heading: 'Content Ownership & License',
        body: 'You retain full ownership of all photos, Video Reels, 24-hour Sparks, audio mixes, and posts you publish on WaveLink. By posting publicly, you grant Kelyx a non-exclusive license to display and distribute your content within the platform.'
      },
      {
        heading: 'Service Availability & Updates',
        body: 'Kelyx continually improves features including Lyx, Live Voice talking, and real-time messaging. Features may be updated or refined to maintain community safety and performance.'
      }
    ]
  },
  {
    id: 'community',
    title: '2. Community Safety & Code of Conduct',
    badge: 'Community Rules',
    summary: 'Standards for respectful interaction across Feed posts, Sparks, Reels, and Direct Messages.',
    clauses: [
      {
        heading: 'Respectful & Welcoming Environment',
        body: 'Kelyx is built for positive creative expression. Harassment, hate speech, threats, impersonation of other members, or non-consensual sharing of private media is strictly prohibited.'
      },
      {
        heading: 'Authentic Engagement',
        body: 'Do not use automated scripts to artificially inflate reactions, WavePoints, or follower counts. Authentic engagement keeps the community fair for every creator.'
      },
      {
        heading: 'Moderation & Appeals',
        body: 'Administrators may issue warnings or restrict accounts that violate community standards. You may submit an appeal at any time through the Support tab.'
      }
    ]
  },
  {
    id: 'creator_monetization',
    title: '3. Creator Monetization, Tipping & AzamPay Terms',
    badge: 'Payments & Pro',
    summary: 'Rules for Kelyx Pro memberships (18,000 TZS/mo), Post Boosting, and Creator Tipping.',
    clauses: [
      {
        heading: 'Kelyx Pro Membership',
        body: 'Kelyx Pro unlocks 25 daily AI image creations, all light appearance themes, Blue Star verification eligibility, and ad-free browsing. Payments are explained in TZS, KES, and UGX via M-Pesa, Mixx by Yas (Tigo Pesa), and Airtel Money.'
      },
      {
        heading: 'Creator Tipping & Transparent Fees',
        body: 'When supporters send tips to creators, 90% goes to the creator and a transparent 10% platform maintenance fee covers mobile money gateway and hosting costs.'
      },
      {
        heading: 'Refund Protection',
        body: 'Duplicate mobile money charges or failed Pro activations caused by network interruptions qualify for a 100% refund or immediate credit upon verification of your transaction ID.'
      }
    ]
  },
  {
    id: 'data_protection',
    title: '4. Data Protection & Privacy Agreement',
    badge: 'Privacy & Security',
    summary: 'How Kelyx protects your personal data, private chats, and privacy choices.',
    clauses: [
      {
        heading: 'Zero Sale of Personal Data',
        body: 'Kelyx never sells or rents your personal information, email address, or phone number to third-party data brokers or external advertisers.'
      },
      {
        heading: 'Private Messaging, Calls & Presence',
        body: 'Direct messages and WebRTC voice/video calls are protected by strict access rules. Online presence (online/offline + lastChanged) and ephemeral typing indicators use Firebase Realtime Database with zero GPS, IP, or device tracking. You can turn off your online status, hide last seen, or restrict it to Close Friends Only at any time in Privacy Settings.'
      },
      {
        heading: 'Your Data Control Rights',
        body: 'You can update your profile, export or modify your privacy preferences, change your password, or permanently delete your account and data at any time in Settings → Password & Security.'
      }
    ]
  }
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  onOpenAdminPanel,
  viewedUserId,
  onSelectUserProfile,
  onStartChatWithUser,
  onStartCallWithUser,
  initialSettingsSection,
  onClearInitialSettingsSection,
  parentVerifyToken,
  parentVerifyTeenUid,
  onClearParentVerify,
  onBackFromProfile,
  hasExternalSettingsReturn = false,
  onExitExternalSettings
}) => {
  const {
    currentUser,
    userProfile,
    isAdmin,
    isSubAdmin,
    isSupportHelper,
    isStaff,
    adminCheckFailedReason,
    isProEffective,
    isVerified,
    updateUserProfile,
    toggleSavePost,
    reportContent,
    changeUserPassword,
    sendPasswordReset,
    sendVerificationEmail,
    toggleBlockUser,
    deleteMyAccount,
    signOut,
    reauthenticateSession
  } = useAuth();
  const {
    appearanceTheme,
    activeTheme,
    isDarkTheme,
    saveAppearanceTheme,
    colorTheme,
    saveColorTheme,
    isChristmasAvailable,
    isChristmasTheme,
    setChristmasTheme,
    isFallingSnow,
    setFallingSnow,
    canShowSnow
  } = useTheme();
  const { language, setLanguage, t } = useLanguage();
  const { isSimpleMode, toggleSimpleMode } = useSimpleMode();
  const { enabled: isDataSaverOn, setEnabled: setDataSaverOn, formattedSaved } = useDataSaver();
  const {
    countryCode,
    currency,
    panAfricanLang,
    setCountryCode,
    setCurrency,
    setPanAfricanLang
  } = useAfricanRegion(
    userProfile?.countryCode,
    userProfile?.preferredCurrency,
    userProfile?.panAfricanLanguage
  );
  const activeCountryCode = userProfile?.countryCode || countryCode;
  const activeCountryMeta = getAfricanCountryMeta(activeCountryCode);
  const activeCurrency = userProfile?.preferredCurrency || currency;
  const activePanLang = userProfile?.panAfricanLanguage || panAfricanLang;
  const activePatternFrame = userProfile?.patternFrame || 'none';
  const isKangaBgEnabled = Boolean(userProfile?.kangaBackgroundEnabled);

  // Viewed user profile support (own profile vs viewing another person's profile)
  const [internalViewedUserId, setInternalViewedUserId] = useState<string | null>(
    viewedUserId || null
  );
  useEffect(() => {
    setInternalViewedUserId(viewedUserId || null);
  }, [viewedUserId]);

  const effectiveTargetUid =
    internalViewedUserId && internalViewedUserId !== currentUser?.uid
      ? internalViewedUserId
      : currentUser?.uid || '';
  const isOwnProfile = !internalViewedUserId || internalViewedUserId === currentUser?.uid;

  const [viewedOtherProfile, setViewedOtherProfile] = useState<UserProfile | null>(null);
  const [isLoadingOtherProfile, setIsLoadingOtherProfile] = useState<boolean>(false);
  const [profileQuotaError, setProfileQuotaError] = useState<string | null>(null);
  const [profileReloadTick, setProfileReloadTick] = useState<number>(0);

  // Read target profile once and cache in memory (1 Firestore read max, 0 extra reads for badges/challenges)
  useEffect(() => {
    if (isOwnProfile || !effectiveTargetUid) {
      setViewedOtherProfile(null);
      return;
    }
    let cancelled = false;
    setProfileQuotaError(null);
    const cached = getCachedUserProfile(effectiveTargetUid);
    if (cached) {
      setViewedOtherProfile(cached);
    } else {
      setIsLoadingOtherProfile(true);
    }

    if (!cached) {
      const offlineSnap = loadProfileSnapshot(effectiveTargetUid);
      if (offlineSnap?.profile) {
        setViewedOtherProfile(offlineSnap.profile as UserProfile);
      }
    }

    fetchUserProfileCached(effectiveTargetUid)
      .then((fetched) => {
        if (!cancelled && fetched) {
          setViewedOtherProfile(fetched);
          saveProfileSnapshot(effectiveTargetUid, fetched);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          const code = String(err?.code || err?.message || '').toLowerCase();
          if (code.includes('resource-exhausted') || code.includes('quota')) {
            setProfileQuotaError(
              language === 'sw'
                ? 'Ukomo wa data umefikiwa kwa muda. Gusa Jaribu Tena.'
                : 'Firestore quota limit reached temporarily. Tap Retry to refresh.'
            );
          }
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingOtherProfile(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOwnProfile, effectiveTargetUid, profileReloadTick]);

  // Persist own profile snapshot for instant offline viewing (zero extra Firestore reads)
  useEffect(() => {
    if (isOwnProfile && currentUser?.uid && userProfile) {
      saveProfileSnapshot(currentUser.uid, userProfile);
    }
  }, [isOwnProfile, currentUser?.uid, userProfile]);

  const activeProfile: UserProfile | null = isOwnProfile ? userProfile : viewedOtherProfile;

  // Layer 4 & 5 Safety & Moderation UI state (uses already-loaded userProfile — 0 extra reads)
  const [followActionBusy, setFollowActionBusy] = useState(false);
  const [reportTarget, setReportTarget] = useState<ReportModalTarget | null>(null);
  const [modToast, setModToast] = useState<string | null>(null);
  const triggerModToast = (msg: string) => {
    setModToast(msg);
    setTimeout(() => setModToast((prev) => (prev === msg ? null : prev)), 4200);
  };
  const isViewedUserMuted = Boolean(
    effectiveTargetUid && (userProfile?.mutedUserIds || []).includes(effectiveTargetUid)
  );
  const isAccountUnder18 = Boolean(
    userProfile?.isUnder18 || userProfile?.privacySettings?.isTeenAccount
  );
  const sensitiveFilterEnabled = isAccountUnder18
    ? true
    : userProfile?.sensitiveContentFilter !== false;

  const { isBatterySaver, setBatterySaver } = useTheme();

  // Desktop (>= 1024px) two-column split vs Mobile (< 1024px) 1-screen Home + slide-in sections
  const [isDesktopWide, setIsDesktopWide] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : false
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktopWide(e.matches);
    setIsDesktopWide(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Section & 3-Level Settings Navigation State (never remembered when leaving & returning to Profile)
  const [activeSection, setActiveSection] = useState<ProfileSectionId | null>(() => {
    if (typeof window !== 'undefined') {
      const requested = localStorage.getItem('wavelink_settings_initial_section');
      if (
        requested === 'hub' ||
        requested === 'notifications' ||
        requested === 'stats' ||
        requested === 'appearance'
      ) {
        return 'settings';
      }
      if (window.matchMedia('(min-width: 1024px)').matches) {
        return 'posts';
      }
    }
    return null;
  });

  const [selectedSettingsGroup, setSelectedSettingsGroup] = useState<SettingsGroupId | null>(() => {
    if (typeof window !== 'undefined') {
      const requested = localStorage.getItem('wavelink_settings_initial_section');
      if (requested === 'notifications') return 'notifications';
      if (requested === 'stats') return 'account';
      if (requested === 'appearance') return 'appearance';
    }
    return null;
  });

  const [activeSettingsSub, setActiveSettingsSub] = useState<SettingsSubSection>(() => {
    if (typeof window !== 'undefined') {
      const requested = localStorage.getItem('wavelink_settings_initial_section');
      if (requested === 'hub') {
        localStorage.removeItem('wavelink_settings_initial_section');
        return null;
      }
      if (
        requested === 'notifications' ||
        requested === 'stats' ||
        requested === 'appearance'
      ) {
        localStorage.removeItem('wavelink_settings_initial_section');
        return requested;
      }
    }
    return null;
  });

  // Profile modals & viewer state
  const [selectedBadgeSheetId, setSelectedBadgeSheetId] = useState<string | null>(null);
  const [isCoverModalOpen, setIsCoverModalOpen] = useState<boolean>(false);
  const [followersModalTab, setFollowersModalTab] = useState<'followers' | 'following' | null>(null);
  const [selectedViewerPostId, setSelectedViewerPostId] = useState<string | null>(null);

  // Lazy-populated & memory-cached profile collections (0 eager Firestore reads on Profile Home)
  const [userPosts, setUserPosts] = useState<Post[]>(
    () => getProfileCacheEntry(effectiveTargetUid)?.posts || []
  );
  const [savedPostsList, setSavedPostsList] = useState<Post[]>(
    () => getProfileCacheEntry(effectiveTargetUid)?.savedPosts || []
  );
  const [followerUserIds, setFollowerUserIds] = useState<string[]>(
    () => getProfileCacheEntry(effectiveTargetUid)?.followers || []
  );
  const changePasswordSectionRef = React.useRef<HTMLDivElement | null>(null);
  const prevEffectiveTargetUidRef = React.useRef<string>(effectiveTargetUid);

  // Reset navigation & hydrate cached posts/followers when switching viewed user
  useEffect(() => {
    if (prevEffectiveTargetUidRef.current === effectiveTargetUid) return;
    prevEffectiveTargetUidRef.current = effectiveTargetUid;
    const desktopNow =
      typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches;
    setActiveSection(desktopNow ? 'posts' : null);
    setSelectedSettingsGroup(null);
    setActiveSettingsSub(null);
    setSelectedBadgeSheetId(null);
    setSelectedViewerPostId(null);
    setFollowersModalTab(null);
    const cached = getProfileCacheEntry(effectiveTargetUid);
    setUserPosts((cached?.posts || []).filter((p) => !isPostDeleted(p.id)));
    setSavedPostsList((cached?.savedPosts || []).filter((p) => !isPostDeleted(p.id)));
    setFollowerUserIds(cached?.followers || []);
  }, [effectiveTargetUid]);

  // Immediately drop deleted posts from local Profile state
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleDeleted = (ev: Event) => {
      const postId = (ev as CustomEvent<{ postId?: string }>)?.detail?.postId;
      if (!postId) return;
      setUserPosts((prev) => prev.filter((p) => p.id !== postId));
      setSavedPostsList((prev) => prev.filter((p) => p.id !== postId));
      setSelectedViewerPostId((prev) => (prev === postId ? null : prev));
    };
    window.addEventListener(POST_DELETED_EVENT, handleDeleted);
    return () => window.removeEventListener(POST_DELETED_EVENT, handleDeleted);
  }, []);

  // Keep Desktop default section on Posts when resizing from mobile Home to desktop
  useEffect(() => {
    if (isDesktopWide && activeSection === null) {
      setActiveSection('posts');
    }
  }, [isDesktopWide, activeSection]);

  // Ensure visitor profiles cannot hold onto owner-only sections
  useEffect(() => {
    if (
      !isOwnProfile &&
      (activeSection === 'insights' ||
        activeSection === 'saved' ||
        activeSection === 'settings' ||
        activeSection === 'admin_tools')
    ) {
      setActiveSettingsSub(null);
      setSelectedSettingsGroup(null);
      setActiveSection(isDesktopWide ? 'posts' : null);
    }
  }, [isOwnProfile, activeSection, isDesktopWide]);

  // Lazy-load followers list ONLY when Followers / Following modal is opened (0 reads otherwise)
  useEffect(() => {
    if (!followersModalTab || !effectiveTargetUid) return;
    const cached = getProfileCacheEntry(effectiveTargetUid);
    if (cached?.followersLoaded && cached.followers) {
      setFollowerUserIds(cached.followers);
      return;
    }
    let cancelled = false;
    loadProfileFollowers(effectiveTargetUid)
      .then((ids) => {
        if (!cancelled) setFollowerUserIds(ids);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [followersModalTab, effectiveTargetUid]);

  const isSettingsScreenActive = isOwnProfile && activeSection === 'settings';
  const [suppressSettingsScreenLayer, setSuppressSettingsScreenLayer] = useState(false);

  const selectedSettingsGroupRef = React.useRef<SettingsGroupId | null>(selectedSettingsGroup);
  selectedSettingsGroupRef.current = selectedSettingsGroup;
  const activeSettingsSubRef = React.useRef<SettingsSubSection>(activeSettingsSub);
  activeSettingsSubRef.current = activeSettingsSub;
  const hasExternalSettingsReturnRef = React.useRef<boolean>(hasExternalSettingsReturn);
  hasExternalSettingsReturnRef.current = hasExternalSettingsReturn;

  useEffect(() => {
    if (!isSettingsScreenActive && suppressSettingsScreenLayer) {
      setSuppressSettingsScreenLayer(false);
    }
  }, [isSettingsScreenActive, suppressSettingsScreenLayer]);

  // Hardware Android Back / Browser Back / Swipe Back goes strictly 1 level up with zero loops
  useBackCloseLayer(
    'profile-section',
    !isDesktopWide && activeSection !== null && activeSection !== 'settings',
    () => {
      setActiveSettingsSub(null);
      setActiveSection(null);
    }
  );
  useBackCloseLayer(
    'settings-screen',
    isSettingsScreenActive && !hasExternalSettingsReturn && !suppressSettingsScreenLayer,
    () => {
      setActiveSettingsSub(null);
      setSelectedSettingsGroup(null);
      setActiveSection(isDesktopWide ? 'posts' : null);
    }
  );
  useBackCloseLayer(
    'settings-group',
    isSettingsScreenActive && selectedSettingsGroup !== null,
    () => {
      setActiveSettingsSub(null);
      setSelectedSettingsGroup(null);
    }
  );
  useBackCloseLayer(
    'settings-sub',
    activeSettingsSub !== null,
    () => {
      setActiveSettingsSub(null);
    }
  );

  useEffect(() => {
    if (initialSettingsSection) {
      onClearInitialSettingsSection?.();
    }
  }, [initialSettingsSection, onClearInitialSettingsSection]);

  useEffect(() => {
    const teardownTimers: number[] = [];

    const clearTeardownTimers = () => {
      while (teardownTimers.length > 0) {
        const id = teardownTimers.pop();
        if (typeof id === 'number') window.clearTimeout(id);
      }
    };

    const openSettingsHub = () => {
      clearTeardownTimers();
      setSuppressSettingsScreenLayer(false);
      try {
        localStorage.removeItem('wavelink_settings_initial_section');
      } catch {
        // ignore
      }
      setActiveSettingsSub(null);
      setSelectedSettingsGroup(null);
      setActiveSection('settings');
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    };

    const openNotificationsSection = () => {
      clearTeardownTimers();
      setSuppressSettingsScreenLayer(false);
      try {
        localStorage.removeItem('wavelink_settings_initial_section');
      } catch {
        // ignore
      }
      setActiveSection('settings');
      setSelectedSettingsGroup('notifications');
      setActiveSettingsSub('notifications');
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    };

    const openProfileHome = () => {
      clearTeardownTimers();
      try {
        localStorage.removeItem('wavelink_settings_initial_section');
      } catch {
        // ignore
      }
      if (hasExternalSettingsReturnRef.current) {
        setSuppressSettingsScreenLayer(true);
      }
      const resetProfileHome = () => {
        setSuppressSettingsScreenLayer(false);
        setActiveSection(isDesktopWide ? 'posts' : null);
      };
      const hadSub = activeSettingsSubRef.current !== null;
      const hadGroup = selectedSettingsGroupRef.current !== null;
      if (hadSub && hadGroup) {
        setActiveSettingsSub(null);
        teardownTimers.push(
          window.setTimeout(() => {
            setSelectedSettingsGroup(null);
            teardownTimers.push(window.setTimeout(resetProfileHome, 50));
          }, 50)
        );
      } else if (hadSub) {
        setActiveSettingsSub(null);
        teardownTimers.push(window.setTimeout(resetProfileHome, 50));
      } else if (hadGroup) {
        setSelectedSettingsGroup(null);
        teardownTimers.push(window.setTimeout(resetProfileHome, 50));
      } else {
        resetProfileHome();
      }
    };

    try {
      const requested = localStorage.getItem('wavelink_settings_initial_section');
      if (requested === 'hub') {
        openSettingsHub();
      } else if (requested === 'notifications') {
        openNotificationsSection();
      }
    } catch {
      // ignore
    }

    window.addEventListener('wavelink:open-settings-hub', openSettingsHub);
    window.addEventListener('wavelink:open-notification-settings', openNotificationsSection);
    window.addEventListener('wavelink:open-profile-home', openProfileHome);
    return () => {
      clearTeardownTimers();
      window.removeEventListener('wavelink:open-settings-hub', openSettingsHub);
      window.removeEventListener('wavelink:open-notification-settings', openNotificationsSection);
      window.removeEventListener('wavelink:open-profile-home', openProfileHome);
    };
  }, [isDesktopWide]);
  const [selectedLegalDoc, setSelectedLegalDoc] = useState<LegalDocType | null>(null);
  const [isDailyRewardModalOpen, setIsDailyRewardModalOpen] = useState(false);

  // Profile form state (synced safely from userProfile unless edited locally)
  const [displayName, setDisplayName] = useState(userProfile?.displayName || currentUser?.displayName || '');
  const [username, setUsername] = useState(
    userProfile?.username || (currentUser?.email ? `@${currentUser.email.split('@')[0]}` : '@waver')
  );
  const [bio, setBio] = useState(userProfile?.bio || '');
  const getFsPhoto = (prof: any): string => extractBestFirestorePhoto(prof);
  const [photoURL, setPhotoURL] = useState(getFsPhoto(userProfile) || currentUser?.photoURL || '');
  const dirtyProfileFieldsRef = useRef<{
    displayName: boolean;
    username: boolean;
    bio: boolean;
    photoURL: boolean;
  }>({ displayName: false, username: false, bio: false, photoURL: false });

  useEffect(() => {
    if (!userProfile) return;
    if (!dirtyProfileFieldsRef.current.displayName) {
      setDisplayName(userProfile.displayName || currentUser?.displayName || '');
    }
    if (!dirtyProfileFieldsRef.current.username && userProfile.username) {
      setUsername(userProfile.username);
    }
    if (!dirtyProfileFieldsRef.current.bio) {
      setBio(userProfile.bio || '');
    }
    if (!dirtyProfileFieldsRef.current.photoURL) {
      setPhotoURL(getFsPhoto(userProfile) || currentUser?.photoURL || '');
    }
  }, [
    userProfile?.id,
    userProfile?.displayName,
    userProfile?.username,
    userProfile?.bio,
    userProfile?.customPhotoURL,
    userProfile?.photoURL,
    (userProfile as any)?.avatar,
    (userProfile as any)?.avatarUrl,
    (userProfile as any)?.profilePicture,
    (userProfile as any)?.picture,
    (userProfile as any)?.googlePhotoURL,
    (userProfile as any)?.authPhotoURL,
    currentUser?.displayName,
    currentUser?.photoURL
  ]);

  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [profileSaveError, setProfileSaveError] = useState<string | null>(null);
  const [profileNeedsReauth, setProfileNeedsReauth] = useState(false);
  const [reauthPassword, setReauthPassword] = useState('');
  const [reauthError, setReauthError] = useState<string | null>(null);
  const [isReauthenticating, setIsReauthenticating] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [avatarUploadProgress, setAvatarUploadProgress] = useState(0);
  const [avatarUploadError, setAvatarUploadError] = useState<{
    message: string;
    code?: string;
  } | null>(null);
  const [avatarSaveSuccess, setAvatarSaveSuccess] = useState<string | null>(null);
  const avatarStatusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [lastFailedAvatarFile, setLastFailedAvatarFile] = useState<File | null>(null);
  const [inviteToast, setInviteToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // Privacy Settings state
  const [privacySettings, setPrivacySettings] = useState<UserPrivacySettings>(() => {
    if (userProfile?.privacySettings) {
      return { ...DEFAULT_PRIVACY_SETTINGS, ...userProfile.privacySettings };
    }
    try {
      const saved = localStorage.getItem(`wavelink_privacy_${currentUser?.uid || 'guest'}`);
      if (saved) return { ...DEFAULT_PRIVACY_SETTINGS, ...JSON.parse(saved) };
    } catch {
      // ignore
    }
    return DEFAULT_PRIVACY_SETTINGS;
  });
  const [isSavingPrivacy, setIsSavingPrivacy] = useState(false);
  const [privacySavedBanner, setPrivacySavedBanner] = useState(false);

  // Terms of Agreement state
  const [termsAgreement, setTermsAgreement] = useState<UserTermsAgreement>(() => {
    if (userProfile?.termsAgreement) {
      return { ...DEFAULT_TERMS_AGREEMENT, ...userProfile.termsAgreement };
    }
    try {
      const saved = localStorage.getItem(`wavelink_terms_${currentUser?.uid || 'guest'}`);
      if (saved) return { ...DEFAULT_TERMS_AGREEMENT, ...JSON.parse(saved) };
    } catch {
      // ignore
    }
    return DEFAULT_TERMS_AGREEMENT;
  });
  const [isSavingTerms, setIsSavingTerms] = useState(false);
  const [termsSavedBanner, setTermsSavedBanner] = useState<string | null>(null);

  // Change Password & Verification state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordStatus, setPasswordStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isSendingResetEmail, setIsSendingResetEmail] = useState(false);
  const [isSendingVerifyEmail, setIsSendingVerifyEmail] = useState(false);
  const [verifyLinkSent, setVerifyLinkSent] = useState(false);
  const [verifyCooldownSeconds, setVerifyCooldownSeconds] = useState(0);
  const [verifyErrorCode, setVerifyErrorCode] = useState<string | null>(null);
  const [reloadedEmailVerified, setReloadedEmailVerified] = useState(false);

  useEffect(() => {
    if (verifyCooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setVerifyCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [verifyCooldownSeconds]);

  useEffect(() => {
    const checkReloadVerified = async () => {
      if (!currentUser || currentUser.emailVerified || reloadedEmailVerified) return;
      try {
        await currentUser.reload();
        if (currentUser.emailVerified) {
          await currentUser.getIdToken(true).catch(() => {});
          setReloadedEmailVerified(true);
          setVerifyLinkSent(false);
          setPasswordStatus({
            type: 'success',
            message: 'Email verified'
          });
        }
      } catch {
        // ignore transient reload error
      }
    };
    const onFocus = () => {
      checkReloadVerified().catch(() => {});
    };
    const onVisChange = () => {
      if (document.visibilityState === 'visible') {
        checkReloadVerified().catch(() => {});
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [currentUser, reloadedEmailVerified]);

  // Delete My Account state
  const [showDeleteAccountConfirm, setShowDeleteAccountConfirm] = useState(false);
  const [deleteAccountPassword, setDeleteAccountPassword] = useState('');
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(null);

  // Log Out confirmation state
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  // Upgrade Ideas & Feedback from AI & Community
  const [upgradesList, setUpgradesList] = useState<UpgradeFeedbackItem[]>([]);
  const [newUpgradeTitle, setNewUpgradeTitle] = useState('');
  const [newUpgradeCategory, setNewUpgradeCategory] = useState<UpgradeCategory>('features');
  const [newUpgradeDetails, setNewUpgradeDetails] = useState('');
  const [isSubmittingUpgrade, setIsSubmittingUpgrade] = useState(false);
  const [upgradeSubmittedNotice, setUpgradeSubmittedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (activeSettingsSub !== 'upgrades') return;
    const q = query(collection(db, 'upgrade_feedback'), orderBy('createdAt', 'desc'), limit(50));
    const unsub = onSnapshot(q, (snap) => {
      const items: UpgradeFeedbackItem[] = [];
      snap.forEach((d) => items.push({ id: d.id, ...d.data() } as UpgradeFeedbackItem));
      setUpgradesList(items);
    }, () => {});
    return () => unsub();
  }, [activeSettingsSub]);

  useEffect(() => {
    if (userProfile?.privacySettings) {
      setPrivacySettings((prev) => ({ ...prev, ...userProfile.privacySettings }));
    }
    if (userProfile?.termsAgreement) {
      setTermsAgreement((prev) => ({ ...prev, ...userProfile.termsAgreement }));
    }
  }, [userProfile?.privacySettings, userProfile?.termsAgreement]);

  const isProUser = isProEffective;

  // Daily Login Reward & Habitual Engagement metrics
  const totalWavePoints = userProfile?.wavePoints ?? DAILY_REWARD_SCHEDULE[0];

  // Simple "change profile picture" flow:
  // 1. Upload picked photo to Cloudinary and get the https URL.
  // 2. Save to customPhotoURL + every other photo field in Firestore (named DB), read back to confirm, update Auth & caches.
  // 3. Show "Picture saved" or the real error text under the picture for 4 seconds.
  const showAvatarStatusFor4Seconds = (kind: 'ok' | 'err', message: string, code?: string) => {
    if (avatarStatusTimerRef.current) {
      clearTimeout(avatarStatusTimerRef.current);
      avatarStatusTimerRef.current = null;
    }
    if (kind === 'ok') {
      setAvatarUploadError(null);
      setAvatarSaveSuccess(message);
    } else {
      setAvatarSaveSuccess(null);
      setAvatarUploadError({ message, code });
    }
    avatarStatusTimerRef.current = setTimeout(() => {
      setAvatarSaveSuccess(null);
      setAvatarUploadError(null);
      avatarStatusTimerRef.current = null;
    }, 4000);
  };

  const uploadAvatarFileToFirebase = async (file: File) => {
    if (avatarStatusTimerRef.current) {
      clearTimeout(avatarStatusTimerRef.current);
      avatarStatusTimerRef.current = null;
    }
    setAvatarUploadError(null);
    setAvatarSaveSuccess(null);
    setAvatarUploadProgress(0);

    const validation = validateProfileImageFile(file);
    if (!validation.valid) {
      const msg =
        validation.error || 'Only image files (JPG, PNG, WebP, or GIF) are allowed.';
      showAvatarStatusFor4Seconds('err', msg, validation.errorCode || 'cloudinary/invalid-file-type');
      setLastFailedAvatarFile(null);
      return;
    }

    if (!currentUser?.uid) {
      showAvatarStatusFor4Seconds('err', 'Please sign in before uploading a profile photo.', 'cloudinary/unauthenticated');
      return;
    }

    setIsUploadingAvatar(true);
    try {
      const compressedBlob = await compressProfileImageToBlob(file, {
        maxWidth: 400,
        maxHeight: 400,
        targetMaxBytes: 120 * 1024,
        mimeType: 'image/jpeg'
      });
      const uploaded = await uploadProfileImageToCloudinary({
        uid: currentUser.uid,
        folder: 'avatars',
        blob: compressedBlob,
        contentType: 'image/jpeg',
        onProgress: (pct) => setAvatarUploadProgress(pct)
      });

      const newPhotoUrl = String(uploaded.downloadUrl || '').trim();
      if (!newPhotoUrl.startsWith('https://')) {
        throw new Error(`Upload did not return a valid https:// URL (got "${newPhotoUrl.slice(0, 60)}")`);
      }

      // Writes customPhotoURL + all other photo fields in Firestore, reads back from server to confirm,
      // updates Firebase Auth photoURL, local state, and all caches.
      await updateUserProfile({ photoURL: newPhotoUrl });

      setPhotoURL(newPhotoUrl);
      dirtyProfileFieldsRef.current.photoURL = false;
      setLastFailedAvatarFile(null);
      showAvatarStatusFor4Seconds('ok', 'Picture saved');
    } catch (err: any) {
      if (err instanceof ProfileStorageUploadError) {
        console.error('[WaveLink Avatar Upload Failed]', {
          code: err.code,
          message: err.message,
          rawError: err
        });
        showAvatarStatusFor4Seconds('err', err.friendlyMessage, err.code);
      } else {
        const realMessage = err instanceof Error ? err.message : String(err || 'Could not save profile picture.');
        showAvatarStatusFor4Seconds('err', realMessage);
      }
      setLastFailedAvatarFile(file);
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleAvatarFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await uploadAvatarFileToFirebase(file);
  };

  const saveProfileChanges = async () => {
    setIsSaving(true);
    setSaveSuccess(false);
    setProfileSaveError(null);
    setProfileNeedsReauth(false);
    setReauthError(null);

    try {
      const trimmedDisplayName = displayName.trim();
      const trimmedUsername = username.trim();
      const trimmedBio = bio.trim();

      // Layer 1 + Layer 2 moderation check on profile display name, username, and bio
      for (const [fieldText, fieldCtx] of [
        [trimmedDisplayName, 'username'] as const,
        [trimmedUsername, 'username'] as const,
        [trimmedBio, 'bio'] as const,
      ]) {
        if (!fieldText) continue;
        const verdict = await validateAndModerateText(fieldText, fieldCtx);
        if (verdict.blocked) {
          setProfileSaveError(verdict.friendlyMessage);
          setIsSaving(false);
          return;
        }
      }

      const safeAvatar = dirtyProfileFieldsRef.current.photoURL
        ? sanitizeShortHttpsUrl(photoURL.trim(), 1000)
        : null;

      await updateUserProfile({
        displayName: trimmedDisplayName,
        username: trimmedUsername,
        bio: trimmedBio,
        ...(safeAvatar ? { photoURL: safeAvatar } : {})
      });
      dirtyProfileFieldsRef.current = {
        displayName: false,
        username: false,
        bio: false,
        photoURL: false
      };
      setReauthPassword('');
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err: any) {
      console.error('Failed to update profile:', err);
      const rawErrMsg = err instanceof Error ? err.message : String(err || '');
      let readableErr = rawErrMsg;
      if (rawErrMsg.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(rawErrMsg) as { error?: unknown; path?: unknown };
          if (typeof parsed?.error === 'string' && parsed.error.trim()) {
            readableErr = parsed.path
              ? `${parsed.error.trim()} (${String(parsed.path)})`
              : parsed.error.trim();
          }
        } catch {
          // keep rawErrMsg
        }
      }
      if (isReauthRequiredError(err)) {
        setProfileNeedsReauth(true);
        setProfileSaveError(
          readableErr.replace(/^REAUTH_REQUIRED:\s*/i, '').trim() ||
            'Your sign-in session needs a quick confirmation before saving profile changes.'
        );
      } else {
        setProfileSaveError(
          readableErr.trim() ||
            sanitizeUserFacingError(
              err,
              'We could not save your profile changes. Please try again.'
            )
        );
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmReauthAndSave = async () => {
    setIsReauthenticating(true);
    setReauthError(null);
    try {
      await reauthenticateSession(reauthPassword || undefined);
      setProfileNeedsReauth(false);
      setReauthPassword('');
      await saveProfileChanges();
    } catch (err: any) {
      setReauthError(
        sanitizeUserFacingError(
          err,
          'Could not verify your account right now. Please try again.'
        )
      );
    } finally {
      setIsReauthenticating(false);
    }
  };

  const hasPasswordProviderForProfile = Boolean(
    currentUser?.providerData?.some((p) => p.providerId === 'password')
  );
  const hasGoogleProviderForProfile = Boolean(
    currentUser?.providerData?.some((p) => p.providerId === 'google.com')
  );

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveProfileChanges();
  };

  const handleSavePrivacySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingPrivacy(true);
    setPrivacySavedBanner(false);

    const updated: UserPrivacySettings = {
      ...privacySettings,
      updatedAt: new Date().toISOString()
    };

    try {
      if (currentUser?.uid) {
        localStorage.setItem(`wavelink_privacy_${currentUser.uid}`, JSON.stringify(updated));
      }
      await updateUserProfile({ privacySettings: updated });
      setPrivacySavedBanner(true);
      setTimeout(() => setPrivacySavedBanner(false), 3500);
    } catch (err) {
      console.error('Error saving privacy settings:', err);
    } finally {
      setIsSavingPrivacy(false);
    }
  };

  const handleSaveTermsAgreement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!termsAgreement.accepted || !termsAgreement.communityCodeAccepted) {
      setTermsSavedBanner('Please check both agreement boxes to confirm your acceptance.');
      return;
    }

    setIsSavingTerms(true);
    setTermsSavedBanner(null);

    const updated: UserTermsAgreement = {
      ...termsAgreement,
      acceptedAt: new Date().toISOString()
    };

    try {
      if (currentUser?.uid) {
        localStorage.setItem(`wavelink_terms_${currentUser.uid}`, JSON.stringify(updated));
      }
      await updateUserProfile({ termsAgreement: updated });
      setTermsAgreement(updated);
      setTermsSavedBanner('Your Terms of Agreement preferences have been saved!');
      setTimeout(() => setTermsSavedBanner(null), 4000);
    } catch (err) {
      console.error('Error saving terms agreement:', err);
    } finally {
      setIsSavingTerms(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordStatus(null);

    const hasPasswordProvider = Boolean(
      currentUser?.providerData.some((p) => p.providerId === 'password')
    );
    if (hasPasswordProvider && !currentPassword.trim()) {
      setPasswordStatus({
        type: 'error',
        message: 'Please enter your current password first.'
      });
      return;
    }

    const strength = validateStrongPassword(newPassword);
    if (!strength.valid) {
      setPasswordStatus({
        type: 'error',
        message:
          strength.message ||
          'Please choose a password with eight to twenty-four characters, including a letter and a number.'
      });
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordStatus({
        type: 'error',
        message: 'Your new password and confirm password do not match.'
      });
      return;
    }

    setIsChangingPassword(true);
    try {
      await changeUserPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordStatus({
        type: 'success',
        message: 'Your password has been changed!'
      });
    } catch (err: any) {
      setPasswordStatus({
        type: 'error',
        message:
          sanitizeUserFacingError(
            err,
            'We could not update your password right now. Please check your current password and try again.'
          )
      });
    } finally {
      setIsChangingPassword(false);
    }
  };

  const handleSendResetLink = async () => {
    setPasswordStatus(null);
    setIsSendingResetEmail(true);
    try {
      await sendPasswordReset();
      setPasswordStatus({
        type: 'success',
        message: `Password reset email sent to ${currentUser?.email || 'your email'}. Please check your inbox and spam folder.`
      });
    } catch (err: any) {
      setPasswordStatus({
        type: 'error',
        message: sanitizeUserFacingError(
          err,
          'We could not send the password reset email right now. Please try again.'
        )
      });
    } finally {
      setIsSendingResetEmail(false);
    }
  };

  const handleSendVerifyEmail = async () => {
    setPasswordStatus(null);
    setVerifyErrorCode(null);
    if (!currentUser?.email) {
      setPasswordStatus({
        type: 'error',
        message: 'No email address is linked to this account.'
      });
      return;
    }
    if (verifyCooldownSeconds > 0) {
      setPasswordStatus({
        type: 'error',
        message: 'Please wait a moment before asking for another verification email.'
      });
      return;
    }

    setIsSendingVerifyEmail(true);
    try {
      await sendVerificationEmail();
      setVerifyLinkSent(true);
      setVerifyErrorCode(null);
      setVerifyCooldownSeconds(60);
      setPasswordStatus({
        type: 'success',
        message: 'Verification email sent! Please open the link in your inbox or spam folder.'
      });
    } catch (err: any) {
      const formatted = formatEmailVerificationError(err);
      const code = formatted.code || extractSafeFirebaseAuthCode(err);
      setVerifyErrorCode(code);
      setPasswordStatus({
        type: 'error',
        message: formatted.message || 'We could not send your verification email right now. Please try again.'
      });
    } finally {
      setIsSendingVerifyEmail(false);
    }
  };

  const handleSubmitUserUpgrade = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUpgradeTitle.trim()) return;
    setIsSubmittingUpgrade(true);
    try {
      await recordUpgradeFeedback({
        source: 'user_manual',
        title: newUpgradeTitle.trim(),
        summary: newUpgradeDetails.trim() || newUpgradeTitle.trim(),
        userQuote: newUpgradeDetails.trim() || newUpgradeTitle.trim(),
        category: newUpgradeCategory,
        impact: 'high',
        userId: currentUser?.uid,
        userName: userProfile?.displayName || currentUser?.displayName || 'Kelyx Member',
        userEmail: currentUser?.email || undefined
      });
      setNewUpgradeTitle('');
      setNewUpgradeDetails('');
      setUpgradeSubmittedNotice('🎉 Thank you! Your upgrade suggestion has been sent directly to Platform Founder Keylan Mbilinyi.');
      setTimeout(() => setUpgradeSubmittedNotice(null), 5000);
    } catch {
      setUpgradeSubmittedNotice('Failed to submit suggestion. Please try again.');
    } finally {
      setIsSubmittingUpgrade(false);
    }
  };

  const handleConfirmDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteAccountError(null);
    setIsDeletingAccount(true);
    try {
      await deleteMyAccount(deleteAccountPassword || undefined);
    } catch (err: any) {
      setDeleteAccountError(
        err.message || 'Could not delete account right now. Please enter your current password and try again.'
      );
      setIsDeletingAccount(false);
    }
  };

  const handleLogOut = async () => {
    setIsLoggingOut(true);
    try {
      await signOut();
    } finally {
      setIsLoggingOut(false);
    }
  };

  const activeAgreementDoc =
    AGREEMENT_SECTIONS.find((s) => s.id === termsAgreement.selectedSection) || AGREEMENT_SECTIONS[0];

  // Derived profile display values (supports both Own Profile and Viewed Other User Profile)
  const displayedName = isOwnProfile
    ? userProfile?.displayName || displayName || currentUser?.displayName || 'Waver'
    : activeProfile?.displayName || 'Kelyx Member';
  const rawHandle = isOwnProfile
    ? userProfile?.username || username || '@waver'
    : activeProfile?.username || '@waver';
  const displayedUsername = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
  const displayedBio = isOwnProfile
    ? userProfile?.bio || bio || 'Connecting on Kelyx 🌊'
    : activeProfile?.bio || 'Connecting on Kelyx 🌊';
  const displayedAvatar = isOwnProfile
    ? getAvatar({
        ...(userProfile || {}),
        id: currentUser?.uid || userProfile?.id,
        displayName: displayedName,
        photoURL: isRealUserPhotoUrl(photoURL) ? photoURL : userProfile?.photoURL || currentUser?.photoURL
      })
    : getAvatar({
        ...(activeProfile || {}),
        id: effectiveTargetUid || activeProfile?.id,
        displayName: displayedName
      });

  const isDisplayedUserPro = isOwnProfile
    ? isProUser
    : Boolean(
        activeProfile?.isPro ||
          activeProfile?.hasBlueStar ||
          activeProfile?.isVerifiedByAdmin ||
          activeProfile?.role === 'admin' ||
          activeProfile?.role === 'super_admin' ||
          activeProfile?.role === 'sub_admin' ||
          activeProfile?.isSubAdmin
      );

  const isDisplayedUserVerified = isOwnProfile
    ? Boolean(isVerified || isProUser)
    : Boolean(
        activeProfile?.hasBlueStar ||
          activeProfile?.isVerifiedByAdmin ||
          activeProfile?.proBadge === 'verified' ||
          activeProfile?.role === 'admin' ||
          activeProfile?.role === 'super_admin'
      );

  const hasActiveStoryRing = Boolean(
    getProfileCacheEntry(effectiveTargetUid)?.sparks?.length ||
      activeProfile?.storyHighlights?.length
  );
  const displayedWavePoints = isOwnProfile
    ? totalWavePoints
    : activeProfile?.wavePoints ?? activeProfile?.points ?? 0;
  const displayedFollowingIds = isOwnProfile
    ? userProfile?.followingIds || []
    : activeProfile?.followingIds || [];
  const myFollowingIds = userProfile?.followingIds || [];
  const isFollowingViewedUser = Boolean(
    !isOwnProfile && effectiveTargetUid && myFollowingIds.includes(effectiveTargetUid)
  );
  const myCloseFriendIds = userProfile?.closeFriendIds || [];
  const isViewedUserCloseFriend = Boolean(
    !isOwnProfile && effectiveTargetUid && myCloseFriendIds.includes(effectiveTargetUid)
  );
  const handleToggleCloseFriend = async (targetUid: string) => {
    if (!currentUser || !targetUid || targetUid === currentUser.uid) return;
    const currentCloseFriends = userProfile?.closeFriendIds || [];
    const exists = currentCloseFriends.includes(targetUid);
    const nextCloseFriends = exists
      ? currentCloseFriends.filter((id) => id !== targetUid)
      : [...currentCloseFriends, targetUid];
    try {
      await updateUserProfile({ closeFriendIds: nextCloseFriends });
      setInviteToast({
        message: !exists
          ? language === 'sw'
            ? 'Ameongezwa kwenye Marafiki wa Karibu!'
            : 'Added to Close Friends!'
          : language === 'sw'
          ? 'Ameondolewa kwenye Marafiki wa Karibu.'
          : 'Removed from Close Friends.',
        type: 'success'
      });
      setTimeout(() => setInviteToast(null), 2600);
    } catch {
      // ignore offline
    }
  };
  const isViewedUserBlocked = Boolean(
    !isOwnProfile &&
      effectiveTargetUid &&
      (userProfile?.blockedUserIds || []).includes(effectiveTargetUid)
  );

  // Private account check when viewing another user's profile
  const isViewedAccountPrivateAndLocked = Boolean(
    !isOwnProfile &&
      !isAdmin &&
      activeProfile?.privacySettings?.profileVisibility === 'private' &&
      !isFollowingViewedUser
  );

  // Follow / Unfollow handler
  const handleToggleFollowUser = async (targetUid: string, targetDisplayName?: string) => {
    if (!currentUser || !targetUid || targetUid === currentUser.uid) return;
    const currentList = userProfile?.followingIds || [];
    const alreadyFollowing = currentList.includes(targetUid);
    const nextFollowing = alreadyFollowing
      ? currentList.filter((id) => id !== targetUid)
      : [...currentList, targetUid];

    try {
      await updateUserProfile({ followingIds: nextFollowing });
      const followDocId = `${currentUser.uid}_${targetUid}`;
      const legacyFollowDocId = `follow_${currentUser.uid}_${targetUid}`;
      if (alreadyFollowing) {
        await Promise.all([
          deleteDoc(doc(db, 'follows', followDocId)).catch(() => {}),
          deleteDoc(doc(db, 'follows', legacyFollowDocId)).catch(() => {})
        ]);
        if (targetUid === effectiveTargetUid) {
          setFollowerUserIds((prev) => prev.filter((id) => id !== currentUser.uid));
        }
      } else {
        await setDoc(
          doc(db, 'follows', followDocId),
          {
            id: followDocId,
            followerId: currentUser.uid,
            followerName: userProfile?.displayName || currentUser.displayName || 'Waver',
            followingId: targetUid,
            targetUserId: targetUid,
            targetUserName: targetDisplayName || displayedName,
            createdAt: new Date().toISOString()
          },
          { merge: true }
        ).catch(() => {});
        if (targetUid === effectiveTargetUid) {
          setFollowerUserIds((prev) => Array.from(new Set([...prev, currentUser.uid])));
        }
      }
    } catch {
      // ignore offline
    }
  };

  // Share Profile handler
  const handleShareProfile = async () => {
    const profileUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}/?user=${encodeURIComponent(displayedUsername)}`
        : 'https://wavelink.app';
    try {
      const res = await sharePost({
        title: `${displayedName} (${displayedUsername}) on Kelyx`,
        text: `${displayedName} (${displayedUsername}) — ${displayedBio}`,
        url: profileUrl
      });
      if (res?.method === 'clipboard') {
        setInviteToast({
          message:
            language === 'sw'
              ? 'Kiungo cha wasifu kimenakiliwa!'
              : 'Profile link copied to clipboard!',
          type: 'success'
        });
        setTimeout(() => setInviteToast(null), 3000);
      }
    } catch {
      // ignore
    }
  };

  // Count a profile view when another signed-in member opens this full profile page
  useEffect(() => {
    if (isOwnProfile || !activeProfile?.id || !currentUser?.uid) return;
    const myBlocked = Array.isArray(userProfile?.blockedUserIds) ? userProfile.blockedUserIds : [];
    const theirBlocked = Array.isArray(activeProfile.blockedUserIds)
      ? activeProfile.blockedUserIds
      : [];
    if (myBlocked.includes(activeProfile.id) || theirBlocked.includes(currentUser.uid)) return;
    recordQualifiedProfileView(activeProfile.id, currentUser.uid);
  }, [isOwnProfile, activeProfile?.id, activeProfile?.blockedUserIds, currentUser?.uid, userProfile?.blockedUserIds]);

  const pinnedPostIds = getEffectivePinnedPostIds(activeProfile);
  const pinnedPostId = pinnedPostIds[0] || '';

  // Pin / Unpin Post handler (up to 3 pinned posts)
  const handleTogglePinPost = async (postId: string) => {
    if (!isOwnProfile || !currentUser?.uid) return;
    const currentIds = getEffectivePinnedPostIds(userProfile);
    const alreadyPinned = currentIds.includes(postId);
    const res = alreadyPinned
      ? await unpinPostForOwner(currentUser.uid, postId, currentIds)
      : await pinPostForOwner(currentUser.uid, postId, currentIds);
    if (!res.ok) {
      setInviteToast({
        message:
          res.message ||
          (language === 'sw'
            ? 'Unaweza kubandika hadi machapisho 3. Ondoa moja kwanza.'
            : 'You can pin up to 3 posts. Unpin one first.'),
        type: 'error'
      });
      setTimeout(() => setInviteToast(null), 3000);
      return;
    }
    await updateUserProfile({ pinnedPostIds: res.pinnedPostIds });
    setInviteToast({
      message: alreadyPinned
        ? language === 'sw'
          ? 'Chapisho limeondolewa juu.'
          : 'Post unpinned.'
        : language === 'sw'
        ? 'Chapisho limebandikwa juu ya wasifu wako!'
        : 'Post pinned to your profile!',
      type: 'success'
    });
    setTimeout(() => setInviteToast(null), 2600);
  };

  // Reorder pinned posts (drag-and-drop or accessible Move Left/Right)
  const handleReorderPinnedPosts = async (orderedIds: string[]) => {
    if (!isOwnProfile || !currentUser?.uid) return;
    const nextIds = await reorderPinnedPostsForOwner(currentUser.uid, orderedIds);
    await updateUserProfile({ pinnedPostIds: nextIds });
  };

  // Save custom cover handler
  const handleSaveCustomCover = async (coverData: {
    coverType: UserProfile['coverType'];
    coverPresetId?: UserProfile['coverPresetId'];
    coverImageUrl?: string;
  }) => {
    await updateUserProfile({
      coverType: coverData.coverType,
      ...(coverData.coverPresetId !== undefined ? { coverPresetId: coverData.coverPresetId } : {}),
      ...(coverData.coverImageUrl !== undefined ? { coverImageUrl: coverData.coverImageUrl } : {})
    });
    setInviteToast({
      message:
        language === 'sw' ? 'Jalada la wasifu limehifadhiwa!' : 'Profile cover updated!',
      type: 'success'
    });
    setTimeout(() => setInviteToast(null), 2600);
  };

  // Progression, Levels, Badges & Challenges derived strictly from single /users/{uid} doc + cached loaded posts (0 extra Firestore reads)
  const postsCountForHeader =
    userPosts.length ||
    getProfileCacheEntry(effectiveTargetUid)?.posts?.length ||
    Number((activeProfile as any)?.postsCount || 0);
  const followersCountForHeader =
    followerUserIds.length ||
    getProfileCacheEntry(effectiveTargetUid)?.followers?.length ||
    Number((activeProfile as any)?.followersCount || 0) ||
    (Array.isArray((activeProfile as any)?.followerIds)
      ? (activeProfile as any).followerIds.length
      : 0);

  const totalLoadedPostLikes = userPosts.reduce((sum, p) => sum + (p.likesCount || 0), 0);
  const progression = resolveProfileProgression(
    activeProfile,
    postsCountForHeader,
    totalLoadedPostLikes,
    followersCountForHeader
  );
  const progressionVisibility = canVisitorViewProgression({
    targetProfile: activeProfile,
    viewerUid: currentUser?.uid,
    viewerFollowingIds: myFollowingIds
  });
  const canShowProgression = progressionVisibility.allowed;

  const checkedInToday = Boolean(
    isOwnProfile && userProfile?.lastDailyRewardDate === getLocalDateKey()
  );

  // Owner chooses up to 3 highlighted badges next to their name
  const handleToggleHighlightedBadge = async (badgeId: string) => {
    if (!isOwnProfile || !currentUser) return;
    const currentList = (userProfile?.highlightedBadges || []).filter((id) =>
      progression.earnedBadgeIds.has(id)
    );
    const exists = currentList.includes(badgeId);
    let nextList: string[];
    if (exists) {
      nextList = currentList.filter((id) => id !== badgeId);
    } else {
      if (currentList.length >= 3) return;
      nextList = [...currentList, badgeId];
    }
    await updateUserProfile({ highlightedBadges: nextList });
    setInviteToast({
      message: exists
        ? language === 'sw'
          ? 'Beji imeondolewa kwenye jina lako.'
          : 'Badge unpinned from your name.'
        : language === 'sw'
        ? 'Beji imewekwa karibu na jina lako!'
        : 'Badge highlighted next to your name!',
      type: 'success'
    });
    setTimeout(() => setInviteToast(null), 2400);
  };

  const handleToggleFollowAction = async () => {
    if (!effectiveTargetUid || isOwnProfile || followActionBusy) return;
    setFollowActionBusy(true);
    try {
      await handleToggleFollowUser(effectiveTargetUid, displayedName);
    } finally {
      setFollowActionBusy(false);
    }
  };

  const handleOpenMessageUser = () => {
    if (!effectiveTargetUid) return;
    if (onStartChatWithUser) {
      onStartChatWithUser(effectiveTargetUid);
    } else {
      window.dispatchEvent(
        new CustomEvent('wavelink:start-chat', { detail: { userId: effectiveTargetUid } })
      );
    }
  };

  const handleSelectMenuSection = (sec: ProfileSectionId) => {
    setActiveSettingsSub(null);
    setSelectedSettingsGroup(null);
    setActiveSection(sec);
    if (typeof window !== 'undefined' && !isDesktopWide) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  const handleOpenSettingsSub = (sub: Exclude<SettingsSubSection, null>) => {
    const parentGroup = SETTINGS_SUB_TO_GROUP[sub] || null;
    if (parentGroup) {
      setSelectedSettingsGroup(parentGroup);
    }
    setActiveSection('settings');
    setActiveSettingsSub(sub);
    if (typeof window !== 'undefined' && !isDesktopWide) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  const handleSelectSettingsGroup = (group: SettingsGroupId | null) => {
    setActiveSettingsSub(null);
    setSelectedSettingsGroup(group);
    if (typeof window !== 'undefined' && !isDesktopWide) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  const handleExitSettingsToPrevious = () => {
    setActiveSettingsSub(null);
    setSelectedSettingsGroup(null);
    if (hasExternalSettingsReturn && onExitExternalSettings) {
      onExitExternalSettings();
      return;
    }
    setActiveSection(isDesktopWide ? 'posts' : null);
  };

  const handleSettingsBackOneLevel = () => {
    if (activeSettingsSub !== null) {
      setActiveSettingsSub(null);
      return;
    }
    if (selectedSettingsGroup !== null) {
      setSelectedSettingsGroup(null);
      return;
    }
    handleExitSettingsToPrevious();
  };

  const handleHeaderBackStep = () => {
    if (activeSettingsSub !== null) {
      setActiveSettingsSub(null);
      return;
    }
    if (!isDesktopWide && activeSection !== null) {
      setActiveSection(null);
    }
  };

  const getCurrentPaneTitle = (): string => {
    const isSw = language === 'sw';
    if (activeSettingsSub) {
      const subTitles: Record<Exclude<SettingsSubSection, null>, string> = {
        edit_profile: isSw ? 'Hariri Wasifu' : 'Edit Profile',
        name_style: isSw ? 'Mtindo wa Jina' : 'Name style',
        appearance: isSw ? 'Muonekano na Mandhari' : 'Appearance and themes',
        stats: isSw ? 'Takwimu za Mbunifu' : 'Creator Stats',
        notifications: isSw ? 'Arifa' : 'Notifications',
        privacy: isSw ? 'Faragha na Usalama' : 'Privacy and safety',
        security: isSw ? 'Usalama na Neno la Siri' : 'Security & Password',
        terms: isSw ? 'Masharti na Makubaliano' : 'Terms & Agreements',
        support: 'Support Desk',
        upgrades: 'Community Upgrade Ideas',
        admin_updates: 'Admin Updates Manager',
        admin_challenges: 'Challenges & Custom Badges',
        moderation_queue: 'Moderation Queue',
        developer: 'Developer Diagnostics'
      };
      return subTitles[activeSettingsSub];
    }
    switch (activeSection) {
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
      case 'settings':
        return isSw ? 'Mipangilio' : 'Settings';
      case 'admin_tools':
        return isSw ? 'Zana za Admin' : 'Admin tools';
      case 'about':
        return isSw ? 'Kuhusu' : 'About';
      default:
        return displayedName;
    }
  };

  const viewerPosts = useMemo(
    () => (activeSection === 'saved' ? savedPostsList : userPosts),
    [activeSection, savedPostsList, userPosts]
  );

  const renderVisitorMoreItems = () => {
    if (isOwnProfile) return null;
    return (
      <>
        <button
          type="button"
          onClick={async () => {
            if (effectiveTargetUid) {
              await handleToggleCloseFriend(effectiveTargetUid);
            }
          }}
          className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-emerald-500/10 text-[var(--text-primary)] text-xs font-extrabold flex items-center gap-2 text-left cursor-pointer"
        >
          <Heart
            size={14}
            className={
              isViewedUserCloseFriend
                ? 'text-emerald-500 fill-emerald-500'
                : 'text-emerald-600'
            }
          />
          <span>
            {isViewedUserCloseFriend
              ? language === 'sw'
                ? 'Ondoa Rafiki wa Karibu'
                : 'Close Friend ✓'
              : language === 'sw'
              ? 'Ongeza Rafiki wa Karibu'
              : 'Add to Close Friends'}
          </span>
        </button>

        <button
          type="button"
          onClick={async () => {
            if (currentUser?.uid && effectiveTargetUid) {
              const nextMuted = !isViewedUserMuted;
              await toggleMuteUser(currentUser.uid, effectiveTargetUid, nextMuted);
              triggerModToast(
                nextMuted
                  ? `${displayedName} muted. Their posts won't appear in your feeds.`
                  : `${displayedName} unmuted.`
              );
            }
          }}
          className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-stone-500/10 text-[var(--text-primary)] text-xs font-extrabold flex items-center gap-2 text-left cursor-pointer"
        >
          <VolumeX size={14} className="text-amber-500" />
          <span>
            {isViewedUserMuted
              ? language === 'sw'
                ? 'Ondoa Kunyamazisha (Unmute)'
                : 'Unmute User'
              : language === 'sw'
              ? 'Nyamazisha Akaunti (Mute)'
              : 'Mute User'}
          </span>
        </button>

        <button
          type="button"
          onClick={async () => {
            if (effectiveTargetUid) {
              await toggleBlockUser(effectiveTargetUid);
            }
          }}
          className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-rose-500/10 text-rose-600 text-xs font-extrabold flex items-center gap-2 text-left cursor-pointer"
        >
          <Ban size={14} />
          <span>
            {isViewedUserBlocked
              ? language === 'sw'
                ? 'Ondoa Kizuizi (Unblock)'
                : 'Unblock User'
              : language === 'sw'
              ? 'Zuia Akaunti (Block)'
              : 'Block User'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (effectiveTargetUid) {
              setReportTarget({
                targetType: 'user',
                targetId: effectiveTargetUid,
                targetAuthorId: effectiveTargetUid,
                targetAuthorName: displayedName,
                targetSummary: `${displayedName} (${displayedUsername})`
              });
            }
          }}
          className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-amber-500/10 text-amber-600 text-xs font-extrabold flex items-center gap-2 text-left cursor-pointer"
        >
          <Flag size={14} />
          <span>{language === 'sw' ? 'Ripoti Akaunti' : 'Report Account'}</span>
        </button>
      </>
    );
  };

  const renderSettingsSubContent = () => (
    <>
      {activeSettingsSub === 'name_style' && (
        <LazyProfileNameStylePanel
          profile={userProfile}
          currentUid={currentUser?.uid}
          isProUser={isProUser}
          language={language === 'sw' ? 'sw' : 'en'}
          onUpdateProfile={updateUserProfile}
          onOpenPro={() => {}}
        />
      )}

      {/* =====================================================================
          SECTION: PHASE 5 PRIVATE CREATOR STATS (7 & 30 DAYS)
      ===================================================================== */}
      {activeSettingsSub === 'stats' && (
        <LazyCreatorAnalyticsView
          embeddedInProfile
          onOpenUpgradeModal={() => {}}
        />
      )}

      {/* =====================================================================
          SECTION: PUSH NOTIFICATIONS & ALERT SETTINGS
      ===================================================================== */}
      {activeSettingsSub === 'notifications' && <LazyNotificationSettingsPanel />}

      {/* =====================================================================
          SECTION: ADMIN UPDATES (Strictly Admin & Sub-admins Only)
      ===================================================================== */}
      {activeSettingsSub === 'admin_updates' && isAdmin && <LazyAdminUpdatesManager />}

      {/* =====================================================================
          SECTION: ADMIN CHALLENGES & CUSTOM BADGES (Strictly Admin & Sub-admins Only)
      ===================================================================== */}
      {activeSettingsSub === 'admin_challenges' && isAdmin && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-4 sm:p-6 shadow-xs space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-500 border border-amber-500/25 flex items-center justify-center shrink-0">
              <Trophy size={20} />
            </div>
            <div>
              <h2 className="font-extrabold text-[var(--text-primary)] text-base sm:text-lg">
                Admin • Weekly Challenges &amp; Custom Badges
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Create weekly challenges, review participants 20 at a time, choose winners, and design custom badges.
              </p>
            </div>
          </div>
          <LazyAdminChallengesManager
            isAdmin={isAdmin}
            onViewProfile={(uid) => {
              setInternalViewedUserId(uid);
              onSelectUserProfile?.(uid);
              setActiveSettingsSub(null);
            }}
          />
        </div>
      )}

      {/* =====================================================================
          SECTION: LAYER 4 MODERATION QUEUE (Strictly Admin & Sub-admins Only)
      ===================================================================== */}
      {activeSettingsSub === 'moderation_queue' && isAdmin && (
        <LazyModerationQueuePanel isAdmin={isAdmin} onToast={triggerModToast} />
      )}

      {/* =====================================================================
          SECTION: DEVELOPER DIAGNOSTICS (Strictly Admin Only)
      ===================================================================== */}
      {activeSettingsSub === 'developer' && isAdmin && <LazyDeveloperDiagnosticsPanel />}

      {/* =====================================================================
          SECTION: AI UPGRADES & FEEDBACK INBOX
      ===================================================================== */}
      {activeSettingsSub === 'upgrades' && (
        <div className="space-y-6">
          {/* Header Card */}
          <div className="bg-gradient-to-r from-amber-500 via-orange-600 to-rose-600 rounded-3xl p-6 sm:p-7 text-white shadow-xl shadow-amber-950/20 border border-amber-300/30">
            <div className="flex items-center gap-2 mb-2">
              <span className="p-1 rounded-lg bg-white/20 text-white text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 px-2.5">
                <Lightbulb size={13} />
                Kelyx Upgrade Feedback
              </span>
              <span className="text-xs text-amber-100 font-medium">
                Autonomous AI Idea Collector
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              Platform Upgrades &amp; Feature Feedback
            </h2>
            <p className="text-xs sm:text-sm text-amber-100/90 mt-1 max-w-2xl">
              Ideas, requests, and platform improvements collected across Lyx Chat, Live Talk voice sessions, and Kelyx Support Bot.
              {isAdmin && " You can also access full roadmap controls in the Admin Panel!"}
            </p>
          </div>

          {/* Submission Notice Banner */}
          {upgradeSubmittedNotice && (
            <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs sm:text-sm flex items-center justify-between gap-3 animate-in fade-in">
              <span>{upgradeSubmittedNotice}</span>
              <button
                type="button"
                onClick={() => setUpgradeSubmittedNotice(null)}
                className="text-emerald-700 dark:text-emerald-300 hover:opacity-80 text-xs px-2 py-1 rounded-lg"
              >
                ✕
              </button>
            </div>
          )}

          {/* User Suggestion Submission Form */}
          <form
            onSubmit={handleSubmitUserUpgrade}
            className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-6 shadow-xs space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
                <Sparkles size={18} />
                <h3 className="font-extrabold text-sm text-[var(--text-primary)]">
                  Have an Idea to Improve Kelyx?
                </h3>
              </div>
              <span className="text-[11px] text-[var(--text-secondary)]">
                Goes directly to Founder's Feedback
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                  Feature or Upgrade Title:
                </label>
                <input
                  type="text"
                  required
                  value={newUpgradeTitle}
                  onChange={(e) => setNewUpgradeTitle(e.target.value)}
                  placeholder="e.g. Dark mode toggle, faster video reel scrubbing, live group audio..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                  Category:
                </label>
                <select
                  value={newUpgradeCategory}
                  onChange={(e) => setNewUpgradeCategory(e.target.value as UpgradeCategory)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-primary)]"
                >
                  <option value="features">New Features</option>
                  <option value="ui_ux">UI &amp; Design</option>
                  <option value="media_sparks">Sparks &amp; Media</option>
                  <option value="video_calls">Video &amp; Voice Calls</option>
                  <option value="performance">Speed &amp; Performance</option>
                  <option value="monetization">Creator Support &amp; Tipping</option>
                  <option value="other">General Idea</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                Details &amp; Suggestions (Optional):
              </label>
              <textarea
                rows={2}
                value={newUpgradeDetails}
                onChange={(e) => setNewUpgradeDetails(e.target.value)}
                placeholder="Share how this upgrade would help you or other creators..."
                className="w-full p-3 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-amber-500 resize-none"
              />
            </div>

            <div className="flex items-center justify-end">
              <button
                type="submit"
                disabled={isSubmittingUpgrade || !newUpgradeTitle.trim()}
                className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs flex items-center gap-2 transition disabled:opacity-50"
              >
                <Lightbulb size={14} />
                <span>{isSubmittingUpgrade ? 'Submitting...' : 'Submit Upgrade Suggestion'}</span>
              </button>
            </div>
          </form>

          {/* Recent Collected Upgrades Feed */}
          <div className="space-y-3">
            <h3 className="font-extrabold text-sm text-[var(--text-primary)] flex items-center gap-2">
              <Lightbulb size={16} className="text-amber-500" />
              <span>Collected Community Upgrade Ideas ({upgradesList.length})</span>
            </h3>

            {upgradesList.map((item) => (
              <div
                key={item.id}
                className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-4 shadow-xs space-y-2 hover:border-amber-400/50 transition"
              >
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
                        item.status === 'new'
                          ? 'bg-blue-500/15 text-blue-600 dark:text-blue-300'
                          : item.status === 'planned'
                          ? 'bg-purple-500/15 text-purple-600 dark:text-purple-300'
                          : item.status === 'implemented'
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      ● {item.status}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                      {item.source === 'live_talk' && '🎙️ Live Voice'}
                      {item.source === 'welink_ai' && '🤖 Lyx'}
                      {item.source === 'support_bot' && '💬 Support Bot'}
                      {item.source === 'user_manual' && '✍️ Direct'}
                    </span>
                    <span className="text-[10px] font-semibold text-[#0D9488] bg-teal-500/10 px-2 py-0.5 rounded-lg">
                      {item.category}
                    </span>
                  </div>
                  <span className="text-[10px] text-[var(--text-secondary)]">
                    {new Date(item.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                  </span>
                </div>

                <h4 className="text-sm font-extrabold text-[var(--text-primary)]">
                  {item.title}
                </h4>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {item.summary}
                </p>

                {item.notes && (
                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-[var(--text-primary)] font-medium">
                    <span className="font-bold text-amber-600 dark:text-amber-400">📌 Founder Note:</span> {item.notes}
                  </div>
                )}
              </div>
            ))}

            {upgradesList.length === 0 && (
              <div className="p-8 text-center bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl">
                <Lightbulb size={24} className="text-amber-500 mx-auto mb-2" />
                <p className="text-xs text-[var(--text-secondary)]">
                  No ideas submitted yet. Talk to Lyx, speak in Live Talk, or submit an idea above!
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          SECTION 1: PRIVACY SETTINGS (Choose the privacy settings)
      ===================================================================== */}
      {activeSettingsSub === 'privacy' && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-6 shadow-xs space-y-6">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-blue-500/15 text-[#2563EB] border border-blue-500/25 flex items-center justify-center shrink-0">
                <Lock size={19} />
              </div>
              <div>
                <h3 className="font-extrabold text-lg text-[var(--text-primary)]">
                  Choose Your Privacy Settings
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Control who can view your profile, see your online activity, message you, call you, or follow you.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveSettingsSub('security')}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/20 text-[#0D9488] border border-emerald-500/30 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ShieldCheck size={14} />
              <span>{language === 'sw' ? 'Fungua Kituo cha Usalama' : 'Open Security Center'}</span>
            </button>
          </div>

          {privacySavedBanner && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 size={16} className="text-[#0D9488] shrink-0" />
              <span>Your privacy settings have been saved to your Kelyx profile!</span>
            </div>
          )}

          <form onSubmit={handleSavePrivacySettings} className="space-y-5">
            {/* 1. Profile Visibility */}
            <div className="space-y-2">
              <label className="text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1.5">
                <Globe size={14} className="text-[#2563EB]" />
                <span>Profile &amp; Posts Visibility</span>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {(
                  [
                    {
                      id: 'public',
                      label: 'Public Community',
                      desc: 'Everyone on Kelyx can view your posts'
                    },
                    {
                      id: 'followers',
                      label: 'Followers Only',
                      desc: 'Only people you follow/approve'
                    },
                    {
                      id: 'private',
                      label: 'Private Mode',
                      desc: 'Hide profile from public directory'
                    }
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      setPrivacySettings((prev) => ({ ...prev, profileVisibility: opt.id }))
                    }
                    className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between gap-1 ${
                      privacySettings.profileVisibility === opt.id
                        ? 'border-[#2563EB] bg-blue-500/12 ring-2 ring-[#2563EB]/20'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] hover:border-[var(--accent-primary)]/40'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold text-[var(--text-primary)]">{opt.label}</span>
                      {privacySettings.profileVisibility === opt.id && (
                        <CheckCircle2 size={15} className="text-[#2563EB]" />
                      )}
                    </div>
                    <span className="text-[11px] text-[var(--text-secondary)]">{opt.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 2. Who Can Message, Call & Follow You */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] space-y-2">
                <label className="text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1.5">
                  <MessageSquare size={14} className="text-[#0D9488]" />
                  <span>Who can message me</span>
                </label>
                <select
                  value={privacySettings.allowDirectMessages}
                  onChange={(e) =>
                    setPrivacySettings((prev) => ({
                      ...prev,
                      allowDirectMessages: e.target.value as UserPrivacySettings['allowDirectMessages']
                    }))
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                >
                  <option value="everyone">Everyone (strangers go to Requests)</option>
                  <option value="followers">Only people I follow / friends</option>
                  <option value="none">No One (Pause New Chats)</option>
                </select>
                <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
                  {privacySettings.allowDirectMessages === 'followers'
                    ? 'Only people you follow or added as contacts can message you.'
                    : 'Messages from strangers go to your Requests tab (never your Inbox).'}
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] space-y-2">
                <label className="text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1.5">
                  <PhoneCall size={14} className="text-[#2563EB]" />
                  <span>Who Can Call You (Voice &amp; Video)</span>
                </label>
                <select
                  value={privacySettings.allowCalls}
                  onChange={(e) =>
                    setPrivacySettings((prev) => ({
                      ...prev,
                      allowCalls: e.target.value as UserPrivacySettings['allowCalls']
                    }))
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                >
                  <option value="everyone">Everyone on Kelyx</option>
                  <option value="followers">Followers Only</option>
                  <option value="none">No One (Calls Off)</option>
                </select>
              </div>

              <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] space-y-2">
                <label className="text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1.5">
                  <UserCheck size={14} className="text-[#0D9488]" />
                  <span>Who Can Follow You</span>
                </label>
                <select
                  value={privacySettings.whoCanFollow || 'everyone'}
                  onChange={(e) =>
                    setPrivacySettings((prev) => ({
                      ...prev,
                      whoCanFollow: e.target.value as 'everyone' | 'followers' | 'none'
                    }))
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                >
                  <option value="everyone">Everyone on Kelyx</option>
                  <option value="followers">Mutual Friends Only</option>
                  <option value="none">No New Followers</option>
                </select>
              </div>
            </div>

            {/* 3. 24-Hour Spark Story Audience */}
            <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-center justify-between gap-4 flex-wrap">
              <div className="space-y-0.5">
                <span className="text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Users size={14} className="text-[#D97706]" />
                  <span>24-Hour Spark Audience</span>
                </span>
                <span className="text-[11px] text-[var(--text-secondary)] block">
                  Choose who can view your multi-post daily Sparks at the top of the feed.
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {(['everyone', 'followers'] as const).map((aud) => (
                  <button
                    key={aud}
                    type="button"
                    onClick={() =>
                      setPrivacySettings((prev) => ({ ...prev, sparkVisibility: aud }))
                    }
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition ${
                      privacySettings.sparkVisibility === aud
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-hairline)]'
                    }`}
                  >
                    {aud === 'everyone' ? 'Everyone' : 'Followers Only'}
                  </button>
                ))}
              </div>
            </div>

            {/* 4. Activity & Presence Toggles */}
            <div className="space-y-2.5">
              {[
                {
                  key: 'showLastSeenAndReadReceipts' as const,
                  title: 'Show last seen and read receipts',
                  desc: "When off, you stop sharing your last seen and read receipts, and you won't see others' either."
                },
                {
                  key: 'showOnlineStatus' as const,
                  title: "Show when I'm online",
                  desc: "Off hides my green dot and last seen, and I won't see others' online status or last seen either."
                },
                {
                  key: 'showLastSeen' as const,
                  title: 'Show last seen timestamp',
                  desc: 'Display when you were last active (e.g. "Last seen today at 3:40 PM") in chat headers and inbox.'
                },
                {
                  key: 'showReadReceipts' as const,
                  title: 'Message Read Receipts',
                  desc: 'Show coloured double ticks when you have read a message.'
                },
                {
                  key: 'allowSearchByEmail' as const,
                  title: 'Allow Members to Find Me by Email',
                  desc: 'Let friends find your profile using your registered email address.'
                },
                {
                  key: 'showAchievementsAndChallenges' as const,
                  title:
                    language === 'sw'
                      ? 'Onyesha mafanikio na maendeleo ya mashindano yangu'
                      : 'Show my achievements and challenge progress',
                  desc:
                    language === 'sw'
                      ? 'Ikizimwa, wageni wataona wasifu wa msingi pekee (hakuna kadi ya ngazi au beji).'
                      : 'Default ON. When turned OFF, visitors see only your basic profile without level, badges, or challenge history.'
                },
                {
                  key: 'showPublicViewCounts' as const,
                  title:
                    language === 'sw'
                      ? 'Onyesha idadi ya mitazamo kwenye video zangu hadharani'
                      : 'Show view counts on my videos publicly',
                  desc: isTeenAccountActive(userProfile)
                    ? language === 'sw'
                      ? 'Akaunti za vijana (chini ya miaka 18) huweka idadi ya mitazamo faraghani kila wakati.'
                      : 'Locked OFF for teen accounts. Teen accounts never show public view counts.'
                    : language === 'sw'
                    ? 'Imezimwa kwa chaguo-msingi. Ikiwashwa, watu wengine wanaweza kuona idadi ya mitazamo kwenye video zako (sio nani aliyetazama).'
                    : 'Default OFF. When enabled, others can see view counts on your videos (counts only, never who viewed).'
                },
                {
                  key: 'isTeenAccount' as const,
                  title:
                    language === 'sw'
                      ? 'Ulinzi wa Faragha kwa Vijana (Chini ya miaka 18)'
                      : 'Teen / Under-18 Privacy Protection',
                  desc:
                    language === 'sw'
                      ? 'Kwa akaunti za chini ya miaka 18, ngazi, beji na mashindano huonekana kwa marafiki pekee na hazionyeshwi kwenye ubao wa umma.'
                      : 'Keeps level, badges, and challenge history visible only to you and mutual/close friends, and excludes your account from public leaderboards.'
                }
              ].map((item) => {
                const isTeenLockedForViews =
                  item.key === 'showPublicViewCounts' && isTeenAccountActive(userProfile);
                const isChecked = isTeenLockedForViews
                  ? false
                  : item.key === 'showAchievementsAndChallenges'
                  ? privacySettings.showAchievementsAndChallenges !== false
                  : item.key === 'showLastSeenAndReadReceipts'
                  ? privacySettings.showLastSeenAndReadReceipts !== false &&
                    privacySettings.showLastSeen !== false &&
                    privacySettings.showReadReceipts !== false
                  : Boolean(privacySettings[item.key]);
                return (
                  <div
                    key={item.key}
                    onClick={() => {
                      if (isTeenLockedForViews) return;
                      setPrivacySettings((prev) => {
                        const prevVal =
                          item.key === 'showAchievementsAndChallenges'
                            ? prev.showAchievementsAndChallenges !== false
                            : item.key === 'showLastSeenAndReadReceipts'
                            ? prev.showLastSeenAndReadReceipts !== false &&
                              prev.showLastSeen !== false &&
                              prev.showReadReceipts !== false
                            : Boolean(prev[item.key]);
                        const nextVal = !prevVal;
                        const nextSettings = {
                          ...prev,
                          [item.key]: nextVal,
                          ...(item.key === 'showLastSeenAndReadReceipts'
                            ? {
                                showLastSeen: nextVal,
                                showOnlineStatus: nextVal,
                                showReadReceipts: nextVal
                              }
                            : {}),
                          ...(item.key === 'showOnlineStatus' && !nextVal
                            ? { showLastSeen: false, showLastSeenAndReadReceipts: false }
                            : {}),
                          ...(item.key === 'isTeenAccount' && nextVal
                            ? { showPublicViewCounts: false }
                            : {}),
                          updatedAt: new Date().toISOString()
                        };
                        updateUserProfile({ privacySettings: nextSettings }).catch(() => {});
                        return nextSettings;
                      });
                    }}
                    className={`p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-center justify-between gap-4 transition ${
                      isTeenLockedForViews
                        ? 'opacity-70 cursor-not-allowed'
                        : 'cursor-pointer hover:border-[var(--accent-primary)]/40'
                    }`}
                  >
                    <div>
                      <span className="text-xs sm:text-sm font-bold text-[var(--text-primary)] block">
                        {item.title}
                      </span>
                      <span className="text-[11px] text-[var(--text-secondary)] block mt-0.5">{item.desc}</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      disabled={isTeenLockedForViews}
                      aria-checked={isChecked}
                      className={`w-12 h-7 rounded-full transition-colors p-1 shrink-0 ${
                        isChecked ? 'bg-[#0D9488]' : 'bg-slate-400/50'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                          isChecked ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                );
              })}

              {/* Online Status Audience Selector (Everyone / Close Friends Only / Nobody) */}
              {privacySettings.showOnlineStatus && (
                <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] space-y-3">
                  <div>
                    <span className="text-xs sm:text-sm font-bold text-[var(--text-primary)] block">
                      Who can see my online status &amp; last seen
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)] block mt-0.5">
                      Choose between everyone, only your Close Friends list, or nobody. Blocked users never see your status.
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'everyone', label: 'Everyone' },
                        { id: 'close_friends', label: 'Close Friends Only' },
                        { id: 'nobody', label: 'Nobody' }
                      ] as const
                    ).map((opt) => {
                      const activeAud =
                        (privacySettings.onlineStatusAudience || 'everyone') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            setPrivacySettings((prev) => ({
                              ...prev,
                              onlineStatusAudience: opt.id
                            }))
                          }
                          className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                            activeAud
                              ? 'bg-[#2563EB] text-white border-[#2563EB]'
                              : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Close Friends picker from cached followed accounts (0 extra Firestore reads) */}
                  {(privacySettings.onlineStatusAudience || 'everyone') === 'close_friends' && (
                    <div className="pt-2 border-t border-[var(--border-hairline)] space-y-2">
                      <span className="text-[11px] font-extrabold text-[var(--text-primary)] block">
                        Close Friends ({myCloseFriendIds.length}) — tap to toggle
                      </span>
                      {myFollowingIds.length === 0 ? (
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          Follow friends first or open their profile menu → Add to Close Friends.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {myFollowingIds.slice(0, 24).map((fUid) => {
                            const cached = getCachedUserProfile(fUid);
                            const isSelected = myCloseFriendIds.includes(fUid);
                            const label =
                              cached?.displayName || cached?.username || `Friend (${fUid.slice(0, 6)})`;
                            return (
                              <button
                                key={fUid}
                                type="button"
                                onClick={() => handleToggleCloseFriend(fUid)}
                                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                                  isSelected
                                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/40'
                                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
                                }`}
                              >
                                {isSelected ? '✓ ' : '+ '}
                                {label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Blocked Users Management */}
            <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Ban size={14} className="text-rose-500" />
                  <span>Blocked Accounts ({(userProfile?.blockedUserIds || []).length})</span>
                </span>
              </div>
              {(userProfile?.blockedUserIds || []).length === 0 ? (
                <p className="text-[11px] text-[var(--text-secondary)]">
                  You have not blocked any accounts. Blocked users never see your online status or last seen.
                </p>
              ) : (
                <div className="space-y-2">
                  {(userProfile?.blockedUserIds || []).map((blockedId) => (
                    <div
                      key={blockedId}
                      className="px-3.5 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] flex items-center justify-between text-xs"
                    >
                      <span className="font-mono text-[var(--text-primary)]">User ID: {blockedId.substring(0, 14)}...</span>
                      <button
                        type="button"
                        onClick={() => toggleBlockUser(blockedId)}
                        className="px-3 py-1 rounded-lg bg-[var(--bg-subtle)] hover:opacity-80 text-[var(--text-primary)] font-bold text-[11px] transition"
                      >
                        Unblock
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={isSavingPrivacy}
                className="w-full sm:w-auto min-h-[48px] px-6 py-3 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-xs transition active:scale-95 disabled:opacity-50"
              >
                <Save size={16} />
                <span>{isSavingPrivacy ? 'Saving Privacy Settings...' : 'Save Privacy Settings'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* =====================================================================
          SECTION 2: SECURITY CENTER, CHANGE PASSWORD, EMAIL VERIFICATION, LOG OUT & DELETE ACCOUNT
      ===================================================================== */}
      {activeSettingsSub === 'security' && (
        <div className="space-y-6">
          <LazySecurityCenterPanel
            onOpenPasswordSection={() =>
              changePasswordSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
            }
            onOpenDeleteAccountSection={() => setShowDeleteAccountConfirm(true)}
          />

          {/* Email Verification Card */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-500/15 text-[#2563EB] border border-blue-500/25 flex items-center justify-center shrink-0">
                  <Mail size={19} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="font-extrabold text-base text-[var(--text-primary)]">Email Verification</h4>
                    {currentUser?.emailVerified || reloadedEmailVerified ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-500/15 text-[#0D9488] border border-emerald-500/30">
                        Email verified ✓
                      </span>
                    ) : (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30">
                        Unverified
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    {currentUser?.emailVerified || reloadedEmailVerified
                      ? `Your email (${currentUser?.email}) is verified.`
                      : `Optional: send a verification email to ${currentUser?.email || 'your email'}.`}
                  </p>
                </div>
              </div>

              {!currentUser?.emailVerified && !reloadedEmailVerified && (
                <button
                  type="button"
                  onClick={handleSendVerifyEmail}
                  disabled={isSendingVerifyEmail || verifyCooldownSeconds > 0}
                  className="min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#0D9488] hover:bg-teal-700 text-white font-extrabold text-xs flex items-center gap-2 transition disabled:opacity-50"
                >
                  <Mail size={14} />
                  <span>
                    {isSendingVerifyEmail
                      ? 'Sending...'
                      : verifyCooldownSeconds > 0
                      ? `Resend (${verifyCooldownSeconds}s)`
                      : verifyLinkSent
                      ? 'Resend'
                      : 'Verify'}
                  </span>
                </button>
              )}
            </div>

            {verifyErrorCode && !currentUser?.emailVerified && !reloadedEmailVerified && (
              <div className="p-3.5 rounded-2xl bg-rose-500/12 border border-rose-500/30 text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3 flex-wrap">
                <div className="space-y-1 flex-1 min-w-0">
                  <p className="text-xs font-bold">
                    {passwordStatus?.type === 'error'
                      ? passwordStatus.message
                      : 'We could not send your verification email right now. Check your internet connection and tap Try again.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSendVerifyEmail}
                  disabled={isSendingVerifyEmail || verifyCooldownSeconds > 0}
                  className="min-h-[2.75rem] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw size={13} />
                  <span>Try again</span>
                </button>
              </div>
            )}

            {verifyLinkSent && !currentUser?.emailVerified && !reloadedEmailVerified && (
              <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] space-y-2">
                <p className="text-xs font-extrabold text-[#0D9488]">
                  Verification link sent. Check your inbox and spam folder.
                </p>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Click the verification link sent to <span className="font-bold text-[var(--text-primary)]">{currentUser?.email}</span>, then return here.
                </p>
              </div>
            )}
          </div>

          <div
            ref={changePasswordSectionRef}
            className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-6 shadow-xs space-y-5"
          >
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-[#0D9488] border border-teal-500/25 flex items-center justify-center shrink-0">
                  <KeyRound size={19} />
                </div>
                <div>
                  <h3 className="font-extrabold text-lg text-[var(--text-primary)]">
                    Change Your Password
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Minimum 8 and maximum 24 characters, requiring at least one letter and one number.
                  </p>
                </div>
              </div>
            </div>

            {passwordStatus && (
              <div
                className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-3 flex-wrap ${
                  passwordStatus.type === 'success'
                    ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/12 border-amber-500/30 text-amber-700 dark:text-amber-300'
                }`}
              >
                <div className="flex items-start gap-2 flex-1 min-w-0">
                  {passwordStatus.type === 'success' ? (
                    <CheckCircle2 size={16} className="text-[#0D9488] shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle size={16} className="text-amber-500 shrink-0 mt-0.5" />
                  )}
                  <span className="block">{passwordStatus.message}</span>
                </div>
                {passwordStatus.type === 'error' && (
                  <button
                    type="button"
                    onClick={() => {
                      setPasswordStatus(null);
                      setVerifyErrorCode(null);
                    }}
                    className="min-h-[2.75rem] px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <RotateCcw size={13} />
                    <span>Try again</span>
                  </button>
                )}
              </div>
            )}

            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-[var(--text-primary)] mb-1">
                  Current Password <span className="text-rose-500 font-bold">(required)</span>
                </label>
                <div className="relative">
                  <input
                    type={showCurrentPassword ? 'text' : 'password'}
                    required={Boolean(currentUser?.providerData.some((p) => p.providerId === 'password'))}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter your current password"
                    autoComplete="current-password"
                    className="w-full min-h-[44px] px-3.5 py-2.5 pr-10 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword((prev) => !prev)}
                    className="min-w-[44px] min-h-[44px] absolute right-0 top-0 flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    aria-label="Toggle current password visibility"
                  >
                    {showCurrentPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1">
                    New Password (8–24 chars, letter &amp; number)
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      maxLength={24}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="8–24 chars with letter & number"
                      autoComplete="new-password"
                      className="w-full min-h-[44px] px-3.5 py-2.5 pr-10 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((prev) => !prev)}
                      className="min-w-[44px] min-h-[44px] absolute right-0 top-0 flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      aria-label="Toggle new password visibility"
                    >
                      {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1">
                    Confirm New Password
                  </label>
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    maxLength={24}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    autoComplete="new-password"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 flex-wrap pt-2">
                <button
                  type="submit"
                  disabled={
                    isChangingPassword ||
                    !newPassword.trim() ||
                    (Boolean(currentUser?.providerData.some((p) => p.providerId === 'password')) &&
                      !currentPassword.trim())
                  }
                  className="min-h-[48px] px-6 py-3 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-xs transition active:scale-95 disabled:opacity-50 cursor-pointer"
                >
                  <KeyRound size={16} />
                  <span>{isChangingPassword ? 'Updating Password...' : 'Update Password'}</span>
                </button>

                {currentUser?.email && (
                  <button
                    type="button"
                    onClick={handleSendResetLink}
                    disabled={isSendingResetEmail}
                    className="min-h-[44px] px-4 py-2.5 rounded-2xl bg-[var(--bg-subtle)] hover:opacity-90 text-[#2563EB] border border-[var(--border-hairline)] text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Mail size={14} />
                    <span>
                      {isSendingResetEmail ? 'Sending Reset Email...' : 'Forgot Password? Send Reset Email'}
                    </span>
                  </button>
                )}
              </div>
            </form>
          </div>

          {/* Dedicated Log Out Card */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-6 shadow-xs flex items-center justify-between gap-4 flex-wrap">
            <div>
              <h4 className="font-extrabold text-base text-[var(--text-primary)]">Sign Out of Kelyx</h4>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                Safely log out of your account ({currentUser?.email || userProfile?.username || 'current session'}) on this device.
              </p>
            </div>
            <button
              type="button"
              onClick={handleLogOut}
              disabled={isLoggingOut}
              className="min-h-[46px] px-5 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs sm:text-sm flex items-center gap-2 shadow-xs transition active:scale-95 disabled:opacity-50"
            >
              <LogOut size={16} />
              <span>{isLoggingOut ? 'Logging Out...' : 'Log Out'}</span>
            </button>
          </div>

          {/* Delete My Account Card */}
          <div className="bg-[var(--bg-surface)] border border-rose-500/30 rounded-3xl p-6 shadow-xs space-y-4">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div>
                <h4 className="font-extrabold text-base text-rose-600 dark:text-rose-400 flex items-center gap-2">
                  <Trash2 size={17} className="text-rose-500" />
                  <span>Delete My Account &amp; Data</span>
                </h4>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5 max-w-xl">
                  Permanently delete your Kelyx profile, published waves, 24-hour Sparks, and account credentials. This action cannot be undone.
                </p>
              </div>
              {!showDeleteAccountConfirm && (
                <button
                  type="button"
                  onClick={() => setShowDeleteAccountConfirm(true)}
                  className="min-h-[2.75rem] px-4 py-2.5 rounded-2xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 border border-rose-500/30 font-extrabold text-xs transition inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 size={14} />
                  <span>Delete account</span>
                </button>
              )}
            </div>

            {showDeleteAccountConfirm && (
              <form
                onSubmit={handleConfirmDeleteAccount}
                className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 space-y-3"
              >
                <p className="text-xs font-bold text-rose-600 dark:text-rose-300">
                  Are you sure you want to permanently erase your Kelyx account and data?
                </p>
                {deleteAccountError && (
                  <div className="p-3 rounded-xl bg-[var(--bg-surface)] border border-rose-500/40 text-rose-600 dark:text-rose-300 text-xs font-semibold flex items-center justify-between gap-2.5 flex-wrap">
                    <span className="flex-1 min-w-0">{deleteAccountError}</span>
                    <button
                      type="button"
                      onClick={() => setDeleteAccountError(null)}
                      className="min-h-[2.75rem] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <RotateCcw size={13} />
                      <span>Try again</span>
                    </button>
                  </div>
                )}
                <input
                  type="password"
                  value={deleteAccountPassword}
                  onChange={(e) => setDeleteAccountPassword(e.target.value)}
                  placeholder="Enter your password to confirm deletion (optional for Google sign-in)"
                  className="w-full min-h-[2.75rem] px-3.5 py-2 rounded-xl bg-[var(--bg-surface)] border border-rose-500/30 text-xs text-[var(--text-primary)]"
                />
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="submit"
                    disabled={isDeletingAccount}
                    className="min-h-[2.75rem] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs transition disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 size={14} />
                    <span>{isDeletingAccount ? 'Deleting...' : 'Delete account'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeleteAccountConfirm(false);
                      setDeleteAccountPassword('');
                      setDeleteAccountError(null);
                    }}
                    className="min-h-[2.75rem] px-4 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)] font-bold text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          SECTION 3: CHOOSE & READ THE TERMS OF AGREEMENT
      ===================================================================== */}
      {activeSettingsSub === 'terms' && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-6 shadow-xs space-y-6">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-[#0D9488] border border-teal-500/25 flex items-center justify-center shrink-0">
                <BookOpen size={19} />
              </div>
              <div>
                <h3 className="font-extrabold text-lg text-[var(--text-primary)]">
                  Choose &amp; Read the Terms of Agreement
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Select any agreement section below to read the full policy and manage your agreement status.
                </p>
              </div>
            </div>

            {termsAgreement.accepted && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 text-[#0D9488] border border-emerald-500/30 text-xs font-extrabold">
                <CheckCircle2 size={13} />
                <span>Agreement Active (v{termsAgreement.acceptedVersion})</span>
              </span>
            )}
          </div>

          {/* Step 1: Choose which Agreement Document to Read */}
          <div className="space-y-2">
            <label className="text-xs font-extrabold text-[var(--text-primary)] block">
              Choose Agreement Section to Read:
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {AGREEMENT_SECTIONS.map((sec) => {
                const isSelected = termsAgreement.selectedSection === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() =>
                      setTermsAgreement((prev) => ({ ...prev, selectedSection: sec.id }))
                    }
                    className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between gap-1 ${
                      isSelected
                        ? 'border-[#0D9488] bg-teal-500/10 ring-2 ring-[#0D9488]/20'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] hover:border-[var(--accent-primary)]/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[var(--text-primary)]">{sec.title}</span>
                      {isSelected && <Check size={14} className="text-[#0D9488] shrink-0" />}
                    </div>
                    <span className="text-[11px] text-[var(--text-secondary)]">{sec.summary}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2: Full Interactive Reader Box */}
          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap border-b border-[var(--border-hairline)] pb-3">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#0D9488] bg-teal-500/15 px-2.5 py-0.5 rounded-full border border-teal-500/30">
                  {activeAgreementDoc.badge}
                </span>
                <h4 className="font-extrabold text-sm sm:text-base text-[var(--text-primary)] mt-1">
                  {activeAgreementDoc.title}
                </h4>
              </div>
              <button
                type="button"
                onClick={() =>
                  setSelectedLegalDoc(
                    termsAgreement.selectedSection === 'data_protection'
                      ? 'privacy'
                      : termsAgreement.selectedSection === 'creator_monetization'
                      ? 'refund'
                      : 'terms'
                  )
                }
                className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] hover:opacity-90 text-[#2563EB] border border-[var(--border-hairline)] text-xs font-bold transition"
              >
                Open in Full Legal Modal
              </button>
            </div>

            <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
              {activeAgreementDoc.clauses.map((clause, idx) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-1"
                >
                  <h5 className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)] flex items-center gap-1.5">
                    <CheckCircle2 size={14} className="text-[#0D9488] shrink-0" />
                    <span>{clause.heading}</span>
                  </h5>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed pl-5">{clause.body}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Step 3: Agreement Checkboxes & Save Button */}
          <form onSubmit={handleSaveTermsAgreement} className="space-y-3 pt-1">
            {termsSavedBanner && (
              <div className="p-3.5 rounded-2xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-2">
                <CheckCircle2 size={16} className="text-[#0D9488] shrink-0" />
                <span>{termsSavedBanner}</span>
              </div>
            )}

            <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] cursor-pointer">
              <input
                type="checkbox"
                checked={termsAgreement.accepted}
                onChange={(e) =>
                  setTermsAgreement((prev) => ({ ...prev, accepted: e.target.checked }))
                }
                className="mt-0.5 w-4 h-4 rounded text-[#0D9488] focus:ring-[#0D9488]"
              />
              <span className="text-xs text-[var(--text-primary)] font-semibold leading-relaxed">
                I have read and agree to the <strong>Kelyx Terms of Service Agreement</strong> and{' '}
                <strong>Data Protection Policy</strong>.
              </span>
            </label>

            <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] cursor-pointer">
              <input
                type="checkbox"
                checked={termsAgreement.communityCodeAccepted}
                onChange={(e) =>
                  setTermsAgreement((prev) => ({
                    ...prev,
                    communityCodeAccepted: e.target.checked
                  }))
                }
                className="mt-0.5 w-4 h-4 rounded text-[#0D9488] focus:ring-[#0D9488]"
              />
              <span className="text-xs text-[var(--text-primary)] font-semibold leading-relaxed">
                I agree to follow the <strong>Kelyx Community Code of Conduct</strong> and keep interactions welcoming and respectful.
              </span>
            </label>

            <div className="flex items-center justify-between gap-3 flex-wrap pt-2">
              <button
                type="submit"
                disabled={isSavingTerms}
                className="min-h-[48px] px-6 py-3 rounded-2xl bg-[#0D9488] hover:bg-teal-700 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-xs transition active:scale-95 disabled:opacity-50"
              >
                <Shield size={16} />
                <span>{isSavingTerms ? 'Saving Agreement...' : 'Confirm & Save Terms Agreement'}</span>
              </button>

              {termsAgreement.acceptedAt && (
                <span className="text-[11px] text-[var(--text-secondary)] font-medium">
                  Last confirmed: {new Date(termsAgreement.acceptedAt).toLocaleDateString()}
                </span>
              )}
            </div>
          </form>
        </div>
      )}

      {activeSettingsSub === 'support' && <LazySupportDeskView />}

      {activeSettingsSub === 'appearance' && (
        <div className="space-y-6">
          {/* App Theme Switcher: Light (Ocean Waves) & Dark (Midnight Wave) */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h3 className="font-extrabold text-[var(--text-primary)] text-base">
                  {language === 'sw' ? 'Mandhari ya App (Mwanga / Giza)' : 'App Theme (Light & Dark Mode)'}
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  {language === 'sw'
                    ? 'Chagua kati ya mandhari angavu au mandhari ya giza kwenye kifaa chako'
                    : 'Switch cleanly between Light Mode and Dark Mode across feed, chats, and modals'}
                </p>
              </div>
              <span className="px-3 py-1 rounded-full bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-hairline)] text-xs font-extrabold">
                {isDarkTheme ? (language === 'sw' ? '🌙 Giza (Dark)' : '🌙 Dark Mode') : (language === 'sw' ? '☀️ Mwanga (Light)' : '☀️ Light Mode')}
              </span>
            </div>

            <div className={`grid grid-cols-1 ${isChristmasAvailable ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3`}>
              {APPEARANCE_THEMES.map((themeItem) => {
                const isSelected = activeTheme === themeItem.id;
                return (
                  <button
                    key={themeItem.id}
                    type="button"
                    onClick={() => {
                      void saveAppearanceTheme(themeItem.id);
                    }}
                    className={`p-4 rounded-2xl border text-left transition flex items-start gap-3 cursor-pointer ${
                      isSelected
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10 ring-2 ring-[var(--accent-primary)]/25'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] hover:border-[var(--accent-primary)]/50'
                    }`}
                  >
                    <div
                      className="w-12 h-12 rounded-xl border border-white/20 shadow-xs flex items-center justify-center text-xl shrink-0"
                      style={{ background: themeItem.previewGradient }}
                    >
                      {themeItem.emoji}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-extrabold text-[var(--text-primary)]">
                          {language === 'sw' ? themeItem.nameSw : themeItem.name}
                        </span>
                        {isSelected && (
                          <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-[var(--accent-primary)] text-white">
                            {language === 'sw' ? 'Inatumika' : 'Active'}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] mt-1 leading-snug">
                        {language === 'sw' ? themeItem.descriptionSw : themeItem.description}
                      </p>
                    </div>
                  </button>
                );
              })}

              {isChristmasAvailable && (
                <button
                  type="button"
                  onClick={() => {
                    void setChristmasTheme(!isChristmasTheme);
                  }}
                  aria-pressed={isChristmasTheme}
                  className={`p-4 rounded-2xl border text-left transition flex items-start gap-3 cursor-pointer ${
                    isChristmasTheme
                      ? 'border-[#B3122A] bg-[#B3122A]/10 ring-2 ring-[#F5C542]/50'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] hover:border-[#B3122A]/50'
                  }`}
                >
                  <div
                    className="w-12 h-12 rounded-xl border border-[#F5C542]/50 shadow-xs flex items-center justify-center text-xl shrink-0"
                    style={{ background: 'linear-gradient(135deg, #B3122A 0%, #14532D 100%)' }}
                  >
                    🎄
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-sm font-extrabold text-[var(--text-primary)]">
                        Christmas (until Dec 31)
                      </span>
                      {isChristmasTheme && (
                        <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-[#F5C542] text-[#1A1412]">
                          {language === 'sw' ? 'Imewashwa' : 'On'}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] mt-1 leading-snug">
                      {language === 'sw'
                        ? 'Rangi za Krismasi juu ya Mwanga au Giza. Itazima yenyewe baada ya Des 31.'
                        : 'Festive red, pine green & gold accents on top of Light or Dark mode.'}
                    </p>
                  </div>
                </button>
              )}
            </div>

            {isChristmasAvailable && isChristmasTheme && (
              <div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--border-hairline)]">
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-[var(--text-primary)]">
                    Falling snow
                  </p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {!canShowSnow || isDataSaverOn
                      ? 'Automatically off (Data Saver, reduced motion, or low-end phone detected).'
                      : 'Gentle CSS-only snow (off by default, pauses when tab is hidden).'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isFallingSnow && canShowSnow && !isDataSaverOn}
                  disabled={!canShowSnow || isDataSaverOn}
                  onClick={() => {
                    void setFallingSnow(!isFallingSnow);
                  }}
                  className={`relative w-12 h-7 rounded-full transition-colors shrink-0 ${
                    !canShowSnow || isDataSaverOn
                      ? 'bg-slate-300 dark:bg-slate-700 opacity-50 cursor-not-allowed'
                      : isFallingSnow
                      ? 'bg-[#B3122A] cursor-pointer'
                      : 'bg-slate-300 dark:bg-slate-600 cursor-pointer'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                      isFallingSnow && canShowSnow && !isDataSaverOn
                        ? 'translate-x-6'
                        : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            )}

            {/* Colors section: 8 accessible solid accent themes (kept separate from temporary Christmas theme) */}
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <h4 className="font-extrabold text-[var(--text-primary)] text-sm">
                    {language === 'sw' ? 'Rangi (Colors)' : 'Colors'}
                  </h4>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {isChristmasTheme
                      ? language === 'sw'
                        ? 'Krismasi imewashwa — rangi hii itatumika Krismasi ikizimwa.'
                        : 'Christmas is active — your color applies once Christmas is turned off.'
                      : language === 'sw'
                      ? 'Chagua rangi ya vitufe, vichupo na ujumbe wako.'
                      : 'Choose the accent color for buttons, active tabs, badges, and chat bubbles.'}
                  </p>
                </div>
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--border-hairline)]">
                  {APP_COLOR_THEMES.find((c) => c.id === colorTheme)?.label || 'Classic'}
                </span>
              </div>

              <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                {APP_COLOR_THEMES.map((item) => {
                  const selected = colorTheme === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        void saveColorTheme(item.id);
                      }}
                      aria-pressed={selected}
                      className={`p-2 rounded-2xl border flex flex-col items-center gap-1.5 cursor-pointer ${
                        selected
                          ? 'border-[var(--accent-primary)] ring-2'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)]'
                      }`}
                      style={
                        selected
                          ? {
                              backgroundColor: isDarkTheme ? item.softDark : item.softLight,
                              borderColor: item.swatch,
                              boxShadow: `0 0 0 2px ${item.swatch}40`
                            }
                          : undefined
                      }
                    >
                      <span
                        className="w-7 h-7 rounded-full flex items-center justify-center border border-black/10"
                        style={{ backgroundColor: item.swatch }}
                      >
                        {selected && <Check size={14} className="text-white" strokeWidth={2.8} />}
                      </span>
                      <span className="text-[11px] font-bold text-[var(--text-primary)] truncate max-w-full">
                        {item.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Compact live preview (solid colors only) */}
              {(() => {
                const chosen = APP_COLOR_THEMES.find((c) => c.id === colorTheme) || APP_COLOR_THEMES[0];
                const previewAccent = isChristmasTheme ? '#B3122A' : chosen.swatch;
                const previewSoft = isChristmasTheme
                  ? isDarkTheme
                    ? '#2D1518'
                    : '#FDF2F4'
                  : isDarkTheme
                  ? chosen.softDark
                  : chosen.softLight;
                return (
                  <div
                    className="rounded-2xl border p-3 flex items-center justify-between gap-2 flex-wrap"
                    style={{
                      backgroundColor: previewSoft,
                      borderColor: `${previewAccent}40`
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="px-3 py-1 rounded-xl text-xs font-extrabold text-white"
                        style={{ backgroundColor: previewAccent }}
                      >
                        Button
                      </span>
                      <span
                        className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[var(--bg-surface)] border"
                        style={{
                          color: isDarkTheme ? 'var(--text-primary)' : previewAccent,
                          borderColor: `${previewAccent}55`
                        }}
                      >
                        Active tab
                      </span>
                    </div>
                    <span
                      className="min-w-[24px] h-6 px-2 rounded-full text-[11px] font-extrabold text-white inline-flex items-center justify-center"
                      style={{ backgroundColor: previewAccent }}
                    >
                      3
                    </span>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Pan-African Languages, Country & Region Picker, Local Money, and Kanga/Kitenge Culture Card */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-6 shadow-xs space-y-5">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-[#0D9488] border border-teal-500/25 flex items-center justify-center shrink-0">
                  <Globe size={19} />
                </div>
                <div>
                  <h3 className="font-extrabold text-[var(--text-primary)] text-base">
                    {language === 'sw'
                      ? 'Lugha za Afrika, Nchi na Utamaduni wa Kanga/Kitenge'
                      : 'African Languages, Country & Kanga/Kitenge Design'}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {language === 'sw'
                      ? 'Badili kati ya Kiswahili na Kiingereza, chagua nchi yako, sarafu ya TZS/KES/UGX na fremu ya Kanga/Kitenge'
                      : 'Switch between Swahili & English, pick your country flag, local currency (TZS/KES/UGX) & Kanga/Kitenge frames'}
                  </p>
                </div>
              </div>
              <span className="px-3 py-1 rounded-full bg-teal-500/15 text-[#0D9488] border border-teal-500/30 text-xs font-extrabold">
                {activeCountryMeta.flag} {language === 'sw' ? activeCountryMeta.greetingSw : activeCountryMeta.greetingEn}
              </span>
            </div>

            {/* 1. Primary UI Translation Switch (Swahili & English) + Pan-African Language Option List */}
            <div className="space-y-2.5">
              <label className="text-xs font-extrabold text-[var(--text-primary)] block">
                {language === 'sw'
                  ? '1. Lugha ya Programu (Kiswahili & Kiingereza + Orodha ya Lugha za Afrika)'
                  : '1. App Language (Swahili & English + Pan-African Language List)'}
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {PAN_AFRICAN_LANGUAGES.map((langItem) => {
                  const isSelected = activePanLang === langItem.code || (langItem.code === language && activePanLang === language);
                  return (
                    <button
                      key={langItem.code}
                      type="button"
                      onClick={() => {
                        setPanAfricanLang(langItem.code);
                        if (langItem.code === 'sw' || langItem.code === 'en') {
                          setLanguage(langItem.code);
                          updateUserProfile({
                            language: langItem.code,
                            panAfricanLanguage: langItem.code
                          }).catch(() => {});
                        } else {
                          updateUserProfile({
                            panAfricanLanguage: langItem.code
                          }).catch(() => {});
                        }
                      }}
                      className={`p-3 rounded-2xl border text-left transition flex flex-col justify-between gap-1 cursor-pointer ${
                        isSelected
                          ? 'bg-[#0D9488] text-white border-[#0D9488] shadow-2xs'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-hairline)] hover:border-teal-400/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-xs font-extrabold">
                          {langItem.flag} {langItem.nativeName}
                        </span>
                        <span
                          className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
                            isSelected
                              ? 'bg-white/20 text-white'
                              : langItem.fullUiSupport
                              ? 'bg-emerald-500/15 text-[#0D9488]'
                              : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                          }`}
                        >
                          {langItem.fullUiSupport
                            ? language === 'sw'
                              ? 'Kamili'
                              : 'Full UI'
                            : language === 'sw'
                            ? 'Salamu Tayari'
                            : 'Regional Ready'}
                        </span>
                      </div>
                      <span
                        className={`text-[11px] font-medium ${
                          isSelected ? 'text-teal-50' : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        “{langItem.greeting}”
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Country & Region Picker with Flags (10 African Countries) */}
            <div className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-xs font-extrabold text-[var(--text-primary)]">
                  {language === 'sw'
                    ? '2. Chagua Nchi na Kanda Yako (Inaonyesha Machapisho ya Nchi Yako Kwanza kwenye Kichupo cha Nyumbani)'
                    : '2. Country & Region Picker (Prioritizes your country in the Local Feed tab)'}
                </label>
                <span className="text-[11px] font-bold text-[#2563EB]">
                  {activeCountryMeta.flag} {activeCountryMeta.regionLabel}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {AFRICAN_COUNTRIES.map((country) => {
                  const selected = country.code === activeCountryCode;
                  return (
                    <button
                      key={country.code}
                      type="button"
                      onClick={() => {
                        setCountryCode(country.code);
                        updateUserProfile({
                          countryCode: country.code,
                          preferredCurrency: country.defaultCurrency
                        }).catch(() => {});
                      }}
                      className={`p-2.5 rounded-2xl border text-left transition flex items-center gap-2 cursor-pointer ${
                        selected
                          ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-2xs'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-hairline)] hover:border-blue-400/60'
                      }`}
                    >
                      <span className="text-base leading-none shrink-0">{country.flag}</span>
                      <div className="min-w-0">
                        <span className="text-xs font-extrabold block truncate">
                          {language === 'sw' ? country.nameSw : country.nameEn}
                        </span>
                        <span
                          className={`text-[10px] block truncate ${
                            selected ? 'text-blue-100' : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          {country.defaultCurrency}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. Local Currency (TZS, KES, UGX) + Mobile Money Mention */}
            <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <span className="text-xs font-extrabold text-[var(--text-primary)] block">
                  {language === 'sw'
                    ? '3. Sarafu ya Kienyeji (Inachaguliwa Moja kwa Moja kulingana na Nchi)'
                    : '3. Local Currency (Auto-chosen by Country: TZS, KES & UGX)'}
                </span>
                <span className="text-[11px] text-[var(--text-secondary)] block">
                  {language === 'sw'
                    ? `Sarafu: ${activeCurrency} • Inapatikana kwa M-Pesa, Mixx by Yas na Airtel Money`
                    : `Currency: ${activeCurrency} • Supports M-Pesa, Mixx by Yas & Airtel Money`}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {(['TZS', 'KES', 'UGX'] as EastAfricanCurrency[]).map((curr) => (
                  <button
                    key={curr}
                    type="button"
                    onClick={() => {
                      setCurrency(curr);
                      updateUserProfile({ preferredCurrency: curr }).catch(() => {});
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                      activeCurrency === curr
                        ? 'bg-[#0D9488] text-white border-[#0D9488]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-hairline)] hover:border-teal-400/60'
                    }`}
                  >
                    {curr}
                  </button>
                ))}
              </div>
            </div>

            {/* 4. Subtle Kanga & Kitenge Profile Frames & Background Accent */}
            <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-extrabold text-[var(--text-primary)]">
                  {language === 'sw'
                    ? '4. Fremu ya Wasifu na Mandhari ya Kanga na Kitenge (Hiari)'
                    : '4. Optional Kanga & Kitenge Profile Frames & Subtle Background'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const next = !isKangaBgEnabled;
                    updateUserProfile({ kangaBackgroundEnabled: next }).catch(() => {});
                  }}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition cursor-pointer ${
                    isKangaBgEnabled
                      ? 'bg-amber-500 text-white border-amber-500'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-hairline)]'
                  }`}
                >
                  {isKangaBgEnabled
                    ? language === 'sw'
                      ? 'Mandhari ya Kanga: IMEWASHWA ✓'
                      : 'Subtle Kanga Card Pattern: ON ✓'
                    : language === 'sw'
                    ? 'Washa Mandhari ya Kanga'
                    : 'Enable Subtle Kanga Pattern'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {KANGA_PATTERN_FRAMES.map((frame) => {
                  const selected = activePatternFrame === frame.id;
                  return (
                    <button
                      key={frame.id}
                      type="button"
                      onClick={() => {
                        updateUserProfile({ patternFrame: frame.id }).catch(() => {});
                      }}
                      className={`p-3 rounded-2xl border text-left transition flex items-center justify-between gap-3 cursor-pointer ${
                        selected
                          ? 'border-[#0D9488] bg-teal-500/10 ring-2 ring-[#0D9488]/20'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] hover:border-teal-400/60'
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="text-xs font-extrabold text-[var(--text-primary)] block">
                          {language === 'sw' ? frame.nameSw : frame.nameEn}
                        </span>
                        <span className="text-[11px] text-[var(--text-secondary)] block">
                          {language === 'sw' ? frame.descSw : frame.descEn}
                        </span>
                      </div>
                      {selected && <CheckCircle2 size={16} className="text-[#0D9488] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 5. Personal Content Interests */}
            <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Sparkles size={15} className="text-[#0D9488]" />
                  <span className="font-extrabold text-[var(--text-primary)] text-xs">
                    {t('interests.editButton')} ({(userProfile?.interests || []).length}{' '}
                    {t('interests.selectedCount')})
                  </span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                  {(userProfile?.interests || []).length === 0 ? (
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {t('interests.pickAtLeastThree')}
                    </span>
                  ) : (
                    (userProfile?.interests || []).map((id) => {
                      const item = INTEREST_CATALOG.find(
                        (c) => c.id === id || c.exploreCategory.toLowerCase() === id.toLowerCase()
                      );
                      if (!item) return null;
                      return (
                        <span
                          key={id}
                          className="px-2 py-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[11px] font-bold text-[var(--text-primary)]"
                        >
                          {item.emoji} {language === 'sw' ? item.labelSw : item.labelEn}
                        </span>
                      );
                    })
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('wavelink:open-interest-picker'))}
                className="py-2 px-4 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-extrabold transition shrink-0 cursor-pointer"
              >
                {t('interests.editButton')}
              </button>
            </div>

            {/* 6. Filter / Hide AI-Generated Content in Feed & Explore */}
            <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Sparkles size={15} className="text-[#2563EB]" />
                  <span className="font-extrabold text-[var(--text-primary)] text-xs">
                    {language === 'sw'
                      ? 'Ficha Maudhui Yaliyoundwa na AI'
                      : 'Hide AI-Generated Content'}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                  {language === 'sw'
                    ? 'Ficha video na picha zilizotambuliwa kuwa zimeundwa na AI kwenye Explore na Mlisho.'
                    : 'Filter out posts flagged as AI-generated on Explore and Home Feed.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(userProfile?.hideAiGenerated)}
                onClick={() => {
                  const next = !userProfile?.hideAiGenerated;
                  try {
                    localStorage.setItem('wavelink_hide_ai_generated', next ? '1' : '0');
                  } catch {}
                  updateUserProfile({ hideAiGenerated: next }).catch(() => {});
                }}
                className={`min-h-[38px] px-4 py-1.5 rounded-xl text-xs font-extrabold transition cursor-pointer shrink-0 ${
                  userProfile?.hideAiGenerated
                    ? 'bg-[#2563EB] text-white'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)]'
                }`}
              >
                {userProfile?.hideAiGenerated
                  ? language === 'sw'
                    ? 'Imewashwa'
                    : 'Hidden'
                  : language === 'sw'
                  ? 'Inaonyeshwa'
                  : 'Showing All'}
              </button>
            </div>

            {/* 7. Show 24-Hour Notes in Chat Inbox */}
            <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <MessageCircle size={15} className="text-[#0D9488]" />
                  <span className="font-extrabold text-[var(--text-primary)] text-xs">
                    {language === 'sw'
                      ? 'Onyesha Vidokezo vya Saa 24 kwenye Ujumbe (Chat Notes)'
                      : 'Show 24-Hour Notes in Chat Inbox'}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                  {language === 'sw'
                    ? 'Onyesha viputo vya ujumbe mfupi wa herufi 60 juu ya picha za marafiki kwenye Ujumbe.'
                    : 'Display short 60-character speech-bubble notes above contact avatars in the Message inbox.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={userProfile?.showChatNotes !== false}
                onClick={() => {
                  const next = userProfile?.showChatNotes === false;
                  updateUserProfile({ showChatNotes: next }).catch(() => {});
                }}
                className={`min-h-[38px] px-4 py-1.5 rounded-xl text-xs font-extrabold transition cursor-pointer shrink-0 ${
                  userProfile?.showChatNotes !== false
                    ? 'bg-[#0D9488] text-white'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)]'
                }`}
              >
                {userProfile?.showChatNotes !== false
                  ? language === 'sw'
                    ? 'Imewashwa'
                    : 'On'
                  : language === 'sw'
                  ? 'Imezimwa'
                  : 'Off'}
              </button>
            </div>

            {/* 8. Sensitive Content Filter (ON by default; locked ON for under-18 accounts) */}
            <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <ShieldAlert size={15} className="text-amber-500" />
                  <span className="font-extrabold text-[var(--text-primary)] text-xs">
                    {language === 'sw'
                      ? 'Kichujio cha Maudhui Nyeti (Sensitive Content Filter)'
                      : 'Sensitive Content Filter'}
                  </span>
                  {isAccountUnder18 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-[10px] font-extrabold">
                      <Lock size={10} />
                      <span>{language === 'sw' ? 'Imefungwa (<18)' : 'Locked ON (<18)'}</span>
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                  {isAccountUnder18
                    ? language === 'sw'
                      ? 'Kwa usalama wa watumiaji walio chini ya miaka 18, maudhui nyeti hufichwa kabisa na kichujio hiki hakiwezi kuzimwa.'
                      : 'For under-18 safety, borderline or sensitive media is completely hidden and this filter is locked ON.'
                    : language === 'sw'
                    ? 'Huweka ukungu kwenye picha au video nyeti hadi uguse ili kuona. Kimewashwa kwa chaguo-msingi.'
                    : 'Blurs borderline photos and video thumbnails with a tap-to-view cover. Enabled by default.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={sensitiveFilterEnabled}
                disabled={isAccountUnder18}
                onClick={() => {
                  if (isAccountUnder18) return;
                  const next = !sensitiveFilterEnabled;
                  updateUserProfile({ sensitiveContentFilter: next }).catch(() => {});
                }}
                className={`min-h-[38px] px-4 py-1.5 rounded-xl text-xs font-extrabold transition shrink-0 ${
                  isAccountUnder18
                    ? 'bg-amber-600/80 text-white cursor-not-allowed opacity-85'
                    : sensitiveFilterEnabled
                    ? 'bg-emerald-600 text-white cursor-pointer'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)] cursor-pointer'
                }`}
              >
                {isAccountUnder18
                  ? language === 'sw'
                    ? 'Imefungwa ON'
                    : 'Locked ON'
                  : sensitiveFilterEnabled
                  ? language === 'sw'
                    ? 'Imewashwa'
                    : 'On'
                  : language === 'sw'
                  ? 'Imezimwa'
                  : 'Off'}
              </button>
            </div>

            {/* 9. Community Guidelines, Terms & Privacy Quick Links */}
            <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <BookOpen size={15} className="text-[var(--accent-primary)]" />
                  <span className="font-extrabold text-[var(--text-primary)] text-xs">
                    {language === 'sw'
                      ? 'Miongozo ya Jamii na Sheria za Kelyx'
                      : 'Community Guidelines & Safety Policies'}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                  {language === 'sw'
                    ? 'Soma sheria za lugha salama, maonyo (strikes), na jinsi ya kukata rufaa.'
                    : 'Read what is allowed on Kelyx, our 4-layer safety rules, strikes, and appeals.'}
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedLegalDoc('guidelines')}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-extrabold cursor-pointer hover:opacity-95 transition"
                >
                  {language === 'sw' ? 'Miongozo ya Jamii' : 'Community Guidelines'}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedLegalDoc('terms')}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-xs font-bold cursor-pointer hover:opacity-90 transition"
                >
                  {language === 'sw' ? 'Masharti' : 'Terms'}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedLegalDoc('privacy')}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-xs font-bold cursor-pointer hover:opacity-90 transition"
                >
                  {language === 'sw' ? 'Faragha' : 'Privacy'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeSettingsSub === 'edit_profile' && (
        <div className="space-y-6">
          {/* Highlighted Badge Selector */}
          {isOwnProfile && (
            <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-5 shadow-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-extrabold text-[var(--text-primary)] text-sm">
                  {language === 'sw' ? 'Beji Pembeni ya Jina Lako' : 'Highlighted Badge (Posts & Comments)'}
                </h3>
                {userProfile?.highlightedBadgeId && (
                  <button
                    type="button"
                    onClick={() => updateUserProfile({ highlightedBadgeId: null })}
                    className="text-xs font-semibold text-[var(--text-secondary)] hover:underline cursor-pointer"
                  >
                    {language === 'sw' ? 'Ondoa' : 'Clear'}
                  </button>
                )}
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                {language === 'sw'
                  ? 'Chagua beji moja unayopenda ionekane pembeni ya jina lako kwenye machapisho na maoni.'
                  : 'Choose one earned badge icon to show next to your name on posts and comments.'}
              </p>
              <EarnedBadgesRow
                profile={userProfile}
                isOwnProfile={true}
                language={language === 'sw' ? 'sw' : 'en'}
                onSelectHighlightedBadge={async (badgeId) => {
                  await updateUserProfile({ highlightedBadgeId: badgeId });
                }}
              />
            </div>
          )}

          {/* Profile Form with ONE main button */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-6 shadow-xs space-y-4">
            <div>
              <h3 className="font-extrabold text-[var(--text-primary)] text-base">
                Edit Profile
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                Update your name, username, bio, and profile photo.
              </p>
            </div>

            {saveSuccess && (
              <div className="p-3.5 rounded-2xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2 font-semibold">
                <CheckCircle2 size={16} className="text-[#0D9488] shrink-0" />
                <span>Profile saved!</span>
              </div>
            )}

            {profileSaveError && (
              <div className="p-3.5 rounded-2xl bg-rose-500/12 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <span className="font-semibold flex-1 min-w-0">{profileSaveError}</span>
                  {!profileNeedsReauth && (
                    <button
                      type="button"
                      onClick={() => saveProfileChanges()}
                      disabled={isSaving}
                      className="min-h-[2.75rem] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <RotateCcw size={13} />
                      <span>Try again</span>
                    </button>
                  )}
                </div>

                {profileNeedsReauth && (
                  <div className="pt-2 border-t border-rose-500/20 space-y-2.5">
                    {hasPasswordProviderForProfile && (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="password"
                          value={reauthPassword}
                          onChange={(e) => setReauthPassword(e.target.value)}
                          placeholder="Enter your current password to confirm"
                          className="flex-1 min-h-[2.75rem] px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                        />
                        <button
                          type="button"
                          onClick={handleConfirmReauthAndSave}
                          disabled={isReauthenticating || !reauthPassword.trim()}
                          className="min-h-[2.75rem] px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
                        >
                          <KeyRound size={13} />
                          <span>{isReauthenticating ? 'Verifying...' : 'Confirm & Save'}</span>
                        </button>
                      </div>
                    )}

                    {(hasGoogleProviderForProfile || !hasPasswordProviderForProfile) && (
                      <button
                        type="button"
                        onClick={handleConfirmReauthAndSave}
                        disabled={isReauthenticating}
                        className="min-h-[2.75rem] px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-extrabold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <KeyRound size={13} />
                        <span>
                          {isReauthenticating
                            ? 'Confirming session...'
                            : hasGoogleProviderForProfile
                            ? 'Confirm with Google & Save'
                            : 'Refresh Session & Save'}
                        </span>
                      </button>
                    )}

                    {reauthError && (
                      <p className="text-[11px] font-bold text-rose-600">{reauthError}</p>
                    )}
                  </div>
                )}
              </div>
            )}

            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="flex items-center gap-4 p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)]">
                <Avatar
                  uid={currentUser?.uid}
                  src={
                    photoURL ||
                    `https://api.dicebear.com/7.x/shapes/svg?seed=${currentUser?.uid || 'user'}`
                  }
                  alt="Avatar"
                  fallbackName={displayName}
                  size={64}
                  showStatus={true}
                  onlyWhenVisible={false}
                  targetProfile={userProfile}
                  className="ring-2 ring-[#2563EB]/20 rounded-full"
                />
                <div className="flex-1 space-y-2">
                  <span className="text-xs font-bold text-[var(--text-primary)] block">
                    Profile Photo
                  </span>
                  <label
                    className={`min-h-[2.75rem] inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[var(--bg-surface)] hover:opacity-90 text-[#2563EB] border border-[var(--border-hairline)] text-xs font-bold transition ${
                      isUploadingAvatar ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                    }`}
                  >
                    <Upload size={14} />
                    <span>
                      {isUploadingAvatar ? `Uploading (${avatarUploadProgress}%)` : 'Upload photo'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={isUploadingAvatar}
                      onChange={handleAvatarFileSelect}
                      className="hidden"
                    />
                  </label>

                  {isUploadingAvatar && (
                    <div className="w-full max-w-xs space-y-1 pt-1">
                      <div className="w-full h-2 rounded-full bg-black/10 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#2563EB] transition-all duration-200"
                          style={{ width: `${Math.max(4, avatarUploadProgress)}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {avatarSaveSuccess && !avatarUploadError && (
                    <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      {avatarSaveSuccess}
                    </p>
                  )}

                  {avatarUploadError && (
                    <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs flex items-center justify-between gap-2.5 flex-wrap">
                      <p className="font-semibold flex-1 min-w-0">{avatarUploadError.message}</p>
                      <button
                        type="button"
                        onClick={() => {
                          if (lastFailedAvatarFile && !isUploadingAvatar) {
                            uploadAvatarFileToFirebase(lastFailedAvatarFile);
                          } else {
                            setAvatarUploadError(null);
                          }
                        }}
                        className="min-h-[2.75rem] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold transition cursor-pointer shrink-0"
                      >
                        <RotateCcw size={12} />
                        <span>Try again</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1">
                    Display Name
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => {
                      dirtyProfileFieldsRef.current.displayName = true;
                      setDisplayName(e.target.value);
                    }}
                    maxLength={80}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1">
                    Username
                  </label>
                  <div className="relative">
                    <AtSign className="absolute left-3.5 top-3 text-[#2563EB]" size={15} />
                    <input
                      type="text"
                      required
                      value={username.startsWith('@') ? username.substring(1) : username}
                      onChange={(e) => {
                        dirtyProfileFieldsRef.current.username = true;
                        setUsername(`@${e.target.value.replace(/[^a-zA-Z0-9_.]/g, '')}`);
                      }}
                      maxLength={35}
                      className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm font-mono text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--text-primary)] mb-1">
                  Bio
                </label>
                <textarea
                  rows={3}
                  value={bio}
                  onChange={(e) => {
                    dirtyProfileFieldsRef.current.bio = true;
                    setBio(e.target.value);
                  }}
                  maxLength={280}
                  placeholder="Share a short greeting with the community..."
                  className="w-full p-3.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#2563EB] resize-none"
                />
              </div>

              {/* ONE MAIN BUTTON */}
              <div className="pt-2 pb-4 sm:pb-2">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="w-full sm:w-auto min-h-[48px] px-6 py-3 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-xs transition active:scale-95 disabled:opacity-50"
                >
                  <Save size={16} />
                  <span>{isSaving ? 'Saving...' : 'Save Profile'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );

  const showRightPane = isDesktopWide || activeSection !== null;
  const currentPaneSectionKey = activeSettingsSub
    ? `${activeSection || 'settings'}-${activeSettingsSub}`
    : activeSection || 'posts';

  const canNavigateBackOneLevel = activeSettingsSub !== null || (!isDesktopWide && activeSection !== null);
  const canOpenAdminTools =
    isAdmin ||
    isStaff ||
    adminCheckFailedReason === 'owner sign-in not used' ||
    adminCheckFailedReason === 'session needs refresh';

  const renderSectionContent = () => {
    if (activeSettingsSub !== null) {
      return renderSettingsSubContent();
    }

    switch (activeSection) {
      case 'posts':
        return (
          <LazyProfilePostsSection
            targetUid={effectiveTargetUid}
            activeProfile={activeProfile}
            currentUserId={currentUser?.uid}
            isOwnProfile={isOwnProfile}
            isPrivateRestricted={isViewedAccountPrivateAndLocked}
            language={language === 'sw' ? 'sw' : 'en'}
            onUpdateProfile={updateUserProfile}
            onSelectPostId={(postId) => setSelectedViewerPostId(postId)}
            onTogglePinPost={handleTogglePinPost}
            onReorderPinnedPosts={handleReorderPinnedPosts}
            onPostsLoaded={(loadedPosts) => setUserPosts(loadedPosts)}
          />
        );

      case 'achievements':
        return (
          <LazyProfileAchievementsSection
            profile={activeProfile}
            progression={progression}
            isOwnProfile={isOwnProfile}
            isSimpleMode={isSimpleMode}
            checkedInToday={checkedInToday}
            totalPosts={postsCountForHeader}
            language={language === 'sw' ? 'sw' : 'en'}
            selectedBadgeId={selectedBadgeSheetId}
            onSelectBadge={setSelectedBadgeSheetId}
            onToggleHighlightBadge={handleToggleHighlightedBadge}
            onSelectHighlightedBadgeId={async (badgeId) => {
              await updateUserProfile({ highlightedBadgeId: badgeId });
            }}
            onOpenCheckIn={() => setIsDailyRewardModalOpen(true)}
            onGoToChallenges={() => {
              setActiveSettingsSub(null);
              setActiveSection('challenges');
            }}
          />
        );

      case 'challenges':
        return (
          <LazyProfileChallengesSection
            progression={progression}
            userPosts={userPosts}
            weeklyWinnerChallengeTitle={activeProfile?.weeklyWinnerChallengeTitle}
            weeklyWinnerHashtag={activeProfile?.weeklyWinnerHashtag}
            isOwnProfile={isOwnProfile}
            language={language === 'sw' ? 'sw' : 'en'}
          />
        );

      case 'insights':
        return currentUser?.uid ? (
          <LazyProfileInsightsSection
            ownerUid={currentUser.uid}
            ownerPosts={userPosts}
            language={language === 'sw' ? 'sw' : 'en'}
            onSelectPost={(postId) => setSelectedViewerPostId(postId)}
            onOpenFullAnalytics={() => {
              handleOpenSettingsSub('stats');
            }}
          />
        ) : null;

      case 'saved':
        return (
          <LazyProfileSavedSection
            uid={effectiveTargetUid}
            savedPostIds={userProfile?.savedPostIds || []}
            language={language === 'sw' ? 'sw' : 'en'}
            onSelectPostId={(postId) => setSelectedViewerPostId(postId)}
            onSavedLoaded={(rows) => setSavedPostsList(rows)}
          />
        );

      case 'admin_tools':
        return (
          <LazyProfileAdminToolsSection
            isAdmin={isAdmin}
            isSupportHelper={Boolean(isSupportHelper)}
            language={language === 'sw' ? 'sw' : 'en'}
            onOpenAdminPanel={onOpenAdminPanel}
            onOpenAdminSub={(sub) => {
              setActiveSection('admin_tools');
              setActiveSettingsSub(sub);
            }}
          />
        );

      case 'about':
        return (
          <LazyProfileAboutSection
            profile={activeProfile}
            displayedName={displayedName}
            displayedUsername={displayedUsername}
            displayedBio={displayedBio}
            countryLabel={getAfricanCountryMeta(activeProfile?.countryCode || activeCountryCode).nameEn}
            countryFlag={getAfricanCountryMeta(activeProfile?.countryCode || activeCountryCode).flag}
            language={language === 'sw' ? 'sw' : 'en'}
            isOwnProfile={isOwnProfile}
            onEditProfile={() => {
              handleOpenSettingsSub('edit_profile');
            }}
            onOpenPrivacy={() => {
              handleOpenSettingsSub('privacy');
            }}
          />
        );

      default:
        return null;
    }
  };

  const settingsGroupsList = useMemo(
    () => getSettingsGroupsMeta(language === 'sw'),
    [language]
  );
  const activeSettingsGroupMeta = useMemo(
    () => settingsGroupsList.find((g) => g.id === selectedSettingsGroup) || null,
    [settingsGroupsList, selectedSettingsGroup]
  );

  const settingsRightTitle = activeSettingsSub
    ? getCurrentPaneTitle()
    : activeSettingsGroupMeta?.title || (language === 'sw' ? 'Mipangilio' : 'Settings');

  const settingsMobileTitle = activeSettingsSub
    ? getCurrentPaneTitle()
    : activeSettingsGroupMeta?.title || (language === 'sw' ? 'Mipangilio' : 'Settings');

  const settingsMobileKey = activeSettingsSub
    ? `sub_${activeSettingsSub}`
    : selectedSettingsGroup
    ? `group_${selectedSettingsGroup}`
    : 'list';

  return (
    <div className="wavelink-profile-shell">
      {profileQuotaError && (
        <ProfileQuotaRetryBanner
          message={profileQuotaError}
          language={language === 'sw' ? 'sw' : 'en'}
          onRetry={() => setProfileReloadTick((t) => t + 1)}
        />
      )}

      {!activeProfile && isLoadingOtherProfile && !isOwnProfile && <ProfileSkeleton />}

      {isSettingsScreenActive ? (
        <div className="wavelink-settings-shell">
          {!isDesktopWide ? (
            <div key={settingsMobileKey} className="wavelink-profile-slide-screen space-y-3">
              <div className="wavelink-profile-sticky-topbar">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={handleSettingsBackOneLevel}
                    aria-label={language === 'sw' ? 'Rudi nyuma' : 'Back'}
                    className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-subtle)] hover:border-[var(--accent-primary)]/40 border border-[var(--border-hairline)] text-[var(--text-primary)] flex items-center justify-center shrink-0 cursor-pointer transition active:scale-95"
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <h2 className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] truncate">
                    {settingsMobileTitle}
                  </h2>
                </div>
              </div>

              <ProfileSectionErrorBoundary
                sectionKey={settingsMobileKey}
                language={language === 'sw' ? 'sw' : 'en'}
                onBack={handleSettingsBackOneLevel}
              >
                <Suspense fallback={<ProfileSectionSkeleton />}>
                  {activeSettingsSub !== null ? (
                    renderSettingsSubContent()
                  ) : (
                    <LazySettingsHubDirectory
                      mode={selectedSettingsGroup ? 'group' : 'list'}
                      selectedGroup={selectedSettingsGroup}
                      onSelectGroup={handleSelectSettingsGroup}
                      language={language}
                      userProfile={userProfile}
                      currentUserUid={currentUser?.uid}
                      currentUserEmail={currentUser?.email}
                      isAdmin={isAdmin}
                      isTeenActive={isTeenAccountActive(userProfile)}
                      isAccountUnder18={isAccountUnder18}
                      isSimpleMode={isSimpleMode}
                      onToggleSimpleMode={toggleSimpleMode}
                      isLiteMode={isBatterySaver}
                      onToggleLiteMode={setBatterySaver}
                      isDataSaverOn={isDataSaverOn}
                      formattedSaved={formattedSaved}
                      onToggleDataSaver={(next) => {
                        setDataSaverOn(next);
                        updateUserProfile({ dataSaverEnabled: next }).catch(() => {});
                      }}
                      isLoggingOut={isLoggingOut}
                      onConfirmLogOut={handleLogOut}
                      onSelectSection={(sec) => {
                        handleOpenSettingsSub(sec as Exclude<SettingsSubSection, null>);
                      }}
                      onUpdateUserProfile={updateUserProfile}
                      onSetLanguage={(lang) => {
                        setLanguage(lang);
                        setPanAfricanLang(lang);
                      }}
                    />
                  )}
                </Suspense>
              </ProfileSectionErrorBoundary>
            </div>
          ) : (
            <div className="wavelink-settings-desktop-split">
              {/* LEFT COLUMN (Desktop >= 1024px): Settings List of Groups */}
              <div className="wavelink-settings-desktop-rail">
                <div className="wavelink-profile-sticky-topbar">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={handleExitSettingsToPrevious}
                      aria-label={language === 'sw' ? 'Rudi nyuma' : 'Back'}
                      className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-subtle)] hover:border-[var(--accent-primary)]/40 border border-[var(--border-hairline)] text-[var(--text-primary)] flex items-center justify-center shrink-0 cursor-pointer transition active:scale-95"
                    >
                      <ArrowLeft size={18} />
                    </button>
                    <h2 className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] truncate">
                      {language === 'sw' ? 'Mipangilio' : 'Settings'}
                    </h2>
                  </div>
                </div>

                <ProfileSectionErrorBoundary
                  sectionKey="settings-desktop-list"
                  language={language === 'sw' ? 'sw' : 'en'}
                >
                  <Suspense fallback={<ProfileSectionSkeleton />}>
                    <LazySettingsHubDirectory
                      mode="list"
                      selectedGroup={selectedSettingsGroup}
                      onSelectGroup={handleSelectSettingsGroup}
                      language={language}
                      userProfile={userProfile}
                      currentUserUid={currentUser?.uid}
                      currentUserEmail={currentUser?.email}
                      isAdmin={isAdmin}
                      isTeenActive={isTeenAccountActive(userProfile)}
                      isAccountUnder18={isAccountUnder18}
                      isSimpleMode={isSimpleMode}
                      onToggleSimpleMode={toggleSimpleMode}
                      isLiteMode={isBatterySaver}
                      onToggleLiteMode={setBatterySaver}
                      isDataSaverOn={isDataSaverOn}
                      formattedSaved={formattedSaved}
                      onToggleDataSaver={(next) => {
                        setDataSaverOn(next);
                        updateUserProfile({ dataSaverEnabled: next }).catch(() => {});
                      }}
                      isLoggingOut={isLoggingOut}
                      onConfirmLogOut={handleLogOut}
                      onSelectSection={(sec) => {
                        handleOpenSettingsSub(sec as Exclude<SettingsSubSection, null>);
                      }}
                      onUpdateUserProfile={updateUserProfile}
                      onSetLanguage={(lang) => {
                        setLanguage(lang);
                        setPanAfricanLang(lang);
                      }}
                    />
                  </Suspense>
                </ProfileSectionErrorBoundary>
              </div>

              {/* RIGHT COLUMN (Desktop >= 1024px): Opened Group OR Opened Setting Sub-Page */}
              <div className="wavelink-settings-desktop-pane">
                {activeSettingsSub !== null || selectedSettingsGroup !== null ? (
                  <>
                    <div className="wavelink-profile-sticky-topbar">
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={handleSettingsBackOneLevel}
                          aria-label={language === 'sw' ? 'Rudi nyuma' : 'Back'}
                          className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-subtle)] hover:border-[var(--accent-primary)]/40 border border-[var(--border-hairline)] text-[var(--text-primary)] flex items-center justify-center shrink-0 cursor-pointer transition active:scale-95"
                        >
                          <ArrowLeft size={18} />
                        </button>
                        <h2 className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] truncate">
                          {settingsRightTitle}
                        </h2>
                      </div>
                    </div>

                    <ProfileSectionErrorBoundary
                      sectionKey={settingsMobileKey}
                      language={language === 'sw' ? 'sw' : 'en'}
                      onBack={handleSettingsBackOneLevel}
                    >
                      <Suspense fallback={<ProfileSectionSkeleton />}>
                        {activeSettingsSub !== null ? (
                          renderSettingsSubContent()
                        ) : (
                          <LazySettingsHubDirectory
                            mode="group"
                            selectedGroup={selectedSettingsGroup}
                            onSelectGroup={handleSelectSettingsGroup}
                            language={language}
                            userProfile={userProfile}
                            currentUserUid={currentUser?.uid}
                            currentUserEmail={currentUser?.email}
                            isAdmin={isAdmin}
                            isTeenActive={isTeenAccountActive(userProfile)}
                            isAccountUnder18={isAccountUnder18}
                            isSimpleMode={isSimpleMode}
                            onToggleSimpleMode={toggleSimpleMode}
                            isLiteMode={isBatterySaver}
                            onToggleLiteMode={setBatterySaver}
                            isDataSaverOn={isDataSaverOn}
                            formattedSaved={formattedSaved}
                            onToggleDataSaver={(next) => {
                              setDataSaverOn(next);
                              updateUserProfile({ dataSaverEnabled: next }).catch(() => {});
                            }}
                            isLoggingOut={isLoggingOut}
                            onConfirmLogOut={handleLogOut}
                            onSelectSection={(sec) => {
                              handleOpenSettingsSub(sec as Exclude<SettingsSubSection, null>);
                            }}
                            onUpdateUserProfile={updateUserProfile}
                            onSetLanguage={(lang) => {
                              setLanguage(lang);
                              setPanAfricanLang(lang);
                            }}
                          />
                        )}
                      </Suspense>
                    </ProfileSectionErrorBoundary>
                  </>
                ) : (
                  <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-8 text-center space-y-2.5">
                    <div className="w-12 h-12 rounded-2xl bg-[var(--bg-subtle)] text-[var(--accent-primary)] mx-auto flex items-center justify-center">
                      <Settings size={22} />
                    </div>
                    <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                      {language === 'sw' ? 'Chagua kundi la mipangilio' : 'Choose a setting group'}
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)] max-w-sm mx-auto">
                      {language === 'sw'
                        ? 'Gusa kundi upande wa kushoto kufungua mipangilio yake.'
                        : 'Select a category from the list on the left to open its settings.'}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="wavelink-profile-desktop-split">
          {/* LEFT COLUMN (Desktop >= 1024px) & SINGLE-SCREEN PROFILE HOME (Mobile when no section open) */}
          <div
            className={`wavelink-profile-desktop-rail ${
              !isDesktopWide && activeSection !== null ? 'hidden' : ''
            }`}
          >
            <ProfileCompactHeader
              profile={activeProfile}
              targetUid={effectiveTargetUid}
              isOwnProfile={isOwnProfile}
              isProUser={isDisplayedUserPro}
              isVerifiedUser={isDisplayedUserVerified}
              isAdmin={isOwnProfile && isAdmin}
              activeTheme={appearanceTheme}
              language={language === 'sw' ? 'sw' : 'en'}
              postsCount={postsCountForHeader}
              followersCount={followersCountForHeader}
              followingCount={displayedFollowingIds.length}
              levelInfo={progression.levelInfo}
              streak={progression.streak}
              canShowProgression={canShowProgression}
              highlightedBadgeIds={progression.displayedHighlightedBadges}
              hasActiveSpark={hasActiveStoryRing}
              isFollowing={isFollowingViewedUser}
              followBusy={followActionBusy}
              onToggleFollow={handleToggleFollowAction}
              onEditProfile={() => {
                handleOpenSettingsSub('edit_profile');
              }}
              onMessage={handleOpenMessageUser}
              onShareProfile={handleShareProfile}
              onOpenCoverPicker={() => setIsCoverModalOpen(true)}
              onOpenAchievements={(badgeId) => {
                setSelectedBadgeSheetId(badgeId || null);
                handleSelectMenuSection('achievements');
              }}
              onOpenPosts={() => handleSelectMenuSection('posts')}
              onOpenFollowers={() => setFollowersModalTab('followers')}
              onOpenFollowing={() => setFollowersModalTab('following')}
              onStartCall={onStartCallWithUser}
              moreMenuItems={renderVisitorMoreItems()}
              backLabel={
                !isOwnProfile
                  ? onBackFromProfile
                    ? language === 'sw'
                      ? 'Rudi kwenye Reels'
                      : 'Back to Reels'
                    : language === 'sw'
                    ? 'Wasifu Wangu'
                    : 'My Profile'
                  : undefined
              }
              onBack={
                !isOwnProfile
                  ? () => {
                      if (onBackFromProfile) {
                        onBackFromProfile();
                        return;
                      }
                      setInternalViewedUserId(null);
                      onSelectUserProfile?.(null);
                    }
                  : undefined
              }
            />

            <ProfileHomeMenu
              isOwnProfile={isOwnProfile}
              isAdmin={Boolean(canOpenAdminTools)}
              canShowProgression={canShowProgression}
              language={language === 'sw' ? 'sw' : 'en'}
              postsCount={
                userPosts.length > 0 || getProfileCacheEntry(effectiveTargetUid)?.postsLoaded
                  ? userPosts.length
                  : (activeProfile as any)?.postsCount ?? null
              }
              badgesCount={progression.earnedBadges.length}
              insightsViewsCount={null}
              savedCount={userProfile?.savedPostIds?.length || 0}
              challengeJoinedCount={progression.challengeStats.joined}
              activeSection={isDesktopWide ? activeSection || 'posts' : activeSection}
              onSelectSection={handleSelectMenuSection}
            />
          </div>

          {/* RIGHT PANE (Desktop) / SLIDE-IN SECTION SCREEN (Mobile) */}
          {showRightPane && (
            <div
              key={currentPaneSectionKey}
              className={`wavelink-profile-desktop-pane ${
                !isDesktopWide ? 'wavelink-profile-slide-screen' : ''
              }`}
            >
              {/* Top Bar with Back Arrow + Section Title */}
              {(canNavigateBackOneLevel || isDesktopWide) && (
                <div className="wavelink-profile-sticky-topbar">
                  <div className="flex items-center gap-2 min-w-0">
                    {canNavigateBackOneLevel && (
                      <button
                        type="button"
                        onClick={handleHeaderBackStep}
                        aria-label={language === 'sw' ? 'Rudi nyuma' : 'Back'}
                        className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-subtle)] hover:border-[var(--accent-primary)]/40 border border-[var(--border-hairline)] text-[var(--text-primary)] flex items-center justify-center shrink-0 cursor-pointer transition active:scale-95"
                      >
                        <ArrowLeft size={18} />
                      </button>
                    )}
                    <h2 className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] truncate">
                      {getCurrentPaneTitle()}
                    </h2>
                  </div>
                </div>
              )}

              <ProfileSectionErrorBoundary
                sectionKey={currentPaneSectionKey}
                language={language === 'sw' ? 'sw' : 'en'}
                onBack={canNavigateBackOneLevel ? handleHeaderBackStep : undefined}
              >
                <Suspense
                  fallback={
                    <ProfileSectionSkeleton
                      grid={
                        activeSettingsSub === null &&
                        (activeSection === 'posts' || activeSection === 'saved')
                      }
                    />
                  }
                >
                  {renderSectionContent()}
                </Suspense>
              </ProfileSectionErrorBoundary>
            </div>
          )}
        </div>
      )}

      {/* Shared Modals & Overlays */}
      <DailyRewardModal
        isOpen={isDailyRewardModalOpen}
        onClose={() => setIsDailyRewardModalOpen(false)}
      />

      <ProfileCoverModal
        isOpen={isCoverModalOpen}
        onClose={() => setIsCoverModalOpen(false)}
        uid={currentUser?.uid}
        isProUser={isProUser}
        currentCoverType={userProfile?.coverType}
        currentPresetId={userProfile?.coverPresetId}
        currentCoverImageUrl={userProfile?.coverImageUrl}
        language={language === 'sw' ? 'sw' : 'en'}
        onSaveCover={handleSaveCustomCover}
        onOpenUpgradePro={() => {}}
      />

      <FollowersListModal
        isOpen={Boolean(followersModalTab)}
        initialTab={followersModalTab || 'followers'}
        onClose={() => setFollowersModalTab(null)}
        followerIds={followerUserIds}
        followingIds={displayedFollowingIds}
        myFollowingIds={myFollowingIds}
        currentUserId={currentUser?.uid}
        language={language === 'sw' ? 'sw' : 'en'}
        onToggleFollow={handleToggleFollowUser}
        onSelectUserProfile={(uid) => {
          setInternalViewedUserId(uid);
          onSelectUserProfile?.(uid);
        }}
        onStartChatWithUser={onStartChatWithUser}
      />

      <ProfilePostViewerModal
        isOpen={Boolean(selectedViewerPostId)}
        posts={viewerPosts}
        initialPostId={selectedViewerPostId}
        onClose={() => setSelectedViewerPostId(null)}
        currentUserId={currentUser?.uid}
        pinnedPostId={pinnedPostId}
        pinnedPostIds={pinnedPostIds}
        savedPostIds={userProfile?.savedPostIds || []}
        isOwnProfile={isOwnProfile}
        language={language === 'sw' ? 'sw' : 'en'}
        onTogglePinPost={handleTogglePinPost}
        onToggleSavePost={toggleSavePost}
        onPostUpdated={(updated) => {
          updateCachedProfilePost(effectiveTargetUid, updated);
          setUserPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
          setSavedPostsList((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        }}
        onPostDeleted={(postId) => {
          setUserPosts((prev) => prev.filter((p) => p.id !== postId));
          setSavedPostsList((prev) => prev.filter((p) => p.id !== postId));
          setSelectedViewerPostId((prev) => (prev === postId ? null : prev));
        }}
      />

      {selectedLegalDoc && (
        <LegalModal
          isOpen={true}
          initialDoc={selectedLegalDoc}
          onClose={() => setSelectedLegalDoc(null)}
        />
      )}

      <ReportContentModal
        isOpen={Boolean(reportTarget)}
        target={reportTarget}
        currentUid={currentUser?.uid}
        isAuthorBlocked={isViewedUserBlocked}
        isAuthorMuted={isViewedUserMuted}
        onClose={() => setReportTarget(null)}
        onReportSubmitted={(res) => triggerModToast(res.message)}
        onMuteChanged={(_, muted) => triggerModToast(muted ? 'User muted.' : 'User unmuted.')}
        onBlockChanged={(_, blocked) => triggerModToast(blocked ? 'User blocked.' : 'User unblocked.')}
      />

      {modToast && (
        <div
          role="status"
          className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[140] px-4 py-2.5 rounded-2xl bg-slate-900/95 text-white text-xs font-bold shadow-xl border border-white/15 max-w-md text-center"
        >
          {modToast}
        </div>
      )}

      <ProfileLevelUpBanner
        isSimpleMode={isSimpleMode}
        language={language === 'sw' ? 'sw' : 'en'}
      />

      {inviteToast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-2xl shadow-xl text-xs font-bold transition-all transform animate-in fade-in slide-in-from-bottom-2 ${
            inviteToast.type === 'error'
              ? 'bg-rose-600 text-white shadow-rose-900/20'
              : 'bg-emerald-800 text-white shadow-emerald-950/30'
          }`}
        >
          {inviteToast.type === 'error' ? (
            <X size={15} className="shrink-0 text-rose-200" />
          ) : (
            <Check size={15} className="shrink-0 text-emerald-300" />
          )}
          <span>{inviteToast.message}</span>
        </div>
      )}

      {/* Footer (kept compact on mobile Profile Home so everything fits on 1 screen) */}
      {(isDesktopWide || activeSection !== null) && (
        <div
          className="pt-4 pb-24 lg:pb-6 text-center text-xs font-bold text-[var(--text-secondary)]"
          style={{ paddingBottom: 'max(6rem, calc(4.5rem + env(safe-area-inset-bottom, 0px)))' }}
        >
          Kelyx • {t('footer.tagline')}
        </div>
      )}
    </div>
  );
};
