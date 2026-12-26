import { auth, db, detectClientDeviceMetadata } from '../firebase';
import { doc, getDoc, getDocFromServer, setDoc, updateDoc } from 'firebase/firestore';
import type { PushSubscriptionEntry } from '../types';

export interface OneSignalDiagnostics {
  appId: string;
  onesignalConfigured: boolean;
  appIdConfigured: boolean;
  permissionGranted: boolean;
  pushSubscribed: boolean;
  externalIdLinked: boolean;
  externalId: string | null;
  subscriptionId: string | null;
  lastError: string | null;
  serverReachable: boolean;
  serverStatusOk: boolean;
  sdkReady: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
  userLinked: boolean;
  expectedUid: string | null;
  savedDeviceCount: number;
  isIOS: boolean;
  isStandalonePWA: boolean;
  appIdPreview: string;
  sdkError: string | null;
}

export type OneSignalNotifyType =
  | 'message'
  | 'photo'
  | 'video'
  | 'voice'
  | 'file'
  | 'call'
  | 'missed_call'
  | 'follow'
  | 'post_like'
  | 'post_reaction'
  | 'spark_like'
  | 'post_comment'
  | 'post_reply'
  | 'post_tip'
  | 'post_boost'
  | 'payment_verified'
  | 'announcement'
  | 'challenge'
  | 'system';

export interface TriggerNotifyParams {
  type: OneSignalNotifyType;
  recipientUid: string;
  conversationId?: string;
  callId?: string;
  callType?: 'voice' | 'video';
  title?: string;
  body?: string;
  entityId?: string;
}

export interface NotifyServerHealthResult {
  ok: boolean;
  reachable: boolean;
  onesignalConfigured: boolean;
  appIdConfigured: boolean;
  missingEnvVars: string[];
  error?: string;
  httpStatus?: number;
  latencyMs?: number;
}

const PUSH_ENDPOINT_STORAGE_KEY = 'wavelink_push_endpoint';
const pushStateListeners = new Set<(state: { subscribed: boolean; permission: string }) => void>();

let cachedSubscribedEndpoint: string | null =
  typeof window !== 'undefined' ? localStorage.getItem(PUSH_ENDPOINT_STORAGE_KEY) : null;
let cachedLastError: string | null = null;
let cachedServerVapidOk = true;
let inFlightSyncPromise: Promise<void> | null = null;

function emitPushStateChange(): void {
  const state = {
    subscribed: Boolean(cachedSubscribedEndpoint) && getBrowserPermission() === 'granted',
    permission: getBrowserPermission()
  };
  pushStateListeners.forEach((cb) => {
    try {
      cb(state);
    } catch {
      // ignore subscriber callback error
    }
  });
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const normalized = String(base64String || '').trim();
  if (!normalized) {
    throw new Error('VAPID public key is empty.');
  }
  const padding = '='.repeat((4 - (normalized.length % 4)) % 4);
  const base64 = (normalized + padding).replace(/-/g, '+').replace(/_/g, '/');
  let rawData = '';
  try {
    rawData = window.atob(base64);
  } catch (err: any) {
    throw new Error(`Invalid base64url VAPID public key: ${err?.message || String(err)}`);
  }
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  if (outputArray.byteLength !== 65) {
    throw new Error(
      `Invalid VAPID public key byte length (${outputArray.byteLength} bytes, expected 65 bytes).`
    );
  }
  return outputArray;
}

function uint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function getAuthToken(): Promise<string | null> {
  try {
    if (typeof (auth as any).authStateReady === 'function') {
      await (auth as any).authStateReady();
    }
  } catch {
    // ignore authStateReady error
  }
  const currentUser = auth.currentUser;
  if (!currentUser) return null;
  try {
    return await currentUser.getIdToken(false);
  } catch {
    try {
      return await currentUser.getIdToken(true);
    } catch {
      return null;
    }
  }
}

export const DEFAULT_VAPID_PUBLIC_KEY =
  (typeof import.meta !== 'undefined' &&
    (import.meta as any).env?.VITE_VAPID_PUBLIC_KEY &&
    String((import.meta as any).env.VITE_VAPID_PUBLIC_KEY).trim()) ||
  'BBN1_PmlbKtbKoCuaWQgiBn_zeGgzb416SxAK3cvqgHrE5JjnmB7mzVlCPvVJ3v9ddlgN6TcN_QOr1sTFm__WUw';

