import type { User as FirebaseUser } from 'firebase/auth';
import { updateProfile as fbUpdateProfile } from 'firebase/auth';
import { doc, getDoc, getDocFromServer, setDoc } from 'firebase/firestore';
import {
  db,
  cleanFirestoreData,
  isRealUserPhotoUrl,
  isPlaceholderAvatarUrl,
  clearDiscoveredUserAvatar,
  forceSetDiscoveredUserAvatar,
  getCachedUserProfile,
  setCachedUserProfile,
  readSwSessionPhotoUrl,
  syncAuthUserToSwSession
} from '../firebase';
import { normalizeUsernameHandle, buildExplicitPlaceholderUsername } from './usernameTransaction';
import type { UserProfile } from '../types';

export const PHOTO_FIELD_NAMES = ['photoURL', 'avatar', 'profilePicture', 'avatarUrl'] as const;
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
 * Extracts the first real HTTPS photo URL from any photo field stored on a Firestore user document.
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
    if (mem?.photoURL) result.memoryCache = mem.photoURL;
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
        if (p && typeof p.photoURL === 'string') {
          result.localStorageProfileSnapshot = p.photoURL;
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
 * memory cache, and refreshes the service worker IndexedDB session record.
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
 * Runs on every sign-in inside the app:
 * 1. Reads users/{myUid} directly from Firestore server, plus Auth photoURL & all caches.
 * 2. If the document or photo/identity fields are missing/empty, recreates ONLY the missing fields (never overwriting existing values).
 * 3. If Firestore has a real photo and any local cache / Auth / screen copy differs, repairs local copies & Auth to match Firestore.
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
      message: 'Photo check: save failed: no signed-in user',
      photoURL: '',
      docData: null,
      error: 'no signed-in user'
    };
  }

  try {
    const [freshDoc, cached] = await Promise.all([
      readUserDocFresh(uid),
      readCachedPhotoCopies(uid)
    ]);

    const data = freshDoc.data || {};
    const fsPhoto = extractBestFirestorePhoto(data);

    // Candidate real photo from non-Firestore sources (used ONLY if Firestore has NO real photo at all)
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

    // Case A: Document is missing OR missing required identity/photo fields -> backfill ONLY missing fields
    const missingPatch: Record<string, any> = {};
    let needsRecreate = !freshDoc.exists;

    if (!String(data.uid || '').trim()) {
      missingPatch.uid = uid;
    }
    if (!String(data.id || '').trim()) {
      missingPatch.id = uid;
    }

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

    // Photo field logic: NEVER overwrite an existing real Firestore photo!
    let finalPhoto = fsPhoto;
    let status: PhotoCheckStatus = 'ok';

    if (!fsPhoto && fallbackRealPhoto) {
      PHOTO_FIELD_NAMES.forEach((f) => {
        if (!isRealUserPhotoUrl(data[f])) {
          missingPatch[f] = fallbackRealPhoto;
        }
      });
      finalPhoto = fallbackRealPhoto;
      needsRecreate = true;
      status = 'recreated';
    } else if (fsPhoto) {
      // Ensure every photo field on the Firestore doc matches the real Firestore photo (repairing empty/stale secondary fields)
      let repairedFields = false;
      PHOTO_FIELD_NAMES.forEach((f) => {
        const val = typeof data[f] === 'string' ? data[f].trim() : '';
        if (!val || isPlaceholderAvatarUrl(val) || val !== fsPhoto) {
          // Only overwrite secondary fields when empty/placeholder OR when `photoURL` itself is the real value
          if (f === 'photoURL' ? !isRealUserPhotoUrl(val) : val !== fsPhoto) {
            missingPatch[f] = fsPhoto;
            repairedFields = true;
          }
        }
      });
      if (repairedFields) {
        status = 'repaired';
      }
    }

    if (Object.keys(missingPatch).length > 0) {
      missingPatch.updatedAt = new Date().toISOString();
      await setDoc(doc(db, 'users', uid), cleanFirestoreData(missingPatch), { merge: true });
      if (needsRecreate && status === 'ok') {
        status = 'recreated';
      }
    }

    // Check if any local cache, Auth photoURL, or screen photo differed from Firestore
    const mismatchFound = Boolean(
      finalPhoto &&
        ((screenPhotoUrl && isRealUserPhotoUrl(screenPhotoUrl) && screenPhotoUrl.trim() !== finalPhoto) ||
          (user.photoURL && isRealUserPhotoUrl(user.photoURL) && user.photoURL.trim() !== finalPhoto) ||
          (cached.localStorageDiscovered && cached.localStorageDiscovered !== finalPhoto) ||
          (cached.localStorageProfileSnapshot && cached.localStorageProfileSnapshot !== finalPhoto) ||
          (cached.indexedDbSwSession && cached.indexedDbSwSession !== finalPhoto))
    );

    if (finalPhoto) {
      if (mismatchFound || status === 'repaired') {
        purgeAllCachedPhotoCopies(uid, finalPhoto);
        if (user.photoURL !== finalPhoto) {
          await fbUpdateProfile(user, { photoURL: finalPhoto }).catch(() => {});
        }
        if (status === 'ok' && mismatchFound) {
          status = 'repaired';
        }
      } else {
        forceSetDiscoveredUserAvatar(uid, finalPhoto);
      }

      const mergedDoc = {
        ...data,
        ...missingPatch,
        id: uid,
        uid,
        photoURL: finalPhoto,
        avatar: finalPhoto,
        profilePicture: finalPhoto,
        avatarUrl: finalPhoto
      };
      setCachedUserProfile(uid, mergedDoc as unknown as UserProfile);
      await syncAuthUserToSwSession(user).catch(() => {});

      const message =
        status === 'recreated'
          ? 'Photo check: recreated'
          : status === 'repaired'
          ? 'Photo check: repaired'
          : 'Photo check: Firestore OK';

      return {
        status,
        message,
        photoURL: finalPhoto,
        docData: mergedDoc,
        mismatchFound
      };
    }

    return {
      status: needsRecreate ? 'recreated' : 'ok',
      message: needsRecreate ? 'Photo check: recreated' : 'Photo check: Firestore OK',
      photoURL: '',
      docData: { ...data, ...missingPatch },
      mismatchFound: false
    };
  } catch (err) {
    const reason = formatErrReason(err);
    console.error('[ProfilePhotoSelfCheck] Failed:', err);
    return {
      status: 'failed',
      message: `Photo check: save failed: ${reason}`,
      photoURL: '',
      docData: null,
      error: reason
    };
  }
}

