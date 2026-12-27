import { initializeApp } from 'firebase/app';
import { getAuth, onIdTokenChanged } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  setLogLevel,
  doc,
  getDoc,
  setDoc
} from 'firebase/firestore';
import { initializeAppCheck, ReCaptchaV3Provider, getToken as getAppCheckToken } from 'firebase/app-check';
import firebaseAppletConfig from '../firebase-applet-config.json';
import type { UserProfile } from './types';

export const firebaseConfig = {
  ...firebaseAppletConfig
};

// Silence transient WebChannel probe warnings so 10s offline fallback checks do not emit false-positive console errors
setLogLevel('silent');

const app = initializeApp(firebaseConfig);

const targetDatabaseId = firebaseConfig.firestoreDatabaseId || 'ai-studio-remixremixwaveli-0bcdbee7-e3d1-46ba-ab1a-3448613d34ac';

// Initialize Firestore once with memory cache to prevent multi-tab offline assertion failures
let firestoreDb: ReturnType<typeof getFirestore>;
try {
  firestoreDb = initializeFirestore(
    app,
    {
      localCache: memoryLocalCache()
    },
    targetDatabaseId
  );
} catch {
  try {
    firestoreDb = initializeFirestore(app, {}, targetDatabaseId);
  } catch {
    firestoreDb = getFirestore(app, targetDatabaseId);
  }
}

export const db = firestoreDb;

export const auth = getAuth(app);

// ============================================================================
// SERVICE WORKER SESSION SYNC (IndexedDB)
// Stores the signed-in user's session so /sw.js can send inline replies & mark read
// ============================================================================
const SW_SESSION_DB_NAME = 'wavelink_sw_session_db';
const SW_SESSION_STORE_NAME = 'session';
const SW_SESSION_KEY = 'current';

function writeSwSessionRecord(record: Record<string, any> | null): void {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return;
  try {
    const req = window.indexedDB.open(SW_SESSION_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const dbInst = req.result;
      if (!dbInst.objectStoreNames.contains(SW_SESSION_STORE_NAME)) {
        dbInst.createObjectStore(SW_SESSION_STORE_NAME);
      }
    };
    req.onsuccess = () => {
      try {
        const dbInst = req.result;
        const tx = dbInst.transaction(SW_SESSION_STORE_NAME, 'readwrite');
        const store = tx.objectStore(SW_SESSION_STORE_NAME);
        if (record) {
          store.put(record, SW_SESSION_KEY);
        } else {
          store.delete(SW_SESSION_KEY);
        }
        tx.oncomplete = () => dbInst.close();
        tx.onerror = () => dbInst.close();
      } catch {
        // ignore IndexedDB transaction error
      }
    };
  } catch {
    // ignore IndexedDB open error
  }
}

export async function readSwSessionPhotoUrl(uid: string): Promise<string | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window) || !uid) return null;
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(SW_SESSION_DB_NAME, 1);
      req.onerror = () => resolve(null);
      req.onsuccess = () => {
        try {
          const dbInst = req.result;
          if (!dbInst.objectStoreNames.contains(SW_SESSION_STORE_NAME)) {
            dbInst.close();
            resolve(null);
            return;
          }
          const tx = dbInst.transaction(SW_SESSION_STORE_NAME, 'readonly');
          const store = tx.objectStore(SW_SESSION_STORE_NAME);
          const getReq = store.get(SW_SESSION_KEY);
          getReq.onsuccess = () => {
            const rec = getReq.result;
            resolve(rec && rec.uid === uid && typeof rec.photoURL === 'string' ? rec.photoURL : null);
          };
          getReq.onerror = () => resolve(null);
          tx.oncomplete = () => dbInst.close();
          tx.onerror = () => dbInst.close();
        } catch {
          resolve(null);
        }
      };
    } catch {
      resolve(null);
    }
  });
}

export async function syncAuthUserToSwSession(user: ReturnType<typeof getAuth>['currentUser']): Promise<void> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return;
  if (!user) {
    writeSwSessionRecord(null);
    return;
  }
  try {
    const tokenResult = await user.getIdTokenResult(false).catch(() => null);
    const idToken = tokenResult?.token || (await user.getIdToken(false).catch(() => ''));
    const cachedProf = userProfileMemoryCache.get(user.uid)?.profile;
    const notifyApiBase =
      typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_NOTIFY_API_URL
        ? String((import.meta as any).env.VITE_NOTIFY_API_URL).trim().replace(/\/+$/, '')
        : '';
    const expiresAt = tokenResult?.expirationTime
      ? new Date(tokenResult.expirationTime).getTime()
      : Date.now() + 50 * 60 * 1000;
    writeSwSessionRecord({
      uid: user.uid,
      email: user.email || '',
      displayName: cachedProf?.displayName || user.displayName || '',
      photoURL: cachedProf?.customPhotoURL || cachedProf?.photoURL || user.photoURL || '',
      idToken,
      refreshToken: user.refreshToken || '',
      expiresAt,
      apiKey: firebaseConfig.apiKey || '',
      projectId: firebaseConfig.projectId || 'formal-photon-n48x0',
      databaseId: targetDatabaseId,
      notifyApiBase,
      updatedAt: Date.now()
    });
  } catch {
    // non-fatal
  }
}

if (typeof window !== 'undefined' && 'indexedDB' in window) {
  onIdTokenChanged(auth, (user) => {
    void syncAuthUserToSwSession(user);
  });
}

