import { ALLOWED_POST_CREATE_KEYS, diagnosePostRuleViolation } from './postRuleValidator';
import { resolveMediaDisplayUrl, toStorableMediaPath } from './mediaUrl';

export interface PostRulesChecklistCase {
  id: string;
  title: string;
  expectedToPass: boolean;
  actualPassed: boolean;
  reason: string | null;
  testPassed: boolean;
}

/**
 * Automated rules verification suite testing WaveLink post security rules & media URL normalization:
 * (1a) Photo post with relative Cloudflare media path (/api/cloudflare/media/cf_...) (MUST PASS)
 * (1b) Video post with Firebase Storage https:// bucket URL (MUST PASS)
 * (1c) Text-only post while signed in (MUST PASS)
 * (1d) Legacy ais-dev-...run.app URL strips origin on save AND resolves to MEDIA_BASE_URL on display (MUST PASS)
 * (2) Creating/editing someone else's post where authorId != auth.uid (MUST FAIL)
 * (3) Posting while signed out where auth == null (MUST FAIL)
 * (4a) Posting with temporary preview ais-dev-...run.app mediaUrl directly (MUST FAIL)
 * (4b) Posting with blob:, data:, or javascript: mediaUrl (MUST FAIL)
 * (4c) Posting with spoofed likesCount or protected field 'role' (MUST FAIL)
 */
