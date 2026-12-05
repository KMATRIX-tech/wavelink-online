import {
  collection,
  doc,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  QueryDocumentSnapshot,
  startAfter,
  where,
  DocumentData
} from 'firebase/firestore';
import { db, isFirestoreQuotaError, notifyQuotaExceeded } from '../firebase';
import { Post, Spark, UserProfile } from '../types';
import { fetchPinnedPostsByIds, getEffectivePinnedPostIds } from './pinnedPostsService';

export const PROFILE_POSTS_PAGE_SIZE = 12;

export interface ProfileSectionCacheEntry {
  uid: string;
  posts?: Post[];
  postsLastDoc?: QueryDocumentSnapshot<DocumentData> | null;
  hasMorePosts?: boolean;
  postsLoaded?: boolean;
  pinnedPosts?: Post[];
  pinnedIdsKey?: string;
  sparks?: Spark[];
  sparksLoaded?: boolean;
  followers?: string[];
  followersLoaded?: boolean;
  savedPosts?: Post[];
  savedIdsKey?: string;
  taggedPosts?: Post[];
  taggedHandleKey?: string;
  updatedAt: number;
}

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes in-memory session cache
const sectionCache = new Map<string, ProfileSectionCacheEntry>();

function ensureEntry(uid: string): ProfileSectionCacheEntry {
  const existing = sectionCache.get(uid);
  if (existing && Date.now() - existing.updatedAt < CACHE_TTL_MS) {
    return existing;
  }
  const fresh: ProfileSectionCacheEntry = {
    uid,
    updatedAt: Date.now()
  };
  sectionCache.set(uid, fresh);
  return fresh;
}

export function getProfileCacheEntry(uid?: string | null): ProfileSectionCacheEntry | null {
  if (!uid) return null;
  const entry = sectionCache.get(uid);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > CACHE_TTL_MS) {
    sectionCache.delete(uid);
    return null;
  }
  return entry;
}

export function patchProfileCacheEntry(
  uid: string,
  patch: Partial<ProfileSectionCacheEntry>
): ProfileSectionCacheEntry {
  const entry = ensureEntry(uid);
  const next: ProfileSectionCacheEntry = {
    ...entry,
    ...patch,
    uid,
    updatedAt: Date.now()
  };
  sectionCache.set(uid, next);
  return next;
}

export function updateCachedProfilePost(uid: string, updatedPost: Post): void {
  const entry = getProfileCacheEntry(uid);
  if (!entry) return;
  if (entry.posts) {
    entry.posts = entry.posts.map((p) => (p.id === updatedPost.id ? updatedPost : p));
  }
  if (entry.pinnedPosts) {
    entry.pinnedPosts = entry.pinnedPosts.map((p) => (p.id === updatedPost.id ? updatedPost : p));
  }
  if (entry.savedPosts) {
    entry.savedPosts = entry.savedPosts.map((p) => (p.id === updatedPost.id ? updatedPost : p));
  }
  entry.updatedAt = Date.now();
}

export function invalidateProfilePostsCache(uid: string): void {
  const entry = sectionCache.get(uid);
  if (!entry) return;
  delete entry.posts;
  delete entry.postsLastDoc;
  delete entry.hasMorePosts;
  entry.postsLoaded = false;
  delete entry.pinnedPosts;
  delete entry.pinnedIdsKey;
  delete entry.sparks;
  entry.sparksLoaded = false;
}

function filterVisiblePosts(rows: Post[]): Post[] {
  return rows.filter(
    (p) =>
      p.isHidden !== true &&
      p.moderationStatus !== 'auto_hidden' &&
      p.moderationStatus !== 'hidden_by_staff'
  );
}

/**
 * Loads up to 12 posts at a time for a profile, caching them in memory
 * so opening / backing out of Posts costs 0 extra Firestore reads.
 */