// ============================================================================
// CLOUDINARY UPLOAD ERROR FORMATTER (Zero Firebase Storage anywhere)
// ============================================================================
export function formatCloudinaryUploadError(
  error: unknown,
  context?: { action?: string }
): { code: string; message: string; friendlyMessage: string } {
  const errObj = error as { code?: unknown; message?: unknown };
  const rawCode = typeof errObj?.code === 'string' && errObj.code.trim() ? errObj.code.trim() : '';
  let rawMessage = error instanceof Error ? error.message : String(error || 'Unknown error');
  if (rawMessage.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMessage) as { error?: unknown; path?: unknown };
      if (typeof parsed?.error === 'string' && parsed.error.trim()) {
        rawMessage = parsed.path ? `${parsed.error.trim()} (${String(parsed.path)})` : parsed.error.trim();
      }
    } catch {
      // keep rawMessage
    }
  }
  const lower = rawMessage.toLowerCase();

  let code = rawCode || 'cloudinary/upload-failed';
  let friendlyMessage = rawMessage || 'Upload failed. Please tap Retry to try again.';

  if (lower.includes('permission-denied') || lower.includes('insufficient permissions')) {
    code = 'firestore/permission-denied';
    friendlyMessage = rawMessage;
  } else if (lower.includes('network') || lower.includes('failed to fetch')) {
    code = 'cloudflare/network-error';
    friendlyMessage = 'Network error while uploading via Cloudflare. Check your internet connection and tap Retry.';
  } else if (lower.includes('timeout')) {
    code = 'cloudflare/timeout';
    friendlyMessage = 'Upload timed out on a slow connection. Tap Retry to try again.';
  } else if (lower.includes('preset') || lower.includes('unsigned')) {
    code = 'cloudflare/config-error';
    friendlyMessage = `Cloudflare upload configuration error: ${rawMessage}`;
  }

  console.error('[WaveLink Cloudflare Upload Error]', {
    action: context?.action || 'upload',
    code,
    message: rawMessage,
    rawError: error
  });

  return {
    code,
    message: rawMessage,
    friendlyMessage
  };
}

// ============================================================================
// FIREBASE REALTIME DATABASE (Presence & Ephemeral Typing Indicators)
// Zero Firestore reads: used for instant online/offline presence & typing status
// ============================================================================
import { getDatabase as getFbDatabase, Database } from 'firebase/database';

let realtimeDbInstance: Database | null = null;
try {
  // Support custom databaseURL or standard default based on project ID
  const customDbUrl =
    (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_FIREBASE_DATABASE_URL) ||
    (firebaseConfig as any).databaseURL ||
    `https://${firebaseConfig.projectId}-default-rtdb.firebaseio.com`;

  realtimeDbInstance = getFbDatabase(app, customDbUrl);
} catch (rtdbErr) {
  try {
    realtimeDbInstance = getFbDatabase(app);
  } catch (fallbackErr) {
    console.warn('[WaveLink RTDB] Realtime Database initialization warning:', fallbackErr);
    realtimeDbInstance = null;
  }
}

export const rtdb = realtimeDbInstance;

// ============================================================================
// IN-MEMORY USER PROFILE CACHE
// Caches profiles in memory so the same user profile is not re-read for every post
// ============================================================================
const userProfileMemoryCache = new Map<string, { profile: UserProfile; timestamp: number }>();
const pendingProfileFetches = new Map<string, Promise<UserProfile | null>>();
const PROFILE_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes TTL
const DISCOVERED_AVATAR_STORAGE_KEY = 'wavelink_real_user_avatars_v1';
const healedFirestoreAvatarUids = new Set<string>();

const discoveredRealUserAvatarMap: Map<string, string> = (() => {
  const map = new Map<string, string>();
  try {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(DISCOVERED_AVATAR_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          Object.entries(parsed).forEach(([k, v]) => {
            if (typeof k === 'string' && typeof v === 'string' && v.startsWith('https://') && !v.includes('dicebear.com')) {
              map.set(k, v);
            }
          });
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return map;
})();

function persistDiscoveredAvatarsToStorage(): void {
  try {
    if (typeof window === 'undefined') return;
    const obj: Record<string, string> = {};
    discoveredRealUserAvatarMap.forEach((v, k) => {
      obj[k] = v;
    });
    window.localStorage.setItem(DISCOVERED_AVATAR_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // ignore quota errors
  }
}

export function isPlaceholderAvatarUrl(url: unknown): boolean {
  if (typeof url !== 'string') return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  return (
    lower.includes('api.dicebear.com') ||
    lower.includes('dicebear.com') ||
    lower.includes('ui-avatars.com')
  );
}

export function isRealUserPhotoUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length >= 1000 || !trimmed.startsWith('https://')) return false;
  return !isPlaceholderAvatarUrl(trimmed);
}

export function getDiscoveredUserAvatar(uid?: string | null): string | undefined {
  if (!uid) return undefined;
  return discoveredRealUserAvatarMap.get(uid);
}

export function clearDiscoveredUserAvatar(uid?: string | null): void {
  const cleanUid = (uid || '').trim();
  if (!cleanUid) return;
  discoveredRealUserAvatarMap.delete(cleanUid);
  persistDiscoveredAvatarsToStorage();
  userProfileMemoryCache.delete(cleanUid);
}

export function forceSetDiscoveredUserAvatar(uid?: string | null, url?: string | null): void {
  const cleanUid = (uid || '').trim();
  const cleanUrl = (url || '').trim();
  if (!cleanUid) return;
  if (!isRealUserPhotoUrl(cleanUrl)) {
    clearDiscoveredUserAvatar(cleanUid);
    return;
  }
  discoveredRealUserAvatarMap.set(cleanUid, cleanUrl);
  persistDiscoveredAvatarsToStorage();
  const cachedEntry = userProfileMemoryCache.get(cleanUid);
  if (cachedEntry) {
    userProfileMemoryCache.set(cleanUid, {
      profile: {
        ...cachedEntry.profile,
        customPhotoURL: cleanUrl,
        photoURL: cleanUrl,
        avatar: cleanUrl,
        avatarUrl: cleanUrl,
        profilePicture: cleanUrl,
        picture: cleanUrl,
        googlePhotoURL: cleanUrl,
        authPhotoURL: cleanUrl
      } as UserProfile,
      timestamp: Date.now()
    });
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('wavelink:user-avatar-resolved', {
        detail: { uid: cleanUid, photoURL: cleanUrl }
      })
    );
  }
}

