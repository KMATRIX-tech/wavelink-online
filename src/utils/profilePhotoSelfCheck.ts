import type { User as FirebaseUser } from 'firebase/auth';
import { updateProfile as fbUpdateProfile } from 'firebase/auth';
import { doc, getDoc, getDocFromServer, setDoc } from 'firebase/firestore';
import {
  db,
  cleanFirestoreData,
  isRealUserPhotoUrl,
  clearDiscoveredUserAvatar,
  forceSetDiscoveredUserAvatar,
  getCachedUserProfile,
  setCachedUserProfile,
  readSwSessionPhotoUrl,
  syncAuthUserToSwSession
} from '../firebase';
import { normalizeUsernameHandle, buildExplicitPlaceholderUsername } from './usernameTransaction';
import type { UserProfile } from '../types';

/**
 * Every profile picture field name read or written when the user uploads a new picture.
 * `customPhotoURL` is strictly written ONLY by explicit user photo upload and NEVER by startup/sign-in/auth sync.
 */
export const PHOTO_FIELD_NAMES = [
  'customPhotoURL',
  'photoURL',
  'avatar',
  'avatarUrl',
  'profilePicture',
  'picture',
  'googlePhotoURL',
  'authPhotoURL'
] as const;

export const NON_CUSTOM_PHOTO_FIELD_NAMES = [
  'photoURL',
  'avatar',
  'avatarUrl',
  'profilePicture',
  'picture',
  'googlePhotoURL',
  'authPhotoURL'
] as const;

export type PhotoFieldName = (typeof PHOTO_FIELD_NAMES)[number];

const OFFLINE_PROFILE_PREFIX = 'wavelink_offline_profile_snapshot_v1_';
const DISCOVERED_AVATAR_STORAGE_KEY = 'wavelink_real_user_avatars_v1';

export type PhotoCheckStatus = 'ok' | 'recreated' | 'repaired' | 'failed';

export interface PhotoCheckResult {
  status: PhotoCheckStatus;
  message: string;
  photoURL: string;
  docData: Record<string, any> | null;
  mismatchFound?: boolean;
  error?: string;
}

export interface CachedPhotoCopies {
  localStorageDiscovered: string | null;
  localStorageProfileSnapshot: string | null;
  memoryCache: string | null;
  indexedDbSwSession: string | null;
  sessionStoragePhoto: string | null;
}

/**
 * Builds an object setting `customPhotoURL` AND every other profile picture field in the app
 * to the exact same URL. Use ONLY when the user explicitly uploads/changes their profile picture.
 */
export function buildAllPhotoFields(url: string): Record<PhotoFieldName, string> {
  return {
    customPhotoURL: url,
    photoURL: url,
    avatar: url,
    avatarUrl: url,
    profilePicture: url,
    picture: url,
    googlePhotoURL: url,
    authPhotoURL: url
  };
}

/**
 * Builds an object setting legacy/non-custom photo fields only (never touches `customPhotoURL`).
 * Safe for initial sign-up or empty-document backfill when no custom photo exists.
 */
export function buildNonCustomPhotoFields(url: string): Record<string, string> {
  return {
    photoURL: url,
    avatar: url,
    avatarUrl: url,
    profilePicture: url,
    picture: url,
    googlePhotoURL: url,
    authPhotoURL: url
  };
}

/**
 * Extracts the best real HTTPS photo URL from a Firestore user document.
 * `customPhotoURL` ALWAYS takes top priority over every other field.
 */
export function extractBestFirestorePhoto(data: Record<string, any> | null | undefined): string {
  if (!data || typeof data !== 'object') return '';
  for (const field of PHOTO_FIELD_NAMES) {
    const val = data[field];
    if (isRealUserPhotoUrl(val)) {
      return val.trim();
    }
  }
  return '';
}

/**
 * Reads every local cached copy of a user's profile photo across localStorage, sessionStorage,
 * in-memory profile cache, and IndexedDB (service worker session DB).
 */
