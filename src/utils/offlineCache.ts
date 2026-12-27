import type { Post, UserProfile } from '../types';

const FEED_CACHE_KEY = 'wavelink_offline_feed_snapshot_v1';
const PROFILE_CACHE_PREFIX = 'wavelink_offline_profile_snapshot_v1_';
const MAX_CACHED_POSTS = 20;

export interface CachedFeedSnapshot {
  savedAt: number;
  posts: Post[];
}

export interface CachedProfileSnapshot {
  savedAt: number;
  profile: Partial<UserProfile>;
}

export function clearFeedSnapshot(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(FEED_CACHE_KEY);
  } catch {
    // Ignore storage errors silently
  }
}

export function purgeLegacyFeedCaches(): number {
  if (typeof window === 'undefined') return 0;
  let removed = 0;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (
        key === FEED_CACHE_KEY ||
        key === 'wavelink_recent_created_posts_v1' ||
        key.startsWith('wavelink_offline_feed_') ||
        key.startsWith('wavelink_feed_cache') ||
        key.startsWith('wavelink_explore_cache')
      ) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((key) => {
      localStorage.removeItem(key);
      removed += 1;
    });
  } catch {
    // Ignore storage errors silently
  }
  return removed;
}

export function saveFeedSnapshot(_posts: Post[]): void {
  // Never persist feed lists in localStorage so wiped or deleted posts cannot reappear on reload.
  clearFeedSnapshot();
}

export function loadFeedSnapshot(): CachedFeedSnapshot | null {
  clearFeedSnapshot();
  return null;
}

export function saveProfileSnapshot(uid: string, profile: UserProfile): void {
  if (typeof window === 'undefined' || !uid || !profile) return;
  try {
    const payload: CachedProfileSnapshot = {
      savedAt: Date.now(),
      profile: {
        id: profile.id,
        email: profile.email,
        displayName: profile.displayName,
        username: profile.username,
        bio: profile.bio,
        customPhotoURL: profile.customPhotoURL,
        photoURL: profile.customPhotoURL || profile.photoURL,
        coverImageUrl: profile.coverImageUrl,
        isPro: profile.isPro,
        role: profile.role,
        status: profile.status,
        isBanned: profile.isBanned,
        followingIds: Array.isArray(profile.followingIds) ? profile.followingIds.slice(0, 50) : undefined,
        savedPostIds: Array.isArray(profile.savedPostIds) ? profile.savedPostIds.slice(0, 50) : undefined,
      },
    };
    localStorage.setItem(`${PROFILE_CACHE_PREFIX}${uid}`, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
}

export function loadProfileSnapshot(uid: string): CachedProfileSnapshot | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = localStorage.getItem(`${PROFILE_CACHE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedProfileSnapshot;
    if (!parsed || !parsed.profile) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearLocalAppCache(): number {
  if (typeof window === 'undefined') return 0;
  let removed = 0;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (
        key.startsWith('wavelink_offline_') ||
        key.startsWith('wavelink_cache_') ||
        key.startsWith('wavelink_challenges_') ||
        key.startsWith('wavelink_feed_cache')
      ) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((k) => {
      localStorage.removeItem(k);
      removed += 1;
    });
  } catch {
    // ignore
  }
  return removed;
}