export async function loadProfilePostsPage(
  uid: string,
  options: { loadMore?: boolean; forceRefresh?: boolean; pageSize?: number } = {}
): Promise<{ posts: Post[]; hasMore: boolean; fromCache: boolean }> {
  const pageSize = options.pageSize ?? PROFILE_POSTS_PAGE_SIZE;
  const existing = getProfileCacheEntry(uid);

  if (!options.loadMore && !options.forceRefresh && existing?.postsLoaded && existing.posts) {
    return {
      posts: existing.posts,
      hasMore: Boolean(existing.hasMorePosts),
      fromCache: true
    };
  }

  if (options.loadMore && (!existing?.hasMorePosts || !existing.postsLastDoc)) {
    return {
      posts: existing?.posts || [],
      hasMore: false,
      fromCache: true
    };
  }

  try {
    let snap;
    const baseCollection = collection(db, 'posts');
    try {
      const q =
        options.loadMore && existing?.postsLastDoc
          ? query(
              baseCollection,
              where('authorId', '==', uid),
              orderBy('createdAt', 'desc'),
              startAfter(existing.postsLastDoc),
              limit(pageSize)
            )
          : query(
              baseCollection,
              where('authorId', '==', uid),
              orderBy('createdAt', 'desc'),
              limit(pageSize)
            );
      snap = await getDocs(q);
    } catch (indexErr: any) {
      if (
        indexErr?.code === 'failed-precondition' ||
        String(indexErr?.message || '').toLowerCase().includes('index')
      ) {
        // Fallback when composite index (authorId + createdAt) is still building
        snap = await getDocs(
          query(baseCollection, where('authorId', '==', uid), limit(Math.max(pageSize * 2, 24)))
        );
      } else {
        throw indexErr;
      }
    }

    const fetched = filterVisiblePosts(
      snap.docs.map((d) => ({ ...(d.data() as Post), id: d.id }))
    ).sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

    const prevPosts = options.loadMore && existing?.posts ? existing.posts : [];
    const seen = new Set(prevPosts.map((p) => p.id));
    const merged = [...prevPosts, ...fetched.filter((p) => !seen.has(p.id))];

    const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    const hasMore = snap.docs.length === pageSize;

    patchProfileCacheEntry(uid, {
      posts: merged,
      postsLastDoc: lastDoc,
      hasMorePosts: hasMore,
      postsLoaded: true
    });

    return { posts: merged, hasMore, fromCache: false };
  } catch (err) {
    if (isFirestoreQuotaError(err)) notifyQuotaExceeded(err);
    throw err;
  }
}

/**
 * Loads pinned posts for a profile only when Posts section is opened, reusing in-memory cache
 * or already-loaded posts when all pinned IDs are already present (0 extra reads when possible).
 */
export async function loadProfilePinnedPosts(
  uid: string,
  profile?: Pick<UserProfile, 'pinnedPostIds' | 'pinnedPostId'> | null,
  knownPosts?: Post[]
): Promise<Post[]> {
  const pinnedIds = getEffectivePinnedPostIds(profile);
  const pinnedIdsKey = pinnedIds.join(',');
  if (pinnedIds.length === 0) {
    patchProfileCacheEntry(uid, { pinnedPosts: [], pinnedIdsKey: '' });
    return [];
  }

  const cached = getProfileCacheEntry(uid);
  if (cached?.pinnedPosts && cached.pinnedIdsKey === pinnedIdsKey) {
    return cached.pinnedPosts;
  }

  // Zero-read optimization: if all pinned posts are already inside loaded user posts, use them directly!
  const sourcePosts = knownPosts || cached?.posts || [];
  if (sourcePosts.length > 0) {
    const byId = new Map(sourcePosts.map((p) => [p.id, p]));
    if (pinnedIds.every((id) => byId.has(id))) {
      const resolved = pinnedIds.map((id) => byId.get(id)!).filter(Boolean);
      patchProfileCacheEntry(uid, { pinnedPosts: resolved, pinnedIdsKey });
      return resolved;
    }
  }

  try {
    const fetched = await fetchPinnedPostsByIds(pinnedIds);
    patchProfileCacheEntry(uid, { pinnedPosts: fetched, pinnedIdsKey });
    return fetched;
  } catch (err) {
    if (isFirestoreQuotaError(err)) notifyQuotaExceeded(err);
    throw err;
  }
}

/**
 * Loads active 24h Sparks for a profile ONLY when Posts section is opened.
 */
