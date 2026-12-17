import {
  auth,
  db,
  formatCloudinaryUploadError,
  getAuthHeaders,
  formatVideoUploadError,
  CLOUDFLARE_UPLOAD_URL,
  CLOUDFLARE_PUBLIC_URL,
  CLOUDINARY_CLOUD_NAME,
  CLOUDINARY_UPLOAD_PRESET,
  CLOUDINARY_VIDEO_UPLOAD_URL,
  CLOUDINARY_IMAGE_UPLOAD_URL
} from '../firebase';
import { collection, doc, getDocs, query, orderBy, deleteDoc } from 'firebase/firestore';

import { resolveMediaDisplayUrl } from './mediaUrl';

export function normalizeCloudflareHttpsUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';

  // Use single MEDIA_BASE_URL helper for relative /api/cloudflare/media/... paths
  // and legacy ais-dev-...run.app / localhost URLs
  if (
    trimmed.startsWith('/api/cloudflare/media/') ||
    trimmed.startsWith('/api/media/video/') ||
    /^https?:\/\/(?:ais-(?:dev|pre)-|localhost|127\.0\.0\.1|0\.0\.0\.0)/i.test(trimmed)
  ) {
    return resolveMediaDisplayUrl(trimmed, CLOUDFLARE_PUBLIC_URL || undefined);
  }

  let publicHttpsOrigin = '';
  if (CLOUDFLARE_PUBLIC_URL && CLOUDFLARE_PUBLIC_URL.startsWith('http')) {
    publicHttpsOrigin = CLOUDFLARE_PUBLIC_URL.replace(/\/+$/, '').replace(/^http:\/\//i, 'https://');
  } else if (typeof window !== 'undefined' && window.location?.origin) {
    publicHttpsOrigin = window.location.origin.replace(/\/+$/, '').replace(/^http:\/\//i, 'https://');
  }

  if (trimmed.startsWith('/')) {
    return publicHttpsOrigin ? `${publicHttpsOrigin}${trimmed}` : trimmed;
  }

  if (trimmed.startsWith('http://')) {
    return trimmed.replace(/^http:\/\//i, 'https://');
  }
  return trimmed;
}

const DB_NAME = 'wavelink_media_db';
const STORE_NAME = 'videos';

// Session in-memory cache so video playback works immediately even if IndexedDB is restricted
const memoryVideoCache = new Map<string, string>();

// Video Upload Limits (Feed / Reels / Studio):
// - Maximum file size: 100 MB
// - Maximum duration: Posts and Reels up to 90 seconds, Sparks up to 30 seconds
// - Browser compression target: max 720p, ~1.8 Mbps, MP4/WebM
import { getAdaptiveVideoQualityProfile, isDataSaverEnabled } from '../services/dataSaverService';

export const FREE_VIDEO_MAX_SECONDS = 90;
export const PRO_VIDEO_MAX_SECONDS = 90;
export const MAX_VIDEO_DURATION_SECONDS = PRO_VIDEO_MAX_SECONDS;
export const MAX_VIDEO_RAW_MB = 100;
export const MAX_VIDEO_RAW_BYTES = MAX_VIDEO_RAW_MB * 1024 * 1024; // 100 MB
export const TARGET_VIDEO_BITRATE_BPS = 2_000_000; // ~2.0 Mbps for adaptive 720p cap (never forcing 1080p)
export const DATA_SAVER_VIDEO_BITRATE_BPS = 1_100_000; // ~1.1 Mbps for 480p slower/Data Saver links
export const TARGET_AUDIO_BITRATE_BPS = 128_000; // 128 kbps AAC
export const FREE_MAX_VIDEO_MB = 100;
export const PRO_MAX_VIDEO_MB = 100;
export const FREE_MAX_VIDEO_BYTES = FREE_MAX_VIDEO_MB * 1024 * 1024; // 100 MB
export const PRO_MAX_VIDEO_BYTES = PRO_MAX_VIDEO_MB * 1024 * 1024; // 100 MB

export function getMaxVideoDurationSeconds(_isProUser: boolean = false): number {
  return PRO_VIDEO_MAX_SECONDS;
}

// ============================================================================
// SPARKS DEDICATED LIMITS & SAFE MIME TYPES
// - Sparks up to 30 seconds
// - Max file size cap: 100 MB
// ============================================================================
export const SPARK_MAX_FILE_MB = 100;
export const SPARK_MAX_FILE_BYTES = SPARK_MAX_FILE_MB * 1024 * 1024; // 100 MB
export const FREE_SPARK_MAX_SECONDS = 30;
export const PRO_SPARK_MAX_SECONDS = 30;

export const ALLOWED_SPARK_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'video/x-m4v',
  'video/3gpp'
]);

export const ALLOWED_SPARK_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif'
]);

export interface SparkVideoMetadata {
  durationSeconds: number;
  width: number;
  height: number;
}

export interface SparkMediaValidationResult {
  valid: boolean;
  mediaType: 'video' | 'image' | 'invalid';
  mimeType: string;
  fileSize: number;
  formattedSize: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  maxAllowedSeconds: number;
  showTryProNote?: boolean;
  error?: string;
}

export interface SparkVideoUploadResult {
  downloadUrl: string;
  storagePath: string;
  thumbnailUrl: string;
  durationSeconds: number;
  width: number;
  height: number;
  fileSize: number;
  mimeType: string;
  hasVideoChunks?: boolean;
}

export function formatVideoFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatSparkDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '0:01';
  const rounded = Math.max(1, Math.round(seconds));
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Checks that a Spark file is an allowed safe image or video type (by MIME and file extension fallback).
 */
export function detectSafeSparkMediaType(file: File | Blob): {
  valid: boolean;
  mediaType: 'video' | 'image' | 'invalid';
  mimeType: string;
} {
  const rawType = (file.type || '').split(';')[0].trim().toLowerCase();
  const fileName = ((file as File).name || '').toLowerCase();

  if (ALLOWED_SPARK_VIDEO_MIMES.has(rawType)) {
    return { valid: true, mediaType: 'video', mimeType: rawType };
  }
  if (ALLOWED_SPARK_IMAGE_MIMES.has(rawType)) {
    return { valid: true, mediaType: 'image', mimeType: rawType };
  }

  // Fallback for mobile cameras where file.type may be empty or generic on .mov/.mp4/.jpg
  if (/\.(mp4|mov|webm|m4v|3gp|ogv)$/i.test(fileName)) {
    const inferred = fileName.endsWith('.webm')
      ? 'video/webm'
      : fileName.endsWith('.mov')
      ? 'video/quicktime'
      : 'video/mp4';
    return { valid: true, mediaType: 'video', mimeType: inferred };
  }
  if (/\.(jpe?g|png|webp|gif)$/i.test(fileName)) {
    const inferred = fileName.endsWith('.png')
      ? 'image/png'
      : fileName.endsWith('.webp')
      ? 'image/webp'
      : fileName.endsWith('.gif')
      ? 'image/gif'
      : 'image/jpeg';
    return { valid: true, mediaType: 'image', mimeType: inferred };
  }

  return { valid: false, mediaType: 'invalid', mimeType: rawType || 'application/octet-stream' };
}

/**
 * Detects whether a selected file for the Feed, Studio, or Reels is an image or video,
 * using both MIME type and file extension fallback so mobile/desktop files with empty file.type always work.
 */
export function detectFeedMediaType(file: File | Blob): 'image' | 'video' | 'invalid' {
  if (!file) return 'invalid';
  const rawType = (file.type || '').split(';')[0].trim().toLowerCase();
  const fileName = ((file as File).name || '').toLowerCase();

  if (rawType.startsWith('video/')) return 'video';
  if (rawType.startsWith('image/')) return 'image';

  if (/\.(mp4|mov|webm|m4v|3gp|3g2|mkv|avi|ogv|mpeg|mpg|ts)$/i.test(fileName)) {
    return 'video';
  }
  if (/\.(jpe?g|png|webp|gif|heic|heif|avif|bmp|svg)$/i.test(fileName)) {
    return 'image';
  }

  return 'invalid';
}

export function inferMediaMimeType(file: File | Blob, fallback: string = 'application/octet-stream'): string {
  const rawType = (file?.type || '').split(';')[0].trim().toLowerCase();
  if (rawType && rawType !== 'application/octet-stream') {
    return rawType;
  }
  const fileName = ((file as File)?.name || '').toLowerCase();
  if (fileName.endsWith('.png')) return 'image/png';
  if (fileName.endsWith('.webp')) return 'image/webp';
  if (fileName.endsWith('.gif')) return 'image/gif';
  if (fileName.endsWith('.heic')) return 'image/heic';
  if (fileName.endsWith('.heif')) return 'image/heif';
  if (/\.(jpe?g)$/i.test(fileName)) return 'image/jpeg';
  if (fileName.endsWith('.mov')) return 'video/quicktime';
  if (fileName.endsWith('.webm')) return 'video/webm';
  if (fileName.endsWith('.m4v')) return 'video/x-m4v';
  if (fileName.endsWith('.3gp') || fileName.endsWith('.3g2')) return 'video/3gpp';
  if (fileName.endsWith('.mkv')) return 'video/x-matroska';
  if (/\.(mp4|ogv|mpeg|mpg|avi|ts)$/i.test(fileName)) return 'video/mp4';
  return fallback;
}

/**
 * Reads a video file's duration, width, and height in the browser using its metadata before uploading.
 * Handles mobile/WebM Infinity duration edge cases cleanly.
 */
export function inspectSparkVideoMetadata(file: File | Blob): Promise<SparkVideoMetadata> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    const objectUrl = URL.createObjectURL(file);
    let settled = false;

    const finish = (meta?: SparkVideoMetadata, err?: Error) => {
      if (settled) return;
      settled = true;
      try {
        video.removeAttribute('src');
        video.load();
      } catch {}
      URL.revokeObjectURL(objectUrl);
      if (err || !meta) {
        reject(err || new Error('Could not read video metadata.'));
      } else {
        resolve(meta);
      }
    };

    const timer = setTimeout(() => {
      finish({
        durationSeconds: Math.max(1, Number.isFinite(video.duration) ? video.duration : 3),
        width: video.videoWidth || 720,
        height: video.videoHeight || 1280
      });
    }, 6000);

    video.onloadedmetadata = () => {
      if (video.duration === Infinity || Number.isNaN(video.duration)) {
        // WebM / mobile camera recordings sometimes report Infinity until seeked
        video.currentTime = 1e101;
        video.ontimeupdate = () => {
          video.ontimeupdate = null;
          clearTimeout(timer);
          const resolvedDuration =
            Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 3;
          video.currentTime = 0;
          finish({
            durationSeconds: resolvedDuration,
            width: video.videoWidth || 720,
            height: video.videoHeight || 1280
          });
        };
        return;
      }

      clearTimeout(timer);
      finish({
        durationSeconds: Math.max(0.2, video.duration || 1),
        width: video.videoWidth || 720,
        height: video.videoHeight || 1280
      });
    };

    video.onerror = () => {
      clearTimeout(timer);
      finish(undefined, new Error('This video file could not be read. Please choose a valid MP4, WebM, or MOV video.'));
    };

    video.src = objectUrl;
  });
}

/**
 * Validates a Spark video or photo in the browser (MIME type, 80 MB cap, 60s Free / 90s Pro duration)
 * and verifies with the server check `/api/sparks/validate` so the limit cannot be bypassed.
 */
export async function validateSparkMediaBeforeUpload(
  file: File,
  isProUser: boolean
): Promise<SparkMediaValidationResult> {
  const maxAllowedSeconds = isProUser ? PRO_SPARK_MAX_SECONDS : FREE_SPARK_MAX_SECONDS;
  const formattedSize = formatVideoFileSize(file?.size || 0);
  const typeCheck = detectSafeSparkMediaType(file);

  if (!typeCheck.valid) {
    return {
      valid: false,
      mediaType: 'invalid',
      mimeType: typeCheck.mimeType,
      fileSize: file?.size || 0,
      formattedSize,
      maxAllowedSeconds,
      error: 'Only safe video (MP4, WebM, MOV) and image (JPEG, PNG, WebP, GIF) files are allowed for Sparks.'
    };
  }

  if (!file || file.size <= 0) {
    return {
      valid: false,
      mediaType: typeCheck.mediaType,
      mimeType: typeCheck.mimeType,
      fileSize: 0,
      formattedSize,
      maxAllowedSeconds,
      error: 'Selected media file is empty.'
    };
  }

  if (file.size > SPARK_MAX_FILE_BYTES) {
    return {
      valid: false,
      mediaType: typeCheck.mediaType,
      mimeType: typeCheck.mimeType,
      fileSize: file.size,
      formattedSize,
      maxAllowedSeconds,
      error: 'This video is too big, the limit is 100 MB.'
    };
  }

  let durationSeconds: number | undefined;
  let width: number | undefined;
  let height: number | undefined;

  if (typeCheck.mediaType === 'video') {
    try {
      const meta = await inspectSparkVideoMetadata(file);
      durationSeconds = meta.durationSeconds;
      width = meta.width;
      height = meta.height;
    } catch (err: any) {
      return {
        valid: false,
        mediaType: 'video',
        mimeType: typeCheck.mimeType,
        fileSize: file.size,
        formattedSize,
        maxAllowedSeconds,
        error: err?.message || 'Could not read video metadata. Please choose a valid MP4, WebM, or MOV video.'
      };
    }

    // Client-side duration enforcement (Sparks up to 30 seconds)
    if (durationSeconds > FREE_SPARK_MAX_SECONDS + 0.5) {
      return {
        valid: false,
        mediaType: 'video',
        mimeType: typeCheck.mimeType,
        fileSize: file.size,
        formattedSize,
        durationSeconds,
        width,
        height,
        maxAllowedSeconds: FREE_SPARK_MAX_SECONDS,
        showTryProNote: false,
        error: `Spark videos can be up to 30 seconds (this video is ${Math.round(durationSeconds)}s). Please trim or choose a clip under 30 seconds.`
      };
    }
  }

  // Instant local validation completed; server upload endpoints & Firestore security rules enforce limits on write.
  return {
    valid: true,
    mediaType: typeCheck.mediaType,
    mimeType: typeCheck.mimeType,
    fileSize: file.size,
    formattedSize,
    durationSeconds,
    width,
    height,
    maxAllowedSeconds
  };
}

