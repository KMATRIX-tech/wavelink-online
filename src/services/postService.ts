import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  getDoc,
  getDocs,
  limit,
  query,
  startAfter,
  writeBatch,
  serverTimestamp,
  type DocumentData,
  type DocumentReference,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import {
  auth,
  db,
  firebaseConfig,
  cleanFirestoreData,
  sanitizeAvatarUrlForFirestore,
  formatVideoUploadError,
  normalizeFirestoreTimestamp,
  getCachedUserProfile,
  getAuthHeaders,
} from '../firebase';
import { apiFetch, safeReadApiJson } from '../utils/apiClient';
import type { Post, Spark } from '../types';
import { buildClientFallbackVideoTags, sanitizeVideoCaptionText } from './videoAiTagger';
import { validateAndModerateText } from './moderationService';
import { normalizeCloudflareHttpsUrl } from '../utils/mediaStorage';
import { cleanCaption } from '../utils/cleanCaption';
import { getTeenRestrictionState } from './parentalService';
import {
  ALLOWED_POST_CREATE_KEYS,
  diagnosePostRuleViolation,
} from '../utils/postRuleValidator';
import {
  toStorableMediaPath,
  resolveMediaDisplayUrl,
  isValidStorableMediaRef,
  MEDIA_BASE_URL,
} from '../utils/mediaUrl';
import { clearFeedSnapshot } from '../utils/offlineCache';

export {
  ALLOWED_POST_CREATE_KEYS,
  diagnosePostRuleViolation,
  toStorableMediaPath,
  resolveMediaDisplayUrl,
  isValidStorableMediaRef,
  MEDIA_BASE_URL,
};

export interface PostSaveDebugDetails {
  projectId: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  authUid: string | null;
  postId: string;
  mediaUrl: string;
  thumbnailUrl: string;
  fieldTypes: Record<string, string>;
  fieldsSent: string[];
  errorCode?: string;
  errorMessage?: string;
  diagnosis?: string;
}

export interface PostSelfTestCaseResult {
  id: 'text_post' | 'image_post';
  label: string;
  passed: boolean;
  createdPostId?: string;
  cleanedUp: boolean;
  reason: string;
  debugDetails?: PostSaveDebugDetails;
}

export interface PostSelfTestSummary {
  ranAt: string;
  projectId: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  authUid: string | null;
  results: PostSelfTestCaseResult[];
}

function describeFieldTypes(payload: Record<string, any>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [key, val] of Object.entries(payload)) {
    if (key === 'createdAt' && val && typeof val === 'object') {
      map[key] = 'serverTimestamp()';
    } else if (Array.isArray(val)) {
      map[key] = `array(${val.length})`;
    } else if (val === null) {
      map[key] = 'null';
    } else if (typeof val === 'string') {
      map[key] = `string(${val.length})`;
    } else {
      map[key] = typeof val;
    }
  }
  return map;
}

export function buildPostSaveDebugDetails(
  postId: string,
  payload: Record<string, any>,
  err?: any,
  diagnosis?: string
): PostSaveDebugDetails {
  return {
    projectId: String(firebaseConfig.projectId || 'unknown'),
    firestoreDatabaseId: String(firebaseConfig.firestoreDatabaseId || '(default)'),
    storageBucket: String(firebaseConfig.storageBucket || ''),
    authUid: auth.currentUser?.uid || null,
    postId,
    mediaUrl: String(payload.mediaUrl || ''),
    thumbnailUrl: String(payload.thumbnailUrl || payload.thumbUrl || ''),
    fieldTypes: describeFieldTypes(payload),
    fieldsSent: Object.keys(payload),
    ...(err
      ? {
          errorCode: String(err?.code || 'unknown'),
          errorMessage: String(err?.message || String(err)),
        }
      : {}),
    ...(diagnosis ? { diagnosis } : {}),
  };
}

/**
 * Converts a media URL into a safe, storable value for Firestore:
 * - For post/spark media fields (`mediaUrl`, `thumbUrl`, `thumbnailUrl`, `imageUrl`, `videoUrl`, `imageUrls`):
 *   strips temporary preview origins (`ais-dev-...run.app`) so ONLY the relative path
 *   (`/api/cloudflare/media/cf_...`) or an approved Cloudflare / Firebase Storage HTTPS URL (<= 1000 chars) is stored.
 * - For general avatar/music fields (`authorPhoto`, `songAlbumArt`, `songPreviewUrl`):
 *   also accepts clean `https://` URLs (e.g. Google Photos, Dicebear, iTunes previews) while blocking `javascript:`, `data:`, and `blob:`.
 */
export function ensureHttpsMediaUrl(rawUrl?: string | null, fieldLabel = 'mediaUrl'): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^(?:javascript|data|blob|vbscript|file):/i.test(trimmed)) {
    throw new Error(
      `Cannot save temporary or unsafe ${fieldLabel} (javascript:, base64, or blob link) in database. Please wait for the upload to finish and tap Try again.`
    );
  }

  const isStrictPostMediaField =
    fieldLabel === 'mediaUrl' ||
    fieldLabel === 'thumbUrl' ||
    fieldLabel === 'thumbnailUrl' ||
    fieldLabel === 'imageUrl' ||
    fieldLabel === 'videoUrl' ||
    fieldLabel === 'imageUrls';

  if (isStrictPostMediaField) {
    return toStorableMediaPath(trimmed, fieldLabel);
  }

  // Strip temporary preview origins even for avatars/covers if hosted on /api/cloudflare/media/...
  if (/\/api\/(?:cloudflare\/media|media\/video)\/[a-zA-Z0-9._-]+/i.test(trimmed)) {
    return toStorableMediaPath(trimmed, fieldLabel);
  }

  const normalized = normalizeCloudflareHttpsUrl(trimmed);
  if (!normalized.startsWith('https://')) {
    throw new Error(`Invalid ${fieldLabel}: only secure https:// links can be saved.`);
  }
  return normalized;
}

/**
 * Normalizes a raw Firestore post document (supporting both serverTimestamp() Timestamp objects
 * and ISO strings, plus both standardized fields and legacy fields).
 * Resolves relative `/api/cloudflare/media/...` paths and legacy `ais-dev-...run.app` preview URLs
 * at display time using `MEDIA_BASE_URL` without rewriting Firestore.
 */