async function safeParseJsonResponse(res: Response): Promise<{ data: any; isHtml: boolean }> {
  const text = await res.text().catch(() => '');
  const trimmed = text.trim();
  if (!trimmed) return { data: null, isHtml: false };
  const looksHtml =
    trimmed.startsWith('<') ||
    trimmed.toLowerCase().startsWith('<!doctype') ||
    (res.headers.get('content-type') || '').toLowerCase().includes('text/html');
  if (looksHtml) {
    return { data: null, isHtml: true };
  }
  try {
    return { data: JSON.parse(trimmed), isHtml: false };
  } catch {
    return { data: null, isHtml: false };
  }
}

function resolveNotifyApiUrl(path: string): string {
  const base =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_NOTIFY_API_URL
      ? String((import.meta as any).env.VITE_NOTIFY_API_URL).trim().replace(/\/+$/, '')
      : '';
  return base ? `${base}${path}` : path;
}

export async function fetchVapidPublicKey(): Promise<string | null> {
  const envFallback =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_VAPID_PUBLIC_KEY
      ? String((import.meta as any).env.VITE_VAPID_PUBLIC_KEY).trim()
      : '';
  try {
    const res = await fetch(resolveNotifyApiUrl('/api/push/vapid-public-key'), {
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    });
    const { data, isHtml } = await safeParseJsonResponse(res);
    if (res.ok && !isHtml && data && data.ok && typeof data.publicKey === 'string' && data.publicKey.trim()) {
      cachedServerVapidOk = true;
      return data.publicKey.trim();
    }
    if (isHtml) {
      console.warn('[WaveLink Push] /api/push/vapid-public-key returned HTML instead of JSON; using configured fallback key.');
    }
  } catch (err) {
    console.warn('[WaveLink Push] VAPID public key fetch failed; using fallback key:', err);
  }
  return envFallback || DEFAULT_VAPID_PUBLIC_KEY;
}

async function waitForActiveWorker(reg: ServiceWorkerRegistration): Promise<ServiceWorkerRegistration> {
  if (reg.active) return reg;
  const pendingWorker = reg.installing || reg.waiting;
  if (pendingWorker) {
    await Promise.race([
      new Promise<void>((resolve) => {
        const onStateChange = () => {
          if (pendingWorker.state === 'activated' || pendingWorker.state === 'redundant') {
            pendingWorker.removeEventListener('statechange', onStateChange);
            resolve();
          }
        };
        pendingWorker.addEventListener('statechange', onStateChange);
        if (pendingWorker.state === 'activated' || pendingWorker.state === 'redundant') {
          pendingWorker.removeEventListener('statechange', onStateChange);
          resolve();
        }
      }),
      new Promise<void>((resolve) => setTimeout(resolve, 5000))
    ]);
  }
  return reg;
}

async function ensureServiceWorkerReady(): Promise<ServiceWorkerRegistration> {
  let reg = await navigator.serviceWorker.getRegistration('/');
  if (!reg) {
    reg = await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  } else {
    await reg.update().catch(() => {});
  }
  const readyReg = await Promise.race([
    navigator.serviceWorker.ready,
    waitForActiveWorker(reg)
  ]);
  if (!readyReg) {
    throw new Error('Service Worker failed to register or become ready.');
  }
  return waitForActiveWorker(readyReg);
}

function toPushSubscriptionEntry(subscription: PushSubscription): PushSubscriptionEntry | null {
  const json = subscription.toJSON();
  const endpoint = String(json.endpoint || subscription.endpoint || '').trim();
  const p256dh = String(json.keys?.p256dh || '').trim();
  const authKey = String(json.keys?.auth || '').trim();
  if (!endpoint.startsWith('https://') || !p256dh || !authKey) return null;

  const meta = detectClientDeviceMetadata();
  return {
    endpoint,
    expirationTime: json.expirationTime ?? null,
    keys: {
      p256dh,
      auth: authKey
    },
    deviceId: meta.deviceId,
    deviceName: meta.deviceName,
    platform: meta.platform,
    updatedAt: new Date().toISOString()
  };
}

