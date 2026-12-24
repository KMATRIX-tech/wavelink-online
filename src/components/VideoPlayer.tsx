import React, { useState, useEffect, useRef, useCallback } from 'react';
import { resolveVideoUrl, isEphemeralCloudflareMediaUrl } from '../utils/mediaStorage';
import {
  useDataSaver,
  shouldBlockVideoAutoplay,
  getOptimizedVideoUrl,
  getOptimizedImagePreviewUrl,
  VideoDisplayMode,
  resolveVideoDisplayMode,
  setSessionVideoDisplayMode,
  useSessionVideoDisplayMode
} from '../services/dataSaverService';
import { useLanguage } from '../context/LanguageContext';
import {
  Volume2,
  VolumeX,
  Play,
  Pause,
  RotateCcw,
  Zap,
  Sparkles,
  MoreHorizontal,
  Maximize2,
  Minimize2,
  Trash2,
  VideoOff
} from 'lucide-react';
import { Avatar } from './Avatar';
import { useAuth } from '../context/AuthContext';
import { usePostViewTracker } from '../services/viewCountService';

export interface VideoPlayerProps {
  postId: string;
  videoUrl?: string;
  hasVideoChunks?: boolean;
  thumbnailUrl?: string;
  duration?: number;
  videoWidth?: number;
  videoHeight?: number;
  aspectRatio?: '1:1' | '4:5' | '9:16' | number;
  videoDisplayMode?: VideoDisplayMode;
  className?: string;
  autoPlayOnVisible?: boolean;
  defaultMuted?: boolean;
  // Optional glass overlays inside the floating media frame
  authorName?: string;
  authorPhotoURL?: string;
  authorId?: string;
  onAuthorClick?: () => void;
  onOpenMoreMenu?: (e: React.MouseEvent) => void;
  onOpenAiInfo?: (e: React.MouseEvent) => void;
  showGlassOverlays?: boolean;
  showStatus?: boolean;
  fullQualityPoster?: boolean;
  fillCard?: boolean;
  canDelete?: boolean;
  onDelete?: () => void;
}

const SOUND_PREF_STORAGE_KEY = 'wavelink_feed_video_sound_pref';
const SOUND_PREF_EVENT = 'wavelink:video-sound-pref';
export const EXCLUSIVE_AUDIO_EVENT = 'wavelink:exclusive-audio-play';

// Cache natural aspect ratios and captured first-frame posters across scroll mounts
const videoAspectRatioCache = new Map<string, number>();
const firstFramePosterCache = new Map<string, string>();

// Track whether the user has interacted with sound during this page session
let hasUserSelectedUnmuteInSession = false;

function getRememberedSoundMuted(fallbackMuted = true): boolean {
  if (typeof window === 'undefined') return fallbackMuted;
  try {
    const saved = localStorage.getItem(SOUND_PREF_STORAGE_KEY);
    if (saved === 'unmuted') return false;
    if (saved === 'muted') return true;
  } catch {
    // ignore storage errors
  }
  return fallbackMuted;
}

function setRememberedSoundMuted(muted: boolean): void {
  hasUserSelectedUnmuteInSession = !muted;
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(SOUND_PREF_STORAGE_KEY, muted ? 'muted' : 'unmuted');
    window.dispatchEvent(new CustomEvent(SOUND_PREF_EVENT, { detail: { muted } }));
  } catch {
    // ignore storage errors
  }
}

interface RegisteredPlayerEntry {
  instanceId: string;
  postId: string;
  getContainer: () => HTMLDivElement | null;
  intersectionRatio: number;
  isIntersecting: boolean;
  userPaused: boolean;
  autoPlayOnVisible: boolean;
  setAllowedToLoad: (allowed: boolean) => void;
  setIsActivePlayTarget: (active: boolean) => void;
  forcePause: () => void;
}

const registeredPlayers = new Map<string, RegisteredPlayerEntry>();
let activePlayingInstanceId: string | null = null;
let coordinatorRafId: number | null = null;
let coordinatorThrottleTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Coordinates all feed video players so that:
 * 1. Strictly ONLY ONE video plays at a time (the one visible in viewport or manually tapped).
 * 2. Off-screen videos are paused and unloaded from hardware decoders to stay smooth on low-end phones.
 */
function scheduleCoordinatorEvaluation(immediate = false): void {
  if (typeof window === 'undefined') return;
  if (immediate) {
    if (coordinatorThrottleTimer !== null) {
      clearTimeout(coordinatorThrottleTimer);
      coordinatorThrottleTimer = null;
    }
    if (coordinatorRafId !== null) return;
    coordinatorRafId = window.requestAnimationFrame(() => {
      coordinatorRafId = null;
      evaluateFeedVideoPlayers();
    });
    return;
  }
  if (coordinatorThrottleTimer !== null) return;
  coordinatorThrottleTimer = setTimeout(() => {
    coordinatorThrottleTimer = null;
    if (coordinatorRafId !== null) return;
    coordinatorRafId = window.requestAnimationFrame(() => {
      coordinatorRafId = null;
      evaluateFeedVideoPlayers();
    });
  }, 90);
}

