import { useState, useEffect } from 'react';
import {
  formatVideoUploadError,
  sanitizeAvatarUrlForFirestore
} from '../firebase';
import { saveSparkDocument, ensureHttpsMediaUrl } from './postService';
import { isValidStorableMediaRef, toStorableMediaPath } from '../utils/mediaUrl';
import { OnlineSong, Spark, MediaSafetyLevel } from '../types';
import {
  uploadSparkImageToStorage,
  uploadSparkVideoToStorage,
  FREE_SPARK_MAX_SECONDS,
  PRO_SPARK_MAX_SECONDS,
  SparkVideoMetadata,
} from '../utils/mediaStorage';

export interface SparkUploadQueueSlide {
  id: string;
  mediaDataUrl: string;
  mediaType: 'image' | 'video' | 'text';
  file?: File | null;
  hasVideoChunks?: boolean;
  videoMeta?: SparkVideoMetadata | null;
  caption: string;
  textBgColor?: string;
  legendaryTag: string;
  sourcePostId?: string;
  /** Cached after upload succeeds so "Try again" retries ONLY the Firestore save */
  uploadedMediaUrl?: string;
  uploadedThumbUrl?: string;
  uploadedStoragePath?: string;
  uploadedDuration?: number;
  uploadedWidth?: number;
  uploadedHeight?: number;
  uploadedFileSize?: number;
  uploadedMimeType?: string;
  uploadedMediaSafety?: MediaSafetyLevel;
  savedToFirestore?: boolean;
}

export interface SparkUploadJobInput {
  authorId: string;
  authorEmail: string;
  authorName: string;
  authorUsername: string;
  authorPhotoURL: string;
  isProTier: boolean;
  audience?: 'public' | 'followers' | 'close_friends';
  commentsOn?: boolean;
  attachedSong?: OnlineSong | null;
  slides: SparkUploadQueueSlide[];
  moderationChecked?: boolean;
  moderationCheckedAt?: string;
  onProgress?: (progress: number, statusText: string) => void;
  onComplete?: (createdSparks?: Spark[]) => void;
  onError?: (errorMessage: string, jobId: string) => void;
}

export type SparkUploadJobStatus = 'queued' | 'uploading' | 'completed' | 'failed';

export interface SparkUploadJob {
  id: string;
  batchId: string;
  authorId: string;
  authorName: string;
  authorPhotoURL: string;
  previewThumbUrl: string;
  totalCount: number;
  completedCount: number;
  progress: number;
  status: SparkUploadJobStatus;
  statusText: string;
  error?: string;
  createdAt: number;
  input: SparkUploadJobInput;
}

type QueueListener = (jobs: SparkUploadJob[]) => void;

function safeAvatarForSpark(rawUrl: string | null | undefined, uid: string): string {
  const sanitized = sanitizeAvatarUrlForFirestore(rawUrl, uid);
  try {
    const resolved = ensureHttpsMediaUrl(sanitized, 'authorPhoto');
    if (resolved) return resolved;
  } catch {
    // Fall back to safe deterministic avatar
  }
  return `https://api.dicebear.com/7.x/shapes/svg?seed=${encodeURIComponent(uid || 'waver')}`;
}

function safeOptionalSongUrl(rawUrl: string | null | undefined, fieldLabel: string): string | undefined {
  if (!rawUrl || !rawUrl.startsWith('http')) return undefined;
  try {
    const resolved = ensureHttpsMediaUrl(rawUrl, fieldLabel);
    return resolved && resolved.startsWith('https://') ? resolved : undefined;
  } catch {
    return undefined;
  }
}

function tryExtractExistingStorableMediaUrl(rawUrl?: string | null): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return '';
  }
  try {
    const storable = toStorableMediaPath(trimmed, 'mediaUrl');
    return isValidStorableMediaRef(storable) ? storable : '';
  } catch {
    return '';
  }
}

class SparkUploadQueueManager {
  private jobs: SparkUploadJob[] = [];
  private listeners: Set<QueueListener> = new Set();
  private isProcessing = false;
  private lastProgressEmitAt = 0;