function isValidClientPushEntry(item: any): item is PushSubscriptionEntry {
  return Boolean(
    item &&
      typeof item === 'object' &&
      typeof item.endpoint === 'string' &&
      item.endpoint.startsWith('https://') &&
      item.endpoint.length >= 10 &&
      item.endpoint.length <= 4096 &&
      item.keys &&
      typeof item.keys === 'object' &&
      typeof item.keys.p256dh === 'string' &&
      item.keys.p256dh.length >= 8 &&
      typeof item.keys.auth === 'string' &&
      item.keys.auth.length >= 4
  );
}

async function savePushSubscriptionToUserFirestore(
  uid: string,
  entry: PushSubscriptionEntry
): Promise<{ ok: boolean; deviceCount?: number; error?: string }> {
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDocFromServer(userRef).catch(() => getDoc(userRef));
    const existing: PushSubscriptionEntry[] =
      snap.exists() && Array.isArray(snap.data()?.pushSubscriptions)
        ? snap.data()!.pushSubscriptions
        : [];

    // Deduplicate strictly by endpoint and prune malformed legacy entries so Firestore rules pass cleanly
    const filtered = existing.filter(
      (item) => isValidClientPushEntry(item) && item.endpoint !== entry.endpoint
    );

    const nextList = [...filtered, entry].slice(-10);
    const nowIso = new Date().toISOString();
    if (snap.exists()) {
      await updateDoc(userRef, {
        pushSubscriptions: nextList,
        updatedAt: nowIso
      });
    } else {
      await setDoc(
        userRef,
        {
          pushSubscriptions: nextList,
          updatedAt: nowIso
        },
        { merge: true }
      );
    }
    return { ok: true, deviceCount: nextList.length };
  } catch (err: any) {
    const errMsg = err?.message || String(err) || 'Firestore write failed.';
    console.warn('[WaveLink Push] Client Firestore write error:', err);
    return { ok: false, error: errMsg };
  }
}

async function verifyPushSubscriptionInFirestore(
  uid: string,
  endpoint: string
): Promise<{ present: boolean; deviceCount: number }> {
  try {
    const snap = await getDocFromServer(doc(db, 'users', uid)).catch(() =>
      getDoc(doc(db, 'users', uid))
    );
    if (!snap.exists()) return { present: false, deviceCount: 0 };
    const list = Array.isArray(snap.data()?.pushSubscriptions)
      ? snap.data()!.pushSubscriptions
      : [];
    const match = list.find(
      (item: any) =>
        item &&
        item.endpoint === endpoint &&
        Boolean(item.keys?.p256dh) &&
        Boolean(item.keys?.auth)
    );
    return { present: Boolean(match), deviceCount: list.length };
  } catch {
    return { present: false, deviceCount: 0 };
  }
}

async function removePushSubscriptionFromUserFirestore(
  uid: string,
  endpoint?: string,
  deviceId?: string
): Promise<void> {
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDocFromServer(userRef).catch(() => getDoc(userRef));
    if (!snap.exists()) return;
    const existing: PushSubscriptionEntry[] = Array.isArray(snap.data()?.pushSubscriptions)
      ? snap.data()!.pushSubscriptions
      : [];
    const nextList = existing.filter((item) => {
      if (!isValidClientPushEntry(item)) return false;
      if (endpoint && item.endpoint === endpoint) return false;
      if (!endpoint && deviceId && item.deviceId === deviceId) return false;
      return true;
    });
    if (nextList.length !== existing.length) {
      await updateDoc(userRef, {
        pushSubscriptions: nextList,
        updatedAt: new Date().toISOString()
      });
    }
  } catch {
    // non-fatal cleanup
  }
}