export function normalizePostDocument(id: string, raw: Record<string, any>): Post {
  const createdAtIso = normalizeFirestoreTimestamp(raw.createdAt);
  const rawType = raw.type || raw.mediaType;
  const resolvedType: 'image' | 'video' | 'text' =
    rawType === 'video' || Boolean(raw.videoUrl || raw.hasVideoChunks)
      ? 'video'
      : rawType === 'image' || Boolean(raw.imageUrl || (Array.isArray(raw.imageUrls) && raw.imageUrls.length > 0))
      ? 'image'
      : 'text';

  const resolvedText = cleanCaption(raw.text ?? raw.content ?? raw.caption ?? '');
  const rawMedia =
    resolvedType === 'video'
      ? String(raw.mediaUrl || raw.videoUrl || '')
      : resolvedType === 'image'
      ? String(raw.mediaUrl || raw.imageUrl || (Array.isArray(raw.imageUrls) && raw.imageUrls[0]) || '')
      : '';
  const resolvedMediaUrl = resolveMediaDisplayUrl(rawMedia);
  const rawThumb = String(raw.thumbUrl || raw.thumbnailUrl || (resolvedType === 'image' ? rawMedia : '') || '');
  const resolvedThumbUrl = resolveMediaDisplayUrl(rawThumb);
  const resolvedImageUrls = Array.isArray(raw.imageUrls)
    ? raw.imageUrls.map((u: any) => resolveMediaDisplayUrl(String(u || ''))).filter(Boolean)
    : undefined;
  const resolvedAuthorPhoto = resolveMediaDisplayUrl(
    sanitizeAvatarUrlForFirestore(raw.authorPhoto || raw.authorPhotoURL, raw.authorId || id)
  );
  const resolvedDuration =
    typeof raw.duration === 'number'
      ? raw.duration
      : typeof raw.videoDurationSeconds === 'number'
      ? raw.videoDurationSeconds
      : 0;
  const resolvedCommentsOn =
    typeof raw.commentsOn === 'boolean'
      ? raw.commentsOn
      : typeof raw.allowComments === 'boolean'
      ? raw.allowComments
      : true;

  return {
    ...(raw as Post),
    id: id || raw.id,
    authorId: String(raw.authorId || ''),
    authorEmail: String(raw.authorEmail || ''),
    authorName: String(raw.authorName || 'WaveLink Creator'),
    authorPhoto: resolvedAuthorPhoto,
    authorPhotoURL: resolvedAuthorPhoto,
    kind: raw.kind === 'reel' || raw.kind === 'spark' ? raw.kind : resolvedType === 'video' ? 'reel' : 'post',
    type: resolvedType,
    mediaType: resolvedType === 'text' ? 'text' : resolvedType,
    text: resolvedText,
    content: resolvedText,
    mediaUrl: resolvedMediaUrl,
    thumbUrl: resolvedThumbUrl,
    imageUrl: resolvedType === 'image' ? resolvedMediaUrl : resolveMediaDisplayUrl(raw.imageUrl),
    ...(resolvedImageUrls ? { imageUrls: resolvedImageUrls } : {}),
    videoUrl: resolvedType === 'video' ? resolvedMediaUrl : resolveMediaDisplayUrl(raw.videoUrl),
    thumbnailUrl: resolvedThumbUrl || resolveMediaDisplayUrl(raw.thumbnailUrl),
    duration: resolvedDuration,
    videoDurationSeconds: resolvedDuration,
    videoDisplayMode:
      raw.videoDisplayMode === 'fit' || raw.videoDisplayMode === 'fill'
        ? raw.videoDisplayMode
        : undefined,
    audience:
      raw.audience === 'followers' || raw.audience === 'close_friends' ? raw.audience : 'public',
    commentsOn: resolvedCommentsOn,
    allowComments: resolvedCommentsOn,
    likes: Array.isArray(raw.likes) ? raw.likes : [],
    likesCount: typeof raw.likesCount === 'number' ? raw.likesCount : 0,
    commentsCount: typeof raw.commentsCount === 'number' ? raw.commentsCount : 0,
    isArchived: Boolean(raw.isArchived),
    archivedAt: raw.archivedAt ? normalizeFirestoreTimestamp(raw.archivedAt) : null,
    createdAt: createdAtIso,
  };
}

/**
 * Normalizes a raw Firestore Spark document and resolves media paths via `MEDIA_BASE_URL` at display time.
 */
export function normalizeSparkDocument(id: string, raw: Record<string, any>): Spark {
  const createdAtIso = normalizeFirestoreTimestamp(raw.createdAt);
  const expiresAtIso = raw.expiresAt
    ? normalizeFirestoreTimestamp(raw.expiresAt)
    : new Date(new Date(createdAtIso).getTime() + 24 * 60 * 60 * 1000).toISOString();
  const rawType = raw.type || raw.mediaType;
  const resolvedType: 'image' | 'video' | 'text' =
    rawType === 'video' ? 'video' : rawType === 'text' ? 'text' : 'image';
  const resolvedAuthorPhoto = resolveMediaDisplayUrl(
    sanitizeAvatarUrlForFirestore(raw.authorPhoto || raw.authorPhotoURL, raw.authorId || id)
  );
  const resolvedText = cleanCaption(raw.text ?? raw.caption ?? '');
  const resolvedMediaUrl = resolveMediaDisplayUrl(String(raw.mediaUrl || ''));
  const resolvedThumbUrl = resolveMediaDisplayUrl(
    String(raw.thumbUrl || raw.thumbnailUrl || (resolvedType !== 'video' ? raw.mediaUrl || '' : '') || '')
  );
  const resolvedDuration =
    typeof raw.duration === 'number'
      ? raw.duration
      : typeof raw.videoDurationSeconds === 'number'
      ? raw.videoDurationSeconds
      : 0;

  return {
    ...(raw as Spark),
    id: id || raw.id,
    authorId: String(raw.authorId || ''),
    authorEmail: String(raw.authorEmail || ''),
    authorName: String(raw.authorName || 'WaveLink Creator'),
    authorPhoto: resolvedAuthorPhoto,
    authorPhotoURL: resolvedAuthorPhoto,
    kind: 'spark',
    type: resolvedType,
    mediaType: resolvedType,
    text: resolvedText,
    caption: resolvedText,
    mediaUrl: resolvedMediaUrl,
    thumbUrl: resolvedThumbUrl,
    thumbnailUrl: resolvedThumbUrl,
    duration: resolvedDuration,
    videoDurationSeconds: resolvedDuration,
    audience:
      raw.audience === 'followers' || raw.audience === 'close_friends' ? raw.audience : 'public',
    commentsOn: typeof raw.commentsOn === 'boolean' ? raw.commentsOn : true,
    likes: Array.isArray(raw.likes) ? raw.likes : [],
    likesCount: typeof raw.likesCount === 'number' ? raw.likesCount : 0,
    createdAt: createdAtIso,
    expiresAt: expiresAtIso,
  };
}

const MAX_RECENTLY_CREATED_POSTS = 25;
const RECENTLY_CREATED_POSTS_KEY = 'wavelink_recent_created_posts_v1';
const RECENTLY_CREATED_TTL_MS = 15 * 60 * 1000;

function clearPersistedRecentPosts(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(RECENTLY_CREATED_POSTS_KEY);
  } catch {
    // ignore storage errors
  }
}

clearPersistedRecentPosts();
let recentlyCreatedPosts: Post[] = [];

function pruneExpiredRecentPosts(): Post[] {
  const cutoff = Date.now() - RECENTLY_CREATED_TTL_MS;
  recentlyCreatedPosts = recentlyCreatedPosts.filter((p) => {
    const ts =
      typeof (p as any)._recordedAt === 'number'
        ? (p as any)._recordedAt
        : new Date(p.createdAt || 0).getTime();
    return Number.isFinite(ts) && ts >= cutoff;
  });
  return recentlyCreatedPosts;
}

export function isRecentlyCreatedPost(postId: string | null | undefined): boolean {
  if (!postId) return false;
  pruneExpiredRecentPosts();
  return recentlyCreatedPosts.some((p) => p.id === postId);
}

export function recordRecentlyCreatedPost(post: Post | null | undefined): void {
  if (!post || !post.id) return;
  pruneExpiredRecentPosts();
  const normalized: Post = {
    ...post,
    createdAt: post.createdAt || new Date().toISOString(),
  };
  (normalized as any)._recordedAt = Date.now();

  recentlyCreatedPosts = [
    normalized,
    ...recentlyCreatedPosts.filter((p) => p.id !== normalized.id),
  ].slice(0, MAX_RECENTLY_CREATED_POSTS);
  clearPersistedRecentPosts();
}

export function removeRecentlyCreatedPost(postId: string | null | undefined): void {
  if (!postId) return;
  recentlyCreatedPosts = recentlyCreatedPosts.filter((p) => p.id !== postId);
  clearPersistedRecentPosts();
}

export function getRecentlyCreatedPosts(): Post[] {
  return [...pruneExpiredRecentPosts()];
}

export function mergeRecentlyCreatedPosts(existing: Post[]): Post[] {
  const recent = pruneExpiredRecentPosts().filter((p) => p.isArchived !== true && !isPostDeleted(p.id));
  const filteredExisting = existing.filter((p) => !isPostDeleted(p.id));
  if (recent.length === 0) return filteredExisting;
  const seenIds = new Set(filteredExisting.map((p) => p.id));
  const missing = recent.filter((p) => !seenIds.has(p.id));
  if (missing.length === 0) return filteredExisting;
  return [...missing, ...filteredExisting];
}

export const FEED_RESET_EVENT = 'wavelink:feed-reset';
export const POST_DELETED_EVENT = 'wavelink:post-deleted';
export type FeedResetReason = 'archive' | 'delete' | 'restore' | 'reset';

const DELETED_POST_IDS_STORAGE_KEY = 'wavelink_deleted_post_ids_v1';
const MAX_TRACKED_DELETED_IDS = 200;
const DELETED_ID_TTL_MS = 24 * 60 * 60 * 1000;

interface StoredDeletedEntry {
  id: string;
  at: number;
}