export async function readCachedPhotoCopies(uid: string): Promise<CachedPhotoCopies> {
  const result: CachedPhotoCopies = {
    localStorageDiscovered: null,
    localStorageProfileSnapshot: null,
    memoryCache: null,
    indexedDbSwSession: null,
    sessionStoragePhoto: null
  };
  if (!uid) return result;

  try {
    const mem = getCachedUserProfile(uid);
    if (mem?.customPhotoURL || mem?.photoURL) {
      result.memoryCache = mem.customPhotoURL || mem.photoURL || null;
    }
  } catch {
    // ignore
  }

  if (typeof window !== 'undefined') {
    try {
      const rawDisc = window.localStorage.getItem(DISCOVERED_AVATAR_STORAGE_KEY);
      if (rawDisc) {
        const parsed = JSON.parse(rawDisc);
        if (parsed && typeof parsed[uid] === 'string') {
          result.localStorageDiscovered = parsed[uid];
        }
      }
    } catch {
      // ignore
    }
    try {
      const rawSnap = window.localStorage.getItem(`${OFFLINE_PROFILE_PREFIX}${uid}`);
      if (rawSnap) {
        const parsed = JSON.parse(rawSnap);
        const p = parsed?.profile;
        if (p && (typeof p.customPhotoURL === 'string' || typeof p.photoURL === 'string')) {
          result.localStorageProfileSnapshot = p.customPhotoURL || p.photoURL || null;
        }
      }
    } catch {
      // ignore
    }
    try {
      const rawSess = window.sessionStorage.getItem(`wavelink_photo_${uid}`);
      if (rawSess) result.sessionStoragePhoto = rawSess;
    } catch {
      // ignore
    }
  }

  try {
    result.indexedDbSwSession = await readSwSessionPhotoUrl(uid);
  } catch {
    // ignore
  }

  return result;
}

/**
 * Deletes every stored old cached copy of the user's photo across localStorage, sessionStorage,
 * and memory cache, then optionally stores the new verified photo URL.
 */
export function purgeAllCachedPhotoCopies(uid: string, nextPhotoUrl?: string | null): void {
  if (!uid) return;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(`${OFFLINE_PROFILE_PREFIX}${uid}`);
    } catch {
      // ignore
    }
    try {
      window.sessionStorage.removeItem(`wavelink_photo_${uid}`);
    } catch {
      // ignore
    }
  }
  clearDiscoveredUserAvatar(uid);
  if (nextPhotoUrl && isRealUserPhotoUrl(nextPhotoUrl)) {
    forceSetDiscoveredUserAvatar(uid, nextPhotoUrl.trim());
  }
}

async function readUserDocFresh(uid: string): Promise<{ exists: boolean; data: Record<string, any> | null }> {
  const ref = doc(db, 'users', uid);
  try {
    const serverSnap = await getDocFromServer(ref);
    return {
      exists: serverSnap.exists(),
      data: serverSnap.exists() ? (serverSnap.data() as Record<string, any>) : null
    };
  } catch {
    const fallbackSnap = await getDoc(ref);
    return {
      exists: fallbackSnap.exists(),
      data: fallbackSnap.exists() ? (fallbackSnap.data() as Record<string, any>) : null
    };
  }
}

function formatErrReason(err: unknown): string {
  if (!err) return 'unknown error';
  if (typeof err === 'string') return err;
  const e = err as { code?: string; message?: string };
  if (e.code && e.message) return `${e.code}: ${e.message}`;
  return e.message || e.code || String(err);
}

/**
 * Startup check:
 * 1. Reads users/{myUid} directly from Firestore server FIRST (before any cache).
 * 2. NEVER writes or deletes `customPhotoURL`.
 * 3. If Firestore already has a real photo (`customPhotoURL` first), syncs Firebase Auth photoURL
 *    and every local cache to match Firestore without overwriting Firestore.
 */