async function persistSubscriptionOnBackend(
  uid: string,
  subscription: PushSubscription
): Promise<{ ok: boolean; error?: string; deviceCount?: number }> {
  const entry = toPushSubscriptionEntry(subscription);
  if (!entry) {
    return { ok: false, error: 'Browser returned an incomplete PushSubscription.' };
  }

  const token = await getAuthToken();
  if (!token) {
    return { ok: false, error: 'Please sign in to save push notifications to your account.' };
  }

  let backendError = '';
  let backendPersisted = false;
  let confirmedDeviceCount = 0;

  try {
    const res = await fetch(resolveNotifyApiUrl('/api/push/subscribe'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        subscription: {
          endpoint: entry.endpoint,
          expirationTime: entry.expirationTime ?? null,
          keys: entry.keys
        },
        deviceId: entry.deviceId,
        deviceName: entry.deviceName,
        platform: entry.platform
      })
    });

    const { data: parsedData, isHtml } = await safeParseJsonResponse(res);
    const data = parsedData || {};
    confirmedDeviceCount = Number(data?.deviceCount || 0);
    backendPersisted = Boolean(res.ok && !isHtml && data?.ok && data.persistedToDb);
    if (!backendPersisted) {
      backendError = isHtml
        ? `Backend /api/push/subscribe returned HTML (HTTP ${res.status}).`
        : data?.error || `Backend /api/push/subscribe returned HTTP ${res.status}.`;
    }
  } catch (err: any) {
    backendError = err?.message || String(err) || 'Failed to reach /api/push/subscribe.';
  }

  // Only fall back to a client-side Firestore write when /api/push/subscribe did not persist directly.
  if (!backendPersisted) {
    const savedDirect = await savePushSubscriptionToUserFirestore(uid, entry);
    if (!savedDirect.ok) {
      return {
        ok: false,
        error: `${backendError}${savedDirect.error ? ` (Firestore save error: ${savedDirect.error})` : ''}`
      };
    }
    confirmedDeviceCount = Math.max(confirmedDeviceCount, Number(savedDirect.deviceCount || 1));

    const verification = await verifyPushSubscriptionInFirestore(uid, entry.endpoint);
    if (verification.present) {
      confirmedDeviceCount = Math.max(confirmedDeviceCount, verification.deviceCount);
    }
  }

  console.info('[WaveLink Push] Confirmed subscription stored in Firestore users/{uid}.pushSubscriptions:', {
    uid,
    via: backendPersisted ? 'backend' : 'clientFirestore',
    endpoint: entry.endpoint,
    keys: {
      p256dhLength: entry.keys.p256dh.length,
      authLength: entry.keys.auth.length
    },
    deviceCount: Math.max(1, confirmedDeviceCount)
  });

  cachedSubscribedEndpoint = entry.endpoint;
  try {
    localStorage.setItem(PUSH_ENDPOINT_STORAGE_KEY, entry.endpoint);
  } catch {
    // ignore storage errors
  }
  emitPushStateChange();
  return { ok: true, deviceCount: Math.max(1, confirmedDeviceCount) };
}

async function getOrCreateMatchingPushSubscription(
  registration: ServiceWorkerRegistration,
  vapidPublicKey: string
): Promise<PushSubscription> {
  const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey);
  let subscription = await registration.pushManager.getSubscription();

  if (subscription && subscription.options?.applicationServerKey) {
    const existingKey = new Uint8Array(subscription.options.applicationServerKey);
    if (!uint8ArraysEqual(existingKey, applicationServerKey)) {
      await subscription.unsubscribe().catch(() => {});
      subscription = null;
    }
  }

  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey as any
    });
  }

  return subscription;
}