  public getJobs(): SparkUploadJob[] {
    return [...this.jobs];
  }

  public subscribe(listener: QueueListener): () => void {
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
        console.error('SparkUploadQueue listener error:', err);
      }
    });
  }

  private updateJob(jobId: string, patch: Partial<SparkUploadJob>, forceEmit = true): void {
    this.jobs = this.jobs.map((job) => (job.id === jobId ? { ...job, ...patch } : job));
    const now = Date.now();
    if (forceEmit || now - this.lastProgressEmitAt >= 180) {
      this.lastProgressEmitAt = now;
      this.emit();
    }
  }

  public enqueue(input: SparkUploadJobInput): string {
    this.jobs = this.jobs.filter((j) => j.status !== 'failed');

    const now = Date.now();
    const jobId = `sparkjob_${now}_${Math.random().toString(36).substring(2, 7)}`;
    const batchId = `batch_${now}_${Math.random().toString(36).substring(2, 6)}`;
    const firstSlide = input.slides[0];
    const totalCount = input.slides.length;
    const safeAuthorAvatar = safeAvatarForSpark(input.authorPhotoURL, input.authorId);

    const newJob: SparkUploadJob = {
      id: jobId,
      batchId,
      authorId: input.authorId,
      authorName: input.authorName,
      authorPhotoURL: safeAuthorAvatar,
      previewThumbUrl:
        firstSlide?.mediaType === 'text' ? '' : firstSlide?.mediaDataUrl || safeAuthorAvatar,
      totalCount,
      completedCount: 0,
      progress: 6,
      status: 'queued',
      statusText:
        totalCount > 1
          ? `Posting ${totalCount} Spark slides...`
          : 'Posting Spark...',
      createdAt: now,
      input: {
        ...input,
        authorPhotoURL: safeAuthorAvatar,
        slides: input.slides.map((s) => ({ ...s })),
      },
    };

    this.jobs = [newJob, ...this.jobs];
    this.lastProgressEmitAt = now;
    this.emit();

    void this.processQueue();
    return jobId;
  }

  /**
   * Retries a failed Spark job.
   * Slides whose media already uploaded or text slides will NOT re-upload their media;
   * only the remaining uploads or Firestore saves are retried.
   */
  public retryJob(
    jobId: string,
    callbackOverrides?: Partial<Pick<SparkUploadJobInput, 'onProgress' | 'onComplete' | 'onError'>>
  ): void {
    const target = this.jobs.find((j) => j.id === jobId);
    if (!target || target.status !== 'failed') return;

    const alreadyUploadedAllMedia = target.input.slides.every(
      (s) =>
        s.mediaType === 'text' ||
        isValidStorableMediaRef(s.uploadedMediaUrl) ||
        Boolean(tryExtractExistingStorableMediaUrl(s.mediaDataUrl))
    );

    const nextInput = callbackOverrides ? { ...target.input, ...callbackOverrides } : target.input;

    this.updateJob(
      jobId,
      {
        status: 'queued',
        progress: alreadyUploadedAllMedia ? 90 : 8,
        error: undefined,
        statusText: alreadyUploadedAllMedia
          ? 'Saving your Spark (media already uploaded)...'
          : 'Retrying Spark upload...',
        input: nextInput,
      },
      true
    );

    void this.processQueue();
  }

  public dismissJob(jobId: string): void {
    const target = this.jobs.find((j) => j.id === jobId);
    if (target) {
      // Safely revoke temporary local preview blob URLs once the job is dismissed
      for (const slide of target.input.slides) {
        if (slide.mediaDataUrl && slide.mediaDataUrl.startsWith('blob:')) {
          try {
            URL.revokeObjectURL(slide.mediaDataUrl);
          } catch {
            // ignore
          }
        }
      }
    }
    this.jobs = this.jobs.filter((j) => j.id !== jobId);
    this.emit();
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      while (true) {
        const nextJob = this.jobs.find((j) => j.status === 'queued');
        if (!nextJob) break;
        await this.executeJob(nextJob);
      }
    } finally {
      this.isProcessing = false;
    }
  }

  private async executeJob(job: SparkUploadJob): Promise<void> {
    const { id: jobId, batchId, input } = job;
    const slides = input.slides;
    const total = slides.length;

    if (total === 0) {
      this.dismissJob(jobId);
      return;
    }

    this.updateJob(
      jobId,
      {
        status: 'uploading',
        progress: 10,
        statusText:
          total > 1
            ? `Uploading ${total} Spark slides...`
            : 'Uploading Spark...',
      },
      true
    );

    const baseTimeMs = job.createdAt || Date.now();
    const slideProgress = new Array<number>(total).fill(10);
    let completedSlides = slides.filter((s) => s.savedToFirestore).length;
    const createdSparks: Spark[] = [];

    const updateOverallProgress = (slideIdx: number, pct: number, label?: string, force = false) => {
      const clamped = Math.max(slideProgress[slideIdx], Math.min(100, pct));
      if (!force && clamped - slideProgress[slideIdx] < 2 && pct < 95) {
        return;
      }
      slideProgress[slideIdx] = clamped;
      const avg = Math.round(slideProgress.reduce((a, b) => a + b, 0) / total);
      const nextStatusText = label
        ? total > 1
          ? `Slide ${slideIdx + 1}/${total}: ${label}`
          : label
        : total > 1
        ? `Uploading slide ${Math.min(completedSlides + 1, total)} of ${total}...`
        : 'Uploading Spark...';

      const nextProgress = Math.max(12, Math.min(99, avg));
      this.updateJob(
        jobId,
        {
          progress: nextProgress,
          completedCount: completedSlides,
          statusText: nextStatusText,
        },
        force
      );
      if (input.onProgress) {
        try {
          input.onProgress(nextProgress, nextStatusText);
        } catch {
          // ignore progress callback error
        }
      }
    };

    const processSlide = async (slide: SparkUploadQueueSlide, i: number) => {
      if (slide.savedToFirestore) {
        slideProgress[i] = 100;
        return;
      }

      const sparkId =
        slide.id && slide.id.startsWith('spark_')
          ? slide.id
          : `spark_${baseTimeMs + i}_${Math.random().toString(36).substring(2, 7)}`;
      slide.id = sparkId;

      // Offset createdAt by +i seconds so multi-slide Sparks strictly preserve slide order
      const createdAtIso = new Date(baseTimeMs + i * 1000).toISOString();
      const expiresAtIso = new Date(baseTimeMs + 24 * 60 * 60 * 1000).toISOString();

      // If sharing an existing uploaded feed post (photo or video), reuse its storable URL directly
      if (!isValidStorableMediaRef(slide.uploadedMediaUrl) && slide.mediaType !== 'text') {
        const existingMediaRef = tryExtractExistingStorableMediaUrl(slide.mediaDataUrl);
        if (existingMediaRef) {
          slide.uploadedMediaUrl = existingMediaRef;
          slide.uploadedThumbUrl = slide.mediaType === 'image' ? existingMediaRef : '';
          slide.uploadedMediaSafety = 'safe';
        }
      }

      const hasUploadedMedia = isValidStorableMediaRef(slide.uploadedMediaUrl);

      if (!hasUploadedMedia) {
        if (slide.mediaType === 'image') {
          const imgUpload = await uploadSparkImageToStorage({
            sparkId,
            userId: input.authorId,
            file: slide.file,
            dataUrl: slide.mediaDataUrl,
            onProgress: (pct) => {
              updateOverallProgress(i, pct, `Uploading photo (${pct}%)...`);
            },
          });
          const safeUrl = ensureHttpsMediaUrl(imgUpload.downloadUrl, 'mediaUrl');
          if (!safeUrl || !isValidStorableMediaRef(safeUrl)) {
            throw new Error('Media server did not return a valid photo link. Please tap Retry.');
          }
          slide.uploadedMediaUrl = safeUrl;
          slide.uploadedThumbUrl = safeUrl;
          slide.uploadedStoragePath = imgUpload.storagePath;
          slide.uploadedWidth = imgUpload.width;
          slide.uploadedHeight = imgUpload.height;
          slide.uploadedMediaSafety = imgUpload.mediaSafety || 'safe';
        } else if (slide.mediaType === 'video') {
          if (!slide.file) {
            throw new Error('Video file is missing for Spark upload. Please select the video again.');
          }
          const videoRes = await uploadSparkVideoToStorage({
            sparkId,
            userId: input.authorId,
            file: slide.file,
            isProUser: input.isProTier,
            metadata: slide.videoMeta || undefined,
            onProgress: (pct, statusLabel) => {
              updateOverallProgress(i, pct, statusLabel);
            },
          });

          const safeVideoUrl = ensureHttpsMediaUrl(videoRes.downloadUrl, 'mediaUrl');
          if (!safeVideoUrl || !isValidStorableMediaRef(safeVideoUrl)) {
            throw new Error('Media server did not return a valid video link. Please tap Retry.');
          }

          let safeThumbUrl = '';
          const rawThumb = String(videoRes.thumbnailUrl || '').trim();
          if (rawThumb && !rawThumb.startsWith('data:') && !rawThumb.startsWith('blob:')) {
            try {
              const normalizedThumb = ensureHttpsMediaUrl(rawThumb, 'thumbUrl');
              if (isValidStorableMediaRef(normalizedThumb)) {
                safeThumbUrl = normalizedThumb;
              }
            } catch {
              safeThumbUrl = '';
            }
          }
          if (!safeThumbUrl && safeVideoUrl.includes('res.cloudinary.com')) {
            const derived = safeVideoUrl.replace(/\.[a-zA-Z0-9]+(\?.*)?$/, '.jpg');
            if (isValidStorableMediaRef(derived)) {
              safeThumbUrl = derived;
            }
          }

          slide.uploadedMediaUrl = safeVideoUrl;
          slide.uploadedThumbUrl = safeThumbUrl;
          slide.uploadedStoragePath = videoRes.storagePath;
          slide.uploadedDuration = videoRes.durationSeconds;
          slide.uploadedWidth = videoRes.width;
          slide.uploadedHeight = videoRes.height;
          slide.uploadedFileSize = videoRes.fileSize;
          slide.uploadedMimeType = videoRes.mimeType;
          slide.uploadedMediaSafety = 'safe';
        }
      }

      updateOverallProgress(i, 95, 'Saving Spark...', true);

      const resolvedText = (slide.caption || '').trim();
      const safeAuthorPhoto = safeAvatarForSpark(input.authorPhotoURL, input.authorId);

      const sparkPayload: Partial<Spark> & { id: string; authorId: string } = {
        id: sparkId,
        batchId,
        slideIndex: i,
        totalSlides: total,
        authorId: input.authorId,
        authorEmail: input.authorEmail,
        authorName: input.authorName,
        authorUsername: input.authorUsername,
        authorPhoto: safeAuthorPhoto,
        authorPhotoURL: safeAuthorPhoto,
        kind: 'spark',
        type: slide.mediaType,
        mediaType: slide.mediaType,
        text: resolvedText,
        caption: resolvedText,
        textBgColor:
          slide.mediaType === 'text'
            ? slide.textBgColor || 'linear-gradient(135deg, #2563EB 0%, #7C3AED 100%)'
            : undefined,
        legendaryTag: slide.legendaryTag || '✨ Spark',
        mediaUrl: slide.uploadedMediaUrl || '',
        thumbUrl: slide.uploadedThumbUrl || '',
        thumbnailUrl: slide.uploadedThumbUrl || undefined,
        storagePath: slide.uploadedStoragePath || undefined,
        duration: slide.uploadedDuration || 0,
        videoDurationSeconds: slide.uploadedDuration || undefined,
        videoWidth: slide.uploadedWidth,
        videoHeight: slide.uploadedHeight,
        videoFileSize: slide.uploadedFileSize,
        videoMimeType: slide.uploadedMimeType,
        videoFileName: slide.file?.name,
        audience: input.audience || 'public',
        commentsOn: input.commentsOn !== undefined ? input.commentsOn : true,
        mediaSafety: slide.uploadedMediaSafety || 'safe',
        moderationChecked: Boolean(input.moderationChecked || !resolvedText),
        moderationCheckedAt: input.moderationCheckedAt || createdAtIso,
        hasVideoChunks: false,
        sourcePostId: slide.sourcePostId || undefined,
        songTitle: input.attachedSong?.trackName,
        songArtist: input.attachedSong?.artistName,
        songAlbumArt: safeOptionalSongUrl(input.attachedSong?.artworkUrl100, 'songAlbumArt'),
        songPreviewUrl: safeOptionalSongUrl(input.attachedSong?.previewUrl, 'songPreviewUrl'),
        likes: [],
        likesCount: 0,
        likedUsers: [],
        viewers: [],
        viewersCount: 0,
        viewerUsers: [],
        createdAt: createdAtIso,
        expiresAt: expiresAtIso,
      };

      const savedSpark = await saveSparkDocument(sparkPayload);
      slide.savedToFirestore = true;
      createdSparks.push(savedSpark);
      completedSlides += 1;
      updateOverallProgress(i, 100, 'Saved!', true);
    };

    try {
      // Upload at most 2 slides concurrently to prevent mobile memory/CPU spikes
      const concurrency = Math.min(2, total);
      let cursor = 0;
      const worker = async () => {
        while (cursor < total) {
          const idx = cursor++;
          await processSlide(slides[idx], idx);
        }
      };
      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      this.updateJob(
        jobId,
        {
          status: 'completed',
          progress: 100,
          completedCount: total,
          statusText:
            total > 1
              ? `Posted ${total} slides to your 24h Spark!`
              : 'Spark posted to your 24h story!',
        },
        true
      );

      if (input.onComplete) {
        try {
          input.onComplete(createdSparks);
        } catch {
          // ignore callback error
        }
      }

      setTimeout(() => {
        this.dismissJob(jobId);
      }, 3500);
    } catch (error: any) {
      const formattedError = formatVideoUploadError(error, {
        isProUser: input.isProTier,
        maxAllowedSeconds: input.isProTier ? PRO_SPARK_MAX_SECONDS : FREE_SPARK_MAX_SECONDS,
        storagePath: `wavelink/${input.authorId}/spark`
      });
      this.updateJob(
        jobId,
        {
          status: 'failed',
          error: formattedError || 'Could not post Spark. Tap Retry.',
          statusText: 'Spark failed — tap Retry',
        },
        true
      );
      if (input.onError) {
        try {
          input.onError(formattedError, jobId);
        } catch {}
      }
    }
  }
}