export function recordDiscoveredUserAvatar(
  uid?: string | null,
  candidateUrl?: unknown,
  persistToFirestore = false
): string | undefined {
  if (!uid || !isRealUserPhotoUrl(candidateUrl)) return undefined;
  const cleanUid = uid.trim();
  const cleanUrl = candidateUrl.trim();
  if (!cleanUid || cleanUid === 'wavelink_support_bot') return cleanUrl;

  const prevUrl = discoveredRealUserAvatarMap.get(cleanUid);
  const changed = prevUrl !== cleanUrl;
  discoveredRealUserAvatarMap.set(cleanUid, cleanUrl);

  const cachedEntry = userProfileMemoryCache.get(cleanUid);
  const cachedWasPlaceholder = !cachedEntry || isPlaceholderAvatarUrl(cachedEntry.profile.photoURL);
  if (cachedEntry && cachedWasPlaceholder) {
    userProfileMemoryCache.set(cleanUid, {
      profile: { ...cachedEntry.profile, photoURL: cleanUrl },
      timestamp: cachedEntry.timestamp
    });
  }

  if (changed) {
    persistDiscoveredAvatarsToStorage();
    if (typeof window !== 'undefined') {
      const dispatchResolvedEvent = () => {
        window.dispatchEvent(
          new CustomEvent('wavelink:user-avatar-resolved', {
            detail: { uid: cleanUid, photoURL: cleanUrl }
          })
        );
      };
      if (typeof queueMicrotask === 'function') {
        queueMicrotask(dispatchResolvedEvent);
      } else {
        window.setTimeout(dispatchResolvedEvent, 0);
      }
    }
  }

  if (persistToFirestore && !healedFirestoreAvatarUids.has(cleanUid)) {
    // NEVER blindly write a cached/discovered photo over an existing Firestore photo.
    healedFirestoreAvatarUids.add(cleanUid);
  }

  return cleanUrl;
}

const INITIALS_FALLBACK_HEX = ['0D9488', '2563EB', 'EA580C', '7C3AED', 'DB2777', '059669', '4F46E5', 'D97706'];