export async function subscribeToNativePush(
  uid?: string
): Promise<{
  success: boolean;
  error?: string;
  permission: NotificationPermission | 'unsupported';
  subscriptionId?: string;
}> {
  const currentPerm = getBrowserPermission();
  if (typeof window === 'undefined') {
    cachedLastError = 'Browser window context is unavailable.';
    return { success: false, error: cachedLastError, permission: currentPerm };
  }
  if (!window.isSecureContext && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    cachedLastError = 'Web Push requires HTTPS (or localhost) to subscribe.';
    return { success: false, error: cachedLastError, permission: currentPerm };
  }
  if (
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    typeof Notification === 'undefined'
  ) {
    cachedLastError = 'Web Push (ServiceWorker / PushManager) is not supported in this browser.';
    return { success: false, error: cachedLastError, permission: currentPerm };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      cachedLastError =
        permission === 'denied'
          ? 'Notifications are blocked (permission: denied). Allow notifications in browser site settings and try again.'
          : `Notification permission was not granted (${permission}).`;
      emitPushStateChange();
      return { success: false, error: cachedLastError, permission };
    }

    const registration = await ensureServiceWorkerReady();
    const vapidPublicKey = await fetchVapidPublicKey();
    if (!vapidPublicKey) {
      cachedLastError = 'Failed to retrieve VAPID public key from server.';
      return { success: false, error: cachedLastError, permission };
    }

    const targetUid = uid || auth.currentUser?.uid;
    if (!targetUid) {
      cachedLastError = 'User must be signed in to save push notifications.';
      return { success: false, error: cachedLastError, permission };
    }

    const subscription = await getOrCreateMatchingPushSubscription(registration, vapidPublicKey);
    const subJson = subscription.toJSON();
    console.info('[WaveLink Push] pushManager.subscribe() succeeded:', {
      endpoint: subJson.endpoint || subscription.endpoint,
      keys: {
        hasP256dh: Boolean(subJson.keys?.p256dh),
        hasAuth: Boolean(subJson.keys?.auth)
      }
    });

    const saved = await persistSubscriptionOnBackend(targetUid, subscription);
    if (!saved.ok) {
      cachedLastError = saved.error || 'Failed to store push subscription on account.';
      return { success: false, error: cachedLastError, permission };
    }

    cachedLastError = null;
    return {
      success: true,
      permission,
      subscriptionId: subscription.endpoint
    };
  } catch (err: any) {
    const prefix = err?.name && err?.message && !String(err.message).startsWith(err.name) ? `${err.name}: ` : '';
    const errMsg = `${prefix}${err?.message || String(err) || 'Failed to subscribe to Web Push.'}`;
    cachedLastError = errMsg;
    console.error('[WaveLink Push Subscription Error]:', err);
    return { success: false, error: errMsg, permission: getBrowserPermission() };
  }
}

export async function syncExistingPushSubscription(uid?: string): Promise<void> {
  const targetUid = uid || auth.currentUser?.uid;
  if (!targetUid) return;
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    cachedLastError = 'Web Push is not supported in this browser.';
    return;
  }
  const perm = getBrowserPermission();
  if (perm !== 'granted') {
    cachedSubscribedEndpoint = null;
    if (perm === 'denied') {
      cachedLastError = 'Notifications permission is blocked in browser settings.';
    }
    emitPushStateChange();
    return;
  }

  if (inFlightSyncPromise) {
    return inFlightSyncPromise;
  }

  inFlightSyncPromise = (async () => {
    try {
      const registration = await ensureServiceWorkerReady();
      const activeSwScript = registration.active?.scriptURL || '';
      if (activeSwScript && !activeSwScript.endsWith('/sw.js')) {
        console.warn('[WaveLink Push] Replacing non-/sw.js Service Worker:', activeSwScript);
        await registration.unregister().catch(() => {});
        await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
      }
      const latestReg = await ensureServiceWorkerReady();
      const existingSub = await latestReg.pushManager.getSubscription();
      if (!existingSub) {
        // Permission is granted but this specific device/browser has no active PushSubscription yet
        cachedSubscribedEndpoint = null;
        try {
          localStorage.removeItem(PUSH_ENDPOINT_STORAGE_KEY);
        } catch {
          // ignore storage errors
        }
        emitPushStateChange();
      }
      const vapidPublicKey = await fetchVapidPublicKey();
      if (!vapidPublicKey) {
        cachedLastError = 'VAPID public key is unavailable from the server.';
        emitPushStateChange();
        return;
      }

      const subscription = await getOrCreateMatchingPushSubscription(latestReg, vapidPublicKey);
      const saved = await persistSubscriptionOnBackend(targetUid, subscription);
      if (!saved.ok) {
        cachedLastError = saved.error || 'Failed to save push subscription to account.';
        console.warn('[WaveLink Push] Background subscription sync failed:', saved.error);
        emitPushStateChange();
        return;
      }
      cachedLastError = null;
    } catch (err: any) {
      cachedLastError = err?.message || String(err) || 'Failed to sync push subscription.';
      console.warn('[WaveLink Push] Subscription sync notice:', cachedLastError);
      emitPushStateChange();
    } finally {
      inFlightSyncPromise = null;
    }
  })();

  return inFlightSyncPromise;
}

