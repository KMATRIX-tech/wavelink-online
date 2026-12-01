import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { db, cleanFirestoreData, isFirestoreQuotaError, notifyQuotaExceeded } from '../firebase';
import { checkWordFilter } from '../utils/safetyFilters';
import { validateAndModerateText } from './moderationService';
import type { UserProfile } from '../types';

export type DailyWaveAnswerType = 'text' | 'photo' | 'voice';

export interface DailyWaveAnswer {
  uid: string;
  authorName: string;
  authorUsername?: string;
  authorPhotoURL?: string;
  type: DailyWaveAnswerType;
  text?: string;
  mediaUrl?: string;
  voiceDurationSec?: number;
  createdAt: string;
}

export interface DailyWaveDoc {
  dateKey: string;
  question: string;
  questionSw?: string;
  updatedBy?: string;
  updatedAt?: string;
  answersByUid: Record<string, DailyWaveAnswer>;
}

export interface UnreadChatPreviewItem {
  channelId: string;
  kind: 'dm' | 'group';
  targetUserId: string;
  name: string;
  avatarUrl: string;
  preview: string;
  unreadCount: number;
  lastMessageAt: number;
}

const DAILY_WAVE_CACHE_PREFIX = 'wavelink_today_wave_v1_';
const DAILY_WAVE_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const STREAK_CHECKIN_PREFIX = 'wavelink_streak_checkin_v1_';

interface DefaultPrompt {
  en: string;
  sw: string;
}

const DEFAULT_DAILY_PROMPTS: DefaultPrompt[] = [
  {
    en: 'What is one thing that made you smile today?',
    sw: 'Ni kitu gani kimoja kilichokufanya utabasamu leo?'
  },
  {
    en: 'Drop the song on repeat in your headphones right now.',
    sw: 'Wimbo gani unausikiliza sana leo?'
  },
  {
    en: 'Share a quick photo or note from wherever you are right now.',
    sw: 'Shiriki picha fupi au ujumbe kutoka mahali ulipo sasa hivi.'
  },
  {
    en: 'What is one goal you are pushing for this week?',
    sw: 'Lengo lako kuu wiki hii ni lipi?'
  },
  {
    en: 'Give a 10-second shoutout to someone who has your back.',
    sw: 'Mpe salamu fupi mtu anayekusaidia sana maishani.'
  },
  {
    en: 'Best meal you have had recently — photo or name it!',
    sw: 'Chakula kitamu zaidi ulichokula hivi karibuni ni kipi?'
  },
  {
    en: 'One piece of advice you would give your younger self?',
    sw: 'Ushauri mmoja ungejipa ulipokuwa mdogo ni upi?'
  },
  {
    en: 'What is a small win you celebrated this week?',
    sw: 'Ushindi mdogo ulioufurahia wiki hii ni upi?'
  },
  {
    en: 'Show us the view outside your window right now.',
    sw: 'Tuonyeshe mwonekano wa nje kutoka ulipo sasa hivi.'
  },
  {
    en: 'If you could travel anywhere this weekend, where would you go?',
    sw: 'Kama ungeweza kusafiri popote wikendi hii, ungeenda wapi?'
  },
  {
    en: 'What skill are you currently learning or improving?',
    sw: 'Ujuzi gani mpya unajifunza au kuuboresha sasa?'
  },
  {
    en: 'Name one creator or friend everyone should follow on WaveLink.',
    sw: 'Mtaje mbunifu au rafiki mmoja ambaye kila mtu anapaswa kumfuata.'
  },
  {
    en: 'Morning person or night owl — and why?',
    sw: 'Unapenda zaidi asubuhi au usiku — na kwa nini?'
  },
  {
    en: 'One word for your energy today?',
    sw: 'Neno moja linaloelezea hali yako leo?'
  }
];

export function getTodayDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getYesterdayDateKey(date: Date = new Date()): string {
  const prev = new Date(date.getTime() - 24 * 60 * 60 * 1000);
  return getTodayDateKey(prev);
}

export function getDefaultDailyQuestion(dateKey: string): DefaultPrompt {
  const numericSeed = dateKey
    .split('')
    .reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 9973, 7);
  return DEFAULT_DAILY_PROMPTS[Math.abs(numericSeed) % DEFAULT_DAILY_PROMPTS.length];
}

function createFallbackWaveDoc(dateKey: string): DailyWaveDoc {
  const prompt = getDefaultDailyQuestion(dateKey);
  return {
    dateKey,
    question: prompt.en,
    questionSw: prompt.sw,
    answersByUid: {}
  };
}

function readCachedWave(dateKey: string): DailyWaveDoc | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${DAILY_WAVE_CACHE_PREFIX}${dateKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.data) return null;
    if (Date.now() - Number(parsed.cachedAt || 0) > DAILY_WAVE_CACHE_TTL_MS) {
      return null;
    }
    return parsed.data as DailyWaveDoc;
  } catch {
    return null;
  }
}

