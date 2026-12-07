import { getAuthHeaders } from '../firebase';
import { apiFetch, safeReadApiJson } from '../utils/apiClient';

export type OneSignalNotifyType = 'message' | 'photo' | 'voice' | 'call' | 'test';

export interface OneSignalSendLogEntry {
  id: string;
  timestamp: string;
  type: OneSignalNotifyType;
  recipientUid: string;
  conversationId?: string;
  ok: boolean;
  httpStatus: number;
  oneSignalId?: string;
  error?: string;
  detail?: string;
  rawResponse?: string;
  attempts?: number;
}

export interface OneSignalDiagnostics {
  appIdConfigured: boolean;
  appIdPreview: string;
  permission: NotificationPermission | 'unsupported';
  permissionGranted: boolean;
  sdkReady: boolean;
  sdkError: string | null;
  subscribed: boolean;
  subscriptionId: string | null;
  userLinked: boolean;
  externalId: string | null;
  expectedUid: string | null;
  isIOS: boolean;
  isStandalonePWA: boolean;
  isAndroid: boolean;
}

export interface NotifyServerHealthResult {
  reachable: boolean;
  httpStatus: number;
  latencyMs: number;
  onesignalConfigured: boolean;
  appIdConfigured: boolean;
  error?: string;
  checkedAt: string;
}

interface OneSignalV16Instance {
  init: (options: Record<string, unknown>) => Promise<void>;
  login: (externalId: string) => Promise<void>;
  logout: () => Promise<void>;
  Notifications?: {
    permission?: boolean;
    permissionNative?: NotificationPermission;
    isPushSupported?: () => boolean;
    requestPermission?: () => Promise<void>;
    addEventListener?: (event: string, listener: (ev: any) => void) => void;
    removeEventListener?: (event: string, listener: (ev: any) => void) => void;
  };
  User?: {
    externalId?: string | null;
    PushSubscription?: {
      id?: string | null;
      token?: string | null;
      optedIn?: boolean;
      optIn?: () => Promise<void>;
      optOut?: () => Promise<void>;
      addEventListener?: (event: string, listener: (ev: any) => void) => void;
    };
  };
}

declare global {
  interface Window {
    OneSignalDeferred?: Array<(oneSignal: OneSignalV16Instance) => void | Promise<void>>;
    OneSignal?: OneSignalV16Instance;
  }
}

const SEND_LOG_STORAGE_KEY = 'wavelink_onesignal_send_log_v1';
const MANUAL_OPT_OUT_STORAGE_KEY = 'wavelink_onesignal_manual_opt_out_v1';
const MAX_SEND_LOG_ENTRIES = 5;
const SEND_LOG_EVENT = 'wavelink:onesignal-send-log-updated';
const STATE_CHANGE_EVENT = 'wavelink:onesignal-state-changed';
export const ONESIGNAL_CLICK_EVENT = 'wavelink:onesignal-notification-click';

let initPromise: Promise<boolean> | null = null;
let oneSignalInstance: OneSignalV16Instance | null = null;
let sdkReadyState = false;
let sdkErrorState: string | null = null;
let linkedUidState: string | null = null;
let pendingLoginUid: string | null = null;
let listenersAttached = false;
let handshakePromise: Promise<void> | null = null;

function isManuallyOptedOut(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(MANUAL_OPT_OUT_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function setManualOptOut(optedOut: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (optedOut) {
      localStorage.setItem(MANUAL_OPT_OUT_STORAGE_KEY, 'true');
    } else {
      localStorage.removeItem(MANUAL_OPT_OUT_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function getOneSignalAppId(): string {
  try {
    const raw = (import.meta as any)?.env?.VITE_ONESIGNAL_APP_ID;
    return typeof raw === 'string' ? raw.trim() : '';
  } catch {
    return '';
  }
}

export function getNotifyApiBaseUrl(): string {
  try {
    const raw = (import.meta as any)?.env?.VITE_NOTIFY_API_URL;
    if (typeof raw === 'string' && raw.trim()) {
      return raw.trim().replace(/\/+$/, '');
    }
  } catch {
    // ignore
  }
  return '';
}

function buildApiUrl(path: string): string {
  const base = getNotifyApiBaseUrl();
  if (!base) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export function isIOSDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  return /iphone|ipad|ipod/.test(ua);
}

export function isAndroidDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return /android/i.test(window.navigator.userAgent || '');
}

export function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as any).standalone === true
  );
}

export function getBrowserPermission(os?: OneSignalV16Instance | null): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  const nativePerm = Notification.permission;
  if (nativePerm === 'granted' || nativePerm === 'denied') {
    return nativePerm;
  }
  const osNative = os?.Notifications?.permissionNative;
  if (osNative === 'granted' || osNative === 'denied') {
    return osNative;
  }
  if (os?.Notifications?.permission === true) {
    return 'granted';
  }
  return nativePerm;
}