export function getBrowserPermission(): NotificationPermission | 'unsupported' {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

export function getOneSignalAppId(): string {
  return 'native-vapid';
}

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent || '');
}

export function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as any).standalone === true
  );
}

export function subscribeToOneSignalStateChanges(
  callback: (state: { subscribed: boolean; permission: string }) => void
): () => void {
  pushStateListeners.add(callback);
  return () => {
    pushStateListeners.delete(callback);
  };
}

export async function checkNotifyServerHealth(): Promise<NotifyServerHealthResult> {
  const t0 = performance.now();
  try {
    const res = await fetch(resolveNotifyApiUrl('/api/push/vapid-public-key'), {
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    });
    const { data, isHtml } = await safeParseJsonResponse(res);
    const latency = Math.round(performance.now() - t0);
    const ok = Boolean(res.ok && !isHtml && data?.ok && data?.publicKey);
    cachedServerVapidOk = ok;
    return {
      ok,
      reachable: res.ok && !isHtml,
      onesignalConfigured: ok,
      appIdConfigured: ok,
      missingEnvVars: ok ? [] : ['VAPID_PUBLIC_KEY'],
      httpStatus: res.status,
      latencyMs: latency,
      ...(isHtml ? { error: 'VAPID endpoint returned HTML instead of JSON.' } : {})
    };
  } catch (err: any) {
    cachedServerVapidOk = false;
    return {
      ok: false,
      reachable: false,
      onesignalConfigured: false,
      appIdConfigured: false,
      missingEnvVars: ['VAPID_PUBLIC_KEY'],
      error: err?.message || 'Server unreachable'
    };
  }
}

export async function initOneSignal(): Promise<boolean> {
  if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    await ensureServiceWorkerReady().catch(() => null);
  }
  return true;
}

export async function loginOneSignalUser(uid?: string): Promise<void> {
  if (uid && getBrowserPermission() === 'granted') {
    await syncExistingPushSubscription(uid).catch(() => {});
  }
}

export async function logoutOneSignalUser(): Promise<void> {
  try {
    const meta = detectClientDeviceMetadata();
    let endpoint = cachedSubscribedEndpoint || '';

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration('/');
      if (reg) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          endpoint = sub.endpoint || endpoint;
          await sub.unsubscribe().catch(() => {});
        }
      }
    }

    const uid = auth.currentUser?.uid;
    const token = await getAuthToken();
    if (uid && token) {
      let unsubPersisted = false;
      try {
        const res = await fetch(resolveNotifyApiUrl('/api/push/unsubscribe'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            endpoint: endpoint || undefined,
            deviceId: meta.deviceId
          })
        });
        const { data } = await safeParseJsonResponse(res);
        unsubPersisted = Boolean(res.ok && data?.ok && data?.persistedToDb);
      } catch {
        // fallback below
      }
      if (!unsubPersisted) {
        await removePushSubscriptionFromUserFirestore(uid, endpoint || undefined, meta.deviceId);
      }
    }
  } catch {
    // ignore cleanup error
  } finally {
    cachedSubscribedEndpoint = null;
    try {
      localStorage.removeItem(PUSH_ENDPOINT_STORAGE_KEY);
    } catch {
      // ignore storage error
    }
    emitPushStateChange();
  }
}

export async function requestOneSignalPushPermission(
  uid?: string
): Promise<{
  success: boolean;
  error?: string;
  permission: NotificationPermission | 'unsupported';
  subscriptionId?: string;
}> {
  return subscribeToNativePush(uid);
}

export async function optOutOneSignalPush(): Promise<void> {
  await logoutOneSignalUser();
}

