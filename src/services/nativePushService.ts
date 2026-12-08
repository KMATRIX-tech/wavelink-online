import { auth } from '../firebase';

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
  isIOS: boolean;
  isStandalonePWA: boolean;
  appIdPreview: string;
  sdkError: string | null;
}

export type OneSignalNotifyType = 'message' | 'photo' | 'voice' | 'call' | 'test';

export interface TriggerNotifyParams {
  type: OneSignalNotifyType;
  recipientUid: string;
  conversationId?: string;
  callId?: string;
  callType?: 'voice' | 'video';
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

export interface OneSignalSendLogEntry {
  id: string;
  timestamp: string;
  type: string;
  recipientUid: string;
  success: boolean;
  ok?: boolean;
  rawResponse?: any;
  detail?: string;
  httpStatus?: number;
  attempts?: number;
  oneSignalId?: string;
  error?: string;
}

const recentSendLogs: OneSignalSendLogEntry[] = [];

export function clearRecentSendResults(): void {
  recentSendLogs.length = 0;
}

export function getRecentSendResults(): OneSignalSendLogEntry[] {
  return [...recentSendLogs];
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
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
    if (data && data.ok && typeof data.publicKey === 'string') {
      return data.publicKey;
    }
  } catch (err) {
    console.error('[WaveLink Push] Failed to fetch VAPID public key:', err);
  }
  return DEFAULT_VAPID_PUBLIC_KEY;
}

export async function subscribeToNativePush(uid?: string): Promise<{ success: boolean; error?: string; permission: NotificationPermission | 'unsupported'; subscriptionId?: string }> {
  const currentPerm = getBrowserPermission();
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { success: false, error: 'Push notifications are not supported by this browser.', permission: currentPerm };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return { success: false, error: 'Notification permission was denied.', permission };
    }

    const registration = await navigator.serviceWorker.ready;
    const vapidPublicKey = await fetchVapidPublicKey();
    if (!vapidPublicKey) {
      return { success: false, error: 'Failed to retrieve VAPID public key from server.', permission };
    }

    const convertedKey = urlBase64ToUint8Array(vapidPublicKey);
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedKey as any
      });
    }

    const token = await getAuthToken();
    if (!token) {
      return { success: false, error: 'User must be signed in to register push subscription.', permission };
    }

    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ subscription, userId: uid || auth.currentUser?.uid })
    });

    const data = await res.json();
    if (!res.ok || !data.ok) {
      return { success: false, error: data?.error || 'Failed to save push subscription on server.', permission };
    }

    return { success: true, permission, subscriptionId: 'native-sub' };
  } catch (err: any) {
    console.error('[WaveLink Push Subscription Error]:', err);
    return { success: false, error: err?.message || String(err) || 'Failed to subscribe to push.', permission: getBrowserPermission() };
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

export function subscribeToOneSignalStateChanges(_callback: (state: any) => void): () => void {
  return () => {};
}

export async function checkNotifyServerHealth(): Promise<NotifyServerHealthResult> {
  const t0 = performance.now();
  try {
    const res = await fetch('/api/push/vapid-public-key');
    const data = await res.json();
    const latency = Math.round(performance.now() - t0);
    return {
      ok: Boolean(data?.ok),
      reachable: res.ok,
      onesignalConfigured: true,
      appIdConfigured: true,
      missingEnvVars: [],
      httpStatus: res.status,
      latencyMs: latency
    };
  } catch (err: any) {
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

// Aliases and compatibility functions for existing codebase
export async function initOneSignal(): Promise<boolean> {
  return true;
}

export async function loginOneSignalUser(_uid?: string): Promise<void> {
  if (_uid) {
    await subscribeToNativePush(_uid).catch(() => {});
  }
}

export async function logoutOneSignalUser(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await sub.unsubscribe();
      }
    }
  } catch {}
}

export async function requestOneSignalPushPermission(uid?: string): Promise<{ success: boolean; error?: string; permission: NotificationPermission | 'unsupported'; subscriptionId?: string }> {
  return subscribeToNativePush(uid);
}

export async function optOutOneSignalPush(): Promise<void> {
  await logoutOneSignalUser();
}

export function getOneSignalDiagnostics(expectedUid?: string | null): OneSignalDiagnostics {
  const perm = getBrowserPermission();
  const permGranted = perm === 'granted';
  const uid = expectedUid || auth.currentUser?.uid || null;
  return {
    appId: 'native-vapid',
    onesignalConfigured: true,
    appIdConfigured: true,
    permissionGranted: permGranted,
    pushSubscribed: permGranted,
    externalIdLinked: Boolean(uid),
    externalId: uid,
    subscriptionId: 'native-sub',
    lastError: null,
    serverReachable: true,
    serverStatusOk: true,
    sdkReady: true,
    permission: perm,
    subscribed: permGranted,
    userLinked: Boolean(uid),
    expectedUid: uid,
    isIOS: isIOSDevice(),
    isStandalonePWA: isStandalonePWA(),
    appIdPreview: 'native-vapid',
    sdkError: null
  };
}

export function attachOneSignalPermissionResyncListeners(_onStateChange?: (state: { subscribed: boolean; permission: string }) => void): () => void {
  return () => {};
}

export async function resyncOneSignalPermissionAndSubscription(_uid?: string): Promise<void> {}

export async function sendOneSignalNotifyRequest(params: TriggerNotifyParams): Promise<any> {
  const token = await getAuthToken();
  let res: Response;
  let data: any = {};
  try {
    res = await fetch('/api/notify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify(params)
    });
    data = await res.json().catch(() => ({}));
  } catch (err: any) {
    const logEntry: OneSignalSendLogEntry = {
      id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
      type: params.type,
      recipientUid: params.recipientUid,
      success: false,
      ok: false,
      httpStatus: 0,
      error: err?.message || 'Network error',
      detail: String(err)
    };
    recentSendLogs.unshift(logEntry);
    if (recentSendLogs.length > 10) recentSendLogs.pop();
    throw err;
  }

  const success = res.ok && Boolean(data.ok);
  const logEntry: OneSignalSendLogEntry = {
    id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    timestamp: new Date().toISOString(),
    type: params.type,
    recipientUid: params.recipientUid,
    success,
    ok: success,
    httpStatus: res.status,
    detail: success ? `Delivered to ${data.recipients ?? 1} device(s)` : undefined,
    error: !success ? (data?.error || `HTTP ${res.status}`) : undefined,
    rawResponse: JSON.stringify(data)
  };
  recentSendLogs.unshift(logEntry);
  if (recentSendLogs.length > 10) recentSendLogs.pop();

  if (!success) {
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
