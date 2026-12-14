import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  collection,
  query,
  where,
  orderBy,
  getDocs,
  doc,
  deleteDoc,
  limit
} from 'firebase/firestore';
import { OnlineSong, Post, Spark } from '../types';
import { normalizePostDocument, normalizeSparkDocument } from '../services/postService';
import {
  cloneVideoFileToMemory,
  validateSparkMediaBeforeUpload,
  deleteSparkAndStorageFile,
  formatSparkDuration,
  SPARK_MAX_FILE_MB,
  FREE_SPARK_MAX_SECONDS
} from '../utils/mediaStorage';
import {
  enqueueSparkUploadJob,
  retrySparkUploadJob,
  dismissSparkUploadJob,
  SparkUploadQueueSlide
} from '../services/sparkUploadQueue';
import { checkTextModerationLocal, getUserRestrictionStatus } from '../utils/contentModeration';
import { validateAndModerateText } from '../services/moderationService';
import { useBottomSheetLock } from '../utils/sheetLock';
import { useBackCloseLayer } from '../utils/scrollAndBack';
import { SongSelectorModal } from './SongSelectorModal';
import {
  Flame,
  Camera,
  Image as ImageIcon,
  Music,
  X,
  Clock,
  Check,
  Plus,
  Layers,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Type,
  CheckSquare,
  Square,
  Play,
  FileText,
  Loader2,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  Send
} from 'lucide-react';

export interface UserSparkGroup {
  authorId: string;
  authorEmail: string;
  authorName: string;
  authorUsername?: string;
  authorPhotoURL?: string;
  sparks: Spark[];
  latestCreatedAt: string;
  latestExpiresAt: string;
  totalLikes: number;
}

/**
 * Groups individual 24-hour Spark posts by authorId so a user with multiple
 * Spark posts appears as a single multi-segment story in the Spark Tray and
 * plays all of their posts sequentially in the Spark Viewer.
 */
export function groupSparksByAuthor(sparks: Spark[], currentUserId?: string): UserSparkGroup[] {
  const map = new Map<string, Spark[]>();

  sparks.forEach((spark) => {
    const key = spark.authorId || 'unknown';
    const existing = map.get(key) || [];
    existing.push(spark);
    map.set(key, existing);
  });

  const groups: UserSparkGroup[] = [];

  map.forEach((userSparks, authorId) => {
    // Deduplicate by id just in case optimistic creation overlaps with snapshot delivery
    const dedupMap = new Map<string, Spark>();
    userSparks.forEach((item) => {
      if (item && item.id) {
        dedupMap.set(item.id, item);
      }
    });

    // Sort slides chronologically (oldest first -> newest last), preserving slideIndex order within the same batchId
    const chronological = Array.from(dedupMap.values()).sort((a, b) => {
      if (a.batchId && b.batchId && a.batchId === b.batchId) {
        return (a.slideIndex ?? 0) - (b.slideIndex ?? 0);
      }
      const timeDiff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      if (timeDiff !== 0) return timeDiff;
      return (a.slideIndex ?? 0) - (b.slideIndex ?? 0);
    });
    const newest = chronological[chronological.length - 1];
    if (!newest) return;
    const totalLikes = chronological.reduce((sum, s) => sum + (s.likesCount || 0), 0);

    groups.push({
      authorId,
      authorEmail: newest.authorEmail || '',
      authorName: newest.authorName || 'Waver',
      authorUsername: newest.authorUsername,
      authorPhotoURL: newest.authorPhotoURL,
      sparks: chronological,
      latestCreatedAt: newest.createdAt,
      latestExpiresAt: newest.expiresAt,
      totalLikes
    });
  });

  // Sort groups: current user first, then most recently updated group
  groups.sort((a, b) => {
    if (currentUserId) {
      if (a.authorId === currentUserId && b.authorId !== currentUserId) return -1;
      if (b.authorId === currentUserId && a.authorId !== currentUserId) return 1;
    }
    return new Date(b.latestCreatedAt).getTime() - new Date(a.latestCreatedAt).getTime();
  });

  return groups;
}

export interface SparkTextTheme {
  id: string;
  name: string;
  bgStart: string;
  bgEnd: string;
  accent: string;
}

export const SPARK_TEXT_THEMES: SparkTextTheme[] = [
  {
    id: 'ocean_teal',
    name: 'Ocean Teal',
    bgStart: '#0D9488',
    bgEnd: '#2563EB',
    accent: '#99F6E4'
  },
  {
    id: 'sunset_coral',
    name: 'Warm Coral',
    bgStart: '#EA580C',
    bgEnd: '#E11D48',
    accent: '#FED7AA'
  },
  {
    id: 'royal_blue',
    name: 'Friendly Blue',
    bgStart: '#2563EB',
    bgEnd: '#4F46E5',
    accent: '#BFDBFE'
  },
  {
    id: 'golden_sun',
    name: 'Sunny Amber',
    bgStart: '#D97706',
    bgEnd: '#EA580C',
    accent: '#FDE68A'
  },
  {
    id: 'emerald_sage',
    name: 'Forest Sage',
    bgStart: '#059669',
    bgEnd: '#0D9488',
    accent: '#A7F3D0'
  },
  {
    id: 'warm_berry',
    name: 'Berry Rose',
    bgStart: '#BE185D',
    bgEnd: '#7C3AED',
    accent: '#FBCFE8'
  }
];

/**
 * Renders a text post or quote into a crisp 720x1280 story image DataURL
 * when needed as a raster fallback.
 */
export function createTextPostSparkImage(
  text: string,
  authorName: string,
  themeId: string = 'ocean_teal',
  vibeTag: string = '✨ Wave Spark'
): string {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 1280;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const theme = SPARK_TEXT_THEMES.find((t) => t.id === themeId) || SPARK_TEXT_THEMES[0];

  const grad = ctx.createLinearGradient(0, 0, 720, 1280);
  grad.addColorStop(0, theme.bgStart);
  grad.addColorStop(1, theme.bgEnd);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 720, 1280);

  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(620, 220, 210, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(110, 1060, 250, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 2;
  const cardX = 56;
  const cardY = 230;
  const cardW = 608;
  const cardH = 820;
  const radius = 40;
  ctx.beginPath();
  ctx.moveTo(cardX + radius, cardY);
  ctx.lineTo(cardX + cardW - radius, cardY);
  ctx.quadraticCurveTo(cardX + cardW, cardY, cardX + cardW, cardY + radius);
  ctx.lineTo(cardX + cardW, cardY + cardH - radius);
  ctx.quadraticCurveTo(cardX + cardW, cardY + cardH, cardX + cardW - radius, cardY + cardH);
  ctx.lineTo(cardX + radius, cardY + cardH);
  ctx.quadraticCurveTo(cardX, cardY + cardH, cardX, cardY + cardH - radius);
  ctx.lineTo(cardX, cardY + radius);
  ctx.quadraticCurveTo(cardX, cardY, cardX + radius, cardY);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = theme.accent;
  ctx.font = 'bold 24px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(vibeTag.toUpperCase(), 360, 315);

  const cleanText = (text || 'Sharing a moment on WaveLink ✨').trim();
  ctx.fillStyle = '#FFFFFF';
  const fontSize = cleanText.length > 220 ? 34 : cleanText.length > 110 ? 42 : 50;
  ctx.font = `bold ${fontSize}px Inter, system-ui, sans-serif`;
  ctx.textAlign = 'center';

  const words = cleanText.split(/\s+/);
  const lines: string[] = [];
  let currentLine = '';
  const maxWidth = 510;

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    const metrics = ctx.measureText(testLine);
    if (metrics.width > maxWidth && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = testLine;
    }
  }
  if (currentLine) lines.push(currentLine);

  const visibleLines = lines.slice(0, 11);
  const lineHeight = Math.round(fontSize * 1.38);
  const totalTextHeight = visibleLines.length * lineHeight;
  const startY = 640 - totalTextHeight / 2 + fontSize / 2;

  visibleLines.forEach((line, idx) => {
    const displayLine =
      idx === visibleLines.length - 1 && lines.length > visibleLines.length ? `${line}...` : line;
    ctx.fillText(displayLine, 360, startY + idx * lineHeight);
  });

  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.font = '600 26px Inter, system-ui, sans-serif';
  ctx.fillText(`— ${authorName || 'WaveLink Member'}`, 360, 985);

  return canvas.toDataURL('image/jpeg', 0.86);
}