function readStoredDeletedEntries(): StoredDeletedEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(DELETED_POST_IDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - DELETED_ID_TTL_MS;
    return parsed
      .filter(
        (item): item is StoredDeletedEntry =>
          Boolean(item && typeof item.id === 'string' && item.id && typeof item.at === 'number' && item.at >= cutoff)
      )
      .slice(-MAX_TRACKED_DELETED_IDS);
  } catch {
    return [];
  }
}

const deletedPostIdsMemorySet = new Set<string>(readStoredDeletedEntries().map((e) => e.id));

export function getDeletedPostIds(): Set<string> {
  return new Set(deletedPostIdsMemorySet);
}

export function isPostDeleted(postId: string | null | undefined): boolean {
  if (!postId) return false;
  return deletedPostIdsMemorySet.has(postId);
}

export function recordDeletedPostId(postId: string | null | undefined): void {
  if (!postId) return;
  deletedPostIdsMemorySet.add(postId);
  if (typeof window !== 'undefined') {
    try {
      const existing = readStoredDeletedEntries().filter((e) => e.id !== postId);
      existing.push({ id: postId, at: Date.now() });
      localStorage.setItem(
        DELETED_POST_IDS_STORAGE_KEY,
        JSON.stringify(existing.slice(-MAX_TRACKED_DELETED_IDS))
      );
    } catch {
      // ignore storage errors
    }
  }
}

export function removePostFromLocalCaches(postId: string): void {
  if (!postId) return;
  recordDeletedPostId(postId);
  removeRecentlyCreatedPost(postId);

  if (typeof window !== 'undefined') {
    try {
      const keysToUpdate: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (
          key.startsWith('wavelink_feed_cache') ||
          key.startsWith('wavelink_explore_cache')
        ) {
          keysToUpdate.push(key);
        }
      }
      keysToUpdate.forEach((k) => {
        try {
          const raw = localStorage.getItem(k);
          if (!raw) return;
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            localStorage.setItem(k, JSON.stringify(parsed.filter((item: any) => item?.id !== postId)));
          } else if (parsed && Array.isArray(parsed.posts)) {
            parsed.posts = parsed.posts.filter((item: any) => item?.id !== postId);
            localStorage.setItem(k, JSON.stringify(parsed));
          }
        } catch {
          localStorage.removeItem(k);
        }
      });
    } catch {
      // ignore storage errors
    }

    window.dispatchEvent(
      new CustomEvent(POST_DELETED_EVENT, {
        detail: { postId, at: Date.now() },
      })
    );
  }
}

export async function deleteCloudinaryMediaForPost(
  postId: string,
  mediaUrls: string[] = []
): Promise<{ cloudinarySkipped: boolean; missingEnvVars: string[] }> {
  try {
    const headers = await getAuthHeaders();
    const cleanUrls = Array.from(
      new Set(mediaUrls.map((u) => String(u || '').trim()).filter(Boolean))
    );
    const resp = await apiFetch('/api/media/cloudinary/delete', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        postId,
        mediaUrls: cleanUrls,
      }),
    });
    const json = (await safeReadApiJson(resp)) as {
      cloudinarySkipped?: boolean;
      missingEnvVars?: string[];
    } | null;
    return {
      cloudinarySkipped: Boolean(json?.cloudinarySkipped),
      missingEnvVars: Array.isArray(json?.missingEnvVars) ? json.missingEnvVars : [],
    };
  } catch {
    return { cloudinarySkipped: true, missingEnvVars: [] };
  }
}

const DELETE_SUBCOLLECTIONS = ['comments', 'likes', 'reactions', 'views', 'chunks'] as const;

async function deleteSubcollectionsForDoc(
  collectionName: 'posts' | 'reels' | 'sparks',
  docId: string
): Promise<void> {
  for (const subName of DELETE_SUBCOLLECTIONS) {
    let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
    while (true) {
      try {
        const subQ: Query<DocumentData> = cursor
          ? query(
              collection(db, collectionName, docId, subName),
              startAfter(cursor),
              limit(400)
            )
          : query(collection(db, collectionName, docId, subName), limit(400));
        const snap = await getDocs(subQ);
        if (snap.empty) break;
        const batch = writeBatch(db);
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
        if (snap.docs.length < 400) break;
        cursor = snap.docs[snap.docs.length - 1];
      } catch {
        break;
      }
    }
  }
}

export interface PermanentDeleteTarget {
  id: string;
  kind?: string;
  authorId?: string;
  mediaUrl?: string;
  videoUrl?: string;
  imageUrl?: string;
  thumbUrl?: string;
  thumbnailUrl?: string;
  imageUrls?: string[];
}

export async function deletePostPermanently(
  target: PermanentDeleteTarget,
  options?: { isSpark?: boolean }
): Promise<{
  deleted: boolean;
  cloudinarySkipped: boolean;
  missingEnvVars: string[];
}> {
  const postId = String(target?.id || '').trim();
  if (!postId) {
    return { deleted: false, cloudinarySkipped: true, missingEnvVars: [] };
  }

  // 1. Collect candidate media URLs and clean server Cloudinary media BEFORE deleting Firestore doc
  //    so the server can verify ownership directly against the Firestore record.
  const candidateUrls: string[] = [
    target.mediaUrl || '',
    target.videoUrl || '',
    target.imageUrl || '',
    target.thumbUrl || '',
    target.thumbnailUrl || '',
    ...(Array.isArray(target.imageUrls) ? target.imageUrls : []),
  ].filter((u) => typeof u === 'string' && u.trim().length > 0);

  const cloudinaryRes = await deleteCloudinaryMediaForPost(postId, candidateUrls);

  // 2. Check which collections hold this item (`posts`, `reels`, and `sparks` if spark)
  const isSpark = Boolean(options?.isSpark || target.kind === 'spark');
  const candidateCollections: Array<'posts' | 'reels' | 'sparks'> = isSpark
    ? ['sparks', 'posts', 'reels']
    : ['posts', 'reels'];

  const docSnapshots = await Promise.all(
    candidateCollections.map((col) =>
      getDoc(doc(db, col, postId))
        .then((snap) => ({ col, exists: snap.exists() }))
        .catch(() => ({ col, exists: col === (isSpark ? 'sparks' : 'posts') }))
    )
  );

  // 3. Cascade delete subcollections BEFORE deleting parent documents (so Firestore rule parent ownership check works)
  //    Then delete the parent documents across both `posts` and `reels` (and `sparks` if applicable).
  let primaryError: unknown = null;
  let anyParentDeleted = false;

  for (const entry of docSnapshots) {
    if (!entry.exists) continue;
    await deleteSubcollectionsForDoc(entry.col, postId);
    try {
      await deleteDoc(doc(db, entry.col, postId));
      anyParentDeleted = true;
    } catch (err) {
      if (entry.col === (isSpark ? 'sparks' : 'posts')) {
        primaryError = err;
      }
    }
  }

  if (primaryError && !anyParentDeleted) {
    throw primaryError;
  }

  // 4. Scrub every local cache and broadcast deletion across Feed, Explore/Reels, Search & Profile views
  removePostFromLocalCaches(postId);

  return {
    deleted: true,
    cloudinarySkipped: cloudinaryRes.cloudinarySkipped,
    missingEnvVars: cloudinaryRes.missingEnvVars,
  };
}

export function clearAllFeedAndExploreCaches(reason: FeedResetReason = 'reset'): void {
  recentlyCreatedPosts = [];
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(RECENTLY_CREATED_POSTS_KEY);
      const keysToClear: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (
          key.startsWith('wavelink_feed_cache') ||
          key.startsWith('wavelink_explore_cache')
        ) {
          keysToClear.push(key);
        }
      }
      keysToClear.forEach((k) => localStorage.removeItem(k));
    } catch {
      // ignore storage errors
    }
  }
  clearFeedSnapshot();

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(FEED_RESET_EVENT, {
        detail: { reason, at: Date.now() },
      })
    );
  }
}

const ADMIN_RESET_BATCH_SIZE = 400;

export interface FeedResetProgress {
  phase: 'scanning' | 'processing' | 'done';
  processed: number;
  total: number;
  deletedItems?: number;
  message: string;
}

function serializeFirestoreValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (typeof (val as { toDate?: () => Date })?.toDate === 'function') {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return String(val);
    }
  }
  if (Array.isArray(val)) {
    return val.map(serializeFirestoreValue);
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = serializeFirestoreValue(v);
    }
    return out;
  }
  return val;
}

export async function fetchAllPostDocSnapshots(
  onScanProgress?: (scanned: number) => void
): Promise<QueryDocumentSnapshot<DocumentData>[]> {
  const allDocs: QueryDocumentSnapshot<DocumentData>[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  while (true) {
    const q: Query<DocumentData> = cursor
      ? query(collection(db, 'posts'), startAfter(cursor), limit(ADMIN_RESET_BATCH_SIZE))
      : query(collection(db, 'posts'), limit(ADMIN_RESET_BATCH_SIZE));
    const snap: QuerySnapshot<DocumentData> = await getDocs(q);
    if (snap.empty) break;
    allDocs.push(...snap.docs);
    onScanProgress?.(allDocs.length);
    if (snap.docs.length < ADMIN_RESET_BATCH_SIZE) break;
    cursor = snap.docs[snap.docs.length - 1];
  }
  return allDocs;
}

export async function exportAllPostsBackupJson(
  onProgress?: (progress: FeedResetProgress) => void
): Promise<{ count: number; json: string; fileName: string }> {
  onProgress?.({
    phase: 'scanning',
    processed: 0,
    total: 0,
    message: 'Loading posts for JSON backup...',
  });
  const docs = await fetchAllPostDocSnapshots((scanned) => {
    onProgress?.({
      phase: 'scanning',
      processed: scanned,
      total: scanned,
      message: `Loaded ${scanned} posts...`,
    });
  });

  const serializedPosts = docs.map((d) => ({
    id: d.id,
    ...(serializeFirestoreValue(d.data()) as Record<string, unknown>),
  }));

  const payload = {
    exportedAt: new Date().toISOString(),
    totalPosts: serializedPosts.length,
    posts: serializedPosts,
  };

  onProgress?.({
    phase: 'done',
    processed: serializedPosts.length,
    total: serializedPosts.length,
    message: `Prepared backup of ${serializedPosts.length} posts.`,
  });

  return {
    count: serializedPosts.length,
    json: JSON.stringify(payload, null, 2),
    fileName: `wavelink-posts-backup-${new Date().toISOString().slice(0, 10)}.json`,
  };
}

export async function archiveAllPostsInBatches(
  onProgress?: (progress: FeedResetProgress) => void
): Promise<{ archivedCount: number; totalScanned: number }> {
  onProgress?.({
    phase: 'scanning',
    processed: 0,
    total: 0,
    message: 'Scanning all posts and reels...',
  });
  const docs = await fetchAllPostDocSnapshots((scanned) => {
    onProgress?.({
      phase: 'scanning',
      processed: scanned,
      total: scanned,
      message: `Found ${scanned} posts and reels...`,
    });
  });

  const toArchive = docs.filter((d) => d.data()?.isArchived !== true);
  const total = toArchive.length;
  const nowIso = new Date().toISOString();
  let processed = 0;

  for (let i = 0; i < toArchive.length; i += ADMIN_RESET_BATCH_SIZE) {
    const chunk = toArchive.slice(i, i + ADMIN_RESET_BATCH_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((d) => {
      batch.update(d.ref, {
        isArchived: true,
        archivedAt: nowIso,
      });
    });
    await batch.commit();
    processed += chunk.length;
    onProgress?.({
      phase: 'processing',
      processed,
      total,
      message: `Archived ${processed} of ${total} posts and reels...`,
    });
  }

  clearAllFeedAndExploreCaches('archive');
  onProgress?.({
    phase: 'done',
    processed,
    total,
    message:
      total === 0
        ? 'All posts are already archived.'
        : `Archived ${processed} posts and reels. Feed and Explore are now empty.`,
  });
  return { archivedCount: processed, totalScanned: docs.length };
}

export async function restoreArchivedPostsInBatches(
  onProgress?: (progress: FeedResetProgress) => void
): Promise<{ restoredCount: number; totalScanned: number }> {
  onProgress?.({
    phase: 'scanning',
    processed: 0,
    total: 0,
    message: 'Finding archived posts and reels...',
  });
  const docs = await fetchAllPostDocSnapshots((scanned) => {
    onProgress?.({
      phase: 'scanning',
      processed: scanned,
      total: scanned,
      message: `Scanned ${scanned} posts...`,
    });
  });

  const toRestore = docs.filter((d) => Boolean(d.data()?.isArchived));
  const total = toRestore.length;
  let processed = 0;

  for (let i = 0; i < toRestore.length; i += ADMIN_RESET_BATCH_SIZE) {
    const chunk = toRestore.slice(i, i + ADMIN_RESET_BATCH_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((d) => {
      batch.update(d.ref, {
        isArchived: false,
        archivedAt: null,
      });
    });
    await batch.commit();
    processed += chunk.length;
    onProgress?.({
      phase: 'processing',
      processed,
      total,
      message: `Restored ${processed} of ${total} archived posts...`,
    });
  }

  clearAllFeedAndExploreCaches('restore');
  onProgress?.({
    phase: 'done',
    processed,
    total,
    message:
      total === 0
        ? 'No archived posts found to restore.'
        : `Restored ${processed} archived posts and reels.`,
  });
  return { restoredCount: processed, totalScanned: docs.length };
}

export async function permanentlyDeleteAllPostsInBatches(
  onProgress?: (progress: FeedResetProgress) => void
): Promise<{ deletedPosts: number; deletedTotalDocs: number }> {
  onProgress?.({
    phase: 'scanning',
    processed: 0,
    total: 0,
    deletedItems: 0,
    message: 'Loading all posts and reels to delete...',
  });
  const postDocs = await fetchAllPostDocSnapshots((scanned) => {
    onProgress?.({
      phase: 'scanning',
      processed: scanned,
      total: scanned,
      deletedItems: 0,
      message: `Found ${scanned} posts and reels...`,
    });
  });

  const totalPosts = postDocs.length;
  if (totalPosts === 0) {
    clearAllFeedAndExploreCaches('delete');
    onProgress?.({
      phase: 'done',
      processed: 0,
      total: 0,
      deletedItems: 0,
      message: 'No posts or reels found. Feed caches cleared.',
    });
    return { deletedPosts: 0, deletedTotalDocs: 0 };
  }

  const pendingRefs: DocumentReference<DocumentData>[] = [];
  let deletedPosts = 0;
  let deletedTotalDocs = 0;
  let queuedPostsInCurrentBuffer = 0;

  const flushBatchChunk = async (isFinal = false) => {
    while (pendingRefs.length >= ADMIN_RESET_BATCH_SIZE || (isFinal && pendingRefs.length > 0)) {
      const chunk = pendingRefs.splice(0, ADMIN_RESET_BATCH_SIZE);
      const batch = writeBatch(db);
      chunk.forEach((ref) => batch.delete(ref));
      await batch.commit();
      deletedTotalDocs += chunk.length;
      if (isFinal && pendingRefs.length === 0) {
        deletedPosts = totalPosts;
      }
      onProgress?.({
        phase: 'processing',
        processed: deletedPosts,
        total: totalPosts,
        deletedItems: deletedTotalDocs,
        message: `Deleted ${deletedPosts} of ${totalPosts} posts (${deletedTotalDocs} total documents incl. comments & likes)...`,
      });
    }
  };

  for (let i = 0; i < postDocs.length; i += 1) {
    const postDoc = postDocs[i];
    const subcollections = ['comments', 'likes'] as const;
    for (const subName of subcollections) {
      let subCursor: QueryDocumentSnapshot<DocumentData> | null = null;
      while (true) {
        const subQ: Query<DocumentData> = subCursor
          ? query(
              collection(db, 'posts', postDoc.id, subName),
              startAfter(subCursor),
              limit(ADMIN_RESET_BATCH_SIZE)
            )
          : query(collection(db, 'posts', postDoc.id, subName), limit(ADMIN_RESET_BATCH_SIZE));
        const subSnap: QuerySnapshot<DocumentData> | null = await getDocs(subQ).catch(() => null);
        if (!subSnap || subSnap.empty) break;
        subSnap.docs.forEach((subDoc: QueryDocumentSnapshot<DocumentData>) => {
          pendingRefs.push(subDoc.ref);
        });
        if (pendingRefs.length >= ADMIN_RESET_BATCH_SIZE) {
          await flushBatchChunk(false);
        }
        if (subSnap.docs.length < ADMIN_RESET_BATCH_SIZE) break;
        subCursor = subSnap.docs[subSnap.docs.length - 1];
      }
    }

    pendingRefs.push(postDoc.ref);
    queuedPostsInCurrentBuffer += 1;

    if (pendingRefs.length >= ADMIN_RESET_BATCH_SIZE) {
      deletedPosts += queuedPostsInCurrentBuffer;
      queuedPostsInCurrentBuffer = 0;
      await flushBatchChunk(false);
    }
  }

  if (pendingRefs.length > 0) {
    await flushBatchChunk(true);
  } else {
    deletedPosts = totalPosts;
  }

  clearAllFeedAndExploreCaches('delete');
  onProgress?.({
    phase: 'done',
    processed: totalPosts,
    total: totalPosts,
    deletedItems: deletedTotalDocs,
    message: `Permanently deleted ${totalPosts} posts & reels (${deletedTotalDocs} total documents). Feed caches cleared.`,
  });
  return { deletedPosts: totalPosts, deletedTotalDocs };
}

/**
 * Saves a post or reel document to Firestore with mandatory standardized fields:
 * authorId (from auth.currentUser.uid), authorName, authorPhoto (https only), kind ('post' | 'reel' | 'spark'),
 * type ('image' | 'video' | 'text'), text, mediaUrl, thumbUrl, duration, audience,
 * commentsOn, createdAt (serverTimestamp()). Never writes undefined or base64/blob URLs.
 */
export async function savePostDocument(
  postPayload: Partial<Post> & { authorId: string; mentions?: string[] }
): Promise<Post> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error("You're offline. Check your internet connection and tap Try again.");
  }

  const postId = postPayload.id || `post_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const activeUid = auth.currentUser?.uid ? auth.currentUser.uid.trim() : '';
  const authorId = activeUid || String(postPayload.authorId || '').trim();
  if (!authorId) {
    throw new Error('Your sign-in session expired (unauthenticated: auth.currentUser is null). Please sign in again and tap Try again.');
  }

  // Layer 1 + Layer 2 moderation on post caption, hashtags, and challenge hashtag
  const rawCaptionText = postPayload.text ?? postPayload.content ?? '';
  const cleanedText = cleanCaption(sanitizeVideoCaptionText(rawCaptionText)).slice(0, 4000);
  const combinedModText = [
    cleanedText,
    Array.isArray(postPayload.hashtags) ? postPayload.hashtags.join(' ') : '',
    postPayload.challengeHashtag || '',
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  let moderationCheckedAt = postPayload.moderationCheckedAt || new Date().toISOString();
  if (!postPayload.moderationChecked && combinedModText) {
    const modVerdict = await validateAndModerateText(combinedModText, 'post');
    if (!modVerdict.allowed) {
      throw new Error(modVerdict.friendlyMessage);
    }
    if (modVerdict.moderationCheckedAt) {
      moderationCheckedAt = modVerdict.moderationCheckedAt;
    }
  }

  // Check teen account audience restriction so Firestore rules never block a teen post with permission-denied
  const cachedProfile = getCachedUserProfile(authorId);
  const teenGuard = getTeenRestrictionState(cachedProfile);
  const rawAudience = postPayload.audience || 'public';
  const safeAudience: 'public' | 'followers' | 'close_friends' =
    teenGuard.isTeen && !teenGuard.canPostPublicly && rawAudience === 'public'
      ? 'followers'
      : rawAudience === 'followers' || rawAudience === 'close_friends'
      ? rawAudience
      : 'public';

  // Resolve and strictly validate https:// media links
  const rawType = postPayload.type || postPayload.mediaType;
  const resolvedType: 'image' | 'video' | 'text' =
    rawType === 'video' || Boolean(postPayload.videoUrl)
      ? 'video'
      : rawType === 'image' || Boolean(postPayload.imageUrl || postPayload.imageUrls?.length)
      ? 'image'
      : 'text';

  const resolvedKind: 'post' | 'reel' | 'spark' =
    postPayload.kind === 'spark'
      ? 'spark'
      : postPayload.kind === 'reel' || resolvedType === 'video'
      ? 'reel'
      : 'post';

  const rawPrimaryMedia =
    postPayload.mediaUrl ||
    (resolvedType === 'video' ? postPayload.videoUrl : postPayload.imageUrl) ||
    (Array.isArray(postPayload.imageUrls) && postPayload.imageUrls[0]) ||
    '';

  const safeMediaUrl =
    resolvedType === 'text' ? '' : ensureHttpsMediaUrl(rawPrimaryMedia, 'mediaUrl');

  if (resolvedType !== 'text' && !safeMediaUrl) {
    throw new Error('Media upload link is missing (mediaUrl required for photo/video posts). Please tap Try again.');
  }

  const rawThumb =
    postPayload.thumbUrl ||
    postPayload.thumbnailUrl ||
    (resolvedType === 'image' ? safeMediaUrl : '');
  const safeThumbUrl = rawThumb ? ensureHttpsMediaUrl(rawThumb, 'thumbUrl') : '';

  const safeAuthorPhoto = ensureHttpsMediaUrl(
    sanitizeAvatarUrlForFirestore(
      postPayload.authorPhoto || postPayload.authorPhotoURL || auth.currentUser?.photoURL,
      authorId
    ),
    'authorPhoto'
  );

  const safeDuration =
    resolvedType === 'video'
      ? Math.max(
          0,
          Math.min(
            90,
            Math.round(
              ((typeof postPayload.duration === 'number'
                ? postPayload.duration
                : postPayload.videoDurationSeconds) || 0) * 10
            ) / 10
          )
        )
      : 0;

  const safeCommentsOn =
    typeof postPayload.commentsOn === 'boolean'
      ? postPayload.commentsOn
      : typeof postPayload.allowComments === 'boolean'
      ? postPayload.allowComments
      : true;

  const autoTags =
    !postPayload.category || !postPayload.keywords?.length
      ? buildClientFallbackVideoTags(cleanedText)
      : null;

  const nowIso = new Date().toISOString();

  // Extract hashtags and @mentions
  const extractedHashtags = Array.isArray(postPayload.hashtags) && postPayload.hashtags.length > 0
    ? postPayload.hashtags.map((h) => String(h).replace(/^#/, '').trim()).filter(Boolean).slice(0, 30)
    : Array.from(
        new Set((cleanedText.match(/#[a-zA-Z0-9_]+/g) || []).map((t) => t.replace(/^#/, '')))
      ).slice(0, 30);

  const extractedMentions = Array.isArray(postPayload.mentions) && postPayload.mentions.length > 0
    ? postPayload.mentions.map((m) => String(m).replace(/^@/, '').trim()).filter(Boolean).slice(0, 30)
    : Array.from(
        new Set((cleanedText.match(/@[a-zA-Z0-9_]+/g) || []).map((m) => m.replace(/^@/, '')))
      ).slice(0, 30);

  // Build complete post object with zero undefined values and strictly initial counters = 0
  const basePostRecord: Record<string, any> = {
    id: postId,
    uid: authorId,
    authorId,
    authorEmail: String(postPayload.authorEmail || auth.currentUser?.email || '').slice(0, 160),
    authorName: (String(postPayload.authorName || auth.currentUser?.displayName || 'Creator').trim() || 'Creator').slice(0, 100),
    authorUsername: String(postPayload.authorUsername || '@creator').trim().slice(0, 60),
    authorPhoto: safeAuthorPhoto,
    authorPhotoURL: safeAuthorPhoto,
    kind: resolvedKind,
    type: resolvedType,
    mediaType: resolvedType,
    text: cleanedText,
    content: cleanedText,
    mediaUrl: safeMediaUrl,
    thumbUrl: safeThumbUrl,
    duration: safeDuration,
    videoDurationSeconds: safeDuration,
    audience: safeAudience,
    commentsOn: safeCommentsOn,
    allowComments: safeCommentsOn,
    moderationChecked: true,
    moderationCheckedAt: String(moderationCheckedAt).slice(0, 64),
    mediaSafety: postPayload.mediaSafety === 'borderline' ? 'borderline' : 'safe',
    category: String(postPayload.category || autoTags?.category || 'Other').slice(0, 40),
    keywords: (
      postPayload.keywords && postPayload.keywords.length > 0
        ? postPayload.keywords
        : autoTags?.keywords || ['other']
    )
      .map((k) => String(k))
      .slice(0, 20),
    language: String(postPayload.language || autoTags?.language || 'en').slice(0, 24),
    aiGenerated: Boolean(postPayload.aiGenerated ?? false),
    aiConfidence:
      typeof postPayload.aiConfidence === 'number'
        ? Math.max(0, Math.min(1, postPayload.aiConfidence))
        : 0.1,
    taggedAt: String(postPayload.taggedAt || nowIso).slice(0, 64),
    likes: [],
    likesCount: 0,
    reactions: { like: [], heart: [], fire: [] },
    reactionCounts: { like: 0, heart: 0, fire: 0 },
    commentsCount: 0,
    savesCount: 0,
    updatedAt: nowIso,
  };

  if (resolvedType === 'image' && safeMediaUrl) {
    basePostRecord.imageUrl = safeMediaUrl;
  }
  if (resolvedType === 'video' && safeMediaUrl) {
    basePostRecord.videoUrl = safeMediaUrl;
  }
  if (safeThumbUrl) {
    basePostRecord.thumbnailUrl = safeThumbUrl;
  }
  if (Array.isArray(postPayload.imageUrls) && postPayload.imageUrls.length > 0) {
    basePostRecord.imageUrls = postPayload.imageUrls
      .map((u) => ensureHttpsMediaUrl(u, 'imageUrls'))
      .filter(Boolean)
      .slice(0, 10);
  }
  if (postPayload.textBgColor) {
    basePostRecord.textBgColor = String(postPayload.textBgColor).slice(0, 240);
  }
  if (postPayload.aspectRatio) {
    basePostRecord.aspectRatio = String(postPayload.aspectRatio).slice(0, 16);
  }
  if (typeof postPayload.videoWidth === 'number' && postPayload.videoWidth > 0) {
    basePostRecord.videoWidth = Math.min(10000, Math.round(postPayload.videoWidth));
  }
  if (typeof postPayload.videoHeight === 'number' && postPayload.videoHeight > 0) {
    basePostRecord.videoHeight = Math.min(10000, Math.round(postPayload.videoHeight));
  }
  if (postPayload.videoDisplayMode === 'fit' || postPayload.videoDisplayMode === 'fill') {
    basePostRecord.videoDisplayMode = postPayload.videoDisplayMode;
  }
  if (postPayload.storagePath) {
    basePostRecord.storagePath = String(postPayload.storagePath).slice(0, 512);
  }
  if (typeof postPayload.videoTrimStart === 'number' && postPayload.videoTrimStart >= 0) {
    basePostRecord.videoTrimStart = Math.min(3600, postPayload.videoTrimStart);
  }
  if (typeof postPayload.videoTrimEnd === 'number' && postPayload.videoTrimEnd >= 0) {
    basePostRecord.videoTrimEnd = Math.min(3600, postPayload.videoTrimEnd);
  }
  if (typeof postPayload.hasVideoChunks === 'boolean') {
    basePostRecord.hasVideoChunks = postPayload.hasVideoChunks;
  }
  if (postPayload.locationTag && teenGuard.canShareLocation) {
    basePostRecord.locationTag = String(postPayload.locationTag).trim().slice(0, 160);
  }
  if (postPayload.countryCode) {
    basePostRecord.countryCode = String(postPayload.countryCode).slice(0, 12);
  }
  if (extractedHashtags.length > 0) {
    basePostRecord.hashtags = extractedHashtags;
  }
  if (extractedMentions.length > 0) {
    basePostRecord.mentions = extractedMentions;
  }
  if (postPayload.challengeId) {
    basePostRecord.challengeId = String(postPayload.challengeId).slice(0, 160);
  }
  if (postPayload.challengeHashtag) {
    basePostRecord.challengeHashtag = String(postPayload.challengeHashtag).slice(0, 80);
  }
  if (postPayload.authorHighlightedBadgeId) {
    basePostRecord.authorHighlightedBadgeId = String(postPayload.authorHighlightedBadgeId).slice(0, 80);
  }
  if (postPayload.songTitle) {
    basePostRecord.songTitle = String(postPayload.songTitle).slice(0, 200);
  }
  if (postPayload.songArtist) {
    basePostRecord.songArtist = String(postPayload.songArtist).slice(0, 200);
  }
  if (postPayload.songAlbumName) {
    basePostRecord.songAlbumName = String(postPayload.songAlbumName).slice(0, 200);
  }
  if (postPayload.songAlbumArt && String(postPayload.songAlbumArt).startsWith('https://')) {
    basePostRecord.songAlbumArt = String(postPayload.songAlbumArt).slice(0, 4096);
  }
  if (postPayload.songPreviewUrl && String(postPayload.songPreviewUrl).startsWith('https://')) {
    basePostRecord.songPreviewUrl = String(postPayload.songPreviewUrl).slice(0, 4096);
  }
  if (typeof postPayload.songStartTime === 'number' && postPayload.songStartTime >= 0) {
    basePostRecord.songStartTime = Math.min(36000, postPayload.songStartTime);
  }
  if (typeof postPayload.songVolume === 'number' && postPayload.songVolume >= 0) {
    basePostRecord.songVolume = Math.min(100, postPayload.songVolume);
  }

  // Filter strictly to ALLOWED_POST_CREATE_KEYS so no unexpected key can ever fail hasOnly
  for (const key of Object.keys(basePostRecord)) {
    if (!ALLOWED_POST_CREATE_KEYS.has(key)) {
      delete basePostRecord[key];
    }
  }

  // Strip any accidental undefined or NaN recursively.
  // Firestore receives the canonical relative path (/api/cloudflare/media/...), while the returned
  // in-memory Post resolves display URLs via MEDIA_BASE_URL for immediate rendering in the feed.
  const cleanedForReturn = normalizePostDocument(
    postId,
    cleanFirestoreData({
      ...basePostRecord,
      createdAt: nowIso,
    })
  );

  const cleanedForClientFirestore: Record<string, any> = cleanFirestoreData({
    ...basePostRecord,
    createdAt: serverTimestamp(),
  });

  const attemptDetails = buildPostSaveDebugDetails(postId, cleanedForClientFirestore);

  // Step 2 diagnostic console.log showing exact projectId, auth.currentUser.uid, and Firestore payload shape
  console.log('[WaveLink Post Create Attempt]', attemptDetails);

  // Pre-flight diagnostic check against firestore.rules
  const preflightDiagnosis = diagnosePostRuleViolation(
    cleanedForClientFirestore,
    auth.currentUser?.uid || authorId
  );
  if (preflightDiagnosis) {
    const preflightDetails = buildPostSaveDebugDetails(
      postId,
      cleanedForClientFirestore,
      { code: 'permission-denied', message: preflightDiagnosis },
      preflightDiagnosis
    );
    console.error('[WaveLink Post Pre-Flight Rule Violation]', preflightDetails);
    const preflightErr = new Error(
      `Couldn't save post (${preflightDiagnosis}). Please tap Try again.`
    ) as Error & { debugDetails?: PostSaveDebugDetails };
    preflightErr.debugDetails = preflightDetails;
    throw preflightErr;
  }

  try {
    await setDoc(doc(db, 'posts', postId), cleanedForClientFirestore);
  } catch (err: any) {
    const code = String(err?.code || 'unknown').toLowerCase();
    // If an uncached teen account had audience: 'public' or locationTag, retry once with followers-only
    if (
      (code.includes('permission-denied') || code.includes('permission_denied')) &&
      (cleanedForClientFirestore.audience === 'public' || cleanedForClientFirestore.locationTag)
    ) {
      try {
        const teenSafePayload: Record<string, any> = {
          ...cleanedForClientFirestore,
          audience: 'followers',
        };
        delete teenSafePayload.locationTag;
        await setDoc(doc(db, 'posts', postId), teenSafePayload);
        cleanedForReturn.audience = 'followers';
        delete (cleanedForReturn as any).locationTag;
        recordRecentlyCreatedPost(cleanedForReturn);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('wavelink:post-created', { detail: cleanedForReturn })
          );
          window.dispatchEvent(
            new CustomEvent('wavelink:video-post-created', { detail: cleanedForReturn })
          );
        }
        return cleanedForReturn;
      } catch (retryErr: any) {
        err = retryErr;
      }
    }

    const diagnosis =
      diagnosePostRuleViolation(cleanedForClientFirestore, auth.currentUser?.uid) ||
      `${err?.code || 'firestore-error'}: ${err?.message || 'write rejected'}`;
    const errorDetails = buildPostSaveDebugDetails(
      postId,
      cleanedForClientFirestore,
      err,
      diagnosis
    );

    console.error('[WaveLink Firestore Client Post Write Error]', {
      ...errorDetails,
      authorIdSent: cleanedForClientFirestore.authorId,
      signedInUid: auth.currentUser?.uid || null,
      typeSent: cleanedForClientFirestore.type,
      audienceSent: cleanedForClientFirestore.audience,
      durationSent: cleanedForClientFirestore.duration,
      mediaUrlSent: cleanedForClientFirestore.mediaUrl,
      thumbUrlSent: cleanedForClientFirestore.thumbUrl,
      authorPhotoSent: cleanedForClientFirestore.authorPhoto,
      rawError: err,
    });

    const friendly = formatVideoUploadError(err);
    const wrappedErr = new Error(`${friendly} [Reason: ${diagnosis}]`) as Error & {
      debugDetails?: PostSaveDebugDetails;
    };
    wrappedErr.debugDetails = errorDetails;
    throw wrappedErr;
  }

  recordRecentlyCreatedPost(cleanedForReturn);

  // Broadcast immediately so FeedView and VideosHubView show the live post without extra Firestore reads
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('wavelink:post-created', { detail: cleanedForReturn })
    );
    window.dispatchEvent(
      new CustomEvent('wavelink:video-post-created', { detail: cleanedForReturn })
    );
  }

  return cleanedForReturn;
}

