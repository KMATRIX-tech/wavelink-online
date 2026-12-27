/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback, Suspense } from 'react';
import {
  lazyWithRetry,
  clearChunkReloadGuardAfterSuccess,
  clearTemporaryAppStatePreservingAuth
} from './utils/lazyWithRetry';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { PresenceProvider } from './context/PresenceContext';
import {
  auth,
  db,
  cleanFirestoreData,
  testConnection,
  fetchUserProfileCached,
  getCachedUserProfile,
  sanitizeShortHttpsUrl
} from './firebase';
import { collection, query, where, orderBy, limit, onSnapshot, updateDoc, setDoc, doc, getDoc, serverTimestamp, increment, writeBatch } from 'firebase/firestore';
import { recordSystemDomain } from './services/verificationService';
import { triggerHaptic } from './utils/haptics';
import { getCloudinaryTinyPlaceholderUrl } from './utils/mediaStorage';
import { checkActionRateLimit } from './utils/safetyFilters';
import { computeDmConversationId, getOtherDmParticipantId } from './utils/chatIds';
import { ActiveTab, CallRecipient, CreatorChallenge, UserProfile } from './types';
import { TopHeader } from './components/TopHeader';
import { Sidebar } from './components/Sidebar';
import { RightSidebar } from './components/RightSidebar';
import { MobileBottomNav } from './components/MobileBottomNav';
import { WarningBanner } from './components/WarningBanner';
import { ClaimUsernameBanner } from './components/ClaimUsernameBanner';
import { BannedView } from './components/BannedView';
import { FeedView } from './components/FeedView';
import { OfflineBanner } from './components/OfflineBanner';
import { PWAUpdateBanner } from './components/PWAUpdateBanner';
import {
  ToastHost,
  FeedSkeletonList,
  ExploreReelsSkeleton,
  ChatInboxSkeletonList,
  ProfileSkeleton,
  ChallengesSkeleton,
  AdminPanelSkeleton
} from './components/ui';
import AdminGuard from './components/AdminGuard';
import type { WelinkMode } from './components/WelinkAssistantDrawer';
import { useAdminUpdates } from './services/adminUpdatesService';
import { SparkUploadQueueBanner } from './components/SparkUploadQueueBanner';
import { VideoUploadProgressChip } from './components/VideoUploadProgressChip';
import { ChristmasSnowOverlay, ChristmasTreeIcon } from './components/ChristmasDecorations';
import { KelyxLogo } from './components/KelyxLogo';
import { InstallPage } from './components/InstallPage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ProfilePhotoViewerProvider } from './components/ProfilePhotoViewer';
import { validateFrontendEnvironment } from './utils/envValidation';
import { setDataSaverPreference } from './services/dataSaverService';
import { triggerOneSignalNotifyNonBlocking } from './services/oneSignalService';
import { SimpleModeProvider, useSimpleMode } from './context/SimpleModeContext';
import {
  ProfileSheetProvider,
  openProfileSheet,
  isProfileSheetActiveOrJustClosed
} from './context/ProfileSheetContext';
import { ProfileSheet } from './components/ProfileSheet';
import {
  saveScrollPosition,
  restoreScrollPosition,
  hasActiveBackLayer
} from './utils/scrollAndBack';

function hasCompletedOnboarding(uid?: string | null, profile?: UserProfile | null): boolean {
  if (!uid) return true;
  if (profile?.interestsCompleted || (Array.isArray(profile?.interests) && profile.interests.length > 0)) {
    return true;
  }
  try {
    if (localStorage.getItem(`wavelink_onboarding_completed_v1_${uid}`) === '1') return true;
    if (localStorage.getItem(`wavelink_interests_done_${uid}`) === '1') return true;
    if (localStorage.getItem(`wavelink_first_tour_seen_${uid}`) === '1') return true;
  } catch {
    // ignore storage restriction
  }
  return false;
}

// Route-level & modal code splitting wrapped in lazyWithRetry for automatic chunk recovery
const AuthPage = lazyWithRetry(
  () => import('./components/AuthPage').then((m) => ({ default: m.AuthPage })),
  'AuthPage'
);
const InterestPickerModal = lazyWithRetry(
  () => import('./components/InterestPickerModal').then((m) => ({ default: m.InterestPickerModal })),
  'InterestPickerModal'
);
const OnboardingFlowModal = lazyWithRetry(
  () => import('./components/OnboardingFlowModal').then((m) => ({ default: m.OnboardingFlowModal })),
  'OnboardingFlowModal'
);
const FirstTimeTourModal = lazyWithRetry(
  () => import('./components/FirstTimeTourModal').then((m) => ({ default: m.FirstTimeTourModal })),
  'FirstTimeTourModal'
);
const HelpModal = lazyWithRetry(
  () => import('./components/HelpModal').then((m) => ({ default: m.HelpModal })),
  'HelpModal'
);
const WinnerCelebrationModal = lazyWithRetry(
  () => import('./components/WinnerCelebrationModal').then((m) => ({ default: m.WinnerCelebrationModal })),
  'WinnerCelebrationModal'
);
const StudioEditorView = lazyWithRetry(
  () => import('./components/StudioEditorView').then((m) => ({ default: m.StudioEditorView })),
  'StudioEditorView'
);
const VideosHubView = lazyWithRetry(
  () => import('./components/VideosHubView').then((m) => ({ default: m.VideosHubView })),
  'VideosHubView'
);
const TrendingChallengesView = lazyWithRetry(
  () => import('./components/TrendingChallengesView').then((m) => ({ default: m.TrendingChallengesView })),
  'TrendingChallengesView'
);
const AnnouncementsView = lazyWithRetry(
  () => import('./components/AnnouncementsView').then((m) => ({ default: m.AnnouncementsView })),
  'AnnouncementsView'
);
const ChatChannelsView = lazyWithRetry(
  () => import('./components/ChatChannelsView').then((m) => ({ default: m.ChatChannelsView })),
  'ChatChannelsView'
);
const UserDirectoryView = lazyWithRetry(
  () => import('./components/UserDirectoryView').then((m) => ({ default: m.UserDirectoryView })),
  'UserDirectoryView'
);
const AdminDashboard = lazyWithRetry(
  () => import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard })),
  'AdminDashboard'
);
const SettingsView = lazyWithRetry(
  () => import('./components/SettingsView').then((m) => ({ default: m.SettingsView })),
  'SettingsView'
);
const CreatorAnalyticsView = lazyWithRetry(
  () => import('./components/CreatorAnalyticsView').then((m) => ({ default: m.CreatorAnalyticsView })),
  'CreatorAnalyticsView'
);
const CallingModal = lazyWithRetry(
  () => import('./components/CallingModal').then((m) => ({ default: m.CallingModal })),
  'CallingModal'
);
const WelinkAssistantDrawer = lazyWithRetry(
  () => import('./components/WelinkAssistantDrawer').then((m) => ({ default: m.WelinkAssistantDrawer })),
  'WelinkAssistantDrawer'
);
import { CelebrationBanner } from './components/CelebrationBanner';
import { fetchCustomBadgesCached } from './services/challengesService';
import { PushNotificationPrompt } from './components/PushNotificationPrompt';
import {
  subscribeToForegroundPushMessages,
  closeCallNotificationInSW
} from './services/fcmService';
import {
  initOneSignal,
  loginOneSignalUser,
  attachOneSignalPermissionResyncListeners,
  resyncOneSignalPermissionAndSubscription,
  markSwPushDisplayed,
  wasSwPushRecentlyDisplayed,
  showForegroundSystemNotification,
  ONESIGNAL_CLICK_EVENT
} from './services/oneSignalService';
import { GlobalServiceStatusBanner, ExternalLinkInterceptorModal } from './components/ExternalLinkModal';

import { Waves, PhoneCall, PhoneOff, Video, AlertTriangle, Sparkles, Volume2, VolumeX, MessageSquare, Send, X, Bell } from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';

interface IncomingCallData {
  callId: string;
  callerId: string;
  callerName: string;
  callerPhotoURL?: string;
  callType: 'video' | 'voice';
  offer?: any;
  createdAt?: string;
}

interface AuthenticatedAppProps {
  currentUser: FirebaseUser;
}

