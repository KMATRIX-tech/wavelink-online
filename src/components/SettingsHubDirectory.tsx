import React, { useMemo, useState } from 'react';
import {
  User,
  AtSign,
  Crown,
  KeyRound,
  Lock,
  ShieldCheck,
  Shield,
  Bell,
  Palette,
  BatteryCharging,
  Sparkles,
  Zap,
  Trash2,
  Megaphone,
  MessageSquarePlus,
  Compass,
  HelpCircle,
  LifeBuoy,
  HeartHandshake,
  FileText,
  Info,
  LogOut,
  ChevronRight,
  Trophy,
  Terminal,
  Wifi,
  WifiOff,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import {
  Button,
  Card,
  Modal,
  SearchInput,
  Textarea,
  Input,
  Badge,
  emitAppToast,
} from './ui';
import { PWAInstallButton } from './PWAInstallButton';
import { LegalModal, type LegalDocType } from './LegalModals';
import { recordUpgradeFeedback } from '../services/upgradeFeedbackService';
import { clearLocalAppCache } from '../utils/offlineCache';
import type { UpgradeCategory, UserProfile } from '../types';

export interface SettingsHubDirectoryProps {
  language: string;
  userProfile: UserProfile | null;
  currentUserUid?: string;
  currentUserEmail?: string | null;
  isAdmin: boolean;
  isTeenActive: boolean;
  isSimpleMode: boolean;
  onToggleSimpleMode: () => void;
  isLiteMode: boolean;
  onToggleLiteMode: (next: boolean) => void;
  isDataSaverOn: boolean;
  formattedSaved: string;
  onToggleDataSaver: (next: boolean) => void;
  isLoggingOut: boolean;
  onConfirmLogOut: () => Promise<void> | void;
  onSelectSection: (section: string) => void;
  onOpenWhatsNew?: () => void;
}

interface SettingRowItem {
  id: string;
  group:
    | 'account'
    | 'privacy'
    | 'notifications'
    | 'appearance'
    | 'data'
    | 'help'
    | 'about'
    | 'admin';
  title: string;
  subtitle: string;
  keywords: string;
  icon: React.ReactNode;
  iconBg: string;
  badge?: string;
  kind: 'link' | 'toggle' | 'action' | 'danger' | 'custom';
  checked?: boolean;
  onClick?: () => void;
  onToggle?: (next: boolean) => void;
  customRender?: React.ReactNode;
}

const APP_VERSION = '2.4.0';

export const SettingsHubDirectory: React.FC<SettingsHubDirectoryProps> = ({
  language,
  userProfile,
  currentUserUid,
  currentUserEmail,
  isAdmin,
  isTeenActive,
  isSimpleMode,
  onToggleSimpleMode,
  isLiteMode,
  onToggleLiteMode,
  isDataSaverOn,
  formattedSaved,
  onToggleDataSaver,
  isLoggingOut,
  onConfirmLogOut,
  onSelectSection,
  onOpenWhatsNew,
}) => {
  const isSw = language === 'sw';
  const [searchQuery, setSearchQuery] = useState('');
  const [legalDoc, setLegalDoc] = useState<LegalDocType | null>(null);
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [feedbackType, setFeedbackType] = useState<'bug' | 'feedback'>('bug');
  const [feedbackCategory, setFeedbackCategory] = useState<UpgradeCategory>('ui_ux_design');
  const [feedbackSubject, setFeedbackSubject] = useState('');
  const [feedbackMessage, setFeedbackMessage] = useState('');
  const [submittingFeedback, setSubmittingFeedback] = useState(false);
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false);

  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

  const handleToggleSimple = () => {
    onToggleSimpleMode();
    emitAppToast(
      !isSimpleMode
        ? isSw ? 'Hali Rahisi imewashwa' : 'Simple Mode enabled'
        : isSw ? 'Hali Rahisi imezimwa' : 'Simple Mode turned off',
      'success'
    );
  };

  const handleToggleLite = (next: boolean) => {
    onToggleLiteMode(next);
    emitAppToast(
      next
        ? isSw ? 'Lite Mode imewashwa (bila madoido mazito)' : 'Lite Mode enabled (blur & motion off)'
        : isSw ? 'Lite Mode imezimwa' : 'Lite Mode turned off',
      'success'
    );
  };

  const handleToggleData = (next: boolean) => {
    onToggleDataSaver(next);
    emitAppToast(
      next
        ? isSw ? 'Data Saver (720p) imewashwa' : 'Data Saver (720p) enabled'
        : isSw ? 'Data Saver imezimwa (1080p HD)' : 'Data Saver off (1080p HD)',
      'success'
    );
  };

  const handleClearCache = () => {
    const removed = clearLocalAppCache();
    emitAppToast(
      removed > 0
        ? `Cleared ${removed} cached snapshot${removed === 1 ? '' : 's'}`
        : 'Local cache is already clean',
      'info'
    );
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedMsg = feedbackMessage.trim();
    if (!trimmedMsg || submittingFeedback) return;
    setSubmittingFeedback(true);
    try {
      const titlePrefix = feedbackType === 'bug' ? '[Bug Report]' : '[Feedback]';
      const title = `${titlePrefix} ${feedbackSubject.trim() || trimmedMsg.slice(0, 60)}`;
      await recordUpgradeFeedback({
        title,
        summary: trimmedMsg,
        userQuote: trimmedMsg,
        category: feedbackCategory,
        source: 'user_manual',
        userId: currentUserUid,
        userName: userProfile?.displayName || 'WaveLink Member',
        userEmail: currentUserEmail || undefined,
        impactScore: feedbackType === 'bug' ? 'high' : 'medium',
      });
      emitAppToast(
        isSw ? 'Asante! Ujumbe wako umetumwa kwa msimamizi.' : 'Sent! Thank you for helping improve WaveLink.',
        'success'
      );
      setFeedbackSubject('');
      setFeedbackMessage('');
      setIsFeedbackOpen(false);
    } catch {
      emitAppToast('Could not send right now. Please try again shortly.', 'error');
    } finally {
      setSubmittingFeedback(false);
    }
  };

  const groupsMeta: Array<{
    id: SettingRowItem['group'];
    title: string;
    subtitle: string;
  }> = useMemo(
    () => [
      { id: 'account', title: isSw ? '1. Akaunti' : '1. Account', subtitle: 'Profile, handle, Pro status & password' },
      { id: 'privacy', title: isSw ? '2. Faragha na Usalama' : '2. Privacy & Safety', subtitle: 'Visibility, calls, teen & parent controls' },
      { id: 'notifications', title: isSw ? '3. Arifa' : '3. Notifications', subtitle: 'Push alerts, quiet hours & test ping' },
      { id: 'appearance', title: isSw ? '4. Muonekano na Mandhari' : '4. Appearance & Themes', subtitle: '9 free themes, Lite Mode & Simple Mode' },
      { id: 'data', title: isSw ? '5. Data na Hifadhi' : '5. Data & Storage', subtitle: 'Data saver, local cache & app install' },
      { id: 'help', title: isSw ? '6. Msaada na Maoni' : '6. Help & Support', subtitle: "What's new, report a problem & quick tour" },
      { id: 'about', title: isSw ? '7. Kuhusu WaveLink' : '7. About', subtitle: 'Guidelines, Terms, Privacy & Log out' },
      ...(isAdmin
        ? [{ id: 'admin' as const, title: 'Admin & Developer Tools', subtitle: 'Updates, Challenges & Diagnostics' }]
        : []),
    ],
    [isSw, isAdmin]
  );

  const items: SettingRowItem[] = useMemo(
    () => [
      // 1. Account
      {
        id: 'edit_profile',
        group: 'account',
        title: isSw ? 'Hariri Wasifu na Jina (@username)' : 'Edit Profile & Username',
        subtitle: userProfile?.username ? `Signed in as ${userProfile.username}` : 'Update display name, photo, bio & handle',
        keywords: 'account profile name bio photo avatar username handle',
        icon: <User size={16} />,
        iconBg: 'bg-blue-500/15 text-[#2563EB]',
        kind: 'link',
        onClick: () => onSelectSection('edit_profile'),
      },
      {
        id: 'pro_verified',
        group: 'account',
        title: isSw ? 'WaveLink Pro na Uhakiki' : 'Pro & Verified Badge',
        subtitle: userProfile?.isPro ? 'Pro membership active' : 'Manage Pro badge, profile effects & upgrades',
        keywords: 'pro verified badge subscription monetization account',
        icon: <Crown size={16} />,
        iconBg: 'bg-amber-500/15 text-amber-600',
        badge: userProfile?.isPro ? 'Active' : undefined,
        kind: 'link',
        onClick: () => onSelectSection('pro'),
      },
      {
        id: 'security_password',
        group: 'account',
        title: isSw ? 'Usalama na Neno la Siri' : 'Security & Change Password',
        subtitle: 'Password update, email verification & active sessions',
        keywords: 'password security login sessions email reset account',
        icon: <KeyRound size={16} />,
        iconBg: 'bg-orange-500/15 text-orange-600',
        kind: 'link',
        onClick: () => onSelectSection('security'),
      },

      // 2. Privacy & Safety
      {
        id: 'privacy_controls',
        group: 'privacy',
        title: isSw ? 'Mipangilio ya Faragha' : 'Privacy Settings',
        subtitle: 'Private account, who can message/call you & online dot',
        keywords: 'privacy block mute visibility online status calls messages safety',
        icon: <Lock size={16} />,
        iconBg: 'bg-blue-500/15 text-[#2563EB]',
        kind: 'link',
        onClick: () => onSelectSection('privacy'),
      },
      {
        id: 'parental_control',
        group: 'privacy',
        title: 'Parental Control',
        subtitle: isTeenActive
          ? 'Parent link status, limits & transparency'
          : 'Link as a parent & manage teen safety controls',
        keywords: 'parental teen family safety screen time child',
        icon: <ShieldCheck size={16} />,
        iconBg: 'bg-teal-500/15 text-[#0D9488]',
        kind: 'link',
        onClick: () => onSelectSection('parental_control'),
      },
      ...(!isTeenActive
        ? [
            {
              id: 'parent_dashboard',
              group: 'privacy' as const,
              title: 'Parent Dashboard',
              subtitle: 'Teen activity summary, screen time, approvals & alerts',
              keywords: 'parent dashboard teen monitoring approvals alerts',
              icon: <Shield size={16} />,
              iconBg: 'bg-indigo-500/15 text-indigo-600',
              kind: 'link' as const,
              onClick: () => onSelectSection('parent_dashboard'),
            },
          ]
        : []),

      // 3. Notifications
      {
        id: 'notifications_panel',
        group: 'notifications',
        title: isSw ? 'Arifa na Push Alerts' : 'Notification Preferences',
        subtitle: 'Push status, likes, comments, chat messages & test alert',
        keywords: 'notifications push alerts bell sound quiet hours',
        icon: <Bell size={16} />,
        iconBg: 'bg-blue-500/15 text-[#2563EB]',
        kind: 'link',
        onClick: () => onSelectSection('notifications'),
      },

      // 4. Appearance & Themes
      {
        id: 'appearance_themes',
        group: 'appearance',
        title: isSw ? 'Mandhari na Rangi (Themes)' : 'Themes & Custom Backgrounds',
        subtitle: 'Switch between 9 free themes or upload custom wallpaper',
        keywords: 'theme dark light ocean sunset midnight flowers camo background color appearance',
        icon: <Palette size={16} />,
        iconBg: 'bg-purple-500/15 text-purple-600',
        kind: 'link',
        onClick: () => onSelectSection('appearance'),
      },
      {
        id: 'lite_mode_toggle',
        group: 'appearance',
        title: 'Lite Mode (Reduced Effects)',
        subtitle: 'Turns off blur and animations for maximum speed & battery',
        keywords: 'lite mode battery saver animations blur motion performance speed',
        icon: <BatteryCharging size={16} />,
        iconBg: 'bg-emerald-500/15 text-emerald-600',
        badge: isLiteMode ? 'On' : 'Off',
        kind: 'toggle',
        checked: isLiteMode,
        onToggle: handleToggleLite,
      },
      {
        id: 'simple_mode_toggle',
        group: 'appearance',
        title: isSw ? 'Hali Rahisi (Simple Mode)' : 'Simple Mode',
        subtitle: 'Larger text & buttons with only Home, Messages, Alerts & Profile',
        keywords: 'simple mode accessible large text easy parents',
        icon: <Sparkles size={16} />,
        iconBg: 'bg-sky-500/15 text-sky-600',
        badge: isSimpleMode ? 'On' : 'Off',
        kind: 'toggle',
        checked: isSimpleMode,
        onToggle: () => handleToggleSimple(),
      },

      // 5. Data & Storage
      {
        id: 'data_saver_toggle',
        group: 'data',
        title: 'Data Saver (720p)',
        subtitle: `Stream & upload at 720p, pause auto-play • Saved: ${formattedSaved}`,
        keywords: 'data saver 720p video quality bandwidth cellular mobile storage',
        icon: <Zap size={16} />,
        iconBg: 'bg-teal-500/15 text-[#0D9488]',
        badge: isDataSaverOn ? '720p' : '1080p',
        kind: 'toggle',
        checked: isDataSaverOn,
        onToggle: handleToggleData,
      },
      {
        id: 'clear_local_cache',
        group: 'data',
        title: isSw ? 'Futa Hifadhi ya Muda (Cache)' : 'Clear Local Cache',
        subtitle: 'Remove saved offline feed & profile snapshots from this device',
        keywords: 'cache storage clear offline reset space',
        icon: <Trash2 size={16} />,
        iconBg: 'bg-stone-500/15 text-[var(--text-secondary)]',
        kind: 'action',
        onClick: handleClearCache,
      },
      {
        id: 'install_pwa',
        group: 'data',
        title: 'Install WaveLink App (PWA)',
        subtitle: isOnline ? 'Online — ready for home screen installation' : 'Offline — cached app shell active',
        keywords: 'install app pwa home screen offline download',
        icon: isOnline ? <Wifi size={16} /> : <WifiOff size={16} />,
        iconBg: isOnline ? 'bg-emerald-500/15 text-emerald-600' : 'bg-amber-500/15 text-amber-600',
        kind: 'custom',
        customRender: (
          <div className="p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[var(--text-primary)]">
                App Installation &amp; Offline Status
              </span>
              <Badge variant={isOnline ? 'success' : 'warning'}>
                {isOnline ? 'Online' : 'Offline'}
              </Badge>
            </div>
            <PWAInstallButton variant="full" />
          </div>
        ),
      },

      // 6. Help & Support
      {
        id: 'whats_new',
        group: 'help',
        title: isSw ? 'Nini Kipya (Updates)' : "What's New",
        subtitle: 'Read latest platform announcements & admin release notes',
        keywords: 'whats new updates changelog announcements releases news',
        icon: <Megaphone size={16} />,
        iconBg: 'bg-blue-500/15 text-[#2563EB]',
        kind: 'link',
        onClick: () => {
          if (onOpenWhatsNew) {
            onOpenWhatsNew();
          } else {
            window.dispatchEvent(new CustomEvent('wavelink:navigate-tab', { detail: 'announcements' }));
          }
        },
      },
      {
        id: 'report_feedback',
        group: 'help',
        title: isSw ? 'Ripoti Tatizo au Tuma Maoni' : 'Report a Problem / Send Feedback',
        subtitle: 'Share a bug report or feature idea directly with WaveLink admins',
        keywords: 'report problem bug feedback suggestion contact admin support',
        icon: <MessageSquarePlus size={16} />,
        iconBg: 'bg-emerald-500/15 text-emerald-600',
        kind: 'action',
        onClick: () => setIsFeedbackOpen(true),
      },
      {
        id: 'quick_tour',
        group: 'help',
        title: isSw ? 'Mwongozo wa Haraka (Tour)' : 'Quick Tour',
        subtitle: 'Walk through Home, WELINK Assistant, Challenges & Create',
        keywords: 'tour onboarding guide tutorial help beginner',
        icon: <Compass size={16} />,
        iconBg: 'bg-indigo-500/15 text-indigo-600',
        kind: 'action',
        onClick: () => window.dispatchEvent(new CustomEvent('wavelink:open-tour')),
      },
      {
        id: 'help_faqs',
        group: 'help',
        title: isSw ? 'Maswali na Majibu (FAQs)' : 'Help & Friendly Answers',
        subtitle: 'Common answers on posts, privacy, chat & calls',
        keywords: 'help faq questions answers manual guide',
        icon: <HelpCircle size={16} />,
        iconBg: 'bg-teal-500/15 text-[#0D9488]',
        kind: 'action',
        onClick: () => window.dispatchEvent(new CustomEvent('wavelink:open-help')),
      },
      {
        id: 'support_desk',
        group: 'help',
        title: 'Support Desk & Tickets',
        subtitle: 'Open a support ticket or check replies from staff',
        keywords: 'support desk tickets help center staff',
        icon: <LifeBuoy size={16} />,
        iconBg: 'bg-sky-500/15 text-sky-600',
        kind: 'link',
        onClick: () => onSelectSection('support'),
      },

      // 7. About
      {
        id: 'community_guidelines',
        group: 'about',
        title: 'Community Guidelines',
        subtitle: 'Respect, safety standards & positive community rules',
        keywords: 'community guidelines rules safety conduct about',
        icon: <HeartHandshake size={16} />,
        iconBg: 'bg-teal-500/15 text-[#0D9488]',
        kind: 'action',
        onClick: () => setLegalDoc('guidelines'),
      },
      {
        id: 'terms_of_service',
        group: 'about',
        title: 'Terms of Service',
        subtitle: 'Platform terms & user agreement',
        keywords: 'terms service agreement legal about',
        icon: <FileText size={16} />,
        iconBg: 'bg-blue-500/15 text-[#2563EB]',
        kind: 'action',
        onClick: () => setLegalDoc('terms'),
      },
      {
        id: 'privacy_policy',
        group: 'about',
        title: 'Privacy Policy',
        subtitle: 'How WaveLink protects and handles your data',
        keywords: 'privacy policy data legal about',
        icon: <AtSign size={16} />,
        iconBg: 'bg-indigo-500/15 text-indigo-600',
        kind: 'action',
        onClick: () => setLegalDoc('privacy'),
      },
      {
        id: 'app_version',
        group: 'about',
        title: 'WaveLink Version',
        subtitle: `v${APP_VERSION} • Web & Mobile PWA`,
        keywords: 'version about build info',
        icon: <Info size={16} />,
        iconBg: 'bg-stone-500/15 text-[var(--text-secondary)]',
        badge: `v${APP_VERSION}`,
        kind: 'action',
        onClick: () => emitAppToast(`WaveLink v${APP_VERSION} is up to date`, 'info'),
      },
      {
        id: 'log_out',
        group: 'about',
        title: isLoggingOut ? 'Logging Out…' : 'Log Out',
        subtitle: 'Sign out safely from this device',
        keywords: 'logout log out sign out exit account',
        icon: <LogOut size={16} />,
        iconBg: 'bg-rose-600 text-white',
        kind: 'danger',
        onClick: () => setIsLogoutConfirmOpen(true),
      },

      // Admin Tools (preserved for Admins)
      ...(isAdmin
        ? [
            {
              id: 'admin_updates',
              group: 'admin' as const,
              title: 'Admin Updates Manager',
              subtitle: 'Post official updates & manage sub-admins',
              keywords: 'admin updates announcements broadcast',
              icon: <Sparkles size={16} />,
              iconBg: 'bg-indigo-500/15 text-indigo-600',
              kind: 'link' as const,
              onClick: () => onSelectSection('admin_updates'),
            },
            {
              id: 'admin_challenges',
              group: 'admin' as const,
              title: 'Admin • Challenges & Badges',
              subtitle: 'Create weekly challenges, choose winners & badges',
              keywords: 'admin challenges badges winners',
              icon: <Trophy size={16} />,
              iconBg: 'bg-amber-500/15 text-amber-600',
              kind: 'link' as const,
              onClick: () => onSelectSection('admin_challenges'),
            },
            {
              id: 'developer_tools',
              group: 'admin' as const,
              title: 'Developer Diagnostics',
              subtitle: 'Run post self-test & clear failed upload queue',
              keywords: 'developer diagnostics self test upload queue',
              icon: <Terminal size={16} />,
              iconBg: 'bg-emerald-500/15 text-emerald-600',
              kind: 'link' as const,
              onClick: () => onSelectSection('developer'),
            },
          ]
        : []),
    ],
    [
      isSw,
      userProfile?.username,
      userProfile?.isPro,
      isTeenActive,
      isLiteMode,
      isSimpleMode,
      isDataSaverOn,
      formattedSaved,
      isOnline,
      isLoggingOut,
      isAdmin,
      onSelectSection,
      onOpenWhatsNew,
    ]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredByGroup = useMemo(() => {
    const map = new Map<SettingRowItem['group'], SettingRowItem[]>();
    for (const item of items) {
      if (normalizedQuery) {
        const haystack = `${item.title} ${item.subtitle} ${item.keywords}`.toLowerCase();
        if (!haystack.includes(normalizedQuery)) continue;
      }
      const list = map.get(item.group) || [];
      list.push(item);
      map.set(item.group, list);
    }
    return map;
  }, [items, normalizedQuery]);

  const totalMatches = useMemo(() => {
    let count = 0;
    filteredByGroup.forEach((arr) => {
      count += arr.length;
    });
    return count;
  }, [filteredByGroup]);

  return (
    <div className="space-y-4">
      {/* Search Bar */}
      <Card padding="md" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-extrabold text-[var(--text-primary)]">
            {isSw ? 'Mipangilio Yote' : 'Settings'}
          </h3>
          <span className="text-xs font-semibold text-[var(--text-secondary)]">
            {isSw ? 'Hifadhi ya papo hapo' : 'Saves automatically'}
          </span>
        </div>
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder={
            isSw
              ? 'Tafuta mipangilio (mfano: faragha, data, mandhari, arifa)…'
              : 'Search settings (e.g. privacy, data saver, theme, password)…'
          }
          ariaLabel="Search settings"
        />
      </Card>

      {totalMatches === 0 ? (
        <Card padding="lg" className="text-center space-y-3">
          <p className="text-sm font-extrabold text-[var(--text-primary)]">
            No settings match &ldquo;{searchQuery}&rdquo;
          </p>
          <p className="text-xs text-[var(--text-secondary)]">
            Try searching for Account, Privacy, Notifications, Themes, Data Saver, or Log out.
          </p>
          <Button variant="secondary" size="sm" onClick={() => setSearchQuery('')}>
            Clear Search
          </Button>
        </Card>
      ) : (
        groupsMeta.map((group) => {
          const groupItems = filteredByGroup.get(group.id);
          if (!groupItems || groupItems.length === 0) return null;

          return (
            <Card key={group.id} padding="md" className="space-y-3">
              <div className="px-1">
                <h4 className="text-sm font-extrabold text-[var(--text-primary)]">
                  {group.title}
                </h4>
                <p className="text-xs text-[var(--text-secondary)]">{group.subtitle}</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {groupItems.map((item) => {
                  if (item.kind === 'custom' && item.customRender) {
                    return (
                      <div key={item.id} className="sm:col-span-2">
                        {item.customRender}
                      </div>
                    );
                  }

                  if (item.kind === 'toggle') {
                    const checked = Boolean(item.checked);
                    return (
                      <div
                        key={item.id}
                        className="p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${item.iconBg}`}
                          >
                            {item.icon}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)]">
                                {item.title}
                              </span>
                              {item.badge && (
                                <Badge variant={checked ? 'accent' : 'default'}>
                                  {item.badge}
                                </Badge>
                              )}
                            </div>
                            <span className="text-[11px] sm:text-xs text-[var(--text-secondary)] block leading-snug">
                              {item.subtitle}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={checked}
                          aria-label={item.title}
                          onClick={() => item.onToggle?.(!checked)}
                          className={`relative inline-flex h-7 w-13 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 wl-pressable ${
                            checked
                              ? 'bg-[var(--accent-primary)]'
                              : 'bg-stone-300 dark:bg-stone-600'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow transition duration-200 ${
                              checked ? 'translate-x-6' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  }

                  const isDanger = item.kind === 'danger';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={isDanger && isLoggingOut}
                      onClick={item.onClick}
                      className={`min-h-[56px] p-3.5 rounded-2xl border flex items-center justify-between gap-3 transition text-left cursor-pointer wl-pressable disabled:opacity-50 ${
                        isDanger
                          ? 'bg-rose-500/10 hover:bg-rose-500/15 border-rose-500/30'
                          : 'bg-[var(--bg-subtle)] hover:border-[var(--accent-primary)]/40 border-[var(--border-hairline)]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${item.iconBg}`}
                        >
                          {item.icon}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`text-xs sm:text-sm font-extrabold block ${
                                isDanger
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-[var(--text-primary)]'
                              }`}
                            >
                              {item.title}
                            </span>
                            {item.badge && <Badge variant="accent">{item.badge}</Badge>}
                          </div>
                          <span
                            className={`text-[11px] sm:text-xs block leading-snug ${
                              isDanger
                                ? 'text-rose-600/80 dark:text-rose-300/80'
                                : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {item.subtitle}
                          </span>
                        </div>
                      </div>
                      <ChevronRight
                        size={16}
                        className={isDanger ? 'text-rose-500 shrink-0' : 'text-[var(--text-secondary)] shrink-0'}
                      />
                    </button>
                  );
                })}
              </div>
            </Card>
          );
        })
      )}

      {/* Report a Problem / Send Feedback Modal */}
      <Modal
        isOpen={isFeedbackOpen}
        onClose={() => setIsFeedbackOpen(false)}
        title={isSw ? 'Ripoti Tatizo au Tuma Maoni' : 'Report a Problem / Send Feedback'}
        description={
          isSw
            ? 'Ujumbe wako unaenda moja kwa moja kwenye dawati la wasimamizi wa WaveLink.'
            : 'Your report goes straight to the WaveLink Admin Console so we can review and fix it.'
        }
        size="md"
      >
        <form onSubmit={handleSubmitFeedback} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setFeedbackType('bug')}
              className={`min-h-[44px] rounded-xl border text-xs sm:text-sm font-extrabold transition cursor-pointer ${
                feedbackType === 'bug'
                  ? 'bg-rose-500/15 border-rose-500/40 text-rose-600 dark:text-rose-400'
                  : 'bg-[var(--bg-subtle)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
              }`}
            >
              Report a Problem
            </button>
            <button
              type="button"
              onClick={() => setFeedbackType('feedback')}
              className={`min-h-[44px] rounded-xl border text-xs sm:text-sm font-extrabold transition cursor-pointer ${
                feedbackType === 'feedback'
                  ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)] text-[var(--accent-primary)]'
                  : 'bg-[var(--bg-subtle)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
              }`}
            >
              Send Feedback
            </button>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="wl-feedback-area"
              className="block text-xs font-extrabold text-[var(--text-primary)]"
            >
              Area
            </label>
            <select
              id="wl-feedback-area"
              value={feedbackCategory}
              onChange={(e) => setFeedbackCategory(e.target.value as UpgradeCategory)}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)]"
            >
              <option value="ui_ux_design">Design &amp; Navigation</option>
              <option value="chat_messaging">Messages &amp; Chat</option>
              <option value="video_reels">Explore &amp; Video Reels</option>
              <option value="social_features">Feed, Posts &amp; Profile</option>
              <option value="calling">Voice &amp; Video Calls</option>
              <option value="performance_speed">Speed &amp; Performance</option>
              <option value="safety_moderation">Safety &amp; Privacy</option>
            </select>
          </div>

          <Input
            label="Short summary"
            value={feedbackSubject}
            onChange={(e) => setFeedbackSubject(e.target.value)}
            placeholder={feedbackType === 'bug' ? 'e.g. Video paused on Explore' : 'e.g. Idea for weekly challenges'}
            maxLength={90}
          />

          <Textarea
            label="Details"
            required
            rows={4}
            value={feedbackMessage}
            onChange={(e) => setFeedbackMessage(e.target.value)}
            placeholder="Tell us what happened or what you'd like to see improved..."
            maxLength={1000}
          />

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsFeedbackOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={submittingFeedback}
              disabled={!feedbackMessage.trim()}
              leftIcon={<CheckCircle2 size={15} />}
            >
              Submit to Admin
            </Button>
          </div>
        </form>
      </Modal>

      {/* Log Out Confirmation Modal */}
      <Modal
        isOpen={isLogoutConfirmOpen}
        onClose={() => setIsLogoutConfirmOpen(false)}
        title={isSw ? 'Unataka kutoka?' : 'Log out of WaveLink?'}
        description={
          isSw
            ? 'Unaweza kuingia tena wakati wowote ukitumia akaunti yako.'
            : 'Your posts, chats, and settings stay safely saved. You can sign back in anytime.'
        }
        size="sm"
      >
        <div className="space-y-4">
          <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center gap-2.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
            <AlertTriangle size={16} className="shrink-0" />
            <span>Make sure any active video uploads have finished before signing out.</span>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsLogoutConfirmOpen(false)}
            >
              Stay Signed In
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={isLoggingOut}
              leftIcon={<LogOut size={15} />}
              onClick={async () => {
                setIsLogoutConfirmOpen(false);
                await onConfirmLogOut();
              }}
            >
              Log Out
            </Button>
          </div>
        </div>
      </Modal>

      {/* Legal Modal (Community Guidelines / Terms / Privacy Policy) */}
      <LegalModal
        isOpen={Boolean(legalDoc)}
        initialDoc={legalDoc || 'guidelines'}
        onClose={() => setLegalDoc(null)}
      />
    </div>
  );
};