export async function runProfilePhotoSelfCheck(params: {
  user: FirebaseUser;
  screenPhotoUrl?: string | null;
  fallbackDisplayName?: string | null;
  fallbackUsername?: string | null;
}): Promise<PhotoCheckResult> {
  const { user, screenPhotoUrl, fallbackDisplayName, fallbackUsername } = params;
  const uid = user?.uid;
  if (!uid) {
    return {
      status: 'failed',
      message: 'Not signed in',
      photoURL: '',
      docData: null,
      error: 'not signed in'
    };
  }

  try {
    const [freshDoc, cached] = await Promise.all([
      readUserDocFresh(uid),
      readCachedPhotoCopies(uid)
    ]);

    const data = freshDoc.data || {};
    const fsCustomPhoto = isRealUserPhotoUrl(data.customPhotoURL) ? data.customPhotoURL.trim() : '';
    const fsPhoto = fsCustomPhoto || extractBestFirestorePhoto(data);

    // Fallback candidate ONLY used when Firestore has NO real photo in any field
    const providerPhoto = user.providerData
      ?.map((p) => p?.photoURL)
      .find((u) => isRealUserPhotoUrl(u));
    const fallbackCandidates = [
      screenPhotoUrl,
      user.photoURL,
      providerPhoto,
      cached.localStorageProfileSnapshot,
      cached.localStorageDiscovered,
      cached.memoryCache,
      cached.indexedDbSwSession,
      cached.sessionStoragePhoto
    ];
    const fallbackRealPhoto = fallbackCandidates.find((u) => isRealUserPhotoUrl(u))?.trim() || '';

    const missingPatch: Record<string, any> = {};
    let needsRecreate = !freshDoc.exists;

    if (!String(data.uid || '').trim()) missingPatch.uid = uid;
    if (!String(data.id || '').trim()) missingPatch.id = uid;

    const emailClean = (data.email || user.email || '').trim().toLowerCase();
    const emailPrefix = emailClean ? emailClean.split('@')[0].replace(/[^a-z0-9_]/g, '') : 'waver';
    const existingDisplayName = String(data.displayName || '').trim();
    const resolvedDisplayName =
      existingDisplayName ||
      String(fallbackDisplayName || '').trim() ||
      String(user.displayName || '').trim() ||
      emailPrefix ||
      'User';

    if (!existingDisplayName && resolvedDisplayName) {
      missingPatch.displayName = resolvedDisplayName;
      needsRecreate = true;
    }
    if (!String(data.displayNameLower || '').trim() && resolvedDisplayName) {
      missingPatch.displayNameLower = resolvedDisplayName.toLowerCase();
    }

    const existingUsername = String(data.username || '').trim();
    const candidateUsername =
      existingUsername ||
      String(fallbackUsername || '').trim() ||
      buildExplicitPlaceholderUsername(uid).username;
    const candidateUsernameLower =
      String(data.usernameLower || '').trim() ||
      normalizeUsernameHandle(candidateUsername) ||
      buildExplicitPlaceholderUsername(uid).usernameLower;

    if (!existingUsername && candidateUsername) {
      missingPatch.username = candidateUsername.startsWith('@') ? candidateUsername : `@${candidateUsername}`;
      needsRecreate = true;
    }
    if (!String(data.usernameLower || '').trim() && candidateUsernameLower) {
      missingPatch.usernameLower = candidateUsernameLower;
    }

    let finalPhoto = fsPhoto;
    let status: PhotoCheckStatus = 'ok';

    if (!fsPhoto && fallbackRealPhoto) {
      // Firestore has NO real photo at all -> populate non-custom fields only (NEVER touch customPhotoURL here)
      Object.assign(missingPatch, buildNonCustomPhotoFields(fallbackRealPhoto));
      finalPhoto = fallbackRealPhoto;
      needsRecreate = true;
      status = 'recreated';
    }

    if (Object.keys(missingPatch).length > 0) {
      missingPatch.updatedAt = new Date().toISOString();
      await setDoc(doc(db, 'users', uid), cleanFirestoreData(missingPatch), { merge: true });
      if (needsRecreate && status === 'ok') {
        status = 'recreated';
      }
    }

    const mismatchFound = Boolean(
      finalPhoto &&
        ((screenPhotoUrl && isRealUserPhotoUrl(screenPhotoUrl) && screenPhotoUrl.trim() !== finalPhoto) ||
          (user.photoURL && isRealUserPhotoUrl(user.photoURL) && user.photoURL.trim() !== finalPhoto) ||
          (cached.localStorageDiscovered && cached.localStorageDiscovered !== finalPhoto) ||
          (cached.localStorageProfileSnapshot && cached.localStorageProfileSnapshot !== finalPhoto) ||
          (cached.indexedDbSwSession && cached.indexedDbSwSession !== finalPhoto))
    );

    if (finalPhoto) {
      if (mismatchFound) {
        purgeAllCachedPhotoCopies(uid, finalPhoto);
        if (status === 'ok') status = 'repaired';
      } else {
        forceSetDiscoveredUserAvatar(uid, finalPhoto);
      }

      if (user.photoURL !== finalPhoto) {
        await fbUpdateProfile(user, { photoURL: finalPhoto }).catch(() => {});
      }

      const mergedDoc = {
        ...data,
        ...missingPatch,
        id: uid,
        uid,
        ...(fsCustomPhoto ? { customPhotoURL: fsCustomPhoto } : {}),
        ...buildNonCustomPhotoFields(finalPhoto)
      };
      setCachedUserProfile(uid, mergedDoc as unknown as UserProfile);
      await syncAuthUserToSwSession(user).catch(() => {});

      return {
        status,
        message: 'Photo loaded from Firestore',
        photoURL: finalPhoto,
        docData: mergedDoc,
        mismatchFound
      };
    }

    return {
      status: needsRecreate ? 'recreated' : 'ok',
      message: 'No saved photo yet',
      photoURL: '',
      docData: { ...data, ...missingPatch },
      mismatchFound: false
    };
  } catch (err) {
    const reason = formatErrReason(err);
    console.error('[ProfilePhotoSelfCheck] Failed:', err);
    return {
      status: 'failed',
      message: `Photo load failed: ${reason}`,
      photoURL: '',
      docData: null,
      error: reason
    };
  }
}

