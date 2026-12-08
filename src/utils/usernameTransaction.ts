import {
  doc,
  getDoc,
  getDocs,
  collection,
  query,
  where,
  limit,
  runTransaction
} from 'firebase/firestore';
import { auth, db, cleanFirestoreData } from '../firebase';
import { checkTextModerationLocal } from './contentModeration';

export const USERNAME_COOLDOWN_DAYS = 30;
export const USERNAME_COOLDOWN_MS = USERNAME_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;

const PENDING_SIGNUP_USERNAME_STORAGE_KEY = 'wavelink_pending_chosen_username_v1';

export function isAuthTokenOrPermissionError(err: unknown): boolean {
  const code = String((err as any)?.code || '').toLowerCase();
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    code.includes('permission-denied') ||
    code.includes('unauthenticated') ||
    code.includes('requires-recent-login') ||
    code.includes('user-token-expired') ||
    code.includes('id-token-expired') ||
    code.includes('invalid-user-token') ||
    msg.includes('permission-denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('unauthenticated') ||
    msg.includes('requires-recent-login') ||
    msg.includes('token-expired') ||
    msg.includes('user-token-expired') ||
    msg.includes('id-token-expired') ||
    msg.includes('reauth_required')
  );
}

export interface PendingChosenUsernameRecord {
  username: string;
  usernameLower: string;
  displayName?: string;
  email?: string;
  uid?: string;
  savedAt: number;
}

/**
 * Normalizes any username input into its clean lowercase handle without leading '@'
 */
export function normalizeUsernameHandle(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw.trim().replace(/^@+/, '').trim().toLowerCase();
}

/**
 * Formats a username handle with a single leading '@'
 */
export function formatAtUsername(raw?: string | null): string {
  const clean = normalizeUsernameHandle(raw);
  return clean ? `@${clean}` : '';
}

/**
 * Returns true if the handle matches a generated placeholder pattern:
 * - "wave" or "waver" followed by numbers (e.g., wave1234, @wave8392, wave_1234, waver123)
 * - "@waver_temp_..." or "@wave_temp_..."
 * - "@waver" or "@wave" bare default fallback
 * - "@waver_<6-char-uid-slice>"
 * Does NOT match real user-chosen words like "@wavemaker" or "@wavelink_tz".
 */
export function isGeneratedWaveUsernamePattern(raw?: string | null): boolean {
  const clean = normalizeUsernameHandle(raw);
  if (!clean) return true;

  // Bare "wave" or "waver" or "user" or "creator"
  if (clean === 'wave' || clean === 'waver' || clean === 'user' || clean === 'creator') {
    return true;
  }

  // "wave" or "waver" followed by digits (with optional underscore/dot/hyphen), e.g. wave1234, wave_4821, waver99
  if (/^wave(r)?[_.-]?\d+$/i.test(clean)) {
    return true;
  }

  // Explicit temporary placeholder prefixes
  if (
    clean.startsWith('waver_temp_') ||
    clean.startsWith('wave_temp_') ||
    clean.startsWith('wave_placeholder_')
  ) {
    return true;
  }

  // Generated UID-slice fallback like waver_7488nd or wave_7488nd
  if (/^wave(r)?_[a-z0-9]{4,10}$/i.test(clean) && /\d/.test(clean)) {
    return true;
  }

  return false;
}

/**
 * Determines whether a user profile currently has a placeholder/generated username
 */
export function isPlaceholderUsername(
  username?: string | null,
  usernameIsPlaceholder?: boolean | null
): boolean {
  if (usernameIsPlaceholder === true) return true;
  if (!username || typeof username !== 'string' || !username.trim()) return true;
  return isGeneratedWaveUsernamePattern(username);
}

/**
 * Generates an explicit placeholder username ONLY when a user document is created
 * with no chosen username available anywhere. Always flags usernameIsPlaceholder: true.
 */