function emitStateChange() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STATE_CHANGE_EVENT));
  }
}

export function subscribeToOneSignalStateChanges(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(STATE_CHANGE_EVENT, listener);
  window.addEventListener(SEND_LOG_EVENT, listener);
  return () => {
    window.removeEventListener(STATE_CHANGE_EVENT, listener);
    window.removeEventListener(SEND_LOG_EVENT, listener);
  };
}

export function getRecentSendResults(): OneSignalSendLogEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SEND_LOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_SEND_LOG_ENTRIES) : [];
  } catch {
    return [];
  }
}

function recordSendResult(entry: Omit<OneSignalSendLogEntry, 'id' | 'timestamp'>) {
  if (typeof window === 'undefined') return;
  try {
    const nextEntry: OneSignalSendLogEntry = {
      id: `oslog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...entry
    };
    const existing = getRecentSendResults();
    const updated = [nextEntry, ...existing].slice(0, MAX_SEND_LOG_ENTRIES);
    localStorage.setItem(SEND_LOG_STORAGE_KEY, JSON.stringify(updated));
    window.dispatchEvent(new CustomEvent(SEND_LOG_EVENT, { detail: updated }));
  } catch {
    // ignore storage errors
  }
}

export function clearRecentSendResults(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(SEND_LOG_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent(SEND_LOG_EVENT, { detail: [] }));
  } catch {
    // ignore
  }
}

function attachOneSignalListeners(os: OneSignalV16Instance) {
  if (listenersAttached) return;
  listenersAttached = true;

  // 1. Suppress duplicate OS notifications when WaveLink is already open and visible
  os.Notifications?.addEventListener?.('foregroundWillDisplay', (event: any) => {
    try {
      const data = event?.notification?.additionalData || {};
      const notifType = String(data?.type || '');
      // Let explicit "Send me a REAL push through the server" tests display so user can confirm delivery
      if (notifType === 'test') {
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        if (typeof event?.preventDefault === 'function') {
          event.preventDefault();
        }
      }
    } catch {
      // ignore
    }
  });

  // 2. Route notification tap / Answer button click straight to the exact chat or call screen
  os.Notifications?.addEventListener?.('click', (event: any) => {
    try {
      const notif = event?.notification || {};
      const data = (notif.additionalData || {}) as Record<string, string>;
      const actionId = String(event?.result?.actionId || '');
      const url = String(event?.result?.url || notif.launchURL || '');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(ONESIGNAL_CLICK_EVENT, {
            detail: {
              ...data,
              actionId,
              url
            }
          })
        );
      }
    } catch {
      // ignore
    }
  });

  // 3. Keep Notification Doctor reactive when permission or subscription changes
  os.Notifications?.addEventListener?.('permissionChange', (granted: any) => {
    emitStateChange();
    if ((granted === true || getBrowserPermission() === 'granted') && !isManuallyOptedOut()) {
      void runSubscriptionAndLoginHandshake(os, pendingLoginUid);
    }
  });
  os.User?.PushSubscription?.addEventListener?.('change', () => {
    emitStateChange();
  });
}

async function waitForPushSubscriptionHydration(os: OneSignalV16Instance): Promise<void> {
  let subId = os.User?.PushSubscription?.id || null;
  let optedIn = Boolean(os.User?.PushSubscription?.optedIn);
  for (let i = 0; i < 6 && (!subId || !optedIn); i++) {
    await new Promise((r) => setTimeout(r, 250));
    subId = os.User?.PushSubscription?.id || null;
    optedIn = Boolean(os.User?.PushSubscription?.optedIn);
    if (subId && optedIn) break;
  }
}

/**
 * Completes the OneSignal v16 post-init handshake when browser permission is already granted:
 * 1) Explicitly calls OneSignal.User.PushSubscription.optIn() if not subscribed yet
 * 2) Explicitly calls OneSignal.login(uid) so external_id is linked on OneSignal's servers
 */
async function runSubscriptionAndLoginHandshake(
  os: OneSignalV16Instance,
  uid?: string | null,
  options?: { forceOptIn?: boolean }
): Promise<void> {
  if (handshakePromise) {
    await handshakePromise;
    // If a uid arrived while an earlier handshake ran without uid, link it now
    if (!uid || (os.User?.externalId === uid && linkedUidState === uid)) {
      return;
    }
  }

  const exec = (async () => {
    const forceOptIn = Boolean(options?.forceOptIn);
    if (forceOptIn) {
      setManualOptOut(false);
    }

    const perm = getBrowserPermission();
    const shouldOptIn = perm === 'granted' && (forceOptIn || !isManuallyOptedOut());

    if (shouldOptIn && os.User?.PushSubscription?.optIn) {
      const alreadySubscribed = Boolean(
        os.User.PushSubscription.optedIn && os.User.PushSubscription.id
      );
      if (forceOptIn || !alreadySubscribed) {
        try {
          await withTimeout(
            os.User.PushSubscription.optIn(),
            8000,
            'OneSignal PushSubscription.optIn() timed out.'
          );
          await waitForPushSubscriptionHydration(os);
        } catch (optInErr: any) {
          console.warn('[WaveLink OneSignal] Post-init optIn() notice:', optInErr?.message || optInErr);
        }
        emitStateChange();
      }
    }

    const targetUid = (uid || pendingLoginUid || '').trim();
    if (targetUid) {
      try {
        if (os.User?.externalId !== targetUid || linkedUidState !== targetUid) {
          await withTimeout(
            os.login(targetUid),
            6000,
            'OneSignal.login() timed out.'
          );
        }
        linkedUidState = targetUid;
      } catch (loginErr: any) {
        console.warn('[WaveLink OneSignal] login(uid) failed:', loginErr?.message || loginErr);
      }
      emitStateChange();
    }
  })();

  handshakePromise = exec.finally(() => {
    handshakePromise = null;
  });

  await handshakePromise;
}

function ensureOneSignalScriptTag(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (window.OneSignal && typeof window.OneSignal.init === 'function') {
    return Promise.resolve(true);
  }
  const existing = document.querySelector<HTMLScriptElement>(
    'script[src*="cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js"]'
  );
  if (existing && existing.dataset.osFailed !== 'true') {
    return Promise.resolve(true);
  }
  if (existing && existing.dataset.osFailed === 'true') {
    existing.remove();
  }
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
    script.defer = true;
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => {
      script.dataset.osFailed = 'true';
      resolve(false);
    };
    document.head.appendChild(script);
  });
}

async function cleanupConflictingOneSignalWorkers(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const regs = await withTimeout(
      navigator.serviceWorker.getRegistrations(),
      1500,
      'SW registration check timed out'
    );
    await Promise.all(
      regs.map((reg) => {
        const scriptUrl =
          reg.active?.scriptURL ||
          reg.waiting?.scriptURL ||
          reg.installing?.scriptURL ||
          '';
        const scopeUrl = reg.scope || '';
        const isLegacySw = scriptUrl.endsWith('/sw.js');
        const isOldScopedOneSignalSw =
          scriptUrl.toLowerCase().includes('onesignalsdk') &&
          scopeUrl.includes('/push/onesignal/');
        const isStandaloneFcmRootSw = scriptUrl.endsWith('/firebase-messaging-sw.js');

        if (isLegacySw || isOldScopedOneSignalSw || isStandaloneFcmRootSw) {
          return reg.unregister().catch(() => false);
        }
        return Promise.resolve(false);
      })
    );
  } catch {
    // non-fatal
  }
}

/**
 * Initializes OneSignal Web SDK v16 once with VITE_ONESIGNAL_APP_ID.
 * Uses OneSignalSDKWorker.js directly from public/ under the root PWA scope '/'
 * so OneSignal Web Push and WaveLink's PWA worker share the exact same root scope without conflicts.
 * Never prompts for permission automatically.
 */
export function initOneSignal(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (sdkReadyState && oneSignalInstance) return Promise.resolve(true);
  if (initPromise) return initPromise;

  const appId = getOneSignalAppId();
  if (!appId) {
    sdkReadyState = false;
    sdkErrorState = 'VITE_ONESIGNAL_APP_ID is not set in environment variables.';
    emitStateChange();
    return Promise.resolve(false);
  }

  initPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean, errMsg?: string) => {
      if (settled) return;
      settled = true;
      sdkReadyState = ok;
      sdkErrorState = errMsg || null;
      if (!ok) {
        initPromise = null;
      }
      emitStateChange();
      resolve(ok);
    };

    const timeoutId = window.setTimeout(() => {
      finish(
        false,
        'OneSignal SDK script timed out while loading (check ad-blockers, network, or OneSignal App ID).'
      );
    }, 10000);

    ensureOneSignalScriptTag()
      .then((loaded) => {
        if (!loaded && !window.OneSignal) {
          window.clearTimeout(timeoutId);
          finish(false, 'Could not load OneSignal SDK script (blocked by browser or network).');
        }
      })
      .catch(() => {});

    window.OneSignalDeferred = window.OneSignalDeferred || [];
    window.OneSignalDeferred.push(async (OneSignal: OneSignalV16Instance) => {
      try {
        oneSignalInstance = OneSignal;
        await cleanupConflictingOneSignalWorkers();
        await withTimeout(
          OneSignal.init({
            appId,
            allowLocalhostAsSecureOrigin: true,
            serviceWorkerPath: 'OneSignalSDKWorker.js',
            serviceWorkerUpdaterPath: 'OneSignalSDKUpdaterWorker.js',
            serviceWorkerParam: { scope: '/' },
            notifyButton: { enable: false },
            welcomeNotification: { disable: true }
          }),
          10000,
          'OneSignal.init timed out while registering /OneSignalSDKWorker.js at scope /.'
        );

        attachOneSignalListeners(OneSignal);
        window.clearTimeout(timeoutId);
        // Explicitly complete subscription opt-in (if permission is granted) and link user ID
        await runSubscriptionAndLoginHandshake(OneSignal, pendingLoginUid);
        finish(true);
      } catch (err: any) {
        window.clearTimeout(timeoutId);
        const msg = err?.message || String(err) || 'OneSignal initialization failed.';
        // If OneSignal reports already initialized, treat as ready and still run handshake
        if (/already\s+initialized/i.test(msg)) {
          attachOneSignalListeners(OneSignal);
          await runSubscriptionAndLoginHandshake(OneSignal, pendingLoginUid).catch(() => {});
          finish(true);
          return;
        }
        console.warn('[WaveLink OneSignal] Init failed:', msg);
        finish(false, msg);
      }
    });
  });

  return initPromise;
}

let resyncInFlightPromise: Promise<boolean> | null = null;

/**
 * Permission State Re-sync:
 * Forces a fresh check of browser Notification / Permissions API state and calls
 * OneSignal.User.PushSubscription.optIn() if browser permissions are granted,
 * ensuring UI status immediately updates from "Not allowed/Subscribed" to active.
 */
export async function resyncOneSignalPermissionAndSubscription(
  uid?: string | null
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (uid && uid.trim()) {
    pendingLoginUid = uid.trim();
  }
  if (resyncInFlightPromise) {
    return resyncInFlightPromise;
  }

  const exec = (async (): Promise<boolean> => {
    let browserPermGranted = getBrowserPermission(oneSignalInstance) === 'granted';

    if ('permissions' in navigator && typeof navigator.permissions?.query === 'function') {
      try {
        const permStatus = await navigator.permissions.query({
          name: 'notifications' as PermissionName
        });
        if (permStatus?.state === 'granted') {
          browserPermGranted = true;
        }
      } catch {
        // Safari/older browsers may not support querying 'notifications' via Permissions API
      }
    }

    const ready = await initOneSignal().catch(() => false);
    if (!ready || !oneSignalInstance) {
      emitStateChange();
      return false;
    }

    if (
      browserPermGranted ||
      getBrowserPermission(oneSignalInstance) === 'granted' ||
      oneSignalInstance.Notifications?.permission === true
    ) {
      if (!isManuallyOptedOut()) {
        const sub = oneSignalInstance.User?.PushSubscription;
        if (sub?.optIn && (!sub.optedIn || !sub.id)) {
          try {
            await withTimeout(
              sub.optIn(),
              8000,
              'OneSignal PushSubscription.optIn() re-sync timed out.'
            );
            await waitForPushSubscriptionHydration(oneSignalInstance);
          } catch (err: any) {
            console.warn('[WaveLink OneSignal] Re-sync optIn() notice:', err?.message || err);
          }
        }
        await runSubscriptionAndLoginHandshake(oneSignalInstance, uid || pendingLoginUid).catch(
          () => {}
        );
      }
    }

    emitStateChange();
    const diag = getOneSignalDiagnostics(uid || pendingLoginUid);
    return Boolean(diag.permissionGranted && diag.subscribed);
  })();

  resyncInFlightPromise = exec.finally(() => {
    resyncInFlightPromise = null;
  });

  return resyncInFlightPromise;
}

/**
 * Attaches fallback permission state re-sync listeners right after the app mounts:
 * - Immediate mount re-sync + short hydration check
 * - Browser Permissions API 'change' listener
 * - Window focus & document visibilitychange re-sync listeners
 */
export function attachOneSignalPermissionResyncListeners(
  getUid: () => string | null | undefined
): () => void {
  if (typeof window === 'undefined') return () => {};

  let disposed = false;
  let lastTriggerAt = 0;
  let permStatusRef: PermissionStatus | null = null;

  const triggerResync = (forceImmediate = false) => {
    if (disposed) return;
    const now = Date.now();
    if (!forceImmediate && now - lastTriggerAt < 1500) return;
    lastTriggerAt = now;
    void resyncOneSignalPermissionAndSubscription(getUid()).catch(() => {});
  };

  // Run immediately right after app mounts and once after SW hydration settle
  triggerResync(true);
  const settleTimer = window.setTimeout(() => {
    triggerResync(true);
  }, 1500);

  const handleFocus = () => {
    triggerResync(false);
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      triggerResync(false);
    }
  };

  const handlePermissionChange = () => {
    triggerResync(true);
  };

  window.addEventListener('focus', handleFocus, { passive: true });
  document.addEventListener('visibilitychange', handleVisibilityChange, { passive: true });

  if ('permissions' in navigator && typeof navigator.permissions?.query === 'function') {
    navigator.permissions
      .query({ name: 'notifications' as PermissionName })
      .then((status) => {
        if (disposed || !status) return;
        permStatusRef = status;
        if (typeof status.addEventListener === 'function') {
          status.addEventListener('change', handlePermissionChange);
        } else {
          status.onchange = handlePermissionChange;
        }
      })
      .catch(() => {});
  }

  return () => {
    disposed = true;
    window.clearTimeout(settleTimer);
    window.removeEventListener('focus', handleFocus);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    if (permStatusRef) {
      if (typeof permStatusRef.removeEventListener === 'function') {
        permStatusRef.removeEventListener('change', handlePermissionChange);
      } else if (permStatusRef.onchange === handlePermissionChange) {
        permStatusRef.onchange = null;
      }
      permStatusRef = null;
    }
  };
}

/**
 * Links the signed-in Firebase UID to OneSignal as external_id (OneSignal.login(uid))
 * and ensures PushSubscription.optIn() is triggered if browser permissions are already granted.
 * Zero Firestore reads.
 */
export async function loginOneSignalUser(uid: string): Promise<boolean> {
  if (!uid || typeof window === 'undefined') return false;
  pendingLoginUid = uid;
  const ready = await initOneSignal();
  if (!ready || !oneSignalInstance) return false;
  await runSubscriptionAndLoginHandshake(oneSignalInstance, uid);
  return linkedUidState === uid || oneSignalInstance.User?.externalId === uid;
}

/**
 * Unlinks the user from OneSignal on sign-out (OneSignal.logout()).
 */
export async function logoutOneSignalUser(): Promise<void> {
  pendingLoginUid = null;
  linkedUidState = null;
  if (!oneSignalInstance || !sdkReadyState) {
    emitStateChange();
    return;
  }
  try {
    await withTimeout(oneSignalInstance.logout(), 5000, 'OneSignal.logout timed out.');
  } catch (err: any) {
    console.warn('[WaveLink OneSignal] logout() notice:', err?.message || err);
  } finally {
    emitStateChange();
  }
}

/**
 * Requests browser push permission ONLY after the user taps "Turn on notifications",
 * opts in the OneSignal push subscription, and links the user's UID.
 */
export async function requestOneSignalPushPermission(uid?: string): Promise<{
  success: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
  subscriptionId: string | null;
  error?: string;
  needsHomeScreenInstall?: boolean;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    if (isIOSDevice() && !isStandalonePWA()) {
      return {
        success: false,
        permission: 'unsupported',
        subscribed: false,
        subscriptionId: null,
        needsHomeScreenInstall: true,
        error:
          'On iPhone, web push only works when WaveLink is installed to your Home Screen (Safari -> Share -> Add to Home Screen, iOS 16.4+).'
      };
    }
    return {
      success: false,
      permission: 'unsupported',
      subscribed: false,
      subscriptionId: null,
      error: 'Push notifications are not supported in this browser.'
    };
  }

  const ready = await initOneSignal();
  if (!ready || !oneSignalInstance) {
    return {
      success: false,
      permission: getBrowserPermission(),
      subscribed: false,
      subscriptionId: null,
      error: sdkErrorState || 'OneSignal SDK is not ready yet. Check VITE_ONESIGNAL_APP_ID.'
    };
  }

  try {
    if (Notification.permission !== 'granted') {
      if (oneSignalInstance.Notifications?.requestPermission) {
        try {
          await withTimeout(
            oneSignalInstance.Notifications.requestPermission(),
            10000,
            'Notification permission request timed out.'
          );
        } catch (permErr) {
          // Fallback to native Notification.requestPermission if OneSignal wrapper stalled
          if (getBrowserPermission() === 'default' && typeof Notification.requestPermission === 'function') {
            await withTimeout(
              Notification.requestPermission(),
              8000,
              'Browser notification prompt timed out.'
            ).catch(() => {});
          } else {
            throw permErr;
          }
        }
      } else {
        await withTimeout(
          Notification.requestPermission(),
          8000,
          'Browser notification prompt timed out.'
        );
      }
    }

    const perm = getBrowserPermission();
    if (perm !== 'granted') {
      emitStateChange();
      return {
        success: false,
        permission: perm,
        subscribed: false,
        subscriptionId: null,
        error:
          perm === 'denied'
            ? 'Notifications are blocked in your browser settings. Unblock them and tap Re-check.'
            : 'Notification permission prompt was dismissed or ignored. Tap Enable notifications again to allow.'
      };
    }

    // Clear manual opt-out and run explicit PushSubscription.optIn() + OneSignal.login(uid) handshake
    setManualOptOut(false);
    if (uid) {
      pendingLoginUid = uid;
    }
    await runSubscriptionAndLoginHandshake(oneSignalInstance, uid, { forceOptIn: true });

    let subId = oneSignalInstance.User?.PushSubscription?.id || null;
    const optedIn = Boolean(oneSignalInstance.User?.PushSubscription?.optedIn);
    const subscribed = optedIn || Boolean(subId);
    emitStateChange();

    if (!subscribed) {
      return {
        success: false,
        permission: perm,
        subscribed: false,
        subscriptionId: null,
        error:
          'Permission was granted, but the OneSignal push service worker could not subscribe yet. Tap Re-check or reload the page and try again.'
      };
    }

    return {
      success: true,
      permission: perm,
      subscribed,
      subscriptionId: subId
    };
  } catch (err: any) {
    emitStateChange();
    return {
      success: false,
      permission: getBrowserPermission(),
      subscribed: false,
      subscriptionId: null,
      error: err?.message || String(err) || 'Failed to turn on OneSignal notifications.'
    };
  }
}

/**
 * Opts this device out of OneSignal push notifications without signing out.
 */
export async function optOutOneSignalPush(): Promise<void> {
  setManualOptOut(true);
  if (!oneSignalInstance || !sdkReadyState) {
    emitStateChange();
    return;
  }
  try {
    if (oneSignalInstance.User?.PushSubscription?.optOut) {
      await withTimeout(
        oneSignalInstance.User.PushSubscription.optOut(),
        6000,
        'OneSignal optOut timed out.'
      );
    }
  } catch {
    // ignore
  } finally {
    emitStateChange();
  }
}

/**
 * Returns live diagnostics for Notification Doctor (zero Firestore reads).
 */
export function getOneSignalDiagnostics(expectedUid?: string | null): OneSignalDiagnostics {
  const appId = getOneSignalAppId();
  const permission = getBrowserPermission();
  const sub = oneSignalInstance?.User?.PushSubscription;
  const subscriptionId = typeof sub?.id === 'string' && sub.id.trim() ? sub.id.trim() : null;
  const subscribed = Boolean(sdkReadyState && permission === 'granted' && (sub?.optedIn || subscriptionId));
  const rawExternalId =
    typeof oneSignalInstance?.User?.externalId === 'string' && oneSignalInstance.User.externalId.trim()
      ? oneSignalInstance.User.externalId.trim()
      : linkedUidState;
  const userLinked = Boolean(
    sdkReadyState && expectedUid && (rawExternalId === expectedUid || linkedUidState === expectedUid)
  );

  return {
    appIdConfigured: Boolean(appId),
    appIdPreview: appId ? `${appId.slice(0, 8)}…${appId.slice(-4)}` : 'Not configured',
    permission,
    permissionGranted: permission === 'granted',
    sdkReady: sdkReadyState,
    sdkError: sdkErrorState,
    subscribed,
    subscriptionId,
    userLinked,
    externalId: rawExternalId || null,
    expectedUid: expectedUid || null,
    isIOS: isIOSDevice(),
    isStandalonePWA: isStandalonePWA(),
    isAndroid: isAndroidDevice()
  };
}

let cachedHealthResult: { value: NotifyServerHealthResult; expiresAt: number } | null = null;
let inFlightHealthCheck: Promise<NotifyServerHealthResult> | null = null;

/**
 * Pings GET /health on the WaveLink / Render server to verify reachability and OneSignal server config.
 * Deduplicates concurrent checks and caches healthy responses for 30s unless `forceRefresh: true`.
 */
export async function checkNotifyServerHealth(
  options?: { forceRefresh?: boolean }
): Promise<NotifyServerHealthResult> {
  const forceRefresh = Boolean(options && typeof options === 'object' && options.forceRefresh === true);
  if (!forceRefresh && cachedHealthResult && cachedHealthResult.expiresAt > Date.now()) {
    return cachedHealthResult.value;
  }
  if (!forceRefresh && inFlightHealthCheck) {
    return inFlightHealthCheck;
  }

  const runCheck = (async (): Promise<NotifyServerHealthResult> => {
    const startedAt = Date.now();
    const checkedAt = new Date().toISOString();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    try {
      const resp = await apiFetch(buildApiUrl('/health'), {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal
      });
      const latencyMs = Date.now() - startedAt;
      const data = await safeReadApiJson<Record<string, any>>(resp);
      const isOk = Boolean(resp.ok && (data?.status === 'ok' || data?.ok !== false));
      const missingEnvList = Array.isArray(data?.missingEnvVars) && data.missingEnvVars.length > 0
        ? `Missing env: ${data.missingEnvVars.join(', ')}`
        : undefined;
      const result: NotifyServerHealthResult = {
        reachable: isOk,
        httpStatus: resp.status,
        latencyMs,
        onesignalConfigured: Boolean(data?.onesignalConfigured ?? true),
        appIdConfigured: Boolean(data?.onesignalAppIdConfigured ?? true),
        error: isOk ? missingEnvList : data?.error || `HTTP ${resp.status}`,
        checkedAt
      };
      if (isOk) {
        cachedHealthResult = { value: result, expiresAt: Date.now() + 30_000 };
      }
      return result;
    } catch (err: any) {
      return {
        reachable: false,
        httpStatus: 0,
        latencyMs: Date.now() - startedAt,
        onesignalConfigured: false,
        appIdConfigured: false,
        error:
          err?.name === 'AbortError'
            ? 'Health request timed out (server may be waking up from Render sleep).'
            : err?.message || String(err) || 'Could not reach server /health.',
        checkedAt
      };
    } finally {
      window.clearTimeout(timer);
      inFlightHealthCheck = null;
    }
  })();

  if (!forceRefresh) {
    inFlightHealthCheck = runCheck;
  }
  return runCheck;
}

export interface TriggerNotifyParams {
  type: OneSignalNotifyType;
  conversationId?: string;
  recipientUid: string;
  callId?: string;
  callType?: 'voice' | 'video';
}

export interface TriggerNotifyResponse {
  ok: boolean;
  httpStatus: number;
  oneSignalId?: string;
  recipients?: number;
  error?: string;
  detail?: string;
  rawResponse?: string;
  attempts?: number;
}

const TRANSIENT_WAKEUP_STATUS_CODES = new Set([502, 503, 504]);
const MAX_NOTIFY_RETRIES = 2;
const NOTIFY_RETRY_DELAY_MS = 3000;

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatFullErrorDetail(data: any, rawText: string, httpStatus: number): {
  summary: string;
  fullJson: string;
} {
  let fullJson = '';
  if (data && typeof data === 'object' && Object.keys(data).length > 0) {
    try {
      fullJson = JSON.stringify(data, null, 2);
    } catch {
      fullJson = rawText || '';
    }
  } else if (rawText && rawText.trim()) {
    fullJson = rawText.trim();
  }

  let primaryError = '';
  if (typeof data?.error === 'string' && data.error.trim()) {
    primaryError = data.error.trim();
  } else if (data?.error && typeof data.error === 'object') {
    try {
      primaryError = JSON.stringify(data.error);
    } catch {
      primaryError = String(data.error);
    }
  } else if (Array.isArray(data?.errors) && data.errors.length > 0) {
    primaryError = data.errors
      .map((e: any) => (typeof e === 'string' ? e : JSON.stringify(e)))
      .join('; ');
  } else if (typeof data?.detail === 'string' && data.detail.trim()) {
    primaryError = data.detail.trim();
  } else if (fullJson) {
    primaryError = fullJson;
  } else {
    primaryError = `HTTP ${httpStatus}`;
  }

  return {
    summary: primaryError,
    fullJson: fullJson || JSON.stringify({ ok: false, status: httpStatus, error: primaryError })
  };
}

/**
 * Sends a notification trigger to POST /api/notify on the server.
 * - Automatically retries up to 2 times with a 3-second delay if the server returns 502, 503, or 504 (Render cold start).
 * - Preserves and logs the full JSON error detail returned by the server for Notification Doctor.
 */
export async function sendOneSignalNotifyRequest(
  params: TriggerNotifyParams
): Promise<TriggerNotifyResponse> {
  const recipientUid = String(params.recipientUid || '').trim();
  if (!recipientUid) {
    return { ok: false, httpStatus: 0, error: 'Missing recipientUid.' };
  }

  try {
    const headers = await getAuthHeaders();
    const payload = {
      type: params.type,
      conversationId: params.conversationId || '',
      recipientUid,
      ...(params.callId ? { callId: params.callId } : {}),
      ...(params.callType ? { callType: params.callType } : {})
    };

    let resp: Response | null = null;
    let rawText = '';
    let data: any = {};
    let attempt = 0;

    while (attempt <= MAX_NOTIFY_RETRIES) {
      attempt += 1;
      resp = await apiFetch(buildApiUrl('/api/notify'), {
        method: 'POST',
        headers,
        keepalive: true,
        skipRetry: true,
        body: JSON.stringify(payload)
      });

      rawText = await resp.text().catch(() => '');
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = rawText ? { rawBody: rawText } : {};
      }

      const contentType = (resp.headers?.get?.('content-type') || '').toLowerCase();
      const isCloudflareChallenge =
        Boolean(resp.headers?.get?.('cf-mitigated')) ||
        (contentType.includes('text/html') && /verify you are human|just a moment|cf-challenge/i.test(rawText));

      if (!isCloudflareChallenge && TRANSIENT_WAKEUP_STATUS_CODES.has(resp.status) && attempt <= MAX_NOTIFY_RETRIES) {
        console.warn(
          `[WaveLink OneSignal] POST /api/notify returned HTTP ${resp.status} (attempt ${attempt}/${
            MAX_NOTIFY_RETRIES + 1
          }). Retrying in ${(NOTIFY_RETRY_DELAY_MS * attempt) / 1000}s...`
        );
        await sleepMs(NOTIFY_RETRY_DELAY_MS * attempt);
        continue;
      }
      break;
    }

    const finalStatus = resp ? resp.status : 0;
    const effectiveStatus =
      typeof data?.status === 'number' && data.status > 0 ? data.status : finalStatus;
    const ok = Boolean(resp && resp.ok && data?.ok !== false && !data?.error);

    let errorMsg: string | undefined;
    let detail: string | undefined;
    let rawResponse: string | undefined;

    if (ok) {
      detail = data?.id ? `OneSignal ID: ${data.id}` : 'Accepted by OneSignal';
      try {
        rawResponse = JSON.stringify(data);
      } catch {
        rawResponse = rawText;
      }
    } else {
      const formatted = formatFullErrorDetail(data, rawText, effectiveStatus);
      errorMsg = formatted.summary;
      detail = formatted.fullJson;
      rawResponse = formatted.fullJson;
    }

    recordSendResult({
      type: params.type,
      recipientUid,
      conversationId: params.conversationId,
      ok,
      httpStatus: effectiveStatus,
      oneSignalId: typeof data?.id === 'string' ? data.id : undefined,
      error: errorMsg,
      detail,
      rawResponse,
      attempts: attempt
    });

    return {
      ok,
      httpStatus: effectiveStatus,
      oneSignalId: typeof data?.id === 'string' ? data.id : undefined,
      recipients: typeof data?.recipients === 'number' ? data.recipients : undefined,
      error: errorMsg,
      detail,
      rawResponse,
      attempts: attempt
    };
  } catch (err: any) {
    const errMsg = err?.message || String(err) || 'Network error calling /api/notify';
    const rawErrorJson = JSON.stringify({ ok: false, status: 0, error: errMsg }, null, 2);
    recordSendResult({
      type: params.type,
      recipientUid,
      conversationId: params.conversationId,
      ok: false,
      httpStatus: 0,
      error: errMsg,
      detail: rawErrorJson,
      rawResponse: rawErrorJson
    });
    return {
      ok: false,
      httpStatus: 0,
      error: errMsg,
      detail: rawErrorJson,
      rawResponse: rawErrorJson
    };
  }
}

/**
 * Non-blocking fire-and-forget helper used after a chat message or call is created.
 * Never blocks UI or throws.
 */
export function triggerOneSignalNotifyNonBlocking(params: TriggerNotifyParams): void {
  void sendOneSignalNotifyRequest(params).catch(() => {});
}
