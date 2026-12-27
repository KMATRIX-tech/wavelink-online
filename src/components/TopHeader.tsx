import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { SantaHatIcon } from './ChristmasDecorations';
import { useDataSaver } from '../services/dataSaverService';
import { useAfricanRegion, AFRICAN_COUNTRIES, KANGA_PATTERN_FRAMES } from '../utils/africanCultureConfig';
import {
  fetchChallengesCached,
  getActiveChallengeFromList,
  getChallengeNormalizedStatus,
} from '../services/challengesService';
import { ActiveTab, AfricanCountryCode } from '../types';
import { getAvatar } from '../firebase';
import { triggerHaptic } from '../utils/haptics';
import {
  Waves,
  Sparkles,
  Mic,
  UserPlus,
  Search,
  Check,
  Zap,
  HelpCircle,
  Compass,
  LogOut,
  Trophy,
  Settings,
  Globe,
  ChevronRight,
  ChevronDown,
  ArrowLeft,
  BatteryCharging,
  User,
  Flame,
  Sun,
  Moon,
} from 'lucide-react';
import { inviteFriends } from '../utils/share.js';
import { GlobalSearchBar } from './GlobalSearchBar';
import { Avatar } from './Avatar';
import { NotificationsPopover } from './NotificationsPopover';

interface TopHeaderProps {
  activeTab: ActiveTab;
  onOpenMobileMenu?: () => void;
  onNavigateTab?: (tab: ActiveTab) => void;
  onStartChat?: (userId: string) => void;
  onSelectHashtag?: (hashtag: string) => void;
  onOpenWelink?: (mode?: 'chat' | 'image' | 'voice') => void;
  hasUnreadNotifications?: boolean;
  unreadNotificationCount?: number;
}