export const sparkUploadQueue = new SparkUploadQueueManager();

export function enqueueSparkUploadJob(input: SparkUploadJobInput): string {
  return sparkUploadQueue.enqueue(input);
}

export function retrySparkUploadJob(
  jobId: string,
  callbackOverrides?: Partial<Pick<SparkUploadJobInput, 'onProgress' | 'onComplete' | 'onError'>>
): void {
  sparkUploadQueue.retryJob(jobId, callbackOverrides);
}

export function dismissSparkUploadJob(jobId: string): void {
  sparkUploadQueue.dismissJob(jobId);
}

export function useSparkUploadQueue(): {
  jobs: SparkUploadJob[];
  activeJobs: SparkUploadJob[];
  isUploadingAny: boolean;
  overallProgress: number;
  retryJob: (jobId: string) => void;
  dismissJob: (jobId: string) => void;
} {
  const [jobs, setJobs] = useState<SparkUploadJob[]>(() => sparkUploadQueue.getJobs());

  useEffect(() => {
    return sparkUploadQueue.subscribe(setJobs);
  }, []);

  const activeJobs = jobs.filter((j) => j.status === 'queued' || j.status === 'uploading');
  const isUploadingAny = activeJobs.length > 0;
  const overallProgress =
    activeJobs.length > 0
      ? Math.round(activeJobs.reduce((acc, j) => acc + j.progress, 0) / activeJobs.length)
      : jobs.some((j) => j.status === 'completed')
      ? 100
      : 0;

  return {
    jobs,
    activeJobs,
    isUploadingAny,
    overallProgress,
    retryJob: retrySparkUploadJob,
    dismissJob: dismissSparkUploadJob,
  };
}
