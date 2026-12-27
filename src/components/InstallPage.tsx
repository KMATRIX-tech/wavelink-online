import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  MoreVertical,
  PlusSquare,
  Share,
  Share2,
  Smartphone,
  Zap,
  Check
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { KelyxLogo } from './KelyxLogo';
import { ChristmasTreeIcon } from './ChristmasDecorations';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
}

type InstallPlatformInfo = {
  isStandalone: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isIOSSafari: boolean;
  isInAppBrowser: boolean;
  inAppName: string;
};

function detectInstallEnvironment(): InstallPlatformInfo {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      isStandalone: false,
      isIOS: false,
      isAndroid: false,
      isIOSSafari: false,
      isInAppBrowser: false,
      inAppName: ''
    };
  }

  const ua = navigator.userAgent || '';
  const navAny = navigator as Navigator & { standalone?: boolean };

  const isStandalone =
    Boolean(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    navAny.standalone === true;

  const isAndroid = /Android/i.test(ua);
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  let inAppName = '';
  if (/WhatsApp/i.test(ua)) inAppName = 'WhatsApp';
  else if (/FBAN|FBAV|FB_IAB|FBIOS|FB4A/i.test(ua)) inAppName = 'Facebook';
  else if (/Instagram/i.test(ua)) inAppName = 'Instagram';
  else if (/TikTok|musical_ly|BytedanceWebview|ByteLocale/i.test(ua)) inAppName = 'TikTok';
  else if (/Telegram/i.test(ua)) inAppName = 'Telegram';
  else if (/Snapchat/i.test(ua)) inAppName = 'Snapchat';
  else if (/Line\//i.test(ua)) inAppName = 'LINE';
  else if (/Twitter/i.test(ua)) inAppName = 'X';
  else if (isAndroid && /; wv\)/i.test(ua)) inAppName = 'an in-app browser';

  const isInAppBrowser = Boolean(inAppName);

  const isOtherIOSBrowser =
    /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|YaBrowser|Focus/i.test(ua) || isInAppBrowser;
  const isIOSSafari = isIOS && /Safari/i.test(ua) && !isOtherIOSBrowser;

  return {
    isStandalone,
    isIOS,
    isAndroid,
    isIOSSafari,
    isInAppBrowser,
    inAppName
  };
}

function buildChromeIntentUrl(): string {
  if (typeof window === 'undefined') return '/';
  const hostAndPath = `${window.location.host}${window.location.pathname}${window.location.search}`;
  return `intent://${hostAndPath}#Intent;scheme=https;package=com.android.chrome;end`;
}