export const TopHeader: React.FC<TopHeaderProps> = ({
  activeTab,
  onNavigateTab,
  onStartChat,
  onSelectHashtag,
  onOpenWelink,
  hasUnreadNotifications = false,
  unreadNotificationCount = 0
}) => {
  const { currentUser, userProfile, updateUserProfile, signOut } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  const { isLiteMode, setLiteMode, isDarkTheme, toggleTheme } = useTheme();
  const { enabled: isDataSaverOn, setEnabled: toggleDataSaver } = useDataSaver();
  const { countryMeta, setCountryCode, patternFrame } = useAfricanRegion(userProfile);

  const activeFrameClass =
    KANGA_PATTERN_FRAMES.find((f) => f.id === patternFrame)?.cssClass || '';

  const [isAvatarMenuOpen, setIsAvatarMenuOpen] = useState(false);
  const [isLangExpanded, setIsLangExpanded] = useState(false);
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const [hasUnjoinedActiveChallenge, setHasUnjoinedActiveChallenge] = useState(false);

  const avatarMenuRef = useRef<HTMLDivElement>(null);

  // Check cached challenges once on mount (uses 5-min cache, 0 real-time listeners)
  useEffect(() => {
    if (!currentUser?.uid) {
      setHasUnjoinedActiveChallenge(false);
      return;
    }
    let mounted = true;
    const evaluateActiveChallengeDot = async () => {
      try {
        const list = await fetchChallengesCached(false);
        if (!mounted) return;
        const active = getActiveChallengeFromList(list);
        if (!active) {
          setHasUnjoinedActiveChallenge(false);
          return;
        }
        const st = getChallengeNormalizedStatus(active);
        if (st !== 'open' && st !== 'voting') {
          setHasUnjoinedActiveChallenge(false);
          return;
        }
        const joinedKey = `wavelink_joined_challenge_${currentUser.uid}_${active.id}`;
        const alreadyJoined = localStorage.getItem(joinedKey) === '1';
        setHasUnjoinedActiveChallenge(!alreadyJoined);
      } catch {
        // non-fatal
      }
    };
    void evaluateActiveChallengeDot();

    const handleChallengeJoined = () => setHasUnjoinedActiveChallenge(false);
    window.addEventListener('wavelink:challenge-joined', handleChallengeJoined);
    return () => {
      mounted = false;
      window.removeEventListener('wavelink:challenge-joined', handleChallengeJoined);
    };
  }, [currentUser?.uid]);

  // Close avatar menu on outside click or Escape; close full-screen mobile search on Escape
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (avatarMenuRef.current && !avatarMenuRef.current.contains(target)) {
        setIsAvatarMenuOpen(false);
        setIsLangExpanded(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isMobileSearchOpen) setIsMobileSearchOpen(false);
        if (isAvatarMenuOpen) {
          setIsAvatarMenuOpen(false);
          setIsLangExpanded(false);
        }
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMobileSearchOpen, isAvatarMenuOpen]);

  // Lock body scroll while full-screen mobile search screen is open
  useEffect(() => {
    if (!isMobileSearchOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isMobileSearchOpen]);

  const pointsCount = (userProfile?.wavePoints ?? 15).toLocaleString();
  const isChallengesActive = activeTab === 'trending';
  const isHomeDark = activeTab === 'feed';
  const isSw = language === 'sw';
  const { isChristmasTheme } = useTheme();

  return (
    <>
      <header
        className={`sticky top-0 z-30 w-full border-b safe-area-top ${
          isHomeDark
            ? 'wavelink-header-home-dark bg-[#090B10] border-white/10 text-white'
            : 'bg-[var(--bg-surface)] border-[var(--border-hairline)]'
        } ${isChristmasTheme ? 'christmas-header-lights' : ''}`}
      >
        <div className="w-full max-w-7xl mx-auto px-3 md:px-6 lg:px-8">
          {/* ONE clean row: 56px (h-14) on mobile, 64px (h-16) on desktop */}
          <div className="flex items-center justify-between h-14 md:h-16 gap-2 md:gap-4 min-w-0">
            {/* Left: Logo & Brand Wordmark (never shrinks or wraps) */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('tab');
                onNavigateTab?.('feed');
              }}
              className="flex items-center gap-2 cursor-pointer select-none shrink-0 min-h-[44px] pr-1 rounded-xl focus-visible:outline-2"
              aria-label="Kelyx Home"
            >
              <span
                className={`w-8 h-8 rounded-xl text-white flex items-center justify-center shrink-0 ${
                  isChristmasTheme
                    ? 'bg-[#B3122A]'
                    : isHomeDark
                    ? 'bg-[#F97316]'
                    : 'bg-[#2563EB] shadow-xs'
                }`}
              >
                <Waves size={18} />
              </span>
              <span className="font-extrabold text-base md:text-lg tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0 flex items-center">
                <span className="relative inline-block">
                  {isChristmasTheme && (
                    <SantaHatIcon className="absolute -top-2.5 -left-1.5 -rotate-12" />
                  )}
                  Ke
                </span>
                <span
                  className={
                    isChristmasTheme
                      ? 'text-[#F5C542]'
                      : isHomeDark
                      ? 'text-[#FB923C]'
                      : 'text-[#2563EB]'
                  }
                >
                  lyx
                </span>
              </span>
            </button>

            {/* Right-aligned Search Box on Desktop Home, centered elsewhere */}
            <div
              className={`hidden md:block min-w-0 ${
                isHomeDark ? 'ml-auto w-full max-w-xs lg:max-w-sm' : 'flex-1 max-w-md lg:max-w-lg'
              }`}
            >
              <GlobalSearchBar
                onNavigateTab={(tab) => onNavigateTab?.(tab)}
                onStartChat={(uid) => onStartChat?.(uid)}
                onSelectHashtag={(tag) => onSelectHashtag?.(tag)}
              />
            </div>

            {/* Right Cluster:
                Mobile (<768px): EXACTLY 4 × 44px icons (Search, Challenges, Notifications, Avatar) — zero shrink/wrap/overlap at 360px & 390px.
                Desktop (>=768px): Challenges, Notifications, Avatar Menu. */}
            <div className="flex items-center gap-1 md:gap-2 shrink-0">
              {/* 1. Mobile Search Icon (44×44px) -> opens full search screen */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setIsAvatarMenuOpen(false);
                  setIsMobileSearchOpen(true);
                }}
                className={`md:hidden w-11 h-11 min-w-[44px] min-h-[44px] bg-[var(--bg-subtle)] hover:opacity-90 text-[var(--text-primary)] border border-[var(--border-hairline)] flex items-center justify-center wl-pressable cursor-pointer shrink-0 ${
                  isHomeDark ? 'rounded-full' : 'rounded-xl'
                }`}
                title={t('search.placeholder') || 'Search'}
                aria-label="Open search"
              >
                <Search size={20} />
              </button>

              {/* 2. Challenges Trophy Button (44×44px on mobile, roomy pill on lg+) */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('tab');
                  onNavigateTab?.('trending');
                }}
                className={`relative w-11 h-11 lg:w-auto min-w-[44px] min-h-[44px] lg:px-3 border text-xs font-extrabold flex items-center justify-center gap-1.5 wl-pressable cursor-pointer shrink-0 ${
                  isHomeDark ? 'rounded-full' : 'rounded-xl'
                } ${
                  isChallengesActive
                    ? 'bg-amber-500 text-white border-amber-500'
                    : isHomeDark
                    ? 'bg-[var(--bg-subtle)] text-amber-400 border-[var(--border-hairline)] hover:opacity-90'
                    : 'bg-[var(--bg-subtle)] text-amber-600 dark:text-amber-400 border-[var(--border-hairline)] hover:opacity-90'
                }`}
                title={isSw ? 'Mashindano (Challenges)' : 'Challenges'}
                aria-label={isSw ? 'Mashindano (Challenges)' : 'Challenges'}
              >
                <Trophy size={20} className="shrink-0" />
                <span className="hidden lg:inline text-xs font-extrabold whitespace-nowrap">
                  {isSw ? 'Mashindano' : 'Challenges'}
                </span>
                {hasUnjoinedActiveChallenge && (
                  <span
                    aria-label="Active challenge available"
                    className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-[var(--bg-surface)]"
                  />
                )}
              </button>

              {/* 3. Notifications Bell with Unread Count (44×44px) */}
              <div className="shrink-0">
                <NotificationsPopover
                  onNavigateTab={onNavigateTab}
                  onStartChat={onStartChat}
                  hasUnreadNotifications={hasUnreadNotifications}
                  unreadNotificationCount={unreadNotificationCount}
                />
              </div>

              {/* 4. My Avatar (44×44px) -> opens clean Account Menu (Points, Language, Help, Settings, Log Out) */}
              {currentUser && (
                <div className="relative shrink-0" ref={avatarMenuRef}>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setIsAvatarMenuOpen((prev) => !prev);
                      setIsLangExpanded(false);
                    }}
                    className={`relative w-11 h-11 min-w-[44px] min-h-[44px] rounded-full focus:outline-none ring-2 transition shrink-0 flex items-center justify-center cursor-pointer ${
                      isAvatarMenuOpen
                        ? 'ring-[var(--accent-primary,#2563EB)]'
                        : 'ring-transparent hover:ring-[var(--accent-primary,#2563EB)]/30'
                    } ${activeFrameClass}`}
                    title={userProfile?.displayName || 'Account menu'}
                    aria-label="Account menu"
                    aria-expanded={isAvatarMenuOpen}
                    aria-haspopup="menu"
                  >
                    <Avatar
                      uid={currentUser.uid}
                      src={getAvatar(userProfile || currentUser)}
                      alt="My profile"
                      fallbackName={userProfile?.displayName || currentUser.displayName || 'Waver'}
                      size={36}
                      showStatus={true}
                      onlyWhenVisible={false}
                      targetProfile={userProfile}
                      ringClassName="border border-[var(--border-hairline)]"
                    />
                  </button>

                  {/* Avatar Account Dropdown Menu */}
                  {isAvatarMenuOpen && (
                    <div
                      role="menu"
                      aria-label="Account menu"
                      className="absolute right-0 top-full mt-2 w-[min(19rem,calc(100vw-1.5rem))] rounded-2xl bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)] shadow-[var(--shadow-xl)] p-2 z-50 wl-modal-enter space-y-1 max-h-[80dvh] overflow-y-auto overscroll-contain"
                    >
                      {/* Profile Summary + Points */}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsAvatarMenuOpen(false);
                          try {
                            localStorage.removeItem('wavelink_settings_initial_section');
                          } catch {}
                          window.dispatchEvent(new CustomEvent('wavelink:open-profile-home'));
                          onNavigateTab?.('settings');
                        }}
                        className="w-full p-2.5 rounded-xl bg-[var(--bg-subtle)] hover:opacity-95 text-left flex items-center gap-3 transition cursor-pointer"
                      >
                        <Avatar
                          uid={currentUser.uid}
                          src={getAvatar(userProfile || currentUser)}
                          alt={userProfile?.displayName || 'Profile'}
                          fallbackName={userProfile?.displayName || 'Waver'}
                          size={40}
                          targetProfile={userProfile}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-extrabold text-[var(--text-primary)] truncate">
                            {userProfile?.displayName || currentUser.displayName || 'WaveLink Member'}
                          </p>
                          <p className="text-xs text-[var(--text-secondary)] truncate">
                            {userProfile?.username || currentUser.email || 'View profile'}
                          </p>
                        </div>
                        <ChevronRight size={16} className="text-[var(--text-secondary)] shrink-0" />
                      </button>

                      {/* WavePoints Row */}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsAvatarMenuOpen(false);
                          try {
                            localStorage.removeItem('wavelink_settings_initial_section');
                          } catch {}
                          window.dispatchEvent(new CustomEvent('wavelink:open-profile-home'));
                          onNavigateTab?.('settings');
                        }}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 text-left transition cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                            <Sparkles size={16} />
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-[var(--text-primary)]">
                              {isSw ? 'Pointi za Wave' : 'WavePoints'}
                            </p>
                            <p className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1">
                              <Flame size={11} className="text-orange-500" />
                              <span className="tabular-nums font-bold">{pointsCount} pts</span>
                            </p>
                          </div>
                        </div>
                        <span className="text-xs font-extrabold tabular-nums text-amber-600 dark:text-amber-400 shrink-0">
                          {pointsCount}
                        </span>
                      </button>

                      {/* Language & Country Accordion */}
                      <div className="rounded-xl overflow-hidden">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => setIsLangExpanded((prev) => !prev)}
                          aria-expanded={isLangExpanded}
                          className="w-full min-h-[44px] px-3 py-2 rounded-xl hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 text-left transition cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-8 h-8 rounded-lg bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                              <Globe size={16} />
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-extrabold text-[var(--text-primary)]">
                                {isSw ? 'Lugha na Nchi' : 'Language & Country'}
                              </p>
                              <p className="text-[11px] text-[var(--text-secondary)] truncate">
                                {countryMeta.flag} {isSw ? 'Kiswahili' : 'English'} · {countryMeta.defaultCurrency}
                              </p>
                            </div>
                          </div>
                          <ChevronDown
                            size={16}
                            className={`text-[var(--text-secondary)] shrink-0 transition-transform ${
                              isLangExpanded ? 'rotate-180' : ''
                            }`}
                          />
                        </button>

                        {isLangExpanded && (
                          <div className="px-2.5 pb-2.5 pt-1 space-y-2.5 bg-[var(--bg-subtle)]/60 rounded-xl mt-1">
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setLanguage('en');
                                  updateUserProfile({ language: 'en' }).catch(() => {});
                                }}
                                className={`min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 cursor-pointer ${
                                  language === 'en'
                                    ? 'bg-[#2563EB] text-white'
                                    : 'bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)]'
                                }`}
                              >
                                {language === 'en' && <Check size={13} />}
                                <span>English</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setLanguage('sw');
                                  updateUserProfile({ language: 'sw' }).catch(() => {});
                                }}
                                className={`min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 cursor-pointer ${
                                  language === 'sw'
                                    ? 'bg-[#0D9488] text-white'
                                    : 'bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-hairline)]'
                                }`}
                              >
                                {language === 'sw' && <Check size={13} />}
                                <span>Kiswahili</span>
                              </button>
                            </div>
                            <div className="max-h-36 overflow-y-auto space-y-1 pr-0.5">
                              {AFRICAN_COUNTRIES.map((c) => {
                                const isSelected = c.code === countryMeta.code;
                                return (
                                  <button
                                    key={c.code}
                                    type="button"
                                    onClick={() => {
                                      setCountryCode(c.code as AfricanCountryCode);
                                      updateUserProfile({
                                        countryCode: c.code,
                                        preferredCurrency: c.defaultCurrency
                                      }).catch(() => {});
                                    }}
                                    className={`w-full min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between cursor-pointer ${
                                      isSelected
                                        ? 'bg-teal-500/15 text-[#0D9488] font-bold'
                                        : 'hover:bg-[var(--bg-surface)] text-[var(--text-primary)]'
                                    }`}
                                  >
                                    <span className="flex items-center gap-2 truncate">
                                      <span>{c.flag}</span>
                                      <span className="truncate">{isSw ? c.nameSw : c.nameEn}</span>
                                    </span>
                                    <span className="text-[10px] font-mono text-[var(--text-secondary)]">
                                      {c.defaultCurrency}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Settings */}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsAvatarMenuOpen(false);
                          try {
                            localStorage.setItem('wavelink_settings_initial_section', 'hub');
                          } catch {}
                          window.dispatchEvent(new CustomEvent('wavelink:open-settings-hub'));
                          onNavigateTab?.('settings');
                        }}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl hover:bg-[var(--bg-subtle)] flex items-center gap-2.5 text-left text-xs font-extrabold text-[var(--text-primary)] transition cursor-pointer"
                      >
                        <span className="w-8 h-8 rounded-lg bg-blue-500/15 text-[#2563EB] flex items-center justify-center shrink-0">
                          <Settings size={16} />
                        </span>
                        <span>{isSw ? 'Mipangilio (Settings)' : 'Settings'}</span>
                      </button>

                      {/* Help & Tour */}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsAvatarMenuOpen(false);
                          window.dispatchEvent(new CustomEvent('wavelink:open-help'));
                        }}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl hover:bg-[var(--bg-subtle)] flex items-center gap-2.5 text-left text-xs font-extrabold text-[var(--text-primary)] transition cursor-pointer"
                      >
                        <span className="w-8 h-8 rounded-lg bg-teal-500/15 text-[#0D9488] flex items-center justify-center shrink-0">
                          <HelpCircle size={16} />
                        </span>
                        <span>{isSw ? 'Msaada (Help)' : 'Help & Support'}</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsAvatarMenuOpen(false);
                          window.dispatchEvent(new CustomEvent('wavelink:open-tour'));
                        }}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl hover:bg-[var(--bg-subtle)] flex items-center gap-2.5 text-left text-xs font-extrabold text-[var(--text-primary)] transition cursor-pointer"
                      >
                        <span className="w-8 h-8 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                          <Compass size={16} />
                        </span>
                        <span>{isSw ? 'Ziara ya Haraka' : 'Quick Tour'}</span>
                      </button>

                      {/* Quick Toggles: Light/Dark Theme, Lite Mode & Data Saver */}
                      <div className="pt-1 mt-1 border-t border-[var(--border-hairline)] space-y-1">
                        <button
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={isDarkTheme}
                          onClick={() => {
                            triggerHaptic('light');
                            toggleTheme();
                          }}
                          className="w-full min-h-[44px] px-3 py-2 rounded-xl hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 text-left text-xs font-extrabold text-[var(--text-primary)] cursor-pointer"
                        >
                          <span className="flex items-center gap-2.5">
                            <span
                              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                isDarkTheme
                                  ? 'bg-indigo-500/20 text-indigo-400'
                                  : 'bg-amber-500/15 text-amber-600'
                              }`}
                            >
                              {isDarkTheme ? <Moon size={16} /> : <Sun size={16} />}
                            </span>
                            <span>
                              {isSw
                                ? isDarkTheme
                                  ? 'Mandhari: Giza (Dark)'
                                  : 'Mandhari: Mwanga (Light)'
                                : isDarkTheme
                                ? 'Theme: Dark Mode'
                                : 'Theme: Light Mode'}
                            </span>
                          </span>
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                              isDarkTheme
                                ? 'bg-indigo-500/20 text-indigo-300'
                                : 'bg-amber-500/15 text-amber-700'
                            }`}
                          >
                            {isDarkTheme ? 'DARK' : 'LIGHT'}
                          </span>
                        </button>

                        <button
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={isLiteMode}
                          onClick={() => setLiteMode(!isLiteMode)}
                          className="w-full min-h-[44px] px-3 py-2 rounded-xl hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 text-left text-xs font-extrabold text-[var(--text-primary)] cursor-pointer"
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                              <BatteryCharging size={16} />
                            </span>
                            <span>{isSw ? 'Hali Nyepesi (Lite)' : 'Lite Mode'}</span>
                          </span>
                          <span
                            className={`text-[11px] font-bold ${
                              isLiteMode ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {isLiteMode ? 'ON' : 'OFF'}
                          </span>
                        </button>

                        <button
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={isDataSaverOn}
                          onClick={() => {
                            const next = !isDataSaverOn;
                            toggleDataSaver(next);
                            updateUserProfile({ dataSaverEnabled: next }).catch(() => {});
                          }}
                          className="w-full min-h-[44px] px-3 py-2 rounded-xl hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 text-left text-xs font-extrabold text-[var(--text-primary)] cursor-pointer"
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="w-8 h-8 rounded-lg bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                              <Zap size={16} />
                            </span>
                            <span>{isSw ? 'Okoa Data (720p)' : 'Data saver (720p)'}</span>
                          </span>
                          <span
                            className={`text-[11px] font-bold ${
                              isDataSaverOn ? 'text-teal-600 dark:text-teal-400' : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {isDataSaverOn ? 'ON' : 'OFF'}
                          </span>
                        </button>
                      </div>

                      {/* WELINK AI, Live Talk & Invite Friends */}
                      <div className="pt-1 mt-1 border-t border-[var(--border-hairline)] space-y-1">
                        {onOpenWelink && (
                          <>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setIsAvatarMenuOpen(false);
                                onOpenWelink('voice');
                              }}
                              className="w-full min-h-[44px] px-3 py-2 rounded-xl hover:bg-[var(--bg-subtle)] flex items-center gap-2.5 text-left text-xs font-extrabold text-[var(--text-primary)] cursor-pointer"
                            >
                              <span className="w-8 h-8 rounded-lg bg-teal-500/15 text-[#0D9488] flex items-center justify-center shrink-0">
                                <Mic size={16} />
                              </span>
                              <span>{t('header.liveTalk')}</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setIsAvatarMenuOpen(false);
                                onOpenWelink('chat');
                              }}
                              className="w-full min-h-[44px] px-3 py-2 rounded-xl hover:bg-[var(--bg-subtle)] flex items-center gap-2.5 text-left text-xs font-extrabold text-[var(--text-primary)] cursor-pointer"
                            >
                              <span className="w-8 h-8 rounded-lg bg-blue-500/15 text-[#2563EB] flex items-center justify-center shrink-0">
                                <Sparkles size={16} />
                              </span>
                              <span>{t('header.welinkAi')}</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setIsAvatarMenuOpen(false);
                            inviteFriends();
                          }}
                          className="w-full min-h-[44px] px-3 py-2 rounded-xl hover:bg-[var(--bg-subtle)] flex items-center gap-2.5 text-left text-xs font-extrabold text-[var(--text-primary)] cursor-pointer"
                        >
                          <span className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                            <UserPlus size={16} />
                          </span>
                          <span>{t('nav.inviteFriends')}</span>
                        </button>
                      </div>

                      {/* Log Out */}
                      <div className="pt-1 mt-1 border-t border-[var(--border-hairline)]">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            triggerHaptic('light');
                            setIsAvatarMenuOpen(false);
                            void signOut();
                          }}
                          className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-left text-xs font-extrabold text-rose-600 dark:text-rose-400 flex items-center gap-2.5 transition cursor-pointer"
                        >
                          <span className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
                            <LogOut size={16} />
                          </span>
                          <span>{isSw ? 'Toka (Log Out)' : 'Log Out'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Full-Screen Search Overlay (Opened by tapping the 44px Search icon on mobile) */}
      {isMobileSearchOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Search WaveLink"
          className="md:hidden fixed inset-0 z-[80] bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col safe-area-top safe-area-bottom wl-page-enter"
        >
          <div className="flex items-center gap-2 px-3 h-14 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] shrink-0">
            <button
              type="button"
              onClick={() => setIsMobileSearchOpen(false)}
              aria-label="Close search"
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] shrink-0 cursor-pointer"
            >
              <ArrowLeft size={20} />
            </button>
            <div className="flex-1 min-w-0">
              <GlobalSearchBar
                onNavigateTab={(tab) => {
                  setIsMobileSearchOpen(false);
                  onNavigateTab?.(tab);
                }}
                onStartChat={(uid) => {
                  setIsMobileSearchOpen(false);
                  onStartChat?.(uid);
                }}
                onSelectHashtag={(tag) => {
                  setIsMobileSearchOpen(false);
                  onSelectHashtag?.(tag);
                }}
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-5 space-y-5">
            <div>
              <p className="text-xs font-bold text-[var(--text-secondary)] mb-2.5">
                {isSw ? 'Njia za haraka' : 'Quick jump'}
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileSearchOpen(false);
                    onNavigateTab?.('directory');
                  }}
                  className="min-h-[48px] px-3.5 py-3 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] flex items-center gap-2.5 text-left text-xs font-extrabold text-[var(--text-primary)] wl-pressable cursor-pointer"
                >
                  <User size={18} className="text-[#2563EB] shrink-0" />
                  <span>{isSw ? 'Tafuta Watu' : 'Find People'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileSearchOpen(false);
                    onNavigateTab?.('trending');
                  }}
                  className="min-h-[48px] px-3.5 py-3 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] flex items-center gap-2.5 text-left text-xs font-extrabold text-[var(--text-primary)] wl-pressable cursor-pointer"
                >
                  <Trophy size={18} className="text-amber-500 shrink-0" />
                  <span>{isSw ? 'Mashindano' : 'Challenges'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