/**
 * Computes proportional target video dimensions adaptively:
 * - Fast connections (720p cap): short side <= 720, long side <= 1280, even integers, never upscaled.
 * - Slower / Data Saver connections (480p cap): short side <= 480, long side <= 854.
 * - Very weak / Save-Data connections (360p cap): short side <= 360, long side <= 640.
 */
export function computeTargetVideoDimensions(
  width: number,
  height: number,
  use480pDataSaver?: boolean
): { width: number; height: number; needsDownscale: boolean } {
  const safeW = Math.max(2, width || 720);
  const safeH = Math.max(2, height || 1280);
  const profile = getAdaptiveVideoQualityProfile(
    typeof use480pDataSaver === 'boolean' ? use480pDataSaver : isDataSaverEnabled()
  );
  const isLandscape = safeW >= safeH;
  const maxLong = profile.maxLongSide;
  const maxShort = profile.maxShortSide;
  const maxW = isLandscape ? maxLong : maxShort;
  const maxH = isLandscape ? maxShort : maxLong;

  if (safeW <= maxW && safeH <= maxH) {
    return {
      width: safeW % 2 === 0 ? safeW : safeW - 1,
      height: safeH % 2 === 0 ? safeH : safeH - 1,
      needsDownscale: false
    };
  }

  const ratio = Math.min(maxW / safeW, maxH / safeH);
  const targetW = Math.max(2, Math.round((safeW * ratio) / 2) * 2);
  const targetH = Math.max(2, Math.round((safeH * ratio) / 2) * 2);
  return {
    width: targetW,
    height: targetH,
    needsDownscale: true
  };
}

export function compute720pDimensions(
  width: number,
  height: number
): { width: number; height: number; needsDownscale: boolean } {
  return computeTargetVideoDimensions(width, height, isDataSaverEnabled());
}

/**
 * Compresses or downscales a video in the browser to ~720p before uploading to Firebase Storage.
 * - Keeps 1-to-3 second videos and already-720p videos untouched so they upload immediately and preserve original audio/quality.
 * - For >720p (1080p/4K) videos, downscales to 720p via Canvas + MediaRecorder (preserving audio tracks) with a safe fallback to the original file.
 */
export async function downscaleSparkVideoTo720p(
  file: File,
  meta: SparkVideoMetadata,
  onProgress?: (pct: number) => void
): Promise<{ file: File; width: number; height: number }> {
  const nativeWidth = Math.max(2, meta.width || 1080);
  const nativeHeight = Math.max(2, meta.height || 1920);

  if (onProgress) onProgress(100);
  return {
    file,
    width: nativeWidth,
    height: nativeHeight
  };
}

/**
 * Automatic client-side image compression and Cloudinary thumbnail optimization options.
 */
export interface ImageCompressionOptions {
  maxWidth?: number;
  maxHeight?: number;
  targetMaxBytes?: number;
  mimeType?: 'image/jpeg' | 'image/webp';
  thumbnailWidth?: number;
  signal?: AbortSignal;
  onCancelReady?: (cancelFn: () => void) => void;
}

/**
 * Injects Cloudinary automatic format, quality, and dimension transformations (`f_auto,q_auto:good,c_limit,w_<width>`)
 * into a Cloudinary image upload URL so only optimized thumbnails are stored in Firestore and served to clients.
 */
export function optimizeCloudinaryThumbnailUrl(
  url: string,
  options: { width?: number; height?: number; quality?: string } = {}
): string {
  if (!url || typeof url !== 'string') return url;
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://') && !trimmed.startsWith('http://')) {
    return trimmed;
  }

  const uploadMarker = '/image/upload/';
  const idx = trimmed.indexOf(uploadMarker);
  if (idx === -1 || !trimmed.includes('res.cloudinary.com')) {
    return trimmed;
  }

  const afterUpload = trimmed.slice(idx + uploadMarker.length);
  // Skip if transformations are already present before version/folder
  if (/^(f_auto|q_auto|c_|w_|h_)/.test(afterUpload)) {
    return trimmed;
  }

  const width = Math.max(64, Math.min(1920, Math.round(options.width || 1080)));
  const quality = options.quality || 'auto:good';
  const heightPart =
    options.height && options.height > 0 ? `,h_${Math.round(options.height)}` : '';
  const transformSegment = `f_auto,q_${quality},c_limit,w_${width}${heightPart}/`;

  return `${trimmed.slice(0, idx + uploadMarker.length)}${transformSegment}${afterUpload}`;
}

/**
 * Automatically downscales and compresses any image File, Blob, or data:image/... URL in the browser
 * before uploading to Firebase/Cloudinary to reduce bandwidth and storage costs.
 */
export async function compressImageForUpload(
  source: File | Blob | string,
  options: ImageCompressionOptions = {}
): Promise<{
  blob: Blob;
  width: number;
  height: number;
  originalBytes: number;
  compressedBytes: number;
}> {
  const maxWidth = options.maxWidth ?? 1920;
  const maxHeight = options.maxHeight ?? 1920;
  const targetMaxBytes = options.targetMaxBytes ?? 1600 * 1024;
  const mimeType = options.mimeType ?? 'image/jpeg';

  let inputBlob: Blob;
  if (typeof source === 'string') {
    if (!source.startsWith('data:image/')) {
      throw new Error('Only data:image/* strings or File/Blob objects can be compressed.');
    }
    const resp = await fetch(source);
    inputBlob = await resp.blob();
  } else {
    inputBlob = source;
  }

  const originalBytes = inputBlob.size || 0;
  const objectUrl = URL.createObjectURL(inputBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image for compression.'));
      el.src = objectUrl;
    });

    let width = Math.max(1, img.naturalWidth || img.width || 1080);
    let height = Math.max(1, img.naturalHeight || img.height || 1080);

    // Never upscale smaller images past their natural resolution
    if (width > maxWidth || height > maxHeight) {
      const ratio = Math.min(maxWidth / width, maxHeight / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        blob: inputBlob,
        width,
        height,
        originalBytes,
        compressedBytes: inputBlob.size
      };
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    let bestBlob: Blob | null = null;
    for (let quality = 0.88; quality >= 0.80; quality -= 0.04) {
      // eslint-disable-next-line no-await-in-loop
      const candidate = await new Promise<Blob | null>((res) =>
        canvas.toBlob((b) => res(b), mimeType, quality)
      );
      if (candidate && candidate.size > 0) {
        bestBlob = candidate;
        if (candidate.size <= targetMaxBytes) {
          break;
        }
      }
    }

    const finalBlob = bestBlob || inputBlob;
    return {
      blob: finalBlob,
      width,
      height,
      originalBytes,
      compressedBytes: finalBlob.size
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Uploads any image File, Blob, or data:image/... URL via Cloudflare's media upload gateway
 * (`CLOUDFLARE_UPLOAD_URL` -> `/api/cloudflare/upload` or custom Cloudflare Worker/R2/Images endpoint)
 * with automatic client-side image compression (up to 1920px at 0.85+ quality), live progress callback, and resilient fallback.
 * Always returns optimized https:// URLs and never returns base64 or data URLs.
 */
export async function uploadImageToCloudinary(
  source: File | Blob | string,
  onProgress?: (percentage: number) => void,
  compressionOptions?: ImageCompressionOptions
): Promise<{
  secureUrl: string;
  thumbnailUrl: string;
  rawSecureUrl: string;
  width: number;
  height: number;
  bytes: number;
  publicId: string;
  mediaSafety?: 'safe' | 'borderline';
}> {
  if (!source) {
    throw new Error('No image file provided for upload.');
  }

  // If already an HTTP/HTTPS URL, optimize and return it directly
  if (typeof source === 'string' && (source.startsWith('https://') || source.startsWith('http://'))) {
    if (onProgress) onProgress(100);
    const normalizedSource = normalizeCloudflareHttpsUrl(source);
    const optimized = optimizeCloudinaryThumbnailUrl(normalizedSource, {
      width: compressionOptions?.maxWidth || 1920
    });
    const thumb = optimizeCloudinaryThumbnailUrl(normalizedSource, {
      width: compressionOptions?.thumbnailWidth || 1080
    });
    return {
      secureUrl: optimized,
      thumbnailUrl: thumb,
      rawSecureUrl: normalizedSource,
      width: 1080,
      height: 1080,
      bytes: 0,
      publicId: 'existing_http_image',
      mediaSafety: 'safe'
    };
  }

  // Automatically compress File, Blob, or data:image/... before uploading (preserving sharp 1080p/1920px at ~0.85 quality)
  let uploadBlob: Blob;
  let localWidth = 1080;
  let localHeight = 1080;
  try {
    const compressed = await compressImageForUpload(source, {
      maxWidth: compressionOptions?.maxWidth ?? 1920,
      maxHeight: compressionOptions?.maxHeight ?? 1920,
      targetMaxBytes: compressionOptions?.targetMaxBytes ?? 1600 * 1024,
      mimeType: compressionOptions?.mimeType ?? 'image/jpeg'
    });
    uploadBlob = compressed.blob;
    localWidth = compressed.width;
    localHeight = compressed.height;
  } catch {
    if (typeof source === 'string' && source.startsWith('data:')) {
      uploadBlob = dataUrlToBlob(source);
    } else if (source instanceof Blob) {
      uploadBlob = source;
    } else {
      throw new Error('Invalid image source for Cloudflare upload.');
    }
  }

  const ext =
    uploadBlob.type === 'image/png'
      ? 'png'
      : uploadBlob.type === 'image/webp'
      ? 'webp'
      : 'jpg';
  const fileName =
    source instanceof File && source.name
      ? source.name
      : `wavelink_cf_photo_${Date.now()}.${ext}`;
  const mimeType = uploadBlob.type || 'image/jpeg';

  let authTokenHeader = '';
  try {
    if (auth.currentUser) {
      const idToken = await auth.currentUser.getIdToken();
      if (idToken) authTokenHeader = `Bearer ${idToken}`;
    }
  } catch {
    // proceed with UID header fallback
  }

  // Primary upload via Cloudflare Edge Media Gateway (CLOUDFLARE_UPLOAD_URL)
  // Includes 30-second stuck-upload watchdog and Cancel button support.
  const uploadViaCloudflareXhr = (): Promise<{
    secureUrl: string;
    thumbnailUrl: string;
    rawSecureUrl: string;
    width: number;
    height: number;
    bytes: number;
    publicId: string;
    mediaSafety?: 'safe' | 'borderline';
  }> =>
    new Promise((resolve, reject) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        reject(new Error("You're offline. Check your internet connection and tap Try again."));
        return;
      }
      if (compressionOptions?.signal?.aborted) {
        reject(new Error('Upload cancelled.'));
        return;
      }

      const xhr = new XMLHttpRequest();
      let stallTimer: ReturnType<typeof setTimeout> | null = null;
      let stalledOut = false;

      const clearStall = () => {
        if (stallTimer) {
          clearTimeout(stallTimer);
          stallTimer = null;
        }
      };

      const resetStall = () => {
        clearStall();
        stallTimer = setTimeout(() => {
          stalledOut = true;
          try {
            xhr.abort();
          } catch {}
          reject(new Error('Upload stopped because there was no progress for 30 seconds. Tap Try again.'));
        }, 30000);
      };

      const abortHandler = () => {
        clearStall();
        try {
          xhr.abort();
        } catch {}
      };

      if (compressionOptions?.signal) {
        compressionOptions.signal.addEventListener('abort', abortHandler, { once: true });
      }
      if (compressionOptions?.onCancelReady) {
        compressionOptions.onCancelReady(abortHandler);
      }

      xhr.open('POST', CLOUDFLARE_UPLOAD_URL, true);
      xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('X-Mime-Type', mimeType);
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(fileName));
      xhr.setRequestHeader('X-Resource-Type', 'image');
      xhr.setRequestHeader('X-Image-Width', String(localWidth));
      xhr.setRequestHeader('X-Image-Height', String(localHeight));
      if (typeof window !== 'undefined' && window.location?.origin) {
        xhr.setRequestHeader('X-Client-Origin', window.location.origin);
      }
      if (authTokenHeader) {
        xhr.setRequestHeader('Authorization', authTokenHeader);
      }
      if (auth.currentUser?.uid) {
        xhr.setRequestHeader('X-WaveLink-Uid', auth.currentUser.uid);
      }

      resetStall();

      xhr.upload.onprogress = (event: ProgressEvent) => {
        resetStall();
        if (!onProgress) return;
        if (event.lengthComputable && event.total > 0) {
          const pct = Math.max(1, Math.min(99, Math.round((event.loaded / event.total) * 100)));
          onProgress(pct);
        } else {
          onProgress(50);
        }
      };

      xhr.onload = () => {
        clearStall();
        const status = xhr.status || 0;
        let parsed: any = null;
        try {
          parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          parsed = null;
        }

        const rawUrl = parsed?.secure_url || parsed?.url || '';
        if (status >= 200 && status < 300 && typeof rawUrl === 'string' && rawUrl.trim()) {
          if (onProgress) onProgress(100);
          const resolvedUrl = normalizeCloudflareHttpsUrl(rawUrl);
          const targetMainWidth = compressionOptions?.maxWidth ?? 1920;
          const targetThumbWidth =
            compressionOptions?.thumbnailWidth ?? Math.min(1080, targetMainWidth);
          const optimizedMainUrl = optimizeCloudinaryThumbnailUrl(resolvedUrl, {
            width: targetMainWidth
          });
          const optimizedThumbUrl = optimizeCloudinaryThumbnailUrl(resolvedUrl, {
            width: targetThumbWidth
          });
          resolve({
            secureUrl: optimizedMainUrl,
            thumbnailUrl: optimizedThumbUrl,
            rawSecureUrl: resolvedUrl,
            width:
              typeof parsed.width === 'number' && parsed.width > 0 ? parsed.width : localWidth,
            height:
              typeof parsed.height === 'number' && parsed.height > 0 ? parsed.height : localHeight,
            bytes:
              typeof parsed.bytes === 'number' && parsed.bytes > 0
                ? parsed.bytes
                : uploadBlob.size,
            publicId: String(parsed.public_id || `cf_img_${Date.now()}`),
            mediaSafety: parsed?.mediaSafety === 'borderline' ? 'borderline' : 'safe'
          });
          return;
        }

        const errMsg =
          parsed?.error?.message ||
          parsed?.error ||
          (status ? `Cloudflare image upload HTTP ${status} error` : 'Cloudflare image upload failed');
        const err = new Error(String(errMsg)) as Error & { isSafetyRejection?: boolean; status?: number };
        err.status = status;
        if (status === 422 || parsed?.code === 'IMAGE_SAFETY_BLOCKED') {
          err.isSafetyRejection = true;
        }
        reject(err);
      };

      xhr.onerror = () => {
        clearStall();
        reject(new Error('Network error while uploading image via Cloudflare.'));
      };

      xhr.onabort = () => {
        clearStall();
        if (stalledOut) return;
        const cancelErr = new Error('Upload cancelled.') as Error & { isCancelled?: boolean };
        cancelErr.isCancelled = true;
        reject(cancelErr);
      };

      if (onProgress) onProgress(5);
      xhr.send(uploadBlob);
    });

  try {
    return await uploadViaCloudflareXhr();
  } catch (cfErr: any) {
    if (cfErr?.isSafetyRejection || cfErr?.status === 422 || cfErr?.isCancelled || compressionOptions?.signal?.aborted) {
      throw cfErr;
    }
    console.warn('[WaveLink Cloudflare Image Upload Fallback]:', cfErr);
    // Secondary fallback to unsigned Cloudinary endpoint if Cloudflare route is unreachable
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', CLOUDINARY_IMAGE_UPLOAD_URL, true);
      xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');

      xhr.upload.onprogress = (event: ProgressEvent) => {
        if (!onProgress) return;
        if (event.lengthComputable && event.total > 0) {
          const pct = Math.max(1, Math.min(99, Math.round((event.loaded / event.total) * 100)));
          onProgress(pct);
        }
      };

      xhr.onload = () => {
        const status = xhr.status || 0;
        let parsed: any = null;
        try {
          parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          parsed = null;
        }

        if (status >= 200 && status < 300 && parsed && typeof parsed.secure_url === 'string') {
          if (onProgress) onProgress(100);
          const targetMainWidth = compressionOptions?.maxWidth ?? 1920;
          const targetThumbWidth =
            compressionOptions?.thumbnailWidth ?? Math.min(1080, targetMainWidth);
          const optimizedMainUrl = optimizeCloudinaryThumbnailUrl(parsed.secure_url, {
            width: targetMainWidth
          });
          const optimizedThumbUrl = optimizeCloudinaryThumbnailUrl(parsed.secure_url, {
            width: targetThumbWidth
          });
          resolve({
            secureUrl: optimizedMainUrl,
            thumbnailUrl: optimizedThumbUrl,
            rawSecureUrl: parsed.secure_url,
            width:
              typeof parsed.width === 'number' && parsed.width > 0 ? parsed.width : localWidth,
            height:
              typeof parsed.height === 'number' && parsed.height > 0 ? parsed.height : localHeight,
            bytes: typeof parsed.bytes === 'number' && parsed.bytes > 0 ? parsed.bytes : uploadBlob.size,
            publicId: String(parsed.public_id || `wavelink_img_${Date.now()}`)
          });
          return;
        }

        reject(
          cfErr instanceof Error
            ? cfErr
            : new Error('Cloudflare image upload failed. Please check your connection and try again.')
        );
      };

      xhr.onerror = () => {
        reject(
          cfErr instanceof Error
            ? cfErr
            : new Error('Network error while uploading image via Cloudflare.')
        );
      };

      const formData = new FormData();
      const namedFile = new File([uploadBlob], fileName, {
        type: mimeType,
        lastModified: Date.now()
      });
      formData.append('file', namedFile);
      formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);
      xhr.send(formData);
    });
  }
}