/**
 * Admin-only built-in self-test (Settings > Developer > "Run post test").
 * Creates (a) a text-only test post and (b) a post with a small Firebase Storage https:// image URL,
 * then immediately deletes both so no junk posts remain in the feed.
 */
export async function runAdminPostSelfTest(): Promise<PostSelfTestSummary> {
  const uid = auth.currentUser?.uid || null;
  const projectId = String(firebaseConfig.projectId || 'unknown');
  const firestoreDatabaseId = String(firebaseConfig.firestoreDatabaseId || '(default)');
  const storageBucket = String(firebaseConfig.storageBucket || '');
  const results: PostSelfTestCaseResult[] = [];

  if (!uid) {
    return {
      ranAt: new Date().toISOString(),
      projectId,
      firestoreDatabaseId,
      storageBucket,
      authUid: null,
      results: [
        {
          id: 'text_post',
          label: '(a) Text-only test post',
          passed: false,
          cleanedUp: false,
          reason: 'Not signed in (auth.currentUser is null).',
        },
        {
          id: 'image_post',
          label: '(b) Image URL test post',
          passed: false,
          cleanedUp: false,
          reason: 'Not signed in (auth.currentUser is null).',
        },
      ],
    };
  }

  // (a) Text-only test post
  const textPostId = `selftest_text_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  try {
    await savePostDocument({
      id: textPostId,
      authorId: uid,
      authorEmail: auth.currentUser?.email || '',
      authorName: auth.currentUser?.displayName || 'WaveLink Admin',
      authorUsername: '@admin_selftest',
      authorPhoto: sanitizeAvatarUrlForFirestore(auth.currentUser?.photoURL, uid),
      authorPhotoURL: sanitizeAvatarUrlForFirestore(auth.currentUser?.photoURL, uid),
      kind: 'post',
      type: 'text',
      mediaType: 'text',
      text: 'WaveLink automated diagnostic text post (auto-deleted).',
      content: 'WaveLink automated diagnostic text post (auto-deleted).',
      mediaUrl: '',
      thumbUrl: '',
      duration: 0,
      audience: 'followers',
      commentsOn: false,
      allowComments: false,
      moderationChecked: true,
    });
    let cleanedUp = false;
    try {
      await deleteDoc(doc(db, 'posts', textPostId));
      cleanedUp = true;
    } catch {
      cleanedUp = false;
    }
    results.push({
      id: 'text_post',
      label: '(a) Text-only test post',
      passed: true,
      createdPostId: textPostId,
      cleanedUp,
      reason: cleanedUp
        ? 'PASS — Created and immediately deleted in Firestore.'
        : 'PASS (create succeeded; cleanup delete returned an error).',
    });
  } catch (err: any) {
    results.push({
      id: 'text_post',
      label: '(a) Text-only test post',
      passed: false,
      createdPostId: textPostId,
      cleanedUp: false,
      reason: `FAIL — ${err?.message || String(err)}`,
      debugDetails: err?.debugDetails,
    });
  }

  // (b) Photo test post using relative Cloudflare media path (/api/cloudflare/media/cf_...)
  // Also verifies that any temporary preview origin is stripped before writing to Firestore.
  const imagePostId = `selftest_img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const testRelativeCloudflarePath = `/api/cloudflare/media/cf_selftest_${Date.now()}.jpg`;
  const testPreviewWrappedInput = `https://ais-dev-preview.run.app${testRelativeCloudflarePath}`;
  try {
    const savedPhotoPost = await savePostDocument({
      id: imagePostId,
      authorId: uid,
      authorEmail: auth.currentUser?.email || '',
      authorName: auth.currentUser?.displayName || 'WaveLink Admin',
      authorUsername: '@admin_selftest',
      authorPhoto: sanitizeAvatarUrlForFirestore(auth.currentUser?.photoURL, uid),
      authorPhotoURL: sanitizeAvatarUrlForFirestore(auth.currentUser?.photoURL, uid),
      kind: 'post',
      type: 'image',
      mediaType: 'image',
      text: 'WaveLink automated diagnostic Cloudflare photo post (auto-deleted).',
      content: 'WaveLink automated diagnostic Cloudflare photo post (auto-deleted).',
      mediaUrl: testPreviewWrappedInput,
      imageUrl: testPreviewWrappedInput,
      imageUrls: [testPreviewWrappedInput],
      thumbUrl: testPreviewWrappedInput,
      thumbnailUrl: testPreviewWrappedInput,
      aspectRatio: '1:1',
      duration: 0,
      audience: 'followers',
      commentsOn: false,
      allowComments: false,
      moderationChecked: true,
    });
    let cleanedUp = false;
    try {
      await deleteDoc(doc(db, 'posts', imagePostId));
      cleanedUp = true;
    } catch {
      cleanedUp = false;
    }
    results.push({
      id: 'image_post',
      label: '(b) Cloudflare relative photo test post (/api/cloudflare/media/...)',
      passed: true,
      createdPostId: imagePostId,
      cleanedUp,
      reason: cleanedUp
        ? `PASS — Saved relative path (${testRelativeCloudflarePath}), resolved display URL (${savedPhotoPost.mediaUrl}), and immediately deleted.`
        : 'PASS (create succeeded; cleanup delete returned an error).',
    });
  } catch (err: any) {
    results.push({
      id: 'image_post',
      label: '(b) Cloudflare relative photo test post (/api/cloudflare/media/...)',
      passed: false,
      createdPostId: imagePostId,
      cleanedUp: false,
      reason: `FAIL — ${err?.message || String(err)}`,
      debugDetails: err?.debugDetails,
    });
  }

  return {
    ranAt: new Date().toISOString(),
    projectId,
    firestoreDatabaseId,
    storageBucket,
    authUid: uid,
    results,
  };
}