export const InstallPage: React.FC = () => {
  const { isChristmasTheme } = useTheme();
  const [env, setEnv] = useState<InstallPlatformInfo>(() => detectInstallEnvironment());
  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(null);
  const [hasPrompt, setHasPrompt] = useState(false);
  const [installState, setInstallState] = useState<'idle' | 'installing' | 'installed'>('idle');
  const [shareFeedback, setShareFeedback] = useState<'' | 'copied' | 'shared' | 'error'>('');

  useEffect(() => {
    setEnv(detectInstallEnvironment());

    const mq =
      typeof window !== 'undefined' && window.matchMedia
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    const handleDisplayModeChange = () => {
      setEnv(detectInstallEnvironment());
    };
    if (mq && typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleDisplayModeChange);
    }

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      deferredPromptRef.current = event as BeforeInstallPromptEvent;
      setHasPrompt(true);
    };

    const handleAppInstalled = () => {
      deferredPromptRef.current = null;
      setHasPrompt(false);
      setInstallState('installed');
      setEnv((prev) => ({ ...prev, isStandalone: true }));
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      if (mq && typeof mq.removeEventListener === 'function') {
        mq.removeEventListener('change', handleDisplayModeChange);
      }
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleInstallClick = async () => {
    const promptEvent = deferredPromptRef.current;
    if (!promptEvent || installState === 'installing') return;

    setInstallState('installing');
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === 'accepted') {
        // Keep "Installing..." until appinstalled fires (with a safe fallback if browser omits event)
        window.setTimeout(() => {
          setInstallState((curr) => (curr === 'installing' ? 'installed' : curr));
        }, 6000);
      } else {
        setInstallState('idle');
      }
    } catch {
      setInstallState('idle');
    } finally {
      deferredPromptRef.current = null;
      setHasPrompt(false);
    }
  };

  const handleSharePage = async () => {
    const pageUrl =
      typeof window !== 'undefined' ? `${window.location.origin}/install` : '/install';
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({
          title: 'Install Kelyx',
          text: 'Install Kelyx',
          url: pageUrl
        });
        setShareFeedback('shared');
        window.setTimeout(() => setShareFeedback(''), 2500);
        return;
      }
    } catch (err: any) {
      if (err && err.name === 'AbortError') return;
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pageUrl);
        setShareFeedback('copied');
        window.setTimeout(() => setShareFeedback(''), 2500);
        return;
      }
    } catch {
      // fall through to legacy copy
    }

    try {
      const textarea = document.createElement('textarea');
      textarea.value = pageUrl;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setShareFeedback('copied');
      window.setTimeout(() => setShareFeedback(''), 2500);
    } catch {
      setShareFeedback('error');
      window.setTimeout(() => setShareFeedback(''), 2500);
    }
  };

  const accentBg = isChristmasTheme ? 'bg-[#B3122A] hover:bg-[#991024]' : 'bg-[#F97316] hover:bg-[#EA580C]';
  const accentText = isChristmasTheme ? 'text-[#B3122A] dark:text-[#F5C542]' : 'text-[#F97316]';
  const accentSoftBg = isChristmasTheme
    ? 'bg-[#B3122A]/10 text-[#B3122A] dark:bg-[#F5C542]/15 dark:text-[#F5C542]'
    : 'bg-[#F97316]/10 text-[#F97316]';
  const chromeIntentUrl = buildChromeIntentUrl();

  return (
    <div className="min-h-[100dvh] w-full bg-[var(--bg-canvas,#F8FAFC)] text-[var(--text-primary,#0F172A)] flex flex-col items-center justify-center px-4 py-8 safe-area-top safe-area-bottom font-sans">
      <div className="w-full max-w-sm space-y-5">
        {/* In-app browser warning banner above everything */}
        {env.isInAppBrowser && (
          <div
            role="alert"
            className="rounded-2xl border border-amber-400/60 bg-amber-50 dark:bg-amber-950/60 px-4 py-3.5 text-amber-950 dark:text-amber-100 space-y-2.5"
          >
            <p className="text-sm font-extrabold leading-snug">
              Open this link in Chrome to install
            </p>
            {env.isIOS ? (
              <p className="text-xs font-medium text-amber-900 dark:text-amber-200 leading-relaxed">
                Tap the menu button in {env.inAppName || 'this app'} and choose{' '}
                <span className="font-bold">&ldquo;Open in Safari&rdquo;</span>.
              </p>
            ) : (
              <>
                <p className="text-xs font-medium text-amber-900 dark:text-amber-200 leading-relaxed">
                  {env.inAppName ? `${env.inAppName} blocks app installs.` : 'This browser blocks app installs.'}
                </p>
                <a
                  href={chromeIntentUrl}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition"
                >
                  <ExternalLink size={16} />
                  <span>Open in Chrome</span>
                </a>
              </>
            )}
          </div>
        )}

        {/* Main Install Card */}
        <main className="w-full rounded-3xl bg-[var(--bg-surface,#FFFFFF)] border border-[var(--border-color,#E2E8F0)] px-6 py-8 shadow-sm text-center space-y-6">
          {/* Logo & Title */}
          <div className="flex flex-col items-center">
            <div className="relative mb-4">
              <KelyxLogo size={76} showSantaHat={isChristmasTheme} />
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-[var(--text-primary,#0F172A)] flex items-center justify-center gap-2">
              <span>Install Kelyx</span>
              {isChristmasTheme && <ChristmasTreeIcon size={22} />}
            </h1>
            <p className="text-sm text-[var(--text-secondary,#64748B)] mt-1.5 leading-snug">
              Add Kelyx to your home screen in one tap
            </p>
          </div>

          {/* Primary Action Area */}
          <div className="space-y-3 text-left">
            {installState === 'installed' ? (
              <div className="space-y-3 text-center">
                <div className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 size={18} />
                  <span>Installed! Open Kelyx</span>
                </div>
                <a
                  href="/"
                  className={`w-full min-h-[56px] px-5 rounded-2xl ${accentBg} text-white text-base font-extrabold inline-flex items-center justify-center gap-2 transition`}
                >
                  <span>Open Kelyx</span>
                </a>
              </div>
            ) : env.isStandalone ? (
              <a
                href="/"
                className={`w-full min-h-[56px] px-5 rounded-2xl ${accentBg} text-white text-base font-extrabold inline-flex items-center justify-center gap-2 transition`}
              >
                <span>Open Kelyx</span>
              </a>
            ) : env.isIOS ? (
              env.isIOSSafari ? (
                <div className="rounded-2xl bg-[var(--bg-subtle,#F1F5F9)] border border-[var(--border-color,#E2E8F0)] p-4 space-y-3">
                  <p className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary,#64748B)] text-center">
                    Install on iPhone or iPad
                  </p>
                  <ol className="space-y-2.5 text-sm text-[var(--text-primary,#0F172A)]">
                    <li className="flex items-center gap-3">
                      <span className={`w-7 h-7 rounded-full shrink-0 inline-flex items-center justify-center text-xs font-extrabold ${accentSoftBg}`}>
                        1
                      </span>
                      <span className="inline-flex items-center gap-1.5 flex-wrap">
                        Tap <Share size={15} className={accentText} /> <strong>Share</strong>
                      </span>
                    </li>
                    <li className="flex items-center gap-3">
                      <span className={`w-7 h-7 rounded-full shrink-0 inline-flex items-center justify-center text-xs font-extrabold ${accentSoftBg}`}>
                        2
                      </span>
                      <span className="inline-flex items-center gap-1.5 flex-wrap">
                        Choose <PlusSquare size={15} className={accentText} />{' '}
                        <strong>&ldquo;Add to Home Screen&rdquo;</strong>
                      </span>
                    </li>
                    <li className="flex items-center gap-3">
                      <span className={`w-7 h-7 rounded-full shrink-0 inline-flex items-center justify-center text-xs font-extrabold ${accentSoftBg}`}>
                        3
                      </span>
                      <span>
                        Tap <strong>Add</strong> at the top right
                      </span>
                    </li>
                  </ol>
                </div>
              ) : (
                <div className="rounded-2xl bg-[var(--bg-subtle,#F1F5F9)] border border-[var(--border-color,#E2E8F0)] p-4 text-center space-y-1.5">
                  <p className="text-sm font-extrabold text-[var(--text-primary,#0F172A)]">
                    Open this page in Safari to install
                  </p>
                  <p className="text-xs text-[var(--text-secondary,#64748B)]">
                    Apple only allows adding home screen apps from Safari.
                  </p>
                </div>
              )
            ) : hasPrompt || installState === 'installing' ? (
              <button
                type="button"
                disabled={installState === 'installing'}
                onClick={handleInstallClick}
                className={`w-full min-h-[56px] px-5 rounded-2xl ${accentBg} text-white text-base font-extrabold inline-flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-80`}
              >
                <Download size={20} />
                <span>{installState === 'installing' ? 'Installing...' : 'Install Kelyx'}</span>
              </button>
            ) : (
              <div className="space-y-3">
                <div className="rounded-2xl bg-[var(--bg-subtle,#F1F5F9)] border border-[var(--border-color,#E2E8F0)] p-4 space-y-3">
                  <p className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary,#64748B)] text-center">
                    How to install
                  </p>
                  <ol className="space-y-2.5 text-sm text-[var(--text-primary,#0F172A)]">
                    <li className="flex items-center gap-3">
                      <span className={`w-7 h-7 rounded-full shrink-0 inline-flex items-center justify-center text-xs font-extrabold ${accentSoftBg}`}>
                        1
                      </span>
                      <span className="inline-flex items-center gap-1 flex-wrap">
                        Tap the <MoreVertical size={15} className={accentText} />{' '}
                        <strong>three-dot menu</strong>
                      </span>
                    </li>
                    <li className="flex items-center gap-3">
                      <span className={`w-7 h-7 rounded-full shrink-0 inline-flex items-center justify-center text-xs font-extrabold ${accentSoftBg}`}>
                        2
                      </span>
                      <span>
                        Tap <strong>&ldquo;Install app&rdquo;</strong> or{' '}
                        <strong>&ldquo;Add to Home screen&rdquo;</strong>
                      </span>
                    </li>
                    <li className="flex items-center gap-3">
                      <span className={`w-7 h-7 rounded-full shrink-0 inline-flex items-center justify-center text-xs font-extrabold ${accentSoftBg}`}>
                        3
                      </span>
                      <span>
                        Tap <strong>Install</strong> to confirm
                      </span>
                    </li>
                  </ol>
                </div>
                <a
                  href="/"
                  className="w-full min-h-[44px] px-4 rounded-xl border border-[var(--border-color,#CBD5E1)] text-sm font-bold text-[var(--text-primary,#0F172A)] hover:bg-[var(--bg-subtle,#F1F5F9)] inline-flex items-center justify-center transition"
                >
                  Open Kelyx in browser
                </a>
              </div>
            )}
          </div>

          {/* Three short benefits */}
          <ul className="space-y-2.5 text-left pt-1">
            <li className="flex items-center gap-3 text-sm font-semibold text-[var(--text-primary,#0F172A)]">
              <span className={`w-8 h-8 rounded-xl shrink-0 inline-flex items-center justify-center ${accentSoftBg}`}>
                <Smartphone size={16} />
              </span>
              <span>Opens like a normal app</span>
            </li>
            <li className="flex items-center gap-3 text-sm font-semibold text-[var(--text-primary,#0F172A)]">
              <span className={`w-8 h-8 rounded-xl shrink-0 inline-flex items-center justify-center ${accentSoftBg}`}>
                <Bell size={16} />
              </span>
              <span>Gets your notifications</span>
            </li>
            <li className="flex items-center gap-3 text-sm font-semibold text-[var(--text-primary,#0F172A)]">
              <span className={`w-8 h-8 rounded-xl shrink-0 inline-flex items-center justify-center ${accentSoftBg}`}>
                <Zap size={16} />
              </span>
              <span>Loads fast</span>
            </li>
          </ul>

          {/* Share button */}
          <div className="pt-2 border-t border-[var(--border-color,#E2E8F0)]">
            <button
              type="button"
              onClick={handleSharePage}
              className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold text-[var(--text-secondary,#64748B)] hover:text-[var(--text-primary,#0F172A)] hover:bg-[var(--bg-subtle,#F1F5F9)] inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              {shareFeedback === 'copied' || shareFeedback === 'shared' ? (
                <>
                  <Check size={14} className="text-emerald-500" />
                  <span className="text-emerald-600 dark:text-emerald-400">
                    {shareFeedback === 'copied' ? 'Link copied' : 'Shared'}
                  </span>
                </>
              ) : shareFeedback === 'error' ? (
                <span className="text-rose-500">Could not copy link</span>
              ) : typeof navigator !== 'undefined' && typeof navigator.share === 'function' ? (
                <>
                  <Share2 size={14} />
                  <span>Share this page</span>
                </>
              ) : (
                <>
                  <Copy size={14} />
                  <span>Share this page</span>
                </>
              )}
            </button>
          </div>
        </main>
      </div>
    </div>
  );
};

export default InstallPage;
