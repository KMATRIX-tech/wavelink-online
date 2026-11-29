import { useState, useEffect, useRef, useCallback, RefObject } from 'react';

interface UsePeerVideoSnapshotOptions {
  /** Reference to the peer's live <video> element */
  videoRef: RefObject<HTMLVideoElement | null>;
  /** Whether the peer's live video is actively rendering frames */
  isActive: boolean;
  /** How often (ms) to refresh the blurred ambient snapshot while live video plays */
  intervalMs?: number;
  /** Max pixel width of the offscreen snapshot canvas (small = fast + smooth blur) */
  maxWidth?: number;
  /** Reset trigger (e.g., callId or peerId) to clear stale snapshots between calls */
  resetKey?: string | null;
}

export interface PeerVideoDimensions {
  width: number;
  height: number;
}

export interface PeerVideoSnapshotState {
  /** Most recent non-black JPEG data URL captured from the peer's video feed */
  snapshotUrl: string | null;
  /** Previous snapshot URL retained briefly for smooth CSS crossfading */
  previousSnapshotUrl: string | null;
  /** Current natural dimensions of the peer's video feed, if available */
  videoDimensions: PeerVideoDimensions | null;
  /** Trigger an immediate snapshot capture attempt */
  captureNow: () => boolean;
  /** Clear any cached snapshots (e.g., on call cleanup/reset) */
  clearSnapshot: () => void;
}

/**
 * Checks a small grid of sampled pixels on the offscreen canvas to avoid
 * overwriting a crisp snapshot with an initial all-black WebRTC keyframe
 * or a blank/muted video frame.
 */
function isCanvasFrameMostlyBlack(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): boolean {
  try {
    const data = ctx.getImageData(0, 0, width, height).data;
    const totalPixels = width * height;
    if (totalPixels === 0) return true;

    // Sample ~48 evenly spaced pixels across the frame
    const step = Math.max(1, Math.floor(totalPixels / 48));
    let nonDarkCount = 0;
    let totalLuminance = 0;
    let sampled = 0;

    for (let p = 0; p < totalPixels; p += step) {
      const idx = p * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      totalLuminance += lum;
      if (lum > 10) nonDarkCount += 1;
      sampled += 1;
    }

    if (sampled === 0) return true;
    const avgLum = totalLuminance / sampled;
    return avgLum < 4 && nonDarkCount < 2;
  } catch {
    // If pixel inspection is unavailable, allow the snapshot through
    return false;
  }
}

/**
 * Periodically captures lightweight low-res JPEG snapshots from the peer's
 * WebRTC <video> element onto a reused offscreen canvas so the call UI can
 * render an immersive blurred ambient background layer without duplicating
 * live video decoders.
 */
export function usePeerVideoSnapshot({
  videoRef,
  isActive,
  intervalMs = 2400,
  maxWidth = 160,
  resetKey = null,
}: UsePeerVideoSnapshotOptions): PeerVideoSnapshotState {
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [previousSnapshotUrl, setPreviousSnapshotUrl] = useState<string | null>(null);
  const [videoDimensions, setVideoDimensions] = useState<PeerVideoDimensions | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const currentUrlRef = useRef<string | null>(null);
  const retryTimerRef = useRef<number | null>(null);

  const clearSnapshot = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    currentUrlRef.current = null;
    setSnapshotUrl(null);
    setPreviousSnapshotUrl(null);
    setVideoDimensions(null);
  }, []);

  // Reset snapshots when starting a different call session or switching peers
  useEffect(() => {
    clearSnapshot();
  }, [resetKey, clearSnapshot]);

  const captureNow = useCallback((): boolean => {
    const video = videoRef.current;
    if (!video) return false;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (
      video.readyState < 2 || // HTMLMediaElement.HAVE_CURRENT_DATA
      vw <= 0 ||
      vh <= 0 ||
      video.ended
    ) {
      return false;
    }

    setVideoDimensions((prev) =>
      prev && prev.width === vw && prev.height === vh ? prev : { width: vw, height: vh }
    );

    const targetWidth = Math.min(maxWidth, vw);
    const targetHeight = Math.max(24, Math.round((vh / vw) * targetWidth));

    if (!canvasRef.current) {
      canvasRef.current = document.createElement('canvas');
    }
    const canvas = canvasRef.current;
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;

    try {
      ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
      if (isCanvasFrameMostlyBlack(ctx, targetWidth, targetHeight)) {
        return false;
      }

      const nextDataUrl = canvas.toDataURL('image/jpeg', 0.65);
      if (!nextDataUrl || nextDataUrl.length < 64) return false;

      if (currentUrlRef.current !== nextDataUrl) {
        const prev = currentUrlRef.current;
        currentUrlRef.current = nextDataUrl;
        setPreviousSnapshotUrl(prev);
        setSnapshotUrl(nextDataUrl);
      }
      return true;
    } catch {
      return false;
    }
  }, [videoRef, maxWidth]);

  useEffect(() => {
    if (!isActive) {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      return;
    }

    let cancelled = false;

    const attemptWithFastRetry = () => {
      if (cancelled) return;
      const ok = captureNow();
      if (!ok && retryTimerRef.current === null) {
        // First WebRTC frame is often black for ~200–500ms; retry shortly
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          if (!cancelled) {
            captureNow();
          }
        }, 450);
      }
    };

    const video = videoRef.current;
    const handleVideoEvent = () => {
      attemptWithFastRetry();
    };

    if (video) {
      video.addEventListener('loadeddata', handleVideoEvent);
      video.addEventListener('playing', handleVideoEvent);
      video.addEventListener('canplay', handleVideoEvent);
      video.addEventListener('resize', handleVideoEvent);
    }

    // Immediate initial capture + periodic ambient refresh
    attemptWithFastRetry();
    const intervalId = window.setInterval(() => {
      if (!cancelled) {
        captureNow();
      }
    }, Math.max(1000, intervalMs));

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (video) {
        video.removeEventListener('loadeddata', handleVideoEvent);
        video.removeEventListener('playing', handleVideoEvent);
        video.removeEventListener('canplay', handleVideoEvent);
        video.removeEventListener('resize', handleVideoEvent);
      }
    };
  }, [isActive, videoRef, intervalMs, captureNow]);

  return {
    snapshotUrl,
    previousSnapshotUrl,
    videoDimensions,
    captureNow,
    clearSnapshot,
  };
}