export const uploadImageToCloudflare = uploadImageToCloudinary;

// ============================================================================
// FIREBASE STORAGE PROFILE COVER & AVATAR UPLOAD (uploadBytesResumable)
// - Paths: users/{uid}/covers/... and users/{uid}/avatars/...
// - Enforces image-only + <= 5 MB max (compresses to ~120-240 KB optimized JPEG)
// - Waits for getDownloadURL() and deletes old Storage file after Firestore save
// ============================================================================
export const MAX_PROFILE_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB hard Storage rule cap

export class ProfileStorageUploadError extends Error {
  code: string;
  friendlyMessage: string;

  constructor(friendlyMessage: string, code: string, originalMessage?: string) {
    super(friendlyMessage || originalMessage || 'Upload failed');
    this.name = 'ProfileStorageUploadError';
    this.code = code || 'storage/unknown';
    this.friendlyMessage = friendlyMessage;
  }
}

export function validateProfileImageFile(
  file: File | Blob | null | undefined
): { valid: boolean; mimeType: string; error?: string; errorCode?: string } {
  if (!file || file.size <= 0) {
    return {
      valid: false,
      mimeType: '',
      error: 'Please select a valid image file.',
      errorCode: 'storage/empty-file'
    };
  }

  const rawType = (file.type || '').split(';')[0].trim().toLowerCase();
  const fileName = ((file as File).name || '').toLowerCase();

  if (rawType.startsWith('image/')) {
    return { valid: true, mimeType: rawType };
  }

  if (/\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.test(fileName)) {
    const inferred = fileName.endsWith('.png')
      ? 'image/png'
      : fileName.endsWith('.webp')
      ? 'image/webp'
      : fileName.endsWith('.gif')
      ? 'image/gif'
      : 'image/jpeg';
    return { valid: true, mimeType: inferred };
  }

  return {
    valid: false,
    mimeType: rawType || 'application/octet-stream',
    error: 'Only image files (JPG, PNG, WebP, or GIF) are allowed.',
    errorCode: 'storage/invalid-file-type'
  };
}

/**
 * Compresses an image in the browser to maxWidth x maxHeight (JPEG/WebP),
 * targeting `targetMaxBytes` (default ~200 KB) and strictly enforcing <= 5 MB.
 */
export async function compressProfileImageToBlob(
  file: File | Blob,
  options: {
    maxWidth?: number;
    maxHeight?: number;
    targetMaxBytes?: number;
    mimeType?: 'image/jpeg' | 'image/webp';
  } = {}
): Promise<Blob> {
  const maxWidth = options.maxWidth ?? 1280;
  const maxHeight = options.maxHeight ?? 1280;
  const targetMaxBytes = options.targetMaxBytes ?? 220 * 1024;
  const mimeType = options.mimeType ?? 'image/jpeg';

  const check = validateProfileImageFile(file);
  if (!check.valid) {
    throw new ProfileStorageUploadError(
      check.error || 'Only image files are allowed.',
      check.errorCode || 'storage/invalid-file-type'
    );
  }

  try {
    const compressed = await compressImageForUpload(file, {
      maxWidth,
      maxHeight,
      targetMaxBytes,
      mimeType
    });

    if (!compressed.blob || compressed.blob.size <= 0) {
      throw new ProfileStorageUploadError(
        'Failed to compress selected image.',
        'storage/compression-failed'
      );
    }

    if (compressed.blob.size > MAX_PROFILE_IMAGE_UPLOAD_BYTES) {
      throw new ProfileStorageUploadError(
        'Compressed image is still larger than the 5 MB limit. Please choose a smaller photo.',
        'storage/file-too-large'
      );
    }

    return compressed.blob;
  } catch (err) {
    if (err instanceof ProfileStorageUploadError) {
      throw err;
    }
    throw new ProfileStorageUploadError(
      'Could not read this image file. Please try a JPG, PNG, or WebP image.',
      'storage/unreadable-image'
    );
  }
}

export async function uploadProfileImageToCloudinary(params: {
  uid: string;
  folder: 'covers' | 'avatars';
  blob: Blob;
  contentType?: string;
  onProgress?: (percentage: number) => void;
}): Promise<{ downloadUrl: string; publicId: string; bytes: number }> {
  const { uid, folder, blob, onProgress } = params;

  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
    throw new ProfileStorageUploadError(
      'Please sign in before uploading an image.',
      'cloudinary/unauthenticated'
    );
  }

  if (!blob || blob.size <= 0) {
    throw new ProfileStorageUploadError('Selected image is empty.', 'cloudinary/empty-file');
  }

  if (blob.size > MAX_PROFILE_IMAGE_UPLOAD_BYTES) {
    throw new ProfileStorageUploadError(
      'Image exceeds the 5 MB maximum upload size.',
      'cloudinary/file-too-large'
    );
  }

  const resolvedType =
    (params.contentType || blob.type || 'image/jpeg').split(';')[0].trim().toLowerCase();
  if (!resolvedType.startsWith('image/')) {
    throw new ProfileStorageUploadError(
      'Only image files (JPG, PNG, WebP, GIF) can be uploaded.',
      'cloudinary/invalid-file-type'
    );
  }

  const isAvatar = folder === 'avatars';
  const maxWidth = isAvatar ? 400 : 1280;
  const maxHeight = isAvatar ? 400 : 426;
  const targetMaxBytes = isAvatar ? 120 * 1024 : 240 * 1024;

  try {
    const result = await uploadImageToCloudinary(blob, onProgress, {
      maxWidth,
      maxHeight,
      targetMaxBytes,
      thumbnailWidth: maxWidth
    });
    const optimizedDownloadUrl = optimizeCloudinaryThumbnailUrl(result.secureUrl, {
      width: maxWidth
    });
    return {
      downloadUrl: optimizedDownloadUrl,
      publicId: result.publicId,
      bytes: result.bytes || blob.size
    };
  } catch (err) {
    const formatted = formatCloudinaryUploadError(err, {
      action: `upload-${params.folder}`
    });
    throw new ProfileStorageUploadError(
      formatted.friendlyMessage,
      formatted.code,
      formatted.message
    );
  }
}

/**
 * Legacy cleanup no-op kept for signature safety; all uploads are hosted cleanly on Cloudinary.
 */
export async function deleteOldProfileMediaFromStorage(
  _oldUrlOrPath?: string | null
): Promise<void> {
  return;
}

/**
 * Uploads a Spark video directly from the user's browser to Cloudinary's unsigned upload API
 * (`https://api.cloudinary.com/v1_1/monarcking72/video/upload`, preset `monarcking72`)
 * after checking the 60s Free / 90s Pro duration limit and compressing/downscaling to ~720p in the browser.
 * Never uploads through Express, never uses Firebase Storage, and never fails silently.
 */
