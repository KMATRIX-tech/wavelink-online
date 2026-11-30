import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, sanitizeAvatarUrlForFirestore } from '../firebase';
import {
  ChallengeEligibility,
  ChallengeEntry,
  ChallengeHostLog,
  ChallengeParticipant,
  ChallengeStatus,
  ChallengeWinner,
  ChallengeWinnerMode,
  CreatorChallenge,
  CustomBadge,
} from '../types';
import { BADGE_BY_ID } from '../config/progressionConfig';
import { fetchLatestAdminUpdates } from './adminUpdatesService';

const CHALLENGES_CACHE_KEY = 'wavelink_challenges_cache_v3';
const BADGES_CACHE_KEY = 'wavelink_custom_badges_cache_v1';
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes — avoids redundant Firestore reads

let challengesMemCache: { data: CreatorChallenge[]; fetchedAt: number } | null = null;
let challengesInflight: Promise<CreatorChallenge[]> | null = null;

let badgesMemCache: { data: CustomBadge[]; fetchedAt: number } | null = null;
let badgesInflight: Promise<CustomBadge[]> | null = null;

export interface UnifiedBadgeMeta {
  id: string;
  name: string;
  description: string;
  color: string;
  iconName: string;
  imageUrl?: string;
  rarity?: string;
  isCustom: boolean;
  challengeId?: string | null;
  challengeTitle?: string | null;
}

export const CURATED_BADGE_ICON_KEYS = [
  'trophy',
  'crown',
  'flame',
  'star',
  'sparkles',
  'award',
  'medal',
  'zap',
  'music',
  'camera',
  'video',
  'heart',
  'shield',
  'gem',
  'rocket',
  'palette',
  'globe',
  'compass',
  'sun',
  'feather',
] as const;

export const CURATED_BADGE_COLORS = [
  '#8b5cf6',
  '#ec4899',
  '#f59e0b',
  '#10b981',
  '#06b6d4',
  '#3b82f6',
  '#ef4444',
  '#f97316',
];

async function getAuthHeaders(): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken().catch(() => null);
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function readLocalCache<T>(key: string): { data: T[]; fetchedAt: number } | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.data) || typeof parsed?.fetchedAt !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeLocalCache<T>(key: string, data: T[]) {
  try {
    localStorage.setItem(key, JSON.stringify({ data, fetchedAt: Date.now() }));
  } catch {
    // ignore storage quota
  }
}

export function invalidateChallengesCache() {
  challengesMemCache = null;
  try {
    localStorage.removeItem(CHALLENGES_CACHE_KEY);
  } catch {
    // ignore
  }
}

export function invalidateCustomBadgesCache() {
  badgesMemCache = null;
  try {
    localStorage.removeItem(BADGES_CACHE_KEY);
  } catch {
    // ignore
  }
}

export function getChallengeNormalizedStatus(
  challenge: CreatorChallenge | null | undefined
): 'upcoming' | 'open' | 'voting' | 'ended' | 'cancelled' {
  if (!challenge) return 'ended';
  const raw = String(challenge.status || 'open').toLowerCase();
  if (raw === 'cancelled') return 'cancelled';
  if (raw === 'ended' || raw === 'completed') return 'ended';
  const now = Date.now();
  const startMs =
    challenge.startDateMs ||
    (challenge.startDate ? new Date(challenge.startDate).getTime() : 0);
  const endMs =
    challenge.endDateMs ||
    (challenge.endDate || challenge.deadline
      ? new Date(challenge.endDate || challenge.deadline).getTime()
      : 0);

  if (raw === 'voting') return 'voting';
  if (startMs > now + 60 * 1000) return 'upcoming';
  if (endMs > 0 && now >= endMs) {
    const hasWinners =
      (Array.isArray(challenge.winners) && challenge.winners.length > 0) ||
      Boolean(challenge.winnerUserId);
    return hasWinners ? 'ended' : 'ended';
  }
  return 'open';
}

/**
 * Fetch challenges with aggressive memory + localStorage caching (5 min TTL, 0 real-time listeners).
 */
export async function fetchChallengesCached(forceRefresh = false): Promise<CreatorChallenge[]> {
  const now = Date.now();
  if (!forceRefresh && challengesMemCache && now - challengesMemCache.fetchedAt < CACHE_TTL_MS) {
    return challengesMemCache.data;
  }
  if (!forceRefresh) {
    const ls = readLocalCache<CreatorChallenge>(CHALLENGES_CACHE_KEY);
    if (ls && now - ls.fetchedAt < CACHE_TTL_MS) {
      challengesMemCache = ls;
      return ls.data;
    }
  }
  if (challengesInflight && !forceRefresh) return challengesInflight;

  challengesInflight = (async () => {
    try {
      const q = query(collection(db, 'challenges'), orderBy('createdAt', 'desc'), limit(24));
      const snap = await getDocs(q).catch(() => getDocs(query(collection(db, 'challenges'), limit(24))));
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() } as CreatorChallenge))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      challengesMemCache = { data: list, fetchedAt: Date.now() };
      writeLocalCache(CHALLENGES_CACHE_KEY, list);
      return list;
    } catch {
      const fallback = readLocalCache<CreatorChallenge>(CHALLENGES_CACHE_KEY);
      return fallback?.data || [];
    } finally {
      challengesInflight = null;
    }
  })();

  return challengesInflight;
}

export function getActiveChallengeFromList(challenges: CreatorChallenge[]): CreatorChallenge | null {
  const open = challenges.find((c) => {
    const st = getChallengeNormalizedStatus(c);
    return st === 'open' || st === 'voting';
  });
  if (open) return open;
  const upcoming = challenges.find((c) => getChallengeNormalizedStatus(c) === 'upcoming');
  return upcoming || null;
}

export function isChallengeExpired(challenge: CreatorChallenge): boolean {
  const st = getChallengeNormalizedStatus(challenge);
  return st === 'ended' || st === 'cancelled';
}

/**
 * Fetch custom badges once per 5-minute window (bounded limit(50), 0 listeners).
 */
export async function fetchCustomBadgesCached(forceRefresh = false): Promise<CustomBadge[]> {
  const now = Date.now();
  if (!forceRefresh && badgesMemCache && now - badgesMemCache.fetchedAt < CACHE_TTL_MS) {
    return badgesMemCache.data;
  }
  if (!forceRefresh) {
    const ls = readLocalCache<CustomBadge>(BADGES_CACHE_KEY);
    if (ls && now - ls.fetchedAt < CACHE_TTL_MS) {
      badgesMemCache = ls;
      return ls.data;
    }
  }
  if (badgesInflight && !forceRefresh) return badgesInflight;

  badgesInflight = (async () => {
    try {
      const snap = await getDocs(query(collection(db, 'badges'), limit(50)));
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() } as CustomBadge))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      badgesMemCache = { data: list, fetchedAt: Date.now() };
      writeLocalCache(BADGES_CACHE_KEY, list);
      return list;
    } catch {
      const fallback = readLocalCache<CustomBadge>(BADGES_CACHE_KEY);
      return fallback?.data || [];
    } finally {
      badgesInflight = null;
    }
  })();

  return badgesInflight;
}