function AuthenticatedApp({ currentUser }: AuthenticatedAppProps) {
  const { userProfile, isAdmin, showGlobalToast, updateUserProfile, signOut } = useAuth();
  const { setLanguage, language, t } = useLanguage();

  const readChatIdFromUrl = (): string => {
    if (typeof window === 'undefined') return '';
    try {
      const params = new URLSearchParams(window.location.search);
      return (params.get('openChat') || params.get('chat') || params.get('channelId') || '').trim();
    } catch {
      return '';
    }
  };

  const normalizeChatConversationId = useCallback(
    (rawId: string): string => {
      const trimmed = String(rawId || '').trim();
      if (!trimmed) return '';
      if (trimmed.startsWith('dm_')) {
        if (!currentUser?.uid) return trimmed;
        const otherUid = getOtherDmParticipantId(trimmed, currentUser.uid);
        if (!otherUid || otherUid === currentUser.uid) return '';
        return computeDmConversationId(currentUser.uid, otherUid);
      }
      return trimmed;
    },
    [currentUser?.uid]
  );

  // Remember user's session tab from where they left off (explicit ?chat= URL always opens chat)
  const [activeTab, setActiveTabState] = useState<ActiveTab>(() => {
    if (readChatIdFromUrl()) {
      return 'chat';
    }
    try {
      const saved = localStorage.getItem('wavelink_last_active_tab') as ActiveTab;
      const validTabs: ActiveTab[] = [
        'feed',
        'trending',
        'studio',
        'videos',
        'announcements',
        'chat',
        'directory',
        'analytics',
        'admin',
        'settings'
      ];
      return saved && validTabs.includes(saved) ? saved : 'feed';
    } catch {
      return 'feed';
    }
  });
  const activeTabRef = useRef<ActiveTab>(activeTab);
  activeTabRef.current = activeTab;

  const [tabRetryTokens, setTabRetryTokens] = useState<Record<string, number>>({});
  const bumpTabRetryToken = useCallback((tabKey: string) => {
    setTabRetryTokens((prev) => ({
      ...prev,
      [tabKey]: (prev[tabKey] || 0) + 1
    }));
  }, []);

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      clearChunkReloadGuardAfterSuccess();
    }, 16_000);
    return () => window.clearTimeout(timerId);
  }, [activeTab]);

  // Single source of truth for the open conversation ID (URL `?chat=<conversationId>`).
  // Auto-restore from localStorage ONLY on initial startup if the app opened directly on the Chat tab with no explicit choice.
  const [activeChatId, setActiveChatId] = useState<string>(() => {
    const urlChat = readChatIdFromUrl();
    if (urlChat) {
      if (urlChat.startsWith('dm_') && currentUser?.uid) {
        const otherUid = getOtherDmParticipantId(urlChat, currentUser.uid);
        return otherUid && otherUid !== currentUser.uid
          ? computeDmConversationId(currentUser.uid, otherUid)
          : '';
      }
      return urlChat;
    }
    try {
      const urlParams =
        typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
      const urlUserId = urlParams?.get('userId')?.trim() || '';
      const urlTab = urlParams?.get('tab')?.trim() || '';
      if (urlTab === 'chat' && urlUserId && currentUser?.uid && urlUserId !== currentUser.uid) {
        return computeDmConversationId(currentUser.uid, urlUserId);
      }
      const savedTab = localStorage.getItem('wavelink_last_active_tab');
      if (savedTab === 'chat') {
        const lastChannel = (localStorage.getItem('wavelink_last_chat_channel') || '').trim();
        if (lastChannel) {
          if (lastChannel.startsWith('dm_') && currentUser?.uid) {
            const otherUid = getOtherDmParticipantId(lastChannel, currentUser.uid);
            // Only restore if this DM actually includes the signed-in user
            if (otherUid && otherUid !== currentUser.uid && lastChannel.includes(currentUser.uid)) {
              return computeDmConversationId(currentUser.uid, otherUid);
            }
            return '';
          }
          return lastChannel;
        }
      }
    } catch {
      // ignore storage errors
    }
    return '';
  });
  const activeChatIdRef = useRef<string>(activeChatId);
  activeChatIdRef.current = activeChatId;

  const syncChatIdToUrl = useCallback((channelId: string, mode: 'replace' | 'push' = 'replace') => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const currentParam = url.searchParams.get('chat') || '';
      if (channelId) {
        url.searchParams.set('chat', channelId);
      } else {
        url.searchParams.delete('chat');
      }
      url.searchParams.delete('channelId');
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      if (currentParam === channelId && !window.location.search.includes('channelId=')) {
        return;
      }
      if (mode === 'push') {
        window.history.pushState({ wavelinkChatId: channelId }, '', nextUrl);
      } else {
        window.history.replaceState(window.history.state, '', nextUrl);
      }
    } catch {
      // ignore history errors
    }
  }, []);

  const handleSelectChatConversation = useCallback(
    (rawChannelId: string) => {
      const normalizedId = normalizeChatConversationId(rawChannelId);
      const prevId = activeChatIdRef.current;
      setActiveChatId(normalizedId);
      activeChatIdRef.current = normalizedId;
      // Push one history entry when opening a conversation from the inbox list so Back returns to inbox;
      // replace when switching directly between conversations or closing.
      const historyMode = !prevId && Boolean(normalizedId) ? 'push' : 'replace';
      syncChatIdToUrl(normalizedId, historyMode);
      try {
        localStorage.removeItem('wavelink_last_chat_target');
        if (normalizedId) {
          localStorage.setItem('wavelink_last_chat_channel', normalizedId);
        } else {
          localStorage.removeItem('wavelink_last_chat_channel');
        }
      } catch {
        // ignore storage errors
      }
    },
    [normalizeChatConversationId, syncChatIdToUrl]
  );

  // Purge legacy sticky `wavelink_last_chat_target` key on startup and keep URL `?chat=` synced on initial chat launch
  useEffect(() => {
    try {
      localStorage.removeItem('wavelink_last_chat_target');
    } catch {
      // ignore
    }
    if (activeTabRef.current === 'chat' && activeChatIdRef.current) {
      syncChatIdToUrl(activeChatIdRef.current, 'replace');
    }
  }, [syncChatIdToUrl]);

  const [focusedPostId, setFocusedPostId] = useState<string | null>(null);
  const [foregroundBanner, setForegroundBanner] = useState<{
    id: string;
    title: string;
    body: string;
    icon?: string;
    data?: Record<string, string>;
  } | null>(null);

  const [incomingCall, setIncomingCall] = useState<IncomingCallData | null>(null);
  const [activeCall, setActiveCall] = useState<{
    type: 'video' | 'voice';
    recipient?: CallRecipient;
    isInitiator?: boolean;
    callId?: string;
    initialOffer?: any;
  } | null>(null);
  const [selectedHashtag, setSelectedHashtag] = useState<string | null>(null);
  const [joiningChallenge, setJoiningChallenge] = useState<CreatorChallenge | null>(null);
  const [viewedProfileUserId, setViewedProfileUserId] = useState<string | null>(null);
  const { isSimpleMode } = useSimpleMode();
  const [isWelinkOpen, setIsWelinkOpen] = useState(false);

  // Lazily warm custom badges cache once per session (bounded limit(50), 0 listeners)
  useEffect(() => {
    if (!currentUser?.uid) return;
    fetchCustomBadgesCached(false).catch(() => {});
  }, [currentUser?.uid]);

  // Parental verification deep-link (?parentVerify=<token>&teen=<uid>)
  const [parentVerifyToken, setParentVerifyToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return new URLSearchParams(window.location.search).get('parentVerify');
    } catch {
      return null;
    }
  });
  const [parentVerifyTeenUid, setParentVerifyTeenUid] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return new URLSearchParams(window.location.search).get('teen');
    } catch {
      return null;
    }
  });
  const [requestedSettingsSection, setRequestedSettingsSection] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return new URLSearchParams(window.location.search).get('parentVerify')
        ? 'parent_dashboard'
        : null;
    } catch {
      return null;
    }
  });

  // Track which tab the user came from before opening Explore Reels, and preserve exact Reel position when viewing a creator profile
  const previousTabBeforeExploreRef = useRef<ActiveTab>('feed');
  const lastReelTargetRef = useRef<{ postId: string; index: number } | null>(null);
  const [exploreReelsRestore, setExploreReelsRestore] = useState<{
    postId: string;
    index: number;
  } | null>(null);
  const [profileOpenedFromReels, setProfileOpenedFromReels] = useState<boolean>(false);
  const profileOpenedFromReelsRef = useRef<boolean>(false);
  profileOpenedFromReelsRef.current = profileOpenedFromReels;
  const externalSettingsReturnTabRef = useRef<ActiveTab | null>(null);
  const [hasExternalSettingsReturn, setHasExternalSettingsReturn] = useState<boolean>(false);

  const [showOnboardingFlow, setShowOnboardingFlow] = useState<boolean>(false);
  const [isTourOpen, setIsTourOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('wavelink_tour_completed') !== '1';
    } catch {
      return false;
    }
  });
  const [isHelpOpen, setIsHelpOpen] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && !window.history.state?.wavelinkTab) {
      try {
        window.history.replaceState(
          { ...(window.history.state || {}), wavelinkTab: activeTabRef.current },
          ''
        );
      } catch {
        // ignore history error
      }
    }

    const handlePopState = (event: PopStateEvent) => {
      // 0. Open modals, bottom sheets, image lightboxes, and Profile Sheet close first on Back
      if (isProfileSheetActiveOrJustClosed() || hasActiveBackLayer()) {
        return;
      }
      // 1. Close open overlays/drawers cleanly before navigating away
      if (isWelinkOpen) {
        setIsWelinkOpen(false);
        return;
      }
      if (isHelpOpen) {
        setIsHelpOpen(false);
        return;
      }
      if (isTourOpen) {
        setIsTourOpen(false);
        return;
      }
      if (profileOpenedFromReelsRef.current) {
        // Returning via hardware/gesture/browser back from a creator profile opened inside Explore Reels
        setProfileOpenedFromReels(false);
        setViewedProfileUserId(null);
        setActiveTabState('videos');
        try {
          localStorage.setItem('wavelink_last_active_tab', 'videos');
        } catch {
          // ignore
        }
        return;
      }
      if (activeTabRef.current === 'chat') {
        const urlChat = normalizeChatConversationId(readChatIdFromUrl());
        if (urlChat !== activeChatIdRef.current) {
          setActiveChatId(urlChat);
          activeChatIdRef.current = urlChat;
          try {
            if (urlChat) {
              localStorage.setItem('wavelink_last_chat_channel', urlChat);
            } else {
              localStorage.removeItem('wavelink_last_chat_channel');
            }
          } catch {
            // ignore
          }
          return;
        }
      }
      // 2. Restore previous tab from history state without looping, preserving scroll position
      const stateTab = event.state?.wavelinkTab as ActiveTab | undefined;
      const fallbackReturnTab =
        !stateTab && activeTabRef.current === 'videos'
          ? previousTabBeforeExploreRef.current && previousTabBeforeExploreRef.current !== 'videos'
            ? previousTabBeforeExploreRef.current
            : 'feed'
          : stateTab;

      if (fallbackReturnTab && fallbackReturnTab !== activeTabRef.current) {
        saveScrollPosition(`tab_${activeTabRef.current}`);
        if (fallbackReturnTab !== 'settings') {
          externalSettingsReturnTabRef.current = null;
          setHasExternalSettingsReturn(false);
        }
        setViewedProfileUserId(event.state?.viewedProfileUserId ?? null);
        setActiveTabState(fallbackReturnTab);
        window.setTimeout(() => {
          restoreScrollPosition(`tab_${fallbackReturnTab}`);
        }, 20);
        try {
          localStorage.setItem('wavelink_last_active_tab', fallbackReturnTab);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [normalizeChatConversationId, isWelinkOpen, isHelpOpen, isTourOpen]);

  useEffect(() => {
    const handleExternalSettingsIntent = () => {
      if (activeTabRef.current !== 'settings') {
        externalSettingsReturnTabRef.current = activeTabRef.current;
        setHasExternalSettingsReturn(true);
      }
    };
    const handleProfileHomeIntent = () => {
      externalSettingsReturnTabRef.current = null;
      setHasExternalSettingsReturn(false);
    };
    window.addEventListener('wavelink:open-settings-hub', handleExternalSettingsIntent);
    window.addEventListener('wavelink:open-notification-settings', handleExternalSettingsIntent);
    window.addEventListener('wavelink:open-profile-home', handleProfileHomeIntent);
    return () => {
      window.removeEventListener('wavelink:open-settings-hub', handleExternalSettingsIntent);
      window.removeEventListener('wavelink:open-notification-settings', handleExternalSettingsIntent);
      window.removeEventListener('wavelink:open-profile-home', handleProfileHomeIntent);
    };
  }, []);

  useEffect(() => {
    if (parentVerifyToken) {
      setActiveTabState('settings');
      setRequestedSettingsSection('parent_dashboard');
      try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('parentVerify');
        cleanUrl.searchParams.delete('teen');
        window.history.replaceState({}, document.title, cleanUrl.pathname + cleanUrl.search);
      } catch {
        // ignore
      }
    }
  }, [parentVerifyToken]);

  const [welinkInitialMode, setWelinkInitialMode] = useState<WelinkMode>('chat');
  const {
    unseenCount: unseenAdminUpdatesCount,
    latestUnseenToast,
    dismissUnseenToast,
  } = useAdminUpdates(currentUser?.uid, userProfile?.lastSeenUpdateAt, updateUserProfile);
  const [unreadNotificationIds, setUnreadNotificationIds] = useState<string[]>([]);
  const [unreadChatCount, setUnreadChatCount] = useState<number>(0);
  const [chatFocusNonce, setChatFocusNonce] = useState<number>(0);
  const [hasNewPosts, setHasNewPosts] = useState<boolean>(false);
  const lastFeedVisitAtRef = useRef<number>((() => {
    try {
      const saved = localStorage.getItem('wavelink_last_feed_visit_ms');
      const parsed = saved ? Number(saved) : NaN;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : Date.now();
    } catch {
      return Date.now();
    }
  })());
  const [showInterestPicker, setShowInterestPicker] = useState<boolean>(false);
  const [showHintBubble, setShowHintBubble] = useState<boolean>(() => {
    try {
      return (
        localStorage.getItem('wavelink_show_hint_bubbles') === '1' &&
        localStorage.getItem('wavelink_hint_bubbles_dismissed') !== '1'
      );
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const handleOpenHelp = () => setIsHelpOpen(true);
    const handleOpenTour = () => setIsTourOpen(true);
    const handleTourDone = () => {
      try {
        if (localStorage.getItem('wavelink_hint_bubbles_dismissed') !== '1') {
          setShowHintBubble(true);
        }
      } catch {
        setShowHintBubble(true);
      }
    };
    window.addEventListener('wavelink:open-help', handleOpenHelp);
    window.addEventListener('wavelink:open-tour', handleOpenTour);
    window.addEventListener('wavelink:tour-completed', handleTourDone);
    return () => {
      window.removeEventListener('wavelink:open-help', handleOpenHelp);
      window.removeEventListener('wavelink:open-tour', handleOpenTour);
      window.removeEventListener('wavelink:tour-completed', handleTourDone);
    };
  }, []);

  const dismissHintBubble = useCallback(() => {
    setShowHintBubble(false);
    try {
      localStorage.setItem('wavelink_hint_bubbles_dismissed', '1');
      localStorage.removeItem('wavelink_show_hint_bubbles');
    } catch {
      // ignore
    }
  }, []);

  const [isRingtoneMuted, setIsRingtoneMuted] = useState(false);
  const [incomingAcceptMode, setIncomingAcceptMode] = useState<'video' | 'voice'>('video');
  const [showCustomQuickReply, setShowCustomQuickReply] = useState(false);
  const [customQuickReplyText, setCustomQuickReplyText] = useState('');
  const [incomingBgError, setIncomingBgError] = useState(false);

  const ringtoneStopRef = useRef<(() => void) | null>(null);
  const handledCallIdsRef = useRef<Set<string>>(new Set());

  const stopIncomingRingtone = useCallback(() => {
    if (ringtoneStopRef.current) {
      ringtoneStopRef.current();
      ringtoneStopRef.current = null;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(0);
      } catch {
        // ignore vibration errors on unsupported browsers
      }
    }
  }, []);

  // Global delegated haptic feedback for button and interactive tab interactions
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleGlobalInteractiveClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const interactiveEl = target.closest(
        'button:not([disabled]), [role="button"]:not([aria-disabled="true"]), [role="tab"]:not([aria-disabled="true"])'
      ) as HTMLElement | null;
      if (interactiveEl) {
        const isTabRole = interactiveEl.getAttribute('role') === 'tab';
        triggerHaptic(isTabRole ? 'tab' : 'light');
      }
    };
    document.addEventListener('click', handleGlobalInteractiveClick, { passive: true });
    return () => {
      document.removeEventListener('click', handleGlobalInteractiveClick);
    };
  }, []);

  // Global mobile (< 768px) visualViewport & text-input focus tracker across all screens (Feed, Comments, Studio, Chat, Reels)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const isTextInputElement = (el: Element | null): el is HTMLElement => {
      if (!el || !(el instanceof HTMLElement)) return false;
      if (el.tagName === 'TEXTAREA' || el.getAttribute('contenteditable') === 'true') return true;
      if (el.tagName === 'INPUT') {
        const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
        return !['checkbox', 'radio', 'range', 'file', 'button', 'submit', 'color', 'hidden'].includes(type);
      }
      return false;
    };

    const syncViewportAndKeyboard = () => {
      const vv = window.visualViewport;
      const vvHeight = vv ? vv.height : window.innerHeight;
      const vvOffsetTop = vv ? vv.offsetTop : 0;
      const layoutHeight = document.documentElement.clientHeight || window.innerHeight;
      const kbOffset = Math.max(0, Math.round(layoutHeight - vvHeight - vvOffsetTop));

      document.documentElement.style.setProperty('--vv-height', `${Math.round(vvHeight)}px`);
      document.documentElement.style.setProperty('--vv-offset-top', `${Math.round(vvOffsetTop)}px`);
      document.documentElement.style.setProperty('--kb-offset', `${kbOffset}px`);

      if (window.innerWidth < 768) {
        const focusedInput = isTextInputElement(document.activeElement);
        const isKbOpen = kbOffset > 75 || (focusedInput && kbOffset > 20);
        document.documentElement.setAttribute('data-keyboard-open', isKbOpen ? 'true' : 'false');
        if (focusedInput) {
          document.documentElement.setAttribute('data-input-focused', 'true');
        } else {
          document.documentElement.removeAttribute('data-input-focused');
        }
      } else {
        document.documentElement.removeAttribute('data-input-focused');
      }
    };

    const handleGlobalFocusIn = (e: FocusEvent) => {
      if (window.innerWidth >= 768) return;
      const target = e.target as Element | null;
      if (isTextInputElement(target)) {
        document.documentElement.setAttribute('data-input-focused', 'true');
        syncViewportAndKeyboard();
        // Keep non-fixed bottom inputs (new post caption, inline comment reply, etc.) visible above keyboard
        const insideSheetOrConvo = target.closest(
          '.wavelink-comments-sheet, .wavelink-mobile-conversation-screen'
        );
        if (!insideSheetOrConvo) {
          window.setTimeout(() => {
            target.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }, 180);
        }
      }
    };

    const handleGlobalFocusOut = () => {
      window.setTimeout(() => {
        syncViewportAndKeyboard();
      }, 90);
    };

    syncViewportAndKeyboard();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncViewportAndKeyboard);
    vv?.addEventListener('scroll', syncViewportAndKeyboard);
    window.addEventListener('resize', syncViewportAndKeyboard);
    document.addEventListener('focusin', handleGlobalFocusIn);
    document.addEventListener('focusout', handleGlobalFocusOut);

    return () => {
      vv?.removeEventListener('resize', syncViewportAndKeyboard);
      vv?.removeEventListener('scroll', syncViewportAndKeyboard);
      window.removeEventListener('resize', syncViewportAndKeyboard);
      document.removeEventListener('focusin', handleGlobalFocusIn);
      document.removeEventListener('focusout', handleGlobalFocusOut);
    };
  }, []);

  // ThemeContext directly syncs appearanceTheme from Firestore without overwriting in-flight saves

  useEffect(() => {
    if (userProfile?.language && (userProfile.language === 'sw' || userProfile.language === 'en') && userProfile.language !== language) {
      setLanguage(userProfile.language);
    }
  }, [userProfile?.language, language, setLanguage]);

  useEffect(() => {
    if (typeof userProfile?.dataSaverEnabled === 'boolean') {
      setDataSaverPreference(userProfile.dataSaverEnabled);
    }
  }, [userProfile?.dataSaverEnabled]);

  // Unified once-only skippable Onboarding flow for brand-new users (username -> interests -> suggested people -> quick tour)
  useEffect(() => {
    if (!currentUser?.uid || !userProfile) return;
    if (!hasCompletedOnboarding(currentUser.uid, userProfile)) {
      const timer = setTimeout(() => {
        setShowOnboardingFlow(true);
      }, 650);
      return () => clearTimeout(timer);
    }
  }, [currentUser?.uid, userProfile]);

  const shownForegroundNotifIdsRef = useRef<Set<string>>(new Set());
  const listenerBlockedIdsRef = useRef<string[]>([]);
  listenerBlockedIdsRef.current = userProfile?.blockedUserIds || [];
  const listenerMutedChannelIdsRef = useRef<string[]>([]);
  listenerMutedChannelIdsRef.current = userProfile?.mutedChannelIds || [];
  const listenerNotificationSettingsRef = useRef(userProfile?.notificationSettings);
  listenerNotificationSettingsRef.current = userProfile?.notificationSettings;
  const listenerAllowCallsPrefRef = useRef<string>('everyone');
  listenerAllowCallsPrefRef.current = userProfile?.privacySettings?.allowCalls || 'everyone';
  const listenerFollowingIdsRef = useRef<string[]>([]);
  listenerFollowingIdsRef.current = userProfile?.followingIds || [];

  // Listen for unread notifications to update the bell badge AND trigger OS/system-bar notifications if SW didn't already show them
  useEffect(() => {
    if (!currentUser?.uid) {
      setUnreadNotificationIds([]);
      shownForegroundNotifIdsRef.current.clear();
      return;
    }
    let initializedSnapshot = false;
    const listenerBootMs = Date.now();
    const timers: Array<ReturnType<typeof setTimeout>> = [];

    const q = query(
      collection(db, 'notifications'),
      where('recipientId', '==', currentUser.uid),
      where('read', '==', false),
      limit(20)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const blockedIds = listenerBlockedIdsRef.current;
        const mutedIds = listenerMutedChannelIdsRef.current;
        const unread: string[] = [];
        snap.forEach((d) => {
          const data = d.data();
          if (data && data.read === false) {
            if (data.actorId && blockedIds.includes(data.actorId)) return;
            if (data.type === 'message' && data.entityId && mutedIds.includes(data.entityId)) return;
            unread.push(d.id);
          }
        });
        setUnreadNotificationIds(unread);

        if (!initializedSnapshot) {
          initializedSnapshot = true;
          snap.docs.forEach((d) => shownForegroundNotifIdsRef.current.add(d.id));
          return;
        }

        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          snap.docChanges().forEach((change) => {
            if (change.type !== 'added') return;
            const docId = change.doc.id;
            if (shownForegroundNotifIdsRef.current.has(docId)) return;
            shownForegroundNotifIdsRef.current.add(docId);

            const data = change.doc.data() || {};
            if (data.actorId && data.actorId === currentUser.uid) return;
            if (data.actorId && blockedIds.includes(data.actorId)) return;
            if (data.type === 'message' && data.entityId && mutedIds.includes(data.entityId)) return;
            if (data.type === 'call_dismiss') return;

            const createdMs =
              typeof data.createdAt === 'string'
                ? Date.parse(data.createdAt)
                : typeof data.createdAt?.toMillis === 'function'
                ? data.createdAt.toMillis()
                : Date.now();
            if (Number.isFinite(createdMs) && createdMs < listenerBootMs - 10_000) {
              return;
            }

            const nType = String(data.type || 'system');
            const ns = listenerNotificationSettingsRef.current;
            if (ns) {
              if (ns.masterEnabled === false) return;
              if ((nType === 'message' || nType === 'photo' || nType === 'video' || nType === 'voice' || nType === 'file') && ns.messages === false) return;
              if ((nType === 'call' || nType === 'incoming_call' || nType === 'missed_call') && ns.calls === false) return;
              if (nType === 'follow' && ns.followers === false) return;
              if ((nType === 'post_like' || nType === 'post_reaction' || nType === 'spark_like') && (ns.reactions === false || ns.likesAndComments === false)) return;
              if ((nType === 'post_comment' || nType === 'post_reply') && (ns.replies === false || ns.likesAndComments === false)) return;
              if ((nType === 'new_post' || nType === 'followed_post') && ns.followedPosts === false) return;
              if (nType === 'announcement' && ns.announcements === false) return;
              if ((nType === 'challenge' || nType === 'challenge_new' || nType === 'challenge_reminder') && ns.challenges === false) return;
            }
            const nEntityId = data.entityId ? String(data.entityId) : undefined;
            const targetUrl =
              nType === 'message' && nEntityId
                ? `/?openChat=${encodeURIComponent(nEntityId)}&tab=chat&channelId=${encodeURIComponent(nEntityId)}`
                : nType === 'announcement'
                ? '/?tab=announcements'
                : nEntityId
                ? `/?postId=${encodeURIComponent(nEntityId)}`
                : '/';

            const timer = setTimeout(() => {
              if (
                wasSwPushRecentlyDisplayed({
                  entityId: nEntityId,
                  conversationId: nType === 'message' ? nEntityId : undefined,
                  type: nType,
                  actorId: data.actorId ? String(data.actorId) : undefined
                })
              ) {
                return;
              }
              void showForegroundSystemNotification({
                title: String(data.title || data.actorName || 'Kelyx'),
                body: String(data.body || 'You have a new notification on Kelyx'),
                url: targetUrl,
                silent: ns?.soundAndVibration === false,
                data: {
                  type: nType,
                  ...(nEntityId ? { entityId: nEntityId } : {}),
                  ...(nType === 'message' && nEntityId ? { conversationId: nEntityId } : {}),
                  ...(data.actorId ? { senderUid: String(data.actorId) } : {})
                }
              });
            }, 350);
            timers.push(timer);
          });
        }
      },
      () => {}
    );
    return () => {
      timers.forEach((t) => clearTimeout(t));
      unsub();
    };
  }, [currentUser?.uid]);

  // Listen to the user's active DM conversations (already bounded) to compute unread message badge count
  useEffect(() => {
    if (!currentUser?.uid) {
      setUnreadChatCount(0);
      return;
    }
    const q = query(
      collection(db, 'chats'),
      where('members', 'array-contains', currentUser.uid),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const mutedIds = userProfile?.mutedChannelIds || [];
        let total = 0;
        snap.forEach((docSnap) => {
          if (mutedIds.includes(docSnap.id)) return;
          const data = docSnap.data();
          const unreadMap = data?.unread || data?.unreadCounts || {};
          const rawCount = Number(unreadMap[currentUser.uid] ?? 0);
          if (Number.isFinite(rawCount) && rawCount > 0) {
            total += rawCount;
          }
        });
        setUnreadChatCount(total);
      },
      () => {}
    );

    const handleUnreadChatCustomEvent = (e: Event) => {
      const count = (e as CustomEvent<number>).detail;
      if (typeof count === 'number' && Number.isFinite(count)) {
        setUnreadChatCount(Math.max(0, count));
      }
    };
    window.addEventListener('wavelink:unread-chat-count', handleUnreadChatCustomEvent as EventListener);
    return () => {
      unsub();
      window.removeEventListener('wavelink:unread-chat-count', handleUnreadChatCustomEvent as EventListener);
    };
  }, [currentUser?.uid]);

  // Listen to ONLY the single newest post (limit(1)) to show a red dot on Home, floating "New posts" pill, and instant post propagation
  useEffect(() => {
    if (!currentUser?.uid) {
      setHasNewPosts(false);
      return;
    }
    let initialSnapshotHandled = false;
    let lastSeenTopPostId: string | null = null;
    const q = query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(1));
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (snap.empty) {
          initialSnapshotHandled = true;
          lastSeenTopPostId = null;
          setHasNewPosts(false);
          return;
        }
        const newestDoc = snap.docs[0];
        const data = newestDoc.data();
        if (!data || data.isRemoved || data.isArchived) {
          initialSnapshotHandled = true;
          return;
        }
        const rawCreated = data.createdAt;
        const createdMs =
          typeof rawCreated === 'string'
            ? Date.parse(rawCreated)
            : typeof rawCreated?.toMillis === 'function'
            ? rawCreated.toMillis()
            : typeof rawCreated?.seconds === 'number'
            ? rawCreated.seconds * 1000
            : Date.now();

        const isLiveChange = initialSnapshotHandled && newestDoc.id !== lastSeenTopPostId;
        initialSnapshotHandled = true;
        lastSeenTopPostId = newestDoc.id;

        if (
          typeof window !== 'undefined' &&
          (isLiveChange || createdMs > lastFeedVisitAtRef.current - 5000)
        ) {
          window.dispatchEvent(
            new CustomEvent('wavelink:realtime-top-post', {
              detail: {
                id: newestDoc.id,
                ...data,
                createdAt: new Date(createdMs || Date.now()).toISOString(),
              },
            })
          );
        }

        if ((data.authorId || data.uid) === currentUser.uid) {
          return;
        }
        if (isLiveChange || createdMs > lastFeedVisitAtRef.current + 1500) {
          setHasNewPosts(true);
        }
      },
      () => {}
    );
    const handleResetIndicator = () => {
      lastSeenTopPostId = null;
      setHasNewPosts(false);
    };
    window.addEventListener('wavelink:feed-reset', handleResetIndicator);
    return () => {
      unsub();
      window.removeEventListener('wavelink:feed-reset', handleResetIndicator);
    };
  }, [currentUser?.uid]);

  const markFeedVisitedNow = useCallback(() => {
    const now = Date.now();
    lastFeedVisitAtRef.current = now;
    setHasNewPosts(false);
    try {
      localStorage.setItem('wavelink_last_feed_visit_ms', String(now));
    } catch {
      // ignore storage errors
    }
  }, []);

  // Clear bell unread badge immediately when bell menu opens or "Mark all as read" is tapped
  useEffect(() => {
    const handleClearBellUnread = () => {
      setUnreadNotificationIds([]);
    };
    window.addEventListener('wavelink:bell-opened', handleClearBellUnread);
    window.addEventListener('wavelink:notifications-marked-read', handleClearBellUnread);
    return () => {
      window.removeEventListener('wavelink:bell-opened', handleClearBellUnread);
      window.removeEventListener('wavelink:notifications-marked-read', handleClearBellUnread);
    };
  }, []);

  // Sync browser tab title "(3) WaveLink" and PWA Badging API (navigator.setAppBadge / clearAppBadge)
  useEffect(() => {
    const totalBadgeCount =
      Math.max(0, unreadChatCount) +
      Math.max(0, unreadNotificationIds.length) +
      (hasNewPosts ? 1 : 0);

    if (typeof document !== 'undefined') {
      document.title =
        totalBadgeCount > 0
          ? `(${totalBadgeCount}) Kelyx`
          : 'Kelyx - Connect, Share, and Discover';
    }

    if (typeof navigator !== 'undefined') {
      const navWithBadge = navigator as Navigator & {
        setAppBadge?: (contents?: number) => Promise<void>;
        clearAppBadge?: () => Promise<void>;
      };
      if (totalBadgeCount > 0 && typeof navWithBadge.setAppBadge === 'function') {
        navWithBadge.setAppBadge(totalBadgeCount).catch(() => {});
      } else if (totalBadgeCount === 0 && typeof navWithBadge.clearAppBadge === 'function') {
        navWithBadge.clearAppBadge().catch(() => {});
      }
    }
  }, [unreadChatCount, unreadNotificationIds.length, hasNewPosts]);

  const setActiveTab = (tab: ActiveTab) => {
    triggerHaptic(tab === 'studio' ? 'medium' : 'tab');
    if (tab !== activeTabRef.current) {
      saveScrollPosition(`tab_${activeTabRef.current}`);
    }
    if (tab === 'videos' && activeTab !== 'videos') {
      previousTabBeforeExploreRef.current = activeTab;
      // Fresh entry into Explore from navigation menu always starts at the top (index 0)
      setExploreReelsRestore(null);
      setProfileOpenedFromReels(false);
    } else if (tab !== 'videos') {
      setProfileOpenedFromReels(false);
      setExploreReelsRestore(null);
    }
    if (tab === 'settings') {
      setViewedProfileUserId(null);
    } else {
      externalSettingsReturnTabRef.current = null;
      setHasExternalSettingsReturn(false);
    }
    if (tab === 'feed') {
      markFeedVisitedNow();
    }
    setActiveTabState(tab);
    if (tab !== activeTabRef.current) {
      try {
        window.history.pushState(
          {
            ...(window.history.state || {}),
            wavelinkTab: tab,
            viewedProfileUserId: null,
            wavelinkHasBack: true
          },
          ''
        );
      } catch {
        // ignore history errors
      }
      window.setTimeout(() => {
        restoreScrollPosition(`tab_${tab}`);
      }, 20);
    }
    if (tab !== 'chat') {
      syncChatIdToUrl('', 'replace');
    } else if (activeChatIdRef.current) {
      syncChatIdToUrl(activeChatIdRef.current, 'replace');
    }
    try {
      localStorage.setItem('wavelink_last_active_tab', tab);
    } catch {
      // ignore storage quota
    }

    // Clear unread notification dot when user checks Home or Profile
    if ((tab === 'feed' || tab === 'settings') && unreadNotificationIds.length > 0) {
      const toMark = [...unreadNotificationIds];
      setUnreadNotificationIds([]);
      toMark.slice(0, 15).forEach((id) => {
        updateDoc(doc(db, 'notifications', id), { read: true }).catch(() => {});
      });
    }
  };

  const handleExitExploreReels = useCallback(() => {
    const returnTab =
      previousTabBeforeExploreRef.current && previousTabBeforeExploreRef.current !== 'videos'
        ? previousTabBeforeExploreRef.current
        : 'feed';
    setProfileOpenedFromReels(false);
    setExploreReelsRestore(null);
    lastReelTargetRef.current = null;
    if (returnTab === 'feed') {
      markFeedVisitedNow();
    }
    setActiveTabState(returnTab);
    window.setTimeout(() => {
      restoreScrollPosition(`tab_${returnTab}`);
    }, 20);
    try {
      localStorage.setItem('wavelink_last_active_tab', returnTab);
    } catch {
      // ignore
    }
  }, [markFeedVisitedNow]);

  const handleOpenCreatorProfileFromReels = useCallback(
    (uid: string, postId: string, index: number) => {
      // Save exact reel coordinates before opening Profile Sheet (so closing sheet OR returning from full profile restores position)
      if (postId) {
        lastReelTargetRef.current = { postId, index };
      }
      openProfileSheet({ uid });
    },
    []
  );

  const handleBackFromReelsProfile = useCallback(() => {
    if (
      typeof window !== 'undefined' &&
      window.history.state?.wavelinkNav === 'profile_from_reels'
    ) {
      window.history.back();
      return;
    }
    setProfileOpenedFromReels(false);
    setViewedProfileUserId(null);
    setActiveTabState('videos');
    try {
      localStorage.setItem('wavelink_last_active_tab', 'videos');
    } catch {
      // ignore
    }
  }, []);

  const handleStartChatWithUser = useCallback(
    (userId: string) => {
      const targetUid = String(userId || '').trim();
      if (!targetUid || !currentUser?.uid || targetUid === currentUser.uid) return;
      const dmId = computeDmConversationId(currentUser.uid, targetUid);
      if (!dmId) return;
      handleSelectChatConversation(dmId);
      setActiveTabState('chat');
      try {
        localStorage.setItem('wavelink_last_active_tab', 'chat');
      } catch {
        // ignore
      }
    },
    [currentUser?.uid, handleSelectChatConversation]
  );

  const navigateFromNotificationPayload = useCallback(
    (payloadData?: Record<string, string>) => {
      if (!payloadData) return;
      const nType = payloadData.type || '';
      const channelId = payloadData.channelId || (nType === 'message' ? payloadData.entityId : '');
      const postId =
        payloadData.postId ||
        (nType === 'post_like' || nType === 'post_comment' || nType === 'followed_post'
          ? payloadData.entityId
          : '');
      const actorId = payloadData.actorId || (nType === 'follow' ? payloadData.entityId : '');

      const wantsFocusInput =
        payloadData.focusInput === 'true' ||
        payloadData.focusInput === '1' ||
        payloadData.action === 'reply' ||
        (typeof payloadData.url === 'string' && payloadData.url.includes('focusInput=true'));

      if (
        (nType === 'message' ||
          nType === 'photo' ||
          nType === 'video' ||
          nType === 'voice' ||
          nType === 'file') &&
        (channelId || payloadData.conversationId || payloadData.chatId || actorId || payloadData.senderUid)
      ) {
        const rawConv = payloadData.conversationId || payloadData.chatId || channelId;
        const rawSender = payloadData.senderUid || actorId;
        const resolvedConvId = rawConv
          ? normalizeChatConversationId(rawConv)
          : rawSender && currentUser?.uid && rawSender !== currentUser.uid
          ? computeDmConversationId(currentUser.uid, rawSender)
          : '';
        if (resolvedConvId) {
          handleSelectChatConversation(resolvedConvId);
        }
        setActiveTabState('chat');
        if (wantsFocusInput) {
          setChatFocusNonce((n) => n + 1);
        }
        try {
          localStorage.setItem('wavelink_last_active_tab', 'chat');
        } catch {
          // ignore
        }
      } else if (nType === 'follow' && actorId) {
        openProfileSheet({ uid: actorId });
      } else if (postId) {
        setFocusedPostId(postId);
        setActiveTabState('feed');
      } else if (nType === 'missed_call' && actorId) {
        handleStartChatWithUser(actorId);
        if (wantsFocusInput) {
          setChatFocusNonce((n) => n + 1);
        }
      } else if (payloadData.url) {
        try {
          const parsed = new URL(payloadData.url, window.location.origin);
          const tabParam = parsed.searchParams.get('tab') as ActiveTab | null;
          const chParam =
            parsed.searchParams.get('openChat') ||
            parsed.searchParams.get('chat') ||
            parsed.searchParams.get('channelId');
          const uParam = parsed.searchParams.get('userId') || parsed.searchParams.get('senderUid');
          const pParam = parsed.searchParams.get('postId');
          const urlFocus =
            parsed.searchParams.get('focusInput') === 'true' ||
            parsed.searchParams.get('focusInput') === '1';
          if (chParam) {
            handleSelectChatConversation(chParam);
            setActiveTabState('chat');
            if (wantsFocusInput || urlFocus) {
              setChatFocusNonce((n) => n + 1);
            }
          } else if (uParam && tabParam === 'chat') {
            handleStartChatWithUser(uParam);
            if (wantsFocusInput || urlFocus) {
              setChatFocusNonce((n) => n + 1);
            }
          } else {
            if (uParam && tabParam === 'settings') setViewedProfileUserId(uParam);
            if (pParam) setFocusedPostId(pParam);
            if (tabParam) setActiveTabState(tabParam);
          }
        } catch {
          // ignore invalid URL
        }
      }
    },
    [currentUser?.uid, handleSelectChatConversation, handleStartChatWithUser, normalizeChatConversationId]
  );

  useEffect(() => {
    testConnection().catch(() => {});

    const handleGlobalHashtag = (e: Event) => {
      const detail = (e as CustomEvent<string | { hashtag?: string; tag?: string }>).detail;
      const tag = typeof detail === 'string' ? detail : detail?.hashtag || (detail?.tag ? `#${detail.tag}` : '');
      if (tag) {
        setSelectedHashtag(tag.startsWith('#') ? tag : `#${tag}`);
        setActiveTab('feed');
      }
    };
    const handleGlobalMention = (e: Event) => {
      const detail = (e as CustomEvent<string | { userId?: string; uid?: string; handle?: string; username?: string }>).detail;
      if (typeof detail === 'object' && (detail?.userId || detail?.uid)) {
        openProfileSheet({ uid: detail.userId || detail.uid, username: detail.username || detail.handle });
        return;
      }
      const mention = typeof detail === 'string' ? detail : detail?.handle || detail?.username || '';
      if (mention) {
        openProfileSheet({ username: mention.replace(/^@+/, '') });
      }
    };
    const handleGlobalChat = (e: Event) => {
      const detail = (e as CustomEvent<{ userId?: string }>).detail;
      if (detail?.userId) {
        handleStartChatWithUser(detail.userId);
      }
    };
    const handleGlobalNavigateTab = (e: Event) => {
      const tab = (e as CustomEvent<ActiveTab>).detail;
      if (tab) {
        setActiveTab(tab);
      }
    };
    const handleOpenInterestPicker = () => {
      setShowInterestPicker(true);
    };
    const handleOpenTourEvent = () => {
      setIsTourOpen(true);
    };
    const handleOpenHelpEvent = () => {
      setIsHelpOpen(true);
    };
    window.addEventListener('wavelink:hashtag', handleGlobalHashtag);
    window.addEventListener('wavelink:navigate-tag', handleGlobalHashtag);
    window.addEventListener('wavelink:mention', handleGlobalMention);
    window.addEventListener('wavelink:navigate-profile', handleGlobalMention);
    window.addEventListener('wavelink:start-chat', handleGlobalChat);
    window.addEventListener('wavelink:navigate-tab', handleGlobalNavigateTab);
    window.addEventListener('wavelink:open-interest-picker', handleOpenInterestPicker);
    window.addEventListener('wavelink:open-tour', handleOpenTourEvent);
    window.addEventListener('wavelink:open-help', handleOpenHelpEvent);
    return () => {
      window.removeEventListener('wavelink:hashtag', handleGlobalHashtag);
      window.removeEventListener('wavelink:navigate-tag', handleGlobalHashtag);
      window.removeEventListener('wavelink:mention', handleGlobalMention);
      window.removeEventListener('wavelink:navigate-profile', handleGlobalMention);
      window.removeEventListener('wavelink:start-chat', handleGlobalChat);
      window.removeEventListener('wavelink:navigate-tab', handleGlobalNavigateTab);
      window.removeEventListener('wavelink:open-interest-picker', handleOpenInterestPicker);
      window.removeEventListener('wavelink:open-tour', handleOpenTourEvent);
      window.removeEventListener('wavelink:open-help', handleOpenHelpEvent);
    };
  }, []);

  // Ringtone + vibration ONLY for the person receiving the call; stops immediately on mute, accept, decline, or call end
  const isReceivingRingingCall = Boolean(
    incomingCall && !activeCall && incomingCall.callerId !== currentUser?.uid
  );

  // Reset incoming UI state whenever a new incoming call arrives
  useEffect(() => {
    if (!incomingCall) {
      setShowCustomQuickReply(false);
      setCustomQuickReplyText('');
      setIncomingBgError(false);
      return;
    }
    setIsRingtoneMuted(false);
    setIncomingAcceptMode(incomingCall.callType === 'voice' ? 'voice' : 'video');
    setShowCustomQuickReply(false);
    setCustomQuickReplyText('');
    setIncomingBgError(false);
  }, [incomingCall?.callId, incomingCall?.callType]);

  // Prevent Esc key from dismissing incoming call screen accidentally
  useEffect(() => {
    if (!isReceivingRingingCall) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isReceivingRingingCall]);

  useEffect(() => {
    if (!isReceivingRingingCall || isRingtoneMuted) {
      stopIncomingRingtone();
      return;
    }

    let isPlaying = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let audioCtx: AudioContext | null = null;
    let activeOscillators: OscillatorNode[] = [];

    const triggerIncomingVibrate = () => {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate([420, 220, 420]);
        } catch {
          // ignore
        }
      }
    };

    const cleanupAudio = () => {
      isPlaying = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(0);
        } catch {
          // ignore
        }
      }
      activeOscillators.forEach((osc) => {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          // ignore already stopped
        }
      });
      activeOscillators = [];
      if (audioCtx && audioCtx.state !== 'closed') {
        audioCtx.close().catch(() => {});
        audioCtx = null;
      }
    };

    ringtoneStopRef.current = cleanupAudio;

    try {
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      const startChimeLoop = () => {
        if (!isPlaying) return;
        triggerIncomingVibrate();

        if (AudioCtxClass && audioCtx && audioCtx.state !== 'closed') {
          try {
            if (audioCtx.state === 'suspended') {
              audioCtx.resume().catch(() => {});
            }

            const osc1 = audioCtx.createOscillator();
            const osc2 = audioCtx.createOscillator();
            const gain = audioCtx.createGain();

            osc1.type = 'sine';
            osc1.frequency.setValueAtTime(523.25, audioCtx.currentTime); // C5
            osc1.frequency.exponentialRampToValueAtTime(659.25, audioCtx.currentTime + 0.35); // E5

            osc2.type = 'triangle';
            osc2.frequency.setValueAtTime(659.25, audioCtx.currentTime); // E5
            osc2.frequency.exponentialRampToValueAtTime(783.99, audioCtx.currentTime + 0.35); // G5

            gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
            gain.gain.linearRampToValueAtTime(0.12, audioCtx.currentTime + 0.08);
            gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.9);

            osc1.connect(gain);
            osc2.connect(gain);
            gain.connect(audioCtx.destination);

            osc1.start();
            osc2.start();
            osc1.stop(audioCtx.currentTime + 0.95);
            osc2.stop(audioCtx.currentTime + 0.95);

            activeOscillators.push(osc1, osc2);
            setTimeout(() => {
              activeOscillators = activeOscillators.filter((o) => o !== osc1 && o !== osc2);
            }, 1000);
          } catch {
            // chime synth error
          }
        }

        if (isPlaying) {
          timer = setTimeout(startChimeLoop, 2400);
        }
      };

      if (AudioCtxClass) {
        audioCtx = new AudioCtxClass();
      }
      startChimeLoop();
    } catch {
      // AudioContext unavailable
    }

    return () => {
      cleanupAudio();
    };
  }, [isReceivingRingingCall, isRingtoneMuted, stopIncomingRingtone]);

  // 30-second receiver-side auto-timeout in case caller disconnected abruptly while ringing
  useEffect(() => {
    if (!incomingCall) return;
    const targetCallId = incomingCall.callId;
    const timeout = setTimeout(() => {
      stopIncomingRingtone();
      setIncomingCall((prev) => (prev?.callId === targetCallId ? null : prev));
      updateDoc(doc(db, 'calls', targetCallId), {
        status: 'no_answer',
        updatedAt: new Date().toISOString()
      }).catch(() => {});
    }, 30000);

    return () => clearTimeout(timeout);
  }, [incomingCall?.callId, stopIncomingRingtone]);

  // Resolve incoming caller's name & profile picture from their user profile (read once, cached in memory)
  useEffect(() => {
    const callerId = incomingCall?.callerId;
    if (!callerId) return;
    let active = true;
    const cached = getCachedUserProfile(callerId);
    if (cached) {
      const safePhoto = sanitizeShortHttpsUrl(cached.photoURL) || undefined;
      setIncomingCall((prev) =>
        prev && prev.callerId === callerId
          ? {
              ...prev,
              callerName: cached.displayName || prev.callerName,
              callerPhotoURL: safePhoto
            }
          : prev
      );
      return;
    }
    fetchUserProfileCached(callerId)
      .then((profile) => {
        if (!active || !profile) return;
        const safePhoto = sanitizeShortHttpsUrl(profile.photoURL) || undefined;
        setIncomingCall((prev) =>
          prev && prev.callerId === callerId
            ? {
                ...prev,
                callerName: profile.displayName || prev.callerName,
                callerPhotoURL: safePhoto
              }
            : prev
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [incomingCall?.callerId]);

  // Real-time Firestore listener for calls addressed to the logged-in user
  useEffect(() => {
    if (!currentUser?.uid) {
      setIncomingCall(null);
      return;
    }

    const processCallSnapshots = (docs: Array<{ id: string; data: () => any }>) => {
      const now = Date.now();
      let newestRinging: IncomingCallData | null = null;
      let newestTime = -Infinity;

      docs.forEach((docSnap) => {
        const data = docSnap.data();
        if (!data) return;
        const callId = docSnap.id;
        const status = data.status;
        const parsedTime = data.createdAt ? new Date(data.createdAt).getTime() : now;
        const createdAtMs = isNaN(parsedTime) ? now : parsedTime;
        const ageMs = now - createdAtMs;

        if (
          status === 'ringing' &&
          ageMs < 120000 &&
          !handledCallIdsRef.current.has(callId) &&
          (data.callerId || data.caller) !== currentUser.uid
        ) {
          const resolvedCallerId = String(data.callerId || data.caller || '');
          const myBlocked = listenerBlockedIdsRef.current;
          const cachedCaller = resolvedCallerId ? getCachedUserProfile(resolvedCallerId) : null;
          if (resolvedCallerId && (myBlocked.includes(resolvedCallerId) || cachedCaller?.blockedUserIds?.includes(currentUser.uid))) {
            return;
          }
          const allowCallsPref = listenerAllowCallsPrefRef.current;
          if (allowCallsPref === 'none' && cachedCaller?.role !== 'admin') {
            return;
          }
          if (
            allowCallsPref === 'followers' &&
            cachedCaller?.role !== 'admin' &&
            !listenerFollowingIdsRef.current.includes(resolvedCallerId)
          ) {
            return;
          }
          if (createdAtMs >= newestTime) {
            newestTime = createdAtMs;
            newestRinging = {
              callId,
              callerId: resolvedCallerId,
              callerName: cachedCaller?.displayName || data.callerName || 'Kelyx Member',
              callerPhotoURL: sanitizeShortHttpsUrl(cachedCaller?.photoURL) || undefined,
              callType: (data.type || data.callType) === 'voice' ? 'voice' : 'video',
              offer: data.offer || undefined,
              createdAt: data.createdAt
            };
          }
        }
      });

      if (newestRinging) {
        setIncomingCall((prev) => {
          if (prev && prev.callId === newestRinging!.callId) {
            return {
              ...prev,
              callerName: prev.callerName || newestRinging!.callerName,
              callerPhotoURL: prev.callerPhotoURL || newestRinging!.callerPhotoURL,
              offer: newestRinging!.offer || prev.offer
            };
          }
          return newestRinging;
        });
      } else {
        setIncomingCall((prev) => {
          if (!prev) return null;
          const matchingDoc = docs.find((d) => d.id === prev.callId);
          if (matchingDoc) {
            const st = matchingDoc.data()?.status;
            if (st && st !== 'ringing') {
              stopIncomingRingtone();
              return null;
            }
          }
          return prev;
        });
      }
    };

    const qByCalleeId = query(
      collection(db, 'calls'),
      where('calleeId', '==', currentUser.uid),
      limit(30)
    );
    const qByReceiverId = query(
      collection(db, 'calls'),
      where('receiverId', '==', currentUser.uid),
      limit(30)
    );
    const qByReceiver = query(
      collection(db, 'calls'),
      where('receiver', '==', currentUser.uid),
      limit(30)
    );

    let docsByCalleeId: Array<{ id: string; data: () => any }> = [];
    let docsByReceiverId: Array<{ id: string; data: () => any }> = [];
    let docsByReceiver: Array<{ id: string; data: () => any }> = [];

    const mergeAndProcess = () => {
      const seen = new Set<string>();
      const combined: Array<{ id: string; data: () => any }> = [];
      [...docsByCalleeId, ...docsByReceiverId, ...docsByReceiver].forEach((d) => {
        if (!seen.has(d.id)) {
          seen.add(d.id);
          combined.push(d);
        }
      });
      processCallSnapshots(combined);
    };

    const unsub0 = onSnapshot(
      qByCalleeId,
      (snapshot) => {
        docsByCalleeId = snapshot.docs;
        mergeAndProcess();
      },
      (err) => {
        console.warn('Incoming calls (calleeId) listener notice:', err);
      }
    );

    const unsub1 = onSnapshot(
      qByReceiverId,
      (snapshot) => {
        docsByReceiverId = snapshot.docs;
        mergeAndProcess();
      },
      (err) => {
        console.warn('Incoming calls (receiverId) listener notice:', err);
      }
    );

    const unsub2 = onSnapshot(
      qByReceiver,
      (snapshot) => {
        docsByReceiver = snapshot.docs;
        mergeAndProcess();
      },
      (err) => {
        console.warn('Incoming calls (receiver) listener notice:', err);
      }
    );

    return () => {
      unsub0();
      unsub1();
      unsub2();
    };
  }, [currentUser?.uid, stopIncomingRingtone]);

  useEffect(() => {
    if (isAdmin) {
      recordSystemDomain().catch(() => {});
    }
  }, [isAdmin]);

  const callWsUserProfileRef = useRef(userProfile);
  callWsUserProfileRef.current = userProfile;
  const callWsDisplayNameRef = useRef(currentUser?.displayName);
  callWsDisplayNameRef.current = currentUser?.displayName;
  const callWsStopRingtoneRef = useRef(stopIncomingRingtone);
  callWsStopRingtoneRef.current = stopIncomingRingtone;

  // Real-time listener for incoming call signals via WebSocket (stable per uid; keeps socket alive with reconnect + ping)
  useEffect(() => {
    if (!currentUser?.uid) return;
    let isCleanedUp = false;
    let activeWs: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectAttempt = 0;

    const clearTimers = () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const scheduleReconnect = (forceTokenRefresh = false) => {
      if (isCleanedUp || reconnectTimer) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const delay = Math.min(20000, Math.round(1200 * Math.pow(1.8, reconnectAttempt)));
      reconnectAttempt = Math.min(reconnectAttempt + 1, 6);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connectCallWs(forceTokenRefresh);
      }, delay);
    };

    const sendThroughActiveWs = (frame: Record<string, any>): boolean => {
      if (activeWs && activeWs.readyState === WebSocket.OPEN) {
        try {
          activeWs.send(JSON.stringify(frame));
          return true;
        } catch {
          return false;
        }
      }
      return false;
    };

    if (typeof window !== 'undefined') {
      (window as any).__wavelinkSendCallSignalWs = (payload: Record<string, any>) =>
        sendThroughActiveWs({ type: 'call:signal', ...payload });
    }

    const connectCallWs = async (forceTokenRefresh = false) => {
      if (isCleanedUp) return;
      if (activeWs && (activeWs.readyState === WebSocket.OPEN || activeWs.readyState === WebSocket.CONNECTING)) {
        return;
      }
      try {
        const idToken = (await auth.currentUser?.getIdToken(forceTokenRefresh).catch(() => '')) || '';
        if (isCleanedUp || !idToken) {
          scheduleReconnect(false);
          return;
        }
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.host}/api/chat/ws?token=${encodeURIComponent(idToken)}`;
        const ws = new WebSocket(wsUrl);
        activeWs = ws;

        ws.onopen = () => {
          if (isCleanedUp) {
            try { ws.close(); } catch {}
            return;
          }
          reconnectAttempt = 0;
          try {
            ws.send(
              JSON.stringify({
                type: 'chat:join',
                channelId: `user_${currentUser.uid}`,
                userId: currentUser.uid,
                name:
                  callWsUserProfileRef.current?.displayName ||
                  callWsDisplayNameRef.current ||
                  'Waver'
              })
            );
          } catch {}
          if (pingTimer) clearInterval(pingTimer);
          pingTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(JSON.stringify({ type: 'ping' }));
              } catch {}
            }
          }, 25000);
        };

        ws.onmessage = (event) => {
          if (isCleanedUp) return;
          try {
            const data = JSON.parse(event.data);
            if (data.type === 'pong') return;
            const latestProfile = callWsUserProfileRef.current;
            if (data.type === 'call:signal' && data.targetUserId === currentUser.uid) {
              try {
                window.dispatchEvent(new CustomEvent('wavelink:call-signal', { detail: data }));
              } catch {}

              const callerId = data.fromUserId || data.senderId;
              if (data.signalType === 'offer' && callerId && !handledCallIdsRef.current.has(data.callId)) {
                const cachedCaller = getCachedUserProfile(callerId);
                const myBlocked = latestProfile?.blockedUserIds || [];
                if (myBlocked.includes(callerId) || cachedCaller?.blockedUserIds?.includes(currentUser.uid)) {
                  return;
                }
                const allowCallsPref = latestProfile?.privacySettings?.allowCalls || 'everyone';
                if (allowCallsPref === 'none' && cachedCaller?.role !== 'admin') return;
                if (
                  allowCallsPref === 'followers' &&
                  cachedCaller?.role !== 'admin' &&
                  !(latestProfile?.followingIds || []).includes(callerId)
                ) {
                  return;
                }
                setIncomingCall((prev) => ({
                  callId: data.callId,
                  callerId,
                  callerName: cachedCaller?.displayName || data.fromName || data.senderName || prev?.callerName || 'Kelyx Member',
                  callerPhotoURL: sanitizeShortHttpsUrl(cachedCaller?.photoURL) || prev?.callerPhotoURL,
                  callType: data.callType || prev?.callType || 'video',
                  offer: data.signalData || data.sdp || prev?.offer
                }));
              } else if (data.signalType === 'end' || data.signalType === 'declined') {
                callWsStopRingtoneRef.current();
                setIncomingCall((prev) => (prev?.callId === data.callId ? null : prev));
              }
            }
          } catch (err) {
            console.warn('Incoming call signal parse notice:', err);
          }
        };

        ws.onerror = () => {
          if (pingTimer) {
            clearInterval(pingTimer);
            pingTimer = null;
          }
        };

        ws.onclose = (ev) => {
          if (pingTimer) {
            clearInterval(pingTimer);
            pingTimer = null;
          }
          if (activeWs === ws) activeWs = null;
          if (!isCleanedUp) {
            scheduleReconnect(ev.code === 1008);
          }
        };
      } catch {
        scheduleReconnect(false);
      }
    };

    const handleReconnectTrigger = () => {
      if (isCleanedUp) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!activeWs || (activeWs.readyState !== WebSocket.OPEN && activeWs.readyState !== WebSocket.CONNECTING)) {
        reconnectAttempt = 0;
        void connectCallWs(false);
      }
    };

    window.addEventListener('online', handleReconnectTrigger);
    document.addEventListener('visibilitychange', handleReconnectTrigger);
    void connectCallWs(false);

    return () => {
      isCleanedUp = true;
      clearTimers();
      window.removeEventListener('online', handleReconnectTrigger);
      document.removeEventListener('visibilitychange', handleReconnectTrigger);
      if (typeof window !== 'undefined' && (window as any).__wavelinkSendCallSignalWs) {
        delete (window as any).__wavelinkSendCallSignalWs;
      }
      if (activeWs && (activeWs.readyState === WebSocket.OPEN || activeWs.readyState === WebSocket.CONNECTING)) {
        try { activeWs.close(); } catch {}
      }
      activeWs = null;
    };
  }, [currentUser?.uid]);

  const handleOpenCall = (type: 'video' | 'voice', recipient?: CallRecipient) => {
    const callRate = checkActionRateLimit(currentUser?.uid || 'user', 'call');
    if (!callRate.allowed) {
      showGlobalToast(callRate.message || 'You are starting calls too fast. Please wait a moment and try again.');
      return;
    }
    if (recipient?.id) {
      const targetCached = getCachedUserProfile(recipient.id);
      if (
        (userProfile?.blockedUserIds || []).includes(recipient.id) ||
        (currentUser?.uid && targetCached?.blockedUserIds?.includes(currentUser.uid))
      ) {
        return;
      }
      if (!isAdmin && targetCached?.privacySettings?.allowCalls) {
        const allowCalls = targetCached.privacySettings.allowCalls;
        if (allowCalls === 'none') return;
        if (
          allowCalls === 'followers' &&
          !(userProfile?.followingIds || []).includes(recipient.id) &&
          !(targetCached.followingIds || []).includes(currentUser?.uid || '')
        ) {
          return;
        }
      }
    }
    triggerHaptic('medium');
    setIsWelinkOpen(false);
    setActiveCall({
      type,
      recipient,
      isInitiator: true
    });
  };

  const handleAcceptIncomingCall = (overrideMode?: 'video' | 'voice') => {
    if (!incomingCall) return;
    stopIncomingRingtone();
    const { callId, callerId, callerName, callerPhotoURL, callType, offer } = incomingCall;
    closeCallNotificationInSW(callId).catch(() => {});
    const chosenMode =
      overrideMode || (callType === 'video' ? incomingAcceptMode : 'voice');
    handledCallIdsRef.current.add(callId);
    setIncomingCall(null);
    setIsWelinkOpen(false);

    setActiveCall({
      type: chosenMode,
      recipient: {
        id: callerId,
        name: callerName,
        photoURL: callerPhotoURL
      },
      isInitiator: false,
      callId,
      initialOffer: offer
    });
  };

  const handleDeclineIncomingCall = () => {
    if (!incomingCall) return;
    stopIncomingRingtone();
    const { callId, callerId } = incomingCall;
    closeCallNotificationInSW(callId).catch(() => {});
    handledCallIdsRef.current.add(callId);
    setIncomingCall(null);

    updateDoc(doc(db, 'calls', callId), {
      status: 'declined',
      endedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }).catch(() => {});

    const declineSignal = {
      callId,
      senderId: currentUser?.uid,
      fromUserId: currentUser?.uid,
      fromName: userProfile?.displayName || currentUser?.displayName || 'Waver',
      senderName: userProfile?.displayName || currentUser?.displayName || 'Waver',
      targetUserId: callerId,
      signalType: 'declined'
    };

    const sentOverSharedWs =
      typeof window !== 'undefined' &&
      typeof (window as any).__wavelinkSendCallSignalWs === 'function' &&
      Boolean((window as any).__wavelinkSendCallSignalWs(declineSignal));

    if (!sentOverSharedWs) {
      auth.currentUser
        ?.getIdToken()
        .then((idToken) => {
          if (!idToken) return;
          const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
          const ws = new WebSocket(`${protocol}//${window.location.host}/api/chat/ws?token=${encodeURIComponent(idToken)}`);
          ws.onopen = () => {
            ws.send(
              JSON.stringify({
                type: 'call:signal',
                ...declineSignal
              })
            );
            setTimeout(() => ws.close(), 300);
          };
        })
        .catch(() => {});
    }
  };

  const handleQuickReplyDecline = async (rawMessage: string) => {
    const replyText = rawMessage.trim();
    if (!incomingCall || !replyText || !currentUser?.uid) return;
    const targetCallerId = incomingCall.callerId;
    handleDeclineIncomingCall();

    try {
      const dmChannelId = computeDmConversationId(currentUser.uid, targetCallerId);
      const nowIso = new Date().toISOString();
      const msgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const senderDisplayName =
        userProfile?.displayName || currentUser.displayName || 'Waver';
      const senderAvatar =
        userProfile?.photoURL ||
        currentUser.photoURL ||
        `https://api.dicebear.com/7.x/shapes/svg?seed=${currentUser.uid}`;
      const participants = [currentUser.uid, targetCallerId].sort();

      const batch = writeBatch(db);
      batch.set(
        doc(db, 'channels', dmChannelId, 'messages', msgId),
        cleanFirestoreData({
          id: msgId,
          channelId: dmChannelId,
          conversationId: dmChannelId,
          participants,
          senderId: currentUser.uid,
          receiverId: targetCallerId,
          senderName: senderDisplayName,
          senderAvatar,
          text: replyText,
          mediaType: 'none',
          isEdited: false,
          isDeleted: false,
          moderationChecked: true,
          moderationCheckedAt: nowIso,
          readBy: [currentUser.uid],
          timestamp: serverTimestamp(),
          createdAt: serverTimestamp(),
          clientCreatedAt: nowIso
        })
      );

      batch.set(
        doc(db, 'channels', dmChannelId),
        {
          id: dmChannelId,
          conversationId: dmChannelId,
          participants,
          lastMessageText: replyText.slice(0, 80),
          lastMessageMediaType: 'none',
          lastMessageSenderId: currentUser.uid,
          lastMessageSenderName: senderDisplayName,
          lastMessageSenderPhotoURL: senderAvatar,
          lastMessageAt: nowIso,
          lastSeen: { [currentUser.uid]: nowIso },
          unread: {
            [currentUser.uid]: 0,
            [targetCallerId]: increment(1)
          },
          unreadCounts: {
            [currentUser.uid]: 0,
            [targetCallerId]: increment(1)
          },
          timestamp: serverTimestamp(),
          updatedAt: nowIso
        },
        { merge: true }
      );
      await batch.commit();
      if (targetCallerId && targetCallerId !== currentUser.uid) {
        triggerOneSignalNotifyNonBlocking({
          type: 'message',
          conversationId: dmChannelId,
          recipientUid: targetCallerId,
          body: replyText.slice(0, 120)
        });
      }
    } catch (err) {
      console.warn('[CALL] Failed to send quick reply message:', err);
    }
  };

  const handleOpenWelink = (mode: WelinkMode = 'chat') => {
    triggerHaptic('medium');
    setActiveCall(null);
    setWelinkInitialMode(unseenAdminUpdatesCount > 0 && mode === 'chat' ? 'updates' : mode);
    setIsWelinkOpen(true);
  };

  // Phase 6: Listen for Service Worker push notification Answer / Decline call actions
  useEffect(() => {
    if (typeof window === 'undefined' || !currentUser?.uid) return;

    const executeCallActionById = async (action: 'answer' | 'decline', callId?: string, callerId?: string, callerName?: string, callType?: 'video' | 'voice') => {
      if (!callId) {
        if (action === 'answer' && incomingCall) {
          handleAcceptIncomingCall();
        } else if (action === 'decline' && incomingCall) {
          handleDeclineIncomingCall();
        }
        return;
      }

      stopIncomingRingtone();
      handledCallIdsRef.current.add(callId);
      closeCallNotificationInSW(callId).catch(() => {});
      setIncomingCall(null);

      if (action === 'decline') {
        updateDoc(doc(db, 'calls', callId), {
          status: 'declined',
          endedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }).catch(() => {});
        return;
      }

      if (action === 'answer') {
        try {
          const callSnap = await getDoc(doc(db, 'calls', callId));
          const callData = callSnap.exists() ? callSnap.data() : null;
          const resolvedCallerId = String(callData?.callerId || callData?.caller || callerId || '');
          const callerProfile = resolvedCallerId ? await fetchUserProfileCached(resolvedCallerId) : null;
          setActiveCall({
            type: (callData?.type || callData?.callType || callType) === 'voice' ? 'voice' : 'video',
            recipient: {
              id: resolvedCallerId,
              name: callerProfile?.displayName || callData?.callerName || callerName || 'Kelyx Member',
              photoURL: sanitizeShortHttpsUrl(callerProfile?.photoURL) || undefined
            },
            isInitiator: false,
            callId,
            initialOffer: callData?.offer
          });
        } catch {
          const cachedCaller = callerId ? getCachedUserProfile(callerId) : null;
          setActiveCall({
            type: callType === 'voice' ? 'voice' : 'video',
            recipient: {
              id: callerId || '',
              name: cachedCaller?.displayName || callerName || 'Kelyx Member',
              photoURL: sanitizeShortHttpsUrl(cachedCaller?.photoURL) || undefined
            },
            isInitiator: false,
            callId
          });
        }
      }
    };

    // Check URL query params when opened from any push notification (OneSignal call/chat or legacy)
    try {
      const params = new URLSearchParams(window.location.search);
      const urlCallAction = params.get('callAction');
      const urlOpenCall = params.get('openCall') || undefined;
      const urlCallId = params.get('callId') || urlOpenCall || undefined;
      const urlCallerId = params.get('callerId') || params.get('senderUid') || undefined;
      const urlCallType = (params.get('callType') as 'video' | 'voice' | null) || undefined;
      const urlTab = params.get('tab') as ActiveTab | null;
      const urlChannelId = params.get('openChat') || params.get('channelId');
      const urlUserId = params.get('userId') || params.get('senderUid');
      const urlPostId = params.get('postId');
      const urlFocusInput =
        params.get('focusInput') === 'true' || params.get('focusInput') === '1';

      if (urlCallAction === 'answer' || urlCallAction === 'decline' || urlOpenCall) {
        const resolvedAction = urlCallAction === 'decline' ? 'decline' : 'answer';
        executeCallActionById(resolvedAction, urlCallId, urlCallerId, undefined, urlCallType);
        ['callAction', 'callId', 'openCall', 'callerId', 'senderUid', 'callType', 'focusInput'].forEach((k) =>
          params.delete(k)
        );
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
      } else if (urlTab || urlChannelId || urlUserId || urlPostId) {
        if (urlChannelId) {
          handleSelectChatConversation(urlChannelId);
          setActiveTabState('chat');
          if (urlFocusInput) {
            setChatFocusNonce((n) => n + 1);
          }
        } else if (urlUserId && urlTab === 'chat') {
          handleStartChatWithUser(urlUserId);
          if (urlFocusInput) {
            setChatFocusNonce((n) => n + 1);
          }
        } else if (urlUserId && urlTab === 'settings') {
          setViewedProfileUserId(urlUserId);
          setActiveTabState('settings');
        } else if (urlPostId) {
          setFocusedPostId(urlPostId);
          setActiveTabState('feed');
        } else if (urlTab) {
          setActiveTabState(urlTab);
        }
        ['tab', 'openChat', 'channelId', 'userId', 'senderUid', 'postId', 'focusInput'].forEach((k) =>
          params.delete(k)
        );
        if (urlChannelId || (urlUserId && urlTab === 'chat')) {
          const resolved = urlChannelId
            ? normalizeChatConversationId(urlChannelId)
            : currentUser?.uid && urlUserId && urlUserId !== currentUser.uid
            ? computeDmConversationId(currentUser.uid, urlUserId)
            : '';
          if (resolved) {
            params.set('chat', resolved);
          }
        }
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
      }
    } catch {
      // ignore URL parsing errors
    }

    const handleOneSignalClick = (event: Event) => {
      const detail = ((event as CustomEvent)?.detail || {}) as Record<string, string>;
      const nType = String(detail.type || '');
      const actionId = String(detail.actionId || '');
      if (nType === 'call' || actionId === 'answer_call' || detail.callId) {
        executeCallActionById(
          'answer',
          detail.callId || undefined,
          detail.senderUid || detail.callerId || undefined,
          detail.senderName || undefined,
          detail.callType === 'voice' ? 'voice' : 'video'
        );
        return;
      }
      navigateFromNotificationPayload(detail);
    };
    window.addEventListener(ONESIGNAL_CLICK_EVENT, handleOneSignalClick);

    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data;
      if (data && data.type === 'WAVELINK_CALL_NOTIFICATION_ACTION') {
        const action = data.action === 'decline' ? 'decline' : 'answer';
        executeCallActionById(action, data.callId, data.callerId, data.callerName, data.callType);
      } else if (data && data.type === 'WAVELINK_NOTIFICATION_CLICK') {
        navigateFromNotificationPayload({
          ...(data.data || {}),
          ...(data.url ? { url: data.url } : {}),
          ...(data.action ? { action: data.action } : {}),
          ...(data.focusInput ? { focusInput: 'true' } : {})
        });
      } else if (data && data.type === 'WAVELINK_INLINE_REPLY') {
        // Fallback when Service Worker couldn't post the reply directly while closed:
        // open the chat straight with input focused
        navigateFromNotificationPayload({
          ...(data.data || {}),
          ...(data.chatId ? { conversationId: data.chatId } : {}),
          ...(data.url ? { url: data.url } : {}),
          focusInput: 'true'
        });
      } else if (data && data.type === 'WAVELINK_MARK_READ') {
        const rawChatId = String(data.chatId || '').trim();
        if (rawChatId && currentUser?.uid) {
          const normId = normalizeChatConversationId(rawChatId);
          const nowIso = new Date().toISOString();
          if (normId.startsWith('dm_')) {
            setDoc(
              doc(db, 'channels', normId),
              {
                lastSeen: { [currentUser.uid]: nowIso },
                unread: { [currentUser.uid]: 0 },
                unreadCounts: { [currentUser.uid]: 0 },
                updatedAt: nowIso
              },
              { merge: true }
            ).catch(() => {});
          } else if (normId) {
            setDoc(
              doc(db, 'groups', normId),
              {
                lastSeen: { [currentUser.uid]: nowIso }
              },
              { merge: true }
            ).catch(() => {});
          }
        }
      } else if (data && data.type === 'WAVELINK_FOREGROUND_PUSH') {
        markSwPushDisplayed(data.data || {});
        const pType = data.data?.type || '';
        if (pType !== 'incoming_call' && pType !== 'call' && pType !== 'call_dismiss') {
          const bannerId = `fg_sw_${Date.now()}`;
          setForegroundBanner({
            id: bannerId,
            title: data.title || 'Kelyx',
            body: data.body || 'You have a new update on Kelyx',
            icon: data.icon,
            data: data.data
          });
          window.setTimeout(() => {
            setForegroundBanner((prev) => (prev?.id === bannerId ? null : prev));
          }, 5500);
        }
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }
    return () => {
      window.removeEventListener(ONESIGNAL_CLICK_EVENT, handleOneSignalClick);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [
    currentUser?.uid,
    incomingCall,
    stopIncomingRingtone,
    navigateFromNotificationPayload,
    handleSelectChatConversation,
    handleStartChatWithUser,
    normalizeChatConversationId
  ]);

  // Initialize OneSignal Web Push SDK v16 once, attach permission state re-sync fallback listeners on mount, and link the signed-in Firebase UID
  const currentUidForPushRef = useRef<string | null>(currentUser?.uid || null);
  currentUidForPushRef.current = currentUser?.uid || null;

  useEffect(() => {
    initOneSignal().catch(() => {});
    const detachResyncListeners = attachOneSignalPermissionResyncListeners(
      () => currentUidForPushRef.current
    );
    return detachResyncListeners;
  }, []);

  useEffect(() => {
    if (!currentUser?.uid) return;
    loginOneSignalUser(currentUser.uid).catch(() => {});
  }, [currentUser?.uid]);

  // Subscribe to foreground FCM pushes and render a clean in-app banner when the tab is open & visible
  useEffect(() => {
    if (!currentUser?.uid) return;
    let dismissTimer: ReturnType<typeof setTimeout> | null = null;
    const unsub = subscribeToForegroundPushMessages((payload) => {
      const pType = payload.data?.type || '';
      if (pType === 'incoming_call' || pType === 'call' || pType === 'call_dismiss') {
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        const bannerId = `fg_${Date.now()}`;
        setForegroundBanner({
          id: bannerId,
          title: payload.title,
          body: payload.body,
          icon: payload.icon,
          data: payload.data
        });
        if (dismissTimer) clearTimeout(dismissTimer);
        dismissTimer = setTimeout(() => {
          setForegroundBanner((prev) => (prev?.id === bannerId ? null : prev));
        }, 5500);
      }
    });
    return () => {
      if (dismissTimer) clearTimeout(dismissTimer);
      unsub();
    };
  }, [currentUser?.uid]);

  if (
    userProfile?.isBanned ||
    (typeof userProfile?.suspendedUntilMs === 'number' && userProfile.suspendedUntilMs > Date.now())
  ) {
    return (
      <ErrorBoundary pageName="Account Notice" onReset={() => setActiveTabState('feed')}>
        <BannedView onOpenSupport={() => setActiveTab('settings')} />
      </ErrorBoundary>
    );
  }

  return (
    <div className="wavelink-app-shell bg-[var(--bg-canvas)] text-[var(--text-primary)] antialiased">
      {/* Global Banners (isolated so a banner hiccup never crashes the app) */}

      <ErrorBoundary fallback={null} pageName="App Banners">
        {/* Global Offline Connectivity Banner */}
        <OfflineBanner />

        {/* Global Service Status Banner & Force Password Reset Prompt */}
        <GlobalServiceStatusBanner />

        {/* External Link Safety Warning Modal */}
        <ExternalLinkInterceptorModal />

        {/* Top in-app warning notice if issued by admin */}
        <WarningBanner />
      </ErrorBoundary>

      {/* Top Header Bar */}
      <ChristmasSnowOverlay />
      <ErrorBoundary
        compact
        pageName="Top Header"
        onReset={() => bumpTabRetryToken('shell_header')}
        resetKey={`header_${tabRetryTokens.shell_header || 0}`}
      >
        <TopHeader
          activeTab={activeTab}
          onOpenMobileMenu={() => {}}
          onNavigateTab={(tab) => setActiveTab(tab)}
          onStartChat={handleStartChatWithUser}
          onOpenWelink={handleOpenWelink}
          hasUnreadNotifications={unreadNotificationIds.length > 0}
          unreadNotificationCount={unreadNotificationIds.length}
          onSelectHashtag={(tag) => {
            setSelectedHashtag(tag);
            setActiveTab('feed');
          }}
        />
      </ErrorBoundary>

      {/* Step 4 Fallback: "Choose your username" banner for any user still on a wave#### placeholder */}
      {activeTab !== 'videos' && activeTab !== 'chat' && (
        <ErrorBoundary fallback={null} pageName="Claim Username Banner">
          <ClaimUsernameBanner />
        </ErrorBoundary>
      )}

      {/* Responsive Workspace: Single-Column on Mobile (< 768px) / Left Sidebar + Main View on Desktop (>= 1024px) */}
      <div className="wavelink-body-workspace">
        {/* Desktop Left Sidebar Navigation (strictly >= 1024px) */}
        <ErrorBoundary
          compact
          pageName="Sidebar"
          onReset={() => bumpTabRetryToken('shell_sidebar')}
          resetKey={`sidebar_${tabRetryTokens.shell_sidebar || 0}`}
        >
          <Sidebar
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            isOpenMobile={false}
            onCloseMobile={() => {}}
            onOpenWelink={() => handleOpenWelink('chat')}
            unreadChatCount={unreadChatCount}
            hasNewPosts={hasNewPosts}
          />
        </ErrorBoundary>

        {/* Main Body View (omit transform page-enter on Explore so fixed 100dvh Reels are never trapped) */}
        <main
          key={activeTab}
          className={`wavelink-main-content ${
            activeTab === 'videos' ? 'wavelink-main-content--explore' : 'wl-page-enter'
          } ${activeTab === 'chat' ? 'wavelink-main-content--chat' : ''}`}
        >
          {activeTab === 'feed' && (
            <ErrorBoundary
              key={`eb_feed_${tabRetryTokens.feed || 0}`}
              compact
              pageName="Home Feed"
              activeTab={activeTab}
              resetKey={`feed_${tabRetryTokens.feed || 0}`}
              onReset={() => bumpTabRetryToken('feed')}
            >
              <FeedView
                onNavigateTab={(tab) => setActiveTab(tab as ActiveTab)}
                initialFilterTag={selectedHashtag}
                onClearFilterTag={() => setSelectedHashtag(null)}
                initialFocusPostId={focusedPostId}
                onClearFocusPostId={() => setFocusedPostId(null)}
                onOpenWelink={handleOpenWelink}
                onStartChat={handleStartChatWithUser}
                hasNewPosts={hasNewPosts}
                onLoadNewPosts={markFeedVisitedNow}
                hasUnreadNotifications={unreadNotificationIds.length > 0}
                unreadNotificationCount={unreadNotificationIds.length}
                joiningChallenge={joiningChallenge}
                onClearJoiningChallenge={() => setJoiningChallenge(null)}
                onJoinChallenge={(challenge) => setJoiningChallenge(challenge)}
              />
            </ErrorBoundary>
          )}

          {activeTab === 'trending' && (
            <ErrorBoundary
              key={`eb_trending_${tabRetryTokens.trending || 0}`}
              compact
              pageName="Challenges"
              activeTab={activeTab}
              resetKey={`trending_${tabRetryTokens.trending || 0}`}
              onReset={() => bumpTabRetryToken('trending')}
            >
              <Suspense
                fallback={
                  <div className="max-w-4xl mx-auto px-4 py-6">
                    <ChallengesSkeleton />
                  </div>
                }
              >
                <TrendingChallengesView
                  key={`trending_${tabRetryTokens.trending || 0}`}
                  onSelectHashtag={(tag) => {
                    setSelectedHashtag(tag.startsWith('#') ? tag : `#${tag}`);
                    setActiveTab('feed');
                  }}
                  onJoinChallengeWithTag={(tag) => {
                    setSelectedHashtag(tag.startsWith('#') ? tag : `#${tag}`);
                    setActiveTab('feed');
                  }}
                  onJoinChallenge={(challenge) => {
                    setJoiningChallenge(challenge);
                    setActiveTab('feed');
                  }}
                  onViewProfile={(uid) => {
                    openProfileSheet({ uid });
                  }}
                  onOpenAdminPanel={() => setActiveTab('admin')}
                />
              </Suspense>
            </ErrorBoundary>
          )}

          {activeTab === 'studio' && (
            <ErrorBoundary
              key={`eb_studio_${tabRetryTokens.studio || 0}`}
              compact
              pageName="Create Studio"
              activeTab={activeTab}
              resetKey={`studio_${tabRetryTokens.studio || 0}`}
              onReset={() => bumpTabRetryToken('studio')}
            >
              <Suspense
                fallback={
                  <div className="max-w-4xl mx-auto px-4 py-6">
                    <FeedSkeletonList count={3} />
                  </div>
                }
              >
                <div key={`studio_${tabRetryTokens.studio || 0}`} className="wavelink-page-desktop-container">
                  <div className="wavelink-page-desktop-row">
                    <div className="wavelink-page-desktop-center">
                      <StudioEditorView onNavigateToFeed={() => setActiveTab('feed')} />
                    </div>
                    <ErrorBoundary fallback={null} pageName="Right Sidebar">
                      <RightSidebar
                        onNavigateTab={(tab) => setActiveTab(tab)}
                        onSelectHashtag={(tag) => {
                          setSelectedHashtag(tag.startsWith('#') ? tag : `#${tag}`);
                          setActiveTab('feed');
                        }}
                      />
                    </ErrorBoundary>
                  </div>
                </div>
              </Suspense>
            </ErrorBoundary>
          )}

          {activeTab === 'videos' && (
            <ErrorBoundary
              key={`eb_videos_${tabRetryTokens.videos || 0}`}
              compact
              pageName="Explore Reels"
              activeTab={activeTab}
              resetKey={`videos_${tabRetryTokens.videos || 0}`}
              onReset={() => bumpTabRetryToken('videos')}
            >
              <Suspense
                fallback={
                  <div className="max-w-4xl mx-auto px-4 py-6">
                    <ExploreReelsSkeleton />
                  </div>
                }
              >
                <VideosHubView
                  key={`videos_${tabRetryTokens.videos || 0}`}
                  onNavigateToFeed={() => setActiveTab('feed')}
                  onExitExplore={handleExitExploreReels}
                  onJoinChallenge={(challenge) => {
                    setJoiningChallenge(challenge);
                    setActiveTab('feed');
                  }}
                  onOpenChallengesTab={() => setActiveTab('trending')}
                  onStartChat={handleStartChatWithUser}
                  onViewProfile={(uid) => {
                    openProfileSheet({ uid });
                  }}
                  onOpenProfileFromReels={handleOpenCreatorProfileFromReels}
                  restoreReelTarget={exploreReelsRestore}
                  onClearRestoreReelTarget={() => setExploreReelsRestore(null)}
                />
              </Suspense>
            </ErrorBoundary>
          )}

          {activeTab === 'announcements' && (
            <ErrorBoundary
              key={`eb_announcements_${tabRetryTokens.announcements || 0}`}
              compact
              pageName="Announcements"
              activeTab={activeTab}
              resetKey={`announcements_${tabRetryTokens.announcements || 0}`}
              onReset={() => bumpTabRetryToken('announcements')}
            >
              <Suspense
                fallback={
                  <div className="max-w-4xl mx-auto px-4 py-6">
                    <FeedSkeletonList count={3} />
                  </div>
                }
              >
                <AnnouncementsView key={`announcements_${tabRetryTokens.announcements || 0}`} />
              </Suspense>
            </ErrorBoundary>
          )}

          {activeTab === 'chat' && (
            <ErrorBoundary
              key={`eb_chat_${tabRetryTokens.chat || 0}`}
              compact
              pageName="Chats"
              activeTab={activeTab}
              resetKey={`chat_${activeChatId || ''}_${tabRetryTokens.chat || 0}`}
              onReset={() => bumpTabRetryToken('chat')}
            >
              <Suspense
                fallback={
                  <div className="max-w-4xl mx-auto px-4 py-6">
                    <ChatInboxSkeletonList count={6} />
                  </div>
                }
              >
                <ChatChannelsView
                  key={`chat_${tabRetryTokens.chat || 0}`}
                  onOpenCall={handleOpenCall}
                  activeConversationId={activeChatId}
                  onSelectConversation={handleSelectChatConversation}
                  focusInputNonce={chatFocusNonce}
                />
              </Suspense>
            </ErrorBoundary>
          )}

          {activeTab === 'directory' && (
            <ErrorBoundary
              key={`eb_directory_${tabRetryTokens.directory || 0}`}
              compact
              pageName="People Directory"
              activeTab={activeTab}
              resetKey={`directory_${tabRetryTokens.directory || 0}`}
              onReset={() => bumpTabRetryToken('directory')}
            >
              <Suspense
                fallback={
                  <div className="max-w-4xl mx-auto px-4 py-6">
                    <FeedSkeletonList count={3} />
                  </div>
                }
              >
                <UserDirectoryView
                  key={`directory_${tabRetryTokens.directory || 0}`}
                  onStartChat={handleStartChatWithUser}
                />
              </Suspense>
            </ErrorBoundary>
          )}

          {activeTab === 'analytics' && (
            <ErrorBoundary
              key={`eb_analytics_${tabRetryTokens.analytics || 0}`}
              compact
              pageName="Creator Analytics"
              activeTab={activeTab}
              resetKey={`analytics_${tabRetryTokens.analytics || 0}`}
              onReset={() => bumpTabRetryToken('analytics')}
            >
              <Suspense
                fallback={
                  <div className="max-w-4xl mx-auto px-4 py-6">
                    <FeedSkeletonList count={3} />
                  </div>
                }
              >
                <CreatorAnalyticsView
                  key={`analytics_${tabRetryTokens.analytics || 0}`}
                  onOpenUpgradeModal={() => setActiveTab('settings')}
                />
              </Suspense>
            </ErrorBoundary>
          )}


          {activeTab === 'admin' && (
            <ErrorBoundary
              key={`eb_admin_${tabRetryTokens.admin || 0}`}
              compact
              pageName="Admin Panel"
              activeTab={activeTab}
              resetKey={`admin_${tabRetryTokens.admin || 0}`}
              onReset={() => bumpTabRetryToken('admin')}
            >
              <Suspense
                fallback={
                  <div className="max-w-4xl mx-auto px-4 py-6">
                    <AdminPanelSkeleton />
                  </div>
                }
              >
                <AdminGuard key={`admin_${tabRetryTokens.admin || 0}`}>
                  <AdminDashboard onReturnToFeed={() => setActiveTab('settings')} />
                </AdminGuard>
              </Suspense>
            </ErrorBoundary>
          )}

          {activeTab === 'settings' && (
            <ErrorBoundary
              key={`eb_settings_${tabRetryTokens.settings || 0}`}
              compact
              pageName="Profile & Settings"
              activeTab={activeTab}
              resetKey={`settings_${viewedProfileUserId || 'me'}_${tabRetryTokens.settings || 0}`}
              onReset={() => bumpTabRetryToken('settings')}
            >
              <Suspense
                fallback={
                  <div className="max-w-4xl mx-auto px-4 py-6">
                    <ProfileSkeleton />
                  </div>
                }
              >
                <div key={`settings_${tabRetryTokens.settings || 0}`} className="wavelink-page-desktop-container">
                  <SettingsView
                    onOpenAdminPanel={() => setActiveTab('admin')}
                    viewedUserId={viewedProfileUserId}
                    onSelectUserProfile={(uid) => setViewedProfileUserId(uid)}
                    onStartChatWithUser={handleStartChatWithUser}
                    onStartCallWithUser={(recipient, callType) => handleOpenCall(callType, recipient)}
                    initialSettingsSection={requestedSettingsSection}
                    onClearInitialSettingsSection={() => setRequestedSettingsSection(null)}
                    parentVerifyToken={parentVerifyToken}
                    parentVerifyTeenUid={parentVerifyTeenUid}
                    onClearParentVerify={() => {
                      setParentVerifyToken(null);
                      setParentVerifyTeenUid(null);
                    }}
                    onBackFromProfile={profileOpenedFromReels ? handleBackFromReelsProfile : undefined}
                    hasExternalSettingsReturn={hasExternalSettingsReturn}
                    onExitExternalSettings={() => {
                      const prev = externalSettingsReturnTabRef.current;
                      externalSettingsReturnTabRef.current = null;
                      setHasExternalSettingsReturn(false);
                      if (
                        typeof window !== 'undefined' &&
                        window.history.state?.wavelinkTab === 'settings' &&
                        prev &&
                        prev !== 'settings'
                      ) {
                        window.history.back();
                        return;
                      }
                      setActiveTab(prev && prev !== 'settings' ? prev : 'feed');
                    }}
                  />
                </div>
              </Suspense>
            </ErrorBoundary>
          )}
        </main>
      </div>

      {/* Shared Profile Sheet (Mobile ~85dvh bottom sheet / Desktop right panel) */}
      <ErrorBoundary compact pageName="Profile Preview" activeTab={activeTab} fallback={null}>
        <ProfileSheet
        onOpenFullProfile={(uid) => {
          if (activeTabRef.current === 'videos' && lastReelTargetRef.current) {
            setExploreReelsRestore(lastReelTargetRef.current);
            setProfileOpenedFromReels(true);
            setViewedProfileUserId(uid);
            setActiveTabState('settings');
            try {
              window.history.pushState(
                {
                  ...(window.history.state || {}),
                  wavelinkTab: 'settings',
                  viewedProfileUserId: uid,
                  wavelinkNav: 'profile_from_reels'
                },
                ''
              );
            } catch {
              // ignore
            }
            return;
          }
          setViewedProfileUserId(uid);
          setActiveTab('settings');
        }}
        onMessageUser={handleStartChatWithUser}
        onOpenPost={(post) => {
          setFocusedPostId(post.id);
          setActiveTab('feed');
        }}
        onOpenVideoInReels={(videoPost, queue) => {
          setActiveTab('videos');
          window.setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent('wavelink:open-reels-queue', {
                detail: { startPost: videoPost, queue }
              })
            );
          }, 50);
        }}
      />
      </ErrorBoundary>


      {/* Unified Once-Only Skippable Onboarding Flow for New Users */}
      {showOnboardingFlow && (
        <ErrorBoundary compact pageName="Onboarding" onReset={() => setShowOnboardingFlow(false)}>
          <Suspense fallback={null}>
            <OnboardingFlowModal
              isOpen={showOnboardingFlow}
              onComplete={() => setShowOnboardingFlow(false)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Phase 3: Skippable Post-Signup Interest Picker Modal (retained for Settings/manual trigger) */}
      {showInterestPicker && !showOnboardingFlow && (
        <ErrorBoundary compact pageName="Interest Picker" onReset={() => setShowInterestPicker(false)}>
          <Suspense fallback={null}>
            <InterestPickerModal
              isOpen={showInterestPicker}
              onClose={() => setShowInterestPicker(false)}
              initialInterests={userProfile?.interests || []}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Non-blocking Background Spark & Video Upload Queue Progress Trackers */}
      {activeTab !== 'studio' && (
        <ErrorBoundary fallback={null} pageName="Spark Upload Tracker">
          <SparkUploadQueueBanner variant="floating" />
        </ErrorBoundary>
      )}
      {activeTab !== 'feed' && activeTab !== 'studio' && activeTab !== 'videos' && (
        <ErrorBoundary fallback={null} pageName="Video Upload Tracker">
          <VideoUploadProgressChip
            variant="floating"
            onViewPost={() => setActiveTab('feed')}
          />
        </ErrorBoundary>
      )}

      {/* Bottom Tab Bar on Mobile & Tablet (< 1024px) with safe-area padding */}
      <ErrorBoundary
        compact
        pageName="Bottom Navigation"
        onReset={() => bumpTabRetryToken('shell_bottom_nav')}
        resetKey={`bottom_nav_${tabRetryTokens.shell_bottom_nav || 0}`}
      >
        <MobileBottomNav
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          unreadChatCount={unreadChatCount}
          hasUnreadNotifications={unreadNotificationIds.length > 0}
          hasNewPosts={hasNewPosts}
        />
      </ErrorBoundary>

      {/* Single Floating Assistant Button + Unseen Admin Updates Badge + Brief Toast (hidden on Reels, Chat, Create & active calls) */}
      {!isWelinkOpen &&
        !activeCall &&
        activeTab !== 'chat' &&
        activeTab !== 'studio' &&
        activeTab !== 'videos' && (
        <>
          {latestUnseenToast && (
            <div
              className="wavelink-floating-ai-toast fixed bottom-36 lg:bottom-20 right-4 sm:right-6 z-40 max-w-[270px] sm:max-w-xs rounded-2xl p-3 border shadow-xl flex items-start gap-2.5 animate-in fade-in slide-in-from-bottom-2"
              style={{
                background: 'var(--bg-surface, rgba(17, 24, 39, 0.94))',
                backdropFilter: 'blur(16px)',
                WebkitBackdropFilter: 'blur(16px)',
                borderColor: 'var(--accent-primary, #2563EB)',
              }}
            >
              <button
                type="button"
                onClick={() => {
                  dismissUnseenToast(latestUnseenToast.id);
                  handleOpenWelink('updates');
                }}
                className="flex-1 text-left min-w-0 cursor-pointer"
              >
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex h-2 w-2 rounded-full bg-sky-400 shrink-0" />
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--accent-primary,#38BDF8)] truncate">
                    New update from Kelyx
                  </span>
                </div>
                <p className="text-xs font-extrabold text-[var(--text-primary,#1C1917)] truncate mt-0.5">
                  {latestUnseenToast.title}
                </p>
                <p className="text-[11px] text-[var(--text-secondary,#78716C)] line-clamp-1 mt-0.5">
                  Tap to view announcement
                </p>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  dismissUnseenToast(latestUnseenToast.id);
                }}
                aria-label="Dismiss update notification"
                className="p-1 rounded-lg text-[var(--text-secondary,#78716C)] hover:text-[var(--text-primary,#1C1917)] shrink-0"
              >
                <X size={13} />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() =>
              handleOpenWelink(unseenAdminUpdatesCount > 0 ? 'updates' : 'chat')
            }
            aria-label="Open Lyx"
            title={
              unseenAdminUpdatesCount > 0
                ? `Lyx (${unseenAdminUpdatesCount} new updates)`
                : 'Lyx'
            }
            className="wavelink-floating-ai-btn fixed bottom-20 lg:bottom-6 right-4 sm:right-6 z-40 h-12 w-12 rounded-full bg-gradient-to-tr from-[#2563EB] to-[#0D9488] text-white flex items-center justify-center shadow-lg hover:shadow-xl hover:scale-105 transition-all duration-200 active:scale-95 cursor-pointer group"
          >
            <Sparkles size={20} className="transition-transform group-hover:rotate-12" />
            {unseenAdminUpdatesCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center border-2 border-[var(--bg-canvas,#0F172A)] shadow-md">
                {unseenAdminUpdatesCount > 99 ? '99+' : unseenAdminUpdatesCount}
              </span>
            )}
          </button>
        </>
      )}

      {/* Lyx Drawer (lazy-loaded only when opened) */}
      {isWelinkOpen && !activeCall && (
        <ErrorBoundary compact pageName="Lyx" onReset={() => setIsWelinkOpen(false)}>
          <Suspense fallback={null}>
            <WelinkAssistantDrawer
              isOpen={true}
              onClose={() => setIsWelinkOpen(false)}
              onOpenUpgrade={() => setActiveTab('settings')}
              initialMode={welinkInitialMode}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Full-Screen / Centered Incoming Call Screen */}
      {incomingCall && !activeCall && (() => {
        const hasRealPhoto = Boolean(
          incomingCall.callerPhotoURL &&
            !incomingCall.callerPhotoURL.includes('dicebear.com') &&
            !incomingBgError
        );
        const quickReplies = [
          'Busy right now, please wait',
          "In a meeting, I'll call after",
          "Can't talk, text me!"
        ];

        return (
          <div className="wavelink-incoming-call-overlay" role="dialog" aria-modal="true" aria-label="Incoming call">
            {hasRealPhoto ? (
              <img
                src={incomingCall.callerPhotoURL}
                alt=""
                aria-hidden="true"
                onError={() => setIncomingBgError(true)}
                className="wavelink-incoming-call-bg"
              />
            ) : (
              <div className="wavelink-incoming-call-bg wavelink-call-theme-gradient" aria-hidden="true" />
            )}
            <div className="wavelink-incoming-call-scrim" aria-hidden="true" />

            <div className="wavelink-incoming-call-card">
              {/* Top-right mute ringtone speaker toggle */}
              <button
                type="button"
                onClick={() => setIsRingtoneMuted((prev) => !prev)}
                aria-label={isRingtoneMuted ? 'Unmute ringtone' : 'Mute ringtone'}
                title={isRingtoneMuted ? 'Unmute ringtone' : 'Mute ringtone'}
                className="wavelink-incoming-call-mute-btn"
              >
                {isRingtoneMuted ? <VolumeX size={20} /> : <Volume2 size={20} />}
              </button>

              {/* Caller avatar & identity near the top */}
              <div className="flex flex-col items-center pt-4 lg:pt-1">
                <div className="relative mx-auto w-[124px] h-[124px] flex items-center justify-center">
                  {/* Ambient vibrant rotating glow aura */}
                  <div
                    aria-hidden="true"
                    className="absolute -inset-4 rounded-full wavelink-call-ring-aura"
                  />
                  {/* Triple staggered expanding vibrant sonic ripples */}
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full wavelink-call-pulse-ring"
                  />
                  <div
                    aria-hidden="true"
                    className="absolute -inset-1.5 rounded-full wavelink-call-pulse-ring--delayed"
                  />
                  <div
                    aria-hidden="true"
                    className="absolute -inset-2.5 rounded-full wavelink-call-pulse-ring--third"
                  />
                  {/* Crisp rotating multi-color luminous ring + subtle rhythmic avatar pulse */}
                  <div className="relative w-[124px] h-[124px] rounded-full flex items-center justify-center wavelink-call-avatar-heartbeat">
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full wavelink-call-ring-spinner"
                    />
                    <div className="relative w-[114px] h-[114px] rounded-full p-[2.5px] bg-[#070b14]/90 shadow-2xl">
                      <img
                        src={
                          incomingCall.callerPhotoURL ||
                          `https://api.dicebear.com/7.x/shapes/svg?seed=${incomingCall.callerId}`
                        }
                        alt={incomingCall.callerName}
                        className="w-full h-full rounded-full object-cover bg-slate-900"
                      />
                    </div>
                  </div>
                </div>

                <h3 className="mt-5 text-2xl sm:text-[1.65rem] font-extrabold text-white tracking-tight max-w-[85vw] truncate">
                  {incomingCall.callerName}
                </h3>

                <div className="mt-1.5 inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-white/90">
                  {incomingCall.callType === 'video' ? (
                    <Video size={14} className="shrink-0 text-emerald-300" />
                  ) : (
                    <PhoneCall size={14} className="shrink-0 text-emerald-300" />
                  )}
                  <span>
                    {incomingCall.callType === 'video'
                      ? 'Incoming video call'
                      : 'Incoming voice call'}
                  </span>
                </div>
              </div>

              {/* Quick reply messages (declines call & sends DM) */}
              <div className="w-full flex flex-col items-center">
                {!showCustomQuickReply ? (
                  <div className="wavelink-incoming-call-replies">
                    {quickReplies.map((msg) => (
                      <button
                        key={msg}
                        type="button"
                        onClick={() => handleQuickReplyDecline(msg)}
                        className="wavelink-incoming-call-reply-btn inline-flex items-center gap-1.5"
                      >
                        <MessageSquare size={13} className="opacity-75 shrink-0" />
                        <span>{msg}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setShowCustomQuickReply(true)}
                      className="wavelink-incoming-call-reply-btn inline-flex items-center gap-1.5"
                    >
                      <MessageSquare size={13} className="opacity-75 shrink-0" />
                      <span>Custom</span>
                    </button>
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleQuickReplyDecline(customQuickReplyText);
                    }}
                    className="w-full max-w-sm flex items-center gap-2 my-2 bg-white/12 border border-white/25 rounded-full p-1.5 backdrop-blur-md"
                  >
                    <input
                      type="text"
                      value={customQuickReplyText}
                      onChange={(e) => setCustomQuickReplyText(e.target.value)}
                      placeholder="Type a quick reply..."
                      autoFocus
                      maxLength={180}
                      className="flex-1 min-w-0 bg-transparent px-3 py-1.5 text-sm text-white placeholder-white/60 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCustomQuickReply(false)}
                      aria-label="Cancel custom reply"
                      className="w-9 h-9 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/10"
                    >
                      <X size={16} />
                    </button>
                    <button
                      type="submit"
                      disabled={!customQuickReplyText.trim()}
                      aria-label="Send quick reply and decline"
                      className="w-9 h-9 rounded-full flex items-center justify-center bg-white text-slate-950 disabled:opacity-40"
                    >
                      <Send size={15} />
                    </button>
                  </form>
                )}
              </div>

              {/* Bottom Accept/Reject controls + Video/Voice-only choice for video calls */}
              <div className="w-full flex flex-col items-center">
                {incomingCall.callType === 'video' && (
                  <div className="wavelink-incoming-call-mode-toggle" role="group" aria-label="Answer mode">
                    <button
                      type="button"
                      onClick={() => setIncomingAcceptMode('voice')}
                      className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        incomingAcceptMode === 'voice'
                          ? 'bg-white text-slate-950 shadow-sm'
                          : 'text-white/80 hover:text-white'
                      }`}
                    >
                      <PhoneCall size={13} />
                      <span>Voice Call</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIncomingAcceptMode('video')}
                      className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        incomingAcceptMode === 'video'
                          ? 'bg-white text-slate-950 shadow-sm'
                          : 'text-white/80 hover:text-white'
                      }`}
                    >
                      <Video size={13} />
                      <span>Video Call</span>
                    </button>
                  </div>
                )}

                <div className="wavelink-incoming-call-actions">
                  <div className="flex flex-col items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDeclineIncomingCall}
                      aria-label={t('call.decline')}
                      className="wavelink-incoming-call-btn wavelink-incoming-call-btn--reject cursor-pointer"
                    >
                      <PhoneOff size={28} />
                    </button>
                    <span className="text-xs font-extrabold text-white/90">
                      {t('call.decline') || 'Decline'}
                    </span>
                  </div>

                  <div className="flex flex-col items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleAcceptIncomingCall(incomingAcceptMode)}
                      aria-label={t('call.answer')}
                      className="wavelink-incoming-call-btn wavelink-incoming-call-btn--accept cursor-pointer"
                    >
                      {incomingCall.callType === 'video' && incomingAcceptMode === 'video' ? (
                        <Video size={28} />
                      ) : (
                        <PhoneCall size={28} />
                      )}
                    </button>
                    <span className="text-xs font-extrabold text-white/90">
                      {incomingCall.callType === 'video' && incomingAcceptMode === 'video'
                        ? 'Video'
                        : t('call.answer') || 'Answer'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* WebRTC Video & Voice Calling Overlay Modal (lazy-loaded only during active call) */}
      {activeCall && !isWelinkOpen && (
        <ErrorBoundary compact pageName="Call" onReset={() => setActiveCall(null)}>
          <Suspense fallback={null}>
            <CallingModal
              initialType={activeCall.type}
              recipient={activeCall.recipient}
              isInitiator={activeCall.isInitiator}
              callId={activeCall.callId}
              initialOffer={activeCall.initialOffer}
              onClose={() => setActiveCall(null)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Foreground In-App Push Notification Banner (when tab is open and visible) */}
      {foregroundBanner && !incomingCall && !activeCall && (
        <div
          role="status"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[95] w-[calc(100%-2rem)] max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-2xl p-3.5 flex items-start gap-3 animate-in fade-in slide-in-from-top-3 duration-200"
        >
          <button
            type="button"
            onClick={() => {
              const data = foregroundBanner.data;
              setForegroundBanner(null);
              navigateFromNotificationPayload(data);
            }}
            className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
          >
            {foregroundBanner.icon && foregroundBanner.icon.startsWith('https://') ? (
              <img
                src={foregroundBanner.icon}
                alt=""
                className="w-10 h-10 rounded-full object-cover shrink-0 border border-black/10"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-blue-600/12 text-blue-600 flex items-center justify-center shrink-0">
                <Bell size={18} />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-extrabold text-[var(--text-primary)] truncate">
                {foregroundBanner.title}
              </div>
              {foregroundBanner.body && (
                <div className="text-xs text-[var(--text-secondary)] line-clamp-2 mt-0.5">
                  {foregroundBanner.body}
                </div>
              )}
            </div>
          </button>
          <button
            type="button"
            onClick={() => setForegroundBanner(null)}
            aria-label="Dismiss notification"
            className="p-1 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Gentle Post-Sign-In Notification Opt-In Prompt (never shown on initial load) */}
      <ErrorBoundary fallback={null} pageName="Notification Prompt">
        <PushNotificationPrompt />
      </ErrorBoundary>

      {/* Celebration Toast Banner for Milestones */}
      <ErrorBoundary fallback={null} pageName="Celebration Banner">
        <CelebrationBanner />
      </ErrorBoundary>

      {/* Small One-Time Hint Bubble right after the 3-screen welcome tour */}
      {showHintBubble && !isTourOpen && !isHelpOpen && !incomingCall && !activeCall && (
        <div
          role="status"
          className="fixed bottom-24 lg:bottom-8 left-1/2 -translate-x-1/2 z-[88] max-w-xs w-[calc(100%-2rem)] rounded-2xl bg-slate-900/95 text-white px-4 py-3 shadow-xl border border-white/15 flex items-center justify-between gap-3 animate-in fade-in slide-in-from-bottom-2 duration-200"
        >
          <button
            type="button"
            onClick={() => {
              dismissHintBubble();
              setActiveTab('studio');
            }}
            className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
          >
            <span className="w-7 h-7 rounded-xl bg-gradient-to-tr from-[#2563EB] to-[#0D9488] flex items-center justify-center shrink-0">
              <Sparkles size={14} className="text-white" />
            </span>
            <span className="text-xs font-extrabold leading-tight">
              {language === 'sw'
                ? 'Kidokezo: Bonyeza + kushiriki chapisho lako la kwanza!'
                : 'Tip: Tap + to share your first post or Spark!'}
            </span>
          </button>
          <button
            type="button"
            onClick={dismissHintBubble}
            aria-label="Dismiss tip"
            className="min-w-[32px] min-h-[32px] rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* 3-Step First-Time Welcome Tour Modal */}
      {isTourOpen && (
        <ErrorBoundary compact pageName="Welcome Tour" onReset={() => setIsTourOpen(false)}>
          <Suspense fallback={null}>
            <FirstTimeTourModal
              isOpen={isTourOpen}
              onClose={() => setIsTourOpen(false)}
              onNavigateTab={(tab) => setActiveTab(tab as ActiveTab)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Friendly Help & Answers Modal */}
      {isHelpOpen && (
        <ErrorBoundary compact pageName="Help" onReset={() => setIsHelpOpen(false)}>
          <Suspense fallback={null}>
            <HelpModal
              isOpen={isHelpOpen}
              onClose={() => setIsHelpOpen(false)}
              onOpenWelink={handleOpenWelink}
              onOpenTour={() => setIsTourOpen(true)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Weekly Challenge Winner Celebration Modal (respects prefers-reduced-motion & isSimpleMode, 0 extra reads) */}
      {userProfile?.pendingWinnerCelebration && (
        <ErrorBoundary compact pageName="Winner Celebration" fallback={null}>
          <Suspense fallback={null}>
            <WinnerCelebrationModal
              celebration={userProfile?.pendingWinnerCelebration}
              isSimpleMode={isSimpleMode}
              onDismiss={async () => {
                await updateUserProfile({ pendingWinnerCelebration: null });
              }}
              onEquipBadge={async (badgeId) => {
                await updateUserProfile({ highlightedBadgeId: badgeId });
              }}
              onOpenChallenges={() => setActiveTab('trending')}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      {/* Global App Toasts & PWA Waiting Update Prompt */}
      <ErrorBoundary fallback={null} pageName="Toasts">
        <ToastHost />
      </ErrorBoundary>
      <ErrorBoundary fallback={null} pageName="Update Banner">
        <PWAUpdateBanner />
      </ErrorBoundary>
    </div>
  );
}

function RootAppContent() {
  const isInstallRoute =
    typeof window !== 'undefined' &&
    window.location.pathname.replace(/\/+$/, '') === '/install';
  if (isInstallRoute) {
    return <InstallPage />;
  }

  const envValidation = validateFrontendEnvironment();
  const { currentUser, isLoading } = useAuth();
  const { isChristmasTheme } = useTheme();
  const [authScreenRetryToken, setAuthScreenRetryToken] = useState(0);

  // 1. Build & Runtime Environment Check
  if (!envValidation.isValid) {
    return (
      <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-[#F8FAFC] text-[#0F172A] p-6 text-center font-sans safe-area-top safe-area-bottom">
        <div className="max-w-[26rem] w-full bg-white rounded-2xl shadow-xl border border-amber-200 p-6 sm:p-8">
          <div className="w-14 h-14 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center mx-auto mb-4">
            <AlertTriangle size={30} />
          </div>
          <h2 className="text-xl font-bold text-slate-900 mb-2">Getting Kelyx ready</h2>
          <p className="text-sm text-slate-600 mb-4 leading-relaxed">
            Kelyx could not finish loading its connection settings. Check your internet connection and tap Try again.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-3 w-full min-h-[2.75rem] py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center gap-2"
          >
            <KelyxLogo size={18} />
            <span>Try again</span>
          </button>
        </div>
      </div>
    );
  }

  // 2. Plain Loading Screen until sign-in state is known (no code reads user, admin or settings before they exist)
  if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--bg-canvas,#F8FAFC)] text-[var(--text-primary,#0F172A)] px-4 font-sans select-none">
        {isChristmasTheme ? (
          <div className="flex flex-col items-center gap-3 mb-4">
            <KelyxLogo size={64} showSantaHat />
            <ChristmasTreeIcon size={28} />
          </div>
        ) : (
          <div className="mb-4">
            <KelyxLogo size={64} />
          </div>
        )}
        <h2 className="text-xl font-bold tracking-tight text-[var(--text-primary,#0F172A)]">Kelyx</h2>
        <p className="text-sm text-[var(--text-secondary,#64748B)] mt-2 font-medium">
          {isChristmasTheme ? 'Merry Christmas from Kelyx' : 'Loading Kelyx...'}
        </p>
      </div>
    );
  }

  // 3. Unauthenticated Screen
  if (!currentUser) {
    return (
      <ErrorBoundary
        pageName="Sign In"
        resetKey={`signin_${authScreenRetryToken}`}
        onReset={() => setAuthScreenRetryToken((n) => n + 1)}
      >
        <Suspense
          fallback={
            <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-[#0F172A]">
              <p className="text-sm font-semibold text-[#64748B]">Loading sign in…</p>
            </div>
          }
        >
          <AuthPage key={`auth_${authScreenRetryToken}`} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  // 4. Authenticated Workspace
  return <AuthenticatedApp currentUser={currentUser} />;
}

function AppPhotoViewerBridge({ children }: { children: React.ReactNode }) {
  const { userProfile, currentUser } = useAuth();
  const viewerUsername =
    userProfile?.username || userProfile?.displayName || currentUser?.displayName || 'kelyx';
  return (
    <ProfilePhotoViewerProvider viewerUsername={viewerUsername}>
      {children}
    </ProfilePhotoViewerProvider>
  );
}

export default function App() {
  const [rootResetEpoch, setRootResetEpoch] = useState(0);

  const handleRootBoundaryReset = useCallback(() => {
    clearTemporaryAppStatePreservingAuth();
    setRootResetEpoch((prev) => prev + 1);
  }, []);

  return (
    <ErrorBoundary
      pageName="Kelyx"
      resetKey={`root_${rootResetEpoch}`}
      onReset={handleRootBoundaryReset}
    >
      <LanguageProvider>
        <AuthProvider>
          <PresenceProvider>
            <ThemeProvider>
              <SimpleModeProvider>
                <ProfileSheetProvider>
                  <AppPhotoViewerBridge>
                    <RootAppContent key={`root_content_${rootResetEpoch}`} />
                  </AppPhotoViewerBridge>
                </ProfileSheetProvider>
              </SimpleModeProvider>
            </ThemeProvider>
          </PresenceProvider>
        </AuthProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );
}
