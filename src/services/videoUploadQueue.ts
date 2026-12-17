import { useState, useEffect } from 'react';
import { getStorage, ref as storageRef, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { doc, updateDoc } from 'firebase/firestore';
import {
  savePostDocument,
  saveSparkDocument,
  ensureHttpsMediaUrl,
  isValidStorableMediaRef,
  toStorableMediaPath,
  resolveMediaDisplayUrl,
  type PostSaveDebugDetails,
} from './postService';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  formatVideoUploadError,
  sanitizeAvatarUrlForFirestore,
} from '../firebase';
import {
  compressVideoBeforeUpload,
  compressImageForUpload,
  generateVideoThumbnail,
  startDirectVideoUploadToCloudinary,
  uploadImageToCloudinary,
  DirectVideoUploadTaskHandle,
  formatVideoFileSize,
  getMaxVideoDurationSeconds,
} from '../utils/mediaStorage';
import {
  requestUploadTimeVideoTagging,
  buildClientFallbackVideoTags,
  sanitizeVideoCaptionText,
  scheduleBackgroundVideoTagRetry,
} from './videoAiTagger';
import { checkImageSafetyOnce } from './moderationService';
import type { Post, Spark, MediaSafetyLevel } from '../types';

export interface SparkSlideQueueItem {
  id: string;
  type: 'image' | 'video' | 'text';
  file?: File | Blob | null;
  previewDataUrl?: string;
  text?: string;
  textBgColor?: string;
  durationSeconds?: number;
  uploadedMediaUrl?: string;
  uploadedThumbUrl?: string;
}

export interface VideoPostUploadJobInput {
  postId?: string;
  authorId: string;
  authorEmail: string;
  authorName: string;
  authorUsername: string;
  authorPhotoURL: string;
  /** Optional for text posts; required for image/video posts */
  file?: File | Blob | null;
  mediaType?: 'video' | 'image' | 'text';
  kind?: 'post' | 'reel' | 'spark';
  isProUser?: boolean;
  caption?: string;
  content?: string;
  textBgColor?: string;
  /** Pre-rendered edited photo data URL or preview thumbnail */
  editedPhotoDataUrl?: string;
  customThumbnailUrl?: string;
  customThumbnailDataUrl?: string;
  trimStart?: number;
  trimEnd?: number;
  aspectRatio?: '1:1' | '4:5' | '9:16';
  videoDisplayMode?: 'fit' | 'fill';
  audience?: 'public' | 'followers' | 'close_friends';
  locationTag?: string;
  allowComments?: boolean;
  hashtags?: string[];
  mentions?: string[];
  challengeId?: string;
  challengeHashtag?: string;
  authorHighlightedBadgeId?: string | null;
  songTitle?: string;
  songArtist?: string;
  songAlbumArt?: string;
  songPreviewUrl?: string;
  songAlbumName?: string;
  songStartTime?: number;
  songVolume?: number;
  songMetadata?: {
    songTitle?: string;
    songArtist?: string;
    songAlbumArt?: string;
    songPreviewUrl?: string;
    songAlbumName?: string;
    songStartTime?: number;
    songVolume?: number;
  };
  /** Optional pre-uploaded https:// URLs when retrying save without re-uploading */
  preUploadedMediaUrl?: string;
  preUploadedThumbUrl?: string;
  /** Optional slides when kind === 'spark' */
  sparkSlides?: SparkSlideQueueItem[];
  onProgress?: (percentage: number, statusText: string) => void;
  onComplete?: (postId: string, createdPost?: Post) => void;
  onError?: (errorMessage: string, jobId: string) => void;
}

export type VideoUploadJobStatus =
  | 'queued'
  | 'preparing'
  | 'uploading'
  | 'saving'
  | 'paused'
  | 'waiting_network'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface VideoUploadJob {
  id: string;
  postId: string;
  authorId: string;
  authorEmail: string;
  authorName: string;
  authorUsername: string;
  authorPhotoURL: string;
  mediaType: 'video' | 'image' | 'text';
  kind: 'post' | 'reel' | 'spark';
  fileName: string;
  fileSize: number;
  bytesTransferred: number;
  formattedFileSize: string;
  thumbnailUrl: string;
  thumbnailPreviewDataUrl?: string;
  videoPreviewUrl: string;
  videoWidth?: number;
  videoHeight?: number;
  isProUser: boolean;
  phase: 'preparing' | 'uploading' | 'done';
  progress: number;
  status: VideoUploadJobStatus;
  statusText: string;
  durationSeconds: number;
  attempts: number;
  maxAttempts: number;
  restoredFromSession?: boolean;
  error?: string;
  technicalReason?: string;
  debugDetails?: PostSaveDebugDetails;
  createdAt: number;
  createdPost?: Post;
  createdSpark?: Spark;
  /** Cached HTTPS media URL after upload succeeds so "Try again" retries ONLY the Firestore save */
  uploadedVideoUrl?: string;
  uploadedThumbnailUrl?: string;
  uploadedStoragePath?: string;
  uploadedMediaSafety?: MediaSafetyLevel;
  uploadedAiTags?: {
    category?: string;
    keywords?: string[];
    language?: string;
    aiGenerated?: boolean;
    aiConfidence?: number;
    taggedAt?: string;
  };
  input: VideoPostUploadJobInput;
}

export type VideoUploadQueueJob = VideoUploadJob;

type VideoQueueListener = (jobs: VideoUploadJob[]) => void;

const IDB_NAME = 'wavelink_post_upload_queue_v1';
const IDB_STORE = 'upload_jobs';
const IDB_VERSION = 1;
const QUEUE_PURGE_MIGRATION_KEY = 'wavelink_upload_queue_purge_v2';
const STALE_STUCK_JOB_MS = 5 * 60 * 1000;
const MAX_AUTO_RETRY_ATTEMPTS = 1;
const NO_PROGRESS_TIMEOUT_MS = 30000;

interface PersistedUploadJobRecord {
  id: string;
  postId: string;
  authorId: string;
  authorEmail: string;
  authorName: string;
  authorUsername: string;
  authorPhotoURL: string;
  mediaType: 'video' | 'image' | 'text';
  kind: 'post' | 'reel' | 'spark';
  fileName: string;
  fileSize: number;
  formattedFileSize: string;
  thumbnailUrl: string;
  thumbnailPreviewDataUrl?: string;
  videoWidth?: number;
  videoHeight?: number;
  isProUser: boolean;
  progress: number;
  status: VideoUploadJobStatus;
  statusText: string;
  durationSeconds: number;
  attempts: number;
  maxAttempts: number;
  error?: string;
  technicalReason?: string;
  debugDetails?: PostSaveDebugDetails;
  createdAt: number;
  uploadedVideoUrl?: string;
  uploadedThumbnailUrl?: string;
  uploadedStoragePath?: string;
  uploadedMediaSafety?: MediaSafetyLevel;
  fileBlob?: Blob | null;
  inputMeta: Omit<VideoPostUploadJobInput, 'file' | 'onProgress' | 'onComplete' | 'onError'>;
}

function openUploadQueueDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const dbInstance = req.result;
        if (!dbInstance.objectStoreNames.contains(IDB_STORE)) {
          dbInstance.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveJobToIndexedDb(job: VideoUploadJob): Promise<void> {
  if (job.status === 'completed' || job.status === 'cancelled') {
    await deleteJobFromIndexedDb(job.id);
    return;
  }
  const dbInstance = await openUploadQueueDb();
  if (!dbInstance) return;
  try {
    const {
      file,
      onProgress: _onP,
      onComplete: _onC,
      onError: _onE,
      ...serializableInput
    } = job.input;

    const record: PersistedUploadJobRecord = {
      id: job.id,
      postId: job.postId,
      authorId: job.authorId,
      authorEmail: job.authorEmail,
      authorName: job.authorName,
      authorUsername: job.authorUsername,
      authorPhotoURL: job.authorPhotoURL,
      mediaType: job.mediaType,
      kind: job.kind,
      fileName: job.fileName,
      fileSize: job.fileSize,
      formattedFileSize: job.formattedFileSize,
      thumbnailUrl: job.thumbnailUrl,
      thumbnailPreviewDataUrl: job.thumbnailPreviewDataUrl,
      videoWidth: job.videoWidth,
      videoHeight: job.videoHeight,
      isProUser: job.isProUser,
      progress: job.progress,
      status: job.status,
      statusText: job.statusText,
      durationSeconds: job.durationSeconds,
      attempts: job.attempts,
      maxAttempts: job.maxAttempts,
      error: job.error,
      technicalReason: job.technicalReason,
      debugDetails: job.debugDetails,
      createdAt: job.createdAt,
      uploadedVideoUrl: job.uploadedVideoUrl,
      uploadedThumbnailUrl: job.uploadedThumbnailUrl,
      uploadedStoragePath: job.uploadedStoragePath,
      uploadedMediaSafety: job.uploadedMediaSafety,
      fileBlob: file instanceof Blob ? file : null,
      inputMeta: serializableInput,
    };

    await new Promise<void>((resolve) => {
      const tx = dbInstance.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore IndexedDB quota errors
  }
}

async function deleteJobFromIndexedDb(jobId: string): Promise<void> {
  const dbInstance = await openUploadQueueDb();
  if (!dbInstance) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = dbInstance.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(jobId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

async function loadJobsFromIndexedDb(): Promise<PersistedUploadJobRecord[]> {
  const dbInstance = await openUploadQueueDb();
  if (!dbInstance) return [];
  try {
    return await new Promise<PersistedUploadJobRecord[]>((resolve) => {
      const tx = dbInstance.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as PersistedUploadJobRecord[]) : [];
        list.sort((a, b) => a.createdAt - b.createdAt);
        resolve(list);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

function registerBackgroundSyncIfSupported(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.ready
    .then((registration: any) => {
      if (registration && registration.sync && typeof registration.sync.register === 'function') {
        registration.sync.register('wavelink-post-upload-sync').catch(() => {});
      }
    })
    .catch(() => {});
}

const STALE_DRAFT_STORAGE_KEYS = [
  'wavelink_creator_studio_draft',
  'wavelink_creator_studio_draft_v1',
  'wavelink_creator_studio_draft_v2',
  'wavelink_failed_post_draft',
  'wavelink_video_upload_drafts',
  'wavelink_pending_posts',
];

export function clearFailedVideoAndStudioDrafts(): void {
  if (typeof window === 'undefined') return;
  try {
    for (const key of STALE_DRAFT_STORAGE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

function sanitizeOptionalHttpUrl(url?: string): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (trimmed.startsWith('http://')) {
    return ensureHttpsMediaUrl(trimmed);
  }
  if (trimmed.startsWith('data:audio/')) {
    return 'https://wavelink.app/royalty-free/rf_afrobeat_sun.wav';
  }
  return undefined;
}

function extractTechnicalReason(rawMessage: string): { friendly: string; technical?: string } {
  const match = rawMessage.match(/^(.*?)\s*\[Reason:\s*(.*?)\]$/s);
  if (match) {
    return {
      friendly: match[1].trim(),
      technical: match[2].trim(),
    };
  }
  return { friendly: rawMessage };
}

class VideoUploadQueueManager {
  private jobs: VideoUploadJob[] = [];
  private listeners: Set<VideoQueueListener> = new Set();
  private activeHandles: Map<string, DirectVideoUploadTaskHandle> = new Map();
  private abortControllers: Map<string, AbortController> = new Map();
  private isProcessingQueue = false;
  private hasRestoredFromIndexedDb = false;
  private compressedFilesCache: Map<
    string,
    { file: File; durationSeconds: number; width: number; height: number; thumbnailUrl: string }
  > = new Map();

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.handleNetworkOnline();
      });
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('message', (event) => {
          if (event?.data?.type === 'WAVELINK_BACKGROUND_UPLOAD_SYNC') {
            this.handleNetworkOnline();
            void this.processQueue();
          }
        });
      }
      void this.restoreUnfinishedJobsFromIndexedDb();
    }
  }

  private async restoreUnfinishedJobsFromIndexedDb(): Promise<void> {
    if (this.hasRestoredFromIndexedDb) return;
    this.hasRestoredFromIndexedDb = true;

    const records = await loadJobsFromIndexedDb();
    if (records.length === 0) return;

    // One-time Step 1 cleanup: purge every old failed, cancelled, or stale stuck queue item
    // so broken legacy payloads are never retried. Uploaded files in Firebase Storage are untouched.
    let shouldRunInitialPurge = false;
    try {
      if (typeof window !== 'undefined' && !window.localStorage.getItem(QUEUE_PURGE_MIGRATION_KEY)) {
        shouldRunInitialPurge = true;
      }
    } catch {
      shouldRunInitialPurge = false;
    }

    const nowMs = Date.now();
    let purgedCount = 0;
    const restoredJobs: VideoUploadJob[] = [];
    for (const rec of records) {
      if (rec.status === 'completed' || rec.status === 'cancelled') {
        await deleteJobFromIndexedDb(rec.id);
        continue;
      }

      const isFailedOrStuck =
        rec.status === 'failed' ||
        rec.status === 'paused' ||
        nowMs - (rec.createdAt || 0) > STALE_STUCK_JOB_MS;

      if (shouldRunInitialPurge && isFailedOrStuck) {
        await deleteJobFromIndexedDb(rec.id);
        purgedCount += 1;
        continue;
      }

      let restoredFile: File | null = null;
      if (rec.fileBlob instanceof Blob) {
        const mime =
          rec.fileBlob.type ||
          (rec.mediaType === 'video' ? 'video/mp4' : 'image/jpeg');
        restoredFile = new File([rec.fileBlob], rec.fileName || 'upload_media', {
          type: mime,
          lastModified: rec.createdAt,
        });
      }

      let previewUrl = '';
      if (restoredFile) {
        try {
          previewUrl = URL.createObjectURL(restoredFile);
        } catch {}
      }

      const wasInterrupted =
        rec.status === 'uploading' ||
        rec.status === 'preparing' ||
        rec.status === 'saving' ||
        rec.status === 'queued' ||
        rec.status === 'waiting_network';

      const normalizedRestoredMedia = rec.uploadedVideoUrl
        ? (() => {
            try {
              return toStorableMediaPath(rec.uploadedVideoUrl, 'mediaUrl');
            } catch {
              return '';
            }
          })()
        : '';
      const normalizedRestoredThumb = rec.uploadedThumbnailUrl
        ? (() => {
            try {
              return toStorableMediaPath(rec.uploadedThumbnailUrl, 'thumbUrl');
            } catch {
              return '';
            }
          })()
        : '';
      const hasValidRestoredMedia = isValidStorableMediaRef(normalizedRestoredMedia);

      const hasMediaSource =
        rec.mediaType === 'text' ||
        Boolean(restoredFile) ||
        hasValidRestoredMedia ||
        Boolean(rec.inputMeta?.editedPhotoDataUrl);

      const initialStatus: VideoUploadJobStatus = !hasMediaSource
        ? 'failed'
        : wasInterrupted
        ? 'queued'
        : rec.status;

      const restoredJob: VideoUploadJob = {
        id: rec.id,
        postId: rec.postId,
        authorId: auth.currentUser?.uid || rec.authorId,
        authorEmail: rec.authorEmail,
        authorName: rec.authorName,
        authorUsername: rec.authorUsername,
        authorPhotoURL: rec.authorPhotoURL,
        mediaType: rec.mediaType || 'video',
        kind: rec.kind || 'reel',
        fileName: rec.fileName,
        fileSize: rec.fileSize,
        bytesTransferred: 0,
        formattedFileSize: rec.formattedFileSize,
        thumbnailUrl: resolveMediaDisplayUrl(normalizedRestoredThumb || rec.thumbnailUrl || ''),
        thumbnailPreviewDataUrl: rec.thumbnailPreviewDataUrl,
        videoPreviewUrl: previewUrl,
        videoWidth: rec.videoWidth,
        videoHeight: rec.videoHeight,
        isProUser: rec.isProUser,
        phase: 'preparing',
        progress: hasValidRestoredMedia ? 95 : Math.min(rec.progress || 5, 90),
        status: initialStatus,
        statusText: !hasMediaSource
          ? 'Failed to post — Tap to retry'
          : wasInterrupted
          ? 'Finishing your upload...'
          : rec.statusText || 'Failed to post — Tap to retry',
        durationSeconds: rec.durationSeconds,
        attempts: 0,
        maxAttempts: rec.maxAttempts || MAX_AUTO_RETRY_ATTEMPTS,
        restoredFromSession: wasInterrupted,
        error: !hasMediaSource
          ? 'Media file needed again after browser restart. Please re-select in Studio.'
          : rec.error,
        technicalReason: rec.technicalReason,
        debugDetails: rec.debugDetails,
        createdAt: rec.createdAt,
        uploadedVideoUrl: hasValidRestoredMedia ? normalizedRestoredMedia : undefined,
        uploadedThumbnailUrl: isValidStorableMediaRef(normalizedRestoredThumb)
          ? normalizedRestoredThumb
          : undefined,
        uploadedStoragePath: rec.uploadedStoragePath,
        uploadedMediaSafety: rec.uploadedMediaSafety,
        input: {
          ...rec.inputMeta,
          file: restoredFile,
        },
      };

      restoredJobs.push(restoredJob);
    }

    if (shouldRunInitialPurge) {
      clearFailedVideoAndStudioDrafts();
      try {
        window.localStorage.setItem(QUEUE_PURGE_MIGRATION_KEY, new Date().toISOString());
      } catch {}
      if (purgedCount > 0) {
        console.log(
          `[WaveLink Upload Queue] Cleared ${purgedCount} old failed/stuck item(s) from IndexedDB. Uploaded media in Storage was preserved.`
        );
      }
    }

    if (restoredJobs.length > 0) {
      this.jobs = [...this.jobs, ...restoredJobs];
      this.emit();
      this.waitForAuthAndProcessQueue();
    }
  }

  private waitForAuthAndProcessQueue(): void {
    if (auth.currentUser) {
      void this.processQueue();
      return;
    }
    const unsub = auth.onAuthStateChanged((user) => {
      if (user) {
        unsub();
        void this.processQueue();
      }
    });
  }

  private handleNetworkOnline(): void {
    let shouldProcess = false;
    this.jobs = this.jobs.map((job) => {
      if (job.status === 'waiting_network') {
        shouldProcess = true;
        return {
          ...job,
          status: 'queued',
          statusText: job.restoredFromSession
            ? 'Finishing your upload...'
            : 'Back online — resuming upload...',
        };
      }
      return job;
    });
    if (shouldProcess) {
      this.emit();
      void this.processQueue();
    }
  }

  public getJobs(): VideoUploadJob[] {
    return [...this.jobs];
  }

  public subscribe(listener: VideoQueueListener): () => void {
    this.listeners.add(listener);
    listener(this.getJobs());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = this.getJobs();
    this.listeners.forEach((listener) => {
      try {
        listener(snapshot);
      } catch (err) {
        console.error('VideoUploadQueue listener error:', err);
      }
    });
  }

  private updateJob(jobId: string, patch: Partial<VideoUploadJob>, persist = true): void {
    let updatedJob: VideoUploadJob | undefined;
    this.jobs = this.jobs.map((job) => {
      if (job.id === jobId) {
        updatedJob = { ...job, ...patch };
        return updatedJob;
      }
      return job;
    });
    this.emit();
    if (persist && updatedJob) {
      void saveJobToIndexedDb(updatedJob);
    }
  }

  public clearFailedJobs(): void {
    clearFailedVideoAndStudioDrafts();
    this.jobs.forEach((j) => {
      if (j.status === 'failed' || j.status === 'cancelled') {
        if (j.videoPreviewUrl) {
          try {
            URL.revokeObjectURL(j.videoPreviewUrl);
          } catch {}
        }
        this.compressedFilesCache.delete(j.id);
        void deleteJobFromIndexedDb(j.id);
      }
    });
    this.jobs = this.jobs.filter((j) => j.status !== 'failed' && j.status !== 'cancelled');
    this.emit();
  }

  /**
   * Step 1 manual/automated queue cleanup:
   * Removes every failed, cancelled, paused, or stuck item from BOTH IndexedDB and in-memory state.
   * Never deletes uploaded media files from Firebase Storage.
   */
  public async purgeAllFailedAndStuckJobs(): Promise<number> {
    clearFailedVideoAndStudioDrafts();
    let removedCount = 0;

    // 1. Cancel and clear non-completed in-memory items that are failed, cancelled, paused, or stuck
    const retainedJobs: VideoUploadJob[] = [];
    for (const j of this.jobs) {
      const isActivelyUploading = j.status === 'uploading' && Date.now() - j.createdAt < STALE_STUCK_JOB_MS;
      if (j.status === 'completed' || isActivelyUploading) {
        retainedJobs.push(j);
        continue;
      }
      const abortCtrl = this.abortControllers.get(j.id);
      if (abortCtrl) {
        try {
          abortCtrl.abort();
        } catch {}
        this.abortControllers.delete(j.id);
      }
      const handle = this.activeHandles.get(j.id);
      if (handle) {
        try {
          handle.cancel();
        } catch {}
        this.activeHandles.delete(j.id);
      }
      if (j.videoPreviewUrl) {
        try {
          URL.revokeObjectURL(j.videoPreviewUrl);
        } catch {}
      }
      this.compressedFilesCache.delete(j.id);
      await deleteJobFromIndexedDb(j.id);
      removedCount += 1;
    }
    this.jobs = retainedJobs;
    this.emit();

    // 2. Also sweep any orphaned records remaining directly in IndexedDB
    const storedRecords = await loadJobsFromIndexedDb();
    const retainedIds = new Set(retainedJobs.map((j) => j.id));
    for (const rec of storedRecords) {
      if (!retainedIds.has(rec.id)) {
        await deleteJobFromIndexedDb(rec.id);
        removedCount += 1;
      }
    }

    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(QUEUE_PURGE_MIGRATION_KEY, new Date().toISOString());
      }
    } catch {}

    console.log(
      `[WaveLink Upload Queue] Purged ${removedCount} failed/stuck queue item(s). Uploaded media files in Storage were kept untouched.`
    );
    return removedCount;
  }

  public enqueue(input: VideoPostUploadJobInput): string {
    const now = Date.now();
    const resolvedMediaType: 'video' | 'image' | 'text' =
      input.mediaType || (input.file ? 'video' : 'text');
    const resolvedKind: 'post' | 'reel' | 'spark' =
      input.kind || (resolvedMediaType === 'video' ? 'reel' : 'post');

    const postId =
      input.postId ||
      `${resolvedKind === 'spark' ? 'spark' : 'post'}_${now}_${Math.random()
        .toString(36)
        .substring(2, 7)}`;
    const jobId = `upjob_${now}_${Math.random().toString(36).substring(2, 7)}`;
    const isProUser = Boolean(input.isProUser ?? true);
    const maxSec = resolvedKind === 'spark' ? 30 : getMaxVideoDurationSeconds(isProUser);
    const initialDuration =
      resolvedMediaType === 'video'
        ? Math.min(maxSec, Math.max(1, (input.trimEnd ?? maxSec) - (input.trimStart ?? 0)))
        : 0;

    const normalizedCaption = input.caption ?? input.content ?? '';
    const normalizedThumb =
      input.customThumbnailUrl ||
      input.customThumbnailDataUrl ||
      input.editedPhotoDataUrl ||
      '';
    const safeAuthorAvatar = sanitizeAvatarUrlForFirestore(
      input.authorPhotoURL,
      input.authorId
    );
    const rawFileSize = input.file instanceof Blob ? input.file.size : 0;
    const initialSizeLabel =
      resolvedMediaType === 'text' ? 'Text post' : formatVideoFileSize(rawFileSize);
    let previewUrl = '';
    if (input.file instanceof Blob) {
      try {
        previewUrl = URL.createObjectURL(input.file);
      } catch {}
    }

    const activeJobsCount = this.jobs.filter(
      (j) =>
        j.status === 'queued' ||
        j.status === 'preparing' ||
        j.status === 'uploading' ||
        j.status === 'saving'
    ).length;

    const newJob: VideoUploadJob = {
      id: jobId,
      postId,
      authorId: auth.currentUser?.uid || input.authorId,
      authorEmail: input.authorEmail || auth.currentUser?.email || '',
      authorName: input.authorName || auth.currentUser?.displayName || 'Creator',
      authorUsername: input.authorUsername || '@waver',
      authorPhotoURL: safeAuthorAvatar,
      mediaType: resolvedMediaType,
      kind: resolvedKind,
      fileName:
        (input.file as File)?.name ||
        (resolvedMediaType === 'video'
          ? 'video.mp4'
          : resolvedMediaType === 'image'
          ? 'photo.jpg'
          : 'text.txt'),
      fileSize: rawFileSize,
      bytesTransferred: 0,
      formattedFileSize: initialSizeLabel,
      thumbnailUrl: isValidStorableMediaRef(normalizedThumb)
        ? resolveMediaDisplayUrl(normalizedThumb)
        : '',
      thumbnailPreviewDataUrl: normalizedThumb.startsWith('data:image/')
        ? normalizedThumb
        : previewUrl,
      videoPreviewUrl: previewUrl,
      isProUser,
      phase: 'preparing',
      progress: isValidStorableMediaRef(input.preUploadedMediaUrl) ? 95 : 5,
      status: 'queued',
      statusText:
        activeJobsCount > 0
          ? `Queued (#${activeJobsCount + 1}) • ${initialSizeLabel}`
          : `Posting... (${initialSizeLabel})`,
      durationSeconds: initialDuration,
      attempts: 0,
      maxAttempts: MAX_AUTO_RETRY_ATTEMPTS,
      restoredFromSession: false,
      uploadedVideoUrl: isValidStorableMediaRef(input.preUploadedMediaUrl)
        ? toStorableMediaPath(input.preUploadedMediaUrl, 'mediaUrl')
        : undefined,
      uploadedThumbnailUrl: isValidStorableMediaRef(input.preUploadedThumbUrl)
        ? toStorableMediaPath(input.preUploadedThumbUrl, 'thumbUrl')
        : undefined,
      createdAt: now,
      input: {
        ...input,
        postId,
        mediaType: resolvedMediaType,
        kind: resolvedKind,
        authorId: auth.currentUser?.uid || input.authorId,
        authorPhotoURL: safeAuthorAvatar,
        isProUser,
        caption: normalizedCaption,
        customThumbnailUrl: normalizedThumb || undefined,
        songTitle: input.songTitle ?? input.songMetadata?.songTitle,
        songArtist: input.songArtist ?? input.songMetadata?.songArtist,
        songAlbumArt: sanitizeOptionalHttpUrl(
          input.songAlbumArt ?? input.songMetadata?.songAlbumArt
        ),
        songPreviewUrl: sanitizeOptionalHttpUrl(
          input.songPreviewUrl ?? input.songMetadata?.songPreviewUrl
        ),
        songAlbumName: input.songAlbumName ?? input.songMetadata?.songAlbumName,
        songStartTime: input.songStartTime ?? input.songMetadata?.songStartTime,
        songVolume: input.songVolume ?? input.songMetadata?.songVolume,
      },
    };

    // Keep existing jobs (including failed ones so user never loses failed drafts) and append new job
    this.jobs = [...this.jobs, newJob];
    this.emit();
    void saveJobToIndexedDb(newJob);
    registerBackgroundSyncIfSupported();

    void this.processQueue();
    return jobId;
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessingQueue) return;
    this.isProcessingQueue = true;

    try {
      while (true) {
        const nextJob = this.jobs.find((j) => j.status === 'queued');
        if (!nextJob) break;
        await this.runJobWithRetries(nextJob.id);
      }
    } finally {
      this.isProcessingQueue = false;
    }
  }

  public pauseJob(jobId: string): void {
    const handle = this.activeHandles.get(jobId);
    if (handle) {
      handle.pause();
    }
    const abortCtrl = this.abortControllers.get(jobId);
    if (abortCtrl) {
      abortCtrl.abort();
      this.abortControllers.delete(jobId);
    }
    this.updateJob(jobId, {
      status: 'paused',
      statusText: 'Upload paused',
    });
  }

  public resumeJob(jobId: string): void {
    const handle = this.activeHandles.get(jobId);
    if (handle) {
      handle.resume();
      this.updateJob(jobId, {
        status: 'uploading',
        statusText: 'Resuming upload...',
      });
      return;
    }
    this.updateJob(jobId, {
      status: 'queued',
      statusText: 'Resuming upload...',
    });
    void this.processQueue();
  }

  public cancelJob(jobId: string): void {
    const target = this.jobs.find((j) => j.id === jobId);
    if (target?.videoPreviewUrl) {
      try {
        URL.revokeObjectURL(target.videoPreviewUrl);
      } catch {}
    }
    const abortCtrl = this.abortControllers.get(jobId);
    if (abortCtrl) {
      abortCtrl.abort();
      this.abortControllers.delete(jobId);
    }
    const handle = this.activeHandles.get(jobId);
    if (handle) {
      handle.cancel();
      this.activeHandles.delete(jobId);
    }
    this.compressedFilesCache.delete(jobId);
    void deleteJobFromIndexedDb(jobId);
    this.jobs = this.jobs.filter((j) => j.id !== jobId);
    this.emit();
  }

  /**
   * Retries a failed upload job.
   * CRITICAL: Rebuilds the post fresh from the CURRENT code (`savePostDocument`) using the
   * current signed-in user's UID and the already-uploaded media path (`/api/cloudflare/media/...`
   * or `https://` URL) — never from an old saved payload, and never re-uploading an already-uploaded file.
   */
  public retryJob(jobId: string): void {
    const target = this.jobs.find((j) => j.id === jobId);
    if (!target) return;

    let normalizedUploadedMedia = '';
    if (target.uploadedVideoUrl) {
      try {
        normalizedUploadedMedia = toStorableMediaPath(target.uploadedVideoUrl, 'mediaUrl');
      } catch {
        normalizedUploadedMedia = '';
      }
    }
    let normalizedUploadedThumb = '';
    if (target.uploadedThumbnailUrl) {
      try {
        normalizedUploadedThumb = toStorableMediaPath(target.uploadedThumbnailUrl, 'thumbUrl');
      } catch {
        normalizedUploadedThumb = '';
      }
    }

    const alreadyUploaded = isValidStorableMediaRef(normalizedUploadedMedia);
    const freshUid = auth.currentUser?.uid || target.authorId;

    this.updateJob(jobId, {
      authorId: freshUid,
      status: 'queued',
      phase: alreadyUploaded ? 'uploading' : 'preparing',
      progress: alreadyUploaded ? 96 : 5,
      attempts: 0,
      error: undefined,
      technicalReason: undefined,
      debugDetails: undefined,
      uploadedVideoUrl: alreadyUploaded ? normalizedUploadedMedia : target.uploadedVideoUrl,
      uploadedThumbnailUrl: isValidStorableMediaRef(normalizedUploadedThumb)
        ? normalizedUploadedThumb
        : target.uploadedThumbnailUrl,
      input: {
        ...target.input,
        authorId: freshUid,
        preUploadedMediaUrl: alreadyUploaded
          ? normalizedUploadedMedia
          : target.input.preUploadedMediaUrl,
        preUploadedThumbUrl: isValidStorableMediaRef(normalizedUploadedThumb)
          ? normalizedUploadedThumb
          : target.input.preUploadedThumbUrl,
      },
      statusText: alreadyUploaded
        ? 'Rebuilding post from uploaded media...'
        : 'Retrying upload...',
    });

    void this.processQueue();
  }

  public dismissJob(jobId: string): void {
    const target = this.jobs.find((j) => j.id === jobId);
    if (target?.videoPreviewUrl) {
      try {
        URL.revokeObjectURL(target.videoPreviewUrl);
      } catch {}
    }
    this.jobs = this.jobs.filter((j) => j.id !== jobId);
    this.compressedFilesCache.delete(jobId);
    void deleteJobFromIndexedDb(jobId);
    this.emit();
  }

  /**
   * Attempts Firebase Storage `uploadBytesResumable` with a 30s no-progress watchdog,
   * and returns the `https://` download URL on success or `null` if Firebase Storage
   * is unavailable/restricted so the caller can seamlessly use the WaveLink media uploader.
   */
  private async tryFirebaseStorageResumableUpload(params: {
    jobId: string;
    postId: string;
    authorId: string;
    blob: Blob;
    fileName: string;
    contentType: string;
    signal: AbortSignal;
    onProgress: (pct: number, loaded: number, total: number) => void;
  }): Promise<{ downloadUrl: string; storagePath: string } | null> {
    try {
      const storage = getStorage();
      const safeExt =
        params.fileName.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '') ||
        (params.contentType.startsWith('video/') ? 'mp4' : 'jpg');
      const path = `posts/${params.authorId}/${params.postId}_${Date.now()}.${safeExt}`;
      const fileRef = storageRef(storage, path);

      return await new Promise<{ downloadUrl: string; storagePath: string } | null>((resolve) => {
        let settled = false;
        let watchdog: ReturnType<typeof setTimeout> | null = null;

        const finish = (res: { downloadUrl: string; storagePath: string } | null) => {
          if (settled) return;
          settled = true;
          if (watchdog) clearTimeout(watchdog);
          resolve(res);
        };

        const resetWatchdog = (ms = 6000) => {
          if (watchdog) clearTimeout(watchdog);
          watchdog = setTimeout(() => {
            try {
              uploadTask.cancel();
            } catch {}
            finish(null);
          }, ms);
        };

        const uploadTask = uploadBytesResumable(fileRef, params.blob, {
          contentType: params.contentType,
        });

        // Start with 6s initial handshake check; once bytes flow, extend to 30s no-progress timeout
        resetWatchdog(6000);

        const onAbort = () => {
          try {
            uploadTask.cancel();
          } catch {}
          finish(null);
        };
        params.signal.addEventListener('abort', onAbort, { once: true });

        uploadTask.on(
          'state_changed',
          (snapshot) => {
            if (snapshot.bytesTransferred > 0) {
              resetWatchdog(NO_PROGRESS_TIMEOUT_MS);
              const total = snapshot.totalBytes || params.blob.size || 1;
              const pct = Math.max(1, Math.min(99, Math.round((snapshot.bytesTransferred / total) * 100)));
              params.onProgress(pct, snapshot.bytesTransferred, total);
            }
          },
          () => {
            finish(null);
          },
          async () => {
            try {
              const url = await getDownloadURL(uploadTask.snapshot.ref);
              if (url && url.startsWith('https://')) {
                finish({ downloadUrl: url, storagePath: path });
                return;
              }
            } catch {
              // ignore
            }
            finish(null);
          }
        );
      });
    } catch {
      return null;
    }
  }

  private async runJobWithRetries(jobId: string): Promise<void> {
    const current = this.jobs.find((j) => j.id === jobId);
    if (!current || current.status === 'cancelled' || current.status === 'paused') {
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.updateJob(jobId, {
        status: 'waiting_network',
        statusText: 'Offline — will resume automatically when online',
      });
      return;
    }

    this.updateJob(
      jobId,
      {
        attempts: 1,
        error: undefined,
        technicalReason: undefined,
        debugDetails: undefined,
      },
      false
    );

    try {
      await this.executeSingleAttempt(jobId, 1);
      return;
    } catch (error: any) {
      this.activeHandles.delete(jobId);
      const afterAttemptJob = this.jobs.find((j) => j.id === jobId);
      if (!afterAttemptJob || afterAttemptJob.status === 'cancelled' || afterAttemptJob.status === 'paused') {
        return;
      }

      const rawMsg = error instanceof Error ? error.message : String(error || '');
      if (rawMsg === 'UPLOAD_CANCELLED') {
        this.cancelJob(jobId);
        return;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.updateJob(jobId, {
          status: 'waiting_network',
          statusText: 'Connection dropped — waiting for internet to resume...',
        });
        return;
      }

      // Final failure state — stop automatic retry loop; retry at most once when user taps Retry
      const formattedError = formatVideoUploadError(error, {
        fileSize: afterAttemptJob.fileSize,
        maxAllowedSeconds: afterAttemptJob.kind === 'spark' ? 30 : 90,
        isProUser: afterAttemptJob.isProUser,
        storagePath: `wavelink/${afterAttemptJob.authorId}/${afterAttemptJob.postId}`,
      });
      const { friendly, technical } = extractTechnicalReason(formattedError);

      const hasUploadedLink = isValidStorableMediaRef(afterAttemptJob.uploadedVideoUrl);

      console.error('[WaveLink Upload Queue Failed]', {
        jobId,
        postId: afterAttemptJob.postId,
        kind: afterAttemptJob.kind,
        mediaType: afterAttemptJob.mediaType,
        fileSize: afterAttemptJob.fileSize,
        friendlyError: friendly,
        technicalReason: technical || rawMsg,
        error,
      });

      this.updateJob(jobId, {
        status: 'failed',
        error: friendly,
        technicalReason: technical || (rawMsg !== friendly ? rawMsg : undefined),
        debugDetails: error?.debugDetails,
        statusText: hasUploadedLink
          ? 'Failed to post — Tap Retry to save (media already uploaded)'
          : 'Failed to post — Tap Retry',
      });

      if (afterAttemptJob.input.onError) {
        try {
          afterAttemptJob.input.onError(formattedError, jobId);
        } catch {}
      }
      return;
    }
  }

  private async executeSingleAttempt(jobId: string, _attempt: number): Promise<void> {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return;

    const { input, postId, isProUser, mediaType, kind } = job;
    const activeUid = auth.currentUser?.uid || job.authorId;
    const abortController = new AbortController();
    this.abortControllers.set(jobId, abortController);
    const cleanedCaption = sanitizeVideoCaptionText(input.caption ?? input.content ?? '');
    const safeAuthorPhotoUrl = ensureHttpsMediaUrl(
      sanitizeAvatarUrlForFirestore(input.authorPhotoURL, activeUid)
    );

    // =========================================================================
    // BRANCH 1: TEXT POST OR TEXT SPARK
    // =========================================================================
    if (mediaType === 'text' && (!input.sparkSlides || input.sparkSlides.length <= 1)) {
      this.updateJob(jobId, {
        phase: 'uploading',
        status: 'saving',
        progress: 85,
        statusText: job.restoredFromSession ? 'Finishing your upload...' : 'Saving post...',
      });

      if (kind === 'spark') {
        const nowMs = Date.now();
        const savedSpark = await saveSparkDocument({
          id: postId,
          authorId: activeUid,
          authorEmail: input.authorEmail || auth.currentUser?.email || '',
          authorName: input.authorName || auth.currentUser?.displayName || 'Creator',
          authorUsername: input.authorUsername || '@waver',
          authorPhoto: safeAuthorPhotoUrl,
          authorPhotoURL: safeAuthorPhotoUrl,
          kind: 'spark',
          type: 'text',
          mediaType: 'text',
          text: cleanedCaption.slice(0, 600),
          caption: cleanedCaption.slice(0, 600),
          textBgColor: input.textBgColor,
          legendaryTag: '✨ Spark',
          mediaUrl: '',
          thumbUrl: '',
          duration: 0,
          audience: input.audience || 'public',
          commentsOn: input.allowComments !== undefined ? input.allowComments : true,
          songTitle: input.songTitle,
          songArtist: input.songArtist,
          songAlbumArt: sanitizeOptionalHttpUrl(input.songAlbumArt),
          songPreviewUrl: sanitizeOptionalHttpUrl(input.songPreviewUrl),
          createdAt: new Date(nowMs).toISOString(),
          expiresAt: new Date(nowMs + 24 * 60 * 60 * 1000).toISOString(),
        });
        this.completeJobSuccess(jobId, postId, undefined, savedSpark);
        return;
      }

      const savedPost = await savePostDocument({
        id: postId,
        authorId: activeUid,
        authorEmail: input.authorEmail || auth.currentUser?.email || '',
        authorName: input.authorName || auth.currentUser?.displayName || 'Creator',
        authorUsername: input.authorUsername || '@waver',
        authorPhoto: safeAuthorPhotoUrl,
        authorPhotoURL: safeAuthorPhotoUrl,
        kind: 'post',
        type: 'text',
        mediaType: 'text',
        text: cleanedCaption,
        content: cleanedCaption,
        textBgColor: input.textBgColor,
        mediaUrl: '',
        thumbUrl: '',
        duration: 0,
        audience: input.audience || 'public',
        locationTag: input.locationTag,
        commentsOn: input.allowComments !== undefined ? input.allowComments : true,
        allowComments: input.allowComments !== undefined ? input.allowComments : true,
        hashtags: input.hashtags,
        mentions: input.mentions,
        challengeId: input.challengeId,
        challengeHashtag: input.challengeHashtag,
        authorHighlightedBadgeId: input.authorHighlightedBadgeId || undefined,
        songTitle: input.songTitle,
        songArtist: input.songArtist,
        songAlbumArt: sanitizeOptionalHttpUrl(input.songAlbumArt),
        songPreviewUrl: sanitizeOptionalHttpUrl(input.songPreviewUrl),
        songAlbumName: input.songAlbumName,
        songStartTime: input.songStartTime,
        songVolume: input.songVolume,
      });

      this.completeJobSuccess(jobId, postId, savedPost);
      return;
    }

    // =========================================================================
    // BRANCH 2: PHOTO POST OR PHOTO SPARK
    // =========================================================================
    if (mediaType === 'image' && (!input.sparkSlides || input.sparkSlides.length <= 1)) {
      let finalStorableImageUrl = '';
      if (job.uploadedVideoUrl) {
        try {
          finalStorableImageUrl = toStorableMediaPath(job.uploadedVideoUrl, 'mediaUrl');
        } catch {
          finalStorableImageUrl = '';
        }
      }

      if (!isValidStorableMediaRef(finalStorableImageUrl)) {
        this.updateJob(
          jobId,
          {
            phase: 'preparing',
            status: 'preparing',
            progress: 12,
            statusText: job.restoredFromSession
              ? 'Finishing your upload...'
              : 'Preparing photo...',
          },
          false
        );

        const sourceForCompression =
          input.editedPhotoDataUrl || input.file || job.thumbnailPreviewDataUrl || '';
        if (!sourceForCompression) {
          throw new Error('Photo file is missing. Please select a photo and try again.');
        }

        const compressed = await compressImageForUpload(sourceForCompression, {
          maxWidth: 1440,
          maxHeight: 1440,
          targetMaxBytes: 900 * 1024,
        });

        if (abortController.signal.aborted) throw new Error('UPLOAD_CANCELLED');

        const totalBytes = compressed.blob.size;
        const sizeLabel = formatVideoFileSize(totalBytes);
        this.updateJob(
          jobId,
          {
            phase: 'uploading',
            status: 'uploading',
            fileSize: totalBytes,
            formattedFileSize: sizeLabel,
            progress: 18,
            statusText: job.restoredFromSession
              ? `Finishing your upload (18%)...`
              : `Uploading photo (18% • ${sizeLabel})...`,
          },
          false
        );

        // Try Firebase Storage uploadBytesResumable first, then fall back to WaveLink Cloudflare media route
        const fbUpload = await this.tryFirebaseStorageResumableUpload({
          jobId,
          postId,
          authorId: activeUid,
          blob: compressed.blob,
          fileName: job.fileName || 'photo.jpg',
          contentType: compressed.blob.type || 'image/jpeg',
          signal: abortController.signal,
          onProgress: (pct, loaded, total) => {
            this.updateJob(
              jobId,
              {
                phase: 'uploading',
                status: 'uploading',
                progress: pct,
                bytesTransferred: loaded,
                fileSize: total,
                formattedFileSize: `${formatVideoFileSize(loaded)} / ${formatVideoFileSize(total)}`,
                statusText: job.restoredFromSession
                  ? `Finishing your upload (${pct}%)...`
                  : `Uploading photo (${pct}%)...`,
              },
              false
            );
          },
        });

        if (fbUpload && fbUpload.downloadUrl.startsWith('https://')) {
          finalStorableImageUrl = toStorableMediaPath(fbUpload.downloadUrl, 'mediaUrl');
        } else {
          const uploadedRes = await uploadImageToCloudinary(
            compressed.blob,
            (pct: number) => {
              const clamped = Math.max(18, Math.min(95, pct));
              this.updateJob(
                jobId,
                {
                  phase: 'uploading',
                  status: 'uploading',
                  progress: clamped,
                  statusText: job.restoredFromSession
                    ? `Finishing your upload (${clamped}%)...`
                    : `Uploading photo (${clamped}%)...`,
                },
                false
              );
            },
            {
              maxWidth: 1440,
              maxHeight: 1440,
              targetMaxBytes: 900 * 1024,
              signal: abortController.signal,
            }
          );
          finalStorableImageUrl = toStorableMediaPath(uploadedRes.secureUrl, 'mediaUrl');
        }

        if (!isValidStorableMediaRef(finalStorableImageUrl)) {
          throw new Error('Media server did not return a valid photo path or https:// link.');
        }

        // Persist the canonical relative path / https:// URL BEFORE Firestore save so retry never re-uploads!
        this.updateJob(jobId, {
          uploadedVideoUrl: finalStorableImageUrl,
          uploadedThumbnailUrl: finalStorableImageUrl,
          thumbnailUrl: resolveMediaDisplayUrl(finalStorableImageUrl),
          status: 'saving',
          progress: 96,
          statusText: 'Saving post...',
        });
      } else {
        this.updateJob(
          jobId,
          {
            status: 'saving',
            progress: 96,
            statusText: 'Saving post (reusing uploaded photo)...',
          },
          false
        );
      }
      const finalHttpsImageUrl = finalStorableImageUrl;

      if (kind === 'spark') {
        const nowMs = Date.now();
        const savedSpark = await saveSparkDocument({
          id: postId,
          authorId: activeUid,
          authorEmail: input.authorEmail || auth.currentUser?.email || '',
          authorName: input.authorName || auth.currentUser?.displayName || 'Creator',
          authorUsername: input.authorUsername || '@waver',
          authorPhoto: safeAuthorPhotoUrl,
          authorPhotoURL: safeAuthorPhotoUrl,
          kind: 'spark',
          type: 'image',
          mediaType: 'image',
          text: cleanedCaption.slice(0, 600),
          caption: cleanedCaption.slice(0, 600),
          legendaryTag: '✨ Spark',
          mediaUrl: finalHttpsImageUrl,
          thumbUrl: finalHttpsImageUrl,
          thumbnailUrl: finalHttpsImageUrl,
          duration: 0,
          audience: input.audience || 'public',
          commentsOn: input.allowComments !== undefined ? input.allowComments : true,
          songTitle: input.songTitle,
          songArtist: input.songArtist,
          songAlbumArt: sanitizeOptionalHttpUrl(input.songAlbumArt),
          songPreviewUrl: sanitizeOptionalHttpUrl(input.songPreviewUrl),
          createdAt: new Date(nowMs).toISOString(),
          expiresAt: new Date(nowMs + 24 * 60 * 60 * 1000).toISOString(),
        });
        this.completeJobSuccess(jobId, postId, undefined, savedSpark);
        return;
      }

      const savedPost = await savePostDocument({
        id: postId,
        authorId: activeUid,
        authorEmail: input.authorEmail || auth.currentUser?.email || '',
        authorName: input.authorName || auth.currentUser?.displayName || 'Creator',
        authorUsername: input.authorUsername || '@waver',
        authorPhoto: safeAuthorPhotoUrl,
        authorPhotoURL: safeAuthorPhotoUrl,
        kind: 'post',
        type: 'image',
        mediaType: 'image',
        text: cleanedCaption,
        content: cleanedCaption,
        mediaUrl: finalHttpsImageUrl,
        imageUrl: finalHttpsImageUrl,
        imageUrls: [finalHttpsImageUrl],
        thumbUrl: finalHttpsImageUrl,
        thumbnailUrl: finalHttpsImageUrl,
        duration: 0,
        aspectRatio: input.aspectRatio,
        audience: input.audience || 'public',
        locationTag: input.locationTag,
        commentsOn: input.allowComments !== undefined ? input.allowComments : true,
        allowComments: input.allowComments !== undefined ? input.allowComments : true,
        hashtags: input.hashtags,
        mentions: input.mentions,
        challengeId: input.challengeId,
        challengeHashtag: input.challengeHashtag,
        authorHighlightedBadgeId: input.authorHighlightedBadgeId || undefined,
        songTitle: input.songTitle,
        songArtist: input.songArtist,
        songAlbumArt: sanitizeOptionalHttpUrl(input.songAlbumArt),
        songPreviewUrl: sanitizeOptionalHttpUrl(input.songPreviewUrl),
        songAlbumName: input.songAlbumName,
        songStartTime: input.songStartTime,
        songVolume: input.songVolume,
      });

      this.completeJobSuccess(jobId, postId, savedPost);
      return;
    }

    // =========================================================================
    // BRANCH 3: MULTI-SLIDE SPARK DECK
    // =========================================================================
    if (kind === 'spark' && input.sparkSlides && input.sparkSlides.length > 1) {
      const slides = input.sparkSlides;
      const totalSlides = slides.length;
      const nowMs = Date.now();
      const batchId = `batch_${nowMs}_${Math.random().toString(36).substring(2, 6)}`;
      let lastSavedSpark: Spark | undefined;

      for (let i = 0; i < totalSlides; i++) {
        const slide = slides[i];
        const sparkId = slide.id.startsWith('spark_')
          ? slide.id
          : `spark_${nowMs + i}_${Math.random().toString(36).substring(2, 7)}`;

        let slideMediaUrl = slide.uploadedMediaUrl || '';
        let slideThumbUrl = slide.uploadedThumbUrl || '';
        const slideDuration = Math.min(30, Math.round(slide.durationSeconds || 0));

        if (!isValidStorableMediaRef(slideMediaUrl)) {
          if (slide.type === 'image') {
            const compressed = await compressImageForUpload(
              slide.file || slide.previewDataUrl || '',
              { maxWidth: 1440, maxHeight: 1440, targetMaxBytes: 900 * 1024 }
            );
            const uploadedRes = await uploadImageToCloudinary(
              compressed.blob,
              (pct: number) => {
                const overall = Math.round(((i + pct / 100) / totalSlides) * 90);
                this.updateJob(
                  jobId,
                  {
                    status: 'uploading',
                    progress: Math.max(10, overall),
                    statusText: `Uploading Spark ${i + 1}/${totalSlides} (${pct}%)...`,
                  },
                  false
                );
              },
              { signal: abortController.signal }
            );
            slideMediaUrl = toStorableMediaPath(uploadedRes.secureUrl, 'mediaUrl');
            slideThumbUrl = toStorableMediaPath(
              uploadedRes.thumbnailUrl || uploadedRes.secureUrl,
              'thumbUrl'
            );
            slide.uploadedMediaUrl = slideMediaUrl;
            slide.uploadedThumbUrl = slideThumbUrl;
          } else if (slide.type === 'video' && slide.file instanceof Blob) {
            const videoFile =
              slide.file instanceof File
                ? slide.file
                : new File([slide.file], 'spark_video.mp4', { type: slide.file.type || 'video/mp4' });
            const handle = startDirectVideoUploadToCloudinary({
              postId: sparkId,
              userId: activeUid,
              file: videoFile,
              durationSeconds: slideDuration || 15,
              isProUser: true,
              onProgress: (pct) => {
                const overall = Math.round(((i + pct / 100) / totalSlides) * 90);
                this.updateJob(
                  jobId,
                  {
                    status: 'uploading',
                    progress: Math.max(10, overall),
                    statusText: `Uploading Spark ${i + 1}/${totalSlides} (${pct}%)...`,
                  },
                  false
                );
              },
            });
            this.activeHandles.set(jobId, handle);
            const res = await handle.promise;
            this.activeHandles.delete(jobId);
            slideMediaUrl = toStorableMediaPath(res.videoUrl, 'mediaUrl');
            slideThumbUrl = res.thumbnailUrl ? toStorableMediaPath(res.thumbnailUrl, 'thumbUrl') : '';
            slide.uploadedMediaUrl = slideMediaUrl;
            slide.uploadedThumbUrl = slideThumbUrl;
          }
        }

        lastSavedSpark = await saveSparkDocument({
          id: sparkId,
          batchId,
          slideIndex: i,
          totalSlides,
          authorId: activeUid,
          authorEmail: input.authorEmail || auth.currentUser?.email || '',
          authorName: input.authorName || auth.currentUser?.displayName || 'Creator',
          authorUsername: input.authorUsername || '@waver',
          authorPhoto: safeAuthorPhotoUrl,
          authorPhotoURL: safeAuthorPhotoUrl,
          kind: 'spark',
          type: slide.type,
          mediaType: slide.type,
          text: (slide.text || cleanedCaption).slice(0, 600),
          caption: (slide.text || cleanedCaption).slice(0, 600),
          textBgColor: slide.type === 'text' ? slide.textBgColor || input.textBgColor : undefined,
          legendaryTag: '✨ Spark',
          mediaUrl: slideMediaUrl,
          thumbUrl: slideThumbUrl,
          thumbnailUrl: slideThumbUrl || undefined,
          duration: slide.type === 'video' ? slideDuration : 0,
          videoDurationSeconds: slide.type === 'video' ? slideDuration : undefined,
          audience: input.audience || 'public',
          commentsOn: input.allowComments !== undefined ? input.allowComments : true,
          songTitle: input.songTitle,
          songArtist: input.songArtist,
          songAlbumArt: sanitizeOptionalHttpUrl(input.songAlbumArt),
          songPreviewUrl: sanitizeOptionalHttpUrl(input.songPreviewUrl),
          createdAt: new Date(nowMs + i * 1000).toISOString(),
          expiresAt: new Date(nowMs + 24 * 60 * 60 * 1000).toISOString(),
        });
      }

      this.completeJobSuccess(jobId, postId, undefined, lastSavedSpark);
      return;
    }

    // =========================================================================
    // BRANCH 4: VIDEO POST, REEL, OR VIDEO SPARK
    // =========================================================================
    const maxAllowedSeconds = kind === 'spark' ? 30 : getMaxVideoDurationSeconds(isProUser);
    let finalVideoUrl = '';
    if (job.uploadedVideoUrl) {
      try {
        finalVideoUrl = toStorableMediaPath(job.uploadedVideoUrl, 'mediaUrl');
      } catch {
        finalVideoUrl = '';
      }
    }
    let finalThumbUrl = '';
    if (job.uploadedThumbnailUrl) {
      try {
        finalThumbUrl = toStorableMediaPath(job.uploadedThumbnailUrl, 'thumbUrl');
      } catch {
        finalThumbUrl = '';
      }
    }
    let finalStoragePath = job.uploadedStoragePath || '';
    let finalDuration = job.durationSeconds || 10;
    let finalWidth = job.videoWidth || 720;
    let finalHeight = job.videoHeight || 1280;
    let finalMediaSafety: MediaSafetyLevel = job.uploadedMediaSafety || 'safe';

    const hasCachedHttpsUpload = isValidStorableMediaRef(finalVideoUrl);

    if (!hasCachedHttpsUpload) {
      if (!input.file) {
        throw new Error('Video file is missing. Please re-select your video in Studio.');
      }
      const rawVideoFile =
        input.file instanceof File
          ? input.file
          : new File([input.file], job.fileName || 'video.mp4', {
              type: input.file.type || 'video/mp4',
            });

      let prepared = this.compressedFilesCache.get(jobId);

      // Step 1: Inspect/trim video in browser
      if (!prepared) {
        const rawSizeLabel = formatVideoFileSize(rawVideoFile.size);
        this.updateJob(
          jobId,
          {
            phase: 'preparing',
            status: 'preparing',
            progress: 6,
            formattedFileSize: rawSizeLabel,
            statusText: job.restoredFromSession
              ? 'Finishing your upload...'
              : `Preparing video (${rawSizeLabel})...`,
          },
          false
        );

        const compressed = await compressVideoBeforeUpload(rawVideoFile, {
          trimStart: input.trimStart,
          trimEnd: input.trimEnd,
          isProUser,
          signal: abortController.signal,
          onProgress: (pct, label) => {
            const text = job.restoredFromSession
              ? `Finishing your upload (${pct}%)...`
              : label || `Preparing video (${pct}%)...`;
            this.updateJob(
              jobId,
              {
                phase: 'preparing',
                status: 'preparing',
                progress: Math.max(5, Math.min(20, Math.round(pct * 0.2))),
                statusText: text,
              },
              false
            );
          },
        });

        if (abortController.signal.aborted) throw new Error('UPLOAD_CANCELLED');

        prepared = {
          file: compressed.file,
          durationSeconds: Math.min(maxAllowedSeconds, compressed.durationSeconds),
          width: compressed.width,
          height: compressed.height,
          thumbnailUrl: input.customThumbnailUrl || input.customThumbnailDataUrl || '',
        };
        this.compressedFilesCache.set(jobId, prepared);

        const compressedSizeLabel = formatVideoFileSize(prepared.file.size);
        this.updateJob(
          jobId,
          {
            fileSize: prepared.file.size,
            formattedFileSize: compressedSizeLabel,
            durationSeconds: prepared.durationSeconds,
            videoWidth: prepared.width,
            videoHeight: prepared.height,
            progress: 20,
            statusText: job.restoredFromSession
              ? 'Finishing your upload...'
              : `Uploading video (${compressedSizeLabel})...`,
          },
          false
        );
      }

      const uploadSizeLabel = formatVideoFileSize(prepared.file.size);

      // Step 2: Upload video with live progress bar and 30s no-progress timeout
      this.updateJob(
        jobId,
        {
          phase: 'uploading',
          status: 'uploading',
          progress: 21,
          bytesTransferred: 0,
          fileSize: prepared.file.size,
          formattedFileSize: `0 KB / ${uploadSizeLabel}`,
          statusText: job.restoredFromSession
            ? `Finishing your upload • 0 KB / ${uploadSizeLabel}`
            : `Uploading 1% • 0 KB / ${uploadSizeLabel}`,
        },
        false
      );

      // Start thumbnail safety check in parallel with video upload
      const thumbSafetyPromise = (async (): Promise<{
        allowed: boolean;
        mediaSafety: MediaSafetyLevel;
        message?: string;
        thumbDataUrl?: string;
        isNudityConfirmed?: boolean;
      }> => {
        try {
          let thumbData =
            prepared!.thumbnailUrl && prepared!.thumbnailUrl.startsWith('data:image/')
              ? prepared!.thumbnailUrl
              : '';
          if (!thumbData) {
            thumbData = await generateVideoThumbnail(prepared!.file, 1.0).catch(() => '');
          }
          if (!thumbData || !thumbData.startsWith('data:image/')) {
            return { allowed: true, mediaSafety: 'safe' };
          }
          const check = await checkImageSafetyOnce(thumbData, 'image/jpeg', 'video_thumbnail');
          return {
            allowed: check.allowed,
            mediaSafety: check.mediaSafety,
            message: check.reason,
            thumbDataUrl: thumbData,
            isNudityConfirmed: check.isNudityConfirmed,
          };
        } catch {
          // If moderation check fails or times out, fail open and let the post go through
          return { allowed: true, mediaSafety: 'safe' };
        }
      })();

      // Primary: Firebase Storage uploadBytesResumable + getDownloadURL()
      let uploadResult: {
        videoUrl: string;
        thumbnailUrl: string;
        storagePath: string;
        durationSeconds: number;
        width?: number;
        height?: number;
      };

      const firebaseVideoUpload = await this.tryFirebaseStorageResumableUpload({
        jobId,
        postId,
        authorId: activeUid,
        blob: prepared.file,
        fileName: prepared.file.name || `${postId}.mp4`,
        contentType: prepared.file.type || 'video/mp4',
        signal: abortController.signal,
        onProgress: (pct, loaded, total) => {
          const current = this.jobs.find((j) => j.id === jobId);
          if (!current || current.status === 'cancelled') return;
          const mappedPct = Math.max(21, Math.min(95, Math.round(21 + pct * 0.74)));
          this.updateJob(
            jobId,
            {
              phase: 'uploading',
              progress: mappedPct,
              bytesTransferred: loaded,
              fileSize: total,
              formattedFileSize: `${formatVideoFileSize(loaded)} / ${formatVideoFileSize(total)}`,
              statusText: current.restoredFromSession
                ? `Finishing your upload (${mappedPct}%)`
                : `Uploading ${mappedPct}% • ${formatVideoFileSize(loaded)} / ${formatVideoFileSize(total)}`,
            },
            false
          );
          if (input.onProgress) {
            input.onProgress(mappedPct, `Uploading ${mappedPct}%`);
          }
        },
      });

      if (firebaseVideoUpload && firebaseVideoUpload.downloadUrl.startsWith('https://')) {
        const safeStorableVideoUrl = toStorableMediaPath(firebaseVideoUpload.downloadUrl, 'mediaUrl');
        finalVideoUrl = safeStorableVideoUrl;
        finalStoragePath = firebaseVideoUpload.storagePath || '';
        finalDuration = Math.max(
          1,
          Math.min(maxAllowedSeconds, Math.round(prepared.durationSeconds * 10) / 10)
        );
        finalWidth = prepared.width || 720;
        finalHeight = prepared.height || 1280;

        // Cache the uploaded video URL immediately so it is never re-uploaded if post saving fails or is retried!
        this.updateJob(jobId, {
          uploadedVideoUrl: finalVideoUrl,
          uploadedStoragePath: finalStoragePath,
          durationSeconds: finalDuration,
          videoWidth: finalWidth,
          videoHeight: finalHeight,
          progress: 96,
          statusText: 'Video uploaded (100%) — finalizing post...',
        });

        const thumbSafetyResult = await thumbSafetyPromise;
        let uploadedThumbHttps = '';
        if (thumbSafetyResult.thumbDataUrl && thumbSafetyResult.thumbDataUrl.startsWith('data:image/')) {
          try {
            const thumbBlob = await fetch(thumbSafetyResult.thumbDataUrl).then((r) => r.blob());
            const fbThumb = await this.tryFirebaseStorageResumableUpload({
              jobId,
              postId: `${postId}_thumb`,
              authorId: activeUid,
              blob: thumbBlob,
              fileName: `${postId}_thumb.jpg`,
              contentType: 'image/jpeg',
              signal: abortController.signal,
              onProgress: () => {},
            });
            if (fbThumb?.downloadUrl?.startsWith('https://')) {
              uploadedThumbHttps = fbThumb.downloadUrl;
            }
          } catch {
            // optional thumbnail upload
          }
        }
        uploadResult = {
          videoUrl: firebaseVideoUpload.downloadUrl,
          thumbnailUrl: uploadedThumbHttps,
          storagePath: firebaseVideoUpload.storagePath,
          durationSeconds: prepared.durationSeconds,
          width: prepared.width,
          height: prepared.height,
        };

        // Only block if moderation clearly returned a confirmed positive result for nudity
        if (!thumbSafetyResult.allowed && thumbSafetyResult.isNudityConfirmed) {
          throw new Error(
            thumbSafetyResult.message || 'This image cannot be uploaded because it contains nudity.'
          );
        }
        finalMediaSafety = thumbSafetyResult.mediaSafety === 'borderline' ? 'borderline' : 'safe';
      } else {
        const handle = startDirectVideoUploadToCloudinary({
          postId,
          userId: activeUid,
          file: prepared.file,
          thumbnailDataUrl: prepared.thumbnailUrl,
          durationSeconds: prepared.durationSeconds,
          width: prepared.width,
          height: prepared.height,
          isProUser,
          onProgress: (pct, statusText, bytesTransferred, totalBytes) => {
            const current = this.jobs.find((j) => j.id === jobId);
            if (!current || current.status === 'cancelled') return;
            const total = totalBytes > 0 ? totalBytes : prepared!.file.size;
            const transferred = Math.max(0, bytesTransferred);
            this.updateJob(
              jobId,
              {
                phase: 'uploading',
                progress: pct,
                bytesTransferred: transferred,
                fileSize: total,
                formattedFileSize: `${formatVideoFileSize(transferred)} / ${formatVideoFileSize(total)}`,
                statusText: current.restoredFromSession
                  ? `Finishing your upload (${pct}%)`
                  : statusText,
              },
              false
            );
            if (input.onProgress) {
              input.onProgress(pct, statusText);
            }
          },
          onStateChange: (state) => {
            const current = this.jobs.find((j) => j.id === jobId);
            if (!current || current.status === 'cancelled') return;
            if (state === 'paused') {
              this.updateJob(jobId, { status: 'paused' });
            } else if (state === 'waiting_network') {
              this.updateJob(jobId, { status: 'waiting_network' });
            } else {
              this.updateJob(jobId, { status: 'uploading' }, false);
            }
          },
        });

        this.activeHandles.set(jobId, handle);
        const [cloudinaryResult, thumbSafety] = await Promise.all([handle.promise, thumbSafetyPromise]);
        this.activeHandles.delete(jobId);

        uploadResult = cloudinaryResult;
        const safeStorableVideoUrl = toStorableMediaPath(uploadResult.videoUrl, 'mediaUrl');
        finalVideoUrl = safeStorableVideoUrl;
        finalStoragePath = uploadResult.storagePath || '';
        finalDuration = Math.max(
          1,
          Math.min(maxAllowedSeconds, Math.round(uploadResult.durationSeconds * 10) / 10)
        );
        finalWidth = uploadResult.width || prepared.width || 720;
        finalHeight = uploadResult.height || prepared.height || 1280;

        // Cache the uploaded video URL immediately so it is never re-uploaded if post saving fails or is retried!
        this.updateJob(jobId, {
          uploadedVideoUrl: finalVideoUrl,
          uploadedStoragePath: finalStoragePath,
          durationSeconds: finalDuration,
          videoWidth: finalWidth,
          videoHeight: finalHeight,
          progress: 96,
          statusText: 'Video uploaded (100%) — finalizing post...',
        });

        // Only block if moderation clearly returned a confirmed positive result for nudity
        if (!thumbSafety.allowed && thumbSafety.isNudityConfirmed) {
          throw new Error(
            thumbSafety.message || 'This image cannot be uploaded because it contains nudity.'
          );
        }
        finalMediaSafety = thumbSafety.mediaSafety === 'borderline' ? 'borderline' : 'safe';
      }

      const safeStorableVideoUrl = toStorableMediaPath(uploadResult.videoUrl, 'mediaUrl');
      if (!isValidStorableMediaRef(safeStorableVideoUrl)) {
        throw new Error(
          'Media server did not return a valid video path or https:// link. Please tap Try again.'
        );
      }

      const isCloudinaryAsset = safeStorableVideoUrl.includes('res.cloudinary.com');
      const derivedFallbackThumb = isCloudinaryAsset
        ? safeStorableVideoUrl
            .replace('/video/upload/', '/video/upload/so_1.0,w_640,c_limit,q_auto:good,f_auto/')
            .replace(/\.[a-zA-Z0-9]+(\?.*)?$/, '.jpg')
        : '';
      const rawCandidateThumb = uploadResult.thumbnailUrl
        ? (() => {
            try {
              return toStorableMediaPath(uploadResult.thumbnailUrl, 'thumbUrl');
            } catch {
              return '';
            }
          })()
        : derivedFallbackThumb;
      finalThumbUrl = isValidStorableMediaRef(rawCandidateThumb) ? rawCandidateThumb : '';
      finalVideoUrl = safeStorableVideoUrl;
      finalStoragePath = uploadResult.storagePath || '';
      finalDuration = Math.max(
        1,
        Math.min(maxAllowedSeconds, Math.round(uploadResult.durationSeconds * 10) / 10)
      );
      finalWidth = uploadResult.width || prepared.width || 720;
      finalHeight = uploadResult.height || prepared.height || 1280;

      // Cache the canonical relative path / https:// URL on the job & in IndexedDB BEFORE saving to Firestore so "Try again" skips re-upload!
      this.updateJob(jobId, {
        uploadedVideoUrl: finalVideoUrl,
        uploadedThumbnailUrl: finalThumbUrl,
        uploadedStoragePath: finalStoragePath,
        uploadedMediaSafety: finalMediaSafety,
        durationSeconds: finalDuration,
        videoWidth: finalWidth,
        videoHeight: finalHeight,
        thumbnailUrl: resolveMediaDisplayUrl(finalThumbUrl) || job.thumbnailUrl,
        status: 'saving',
        progress: 98,
        statusText: 'Saving post...',
      });
    } else {
      this.updateJob(
        jobId,
        {
          status: 'saving',
          progress: 98,
          statusText: 'Saving post (reusing uploaded video)...',
        },
        false
      );
    }

    // If Spark video, save to sparks collection
    if (kind === 'spark') {
      try {
        const nowMs = Date.now();
        const savedSpark = await saveSparkDocument({
          id: postId,
          authorId: activeUid,
          authorEmail: input.authorEmail || auth.currentUser?.email || '',
          authorName: input.authorName || auth.currentUser?.displayName || 'Creator',
          authorUsername: input.authorUsername || '@waver',
          authorPhoto: safeAuthorPhotoUrl,
          authorPhotoURL: safeAuthorPhotoUrl,
          kind: 'spark',
          type: 'video',
          mediaType: 'video',
          text: cleanedCaption.slice(0, 600),
          caption: cleanedCaption.slice(0, 600),
          legendaryTag: '✨ Spark',
          mediaUrl: finalVideoUrl,
          thumbUrl: finalThumbUrl,
          thumbnailUrl: finalThumbUrl || undefined,
          duration: Math.min(30, finalDuration),
          videoDurationSeconds: Math.min(30, finalDuration),
          audience: input.audience || 'public',
          commentsOn: input.allowComments !== undefined ? input.allowComments : true,
          songTitle: input.songTitle,
          songArtist: input.songArtist,
          songAlbumArt: sanitizeOptionalHttpUrl(input.songAlbumArt),
          songPreviewUrl: sanitizeOptionalHttpUrl(input.songPreviewUrl),
          createdAt: new Date(nowMs).toISOString(),
          expiresAt: new Date(nowMs + 24 * 60 * 60 * 1000).toISOString(),
        });
        this.completeJobSuccess(jobId, postId, undefined, savedSpark);
        return;
      } catch (sparkErr: any) {
        console.error('[WaveLink Video Spark Firestore Error]', sparkErr);
        const errMsg = sparkErr?.message || String(sparkErr || 'Database error');
        throw new Error(`Upload finished but saving the post failed: ${errMsg}`);
      }
    }

    // Step 3: Save Post/Reel to Firestore with immediate fast fallback tags, then run AI tagging asynchronously in background
    const extractedHashtags =
      input.hashtags && input.hashtags.length > 0
        ? input.hashtags
        : Array.from(
            new Set(
              (cleanedCaption.match(/#[a-zA-Z0-9_]+/g) || []).map((tag) =>
                tag.replace(/^#/, '')
              )
            )
          );

    const extractedMentions =
      input.mentions && input.mentions.length > 0
        ? input.mentions
        : Array.from(
            new Set(
              (cleanedCaption.match(/@[a-zA-Z0-9_]+/g) || []).map((m) =>
                m.replace(/^@/, '')
              )
            )
          );

    const initialTags = job.uploadedAiTags || buildClientFallbackVideoTags(cleanedCaption);
    const mergedKeywords = Array.from(
      new Set([
        ...(initialTags.keywords || []),
        ...extractedHashtags.map((h) => h.toLowerCase()),
      ])
    ).slice(0, 10);

    const resolvedKind: 'post' | 'reel' = kind === 'post' ? 'post' : 'reel';
    const resolvedCommentsOn = input.allowComments !== undefined ? input.allowComments : true;

    const postPayload: Post = {
      id: postId,
      authorId: activeUid,
      authorEmail: input.authorEmail || auth.currentUser?.email || '',
      authorName: input.authorName || auth.currentUser?.displayName || 'Creator',
      authorUsername: input.authorUsername || '@waver',
      authorPhoto: safeAuthorPhotoUrl,
      authorPhotoURL: safeAuthorPhotoUrl,
      kind: resolvedKind,
      type: 'video',
      mediaType: 'video',
      text: cleanedCaption,
      content: cleanedCaption,
      mediaUrl: finalVideoUrl,
      videoUrl: finalVideoUrl,
      thumbUrl: finalThumbUrl,
      thumbnailUrl: finalThumbUrl || undefined,
      storagePath: finalStoragePath || undefined,
      duration: finalDuration,
      videoDurationSeconds: finalDuration,
      videoWidth: finalWidth,
      videoHeight: finalHeight,
      videoDisplayMode: input.videoDisplayMode,
      videoTrimStart: input.trimStart ?? 0,
      videoTrimEnd: input.trimEnd ?? finalDuration,
      hasVideoChunks: false,
      aspectRatio:
        input.aspectRatio ||
        (finalHeight > finalWidth ? '9:16' : finalWidth === finalHeight ? '1:1' : '4:5'),
      audience: input.audience || 'public',
      locationTag: input.locationTag?.trim() || undefined,
      commentsOn: resolvedCommentsOn,
      allowComments: resolvedCommentsOn,
      hashtags: extractedHashtags.length > 0 ? extractedHashtags : undefined,
      mentions: extractedMentions.length > 0 ? extractedMentions : undefined,
      challengeId: input.challengeId || undefined,
      challengeHashtag: input.challengeHashtag || undefined,
      authorHighlightedBadgeId: input.authorHighlightedBadgeId || null,
      category: initialTags.category || 'Other',
      keywords: mergedKeywords.length > 0 ? mergedKeywords : ['other'],
      language: initialTags.language || 'en',
      aiGenerated: Boolean(initialTags.aiGenerated),
      aiConfidence:
        typeof initialTags.aiConfidence === 'number' ? initialTags.aiConfidence : 0.1,
      taggedAt: initialTags.taggedAt || new Date().toISOString(),
      songTitle: input.songTitle,
      songArtist: input.songArtist,
      songAlbumArt: sanitizeOptionalHttpUrl(input.songAlbumArt),
      songPreviewUrl: sanitizeOptionalHttpUrl(input.songPreviewUrl),
      songAlbumName: input.songAlbumName,
      songStartTime: input.songStartTime,
      songVolume: input.songVolume,
      mediaSafety: finalMediaSafety,
      moderationChecked: true,
      moderationCheckedAt: new Date().toISOString(),
      likes: [],
      likesCount: 0,
      reactions: { like: [], heart: [], fire: [] },
      reactionCounts: { like: 0, heart: 0, fire: 0 },
      commentsCount: 0,
      savesCount: 0,
      createdAt: new Date().toISOString(),
    };

    let savedPost: Post;
    try {
      savedPost = await savePostDocument(postPayload);
    } catch (firestoreErr: any) {
      console.error('[WaveLink Video Post Firestore Error]', firestoreErr);
      try {
        handleFirestoreError(firestoreErr, OperationType.CREATE, `posts/${postId}`);
      } catch {}
      const errMsg = firestoreErr?.message || String(firestoreErr || 'Database error');
      throw new Error(`Upload finished but saving the post failed: ${errMsg}`);
    }

    // Complete the job immediately so the user sees "Posted — View" without waiting on AI tagging
    this.completeJobSuccess(jobId, postId, savedPost);

    // Non-blocking background AI tagging after post creation
    const preparedFile = this.compressedFilesCache.get(jobId)?.file;
    if (preparedFile) {
      void requestUploadTimeVideoTagging({
        file: preparedFile,
        thumbnailDataUrl: finalThumbUrl,
        caption: cleanedCaption,
        postId,
      })
        .then(async (aiTags) => {
          if (aiTags && aiTags.category) {
            await updateDoc(doc(db, 'posts', postId), {
              category: aiTags.category,
              keywords: Array.from(
                new Set([...(aiTags.keywords || []), ...mergedKeywords])
              ).slice(0, 12),
              language: aiTags.language || 'en',
              aiGenerated: Boolean(aiTags.aiGenerated),
              aiConfidence:
                typeof aiTags.aiConfidence === 'number' ? aiTags.aiConfidence : 0.1,
              taggedAt: aiTags.taggedAt || new Date().toISOString(),
            }).catch(() => {});
          }
        })
        .catch(() => {
          scheduleBackgroundVideoTagRetry({
            postId,
            caption: cleanedCaption,
            videoUrl: finalVideoUrl,
          });
        });
    }
  }

  private completeJobSuccess(
    jobId: string,
    postId: string,
    savedPost?: Post,
    savedSpark?: Spark
  ): void {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) return;

    clearFailedVideoAndStudioDrafts();
    this.compressedFilesCache.delete(jobId);
    void deleteJobFromIndexedDb(jobId);

    const finalSizeLabel =
      job.mediaType === 'text' ? 'Text post' : formatVideoFileSize(job.fileSize);
    this.updateJob(
      jobId,
      {
        phase: 'done',
        status: 'completed',
        progress: 100,
        thumbnailUrl: resolveMediaDisplayUrl(job.uploadedThumbnailUrl || job.thumbnailUrl || ''),
        bytesTransferred: job.fileSize,
        formattedFileSize: finalSizeLabel,
        createdPost: savedPost,
        createdSpark: savedSpark,
        restoredFromSession: false,
        statusText: 'Posted — View',
      },
      false
    );

    if (job.input.onProgress) {
      try {
        job.input.onProgress(100, 'Posted — View');
      } catch {}
    }

    if (job.input.onComplete) {
      try {
        job.input.onComplete(postId, savedPost);
      } catch {}
    }

    setTimeout(() => {
      this.dismissJob(jobId);
    }, 8000);
  }
}

export const videoUploadQueue = new VideoUploadQueueManager();

export function enqueueVideoUploadJob(input: VideoPostUploadJobInput): string {
  return videoUploadQueue.enqueue(input);
}

export function useVideoUploadQueue() {
  const [jobs, setJobs] = useState<VideoUploadJob[]>(() => videoUploadQueue.getJobs());

  useEffect(() => {
    return videoUploadQueue.subscribe(setJobs);
  }, []);

  return {
    jobs,
    pauseJob: (id: string) => videoUploadQueue.pauseJob(id),
    resumeJob: (id: string) => videoUploadQueue.resumeJob(id),
    cancelJob: (id: string) => videoUploadQueue.cancelJob(id),
    retryJob: (id: string) => videoUploadQueue.retryJob(id),
    dismissJob: (id: string) => videoUploadQueue.dismissJob(id),
    clearFailedJobs: () => videoUploadQueue.clearFailedJobs(),
    purgeAllFailedAndStuckJobs: () => videoUploadQueue.purgeAllFailedAndStuckJobs(),
  };
}
