import {
  collection,
  getDocs,
  limit,
  onSnapshot,
  query,
  startAfter,
  where,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot
} from 'firebase/firestore';
import {
  db,
  batchCacheUserProfiles,
  normalizeUserProfileData
} from '../firebase';
import type { UserProfile } from '../types';

const USERS_CACHE_TTL_MS = 45_000;
let cachedAllUsers: { items: UserProfile[]; fetchedAt: number } | null = null;
let inflightUsersFetch: Promise<UserProfile[]> | null = null;

// Single shared live listener on `users` (limit 500, started once when signed in, stopped on sign-out)
const LIVE_USERS_LIMIT = 500;
let liveUsersUnsubscribe: (() => void) | null = null;
let liveUsersStarted = false;
let liveUsersMap = new Map<string, UserProfile>();
let liveUsersList: UserProfile[] = [];
const liveUsersSubscribers = new Set<(users: UserProfile[]) => void>();

const RECENT_PARTNERS_TTL_MS = 30_000;
const recentPartnerCache = new Map<string, { ids: string[]; fetchedAt: number }>();

function getUserCreatedAtMs(u: UserProfile): number {
  const raw = (u as any)?.createdAt || (u as any)?.updatedAt || '';
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (raw && typeof raw.toMillis === 'function') {
    try {
      return raw.toMillis();
    } catch {
      return 0;
    }
  }
  if (raw && typeof raw.seconds === 'number') {
    return raw.seconds * 1000;
  }
  return 0;
}

function rebuildAndNotifyLiveUsers(): void {
  const sorted = Array.from(liveUsersMap.values()).sort(
    (a, b) => getUserCreatedAtMs(b) - getUserCreatedAtMs(a)
  );
  liveUsersList = sorted;
  cachedAllUsers = { items: sorted, fetchedAt: Date.now() };
  liveUsersSubscribers.forEach((cb) => {
    try {
      cb(sorted);
    } catch {
      // ignore subscriber errors
    }
  });
}

/**
 * Starts the single shared live `onSnapshot` listener on `users` (up to 500 docs).
 * Safe to call multiple times — only one listener is ever active.
 */
export function startUsersLiveSync(): () => void {
  if (!liveUsersStarted) {
    liveUsersStarted = true;
    // Query without orderBy so older user docs missing `createdAt` are never hidden by Firestore
    const q = query(collection(db, 'users'), limit(LIVE_USERS_LIMIT));
    liveUsersUnsubscribe = onSnapshot(
      q,
      (snap) => {
        const nextProfiles: UserProfile[] = [];
        snap.forEach((d) => {
          const normalized = normalizeUserProfileData(d.id, d.data() as Record<string, any>);
          nextProfiles.push(normalized);
          liveUsersMap.set(d.id, normalized);
        });
        snap.docChanges().forEach((change) => {
          if (change.type === 'removed') {
            liveUsersMap.delete(change.doc.id);
          }
        });
        batchCacheUserProfiles(nextProfiles);
        rebuildAndNotifyLiveUsers();
      },
      (err) => {
        console.warn('[userSearch] Live users listener error:', err);
      }
    );
  }
  return stopUsersLiveSync;
}

/**
 * Stops the shared live `users` listener and clears its active flag.
 */
export function stopUsersLiveSync(): void {
  if (liveUsersUnsubscribe) {
    try {
      liveUsersUnsubscribe();
    } catch {
      // ignore
    }
    liveUsersUnsubscribe = null;
  }
  liveUsersStarted = false;
}

/**
 * Returns the latest in-memory list of users from the shared live listener.
 */
export function getLiveUsersSnapshot(): UserProfile[] {
  return liveUsersList;
}

/**
 * Subscribes a component to live updates from the shared `users` listener.
 * Automatically calls back immediately with current in-memory users if present.
 */
export function subscribeToUsers(listener: (users: UserProfile[]) => void): () => void {
  liveUsersSubscribers.add(listener);
  if (liveUsersList.length > 0) {
    try {
      listener(liveUsersList);
    } catch {
      // ignore
    }
  }
  return () => {
    liveUsersSubscribers.delete(listener);
  };
}