function buildInitialsAvatarFallback(nameInput?: string | null, seed?: string | null): string {
  const cleanName = String(nameInput || '').trim();
  const words = cleanName ? cleanName.split(/\s+/).filter(Boolean) : [];
  const initials =
    words.length >= 2
      ? `${words[0].charAt(0)}${words[1].charAt(0)}`.toUpperCase()
      : words.length === 1
      ? words[0].charAt(0).toUpperCase()
      : 'U';
  const hashSrc = String(seed || cleanName || 'User');
  let hash = 0;
  for (let i = 0; i < hashSrc.length; i += 1) {
    hash = (hash * 31 + hashSrc.charCodeAt(i)) | 0;
  }
  const bg = INITIALS_FALLBACK_HEX[Math.abs(hash) % INITIALS_FALLBACK_HEX.length];
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(initials)}&background=${bg}&color=ffffff&bold=true`;
}

export interface AvatarUserLike {
  id?: string | null;
  uid?: string | null;
  displayName?: string | null;
  name?: string | null;
  username?: string | null;
  customPhotoURL?: string | null;
  photoURL?: string | null;
  avatar?: string | null;
  avatarUrl?: string | null;
  profilePicture?: string | null;
  picture?: string | null;
  googlePhotoURL?: string | null;
  authPhotoURL?: string | null;
  authorId?: string | null;
  authorName?: string | null;
  authorPhotoURL?: string | null;
  senderPhotoURL?: string | null;
  senderAvatar?: string | null;
  actorPhotoURL?: string | null;
  fallbackName?: string | null;
}

/**
 * Single canonical avatar helper used across the entire app:
 * 1. Returns `customPhotoURL` if it exists (checking both the passed user object and memory cache).
 * 2. Else returns `photoURL` (or legacy photo fields if present).
 * 3. Else returns an initials avatar fallback.
 */
export function getAvatar(user?: AvatarUserLike | null): string {
  const cleanUid = String(user?.id || user?.uid || user?.authorId || '').trim();
  const cachedProfile = cleanUid ? userProfileMemoryCache.get(cleanUid)?.profile : undefined;
  const displayName =
    user?.displayName ||
    user?.name ||
    user?.authorName ||
    user?.fallbackName ||
    cachedProfile?.displayName ||
    user?.username ||
    'User';

  // 1. customPhotoURL ALWAYS wins over every other photo field
  if (isRealUserPhotoUrl(user?.customPhotoURL)) {
    return user!.customPhotoURL!.trim();
  }
  if (isRealUserPhotoUrl(cachedProfile?.customPhotoURL)) {
    return cachedProfile!.customPhotoURL!.trim();
  }

  // 2. photoURL (and legacy secondary fields)
  const candidates: unknown[] = [
    user?.photoURL,
    user?.avatar,
    user?.avatarUrl,
    user?.profilePicture,
    user?.picture,
    user?.googlePhotoURL,
    user?.authPhotoURL,
    user?.authorPhotoURL,
    user?.senderPhotoURL,
    user?.senderAvatar,
    user?.actorPhotoURL,
    cachedProfile?.photoURL,
    cachedProfile?.avatar,
    cleanUid ? discoveredRealUserAvatarMap.get(cleanUid) : undefined
  ];

  for (const cand of candidates) {
    if (isRealUserPhotoUrl(cand)) {
      return cand.trim();
    }
  }

  // 3. Initials fallback
  return buildInitialsAvatarFallback(displayName, cleanUid || displayName);
}

export function resolveUserAvatarUrl(
  uid?: string | null,
  primaryUrl?: unknown,
  profileObj?: Record<string, any> | null
): string {
  const cleanUid = (uid || profileObj?.id || profileObj?.uid || '').trim();
  const cachedProfile = cleanUid ? userProfileMemoryCache.get(cleanUid)?.profile : undefined;

  // customPhotoURL ALWAYS takes highest priority
  if (isRealUserPhotoUrl((profileObj as any)?.customPhotoURL)) {
    return (profileObj as any).customPhotoURL.trim();
  }
  if (isRealUserPhotoUrl(cachedProfile?.customPhotoURL)) {
    return cachedProfile!.customPhotoURL!.trim();
  }

  const candidates: unknown[] = [
    primaryUrl,
    profileObj?.photoURL,
    (profileObj as any)?.avatar,
    (profileObj as any)?.avatarUrl,
    (profileObj as any)?.profilePicture,
    (profileObj as any)?.picture,
    (profileObj as any)?.googlePhotoURL,
    (profileObj as any)?.authPhotoURL,
    (profileObj as any)?.senderPhotoURL,
    (profileObj as any)?.senderAvatar,
    (profileObj as any)?.authorPhotoURL,
    (profileObj as any)?.actorPhotoURL,
    cachedProfile?.photoURL,
    (cachedProfile as any)?.avatar,
    cleanUid ? discoveredRealUserAvatarMap.get(cleanUid) : undefined
  ];

  for (const cand of candidates) {
    if (isRealUserPhotoUrl(cand)) {
      if (cleanUid) {
        recordDiscoveredUserAvatar(cleanUid, cand, false);
      }
      return cand.trim();
    }
  }

  for (const cand of candidates) {
    if (typeof cand === 'string' && cand.trim().startsWith('https://') && cand.trim().length < 500) {
      return cand.trim();
    }
  }

  return buildInitialsAvatarFallback(
    (profileObj as any)?.displayName || cachedProfile?.displayName || 'User',
    cleanUid || 'waver'
  );
}

export function getBestAuthUserPhotoUrl(
  user?: {
    uid?: string;
    photoURL?: string | null;
    providerData?: Array<{ photoURL?: string | null } | null>;
  } | null,
  profile?: Partial<UserProfile> | Record<string, any> | null
): string {
  const uid = user?.uid || (profile as any)?.id || (profile as any)?.uid || 'waver';
  const fsFields = [
    (profile as any)?.customPhotoURL,
    profile?.photoURL,
    (profile as any)?.avatar,
    (profile as any)?.avatarUrl,
    (profile as any)?.profilePicture,
    (profile as any)?.picture,
    (profile as any)?.googlePhotoURL,
    (profile as any)?.authPhotoURL
  ];

  // 1. Firestore profile photo fields (customPhotoURL first) ALWAYS take top priority on startup
  for (const val of fsFields) {
    if (isRealUserPhotoUrl(val)) {
      const clean = val.trim();
      recordDiscoveredUserAvatar(uid, clean, false);
      return clean;
    }
  }

  // 2. Google / OAuth provider photoURL from user.providerData (only when Firestore has no real photo)
  const providerPhoto = user?.providerData
    ?.map((p) => p?.photoURL)
    .find((url) => isRealUserPhotoUrl(url));
  if (providerPhoto && isRealUserPhotoUrl(providerPhoto)) {
    return providerPhoto.trim();
  }

  // 3. Top-level Firebase Auth user.photoURL
  if (isRealUserPhotoUrl(user?.photoURL)) {
    return user.photoURL.trim();
  }

  // 4. Previously discovered real avatar for this UID (fallback only when Firestore & Auth have none)
  const discovered = discoveredRealUserAvatarMap.get(uid);
  if (isRealUserPhotoUrl(discovered)) {
    return discovered;
  }

  return resolveUserAvatarUrl(uid, profile?.photoURL || (profile as any)?.avatar || user?.photoURL, profile as Record<string, any> | null);
}

export function normalizeUserProfileData(userId: string, rawData: Record<string, any>): UserProfile {
  const customPhoto = isRealUserPhotoUrl(rawData?.customPhotoURL)
    ? rawData.customPhotoURL.trim()
    : undefined;
  const resolvedPhoto = customPhoto || resolveUserAvatarUrl(userId, rawData?.photoURL, rawData);
  // NEVER write a cached/discovered avatar back to Firestore here — that could overwrite a user's saved photo with a stale copy!
  const cleanDisplayName =
    typeof rawData?.displayName === 'string' && rawData.displayName.trim()
      ? rawData.displayName.trim()
      : 'User';

  return {
    ...(rawData as UserProfile),
    id: userId,
    displayName: cleanDisplayName,
    ...(customPhoto ? { customPhotoURL: customPhoto } : {}),
    photoURL: resolvedPhoto
  };
}

export function getCachedUserProfile(userId: string): UserProfile | null {
  if (!userId) return null;
  const entry = userProfileMemoryCache.get(userId);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > PROFILE_CACHE_TTL_MS) {
    userProfileMemoryCache.delete(userId);
    return null;
  }
  if (isRealUserPhotoUrl(entry.profile.customPhotoURL)) {
    return { ...entry.profile, photoURL: entry.profile.customPhotoURL!.trim() };
  }
  const discovered = discoveredRealUserAvatarMap.get(userId);
  if (discovered && isPlaceholderAvatarUrl(entry.profile.photoURL)) {
    return { ...entry.profile, photoURL: discovered };
  }
  return entry.profile;
}

export function setCachedUserProfile(userId: string, profile: UserProfile): void {
  if (!userId || !profile) return;
  const normalized = normalizeUserProfileData(userId, profile as Record<string, any>);
  userProfileMemoryCache.set(userId, { profile: normalized, timestamp: Date.now() });
  if (auth.currentUser && auth.currentUser.uid === userId) {
    void syncAuthUserToSwSession(auth.currentUser);
  }
}

export function batchCacheUserProfiles(profiles: UserProfile[]): void {
  if (!Array.isArray(profiles)) return;
  const now = Date.now();
  profiles.forEach((p) => {
    if (p && p.id) {
      const normalized = normalizeUserProfileData(p.id, p as Record<string, any>);
      userProfileMemoryCache.set(p.id, { profile: normalized, timestamp: now });
    }
  });
}

export async function fetchUserProfileCached(userId: string): Promise<UserProfile | null> {
  if (!userId) return null;
  const cached = getCachedUserProfile(userId);
  if (cached) return cached;

  // Deduplicate concurrent inflight fetches for the same user profile
  const pending = pendingProfileFetches.get(userId);
  if (pending) return pending;

  const fetchPromise = (async () => {
    try {
      const snap = await getDoc(doc(db, 'users', userId));
      if (snap.exists()) {
        const profile = normalizeUserProfileData(snap.id, snap.data() as Record<string, any>);
        setCachedUserProfile(userId, profile);
        return profile;
      }
      return null;
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        notifyQuotaExceeded(err);
      }
      return null;
    } finally {
      pendingProfileFetches.delete(userId);
    }
  })();

  pendingProfileFetches.set(userId, fetchPromise);
  return fetchPromise;
}

// ============================================================================
// GLOBAL QUOTA EXCEEDED NOTIFIER
// Shows friendly banner/notice instead of empty screen when free daily read quota hits
// ============================================================================
let isQuotaExceededGlobal = false;
let quotaErrorMessage = '';
const quotaListeners = new Set<(isExceeded: boolean, errorMsg: string) => void>();

export function getQuotaExceededState(): { isExceeded: boolean; message: string } {
  return { isExceeded: isQuotaExceededGlobal, message: quotaErrorMessage };
}

export function notifyQuotaExceeded(error?: unknown): void {
  isQuotaExceededGlobal = true;
  const raw = error instanceof Error ? error.message : String(error || '');
  quotaErrorMessage =
    raw ||
    'Free daily read quota exceeded. Cached content remains available offline and will refresh when the daily quota resets.';
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('wavelink:quota-exceeded', {
        detail: { isExceeded: true, message: quotaErrorMessage }
      })
    );
  }
  quotaListeners.forEach((fn) => fn(true, quotaErrorMessage));
}

export function clearQuotaExceededState(): void {
  isQuotaExceededGlobal = false;
  quotaErrorMessage = '';
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('wavelink:quota-exceeded', {
        detail: { isExceeded: false, message: '' }
      })
    );
  }
  quotaListeners.forEach((fn) => fn(false, ''));
}

export function subscribeQuotaState(listener: (isExceeded: boolean, errorMsg: string) => void): () => void {
  quotaListeners.add(listener);
  listener(isQuotaExceededGlobal, quotaErrorMessage);
  return () => quotaListeners.delete(listener);
}

export const CLOUDFLARE_UPLOAD_URL: string =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_CLOUDFLARE_UPLOAD_URL) ||
  '/api/cloudflare/upload';
export const CLOUDFLARE_PUBLIC_URL: string =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_CLOUDFLARE_PUBLIC_URL) ||
  '';

export const CLOUDINARY_CLOUD_NAME =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_CLOUDINARY_CLOUD_NAME) ||
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.CLOUDINARY_CLOUD_NAME) ||
  'monarcking72';

export const CLOUDINARY_UPLOAD_PRESET =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_CLOUDINARY_UPLOAD_PRESET) ||
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.CLOUDINARY_UPLOAD_PRESET) ||
  'monarcking72';

export const CLOUDINARY_VIDEO_UPLOAD_URL = `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/video/upload`;
export const CLOUDINARY_IMAGE_UPLOAD_URL = `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`;

/** Maximum allowed Firestore document payload size (~900 KB safety check below Firestore's 1 MB hard limit) */
export const MAX_FIRESTORE_DOC_BYTES = 900 * 1024;

/**
 * Normalizes any Firestore Timestamp, Date, epoch ms, or ISO string into an ISO-8601 string
 * so client components can safely sort and format createdAt even when serverTimestamp() is stored.
 */
export function normalizeFirestoreTimestamp(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') return val;
  const obj = val as Record<string, any>;
  if (typeof obj?.toDate === 'function') {
    try {
      return obj.toDate().toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
  if (typeof obj?.seconds === 'number') {
    return new Date(obj.seconds * 1000).toISOString();
  }
  if (typeof obj?._seconds === 'number') {
    return new Date(obj._seconds * 1000).toISOString();
  }
  if (val instanceof Date) {
    return val.toISOString();
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return new Date(val).toISOString();
  }
  return new Date().toISOString();
}

/**
 * Logs the full technical upload/Firestore error to the console and returns a clear,
 * plain-language message for the user screen (never just a code or a number).
 */
export function formatVideoUploadError(
  error: unknown,
  context?: {
    fileSize?: number;
    maxAllowedSeconds?: number;
    isProUser?: boolean;
    storagePath?: string;
    httpStatus?: number;
  }
): string {
  const errObj = error as {
    code?: string;
    message?: string;
    httpStatus?: number;
    cloudinaryMessage?: string;
  };
  const code = String(errObj?.code || '');
  const rawMessage = error instanceof Error ? error.message : String(error || '');
  const lower = rawMessage.toLowerCase();
  const httpStatus = errObj?.httpStatus ?? context?.httpStatus;

  console.error('[WaveLink Upload & Posting Technical Error]', {
    cloudName: CLOUDINARY_CLOUD_NAME,
    uploadPreset: CLOUDINARY_UPLOAD_PRESET,
    httpStatus,
    code: code || undefined,
    message: rawMessage,
    fileSize: context?.fileSize,
    isProUser: context?.isProUser,
    rawError: error
  });

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return "You're offline. Check your internet connection and tap Try again.";
  }

  if (
    httpStatus === 413 ||
    lower.includes('file size too large') ||
    lower.includes('exceeds the 100 mb') ||
    lower.includes('limit is 100 mb') ||
    lower.includes('too big') ||
    lower.includes('too large')
  ) {
    return 'This video is too big, the limit is 100 MB.';
  }

  if (
    lower.includes('30 seconds with no progress') ||
    lower.includes('no upload progress') ||
    lower.includes('upload_timeout') ||
    lower.includes('stalled')
  ) {
    return 'Upload stopped because there was no progress for 30 seconds. Check your connection and tap Try again.';
  }

  if (
    code === 'resource-exhausted' ||
    lower.includes('quota exceeded') ||
    lower.includes('resource-exhausted')
  ) {
    return 'The database daily quota limit was reached. Please wait for the reset and tap Try again.';
  }

  if (
    code === 'unauthenticated' ||
    httpStatus === 401 ||
    lower.includes('session expired') ||
    lower.includes('authentication required') ||
    lower.includes('auth/id-token-expired')
  ) {
    return 'Your sign-in session expired. Please refresh or sign in again, then tap Try again.';
  }

  if (
    rawMessage.includes('[Reason:') ||
    rawMessage.includes('(permission-denied:') ||
    rawMessage.includes('(unauthenticated:')
  ) {
    return rawMessage;
  }

  if (
    lower.includes('missing or insufficient permissions') ||
    code === 'permission-denied' ||
    lower.includes('permission_denied')
  ) {
    return 'Database rules blocked saving this post. Make sure you are signed in as the author and using a valid https:// media link, then tap Try again.';
  }

  if (
    lower.includes('unsupported field value: undefined') ||
    lower.includes('invalid data')
  ) {
    return 'Could not save because one of the post fields was empty or invalid. Tap Try again.';
  }

  if (
    lower.includes('base64') ||
    lower.includes('data:') ||
    lower.includes('blob:')
  ) {
    return 'Only final https:// media links can be saved. Tap Try again to finish uploading.';
  }

  if (
    lower.includes('preset') ||
    lower.includes('resource_type') ||
    lower.includes('video is not enabled')
  ) {
    return 'The media upload preset rejected this file format or size. Tap Try again.';
  }

  if (
    rawMessage.includes('NETWORK_ERROR') ||
    lower.includes('failed to fetch') ||
    lower.includes('network')
  ) {
    return "You're offline or your connection dropped during upload. Tap Try again.";
  }

  // If the message is already a friendly sentence (not just a number or raw code), preserve it
  if (rawMessage && rawMessage.length > 10 && !/^[A-Z0-9_-]+$/i.test(rawMessage.trim())) {
    return rawMessage;
  }

  return "Couldn't finish posting right now. Check your connection and tap Try again.";
}

export const formatFirebaseStorageError = formatVideoUploadError;

// Initialize Firebase App Check when VITE_FIREBASE_APPCHECK_KEY is configured
let appCheckInstance: ReturnType<typeof initializeAppCheck> | null = null;
try {
  const recaptchaSiteKey =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_FIREBASE_APPCHECK_KEY
      ? String((import.meta as any).env.VITE_FIREBASE_APPCHECK_KEY).trim()
      : '';
  if (typeof window !== 'undefined' && recaptchaSiteKey) {
    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true
    });
  }
} catch {
  // App Check optional in local preview when site key is not set
}

export const OWNER_SESSION_STORAGE_KEY = 'wavelink_owner_session_token';
export const DEVICE_ID_STORAGE_KEY = 'wavelink_device_id';

export function getClientDeviceId(): string {
  if (typeof window === 'undefined') return 'server_client';
  try {
    let id = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (!id) {
      id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 10)}`;
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
    }
    return id;
  } catch {
    return 'browser_device';
  }
}