export function runPostRulesChecklist(): {
  allTestsPassed: boolean;
  allowedFieldCount: number;
  results: PostRulesChecklistCase[];
} {
  const signedInUid = 'user_creator_123';

  const validCloudflareRelativePhotoPayload: Record<string, any> = {
    id: 'post_1795950000000_cf01',
    authorId: signedInUid,
    authorEmail: 'creator@wavelink.app',
    authorName: 'Amina K.',
    authorUsername: '@amina',
    authorPhoto: 'https://res.cloudinary.com/monarcking72/image/upload/v1/avatar.jpg',
    authorPhotoURL: 'https://res.cloudinary.com/monarcking72/image/upload/v1/avatar.jpg',
    kind: 'post',
    type: 'image',
    mediaType: 'image',
    text: 'Sunset in Dar es Salaam #WaveLink',
    content: 'Sunset in Dar es Salaam #WaveLink',
    mediaUrl: '/api/cloudflare/media/cf_1795949875164_f0d4c8bab0.jpg',
    imageUrl: '/api/cloudflare/media/cf_1795949875164_f0d4c8bab0.jpg',
    imageUrls: ['/api/cloudflare/media/cf_1795949875164_f0d4c8bab0.jpg'],
    thumbUrl: '/api/cloudflare/media/cf_1795949875164_f0d4c8bab0.jpg',
    thumbnailUrl: '/api/cloudflare/media/cf_1795949875164_f0d4c8bab0.jpg',
    aspectRatio: '1:1',
    duration: 0,
    videoDurationSeconds: 0,
    audience: 'public',
    commentsOn: true,
    allowComments: true,
    category: 'Lifestyle & Vlog',
    keywords: ['sunset', 'wavelink'],
    language: 'en',
    aiGenerated: false,
    aiConfidence: 0.1,
    taggedAt: new Date().toISOString(),
    mediaSafety: 'safe',
    moderationChecked: true,
    moderationCheckedAt: new Date().toISOString(),
    likes: [],
    likesCount: 0,
    reactions: { like: [], heart: [], fire: [] },
    reactionCounts: { like: 0, heart: 0, fire: 0 },
    commentsCount: 0,
    savesCount: 0,
    createdAt: { _methodName: 'serverTimestamp' },
    updatedAt: new Date().toISOString(),
  };

  const validFirebaseStorageVideoPayload: Record<string, any> = {
    ...validCloudflareRelativePhotoPayload,
    id: 'post_1795950000001_fb01',
    kind: 'reel',
    type: 'video',
    mediaType: 'video',
    mediaUrl:
      'https://firebasestorage.googleapis.com/v0/b/formal-photon-n48x0.firebasestorage.app/o/posts%2Fuser_creator_123%2Fvideo.mp4?alt=media',
    videoUrl:
      'https://firebasestorage.googleapis.com/v0/b/formal-photon-n48x0.firebasestorage.app/o/posts%2Fuser_creator_123%2Fvideo.mp4?alt=media',
    thumbUrl:
      'https://firebasestorage.googleapis.com/v0/b/formal-photon-n48x0.firebasestorage.app/o/posts%2Fuser_creator_123%2Fthumb.jpg?alt=media',
    thumbnailUrl:
      'https://firebasestorage.googleapis.com/v0/b/formal-photon-n48x0.firebasestorage.app/o/posts%2Fuser_creator_123%2Fthumb.jpg?alt=media',
    duration: 24.5,
    videoDurationSeconds: 24.5,
  };
  delete validFirebaseStorageVideoPayload.imageUrl;
  delete validFirebaseStorageVideoPayload.imageUrls;

  const validTextPostPayload: Record<string, any> = {
    ...validCloudflareRelativePhotoPayload,
    id: 'post_1795950000002_txt1',
    type: 'text',
    mediaType: 'text',
    mediaUrl: '',
    thumbUrl: '',
  };
  delete validTextPostPayload.imageUrl;
  delete validTextPostPayload.imageUrls;
  delete validTextPostPayload.thumbnailUrl;

  // Case 1a: Photo post with relative Cloudflare path
  const case1aReason = diagnosePostRuleViolation(validCloudflareRelativePhotoPayload, signedInUid);
  const case1aActualPassed = case1aReason === null;

  // Case 1b: Video post with Firebase Storage URL
  const case1bReason = diagnosePostRuleViolation(validFirebaseStorageVideoPayload, signedInUid);
  const case1bActualPassed = case1bReason === null;

  // Case 1c: Text-only post
  const case1cReason = diagnosePostRuleViolation(validTextPostPayload, signedInUid);
  const case1cActualPassed = case1cReason === null;

  // Case 1d: Preview URL stripping on save + live display URL conversion
  const legacyPreviewUrl =
    'https://ais-dev-3q3vlonjbk6epnc53geyhc-713336902783.europe-west2.run.app/api/cloudflare/media/cf_1795949875164_f0d4c8bab0.jpg';
  const storedPath = toStorableMediaPath(legacyPreviewUrl);
  const renderDisplayFromRelative = resolveMediaDisplayUrl(
    storedPath,
    'https://wavelink-online.onrender.com'
  );
  const renderDisplayFromLegacy = resolveMediaDisplayUrl(
    legacyPreviewUrl,
    'https://wavelink-online.onrender.com'
  );
  const case1dActualPassed =
    storedPath === '/api/cloudflare/media/cf_1795949875164_f0d4c8bab0.jpg' &&
    renderDisplayFromRelative ===
      'https://wavelink-online.onrender.com/api/cloudflare/media/cf_1795949875164_f0d4c8bab0.jpg' &&
    renderDisplayFromLegacy ===
      'https://wavelink-online.onrender.com/api/cloudflare/media/cf_1795949875164_f0d4c8bab0.jpg';
  const case1dReason = case1dActualPassed
    ? null
    : `Expected relative path & Render display URL, got stored='${storedPath}', display='${renderDisplayFromLegacy}'`;

  // Case 2: Impersonating someone else's authorId (MUST FAIL)
  const case2Reason = diagnosePostRuleViolation(
    { ...validCloudflareRelativePhotoPayload, authorId: 'other_user_999' },
    signedInUid
  );
  const case2ActualPassed = case2Reason === null;

  // Case 3: Posting while signed out (MUST FAIL)
  const case3Reason = diagnosePostRuleViolation(validCloudflareRelativePhotoPayload, null);
  const case3ActualPassed = case3Reason === null;

  // Case 4a: Saving raw temporary ais-dev-...run.app origin directly (MUST FAIL)
  const case4aReason = diagnosePostRuleViolation(
    { ...validCloudflareRelativePhotoPayload, mediaUrl: legacyPreviewUrl },
    signedInUid
  );
  const case4aActualPassed = case4aReason === null;

  // Case 4b: Posting with javascript:, data:, or blob: URL (MUST FAIL)
  const jsReason = diagnosePostRuleViolation(
    { ...validCloudflareRelativePhotoPayload, mediaUrl: 'javascript:alert(1)' },
    signedInUid
  );
  const blobReason = diagnosePostRuleViolation(
    { ...validCloudflareRelativePhotoPayload, mediaUrl: 'blob:https://wavelink.app/9fd2da1e' },
    signedInUid
  );
  const dataReason = diagnosePostRuleViolation(
    { ...validCloudflareRelativePhotoPayload, mediaUrl: 'data:image/jpeg;base64,/9j/4AAQ' },
    signedInUid
  );
  const case4bActualPassed = jsReason === null || blobReason === null || dataReason === null;
  const case4bReason = jsReason && blobReason && dataReason ? jsReason : null;

  // Case 4c: Spoofed likesCount or protected field 'role' (MUST FAIL)
  const case4cReason = diagnosePostRuleViolation(
    { ...validCloudflareRelativePhotoPayload, likesCount: 500, role: 'admin' },
    signedInUid
  );
  const case4cActualPassed = case4cReason === null;

  const results: PostRulesChecklistCase[] = [
    {
      id: 'valid_cloudflare_relative_photo',
      title: '1a. Photo post with relative Cloudflare path (/api/cloudflare/media/cf_...)',
      expectedToPass: true,
      actualPassed: case1aActualPassed,
      reason: case1aReason,
      testPassed: case1aActualPassed === true,
    },
    {
      id: 'valid_firebase_storage_video',
      title: '1b. Video post with Firebase Storage bucket https:// URL',
      expectedToPass: true,
      actualPassed: case1bActualPassed,
      reason: case1bReason,
      testPassed: case1bActualPassed === true,
    },
    {
      id: 'valid_text_post',
      title: '1c. Text-only post while signed in',
      expectedToPass: true,
      actualPassed: case1cActualPassed,
      reason: case1cReason,
      testPassed: case1cActualPassed === true,
    },
    {
      id: 'preview_origin_stripped_and_resolved',
      title: '1d. Preview ais-dev origin stripped on save & converted to MEDIA_BASE_URL on display',
      expectedToPass: true,
      actualPassed: case1dActualPassed,
      reason: case1dReason,
      testPassed: case1dActualPassed === true,
    },
    {
      id: 'impersonate_other_user',
      title: "2. Create/edit someone else's post (authorId != auth.uid)",
      expectedToPass: false,
      actualPassed: case2ActualPassed,
      reason: case2Reason,
      testPassed: case2ActualPassed === false,
    },
    {
      id: 'signed_out_post',
      title: '3. Post while signed out (request.auth == null)',
      expectedToPass: false,
      actualPassed: case3ActualPassed,
      reason: case3Reason,
      testPassed: case3ActualPassed === false,
    },
    {
      id: 'raw_preview_origin_rejected',
      title: '4a. Raw temporary ais-dev-...run.app origin rejected by rules',
      expectedToPass: false,
      actualPassed: case4aActualPassed,
      reason: case4aReason,
      testPassed: case4aActualPassed === false,
    },
    {
      id: 'unsafe_scheme_rejected',
      title: '4b. Unsafe javascript:, data:, and blob: URLs rejected',
      expectedToPass: false,
      actualPassed: case4bActualPassed,
      reason: case4bReason,
      testPassed: case4bActualPassed === false,
    },
    {
      id: 'spoofed_counters_or_role_rejected',
      title: '4c. Spoofed likesCount or protected field (role/xp/badges) rejected',
      expectedToPass: false,
      actualPassed: case4cActualPassed,
      reason: case4cReason,
      testPassed: case4cActualPassed === false,
    },
  ];

  const allTestsPassed = results.every((r) => r.testPassed);

  return {
    allTestsPassed,
    allowedFieldCount: ALLOWED_POST_CREATE_KEYS.size,
    results,
  };
}

// Allow direct execution in CI/CD (`npx tsx src/utils/postRulesChecklist.ts`)
if (typeof process !== 'undefined' && process.argv?.[1]?.includes('postRulesChecklist')) {
  const report = runPostRulesChecklist();
  console.log(`WaveLink Post Security Rules Checklist (${report.allowedFieldCount} allowed fields):`);
  for (const item of report.results) {
    const icon = item.testPassed ? 'PASS' : 'FAIL';
    console.log(`  [${icon}] ${item.title}${item.reason ? ` -> ${item.reason}` : ''}`);
  }
  if (!report.allTestsPassed) {
    process.exit(1);
  }
}
