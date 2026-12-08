import { auth, db, detectClientDeviceMetadata } from '../firebase';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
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
  | 'voice'
  | 'call'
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
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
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
  'BBN1_PmlbKtbKoCuaWQgiBn_zeGgzb416SxAK3cvqgHrE5JjnmB7mzVlCPvVJ3v9ddlgN6TcN_QOr1sTFm__WUw';

export async function fetchVapidPublicKey(): Promise<string | null> {
  try {
    const res = await fetch('/api/push/vapid-public-key');
    const data = await res.json();
    if (data && data.ok && typeof data.publicKey === 'string' && data.publicKey.trim()) {
      cachedServerVapidOk = true;
      return data.publicKey.trim();
    }
  } catch (err) {
    console.error('[WaveLink Push] Failed to fetch VAPID public key:', err);
  }
  return DEFAULT_VAPID_PUBLIC_KEY;
}

async function ensureServiceWorkerReady(): Promise<ServiceWorkerRegistration> {
  let reg = await navigator.serviceWorker.getRegistration('/');
  if (!reg) {
    reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  }
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<ServiceWorkerRegistration>((resolve) => setTimeout(() => resolve(reg!), 4000))
  ]);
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

async function savePushSubscriptionToUserFirestore(
  uid: string,
  entry: PushSubscriptionEntry
): Promise<boolean> {
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    const existing: PushSubscriptionEntry[] =
      snap.exists() && Array.isArray(snap.data()?.pushSubscriptions)
        ? snap.data()!.pushSubscriptions
        : [];

    const filtered = existing.filter((item) => {
      if (!item || typeof item !== 'object') return false;
      if (item.endpoint === entry.endpoint) return false;
      if (entry.deviceId && item.deviceId && item.deviceId === entry.deviceId) return false;
      return true;
    });

    const nextList = [...filtered, entry].slice(-10);
    await updateDoc(userRef, {
      pushSubscriptions: nextList,
      updatedAt: new Date().toISOString()
    });
    return true;
  } catch (err) {
    console.warn('[WaveLink Push] Client Firestore fallback write notice:', err);
    return false;
  }
}

async function removePushSubscriptionFromUserFirestore(
  uid: string,
  endpoint?: string,
  deviceId?: string
): Promise<void> {
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    if (!snap.exists()) return;
    const existing: PushSubscriptionEntry[] = Array.isArray(snap.data()?.pushSubscriptions)
      ? snap.data()!.pushSubscriptions
      : [];
    const nextList = existing.filter((item) => {
      if (!item || typeof item !== 'object') return false;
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

  const res = await fetch('/api/push/subscribe', {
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

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) {
    const savedDirect = await savePushSubscriptionToUserFirestore(uid, entry);
    if (!savedDirect) {
      return {
        ok: false,
        error: data?.error || `Failed to save push subscription (HTTP ${res.status}).`
      };
    }
  } else if (!data.persistedToDb) {
    await savePushSubscriptionToUserFirestore(uid, entry);
  }

  cachedSubscribedEndpoint = entry.endpoint;
  try {
    localStorage.setItem(PUSH_ENDPOINT_STORAGE_KEY, entry.endpoint);
  } catch {
    // ignore storage errors
  }
  emitPushStateChange();
  return { ok: true, deviceCount: data?.deviceCount };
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
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    cachedLastError = 'Push notifications are not supported by this browser.';
    return { success: false, error: cachedLastError, permission: currentPerm };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      cachedLastError = 'Notification permission was denied.';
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
      cachedLastError = 'User must be signed in to register push notifications.';
      return { success: false, error: cachedLastError, permission };
    }

    const subscription = await getOrCreateMatchingPushSubscription(registration, vapidPublicKey);
    const saved = await persistSubscriptionOnBackend(targetUid, subscription);
    if (!saved.ok) {
      cachedLastError = saved.error || 'Failed to store push subscription.';
      return { success: false, error: cachedLastError, permission };
    }

    cachedLastError = null;
    return {
      success: true,
      permission,
      subscriptionId: subscription.endpoint
    };
  } catch (err: any) {
    const errMsg = err?.message || String(err) || 'Failed to subscribe to push.';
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
    return;
  }
  if (getBrowserPermission() !== 'granted') {
    cachedSubscribedEndpoint = null;
    emitPushStateChange();
    return;
  }

  try {
    const registration = await ensureServiceWorkerReady();
    const vapidPublicKey = await fetchVapidPublicKey();
    if (!vapidPublicKey) return;

    const subscription = await getOrCreateMatchingPushSubscription(registration, vapidPublicKey);
    await persistSubscriptionOnBackend(targetUid, subscription);
  } catch {
    // non-fatal silent sync
  }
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
    const res = await fetch('/api/push/vapid-public-key');
    const data = await res.json();
    const latency = Math.round(performance.now() - t0);
    const ok = Boolean(res.ok && data?.ok && data?.publicKey);
    cachedServerVapidOk = ok;
    return {
      ok,
      reachable: res.ok,
      onesignalConfigured: ok,
      appIdConfigured: ok,
      missingEnvVars: ok ? [] : ['VAPID_PUBLIC_KEY'],
      httpStatus: res.status,
      latencyMs: latency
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
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          endpoint: endpoint || undefined,
          deviceId: meta.deviceId
        })
      }).catch(() => {});
      await removePushSubscriptionFromUserFirestore(uid, endpoint || undefined, meta.deviceId);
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
  const isSub = permGranted && (Boolean(cachedSubscribedEndpoint) || savedDeviceCount > 0);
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
  const res = await fetch('/api/notify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(params)
  });
  const data = await res.json().catch(() => ({}));

  if (!res.ok || !data?.ok) {
    const errorMsg = data?.error || `Failed to send notification (HTTP ${res.status})`;
    const errObj: any = new Error(errorMsg);
    errObj.status = res.status;
    errObj.data = data;
    throw errObj;
  }
  return { ok: true, status: res.status, ...data };
}

export function triggerOneSignalNotifyNonBlocking(params: TriggerNotifyParams): void {
  void sendOneSignalNotifyRequest(params).catch(() => {});
}

export const ONESIGNAL_CLICK_EVENT = 'wavelink:nativesignal-click';