/**
 * Builds authenticated headers including Firebase ID Token (Bearer), server-issued Owner Session token,
 * and App Check token for protected server routes.
 */
export async function getAuthHeaders(extraHeaders: Record<string, string> = {}): Promise<Record<string, string>> {
  const browserLang =
    typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'Accept-Language': browserLang,
    'X-Requested-With': 'XMLHttpRequest',
    'X-WaveLink-Client': 'WaveLink-Web/1.0',
    'X-WaveLink-Device-Id': getClientDeviceId(),
    ...extraHeaders
  };
  try {
    if (typeof window !== 'undefined') {
      const ownerToken = sessionStorage.getItem(OWNER_SESSION_STORAGE_KEY) || localStorage.getItem(OWNER_SESSION_STORAGE_KEY);
      if (ownerToken) {
        headers['X-WaveLink-Owner-Token'] = ownerToken;
      }
    }
    if (auth.currentUser) {
      const idToken = await auth.currentUser.getIdToken();
      if (idToken) {
        headers['Authorization'] = `Bearer ${idToken}`;
      }
      if (auth.currentUser.uid) {
        headers['X-WaveLink-Uid'] = auth.currentUser.uid;
      }
    }
  } catch {
    // fallback if offline
  }
  // App Check is non-blocking: fetch token with a 1.5s timeout fallback
  try {
    if (appCheckInstance) {
      const tokenPromise = getAppCheckToken(appCheckInstance, false);
      const timeoutPromise = new Promise<{ token: string }>((resolve) =>
        setTimeout(() => resolve({ token: '' }), 1500)
      );
      const appCheckRes = await Promise.race([tokenPromise, timeoutPromise]);
      if (appCheckRes?.token) {
        headers['X-Firebase-AppCheck'] = appCheckRes.token;
      }
    }
  } catch {
    // Non-blocking: never fail requests if App Check is unavailable
  }
  return headers;
}

