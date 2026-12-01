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

export function saveFeedSnapshot(posts: Post[]): void {
  if (typeof window === 'undefined' || !Array.isArray(posts) || posts.length === 0) return;
  try {
    const slimPosts = posts.slice(0, MAX_CACHED_POSTS).map((p) => ({
      id: p.id,
      authorId: p.authorId,
      authorName: p.authorName,
      authorEmail: p.authorEmail,
      authorUsername: p.authorUsername,
      authorPhoto: p.authorPhoto,
      authorPhotoURL: p.authorPhotoURL,
      kind: p.kind,
      type: p.type,
      content: p.content,
      caption: p.caption,
      mediaUrl: p.mediaUrl,
      imageUrl: p.imageUrl,
      thumbUrl: p.thumbUrl,
      videoUrl: p.videoUrl,
      thumbnailUrl: p.thumbnailUrl,
      mediaType: p.mediaType,
      videoWidth: p.videoWidth,
      videoHeight: p.videoHeight,
      likes: Array.isArray(p.likes) ? p.likes.slice(0, 10) : [],
      likesCount: p.likesCount || 0,
      commentsCount: p.commentsCount || 0,
      sharesCount: p.sharesCount || 0,
      hashtags: Array.isArray(p.hashtags) ? p.hashtags.slice(0, 8) : [],
      createdAt: p.createdAt,
    })) as Post[];

    const payload: CachedFeedSnapshot = {
      savedAt: Date.now(),
      posts: slimPosts,
    };
    localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota / storage errors silently
  }
}

export function loadFeedSnapshot(): CachedFeedSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(FEED_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedFeedSnapshot;
    if (!parsed || !Array.isArray(parsed.posts) || parsed.posts.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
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
        photoURL: profile.photoURL,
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