/**
 * Explicit profile picture change saver:
 * 1. Writes the Cloudinary https URL with setDoc(..., { merge: true }) into `customPhotoURL`
 *    AND every other photo field in named database `ai-studio-remixremixwaveli-0bcdbee7-e3d1-46ba-ab1a-3448613d34ac`.
 * 2. Waits for the write to finish, then reads `users/{myUid}` back from the server.
 * 3. Only if `customPhotoURL` and all other photo fields match does it update Firebase Auth,
 *    every local cache, and return `"Picture saved"`. Otherwise returns the real error text.
 */
export async function verifyAndPersistProfilePhoto(params: {
  user: FirebaseUser;
  newPhotoUrl: string;
}): Promise<PhotoCheckResult> {
  const { user } = params;
  const uid = user?.uid;
  const cleanUrl = String(params.newPhotoUrl || '').trim();

  if (!uid) {
    return {
      status: 'failed',
      message: 'Not signed in',
      photoURL: '',
      docData: null,
      error: 'Not signed in'
    };
  }
  if (!cleanUrl || !cleanUrl.startsWith('https://')) {
    return {
      status: 'failed',
      message: 'Upload did not return a valid https:// URL',
      photoURL: '',
      docData: null,
      error: 'Upload did not return a valid https:// URL'
    };
  }

  try {
    const userRef = doc(db, 'users', uid);
    const photoFields = buildAllPhotoFields(cleanUrl);
    const patch = cleanFirestoreData({
      uid,
      id: uid,
      ...photoFields,
      updatedAt: new Date().toISOString()
    });

    // 1. Write customPhotoURL + every other photo field in Firestore
    await setDoc(userRef, patch, { merge: true });

    // 2. Read the document back from the server to confirm the save
    const readBackSnap = await getDocFromServer(userRef);
    const vData = readBackSnap.exists() ? (readBackSnap.data() as Record<string, any>) : null;

    if (!vData) {
      const msg = 'User document was not found after saving';
      return { status: 'failed', message: msg, photoURL: '', docData: null, error: msg };
    }

    const mismatchedFields = PHOTO_FIELD_NAMES.filter((field) => {
      const saved = typeof vData[field] === 'string' ? vData[field].trim() : '';
      return saved !== cleanUrl;
    });

    if (mismatchedFields.length > 0) {
      const sampleVal =
        typeof vData[mismatchedFields[0]] === 'string'
          ? vData[mismatchedFields[0]].slice(0, 60)
          : String(vData[mismatchedFields[0]]);
      const msg = `Save mismatch on ${mismatchedFields.join(', ')} (got "${sampleVal}")`;
      return {
        status: 'failed',
        message: msg,
        photoURL: typeof vData.customPhotoURL === 'string' ? vData.customPhotoURL : (typeof vData.photoURL === 'string' ? vData.photoURL : ''),
        docData: vData,
        error: msg
      };
    }

    // 3. Clear old cached copies and update every local cache to the verified URL
    const mergedDoc = { ...vData, id: uid, uid, ...photoFields };
    purgeAllCachedPhotoCopies(uid, cleanUrl);
    setCachedUserProfile(uid, mergedDoc as unknown as UserProfile);

    // 4. Update Firebase Auth photoURL and refresh service worker IndexedDB session
    await fbUpdateProfile(user, { photoURL: cleanUrl }).catch(() => {});
    await syncAuthUserToSwSession(user).catch(() => {});

    return {
      status: 'ok',
      message: 'Picture saved',
      photoURL: cleanUrl,
      docData: mergedDoc
    };
  } catch (err) {
    const reason = formatErrReason(err);
    console.error('[verifyAndPersistProfilePhoto] Failed:', err);
    return {
      status: 'failed',
      message: reason,
      photoURL: '',
      docData: null,
      error: reason
    };
  }
}
