import {
  collection,
  getDocs,
  limit,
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

const RECENT_PARTNERS_TTL_MS = 30_000;
const recentPartnerCache = new Map<string, { ids: string[]; fetchedAt: number }>();

/**
 * Loads every user document from the `users` collection without `where` or `orderBy`
 * filters on fields that some user documents may be missing.
 */
export async function fetchAllUsersUnfiltered(forceRefresh = false): Promise<UserProfile[]> {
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
        list.push(normalizeUserProfileData(d.id, d.data() as Record<string, any>));
      });

      if (snap.docs.length < 500) break;
      cursor = snap.docs[snap.docs.length - 1];
    }

    batchCacheUserProfiles(list);
    cachedAllUsers = { items: list, fetchedAt: Date.now() };
    return list;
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
    const channelsSnap = await getDocs(
      query(
        collection(db, 'channels'),
        where('participants', 'array-contains', cleanUid),
        limit(30)
      )
    );
    const items: Array<{ partnerId: string; ts: number }> = [];
    channelsSnap.forEach((d) => {
      const data = d.data() as Record<string, any>;
      const participants = Array.isArray(data.participants) ? data.participants : [];
      const otherId = participants.find(
        (p: unknown) => typeof p === 'string' && p.trim() && p.trim() !== cleanUid
      );
      if (!otherId) return;
      const rawTs = data.lastMessageAt || data.updatedAt || data.createdAt || '';
      const ts = typeof rawTs === 'string' ? Date.parse(rawTs) || 0 : 0;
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