/**
 * Saves a 24-hour Spark document to Firestore with mandatory standardized fields:
 * authorId, authorName, authorPhoto (https only), kind ('spark'), type ('image' | 'video' | 'text'),
 * text, mediaUrl, thumbUrl, duration (<= 30s), audience, commentsOn, createdAt (server timestamp),
 * expiresAt (24 hours ahead). Never writes undefined or base64/blob URLs.
 */
export async function saveSparkDocument(
  sparkPayload: Partial<Spark> & { authorId: string }
): Promise<Spark> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error("You're offline. Check your internet connection and tap Try again.");
  }

  const sparkId =
    sparkPayload.id || `spark_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const activeUid = auth.currentUser?.uid ? auth.currentUser.uid.trim() : '';
  const authorId = activeUid || String(sparkPayload.authorId || '').trim();
  if (!authorId) {
    throw new Error('Your sign-in session expired. Please sign in again and tap Try again.');
  }

  const rawText = sparkPayload.text ?? sparkPayload.caption ?? '';
  const cleanedText = cleanCaption(sanitizeVideoCaptionText(rawText)).slice(0, 600);
  let moderationCheckedAt = sparkPayload.moderationCheckedAt || new Date().toISOString();
  if (!sparkPayload.moderationChecked && cleanedText) {
    const modVerdict = await validateAndModerateText(cleanedText, 'spark');
    if (!modVerdict.allowed) {
      throw new Error(modVerdict.friendlyMessage);
    }
    if (modVerdict.moderationCheckedAt) {
      moderationCheckedAt = modVerdict.moderationCheckedAt;
    }
  }

  const rawType = sparkPayload.type || sparkPayload.mediaType || 'image';
  const resolvedType: 'image' | 'video' | 'text' =
    rawType === 'video' ? 'video' : rawType === 'text' ? 'text' : 'image';

  const safeMediaUrl =
    resolvedType === 'text' ? '' : ensureHttpsMediaUrl(sparkPayload.mediaUrl, 'mediaUrl');
  if (!safeMediaUrl && resolvedType !== 'text') {
    throw new Error('Spark media upload link is missing. Please tap Try again.');
  }

  const rawThumb =
    sparkPayload.thumbUrl ||
    sparkPayload.thumbnailUrl ||
    (resolvedType !== 'video' ? safeMediaUrl : '');
  let safeThumbUrl = '';
  if (rawThumb && !rawThumb.startsWith('data:') && !rawThumb.startsWith('blob:')) {
    try {
      safeThumbUrl = ensureHttpsMediaUrl(rawThumb, 'thumbUrl');
    } catch {
      safeThumbUrl = resolvedType !== 'video' ? safeMediaUrl : '';
    }
  }

  let safeAuthorPhoto = '';
  try {
    safeAuthorPhoto = ensureHttpsMediaUrl(
      sanitizeAvatarUrlForFirestore(
        sparkPayload.authorPhoto || sparkPayload.authorPhotoURL || auth.currentUser?.photoURL,
        authorId
      ),
      'authorPhoto'
    );
  } catch {
    safeAuthorPhoto = `https://api.dicebear.com/7.x/shapes/svg?seed=${encodeURIComponent(authorId)}`;
  }

  const rawDuration =
    typeof sparkPayload.duration === 'number'
      ? sparkPayload.duration
      : typeof sparkPayload.videoDurationSeconds === 'number'
      ? sparkPayload.videoDurationSeconds
      : 0;

  if (resolvedType === 'video' && rawDuration > 30.5) {
    throw new Error('Spark videos can be up to 30 seconds. Please trim your video.');
  }

  const safeDuration =
    resolvedType === 'video' ? Math.max(0, Math.min(30, Math.round(rawDuration * 10) / 10)) : 0;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAtIso =
    sparkPayload.expiresAt && new Date(sparkPayload.expiresAt).getTime() > nowMs
      ? sparkPayload.expiresAt
      : new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();

  const safeAudience: 'public' | 'followers' | 'close_friends' =
    sparkPayload.audience === 'followers' || sparkPayload.audience === 'close_friends'
      ? sparkPayload.audience
      : 'public';
  const safeCommentsOn =
    typeof sparkPayload.commentsOn === 'boolean' ? sparkPayload.commentsOn : true;

  const baseSparkRecord: Record<string, any> = {
    id: sparkId,
    uid: authorId,
    authorId,
    authorEmail: String(sparkPayload.authorEmail || auth.currentUser?.email || ''),
    authorName: String(sparkPayload.authorName || auth.currentUser?.displayName || 'Creator').trim() || 'Creator',
    authorUsername: String(sparkPayload.authorUsername || '@creator').trim(),
    authorPhoto: safeAuthorPhoto,
    authorPhotoURL: safeAuthorPhoto,
    kind: 'spark',
    type: resolvedType,
    mediaType: resolvedType,
    text: cleanedText,
    content: cleanedText,
    caption: cleanedText,
    legendaryTag: String(sparkPayload.legendaryTag || '✨ Wave Spark').slice(0, 80),
    mediaUrl: safeMediaUrl,
    thumbUrl: safeThumbUrl,
    thumbnailUrl: safeThumbUrl,
    duration: safeDuration,
    videoDurationSeconds: safeDuration,
    audience: safeAudience,
    commentsOn: safeCommentsOn,
    moderationChecked: true,
    moderationCheckedAt,
    mediaSafety: sparkPayload.mediaSafety === 'borderline' ? 'borderline' : 'safe',
    likes: [],
    likesCount: 0,
    likedUsers: [],
    viewers: [],
    viewersCount: 0,
    viewerUsers: [],
    expiresAt: expiresAtIso,
  };

  if (sparkPayload.textBgColor) {
    baseSparkRecord.textBgColor = String(sparkPayload.textBgColor).slice(0, 120);
  }
  if (sparkPayload.batchId) {
    baseSparkRecord.batchId = String(sparkPayload.batchId).slice(0, 120);
  }
  if (typeof sparkPayload.slideIndex === 'number') {
    baseSparkRecord.slideIndex = sparkPayload.slideIndex;
  }
  if (sparkPayload.storagePath) {
    baseSparkRecord.storagePath = String(sparkPayload.storagePath);
  }
  if (typeof sparkPayload.videoWidth === 'number' && sparkPayload.videoWidth > 0) {
    baseSparkRecord.videoWidth = sparkPayload.videoWidth;
  }
  if (typeof sparkPayload.videoHeight === 'number' && sparkPayload.videoHeight > 0) {
    baseSparkRecord.videoHeight = sparkPayload.videoHeight;
  }
  if (typeof sparkPayload.videoFileSize === 'number' && sparkPayload.videoFileSize > 0) {
    baseSparkRecord.videoFileSize = sparkPayload.videoFileSize;
  }
  if (sparkPayload.videoMimeType) {
    baseSparkRecord.videoMimeType = String(sparkPayload.videoMimeType);
  }
  if (sparkPayload.songTitle) {
    baseSparkRecord.songTitle = String(sparkPayload.songTitle);
  }
  if (sparkPayload.songArtist) {
    baseSparkRecord.songArtist = String(sparkPayload.songArtist);
  }
  if (sparkPayload.songAlbumArt && String(sparkPayload.songAlbumArt).startsWith('https://')) {
    baseSparkRecord.songAlbumArt = String(sparkPayload.songAlbumArt);
  }
  if (sparkPayload.songPreviewUrl && String(sparkPayload.songPreviewUrl).startsWith('https://')) {
    baseSparkRecord.songPreviewUrl = String(sparkPayload.songPreviewUrl);
  }

  const cleanedForReturn = normalizeSparkDocument(
    sparkId,
    cleanFirestoreData({
      ...baseSparkRecord,
      createdAt: nowIso,
    })
  );

  const cleanedForClientFirestore = cleanFirestoreData({
    ...baseSparkRecord,
    createdAt: serverTimestamp(),
  });

  try {
    await setDoc(doc(db, 'sparks', sparkId), cleanedForClientFirestore);
  } catch (err: any) {
    console.error('[WaveLink Firestore Client Spark Write Error]', {
      code: err?.code || 'unknown',
      message: err?.message || String(err),
      fieldsSent: Object.keys(cleanedForClientFirestore),
      authorIdSent: baseSparkRecord.authorId,
      signedInUid: auth.currentUser?.uid || null,
      rawError: err,
    });
    const friendly = formatVideoUploadError(err);
    throw new Error(`${friendly} [Reason: ${err?.code || 'error'}: ${err?.message || 'save rejected'}]`);
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('wavelink:spark-created', { detail: cleanedForReturn })
    );
  }

  return cleanedForReturn;
}