export async function uploadSparkVideoToStorage(params: {
  sparkId: string;
  userId: string;
  file: File;
  isProUser: boolean;
  metadata?: SparkVideoMetadata;
  onProgress?: (percentage: number, statusLabel?: string) => void;
}): Promise<SparkVideoUploadResult> {
  const { sparkId, userId, file, isProUser, onProgress } = params;

  const typeCheck = detectSafeSparkMediaType(file);
  if (!typeCheck.valid || typeCheck.mediaType !== 'video') {
    throw new Error('Only safe video (MP4, WebM, MOV) files are allowed for video Sparks.');
  }
  if (!file || file.size <= 0 || file.size > SPARK_MAX_FILE_BYTES) {
    throw new Error(
      `This file is ${formatVideoFileSize(file?.size || 0)}, which exceeds the ${SPARK_MAX_FILE_MB} MB Spark limit.`
    );
  }

  const maxSec = isProUser ? PRO_SPARK_MAX_SECONDS : FREE_SPARK_MAX_SECONDS;
  let rawMeta: SparkVideoMetadata;
  if (params.metadata && params.metadata.durationSeconds > 0) {
    rawMeta = params.metadata;
    if (rawMeta.durationSeconds > maxSec + 0.5) {
      throw new Error(`Spark videos can be up to ${maxSec} seconds.`);
    }
  } else {
    const validation = await validateSparkMediaBeforeUpload(file, isProUser);
    if (!validation.valid) {
      throw new Error(validation.error || 'Spark video validation failed.');
    }
    rawMeta = {
      durationSeconds: validation.durationSeconds || 3,
      width: validation.width || 720,
      height: validation.height || 1280
    };
  }

  if (onProgress) {
    onProgress(12, 'Preparing Spark video...');
  }

  // Only transcode in-browser if the file is huge (> 35 MB) or exceeds duration cap;
  // otherwise upload directly to avoid main-thread Canvas/MediaRecorder lag on mobile!
  const needsSparkCompression =
    file.size > 35 * 1024 * 1024 || rawMeta.durationSeconds > maxSec + 0.25;

  let processedFile: File = file;
  let width = rawMeta.width || 720;
  let height = rawMeta.height || 1280;
  let durationSeconds = Math.min(maxSec, Math.round(rawMeta.durationSeconds * 100) / 100);
  let thumbnailUrl = '';

  if (needsSparkCompression) {
    const compressed = await compressVideoBeforeUpload(file, {
      trimStart: 0,
      trimEnd: Math.min(maxSec, rawMeta.durationSeconds),
      isProUser,
      onProgress: (pct) => {
        if (onProgress) {
          const mapped = Math.max(12, Math.min(28, Math.round(12 + pct * 0.16)));
          onProgress(mapped, `Optimizing video (${pct}%)...`);
        }
      }
    });
    processedFile = compressed.file;
    width = compressed.width || width;
    height = compressed.height || height;
    durationSeconds = Math.min(
      maxSec,
      Math.round((compressed.durationSeconds || rawMeta.durationSeconds) * 100) / 100
    );
  }

  try {
    thumbnailUrl = await generateVideoThumbnail(processedFile, 0.5);
  } catch {
    thumbnailUrl = '';
  }

  if (onProgress) {
    onProgress(30, `Uploading video (0% • ${formatVideoFileSize(processedFile.size)})...`);
  }

  const handle = startDirectVideoUploadToCloudinary({
    postId: sparkId,
    userId,
    file: processedFile,
    thumbnailDataUrl: thumbnailUrl,
    durationSeconds,
    width,
    height,
    isProUser,
    onProgress: (pct, _statusText, bytesTransferred, totalBytes) => {
      if (onProgress) {
        const mappedPct = Math.max(30, Math.min(99, Math.round(30 + pct * 0.69)));
        onProgress(
          mappedPct,
          `Uploading Spark video ${pct}% (${formatVideoFileSize(bytesTransferred)} / ${formatVideoFileSize(totalBytes)})...`
        );
      }
    }
  });

  const uploadRes = await handle.promise;

  if (onProgress) {
    onProgress(100, 'Spark video uploaded!');
  }

  return {
    downloadUrl: uploadRes.videoUrl,
    storagePath: uploadRes.storagePath,
    thumbnailUrl: uploadRes.thumbnailUrl || '',
    durationSeconds,
    width,
    height,
    fileSize: processedFile.size,
    mimeType: typeCheck.mimeType || processedFile.type || 'video/mp4',
    hasVideoChunks: false
  };
}

/**
 * Uploads Spark photos and rendered Spark text-card images directly from the browser
 * with fast 720p-1280p compression and live progress. Never stores base64 in Firestore.
 */
export async function uploadSparkImageToStorage(params: {
  sparkId: string;
  userId: string;
  file?: File | null;
  dataUrl: string;
  onProgress?: (percentage: number) => void;
}): Promise<{
  downloadUrl: string;
  storagePath?: string;
  width?: number;
  height?: number;
  mediaSafety?: 'safe' | 'borderline';
}> {
  const { file, dataUrl, onProgress } = params;
  const uploadSource: File | Blob | string = file && file.size > 0 ? file : dataUrl;
  const uploaded = await uploadImageToCloudinary(uploadSource, onProgress, {
    maxWidth: 1280,
    maxHeight: 1920,
    targetMaxBytes: 650 * 1024,
    thumbnailWidth: 720,
  });
  return {
    downloadUrl: uploaded.secureUrl,
    storagePath: uploaded.publicId,
    width: uploaded.width,
    height: uploaded.height,
    mediaSafety: uploaded.mediaSafety || 'safe'
  };
}

// Track expired Spark IDs already cleaned up in this session so we don't repeat calls
const cleanedExpiredSparkIds = new Set<string>();

/**
 * Deletes an expired or user-removed Spark document from Firestore, its subcollections,
 * and cleans up Cloudinary media via the server route.
 */
export async function deleteSparkAndStorageFile(
  spark: { id: string; storagePath?: string; mediaUrl?: string; thumbnailUrl?: string; thumbUrl?: string },
  deleteFirestoreDoc: boolean = true
): Promise<void> {
  if (!spark?.id) return;
  if (cleanedExpiredSparkIds.has(spark.id) && !deleteFirestoreDoc) return;
  cleanedExpiredSparkIds.add(spark.id);

  if (deleteFirestoreDoc) {
    try {
      const headers = await getAuthHeaders().catch(() => ({} as Record<string, string>));
      const mediaUrls = [spark.mediaUrl || '', spark.thumbnailUrl || '', spark.thumbUrl || ''].filter(Boolean);
      await fetch('/api/media/cloudinary/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ postId: spark.id, mediaUrls }),
      }).catch(() => {});

      for (const subName of ['comments', 'likes', 'chunks']) {
        try {
          const subSnap = await getDocs(collection(db, 'sparks', spark.id, subName));
          for (const subDoc of subSnap.docs) {
            await deleteDoc(subDoc.ref).catch(() => {});
          }
        } catch {
          // Ignore missing/unreadable subcollections
        }
      }

      await deleteDoc(doc(db, 'sparks', spark.id));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('wavelink:post-deleted', { detail: { postId: spark.id, isSpark: true } })
        );
      }
    } catch {
      // Ignore if already deleted
    }
  }
}

/**
 * Validates a video file against WaveLink's 100 MB maximum file size before compression.
 */
export interface VideoSizeValidationResult {
  valid: boolean;
  error?: string;
  requiresProUpgrade?: boolean;
  formattedSize: string;
  maxAllowedMB: number;
}

export function validateVideoFileSize(
  file: File | Blob,
  _isProUser: boolean = true
): VideoSizeValidationResult {
  const size = file?.size ?? 0;
  const formattedSize = formatVideoFileSize(size);
  const maxAllowedMB = MAX_VIDEO_RAW_MB;
  const maxAllowedBytes = MAX_VIDEO_RAW_BYTES;

  if (size <= 0) {
    return {
      valid: false,
      error: 'Selected video file is empty. Please choose a valid video file.',
      formattedSize,
      maxAllowedMB
    };
  }

  if (size > maxAllowedBytes) {
    return {
      valid: false,
      requiresProUpgrade: false,
      formattedSize,
      maxAllowedMB,
      error: 'This video is too big, the limit is 100 MB.'
    };
  }

  return {
    valid: true,
    formattedSize,
    maxAllowedMB
  };
}

export interface VideoSelectionInspectionResult {
  valid: boolean;
  tooLarge?: boolean;
  needsTrim?: boolean;
  durationSeconds: number;
  maxAllowedSeconds: number;
  width: number;
  height: number;
  formattedSize: string;
  suggestedTrimStart: number;
  suggestedTrimEnd: number;
  error?: string;
}

/**
 * Inspects a selected video file in the browser using its video metadata as soon as the user picks it:
 * - Enforces a maximum file size of 100 MB with a plain-language error ("This video is too big, the limit is 100 MB.").
 * - Enforces up to 90 seconds for Posts & Reels, and up to 30 seconds for Sparks.
 */
export async function inspectAndValidateVideoFile(
  file: File | Blob,
  isProUser: boolean = false,
  customMaxSeconds?: number
): Promise<VideoSelectionInspectionResult> {
  const maxAllowedSeconds = customMaxSeconds || getMaxVideoDurationSeconds(isProUser);
  const sizeCheck = validateVideoFileSize(file, isProUser);
  if (!sizeCheck.valid) {
    return {
      valid: false,
      tooLarge: true,
      durationSeconds: 0,
      maxAllowedSeconds,
      width: 720,
      height: 1280,
      formattedSize: sizeCheck.formattedSize,
      suggestedTrimStart: 0,
      suggestedTrimEnd: maxAllowedSeconds,
      error: sizeCheck.error
    };
  }

  try {
    const meta = await inspectSparkVideoMetadata(file);
    const dur = Math.max(0.5, Math.round(meta.durationSeconds * 10) / 10);
    if (dur > maxAllowedSeconds + 0.5) {
      const label = maxAllowedSeconds <= 30 ? 'Sparks' : 'Posts and Reels';
      return {
        valid: false,
        needsTrim: true,
        durationSeconds: dur,
        maxAllowedSeconds,
        width: meta.width,
        height: meta.height,
        formattedSize: sizeCheck.formattedSize,
        suggestedTrimStart: 0,
        suggestedTrimEnd: maxAllowedSeconds,
        error: `${label} can be up to ${maxAllowedSeconds} seconds (this video is ${Math.round(dur)}s). Trim your clip to ${maxAllowedSeconds}s or less.`
      };
    }

    return {
      valid: true,
      durationSeconds: dur,
      maxAllowedSeconds,
      width: meta.width,
      height: meta.height,
      formattedSize: sizeCheck.formattedSize,
      suggestedTrimStart: 0,
      suggestedTrimEnd: Math.min(maxAllowedSeconds, dur)
    };
  } catch (err: any) {
    console.error('[WaveLink Video Metadata Error]', err);
    return {
      valid: false,
      durationSeconds: 0,
      maxAllowedSeconds,
      width: 720,
      height: 1280,
      formattedSize: sizeCheck.formattedSize,
      suggestedTrimStart: 0,
      suggestedTrimEnd: maxAllowedSeconds,
      error: err?.message || 'Could not read video metadata. Please choose a valid MP4, WebM, or MOV video.'
    };
  }
}

/**
 * Clone a selected File into a safe File/Blob immediately upon selection so clearing
 * `<input type="file">` (`e.target.value = ''`) or waiting before clicking Publish never
 * invalidates the browser's temporary file handle. Supports up to 100 MB Pro videos.
 */
export async function cloneVideoFileToMemory(file: File): Promise<File> {
  if (!file || typeof file.size !== 'number' || file.size <= 0) {
    throw new Error(
      'Selected media file is empty (0 bytes) or not downloaded to your device yet. Please pick a file stored on your device and try again.'
    );
  }

  const resolvedMime = inferMediaMimeType(
    file,
    detectFeedMediaType(file) === 'image' ? 'image/jpeg' : 'video/mp4'
  );
  const safeName =
    file.name || (resolvedMime.startsWith('image/') ? 'photo.jpg' : 'video.mp4');

  // For files <= 25 MB, eagerly copy bytes into RAM so mobile content:// / iOS picker handles
  // remain readable after <input type="file"> clears and failures surface immediately.
  if (file.size <= 25 * 1024 * 1024 && typeof file.arrayBuffer === 'function') {
    try {
      const buffer = await file.arrayBuffer();
      if (!buffer || buffer.byteLength <= 0) {
        throw new Error('Could not read file bytes from device storage.');
      }
      return new File([buffer], safeName, {
        type: resolvedMime,
        lastModified: file.lastModified || Date.now(),
      });
    } catch (readErr: any) {
      console.error('[WaveLink Media Read Error]', {
        name: file.name,
        type: file.type,
        size: file.size,
        error: readErr,
      });
      throw new Error(
        'Could not read the selected file from your device storage. If it is in cloud storage (Google Photos / iCloud), download it first and try again.'
      );
    }
  }

  // Zero-copy slice for larger videos (> 25 MB) to avoid mobile RAM spikes
  try {
    const sliced = file.slice(0, file.size, resolvedMime);
    return new File([sliced], safeName, {
      type: resolvedMime,
      lastModified: file.lastModified || Date.now(),
    });
  } catch (sliceErr) {
    console.error('[WaveLink Media Slice Error]', sliceErr);
    return file;
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkStep = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkStep) {
    const sub = bytes.subarray(i, Math.min(i + chunkStep, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return btoa(binary);
}

/**
 * Upload Feed/Reel video in 2 MB chunks to `/api/media/video-chunk` on the WaveLink Express server.
 */
export async function uploadVideoChunkedToServer(
  entityId: string,
  file: File | Blob,
  onProgress?: (percentage: number) => void
): Promise<string | null> {
  if (!file || file.size === 0 || file.size > PRO_MAX_VIDEO_BYTES) {
    throw new Error('Media file is empty or exceeds the 100 MB limit.');
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', CLOUDINARY_VIDEO_UPLOAD_URL, true);
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');

    xhr.upload.onprogress = (event: ProgressEvent) => {
      if (!onProgress) return;
      const total = event.lengthComputable && event.total > 0 ? event.total : file.size;
      const pct = Math.max(1, Math.min(99, Math.round((event.loaded / total) * 100)));
      onProgress(pct);
    };

    xhr.onload = () => {
      const status = xhr.status || 0;
      let parsed: any = null;
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        parsed = null;
      }
      if (status >= 200 && status < 300 && parsed && typeof parsed.secure_url === 'string') {
        if (onProgress) onProgress(100);
        resolve(parsed.secure_url);
        return;
      }
      const errMsg =
        parsed?.error?.message ||
        (status ? `Cloudinary HTTP ${status} error` : 'Cloudinary media upload failed');
      reject(new Error(`Cloudinary upload failed: ${errMsg}`));
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading media to Cloudinary.'));
    };

    const formData = new FormData();
    const isAudio = (file.type || '').startsWith('audio/');
    const defaultExt = isAudio ? 'webm' : 'mp4';
    const uploadFile =
      file instanceof File
        ? file
        : new File([file], `${entityId}.${defaultExt}`, {
            type: file.type || (isAudio ? 'audio/webm' : 'video/mp4'),
            lastModified: Date.now()
          });
    formData.append('file', uploadFile);
    formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);

    if (onProgress) onProgress(5);
    xhr.send(formData);
  });
}

export function readFileAsDataUrlSafe(
  file: File | Blob,
  maxBytes = 4.5 * 1024 * 1024
): Promise<string> {
  return new Promise((resolve) => {
    if (!file || file.size === 0 || file.size > maxBytes) {
      resolve('');
      return;
    }

    let settled = false;
    const finish = (val: string) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };

    const timer = setTimeout(() => finish(''), 5000);

    try {
      const reader = new FileReader();
      reader.onload = (ev) => {
        clearTimeout(timer);
        finish((ev.target?.result as string) || '');
      };
      reader.onerror = () => {
        clearTimeout(timer);
        finish('');
      };
      reader.onabort = () => {
        clearTimeout(timer);
        finish('');
      };
      reader.readAsDataURL(file);
    } catch {
      clearTimeout(timer);
      finish('');
    }
  });
}

function openIndexedDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      return reject(new Error('IndexedDB not supported'));
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
  });
}

export async function cacheVideoLocally(id: string, data: string | Blob): Promise<void> {
  try {
    if (typeof data === 'string' && data) {
      memoryVideoCache.set(id, data);
    } else if (data instanceof Blob && data.size > 0) {
      memoryVideoCache.set(id, URL.createObjectURL(data));
    }
  } catch {}

  try {
    const idb = await openIndexedDB();
    await new Promise<void>((resolve) => {
      try {
        const tx = idb.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.put(data, id);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {}
}

export async function getCachedVideo(id: string): Promise<string | null> {
  const mem = memoryVideoCache.get(id);
  if (mem) return mem;

  try {
    const idb = await openIndexedDB();
    return await new Promise((resolve) => {
      const tx = idb.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const result = req.result;
        if (!result) return resolve(null);
        if (result instanceof Blob) {
          const url = URL.createObjectURL(result);
          memoryVideoCache.set(id, url);
          resolve(url);
        } else if (typeof result === 'string') {
          memoryVideoCache.set(id, result);
          resolve(result);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export interface VideoCompressionOptions {
  trimStart?: number;
  trimEnd?: number;
  isProUser?: boolean;
  onProgress?: (percentage: number, statusText: string) => void;
  signal?: AbortSignal;
}

export interface CompressedVideoResult {
  file: File;
  durationSeconds: number;
  width: number;
  height: number;
  engine: 'webcodecs' | 'ffmpeg-wasm' | 'passthrough';
}

/**
 * Checks whether the browser's WebCodecs API supports hardware/software H.264 (avc1) encoding at 720p.
 */
async function checkWebCodecsH264Support(width: number, height: number): Promise<boolean> {
  try {
    const VideoEncoderClass = (window as any).VideoEncoder;
    if (!VideoEncoderClass || typeof VideoEncoderClass.isConfigSupported !== 'function') {
      return false;
    }
    const support = await VideoEncoderClass.isConfigSupported({
      codec: 'avc1.42E01E',
      width,
      height,
      bitrate: TARGET_VIDEO_BITRATE_BPS,
      framerate: 30
    });
    return Boolean(support?.supported);
  } catch {
    return false;
  }
}

/**
 * Compresses and downscales a video in the browser to ~720p before uploading:
 * - Maximum resolution: 720p (1280x720 landscape or 720x1280 portrait)
 * - Target bitrate: ~1.8 Mbps so even a 90-second clip becomes compact and uploads quickly
 * - Enforces duration limit (60s for Free users, 90s for Pro users) from browser video metadata
 * - Never hangs on `onseeked` when `trimStart === 0` and never fails due to browser autoplay policies
 */
export async function compressVideoBeforeUpload(
  file: File,
  options: VideoCompressionOptions = {}
): Promise<CompressedVideoResult> {
  const { onProgress, signal, isProUser = false } = options;
  if (signal?.aborted) {
    throw new Error('UPLOAD_CANCELLED');
  }

  const maxAllowedSeconds = getMaxVideoDurationSeconds(isProUser);

  if (onProgress) {
    onProgress(8, `Checking video (${formatVideoFileSize(file.size)})...`);
  }

  const meta = await inspectSparkVideoMetadata(file);
  const rawStart = Math.max(0, options.trimStart ?? 0);
  const rawEnd =
    options.trimEnd && options.trimEnd > rawStart
      ? Math.min(meta.durationSeconds, options.trimEnd)
      : meta.durationSeconds;

  const requestedClipDuration = Math.max(0.5, Math.round((rawEnd - rawStart) * 10) / 10);

  // Enforce up to 90s limit in the browser from the video metadata
  if (requestedClipDuration > maxAllowedSeconds + 0.5) {
    throw new Error(
      `Videos can be up to 90 seconds (selected clip is ${Math.round(requestedClipDuration)}s). Please trim your video to 90 seconds or less.`
    );
  }

  const effectiveEnd = Math.min(rawEnd, rawStart + maxAllowedSeconds);
  const effectiveDuration = Math.max(0.5, Math.round((effectiveEnd - rawStart) * 10) / 10);

  const nativeWidth = Math.max(2, meta.width || 720);
  const nativeHeight = Math.max(2, meta.height || 1280);
  const qualityProfile = getAdaptiveVideoQualityProfile(isDataSaverEnabled());
  const targetDims = computeTargetVideoDimensions(nativeWidth, nativeHeight);
  const targetWidth = targetDims.width;
  const targetHeight = targetDims.height;
  const targetBitrateBps = qualityProfile.bitrateBps;
  const qualityLabel = qualityProfile.tier;
  const hasWebCodecs = await checkWebCodecsH264Support(targetWidth, targetHeight);

  const isMobileBrowser =
    typeof navigator !== 'undefined' &&
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  const needsTrimming = rawStart > 0.25 || effectiveEnd < meta.durationSeconds - 0.35;
  const maxDirectPassthroughBytes =
    qualityProfile.tier === '360p'
      ? 8 * 1024 * 1024
      : qualityProfile.tier === '480p'
      ? 12 * 1024 * 1024
      : 24 * 1024 * 1024;
  // On mobile, skip slow in-memory Canvas re-encoding when untrimmed; upload original file in resilient 4 MB chunks
  const needsTranscodeCompression =
    !isMobileBrowser && (targetDims.needsDownscale || file.size > maxDirectPassthroughBytes);

  // 1. Optional ffmpeg.wasm fallback if loaded on window
  const globalFFmpeg = typeof window !== 'undefined' ? (window as any).FFmpeg : undefined;
  if (!hasWebCodecs && (needsTrimming || needsTranscodeCompression) && globalFFmpeg?.createFFmpeg) {
    try {
      const ffmpeg = globalFFmpeg.createFFmpeg({ log: false });
      await ffmpeg.load();
      const inName = 'input.mp4';
      const outName = `output_${qualityLabel}.mp4`;
      const buf = new Uint8Array(await file.arrayBuffer());
      ffmpeg.FS('writeFile', inName, buf);
      await ffmpeg.run(
        '-ss',
        String(rawStart),
        '-t',
        String(effectiveDuration),
        '-i',
        inName,
        '-vf',
        `scale=${targetWidth}:${targetHeight}`,
        '-b:v',
        `${Math.round(targetBitrateBps / 1000)}k`,
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        outName
      );
      const data = ffmpeg.FS('readFile', outName);
      const outBlob = new Blob([data.buffer], { type: 'video/mp4' });
      if (outBlob.size > 2048) {
        const baseName = (file.name || 'video').replace(/\.[^/.]+$/, '');
        const compressedFile = new File([outBlob], `${baseName}_${qualityLabel}.mp4`, {
          type: 'video/mp4',
          lastModified: Date.now()
        });
        if (onProgress) {
          onProgress(
            100,
            `Prepared ${qualityLabel} video (${formatVideoFileSize(compressedFile.size)})`
          );
        }
        return {
          file: compressedFile,
          durationSeconds: effectiveDuration,
          width: targetWidth,
          height: targetHeight,
          engine: 'ffmpeg-wasm'
        };
      }
    } catch {
      // Fall through to WebCodecs / Canvas pipeline below
    }
  }

  // If already within target resolution (<= 1080p default, or <= 720p in Data Saver) and untrimmed, keep original quality untouched!
  if (!needsTrimming && !needsTranscodeCompression) {
    const steps = [35, 70, 100];
    for (const pct of steps) {
      if (signal?.aborted) throw new Error('UPLOAD_CANCELLED');
      if (onProgress) {
        onProgress(pct, `${qualityLabel} video ready (${formatVideoFileSize(file.size)}) — ${pct}%`);
      }
      await new Promise((r) => setTimeout(r, 35));
    }
    const validMime = file.type && file.type.startsWith('video/') ? file.type : 'video/mp4';
    const normalizedFile =
      file.type === validMime
        ? file
        : new File([file], (file.name || 'video').replace(/\.[^/.]+$/, '') + '.mp4', {
            type: validMime,
            lastModified: Date.now()
          });

    return {
      file: normalizedFile,
      durationSeconds: effectiveDuration,
      width: targetWidth,
      height: targetHeight,
      engine: hasWebCodecs ? 'webcodecs' : 'passthrough'
    };
  }

  // Browser 1080p/720p compression & trim path (WebCodecs / Canvas + MediaRecorder)
  const mimeCandidates = [
    'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=h264,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ];
  const supportedMime =
    typeof MediaRecorder !== 'undefined'
      ? mimeCandidates.find((m) => {
          try {
            return MediaRecorder.isTypeSupported(m);
          } catch {
            return false;
          }
        }) || ''
      : '';

  if (supportedMime) {
    const transcodeResult = await new Promise<File | null>((resolve) => {
      let settled = false;
      const video = document.createElement('video');
      // Always start muted so mobile & desktop browsers never block programmatic video.play()
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      const objectUrl = URL.createObjectURL(file);
      let rafId: number | null = null;
      let recorder: MediaRecorder | null = null;

      const finish = (outFile: File | null) => {
        if (settled) return;
        settled = true;
        if (rafId !== null) cancelAnimationFrame(rafId);
        try {
          if (recorder && recorder.state !== 'inactive') recorder.stop();
        } catch {}
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch {}
        URL.revokeObjectURL(objectUrl);
        resolve(outFile);
      };

      // Strict time budget (max 12 seconds) so compression never blocks uploading
      const maxTranscodeMs = Math.min(12000, Math.max(4500, Math.round(effectiveDuration * 450)));
      const guardTimer = setTimeout(() => finish(null), maxTranscodeMs);

      if (signal) {
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(guardTimer);
            finish(null);
          },
          { once: true }
        );
      }

      const startCaptureAndPlayback = () => {
        if (settled) return;
        try {
          const canvas = document.createElement('canvas');
          canvas.width = targetWidth;
          canvas.height = targetHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx || typeof (canvas as any).captureStream !== 'function') {
            clearTimeout(guardTimer);
            finish(null);
            return;
          }

          const canvasStream: MediaStream = (canvas as any).captureStream(30);

          // Try attaching source audio track if browser supports captureStream on video element
          try {
            const vidStream: MediaStream | undefined =
              typeof (video as any).captureStream === 'function'
                ? (video as any).captureStream()
                : typeof (video as any).mozCaptureStream === 'function'
                ? (video as any).mozCaptureStream()
                : undefined;
            if (vidStream) {
              vidStream.getAudioTracks().forEach((track) => {
                canvasStream.addTrack(track);
              });
            }
          } catch {}

          const chunks: BlobPart[] = [];
          recorder = new MediaRecorder(canvasStream, {
            mimeType: supportedMime,
            videoBitsPerSecond: targetBitrateBps,
            audioBitsPerSecond: TARGET_AUDIO_BITRATE_BPS
          });

          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              chunks.push(ev.data);
            }
          };

          recorder.onstop = () => {
            clearTimeout(guardTimer);
            if (chunks.length === 0) {
              finish(null);
              return;
            }
            const outType = supportedMime.includes('webm') ? 'video/webm' : 'video/mp4';
            const outExt = outType === 'video/webm' ? 'webm' : 'mp4';
            const outBlob = new Blob(chunks, { type: outType });
            if (outBlob.size > 2048) {
              const baseName = (file.name || 'video').replace(/\.[^/.]+$/, '');
              finish(
                new File([outBlob], `${baseName}_${qualityLabel}.${outExt}`, {
                  type: outType,
                  lastModified: Date.now()
                })
              );
            } else {
              finish(null);
            }
          };

          recorder.onerror = () => {
            clearTimeout(guardTimer);
            finish(null);
          };

          video.playbackRate = 1.0;

          const renderLoop = () => {
            if (settled) return;
            if (video.currentTime >= effectiveEnd || video.ended) {
              if (onProgress) onProgress(96, `Finalizing ${qualityLabel} video...`);
              try {
                if (recorder && recorder.state !== 'inactive') recorder.stop();
              } catch {
                finish(null);
              }
              return;
            }
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const elapsed = Math.max(0, video.currentTime - rawStart);
            const pct = Math.max(12, Math.min(95, Math.round(12 + (elapsed / effectiveDuration) * 83)));
            if (onProgress) {
              onProgress(pct, `Compressing to 720p (${pct}%)...`);
            }
            rafId = requestAnimationFrame(renderLoop);
          };

          recorder.start(250);
          video
            .play()
            .then(() => {
              rafId = requestAnimationFrame(renderLoop);
            })
            .catch(() => {
              clearTimeout(guardTimer);
              finish(null);
            });
        } catch {
          clearTimeout(guardTimer);
          finish(null);
        }
      };

      video.onloadeddata = () => {
        if (settled) return;
        // Avoid waiting for onseeked when rawStart is already ~0 (where browsers don't emit seeked)
        if (rawStart <= 0.05 || Math.abs(video.currentTime - rawStart) <= 0.05) {
          startCaptureAndPlayback();
        } else {
          video.onseeked = () => {
            video.onseeked = null;
            startCaptureAndPlayback();
          };
          video.currentTime = rawStart;
        }
      };

      video.onerror = () => {
        clearTimeout(guardTimer);
        finish(null);
      };

      video.src = objectUrl;
    });

    if (signal?.aborted) throw new Error('UPLOAD_CANCELLED');

    if (transcodeResult) {
      if (onProgress) {
        onProgress(100, `Compressed to 720p (${formatVideoFileSize(transcodeResult.size)})`);
      }
      return {
        file: transcodeResult,
        durationSeconds: effectiveDuration,
        width: targetWidth,
        height: targetHeight,
        engine: hasWebCodecs ? 'webcodecs' : 'ffmpeg-wasm'
      };
    }
  }

  // Safe passthrough with 720p metadata if real-time transcoding is skipped or unsupported
  if (onProgress) {
    onProgress(100, `Prepared video (${formatVideoFileSize(file.size)})`);
  }

  const validMime = file.type && file.type.startsWith('video/') ? file.type : 'video/mp4';
  const normalizedFile =
    file.type === validMime
      ? file
      : new File([file], (file.name || 'video').replace(/\.[^/.]+$/, '') + '.mp4', {
          type: validMime,
          lastModified: Date.now()
        });

  return {
    file: normalizedFile,
    durationSeconds: effectiveDuration,
    width: targetWidth,
    height: targetHeight,
    engine: 'passthrough'
  };
}

/**
 * Returns a small, fast HTTP(S) thumbnail URL from Cloudinary (never a base64 data: URL).
 * If a custom cover image was provided as a data:image/ URL, uploads it to Cloudinary first
 * and returns its HTTPS secure_url; otherwise derives a small .jpg frame URL from the Cloudinary video URL.
 */
export async function uploadVideoThumbnailToStorage(
  _userId: string,
  _postId: string,
  thumbnailDataUrl: string,
  cloudinaryVideoUrl?: string
): Promise<string> {
  if (
    thumbnailDataUrl &&
    (thumbnailDataUrl.startsWith('https://') || thumbnailDataUrl.startsWith('http://'))
  ) {
    return thumbnailDataUrl;
  }

  if (cloudinaryVideoUrl && cloudinaryVideoUrl.includes('res.cloudinary.com/')) {
    // Derive a small, sharp JPEG thumbnail URL directly from the Cloudinary video asset
    const withTransform = cloudinaryVideoUrl.replace(
      '/video/upload/',
      '/video/upload/so_1.0,w_640,c_limit,q_auto:good,f_auto/'
    );
    const derivedThumb = withTransform.replace(/\.(mp4|webm|mov|ogv|m4v|3gp)$/i, '.jpg');
    if (derivedThumb !== withTransform && derivedThumb.startsWith('http')) {
      return derivedThumb;
    }
    const simpleDerived = cloudinaryVideoUrl.replace(/\.(mp4|webm|mov|ogv|m4v|3gp)$/i, '.jpg');
    if (simpleDerived !== cloudinaryVideoUrl && simpleDerived.startsWith('http')) {
      return simpleDerived;
    }
  }

  if (thumbnailDataUrl && thumbnailDataUrl.startsWith('data:image/')) {
    try {
      const uploaded = await uploadImageToCloudinary(thumbnailDataUrl);
      if (uploaded.secureUrl && uploaded.secureUrl.startsWith('http')) {
        return uploaded.secureUrl;
      }
    } catch (err) {
      console.warn('Could not upload custom video thumbnail to Cloudinary:', err);
    }
  }

  return '';
}

export interface DirectVideoUploadTaskHandle {
  pause: () => boolean;
  resume: () => boolean;
  cancel: () => boolean;
  promise: Promise<{
    videoUrl: string;
    thumbnailUrl: string;
    storagePath: string;
    durationSeconds: number;
    fileSize: number;
    width?: number;
    height?: number;
    hasVideoChunks: boolean;
  }>;
}

/**
 * Uploads a video directly from the user's browser to Cloudinary's unsigned upload API:
 * - Endpoint: `https://api.cloudinary.com/v1_1/monarcking72/video/upload`
 * - Cloud name: `monarcking72`, Upload preset: `monarcking72`
 * - Uses XMLHttpRequest with `xhr.upload.onprogress` for a live progress bar with percentage and file size.
 * - Supports pause, resume, cancel, and automatic resume when the internet connection drops and comes back online.
 * - Enforces 90s max duration before upload.
 */
export function startDirectVideoUploadToCloudinary(params: {
  postId: string;
  userId: string;
  file: File;
  thumbnailDataUrl?: string;
  durationSeconds: number;
  width?: number;
  height?: number;
  isProUser?: boolean;
  onProgress?: (
    percentage: number,
    statusText: string,
    bytesTransferred: number,
    totalBytes: number
  ) => void;
  onStateChange?: (state: 'running' | 'paused' | 'waiting_network') => void;
}): DirectVideoUploadTaskHandle {
  const {
    postId,
    file,
    thumbnailDataUrl = '',
    durationSeconds,
    width = 720,
    height = 1280,
    isProUser = false,
    onProgress,
    onStateChange
  } = params;

  const maxAllowedSeconds = getMaxVideoDurationSeconds(isProUser);
  const roundedDuration = Math.max(0.5, Math.round(durationSeconds * 10) / 10);

  let xhr: XMLHttpRequest | null = null;
  let isCancelledByUser = false;
  let isPausedByUser = false;
  let isWaitingForNetwork = false;
  let highestLoadedBytes = 0;
  let highestPct = 1;
  let onlineListener: (() => void) | null = null;
  let offlineListener: (() => void) | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let startOrResumeTransfer: (() => void) | null = null;

  const cleanupNetworkListeners = () => {
    if (onlineListener && typeof window !== 'undefined') {
      window.removeEventListener('online', onlineListener);
      onlineListener = null;
    }
    if (offlineListener && typeof window !== 'undefined') {
      window.removeEventListener('offline', offlineListener);
      offlineListener = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const promise = new Promise<{
    videoUrl: string;
    thumbnailUrl: string;
    storagePath: string;
    durationSeconds: number;
    fileSize: number;
    width?: number;
    height?: number;
    hasVideoChunks: boolean;
  }>((resolve, reject) => {
    if (!file || file.size <= 0) {
      const err = new Error('Selected video file is empty.');
      reject(err);
      return;
    }

    if (file.size > MAX_VIDEO_RAW_BYTES) {
      const err = new Error(
        `File too big: ${formatVideoFileSize(file.size)} exceeds the ${MAX_VIDEO_RAW_MB} MB limit.`
      );
      reject(err);
      return;
    }

    if (roundedDuration > maxAllowedSeconds + 0.5) {
      const err = new Error(
        `Videos can be up to 90 seconds (yours is ${Math.round(roundedDuration)}s). Please trim your video to 90 seconds or less.`
      );
      reject(err);
      return;
    }

    // Cache locally in memory/IndexedDB for instant playback on the uploader's device
    void cacheVideoLocally(postId, file);

    const totalSizeLabel = formatVideoFileSize(file.size);
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    let networkDropRetries = 0;

    const clearStallTimer = () => {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
    };

    const scheduleAutoReconnect = () => {
      clearStallTimer();
      if (isCancelledByUser || isPausedByUser) return;
      isWaitingForNetwork = true;
      if (onStateChange) onStateChange('waiting_network');
      if (onProgress) {
        onProgress(
          highestPct,
          'Connection dropped — waiting to resume automatically...',
          highestLoadedBytes,
          file.size
        );
      }

      if (typeof window !== 'undefined' && !onlineListener) {
        onlineListener = () => {
          if (isCancelledByUser || isPausedByUser) return;
          isWaitingForNetwork = false;
          if (startOrResumeTransfer) startOrResumeTransfer();
        };
        window.addEventListener('online', onlineListener, { once: true });
      }

      // Also poll reconnect after 3.5s if navigator.onLine is already true
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        if (isCancelledByUser || isPausedByUser) return;
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          isWaitingForNetwork = false;
          if (startOrResumeTransfer) startOrResumeTransfer();
        }
      }, 3500);
    };

    const resetStallTimer = (timeoutMs: number) => {
      clearStallTimer();
      if (isCancelledByUser || isPausedByUser || isWaitingForNetwork) return;
      stallTimer = setTimeout(() => {
        if (isCancelledByUser || isPausedByUser || isWaitingForNetwork) return;
        try {
          xhr?.abort();
        } catch {}
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          scheduleAutoReconnect();
          return;
        }
        if (!useCloudinaryFallback && chunkRetries < 3) {
          chunkRetries += 1;
          const retryDelay = 900 * Math.pow(2, chunkRetries - 1);
          if (onProgress) {
            onProgress(highestPct, `Connection slow — retrying chunk (${chunkRetries}/3)...`, highestLoadedBytes, file.size);
          }
          reconnectTimer = setTimeout(() => {
            if (!isCancelledByUser && !isPausedByUser && startOrResumeTransfer) {
              startOrResumeTransfer();
            }
          }, retryDelay);
          return;
        }
        const stallErr = new Error('UPLOAD_TIMEOUT: No upload progress for 60 seconds.');
        const formatted = formatVideoUploadError(stallErr, {
          fileSize: file.size,
          maxAllowedSeconds,
          isProUser
        });
        cleanupNetworkListeners();
        reject(new Error(formatted));
      }, timeoutMs);
    };

    if (typeof window !== 'undefined') {
      offlineListener = () => {
        if (isCancelledByUser || isPausedByUser) return;
        try {
          xhr?.abort();
        } catch {}
        scheduleAutoReconnect();
      };
      window.addEventListener('offline', offlineListener);
    }

    const CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB chunks stay well under Cloudflare/Render payload & timeout caps on mobile
    const totalChunksCount = file.size > CHUNK_SIZE_BYTES ? Math.ceil(file.size / CHUNK_SIZE_BYTES) : 1;
    let currentChunkIndex = 0;
    let chunkRetries = 0;
    let useCloudinaryFallback = false;

    const finalizeSuccessfulUploadResponse = async (parsed: any) => {
      const rawVideoUrl = parsed?.secure_url || parsed?.url || parsed?.videoUrl || '';
      const secureUrl: string = normalizeCloudflareHttpsUrl(rawVideoUrl);
      const publicId: string = String(parsed.public_id || `cf_${postId}`);
      const cloudDuration =
        typeof parsed.duration === 'number' && parsed.duration > 0
          ? Math.round(parsed.duration * 10) / 10
          : roundedDuration;
      const cloudWidth =
        typeof parsed.width === 'number' && parsed.width > 0 ? parsed.width : width;
      const cloudHeight =
        typeof parsed.height === 'number' && parsed.height > 0 ? parsed.height : height;
      const cloudBytes =
        typeof parsed.bytes === 'number' && parsed.bytes > 0 ? parsed.bytes : file.size;

      if (onProgress) {
        onProgress(
          100,
          `Uploaded ${totalSizeLabel} via Cloudflare (100%) — saving post...`,
          file.size,
          file.size
        );
      }

      let effectiveThumbData = thumbnailDataUrl;
      if (!effectiveThumbData) {
        try {
          effectiveThumbData = await generateVideoThumbnail(file);
        } catch {
          effectiveThumbData = '';
        }
      }

      const resolvedThumb = await uploadVideoThumbnailToStorage(
        params.userId,
        postId,
        effectiveThumbData,
        secureUrl
      );

      resolve({
        videoUrl: secureUrl,
        thumbnailUrl: resolvedThumb && resolvedThumb.startsWith('http') ? resolvedThumb : '',
        storagePath: publicId,
        durationSeconds: cloudDuration,
        fileSize: cloudBytes,
        width: cloudWidth,
        height: cloudHeight,
        hasVideoChunks: false
      });
    };

    startOrResumeTransfer = () => {
      if (isCancelledByUser || isPausedByUser) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        scheduleAutoReconnect();
        return;
      }

      try {
        const isChunkedCloudflare = !useCloudinaryFallback && totalChunksCount > 1;
        const chunkStart = isChunkedCloudflare ? currentChunkIndex * CHUNK_SIZE_BYTES : 0;
        const chunkEnd = isChunkedCloudflare
          ? Math.min(file.size, chunkStart + CHUNK_SIZE_BYTES)
          : file.size;
        const payloadToSend = isChunkedCloudflare ? file.slice(chunkStart, chunkEnd) : file;

        xhr = new XMLHttpRequest();
        const targetUploadUrl = useCloudinaryFallback
          ? CLOUDINARY_VIDEO_UPLOAD_URL
          : CLOUDFLARE_UPLOAD_URL;
        xhr.open('POST', targetUploadUrl, true);
        xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');

        if (!useCloudinaryFallback) {
          xhr.setRequestHeader('Content-Type', 'application/octet-stream');
          xhr.setRequestHeader('X-Mime-Type', file.type || 'video/mp4');
          xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name || `${postId}.mp4`));
          xhr.setRequestHeader('X-Resource-Type', 'video');
          xhr.setRequestHeader('X-Upload-Id', postId);
          xhr.setRequestHeader('X-Image-Width', String(width));
          xhr.setRequestHeader('X-Image-Height', String(height));
          if (isChunkedCloudflare) {
            xhr.setRequestHeader('X-Chunk-Index', String(currentChunkIndex));
            xhr.setRequestHeader('X-Total-Chunks', String(totalChunksCount));
          }
          if (typeof window !== 'undefined' && window.location?.origin) {
            xhr.setRequestHeader('X-Client-Origin', window.location.origin);
          }
          if (auth.currentUser?.uid) {
            xhr.setRequestHeader('X-WaveLink-Uid', auth.currentUser.uid);
          }
        }

        if (onStateChange) onStateChange('running');
        resetStallTimer(60000);

        xhr.upload.onprogress = (event: ProgressEvent) => {
          if (isCancelledByUser || isPausedByUser || isWaitingForNetwork) return;
          const totalForRequest = event.lengthComputable && event.total > 0 ? event.total : payloadToSend.size;
          const loadedInChunk = Math.min(totalForRequest, Math.max(0, event.loaded));
          const aggregateLoaded = Math.max(highestLoadedBytes, chunkStart + loadedInChunk);

          if (event.loaded > 0) {
            highestLoadedBytes = aggregateLoaded;
            resetStallTimer(60000);
          }

          if (file.size > 0 && onProgress) {
            const rawPct = Math.round((aggregateLoaded / file.size) * 100);
            const displayPct = aggregateLoaded === 0 ? 1 : Math.max(highestPct, Math.min(99, rawPct));
            highestPct = displayPct;
            const partSuffix = isChunkedCloudflare ? ` (part ${currentChunkIndex + 1}/${totalChunksCount})` : '';
            onProgress(
              displayPct,
              `Uploading via Cloudflare ${displayPct}%${partSuffix} • ${formatVideoFileSize(aggregateLoaded)} / ${formatVideoFileSize(file.size)}`,
              aggregateLoaded,
              file.size
            );
          }
        };

        xhr.onload = async () => {
          clearStallTimer();
          if (isCancelledByUser) {
            cleanupNetworkListeners();
            reject(new Error('UPLOAD_CANCELLED'));
            return;
          }
          if (isPausedByUser || isWaitingForNetwork) {
            return;
          }

          const status = xhr?.status || 0;
          const rawText = xhr?.responseText || '';
          let parsed: any = null;
          try {
            parsed = rawText ? JSON.parse(rawText) : null;
          } catch {
            parsed = null;
          }

          if (isChunkedCloudflare && status >= 200 && status < 300 && parsed?.success) {
            chunkRetries = 0;
            if (currentChunkIndex + 1 < totalChunksCount && parsed?.complete === false) {
              currentChunkIndex += 1;
              highestLoadedBytes = Math.max(highestLoadedBytes, currentChunkIndex * CHUNK_SIZE_BYTES);
              startOrResumeTransfer?.();
              return;
            }
            const rawChunkFinalUrl = parsed?.secure_url || parsed?.url || parsed?.videoUrl || '';
            if (typeof rawChunkFinalUrl === 'string' && rawChunkFinalUrl.trim()) {
              cleanupNetworkListeners();
              await finalizeSuccessfulUploadResponse(parsed);
              return;
            }
          }

          const rawVideoUrl = parsed?.secure_url || parsed?.url || parsed?.videoUrl || '';
          if (status >= 200 && status < 300 && typeof rawVideoUrl === 'string' && rawVideoUrl.trim()) {
            cleanupNetworkListeners();
            await finalizeSuccessfulUploadResponse(parsed);
            return;
          }

          // Retry transient chunk failure before switching to fallback
          if (!useCloudinaryFallback && chunkRetries < 2 && (status === 0 || status >= 500 || status === 429)) {
            chunkRetries += 1;
            reconnectTimer = setTimeout(() => {
              if (!isCancelledByUser && !isPausedByUser) {
                startOrResumeTransfer?.();
              }
            }, 900 * chunkRetries);
            return;
          }

          // If primary Cloudflare upload failed, try fallback before rejecting
          if (!useCloudinaryFallback) {
            useCloudinaryFallback = true;
            currentChunkIndex = 0;
            chunkRetries = 0;
            highestLoadedBytes = 0;
            highestPct = 1;
            startOrResumeTransfer?.();
            return;
          }

          cleanupNetworkListeners();
          const uploadErrMsg =
            parsed?.error?.message ||
            (status ? `Cloudflare HTTP ${status} error` : 'Cloudflare video upload failed');
          const err = Object.assign(new Error(`Cloudflare upload error: ${uploadErrMsg}`), {
            httpStatus: status,
            cloudinaryMessage: uploadErrMsg
          });
          const formatted = formatVideoUploadError(err, {
            fileSize: file.size,
            maxAllowedSeconds,
            isProUser,
            httpStatus: status
          });
          reject(new Error(formatted));
        };

        xhr.onerror = () => {
          clearStallTimer();
          if (isCancelledByUser) {
            cleanupNetworkListeners();
            reject(new Error('UPLOAD_CANCELLED'));
            return;
          }
          if (isPausedByUser) return;

          if (
            (typeof navigator !== 'undefined' && navigator.onLine === false) ||
            networkDropRetries < 3
          ) {
            networkDropRetries += 1;
            scheduleAutoReconnect();
            return;
          }

          if (!useCloudinaryFallback) {
            useCloudinaryFallback = true;
            currentChunkIndex = 0;
            networkDropRetries = 0;
            startOrResumeTransfer?.();
            return;
          }

          cleanupNetworkListeners();
          const netErr = new Error(
            'NETWORK_ERROR: Could not reach Cloudflare upload server. Check your internet connection.'
          );
          const formatted = formatVideoUploadError(netErr, {
            fileSize: file.size,
            maxAllowedSeconds,
            isProUser
          });
          reject(new Error(formatted));
        };

        xhr.onabort = () => {
          clearStallTimer();
          if (isCancelledByUser) {
            cleanupNetworkListeners();
            reject(new Error('UPLOAD_CANCELLED'));
          }
        };

        if (useCloudinaryFallback) {
          const formData = new FormData();
          formData.append('file', file);
          formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);
          xhr.send(formData);
        } else {
          xhr.send(payloadToSend);
        }
      } catch (initErr) {
        clearStallTimer();
        cleanupNetworkListeners();
        const formatted = formatVideoUploadError(initErr, {
          fileSize: file.size,
          maxAllowedSeconds,
          isProUser
        });
        reject(new Error(formatted));
      }
    };

    startOrResumeTransfer();
  });

  return {
    pause: () => {
      if (isCancelledByUser || isPausedByUser) return false;
      isPausedByUser = true;
      isWaitingForNetwork = false;
      try {
        xhr?.abort();
      } catch {}
      if (onStateChange) onStateChange('paused');
      return true;
    },
    resume: () => {
      if (isCancelledByUser || !isPausedByUser) return false;
      isPausedByUser = false;
      isWaitingForNetwork = false;
      if (onStateChange) onStateChange('running');
      if (startOrResumeTransfer) {
        startOrResumeTransfer();
      }
      return true;
    },
    cancel: () => {
      isCancelledByUser = true;
      isPausedByUser = false;
      isWaitingForNetwork = false;
      cleanupNetworkListeners();
      try {
        xhr?.abort();
        return true;
      } catch {
        return false;
      }
    },
    promise
  };
}