// Generic label for UI display only — actual Owner email is kept strictly on the server in process.env.OWNER_EMAIL
export const ADMIN_EMAIL = 'Platform Administrator';

/**
 * Single canonical source of truth for admin & staff role resolution across UI, Server, and Firestore rules:
 * Based on the user's `role` field (`'admin'` / `'super_admin'` / `'sub_admin'` / `'moderator'` / `'support_helper'`).
 */
export function resolveCanonicalAdminRole(
  role?: string | null,
  isSubAdmin?: boolean | null
): 'admin' | 'sub_admin' | 'user' {
  if (role === 'admin' || role === 'super_admin') {
    return 'admin';
  }
  if (role === 'sub_admin' || role === 'moderator' || isSubAdmin === true) {
    return 'sub_admin';
  }
  return 'user';
}

export function resolveCanonicalStaffRole(
  role?: string | null,
  isSubAdmin?: boolean | null,
  isModerator?: boolean | null,
  isSupportHelper?: boolean | null
): 'admin' | 'moderator' | 'support_helper' | 'user' {
  if (role === 'admin' || role === 'super_admin') {
    return 'admin';
  }
  if (role === 'moderator' || role === 'sub_admin' || isSubAdmin === true || isModerator === true) {
    return 'moderator';
  }
  if (role === 'support_helper' || isSupportHelper === true) {
    return 'support_helper';
  }
  return 'user';
}

export function detectClientDeviceMetadata(): {
  deviceId: string;
  deviceName: string;
  platform: string;
  browser: string;
} {
  const deviceId = getClientDeviceId();
  if (typeof navigator === 'undefined') {
    return { deviceId, deviceName: 'WaveLink Web Session', platform: 'Web', browser: 'Browser' };
  }
  const ua = navigator.userAgent || '';
  let platform = 'Web Desktop';
  if (/Android/i.test(ua)) platform = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) platform = 'iOS';
  else if (/Windows/i.test(ua)) platform = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) platform = 'macOS';
  else if (/Linux/i.test(ua)) platform = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';

  return {
    deviceId,
    deviceName: `${browser} on ${platform}`,
    platform,
    browser
  };
}

export function isOwnerEmail(_email?: string | null): boolean {
  return false;
}

export function isSuperAdminEmail(_email?: string | null, role?: string | null): boolean {
  return resolveCanonicalAdminRole(role) === 'admin';
}

export function isAdminEmail(_email?: string | null, role?: string | null, isSubAdmin?: boolean | null): boolean {
  const resolved = resolveCanonicalAdminRole(role, isSubAdmin);
  return resolved === 'admin' || resolved === 'sub_admin';
}

export function isAuthNetworkError(error: unknown): boolean {
  if (!error) return false;
  const code = (error as { code?: string })?.code || '';
  const message = error instanceof Error ? error.message : String(error);
  return (
    code === 'auth/network-request-failed' ||
    message.includes('auth/network-request-failed') ||
    message.includes('network-request-failed')
  );
}