/**
 * Merges externally fetched user docs (e.g. from direct Firestore search fallback)
 * into the shared in-memory users list and notifies subscribers.
 */
export function upsertUsersIntoLiveCache(users: UserProfile[]): void {
  if (!Array.isArray(users) || users.length === 0) return;
  let changed = false;
  users.forEach((u) => {
    if (u && u.id) {
      liveUsersMap.set(u.id, u);
      changed = true;
    }
  });
  if (changed) {
    batchCacheUserProfiles(users);
    rebuildAndNotifyLiveUsers();
  }
}

/**
 * Directly queries Firestore `users` for a search term when a user is not in the loaded in-memory list.
 * Merges any matches into the shared in-memory cache so future renders see them immediately.
 */
export async function searchUsersWithFirestoreFallback(rawQuery: string): Promise<UserProfile[]> {
  const clean = rawQuery.trim();
  if (clean.length < 2) return [];
  const lower = clean.toLowerCase();
  const noAtLower = lower.replace(/^@+/, '').replace(/\s+/g, '');
  const noAtRaw = clean.replace(/^@+/, '');

  const found = new Map<string, UserProfile>();
  const runSafe = async (q: Query<DocumentData>) => {
    try {
      const snap = await getDocs(q);
      snap.forEach((d) => {
        if (!found.has(d.id)) {
          found.set(d.id, normalizeUserProfileData(d.id, d.data() as Record<string, any>));
        }
      });
    } catch {
      // non-fatal individual query fallback
    }
  };

  const queries: Query<DocumentData>[] = [];
  if (noAtLower) {
    queries.push(
      query(
        collection(db, 'users'),
        where('usernameLower', '>=', noAtLower),
        where('usernameLower', '<=', `${noAtLower}\uf8ff`),
        limit(15)
      ),
      query(
        collection(db, 'users'),
        where('displayNameLower', '>=', lower),
        where('displayNameLower', '<=', `${lower}\uf8ff`),
        limit(15)
      ),
      query(
        collection(db, 'users'),
        where('emailLower', '==', lower),
        limit(5)
      ),
      query(
        collection(db, 'users'),
        where('email', '==', clean),
        limit(5)
      ),
      query(
        collection(db, 'users'),
        where('username', '==', `@${noAtRaw}`),
        limit(5)
      )
    );
  }

  await Promise.all(queries.map((q) => runSafe(q)));
  const results = Array.from(found.values());
  if (results.length > 0) {
    upsertUsersIntoLiveCache(results);
  }
  return results;
}

/**
 * Loads every user document from the `users` collection without `where` or `orderBy`
 * filters on fields that some user documents may be missing.
 * Reuses the shared live listener's in-memory snapshot when active.
 */
export async function fetchAllUsersUnfiltered(forceRefresh = false): Promise<UserProfile[]> {
  if (!forceRefresh && liveUsersStarted && liveUsersList.length > 0) {
    return liveUsersList;
  }

  if (
    !forceRefresh &&
    cachedAllUsers &&
    Date.now() - cachedAllUsers.fetchedAt < USERS_CACHE_TTL_MS &&
    cachedAllUsers.items.length > 0
  ) {
    return cachedAllUsers.items;
  }

  if (inflightUsersFetch && !forceRefresh) {
    return inflightUsersFetch;
  }

  inflightUsersFetch = (async () => {
    const list: UserProfile[] = [];
    let cursor: QueryDocumentSnapshot<DocumentData> | null = null;

    for (let page = 0; page < 20; page += 1) {
      const pageQuery: Query<DocumentData> = cursor
        ? query(collection(db, 'users'), startAfter(cursor), limit(500))
        : query(collection(db, 'users'), limit(500));
      const snap: QuerySnapshot<DocumentData> = await getDocs(pageQuery);
      if (snap.empty) break;

      snap.forEach((d) => {
        const normalized = normalizeUserProfileData(d.id, d.data() as Record<string, any>);
        list.push(normalized);
        liveUsersMap.set(d.id, normalized);
      });

      if (snap.docs.length < 500) break;
      cursor = snap.docs[snap.docs.length - 1];
    }

    batchCacheUserProfiles(list);
    rebuildAndNotifyLiveUsers();
    cachedAllUsers = { items: liveUsersList.length > 0 ? liveUsersList : list, fetchedAt: Date.now() };
    return cachedAllUsers.items;
  })();

  try {
    return await inflightUsersFetch;
  } finally {
    inflightUsersFetch = null;
  }
}