export function getOneSignalDiagnostics(
  expectedUid?: string | null,
  savedDeviceCount = 0
): OneSignalDiagnostics {
  const perm = getBrowserPermission();
  const permGranted = perm === 'granted';
  const uid = expectedUid || auth.currentUser?.uid || null;
  const swSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  // Require a verified subscription endpoint on THIS device so a subscription on desktop doesn't hide "Enable notifications" on mobile
  const isSub = permGranted && Boolean(cachedSubscribedEndpoint);
  const resolvedCount = Math.max(savedDeviceCount, isSub ? 1 : 0);

  return {
    appId: 'native-vapid',
    onesignalConfigured: cachedServerVapidOk,
    appIdConfigured: true,
    permissionGranted: permGranted,
    pushSubscribed: isSub,
    externalIdLinked: Boolean(uid) && resolvedCount > 0,
    externalId: uid,
    subscriptionId: cachedSubscribedEndpoint,
    lastError: cachedLastError,
    serverReachable: cachedServerVapidOk,
    serverStatusOk: cachedServerVapidOk,
    sdkReady: swSupported,
    permission: perm,
    subscribed: isSub,
    userLinked: Boolean(uid) && resolvedCount > 0,
    expectedUid: uid,
    savedDeviceCount: resolvedCount,
    isIOS: isIOSDevice(),
    isStandalonePWA: isStandalonePWA(),
    appIdPreview: 'Web Push (VAPID)',
    sdkError: swSupported ? null : 'Service Worker unsupported in this browser'
  };
}

export function attachOneSignalPermissionResyncListeners(
  getUid?: () => string | null
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      const uid = getUid ? getUid() : auth.currentUser?.uid || null;
      if (uid && getBrowserPermission() === 'granted') {
        void syncExistingPushSubscription(uid);
      }
    }
  };
  document.addEventListener('visibilitychange', handleVisibility);
  return () => {
    document.removeEventListener('visibilitychange', handleVisibility);
  };
}

export async function resyncOneSignalPermissionAndSubscription(uid?: string): Promise<void> {
  await syncExistingPushSubscription(uid);
}

export async function sendOneSignalNotifyRequest(params: TriggerNotifyParams): Promise<any> {
  const token = await getAuthToken();
  if (!token) {
    console.warn('[WaveLink Push Notice] Skipped /api/notify because no signed-in Firebase ID token is available yet.', {
      recipientUid: params.recipientUid,
      type: params.type
    });
    return {
      ok: false,
      status: 401,
      subscriptionsFound: 0,
      sentCount: 0,
      errors: ['Sign-in required: missing Firebase ID token.'],
      skippedReason: 'unauthenticated'
    };
  }
  const res = await fetch(resolveNotifyApiUrl('/api/notify'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(params)
  });

  const rawText = await res.text().catch(() => '');
  let data: any = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = {
        ok: false,
        subscriptionsFound: 0,
        sentCount: 0,
        errors: [`Non-JSON response from /api/notify: ${rawText.slice(0, 200)}`],
        rawText: rawText.slice(0, 300)
      };
    }
  }
  if (!data || typeof data !== 'object' || Object.keys(data).length === 0) {
    data = {
      ok: false,
      subscriptionsFound: 0,
      sentCount: 0,
      errors: [`Empty JSON object or blank response received from /api/notify (HTTP ${res.status})`]
    };
  }

  const subscriptionsFound = Number(data?.subscriptionsFound ?? data?.attempted ?? 0);
  const sentCount = Number(data?.sentCount ?? data?.recipients ?? 0);
  const errors = Array.isArray(data?.errors) ? data.errors : [];

  // HTTP 200 or no_subscriptions is never a blocking failure (recipient may not have enabled push yet)
  if (res.status === 200 || res.ok || data?.skippedReason === 'no_subscriptions') {
    if (!data?.ok || sentCount === 0 || errors.length > 0) {
      console.warn('[WaveLink Push Notice]', {
        status: res.status,
        ok: Boolean(data?.ok),
        subscriptionsFound,
        sentCount,
        errors,
        skippedReason: data?.skippedReason || null,
        data,
        recipientUid: params.recipientUid,
        type: params.type
      });
    }
    return {
      ok: true,
      status: res.status,
      subscriptionsFound,
      sentCount,
      errors,
      ...(typeof data === 'object' && data !== null ? data : {})
    };
  }

  const errorMsg =
    data?.error ||
    data?.message ||
    (typeof data?.rawText === 'string' && data.rawText ? data.rawText : '') ||
    `Failed to send notification (HTTP ${res.status})`;

  console.error('[WaveLink Push API Error]', {
    status: res.status,
    data,
    recipientUid: params.recipientUid,
    type: params.type
  });

  const errObj: any = new Error(errorMsg);
  errObj.status = res.status;
  errObj.data = data;
  throw errObj;
}