export function buildExplicitPlaceholderUsername(uid: string): {
  username: string;
  usernameLower: string;
  usernameIsPlaceholder: true;
} {
  const suffix =
    (uid || '')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 6)
      .toLowerCase() || String(Math.floor(1000 + Math.random() * 9000));
  const lower = `wave_${suffix}`;
  return {
    username: `@${lower}`,
    usernameLower: lower,
    usernameIsPlaceholder: true
  };
}

/**
 * Validates a user-chosen username (3-30 chars, letters, numbers, dots, underscores, safety filter)
 */
export function validateChosenUsername(
  raw: string,
  allowGeneratedPattern = false
): {
  valid: boolean;
  cleanLower: string;
  formatted: string;
  error?: string;
} {
  const cleanLower = normalizeUsernameHandle(raw);

  if (!cleanLower) {
    return {
      valid: false,
      cleanLower: '',
      formatted: '',
      error: 'Please enter a username.'
    };
  }

  if (cleanLower.length < 3 || cleanLower.length > 30) {
    return {
      valid: false,
      cleanLower,
      formatted: `@${cleanLower}`,
      error: 'Username must be between 3 and 30 characters.'
    };
  }

  if (!/^[a-z0-9._]{3,30}$/.test(cleanLower)) {
    return {
      valid: false,
      cleanLower,
      formatted: `@${cleanLower}`,
      error: 'Username can only contain letters, numbers, dots (.), and underscores (_).'
    };
  }

  if (cleanLower.startsWith('.') || cleanLower.endsWith('.') || cleanLower.includes('..')) {
    return {
      valid: false,
      cleanLower,
      formatted: `@${cleanLower}`,
      error: 'Username cannot start or end with a dot or have two dots in a row.'
    };
  }

  if (!allowGeneratedPattern && isGeneratedWaveUsernamePattern(cleanLower)) {
    return {
      valid: false,
      cleanLower,
      formatted: `@${cleanLower}`,
      error: 'Please choose a personal username instead of a generated "wave" number.'
    };
  }

  const safety = checkTextModerationLocal(cleanLower);
  if (safety.flagged) {
    return {
      valid: false,
      cleanLower,
      formatted: `@${cleanLower}`,
      error: safety.friendlyMessage || 'That username is not allowed by our community guidelines.'
    };
  }

  return {
    valid: true,
    cleanLower,
    formatted: `@${cleanLower}`
  };
}

/**
 * Persists a user's chosen username across page reloads & email verification tab switches
 * so onAuthStateChanged / syncUserProfileDoc never overwrites it with a generated fallback.
 */
export function savePendingChosenUsername(params: {
  username: string;
  displayName?: string;
  email?: string;
  uid?: string;
}): void {
  if (typeof window === 'undefined') return;
  const cleanLower = normalizeUsernameHandle(params.username);
  if (!cleanLower || isGeneratedWaveUsernamePattern(cleanLower)) return;

  const record: PendingChosenUsernameRecord = {
    username: `@${cleanLower}`,
    usernameLower: cleanLower,
    displayName: params.displayName?.trim() || undefined,
    email: params.email?.trim().toLowerCase() || undefined,
    uid: params.uid?.trim() || undefined,
    savedAt: Date.now()
  };

  try {
    const serialized = JSON.stringify(record);
    window.sessionStorage.setItem(PENDING_SIGNUP_USERNAME_STORAGE_KEY, serialized);
    window.localStorage.setItem(PENDING_SIGNUP_USERNAME_STORAGE_KEY, serialized);
  } catch {
    // ignore storage errors
  }
}

/**
 * Reads any pending chosen username saved during the current sign-up flow (valid for 2 hours)
 */
