import {
  collection,
  doc,
  documentId,
  getDocs,
  query,
  updateDoc,
  where
} from 'firebase/firestore';
import { db, getCachedUserProfile, setCachedUserProfile } from '../firebase';
import { Post, UserProfile } from '../types';
import { normalizePostDocument } from './postService';

export const MAX_PINNED_POSTS = 3;

/**
 * Normalizes a user's pinned post IDs (max 3), maintaining backward compatibility
 * with the legacy single `pinnedPostId` string field.
 */
export function getEffectivePinnedPostIds(
  profile?: Pick<UserProfile, 'pinnedPostIds' | 'pinnedPostId'> | null
): string[] {
  if (!profile) return [];
  const rawList = Array.isArray(profile.pinnedPostIds)
    ? profile.pinnedPostIds
    : profile.pinnedPostId
    ? [profile.pinnedPostId]
    : [];

  const unique: string[] = [];
  for (const rawId of rawList) {
    if (typeof rawId !== 'string') continue;
    const trimmed = rawId.trim();
    if (!trimmed || unique.includes(trimmed)) continue;
    unique.push(trimmed);
    if (unique.length >= MAX_PINNED_POSTS) break;
  }
  return unique;
}

/**
 * Fetches up to 3 pinned posts in ONE Firestore query (`where(documentId(), 'in', ids)`),
 * returning them in the exact owner-chosen order and skipping hidden/deleted posts.
 */
export async function fetchPinnedPostsByIds(ids: string[]): Promise<Post[]> {
  const cleanIds = Array.from(
    new Set(
      (ids || [])
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .map((id) => id.trim())
    )
  ).slice(0, MAX_PINNED_POSTS);

  if (cleanIds.length === 0) return [];

  const q = query(collection(db, 'posts'), where(documentId(), 'in', cleanIds));
  const snap = await getDocs(q);
  const byId = new Map<string, Post>();
  snap.docs.forEach((d) => {
    const data = d.data() as Record<string, any>;
    if (data.isHidden === true || data.moderationStatus === 'removed') return;
    byId.set(d.id, normalizePostDocument(d.id, data));
  });

  const ordered: Post[] = [];
  for (const id of cleanIds) {
    const found = byId.get(id);
    if (found) ordered.push(found);
  }
  return ordered;
}

function updateCachedPinnedIds(uid: string, nextIds: string[]): void {
  const cached = getCachedUserProfile(uid);
  if (cached) {
    setCachedUserProfile(uid, {
      ...cached,
      pinnedPostIds: nextIds,
      pinnedPostId: nextIds[0] || ''
    });
  }
}

export interface PinUpdateResult {
  ok: boolean;
  pinnedPostIds: string[];
  reason?: 'max_reached' | 'already_pinned' | 'error';
  message?: string;
}

/**
 * Pins a post to the owner's profile (max 3). Adds to the end so order is predictable.
 */
export async function pinPostForOwner(
  uid: string,
  postId: string,
  currentIds: string[]
): Promise<PinUpdateResult> {
  const cleanCurrent = currentIds.filter(Boolean).slice(0, MAX_PINNED_POSTS);
  if (cleanCurrent.includes(postId)) {
    return { ok: true, pinnedPostIds: cleanCurrent, reason: 'already_pinned' };
  }
  if (cleanCurrent.length >= MAX_PINNED_POSTS) {
    return {
      ok: false,
      pinnedPostIds: cleanCurrent,
      reason: 'max_reached',
      message: `You can pin up to ${MAX_PINNED_POSTS} posts. Unpin one first.`
    };
  }
  const nextIds = [...cleanCurrent, postId].slice(0, MAX_PINNED_POSTS);
  await updateDoc(doc(db, 'users', uid), {
    pinnedPostIds: nextIds,
    pinnedPostId: nextIds[0] || '',
    updatedAt: new Date().toISOString()
  });
  updateCachedPinnedIds(uid, nextIds);
  return { ok: true, pinnedPostIds: nextIds };
}

/**
 * Unpins a post from the owner's profile.
 */
export async function unpinPostForOwner(
  uid: string,
  postId: string,
  currentIds: string[]
): Promise<PinUpdateResult> {
  const nextIds = currentIds.filter((id) => id && id !== postId).slice(0, MAX_PINNED_POSTS);
  await updateDoc(doc(db, 'users', uid), {
    pinnedPostIds: nextIds,
    pinnedPostId: nextIds[0] || '',
    updatedAt: new Date().toISOString()
  });
  updateCachedPinnedIds(uid, nextIds);
  return { ok: true, pinnedPostIds: nextIds };
}

/**
 * Saves a reordered list of pinned post IDs (max 3).
 */
export async function reorderPinnedPostsForOwner(
  uid: string,
  orderedIds: string[]
): Promise<string[]> {
  const clean = Array.from(
    new Set(orderedIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
  ).slice(0, MAX_PINNED_POSTS);
  await updateDoc(doc(db, 'users', uid), {
    pinnedPostIds: clean,
    pinnedPostId: clean[0] || '',
    updatedAt: new Date().toISOString()
  });
  updateCachedPinnedIds(uid, clean);
  return clean;
}

/**
 * Automatically removes a deleted post's ID from `pinnedPostIds` (and legacy `pinnedPostId`).
 * No-op if the deleted post was not pinned (0 extra writes).
 */
export async function removeDeletedPostFromPinned(
  uid: string,
  deletedPostId: string,
  profile?: Pick<UserProfile, 'pinnedPostIds' | 'pinnedPostId'> | null
): Promise<string[] | null> {
  if (!uid || !deletedPostId) return null;
  const current = getEffectivePinnedPostIds(profile);
  if (!current.includes(deletedPostId)) return null;
  const nextIds = current.filter((id) => id !== deletedPostId);
  try {
    await updateDoc(doc(db, 'users', uid), {
      pinnedPostIds: nextIds,
      pinnedPostId: nextIds[0] || '',
      updatedAt: new Date().toISOString()
    });
    updateCachedPinnedIds(uid, nextIds);
    return nextIds;
  } catch {
    return null;
  }
}

/**
 * Pins or unpins 1 comment on the owner's own post (owner-only rule enforced in firestore.rules).
 */
export async function togglePinnedCommentOnPost(
  postId: string,
  commentId: string,
  currentPinnedCommentId?: string | null
): Promise<string | null> {
  const nextPinned = currentPinnedCommentId === commentId ? null : commentId;
  await updateDoc(doc(db, 'posts', postId), {
    pinnedCommentId: nextPinned
  });
  return nextPinned;
}