export async function loadProfileSparks(uid: string): Promise<Spark[]> {
  const cached = getProfileCacheEntry(uid);
  if (cached?.sparksLoaded && cached.sparks) {
    return cached.sparks;
  }

  try {
    const snap = await getDocs(
      query(collection(db, 'sparks'), where('authorId', '==', uid), limit(12))
    );
    const nowMs = Date.now();
    const sparks = snap.docs
      .map((d) => ({ id: d.id, ...d.data() } as Spark))
      .filter((sp) => !sp.expiresAt || new Date(sp.expiresAt).getTime() > nowMs)
      .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

    patchProfileCacheEntry(uid, { sparks, sparksLoaded: true });
    return sparks;
  } catch (err) {
    if (isFirestoreQuotaError(err)) notifyQuotaExceeded(err);
    return [];
  }
}

/**
 * Loads followers IDs ONLY when Followers modal is opened (or cached in memory).
 */
export async function loadProfileFollowers(uid: string): Promise<string[]> {
  const cached = getProfileCacheEntry(uid);
  if (cached?.followersLoaded && cached.followers) {
    return cached.followers;
  }

  try {
    const snap = await getDocs(
      query(collection(db, 'follows'), where('targetUserId', '==', uid), limit(100))
    );
    const ids = Array.from(
      new Set(snap.docs.map((d) => String(d.data().followerId || '')).filter(Boolean))
    );
    patchProfileCacheEntry(uid, { followers: ids, followersLoaded: true });
    return ids;
  } catch (err) {
    if (isFirestoreQuotaError(err)) notifyQuotaExceeded(err);
    throw err;
  }
}

/**
 * Loads saved posts ONLY when the Saved section is opened, using batched documentId `in` queries (max 10 per query)
 * and caching in memory.
 */
export async function loadProfileSavedPosts(
  uid: string,
  savedIds: string[]
): Promise<Post[]> {
  const cleanIds = Array.from(
    new Set((savedIds || []).filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
  ).slice(0, 36);
  const savedIdsKey = cleanIds.join(',');

  if (cleanIds.length === 0) {
    patchProfileCacheEntry(uid, { savedPosts: [], savedIdsKey: '' });
    return [];
  }

  const cached = getProfileCacheEntry(uid);
  if (cached?.savedPosts && cached.savedIdsKey === savedIdsKey) {
    return cached.savedPosts;
  }

  try {
    const chunks: string[][] = [];
    for (let i = 0; i < cleanIds.length; i += 10) {
      chunks.push(cleanIds.slice(i, i + 10));
    }
    const results: Post[] = [];
    for (const chunk of chunks) {
      const snap = await getDocs(
        query(collection(db, 'posts'), where(documentId(), 'in', chunk))
      );
      snap.docs.forEach((d) => {
        results.push({ ...(d.data() as Post), id: d.id });
      });
    }
    const byId = new Map(filterVisiblePosts(results).map((p) => [p.id, p]));
    const ordered = cleanIds.map((id) => byId.get(id)).filter((p): p is Post => Boolean(p));

    patchProfileCacheEntry(uid, { savedPosts: ordered, savedIdsKey });
    return ordered;
  } catch (err) {
    if (isFirestoreQuotaError(err)) notifyQuotaExceeded(err);
    throw err;
  }
}

/**
 * Loads @tagged posts ONLY when the Tagged filter inside Posts is selected.
 */
export async function loadProfileTaggedPosts(
  uid: string,
  rawUsername?: string | null
): Promise<Post[]> {
  const targetHandle = (rawUsername || '').trim().toLowerCase();
  if (!targetHandle) {
    patchProfileCacheEntry(uid, { taggedPosts: [], taggedHandleKey: '' });
    return [];
  }
  const cleanHandle = targetHandle.startsWith('@') ? targetHandle : `@${targetHandle}`;
  const cached = getProfileCacheEntry(uid);
  if (cached?.taggedPosts && cached.taggedHandleKey === cleanHandle) {
    return cached.taggedPosts;
  }

  try {
    const recentSnap = await getDocs(
      query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(40))
    );
    const tagged = filterVisiblePosts(
      recentSnap.docs.map((d) => ({ ...(d.data() as Post), id: d.id }))
    ).filter(
      (p) =>
        p.authorId !== uid &&
        typeof p.content === 'string' &&
        p.content.toLowerCase().includes(cleanHandle)
    );
    patchProfileCacheEntry(uid, { taggedPosts: tagged, taggedHandleKey: cleanHandle });
    return tagged;
  } catch (err) {
    if (isFirestoreQuotaError(err)) notifyQuotaExceeded(err);
    throw err;
  }
}