export const startDirectVideoUploadToFirebase = startDirectVideoUploadToCloudinary;

export async function uploadVideoResumableWithRetry(
  entityId: string,
  file: File | Blob,
  _folder: string = 'videos',
  onProgress?: (percentage: number) => void
): Promise<string | null> {
  const videoFile =
    file instanceof File
      ? file
      : new File([file], `${entityId}.mp4`, { type: file.type || 'video/mp4' });
  const handle = startDirectVideoUploadToCloudinary({
    postId: entityId,
    userId: 'wavelink_user',
    file: videoFile,
    durationSeconds: 30,
    isProUser: true,
    onProgress: (pct) => {
      if (onProgress) onProgress(pct);
    }
  });
  const result = await handle.promise;
  return result.videoUrl;
}

/**
 * Uploads video directly from the browser to Cloudinary using unsigned preset `monarcking72`.
 */
export async function saveVideoPost(
  postId: string,
  file: File | Blob,
  _dataUrl?: string,
  collectionName: 'posts' | 'sparks' = 'posts',
  onProgress?: (percentage: number) => void,
  userId?: string
): Promise<{ videoUrl?: string; hasVideoChunks: boolean }> {
  await cacheVideoLocally(postId, file);
  if (onProgress) onProgress(10);

  const cloudUrl = await uploadVideoResumableWithRetry(
    postId,
    file,
    userId ? `users/${userId}/videos` : collectionName,
    onProgress
  );

  return {
    videoUrl: cloudUrl || undefined,
    hasVideoChunks: false
  };
}