export function isIframeEnvironment(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

/**
 * Scrubs any URLs, links, query parameters, OOB codes, or JWT/bearer tokens from error text
 * so that tokens or links never appear on screen.
 */
export function sanitizeErrorTextNoTokensOrLinks(rawText: string): string {
  if (!rawText) return '';
  return rawText
    .replace(/https?:\/\/\S+/gi, '[redacted-link]')
    .replace(/\bwww\.\S+/gi, '[redacted-link]')
    .replace(/\b(oobCode|apiKey|token|idToken|accessToken|refreshToken|continueUrl)=[^\s&)]+/gi, '$1=[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted-token]')
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, '[redacted-token]')
    .trim();
}

/**
 * Extracts a clean Firebase Auth error code (e.g. auth/unauthorized-domain,
 * auth/operation-not-allowed, auth/too-many-requests) without any tokens or links.
 */
export function extractSafeFirebaseAuthCode(err: unknown): string | null {
  if (!err) return null;
  const rawCode = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code.trim() : '';
  if (/^auth\/[a-z0-9-]+$/i.test(rawCode)) {
    return rawCode.toLowerCase();
  }
  const rawMsg = err instanceof Error ? err.message : String(err);
  const match = rawMsg.match(/\b(auth\/[a-z0-9-]+)\b/i);
  if (match && match[1]) {
    return match[1].toLowerCase();
  }
  return null;
}

/**
 * Formats an error from sendEmailVerification (or account initialization for email verification),
 * returning a safe user-facing message (never containing links or tokens) and the Firebase error code.
 */
export function formatEmailVerificationError(err: unknown): { message: string; code: string | null } {
  const code = extractSafeFirebaseAuthCode(err);

  if (code === 'auth/unauthorized-domain') {
    return {
      message: 'We could not send the email right now. Please try again in a moment.',
      code
    };
  }
  if (code === 'auth/operation-not-allowed') {
    return {
      message: 'Email check is not turned on right now. Please try again later.',
      code
    };
  }
  if (code === 'auth/too-many-requests') {
    return {
      message: 'You asked for too many emails. Please wait one minute and tap Try again.',
      code
    };
  }
  if (code === 'auth/invalid-continue-uri' || code === 'auth/missing-continue-uri' || code === 'auth/unauthorized-continue-uri') {
    return {
      message: 'We could not send the email link right now. Please tap Try again.',
      code
    };
  }

  const friendly = sanitizeErrorTextNoTokensOrLinks(getFriendlyAuthErrorMessage(err, 'email'));
  return {
    message: friendly || 'We could not send the email. Please check your internet and tap Try again.',
    code
  };
}

export function getFriendlyAuthErrorMessage(
  err: unknown,
  context: 'google' | 'email' | 'quick' = 'email'
): string {
  if (!err) return '';
  const code = extractSafeFirebaseAuthCode(err) || (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : String(err);

  if (isAuthNetworkError(err)) {
    if (context === 'google') {
      return 'Google sign-in could not connect. Please check your internet or sign in with your email and password.';
    }
    return 'No internet connection. Please check your internet and tap Try again.';
  }

  if (code === 'auth/popup-closed-by-user' || msg.includes('popup-closed-by-user')) {
    return '';
  }
  if (code === 'auth/cancelled-popup-request' || msg.includes('cancelled-popup-request')) {
    return '';
  }
  if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
    return 'Your browser blocked the sign-in window. Please allow popups or use your email and password.';
  }
  if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
    return 'Sign-in is not ready on this web address yet. Please try again soon.';
  }
  if (code === 'auth/multi-factor-auth-required' || msg.includes('multi-factor-auth-required')) {
    return 'Please type the code from your authenticator app.';
  }
  if (code === 'auth/invalid-verification-code' || msg.includes('invalid-verification-code')) {
    return 'That code did not match. Please check your authenticator app and try again.';
  }
  if (code === 'auth/code-expired' || msg.includes('code-expired')) {
    return 'That code expired. Please check your authenticator app for a new code and try again.';
  }
  if (code === 'auth/requires-recent-login' || msg.includes('requires-recent-login')) {
    return 'Please type your password again so we know it is really you.';
  }
  if (code === 'auth/unverified-email' || msg.includes('unverified-email')) {
    return 'Please open your email and tap the verify link first.';
  }
  if (code === 'auth/maximum-second-factor-count-exceeded' || msg.includes('maximum-second-factor-count-exceeded')) {
    return 'You already have an authenticator app connected to your account.';
  }
  if (code === 'auth/unsupported-first-factor' || msg.includes('unsupported-first-factor')) {
    return 'Please sign in with your email or Google account first.';
  }
  if (code === 'auth/operation-not-allowed' || msg.includes('operation-not-allowed')) {
    return 'This sign-in option is not turned on yet. Please try another way to sign in.';
  }
  if (
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-credential' ||
    msg.includes('user-not-found') ||
    msg.includes('invalid-credential')
  ) {
    return 'Your email, username, or password did not match. Please check them and try again.';
  }
  if (code === 'auth/wrong-password' || msg.includes('wrong-password')) {
    return 'That password is not right. Please type it again or tap Forgot password.';
  }
  if (code === 'auth/email-already-in-use' || msg.includes('email-already-in-use')) {
    return 'This email already has an account. Please sign in instead.';
  }
  if (code === 'auth/weak-password' || msg.includes('weak-password')) {
    return 'Please pick a stronger password with eight to twenty-four characters, including a letter and a number.';
  }
  if (code === 'auth/invalid-email' || msg.includes('invalid-email')) {
    return 'Please type a real email address, like name@example.com.';
  }
  if (code === 'auth/too-many-requests' || msg.includes('too-many-requests')) {
    return 'Too many tries right now. Please wait one minute and tap Try again.';
  }

  const cleaned = sanitizeErrorTextNoTokensOrLinks(
    msg
      .replace(/^Firebase:\s*/i, '')
      .replace(/\(auth\/[^)]+\)\.?/gi, '')
      .replace(/\bauth\/[a-z0-9-]+\b/gi, '')
      .replace(/\b\d+\b/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim()
  );
  return cleaned || 'We could not complete your request right now. Please tap Try again.';
}

/**
 * Formats Firebase Auth / MFA errors in plain, friendly words without raw error codes or numbers.
 */
