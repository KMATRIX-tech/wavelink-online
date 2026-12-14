import React from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  X,
  CheckCircle2,
  AlertTriangle,
  WifiOff,
  Loader2,
  Film,
  Image as ImageIcon,
  Type as TypeIcon,
  HardDrive,
  Eye,
} from 'lucide-react';
import {
  useVideoUploadQueue,
  videoUploadQueue,
  type VideoUploadJob,
} from '../services/videoUploadQueue';
import { useSimpleMode } from '../context/SimpleModeContext';
import { CrystalBadge } from './CrystalBadge';
import { PostBody } from './PostBody';
import { cleanCaption } from '../utils/cleanCaption';

interface VideoUploadProgressChipProps {
  /** When 'feed-inline', renders inline at the top of the feed. Otherwise renders a floating notification chip. */
  variant?: 'feed-inline' | 'floating';
  onViewPost?: (postId: string) => void;
}

export const VideoUploadProgressChip: React.FC<VideoUploadProgressChipProps> = ({
  variant = 'feed-inline',
  onViewPost,
}) => {
  const { jobs } = useVideoUploadQueue();
  const { isSimpleMode } = useSimpleMode();

  if (jobs.length === 0) return null;

  const wrapperClass =
    variant === 'floating'
      ? 'wl-upload-chip-floating z-[90] space-y-2 pointer-events-auto'
      : 'w-full max-w-full mb-4 space-y-2.5 overflow-hidden';

  return (
    <div className={wrapperClass} role="region" aria-label="Background upload status">
      <style>{`
        @media (max-width: 767px) {
          .wl-upload-chip-floating {
            position: fixed;
            left: 0.75rem;
            right: 0.75rem;
            bottom: calc(4.75rem + env(safe-area-inset-bottom, 0px));
            max-width: calc(100vw - 1.5rem);
            box-sizing: border-box;
          }
          .wl-upload-chip-card {
            padding: 0.7rem;
            border-radius: 1rem;
          }
        }
        @media (min-width: 1024px) {
          .wl-upload-chip-floating {
            position: fixed;
            top: 4.5rem;
            right: 1.25rem;
            width: 24rem;
            max-width: calc(100vw - 2.5rem);
            box-sizing: border-box;
          }
          .wl-upload-chip-card {
            padding: 0.875rem;
            border-radius: 1rem;
          }
        }
      `}</style>
      {jobs.map((job) => (
        <VideoUploadJobCard
          key={job.id}
          job={job}
          isLiteMode={isSimpleMode}
          onViewPost={onViewPost}
        />
      ))}
    </div>
  );
};