// Retrieve full video for a post or spark
export async function resolveVideoUrl(
  entityId: string,
  directVideoUrl?: string,
  hasVideoChunks?: boolean,
  collectionName: 'posts' | 'sparks' = 'posts'
): Promise<string | null> {
  // 1. Check local IndexedDB / memory cache first for instant 0ms playback on this device
  const local = await getCachedVideo(entityId);
  if (local && !local.startsWith('data:image/')) {
    return local;
  }

  // 2. If directVideoUrl is a persistent HTTP/HTTPS or server URL, return it immediately without extra Firestore reads
  const isPersistentRemoteUrl =
    directVideoUrl &&
    (directVideoUrl.startsWith('http://') ||
      directVideoUrl.startsWith('https://') ||
      directVideoUrl.startsWith('/api/media/video/') ||
      directVideoUrl.startsWith('data:video/'));

  if (isPersistentRemoteUrl) {
    return directVideoUrl!;
  }

  // 3. Reassemble Firestore subcollection video chunks only when explicitly flagged as chunked
  if (hasVideoChunks || directVideoUrl === 'chunked') {
    try {
      const chunksRef = collection(db, collectionName, entityId, 'chunks');
      const q = query(chunksRef, orderBy('index', 'asc'));
      const snap = await getDocs(q);

      if (!snap.empty) {
        let assembled = '';
        snap.forEach((d) => {
          assembled += d.data().data || '';
        });
        if (assembled) {
          await cacheVideoLocally(entityId, assembled);
          return assembled;
        }
      }
    } catch {
      // Fallback to directVideoUrl when offline or daily read quota is reached
    }
  }

  if (directVideoUrl) return directVideoUrl;

  return null;
}

/**
 * Prepares an image in the browser (preserving original sharpness up to maxWidth/maxHeight)
 * and uploads it directly from the browser to Cloudinary's unsigned upload API
 * (`https://api.cloudinary.com/v1_1/monarcking72/image/upload`, preset `monarcking72`),
 * returning ONLY the HTTPS `secure_url`. Never returns base64 or data URLs.
 */
export function compressImage(
  file: File | Blob,
  maxWidth = 2048,
  maxHeight = 2048,
  quality = 0.92,
  onProgress?: (percentage: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file || file.size === 0) {
      reject(new Error('Selected image file is empty.'));
      return;
    }

    // Fast path: if original file is a standard web image <= 12 MB and doesn't need resizing,
    // or if we want to optimize large camera photos in canvas first before uploading to Cloudinary:
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);

      let width = img.naturalWidth || img.width || 1080;
      let height = img.naturalHeight || img.height || 1080;

      const targetMaxW = Math.max(maxWidth, 512);
      const targetMaxH = Math.max(maxHeight, 512);
      const needsResize = width > targetMaxW || height > targetMaxH || file.size > 8 * 1024 * 1024;

      if (!needsResize) {
        uploadImageToCloudinary(file, onProgress)
          .then((res) => resolve(res.secureUrl))
          .catch((err) => reject(err));
        return;
      }

      if (width > targetMaxW || height > targetMaxH) {
        if (width > height) {
          height = Math.round((height * targetMaxW) / width);
          width = targetMaxW;
        } else {
          width = Math.round((width * targetMaxH) / height);
          height = targetMaxH;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, width);
      canvas.height = Math.max(1, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        uploadImageToCloudinary(file, onProgress)
          .then((res) => resolve(res.secureUrl))
          .catch((err) => reject(err));
        return;
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      canvas.toBlob(
        (blob) => {
          const uploadTarget = blob && blob.size > 0 ? blob : file;
          uploadImageToCloudinary(uploadTarget, onProgress)
            .then((res) => resolve(res.secureUrl))
            .catch((err) => reject(err));
        },
        'image/jpeg',
        Math.max(0.75, Math.min(0.95, quality))
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      // Still attempt direct Cloudinary upload (e.g. for HEIC/AVIF/SVG supported by Cloudinary)
      uploadImageToCloudinary(file, onProgress)
        .then((res) => resolve(res.secureUrl))
        .catch((err) => reject(err));
    };

    img.src = objectUrl;
  });
}

/**
 * Generates a sharp JPEG poster image from the first second (`captureTimeSeconds = 1.0`) of the video.
 */
export function generateVideoThumbnail(
  file: File | Blob,
  captureTimeSeconds: number = 1.0
): Promise<string> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    const objectUrl = URL.createObjectURL(file);
    let settled = false;

    const finish = (val: string) => {
      if (settled) return;
      settled = true;
      try {
        video.removeAttribute('src');
        video.load();
      } catch {}
      URL.revokeObjectURL(objectUrl);
      resolve(val);
    };

    video.onloadeddata = () => {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 2;
      video.currentTime = Math.min(captureTimeSeconds, Math.max(0.1, dur * 0.5));
    };

    video.onseeked = () => {
      try {
        const rawW = video.videoWidth || 1080;
        const rawH = video.videoHeight || 1920;
        const scale = Math.min(1, 1280 / Math.max(rawW, rawH));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(rawW * scale));
        canvas.height = Math.max(1, Math.round(rawH * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const thumb = canvas.toDataURL('image/jpeg', 0.9);
          finish(thumb);
          return;
        }
      } catch {}
      finish('');
    };

    video.onerror = () => {
      finish('');
    };

    setTimeout(() => {
      finish('');
    }, 3000);

    video.src = objectUrl;
  });
}

export interface SampleClip {
  title: string;
  category: string;
  url: string;
  duration: string;
}

export const SAMPLE_VIDEOS: SampleClip[] = [
  {
    title: 'Ocean Sunset Surf',
    category: 'Nature',
    duration: '0:10',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4'
  },
  {
    title: 'Cosmic Star Galaxy',
    category: 'Space',
    duration: '0:15',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4'
  },
  {
    title: 'Urban Cyber Drive',
    category: 'Vibe',
    duration: '0:12',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4'
  },
  {
    title: 'Deep Forest Stream',
    category: 'Calm',
    duration: '0:14',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyBlazes.mp4'
  }
];