export function triggerOneSignalNotifyNonBlocking(params: TriggerNotifyParams): void {
  // Run safely in the background so message sending never blocks or surfaces a push error banner
  void sendOneSignalNotifyRequest(params).catch((err: any) => {
    console.warn('[WaveLink Background Push Notice]:', {
      status: err?.status,
      message: err?.message || String(err),
      data: err?.data,
      recipientUid: params.recipientUid,
      type: params.type
    });
  });
}

const recentSwDisplayedKeys = new Map<string, number>();
const SW_DISPLAY_DEDUPE_TTL_MS = 12_000;

export function markSwPushDisplayed(data?: Record<string, any>): void {
  if (!data || typeof data !== 'object') return;
  const now = Date.now();
  const keys = [
    data.conversationId ? `conv:${String(data.conversationId)}` : '',
    data.entityId ? `entity:${String(data.entityId)}` : '',
    data.callId ? `call:${String(data.callId)}` : '',
    data.type && data.senderUid ? `pair:${String(data.type)}:${String(data.senderUid)}` : ''
  ].filter(Boolean);

  for (const key of keys) {
    recentSwDisplayedKeys.set(key, now);
  }
  if (recentSwDisplayedKeys.size > 100) {
    for (const [k, ts] of recentSwDisplayedKeys.entries()) {
      if (now - ts > SW_DISPLAY_DEDUPE_TTL_MS) {
        recentSwDisplayedKeys.delete(k);
      }
    }
  }
}

export function wasSwPushRecentlyDisplayed(params: {
  entityId?: string;
  conversationId?: string;
  type?: string;
  actorId?: string;
}): boolean {
  const now = Date.now();
  const candidates = [
    params.conversationId ? `conv:${params.conversationId}` : '',
    params.entityId ? `conv:${params.entityId}` : '',
    params.entityId ? `entity:${params.entityId}` : '',
    params.entityId ? `call:${params.entityId}` : '',
    params.type && params.actorId ? `pair:${params.type}:${params.actorId}` : ''
  ].filter(Boolean);

  for (const key of candidates) {
    const ts = recentSwDisplayedKeys.get(key);
    if (ts && now - ts <= SW_DISPLAY_DEDUPE_TTL_MS) {
      return true;
    }
  }
  return false;
}

export async function showForegroundSystemNotification(params: {
  title: string;
  body: string;
  url?: string;
  silent?: boolean;
  data?: Record<string, any>;
}): Promise<boolean> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }

  const notifData = params.data && typeof params.data === 'object' ? params.data : {};
  const chatId = String(notifData.chatId || notifData.conversationId || notifData.entityId || '');
  if (
    chatId &&
    (window as any).__wavelinkActiveChatId === chatId &&
    document.visibilityState === 'visible'
  ) {
    return false; // Suppress notification if chat is currently open and visible
  }
  const title = String(params.title || 'WaveLink');
  const targetUrl = String(params.url || '/');
  const isSilent = Boolean(params.silent);
  const notifOptions: NotificationOptions = {
    body: String(params.body || 'New message or update on WaveLink'),
    icon: '/wavelink-logo.png',
    badge: '/wavelink-logo.png',
    tag: Date.now().toString(),
    silent: isSilent,
    data: {
      ...(params.data || {}),
      url: targetUrl
    }
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg =
        (await navigator.serviceWorker.getRegistration('/')) ||
        (await Promise.race<ServiceWorkerRegistration | null>([
          navigator.serviceWorker.ready,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500))
        ]));
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          ...notifOptions,
          renotify: true
        } as NotificationOptions);
        return true;
      }
    }
  } catch {
    // fall through to window Notification constructor
  }

  try {
    const n = new Notification(title, notifOptions);
    n.onclick = () => {
      try {
        window.focus();
        if (targetUrl && targetUrl !== '/') {
          window.history.pushState({}, '', targetUrl);
        }
      } catch {
        // ignore click navigation errors
      }
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

export const ONESIGNAL_CLICK_EVENT = 'wavelink:nativesignal-click';