function writeCachedWave(dateKey: string, data: DailyWaveDoc): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(
      `${DAILY_WAVE_CACHE_PREFIX}${dateKey}`,
      JSON.stringify({ cachedAt: Date.now(), data })
    );
  } catch {
    // ignore storage quota errors
  }
}

export function invalidateTodayWaveCache(dateKey?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const key = dateKey || getTodayDateKey();
    localStorage.removeItem(`${DAILY_WAVE_CACHE_PREFIX}${key}`);
  } catch {
    // ignore
  }
}

/**
 * Fetches Today's Wave using AT MOST ONE single getDoc read (cached 5 minutes in localStorage).
 * Uses ZERO real-time listeners and ZERO collection queries.
 */
export async function fetchTodayWaveCached(forceRefresh = false): Promise<{
  doc: DailyWaveDoc;
  existsInFirestore: boolean;
}> {
  const dateKey = getTodayDateKey();
  if (!forceRefresh) {
    const cached = readCachedWave(dateKey);
    if (cached) {
      return { doc: cached, existsInFirestore: Boolean(cached.updatedAt) };
    }
  }

  try {
    const snap = await getDoc(doc(db, 'daily_waves', dateKey));
    if (!snap.exists()) {
      const fallback = createFallbackWaveDoc(dateKey);
      writeCachedWave(dateKey, fallback);
      return { doc: fallback, existsInFirestore: false };
    }
    const raw = snap.data() as Partial<DailyWaveDoc>;
    const prompt = getDefaultDailyQuestion(dateKey);
    const normalized: DailyWaveDoc = {
      dateKey,
      question:
        typeof raw.question === 'string' && raw.question.trim().length > 0
          ? raw.question.trim()
          : prompt.en,
      questionSw:
        typeof raw.questionSw === 'string' && raw.questionSw.trim().length > 0
          ? raw.questionSw.trim()
          : prompt.sw,
      updatedBy: raw.updatedBy,
      updatedAt: raw.updatedAt || new Date().toISOString(),
      answersByUid:
        raw.answersByUid && typeof raw.answersByUid === 'object' ? raw.answersByUid : {}
    };
    writeCachedWave(dateKey, normalized);
    return { doc: normalized, existsInFirestore: true };
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      notifyQuotaExceeded('daily_waves/get');
    }
    const fallback = readCachedWave(dateKey) || createFallbackWaveDoc(dateKey);
    return { doc: fallback, existsInFirestore: false };
  }
}

/**
 * Admin-only update for today's daily wave prompt.
 */
export async function saveAdminDailyQuestion(params: {
  dateKey?: string;
  question: string;
  questionSw?: string;
  adminUid: string;
}): Promise<DailyWaveDoc> {
  const dateKey = params.dateKey || getTodayDateKey();
  const cleanQuestion = params.question.trim().slice(0, 220);
  const cleanQuestionSw = (params.questionSw || '').trim().slice(0, 220);
  if (cleanQuestion.length < 4) {
    throw new Error('Question must be at least 4 characters long.');
  }

  const ref = doc(db, 'daily_waves', dateKey);
  const nowIso = new Date().toISOString();
  await setDoc(
    ref,
    cleanFirestoreData({
      dateKey,
      question: cleanQuestion,
      ...(cleanQuestionSw ? { questionSw: cleanQuestionSw } : {}),
      updatedBy: params.adminUid,
      updatedAt: nowIso
    }),
    { merge: true }
  );
  invalidateTodayWaveCache(dateKey);
  const fresh = await fetchTodayWaveCached(true);
  return fresh.doc;
}

/**
 * Submits or updates the current user's answer for Today's Wave.
 * Filters bad language before writing and writes strictly to `answersByUid.{uid}`.
 */