export function formatFirebaseMfaError(err: unknown): string {
  if (!err) return 'Something went wrong with your verification code. Please tap Try again.';
  const friendly = getFriendlyAuthErrorMessage(err, 'email');
  return friendly || 'Something went wrong with your verification code. Please check your authenticator app and tap Try again.';
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function isFirestoreQuotaError(error: unknown): boolean {
  if (!error) return false;
  const code = String((error as { code?: unknown })?.code || '').toLowerCase();
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code === 'resource-exhausted' ||
    msg.includes('quota limit exceeded') ||
    msg.includes('quota exceeded') ||
    msg.includes('resource-exhausted')
  );
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): void {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: rawMessage,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };

  // Do not crash onSnapshot listeners when daily free-tier read quota is exhausted or client is offline
  if (
    isFirestoreQuotaError(error) ||
    rawMessage.toLowerCase().includes('client is offline')
  ) {
    if (isFirestoreQuotaError(error)) {
      notifyQuotaExceeded(error);
    }
    return;
  }

  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

const AVATAR_URL_FIELD_NAMES = new Set([
  'authorPhotoURL',
  'customPhotoURL',
  'photoURL',
  'senderPhotoURL',
  'senderAvatar',
  'actorAvatar',
  'actorPhotoURL',
  'viewerPhotoURL',
  'targetUserAvatar',
  'callerPhotoURL',
  'receiverPhotoURL',
  'calleePhotoURL',
  'fromPhotoURL',
  'userAvatar',
]);

/**
 * Validates that a URL is strictly a short HTTPS URL (under maxLength chars, default 500),
 * never a data:, blob:, http:, or oversized URL.
 */
export function sanitizeShortHttpsUrl(url: unknown, maxLength = 500): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length >= maxLength) return null;
  if (!trimmed.startsWith('https://')) return null;
  return trimmed;
}

/**
 * Ensures an avatar URL is a short HTTPS URL (under 500 characters) and never a data:, blob:, or http: URL.
 */
export function sanitizeAvatarUrlForFirestore(url: unknown, fallbackSeed = 'waver'): string {
  const valid = sanitizeShortHttpsUrl(url, 1000);
  if (valid) {
    return valid;
  }
  return `https://api.dicebear.com/7.x/shapes/svg?seed=${encodeURIComponent(fallbackSeed || 'waver')}`;
}

function isForbiddenDataOrBlobUrl(val: string): boolean {
  const trimmed = val.trim().toLowerCase();
  if (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('data:video/') ||
    trimmed.startsWith('data:audio/') ||
    trimmed.startsWith('data:application/') ||
    trimmed.startsWith('data:octet-stream') ||
    trimmed.startsWith('blob:')
  ) {
    return true;
  }
  // Detect raw unprefixed base64 media payloads (> 16 KB contiguous base64 characters)
  if (val.length > 16384 && /^[A-Za-z0-9+/=\r\n]+$/.test(val.slice(0, 512))) {
    return true;
  }
  return false;
}

function inspectValueForRawMedia(value: unknown, fieldPath: string): void {
  if (typeof value === 'string') {
    if (isForbiddenDataOrBlobUrl(value)) {
      throw new Error(
        `Blocked: Cannot save raw base64, data URL, or blob media in Firestore field "${fieldPath}". Please upload the file to Cloudinary first.`
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => inspectValueForRawMedia(item, `${fieldPath}[${index}]`));
    return;
  }
  if (value && typeof value === 'object') {
    // Skip Firestore FieldValue / Timestamp internal objects
    const proto = Object.getPrototypeOf(value);
    if (proto && proto !== Object.prototype) {
      return;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      inspectValueForRawMedia(v, fieldPath ? `${fieldPath}.${k}` : k);
    }
  }
}

/**
 * Computes the approximate UTF-8 byte size of a Firestore document object and blocks
 * any document exceeding ~900 KB or containing base64 / data URLs / raw media data.
 */
export function assertFirestoreDocumentSafe(obj: Record<string, any>, docLabel = 'Firestore document'): number {
  inspectValueForRawMedia(obj, '');

  let serialized = '';
  try {
    serialized = JSON.stringify(obj);
  } catch {
    serialized = '';
  }

  const byteLength =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(serialized).length
      : serialized.length;

  if (byteLength > MAX_FIRESTORE_DOC_BYTES) {
    const sizeKb = Math.round(byteLength / 1024);
    throw new Error(
      `Document size (${sizeKb} KB) exceeds the 900 KB safety limit for ${docLabel}. Media files must be uploaded to Cloudinary and only their URLs saved in Firestore.`
    );
  }

  return byteLength;
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    // Preserve Firestore FieldValue / Timestamp / Date instances untouched
    if (proto && proto !== Object.prototype) {
      return value;
    }
    const cleaned: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      if (v === undefined) continue;
      cleaned[k] = stripUndefinedDeep(v);
    }
    return cleaned as T;
  }
  return value;
}

// Utility to recursively strip any undefined fields, sanitize legacy base64 avatar fields, and enforce zero-base64 & <900 KB document safety before writing to Firestore
export function cleanFirestoreData<T extends Record<string, any>>(obj: T): Partial<T> {
  const result: Record<string, any> = {};
  const fallbackSeed =
    String(
      obj.authorId ||
        obj.callerId ||
        obj.caller ||
        obj.actorId ||
        obj.userId ||
        obj.senderId ||
        obj.uid ||
        obj.id ||
        'waver'
    );

  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) continue;

    if (AVATAR_URL_FIELD_NAMES.has(key) && typeof value === 'string') {
      if (isForbiddenDataOrBlobUrl(value) || !sanitizeShortHttpsUrl(value, 1000)) {
        const fieldSeed =
          key === 'receiverPhotoURL' || key === 'calleePhotoURL'
            ? String(obj.receiverId || obj.receiver || obj.calleeId || fallbackSeed)
            : key === 'callerPhotoURL'
            ? String(obj.callerId || obj.caller || fallbackSeed)
            : key === 'actorPhotoURL' || key === 'actorAvatar'
            ? String(obj.actorId || fallbackSeed)
            : fallbackSeed;
        result[key] = sanitizeAvatarUrlForFirestore('', fieldSeed);
        continue;
      }
    }

    result[key] = stripUndefinedDeep(value);
  }

  assertFirestoreDocumentSafe(result);
  return result as Partial<T>;
}

// Test connection on boot without forcing a blocking 10-second server-only probe
export async function testConnection(): Promise<boolean> {
  try {
    await getDoc(doc(db, 'test', 'connection'));
    return true;
  } catch {
    return false;
  }
}
