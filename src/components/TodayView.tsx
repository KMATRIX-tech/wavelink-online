import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  fetchTodayWaveCached,
  getSafeDailyWaveAnswers,
  getTodayDateKey,
  loadCachedUnreadChatsPreview,
  recordDailyStreakCheckIn,
  saveAdminDailyQuestion,
  submitDailyWaveAnswer,
  type DailyWaveAnswerType,
  type DailyWaveDoc,
  type UnreadChatPreviewItem
} from '../services/todayWaveService';
import {
  fetchChallengesCached,
  formatCountdownParts,
  getActiveChallengeFromList,
  getChallengePrizeDisplay
} from '../services/challengesService';
import {
  compressImage,
  uploadChatFileToCloudinary,
  uploadImageToCloudinary
} from '../utils/mediaStorage';
import {
  buildChallengeEntryWhatsAppUrl,
  buildDailyWaveWhatsAppUrl
} from '../utils/whatsappShare';
import { emitAppToast, Skeleton } from './ui';
import { Avatar } from './Avatar';
import { openProfileSheet } from '../context/ProfileSheetContext';
import type { CreatorChallenge, UserProfile } from '../types';
import {
  Flame,
  Sparkles,
  Trophy,
  MessageCircle,
  CheckCircle2,
  Camera,
  Mic,
  Type,
  Square,
  Send,
  ChevronLeft,
  ChevronRight,
  Clock,
  Share2,
  Edit2,
  Loader2,
  Trash2,
  ArrowRight,
  Waves
} from 'lucide-react';

interface TodayViewProps {
  onNavigateTab?: (tab: string) => void;
  onStartChat?: (userId: string) => void;
  onJoinChallenge?: (challenge: CreatorChallenge) => void;
  onSwitchToFeed: () => void;
}