export async function submitDailyWaveAnswer(params: {
  dateKey?: string;
  currentDoc: DailyWaveDoc;
  existsInFirestore: boolean;
  answer: DailyWaveAnswer;
}): Promise<DailyWaveDoc> {
  const dateKey = params.dateKey || getTodayDateKey();
  const cleanText = (params.answer.text || '').trim().slice(0, 280);

  if (params.answer.type === 'text' && cleanText.length < 1) {
    throw new Error('Please write a short answer first.');
  }
  if ((params.answer.type === 'photo' || params.answer.type === 'voice') && !params.answer.mediaUrl) {
    throw new Error('Please attach your media before posting.');
  }

  // Bad-language filter before saving
  if (cleanText) {
    const wordCheck = checkWordFilter(cleanText);
    if (wordCheck.blocked) {
      throw new Error('Please keep Today’s Wave friendly — offensive words are not allowed.');
    }
    const mod = await validateAndModerateText({
      text: cleanText,
      contentType: 'comment',
      authorId: params.answer.uid,
      authorName: params.answer.authorName,
      targetId: `daily_wave_${dateKey}`
    });
    if (!mod.allowed) {
      throw new Error(mod.reason || 'Your answer was blocked by WaveLink community safety filters.');
    }
  }

  const sanitizedAnswer: DailyWaveAnswer = cleanFirestoreData({
    uid: params.answer.uid,
    authorName: (params.answer.authorName || 'Waver').trim().slice(0, 80),
    authorUsername: (params.answer.authorUsername || '').trim().slice(0, 40),
    authorPhotoURL: (params.answer.authorPhotoURL || '').trim().slice(0, 1000),
    type: params.answer.type,
    text: cleanText,
    mediaUrl: params.answer.mediaUrl ? params.answer.mediaUrl.trim().slice(0, 1000) : '',
    voiceDurationSec:
      params.answer.type === 'voice'
        ? Math.max(1, Math.min(30, Math.round(params.answer.voiceDurationSec || 1)))
        : 0,
    createdAt: new Date().toISOString()
  });

  const ref = doc(db, 'daily_waves', dateKey);
  const nowIso = new Date().toISOString();

  if (params.existsInFirestore) {
    await updateDoc(ref, {
      [`answersByUid.${sanitizedAnswer.uid}`]: sanitizedAnswer,
      updatedAt: nowIso
    });
  } else {
    const prompt = getDefaultDailyQuestion(dateKey);
    await setDoc(
      ref,
      cleanFirestoreData({
        dateKey,
        question: params.currentDoc.question || prompt.en,
        questionSw: params.currentDoc.questionSw || prompt.sw,
        answersByUid: {
          [sanitizedAnswer.uid]: sanitizedAnswer
        },
        updatedAt: nowIso
      })
    );
  }

  const nextDoc: DailyWaveDoc = {
    ...params.currentDoc,
    updatedAt: nowIso,
    answersByUid: {
      ...(params.currentDoc.answersByUid || {}),
      [sanitizedAnswer.uid]: sanitizedAnswer
    }
  };
  writeCachedWave(dateKey, nextDoc);
  return nextDoc;
}

/**
 * Filters bad language defensively on read as well so Today's Wave stays safe.
 */
export function getSafeDailyWaveAnswers(waveDoc: DailyWaveDoc): DailyWaveAnswer[] {
  const entries = Object.values(waveDoc.answersByUid || {});
  return entries
    .filter((a) => {
      if (!a || !a.uid) return false;
      if (a.text && checkWordFilter(a.text).blocked) return false;
      return true;
    })
    .sort((a, b) => {
      const ta = new Date(a.createdAt || 0).getTime();
      const tb = new Date(b.createdAt || 0).getTime();
      return tb - ta;
    });
}

/**
 * Updates daily streak once per calendar day on own userProfile (0 extra Firestore reads).
 */
export async function recordDailyStreakCheckIn(
  uid: string,
  userProfile: UserProfile | null,
  updateUserProfile?: (data: Partial<UserProfile>) => Promise<void>
): Promise<{ streak: number; checkedInToday: boolean }> {
  const todayKey = getTodayDateKey();
  const existingStreak = Math.max(
    1,
    Number(userProfile?.loginStreak || userProfile?.streak || 1)
  );
  if (!uid || !userProfile || typeof window === 'undefined') {
    return { streak: existingStreak, checkedInToday: true };
  }

  const storageKey = `${STREAK_CHECKIN_PREFIX}${uid}`;
  const lastLocalCheckIn = localStorage.getItem(storageKey);
  if (lastLocalCheckIn === todayKey || userProfile.lastDailyRewardDate === todayKey) {
    localStorage.setItem(storageKey, todayKey);
    return { streak: existingStreak, checkedInToday: true };
  }

  const yesterdayKey = getYesterdayDateKey();
  const prevDate = userProfile.lastDailyRewardDate || lastLocalCheckIn || '';
  const nextStreak = prevDate === yesterdayKey ? existingStreak + 1 : 1;
  const longestStreak = Math.max(Number(userProfile.longestStreak || 0), nextStreak);

  localStorage.setItem(storageKey, todayKey);

  if (updateUserProfile) {
    try {
      await updateUserProfile({
        loginStreak: nextStreak,
        streak: nextStreak,
        longestStreak,
        lastDailyRewardDate: todayKey
      });
    } catch {
      // non-fatal — keep local check-in intact
    }
  }

  return { streak: nextStreak, checkedInToday: true };
}

/**
 * Reads up to 3 unread chats cached locally by ChatChannelsView (ZERO Firestore reads).
 */
export function loadCachedUnreadChatsPreview(uid?: string): UnreadChatPreviewItem[] {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`wavelink_unread_chats_preview_v1_${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.items)) return [];
    return (parsed.items as UnreadChatPreviewItem[])
      .filter((item) => item && item.unreadCount > 0)
      .slice(0, 3);
  } catch {
    return [];
  }
}
