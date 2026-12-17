import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  collection,
  getDocs,
  query,
  where,
  orderBy,
  limit,
} from 'firebase/firestore';
import {
  db,
  auth,
  sanitizeAvatarUrlForFirestore,
  formatVideoUploadError,
  getCachedUserProfile,
} from '../firebase';
import {
  uploadImageToCloudinary,
  compressImageForUpload,
  inspectAndValidateVideoFile,
  validateSparkMediaBeforeUpload,
  startDirectVideoUploadToCloudinary,
  cloneVideoFileToMemory,
  detectFeedMediaType,
  type DirectVideoUploadTaskHandle,
} from '../utils/mediaStorage';
import {
  enqueueVideoUploadJob,
} from '../services/videoUploadQueue';
import {
  enqueueSparkUploadJob,
  type SparkUploadQueueSlide,
} from '../services/sparkUploadQueue';
import {
  savePostDocument,
  saveSparkDocument,
  ensureHttpsMediaUrl,
  normalizePostDocument,
} from '../services/postService';
import { validateAndModerateText } from '../services/moderationService';
import { cleanCaption } from '../utils/cleanCaption';
import { apiFetch, safeReadApiJson } from '../utils/apiClient';
import { SongSelectorModal } from './SongSelectorModal';
import { emitAppToast } from './ui';
import { useBottomSheetLock } from '../utils/sheetLock';
import { OnlineSong, Post } from '../types';
import { VideoDisplayMode, isNearVertical9By16 } from '../services/dataSaverService';
import {
  Sparkles,
  Video,
  Image as ImageIcon,
  Wand2,
  Send,
  Loader2,
  CheckCircle2,
  Type,
  Sun,
  Contrast,
  RotateCcw,
  Music,
  X,
  Plus,
  Trash2,
  Palette,
  Scissors,
  Play,
  Pause,
  Camera,
  Hash,
  AtSign,
  Globe,
  Users,
  Lock,
  MessageSquare,
  Maximize2,
  ArrowLeft,
  ChevronRight,
  FlipHorizontal,
  Gauge,
  Smile,
  Volume2,
  MoreHorizontal,
  AlertTriangle,
  Film,
} from 'lucide-react';

interface StudioEditorViewProps {
  onNavigateToFeed?: () => void;
}

type StudioKind = 'post' | 'reel' | 'spark';
type StudioStep = 1 | 2 | 3;
type AspectRatioPreset = '9:16' | '4:5' | '1:1';
type AudienceOption = 'public' | 'followers' | 'close_friends';
type ActiveBottomSheet =
  | null
  | 'crop'
  | 'filters'
  | 'text'
  | 'stickers'
  | 'music'
  | 'trim'
  | 'more'
  | 'cover'
  | 'volume'
  | 'speed'
  | 'brightness'
  | 'contrast';

interface TextOverlayItem {
  id: string;
  text: string;
  x: number;
  y: number;
  color: string;
}

interface StickerOverlayItem {
  id: string;
  emoji: string;
  x: number;
  y: number;
}

interface SparkSlideDraft {
  id: string;
  type: 'image' | 'video' | 'text';
  file?: File | null;
  previewUrl: string;
  text: string;
  textBgColor: string;
  durationSeconds?: number;
  uploadedMediaUrl?: string;
  uploadedThumbUrl?: string;
}

const FILTER_PRESETS = [
  { id: 'none', name: 'Natural', filter: 'none' },
  { id: 'golden', name: 'Golden', filter: 'sepia(0.28) saturate(1.45) brightness(1.06)' },
  { id: 'cyber', name: 'Teal', filter: 'hue-rotate(165deg) saturate(1.35) contrast(1.12)' },
  { id: 'vintage', name: 'Film', filter: 'sepia(0.45) contrast(0.95) brightness(1.04)' },
  { id: 'noir', name: 'B&W', filter: 'grayscale(1) contrast(1.25)' },
  { id: 'vivid', name: 'Vivid', filter: 'saturate(1.65) contrast(1.1)' },
];

const TEXT_BG_SWATCHES = [
  { id: 'linear-gradient(135deg, #2563EB 0%, #0D9488 100%)', label: 'Ocean' },
  { id: 'linear-gradient(135deg, #7C3AED 0%, #EC4899 100%)', label: 'Berry' },
  { id: 'linear-gradient(135deg, #EA580C 0%, #F59E0B 100%)', label: 'Sunset' },
  { id: 'linear-gradient(135deg, #0F172A 0%, #1E293B 100%)', label: 'Midnight' },
  { id: 'linear-gradient(135deg, #059669 0%, #10B981 100%)', label: 'Emerald' },
  { id: 'linear-gradient(135deg, #E11D48 0%, #FB7185 100%)', label: 'Crimson' },
];

const QUICK_STICKERS = ['🔥', '❤️', '✨', '😂', '👏', '🎉', '🇹🇿', '🌊', '💯', '🚀', '💎', '👑'];

const TRENDING_HASHTAGS = [
  '#WaveLink',
  '#BongoVibes',
  '#Zanzibar',
  '#Afrobeats',
  '#TechAfrica',
  '#Creators',
  '#Vibes',
  '#Trending',
];

const STUDIO_DRAFT_KEY = 'wavelink_studio_v3_draft';