/**
 * Loads the current user's recent DM/chat partner IDs sorted newest-first
 * so empty search states can display recent chats.
 */
export async function fetchRecentChatPartnerIds(currentUid?: string | null): Promise<string[]> {
  const cleanUid = (currentUid || '').trim();
  if (!cleanUid) return [];

  const cached = recentPartnerCache.get(cleanUid);
  if (cached && Date.now() - cached.fetchedAt < RECENT_PARTNERS_TTL_MS) {
    return cached.ids;
  }

  try {
    const chatsSnap = await getDocs(
      query(
        collection(db, 'chats'),
        where('members', 'array-contains', cleanUid),
        limit(30)
      )
    );
    const items: Array<{ partnerId: string; ts: number }> = [];
    chatsSnap.forEach((d) => {
      const data = d.data() as Record<string, any>;
      const members = Array.isArray(data.members)
        ? data.members
        : Array.isArray(data.participants)
          ? data.participants
          : [];
      const otherId = members.find(
        (p: unknown) => typeof p === 'string' && p.trim() && p.trim() !== cleanUid
      );
      if (!otherId) return;
      const rawTs = data.lastMessageAt || data.updatedAt || data.createdAt || '';
      let ts = 0;
      if (typeof rawTs === 'string') {
        ts = Date.parse(rawTs) || 0;
      } else if (rawTs && typeof rawTs.toMillis === 'function') {
        ts = rawTs.toMillis();
      } else if (rawTs && typeof rawTs.seconds === 'number') {
        ts = rawTs.seconds * 1000;
      }
      items.push({ partnerId: otherId.trim(), ts });
    });

    items.sort((a, b) => b.ts - a.ts);
    const deduped = Array.from(new Set(items.map((item) => item.partnerId)));
    recentPartnerCache.set(cleanUid, { ids: deduped, fetchedAt: Date.now() });
    return deduped;
  } catch {
    return [];
  }
}

export function getSafeUserDisplayName(user: Partial<UserProfile> | Record<string, any> | null | undefined): string {
  const raw =
    (typeof user?.displayName === 'string' && user.displayName.trim()) ||
    (typeof (user as any)?.name === 'string' && String((user as any).name).trim()) ||
    '';
  return raw || 'User';
}

export function getSafeUsernameHandle(user: Partial<UserProfile> | Record<string, any> | null | undefined): string {
  const rawUsername = typeof user?.username === 'string' ? user.username.trim() : '';
  if (rawUsername) {
    return rawUsername.startsWith('@') ? rawUsername : `@${rawUsername}`;
  }
  const email = typeof user?.email === 'string' ? user.email.trim() : '';
  if (email && email.includes('@')) {
    const prefix = email.split('@')[0].trim().replace(/\s+/g, '');
    if (prefix) return `@${prefix}`;
  }
  return '@user';
}

/**
 * Case-insensitive and space-insensitive "contains" match against displayName, @username, and email.
 * Never depends on usernameLower or displayNameLower.
 */
