import {
  isValidStorableMediaRef,
  MAX_STORABLE_MEDIA_URL_LENGTH,
} from './mediaUrl';

/**
 * Exact set of fields permitted by `isValidPostCreate` in `firestore.rules`.
 * Keep in sync with `firestore.rules` whenever post fields change.
 */
export const ALLOWED_POST_CREATE_KEYS = new Set<string>([
  'id',
  'uid',
  'authorId',
  'authorEmail',
  'authorName',
  'authorUsername',
  'authorPhoto',
  'authorPhotoURL',
  'authorHighlightedBadgeId',
  'kind',
  'type',
  'mediaType',
  'text',
  'content',
  'caption',
  'textBgColor',
  'mediaUrl',
  'thumbUrl',
  'thumbnailUrl',
  'imageUrl',
  'imageUrls',
  'videoUrl',
  'storagePath',
  'duration',
  'videoDurationSeconds',
  'videoWidth',
  'videoHeight',
  'videoDisplayMode',
  'videoTrimStart',
  'videoTrimEnd',
  'hasVideoChunks',
  'aspectRatio',
  'audience',
  'locationTag',
  'countryCode',
  'commentsOn',
  'allowComments',
  'hashtags',
  'mentions',
  'challengeId',
  'challengeHashtag',
  'category',
  'keywords',
  'language',
  'aiGenerated',
  'aiConfidence',
  'taggedAt',
  'songTitle',
  'songArtist',
  'songAlbumArt',
  'songPreviewUrl',
  'songAlbumName',
  'songStartTime',
  'songVolume',
  'mediaSafety',
  'moderationChecked',
  'moderationCheckedAt',
  'likes',
  'likesCount',
  'reactions',
  'reactionCounts',
  'commentsCount',
  'savesCount',
  'sharesCount',
  'sharedBy',
  'viewsCount',
  'viewCount',
  'pinnedCommentId',
  'isBoosted',
  'tipsCount',
  'tipsTotalTZS',
  'createdAt',
  'updatedAt',
]);

/**
 * Compares a candidate post payload field-by-field against `firestore.rules`
 * (`match /posts/{postId}` and `isValidPostCreate`) to pinpoint the exact rule
 * violation when a write fails or during pre-flight checks.
 */
export function diagnosePostRuleViolation(
  payload: Record<string, any>,
  currentUid?: string | null
): string | null {
  if (!currentUid) {
    return 'unauthenticated: user is not signed in (request.auth == null)';
  }
  if (!payload || typeof payload !== 'object') {
    return 'invalid-argument: post payload is empty';
  }
  const keys = Object.keys(payload);
  if (keys.length > 80) {
    return `permission-denied: payload has ${keys.length} fields (max 80 allowed)`;
  }
  for (const key of keys) {
    if (!ALLOWED_POST_CREATE_KEYS.has(key)) {
      return `permission-denied: field '${key}' not allowed by firestore.rules`;
    }
  }
  const ownerUid = payload.uid || payload.authorId;
  if (!ownerUid || typeof ownerUid !== 'string') {
    return "permission-denied: missing required string field 'uid' or 'authorId'";
  }
  if (ownerUid !== currentUid && ownerUid !== 'wavelink_support_bot') {
    return `permission-denied: uid (${ownerUid}) does not match signed-in user (${currentUid})`;
  }
  if (!('createdAt' in payload) || payload.createdAt == null) {
    return "permission-denied: missing required 'createdAt' timestamp";
  }

  const postType = payload.type || payload.mediaType || 'text';
  if (!['image', 'video', 'text', 'none'].includes(postType)) {
    return `permission-denied: field 'type' (${String(postType)}) must be 'image', 'video', or 'text'`;
  }

  if (postType === 'image' || postType === 'video') {
    const mediaUrl = String(payload.mediaUrl || '');
    if (!mediaUrl) {
      return `permission-denied: field 'mediaUrl' is required when type is '${postType}'`;
    }
    if (/^(?:javascript|data|blob|vbscript|file):/i.test(mediaUrl)) {
      return `permission-denied: field 'mediaUrl' cannot be a javascript:, data:, or blob: URL`;
    }
    if (mediaUrl.length > MAX_STORABLE_MEDIA_URL_LENGTH) {
      return `permission-denied: field 'mediaUrl' exceeds ${MAX_STORABLE_MEDIA_URL_LENGTH} character limit`;
    }
    if (!isValidStorableMediaRef(mediaUrl) && !mediaUrl.startsWith('https://') && !mediaUrl.startsWith('/api/')) {
      return `permission-denied: field 'mediaUrl' (${mediaUrl}) must be an https:// URL or relative /api/ media path`;
    }
  }

  const strictPostMediaFields = [
    'mediaUrl',
    'thumbUrl',
    'thumbnailUrl',
    'imageUrl',
    'videoUrl',
  ];
  for (const field of strictPostMediaFields) {
    const val = payload[field];
    if (val !== undefined && val !== null && val !== '') {
      if (typeof val !== 'string' || /^(?:javascript|data|blob|vbscript|file):/i.test(val)) {
        return `permission-denied: field '${field}' cannot be a javascript:, data:, or blob: URL`;
      }
      if (val.length > MAX_STORABLE_MEDIA_URL_LENGTH) {
        return `permission-denied: field '${field}' exceeds ${MAX_STORABLE_MEDIA_URL_LENGTH} character limit`;
      }
      if (!isValidStorableMediaRef(val) && !val.startsWith('https://') && !val.startsWith('/api/')) {
        return `permission-denied: field '${field}' must be an https:// URL or relative /api/ media path`;
      }
    }
  }

  const generalUrlFields = [
    'authorPhoto',
    'authorPhotoURL',
    'songAlbumArt',
    'songPreviewUrl',
  ];
  for (const field of generalUrlFields) {
    const val = payload[field];
    if (val !== undefined && val !== null && val !== '') {
      if (
        typeof val !== 'string' ||
        /^(?:javascript|data|blob|vbscript|file):/i.test(val) ||
        (!val.startsWith('https://') && !/^\/api\/(?:cloudflare\/media|media\/video)\/[a-zA-Z0-9._-]+$/.test(val))
      ) {
        return `permission-denied: field '${field}' must be a valid https:// URL or relative /api/cloudflare/media/... path`;
      }
      if (val.length > 4096) {
        return `permission-denied: field '${field}' exceeds 4096 character limit`;
      }
    }
  }

  if ((payload.likesCount ?? 0) !== 0) {
    return "permission-denied: 'likesCount' must be 0 when creating a post";
  }
  if ((payload.commentsCount ?? 0) !== 0) {
    return "permission-denied: 'commentsCount' must be 0 when creating a post";
  }
  if ((payload.savesCount ?? 0) !== 0) {
    return "permission-denied: 'savesCount' must be 0 when creating a post";
  }
  if (Array.isArray(payload.likes) && payload.likes.length > 0) {
    return "permission-denied: 'likes' list must be empty when creating a post";
  }
  if (payload.isBoosted === true || (payload.tipsCount ?? 0) > 0 || (payload.tipsTotalTZS ?? 0) > 0) {
    return 'permission-denied: protected boost/tip fields cannot be set on post creation';
  }
  if (typeof payload.duration === 'number' && (payload.duration < 0 || payload.duration > 90.5)) {
    return `permission-denied: field 'duration' (${payload.duration}s) exceeds 90s limit`;
  }
  if (typeof payload.text === 'string' && payload.text.length > 4000) {
    return "permission-denied: field 'text' exceeds 4000 characters";
  }
  return null;
}