/**
 * Synchronous read from memory / localStorage cache for zero-read inline badge rendering
 * on posts, comments, and profile headers.
 */
export function getCachedCustomBadgesSync(): CustomBadge[] {
  if (badgesMemCache) return badgesMemCache.data;
  const ls = readLocalCache<CustomBadge>(BADGES_CACHE_KEY);
  if (ls) {
    badgesMemCache = ls;
    return ls.data;
  }
  return [];
}

/**
 * Resolve any badgeId (custom Firestore badge OR built-in progression badge) synchronously with 0 Firestore reads.
 */
export function resolveUnifiedBadge(
  badgeId: string | null | undefined,
  customBadgesOverride?: CustomBadge[]
): UnifiedBadgeMeta | null {
  if (!badgeId) return null;
  const customList = customBadgesOverride || getCachedCustomBadgesSync();
  const custom = customList.find((b) => b.id === badgeId);
  if (custom) {
    return {
      id: custom.id,
      name: custom.name,
      description: custom.description || 'Awarded by WaveLink',
      color: custom.color || '#8b5cf6',
      iconName: custom.iconName || 'trophy',
      imageUrl: custom.imageUrl || undefined,
      rarity: 'epic',
      isCustom: true,
      challengeId: custom.challengeId || null,
      challengeTitle: custom.challengeTitle || null,
    };
  }

  const builtIn = BADGE_BY_ID[badgeId];
  if (builtIn) {
    const rarityColor: Record<string, string> = {
      common: '#38bdf8',
      rare: '#a855f7',
      epic: '#ec4899',
      legendary: '#f59e0b',
    };
    return {
      id: builtIn.id,
      name: builtIn.name,
      description: builtIn.description,
      color: rarityColor[builtIn.rarity] || '#8b5cf6',
      iconName: builtIn.icon || 'award',
      rarity: builtIn.rarity,
      isCustom: false,
    };
  }

  return null;
}

export function formatCountdownParts(endDateIso?: string): {
  expired: boolean;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  compact: string;
} {
  if (!endDateIso) {
    return { expired: false, days: 0, hours: 0, minutes: 0, seconds: 0, compact: 'Open' };
  }
  const diff = new Date(endDateIso).getTime() - Date.now();
  if (Number.isNaN(diff) || diff <= 0) {
    return { expired: true, days: 0, hours: 0, minutes: 0, seconds: 0, compact: 'Ended' };
  }
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
  const minutes = Math.floor((diff / (1000 * 60)) % 60);
  const seconds = Math.floor((diff / 1000) % 60);
  const compact = days > 0 ? `Ends in ${days}d ${hours}h` : `Ends in ${hours}h ${minutes}m`;
  return { expired: false, days, hours, minutes, seconds, compact };
}

export function getChallengePrizeDisplay(
  challenge: CreatorChallenge | null | undefined,
  customBadges?: CustomBadge[]
): string {
  if (!challenge) return 'Winner Badge';
  if (challenge.prizeLabel && challenge.prizeLabel.trim()) {
    return challenge.prizeLabel.trim();
  }
  const pts = Number(challenge.prizePoints || 0);
  const badgeMeta = resolveUnifiedBadge(challenge.badgeId || 'weekly_winner', customBadges);
  const badgeName = badgeMeta?.name || 'Challenge Champion Badge';
  if (pts > 0 && challenge.badgeId) {
    return `${pts.toLocaleString()} WavePoints + ${badgeName}`;
  }
  if (pts > 0) {
    return `${pts.toLocaleString()} WavePoints`;
  }
  return badgeName;
}

// ---------- CLIENT-SIDE FIRESTORE MUTATIONS & PAGINATED READS ----------
// Governed by firestore.rules (works seamlessly on Starter Tier & Blaze without server adminDb IAM errors)

const OWNER_EMAIL = 'keylanmbilinyi5@gmail.com';

function ensureHttpsLinkOrEmpty(url: unknown, fallback = ''): string {
  if (typeof url !== 'string') return fallback;
  const trimmed = url.trim();
  if (trimmed.startsWith('https://')) return trimmed;
  return fallback;
}

async function appendClientHostLog(
  challengeId: string,
  action: ChallengeHostLog['action'],
  details: string,
  extra?: { targetUid?: string; targetEntryId?: string }
): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  try {
    const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const logRecord: Record<string, any> = {
      id: logId,
      challengeId,
      action,
      actorUid: user.uid,
      actorName: user.displayName || user.email?.split('@')[0] || 'Admin',
      details,
      createdAt: new Date().toISOString(),
    };
    if (extra?.targetUid) logRecord.targetUid = extra.targetUid;
    if (extra?.targetEntryId) logRecord.targetEntryId = extra.targetEntryId;
    await setDoc(doc(db, 'challenges', challengeId, 'hostLogs', logId), logRecord);
  } catch (err) {
    console.warn('[WaveLink Challenge HostLog non-fatal warning]:', err);
  }
}