const formatDurationBadge = (seconds?: number): string => {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const rounded = Math.round(seconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

function handleFocusUploadedPost(job: VideoUploadJob, onViewPost?: (postId: string) => void) {
  if (onViewPost) {
    onViewPost(job.postId);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('wavelink:focus-post', {
        detail: { postId: job.postId, kind: job.kind },
      })
    );
    window.setTimeout(() => {
      const el =
        document.querySelector(`[data-post-id="${job.postId}"]`) ||
        document.getElementById(`post-${job.postId}`) ||
        document.querySelector('[data-wave-feed-item="true"]');
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }, 120);
  }
  videoUploadQueue.dismissJob(job.id);
}

const VideoUploadJobCard: React.FC<{
  job: VideoUploadJob;
  isLiteMode: boolean;
  onViewPost?: (postId: string) => void;
}> = ({ job, isLiteMode, onViewPost }) => {
  const isQueued = job.status === 'queued';
  const isPreparing = job.status === 'preparing';
  const isUploading = job.status === 'uploading';
  const isSaving = job.status === 'saving';
  const isPaused = job.status === 'paused';
  const isWaitingNetwork = job.status === 'waiting_network';
  const isCompleted = job.status === 'completed';
  const isFailed = job.status === 'failed';
  const isActive = isQueued || isPreparing || isUploading || isSaving;

  const durationText = job.mediaType === 'video' ? formatDurationBadge(job.durationSeconds) : '';
  const captionText = cleanCaption(job.input.caption || job.input.content || '');
  const pct = Math.max(1, Math.min(100, Math.round(job.progress)));
  const previewSrc = job.thumbnailUrl || job.thumbnailPreviewDataUrl || '';

  return (
    <div
      className={`wl-upload-chip-card w-full max-w-full overflow-hidden border transition-all p-3 rounded-2xl ${
        isLiteMode ? 'shadow-sm' : 'shadow-xl'
      }`}
      style={{
        background: 'var(--bg-surface, #0F172A)',
        borderColor: isFailed
          ? 'rgba(244, 63, 94, 0.5)'
          : isCompleted
          ? 'rgba(16, 185, 129, 0.5)'
          : 'var(--border-hairline, rgba(148, 163, 184, 0.25))',
        color: 'var(--text-primary, #F8FAFC)',
      }}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {/* Thumbnail Preview */}
        <div
          className="relative w-11 h-11 rounded-xl overflow-hidden bg-slate-800 border border-white/10 shrink-0 flex items-center justify-center"
          style={
            job.mediaType === 'text' && job.input.textBgColor
              ? { background: job.input.textBgColor }
              : undefined
          }
        >
          {previewSrc && !isLiteMode ? (
            <img
              src={previewSrc}
              alt="Upload thumbnail"
              loading="lazy"
              className="w-full h-full object-cover"
            />
          ) : job.mediaType === 'image' ? (
            <ImageIcon className="w-5 h-5 text-blue-500" />
          ) : job.mediaType === 'text' ? (
            <TypeIcon className="w-5 h-5 text-white" />
          ) : (
            <Film className="w-5 h-5 text-indigo-400" />
          )}
          {durationText && (
            <span className="absolute bottom-0.5 right-0.5 px-1 bg-black/80 text-[9px] font-bold text-white rounded">
              {durationText}
            </span>
          )}
        </div>

        {/* Status, Percentage & Progress Bar */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-1.5 mb-1">
            <div className="flex items-center gap-1.5 min-w-0">
              {isActive && (
                <Loader2
                  className={`w-3.5 h-3.5 text-blue-500 shrink-0 ${
                    isLiteMode ? '' : 'animate-spin'
                  }`}
                />
              )}
              {isPaused && <Pause className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
              {isWaitingNetwork && <WifiOff className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
              {isCompleted && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />}
              {isFailed && <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />}

              <span className="text-xs font-extrabold truncate">
                {isCompleted ? (
                  'Posted — View'
                ) : isFailed ? (
                  <button
                    type="button"
                    onClick={() => videoUploadQueue.retryJob(job.id)}
                    className="text-left text-rose-500 hover:underline font-extrabold cursor-pointer truncate max-w-full"
                  >
                    Failed to post — Tap to retry
                  </button>
                ) : job.restoredFromSession ? (
                  'Finishing your upload...'
                ) : (
                  job.statusText
                )}
              </span>
            </div>

            {!isCompleted && !isFailed && (
              <div className="flex items-center gap-1 shrink-0">
                <span className="text-[11px] font-mono opacity-75 tabular-nums hidden sm:inline">
                  {job.formattedFileSize}
                </span>
                <span className="text-[11px] font-black font-mono text-blue-500 tabular-nums">
                  {pct}%
                </span>
              </div>
            )}
          </div>

          {/* Progress Bar */}
          {!isCompleted && (
            <div className="w-full h-1.5 bg-slate-500/20 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  isLiteMode ? '' : 'transition-all duration-300'
                } ${
                  isFailed
                    ? 'bg-rose-500'
                    : isPaused || isWaitingNetwork
                    ? 'bg-amber-400'
                    : isPreparing || isQueued
                    ? 'bg-indigo-500'
                    : 'bg-blue-600'
                }`}
                style={{ width: `${Math.max(4, pct)}%` }}
              />
            </div>
          )}

          {/* Friendly Error + Small Technical Reason or Honest Background Note */}
          {isFailed ? (
            <div className="mt-1.5 p-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px] leading-snug break-words space-y-1">
              {job.error && <p className="font-semibold text-rose-500">{job.error}</p>}
              {job.technicalReason && (
                <p className="text-[10px] font-mono opacity-80 break-all">
                  {job.technicalReason}
                </p>
              )}
              {job.debugDetails && (
                <details className="pt-1 border-t border-rose-500/20">
                  <summary className="cursor-pointer text-[10px] font-bold text-rose-400 select-none">
                    Details
                  </summary>
                  <pre className="mt-1 p-1.5 rounded-lg bg-black/25 text-[9px] font-mono whitespace-pre-wrap break-all max-h-36 overflow-y-auto">
                    {JSON.stringify(
                      {
                        projectId: job.debugDetails.projectId,
                        databaseId: job.debugDetails.firestoreDatabaseId,
                        authUid: job.debugDetails.authUid,
                        errorCode: job.debugDetails.errorCode,
                        errorMessage: job.debugDetails.errorMessage,
                        mediaUrl: job.debugDetails.mediaUrl,
                        thumbnailUrl: job.debugDetails.thumbnailUrl,
                        fieldTypes: job.debugDetails.fieldTypes,
                      },
                      null,
                      2
                    )}
                  </pre>
                </details>
              )}
            </div>
          ) : isCompleted ? (
            <p className="text-[11px] text-emerald-500 font-semibold mt-0.5 truncate">
              Your {job.kind === 'spark' ? 'Spark' : job.mediaType === 'video' ? 'video' : 'post'} is live!
            </p>
          ) : (
            <p className="text-[10px] opacity-75 mt-1 leading-tight line-clamp-2">
              {captionText ? `${captionText} · ` : ''}
              Uploads continue while WaveLink is open in any tab, and finish next time you open it.
            </p>
          )}
        </div>

        {/* Action Buttons: View / Pause / Resume / Retry / Cancel */}
        <div className="flex items-center gap-1 shrink-0">
          {isCompleted && (
            <button
              type="button"
              onClick={() => handleFocusUploadedPost(job, onViewPost)}
              className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center gap-1 transition-colors cursor-pointer"
              title="View post"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>View</span>
            </button>
          )}

          {(isUploading || isPreparing || isQueued) && (
            <button
              type="button"
              onClick={() => videoUploadQueue.pauseJob(job.id)}
              className="p-1.5 rounded-xl bg-slate-500/15 hover:bg-slate-500/25 transition-colors cursor-pointer"
              title="Pause upload"
              aria-label="Pause upload"
            >
              <Pause className="w-3.5 h-3.5" />
            </button>
          )}

          {(isPaused || isWaitingNetwork) && (
            <button
              type="button"
              onClick={() => videoUploadQueue.resumeJob(job.id)}
              className="p-1.5 rounded-xl bg-blue-500/20 hover:bg-blue-500/30 text-blue-500 transition-colors cursor-pointer"
              title="Resume upload"
              aria-label="Resume upload"
            >
              <Play className="w-3.5 h-3.5" />
            </button>
          )}

          {isFailed && (
            <button
              type="button"
              onClick={() => videoUploadQueue.retryJob(job.id)}
              className="px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
              title="Retry without re-uploading if media already uploaded"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          )}

          {!isCompleted && (
            <button
              type="button"
              onClick={() => videoUploadQueue.cancelJob(job.id)}
              className="p-1.5 rounded-xl bg-slate-500/10 hover:bg-rose-500/20 hover:text-rose-500 transition-colors cursor-pointer"
              title="Cancel upload"
              aria-label="Cancel upload"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}

          {isCompleted && (
            <button
              type="button"
              onClick={() => videoUploadQueue.dismissJob(job.id)}
              className="p-1.5 rounded-xl bg-slate-500/10 hover:bg-slate-500/20 transition-colors cursor-pointer"
              title="Dismiss notification"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * Renders active and failed upload jobs directly at the top of the Feed as
 * optimistic "Posting..." placeholder cards with a live progress bar, Cancel button,
 * and a "Retry" button if it fails.
 */
export const VideoUploadingFeedPostList: React.FC = () => {
  const { jobs } = useVideoUploadQueue();
  const { isSimpleMode: isLiteMode } = useSimpleMode();
  const visibleFeedJobs = jobs.filter(
    (j) => j.status !== 'completed' && j.status !== 'cancelled' && j.kind !== 'spark'
  );

  if (visibleFeedJobs.length === 0) return null;

  return (
    <div className="space-y-4">
      {visibleFeedJobs.map((job) => {
        const isQueued = job.status === 'queued';
        const isPreparing = job.status === 'preparing';
        const isUploading = job.status === 'uploading';
        const isSaving = job.status === 'saving';
        const isPaused = job.status === 'paused';
        const isWaitingNetwork = job.status === 'waiting_network';
        const isFailed = job.status === 'failed';
        const isActive = isQueued || isPreparing || isUploading || isSaving;
        const pct = Math.max(1, Math.min(100, Math.round(job.progress)));
        const caption = cleanCaption(job.input.caption || job.input.content || '');
        const ratio =
          job.videoWidth && job.videoHeight && job.videoWidth > 0 && job.videoHeight > 0
            ? Math.min(1.91, Math.max(0.5, job.videoWidth / job.videoHeight))
            : job.input.aspectRatio === '1:1'
            ? 1
            : job.input.aspectRatio === '9:16'
            ? 9 / 16
            : 4 / 5;

        return (
          <article
            key={job.id}
            data-wave-feed-item="true"
            className={`w-full max-w-full overflow-hidden break-words bg-[var(--bg-surface)] border rounded-2xl p-4 transition-colors ${
              isFailed
                ? 'border-rose-400/70'
                : 'border-[var(--accent-primary)]/45'
            }`}
          >
            {/* Author Header + Posting Status Badge */}
            <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src={
                    job.authorPhotoURL ||
                    `https://api.dicebear.com/7.x/shapes/svg?seed=${job.authorId}`
                  }
                  alt={job.authorName}
                  loading="lazy"
                  className="w-10 h-10 rounded-full object-cover ring-2 ring-[#2563EB]/20 shrink-0"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <CrystalBadge email={job.authorEmail} name={job.authorName} size="md" />
                    {job.authorUsername && (
                      <span className="text-xs font-mono text-[var(--accent-primary)] font-semibold truncate">
                        {job.authorUsername}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] mt-0.5 flex-wrap">
                    <span className="inline-flex items-center gap-1 font-bold text-[var(--accent-primary)]">
                      {isActive && (
                        <Loader2
                          className={`w-3 h-3 text-[var(--accent-primary)] ${
                            isLiteMode ? '' : 'animate-spin'
                          }`}
                        />
                      )}
                      {isFailed ? (
                        <span className="text-rose-500">Failed to post — Tap to retry</span>
                      ) : isPaused ? (
                        <span className="text-amber-500">Paused · {pct}%</span>
                      ) : job.restoredFromSession ? (
                        <span>Finishing your upload... · {pct}%</span>
                      ) : (
                        <span>Posting... · {pct}%</span>
                      )}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--text-secondary)]">
                      <HardDrive className="w-3 h-3 opacity-75" />
                      <span>{job.formattedFileSize}</span>
                    </span>
                  </div>
                </div>
              </div>

              {/* Controls: Pause / Resume / Retry / Cancel */}
              <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                {isActive && (
                  <button
                    type="button"
                    onClick={() => videoUploadQueue.pauseJob(job.id)}
                    className="min-h-[38px] px-3 py-1 rounded-xl bg-[var(--bg-subtle)] hover:opacity-85 text-[var(--text-primary)] text-xs font-bold flex items-center gap-1 transition cursor-pointer"
                    title="Pause upload"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>Pause</span>
                  </button>
                )}

                {(isPaused || isWaitingNetwork) && (
                  <button
                    type="button"
                    onClick={() => videoUploadQueue.resumeJob(job.id)}
                    className="min-h-[38px] px-3 py-1 rounded-xl bg-blue-500/15 text-[var(--accent-primary)] text-xs font-bold flex items-center gap-1 transition cursor-pointer"
                    title="Resume upload"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Resume</span>
                  </button>
                )}

                {isFailed && (
                  <button
                    type="button"
                    onClick={() => videoUploadQueue.retryJob(job.id)}
                    className="min-h-[38px] px-3.5 py-1 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer"
                    title="Retry"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => videoUploadQueue.cancelJob(job.id)}
                  className="min-h-[38px] px-3 py-1 rounded-xl bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-rose-500 text-xs font-bold flex items-center gap-1 transition cursor-pointer"
                  title="Cancel upload"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              </div>
            </div>

            {/* Caption */}
            {caption && (
              <PostBody
                content={caption}
                createdAt={job.createdAt || Date.now()}
                showEditButton={false}
                showBookmarkButton={false}
                className="mb-3"
                textClassName="text-[var(--text-primary)]"
              />
            )}

            {/* Media Preview Frame (hidden in Lite mode to save data/GPU) */}
            {job.mediaType !== 'text' && !isLiteMode && (
              <div
                className="relative w-full max-h-[68dvh] rounded-2xl overflow-hidden bg-[#0B101B] border border-[var(--border-hairline)] mb-3 flex items-center justify-center"
                style={{ aspectRatio: String(ratio), contain: 'layout paint', isolation: 'isolate' }}
              >
                {job.mediaType === 'video' && job.videoPreviewUrl ? (
                  <video
                    src={job.videoPreviewUrl}
                    poster={job.thumbnailUrl || job.thumbnailPreviewDataUrl || undefined}
                    muted
                    playsInline
                    preload="metadata"
                    loop
                    autoPlay
                    className="w-full h-full max-h-[68dvh] object-contain opacity-85"
                  />
                ) : job.thumbnailUrl || job.thumbnailPreviewDataUrl ? (
                  <img
                    src={job.thumbnailUrl || job.thumbnailPreviewDataUrl}
                    alt="Posting media preview"
                    loading="lazy"
                    className="w-full h-full max-h-[68dvh] object-contain opacity-90"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center text-white/80 p-6">
                    <Film className="w-10 h-10 mb-2 text-blue-400" />
                    <span className="text-xs font-bold">Posting...</span>
                  </div>
                )}

                {/* Top-left Posting Status Badge */}
                <div className="absolute top-3 left-3 px-3 py-1.5 rounded-full bg-black/75 border border-white/15 text-white text-xs font-extrabold flex items-center gap-2 max-w-[calc(100%-1.5rem)]">
                  {isFailed ? (
                    <>
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      <span className="truncate">Failed to post — Tap to retry</span>
                    </>
                  ) : (
                    <>
                      <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin shrink-0" />
                      <span className="truncate">
                        {job.restoredFromSession ? 'Finishing your upload...' : 'Posting...'} · {pct}%
                      </span>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Progress Bar with Percentage AND File Size */}
            <div className="p-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs min-w-0">
                <span className="font-bold text-[var(--text-primary)] truncate">{job.statusText}</span>
                <div className="flex items-center gap-1.5 shrink-0 font-mono">
                  <span className="text-[var(--text-secondary)] font-semibold">{job.formattedFileSize}</span>
                  <span className="px-2 py-0.5 rounded-md bg-blue-500/15 text-[var(--accent-primary)] font-extrabold tabular-nums">
                    {pct}%
                  </span>
                </div>
              </div>

              <div className="w-full h-2 bg-[var(--border-hairline)] rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    isLiteMode ? '' : 'transition-all duration-300'
                  } ${
                    isFailed
                      ? 'bg-rose-500'
                      : isPaused || isWaitingNetwork
                      ? 'bg-amber-500'
                      : 'bg-gradient-to-r from-[#2563EB] via-[#0D9488] to-[#10B981]'
                  }`}
                  style={{ width: `${Math.max(4, pct)}%` }}
                />
              </div>

              {/* Real Error Message + Small Technical Reason + Retry Button if Upload Failed */}
              {isFailed && (job.error || job.technicalReason) && (
                <div className="mt-2 p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-200 space-y-2">
                  <div className="flex items-start gap-2 text-xs font-semibold leading-relaxed">
                    <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0 break-words space-y-1">
                      {job.error && <p>{job.error}</p>}
                      {job.technicalReason && (
                        <p className="text-[11px] font-mono text-rose-600/90 dark:text-rose-300/90 break-all">
                          {job.technicalReason}
                        </p>
                      )}
                      {job.debugDetails && (
                        <details className="pt-1 border-t border-rose-500/20">
                          <summary className="cursor-pointer text-[11px] font-bold text-rose-600 dark:text-rose-300 select-none">
                            Details
                          </summary>
                          <pre className="mt-1.5 p-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[10px] font-mono text-[var(--text-primary)] whitespace-pre-wrap break-all max-h-48 overflow-y-auto">
                            {JSON.stringify(
                              {
                                projectId: job.debugDetails.projectId,
                                databaseId: job.debugDetails.firestoreDatabaseId,
                                authUid: job.debugDetails.authUid,
                                errorCode: job.debugDetails.errorCode,
                                errorMessage: job.debugDetails.errorMessage,
                                mediaUrl: job.debugDetails.mediaUrl,
                                thumbnailUrl: job.debugDetails.thumbnailUrl,
                                fieldTypes: job.debugDetails.fieldTypes,
                              },
                              null,
                              2
                            )}
                          </pre>
                        </details>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => videoUploadQueue.cancelJob(job.id)}
                      className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] text-rose-600 dark:text-rose-300 border border-rose-500/30 text-xs font-bold transition cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => videoUploadQueue.retryJob(job.id)}
                      className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
};