export const StudioEditorView: React.FC<StudioEditorViewProps> = ({ onNavigateToFeed }) => {
  // Lock app bottom navigation bar while Studio is open
  useBottomSheetLock(true, 'studio-editor');

  // Top switch: Post | Reel | Spark
  const [kind, setKind] = useState<StudioKind>('post');
  // 3 steps: 1 (Choose), 2 (Edit), 3 (Post)
  const [step, setStep] = useState<StudioStep>(1);

  // Selected Media / Text state
  const [mediaType, setMediaType] = useState<'image' | 'video' | 'text'>('image');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [textCardBody, setTextCardBody] = useState<string>('');
  const [textBgColor, setTextBgColor] = useState<string>(TEXT_BG_SWATCHES[0].id);

  // Multi-slide Spark deck support (several slides in one Spark work as one Spark)
  const [sparkSlides, setSparkSlides] = useState<SparkSlideDraft[]>([]);
  const [activeSparkSlideIdx, setActiveSparkSlideIdx] = useState<number>(0);

  // Edit tools state
  const [activeSheet, setActiveSheet] = useState<ActiveBottomSheet>(null);
  const [aspectRatio, setAspectRatio] = useState<AspectRatioPreset>('4:5');
  const [filterPreset, setFilterPreset] = useState<string>('none');
  const [brightness, setBrightness] = useState<number>(100);
  const [contrast, setContrast] = useState<number>(100);
  const [overlays, setOverlays] = useState<TextOverlayItem[]>([]);
  const [newOverlayInput, setNewOverlayInput] = useState<string>('');
  const [stickers, setStickers] = useState<StickerOverlayItem[]>([]);
  const [selectedSong, setSelectedSong] = useState<OnlineSong | null>(null);
  const [isSongModalOpen, setIsSongModalOpen] = useState<boolean>(false);

  // Video tools state
  const [videoDuration, setVideoDuration] = useState<number>(15);
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(15);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [volume, setVolume] = useState<number>(100);
  const [customCoverDataUrl, setCustomCoverDataUrl] = useState<string>('');
  const [isVideoPlaying, setIsVideoPlaying] = useState<boolean>(true);
  const [videoDisplayMode, setVideoDisplayMode] = useState<VideoDisplayMode>('fit');
  const hasManualVideoDisplayModeRef = useRef<boolean>(false);

  // Step 3 (Post) state
  const [caption, setCaption] = useState<string>('');
  const [audience, setAudience] = useState<AudienceOption>('public');
  const [commentsOn, setCommentsOn] = useState<boolean>(true);
  const [isGeneratingSmartCaption, setIsGeneratingSmartCaption] = useState<boolean>(false);
  const [mentionSuggestions, setMentionSuggestions] = useState<{ username: string; name: string }[]>([]);

  // Recent gallery (user's own recent posts, loaded once on demand with limit 6)
  const [recentPosts, setRecentPosts] = useState<Post[]>([]);

  // Camera state
  const [isCameraOpen, setIsCameraOpen] = useState<boolean>(false);
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [isRecordingVideo, setIsRecordingVideo] = useState<boolean>(false);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);

  // Upload & Save state (with cached uploaded https:// URLs so Try again retries ONLY Firestore save!)
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadStatusText, setUploadStatusText] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [cachedUploadedMediaUrl, setCachedUploadedMediaUrl] = useState<string>('');
  const [cachedUploadedThumbUrl, setCachedUploadedThumbUrl] = useState<string>('');

  // Refs
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sparkAddInputRef = useRef<HTMLInputElement | null>(null);
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const uploadAbortRef = useRef<(() => void) | null>(null);
  const videoUploadHandleRef = useRef<DirectVideoUploadTaskHandle | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const isPublishingRef = useRef<boolean>(false);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);

  const maxAllowedSeconds = kind === 'spark' ? 30 : 90;

  // Keep sticky bottom bar above mobile software keyboard via visualViewport
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const updateKeyboardOffset = () => {
      const keyboardHeight = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      if (shellRef.current) {
        shellRef.current.style.setProperty('--wl-keyboard-offset', `${keyboardHeight}px`);
      }
    };
    vv.addEventListener('resize', updateKeyboardOffset);
    vv.addEventListener('scroll', updateKeyboardOffset);
    return () => {
      vv.removeEventListener('resize', updateKeyboardOffset);
      vv.removeEventListener('scroll', updateKeyboardOffset);
    };
  }, []);

  // Restore auto-saved draft on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STUDIO_DRAFT_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.kind) setKind(parsed.kind);
        if (parsed.caption) setCaption(parsed.caption);
        if (parsed.textCardBody) setTextCardBody(parsed.textCardBody);
        if (parsed.textBgColor) setTextBgColor(parsed.textBgColor);
        if (parsed.audience) setAudience(parsed.audience);
        if (typeof parsed.commentsOn === 'boolean') setCommentsOn(parsed.commentsOn);
        if (
          typeof parsed.cachedUploadedMediaUrl === 'string' &&
          parsed.cachedUploadedMediaUrl.startsWith('https://')
        ) {
          setCachedUploadedMediaUrl(parsed.cachedUploadedMediaUrl);
          setPreviewUrl(parsed.cachedUploadedMediaUrl);
          if (parsed.mediaType) setMediaType(parsed.mediaType);
        }
        if (
          typeof parsed.cachedUploadedThumbUrl === 'string' &&
          parsed.cachedUploadedThumbUrl.startsWith('https://')
        ) {
          setCachedUploadedThumbUrl(parsed.cachedUploadedThumbUrl);
        }
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  // Auto-save draft whenever caption, text card, kind, audience, or uploaded URL changes
  useEffect(() => {
    try {
      localStorage.setItem(
        STUDIO_DRAFT_KEY,
        JSON.stringify({
          kind,
          mediaType,
          caption,
          textCardBody,
          textBgColor,
          audience,
          commentsOn,
          cachedUploadedMediaUrl,
          cachedUploadedThumbUrl,
          updatedAt: Date.now(),
        })
      );
    } catch {
      // ignore storage errors
    }
  }, [
    kind,
    mediaType,
    caption,
    textCardBody,
    textBgColor,
    audience,
    commentsOn,
    cachedUploadedMediaUrl,
    cachedUploadedThumbUrl,
  ]);

  // Load recent gallery (only 6 of current user's own posts, once on mount — minimal Firestore reads)
  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    let mounted = true;
    (async () => {
      try {
        const q = query(
          collection(db, 'posts'),
          where('authorId', '==', uid),
          orderBy('createdAt', 'desc'),
          limit(6)
        );
        const snap = await getDocs(q);
        if (!mounted) return;
        const list = snap.docs.map((d) =>
          normalizePostDocument(d.id, d.data() as Record<string, any>)
        );
        setRecentPosts(list);
      } catch {
        // ignore if index or offline
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Switch default aspect ratio when kind changes
  const handleSelectKind = (nextKind: StudioKind) => {
    setKind(nextKind);
    setErrorMsg(null);
    if (nextKind === 'reel' || nextKind === 'spark') {
      setAspectRatio('9:16');
    } else {
      setAspectRatio('4:5');
    }
  };

  // Validate and load chosen file (photo or video)
  const handleFileChosen = async (file: File, appendAsSparkSlide = false) => {
    setErrorMsg(null);
    setCachedUploadedMediaUrl('');
    setCachedUploadedThumbUrl('');
    hasManualVideoDisplayModeRef.current = false;
    setVideoDisplayMode('fit');

    try {
      if (!file) {
        const missingErr = 'No file was selected from your device. Please choose a photo or video.';
        console.warn('[StudioEditorView] handleFileChosen called with empty file.');
        setErrorMsg(missingErr);
        return;
      }

      if (typeof file.size === 'number' && file.size <= 0) {
        const emptyErr =
          'The selected file is empty (0 bytes) or still stored in the cloud. Download it to your device and try again.';
        console.error('[StudioEditorView] Selected file has 0 bytes:', {
          name: file.name,
          type: file.type,
        });
        setErrorMsg(emptyErr);
        emitAppToast(emptyErr, 'error');
        return;
      }

      const detected = detectFeedMediaType(file);
      const isVideo = detected === 'video';
      const isImage = detected === 'image';

      if (!isVideo && !isImage) {
        const typeErr = `Unsupported file (${file.name || file.type || 'unknown'}). Only photos (JPEG, PNG, WebP, GIF) and videos (MP4, MOV, WebM, M4V, 3GP, MKV) are allowed.`;
        console.error('[StudioEditorView] Unsupported file selected:', {
          name: file.name,
          type: file.type,
          size: file.size,
        });
        setErrorMsg(typeErr);
        emitAppToast(typeErr, 'error');
        return;
      }

      if (kind === 'reel' && !isVideo) {
        const reelErr = 'Reels require a video file up to 90 seconds.';
        setErrorMsg(reelErr);
        return;
      }

      // 100 MB size check
      if (file.size > 100 * 1024 * 1024) {
        const bigErr = 'This video is too big, the limit is 100 MB.';
        setErrorMsg(bigErr);
        emitAppToast(bigErr, 'error');
        return;
      }

      if (isVideo) {
        if (kind === 'spark') {
          const sparkMeta = await validateSparkMediaBeforeUpload(file, true);
          if (!sparkMeta.valid) {
            const sparkErr =
              sparkMeta.error || 'This video cannot be used for a Spark (max 30s / 100 MB).';
            console.warn('[StudioEditorView] Spark video validation rejected:', sparkMeta);
            setErrorMsg(sparkErr);
            emitAppToast(sparkErr, 'error');
            return;
          }
          const safeVideo = await cloneVideoFileToMemory(file);
          const url = URL.createObjectURL(safeVideo);
          if (appendAsSparkSlide || sparkSlides.length > 0) {
            const newSlide: SparkSlideDraft = {
              id: `slide_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              type: 'video',
              file: safeVideo,
              previewUrl: url,
              text: '',
              textBgColor,
              durationSeconds: sparkMeta.durationSeconds || 15,
            };
            const updated = [...sparkSlides, newSlide];
            setSparkSlides(updated);
            setActiveSparkSlideIdx(updated.length - 1);
          } else {
            const firstSlide: SparkSlideDraft = {
              id: `slide_${Date.now()}`,
              type: 'video',
              file: safeVideo,
              previewUrl: url,
              text: '',
              textBgColor,
              durationSeconds: sparkMeta.durationSeconds || 15,
            };
            setSparkSlides([firstSlide]);
            setActiveSparkSlideIdx(0);
          }
          setSelectedFile(safeVideo);
          setMediaType('video');
          setPreviewUrl(url);
          const dur = Math.min(30, Math.max(1, Math.round(sparkMeta.durationSeconds || 15)));
          setVideoDuration(dur);
          setTrimStart(0);
          setTrimEnd(dur);
          setStep(2);
        } else {
          const meta = await inspectAndValidateVideoFile(file, true, 90);
          if (meta.tooLarge || (!meta.valid && !meta.needsTrim)) {
            const vidErr =
              meta.error ||
              'This video could not be validated. Please choose a valid MP4, MOV, or WebM video under 100 MB.';
            console.error('[StudioEditorView] Video inspection failed:', meta);
            setErrorMsg(vidErr);
            emitAppToast(vidErr, 'error');
            return;
          }
          const safeVideo = await cloneVideoFileToMemory(file);
          const url = URL.createObjectURL(safeVideo);
          setSelectedFile(safeVideo);
          setMediaType('video');
          setPreviewUrl(url);
          const dur = Math.min(90, Math.max(1, Math.round(meta.durationSeconds || 15)));
          setVideoDuration(dur);
          setTrimStart(0);
          setTrimEnd(dur);
          setStep(2);
          if (meta.needsTrim) {
            setErrorMsg(meta.error || 'Video exceeds 90s — use the Trim tool to keep up to 90s.');
          }
        }
        return;
      }

      // Photo chosen — clone into memory before picker handle invalidation on mobile
      const safeImage = await cloneVideoFileToMemory(file);
      const url = URL.createObjectURL(safeImage);
      if (kind === 'spark') {
        const newSlide: SparkSlideDraft = {
          id: `slide_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          type: 'image',
          file: safeImage,
          previewUrl: url,
          text: '',
          textBgColor,
        };
        const updated = appendAsSparkSlide ? [...sparkSlides, newSlide] : [newSlide];
        setSparkSlides(updated);
        setActiveSparkSlideIdx(updated.length - 1);
      }
      setSelectedFile(safeImage);
      setMediaType('image');
      setPreviewUrl(url);
      setStep(2);
    } catch (err: any) {
      console.error('[StudioEditorView] handleFileChosen error:', err);
      const plain = formatVideoUploadError(err, {
        fileSize: file?.size,
        maxAllowedSeconds,
      });
      setErrorMsg(plain);
      emitAppToast(plain, 'error');
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.currentTarget;
    const files = inputEl.files;
    if (!files || files.length === 0) return;
    const arr = Array.from(files);
    try {
      inputEl.value = '';
    } catch {}

    if (kind === 'spark' && arr.length > 1) {
      // Multiple slides picked at once for one Spark
      void (async () => {
        try {
          const addedSlides: SparkSlideDraft[] = [];
          for (const f of arr.slice(0, 10)) {
            if (!f || f.size <= 0) {
              throw new Error(
                'One of the selected files is empty (0 bytes) or stored in the cloud. Download it first and try again.'
              );
            }
            const detected = detectFeedMediaType(f);
            if (detected === 'video') {
              const meta = await validateSparkMediaBeforeUpload(f, true);
              if (!meta.valid) {
                throw new Error(meta.error || 'A selected Spark video exceeds the 30s / 100 MB limit.');
              }
              const safeVid = await cloneVideoFileToMemory(f);
              addedSlides.push({
                id: `slide_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                type: 'video',
                file: safeVid,
                previewUrl: URL.createObjectURL(safeVid),
                text: '',
                textBgColor,
                durationSeconds: meta.durationSeconds || 15,
              });
            } else if (detected === 'image') {
              const safeImg = await cloneVideoFileToMemory(f);
              addedSlides.push({
                id: `slide_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                type: 'image',
                file: safeImg,
                previewUrl: URL.createObjectURL(safeImg),
                text: '',
                textBgColor,
              });
            } else {
              throw new Error(`Unsupported file "${f.name || 'media'}". Please select photos or videos.`);
            }
          }
          if (addedSlides.length > 0) {
            setSparkSlides(addedSlides);
            setActiveSparkSlideIdx(0);
            setSelectedFile(addedSlides[0].file || null);
            setMediaType(addedSlides[0].type);
            setPreviewUrl(addedSlides[0].previewUrl);
            setStep(2);
          }
        } catch (err: any) {
          console.error('[StudioEditorView] Multi-slide Spark selection failed:', err);
          const msg = formatVideoUploadError(err, { maxAllowedSeconds: 30 });
          setErrorMsg(msg);
          emitAppToast(msg, 'error');
        }
      })();
      return;
    }

    void handleFileChosen(arr[0], false);
  };

  const handleStartTextMode = (appendAsSparkSlide = false) => {
    setErrorMsg(null);
    if (kind === 'reel') {
      handleSelectKind('post');
    }
    setMediaType('text');
    setSelectedFile(null);
    setPreviewUrl('');
    setCachedUploadedMediaUrl('');
    setCachedUploadedThumbUrl('');

    if (kind === 'spark') {
      const newSlide: SparkSlideDraft = {
        id: `slide_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'text',
        file: null,
        previewUrl: '',
        text: textCardBody || 'Share a 24h Spark moment...',
        textBgColor,
      };
      const updated = appendAsSparkSlide ? [...sparkSlides, newSlide] : [newSlide];
      setSparkSlides(updated);
      setActiveSparkSlideIdx(updated.length - 1);
      setTextCardBody(newSlide.text);
    }
    setStep(2);
  };

  // Switch active slide inside a multi-slide Spark
  const selectSparkSlide = (idx: number) => {
    const slide = sparkSlides[idx];
    if (!slide) return;
    setActiveSparkSlideIdx(idx);
    setMediaType(slide.type);
    setSelectedFile(slide.file || null);
    setPreviewUrl(slide.previewUrl || '');
    setTextCardBody(slide.text || '');
    setTextBgColor(slide.textBgColor || TEXT_BG_SWATCHES[0].id);
  };

  const removeSparkSlide = (idx: number) => {
    if (sparkSlides.length <= 1) return;
    const next = sparkSlides.filter((_, i) => i !== idx);
    setSparkSlides(next);
    const nextIdx = Math.min(activeSparkSlideIdx, next.length - 1);
    selectSparkSlide(nextIdx);
  };

  // Camera capture
  const stopCamera = useCallback(() => {
    if (recordingTimerRef.current) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((t) => t.stop());
      cameraStreamRef.current = null;
    }
    setIsCameraOpen(false);
    setIsRecordingVideo(false);
    setRecordingSeconds(0);
  }, []);

  const openCamera = async (facing: 'user' | 'environment' = cameraFacing) => {
    setErrorMsg(null);
    try {
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true,
      });
      cameraStreamRef.current = stream;
      setCameraFacing(facing);
      setIsCameraOpen(true);
      window.setTimeout(() => {
        if (cameraVideoRef.current) {
          cameraVideoRef.current.srcObject = stream;
          cameraVideoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch (err) {
      console.error('[WaveLink Studio Camera Error]', err);
      setErrorMsg('Could not access camera. Please allow camera permission or pick a file.');
    }
  };

  const snapPhotoFromCamera = () => {
    const video = cameraVideoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1080;
    canvas.height = video.videoHeight || 1350;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `camera_${Date.now()}.jpg`, { type: 'image/jpeg' });
        stopCamera();
        void handleFileChosen(file, false);
      },
      'image/jpeg',
      0.9
    );
  };

  const toggleVideoRecording = () => {
    if (isRecordingVideo) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      return;
    }
    const stream = cameraStreamRef.current;
    if (!stream) return;
    recordedChunksRef.current = [];
    try {
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };
      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, { type: 'video/webm' });
        const file = new File([blob], `camera_${Date.now()}.webm`, { type: 'video/webm' });
        stopCamera();
        void handleFileChosen(file, false);
      };
      recorder.start(250);
      setIsRecordingVideo(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => {
          const next = prev + 1;
          if (next >= maxAllowedSeconds && mediaRecorderRef.current?.state === 'recording') {
            mediaRecorderRef.current.stop();
          }
          return next;
        });
      }, 1000);
    } catch (err) {
      console.error('[WaveLink Camera Record Error]', err);
      setErrorMsg('Video recording is not supported on this browser.');
    }
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  // Video preview playback & trim bounds
  const handleVideoLoadedMetadata = () => {
    const vid = videoPreviewRef.current;
    if (!vid) return;
    if (!hasManualVideoDisplayModeRef.current && vid.videoWidth > 0 && vid.videoHeight > 0) {
      setVideoDisplayMode(isNearVertical9By16(vid.videoWidth, vid.videoHeight) ? 'fill' : 'fit');
    }
    const dur = Math.max(1, Math.min(maxAllowedSeconds, Math.floor(vid.duration || 15)));
    setVideoDuration(dur);
    setTrimStart(0);
    setTrimEnd(dur);
  };

  const handleVideoTimeUpdate = () => {
    const vid = videoPreviewRef.current;
    if (!vid) return;
    if (vid.currentTime >= trimEnd || vid.currentTime < trimStart) {
      vid.currentTime = trimStart;
    }
  };

  useEffect(() => {
    const vid = videoPreviewRef.current;
    if (!vid) return;
    vid.volume = Math.max(0, Math.min(1, volume / 100));
    vid.playbackRate = playbackSpeed;
  }, [volume, playbackSpeed, previewUrl]);

  const captureCoverFrame = () => {
    const vid = videoPreviewRef.current;
    if (!vid) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = vid.videoWidth || 720;
      canvas.height = vid.videoHeight || 1280;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
        setCustomCoverDataUrl(canvas.toDataURL('image/jpeg', 0.85));
        setActiveSheet(null);
      }
    } catch {
      // ignore
    }
  };

  // Bake filters, brightness, contrast, text overlays, and stickers onto photo canvas before upload
  const renderEditedPhotoDataUrl = async (): Promise<string> => {
    if (!previewUrl) return '';
    // If no edits were applied and we already have a File object, skip unnecessary canvas re-encoding on mobile
    const hasCanvasEdits =
      filterPreset !== 'none' ||
      brightness !== 100 ||
      contrast !== 100 ||
      overlays.length > 0 ||
      stickers.length > 0;
    if (!hasCanvasEdits && selectedFile) {
      return '';
    }

    return new Promise<string>((resolve) => {
      let settled = false;
      const done = (result: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        resolve(result);
      };
      const timeoutId = window.setTimeout(() => {
        console.warn('[StudioEditorView] Photo canvas render timed out on mobile; falling back to original file.');
        done(previewUrl.startsWith('http') ? previewUrl : '');
      }, 8000);

      const img = new Image();
      if (previewUrl.startsWith('http://') || previewUrl.startsWith('https://')) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        try {
          const maxDim = 1440;
          let w = img.naturalWidth || 1080;
          let h = img.naturalHeight || 1350;
          if (w > maxDim || h > maxDim) {
            if (w > h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            done(previewUrl.startsWith('http') ? previewUrl : '');
            return;
          }
          const presetCss = FILTER_PRESETS.find((f) => f.id === filterPreset)?.filter || 'none';
          const filterParts: string[] = [];
          if (presetCss !== 'none') filterParts.push(presetCss);
          if (brightness !== 100) filterParts.push(`brightness(${brightness}%)`);
          if (contrast !== 100) filterParts.push(`contrast(${contrast}%)`);
          ctx.filter = filterParts.length > 0 ? filterParts.join(' ') : 'none';
          ctx.drawImage(img, 0, 0, w, h);
          ctx.filter = 'none';

          // Draw text overlays
          overlays.forEach((ov) => {
            const px = (ov.x / 100) * w;
            const py = (ov.y / 100) * h;
            const fontSize = Math.round(w * 0.048);
            ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = 'rgba(0,0,0,0.65)';
            const metrics = ctx.measureText(ov.text);
            const padX = fontSize * 0.6;
            const padY = fontSize * 0.45;
            const rx = px - metrics.width / 2 - padX;
            const ry = py - fontSize / 2 - padY;
            const rw = metrics.width + padX * 2;
            const rh = fontSize + padY * 2;
            if (typeof ctx.roundRect === 'function') {
              ctx.beginPath();
              ctx.roundRect(rx, ry, rw, rh, 14);
              ctx.fill();
            } else {
              ctx.fillRect(rx, ry, rw, rh);
            }
            ctx.fillStyle = ov.color || '#FFFFFF';
            ctx.fillText(ov.text, px, py);
          });

          // Draw emoji stickers
          stickers.forEach((st) => {
            const px = (st.x / 100) * w;
            const py = (st.y / 100) * h;
            const fontSize = Math.round(w * 0.085);
            ctx.font = `${fontSize}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(st.emoji, px, py);
          });

          done(canvas.toDataURL('image/jpeg', 0.88));
        } catch (canvasErr) {
          console.warn('[StudioEditorView] Canvas photo export failed, using original file:', canvasErr);
          done(previewUrl.startsWith('http') ? previewUrl : '');
        }
      };
      img.onerror = () => {
        console.warn('[StudioEditorView] Could not decode preview image onto canvas; using original file.');
        done(previewUrl.startsWith('http') ? previewUrl : '');
      };
      img.src = previewUrl;
    });
  };

  // Smart Caption (AI) generator
  const handleGenerateSmartCaption = async () => {
    if (isGeneratingSmartCaption) return;
    setIsGeneratingSmartCaption(true);
    setErrorMsg(null);
    try {
      const seed = (caption || textCardBody || '').trim();
      const resp = await apiFetch('/api/ai/smart-caption', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: seed || `Write a short, friendly social media caption for my new ${kind} on WaveLink.`,
          mediaType,
        }),
      });
      if (resp.ok) {
        const data = await safeReadApiJson<{ caption?: string; text?: string }>(resp);
        const generated = String(data?.caption || data?.text || '').trim();
        if (generated) {
          if (mediaType === 'text' && !caption) {
            setTextCardBody(generated);
          }
          setCaption(generated);
          return;
        }
      }
      // Fallback local smart caption if endpoint is offline
      const fallback =
        seed.length > 0
          ? `${seed} ✨ #WaveLink #Creators`
          : `New ${kind === 'spark' ? '24h Spark' : kind === 'reel' ? 'Reel' : 'post'} on WaveLink ✨ #WaveLink #Vibes`;
      setCaption(fallback);
    } catch {
      const fallback = `Sharing a new moment on WaveLink ✨ #WaveLink #Creators`;
      setCaption(fallback);
    } finally {
      setIsGeneratingSmartCaption(false);
    }
  };

  // @Mention autocomplete lookup (only when user types @ + 2 chars, max 5 results)
  const handleCaptionChange = async (val: string) => {
    setCaption(val);
    const match = val.match(/@([a-zA-Z0-9_]{2,20})$/);
    if (!match) {
      setMentionSuggestions([]);
      return;
    }
    const prefix = match[1].toLowerCase();
    const capPrefix = prefix.charAt(0).toUpperCase() + prefix.slice(1);
    try {
      const snaps = await Promise.all([
        getDocs(
          query(
            collection(db, 'users'),
            where('usernameLower', '>=', prefix),
            where('usernameLower', '<=', `${prefix}\uf8ff`),
            limit(5)
          )
        ).catch(() => null),
        getDocs(
          query(
            collection(db, 'users'),
            where('username', '>=', `@${prefix}`),
            where('username', '<=', `@${prefix}\uf8ff`),
            limit(5)
          )
        ).catch(() => null),
        getDocs(
          query(
            collection(db, 'users'),
            where('username', '>=', prefix),
            where('username', '<=', `${prefix}\uf8ff`),
            limit(5)
          )
        ).catch(() => null),
        ...(capPrefix !== prefix
          ? [
              getDocs(
                query(
                  collection(db, 'users'),
                  where('username', '>=', `@${capPrefix}`),
                  where('username', '<=', `@${capPrefix}\uf8ff`),
                  limit(5)
                )
              ).catch(() => null)
            ]
          : [])
      ]);
      const seen = new Set<string>();
      const results: Array<{ username: string; name: string }> = [];
      snaps.forEach((snap) => {
        if (!snap) return;
        snap.docs.forEach((d) => {
          if (seen.has(d.id)) return;
          seen.add(d.id);
          const data = d.data();
          results.push({
            username: String(data.username || data.usernameLower || '').replace(/^@/, ''),
            name: String(data.displayName || data.name || 'Creator'),
          });
        });
      });
      setMentionSuggestions(results.slice(0, 5));
    } catch {
      setMentionSuggestions([]);
    }
  };

  const insertHashtag = (tag: string) => {
    setCaption((prev) => `${prev.trim()} ${tag}`.trim());
  };

  const insertMention = (username: string) => {
    setCaption((prev) => prev.replace(/@([a-zA-Z0-9_]{1,20})$/, `@${username} `));
    setMentionSuggestions([]);
  };

  // Cancel active upload immediately
  const handleCancelUpload = () => {
    if (uploadAbortRef.current) {
      uploadAbortRef.current();
      uploadAbortRef.current = null;
    }
    if (videoUploadHandleRef.current) {
      videoUploadHandleRef.current.cancel();
      videoUploadHandleRef.current = null;
    }
    setIsUploading(false);
    setUploadProgress(0);
    setUploadStatusText('');
  };

  // Main Publish handler (Step 3 -> Post):
  // Validates text/media inside a unified try/catch, enqueues the job in IndexedDB queue,
  // and returns to Feed only once validation & queue initialization succeed.
  const handlePublish = async () => {
    if (isPublishingRef.current || isUploading) {
      console.warn('[StudioEditorView] Ignored duplicate publish tap while already posting.');
      return;
    }

    isPublishingRef.current = true;
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsUploading(true);
    setUploadStatusText('Validating post...');

    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        const authErr = 'Your session expired. Sign in again and tap Try again.';
        console.error('[StudioEditorView] Publish blocked: auth.currentUser is null.');
        setErrorMsg(authErr);
        emitAppToast(authErr, 'error');
        return;
      }

      // Sync active Spark slide edits before publishing
      const finalTextBody = (mediaType === 'text' ? textCardBody || caption : caption).trim();
      const cleanedText = cleanCaption(finalTextBody);

      if (mediaType === 'text' && !cleanedText) {
        const emptyTextErr = 'Please write some text before posting.';
        console.warn('[StudioEditorView] Publish blocked: empty text card body.');
        setErrorMsg(emptyTextErr);
        return;
      }

      if ((mediaType === 'image' || mediaType === 'video') && !selectedFile && !previewUrl && !cachedUploadedMediaUrl) {
        const missingMediaErr = `Please choose a ${mediaType === 'video' ? 'video' : 'photo'} file first.`;
        console.warn('[StudioEditorView] Publish blocked: missing media file/preview.');
        setErrorMsg(missingMediaErr);
        return;
      }

      // Layer 1 + Layer 2 Moderation check on caption/text before queueing (strictly inside try/catch!)
      if (cleanedText) {
        const modCheck = await validateAndModerateText(cleanedText, 'post');
        if (!modCheck.allowed) {
          const modErr = modCheck.friendlyMessage || 'This text cannot be posted on WaveLink.';
          console.warn('[StudioEditorView] Publish blocked by moderation:', modErr);
          setErrorMsg(modErr);
          return;
        }
      }

      const cachedProfile = getCachedUserProfile(currentUser.uid);
      const authorName =
        cachedProfile?.displayName || currentUser.displayName || 'WaveLink Creator';
      const authorUsername =
        cachedProfile?.username ||
        `@${(currentUser.email || 'creator').split('@')[0].replace(/[^a-zA-Z0-9_]/g, '')}`;
      const authorPhoto = ensureHttpsMediaUrl(
        sanitizeAvatarUrlForFirestore(
          cachedProfile?.photoURL || currentUser.photoURL || '',
          currentUser.uid
        )
      );

      const extractedHashtags = Array.from(
        new Set((cleanedText.match(/#[a-zA-Z0-9_]+/g) || []).map((t) => t.replace(/^#/, '')))
      );
      const extractedMentions = Array.from(
        new Set((cleanedText.match(/@[a-zA-Z0-9_]+/g) || []).map((m) => m.replace(/^@/, '')))
      );

      setUploadStatusText('Preparing upload...');
      let editedPhotoDataUrl: string | undefined;
      if (mediaType === 'image') {
        const rendered = await renderEditedPhotoDataUrl();
        editedPhotoDataUrl = rendered || undefined;
      }

      if (kind === 'spark') {
        const slidesToPublish =
          sparkSlides.length > 0
            ? sparkSlides.map((s, idx) =>
                idx === activeSparkSlideIdx
                  ? {
                      id: s.id,
                      type: mediaType,
                      file: selectedFile,
                      previewDataUrl: mediaType === 'image' ? editedPhotoDataUrl || s.previewUrl : s.previewUrl,
                      text: mediaType === 'text' ? cleanedText : caption.trim() || s.text,
                      textBgColor,
                      durationSeconds: videoDuration,
                      uploadedMediaUrl: cachedUploadedMediaUrl || s.uploadedMediaUrl,
                      uploadedThumbUrl: cachedUploadedThumbUrl || s.uploadedThumbUrl,
                    }
                  : {
                      id: s.id,
                      type: s.type,
                      file: s.file,
                      previewDataUrl: s.previewUrl,
                      text: s.text,
                      textBgColor: s.textBgColor,
                      durationSeconds: s.durationSeconds,
                      uploadedMediaUrl: s.uploadedMediaUrl,
                      uploadedThumbUrl: s.uploadedThumbUrl,
                    }
              )
            : undefined;

        enqueueVideoUploadJob({
          authorId: currentUser.uid,
          authorEmail: currentUser.email || '',
          authorName,
          authorUsername,
          authorPhotoURL: authorPhoto,
          file: selectedFile,
          mediaType,
          kind: 'spark',
          isProUser: true,
          caption: cleanedText,
          content: cleanedText,
          textBgColor,
          editedPhotoDataUrl,
          customThumbnailDataUrl: customCoverDataUrl || editedPhotoDataUrl || undefined,
          trimStart,
          trimEnd,
          aspectRatio,
          videoDisplayMode: mediaType === 'video' ? videoDisplayMode : undefined,
          audience,
          allowComments: commentsOn,
          hashtags: extractedHashtags,
          mentions: extractedMentions,
          songTitle: selectedSong?.trackName,
          songArtist: selectedSong?.artistName,
          songAlbumArt: selectedSong?.artworkUrl100,
          songPreviewUrl: selectedSong?.previewUrl,
          preUploadedMediaUrl: cachedUploadedMediaUrl || undefined,
          preUploadedThumbUrl: cachedUploadedThumbUrl || undefined,
          sparkSlides: slidesToPublish && slidesToPublish.length > 1 ? slidesToPublish : undefined,
          onError: (errMsg, jobId) => {
            console.error('[StudioEditorView] Background Spark upload failed:', { jobId, errMsg });
            emitAppToast(errMsg || 'Spark upload failed. Tap Retry in Feed.', 'error');
          },
        });
      } else {
        enqueueVideoUploadJob({
          authorId: currentUser.uid,
          authorEmail: currentUser.email || '',
          authorName,
          authorUsername,
          authorPhotoURL: authorPhoto,
          file: selectedFile,
          mediaType,
          kind: mediaType === 'video' ? 'reel' : 'post',
          isProUser: true,
          caption: cleanedText,
          content: cleanedText,
          textBgColor: mediaType === 'text' ? textBgColor : undefined,
          editedPhotoDataUrl,
          customThumbnailDataUrl: customCoverDataUrl || editedPhotoDataUrl || undefined,
          trimStart,
          trimEnd,
          aspectRatio,
          videoDisplayMode: mediaType === 'video' ? videoDisplayMode : undefined,
          audience,
          allowComments: commentsOn,
          hashtags: extractedHashtags,
          mentions: extractedMentions,
          songTitle: selectedSong?.trackName,
          songArtist: selectedSong?.artistName,
          songAlbumArt: selectedSong?.artworkUrl100,
          songPreviewUrl: selectedSong?.previewUrl,
          preUploadedMediaUrl: cachedUploadedMediaUrl || undefined,
          preUploadedThumbUrl: cachedUploadedThumbUrl || undefined,
          onError: (errMsg, jobId) => {
            console.error('[StudioEditorView] Background post upload failed:', { jobId, errMsg });
            emitAppToast(errMsg || 'Post upload failed. Tap Retry in Feed.', 'error');
          },
        });
      }

      // Clear draft & cached state and immediately close Studio to return to Feed
      try {
        localStorage.removeItem(STUDIO_DRAFT_KEY);
      } catch {}
      setCachedUploadedMediaUrl('');
      setCachedUploadedThumbUrl('');
      if (onNavigateToFeed) {
        onNavigateToFeed();
      }
    } catch (err: any) {
      console.error('[StudioEditorView] handlePublish error:', {
        error: err,
        kind,
        mediaType,
        hasFile: Boolean(selectedFile),
        fileSize: selectedFile?.size,
      });
      const plainError = formatVideoUploadError(err, {
        fileSize: selectedFile?.size,
        maxAllowedSeconds,
      });
      setErrorMsg(plainError);
      emitAppToast(plainError, 'error');
      window.setTimeout(() => {
        errorBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    } finally {
      isPublishingRef.current = false;
      setIsUploading(false);
      setUploadStatusText('');
    }
  };

  // Computed CSS filter for live preview
  const activeFilterCss = (() => {
    const preset = FILTER_PRESETS.find((f) => f.id === filterPreset)?.filter || 'none';
    const parts: string[] = [];
    if (preset !== 'none') parts.push(preset);
    if (brightness !== 100) parts.push(`brightness(${brightness}%)`);
    if (contrast !== 100) parts.push(`contrast(${contrast}%)`);
    return parts.length > 0 ? parts.join(' ') : 'none';
  })();

  // Preview element shared between Step 2 & Desktop left column
  const renderPreviewStage = () => (
    <div className="wl-studio-preview-stage bg-slate-950 border border-[var(--border-hairline)] flex items-center justify-center shadow-lg">
      {mediaType === 'text' ? (
        <div
          className="w-full h-full flex flex-col items-center justify-center p-6 text-center select-none"
          style={{ background: textBgColor }}
        >
          <textarea
            value={textCardBody}
            onChange={(e) => {
              setTextCardBody(e.target.value);
              if (kind === 'spark' && sparkSlides[activeSparkSlideIdx]) {
                const copy = [...sparkSlides];
                copy[activeSparkSlideIdx] = { ...copy[activeSparkSlideIdx], text: e.target.value };
                setSparkSlides(copy);
              }
            }}
            placeholder="Type your message..."
            maxLength={400}
            className="w-full bg-transparent text-white placeholder-white/70 text-xl sm:text-2xl font-extrabold text-center resize-none focus:outline-none leading-snug"
            rows={4}
          />
        </div>
      ) : mediaType === 'video' && previewUrl ? (
        <div className="relative w-full h-full flex items-center justify-center bg-black">
          <video
            ref={videoPreviewRef}
            src={previewUrl}
            poster={customCoverDataUrl || undefined}
            playsInline
            preload="metadata"
            loop
            autoPlay
            onLoadedMetadata={handleVideoLoadedMetadata}
            onTimeUpdate={handleVideoTimeUpdate}
            onClick={() => {
              const vid = videoPreviewRef.current;
              if (!vid) return;
              if (vid.paused) {
                vid.play().catch(() => {});
                setIsVideoPlaying(true);
              } else {
                vid.pause();
                setIsVideoPlaying(false);
              }
            }}
            style={{ filter: activeFilterCss }}
            className={`w-full h-full ${
              videoDisplayMode === 'fill' ? 'object-cover' : 'object-contain'
            } cursor-pointer`}
          />
          <button
            type="button"
            onClick={() => {
              const vid = videoPreviewRef.current;
              if (!vid) return;
              if (vid.paused) {
                vid.play().catch(() => {});
                setIsVideoPlaying(true);
              } else {
                vid.pause();
                setIsVideoPlaying(false);
              }
            }}
            className="absolute bottom-3 left-3 px-2.5 py-1 rounded-full bg-black/75 border border-white/15 text-white text-xs font-bold flex items-center gap-1.5"
          >
            {isVideoPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{Math.max(1, Math.round(trimEnd - trimStart))}s</span>
          </button>

          {/* Fit / Fill Preview Toggle */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-3 right-3 z-20 inline-flex items-center rounded-full bg-black/80 border border-white/20 p-0.5"
          >
            <button
              type="button"
              onClick={() => {
                hasManualVideoDisplayModeRef.current = true;
                setVideoDisplayMode('fit');
              }}
              className={`px-3 py-1 rounded-full text-xs font-extrabold cursor-pointer ${
                videoDisplayMode === 'fit'
                  ? 'bg-white text-black'
                  : 'text-white/80 hover:text-white'
              }`}
            >
              Fit
            </button>
            <button
              type="button"
              onClick={() => {
                hasManualVideoDisplayModeRef.current = true;
                setVideoDisplayMode('fill');
              }}
              className={`px-3 py-1 rounded-full text-xs font-extrabold cursor-pointer ${
                videoDisplayMode === 'fill'
                  ? 'bg-white text-black'
                  : 'text-white/80 hover:text-white'
              }`}
            >
              Fill
            </button>
          </div>
        </div>
      ) : previewUrl ? (
        <img
          src={previewUrl}
          alt="Preview"
          style={{ filter: activeFilterCss }}
          className="w-full h-full object-contain"
        />
      ) : (
        <div className="text-center text-slate-400 p-6">
          <ImageIcon className="w-10 h-10 mx-auto mb-2 opacity-60" />
          <p className="text-xs font-bold">No media chosen</p>
        </div>
      )}

      {/* Live Text Overlays */}
      {overlays.map((ov) => (
        <div
          key={ov.id}
          style={{ left: `${ov.x}%`, top: `${ov.y}%`, color: ov.color }}
          className="absolute -translate-x-1/2 -translate-y-1/2 px-3 py-1.5 rounded-xl bg-black/75 text-sm font-extrabold shadow-md flex items-center gap-1.5"
        >
          <span>{ov.text}</span>
          <button
            type="button"
            onClick={() => setOverlays((prev) => prev.filter((i) => i.id !== ov.id))}
            className="text-white/70 hover:text-rose-400"
            aria-label="Remove text"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}

      {/* Live Emoji Stickers */}
      {stickers.map((st) => (
        <div
          key={st.id}
          style={{ left: `${st.x}%`, top: `${st.y}%` }}
          className="absolute -translate-x-1/2 -translate-y-1/2 text-3xl select-none flex items-center"
        >
          <span>{st.emoji}</span>
          <button
            type="button"
            onClick={() => setStickers((prev) => prev.filter((i) => i.id !== st.id))}
            className="ml-0.5 p-0.5 rounded-full bg-black/70 text-white text-[10px]"
            aria-label="Remove sticker"
          >
            <X className="w-2.5 h-2.5" />
          </button>
        </div>
      ))}

      {/* Attached Music Badge */}
      {selectedSong && (
        <div className="absolute top-3 left-3 right-3 flex items-center justify-between px-3 py-1.5 rounded-full bg-black/75 text-white text-xs font-bold">
          <div className="flex items-center gap-1.5 truncate">
            <Music className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">
              {selectedSong.trackName} • {selectedSong.artistName}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSelectedSong(null)}
            className="ml-2 text-white/70 hover:text-white"
            aria-label="Remove music"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );

  // Small Bottom Sheet for Edit Tools
  const renderToolBottomSheet = () => {
    if (!activeSheet) return null;

    return (
      <div
        className="wl-studio-bottom-sheet-backdrop"
        onClick={() => setActiveSheet(null)}
      >
        <div
          className="wl-studio-bottom-sheet space-y-3"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between pb-2 border-b border-[var(--border-hairline)]">
            <span className="text-sm font-extrabold capitalize">{activeSheet}</span>
            <button
              type="button"
              onClick={() => setActiveSheet(null)}
              className="p-1.5 rounded-full wl-studio-subtle"
              aria-label="Close tool"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* CROP */}
          {activeSheet === 'crop' && (
            <div className="grid grid-cols-3 gap-2">
              {(['9:16', '4:5', '1:1'] as AspectRatioPreset[]).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => {
                    setAspectRatio(ratio);
                    setActiveSheet(null);
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                    aspectRatio === ratio
                      ? 'wl-studio-accent-btn border-transparent'
                      : 'wl-studio-subtle'
                  }`}
                >
                  {ratio}
                </button>
              ))}
            </div>
          )}

          {/* FILTERS */}
          {activeSheet === 'filters' && (
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {FILTER_PRESETS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterPreset(f.id)}
                  className={`py-2.5 px-3 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                    filterPreset === f.id
                      ? 'wl-studio-accent-btn border-transparent'
                      : 'wl-studio-subtle'
                  }`}
                >
                  {f.name}
                </button>
              ))}
            </div>
          )}

          {/* TEXT OVERLAY */}
          {activeSheet === 'text' && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newOverlayInput}
                onChange={(e) => setNewOverlayInput(e.target.value)}
                placeholder="Add text overlay..."
                maxLength={60}
                className="flex-1 px-3 py-2 rounded-xl wl-studio-subtle text-sm font-semibold focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newOverlayInput.trim()) return;
                  setOverlays((prev) => [
                    ...prev,
                    {
                      id: `ov_${Date.now()}`,
                      text: newOverlayInput.trim(),
                      x: 50,
                      y: 35 + prev.length * 12,
                      color: '#FFFFFF',
                    },
                  ]);
                  setNewOverlayInput('');
                  setActiveSheet(null);
                }}
                className="px-4 py-2 rounded-xl wl-studio-accent-btn text-xs font-extrabold cursor-pointer"
              >
                Add
              </button>
            </div>
          )}

          {/* STICKERS */}
          {activeSheet === 'stickers' && (
            <div className="grid grid-cols-6 gap-2">
              {QUICK_STICKERS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    setStickers((prev) => [
                      ...prev,
                      {
                        id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                        emoji,
                        x: 30 + Math.round(Math.random() * 40),
                        y: 30 + Math.round(Math.random() * 40),
                      },
                    ]);
                    setActiveSheet(null);
                  }}
                  className="py-2 rounded-xl wl-studio-subtle text-2xl hover:scale-110 transition cursor-pointer"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}

          {/* TRIM (Videos only) */}
          {activeSheet === 'trim' && mediaType === 'video' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs font-bold">
                <span>Start: {trimStart}s</span>
                <span>End: {trimEnd}s (Max {maxAllowedSeconds}s)</span>
              </div>
              <div className="space-y-2">
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, videoDuration - 1)}
                  value={trimStart}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setTrimStart(Math.min(val, trimEnd - 1));
                  }}
                  className="w-full"
                />
                <input
                  type="range"
                  min={1}
                  max={Math.min(maxAllowedSeconds, videoDuration)}
                  value={trimEnd}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setTrimEnd(Math.max(val, trimStart + 1));
                  }}
                  className="w-full"
                />
              </div>
            </div>
          )}

          {/* MORE SHEET: Cover frame, Volume, Speed, Brightness, Contrast */}
          {activeSheet === 'more' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {mediaType === 'video' && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveSheet('cover')}
                    className="p-3 rounded-xl wl-studio-subtle flex items-center gap-2 text-xs font-extrabold cursor-pointer"
                  >
                    <ImageIcon className="w-4 h-4 text-blue-500" />
                    <span>Cover frame</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSheet('volume')}
                    className="p-3 rounded-xl wl-studio-subtle flex items-center gap-2 text-xs font-extrabold cursor-pointer"
                  >
                    <Volume2 className="w-4 h-4 text-emerald-500" />
                    <span>Volume</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSheet('speed')}
                    className="p-3 rounded-xl wl-studio-subtle flex items-center gap-2 text-xs font-extrabold cursor-pointer"
                  >
                    <Gauge className="w-4 h-4 text-amber-500" />
                    <span>Speed</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setActiveSheet('brightness')}
                className="p-3 rounded-xl wl-studio-subtle flex items-center gap-2 text-xs font-extrabold cursor-pointer"
              >
                <Sun className="w-4 h-4 text-amber-500" />
                <span>Brightness</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveSheet('contrast')}
                className="p-3 rounded-xl wl-studio-subtle flex items-center gap-2 text-xs font-extrabold cursor-pointer"
              >
                <Contrast className="w-4 h-4 text-purple-500" />
                <span>Contrast</span>
              </button>
            </div>
          )}

          {/* COVER FRAME */}
          {activeSheet === 'cover' && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-semibold">Use current video frame as cover</span>
              <button
                type="button"
                onClick={captureCoverFrame}
                className="px-4 py-2 rounded-xl wl-studio-accent-btn text-xs font-extrabold cursor-pointer"
              >
                Capture cover
              </button>
            </div>
          )}

          {/* VOLUME */}
          {activeSheet === 'volume' && (
            <div className="space-y-2">
              <div className="flex justify-between text-xs font-bold">
                <span>Video Volume</span>
                <span>{volume}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                className="w-full"
              />
            </div>
          )}

          {/* SPEED */}
          {activeSheet === 'speed' && (
            <div className="grid grid-cols-4 gap-2">
              {[0.5, 1, 1.5, 2].map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => {
                    setPlaybackSpeed(spd);
                    setActiveSheet(null);
                  }}
                  className={`py-2 rounded-xl text-xs font-extrabold border cursor-pointer ${
                    playbackSpeed === spd ? 'wl-studio-accent-btn border-transparent' : 'wl-studio-subtle'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          )}

          {/* BRIGHTNESS */}
          {activeSheet === 'brightness' && (
            <div className="space-y-2">
              <div className="flex justify-between text-xs font-bold">
                <span>Brightness</span>
                <span>{brightness}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={150}
                value={brightness}
                onChange={(e) => setBrightness(Number(e.target.value))}
                className="w-full"
              />
            </div>
          )}

          {/* CONTRAST */}
          {activeSheet === 'contrast' && (
            <div className="space-y-2">
              <div className="flex justify-between text-xs font-bold">
                <span>Contrast</span>
                <span>{contrast}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={150}
                value={contrast}
                onChange={(e) => setContrast(Number(e.target.value))}
                className="w-full"
              />
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div ref={shellRef} className="wl-studio-shell">
      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept={
          kind === 'reel'
            ? 'video/*,.mp4,.mov,.m4v,.webm,.3gp,.mkv'
            : 'image/*,video/*,.mp4,.mov,.m4v,.webm,.3gp,.mkv,.jpg,.jpeg,.png,.webp,.gif,.heic'
        }
        multiple={kind === 'spark'}
        onChange={handleFileInputChange}
        className="hidden"
      />
      <input
        ref={sparkAddInputRef}
        type="file"
        accept="image/*,video/*,.mp4,.mov,.m4v,.webm,.3gp,.mkv,.jpg,.jpeg,.png,.webp,.gif,.heic"
        onChange={(e) => {
          const inputEl = e.currentTarget;
          const f = inputEl.files?.[0];
          try {
            inputEl.value = '';
          } catch {}
          if (f) void handleFileChosen(f, true);
        }}
        className="hidden"
      />

      {/* TOP BAR: Switch (Post | Reel | Spark) + 3 Steps (Choose | Edit | Post) */}
      <header className="px-4 py-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] flex flex-col gap-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {onNavigateToFeed && (
              <button
                type="button"
                onClick={onNavigateToFeed}
                className="p-2 rounded-xl wl-studio-subtle cursor-pointer"
                aria-label="Back to feed"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h1 className="text-base font-extrabold tracking-tight">Studio</h1>
          </div>

          {/* Simple Switch: Post | Reel | Spark */}
          <div className="inline-flex p-1 rounded-2xl wl-studio-subtle">
            {(['post', 'reel', 'spark'] as StudioKind[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => handleSelectKind(k)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold capitalize transition cursor-pointer ${
                  kind === k ? 'wl-studio-accent-btn shadow-xs' : 'opacity-75 hover:opacity-100'
                }`}
              >
                {k}
              </button>
            ))}
          </div>
        </div>

        {/* 3 Steps Indicator: 1. Choose | 2. Edit | 3. Post */}
        <div className="grid grid-cols-3 gap-1.5">
          {[
            { num: 1 as StudioStep, label: 'Choose' },
            { num: 2 as StudioStep, label: 'Edit' },
            { num: 3 as StudioStep, label: 'Post' },
          ].map((s) => {
            const active = step === s.num;
            const done = step > s.num;
            return (
              <button
                key={s.num}
                type="button"
                onClick={() => {
                  if (s.num === 1 || previewUrl || mediaType === 'text') {
                    setErrorMsg(null);
                    setStep(s.num);
                  } else {
                    setErrorMsg('Choose a photo, video, or text first before moving to the next step.');
                  }
                }}
                className={`py-1.5 px-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 border transition cursor-pointer ${
                  active
                    ? 'wl-studio-accent-btn border-transparent'
                    : done
                    ? 'wl-studio-subtle text-emerald-500'
                    : 'wl-studio-subtle opacity-60'
                }`}
              >
                <span className="w-4 h-4 rounded-full bg-black/20 inline-flex items-center justify-center text-[10px]">
                  {done ? '✓' : s.num}
                </span>
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Plain-Language Error Banner with Try Again Button */}
      {errorMsg && (
        <div
          ref={errorBannerRef}
          role="alert"
          aria-live="assertive"
          className="mx-4 mt-3 p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-rose-600 dark:text-rose-200 flex items-center justify-between gap-3 shrink-0"
        >
          <div className="flex items-center gap-2.5 text-xs font-bold leading-snug">
            <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {step === 3 && (
              <button
                type="button"
                onClick={() => void handlePublish()}
                className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Try again</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="p-1 rounded-lg hover:bg-black/10"
              aria-label="Dismiss error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Success Banner */}
      {successMsg && (
        <div className="mx-4 mt-3 p-3 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-600 dark:text-emerald-300 flex items-center gap-2 text-xs font-extrabold shrink-0">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Live Upload Progress Bar with Cancel Button */}
      {isUploading && (
        <div className="mx-4 mt-3 p-3.5 rounded-2xl wl-studio-card space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2 text-xs font-extrabold">
            <div className="flex items-center gap-2 truncate">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)] shrink-0" />
              <span className="truncate">{uploadStatusText || 'Posting...'}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono">{uploadProgress}%</span>
              <button
                type="button"
                onClick={handleCancelUpload}
                className="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 text-xs font-extrabold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
          <div className="w-full h-2 rounded-full bg-black/10 overflow-hidden">
            <div
              className="h-full wl-studio-accent-btn transition-all duration-200 rounded-full"
              style={{ width: `${Math.max(5, uploadProgress)}%` }}
            />
          </div>
        </div>
      )}

      {/* =========================================================================
          STEP 1: CHOOSE (Two big buttons: "Photo or video" and "Text", plus Camera & Recent Gallery)
          ========================================================================= */}
      {step === 1 && (
        <div className="wl-studio-workspace wl-studio-workspace--single">
          {isCameraOpen ? (
            <div className="wl-studio-card p-3 space-y-3">
              <div className="relative w-full h-[46dvh] rounded-2xl overflow-hidden bg-black">
                <video
                  ref={cameraVideoRef}
                  playsInline
                  muted
                  autoPlay
                  className="w-full h-full object-cover"
                />
                {isRecordingVideo && (
                  <div className="absolute top-3 left-3 px-3 py-1 rounded-full bg-rose-600 text-white text-xs font-extrabold flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-white" />
                    <span>
                      {recordingSeconds}s / {maxAllowedSeconds}s
                    </span>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    openCamera(cameraFacing === 'user' ? 'environment' : 'user')
                  }
                  className="px-3.5 py-2 rounded-xl wl-studio-subtle text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <FlipHorizontal className="w-4 h-4" />
                  <span>Flip</span>
                </button>
                {kind !== 'reel' && !isRecordingVideo && (
                  <button
                    type="button"
                    onClick={snapPhotoFromCamera}
                    className="px-5 py-2.5 rounded-xl wl-studio-accent-btn text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Photo</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={toggleVideoRecording}
                  className={`px-5 py-2.5 rounded-xl text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer ${
                    isRecordingVideo ? 'bg-rose-600' : 'bg-rose-500'
                  }`}
                >
                  <Video className="w-4 h-4" />
                  <span>{isRecordingVideo ? 'Stop' : 'Video'}</span>
                </button>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="px-3.5 py-2 rounded-xl wl-studio-subtle text-xs font-extrabold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Two Big Primary Buttons: "Photo or video" and "Text" */}
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="p-6 rounded-3xl wl-studio-card hover:border-[var(--accent-primary)] flex flex-col items-center justify-center gap-3 text-center transition cursor-pointer shadow-xs"
                >
                  <div className="w-14 h-14 rounded-2xl wl-studio-accent-btn flex items-center justify-center shadow-md">
                    {kind === 'reel' ? (
                      <Film className="w-7 h-7 text-white" />
                    ) : (
                      <ImageIcon className="w-7 h-7 text-white" />
                    )}
                  </div>
                  <div>
                    <div className="text-sm font-extrabold">
                      {kind === 'reel' ? 'Video' : 'Photo or video'}
                    </div>
                    <div className="text-[11px] opacity-70 mt-0.5">
                      {kind === 'spark' ? 'Up to 30s • 100 MB' : 'Up to 90s • 100 MB'}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleStartTextMode(false)}
                  className="p-6 rounded-3xl wl-studio-card hover:border-[var(--accent-primary)] flex flex-col items-center justify-center gap-3 text-center transition cursor-pointer shadow-xs"
                >
                  <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-purple-600 to-pink-500 text-white flex items-center justify-center shadow-md">
                    <Type className="w-7 h-7" />
                  </div>
                  <div>
                    <div className="text-sm font-extrabold">Text</div>
                    <div className="text-[11px] opacity-70 mt-0.5">Colored card</div>
                  </div>
                </button>
              </div>

              {/* Camera Option */}
              <button
                type="button"
                onClick={() => openCamera('user')}
                className="w-full py-3.5 px-4 rounded-2xl wl-studio-card flex items-center justify-center gap-2.5 text-sm font-extrabold hover:border-[var(--accent-primary)] transition cursor-pointer"
              >
                <Camera className="w-5 h-5 text-[var(--accent-primary)]" />
                <span>Camera</span>
              </button>

              {/* Recent Gallery */}
              {recentPosts.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-extrabold opacity-75 px-1">Recent</div>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    {recentPosts.map((p) => {
                      const thumb = p.thumbUrl || p.thumbnailUrl || p.mediaUrl || p.imageUrl;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            if (p.type === 'text' || p.mediaType === 'text') {
                              setMediaType('text');
                              setTextCardBody(p.text || p.content || '');
                              if (p.textBgColor) setTextBgColor(p.textBgColor);
                              setStep(2);
                            } else if (thumb && thumb.startsWith('https://')) {
                              setMediaType(p.type === 'video' ? 'video' : 'image');
                              setPreviewUrl(p.mediaUrl || thumb);
                              setCachedUploadedMediaUrl(p.mediaUrl || thumb);
                              setCachedUploadedThumbUrl(thumb);
                              setStep(2);
                            }
                          }}
                          className="aspect-square rounded-2xl overflow-hidden wl-studio-subtle relative group cursor-pointer"
                        >
                          {thumb ? (
                            <img
                              src={thumb}
                              alt="Recent"
                              loading="lazy"
                              className="w-full h-full object-cover group-hover:scale-105 transition"
                            />
                          ) : (
                            <div
                              className="w-full h-full flex items-center justify-center p-2 text-[10px] font-bold text-white text-center line-clamp-3"
                              style={{
                                background:
                                  p.textBgColor ||
                                  'linear-gradient(135deg, #2563EB 0%, #0D9488 100%)',
                              }}
                            >
                              {cleanCaption(p.text || p.content)}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          STEP 2 (EDIT) & STEP 3 (POST)
          On Mobile: Single clean column with preview on top (<=45dvh) and bottom sheet tools.
          On Desktop (>=1024px): Two columns — Preview on left, Tools & Caption on right.
          ========================================================================= */}
      {step >= 2 && (
        <div className="wl-studio-workspace">
          {/* LEFT COLUMN (Desktop) / TOP STAGE (Mobile): Preview + Multi-slide Spark Deck */}
          <div className="space-y-2.5">
            {renderPreviewStage()}

            {/* Multi-slide Spark tray when kind === 'spark' */}
            {kind === 'spark' && (
              <div className="flex items-center gap-2 overflow-x-auto py-1">
                {sparkSlides.map((s, idx) => (
                  <div
                    key={s.id}
                    onClick={() => selectSparkSlide(idx)}
                    className={`relative w-12 h-16 rounded-xl overflow-hidden border-2 shrink-0 cursor-pointer flex items-center justify-center ${
                      idx === activeSparkSlideIdx
                        ? 'border-[var(--accent-primary)]'
                        : 'border-transparent opacity-70'
                    }`}
                  >
                    {s.type === 'text' ? (
                      <div
                        className="w-full h-full flex items-center justify-center text-[9px] font-extrabold text-white p-1 text-center"
                        style={{ background: s.textBgColor }}
                      >
                        Aa
                      </div>
                    ) : (
                      <img
                        src={s.previewUrl}
                        alt={`Slide ${idx + 1}`}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    )}
                    {sparkSlides.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeSparkSlide(idx);
                        }}
                        className="absolute top-0.5 right-0.5 p-0.5 rounded-full bg-black/75 text-white"
                        aria-label="Remove slide"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => sparkAddInputRef.current?.click()}
                  className="px-3 h-16 rounded-xl wl-studio-subtle text-xs font-extrabold flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Slide</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleStartTextMode(true)}
                  className="px-3 h-16 rounded-xl wl-studio-subtle text-xs font-extrabold flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Type className="w-3.5 h-3.5" />
                  <span>Text slide</span>
                </button>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN (Desktop) / BOTTOM SECTION (Mobile): Step 2 Tools OR Step 3 Caption & Settings */}
          <div className="space-y-4">
            {step === 2 && (
              <>
                {/* Clean Color Picker Row for Text Posts / Text Sparks */}
                {mediaType === 'text' && (
                  <div className="wl-studio-card p-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-extrabold">
                      <Palette className="w-4 h-4 text-[var(--accent-primary)]" />
                      <span>Color</span>
                    </div>
                    <div className="flex items-center gap-2.5 overflow-x-auto py-1">
                      {TEXT_BG_SWATCHES.map((sw) => (
                        <button
                          key={sw.id}
                          type="button"
                          onClick={() => {
                            setTextBgColor(sw.id);
                            if (kind === 'spark' && sparkSlides[activeSparkSlideIdx]) {
                              const copy = [...sparkSlides];
                              copy[activeSparkSlideIdx] = {
                                ...copy[activeSparkSlideIdx],
                                textBgColor: sw.id,
                              };
                              setSparkSlides(copy);
                            }
                          }}
                          style={{ background: sw.id }}
                          className={`w-9 h-9 rounded-full shrink-0 border-2 transition cursor-pointer ${
                            textBgColor === sw.id
                              ? 'border-white scale-110 shadow-md'
                              : 'border-transparent opacity-80'
                          }`}
                          title={sw.label}
                          aria-label={sw.label}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {/* Horizontal Row of Icon Tools: Crop, Filters, Text, Stickers, Music, Trim (videos only), More */}
                <div className="wl-studio-tools-strip">
                  <button
                    type="button"
                    onClick={() => setActiveSheet(activeSheet === 'crop' ? null : 'crop')}
                    className={`px-3.5 py-2.5 rounded-2xl text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer ${
                      activeSheet === 'crop' ? 'wl-studio-accent-btn' : 'wl-studio-card'
                    }`}
                  >
                    <Maximize2 className="w-4 h-4" />
                    <span>Crop</span>
                  </button>

                  {mediaType !== 'text' && (
                    <button
                      type="button"
                      onClick={() => setActiveSheet(activeSheet === 'filters' ? null : 'filters')}
                      className={`px-3.5 py-2.5 rounded-2xl text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer ${
                        activeSheet === 'filters' ? 'wl-studio-accent-btn' : 'wl-studio-card'
                      }`}
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>Filters</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setActiveSheet(activeSheet === 'text' ? null : 'text')}
                    className={`px-3.5 py-2.5 rounded-2xl text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer ${
                      activeSheet === 'text' ? 'wl-studio-accent-btn' : 'wl-studio-card'
                    }`}
                  >
                    <Type className="w-4 h-4" />
                    <span>Text</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveSheet(activeSheet === 'stickers' ? null : 'stickers')}
                    className={`px-3.5 py-2.5 rounded-2xl text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer ${
                      activeSheet === 'stickers' ? 'wl-studio-accent-btn' : 'wl-studio-card'
                    }`}
                  >
                    <Smile className="w-4 h-4" />
                    <span>Stickers</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsSongModalOpen(true)}
                    className={`px-3.5 py-2.5 rounded-2xl text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer ${
                      selectedSong ? 'wl-studio-accent-btn' : 'wl-studio-card'
                    }`}
                  >
                    <Music className="w-4 h-4" />
                    <span>Music</span>
                  </button>

                  {mediaType === 'video' && (
                    <button
                      type="button"
                      onClick={() => setActiveSheet(activeSheet === 'trim' ? null : 'trim')}
                      className={`px-3.5 py-2.5 rounded-2xl text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer ${
                        activeSheet === 'trim' ? 'wl-studio-accent-btn' : 'wl-studio-card'
                      }`}
                    >
                      <Scissors className="w-4 h-4" />
                      <span>Trim</span>
                    </button>
                  )}

                  {mediaType !== 'text' && (
                    <button
                      type="button"
                      onClick={() => setActiveSheet(activeSheet === 'more' ? null : 'more')}
                      className={`px-3.5 py-2.5 rounded-2xl text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer ${
                        activeSheet === 'more' ? 'wl-studio-accent-btn' : 'wl-studio-card'
                      }`}
                    >
                      <MoreHorizontal className="w-4 h-4" />
                      <span>More</span>
                    </button>
                  )}
                </div>

                {/* Active Tool Bottom Sheet */}
                {renderToolBottomSheet()}
              </>
            )}

            {/* =========================================================================
                STEP 3: POST (Caption with #hashtag & @mention suggestions, Smart Caption AI, Audience, Comments switch, Summary)
                ========================================================================= */}
            {step === 3 && (
              <div className="space-y-3.5">
                {/* Caption Box + Smart Caption (AI) Button */}
                <div className="wl-studio-card p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold">Caption</span>
                    {false && (
                      <button
                        type="button"
                        onClick={handleGenerateSmartCaption}
                        disabled={isGeneratingSmartCaption}
                        className="px-3 py-1.5 rounded-xl wl-studio-accent-btn text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        {isGeneratingSmartCaption ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Wand2 className="w-3.5 h-3.5" />
                        )}
                        <span>Smart Caption</span>
                      </button>
                    )}
                  </div>

                  <textarea
                    value={caption}
                    onChange={(e) => handleCaptionChange(e.target.value)}
                    placeholder="Write a caption... Use #hashtags or @mentions"
                    rows={3}
                    maxLength={2200}
                    className="w-full p-3 rounded-xl wl-studio-subtle text-sm font-medium resize-none focus:outline-none"
                  />

                  {/* @Mention Autocomplete Dropdown */}
                  {mentionSuggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {mentionSuggestions.map((u) => (
                        <button
                          key={u.username}
                          type="button"
                          onClick={() => insertMention(u.username)}
                          className="px-2.5 py-1 rounded-lg wl-studio-subtle text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                        >
                          <AtSign className="w-3 h-3 text-[var(--accent-primary)]" />
                          <span>{u.username}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Quick #Hashtag Suggestions */}
                  <div className="flex items-center gap-1.5 overflow-x-auto py-1">
                    <Hash className="w-3.5 h-3.5 opacity-60 shrink-0" />
                    {TRENDING_HASHTAGS.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => insertHashtag(tag)}
                        className="px-2.5 py-1 rounded-lg wl-studio-subtle text-[11px] font-bold shrink-0 cursor-pointer hover:border-[var(--accent-primary)]"
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Audience Selector: Everyone | Followers | Close friends */}
                <div className="wl-studio-card p-3.5 space-y-2">
                  <span className="text-xs font-extrabold">Audience</span>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'public' as AudienceOption, label: 'Everyone', icon: Globe },
                      { id: 'followers' as AudienceOption, label: 'Followers', icon: Users },
                      { id: 'close_friends' as AudienceOption, label: 'Close friends', icon: Lock },
                    ].map((opt) => {
                      const Icon = opt.icon;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setAudience(opt.id)}
                          className={`py-2.5 px-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 border transition cursor-pointer ${
                            audience === opt.id
                              ? 'wl-studio-accent-btn border-transparent'
                              : 'wl-studio-subtle'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Comments On/Off Switch */}
                <div className="wl-studio-card p-3.5 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-extrabold">
                    <MessageSquare className="w-4 h-4 text-[var(--accent-primary)]" />
                    <span>Comments</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={commentsOn}
                    onClick={() => setCommentsOn((prev) => !prev)}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer ${
                      commentsOn ? 'bg-[var(--accent-primary)]' : 'bg-slate-400/40'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                        commentsOn ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Short Summary */}
                <div className="wl-studio-subtle rounded-2xl p-3 flex items-center justify-between text-xs font-bold">
                  <span className="capitalize">
                    {kind} • {mediaType}
                    {kind === 'spark' && sparkSlides.length > 1
                      ? ` (${sparkSlides.length} slides)`
                      : ''}
                  </span>
                  <span>
                    {audience === 'public'
                      ? 'Everyone'
                      : audience === 'followers'
                      ? 'Followers'
                      : 'Close friends'}{' '}
                    • {commentsOn ? 'Comments on' : 'Comments off'}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* STICKY BOTTOM BAR: Back and Big Next or Post Button (always visible above keyboard & safe area) */}
      <footer className="wl-studio-sticky-footer">
        <button
          type="button"
          onClick={() => {
            if (step > 1) {
              setStep((prev) => (prev - 1) as StudioStep);
            } else if (onNavigateToFeed) {
              onNavigateToFeed();
            }
          }}
          disabled={isUploading}
          className="px-4 py-3 rounded-2xl wl-studio-subtle text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>

        {step < 3 ? (
          <button
            type="button"
            onClick={() => {
              if (step === 1 && !previewUrl && mediaType !== 'text') {
                fileInputRef.current?.click();
                return;
              }
              setStep((prev) => (prev + 1) as StudioStep);
            }}
            className="flex-1 max-w-xs py-3 px-6 rounded-2xl wl-studio-accent-btn text-sm font-extrabold flex items-center justify-center gap-2 shadow-md cursor-pointer"
          >
            <span>Next</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handlePublish()}
            disabled={isUploading}
            className="flex-1 max-w-xs py-3 px-6 rounded-2xl wl-studio-accent-btn text-sm font-extrabold flex items-center justify-center gap-2 shadow-md cursor-pointer disabled:opacity-60"
          >
            {isUploading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Posting...</span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                <span>Post</span>
              </>
            )}
          </button>
        )}
      </footer>

      {/* Song Selector Modal */}
      <SongSelectorModal
        isOpen={isSongModalOpen}
        onClose={() => setIsSongModalOpen(false)}
        selectedSongId={selectedSong?.trackId}
        onSelectSong={(song) => {
          setSelectedSong(song);
          setIsSongModalOpen(false);
        }}
      />
    </div>
  );
};
