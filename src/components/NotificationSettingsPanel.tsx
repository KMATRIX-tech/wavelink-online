import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { UserNotificationSettings } from '../types';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  fetchUserNotificationSettings,
  saveUserNotificationSettings
} from '../services/fcmService';
import {
  checkNotifyServerHealth,
  clearRecentSendResults,
  getOneSignalDiagnostics,
  getRecentSendResults,
  initOneSignal,
  loginOneSignalUser,
  NotifyServerHealthResult,
  OneSignalDiagnostics,
  OneSignalSendLogEntry,
  optOutOneSignalPush,
  requestOneSignalPushPermission,
  resyncOneSignalPermissionAndSubscription,
  sendOneSignalNotifyRequest,
  subscribeToOneSignalStateChanges
} from '../services/oneSignalService';
import { AddToHomeScreenHintCard, PWAInstallButton } from './PWAInstallButton';
import {
  Bell,
  BellOff,
  MessageSquare,
  PhoneCall,
  UserPlus,
  Heart,
  Sparkles,
  Moon,
  Eye,
  EyeOff,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Loader2,
  Smartphone,
  ShieldCheck,
  Send,
  Volume2,
  Info,
  RefreshCw,
  Trophy,
  Megaphone,
  Stethoscope,
  BatteryCharging,
  Trash2,
  Share,
  PlusSquare
} from 'lucide-react';