export async function saveChallenge(payload: {
  id?: string;
  title: string;
  hashtag: string;
  description: string;
  rules?: string;
  type: 'photo' | 'video' | 'text' | 'any';
  coverImageUrl?: string;
  startDate?: string;
  endDate?: string;
  maxEntriesPerUser?: number | null;
  whoCanJoin?: ChallengeEligibility;
  winnerSelectionMode?: ChallengeWinnerMode;
  prizeType?: 'points' | 'badge' | 'both';
  prizePoints?: number;
  prizeLabel?: string;
  badgeId?: string | null;
  notifyFollowers?: boolean;
  status?: ChallengeStatus;
}): Promise<CreatorChallenge> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to create or edit a challenge.');
  }

  const rawTitle = String(payload.title || '').trim();
  const rawDescription = String(payload.description || '').trim();
  const rawRules = String(payload.rules ?? rawDescription).trim();
  if (!rawTitle || !rawDescription) {
    throw new Error('Challenge title and short rules are required.');
  }

  let hashtag = String(payload.hashtag || '').trim();
  if (!hashtag) {
    const slug = rawTitle.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20) || 'WaveChallenge';
    hashtag = `#${slug}`;
  } else if (!hashtag.startsWith('#')) {
    hashtag = `#${hashtag.replace(/^#+/, '')}`;
  }

  const now = new Date();
  const startDateIso = payload.startDate
    ? new Date(payload.startDate).toISOString()
    : now.toISOString();
  const endDateIso = payload.endDate
    ? new Date(payload.endDate).toISOString()
    : new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const startMs = new Date(startDateIso).getTime();
  const endMs = new Date(endDateIso).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    throw new Error('End date must be after start date.');
  }

  const validType: 'photo' | 'video' | 'text' | 'any' = ['photo', 'video', 'text', 'any'].includes(
    payload.type
  )
    ? payload.type
    : 'any';
  const validEligibility: ChallengeEligibility = ['everyone', 'followers', 'country'].includes(
    String(payload.whoCanJoin)
  )
    ? (payload.whoCanJoin as ChallengeEligibility)
    : 'everyone';
  const validWinnerMode: ChallengeWinnerMode = ['most_votes', 'host_pick', 'random_draw'].includes(
    String(payload.winnerSelectionMode)
  )
    ? (payload.winnerSelectionMode as ChallengeWinnerMode)
    : 'most_votes';

  const maxEntries =
    payload.maxEntriesPerUser === null || payload.maxEntriesPerUser === 0
      ? null
      : Math.max(1, Math.min(50, Number(payload.maxEntriesPerUser || 1)));

  const challengeId =
    payload.id && String(payload.id).trim()
      ? String(payload.id).trim()
      : `chal_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const challengeRef = doc(db, 'challenges', challengeId);
  const existingSnap = await getDoc(challengeRef).catch(() => null);
  const existing = existingSnap && existingSnap.exists() ? (existingSnap.data() as Record<string, any>) : null;

  const computedStatus: ChallengeStatus =
    payload.status ||
    (startMs > Date.now() + 60 * 1000
      ? 'upcoming'
      : endMs <= Date.now()
      ? 'ended'
      : 'open');

  const safeCoverUrl = ensureHttpsLinkOrEmpty(
    payload.coverImageUrl,
    existing?.coverImageUrl ||
      'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=1200&q=80'
  );

  const safeCreatorPhoto = sanitizeAvatarUrlForFirestore(
    user.photoURL,
    user.uid
  );

  const prizePoints = Math.max(0, Number(payload.prizePoints ?? existing?.prizePoints ?? 500));
  const prizeType: 'points' | 'badge' | 'both' =
    payload.prizeType || (prizePoints > 0 && payload.badgeId ? 'both' : prizePoints > 0 ? 'points' : 'badge');

  const challengeData: CreatorChallenge = {
    id: challengeId,
    title: rawTitle,
    description: rawDescription,
    rules: rawRules,
    hashtag,
    rewardPoints: prizePoints,
    prizePoints,
    prizeType,
    prizeLabel:
      typeof payload.prizeLabel === 'string' && payload.prizeLabel.trim()
        ? payload.prizeLabel.trim()
        : existing?.prizeLabel || `${prizePoints.toLocaleString()} WavePoints`,
    type: validType,
    coverImageUrl: safeCoverUrl,
    startDate: startDateIso,
    endDate: endDateIso,
    deadline: endDateIso,
    startDateMs: startMs,
    endDateMs: endMs,
    status: computedStatus,
    maxEntriesPerUser: maxEntries,
    whoCanJoin: validEligibility,
    winnerSelectionMode: validWinnerMode,
    notifyFollowers: Boolean(payload.notifyFollowers ?? existing?.notifyFollowers ?? false),
    badgeId: payload.badgeId || existing?.badgeId || 'weekly_winner',
    participantsCount: Number(existing?.participantsCount || 0),
    entriesCount: Number(existing?.entriesCount || 0),
    votesCount: Number(existing?.votesCount || 0),
    joinsByDay: existing?.joinsByDay || {},
    createdBy: existing?.createdBy || user.uid,
    creatorId: existing?.creatorId || user.uid,
    creatorName: existing?.creatorName || user.displayName || 'WaveLink Host',
    creatorPhoto: ensureHttpsLinkOrEmpty(existing?.creatorPhoto, safeCreatorPhoto),
    createdAt: existing?.createdAt || now.toISOString(),
    updatedAt: now.toISOString(),
    ...(existing?.winners ? { winners: existing.winners } : {}),
    ...(existing?.winnerUserId ? { winnerUserId: existing.winnerUserId } : {}),
    ...(existing?.winnerName ? { winnerName: existing.winnerName } : {}),
    ...(existing?.winnerUsername ? { winnerUsername: existing.winnerUsername } : {}),
    ...(existing?.winnerPhotoURL ? { winnerPhotoURL: existing.winnerPhotoURL } : {}),
    ...(existing?.winnerPostId ? { winnerPostId: existing.winnerPostId } : {}),
    ...(existing?.randomRedrawUsed ? { randomRedrawUsed: existing.randomRedrawUsed } : {}),
  };

  await setDoc(challengeRef, challengeData, { merge: true });

  await appendClientHostLog(
    challengeId,
    existing ? 'edited' : 'created',
    `${existing ? 'Updated' : 'Created'} challenge "${rawTitle}" (${hashtag}).`
  );

  invalidateChallengesCache();
  return challengeData;
}

export async function joinChallenge(
  challengeId: string,
  userMeta?: { displayName?: string; username?: string; photoURL?: string }
): Promise<{ alreadyJoined: boolean; participant: ChallengeParticipant }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to join this challenge.');
  }

  const challengeRef = doc(db, 'challenges', challengeId);
  const challengeSnap = await getDoc(challengeRef);
  if (!challengeSnap.exists()) {
    throw new Error('Challenge not found.');
  }
  const challenge = { id: challengeSnap.id, ...challengeSnap.data() } as CreatorChallenge;
  const normStatus = getChallengeNormalizedStatus(challenge);
  if (normStatus === 'ended' || normStatus === 'cancelled') {
    throw new Error('This challenge has already ended.');
  }

  const participantRef = doc(db, 'challenges', challengeId, 'participants', user.uid);
  const participantSnap = await getDoc(participantRef);
  if (participantSnap.exists()) {
    try {
      localStorage.setItem(`wavelink_joined_challenge_${user.uid}_${challengeId}`, '1');
      window.dispatchEvent(new CustomEvent('wavelink:challenge-joined', { detail: { challengeId } }));
    } catch {
      // ignore
    }
    return {
      alreadyJoined: true,
      participant: { uid: user.uid, ...participantSnap.data() } as ChallengeParticipant,
    };
  }

  const nowIso = new Date().toISOString();
  const dayKey = nowIso.slice(0, 10);
  const safePhoto = sanitizeAvatarUrlForFirestore(
    userMeta?.photoURL || user.photoURL,
    user.uid
  );

  const participantData: ChallengeParticipant = {
    uid: user.uid,
    challengeId,
    displayName: String(userMeta?.displayName || user.displayName || 'Creator').trim(),
    username: String(userMeta?.username || user.email?.split('@')[0] || 'creator').trim(),
    photoURL: safePhoto,
    postCount: 0,
    likesTotal: 0,
    votesTotal: 0,
    joinedAt: nowIso,
    lastPostAt: nowIso,
    entryPostIds: [],
  };

  await setDoc(participantRef, participantData);

  try {
    localStorage.setItem(`wavelink_joined_challenge_${user.uid}_${challengeId}`, '1');
    window.dispatchEvent(new CustomEvent('wavelink:challenge-joined', { detail: { challengeId } }));
  } catch {
    // ignore
  }

  const joinsByDay = { ...(challenge.joinsByDay || {}) };
  joinsByDay[dayKey] = Number(joinsByDay[dayKey] || 0) + 1;
  await updateDoc(challengeRef, {
    participantsCount: increment(1),
    joinsByDay,
    updatedAt: nowIso,
  }).catch(() => {});

  invalidateChallengesCache();
  return { alreadyJoined: false, participant: participantData };
}

export async function fetchChallengeEntriesPage(
  challengeId: string,
  options: { sortBy?: 'votes' | 'newest'; offset?: number; limit?: number } = {}
): Promise<{
  challenge?: CreatorChallenge;
  entries: ChallengeEntry[];
  hasMore: boolean;
  nextOffset: number;
  myParticipant: ChallengeParticipant | null;
  myVotedEntryIds: string[];
}> {
  const sortBy = options.sortBy || 'votes';
  const offset = Math.max(0, Number(options.offset || 0));
  const pageSize = Math.min(24, Math.max(1, Number(options.limit || 12)));

  const challengeRef = doc(db, 'challenges', challengeId);
  const challengeSnap = await getDoc(challengeRef);
  const challenge = challengeSnap.exists()
    ? ({ id: challengeSnap.id, ...challengeSnap.data() } as CreatorChallenge)
    : undefined;

  const entriesCol = collection(db, 'challenges', challengeId, 'entries');
  const fetchLimit = Math.min(100, offset + pageSize + 12);
  const entriesSnap = await getDocs(query(entriesCol, limit(fetchLimit)));

  const allEntries = entriesSnap.docs
    .map((d) => ({ ...d.data(), postId: d.id, id: d.id } as ChallengeEntry))
    .filter((e) => !e.disqualified);

  allEntries.sort((a, b) => {
    if (sortBy === 'newest') {
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    }
    const vDiff = Number(b.votesCount ?? b.likesCount ?? 0) - Number(a.votesCount ?? a.likesCount ?? 0);
    if (vDiff !== 0) return vDiff;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });

  const sliced = allEntries.slice(offset, offset + pageSize);
  const hasMore = allEntries.length > offset + pageSize;

  let myParticipant: ChallengeParticipant | null = null;
  const myVotedEntryIds: string[] = [];
  const currentUid = auth.currentUser?.uid;

  if (currentUid) {
    const partSnap = await getDoc(
      doc(db, 'challenges', challengeId, 'participants', currentUid)
    ).catch(() => null);
    if (partSnap && partSnap.exists()) {
      myParticipant = { uid: currentUid, ...partSnap.data() } as ChallengeParticipant;
    }

    await Promise.all(
      sliced.map(async (entry) => {
        const entryKey = entry.id || entry.postId;
        if (!entryKey) return;
        const voteSnap = await getDoc(
          doc(db, 'challenges', challengeId, 'entries', entryKey, 'votes', currentUid)
        ).catch(() => null);
        if (voteSnap && voteSnap.exists()) {
          myVotedEntryIds.push(entryKey);
        }
      })
    );
  }

  return {
    challenge,
    entries: sliced,
    hasMore,
    nextOffset: offset + sliced.length,
    myParticipant,
    myVotedEntryIds,
  };
}

export async function voteOnChallengeEntry(
  challengeId: string,
  entryId: string
): Promise<{ entryId: string; votesCount: number; authorName: string }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to vote on entries.');
  }

  const challengeRef = doc(db, 'challenges', challengeId);
  const entryRef = doc(db, 'challenges', challengeId, 'entries', entryId);
  const voteRef = doc(db, 'challenges', challengeId, 'entries', entryId, 'votes', user.uid);

  const [challengeSnap, entrySnap, existingVoteSnap] = await Promise.all([
    getDoc(challengeRef),
    getDoc(entryRef),
    getDoc(voteRef),
  ]);

  if (!challengeSnap.exists()) {
    throw new Error('Challenge not found.');
  }
  const challenge = { id: challengeSnap.id, ...challengeSnap.data() } as CreatorChallenge;
  const normStatus = getChallengeNormalizedStatus(challenge);
  if (normStatus === 'ended' || normStatus === 'cancelled') {
    throw new Error('Voting has closed for this challenge.');
  }

  if (!entrySnap.exists()) {
    throw new Error('Entry not found.');
  }
  const entry = entrySnap.data() as ChallengeEntry;
  if (entry.disqualified) {
    throw new Error('This entry is no longer eligible for voting.');
  }
  if (entry.uid === user.uid) {
    throw new Error("You can't vote on your own entry.");
  }
  if (existingVoteSnap.exists()) {
    throw new Error('You already voted for this entry.');
  }

  const nowIso = new Date().toISOString();
  const nextVotes = Number(entry.votesCount ?? entry.likesCount ?? 0) + 1;

  const batch = writeBatch(db);
  batch.set(voteRef, {
    voterUid: user.uid,
    uid: user.uid,
    entryOwnerUid: String(entry.uid || ''),
    entryId,
    challengeId,
    createdAt: nowIso,
  });
  batch.update(entryRef, {
    votesCount: increment(1),
    likesCount: increment(1),
    updatedAt: nowIso,
  });
  batch.update(challengeRef, {
    votesCount: increment(1),
    updatedAt: nowIso,
  });

  if (entry.uid && entry.uid !== user.uid) {
    const participantRef = doc(db, 'challenges', challengeId, 'participants', entry.uid);
    const partSnap = await getDoc(participantRef).catch(() => null);
    if (partSnap && partSnap.exists()) {
      batch.update(participantRef, {
        votesTotal: increment(1),
        likesTotal: increment(1),
        updatedAt: nowIso,
      });
    }
  }

  try {
    await batch.commit();
  } catch (err: any) {
    console.error('[WaveLink Challenges] Vote write failed:', {
      challengeId,
      entryId,
      voterUid: user.uid,
      entryOwnerUid: entry.uid || '',
      code: err?.code,
      message: err?.message,
    });
    if (err?.code === 'permission-denied') {
      throw new Error('Could not record your vote due to permissions. Please refresh and try again.');
    }
    throw err;
  }
  invalidateChallengesCache();

  return {
    entryId,
    votesCount: nextVotes,
    authorName: String(entry.authorName || 'Creator'),
  };
}

export async function reportChallengeEntry(
  challengeId: string,
  entryId: string,
  reason: string
): Promise<{ alreadyReported?: boolean; reportsCount?: number }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to report an entry.');
  }
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    throw new Error('Please provide a short reason for the report.');
  }

  const reportRef = doc(db, 'challenges', challengeId, 'entries', entryId, 'reports', user.uid);
  const existing = await getDoc(reportRef);
  if (existing.exists()) {
    return { alreadyReported: true };
  }

  const entryRef = doc(db, 'challenges', challengeId, 'entries', entryId);
  const entrySnap = await getDoc(entryRef);
  if (!entrySnap.exists()) {
    throw new Error('Entry not found.');
  }

  const nowIso = new Date().toISOString();
  await setDoc(reportRef, {
    uid: user.uid,
    entryId,
    challengeId,
    reason: cleanReason.slice(0, 400),
    createdAt: nowIso,
  });

  const nextReports = Number(entrySnap.data()?.reportsCount || 0) + 1;
  await updateDoc(entryRef, {
    reportsCount: increment(1),
  }).catch(() => {});

  return { alreadyReported: false, reportsCount: nextReports };
}

export async function disqualifyChallengeEntryOrParticipant(
  challengeId: string,
  payload: { targetUid?: string; entryId?: string; reason: string; restore?: boolean }
): Promise<{ disqualified: boolean }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in as a host or admin.');
  }
  const reason = String(payload.reason || 'Rule violation').trim();
  const isRestore = Boolean(payload.restore);
  const nowIso = new Date().toISOString();

  if (payload.entryId) {
    const entryRef = doc(db, 'challenges', challengeId, 'entries', payload.entryId);
    await updateDoc(entryRef, {
      disqualified: !isRestore,
      disqualifiedReason: isRestore ? '' : reason,
      disqualifiedAt: isRestore ? '' : nowIso,
      disqualifiedBy: isRestore ? '' : user.uid,
    });
  }

  if (payload.targetUid) {
    const partRef = doc(db, 'challenges', challengeId, 'participants', payload.targetUid);
    const partSnap = await getDoc(partRef);
    if (partSnap.exists()) {
      await updateDoc(partRef, {
        disqualified: !isRestore,
        disqualifiedReason: isRestore ? '' : reason,
        disqualifiedAt: isRestore ? '' : nowIso,
        disqualifiedBy: isRestore ? '' : user.uid,
      });
    }
    const entriesSnap = await getDocs(
      query(
        collection(db, 'challenges', challengeId, 'entries'),
        where('uid', '==', payload.targetUid),
        limit(50)
      )
    ).catch(() => null);
    if (entriesSnap) {
      await Promise.all(
        entriesSnap.docs.map((d) =>
          updateDoc(d.ref, {
            disqualified: !isRestore,
            disqualifiedReason: isRestore ? '' : reason,
            disqualifiedAt: isRestore ? '' : nowIso,
            disqualifiedBy: isRestore ? '' : user.uid,
          })
        )
      );
    }
  }

  await appendClientHostLog(
    challengeId,
    isRestore ? 'restored_entry' : 'disqualified_entry',
    `${isRestore ? 'Restored' : 'Disqualified'} ${
      payload.entryId ? `entry ${payload.entryId}` : `participant ${payload.targetUid}`
    }. Reason: ${reason}`,
    { targetUid: payload.targetUid, targetEntryId: payload.entryId }
  );

  invalidateChallengesCache();
  return { disqualified: !isRestore };
}

export async function updateChallengeLifecycle(
  challengeId: string,
  payload: {
    action: 'extend' | 'start_voting' | 'end_now' | 'cancel' | 'reopen' | 'mark_redraw_used';
    hours?: number;
    newEndDate?: string;
    reason?: string;
  }
): Promise<CreatorChallenge> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in as a host or admin.');
  }

  const challengeRef = doc(db, 'challenges', challengeId);
  const snap = await getDoc(challengeRef);
  if (!snap.exists()) {
    throw new Error('Challenge not found.');
  }
  const current = { id: snap.id, ...snap.data() } as CreatorChallenge;
  const now = new Date();
  const nowIso = now.toISOString();

  const updates: Record<string, any> = { updatedAt: nowIso };
  let logAction: ChallengeHostLog['action'] = 'edited';
  let logDetails = '';

  if (payload.action === 'extend') {
    const baseMs = Math.max(
      Date.now(),
      current.endDateMs || new Date(current.endDate || current.deadline || nowIso).getTime()
    );
    const nextEndIso = payload.newEndDate
      ? new Date(payload.newEndDate).toISOString()
      : new Date(baseMs + Number(payload.hours || 24) * 60 * 60 * 1000).toISOString();
    updates.endDate = nextEndIso;
    updates.deadline = nextEndIso;
    updates.endDateMs = new Date(nextEndIso).getTime();
    if (current.status === 'ended') updates.status = 'open';
    logAction = 'extended';
    logDetails = `Extended challenge deadline to ${new Date(nextEndIso).toLocaleString()}.`;
  } else if (payload.action === 'start_voting') {
    updates.status = 'voting';
    logAction = 'edited';
    logDetails = 'Switched challenge phase to Voting.';
  } else if (payload.action === 'end_now') {
    updates.status = 'ended';
    updates.endDate = nowIso;
    updates.deadline = nowIso;
    updates.endDateMs = now.getTime();
    logAction = 'ended_early';
    logDetails = `Ended challenge early.${payload.reason ? ` Reason: ${payload.reason}` : ''}`;
  } else if (payload.action === 'cancel') {
    updates.status = 'cancelled';
    logAction = 'cancelled';
    logDetails = `Cancelled challenge.${payload.reason ? ` Reason: ${payload.reason}` : ''}`;
  } else if (payload.action === 'reopen') {
    const nextEnd = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
    updates.status = 'open';
    updates.endDate = nextEnd;
    updates.deadline = nextEnd;
    updates.endDateMs = new Date(nextEnd).getTime();
    logAction = 'extended';
    logDetails = 'Reopened challenge for 48 hours.';
  } else if (payload.action === 'mark_redraw_used') {
    updates.randomRedrawUsed = true;
    logAction = 'random_redraw';
    logDetails = `Used one-time random redraw.${payload.reason ? ` Reason: ${payload.reason}` : ''}`;
  }

  await updateDoc(challengeRef, updates);
  await appendClientHostLog(challengeId, logAction, logDetails);

  invalidateChallengesCache();
  return { ...current, ...updates } as CreatorChallenge;
}

export async function fetchChallengeHostLogs(
  challengeId: string
): Promise<ChallengeHostLog[]> {
  try {
    const logsCol = collection(db, 'challenges', challengeId, 'hostLogs');
    const snap = await getDocs(query(logsCol, orderBy('createdAt', 'desc'), limit(40))).catch(() =>
      getDocs(query(logsCol, limit(40)))
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() } as ChallengeHostLog))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  } catch (err) {
    console.warn('[WaveLink HostLogs fetch warning]:', err);
    return [];
  }
}

export async function searchAppUsersForChallengeWinner(
  _challengeId: string,
  queryStr: string
): Promise<Array<{ uid: string; displayName: string; username: string; photoURL: string }>> {
  const q = queryStr.trim().toLowerCase();
  if (q.length < 2) return [];
  const snap = await getDocs(query(collection(db, 'users'), limit(50)));
  const matches: Array<{ uid: string; displayName: string; username: string; photoURL: string }> = [];
  for (const docSnap of snap.docs) {
    const d = docSnap.data();
    const displayName = String(d.displayName || d.name || 'Creator');
    const username = String(d.username || d.email?.split('@')[0] || 'creator');
    if (
      displayName.toLowerCase().includes(q) ||
      username.toLowerCase().includes(q) ||
      docSnap.id.toLowerCase().includes(q)
    ) {
      matches.push({
        uid: docSnap.id,
        displayName,
        username,
        photoURL: sanitizeAvatarUrlForFirestore(d.photoURL || d.avatarUrl, docSnap.id),
      });
    }
    if (matches.length >= 12) break;
  }
  return matches;
}

export async function enterPostIntoChallenge(payload: {
  challengeId: string;
  postId: string;
  content: string;
  mediaType: 'image' | 'video' | 'none';
  thumbnailUrl?: string;
  imageUrl?: string;
  authorName: string;
  authorUsername?: string;
  authorPhotoURL?: string;
}): Promise<{ entry: ChallengeEntry; participant: ChallengeParticipant }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to submit a challenge entry.');
  }

  const challengeRef = doc(db, 'challenges', payload.challengeId);
  const challengeSnap = await getDoc(challengeRef);
  if (!challengeSnap.exists()) {
    throw new Error('Challenge not found.');
  }
  const challenge = { id: challengeSnap.id, ...challengeSnap.data() } as CreatorChallenge;
  const normStatus = getChallengeNormalizedStatus(challenge);
  if (normStatus === 'ended' || normStatus === 'cancelled') {
    throw new Error('This challenge is closed for new entries.');
  }

  const participantRef = doc(db, 'challenges', payload.challengeId, 'participants', user.uid);
  const participantSnap = await getDoc(participantRef);
  const existingParticipant = participantSnap.exists()
    ? ({ uid: user.uid, ...participantSnap.data() } as ChallengeParticipant)
    : null;

  if (existingParticipant?.disqualified) {
    throw new Error('You are not eligible to submit additional entries to this challenge.');
  }

  const maxEntries = challenge.maxEntriesPerUser ?? null;
  const currentPostCount = Number(existingParticipant?.postCount || 0);
  if (maxEntries !== null && maxEntries > 0 && currentPostCount >= maxEntries) {
    throw new Error(
      maxEntries === 1
        ? 'This challenge allows 1 entry per person, and you have already entered.'
        : `This challenge allows up to ${maxEntries} entries per person.`
    );
  }

  const nowIso = new Date().toISOString();
  const dayKey = nowIso.slice(0, 10);
  const safeAuthorPhoto = sanitizeAvatarUrlForFirestore(
    payload.authorPhotoURL || user.photoURL,
    user.uid
  );
  const safeMediaUrl = ensureHttpsLinkOrEmpty(payload.imageUrl || payload.thumbnailUrl, '');
  const safeThumbUrl = ensureHttpsLinkOrEmpty(payload.thumbnailUrl || payload.imageUrl, safeMediaUrl);

  const entryData: ChallengeEntry = {
    id: payload.postId,
    postId: payload.postId,
    challengeId: payload.challengeId,
    uid: user.uid,
    authorName: String(payload.authorName || user.displayName || 'Creator').trim(),
    authorUsername: String(payload.authorUsername || user.email?.split('@')[0] || 'creator').trim(),
    authorPhotoURL: safeAuthorPhoto,
    content: String(payload.content || '').trim(),
    excerpt: String(payload.content || '').trim().slice(0, 180),
    mediaType: payload.mediaType || 'none',
    ...(safeMediaUrl ? { mediaUrl: safeMediaUrl, imageUrl: safeMediaUrl } : {}),
    ...(safeThumbUrl ? { thumbnailUrl: safeThumbUrl } : {}),
    likesCount: 0,
    votesCount: 0,
    reportsCount: 0,
    disqualified: false,
    moderationChecked: true,
    createdAt: nowIso,
  };

  const entryRef = doc(db, 'challenges', payload.challengeId, 'entries', payload.postId);
  await setDoc(entryRef, entryData);

  const prevEntryIds = Array.isArray(existingParticipant?.entryPostIds)
    ? existingParticipant!.entryPostIds!
    : [];
  const nextEntryIds = prevEntryIds.includes(payload.postId)
    ? prevEntryIds
    : [payload.postId, ...prevEntryIds].slice(0, 20);

  const participantData: ChallengeParticipant = {
    uid: user.uid,
    challengeId: payload.challengeId,
    displayName: entryData.authorName,
    username: entryData.authorUsername || 'creator',
    photoURL: safeAuthorPhoto,
    postCount: currentPostCount + 1,
    likesTotal: Number(existingParticipant?.likesTotal || 0),
    votesTotal: Number(existingParticipant?.votesTotal || 0),
    joinedAt: existingParticipant?.joinedAt || nowIso,
    lastPostAt: nowIso,
    latestEntryId: payload.postId,
    latestEntryExcerpt: (entryData.content || '').slice(0, 180),
    ...(safeThumbUrl ? { latestEntryThumb: safeThumbUrl } : {}),
    latestPostId: payload.postId,
    latestPostContent: (entryData.content || '').slice(0, 180),
    ...(safeThumbUrl ? { latestPostThumbnail: safeThumbUrl } : {}),
    latestPostMediaType: entryData.mediaType,
    entryPostIds: nextEntryIds,
  };

  await setDoc(participantRef, participantData, { merge: true });

  const challengeUpdates: Record<string, any> = {
    entriesCount: increment(1),
    updatedAt: nowIso,
  };
  if (!existingParticipant) {
    const joinsByDay = { ...(challenge.joinsByDay || {}) };
    joinsByDay[dayKey] = Number(joinsByDay[dayKey] || 0) + 1;
    challengeUpdates.participantsCount = increment(1);
    challengeUpdates.joinsByDay = joinsByDay;
  }
  await updateDoc(challengeRef, challengeUpdates).catch(() => {});

  invalidateChallengesCache();
  return { entry: entryData, participant: participantData };
}

export async function syncChallengePostLike(
  challengeId: string,
  postId: string,
  action: 'like' | 'unlike'
): Promise<void> {
  try {
    const delta = action === 'like' ? 1 : -1;
    const entryRef = doc(db, 'challenges', challengeId, 'entries', postId);
    const snap = await getDoc(entryRef);
    if (!snap.exists()) return;
    await updateDoc(entryRef, {
      likesCount: increment(delta),
    });
  } catch {
    // non-fatal background sync
  }
}

export async function fetchChallengeParticipantsPage(
  challengeId: string,
  options: {
    sortBy: 'votes' | 'newest' | 'name' | 'likes' | 'entries';
    offset?: number;
    limit?: number;
    search?: string;
  }
): Promise<{
  participants: ChallengeParticipant[];
  hasMore: boolean;
  nextOffset: number;
}> {
  const offset = Math.max(0, Number(options.offset || 0));
  const pageSize = Math.min(20, Math.max(1, Number(options.limit || 20)));
  const q = (options.search || '').trim().toLowerCase();

  const [participantsSnap, entriesSnap] = await Promise.all([
    getDocs(query(collection(db, 'challenges', challengeId, 'participants'), limit(100))),
    getDocs(query(collection(db, 'challenges', challengeId, 'entries'), limit(100))),
  ]);

  const byUid = new Map<string, ChallengeParticipant>();

  for (const d of participantsSnap.docs) {
    const data = d.data() as ChallengeParticipant;
    byUid.set(d.id, {
      ...data,
      uid: d.id,
      challengeId,
      postCount: Number(data.postCount || 0),
      likesTotal: Number(data.likesTotal || 0),
      votesTotal: Number(data.votesTotal ?? data.likesTotal ?? 0),
    });
  }

  // Merge entries so any creator who submitted an entry is always included with accurate vote counts
  const entriesByUid = new Map<string, ChallengeEntry[]>();
  for (const d of entriesSnap.docs) {
    const entry = { postId: d.id, id: d.id, ...d.data() } as ChallengeEntry;
    if (!entry.uid) continue;
    const list = entriesByUid.get(entry.uid) || [];
    list.push(entry);
    entriesByUid.set(entry.uid, list);
  }

  for (const [uid, userEntries] of entriesByUid.entries()) {
    userEntries.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const latest = userEntries[0];
    const votesSum = userEntries.reduce(
      (acc, e) => acc + Number(e.votesCount ?? e.likesCount ?? 0),
      0
    );
    const existing = byUid.get(uid);
    const thumb =
      existing?.latestPostThumbnail ||
      existing?.latestEntryThumb ||
      latest.thumbnailUrl ||
      latest.imageUrl ||
      latest.mediaUrl;
    const excerptText =
      existing?.latestPostContent ||
      existing?.latestEntryExcerpt ||
      latest.content ||
      latest.excerpt;
    byUid.set(uid, {
      uid,
      challengeId,
      displayName: existing?.displayName || latest.authorName || 'Creator',
      username: existing?.username || latest.authorUsername || 'creator',
      photoURL:
        existing?.photoURL ||
        sanitizeAvatarUrlForFirestore(latest.authorPhotoURL, uid),
      postCount: Math.max(Number(existing?.postCount || 0), userEntries.length),
      likesTotal: Math.max(Number(existing?.likesTotal || 0), votesSum),
      votesTotal: Math.max(Number(existing?.votesTotal || 0), votesSum),
      lastPostAt: existing?.lastPostAt || latest.createdAt,
      joinedAt: existing?.joinedAt || latest.createdAt,
      latestEntryId: existing?.latestEntryId || existing?.latestPostId || latest.postId,
      latestEntryExcerpt: excerptText,
      latestEntryThumb: thumb,
      latestPostId: existing?.latestPostId || existing?.latestEntryId || latest.postId,
      latestPostContent: excerptText,
      latestPostThumbnail: thumb,
      latestPostMediaType: existing?.latestPostMediaType || latest.mediaType,
      entryPostIds: userEntries.map((e) => e.postId),
      disqualified: existing?.disqualified || userEntries.every((e) => e.disqualified),
      disqualifiedReason: existing?.disqualifiedReason,
    });
  }

  let list = Array.from(byUid.values());
  if (q) {
    list = list.filter(
      (p) =>
        p.displayName?.toLowerCase().includes(q) ||
        p.username?.toLowerCase().includes(q) ||
        p.uid.toLowerCase().includes(q)
    );
  }

  list.sort((a, b) => {
    if (options.sortBy === 'name') {
      return String(a.displayName || '').localeCompare(String(b.displayName || ''));
    }
    if (options.sortBy === 'newest') {
      return String(b.lastPostAt || b.joinedAt || '').localeCompare(
        String(a.lastPostAt || a.joinedAt || '')
      );
    }
    if (options.sortBy === 'entries') {
      const diff = Number(b.postCount || 0) - Number(a.postCount || 0);
      if (diff !== 0) return diff;
    }
    const vDiff =
      Number(b.votesTotal ?? b.likesTotal ?? 0) - Number(a.votesTotal ?? a.likesTotal ?? 0);
    if (vDiff !== 0) return vDiff;
    return Number(b.postCount || 0) - Number(a.postCount || 0);
  });

  const sliced = list.slice(offset, offset + pageSize);
  return {
    participants: sliced,
    hasMore: list.length > offset + pageSize,
    nextOffset: offset + sliced.length,
  };
}

export async function fetchParticipantEntries(
  challengeId: string,
  participantUid: string
): Promise<ChallengeEntry[]> {
  const snap = await getDocs(
    query(
      collection(db, 'challenges', challengeId, 'entries'),
      where('uid', '==', participantUid),
      limit(20)
    )
  );
  return snap.docs
    .map((d) => ({ postId: d.id, id: d.id, ...d.data() } as ChallengeEntry))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export async function chooseChallengeWinners(
  challengeId: string,
  payload: {
    winners: Array<{
      uid: string;
      placement: number;
      postId?: string;
      badgeId?: string;
      isManualPick?: boolean;
      displayName?: string;
      username?: string;
      photoURL?: string;
      prizePointsAwarded?: number;
    }>;
    badgeId?: string | null;
    announcementNote?: string;
    markCompleted?: boolean;
    selectionMethod?: string;
  }
): Promise<{
  challenge: CreatorChallenge;
  winners: ChallengeWinner[];
  adminUpdateId: string;
}> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in as a host or admin to choose winners.');
  }
  if (!Array.isArray(payload.winners) || payload.winners.length === 0) {
    throw new Error('Please select at least one winner.');
  }

  const challengeRef = doc(db, 'challenges', challengeId);
  const challengeSnap = await getDoc(challengeRef);
  if (!challengeSnap.exists()) {
    throw new Error('Challenge not found.');
  }
  const challenge = { id: challengeSnap.id, ...challengeSnap.data() } as CreatorChallenge;
  const nowIso = new Date().toISOString();
  const defaultBadgeId = payload.badgeId || challenge.badgeId || 'weekly_winner';
  const basePrizePts = Number(challenge.prizePoints ?? challenge.rewardPoints ?? 500);

  const finalizedWinners: ChallengeWinner[] = [];

  for (const w of payload.winners) {
    let displayName = String(w.displayName || '').trim();
    let username = String(w.username || '').trim();
    let photoURL = String(w.photoURL || '').trim();
    let postCount = 1;
    let likesTotal = 0;
    let votesTotal = 0;

    const partSnap = await getDoc(
      doc(db, 'challenges', challengeId, 'participants', w.uid)
    ).catch(() => null);
    if (partSnap && partSnap.exists()) {
      const pd = partSnap.data() as ChallengeParticipant;
      displayName = displayName || pd.displayName || '';
      username = username || pd.username || '';
      photoURL = photoURL || pd.photoURL || '';
      postCount = Number(pd.postCount || 1);
      likesTotal = Number(pd.likesTotal || 0);
      votesTotal = Number(pd.votesTotal ?? pd.likesTotal ?? 0);
    }

    const userRef = doc(db, 'users', w.uid);
    const userSnap = await getDoc(userRef).catch(() => null);
    const userData = userSnap && userSnap.exists() ? userSnap.data() : null;
    if (userData) {
      displayName = displayName || userData.displayName || userData.name || 'Creator';
      username = username || userData.username || 'creator';
      photoURL = photoURL || userData.photoURL || userData.avatarUrl || '';
    }

    const safeWinnerPhoto = sanitizeAvatarUrlForFirestore(photoURL, w.uid);
    const placement = Number(w.placement || 1);
    const prizeMultiplier = placement === 1 ? 1 : placement === 2 ? 0.5 : 0.25;
    const ptsAwarded =
      typeof w.prizePointsAwarded === 'number'
        ? w.prizePointsAwarded
        : Math.round(basePrizePts * prizeMultiplier);
    const badgeToAward = w.badgeId || defaultBadgeId;

    const winnerRecord: ChallengeWinner = {
      uid: w.uid,
      displayName: displayName || 'Creator',
      username: username || 'creator',
      photoURL: safeWinnerPhoto,
      placement,
      ...(w.postId ? { postId: w.postId } : {}),
      postCount,
      likesTotal,
      votesTotal,
      badgeId: badgeToAward,
      prizePointsAwarded: ptsAwarded,
      prizeLabel: challenge.prizeLabel || `${ptsAwarded} WavePoints`,
      isManualPick: Boolean(w.isManualPick),
      selectionMethod: (payload.selectionMethod as ChallengeWinnerMode) || challenge.winnerSelectionMode || 'most_votes',
      awardedAt: nowIso,
    };
    finalizedWinners.push(winnerRecord);

    // Award points and badge on the winner's user document
    if (userData) {
      const existingBadges: string[] = Array.isArray(userData.earnedBadgeIds)
        ? userData.earnedBadgeIds
        : [];
      const nextBadges = existingBadges.includes(badgeToAward)
        ? existingBadges
        : [...existingBadges, badgeToAward];
      const existingHighlighted: string[] = Array.isArray(userData.highlightedBadgeIds)
        ? userData.highlightedBadgeIds
        : [];
      const nextHighlighted =
        existingHighlighted.length < 3 && !existingHighlighted.includes(badgeToAward)
          ? [...existingHighlighted, badgeToAward]
          : existingHighlighted;

      const userUpdates: Record<string, any> = {
        earnedBadgeIds: nextBadges,
        highlightedBadgeIds: nextHighlighted,
        earnedBadgeDates: {
          ...(userData.earnedBadgeDates || {}),
          [badgeToAward]: nowIso,
        },
      };
      if (ptsAwarded > 0) {
        userUpdates.points = Number(userData.points || 0) + ptsAwarded;
      }
      await updateDoc(userRef, userUpdates).catch((err) =>
        console.warn('[WaveLink Winner Profile Update Warning]:', err)
      );
    }

    // Record WavePoints transaction
    if (ptsAwarded > 0) {
      const txId = `tx_chal_${challengeId}_${w.uid}_${Date.now()}`;
      await setDoc(doc(db, 'pointTransactions', txId), {
        id: txId,
        userId: w.uid,
        amount: ptsAwarded,
        type: 'earn',
        description: `Won #${placement} in "${challenge.title}" (${challenge.hashtag})`,
        createdAt: nowIso,
      }).catch(() => {});
    }

    // Send winner notification
    const notifId = `notif_chal_win_${challengeId}_${w.uid}`;
    await setDoc(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: w.uid,
      fromUserId: user.uid,
      fromUserName: user.displayName || 'WaveLink Host',
      fromUserPhoto: sanitizeAvatarUrlForFirestore(user.photoURL, user.uid),
      type: 'system',
      title: `🏆 You won #${placement} in ${challenge.title}!`,
      text:
        ptsAwarded > 0
          ? `Congratulations! You earned ${ptsAwarded.toLocaleString()} WavePoints and the winner badge.`
          : `Congratulations! Your winner badge is now live on your profile.`,
      read: false,
      createdAt: nowIso,
    }).catch(() => {});
  }

  const topWinner = finalizedWinners[0];
  const challengeUpdates: Record<string, any> = {
    winners: finalizedWinners,
    status: payload.markCompleted === false ? challenge.status : 'ended',
    winnerUserId: topWinner.uid,
    winnerName: topWinner.displayName,
    winnerUsername: topWinner.username,
    winnerPhotoURL: topWinner.photoURL,
    ...(topWinner.postId ? { winnerPostId: topWinner.postId } : {}),
    updatedAt: nowIso,
  };

  await updateDoc(challengeRef, challengeUpdates);

  await appendClientHostLog(
    challengeId,
    'chose_winner',
    `Confirmed winner(s): ${finalizedWinners
      .map((w) => `#${w.placement} ${w.displayName}`)
      .join(', ')}.`
  );

  // Publish public celebratory announcement to admin_updates
  const adminUpdateId = `chal_win_${challengeId}_${Date.now()}`;
  await setDoc(doc(db, 'admin_updates', adminUpdateId), {
    id: adminUpdateId,
    title: `🏆 ${challenge.title} Winner: ${topWinner.displayName}!`,
    message:
      payload.announcementNote?.trim() ||
      `Congratulations to ${finalizedWinners
        .map((w) => `${w.displayName} (#${w.placement})`)
        .join(', ')} for winning the ${challenge.hashtag} challenge!`,
    category: 'challenge_winner',
    challengeId,
    challengeTitle: challenge.title,
    challengeHashtag: challenge.hashtag,
    winners: finalizedWinners,
    createdAt: nowIso,
    createdBy: user.uid,
  }).catch(() => {});

  invalidateChallengesCache();
  fetchLatestAdminUpdates(true).catch(() => {});

  return {
    challenge: { ...challenge, ...challengeUpdates } as CreatorChallenge,
    winners: finalizedWinners,
    adminUpdateId,
  };
}

export async function saveCustomBadge(payload: {
  id?: string;
  name: string;
  description: string;
  color: string;
  iconName?: string;
  imageUrl?: string;
  challengeId?: string | null;
  challengeTitle?: string | null;
}): Promise<CustomBadge> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in as an admin to save badges.');
  }
  const name = String(payload.name || '').trim();
  if (!name) {
    throw new Error('Badge name is required.');
  }
  const badgeId =
    payload.id && String(payload.id).trim()
      ? String(payload.id).trim()
      : `badge_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const nowIso = new Date().toISOString();
  const safeImage = ensureHttpsLinkOrEmpty(payload.imageUrl, '');

  const badgeData: CustomBadge = {
    id: badgeId,
    name,
    description: String(payload.description || 'Awarded by WaveLink').trim(),
    color: String(payload.color || '#8b5cf6'),
    iconName: String(payload.iconName || 'trophy'),
    ...(safeImage ? { imageUrl: safeImage } : {}),
    challengeId: payload.challengeId || null,
    challengeTitle: payload.challengeTitle || null,
    createdBy: user.uid,
    createdAt: nowIso,
  };

  await setDoc(doc(db, 'badges', badgeId), badgeData, { merge: true });
  invalidateCustomBadgesCache();
  return badgeData;
}

export async function deleteCustomBadge(badgeId: string): Promise<void> {
  await deleteDoc(doc(db, 'badges', badgeId));
  invalidateCustomBadgesCache();
}