export interface MultiSparkSlideItem {
  id: string;
  sourceType: 'upload' | 'text_card' | 'feed_post';
  sourcePostId?: string;
  mediaDataUrl: string;
  mediaType: 'image' | 'video' | 'text';
  file?: File | null;
  hasVideoChunks?: boolean;
  videoDurationSeconds?: number;
  videoWidth?: number;
  videoHeight?: number;
  caption: string;
  legendaryTag: string;
  textCardBody?: string;
  textCardTheme?: string;
}

const LEGENDARY_TAGS = [
  '✨ Wave Spark',
  '🏆 Big Win',
  '🔥 Great Moment',
  '⚡ Pure Energy',
  '🌅 View',
  '🎉 Milestone',
  '🌊 Wave Vibe',
  '🌿 Grateful'
];

const MAX_ACTIVE_SPARK_SLIDES = 25;

interface MultiSparkPosterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSparkCreated?: (createdSparks?: Spark[]) => void;
  initialPostsToShare?: Post[];
}

export const MultiSparkPosterModal: React.FC<MultiSparkPosterModalProps> = ({
  isOpen,
  onClose,
  onSparkCreated,
  initialPostsToShare
}) => {
  const { currentUser, userProfile, isAdmin, recordPointTransaction } = useAuth();

  const [activeTab, setActiveTab] = useState<'builder' | 'from_posts' | 'active_sparks'>('builder');
  const [slides, setSlides] = useState<MultiSparkSlideItem[]>([]);
  const [activeSlideIndex, setActiveSlideIndex] = useState<number>(0);

  // Primary focused quick text Spark state (ready to type & post immediately on open)
  const [quickText, setQuickText] = useState('');
  const [quickThemeId, setQuickThemeId] = useState(SPARK_TEXT_THEMES[0].id);
  const [quickVibeTag, setQuickVibeTag] = useState(LEGENDARY_TAGS[0]);

  // Feed posts picker state
  const [feedPosts, setFeedPosts] = useState<Post[]>([]);
  const [selectedPostIds, setSelectedPostIds] = useState<string[]>([]);
  const [postFilterMode, setPostFilterMode] = useState<'mine' | 'all'>('mine');

  // User's currently active Sparks in Firestore
  const [myActiveSparks, setMyActiveSparks] = useState<Spark[]>([]);

  // Shared soundtrack across the Spark batch
  const [attachedSong, setAttachedSong] = useState<OnlineSong | null>(null);
  const [isSongSelectorOpen, setIsSongSelectorOpen] = useState(false);

  // Publishing, Success & Retry feedback state
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishSuccess, setPublishSuccess] = useState(false);
  const [publishStatusText, setPublishStatusText] = useState('');
  const [publishProgress, setPublishProgress] = useState(0);
  const [failedJobId, setFailedJobId] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'error';
    text: string;
    canRetry?: boolean;
  } | null>(null);

  const quickTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const multiFileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSafeClose = useCallback(() => {
    if (isPublishing) return;
    if (failedJobId) {
      dismissSparkUploadJob(failedJobId);
      setFailedJobId(null);
    }
    onClose();
  }, [isPublishing, failedJobId, onClose]);

  useBottomSheetLock(isOpen, 'spark-composer');
  useBackCloseLayer('spark_composer', isOpen && !isPublishing, handleSafeClose);

  const getTextTheme = (themeId?: string) =>
    SPARK_TEXT_THEMES.find((t) => t.id === themeId) || SPARK_TEXT_THEMES[0];

  // Convert a feed Post into a MultiSparkSlideItem
  const convertPostToSlide = (post: Post): MultiSparkSlideItem => {
    const hasVideo = Boolean(post.videoUrl || post.hasVideoChunks || post.mediaType === 'video');
    const hasImage = Boolean(post.imageUrl && !hasVideo);

    if (hasVideo) {
      return {
        id: `slide_post_${post.id}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        sourceType: 'feed_post',
        sourcePostId: post.id,
        mediaDataUrl: post.videoUrl || post.thumbnailUrl || post.imageUrl || '',
        mediaType: 'video',
        hasVideoChunks: post.hasVideoChunks,
        caption: post.content ? post.content.slice(0, 480) : '',
        legendaryTag: '🌊 Wave Vibe'
      };
    }

    if (hasImage && post.imageUrl) {
      return {
        id: `slide_post_${post.id}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        sourceType: 'feed_post',
        sourcePostId: post.id,
        mediaDataUrl: post.imageUrl,
        mediaType: 'image',
        caption: post.content ? post.content.slice(0, 480) : '',
        legendaryTag: '🌊 Wave Vibe'
      };
    }

    const body = (post.content || 'Shared Wave on WaveLink').slice(0, 480);
    return {
      id: `slide_post_${post.id}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      sourceType: 'text_card',
      sourcePostId: post.id,
      mediaDataUrl: '',
      mediaType: 'text',
      caption: body,
      textCardBody: body,
      textCardTheme: 'ocean_teal',
      legendaryTag: '🌊 Wave Vibe'
    };
  };

  // Focus text composer immediately when opening so nothing needs scrolling
  const focusComposerInput = useCallback(() => {
    if (!isOpen || activeTab !== 'builder') return;
    const focusNow = () => {
      const el = quickTextareaRef.current;
      if (el && document.activeElement !== el) {
        try {
          el.focus({ preventScroll: true });
        } catch {
          el.focus();
        }
      }
    };
    requestAnimationFrame(focusNow);
    const t = setTimeout(focusNow, 60);
    return () => clearTimeout(t);
  }, [isOpen, activeTab]);

  // Seed initial state cleanly whenever composer opens/closes
  useEffect(() => {
    if (!isOpen) {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setPublishSuccess(false);
      setIsPublishing(false);
      setPublishProgress(0);
      setPublishStatusText('');
      setFeedbackBanner(null);
      setFailedJobId(null);
      return;
    }

    setFeedbackBanner(null);
    setPublishSuccess(false);
    setPublishProgress(0);
    setPublishStatusText('');
    setActiveTab('builder');

    if (initialPostsToShare && initialPostsToShare.length > 0) {
      const converted = initialPostsToShare.map((p) => convertPostToSlide(p));
      setSlides(converted);
      setActiveSlideIndex(0);
    }
  }, [isOpen, initialPostsToShare]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'builder') return;
    return focusComposerInput();
  }, [isOpen, activeTab, focusComposerInput]);

  // Load feed posts on demand (one-time getDocs, no listener) when switching to From Feed
  useEffect(() => {
    if (!isOpen || !currentUser || activeTab !== 'from_posts') return;
    let cancelled = false;
    const q = query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(12));
    getDocs(q)
      .then((snap) => {
        if (cancelled) return;
        const list: Post[] = [];
        snap.forEach((d) => {
          list.push(normalizePostDocument(d.id, d.data() as Record<string, unknown>));
        });
        setFeedPosts(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, currentUser, activeTab]);

  // Load current user's active Sparks once on open (one-time getDocs, no listener)
  useEffect(() => {
    if (!isOpen || !currentUser) return;
    let cancelled = false;
    const q = query(
      collection(db, 'sparks'),
      where('authorId', '==', currentUser.uid),
      limit(15)
    );
    getDocs(q)
      .then((snap) => {
        if (cancelled) return;
        const now = Date.now();
        const mine: Spark[] = [];
        snap.forEach((d) => {
          const data = normalizeSparkDocument(d.id, d.data() as Record<string, unknown>);
          if (data.authorId === currentUser.uid && new Date(data.expiresAt).getTime() > now) {
            mine.push(data);
          }
        });
        mine.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        setMyActiveSparks(mine);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, currentUser]);

  if (!isOpen || typeof document === 'undefined') return null;

  const activeSlide: MultiSparkSlideItem | undefined = slides[activeSlideIndex];

  // Selecting photo/video files (carries over quickText onto the first photo/video if user typed first)
  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setFeedbackBanner(null);
    setFailedJobId(null);

    const files = Array.from(fileList);
    const errors: string[] = [];

    const processed = await Promise.all(
      files.map(async (file, i): Promise<MultiSparkSlideItem | null> => {
        try {
          if (!file || file.size <= 0) {
            const msg = 'That file looks empty or is stored only in cloud backup (0 bytes). Download it locally first.';
            console.error('[MultiSparkPoster] Rejected 0-byte Spark slide file:', {
              name: file?.name,
              type: file?.type,
              size: file?.size
            });
            errors.push(msg);
            return null;
          }

          const validation = await validateSparkMediaBeforeUpload(file, false);
          if (!validation.valid) {
            const msg =
              validation.error ||
              `Spark videos can be up to ${FREE_SPARK_MAX_SECONDS} seconds and under ${SPARK_MAX_FILE_MB} MB.`;
            console.error('[MultiSparkPoster] Rejected Spark slide media:', {
              name: file.name,
              type: file.type,
              size: file.size,
              validation
            });
            errors.push(msg);
            return null;
          }

          const slideId = `slide_${Date.now()}_${i}_${Math.random().toString(36).substring(2, 6)}`;
          const initialCaption = i === 0 && slides.length === 0 ? quickText.trim() : '';

          if (validation.mediaType === 'image') {
            const safeImage = await cloneVideoFileToMemory(file);
            const previewUrl = URL.createObjectURL(safeImage);
            return {
              id: slideId,
              sourceType: 'upload',
              mediaDataUrl: previewUrl,
              mediaType: 'image',
              file: safeImage,
              caption: initialCaption,
              legendaryTag: quickVibeTag || LEGENDARY_TAGS[0]
            };
          } else {
            const safeVideo = await cloneVideoFileToMemory(file);
            const previewUrl = URL.createObjectURL(safeVideo);
            return {
              id: slideId,
              sourceType: 'upload',
              mediaDataUrl: previewUrl,
              mediaType: 'video',
              file: safeVideo,
              videoDurationSeconds: validation.durationSeconds,
              videoWidth: validation.width,
              videoHeight: validation.height,
              caption: initialCaption,
              legendaryTag: quickVibeTag || LEGENDARY_TAGS[0]
            };
          }
        } catch (err: any) {
          console.error('[MultiSparkPoster] Failed loading Spark slide file:', {
            err,
            fileName: file?.name,
            fileType: file?.type,
            fileSize: file?.size
          });
          errors.push(err?.message || 'Could not load that file. Please try another photo or video.');
          return null;
        }
      })
    );

    if (errors.length > 0) {
      setFeedbackBanner({
        type: 'error',
        text: errors[0],
        canRetry: false
      });
    }

    const newSlides = processed.filter((s): s is MultiSparkSlideItem => s !== null);
    if (newSlides.length > 0) {
      if (slides.length === 0 && quickText.trim()) {
        setQuickText('');
      }
      setSlides((prev) => {
        const updated = [...prev, ...newSlides];
        setActiveSlideIndex(updated.length - newSlides.length);
        return updated;
      });
    }
  };

  // Add current text as a slide to build a multi-slide Spark queue
  const handleAddTextSlideToQueue = () => {
    const trimmed = quickText.trim();
    if (!trimmed) return;
    const localCheck = checkTextModerationLocal(trimmed);
    if (localCheck.blocked) {
      setFeedbackBanner({
        type: 'error',
        text: localCheck.friendlyMessage,
        canRetry: false
      });
      return;
    }

    const newSlide: MultiSparkSlideItem = {
      id: `slide_text_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      sourceType: 'text_card',
      mediaDataUrl: '',
      mediaType: 'text',
      caption: trimmed,
      legendaryTag: quickVibeTag || LEGENDARY_TAGS[0],
      textCardBody: trimmed,
      textCardTheme: quickThemeId
    };

    setSlides((prev) => {
      const updated = [...prev, newSlide];
      setActiveSlideIndex(updated.length - 1);
      return updated;
    });
    setQuickText('');
    setFeedbackBanner(null);
    setFailedJobId(null);
  };

  const handleToggleSelectPost = (postId: string) => {
    setSelectedPostIds((prev) =>
      prev.includes(postId) ? prev.filter((id) => id !== postId) : [...prev, postId]
    );
  };

  const handleQueueSelectedFeedPosts = () => {
    const selectedPosts = feedPosts.filter((p) => selectedPostIds.includes(p.id));
    if (selectedPosts.length === 0) return;

    const converted = selectedPosts.map((p) => convertPostToSlide(p));
    setSlides((prev) => {
      const updated = [...prev, ...converted];
      setActiveSlideIndex(prev.length);
      return updated;
    });
    setSelectedPostIds([]);
    setFailedJobId(null);
    setActiveTab('builder');
    setFeedbackBanner({
      type: 'success',
      text: `Added ${converted.length} post${converted.length > 1 ? 's' : ''} to your Spark.`
    });
  };

  const updateActiveSlide = (patch: Partial<MultiSparkSlideItem>) => {
    setFailedJobId(null);
    setSlides((prev) =>
      prev.map((item, idx) => (idx === activeSlideIndex ? { ...item, ...patch } : item))
    );
  };

  const handleRemoveSlide = (indexToRemove: number) => {
    setFailedJobId(null);
    setSlides((prev) => {
      const removed = prev[indexToRemove];
      if (removed?.mediaDataUrl?.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(removed.mediaDataUrl);
        } catch {
          // ignore
        }
      }
      const next = prev.filter((_, idx) => idx !== indexToRemove);
      if (activeSlideIndex >= next.length) {
        setActiveSlideIndex(Math.max(0, next.length - 1));
      }
      return next;
    });
  };

  const handleMoveSlide = (fromIndex: number, direction: -1 | 1) => {
    const toIndex = fromIndex + direction;
    if (toIndex < 0 || toIndex >= slides.length) return;
    setFailedJobId(null);
    setSlides((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIndex, 1);
      copy.splice(toIndex, 0, moved);
      return copy;
    });
    setActiveSlideIndex(toIndex);
  };

  const handleDeleteExistingSpark = async (sparkId: string) => {
    const targetSpark = myActiveSparks.find((s) => s.id === sparkId);
    const isSparkAuthor = Boolean(
      currentUser?.uid &&
        targetSpark &&
        (targetSpark.authorId === currentUser.uid ||
          (targetSpark as Spark & { uid?: string }).uid === currentUser.uid)
    );
    if (!currentUser || (!isSparkAuthor && !isAdmin)) {
      return;
    }
    try {
      if (targetSpark) {
        await deleteSparkAndStorageFile(targetSpark, true);
      } else {
        await deleteDoc(doc(db, 'sparks', sparkId));
      }
      setMyActiveSparks((prev) => prev.filter((s) => s.id !== sparkId));
    } catch (err: any) {
      handleFirestoreError(err, OperationType.DELETE, `sparks/${sparkId}`);
      setFeedbackBanner({
        type: 'error',
        text: err?.message || 'Could not delete that Spark right now. Please try again.',
        canRetry: false
      });
    }
  };

  const hasPublishableContent = slides.length > 0 || quickText.trim().length > 0;

  const finalizeSuccess = (createdSparks?: Spark[]) => {
    setIsPublishing(false);
    setPublishSuccess(true);
    setPublishProgress(100);
    setPublishStatusText('Spark posted!');
    setFailedJobId(null);
    setFeedbackBanner({
      type: 'success',
      text:
        createdSparks && createdSparks.length > 1
          ? `${createdSparks.length} Sparks posted! They are now at the top of Stories.`
          : 'Spark posted! Your 24h Spark is live at the top.'
    });

    if (createdSparks && createdSparks.length > 0) {
      setMyActiveSparks((prev) => {
        const existingIds = new Set(prev.map((s) => s.id));
        const fresh = createdSparks.filter((s) => s && s.id && !existingIds.has(s.id));
        return [...fresh, ...prev];
      });
    }

    if (currentUser) {
      const today = new Date().toISOString().slice(0, 10);
      const rewardKey = `wavelink_spark_reward_${currentUser.uid}_${today}`;
      if (!localStorage.getItem(rewardKey)) {
        localStorage.setItem(rewardKey, '1');
        recordPointTransaction({
          type: 'earned',
          category: 'daily_reward',
          title: 'Daily Spark Creator Bonus ✨',
          description: 'Earned +20 WavePoints for sharing a 24-hour Spark today',
          amount: 20
        }).catch(() => {});
      }
    }

    if (onSparkCreated) {
      try {
        onSparkCreated(createdSparks);
      } catch {
        // ignore callback errors
      }
    }

    closeTimerRef.current = setTimeout(() => {
      setQuickText('');
      setSlides([]);
      setActiveSlideIndex(0);
      setAttachedSong(null);
      setPublishSuccess(false);
      setPublishProgress(0);
      setPublishStatusText('');
      setFeedbackBanner(null);
      onClose();
    }, 650);
  };

  const handlePublishAllSparks = async (e?: React.FormEvent, isRetryAttempt = false) => {
    if (e) e.preventDefault();
    if (isPublishing || publishSuccess) return;

    if (!currentUser) {
      setFeedbackBanner({
        type: 'error',
        text: 'Please sign in to post a Spark.',
        canRetry: false
      });
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setFeedbackBanner({
        type: 'error',
        text: "You're offline. Reconnect to the internet and tap Retry.",
        canRetry: true
      });
      return;
    }

    // If retrying a failed queue upload/save job whose slides didn't change, resume directly
    if (isRetryAttempt && failedJobId) {
      setIsPublishing(true);
      setPublishProgress(35);
      setPublishStatusText('Retrying Spark...');
      setFeedbackBanner(null);

      retrySparkUploadJob(failedJobId, {
        onProgress: (pct, label) => {
          setPublishProgress(pct);
          setPublishStatusText(label);
        },
        onComplete: (createdSparks) => {
          finalizeSuccess(createdSparks);
        },
        onError: (errMsg, jobId) => {
          setFailedJobId(jobId);
          setIsPublishing(false);
          setPublishProgress(0);
          setPublishStatusText('');
          setFeedbackBanner({
            type: 'error',
            text: errMsg || 'Could not post your Spark. Tap Retry to try again.',
            canRetry: true
          });
        }
      });
      return;
    }

    // Build target slides (either the queued slides OR a single direct text Spark)
    const trimmedQuickText = quickText.trim();
    const targetSlides: MultiSparkSlideItem[] =
      slides.length > 0
        ? slides
        : trimmedQuickText
        ? [
            {
              id: `slide_text_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
              sourceType: 'text_card',
              mediaDataUrl: '',
              mediaType: 'text',
              caption: trimmedQuickText,
              legendaryTag: quickVibeTag || LEGENDARY_TAGS[0],
              textCardBody: trimmedQuickText,
              textCardTheme: quickThemeId
            }
          ]
        : [];

    if (targetSlides.length === 0) {
      setFeedbackBanner({
        type: 'error',
        text: 'Type something or pick a photo or video to post your Spark.',
        canRetry: false
      });
      quickTextareaRef.current?.focus();
      return;
    }

    if (myActiveSparks.length + targetSlides.length > MAX_ACTIVE_SPARK_SLIDES) {
      setFeedbackBanner({
        type: 'error',
        text: `You currently have ${myActiveSparks.length} active 24h Spark slide(s). You can keep up to ${MAX_ACTIVE_SPARK_SLIDES} active slides at once.`,
        canRetry: false
      });
      return;
    }

    // 1. Check account restrictions
    const restriction = getUserRestrictionStatus(userProfile);
    if (restriction.isRestricted) {
      setFeedbackBanner({
        type: 'error',
        text: restriction.isPermanentlyBanned
          ? 'Your account is permanently restricted from posting.'
          : restriction.isSuspended
          ? `Your account is temporarily suspended (${restriction.remainingText} remaining).`
          : `You are temporarily muted for ${restriction.remainingText}.`,
        canRetry: false
      });
      return;
    }

    // 2. Instant local safety moderation check
    const combinedCaptions = targetSlides
      .map((s) => `${s.caption || ''} ${s.textCardBody || ''} ${s.legendaryTag || ''}`.trim())
      .filter(Boolean)
      .join(' | ');

    if (combinedCaptions) {
      const localVerdict = checkTextModerationLocal(combinedCaptions);
      if (localVerdict.blocked) {
        setFeedbackBanner({
          type: 'error',
          text: localVerdict.friendlyMessage,
          canRetry: false
        });
        return;
      }
    }

    setIsPublishing(true);
    setPublishProgress(15);
    setPublishStatusText('Checking safety filter...');
    setFeedbackBanner(null);

    try {
      // 3. Server safety filter check (enforces WaveLink community safety rules)
      let moderationCheckedAt = new Date().toISOString();
      if (combinedCaptions) {
        const modVerdict = await validateAndModerateText(combinedCaptions, 'spark', userProfile);
        if (!modVerdict.allowed) {
          setIsPublishing(false);
          setPublishProgress(0);
          setPublishStatusText('');
          setFeedbackBanner({
            type: 'error',
            text: modVerdict.friendlyMessage,
            canRetry: false
          });
          return;
        }
        if (modVerdict.moderationCheckedAt) {
          moderationCheckedAt = modVerdict.moderationCheckedAt;
        }
      }

      setPublishProgress(30);
      setPublishStatusText(
        targetSlides.some((s) => s.mediaType !== 'text') ? 'Uploading Spark...' : 'Posting Spark...'
      );

      const authorName = userProfile?.displayName || currentUser.displayName || 'Waver';

      const slidesSnapshot: SparkUploadQueueSlide[] = targetSlides.map((slide) => {
        const isText = slide.sourceType === 'text_card' || slide.mediaType === 'text';
        const theme = getTextTheme(slide.textCardTheme || quickThemeId);
        const gradientCss = `linear-gradient(135deg, ${theme.bgStart} 0%, ${theme.bgEnd} 100%)`;

        return {
          id: slide.id,
          mediaDataUrl: isText ? '' : slide.mediaDataUrl,
          mediaType: isText ? 'text' : slide.mediaType,
          file: slide.file || null,
          hasVideoChunks: Boolean(slide.hasVideoChunks),
          videoMeta:
            slide.videoDurationSeconds && slide.videoWidth && slide.videoHeight
              ? {
                  durationSeconds: slide.videoDurationSeconds,
                  width: slide.videoWidth,
                  height: slide.videoHeight
                }
              : undefined,
          caption: (slide.textCardBody || slide.caption || '').trim(),
          textBgColor: isText ? gradientCss : undefined,
          legendaryTag: slide.legendaryTag || LEGENDARY_TAGS[0],
          sourcePostId: slide.sourcePostId
        };
      });

      const jobId = enqueueSparkUploadJob({
        authorId: currentUser.uid,
        authorEmail: currentUser.email || '',
        authorName,
        authorUsername:
          userProfile?.username || `@${currentUser.email?.split('@')[0] || 'waver'}`,
        authorPhotoURL:
          userProfile?.photoURL ||
          currentUser.photoURL ||
          `https://api.dicebear.com/7.x/shapes/svg?seed=${currentUser.uid}`,
        isProTier: true,
        attachedSong,
        slides: slidesSnapshot,
        moderationChecked: true,
        moderationCheckedAt,
        onProgress: (pct, label) => {
          setPublishProgress(Math.max(30, pct));
          setPublishStatusText(label);
        },
        onComplete: (createdSparks) => {
          finalizeSuccess(createdSparks);
        },
        onError: (errMsg, errJobId) => {
          console.error('[MultiSparkPoster] Spark queue upload failed:', {
            errJobId,
            errMsg,
            slideCount: slidesSnapshot.length
          });
          setFailedJobId(errJobId);
          setIsPublishing(false);
          setPublishProgress(0);
          setPublishStatusText('');
          setFeedbackBanner({
            type: 'error',
            text: errMsg || 'Something went wrong while posting your Spark. Tap Retry to try again.',
            canRetry: true
          });
        }
      });

      setFailedJobId(null);
      void jobId;
    } catch (err: any) {
      console.error('[MultiSparkPoster] Spark publish threw unexpected error:', {
        err,
        slidesCount: targetSlides.length
      });
      setIsPublishing(false);
      setPublishProgress(0);
      setPublishStatusText('');
      setFeedbackBanner({
        type: 'error',
        text: err?.message || 'Could not post your Spark right now. Tap Retry to try again.',
        canRetry: true
      });
    }
  };

  const displayedFeedPosts =
    postFilterMode === 'mine'
      ? feedPosts.filter((p) => p.authorId === currentUser?.uid)
      : feedPosts;

  const activeTheme = getTextTheme(
    activeSlide?.sourceType === 'text_card' ? activeSlide.textCardTheme : quickThemeId
  );

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Post Spark"
      className="fixed left-0 right-0 top-[var(--vv-offset-top,0px)] h-[var(--vv-height,100dvh)] z-[70] flex flex-col md:inset-0 md:h-auto md:items-center md:justify-center md:p-4"
    >
      {/* Solid scrim backdrop */}
      <div
        className="fixed inset-0 bg-black/60 transition-opacity"
        onClick={isPublishing ? undefined : handleSafeClose}
      />

      {/* Responsive Container: Full-screen top-anchored sheet on mobile (resizes cleanly above keyboard via --vv-height), centered modal on desktop */}
      <div className="relative z-10 w-full h-full md:h-auto md:max-w-xl md:max-h-[88dvh] bg-[var(--bg-surface)] text-[var(--text-primary)] rounded-none md:rounded-3xl border-0 md:border md:border-[var(--border-hairline)] shadow-2xl flex flex-col overflow-hidden">
        {/* Top Header */}
        <div className="px-4 py-3 sm:px-5 sm:py-4 pt-[max(0.75rem,env(safe-area-inset-top))] bg-[var(--bg-subtle)] border-b border-[var(--border-hairline)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-[#A855F7] via-[#EC4899] to-[#F97316] text-white flex items-center justify-center shadow-xs shrink-0">
              <Flame size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-extrabold text-[var(--text-primary)] truncate">
                Post a Spark
              </h3>
              <p className="text-[11px] font-semibold text-[var(--text-secondary)] truncate">
                24-hour story • Text, photo, or up to {FREE_SPARK_MAX_SECONDS}s video
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSafeClose}
            disabled={isPublishing}
            className="min-w-[44px] min-h-[44px] rounded-2xl bg-[var(--bg-surface)] hover:opacity-90 text-[var(--text-secondary)] border border-[var(--border-hairline)] flex items-center justify-center transition disabled:opacity-50 cursor-pointer shrink-0"
            aria-label="Close Spark composer"
            title="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 sm:px-5 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-hairline)] flex items-center gap-2 overflow-x-auto scrollbar-none shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('builder')}
            className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer ${
              activeTab === 'builder'
                ? 'bg-[var(--accent-primary)] text-white shadow-2xs'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-hairline)]'
            }`}
          >
            <Layers size={13} />
            <span>{slides.length > 0 ? `Compose (${slides.length})` : 'Compose'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('from_posts')}
            className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer ${
              activeTab === 'from_posts'
                ? 'bg-[#0D9488] text-white shadow-2xs'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-hairline)]'
            }`}
          >
            <CheckSquare size={13} />
            <span>From Feed</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('active_sparks')}
            className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer ${
              activeTab === 'active_sparks'
                ? 'bg-[#D97706] text-white shadow-2xs'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-hairline)]'
            }`}
          >
            <Flame size={13} />
            <span>Active ({myActiveSparks.length})</span>
          </button>
        </div>

        {/* Scrollable Body (keeps input at the very top with zero scrolling required) */}
        <div className="p-4 sm:p-5 overflow-y-auto overscroll-contain flex-1 min-h-0 space-y-3.5">
          {/* Status / Error / Success Banner */}
          {feedbackBanner && (
            <div
              role={feedbackBanner.type === 'error' ? 'alert' : 'status'}
              aria-live="polite"
              className={`p-3 rounded-2xl text-xs font-bold border flex items-start justify-between gap-2.5 ${
                feedbackBanner.type === 'success'
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-200'
                  : 'bg-rose-500/15 border-rose-500/35 text-rose-700 dark:text-rose-200'
              }`}
            >
              <div className="flex items-start gap-2 min-w-0 flex-1">
                {feedbackBanner.type === 'success' ? (
                  <CheckCircle2 size={16} className="shrink-0 mt-0.5 text-emerald-500" />
                ) : (
                  <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-500" />
                )}
                <span className="leading-snug break-words">{feedbackBanner.text}</span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {feedbackBanner.type === 'error' && feedbackBanner.canRetry && (
                  <button
                    type="button"
                    onClick={() => handlePublishAllSparks(undefined, true)}
                    className="min-h-[34px] px-3 py-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold flex items-center gap-1 cursor-pointer active:scale-95 transition"
                  >
                    <RotateCcw size={12} />
                    <span>Retry</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFeedbackBanner(null)}
                  className="p-1.5 rounded-lg opacity-70 hover:opacity-100 cursor-pointer"
                  aria-label="Dismiss message"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          {/* Clear Upload / Posting Loading Indicator */}
          {isPublishing && (
            <div
              role="status"
              aria-live="polite"
              className="p-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] space-y-2"
            >
              <div className="flex items-center justify-between text-xs font-extrabold text-[var(--text-primary)]">
                <span className="flex items-center gap-2">
                  <Loader2 size={14} className="animate-spin text-[var(--accent-primary)]" />
                  <span>{publishStatusText || 'Posting your Spark...'}</span>
                </span>
                <span className="font-mono text-[var(--accent-primary)] tabular-nums">
                  {publishProgress}%
                </span>
              </div>
              <div className="w-full h-2 bg-[var(--bg-surface)] rounded-full overflow-hidden border border-[var(--border-hairline)]">
                <div
                  className="h-full bg-gradient-to-r from-[#2563EB] to-[#0D9488] transition-all duration-200 rounded-full"
                  style={{ width: `${publishProgress}%` }}
                />
              </div>
            </div>
          )}

          {/* TAB 1: IMMEDIATE FOCUSED SPARK COMPOSER */}
          {activeTab === 'builder' && (
            <form onSubmit={(e) => handlePublishAllSparks(e, false)} className="space-y-3.5">
              {/* Hidden Multi-File & Camera Inputs */}
              <input
                type="file"
                ref={multiFileInputRef}
                accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/ogg,video/x-m4v,video/3gpp"
                multiple
                onChange={(e) => {
                  handleFilesSelected(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <input
                type="file"
                ref={cameraInputRef}
                accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
                capture="environment"
                onChange={(e) => {
                  handleFilesSelected(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />

              {/* Multi-slide deck strip (only shown once slides are queued) */}
              {slides.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-[var(--text-primary)]">
                      Queued Slides ({slides.length})
                    </span>
                    <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                      Tap a slide to edit
                    </span>
                  </div>

                  <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                    {slides.map((slide, idx) => {
                      const isSelected = idx === activeSlideIndex;
                      return (
                        <div
                          key={slide.id}
                          onClick={() => setActiveSlideIndex(idx)}
                          className={`relative w-16 h-22 rounded-xl overflow-hidden shrink-0 cursor-pointer border-2 transition ${
                            isSelected
                              ? 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/25'
                              : 'border-[var(--border-hairline)] opacity-80 hover:opacity-100'
                          }`}
                        >
                          {slide.sourceType === 'text_card' || slide.mediaType === 'text' ? (
                            <div
                              className="w-full h-full flex items-center justify-center p-1.5 text-center"
                              style={{
                                background: `linear-gradient(135deg, ${getTextTheme(slide.textCardTheme).bgStart}, ${getTextTheme(slide.textCardTheme).bgEnd})`
                              }}
                            >
                              <span className="text-[9px] font-extrabold text-white line-clamp-3 leading-tight">
                                {slide.textCardBody || slide.caption || 'Text'}
                              </span>
                            </div>
                          ) : slide.mediaType === 'video' ? (
                            <div className="w-full h-full bg-stone-900 flex items-center justify-center relative">
                              <video
                                src={slide.mediaDataUrl}
                                preload="metadata"
                                className="w-full h-full object-cover"
                                muted
                              />
                              <Play size={14} className="absolute text-white fill-white drop-shadow" />
                            </div>
                          ) : (
                            <img
                              src={slide.mediaDataUrl}
                              alt={`Slide ${idx + 1}`}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          )}

                          <div className="absolute top-1 left-1 px-1 py-0.2 rounded bg-black/75 text-white text-[9px] font-extrabold">
                            #{idx + 1}
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveSlide(idx);
                            }}
                            disabled={isPublishing}
                            className="absolute top-1 right-1 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center hover:bg-rose-700 cursor-pointer"
                            aria-label={`Remove slide ${idx + 1}`}
                          >
                            <X size={10} />
                          </button>
                        </div>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() => multiFileInputRef.current?.click()}
                      disabled={isPublishing}
                      className="w-16 h-22 rounded-xl border-2 border-dashed border-[var(--border-hairline)] hover:border-[var(--accent-primary)] bg-[var(--bg-subtle)] flex flex-col items-center justify-center gap-1 text-[var(--text-secondary)] hover:text-[var(--accent-primary)] shrink-0 transition cursor-pointer"
                    >
                      <Plus size={16} />
                      <span className="text-[9px] font-bold">Add</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Primary Immediate Text Input / Slide Caption Editor (ALWAYS at top, focused on open) */}
              {slides.length === 0 ? (
                <div className="space-y-3">
                  <div
                    className="rounded-2xl p-3.5 sm:p-4 border border-white/20 shadow-sm transition-colors"
                    style={{
                      background: `linear-gradient(135deg, ${activeTheme.bgStart} 0%, ${activeTheme.bgEnd} 100%)`
                    }}
                  >
                    <textarea
                      ref={quickTextareaRef}
                      autoFocus
                      value={quickText}
                      onChange={(e) => {
                        setQuickText(e.target.value);
                        if (feedbackBanner?.type === 'error') {
                          setFeedbackBanner(null);
                        }
                      }}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                          e.preventDefault();
                          handlePublishAllSparks(undefined, false);
                        }
                      }}
                      disabled={isPublishing}
                      placeholder="Write a 24h Spark — share a thought, update, or quick moment..."
                      rows={3}
                      maxLength={500}
                      className="w-full bg-transparent text-white placeholder-white/75 text-sm sm:text-base font-bold leading-relaxed focus:outline-none resize-none"
                    />
                    <div className="flex items-center justify-between pt-2 border-t border-white/15">
                      <div className="flex items-center gap-1.5">
                        {SPARK_TEXT_THEMES.map((theme) => (
                          <button
                            key={theme.id}
                            type="button"
                            onClick={() => setQuickThemeId(theme.id)}
                            disabled={isPublishing}
                            title={theme.name}
                            aria-label={`Color ${theme.name}`}
                            className={`w-6 h-6 rounded-full border-2 transition cursor-pointer ${
                              quickThemeId === theme.id
                                ? 'border-white scale-110 ring-2 ring-white/40'
                                : 'border-white/50 opacity-80 hover:opacity-100'
                            }`}
                            style={{
                              background: `linear-gradient(135deg, ${theme.bgStart}, ${theme.bgEnd})`
                            }}
                          />
                        ))}
                      </div>
                      <span className="text-[11px] font-bold text-white/85 tabular-nums">
                        {quickText.length}/500
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                activeSlide && (
                  <div className="p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[var(--accent-primary)]">
                        Slide #{activeSlideIndex + 1} of {slides.length}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={activeSlideIndex === 0 || isPublishing}
                          onClick={() => handleMoveSlide(activeSlideIndex, -1)}
                          className="p-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)] disabled:opacity-40 cursor-pointer"
                          title="Move earlier"
                        >
                          <ChevronLeft size={14} />
                        </button>
                        <button
                          type="button"
                          disabled={activeSlideIndex === slides.length - 1 || isPublishing}
                          onClick={() => handleMoveSlide(activeSlideIndex, 1)}
                          className="p-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)] disabled:opacity-40 cursor-pointer"
                          title="Move later"
                        >
                          <ChevronRight size={14} />
                        </button>
                        <button
                          type="button"
                          disabled={isPublishing}
                          onClick={() => handleRemoveSlide(activeSlideIndex)}
                          className="p-1.5 rounded-lg bg-[var(--bg-surface)] border border-rose-500/30 text-rose-500 cursor-pointer"
                          title="Remove slide"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Preview */}
                    <div className="relative rounded-xl overflow-hidden bg-stone-950 max-h-44 min-h-[120px] flex items-center justify-center border border-[var(--border-hairline)]">
                      {activeSlide.sourceType === 'text_card' || activeSlide.mediaType === 'text' ? (
                        <div
                          className="w-full min-h-[130px] p-4 flex flex-col items-center justify-center text-center gap-1.5"
                          style={{
                            background: `linear-gradient(135deg, ${activeTheme.bgStart}, ${activeTheme.bgEnd})`
                          }}
                        >
                          <p className="text-sm font-extrabold text-white max-w-md break-words leading-snug">
                            {activeSlide.textCardBody || activeSlide.caption || 'Text Spark ✨'}
                          </p>
                        </div>
                      ) : activeSlide.mediaType === 'video' ? (
                        <video
                          src={activeSlide.mediaDataUrl}
                          controls
                          playsInline
                          preload="metadata"
                          className="relative z-10 w-full h-auto max-h-44 object-contain"
                        />
                      ) : (
                        <img
                          src={activeSlide.mediaDataUrl}
                          alt="Slide preview"
                          className="relative z-10 w-full h-auto max-h-44 object-contain"
                        />
                      )}
                      {activeSlide.mediaType === 'video' && activeSlide.videoDurationSeconds && (
                        <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/75 text-white text-[10px] font-mono font-bold flex items-center gap-1">
                          <Clock size={10} className="text-teal-400" />
                          <span>
                            {formatSparkDuration(activeSlide.videoDurationSeconds)} / {FREE_SPARK_MAX_SECONDS}s
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Slide Caption / Text Input */}
                    <textarea
                      ref={quickTextareaRef}
                      value={activeSlide.caption}
                      onChange={(e) =>
                        updateActiveSlide({
                          caption: e.target.value,
                          ...(activeSlide.sourceType === 'text_card' || activeSlide.mediaType === 'text'
                            ? { textCardBody: e.target.value }
                            : {})
                        })
                      }
                      disabled={isPublishing}
                      placeholder="Add a caption or note for this Spark..."
                      rows={2}
                      maxLength={500}
                      className="w-full p-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs sm:text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)] resize-none"
                    />

                    {(activeSlide.sourceType === 'text_card' || activeSlide.mediaType === 'text') && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-bold text-[var(--text-secondary)] mr-1">
                          Color:
                        </span>
                        {SPARK_TEXT_THEMES.map((theme) => (
                          <button
                            key={theme.id}
                            type="button"
                            onClick={() => updateActiveSlide({ textCardTheme: theme.id })}
                            disabled={isPublishing}
                            title={theme.name}
                            className={`w-6 h-6 rounded-full border-2 transition cursor-pointer ${
                              (activeSlide.textCardTheme || SPARK_TEXT_THEMES[0].id) === theme.id
                                ? 'border-[var(--text-primary)] scale-110'
                                : 'border-white/70 opacity-80'
                            }`}
                            style={{
                              background: `linear-gradient(135deg, ${theme.bgStart}, ${theme.bgEnd})`
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )
              )}

              {/* Compact Attach Bar: Photo/Video, Camera, From Feed, Music, Add Text Slide */}
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => multiFileInputRef.current?.click()}
                  disabled={isPublishing}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[var(--bg-subtle)] hover:opacity-90 text-[var(--text-primary)] border border-[var(--border-hairline)] font-bold text-xs flex items-center gap-1.5 cursor-pointer active:scale-95 transition"
                >
                  <ImageIcon size={14} className="text-[#2563EB]" />
                  <span>Photo / Video</span>
                </button>

                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  disabled={isPublishing}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[var(--bg-subtle)] hover:opacity-90 text-[var(--text-primary)] border border-[var(--border-hairline)] font-bold text-xs flex items-center gap-1.5 cursor-pointer active:scale-95 transition"
                >
                  <Camera size={14} className="text-[#D97706]" />
                  <span>Camera</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('from_posts')}
                  disabled={isPublishing}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[var(--bg-subtle)] hover:opacity-90 text-[var(--text-primary)] border border-[var(--border-hairline)] font-bold text-xs flex items-center gap-1.5 cursor-pointer active:scale-95 transition"
                >
                  <FileText size={14} className="text-[#0D9488]" />
                  <span>From Feed</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsSongSelectorOpen(true)}
                  disabled={isPublishing}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[var(--bg-subtle)] hover:opacity-90 text-[var(--text-primary)] border border-[var(--border-hairline)] font-bold text-xs flex items-center gap-1.5 cursor-pointer active:scale-95 transition"
                >
                  <Music size={14} className="text-pink-500" />
                  <span className="max-w-[110px] truncate">
                    {attachedSong ? attachedSong.trackName : 'Music'}
                  </span>
                </button>

                {slides.length === 0 && quickText.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={handleAddTextSlideToQueue}
                    disabled={isPublishing}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[var(--bg-subtle)] hover:opacity-90 text-[var(--accent-primary)] border border-[var(--border-hairline)] font-bold text-xs flex items-center gap-1.5 cursor-pointer active:scale-95 transition"
                  >
                    <Type size={14} />
                    <span>+ Queue Slide</span>
                  </button>
                )}

                {attachedSong && (
                  <button
                    type="button"
                    onClick={() => setAttachedSong(null)}
                    disabled={isPublishing}
                    className="min-h-[36px] px-2 rounded-xl text-xs font-bold text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                    title="Remove soundtrack"
                  >
                    Clear song
                  </button>
                )}
              </div>

              {/* Vibe Badges Row */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
                {LEGENDARY_TAGS.map((tag) => {
                  const selected =
                    slides.length > 0
                      ? activeSlide?.legendaryTag === tag
                      : quickVibeTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      disabled={isPublishing}
                      onClick={() => {
                        if (slides.length > 0) {
                          updateActiveSlide({ legendaryTag: tag });
                        } else {
                          setQuickVibeTag(tag);
                        }
                      }}
                      className={`px-2.5 py-1 rounded-xl font-bold text-[11px] whitespace-nowrap transition cursor-pointer shrink-0 ${
                        selected
                          ? 'bg-[var(--accent-primary)] text-white shadow-2xs'
                          : 'bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </form>
          )}

          {/* TAB 2: SELECT EXISTING FEED POSTS */}
          {activeTab === 'from_posts' && (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h4 className="text-sm font-extrabold text-[var(--text-primary)]">
                    Share Feed Posts to Your Spark
                  </h4>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Tap posts below, then add them to your 24-hour Spark.
                  </p>
                </div>

                <div className="inline-flex rounded-xl bg-[var(--bg-subtle)] p-1 border border-[var(--border-hairline)]">
                  <button
                    type="button"
                    onClick={() => setPostFilterMode('mine')}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                      postFilterMode === 'mine'
                        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    My Posts
                  </button>
                  <button
                    type="button"
                    onClick={() => setPostFilterMode('all')}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                      postFilterMode === 'all'
                        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    Community
                  </button>
                </div>
              </div>

              {displayedFeedPosts.length === 0 ? (
                <div className="p-6 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-center space-y-2">
                  <p className="text-xs font-bold text-[var(--text-primary)]">
                    {postFilterMode === 'mine'
                      ? 'You have not shared any feed posts yet.'
                      : 'No feed posts found yet.'}
                  </p>
                  {postFilterMode === 'mine' && (
                    <button
                      type="button"
                      onClick={() => setPostFilterMode('all')}
                      className="text-xs font-bold text-[var(--accent-primary)] hover:underline cursor-pointer"
                    >
                      Browse community posts instead →
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {displayedFeedPosts.map((post) => {
                    const isChecked = selectedPostIds.includes(post.id);
                    return (
                      <div
                        key={post.id}
                        onClick={() => handleToggleSelectPost(post.id)}
                        className={`p-3 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer transition ${
                          isChecked
                            ? 'bg-blue-500/10 border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/30'
                            : 'bg-[var(--bg-subtle)] border-[var(--border-hairline)]'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="text-[var(--accent-primary)] shrink-0">
                            {isChecked ? (
                              <CheckSquare size={18} />
                            ) : (
                              <Square size={18} className="text-[var(--text-secondary)]" />
                            )}
                          </div>

                          {post.imageUrl || post.thumbnailUrl ? (
                            <img
                              src={post.imageUrl || post.thumbnailUrl}
                              alt="Post media"
                              loading="lazy"
                              className="w-11 h-11 rounded-xl object-cover shrink-0 border border-[var(--border-hairline)]"
                            />
                          ) : (
                            <div className="w-11 h-11 rounded-xl bg-gradient-to-tr from-[#0D9488] to-[#2563EB] text-white flex items-center justify-center shrink-0 text-[10px] font-extrabold">
                              TEXT
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-extrabold text-[var(--text-primary)] truncate">
                                {post.authorName}
                              </span>
                              <span className="text-[10px] text-[var(--text-secondary)]">
                                • {new Date(post.createdAt).toLocaleDateString()}
                              </span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
                              {post.content ||
                                (post.mediaType === 'video' ? '🎬 Video Reel' : '📷 Photo Wave')}
                            </p>
                          </div>
                        </div>

                        <span
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-bold shrink-0 ${
                            isChecked
                              ? 'bg-[var(--accent-primary)] text-white'
                              : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-hairline)]'
                          }`}
                        >
                          {isChecked ? 'Selected' : 'Select'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {selectedPostIds.length > 0 && (
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={handleQueueSelectedFeedPosts}
                    className="min-h-[42px] px-4 py-2 rounded-2xl bg-[#0D9488] hover:bg-teal-700 text-white font-extrabold text-xs flex items-center gap-2 shadow-sm active:scale-95 transition cursor-pointer"
                  >
                    <Check size={14} />
                    <span>
                      Add {selectedPostIds.length} Post{selectedPostIds.length > 1 ? 's' : ''}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: USER'S CURRENTLY ACTIVE SPARK POSTS */}
          {activeTab === 'active_sparks' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-extrabold text-[var(--text-primary)]">
                    Your Active 24h Sparks ({myActiveSparks.length})
                  </h4>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Newest first • visible when anyone taps your Spark ring.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('builder')}
                  className="min-h-[36px] px-3 py-1 rounded-xl bg-[var(--accent-primary)] text-white font-bold text-xs flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Plus size={14} />
                  <span>New Spark</span>
                </button>
              </div>

              {myActiveSparks.length === 0 ? (
                <div className="p-6 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-center space-y-2">
                  <p className="text-xs font-bold text-[var(--text-primary)]">
                    You have no active Sparks right now.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('builder')}
                    className="text-xs font-bold text-[var(--accent-primary)] hover:underline cursor-pointer"
                  >
                    Write a Spark now →
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {myActiveSparks.map((spark, idx) => {
                    const isTextSpark = spark.type === 'text' || spark.mediaType === 'text';
                    const previewImg = spark.thumbnailUrl || spark.mediaUrl;
                    return (
                      <div
                        key={spark.id}
                        className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] overflow-hidden flex flex-col justify-between"
                      >
                        <div className="relative h-32 bg-stone-950 overflow-hidden flex items-center justify-center">
                          {isTextSpark ? (
                            <div
                              className="w-full h-full p-2.5 flex items-center justify-center text-center"
                              style={{
                                background:
                                  spark.textBgColor ||
                                  'linear-gradient(135deg, #0D9488 0%, #2563EB 100%)'
                              }}
                            >
                              <p className="text-[11px] font-extrabold text-white line-clamp-4 leading-tight">
                                {spark.text || spark.caption || 'Spark ✨'}
                              </p>
                            </div>
                          ) : spark.mediaType === 'video' ? (
                            <>
                              {previewImg && (
                                <img
                                  src={previewImg}
                                  alt=""
                                  aria-hidden="true"
                                  loading="lazy"
                                  className="absolute inset-0 w-full h-full object-cover scale-110 blur-xl opacity-55 brightness-50 pointer-events-none"
                                />
                              )}
                              <video
                                src={spark.mediaUrl}
                                poster={spark.thumbnailUrl}
                                muted
                                playsInline
                                preload="metadata"
                                className="relative z-10 w-full h-full object-contain pointer-events-none"
                              />
                            </>
                          ) : (
                            <>
                              {previewImg && (
                                <img
                                  src={previewImg}
                                  alt=""
                                  aria-hidden="true"
                                  loading="lazy"
                                  className="absolute inset-0 w-full h-full object-cover scale-110 blur-xl opacity-55 brightness-50 pointer-events-none"
                                />
                              )}
                              <img
                                src={spark.mediaUrl}
                                alt={spark.caption || `Spark ${idx + 1}`}
                                loading="lazy"
                                className="relative z-10 w-full h-full object-contain pointer-events-none"
                              />
                            </>
                          )}

                          <span className="absolute top-2 left-2 z-20 px-1.5 py-0.5 rounded-md bg-black/75 text-white text-[10px] font-bold">
                            #{idx + 1}
                          </span>
                          {Boolean(
                            currentUser &&
                              (spark.authorId === currentUser.uid ||
                                (spark as Spark & { uid?: string }).uid === currentUser.uid ||
                                isAdmin)
                          ) && (
                            <button
                              type="button"
                              onClick={() => handleDeleteExistingSpark(spark.id)}
                              className="absolute top-2 right-2 z-20 p-1.5 rounded-full bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
                              aria-label="Delete this Spark"
                              title="Delete this Spark"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>

                        <div className="p-2 space-y-0.5">
                          <p className="text-[11px] font-bold text-[var(--text-primary)] truncate">
                            {spark.text || spark.caption || spark.legendaryTag || 'Spark Moment'}
                          </p>
                          <div className="flex items-center justify-between text-[10px] text-[var(--text-secondary)]">
                            <span>🔥 {spark.likesCount || 0}</span>
                            <span className="flex items-center gap-0.5">
                              <Clock size={10} />
                              24h
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Composer Footer (ALWAYS visible above virtual keyboard on mobile) */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-[var(--bg-subtle)] border-t border-[var(--border-hairline)] flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={handleSafeClose}
            disabled={isPublishing}
            className="min-h-[44px] px-4 py-2 rounded-2xl text-xs font-bold text-[var(--text-secondary)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:opacity-90 transition disabled:opacity-50 cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={() => handlePublishAllSparks(undefined, Boolean(failedJobId))}
            disabled={isPublishing || publishSuccess}
            className={`min-h-[44px] px-5 py-2 rounded-2xl bg-gradient-to-r from-[#2563EB] to-[#0D9488] hover:opacity-95 text-white font-extrabold text-xs sm:text-sm flex items-center gap-2 shadow-sm active:scale-95 transition disabled:opacity-45 cursor-pointer ${
              !hasPublishableContent && !isPublishing && !publishSuccess ? 'opacity-45' : ''
            }`}
          >
            {isPublishing ? (
              <>
                <Loader2 size={15} className="animate-spin" />
                <span>Posting...</span>
              </>
            ) : publishSuccess ? (
              <>
                <CheckCircle2 size={15} />
                <span>Posted!</span>
              </>
            ) : failedJobId ? (
              <>
                <RotateCcw size={15} />
                <span>Retry Post</span>
              </>
            ) : (
              <>
                <Send size={15} />
                <span>
                  {slides.length > 1 ? `Post ${slides.length} Sparks` : 'Post Spark'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Online Song Selector Modal */}
      <SongSelectorModal
        isOpen={isSongSelectorOpen}
        onClose={() => setIsSongSelectorOpen(false)}
        onSelectSong={(song) => setAttachedSong(song)}
        selectedSongId={attachedSong?.trackId}
      />
    </div>
  );

  return createPortal(modalContent, document.body);
};