export const NotificationSettingsPanel: React.FC = () => {
  const { currentUser, userProfile, showGlobalToast } = useAuth();
  const { language, t } = useLanguage();

  const [settings, setSettings] = useState<UserNotificationSettings>(() => ({
    ...DEFAULT_NOTIFICATION_SETTINGS,
    ...(userProfile?.notificationSettings || {})
  }));

  const [diagnostics, setDiagnostics] = useState<OneSignalDiagnostics>(() =>
    getOneSignalDiagnostics(currentUser?.uid)
  );
  const [serverHealth, setServerHealth] = useState<NotifyServerHealthResult | null>(null);
  const [sendHistory, setSendHistory] = useState<OneSignalSendLogEntry[]>(() =>
    getRecentSendResults()
  );

  const [isRechecking, setIsRechecking] = useState(false);
  const [isRequestingPermission, setIsRequestingPermission] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Load notification preference toggles (existing feature; zero new Firestore reads)
  useEffect(() => {
    if (!currentUser?.uid) return;
    let cancelled = false;
    fetchUserNotificationSettings(currentUser.uid, userProfile?.notificationSettings)
      .then((loaded) => {
        if (!cancelled) setSettings(loaded);
      })
      .catch((err) => {
        console.warn('[WaveLink Push] Could not load notification settings:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [currentUser?.uid, userProfile?.notificationSettings]);

  const runDoctorChecks = useCallback(
    async (showMessage = false) => {
      setIsRechecking(true);
      if (showMessage) setStatusFeedback(null);
      try {
        await initOneSignal().catch(() => false);
        if (currentUser?.uid) {
          await loginOneSignalUser(currentUser.uid).catch(() => false);
        }
        await resyncOneSignalPermissionAndSubscription(currentUser?.uid).catch(() => false);
        const [health] = await Promise.all([checkNotifyServerHealth()]);
        const nextDiag = getOneSignalDiagnostics(currentUser?.uid);
        setDiagnostics(nextDiag);
        setServerHealth(health);
        setSendHistory(getRecentSendResults());

        if (showMessage) {
          if (nextDiag.permission === 'denied') {
            setStatusFeedback({
              type: 'error',
              text: 'Notifications are blocked in your browser. Follow the Chrome unblock steps below and tap Re-check.'
            });
          } else if (
            nextDiag.permissionGranted &&
            nextDiag.sdkReady &&
            nextDiag.subscribed &&
            nextDiag.userLinked &&
            health.reachable &&
            health.onesignalConfigured
          ) {
            setStatusFeedback({
              type: 'success',
              text: 'All 5 Notification Doctor checks are green! Ready to receive pushes even when WaveLink is closed.'
            });
          } else if (!nextDiag.appIdConfigured) {
            setStatusFeedback({
              type: 'error',
              text: 'VITE_ONESIGNAL_APP_ID is not configured yet. Add your OneSignal App ID to your environment variables.'
            });
          } else if (!health.reachable) {
            setStatusFeedback({
              type: 'error',
              text: health.error || 'Push server /health could not be reached.'
            });
          } else if (!health.onesignalConfigured) {
            setStatusFeedback({
              type: 'info',
              text: 'Server is reachable, but ONESIGNAL_REST_API_KEY is not configured on the server yet.'
            });
          } else {
            setStatusFeedback({
              type: 'info',
              text: 'Tap "Turn on notifications" above to finish subscribing this device.'
            });
          }
        }
      } finally {
        setIsRechecking(false);
      }
    },
    [currentUser?.uid]
  );

  // Run Notification Doctor check on mount and subscribe to live OneSignal SDK / send-log updates
  useEffect(() => {
    runDoctorChecks(false);
    const unsub = subscribeToOneSignalStateChanges(() => {
      setDiagnostics(getOneSignalDiagnostics(currentUser?.uid));
      setSendHistory(getRecentSendResults());
    });
    return unsub;
  }, [currentUser?.uid, runDoctorChecks]);

  const handleTurnOnNotifications = async () => {
    if (!currentUser) return;
    setIsRequestingPermission(true);
    setStatusFeedback(null);
    try {
      const result = await requestOneSignalPushPermission(currentUser.uid);
      setDiagnostics(getOneSignalDiagnostics(currentUser.uid));
      if (result.success) {
        setStatusFeedback({
          type: 'success',
          text:
            language === 'sw'
              ? 'Arifa za simu zimewashwa kupitia OneSignal!'
              : 'Notifications are now On! Your device is subscribed and linked to your account.'
        });
        showGlobalToast(
          language === 'sw'
            ? 'Arifa zimewashwa kwenye kifaa hiki!'
            : 'Notifications turned on for this device!'
        );
      } else {
        setStatusFeedback({
          type: 'error',
          text: result.error || 'Could not turn on notifications on this device.'
        });
      }
    } catch (err: any) {
      setStatusFeedback({
        type: 'error',
        text: err?.message || String(err) || 'Could not enable notifications.'
      });
    } finally {
      setIsRequestingPermission(false);
    }
  };

  const handleTurnOffNotifications = async () => {
    if (!currentUser) return;
    setIsRequestingPermission(true);
    setStatusFeedback(null);
    try {
      await optOutOneSignalPush();
      setDiagnostics(getOneSignalDiagnostics(currentUser.uid));
      setStatusFeedback({
        type: 'success',
        text:
          language === 'sw'
            ? 'Arifa zimezimwa kwenye kifaa hiki.'
            : 'Push notifications have been turned off on this device.'
      });
      showGlobalToast(
        language === 'sw'
          ? 'Arifa zimezimwa kwenye kifaa hiki.'
          : 'Push notifications turned off for this device.'
      );
    } catch (err: any) {
      setStatusFeedback({
        type: 'error',
        text: `Could not turn off notifications: ${err?.message || String(err)}`
      });
    } finally {
      setIsRequestingPermission(false);
    }
  };

  const handleUpdateSetting = async (patch: Partial<UserNotificationSettings>) => {
    if (!currentUser) return;
    const syncedPatch: Partial<UserNotificationSettings> = { ...patch };
    if (patch.likesAndComments !== undefined) {
      syncedPatch.reactions = patch.likesAndComments;
      syncedPatch.replies = patch.likesAndComments;
    }

    const nextSettings: UserNotificationSettings = {
      ...settings,
      ...syncedPatch,
      timezoneOffsetMinutes: new Date().getTimezoneOffset(),
      updatedAt: new Date().toISOString()
    };
    setSettings(nextSettings);
    setIsSaving(true);
    try {
      await saveUserNotificationSettings(currentUser.uid, nextSettings);
    } catch (err: any) {
      console.error('Failed to save notification settings:', err);
      setStatusFeedback({
        type: 'error',
        text: `Failed to save notification setting: ${err?.message || String(err)}`
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSendRealServerPush = async () => {
    if (!currentUser?.uid) return;
    setIsSendingTest(true);
    setStatusFeedback(null);
    try {
      const subRes = await requestOneSignalPushPermission(currentUser.uid);
      if (!subRes.success) {
        const errText = `Subscription failed: ${subRes.error || 'Permission denied or unsupported'}`;
        setStatusFeedback({ type: 'error', text: errText });
        showGlobalToast(errText);
        return;
      }

      const resp = await sendOneSignalNotifyRequest({
        type: 'test',
        recipientUid: currentUser.uid,
        conversationId: 'notification_doctor'
      });
      setSendHistory(getRecentSendResults());
      if (resp.ok) {
        const successText = `Success (HTTP ${resp.status || 200}): Test push delivered successfully (Recipients: ${resp.recipients ?? 1}).`;
        setStatusFeedback({ type: 'success', text: successText });
        showGlobalToast(successText);
      } else {
        const errText = `Server push failed (HTTP ${resp.status || 500}): ${resp.error || 'Unknown error'}`;
        setStatusFeedback({ type: 'error', text: errText });
        showGlobalToast(errText);
      }
    } catch (err: any) {
      const status = err?.status || 500;
      const errText = `Test Push Error (HTTP ${status}): ${err?.message || String(err)}`;
      setStatusFeedback({ type: 'error', text: errText });
      showGlobalToast(errText);
    } finally {
      setIsSendingTest(false);
      setDiagnostics(getOneSignalDiagnostics(currentUser.uid));
    }
  };

  const statusKind: 'on' | 'blocked' | 'not_set_up' =
    diagnostics.permission === 'denied'
      ? 'blocked'
      : diagnostics.permissionGranted && diagnostics.subscribed
      ? 'on'
      : 'not_set_up';

  const isDeviceSubscribed = statusKind === 'on';
  const likesAndCommentsChecked =
    settings.likesAndComments !== undefined
      ? settings.likesAndComments !== false
      : settings.reactions !== false || settings.replies !== false;

  const statusLabel =
    statusKind === 'on'
      ? 'On'
      : statusKind === 'blocked'
      ? 'Blocked in browser'
      : 'Not set up yet';

  const doctorItems: Array<{
    id: string;
    label: string;
    ok: boolean;
    detail: string;
  }> = [
    {
      id: 'permission',
      label: 'Permission',
      ok: diagnostics.permissionGranted,
      detail:
        diagnostics.permission === 'granted'
          ? 'Allowed by browser'
          : diagnostics.permission === 'denied'
          ? 'Blocked in browser settings'
          : diagnostics.permission === 'unsupported'
          ? diagnostics.isIOS && !diagnostics.isStandalonePWA
            ? 'Install to iPhone Home Screen first'
            : 'Unsupported in this browser'
          : 'Not asked yet — tap "Turn on notifications"'
    },
    {
      id: 'sdk',
      label: 'SDK ready',
      ok: diagnostics.sdkReady,
      detail: diagnostics.sdkReady
        ? `OneSignal v16 active (${diagnostics.appIdPreview})`
        : diagnostics.sdkError || 'Waiting for OneSignal SDK…'
    },
    {
      id: 'subscribed',
      label: 'Subscribed',
      ok: diagnostics.subscribed,
      detail: diagnostics.subscribed
        ? diagnostics.subscriptionId
          ? `Push subscription active (${diagnostics.subscriptionId.slice(0, 10)}…)`
          : 'Opted in to OneSignal Web Push'
        : 'Not subscribed yet'
    },
    {
      id: 'linked',
      label: 'User linked',
      ok: diagnostics.userLinked,
      detail: diagnostics.userLinked
        ? `Linked as ${diagnostics.expectedUid?.slice(0, 10)}…`
        : diagnostics.expectedUid
        ? 'Not linked to your account ID yet'
        : 'Sign in required'
    },
    {
      id: 'server',
      label: 'Server reachable',
      ok: Boolean(serverHealth?.reachable && serverHealth?.onesignalConfigured),
      detail: !serverHealth
        ? 'Checking /health…'
        : !serverHealth.reachable
        ? serverHealth.error || `Unreachable (HTTP ${serverHealth.httpStatus})`
        : !serverHealth.onesignalConfigured
        ? `Reachable (${serverHealth.latencyMs}ms), but ONESIGNAL_REST_API_KEY / App ID missing on server`
        : `Online & configured (${serverHealth.latencyMs}ms)`
    }
  ];

  const categoryItems: Array<{
    key:
      | 'messages'
      | 'calls'
      | 'followers'
      | 'likesAndComments'
      | 'followedPosts'
      | 'dailyWave'
      | 'challenges'
      | 'announcements'
      | 'soundAndVibration';
    label: string;
    desc: string;
    checked: boolean;
    icon: React.ReactNode;
    bg: string;
  }> = [
    {
      key: 'messages',
      label: language === 'sw' ? 'Ujumbe (Messages)' : 'Messages',
      desc:
        language === 'sw'
          ? 'Ujumbe wa moja kwa moja na soga za vikundi'
          : 'Direct messages and group chat alerts',
      checked: settings.messages !== false,
      icon: <MessageSquare size={16} className="text-blue-600" />,
      bg: 'bg-blue-50'
    },
    {
      key: 'calls',
      label: language === 'sw' ? 'Simu (Calls)' : 'Calls',
      desc:
        language === 'sw'
          ? 'Arifa kubwa yenye kitufe cha Pokea (Answer)'
          : 'High-priority incoming video & voice call alerts with Answer button',
      checked: settings.calls !== false,
      icon: <PhoneCall size={16} className="text-emerald-600" />,
      bg: 'bg-emerald-50'
    },
    {
      key: 'followers',
      label: language === 'sw' ? 'Wafuasi Wapya (New followers)' : 'New followers',
      desc:
        language === 'sw'
          ? 'Mtu anapoanza kukufuata kwenye WaveLink'
          : 'When someone starts following your profile',
      checked: settings.followers !== false,
      icon: <UserPlus size={16} className="text-purple-600" />,
      bg: 'bg-purple-50'
    },
    {
      key: 'likesAndComments',
      label: language === 'sw' ? 'Likes na Maoni (Likes & comments)' : 'Likes and comments',
      desc:
        language === 'sw'
          ? 'Likes, mioyo na maoni kwenye machapisho yako'
          : 'Reactions and new comments on your posts',
      checked: likesAndCommentsChecked,
      icon: <Heart size={16} className="text-rose-600" />,
      bg: 'bg-rose-50'
    },
    {
      key: 'followedPosts',
      label:
        language === 'sw'
          ? 'Machapisho mapya kutoka unaowafuata'
          : 'New posts from people I follow',
      desc:
        language === 'sw'
          ? 'Hadi arifa 1 kwa saa kwa kila mbunifu unayemfuata'
          : 'Up to once per hour per creator you follow',
      checked: settings.followedPosts !== false,
      icon: <Sparkles size={16} className="text-amber-600" />,
      bg: 'bg-amber-50'
    },
    {
      key: 'dailyWave',
      label: language === 'sw' ? 'Wimbi la Leo (Today’s Wave)' : "Today's Wave",
      desc:
        language === 'sw'
          ? 'Kikumbusho kimoja chepesi cha swali la leo'
          : 'A gentle reminder for the daily question',
      checked: settings.dailyWave !== false,
      icon: <Sparkles size={16} className="text-sky-600" />,
      bg: 'bg-sky-50'
    },
    {
      key: 'challenges',
      label: language === 'sw' ? 'Mashindano (Challenges)' : 'Weekly Challenges',
      desc:
        language === 'sw'
          ? 'Mwanzo wa mashindano mapya, upigaji kura na washindi'
          : 'New weekly challenges, voting windows and winners',
      checked: settings.challenges !== false,
      icon: <Trophy size={16} className="text-amber-600" />,
      bg: 'bg-amber-50'
    },
    {
      key: 'announcements',
      label: language === 'sw' ? 'Matangazo (Announcements)' : 'Announcements',
      desc:
        language === 'sw'
          ? 'Taarifa muhimu za WaveLink na maboresho mapya'
          : 'Important WaveLink updates and community notices',
      checked: settings.announcements !== false,
      icon: <Megaphone size={16} className="text-indigo-600" />,
      bg: 'bg-indigo-50'
    },
    {
      key: 'soundAndVibration',
      label: language === 'sw' ? 'Sauti na Mtetemo (Sound / vibration)' : 'Sound and vibration',
      desc:
        language === 'sw'
          ? 'Toa sauti au mtetemo wa simu arifa zinapoingia'
          : 'Play notification sound and vibrate device on alert',
      checked: settings.soundAndVibration !== false,
      icon: <Volume2 size={16} className="text-teal-600" />,
      bg: 'bg-teal-50'
    }
  ];

  return (
    <div className="space-y-5">
      {/* Install WaveLink & iPhone Home Screen Prompt */}
      <div className="space-y-2.5">
        <PWAInstallButton variant="full" />
        <AddToHomeScreenHintCard />
      </div>

      {/* 1. OneSignal Device Push Card */}
      <div className="bg-white rounded-2xl border border-stone-200/90 p-5 shadow-xs space-y-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-start gap-3.5 max-w-xl">
            <div
              className={`p-3 rounded-2xl shrink-0 ${
                statusKind === 'on'
                  ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                  : statusKind === 'blocked'
                  ? 'bg-rose-50 text-rose-600 border border-rose-200'
                  : 'bg-blue-50 text-blue-600 border border-blue-200'
              }`}
            >
              {statusKind === 'on' ? (
                <Bell size={22} />
              ) : statusKind === 'blocked' ? (
                <BellOff size={22} />
              ) : (
                <Smartphone size={22} />
              )}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-extrabold text-stone-900">
                  {language === 'sw' ? 'Arifa za Simu (Push Notifications)' : 'Push Notifications'}
                </h3>
                {statusKind === 'on' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold">
                    <CheckCircle2 size={12} />
                    <span>{statusLabel}</span>
                  </span>
                ) : statusKind === 'blocked' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold">
                    <AlertCircle size={12} />
                    <span>{statusLabel}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold">
                    <span>{statusLabel}</span>
                  </span>
                )}
              </div>

              <p className="text-xs sm:text-sm text-stone-600 mt-1 leading-relaxed">
                {t('notif.kind_explanation')}
              </p>
              <p className="text-[11px] text-stone-500 mt-1.5 font-medium">
                Powered by <strong>OneSignal Web Push</strong> • Delivers messages &amp; calls even when WaveLink is closed.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap shrink-0">
            {isDeviceSubscribed ? (
              <button
                type="button"
                onClick={handleTurnOffNotifications}
                disabled={isRequestingPermission}
                className="px-3.5 py-2.5 rounded-xl bg-stone-100 hover:bg-rose-50 text-stone-700 hover:text-rose-600 border border-stone-200 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <BellOff size={14} />
                <span>{t('notif.disable_btn')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleTurnOnNotifications}
                disabled={isRequestingPermission}
                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 shadow-sm transition active:scale-95 cursor-pointer"
              >
                {isRequestingPermission ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>{language === 'sw' ? 'Inawasha...' : 'Enabling...'}</span>
                  </>
                ) : (
                  <>
                    <Bell size={15} />
                    <span>{language === 'sw' ? 'Washa arifa' : 'Enable notifications'}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Short plain Chrome unblock steps + Re-check button when blocked */}
        {statusKind === 'blocked' && (
          <div className="p-4 rounded-xl bg-rose-50/90 border border-rose-200 text-xs text-rose-950 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 font-extrabold text-rose-900">
                <AlertCircle size={15} className="shrink-0 text-rose-600" />
                <span>How to unblock notifications in Chrome:</span>
              </div>
              <button
                type="button"
                onClick={() => runDoctorChecks(true)}
                disabled={isRechecking}
                className="px-3 py-1.5 rounded-lg bg-white hover:bg-rose-100 text-rose-800 border border-rose-300 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <RefreshCw size={13} className={isRechecking ? 'animate-spin' : ''} />
                <span>{isRechecking ? 'Checking...' : 'Re-check'}</span>
              </button>
            </div>
            <ol className="list-decimal pl-5 space-y-1 text-[11px] sm:text-xs text-rose-900 leading-relaxed">
              <li>
                Tap the <strong>site settings / tune (or lock) icon</strong> to the left of the website address in Chrome.
              </li>
              <li>
                Open <strong>Notifications</strong> (or <strong>Permissions → Notifications</strong>) and change it from <strong>Block</strong> to <strong>Allow</strong>.
              </li>
              <li>
                Tap <strong>Re-check</strong> above, then tap <strong>Turn on notifications</strong>.
              </li>
            </ol>
          </div>
        )}

        {statusFeedback && (
          <div
            className={`p-3 rounded-xl text-xs font-semibold flex items-start gap-2 border ${
              statusFeedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : statusFeedback.type === 'info'
                ? 'bg-blue-50 border-blue-200 text-blue-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            {statusFeedback.type === 'success' ? (
              <CheckCircle2 size={15} className="shrink-0 mt-0.5 text-emerald-600" />
            ) : statusFeedback.type === 'info' ? (
              <Info size={15} className="shrink-0 mt-0.5 text-blue-600" />
            ) : (
              <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-600" />
            )}
            <span className="break-words">{statusFeedback.text}</span>
          </div>
        )}
      </div>

      {/* 2. Notification Doctor */}
      <div className="bg-white rounded-2xl border border-stone-200/90 p-5 shadow-xs space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-100">
              <Stethoscope size={18} />
            </div>
            <div>
              <h4 className="text-sm font-extrabold text-stone-900">Notification Doctor</h4>
              <p className="text-xs text-stone-500">
                Live health check for OneSignal Web Push &amp; your Render push server
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => runDoctorChecks(true)}
              disabled={isRechecking}
              className="px-3 py-2 rounded-xl bg-stone-100 hover:bg-stone-200/80 text-stone-700 border border-stone-200 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <RefreshCw size={13} className={isRechecking ? 'animate-spin' : ''} />
              <span>{isRechecking ? 'Checking...' : 'Re-check'}</span>
            </button>
            <button
              type="button"
              onClick={handleSendRealServerPush}
              disabled={isSendingTest}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs transition active:scale-95 cursor-pointer"
            >
              {isSendingTest ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
              <span>
                {isSendingTest ? 'Sending...' : 'Send me a REAL push through the server'}
              </span>
            </button>
          </div>
        </div>

        {/* 5 Green/Red Status Marks */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {doctorItems.map((item) => (
            <div
              key={item.id}
              className={`p-3 rounded-xl border ${
                item.ok
                  ? 'bg-emerald-50/70 border-emerald-200/90'
                  : 'bg-rose-50/70 border-rose-200/90'
              }`}
            >
              <div className="flex items-center gap-1.5">
                {item.ok ? (
                  <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                ) : (
                  <XCircle size={15} className="text-rose-600 shrink-0" />
                )}
                <span
                  className={`text-xs font-extrabold ${
                    item.ok ? 'text-emerald-900' : 'text-rose-900'
                  }`}
                >
                  {item.label}
                </span>
              </div>
              <p
                className={`text-[11px] mt-1 leading-snug break-words ${
                  item.ok ? 'text-emerald-800/90' : 'text-rose-800/90'
                }`}
              >
                {item.detail}
              </p>
            </div>
          ))}
        </div>

        {/* Last 5 Send Results with Exact Errors */}
        <div className="pt-3 border-t border-stone-100 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-stone-500">
              Last 5 push send results
            </span>
            {sendHistory.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  clearRecentSendResults();
                  setSendHistory([]);
                }}
                className="text-[11px] font-bold text-stone-500 hover:text-rose-600 inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 size={11} />
                <span>Clear log</span>
              </button>
            )}
          </div>

          {sendHistory.length === 0 ? (
            <div className="p-3 rounded-xl bg-stone-50 border border-stone-200/70 text-xs text-stone-500">
              No push attempts recorded on this device yet. Tap{' '}
              <strong>Send me a REAL push through the server</strong> above to test end-to-end delivery.
            </div>
          ) : (
            <div className="space-y-1.5">
              {sendHistory.map((entry) => {
                const fullJsonError = !entry.ok ? entry.rawResponse || entry.detail : undefined;
                return (
                  <div
                    key={entry.id}
                    className={`p-2.5 rounded-xl border text-xs flex items-start justify-between gap-3 ${
                      entry.ok
                        ? 'bg-emerald-50/50 border-emerald-200/80 text-emerald-950'
                        : 'bg-rose-50/60 border-rose-200/80 text-rose-950'
                    }`}
                  >
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      {entry.ok ? (
                        <CheckCircle2 size={14} className="text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle size={14} className="text-rose-600 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap font-bold">
                          <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-black/5">
                            {entry.type}
                          </span>
                          <span>HTTP {entry.httpStatus || 'ERR'}</span>
                          {entry.attempts && entry.attempts > 1 && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                              {entry.attempts} attempts
                            </span>
                          )}
                          {entry.oneSignalId && (
                            <span className="text-[10px] font-mono text-emerald-700 truncate">
                              id: {entry.oneSignalId}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] mt-0.5 break-words opacity-95 font-medium">
                          {entry.ok
                            ? entry.detail || 'Delivered to OneSignal'
                            : entry.error || 'Unknown push error'}
                        </p>
                        {!entry.ok && fullJsonError && (
                          <pre className="mt-1.5 p-2 rounded-lg bg-rose-950/5 border border-rose-200/80 text-[10px] font-mono text-rose-900 whitespace-pre-wrap break-all overflow-x-auto">
                            {fullJsonError}
                          </pre>
                        )}
                      </div>
                    </div>
                    <span className="text-[10px] text-stone-500 shrink-0 whitespace-nowrap">
                      {new Date(entry.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit'
                      })}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 3. Android Battery Help Card & iPhone Home Screen Note */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 text-xs text-emerald-950 space-y-2">
          <div className="flex items-center gap-2 font-extrabold text-emerald-900">
            <BatteryCharging size={16} className="shrink-0 text-emerald-700" />
            <span>Android phones: keep background pushes instant</span>
          </div>
          <p className="text-[11px] text-emerald-900/90 leading-relaxed">
            Some Android phones (Samsung, Tecno, Infinix, Xiaomi, Oppo) pause browser notifications when the app is closed to save battery. Set Battery to <strong>Unrestricted</strong>:
          </p>
          <ol className="list-decimal pl-4 space-y-1 text-[11px] text-emerald-900/90 leading-relaxed">
            <li>
              Open Android <strong>Settings → Apps → Chrome</strong> (and <strong>WaveLink</strong> if installed).
            </li>
            <li>
              Tap <strong>Battery</strong> (or <strong>App battery usage</strong>).
            </li>
            <li>
              Select <strong>Unrestricted</strong> so messages and calls arrive immediately when the app is closed.
            </li>
          </ol>
        </div>

        <div className="p-4 rounded-2xl bg-amber-50/90 border border-amber-200 text-xs text-amber-950 space-y-2">
          <div className="flex items-center gap-2 font-extrabold text-amber-900">
            <Info size={16} className="shrink-0 text-amber-700" />
            <span>iPhone &amp; iPad note (iOS 16.4 or newer)</span>
          </div>
          <p className="text-[11px] text-amber-900/90 leading-relaxed">
            Apple only allows Web Push notifications on iPhone when WaveLink is installed to your <strong>Home Screen</strong> on <strong>iOS 16.4 or newer</strong>:
          </p>
          <ol className="list-decimal pl-4 space-y-1 text-[11px] text-amber-900/90 leading-relaxed">
            <li className="flex items-center gap-1.5">
              <Share size={12} className="shrink-0 text-amber-700" />
              <span>
                Open WaveLink in <strong>Safari</strong> and tap the <strong>Share</strong> button.
              </span>
            </li>
            <li className="flex items-center gap-1.5">
              <PlusSquare size={12} className="shrink-0 text-amber-700" />
              <span>
                Tap <strong>Add to Home Screen</strong>, then open WaveLink from that Home Screen icon and tap <strong>Turn on notifications</strong>.
              </span>
            </li>
          </ol>
        </div>
      </div>

      {/* 4. Master Switch */}
      <div className="bg-white rounded-2xl border border-stone-200/90 p-5 shadow-xs">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`p-2.5 rounded-xl ${
                settings.masterEnabled ? 'bg-blue-600 text-white' : 'bg-stone-100 text-stone-500'
              }`}
            >
              {settings.masterEnabled ? <Bell size={18} /> : <BellOff size={18} />}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-extrabold text-stone-900">
                  {language === 'sw' ? 'Swichi Kuu ya Arifa' : 'Master Notification Switch'}
                </h4>
                {isSaving && (
                  <span className="text-[11px] text-blue-600 font-semibold flex items-center gap-1">
                    <Loader2 size={11} className="animate-spin" />
                    {language === 'sw' ? 'Inahifadhi...' : 'Saving...'}
                  </span>
                )}
              </div>
              <p className="text-xs text-stone-500 mt-0.5">
                {settings.masterEnabled
                  ? language === 'sw'
                    ? 'Aina zote za arifa ulizochagua hapa chini zimewashwa.'
                    : 'All selected notification categories below are active.'
                  : language === 'sw'
                  ? 'Arifa zote zimesitishwa kwenye vifaa vyako.'
                  : 'All push notifications are paused across your devices.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={settings.masterEnabled}
            onClick={() => handleUpdateSetting({ masterEnabled: !settings.masterEnabled })}
            className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
              settings.masterEnabled ? 'bg-blue-600' : 'bg-stone-300'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                settings.masterEnabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </div>

      {/* 5. Per-Category Notification Toggles */}
      <div
        className={`bg-white rounded-2xl border border-stone-200/90 p-5 shadow-xs space-y-4 transition-opacity ${
          settings.masterEnabled ? 'opacity-100' : 'opacity-50 pointer-events-none'
        }`}
      >
        <div>
          <h4 className="text-sm font-extrabold text-stone-900">
            {language === 'sw' ? 'Aina za Arifa' : 'Notification Preferences'}
          </h4>
          <p className="text-xs text-stone-500 mt-0.5">
            {language === 'sw'
              ? 'Chagua ni arifa zipi ungependa kupokea kutoka kwenye seva ya WaveLink.'
              : 'Choose which alerts WaveLink sends to your phone and computer.'}
          </p>
        </div>

        <div className="divide-y divide-stone-100">
          {categoryItems.map((item) => (
            <div
              key={item.key}
              className="py-3.5 first:pt-1 last:pb-1 flex items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className={`p-2 rounded-xl ${item.bg} shrink-0`}>{item.icon}</div>
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold text-stone-900">{item.label}</div>
                  <div className="text-[11px] text-stone-500">{item.desc}</div>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={item.checked}
                onClick={() => handleUpdateSetting({ [item.key]: !item.checked })}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                  item.checked ? 'bg-blue-600' : 'bg-stone-300'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                    item.checked ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* 6. Message Preview Privacy Control */}
      <div
        className={`bg-white rounded-2xl border border-stone-200/90 p-5 shadow-xs space-y-3 transition-opacity ${
          settings.masterEnabled ? 'opacity-100' : 'opacity-50 pointer-events-none'
        }`}
      >
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-50 text-indigo-600">
              {settings.showMessagePreviews ? <Eye size={18} /> : <EyeOff size={18} />}
            </div>
            <div>
              <h4 className="text-sm font-extrabold text-stone-900">
                Show Short Message Previews
              </h4>
              <p className="text-xs text-stone-500 mt-0.5">
                Push alerts always use private fixed labels (&ldquo;New message&rdquo;, &ldquo;Sent a photo&rdquo;, &ldquo;Voice note&rdquo;); this switch controls in-app previews.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={settings.showMessagePreviews}
            onClick={() =>
              handleUpdateSetting({ showMessagePreviews: !settings.showMessagePreviews })
            }
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
              settings.showMessagePreviews ? 'bg-blue-600' : 'bg-stone-300'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                settings.showMessagePreviews ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </div>

      {/* 7. Quiet Hours */}
      <div
        className={`bg-white rounded-2xl border border-stone-200/90 p-5 shadow-xs space-y-4 transition-opacity ${
          settings.masterEnabled ? 'opacity-100' : 'opacity-50 pointer-events-none'
        }`}
      >
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-slate-100 text-slate-700">
              <Moon size={18} />
            </div>
            <div>
              <h4 className="text-sm font-extrabold text-stone-900">Quiet Hours</h4>
              <p className="text-xs text-stone-500 mt-0.5">
                Silence non-urgent alerts during rest hours (default 21:00–07:00).
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={settings.quietHoursEnabled}
            onClick={() =>
              handleUpdateSetting({ quietHoursEnabled: !settings.quietHoursEnabled })
            }
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
              settings.quietHoursEnabled ? 'bg-blue-600' : 'bg-stone-300'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                settings.quietHoursEnabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {settings.quietHoursEnabled && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-stone-100">
            <div>
              <label className="block text-[11px] font-bold text-stone-600 mb-1">
                Quiet Hours Start
              </label>
              <input
                type="time"
                value={settings.quietHoursStart || '21:00'}
                onChange={(e) => handleUpdateSetting({ quietHoursStart: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl bg-stone-50 border border-stone-200 text-xs font-bold text-stone-900 focus:outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-stone-600 mb-1">
                Quiet Hours End
              </label>
              <input
                type="time"
                value={settings.quietHoursEnd || '07:00'}
                onChange={(e) => handleUpdateSetting({ quietHoursEnd: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl bg-stone-50 border border-stone-200 text-xs font-bold text-stone-900 focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>
        )}
      </div>

      {/* Security Note */}
      <div className="p-3.5 rounded-2xl bg-stone-50 border border-stone-200/80 flex items-center gap-2.5 text-[11px] text-stone-500">
        <ShieldCheck size={15} className="text-emerald-600 shrink-0" />
        <span>
          Privacy-first push: server-built fixed alert text (&ldquo;New message&rdquo;, &ldquo;Sent a photo&rdquo;, &ldquo;Voice note&rdquo;, &ldquo;Incoming call&rdquo;), strict sign-in verification, rate limits, and automatic OneSignal logout when you sign out.
        </span>
      </div>
    </div>
  );
};