function evaluateFeedVideoPlayers(): void {
  if (registeredPlayers.size === 0) return;

  const viewportHeight = window.innerHeight || 800;
  const entries = Array.from(registeredPlayers.values())
    .map((entry) => {
      const el = entry.getContainer();
      const rect = el ? el.getBoundingClientRect() : null;
      return {
        entry,
        rect,
        top: rect ? rect.top : Infinity,
      };
    })
    .filter((item) => item.rect !== null)
    .sort((a, b) => a.top - b.top);

  if (entries.length === 0) return;

  const viewportCenter = viewportHeight / 2;

  // 1. Find the best visible candidate when scrolled into view (ratio >= 0.35)
  let bestVisibleIndex = -1;
  let bestRatio = 0;
  let bestDistanceToCenter = Infinity;

  entries.forEach((item, idx) => {
    const { entry, rect } = item;
    if (!rect) return;
    const center = rect.top + rect.height / 2;
    const dist = Math.abs(center - viewportCenter);

    if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
      if (
        entry.intersectionRatio > bestRatio + 0.05 ||
        (Math.abs(entry.intersectionRatio - bestRatio) <= 0.05 && dist < bestDistanceToCenter)
      ) {
        bestRatio = entry.intersectionRatio;
        bestDistanceToCenter = dist;
        bestVisibleIndex = idx;
      }
    }
  });

  // 2. If no video is >= 35% visible yet, find the nearest one within 1.2x viewport height
  let primaryLoadIndex = bestVisibleIndex;
  if (primaryLoadIndex === -1) {
    let minDistance = Infinity;
    entries.forEach((item, idx) => {
      if (!item.rect) return;
      const center = item.rect.top + item.rect.height / 2;
      const dist = Math.abs(center - viewportCenter);
      if (dist < minDistance && item.rect.bottom > -viewportHeight * 0.5 && item.rect.top < viewportHeight * 1.5) {
        minDistance = dist;
        primaryLoadIndex = idx;
      }
    });
  }

  // 3. On mobile (< 1024px) or Data Saver, keep at most ONE active video decoded; on desktop allow +1 prefetch
  const allowNextPrefetch = window.innerWidth >= 1024 && !shouldBlockVideoAutoplay();
  entries.forEach((item, idx) => {
    const isNear =
      primaryLoadIndex !== -1 &&
      (idx === primaryLoadIndex || (allowNextPrefetch && idx === primaryLoadIndex + 1));
    item.entry.setAllowedToLoad(isNear);
  });

  // 4. Enforce single active playing video (and pause all when tab is hidden)
  const blockAutoplay = shouldBlockVideoAutoplay() || (typeof document !== 'undefined' && document.hidden);
  const nextActiveInstanceId =
    !blockAutoplay && bestVisibleIndex !== -1 ? entries[bestVisibleIndex].entry.instanceId : null;

  activePlayingInstanceId = nextActiveInstanceId;

  entries.forEach((item, idx) => {
    const isTarget =
      !blockAutoplay &&
      idx === bestVisibleIndex &&
      item.entry.autoPlayOnVisible &&
      !item.entry.userPaused;
    item.entry.setIsActivePlayTarget(isTarget);
    if (!isTarget) {
      item.entry.forcePause();
    }
  });
}

function notifyManualPlay(instanceId: string): void {
  activePlayingInstanceId = instanceId;
  registeredPlayers.forEach((entry, id) => {
    if (id !== instanceId) {
      entry.setIsActivePlayTarget(false);
      entry.forcePause();
    } else {
      entry.setAllowedToLoad(true);
      entry.setIsActivePlayTarget(true);
    }
  });
}

function parseInitialAspectRatio(
  postId: string,
  videoWidth?: number,
  videoHeight?: number,
  aspectRatio?: '1:1' | '4:5' | '9:16' | number
): number | null {
  const cached = videoAspectRatioCache.get(postId);
  if (cached && Number.isFinite(cached) && cached > 0) {
    return cached;
  }
  if (videoWidth && videoHeight && videoWidth > 0 && videoHeight > 0) {
    const ratio = videoWidth / videoHeight;
    videoAspectRatioCache.set(postId, ratio);
    return ratio;
  }
  if (typeof aspectRatio === 'number' && aspectRatio > 0) {
    return aspectRatio;
  }
  if (aspectRatio === '1:1') return 1;
  if (aspectRatio === '9:16') return 9 / 16;
  if (aspectRatio === '4:5') return 4 / 5;
  return null;
}

function formatCompactTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const totalSecs = Math.floor(seconds);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function describeMediaError(video: HTMLVideoElement | null, src?: string | null): string {
  const err = video?.error;
  if (!err) {
    return src ? 'Playback error (no details)' : 'Missing video URL';
  }
  const detail = err.message ? `: ${err.message.slice(0, 80)}` : '';
  switch (err.code) {
    case 1:
      return `Aborted${detail}`;
    case 2:
      return `Network error${detail}`;
    case 3:
      return `Decode error${detail}`;
    case 4:
      return `Format or host blocked (404/403/codec)${detail}`;
    default:
      return `Error code ${err.code}${detail}`;
  }
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  postId,
  videoUrl,
  hasVideoChunks,
  thumbnailUrl,
  duration: initialDuration,
  videoWidth,
  videoHeight,
  aspectRatio,
  videoDisplayMode,
  className = '',
  autoPlayOnVisible = true,
  defaultMuted = true,
  authorName,
  authorPhotoURL,
  authorId,
  onAuthorClick,
  onOpenMoreMenu,
  onOpenAiInfo,
  showGlassOverlays = false,
  showStatus = true,
  fullQualityPoster = false,
  fillCard = false,
  canDelete = false,
  onDelete
}) => {
  const isUnavailableLegacyVideo = isEphemeralCloudflareMediaUrl(videoUrl);
  const sessionDisplayMode = useSessionVideoDisplayMode();
  const instanceIdRef = useRef<string>(
    `vp_${postId}_${Math.random().toString(36).substring(2, 8)}`
  );

  const [naturalRatio, setNaturalRatio] = useState<number | null>(() =>
    parseInitialAspectRatio(postId, videoWidth, videoHeight, aspectRatio)
  );

  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(() =>
    videoWidth && videoHeight && videoWidth > 0 && videoHeight > 0
      ? { width: videoWidth, height: videoHeight }
      : null
  );

  const [posterUrl, setPosterUrl] = useState<string | undefined>(
    () => thumbnailUrl || firstFramePosterCache.get(postId)
  );
  const [isPosterLoaded, setIsPosterLoaded] = useState<boolean>(false);

  const [allowedToLoad, setAllowedToLoad] = useState<boolean>(false);
  const [isActivePlayTarget, setIsActivePlayTarget] = useState<boolean>(false);

  const { enabled: isDataSaverOn, blockAutoplay, qualityTier } = useDataSaver();
  const { language } = useLanguage();

  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() => {
    if (
      videoUrl &&
      (videoUrl.startsWith('https://') ||
        videoUrl.startsWith('http://') ||
        videoUrl.startsWith('blob:'))
    ) {
      return videoUrl.trim();
    }
    return null;
  });
  const [isVideoReady, setIsVideoReady] = useState<boolean>(false);
  const [isBuffering, setIsBuffering] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [hasEnded, setHasEnded] = useState<boolean>(false);
  const [hasError, setHasError] = useState<boolean>(false);
  const [errorReason, setErrorReason] = useState<string>('');
  const triedOriginalFallbackRef = useRef<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [videoDuration, setVideoDuration] = useState<number>(initialDuration || 0);

  // Floating glass controls visibility: fade out after 2.5 seconds of playback, show on tap
  const [controlsVisible, setControlsVisible] = useState<boolean>(true);
  const controlsFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isMuted, setIsMuted] = useState<boolean>(() =>
    getRememberedSoundMuted(defaultMuted)
  );
  const [userManuallyStarted, setUserManuallyStarted] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const { currentUser } = useAuth();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const userPausedRef = useRef<boolean>(false);

  useEffect(() => {
    const handleFullscreenChange = () => {
      if (typeof document === 'undefined') return;
      const fsEl = document.fullscreenElement || (document as any).webkitFullscreenElement;
      setIsFullscreen(Boolean(fsEl && containerRef.current && fsEl === containerRef.current));
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange as EventListener);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange as EventListener);
    };
  }, []);

  usePostViewTracker({
    post: postId && authorId ? { id: postId, authorId, mediaType: 'video' } : null,
    viewerUid: currentUser?.uid,
    elementRef: containerRef,
    videoRef,
    isVideo: true,
    enabled: Boolean(postId && authorId)
  });

  const scheduleControlsFadeOut = useCallback(() => {
    if (controlsFadeTimerRef.current) {
      clearTimeout(controlsFadeTimerRef.current);
      controlsFadeTimerRef.current = null;
    }
    controlsFadeTimerRef.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused && !videoRef.current.ended) {
        setControlsVisible(false);
      }
    }, 2500);
  }, []);

  const revealControlsWithTimer = useCallback(() => {
    setControlsVisible(true);
    scheduleControlsFadeOut();
  }, [scheduleControlsFadeOut]);

  useEffect(() => {
    return () => {
      if (controlsFadeTimerRef.current) {
        clearTimeout(controlsFadeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (thumbnailUrl && thumbnailUrl !== posterUrl) {
      setPosterUrl(thumbnailUrl);
      firstFramePosterCache.set(postId, thumbnailUrl);
    }
  }, [thumbnailUrl, postId, posterUrl]);

  useEffect(() => {
    if (videoWidth && videoHeight && videoWidth > 0 && videoHeight > 0) {
      const r = videoWidth / videoHeight;
      videoAspectRatioCache.set(postId, r);
      setNaturalRatio(r);
      setNaturalSize({ width: videoWidth, height: videoHeight });
    }
  }, [postId, videoWidth, videoHeight]);

  // Listen for sound preference changes & exclusive audio coordinator events
  useEffect(() => {
    const handleSoundPrefChange = (e: Event) => {
      const customEvent = e as CustomEvent<{ muted: boolean }>;
      if (customEvent.detail && typeof customEvent.detail.muted === 'boolean') {
        const nextMuted = customEvent.detail.muted;
        setIsMuted(nextMuted);
        if (videoRef.current) {
          videoRef.current.muted = nextMuted;
        }
      }
    };

    const handleExclusiveAudio = (e: Event) => {
      const custom = e as CustomEvent<{ sourceId?: string }>;
      if (custom.detail?.sourceId && custom.detail.sourceId !== instanceIdRef.current) {
        // Another post started playing audio; mute or pause this video's audio so only 1 post plays audio at a time
        if (videoRef.current && !videoRef.current.muted) {
          videoRef.current.muted = true;
          setIsMuted(true);
        }
      }
    };

    window.addEventListener(SOUND_PREF_EVENT, handleSoundPrefChange);
    window.addEventListener(EXCLUSIVE_AUDIO_EVENT, handleExclusiveAudio);
    return () => {
      window.removeEventListener(SOUND_PREF_EVENT, handleSoundPrefChange);
      window.removeEventListener(EXCLUSIVE_AUDIO_EVENT, handleExclusiveAudio);
    };
  }, []);

  const captureFirstFramePosterIfNeeded = useCallback(
    (vid: HTMLVideoElement) => {
      if (posterUrl || firstFramePosterCache.has(postId)) return;
      if (!vid.videoWidth || !vid.videoHeight) return;
      try {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 1280 / Math.max(vid.videoWidth, vid.videoHeight));
        canvas.width = Math.max(1, Math.round(vid.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(vid.videoHeight * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
          if (dataUrl && dataUrl.startsWith('data:image/') && dataUrl.length > 512) {
            firstFramePosterCache.set(postId, dataUrl);
            setPosterUrl(dataUrl);
          }
        }
      } catch {
        // Cross-origin canvas fallback
      }
    },
    [postId, posterUrl]
  );

  const pauseVideo = useCallback(() => {
    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
    }
    setIsPlaying(false);
    setIsBuffering(false);
    setControlsVisible(true);
  }, []);

  const playVideo = useCallback(
    (fromReplay = false) => {
      const vid = videoRef.current;
      if (!vid) return;

      if (fromReplay || vid.ended || hasEnded) {
        try {
          vid.currentTime = 0;
          setCurrentTime(0);
        } catch {
          // ignore
        }
        setHasEnded(false);
      }

      const preferredMuted = getRememberedSoundMuted(true);
      const shouldTryUnmuted = !preferredMuted && hasUserSelectedUnmuteInSession;
      vid.muted = !shouldTryUnmuted;
      setIsMuted(vid.muted);

      if (!vid.muted) {
        window.dispatchEvent(
          new CustomEvent(EXCLUSIVE_AUDIO_EVENT, {
            detail: { sourceId: instanceIdRef.current }
          })
        );
      }

      const playPromise = vid.play();
      if (playPromise !== undefined) {
        playPromise
          .then(() => {
            setIsPlaying(true);
            setHasEnded(false);
            setIsBuffering(false);
            scheduleControlsFadeOut();
          })
          .catch(() => {
            if (videoRef.current) {
              videoRef.current.muted = true;
              setIsMuted(true);
              videoRef.current
                .play()
                .then(() => {
                  setIsPlaying(true);
                  setHasEnded(false);
                  setIsBuffering(false);
                  scheduleControlsFadeOut();
                })
                .catch(() => {
                  setIsBuffering(false);
                });
            }
          });
      }
    },
    [hasEnded, scheduleControlsFadeOut]
  );

  // Register with the feed video coordinator and observe >60% viewport visibility
  useEffect(() => {
    const instanceId = instanceIdRef.current;
    const entry: RegisteredPlayerEntry = {
      instanceId,
      postId,
      getContainer: () => containerRef.current,
      intersectionRatio: 0,
      isIntersecting: false,
      userPaused: userPausedRef.current,
      autoPlayOnVisible,
      setAllowedToLoad: (allowed: boolean) => {
        setAllowedToLoad((prev) => (prev === allowed ? prev : allowed));
      },
      setIsActivePlayTarget: (active: boolean) => {
        setIsActivePlayTarget((prev) => (prev === active ? prev : active));
      },
      forcePause: () => {
        pauseVideo();
      },
    };

    registeredPlayers.set(instanceId, entry);
    scheduleCoordinatorEvaluation(true);

    const el = containerRef.current;
    if (!el) {
      return () => {
        registeredPlayers.delete(instanceId);
        scheduleCoordinatorEvaluation();
      };
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const [obsEntry] = entries;
        const reg = registeredPlayers.get(instanceId);
        if (!reg) return;

        reg.isIntersecting = obsEntry.isIntersecting;
        reg.intersectionRatio = obsEntry.intersectionRatio;

        // Pause immediately when scrolled away (< 0.25 visible)
        if (!obsEntry.isIntersecting || obsEntry.intersectionRatio < 0.25) {
          userPausedRef.current = false;
          reg.userPaused = false;
          pauseVideo();
        }

        scheduleCoordinatorEvaluation(true);
      },
      {
        threshold: [0, 0.25, 0.35, 0.6, 0.85],
        rootMargin: '0px',
      }
    );

    observer.observe(el);

    const handleScrollOrResize = () => {
      scheduleCoordinatorEvaluation(false);
    };
    window.addEventListener('scroll', handleScrollOrResize, { passive: true });
    window.addEventListener('resize', handleScrollOrResize, { passive: true });

    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', handleScrollOrResize);
      window.removeEventListener('resize', handleScrollOrResize);
      registeredPlayers.delete(instanceId);
      if (activePlayingInstanceId === instanceId) {
        activePlayingInstanceId = null;
      }
      scheduleCoordinatorEvaluation();
    };
  }, [postId, autoPlayOnVisible, pauseVideo]);

  // Release hardware decoder & buffer whenever video goes off-screen or unmounts
  useEffect(() => {
    const vid = videoRef.current;
    if (!allowedToLoad && vid) {
      try {
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
      } catch {
        // ignore cleanup errors
      }
      setIsPlaying(false);
      setIsVideoReady(false);
      setIsBuffering(false);
    }
  }, [allowedToLoad]);

  useEffect(() => {
    return () => {
      const vid = videoRef.current;
      if (vid) {
        try {
          vid.pause();
          vid.removeAttribute('src');
          vid.load();
        } catch {
          // ignore unmount cleanup errors
        }
      }
    };
  }, []);

  // Resolve video URL only when this video is active/near viewport
  useEffect(() => {
    if (!allowedToLoad || isUnavailableLegacyVideo) return;

    if (
      videoUrl &&
      (videoUrl.startsWith('https://') ||
        videoUrl.startsWith('http://') ||
        videoUrl.startsWith('blob:'))
    ) {
      triedOriginalFallbackRef.current = false;
      setResolvedSrc(videoUrl.trim());
      setHasError(false);
      setErrorReason('');
      return;
    }

    let isMounted = true;
    setIsBuffering(true);
    setHasError(false);
    setErrorReason('');
    triedOriginalFallbackRef.current = false;

    resolveVideoUrl(postId, videoUrl, hasVideoChunks)
      .then((src) => {
        if (!isMounted) return;
        if (src) {
          setResolvedSrc(src);
        } else {
          setHasError(true);
          setErrorReason('Video file URL not found');
        }
        setIsBuffering(false);
      })
      .catch((err) => {
        if (isMounted) {
          setHasError(true);
          setErrorReason(err?.message ? String(err.message).slice(0, 80) : 'Failed to load video URL');
          setIsBuffering(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [allowedToLoad, isUnavailableLegacyVideo, postId, videoUrl, hasVideoChunks, isDataSaverOn, qualityTier]);

  // Start or pause playback whenever coordinator marks this video as the active play target
  useEffect(() => {
    if (isActivePlayTarget && allowedToLoad && resolvedSrc && !userPausedRef.current && !hasEnded) {
      playVideo(false);
    } else if (!isActivePlayTarget) {
      pauseVideo();
    }
  }, [isActivePlayTarget, allowedToLoad, resolvedSrc, hasEnded, playVideo, pauseVideo]);

  // Tap on video surface: if controls are hidden, reveal them and start 2.5s fade timer;
  // if controls are visible, toggle play/pause (or replay if ended)
  const handleVideoSurfaceTap = (e: React.MouseEvent) => {
    e.stopPropagation();
    const instanceId = instanceIdRef.current;
    const reg = registeredPlayers.get(instanceId);
    setUserManuallyStarted(true);

    if (!controlsVisible && isPlaying && !hasEnded) {
      revealControlsWithTimer();
      return;
    }

    if (!allowedToLoad) {
      userPausedRef.current = false;
      if (reg) reg.userPaused = false;
      notifyManualPlay(instanceId);
      revealControlsWithTimer();
      return;
    }

    const vid = videoRef.current;
    if (!vid) return;

    if (hasEnded || vid.ended) {
      userPausedRef.current = false;
      if (reg) reg.userPaused = false;
      notifyManualPlay(instanceId);
      playVideo(true);
      revealControlsWithTimer();
      return;
    }

    if (vid.paused) {
      userPausedRef.current = false;
      if (reg) reg.userPaused = false;
      notifyManualPlay(instanceId);
      playVideo(false);
      revealControlsWithTimer();
    } else {
      userPausedRef.current = true;
      if (reg) reg.userPaused = true;
      pauseVideo();
      setControlsVisible(true);
    }
  };

  const handleTogglePlayPauseButton = (e: React.MouseEvent) => {
    e.stopPropagation();
    const instanceId = instanceIdRef.current;
    const reg = registeredPlayers.get(instanceId);
    setUserManuallyStarted(true);

    if (!allowedToLoad) {
      userPausedRef.current = false;
      if (reg) reg.userPaused = false;
      notifyManualPlay(instanceId);
      revealControlsWithTimer();
      return;
    }

    const vid = videoRef.current;
    if (!vid) return;

    if (hasEnded || vid.ended) {
      userPausedRef.current = false;
      if (reg) reg.userPaused = false;
      notifyManualPlay(instanceId);
      playVideo(true);
      revealControlsWithTimer();
      return;
    }

    if (vid.paused) {
      userPausedRef.current = false;
      if (reg) reg.userPaused = false;
      notifyManualPlay(instanceId);
      playVideo(false);
      revealControlsWithTimer();
    } else {
      userPausedRef.current = true;
      if (reg) reg.userPaused = true;
      pauseVideo();
      setControlsVisible(true);
    }
  };

  const handleReplayClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    const instanceId = instanceIdRef.current;
    const reg = registeredPlayers.get(instanceId);
    userPausedRef.current = false;
    if (reg) reg.userPaused = false;
    notifyManualPlay(instanceId);
    playVideo(true);
    revealControlsWithTimer();
  };

  const handleToggleSound = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    setRememberedSoundMuted(nextMuted);
    revealControlsWithTimer();

    if (!nextMuted) {
      window.dispatchEvent(
        new CustomEvent(EXCLUSIVE_AUDIO_EVENT, {
          detail: { sourceId: instanceIdRef.current }
        })
      );
    }

    if (videoRef.current) {
      videoRef.current.muted = nextMuted;
      if (!nextMuted && videoRef.current.paused && !userPausedRef.current) {
        notifyManualPlay(instanceIdRef.current);
        videoRef.current.play().catch(() => {});
      }
    }
  };

  const handleSeekBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const vid = videoRef.current;
    if (!vid) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const total = vid.duration && Number.isFinite(vid.duration) ? vid.duration : videoDuration || 30;
    const targetTime = ratio * total;
    try {
      vid.currentTime = targetTime;
      setCurrentTime(targetTime);
      if (hasEnded && targetTime < total - 0.3) {
        setHasEnded(false);
      }
    } catch {
      // ignore seek errors
    }
    revealControlsWithTimer();
  };

  const handleLoadedMetadata = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.videoWidth > 0 && vid.videoHeight > 0) {
      const exactRatio = vid.videoWidth / vid.videoHeight;
      videoAspectRatioCache.set(postId, exactRatio);
      setNaturalRatio(exactRatio);
      setNaturalSize({ width: vid.videoWidth, height: vid.videoHeight });
    }
    if (vid.duration && Number.isFinite(vid.duration) && vid.duration > 0) {
      setVideoDuration(vid.duration);
    }
    setIsVideoReady(true);
    setIsBuffering(false);
  };

  const handleLoadedData = () => {
    const vid = videoRef.current;
    if (vid) {
      captureFirstFramePosterIfNeeded(vid);
    }
    setIsVideoReady(true);
    setIsBuffering(false);
  };

  const optimizedPosterUrl = posterUrl
    ? getOptimizedImagePreviewUrl(
        posterUrl,
        isDataSaverOn,
        Boolean(userManuallyStarted || fullQualityPoster)
      )
    : undefined;

  const handleToggleFullscreen = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const container = containerRef.current;
    if (!container) return;
    try {
      const fsEl = document.fullscreenElement || (document as any).webkitFullscreenElement;
      if (fsEl) {
        if (typeof document.exitFullscreen === 'function') {
          await document.exitFullscreen();
        } else if (typeof (document as any).webkitExitFullscreen === 'function') {
          await (document as any).webkitExitFullscreen();
        }
        setIsFullscreen(false);
      } else if (typeof container.requestFullscreen === 'function') {
        await container.requestFullscreen();
        setIsFullscreen(true);
      } else if (typeof (container as any).webkitRequestFullscreen === 'function') {
        await (container as any).webkitRequestFullscreen();
        setIsFullscreen(true);
      } else {
        setIsFullscreen((prev) => !prev);
      }
    } catch {
      // Safe fallback when iframe restricts Fullscreen API
      setIsFullscreen((prev) => !prev);
    }
    revealControlsWithTimer();
  };

  const effectiveDuration =
    videoDuration > 0
      ? videoDuration
      : initialDuration && initialDuration > 0
      ? initialDuration
      : 0;
  const progressPercent =
    effectiveDuration > 0
      ? Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100))
      : 0;

  const clampedRatio = naturalRatio
    ? Math.max(0.5625, Math.min(1.91, naturalRatio))
    : 16 / 9;

  const resolvedVideoWidth = naturalSize?.width || videoWidth;
  const resolvedVideoHeight = naturalSize?.height || videoHeight;
  const effectiveDisplayMode = resolveVideoDisplayMode({
    width: resolvedVideoWidth,
    height: resolvedVideoHeight,
    postMode: videoDisplayMode,
    sessionMode: sessionDisplayMode,
  });
  const mediaObjectFitClass =
    effectiveDisplayMode === 'fill' ? 'object-cover' : 'object-contain';

  // Fixed feed container ratios (16:9 for wide videos, 4:5 for tall videos) so layout never jumps
  const isWideFeedCard = Boolean(videoWidth && videoHeight && videoWidth > videoHeight);
  const fixedContainerAspectRatio = isFullscreen
    ? undefined
    : fillCard
    ? isWideFeedCard
      ? '16 / 9'
      : '4 / 5'
    : String(clampedRatio);

  const handleToggleFitFill = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextMode: VideoDisplayMode = effectiveDisplayMode === 'fill' ? 'fit' : 'fill';
    setSessionVideoDisplayMode(nextMode);
    revealControlsWithTimer();
  };

  if (isUnavailableLegacyVideo) {
    return (
      <div
        ref={containerRef}
        style={
          {
            aspectRatio: fixedContainerAspectRatio,
            maxHeight: fillCard ? 'none' : '72dvh',
            minWidth: 0,
            maxWidth: '100%'
          } as React.CSSProperties
        }
        className={`relative w-full min-w-0 max-w-full ${
          fillCard ? 'h-full rounded-[28px]' : 'rounded-2xl'
        } overflow-hidden bg-[#111827] border border-white/10 flex flex-col items-center justify-center gap-3 px-6 py-10 text-center text-white select-none ${className}`}
      >
        <div className="w-12 h-12 rounded-full bg-white/10 flex items-center justify-center text-white/75">
          <VideoOff size={22} />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-extrabold text-white">Video unavailable</p>
          <p className="text-xs text-white/65 max-w-[240px]">
            This video was stored on temporary server storage and can no longer be played.
          </p>
        </div>
        {canDelete && onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className="min-h-[44px] px-4 py-2 rounded-full bg-red-600/90 hover:bg-red-600 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 size={14} />
            <span>Delete</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onClick={handleVideoSurfaceTap}
      style={
        {
          aspectRatio: fixedContainerAspectRatio,
          maxHeight: isFullscreen ? '100dvh' : fillCard ? 'none' : '72dvh',
          contain: 'layout paint',
          isolation: 'isolate',
          transform: 'translateZ(0)',
          minWidth: 0,
          maxWidth: '100%'
        } as React.CSSProperties
      }
      className={`relative w-full min-w-0 max-w-full ${
        isFullscreen
          ? 'fixed inset-0 z-50 h-[100dvh] rounded-none'
          : fillCard
          ? 'h-full rounded-[28px]'
          : 'rounded-2xl'
      } overflow-hidden bg-[#0B101B] flex items-center justify-center select-none cursor-pointer ${className}`}
    >
      {/* Top-Left & Top-Right Overlays when enabled */}
      {showGlassOverlays && (
        <div
          className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between gap-2 pointer-events-none"
          onClick={(e) => e.stopPropagation()}
        >
          {authorName && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAuthorClick?.();
              }}
              className="pointer-events-auto min-h-[44px] pl-1.5 pr-3.5 py-1 rounded-full bg-black/70 border border-white/15 flex items-center gap-2 text-white cursor-pointer max-w-[74%]"
              title={authorName}
            >
              <Avatar
                uid={authorId}
                src={
                  authorPhotoURL ||
                  `https://api.dicebear.com/7.x/shapes/svg?seed=${authorId || authorName}`
                }
                alt={authorName}
                fallbackName={authorName}
                size={28}
                showStatus={showStatus}
                className="shrink-0"
              />
              <span className="text-xs sm:text-sm font-bold tracking-tight text-white truncate">
                {authorName}
              </span>
            </button>
          )}

          {onOpenMoreMenu && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenMoreMenu(e);
              }}
              aria-label="More options"
              title="More options"
              className="pointer-events-auto min-w-[44px] min-h-[44px] rounded-full bg-black/70 border border-white/15 flex items-center justify-center text-white cursor-pointer ml-auto"
            >
              <MoreHorizontal size={18} />
            </button>
          )}
        </div>
      )}

      {/* Subtle top progress line only while mid-stream buffering */}
      {isBuffering && (isPosterLoaded || isVideoReady) && (
        <div
          aria-hidden="true"
          className="absolute top-0 inset-x-0 h-1 z-[4] bg-white/25 overflow-hidden pointer-events-none"
        >
          <div className="w-1/2 h-full bg-white/80 rounded-full" />
        </div>
      )}

      {/* First-frame poster image for off-screen videos & instant display before playback */}
      {optimizedPosterUrl && (!isPlaying || !isVideoReady || !allowedToLoad) && (
        <img
          src={optimizedPosterUrl}
          alt="Video thumbnail preview"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            setIsPosterLoaded(true);
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              if (!naturalSize) {
                setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
              }
              if (!videoAspectRatioCache.has(postId)) {
                const r = img.naturalWidth / img.naturalHeight;
                videoAspectRatioCache.set(postId, r);
                setNaturalRatio(r);
              }
            }
          }}
          className={`relative z-[2] w-full h-full ${mediaObjectFitClass} block pointer-events-none`}
        />
      )}

      {/* Only mount & load the video stream when this video is in view (unloads completely off-screen) */}
      {allowedToLoad && resolvedSrc && !hasError ? (
        <video
          ref={videoRef}
          src={resolvedSrc}
          poster={optimizedPosterUrl}
          playsInline
          webkit-playsinline="true"
          preload="metadata"
          muted={isMuted}
          onLoadedMetadata={handleLoadedMetadata}
          onLoadedData={handleLoadedData}
          onCanPlay={() => setIsBuffering(false)}
          onWaiting={() => setIsBuffering(true)}
          onPlaying={() => {
            setIsPlaying(true);
            setHasEnded(false);
            setIsBuffering(false);
            scheduleControlsFadeOut();
          }}
          onPlay={() => {
            setIsPlaying(true);
            setHasEnded(false);
          }}
          onPause={() => {
            setIsPlaying(false);
          }}
          onEnded={() => {
            setIsPlaying(false);
            setHasEnded(true);
            setControlsVisible(true);
          }}
          onTimeUpdate={() => {
            if (videoRef.current) {
              setCurrentTime(videoRef.current.currentTime);
              if (
                videoRef.current.duration &&
                Number.isFinite(videoRef.current.duration) &&
                videoRef.current.duration > 0
              ) {
                setVideoDuration(videoRef.current.duration);
              }
            }
          }}
          onError={(e) => {
            const original = videoUrl?.trim() || '';
            if (
              !triedOriginalFallbackRef.current &&
              original &&
              (original.startsWith('https://') || original.startsWith('http://')) &&
              resolvedSrc &&
              resolvedSrc !== original
            ) {
              triedOriginalFallbackRef.current = true;
              setResolvedSrc(original);
              setIsBuffering(true);
              return;
            }
            setErrorReason(describeMediaError(e.currentTarget, resolvedSrc));
            setHasError(true);
            setIsBuffering(false);
          }}
          className={`relative z-[2] w-full h-full ${mediaObjectFitClass} block`}
        />
      ) : hasError ? (
        <div className="absolute inset-0 z-[14] flex flex-col items-center justify-center gap-2 px-5 text-center bg-black/70">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              triedOriginalFallbackRef.current = false;
              setHasError(false);
              setErrorReason('');
              setIsBuffering(true);
              const original = videoUrl?.trim() || resolvedSrc;
              if (original) {
                setResolvedSrc(original);
              }
            }}
            className="min-h-[44px] px-4 py-2 rounded-full border border-white/35 bg-black/60 text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer"
          >
            <RotateCcw size={14} className="text-amber-300 shrink-0" />
            <span>Couldn&apos;t play · Tap to retry</span>
          </button>
          {errorReason && (
            <span className="text-[11px] font-medium text-white/80 max-w-xs break-words">
              {errorReason}
            </span>
          )}
        </div>
      ) : (
        !posterUrl && (
          <div className="relative z-[2] flex flex-col items-center justify-center gap-2 text-white/80 pointer-events-none">
            <div className="w-12 h-12 rounded-full bg-white/15 flex items-center justify-center">
              <Play size={20} className="ml-0.5 fill-white text-white" />
            </div>
            {effectiveDuration > 0 && (
              <span className="text-[11px] font-mono font-bold text-white/75">
                {formatCompactTime(effectiveDuration)}
              </span>
            )}
          </div>
        )
      )}

      {/* Center Replay Pill when video ends */}
      {hasEnded && (
        <div className="absolute inset-0 z-[12] flex items-center justify-center bg-black/40 pointer-events-none">
          <button
            type="button"
            onClick={handleReplayClick}
            className="pointer-events-auto min-h-[48px] px-5 py-2.5 rounded-full bg-black/80 border border-white/20 text-white font-extrabold text-sm flex items-center gap-2 cursor-pointer"
          >
            <RotateCcw size={17} />
            <span>{language === 'sw' ? 'Cheza Tena' : 'Replay'}</span>
          </button>
        </div>
      )}

      {/* Data Saver Tap-to-Play Overlay when Data Saver is enabled */}
      {!isPlaying && !hasEnded && (blockAutoplay || isDataSaverOn) && (
        <div className="absolute inset-0 z-[8] flex flex-col items-center justify-center bg-black/30 pointer-events-none">
          <div className="w-12 h-12 rounded-full bg-black/75 border border-white/20 text-white flex items-center justify-center mb-2">
            <Play size={22} className="ml-0.5 fill-white" />
          </div>
          <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-black/75 border border-white/15 text-white text-xs font-bold">
            <Zap size={12} className="text-teal-300" />
            <span>Data Saver · Tap to play</span>
          </span>
        </div>
      )}

      {/* Compact Top-Right Controls when fillCard is active and not fullscreen (avoids overlapping bottom author/actions) */}
      {fillCard && !isFullscreen ? (
        <>
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute top-3.5 right-3.5 z-20 flex items-center gap-1.5"
          >
            {onOpenAiInfo && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenAiInfo(e);
                }}
                aria-label="Open WELINK AI info summary"
                className="min-h-[38px] px-2.5 py-1 rounded-full bg-black/65 border border-white/15 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Sparkles size={12} className="text-amber-300 shrink-0" />
                <span>AI info</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleToggleFitFill}
              data-display-mode={effectiveDisplayMode}
              aria-label={
                effectiveDisplayMode === 'fill'
                  ? 'Video mode Fill. Tap to switch to Fit'
                  : 'Video mode Fit. Tap to switch to Fill'
              }
              title={effectiveDisplayMode === 'fill' ? 'Fill (tap for Fit)' : 'Fit (tap for Fill)'}
              className="min-h-[38px] px-2.5 py-1 rounded-full bg-black/75 border border-white/20 text-white text-[11px] font-extrabold flex items-center gap-1 cursor-pointer"
            >
              <span>{effectiveDisplayMode === 'fill' ? 'Fill' : 'Fit'}</span>
            </button>
            <button
              type="button"
              onClick={handleToggleSound}
              aria-label={isMuted ? 'Unmute video' : 'Mute video'}
              title={isMuted ? 'Unmute' : 'Mute'}
              className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-full bg-black/65 border border-white/15 flex items-center justify-center text-white cursor-pointer"
            >
              {isMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <button
              type="button"
              onClick={handleToggleFullscreen}
              aria-label="Full screen"
              title="Full screen"
              className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-full bg-black/65 border border-white/15 flex items-center justify-center text-white cursor-pointer"
            >
              <Maximize2 size={15} />
            </button>
          </div>

          {/* Center play badge when user paused manually */}
          {!isPlaying && !hasEnded && userPausedRef.current && !(blockAutoplay || isDataSaverOn) && (
            <div className="absolute inset-0 z-[9] flex items-center justify-center pointer-events-none">
              <div className="w-12 h-12 rounded-full bg-black/65 border border-white/20 text-white flex items-center justify-center">
                <Play size={22} className="ml-0.5 fill-white" />
              </div>
            </div>
          )}

          {/* Thin progress indicator along bottom edge */}
          {effectiveDuration > 0 && (
            <div
              aria-hidden="true"
              className="absolute bottom-0 inset-x-0 h-[3px] z-20 bg-white/15 pointer-events-none"
            >
              <div
                className="h-full bg-[#F97316]"
                style={{ width: `${hasEnded ? 100 : progressPercent}%` }}
              />
            </div>
          )}
        </>
      ) : (
        <>
          {/* Bottom-Left "AI info" Pill */}
          {onOpenAiInfo && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenAiInfo(e);
              }}
              aria-label="Open WELINK AI info summary"
              className={`absolute left-3 z-20 min-h-[34px] px-3 py-1 rounded-full bg-black/70 border border-white/15 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer ${
                controlsVisible || !isPlaying || hasEnded ? 'bottom-15' : 'bottom-3'
              }`}
            >
              <Sparkles size={12} className="text-amber-300 shrink-0" />
              <span>AI info</span>
            </button>
          )}

          {/* Lightweight Video Control Bar */}
          <div
            onClick={(e) => e.stopPropagation()}
            className={`absolute left-2.5 right-2.5 bottom-2.5 z-20 rounded-full bg-black/75 border border-white/15 px-2 py-1 flex items-center gap-2 text-white transition-opacity duration-200 ${
              controlsVisible || !isPlaying || hasEnded
                ? 'opacity-100 pointer-events-auto'
                : 'opacity-0 pointer-events-none'
            }`}
          >
            <button
              type="button"
              onClick={handleTogglePlayPauseButton}
              aria-label={hasEnded ? 'Replay video' : isPlaying ? 'Pause video' : 'Play video'}
              className="min-w-[40px] min-h-[40px] rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white shrink-0 cursor-pointer"
            >
              {hasEnded ? (
                <RotateCcw size={15} />
              ) : isPlaying ? (
                <Pause size={15} className="fill-white" />
              ) : (
                <Play size={15} className="ml-0.5 fill-white" />
              )}
            </button>

            {/* Seek Bar */}
            <div
              onClick={handleSeekBarClick}
              role="slider"
              aria-label="Video progress"
              aria-valuemin={0}
              aria-valuemax={Math.round(effectiveDuration || 100)}
              aria-valuenow={Math.round(currentTime)}
              className="flex-1 h-8 flex items-center cursor-pointer"
            >
              <div className="w-full h-1.5 rounded-full bg-white/30 overflow-hidden relative">
                <div
                  className="h-full rounded-full bg-[#3B82F6]"
                  style={{ width: `${hasEnded ? 100 : progressPercent}%` }}
                />
              </div>
            </div>

            {hasEnded ? (
              <button
                type="button"
                onClick={handleReplayClick}
                className="px-2.5 py-1 rounded-full bg-white/20 text-[11px] font-bold text-white shrink-0 cursor-pointer"
              >
                {language === 'sw' ? 'Rudia' : 'Replay'}
              </button>
            ) : (
              effectiveDuration > 0 && (
                <span className="text-[11px] font-mono font-semibold text-white/90 tabular-nums shrink-0">
                  {formatCompactTime(currentTime)}
                </span>
              )
            )}

            <button
              type="button"
              onClick={handleToggleFitFill}
              data-display-mode={effectiveDisplayMode}
              aria-label={
                effectiveDisplayMode === 'fill'
                  ? 'Video mode Fill. Tap to switch to Fit'
                  : 'Video mode Fit. Tap to switch to Fill'
              }
              title={effectiveDisplayMode === 'fill' ? 'Fill (tap for Fit)' : 'Fit (tap for Fill)'}
              className="min-h-[36px] px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 text-[11px] font-extrabold text-white shrink-0 cursor-pointer"
            >
              {effectiveDisplayMode === 'fill' ? 'Fill' : 'Fit'}
            </button>

            <button
              type="button"
              onClick={handleToggleSound}
              aria-label={isMuted ? 'Unmute video' : 'Mute video'}
              title={isMuted ? 'Unmute' : 'Mute'}
              className="min-w-[40px] min-h-[40px] rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white shrink-0 cursor-pointer"
            >
              {isMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>

            <button
              type="button"
              onClick={handleToggleFullscreen}
              aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
              title={isFullscreen ? 'Exit full screen' : 'Full screen'}
              className="min-w-[40px] min-h-[40px] rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white shrink-0 cursor-pointer"
            >
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          </div>
        </>
      )}
    </div>
  );
};