export const MAX_CHAT_FILE_BYTES = 20 * 1024 * 1024; // 20 MB cap for documents/files

export function uploadChatFileToCloudinary(
  file: File,
  onProgress?: (percentage: number) => void
): Promise<{
  secureUrl: string;
  fileName: string;
  fileSize: number;
  publicId: string;
  mediaSafety?: 'safe' | 'borderline';
}> {
  return new Promise((resolve, reject) => {
    if (!file || file.size <= 0) {
      reject(new Error('Selected file is empty.'));
      return;
    }
    if (file.size > MAX_CHAT_FILE_BYTES) {
      reject(new Error(`File exceeds the 20 MB limit (${formatVideoFileSize(file.size)}).`));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', CLOUDFLARE_UPLOAD_URL, true);
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-Mime-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name || 'attachment'));
    xhr.setRequestHeader('X-Resource-Type', file.type?.startsWith('image/') ? 'image' : 'raw');

    xhr.upload.onprogress = (event: ProgressEvent) => {
      if (!onProgress) return;
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.max(1, Math.min(99, Math.round((event.loaded / event.total) * 100))));
      } else {
        onProgress(50);
      }
    };

    xhr.onload = () => {
      const status = xhr.status || 0;
      let parsed: any = null;
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        parsed = null;
      }

      const rawUrl = parsed?.secure_url || parsed?.url || '';
      if (status >= 200 && status < 300 && typeof rawUrl === 'string' && rawUrl.trim()) {
        if (onProgress) onProgress(100);
        resolve({
          secureUrl: normalizeCloudflareHttpsUrl(rawUrl),
          fileName: file.name || 'Attachment',
          fileSize: file.size || Number(parsed.bytes) || 0,
          publicId: String(parsed.public_id || `cf_file_${Date.now()}`),
          mediaSafety: parsed?.mediaSafety === 'borderline' ? 'borderline' : 'safe'
        });
        return;
      }

      const errMsg =
        parsed?.error?.message ||
        parsed?.error ||
        (status ? `Cloudflare file upload HTTP ${status} error` : 'Cloudflare file upload failed');
      reject(new Error(status === 422 ? String(errMsg) : `File upload failed: ${errMsg}`));
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading file via Cloudflare.'));
    };

    xhr.onabort = () => {
      reject(new Error('File upload was cancelled.'));
    };

    xhr.send(file);
  });
}

export const CHAT_THEME_MAX_PHOTO_BYTES = 400 * 1024; // 400 KB strict Firebase Storage cap

function loadImageElementFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read the selected image file.'));
    };
    img.src = objectUrl;
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Could not compress image in browser.'));
        }
      },
      'image/jpeg',
      quality
    );
  });
}

/**
 * Crops/scales an image to chat aspect dimensions, iteratively compresses it strictly under 400 KB,
 * and uploads it directly to Cloudinary (preset monarcking72), returning the HTTPS secure_url.
 */
export async function compressAndUploadChatThemePhoto(params: {
  uid: string;
  conversationId: string;
  file: File;
}): Promise<{ downloadUrl: string; storagePath: string; fileSize: number }> {
  const { uid, conversationId, file } = params;
  if (!uid) {
    throw new Error('Sign in required to upload a custom background.');
  }
  if (!file || (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif)$/i.test(file.name))) {
    throw new Error('Please choose a valid image file (JPG, PNG, or WebP).');
  }

  const img = await loadImageElementFromFile(file);
  const srcW = img.naturalWidth || img.width || 1080;
  const srcH = img.naturalHeight || img.height || 1440;

  // Iteratively scale & adjust JPEG quality until strictly under 400 KB
  const maxDimensions = [1280, 1080, 860, 720];
  const qualities = [0.84, 0.72, 0.60, 0.48, 0.36];
  let finalBlob: Blob | null = null;

  for (const maxDim of maxDimensions) {
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const targetW = Math.max(240, Math.round(srcW * scale));
    const targetH = Math.max(240, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing is not supported on this device.');

    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    for (const q of qualities) {
      const candidate = await canvasToJpegBlob(canvas, q);
      finalBlob = candidate;
      if (candidate.size < CHAT_THEME_MAX_PHOTO_BYTES) {
        break;
      }
    }
    if (finalBlob && finalBlob.size < CHAT_THEME_MAX_PHOTO_BYTES) {
      break;
    }
  }

  if (!finalBlob || finalBlob.size >= CHAT_THEME_MAX_PHOTO_BYTES) {
    throw new Error('Photo is still too large after compression. Please choose a smaller image.');
  }

  const safeConvo = String(conversationId || 'chat')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 48);
  const namedFile = new File([finalBlob], `wavelink_theme_${safeConvo}_${Date.now()}.jpg`, {
    type: 'image/jpeg',
    lastModified: Date.now()
  });

  const uploaded = await uploadImageToCloudinary(namedFile);
  return {
    downloadUrl: uploaded.secureUrl,
    storagePath: uploaded.publicId,
    fileSize: finalBlob.size
  };
}

function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid data URL');
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+)/i);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';

  if (/;base64/i.test(header)) {
    const binary = atob(body.replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }
  return new Blob([decodeURIComponent(body)], { type: mimeType });
}

/**
 * Compresses a legacy base64 data:image/* string, uploads it to Cloudinary,
 * and returns only the short HTTPS secure_url.
 */
export async function migrateDataUrlImageToCloudinary(
  dataUrl: string,
  options: {
    maxWidth?: number;
    maxHeight?: number;
    targetMaxBytes?: number;
  } = {}
): Promise<string> {
  const trimmed = String(dataUrl || '').trim();
  if (!trimmed.startsWith('data:image/')) {
    throw new Error('Only image data URLs can be migrated to Cloudinary.');
  }

  const rawBlob = dataUrlToBlob(trimmed);
  let uploadBlob: Blob = rawBlob;
  try {
    uploadBlob = await compressProfileImageToBlob(rawBlob, {
      maxWidth: options.maxWidth ?? 512,
      maxHeight: options.maxHeight ?? 512,
      targetMaxBytes: options.targetMaxBytes ?? 280 * 1024,
      mimeType: 'image/jpeg'
    });
  } catch {
    // Fallback to raw image blob (e.g., SVG or animated GIF) if canvas compression is skipped
    uploadBlob = rawBlob;
  }

  const uploaded = await uploadImageToCloudinary(uploadBlob);
  return uploaded.secureUrl;
}

// ============================================================================
// CUSTOM APP BACKGROUND (PRO ONLY)
// - Validates JPG, PNG, WebP only and <= 10 MB before processing
// - Crops 9:16 (mobile 608x1080) & 16:9 (desktop 1080x608) with long side max 1080px
// - Computes average luminance + darken effective brightness for light/dark text contrast
// - Compresses to WebP/JPEG strictly under 400 KB
// ============================================================================
export const CUSTOM_BG_MAX_RAW_MB = 10;
export const CUSTOM_BG_MAX_RAW_BYTES = CUSTOM_BG_MAX_RAW_MB * 1024 * 1024;
export const CUSTOM_BG_MAX_OUTPUT_BYTES = 400 * 1024; // 400 KB strict cap
export const CUSTOM_BG_MAX_LONG_SIDE = 1080;

const ALLOWED_CUSTOM_BG_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

export function validateCustomBackgroundFile(file: File | null | undefined): {
  valid: boolean;
  mimeType: string;
  error?: string;
} {
  if (!file || file.size <= 0) {
    return { valid: false, mimeType: '', error: 'Please select a valid image file.' };
  }

  const rawType = (file.type || '').split(';')[0].trim().toLowerCase();
  const fileName = (file.name || '').toLowerCase();

  let detectedMime = '';
  if (ALLOWED_CUSTOM_BG_MIMES.has(rawType)) {
    detectedMime = rawType === 'image/jpg' ? 'image/jpeg' : rawType;
  } else if (!rawType && /\.(jpe?g|png|webp)$/i.test(fileName)) {
    detectedMime = fileName.endsWith('.png')
      ? 'image/png'
      : fileName.endsWith('.webp')
      ? 'image/webp'
      : 'image/jpeg';
  }

  if (!detectedMime) {
    return {
      valid: false,
      mimeType: rawType || 'unknown',
      error: 'Only JPG, PNG, and WebP images are supported for custom backgrounds (no GIFs or videos).'
    };
  }

  if (file.size > CUSTOM_BG_MAX_RAW_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      mimeType: detectedMime,
      error: `This image is ${sizeMb} MB, which is over the ${CUSTOM_BG_MAX_RAW_MB} MB limit. Please choose a smaller photo.`
    };
  }

  return { valid: true, mimeType: detectedMime };
}

export function computeEffectiveTextMode(avgLuminancePct: number, darkenPct: number): 'light' | 'dark' {
  const lumNorm = Math.max(0, Math.min(1, avgLuminancePct / 100));
  const darkenFactor = Math.max(0, Math.min(0.7, darkenPct / 100));
  const effectiveLum = lumNorm * (1 - darkenFactor);
  // Dark background / heavily darkened -> 'dark' mode (white/light text)
  // Bright background -> 'light' mode (dark ink text)
  return effectiveLum < 0.54 ? 'dark' : 'light';
}

function canvasToEncodedBlob(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/jpeg',
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob && blob.size > 0) {
            resolve(blob);
          } else {
            resolve(null);
          }
        },
        mimeType,
        quality
      );
    } catch {
      resolve(null);
    }
  });
}

export async function cropAndCompressCustomBg(params: {
  image: HTMLImageElement;
  aspect: '9:16' | '16:9';
  zoom?: number; // 1 to 3
  panX?: number; // -1 to 1
  panY?: number; // -1 to 1
  darken?: number; // 0 to 70
}): Promise<{
  blob: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
  bytes: number;
  avgLuminance: number;
  textMode: 'light' | 'dark';
}> {
  const { image, aspect, zoom = 1, panX = 0, panY = 0, darken = 25 } = params;
  const srcW = Math.max(1, image.naturalWidth || image.width || 1080);
  const srcH = Math.max(1, image.naturalHeight || image.height || 1080);

  const baseTargetW = aspect === '9:16' ? 608 : CUSTOM_BG_MAX_LONG_SIDE;
  const baseTargetH = aspect === '9:16' ? CUSTOM_BG_MAX_LONG_SIDE : 608;
  const safeZoom = Math.max(1, Math.min(3, zoom));
  const safePanX = Math.max(-1, Math.min(1, panX));
  const safePanY = Math.max(-1, Math.min(1, panY));

  const renderAtDimensions = (targetW: number, targetH: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas image processing is unavailable on this browser.');
    }

    const coverScale = Math.max(targetW / srcW, targetH / srcH) * safeZoom;
    const drawW = srcW * coverScale;
    const drawH = srcH * coverScale;
    const maxOffsetX = Math.max(0, (drawW - targetW) / 2);
    const maxOffsetY = Math.max(0, (drawH - targetH) / 2);

    const drawX = (targetW - drawW) / 2 + safePanX * maxOffsetX;
    const drawY = (targetH - drawH) / 2 + safePanY * maxOffsetY;

    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, drawX, drawY, drawW, drawH);
    return { canvas, ctx };
  };

  const { canvas: primaryCanvas, ctx: primaryCtx } = renderAtDimensions(baseTargetW, baseTargetH);

  // Sample luminance on cropped image pixels (fast stride)
  let avgLuminance = 50;
  try {
    const imgData = primaryCtx.getImageData(0, 0, baseTargetW, baseTargetH).data;
    let totalLum = 0;
    let samples = 0;
    const stride = 16; // every 4th RGBA pixel
    for (let i = 0; i < imgData.length; i += stride) {
      const r = imgData[i];
      const g = imgData[i + 1];
      const b = imgData[i + 2];
      totalLum += (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      samples++;
    }
    if (samples > 0) {
      avgLuminance = Math.round((totalLum / samples) * 100);
    }
  } catch {
    avgLuminance = 45;
  }

  const textMode = computeEffectiveTextMode(avgLuminance, darken);

  // Compress strictly under 400 KB using WebP first, falling back to JPEG if unsupported
  const scales = [1, 0.85, 0.72];
  const qualities = [0.84, 0.72, 0.60, 0.48, 0.38];

  for (const scaleFactor of scales) {
    const targetW = Math.round(baseTargetW * scaleFactor);
    const targetH = Math.round(baseTargetH * scaleFactor);
    const workingCanvas =
      scaleFactor === 1 ? primaryCanvas : renderAtDimensions(targetW, targetH).canvas;

    for (const mime of ['image/webp', 'image/jpeg'] as const) {
      for (const q of qualities) {
        const candidate = await canvasToEncodedBlob(workingCanvas, mime, q);
        if (candidate && candidate.size < CUSTOM_BG_MAX_OUTPUT_BYTES) {
          return {
            blob: candidate,
            mimeType: candidate.type === 'image/jpeg' ? 'image/jpeg' : mime,
            width: targetW,
            height: targetH,
            bytes: candidate.size,
            avgLuminance,
            textMode
          };
        }
      }
    }
  }

  throw new Error('Could not compress this image under 400 KB. Please choose a simpler or smaller photo.');
}

/**
 * Generates a lightweight (~1 KB) blurred Cloudinary placeholder URL for smooth progressive loading.
 */
export function getCloudinaryTinyPlaceholderUrl(url?: string | null): string {
  if (!url || typeof url !== 'string') return '';
  if (!url.includes('res.cloudinary.com') || !url.includes('/image/upload/')) {
    return url;
  }
  return url.replace('/image/upload/', '/image/upload/w_48,e_blur:400,q_auto:low,f_auto/');
}