export function getUserSearchScore(user: UserProfile, rawQuery: string): number {
  const qLower = rawQuery.trim().toLowerCase();
  const qNoSpace = qLower.replace(/\s+/g, '');
  if (!qNoSpace) return 0;
  const qHandleNoSpace = qNoSpace.replace(/^@+/, '');

  const dNameLower = getSafeUserDisplayName(user).toLowerCase();
  const dNameNoSpace = dNameLower.replace(/\s+/g, '');

  const handleWithAt = getSafeUsernameHandle(user).toLowerCase();
  const handleWithAtNoSpace = handleWithAt.replace(/\s+/g, '');
  const handleNoAtNoSpace = handleWithAtNoSpace.replace(/^@+/, '');

  const emailLower = String(user.email || '').trim().toLowerCase();
  const emailNoSpace = emailLower.replace(/\s+/g, '');

  // Starts-with boosts so top matches float first
  if (
    dNameNoSpace.startsWith(qNoSpace) ||
    (qHandleNoSpace.length > 0 && handleNoAtNoSpace.startsWith(qHandleNoSpace))
  ) {
    return 4;
  }

  // Display name contains (both spaced and space-stripped)
  if (
    dNameLower.includes(qLower) ||
    dNameNoSpace.includes(qNoSpace) ||
    (qHandleNoSpace.length > 0 && dNameNoSpace.includes(qHandleNoSpace))
  ) {
    return 3;
  }

  // @username contains
  if (
    handleWithAtNoSpace.includes(qNoSpace) ||
    (qHandleNoSpace.length > 0 && handleNoAtNoSpace.includes(qHandleNoSpace))
  ) {
    return 2;
  }

  // email contains
  if (
    emailLower.includes(qLower) ||
    emailNoSpace.includes(qNoSpace) ||
    (qHandleNoSpace.length > 0 && emailNoSpace.includes(qHandleNoSpace))
  ) {
    return 1;
  }

  return 0;
}

export function splitAndRankUsersForSearch(
  users: UserProfile[],
  rawQuery: string,
  currentUid?: string | null
): {
  matches: UserProfile[];
  others: UserProfile[];
  ordered: UserProfile[];
  hasQuery: boolean;
} {
  const cleanSelfUid = (currentUid || '').trim();
  const eligible = users.filter((u) => u && u.id && u.id !== cleanSelfUid);
  const qNoSpace = rawQuery.trim().replace(/\s+/g, '');

  if (!qNoSpace) {
    return {
      matches: [],
      others: eligible,
      ordered: eligible,
      hasQuery: false
    };
  }

  const scoredMatches: Array<{ user: UserProfile; score: number }> = [];
  const others: UserProfile[] = [];

  for (const user of eligible) {
    const score = getUserSearchScore(user, rawQuery);
    if (score > 0) {
      scoredMatches.push({ user, score });
    } else {
      others.push(user);
    }
  }

  scoredMatches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return getSafeUserDisplayName(a.user).localeCompare(getSafeUserDisplayName(b.user));
  });

  const matches = scoredMatches.map((entry) => entry.user);
  return {
    matches,
    others,
    ordered: [...matches, ...others],
    hasQuery: true
  };
}

export function splitRecentAndSuggestedUsers(
  users: UserProfile[],
  currentUid?: string | null,
  recentPartnerIds: string[] = [],
  followingIds: string[] = []
): {
  recentUsers: UserProfile[];
  suggestedUsers: UserProfile[];
} {
  const cleanSelfUid = (currentUid || '').trim();
  const eligible = users.filter((u) => u && u.id && u.id !== cleanSelfUid);
  const byId = new Map<string, UserProfile>();
  eligible.forEach((u) => byId.set(u.id, u));

  const recentSet = new Set<string>();
  const recentUsers: UserProfile[] = [];
  recentPartnerIds.forEach((pid) => {
    const found = byId.get(pid);
    if (found && !recentSet.has(found.id)) {
      recentSet.add(found.id);
      recentUsers.push(found);
    }
  });

  const followSet = new Set(followingIds);
  const suggestedUsers = eligible
    .filter((u) => !recentSet.has(u.id))
    .sort((a, b) => {
      const fA = followSet.has(a.id) ? 1 : 0;
      const fB = followSet.has(b.id) ? 1 : 0;
      if (fA !== fB) return fB - fA;
      const nameA = getSafeUserDisplayName(a);
      const nameB = getSafeUserDisplayName(b);
      if (nameA !== 'User' && nameB === 'User') return -1;
      if (nameA === 'User' && nameB !== 'User') return 1;
      return nameA.localeCompare(nameB);
    });

  return { recentUsers, suggestedUsers };
}