/**
 * Step 4: After Cloudinary returns the https URL:
 * 1. Writes it with setDoc merge to EVERY photo field the app reads (photoURL, avatar, profilePicture, avatarUrl).
 * 2. Waits for the write to finish.
 * 3. Re-reads users/{myUid} directly from Firestore server to CONFIRM it matches.
 * 4. If it does not match, returns/throws the real error.
 * 5. Updates Firebase Auth photoURL, clears all stored old cached copies, refreshes caches & IndexedDB.
 */
export async function verifyAndPersistProfilePhoto(params: {
  user: FirebaseUser;
  newPhotoUrl: string;
}): Promise<PhotoCheckResult> {
  const { user } = params;
  const uid = user?.uid;
  const cleanUrl = String(params.newPhotoUrl || '').trim();

  if (!uid) {
    const msg = 'Photo check: save failed: not signed in';
    return { status: 'failed', message: msg, photoURL: '', docData: null, error: 'not signed in' };
  }
  if (!cleanUrl || !cleanUrl.startsWith('https://')) {
    const msg = 'Photo check: save failed: invalid https photo URL';
    return { status: 'failed', message: msg, photoURL: '', docData: null, error: 'invalid https photo URL' };
  }

  try {
    const userRef = doc(db, 'users', uid);
    const patch = cleanFirestoreData({
      uid,
      id: uid,
      photoURL: cleanUrl,
      avatar: cleanUrl,
      profilePicture: cleanUrl,
      avatarUrl: cleanUrl,
      updatedAt: new Date().toISOString()
    });

    // 1. Write to Firestore and wait for completion
    await setDoc(userRef, patch, { merge: true });

    // 2. Re-read from server to confirm every photo field matches
    const verified = await readUserDocFresh(uid);
    const vData = verified.data || {};
    const savedPhotoUrl = typeof vData.photoURL === 'string' ? vData.photoURL.trim() : '';
    const savedAvatar = typeof vData.avatar === 'string' ? vData.avatar.trim() : '';
    const savedProfilePic = typeof vData.profilePicture === 'string' ? vData.profilePicture.trim() : '';
    const savedAvatarUrl = typeof vData.avatarUrl === 'string' ? vData.avatarUrl.trim() : '';

    if (
      !verified.exists ||
      savedPhotoUrl !== cleanUrl ||
      savedAvatar !== cleanUrl ||
      savedProfilePic !== cleanUrl ||
      savedAvatarUrl !== cleanUrl
    ) {
      const mismatchReason = !verified.exists
        ? 'user document missing after save'
        : `Firestore returned photoURL="${savedPhotoUrl.slice(0, 60)}" instead of the new URL`;
      return {
        status: 'failed',
        message: `Photo check: save failed: ${mismatchReason}`,
        photoURL: savedPhotoUrl,
        docData: vData,
        error: mismatchReason
      };
    }

    // 3. Delete all old cached copies & update caches to the verified URL
    purgeAllCachedPhotoCopies(uid, cleanUrl);
    setCachedUserProfile(uid, { ...vData, id: uid, photoURL: cleanUrl } as UserProfile);

    // 4. Update Firebase Auth photoURL & refresh SW IndexedDB record
    await fbUpdateProfile(user, { photoURL: cleanUrl }).catch(() => {});
    await syncAuthUserToSwSession(user).catch(() => {});

    return {
      status: 'ok',
      message: 'Photo check: Firestore OK',
      photoURL: cleanUrl,
      docData: vData
    };
  } catch (err) {
    const reason = formatErrReason(err);
    console.error('[verifyAndPersistProfilePhoto] Failed:', err);
    return {
      status: 'failed',
      message: `Photo check: save failed: ${reason}`,
      photoURL: '',
      docData: null,
      error: reason
    };
  }
}