export function readPendingChosenUsername(
  matchUid?: string | null,
  matchEmail?: string | null
): PendingChosenUsernameRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw =
      window.sessionStorage.getItem(PENDING_SIGNUP_USERNAME_STORAGE_KEY) ||
      window.localStorage.getItem(PENDING_SIGNUP_USERNAME_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingChosenUsernameRecord;
    if (!parsed || !parsed.usernameLower) return null;

    // Expire after 2 hours
    if (Date.now() - (parsed.savedAt || 0) > 2 * 60 * 60 * 1000) {
      clearPendingChosenUsername();
      return null;
    }

    if (matchUid && parsed.uid && parsed.uid !== matchUid) {
      return null;
    }
    const cleanEmail = (matchEmail || '').trim().toLowerCase();
    if (cleanEmail && parsed.email && parsed.email !== cleanEmail) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingChosenUsername(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(PENDING_SIGNUP_USERNAME_STORAGE_KEY);
    window.localStorage.removeItem(PENDING_SIGNUP_USERNAME_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Live username availability check (1 single doc read on /usernames/{cleanLower},
 * plus legacy fallback check on /users if signed in).
 */
export async function checkUsernameAvailabilityClient(
  rawUsername: string,
  currentUid?: string
): Promise<{
  available: boolean;
  cleanLower: string;
  formatted: string;
  ownerUid?: string;
  error?: string;
}> {
  const validation = validateChosenUsername(rawUsername);
  if (!validation.valid) {
    return {
      available: false,
      cleanLower: validation.cleanLower,
      formatted: validation.formatted,
      error: validation.error
    };
  }

  const { cleanLower, formatted } = validation;

  try {
    const resRef = doc(db, 'usernames', cleanLower);
    const resSnap = await getDoc(resRef);
    if (resSnap.exists()) {
      const ownerUid = String(resSnap.data()?.uid || '').trim();
      if (ownerUid && ownerUid !== currentUid) {
        return {
          available: false,
          cleanLower,
          formatted,
          ownerUid,
          error: 'This username is already taken.'
        };
      }
      return {
        available: true,
        cleanLower,
        formatted,
        ownerUid
      };
    }

    // Legacy fallback: check if any existing /users doc already uses @cleanLower without a reservation doc yet
    try {
      const qLegacy = query(
        collection(db, 'users'),
        where('username', 'in', [formatted, cleanLower]),
        limit(2)
      );
      const legacySnap = await getDocs(qLegacy);
      for (const d of legacySnap.docs) {
        if (d.id !== currentUid && !d.data()?.isDuplicateDisabled) {
          return {
            available: false,
            cleanLower,
            formatted,
            ownerUid: d.id,
            error: 'This username is already taken.'
          };
        }
      }
    } catch {
      // If unauthenticated during pre-signup check, /usernames/{cleanLower} read is authoritative
    }

    return {
      available: true,
      cleanLower,
      formatted
    };
  } catch (err: any) {
    return {
      available: false,
      cleanLower,
      formatted,
      error: err?.message || 'Could not check username availability right now.'
    };
  }
}

/**
 * Atomically claims a username and updates /users/{uid} + /usernames/{cleanLower} in ONE transaction.
 * - Never allows overwriting another user's reservation.
 * - Removes the user's old reservation document if they are changing their username.
 * - Enforces that a placeholder username can be replaced for free, while a real username
 *   can be changed once every 30 days (unless isAdminRestore or isInitialSignup is true).
 */
export async function claimUsernameInTransaction(params: {
  uid: string;
  rawUsername: string;
  email?: string;
  displayName?: string;
  additionalUserFields?: Record<string, any>;
  isInitialSignup?: boolean;
  enforceCooldown?: boolean;
  allowKeepExistingIfConflictOnSync?: boolean;
}): Promise<{
  success: boolean;
  username: string;
  usernameLower: string;
  previousUsername?: string;
  requiresReauth?: boolean;
  errorCode?: string;
  error?: string;
}> {
  const {
    uid,
    rawUsername,
    email,
    displayName,
    additionalUserFields = {},
    isInitialSignup = false,
    enforceCooldown = false
  } = params;

  if (!uid) {
    return {
      success: false,
      username: '',
      usernameLower: '',
      requiresReauth: true,
      errorCode: 'REAUTH_REQUIRED',
      error: 'Please sign in to save your username.'
    };
  }

  const activeUser = auth.currentUser;
  if (!activeUser || activeUser.uid !== uid) {
    return {
      success: false,
      username: '',
      usernameLower: '',
      requiresReauth: true,
      errorCode: 'REAUTH_REQUIRED',
      error: 'Your sign-in session expired. Please confirm your sign-in and try again.'
    };
  }

  // Ensure Firebase Auth has an active token before touching Firestore
  try {
    await activeUser.getIdToken(false);
  } catch {
    try {
      await activeUser.getIdToken(true);
    } catch {
      return {
        success: false,
        username: '',
        usernameLower: '',
        requiresReauth: true,
        errorCode: 'REAUTH_REQUIRED',
        error: 'Your sign-in session expired. Please confirm your sign-in and try again.'
      };
    }
  }

  const validation = validateChosenUsername(rawUsername);
  if (!validation.valid) {
    return {
      success: false,
      username: validation.formatted,
      usernameLower: validation.cleanLower,
      error: validation.error
    };
  }

  const { cleanLower, formatted } = validation;

  // Pre-transaction check against legacy /users collection (queries cannot run inside client transactions)
  try {
    const qLegacy = query(
      collection(db, 'users'),
      where('username', 'in', [formatted, cleanLower]),
      limit(2)
    );
    const legacySnap = await getDocs(qLegacy);
    for (const d of legacySnap.docs) {
      if (d.id !== uid && !d.data()?.isDuplicateDisabled) {
        return {
          success: false,
          username: formatted,
          usernameLower: cleanLower,
          error: 'This username is already taken. Please choose another.'
        };
      }
    }
  } catch {
    // Continue to transaction check on /usernames/{cleanLower}
  }

  const userRef = doc(db, 'users', uid);
  const newReservationRef = doc(db, 'usernames', cleanLower);

  const runAttempt = async (): Promise<{ previousUsername: string }> => {
    const nowIso = new Date().toISOString();
    let previousUsername = '';

    await runTransaction(db, async (tx) => {
      // 1. All reads MUST come before writes in Firestore transactions
      const [userSnap, newResSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(newReservationRef)
      ]);

      const existingUserData = userSnap.exists() ? userSnap.data() : null;
      previousUsername = String(existingUserData?.username || '').trim();
      const existingLower =
        normalizeUsernameHandle(existingUserData?.usernameLower) ||
        normalizeUsernameHandle(previousUsername);

      const wasPlaceholder = isPlaceholderUsername(
        previousUsername,
        existingUserData?.usernameIsPlaceholder
      );

      // 2. Check if the target username reservation already belongs to someone else
      if (newResSnap.exists()) {
        const reservedByUid = String(newResSnap.data()?.uid || '').trim();
        if (reservedByUid && reservedByUid !== uid) {
          throw new Error('USERNAME_TAKEN');
        }
      }

      // 3. Enforce 30-day cooldown when changing an existing REAL username (placeholders are replaced for free!)
      if (
        enforceCooldown &&
        !isInitialSignup &&
        existingUserData &&
        !wasPlaceholder &&
        existingLower &&
        existingLower !== cleanLower
      ) {
        const lastChangedRaw = existingUserData.lastUsernameChangedAt;
        if (typeof lastChangedRaw === 'string' && lastChangedRaw) {
          const lastChangedMs = Date.parse(lastChangedRaw);
          if (!Number.isNaN(lastChangedMs)) {
            const elapsedMs = Date.now() - lastChangedMs;
            if (elapsedMs < USERNAME_COOLDOWN_MS) {
              const daysLeft = Math.max(
                1,
                Math.ceil((USERNAME_COOLDOWN_MS - elapsedMs) / (24 * 60 * 60 * 1000))
              );
              throw new Error(`COOLDOWN_ACTIVE:${daysLeft}`);
            }
          }
        }
      }

      // 4. Read old reservation doc if user is changing from a different username
      let oldReservationRef = null;
      let shouldDeleteOldReservation = false;
      if (existingLower && existingLower !== cleanLower) {
        oldReservationRef = doc(db, 'usernames', existingLower);
        const oldResSnap = await tx.get(oldReservationRef);
        if (oldResSnap.exists() && oldResSnap.data()?.uid === uid) {
          shouldDeleteOldReservation = true;
        }
      }

      // 5. Create/update the /usernames/{cleanLower} reservation document
      tx.set(
        newReservationRef,
        {
          uid,
          username: formatted,
          usernameLower: cleanLower,
          createdAt: newResSnap.exists()
            ? newResSnap.data()?.createdAt || nowIso
            : nowIso,
          updatedAt: nowIso
        },
        { merge: true }
      );

      // 6. Delete old reservation document if it belonged to this user
      if (oldReservationRef && shouldDeleteOldReservation) {
        tx.delete(oldReservationRef);
      }

      // Preserve teen safety rule invariants if the existing document is an under-18 account
      const existingIsTeen = Boolean(
        existingUserData?.isUnder18 || existingUserData?.privacySettings?.isTeenAccount
      );
      const teenSafetyPatch: Record<string, any> = {};
      if (existingIsTeen) {
        if (existingUserData?.sensitiveContentFilter !== true) {
          teenSafetyPatch.sensitiveContentFilter = true;
        }
        if (existingUserData?.privacySettings?.showPublicViewCounts === true) {
          teenSafetyPatch.privacySettings = {
            ...existingUserData.privacySettings,
            showPublicViewCounts: false
          };
        }
      }

      // 7. Create or merge /users/{uid} with the chosen username & reservation metadata
      const isChangingUsername = existingLower !== cleanLower || wasPlaceholder;
      const userPayload = cleanFirestoreData({
        id: uid,
        ...(email ? { email: email.trim().toLowerCase() } : {}),
        ...(displayName ? { displayName: displayName.trim() } : {}),
        ...additionalUserFields,
        ...teenSafetyPatch,
        username: formatted,
        usernameLower: cleanLower,
        usernameIsPlaceholder: false,
        ...(isChangingUsername && !isInitialSignup
          ? { lastUsernameChangedAt: nowIso }
          : {}),
        ...(wasPlaceholder && previousUsername && previousUsername !== formatted
          ? { previousPlaceholderUsername: previousUsername }
          : {}),
        updatedAt: nowIso
      });

      tx.set(userRef, userPayload, { merge: true });
    });

    return { previousUsername };
  };

  try {
    let result: { previousUsername: string };
    try {
      result = await runAttempt();
    } catch (firstErr: any) {
      if (isAuthTokenOrPermissionError(firstErr)) {
        // Force-refresh Firebase ID token and retry transaction once transparently
        await activeUser.getIdToken(true);
        result = await runAttempt();
      } else {
        throw firstErr;
      }
    }

    clearPendingChosenUsername();

    return {
      success: true,
      username: formatted,
      usernameLower: cleanLower,
      previousUsername: result.previousUsername
    };
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg === 'USERNAME_TAKEN') {
      return {
        success: false,
        username: formatted,
        usernameLower: cleanLower,
        error: 'This username is already taken. Please choose another.'
      };
    }
    if (msg.startsWith('COOLDOWN_ACTIVE:')) {
      const days = msg.split(':')[1] || '30';
      return {
        success: false,
        username: formatted,
        usernameLower: cleanLower,
        error: `Real usernames can only be changed once every 30 days. You can change yours again in ${days} day(s).`
      };
    }
    if (isAuthTokenOrPermissionError(err)) {
      return {
        success: false,
        username: formatted,
        usernameLower: cleanLower,
        requiresReauth: true,
        errorCode: 'REAUTH_REQUIRED',
        error: 'Please confirm your sign-in session to save your username.'
      };
    }
    return {
      success: false,
      username: formatted,
      usernameLower: cleanLower,
      error: err?.message || 'Could not save username right now. Please try again.'
    };
  }
}