const WEEK_DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export const TodayView: React.FC<TodayViewProps> = ({
  onNavigateTab,
  onStartChat,
  onJoinChallenge,
  onSwitchToFeed
}) => {
  const { currentUser, userProfile, isAdmin, updateUserProfile } = useAuth();
  const { language } = useLanguage();
  const isSw = language === 'sw';

  const [streakDays, setStreakDays] = useState<number>(() =>
    Math.max(1, Number(userProfile?.loginStreak || userProfile?.streak || 1))
  );

  // Today's Wave (1 single cached Firestore doc, 0 listeners)
  const [waveDoc, setWaveDoc] = useState<DailyWaveDoc | null>(null);
  const [waveExistsInFs, setWaveExistsInFs] = useState(false);
  const [isLoadingWave, setIsLoadingWave] = useState(true);

  // Admin inline question edit
  const [isEditingQuestion, setIsEditingQuestion] = useState(false);
  const [draftQuestionEn, setDraftQuestionEn] = useState('');
  const [draftQuestionSw, setDraftQuestionSw] = useState('');
  const [isSavingQuestion, setIsSavingQuestion] = useState(false);

  // Answer composer
  const [answerMode, setAnswerMode] = useState<DailyWaveAnswerType>('text');
  const [answerText, setAnswerText] = useState('');
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [voiceBlob, setVoiceBlob] = useState<Blob | null>(null);
  const [voicePreviewUrl, setVoicePreviewUrl] = useState<string | null>(null);
  const [isSubmittingAnswer, setIsSubmittingAnswer] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [showComposer, setShowComposer] = useState(false);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const voiceSecRef = useRef(0);
  const cardsScrollRef = useRef<HTMLDivElement | null>(null);

  // Weekly challenge (reuses existing 5-min cached fetchChallengesCached)
  const [activeChallenge, setActiveChallenge] = useState<CreatorChallenge | null>(null);
  const [countdownTick, setCountdownTick] = useState(0);

  // Unread chats (max 3, loaded from local cache — 0 Firestore reads)
  const [unreadChats, setUnreadChats] = useState<UnreadChatPreviewItem[]>([]);

  useEffect(() => {
    let cancelled = false;

    if (currentUser?.uid) {
      recordDailyStreakCheckIn(currentUser.uid, userProfile, updateUserProfile as (data: Partial<UserProfile>) => Promise<void>).then((res) => {
        if (!cancelled) setStreakDays(res.streak);
      });
      setUnreadChats(loadCachedUnreadChatsPreview(currentUser.uid));
    }

    fetchTodayWaveCached(false)
      .then(({ doc: loaded, existsInFirestore }) => {
        if (cancelled) return;
        setWaveDoc(loaded);
        setWaveExistsInFs(existsInFirestore);
        setDraftQuestionEn(loaded.question);
        setDraftQuestionSw(loaded.questionSw || '');
        const alreadyAnswered = Boolean(
          currentUser?.uid && loaded.answersByUid?.[currentUser.uid]
        );
        setShowComposer(!alreadyAnswered);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingWave(false);
      });

    fetchChallengesCached(false)
      .then((list) => {
        if (cancelled) return;
        setActiveChallenge(getActiveChallengeFromList(list));
      })
      .catch(() => {
        // non-fatal
      });

    const interval = setInterval(() => setCountdownTick((n) => n + 1), 60_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [currentUser?.uid]);

  // Cleanup voice object URL on unmount
  useEffect(() => {
    return () => {
      if (voiceTimerRef.current) clearInterval(voiceTimerRef.current);
      if (voicePreviewUrl) URL.revokeObjectURL(voicePreviewUrl);
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [voicePreviewUrl, photoPreviewUrl]);

  const safeAnswers = useMemo(
    () => (waveDoc ? getSafeDailyWaveAnswers(waveDoc) : []),
    [waveDoc]
  );

  const myAnswer = useMemo(
    () => (currentUser?.uid && waveDoc ? waveDoc.answersByUid?.[currentUser.uid] || null : null),
    [currentUser?.uid, waveDoc]
  );

  const activeQuestionText = useMemo(() => {
    if (!waveDoc) return '';
    return isSw && waveDoc.questionSw ? waveDoc.questionSw : waveDoc.question;
  }, [waveDoc, isSw]);

  const challengeCountdown = useMemo(() => {
    void countdownTick;
    if (!activeChallenge) return null;
    return formatCountdownParts(activeChallenge.endDate || activeChallenge.deadline);
  }, [activeChallenge, countdownTick]);

  const todayWeekIdx = (new Date().getDay() + 6) % 7; // 0 = Mon .. 6 = Sun

  const handlePhotoSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setComposerError(isSw ? 'Chagua picha halali.' : 'Please select an image file.');
      return;
    }
    setComposerError(null);
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoFile(file);
    setPhotoPreviewUrl(URL.createObjectURL(file));
  };

  const stopVoiceNoteRecording = () => {
    if (voiceTimerRef.current) {
      clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecordingVoice(false);
  };

  const startVoiceNoteRecording = async () => {
    setComposerError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setComposerError(
        isSw
          ? 'Kivinjari hiki hakiruhusu kurekodi sauti.'
          : 'Voice recording is not supported in this browser.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      voiceChunksRef.current = [];
      voiceSecRef.current = 0;
      setVoiceSeconds(0);
      setVoiceBlob(null);
      if (voicePreviewUrl) {
        URL.revokeObjectURL(voicePreviewUrl);
        setVoicePreviewUrl(null);
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(voiceChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size > 0) {
          setVoiceBlob(blob);
          setVoicePreviewUrl(URL.createObjectURL(blob));
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecordingVoice(true);

      voiceTimerRef.current = setInterval(() => {
        voiceSecRef.current += 1;
        setVoiceSeconds(voiceSecRef.current);
        if (voiceSecRef.current >= 30) {
          stopVoiceNoteRecording();
        }
      }, 1000);
    } catch {
      setComposerError(
        isSw
          ? 'Ruhusa ya kipaza sauti imekataliwa.'
          : 'Microphone permission is needed to record a 30-second voice note.'
      );
    }
  };

  const handleSaveQuestion = async () => {
    if (!currentUser?.uid || !isAdmin) return;
    setIsSavingQuestion(true);
    try {
      const updated = await saveAdminDailyQuestion({
        dateKey: getTodayDateKey(),
        question: draftQuestionEn,
        questionSw: draftQuestionSw,
        adminUid: currentUser.uid
      });
      setWaveDoc(updated);
      setWaveExistsInFs(true);
      setIsEditingQuestion(false);
      emitAppToast(isSw ? 'Swali la leo limehifadhiwa!' : "Today's Wave question updated!", 'success');
    } catch (err: any) {
      emitAppToast(err?.message || 'Could not save question.', 'error');
    } finally {
      setIsSavingQuestion(false);
    }
  };

  const handleSubmitAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !waveDoc) return;
    setComposerError(null);
    setIsSubmittingAnswer(true);

    try {
      let uploadedMediaUrl = '';

      if (answerMode === 'photo') {
        if (!photoFile) {
          throw new Error(isSw ? 'Chagua picha kwanza.' : 'Choose a photo first.');
        }
        const compressedDataUrl = await compressImage(photoFile, 1280, 0.82);
        const res = await fetch(compressedDataUrl);
        const blob = await res.blob();
        const compressedFile = new File([blob], `wave_${Date.now()}.jpg`, { type: 'image/jpeg' });
        const uploadedImg = await uploadImageToCloudinary(compressedFile);
        uploadedMediaUrl = uploadedImg.secureUrl;
      } else if (answerMode === 'voice') {
        if (!voiceBlob) {
          throw new Error(
            isSw ? 'Rekodi sauti fupi (hadi sekunde 30) kwanza.' : 'Record a short voice note (up to 30s) first.'
          );
        }
        const voiceFile = new File([voiceBlob], `daily_wave_${Date.now()}.webm`, {
          type: voiceBlob.type || 'audio/webm'
        });
        const uploaded = await uploadChatFileToCloudinary(voiceFile);
        uploadedMediaUrl = uploaded.secureUrl;
      }

      const updatedDoc = await submitDailyWaveAnswer({
        dateKey: waveDoc.dateKey,
        currentDoc: waveDoc,
        existsInFirestore: waveExistsInFs,
        answer: {
          uid: currentUser.uid,
          authorName: userProfile?.displayName || currentUser.displayName || 'Waver',
          authorUsername: userProfile?.username || '',
          authorPhotoURL: userProfile?.photoURL || currentUser.photoURL || '',
          type: answerMode,
          text: answerText.trim(),
          mediaUrl: uploadedMediaUrl,
          voiceDurationSec: answerMode === 'voice' ? Math.max(1, voiceSeconds) : 0,
          createdAt: new Date().toISOString()
        }
      });

      setWaveDoc(updatedDoc);
      setWaveExistsInFs(true);
      setAnswerText('');
      setPhotoFile(null);
      if (photoPreviewUrl) {
        URL.revokeObjectURL(photoPreviewUrl);
        setPhotoPreviewUrl(null);
      }
      setVoiceBlob(null);
      if (voicePreviewUrl) {
        URL.revokeObjectURL(voicePreviewUrl);
        setVoicePreviewUrl(null);
      }
      setVoiceSeconds(0);
      setShowComposer(false);
      emitAppToast(
        isSw ? 'Jibu lako limewekwa kwenye Wimbi la Leo!' : "Added to Today's Wave!",
        'success'
      );
    } catch (err: any) {
      setComposerError(err?.message || 'Could not post your answer. Please try again.');
    } finally {
      setIsSubmittingAnswer(false);
    }
  };

  const scrollAnswerCards = (dir: -1 | 1) => {
    const el = cardsScrollRef.current;
    if (!el) return;
    const step = Math.max(260, el.clientWidth * 0.85);
    el.scrollBy({ left: dir * step, behavior: 'smooth' });
  };

  return (
    <div className="space-y-4 pb-8 w-full max-w-full overflow-x-hidden">
      {/* 1. MY STREAK CARD */}
      <section className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 sm:p-5 shadow-xs">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center text-white shrink-0 shadow-xs"
              style={{
                background: 'linear-gradient(135deg, #F97316, #EF4444)'
              }}
            >
              <Flame size={24} strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                {isSw ? 'Mfululizo Wako' : 'My Streak'}
              </p>
              <h2 className="text-lg sm:text-xl font-black text-[var(--text-primary)] tabular-nums leading-tight">
                {streakDays} {streakDays === 1 ? (isSw ? 'siku' : 'day') : isSw ? 'siku mfululizo' : 'days in a row'}
              </h2>
            </div>
          </div>

          <div className="text-right shrink-0">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-500/12 border border-amber-500/25 text-xs font-extrabold text-amber-600 dark:text-amber-300 tabular-nums">
              <Sparkles size={13} />
              <span>{Number(userProfile?.points || userProfile?.wavePoints || 0).toLocaleString()} pts</span>
            </span>
          </div>
        </div>

        <div className="mt-3.5 grid grid-cols-7 gap-1.5">
          {WEEK_DAYS.map((dayLabel, idx) => {
            const isToday = idx === todayWeekIdx;
            const isActiveDay = idx <= todayWeekIdx && todayWeekIdx - idx < Math.min(streakDays, 7);
            return (
              <div
                key={`${dayLabel}_${idx}`}
                className={`flex flex-col items-center justify-center py-1.5 rounded-xl border text-[11px] font-extrabold ${
                  isToday
                    ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]'
                    : isActiveDay
                    ? 'bg-orange-500/12 text-orange-600 dark:text-orange-300 border-orange-500/25'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
                }`}
              >
                <span>{dayLabel}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. TODAY'S WAVE (Daily Question + Photo/Text/30s Voice Answer + Swipeable Cards) */}
      <section className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[var(--accent-primary)]">
              <Waves size={14} strokeWidth={2.2} />
              <span>{isSw ? 'Wimbi la Leo' : "Today's Wave"}</span>
            </span>
            {isLoadingWave ? (
              <div className="mt-2 space-y-2">
                <Skeleton className="h-5 w-64" />
                <Skeleton className="h-4 w-44" />
              </div>
            ) : (
              <h2 className="mt-1 text-lg sm:text-xl font-black text-[var(--text-primary)] leading-snug">
                {activeQuestionText}
              </h2>
            )}
          </div>

          {isAdmin && !isLoadingWave && (
            <button
              type="button"
              onClick={() => setIsEditingQuestion((p) => !p)}
              className="min-w-[44px] min-h-[44px] px-3 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1.5 shrink-0 cursor-pointer"
              title="Edit today's question"
            >
              <Edit2 size={15} />
              <span className="hidden sm:inline">{isSw ? 'Hariri' : 'Edit'}</span>
            </button>
          )}
        </div>

        {/* Admin Inline Question Editor */}
        {isAdmin && isEditingQuestion && (
          <div className="p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] space-y-2.5">
            <div>
              <label className="block text-[11px] font-extrabold text-[var(--text-secondary)] mb-1">
                Today&apos;s Question (English)
              </label>
              <input
                type="text"
                maxLength={220}
                value={draftQuestionEn}
                onChange={(e) => setDraftQuestionEn(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                placeholder="Ask one daily question..."
              />
            </div>
            <div>
              <label className="block text-[11px] font-extrabold text-[var(--text-secondary)] mb-1">
                Swali la Leo (Swahili — optional)
              </label>
              <input
                type="text"
                maxLength={220}
                value={draftQuestionSw}
                onChange={(e) => setDraftQuestionSw(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                placeholder="Swali la leo kwa Kiswahili..."
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsEditingQuestion(false)}
                className="min-h-[40px] px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-bold text-[var(--text-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveQuestion}
                disabled={isSavingQuestion || draftQuestionEn.trim().length < 4}
                className="min-h-[40px] px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {isSavingQuestion && <Loader2 size={14} className="animate-spin" />}
                <span>Save Question</span>
              </button>
            </div>
          </div>
        )}

        {/* Answer Composer or "Update my answer" toggle */}
        {myAnswer && !showComposer ? (
          <div className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/25">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 size={18} className="text-emerald-500 shrink-0" />
              <p className="text-xs font-bold text-[var(--text-primary)] truncate">
                {isSw ? 'Umeshajibu Wimbi la Leo!' : "You answered Today's Wave!"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowComposer(true)}
              className="min-h-[36px] px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-extrabold text-[var(--text-primary)] shrink-0 cursor-pointer"
            >
              {isSw ? 'Badilisha' : 'Update'}
            </button>
          </div>
        ) : (
          <form
            onSubmit={handleSubmitAnswer}
            className="p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] space-y-3"
          >
            {/* Mode Tabs: Short text | Photo | 30s Voice */}
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'text', label: isSw ? 'Maandishi' : 'Short text', icon: <Type size={16} /> },
                  { id: 'photo', label: isSw ? 'Picha' : 'Photo', icon: <Camera size={16} /> },
                  { id: 'voice', label: isSw ? 'Sauti 30s' : 'Voice 30s', icon: <Mic size={16} /> }
                ] as const
              ).map((tab) => {
                const active = answerMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setAnswerMode(tab.id);
                      setComposerError(null);
                    }}
                    className={`min-h-[42px] px-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 border transition cursor-pointer ${
                      active
                        ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-hairline)]'
                    }`}
                  >
                    {tab.icon}
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Photo Picker */}
            {answerMode === 'photo' && (
              <div className="space-y-2">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoSelected}
                  className="hidden"
                />
                {photoPreviewUrl ? (
                  <div className="relative rounded-2xl overflow-hidden bg-black/80 border border-[var(--border-hairline)]">
                    <img
                      src={photoPreviewUrl}
                      alt="Selected preview"
                      className="w-full max-h-60 object-contain mx-auto"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoFile(null);
                        URL.revokeObjectURL(photoPreviewUrl);
                        setPhotoPreviewUrl(null);
                      }}
                      className="absolute top-2 right-2 w-9 h-9 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                      aria-label="Remove photo"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="w-full min-h-[56px] rounded-2xl border-2 border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-extrabold text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Camera size={18} className="text-[var(--accent-primary)]" />
                    <span>{isSw ? 'Gusa kuchagua picha' : 'Tap to choose a photo'}</span>
                  </button>
                )}
              </div>
            )}

            {/* 30-second Voice Recorder */}
            {answerMode === 'voice' && (
              <div className="p-3 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        isRecordingVoice ? 'bg-rose-500 animate-pulse' : 'bg-[var(--accent-primary)]'
                      }`}
                    />
                    <span className="text-xs font-extrabold text-[var(--text-primary)] tabular-nums">
                      {isRecordingVoice
                        ? `${isSw ? 'Inarekodi' : 'Recording'} 0:${String(voiceSeconds).padStart(2, '0')} / 0:30`
                        : voiceBlob
                        ? `${isSw ? 'Sauti tayari' : 'Voice note ready'} (${voiceSeconds}s)`
                        : isSw
                        ? 'Rekodi hadi sekunde 30'
                        : 'Record up to 30 seconds'}
                    </span>
                  </div>

                  {isRecordingVoice ? (
                    <button
                      type="button"
                      onClick={stopVoiceNoteRecording}
                      className="min-h-[40px] px-3.5 rounded-xl bg-rose-600 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Square size={13} className="fill-white" />
                      <span>{isSw ? 'Simamisha' : 'Stop'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={startVoiceNoteRecording}
                      className="min-h-[40px] px-3.5 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Mic size={15} />
                      <span>{voiceBlob ? (isSw ? 'Rekodi tena' : 'Re-record') : isSw ? 'Anza' : 'Record'}</span>
                    </button>
                  )}
                </div>

                {voicePreviewUrl && !isRecordingVoice && (
                  <audio controls src={voicePreviewUrl} className="w-full h-10" />
                )}
              </div>
            )}

            {/* Caption / Short Text Field */}
            <div className="flex items-end gap-2">
              <textarea
                rows={answerMode === 'text' ? 2 : 1}
                maxLength={280}
                value={answerText}
                onChange={(e) => setAnswerText(e.target.value)}
                placeholder={
                  answerMode === 'text'
                    ? isSw
                      ? 'Andika jibu fupi hapa...'
                      : 'Write a short answer...'
                    : isSw
                    ? 'Ongeza maelezo mafupi (hiari)...'
                    : 'Add a short caption (optional)...'
                }
                className="flex-1 min-w-0 px-3.5 py-2.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent-primary)] resize-none"
              />
              <button
                type="submit"
                disabled={
                  isSubmittingAnswer ||
                  isRecordingVoice ||
                  (answerMode === 'text' && !answerText.trim()) ||
                  (answerMode === 'photo' && !photoFile) ||
                  (answerMode === 'voice' && !voiceBlob)
                }
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-2xl bg-[var(--accent-primary)] text-white flex items-center justify-center disabled:opacity-45 shrink-0 active:scale-95 transition cursor-pointer"
                aria-label="Post answer"
              >
                {isSubmittingAnswer ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <Send size={18} strokeWidth={2} />
                )}
              </button>
            </div>

            {composerError && (
              <p className="text-xs font-bold text-rose-500">{composerError}</p>
            )}
          </form>
        )}

        {/* Swipeable Answer Cards */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-extrabold text-[var(--text-secondary)]">
              {safeAnswers.length}{' '}
              {safeAnswers.length === 1
                ? isSw
                  ? 'jibu leo'
                  : 'answer today'
                : isSw
                ? 'majibu leo'
                : 'answers today'}
            </p>
            {safeAnswers.length > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => scrollAnswerCards(-1)}
                  className="w-9 h-9 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[var(--text-primary)] flex items-center justify-center cursor-pointer"
                  aria-label="Previous answer"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => scrollAnswerCards(1)}
                  className="w-9 h-9 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[var(--text-primary)] flex items-center justify-center cursor-pointer"
                  aria-label="Next answer"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
          </div>

          {safeAnswers.length === 0 ? (
            <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-center">
              <p className="text-xs font-bold text-[var(--text-secondary)]">
                {isSw
                  ? 'Kuwa wa kwanza kujibu Wimbi la Leo!'
                  : "Be the first to answer Today's Wave!"}
              </p>
            </div>
          ) : (
            <div
              ref={cardsScrollRef}
              className="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 no-scrollbar"
            >
              {safeAnswers.map((ans) => {
                const waUrl = buildDailyWaveWhatsAppUrl({
                  question: activeQuestionText,
                  authorName: ans.authorName,
                  answerText: ans.text,
                  answerType: ans.type
                });
                return (
                  <article
                    key={ans.uid}
                    className="snap-start shrink-0 w-[86%] sm:w-[320px] rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] p-3.5 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2.5">
                      <button
                        type="button"
                        onClick={() => openProfileSheet({ uid: ans.uid })}
                        className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-90 cursor-pointer"
                      >
                        <Avatar
                          uid={ans.uid}
                          src={ans.authorPhotoURL}
                          alt={ans.authorName}
                          fallbackName={ans.authorName}
                          size={34}
                          showStatus={false}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-extrabold text-[var(--text-primary)] truncate hover:underline">
                            {ans.authorName}
                          </p>
                          {ans.authorUsername && (
                            <p className="text-[11px] text-[var(--text-secondary)] truncate">
                              {ans.authorUsername}
                            </p>
                          )}
                        </div>
                      </button>

                      {ans.type === 'photo' && ans.mediaUrl && (
                        <div className="rounded-xl overflow-hidden bg-black/80 border border-[var(--border-hairline)]">
                          <img
                            src={ans.mediaUrl}
                            alt={`Answer by ${ans.authorName}`}
                            loading="lazy"
                            className="w-full max-h-52 object-contain mx-auto"
                          />
                        </div>
                      )}

                      {ans.type === 'voice' && ans.mediaUrl && (
                        <div className="p-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] space-y-1">
                          <span className="text-[11px] font-extrabold text-[var(--accent-primary)] flex items-center gap-1">
                            <Mic size={12} />
                            <span>
                              {isSw ? 'Ujumbe wa sauti' : 'Voice note'} ({ans.voiceDurationSec || 1}s)
                            </span>
                          </span>
                          <audio controls src={ans.mediaUrl} className="w-full h-9" />
                        </div>
                      )}

                      {ans.text && (
                        <p className="text-sm font-medium text-[var(--text-primary)] leading-relaxed break-words">
                          {ans.text}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
                      <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                        {isSw ? 'Wimbi la Leo' : "Today's Wave"}
                      </span>
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold transition"
                      >
                        <Share2 size={13} />
                        <span>WhatsApp</span>
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 3. THIS WEEK'S CHALLENGE CARD */}
      <section className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 sm:p-5 shadow-xs space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-500/25 text-amber-500 flex items-center justify-center shrink-0">
              <Trophy size={20} strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-amber-600 dark:text-amber-300">
                {isSw ? 'Shindano la Wiki Hii' : "This Week's Challenge"}
              </p>
              <h3 className="text-base sm:text-lg font-black text-[var(--text-primary)] truncate">
                {activeChallenge
                  ? activeChallenge.title || activeChallenge.theme
                  : isSw
                  ? 'Mashindano ya Wabunifu'
                  : 'Creator Challenges'}
              </h3>
            </div>
          </div>

          {challengeCountdown && !challengeCountdown.expired && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[11px] font-extrabold text-[var(--text-primary)] tabular-nums shrink-0">
              <Clock size={12} className="text-[var(--accent-primary)]" />
              <span>
                {challengeCountdown.days}d {challengeCountdown.hours}h
              </span>
            </span>
          )}
        </div>

        {activeChallenge ? (
          <>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed line-clamp-2">
              {activeChallenge.description}
            </p>
            <div className="flex items-center flex-wrap gap-2 text-xs font-bold text-[var(--text-secondary)]">
              <span className="px-2.5 py-1 rounded-lg bg-[var(--bg-subtle)] text-[var(--accent-primary)] font-extrabold">
                {activeChallenge.hashtag}
              </span>
              <span>{getChallengePrizeDisplay(activeChallenge)}</span>
            </div>

            <div className="flex items-center flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  if (onJoinChallenge) {
                    onJoinChallenge(activeChallenge);
                  } else {
                    onNavigateTab?.('trending');
                  }
                }}
                className="flex-1 min-h-[44px] px-4 rounded-2xl text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 shadow-xs active:scale-[0.98] transition cursor-pointer"
                style={{
                  background: 'linear-gradient(135deg, var(--accent-primary), var(--accent-secondary))'
                }}
              >
                <Trophy size={16} />
                <span>{isSw ? 'Weka mchango wako' : 'Post your entry'}</span>
              </button>

              <a
                href={buildChallengeEntryWhatsAppUrl({
                  challengeTitle: activeChallenge.title || activeChallenge.theme || 'Weekly Challenge',
                  hashtag: activeChallenge.hashtag,
                  excerpt: activeChallenge.description
                })}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0 transition"
              >
                <Share2 size={15} />
                <span>WhatsApp</span>
              </a>
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-[var(--text-secondary)]">
              {isSw
                ? 'Angalia mashindano yaliyopo na upige kura.'
                : 'Explore weekly challenges and vote for your favorites.'}
            </p>
            <button
              type="button"
              onClick={() => onNavigateTab?.('trending')}
              className="min-h-[44px] px-4 rounded-2xl bg-[var(--accent-primary)] text-white text-xs font-extrabold shrink-0 cursor-pointer"
            >
              {isSw ? 'Fungua' : 'Explore'}
            </button>
          </div>
        )}
      </section>

      {/* 4. MY UNREAD CHATS (MAX 3, ZERO EXTRA FIRESTORE READS) */}
      <section className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageCircle size={18} className="text-[var(--accent-primary)]" />
            <h3 className="text-sm sm:text-base font-black text-[var(--text-primary)]">
              {isSw ? 'Ujumbe Usiosomwa' : 'My Unread Chats'}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab?.('chat')}
            className="text-xs font-extrabold text-[var(--accent-primary)] inline-flex items-center gap-1 cursor-pointer"
          >
            <span>{isSw ? 'Fungua Soga' : 'Open Chat'}</span>
            <ArrowRight size={14} />
          </button>
        </div>

        {unreadChats.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)] py-1">
            {isSw
              ? 'Huna ujumbe mpya usiosomwa sasa hivi.'
              : 'No unread messages waiting right now.'}
          </p>
        ) : (
          <div className="space-y-2">
            {unreadChats.slice(0, 3).map((chat) => (
              <button
                key={chat.channelId}
                type="button"
                onClick={() => {
                  if (chat.kind === 'dm' && chat.targetUserId && onStartChat) {
                    onStartChat(chat.targetUserId);
                  } else {
                    onNavigateTab?.('chat');
                  }
                }}
                className="w-full min-h-[56px] p-2.5 rounded-2xl bg-[var(--bg-subtle)] hover:border-[var(--accent-primary)] border border-[var(--border-hairline)] flex items-center gap-3 text-left transition cursor-pointer"
              >
                <Avatar
                  uid={chat.targetUserId || chat.channelId}
                  src={chat.avatarUrl}
                  alt={chat.name}
                  fallbackName={chat.name}
                  size={40}
                  showStatus={false}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)] truncate">
                    {chat.name}
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] truncate">{chat.preview}</p>
                </div>
                <span className="min-w-[24px] h-6 px-2 rounded-full bg-[var(--accent-primary)] text-white text-[11px] font-black tabular-nums flex items-center justify-center shrink-0">
                  {chat.unreadCount > 99 ? '99+' : chat.unreadCount}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* 5. CALM "YOU'RE ALL CAUGHT UP" ENDING */}
      <section className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-6 text-center space-y-2.5">
        <div className="w-11 h-11 rounded-full bg-emerald-500/12 text-emerald-500 flex items-center justify-center mx-auto">
          <CheckCircle2 size={24} strokeWidth={2} />
        </div>
        <h3 className="text-base font-black text-[var(--text-primary)]">
          {isSw ? 'Umeshamaliza ya leo!' : "You're all caught up"}
        </h3>
        <p className="text-xs text-[var(--text-secondary)] max-w-xs mx-auto leading-relaxed">
          {isSw
            ? 'Umeona Wimbi la Leo, shindano la wiki, na ujumbe wako. Ruka kwenye Mlisho ukiwa tayari.'
            : "You've checked your streak, Today's Wave, this week's challenge, and your chats."}
        </p>
        <div className="pt-1">
          <button
            type="button"
            onClick={onSwitchToFeed}
            className="min-h-[44px] px-5 rounded-2xl bg-[var(--bg-subtle)] hover:border-[var(--accent-primary)] border border-[var(--border-hairline)] text-xs font-extrabold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition cursor-pointer"
          >
            <span>{isSw ? 'Endelea kwenye Mlisho' : 'Browse Full Feed'}</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </section>
    </div>
  );
};
