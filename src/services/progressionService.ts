import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db, cleanFirestoreData, getCachedUserProfile } from '../firebase';
import {
  XpActionType,
  LevelProgressInfo,
  XP_ACTIONS_CONFIG,
  BADGE_BY_ID,
  getLevelProgress,
  evaluateEligibleBadgeIds,
  UserEarnedBadge,
  UserRecentChallenge
} from '../config/progressionConfig';

export interface ProgressionAwardMetadata {
  challengeId?: string;
  challengeTitle?: string;
  challengeHashtag?: string;
  thumbnailUrl?: string;
  placement?: number;
  streak?: number;
  postsCount?: number;
  likesReceived?: number;
  targetUserId?: string;
}

export interface ProgressionAwardResult {
  success: boolean;
  xpAwarded: number;
  dailyCapReached: boolean;
  xp: number;
  level: number;
  previousLevel: number;
  leveledUp: boolean;
  tierName?: string;
  newBadges: string[];
  levelInfo?: LevelProgressInfo;
  error?: string;
}

export interface LevelUpEventDetail {
  newLevel: number;
  previousLevel: number;
  tierName: string;
  xpAwarded: number;
  newBadges: string[];
}

const LEVEL_UP_EVENT = 'wavelink:level-up';

const clientProgressionDailyMemoryCap = new Map<string, number>();

/**
 * Subscribe to confirmed level-up events to display a celebration banner/toast.
 */
export function onLevelUp(handler: (detail: LevelUpEventDetail) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (evt: Event) => {
    const custom = evt as CustomEvent<LevelUpEventDetail>;
    if (custom?.detail) {
      handler(custom.detail);
    }
  };
  window.addEventListener(LEVEL_UP_EVENT, listener);
  return () => window.removeEventListener(LEVEL_UP_EVENT, listener);
}

/**
 * Awards XP, streak, and achievement badges using the client-side Firebase SDK
 * governed by bounded Firestore security rules (`isSafeUserProgressionUpdate`).
 * Avoids server-side `firebase-admin` Firestore calls on Starter Tier projects.
 */
export async function awardProgressionAction(
  action: XpActionType,
  metadata?: ProgressionAwardMetadata
): Promise<ProgressionAwardResult | null> {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser?.uid) return null;

    const actionRule = XP_ACTIONS_CONFIG[action];
    if (!actionRule) return null;

    const meta = metadata || {};
    const targetUid = currentUser.uid;
    if (meta.targetUserId && meta.targetUserId !== currentUser.uid) {
      return null;
    }

    const todayKey = new Date().toISOString().slice(0, 10);
    const memCapKey = `${targetUid}:${todayKey}:${action}`;
    const memCount = clientProgressionDailyMemoryCap.get(memCapKey) || 0;
    if (memCount >= actionRule.dailyCap) {
      return {
        success: true,
        xpAwarded: 0,
        dailyCapReached: true,
        xp: 0,
        level: 1,
        previousLevel: 1,
        leveledUp: false,
        newBadges: []
      };
    }

    const userRef = doc(db, 'users', targetUid);
    // Prefer cached profile when available to avoid extra Firestore reads
    let data: Record<string, any> | null = getCachedUserProfile(targetUid) as Record<string, any> | null;
    if (!data) {
      const snap = await getDoc(userRef);
      if (!snap.exists()) return null;
      data = snap.data() || {};
    }

    const existingTracker: Record<string, any> =
      data.xpDailyTracker && data.xpDailyTracker.date === todayKey
        ? { ...(data.xpDailyTracker as Record<string, any>) }
        : { date: todayKey };

    const persistedActionCount = Math.max(0, Number(existingTracker[action] || 0));
    const effectiveUsedToday = Math.max(memCount, persistedActionCount);

    if (effectiveUsedToday >= actionRule.dailyCap) {
      clientProgressionDailyMemoryCap.set(memCapKey, effectiveUsedToday);
      const currentXp = Math.max(0, Number(data.xp ?? 0));
      const currentLevelInfo = getLevelProgress(currentXp);
      return {
        success: true,
        xpAwarded: 0,
        dailyCapReached: true,
        xp: currentXp,
        level: currentLevelInfo.level,
        previousLevel: currentLevelInfo.level,
        leveledUp: false,
        tierName: currentLevelInfo.tierName,
        newBadges: [],
        levelInfo: currentLevelInfo
      };
    }

    const previousXp =
      typeof data.xp === 'number' && Number.isFinite(data.xp) && data.xp >= 0
        ? data.xp
        : Math.max(0, Number(data.wavePoints ?? data.points ?? 0) * 2);
    const previousLevelInfo = getLevelProgress(previousXp);

    let nextXp = previousXp + actionRule.xp;

    const currentStreak = Math.max(
      Number(data.streak ?? 0),
      Number(data.loginStreak ?? 0),
      action === 'daily_checkin' || action === 'streak_kept'
        ? Math.min(3650, Math.max(1, Number(meta.streak ?? data.loginStreak ?? 1)))
        : 0
    );
    const nextLongestStreak = Math.max(Number(data.longestStreak ?? 0), currentStreak);
    const nextDaysActive =
      action === 'daily_checkin'
        ? Math.max(Number(data.daysActive ?? data.totalLoginDays ?? 0) + 1, currentStreak)
        : Math.max(Number(data.daysActive ?? data.totalLoginDays ?? 0), currentStreak);

    const nextTotalLikes =
      action === 'like_received'
        ? Math.max(0, Number(data.totalLikesReceived ?? 0)) + 1
        : Math.max(0, Number(data.totalLikesReceived ?? 0));

    const existingChallengeStats = (data.challengeStats || {}) as Record<string, any>;
    const nextChallengeStats = {
      joined: Math.max(0, Number(existingChallengeStats.joined ?? 0)),
      wins: Math.max(0, Number(existingChallengeStats.wins ?? 0)),
      bestPlace:
        typeof existingChallengeStats.bestPlace === 'number' ? existingChallengeStats.bestPlace : null,
      entries: Math.max(0, Number(existingChallengeStats.entries ?? 0))
    };

    const existingRecentChallenges: UserRecentChallenge[] = Array.isArray(data.recentChallenges)
      ? [...data.recentChallenges].slice(0, 10)
      : [];

    const nowIso = new Date().toISOString();

    if (action === 'challenge_joined' || action === 'challenge_won') {
      const challengeId = String(meta.challengeId || '').trim().slice(0, 120) || `challenge_${Date.now()}`;
      const challengeTitle =
        String(meta.challengeTitle || '').trim().slice(0, 140) || 'Weekly Creator Challenge';
      const challengeHashtag = String(meta.challengeHashtag || '').trim().slice(0, 48) || undefined;
      const thumbnailUrl = String(meta.thumbnailUrl || '').trim().slice(0, 600) || undefined;
      const placement =
        action === 'challenge_won'
          ? 1
          : typeof meta.placement === 'number' && meta.placement >= 1
          ? Math.floor(meta.placement)
          : null;

      const existingIdx = existingRecentChallenges.findIndex((c) => c.id === challengeId);
      if (existingIdx >= 0) {
        existingRecentChallenges[existingIdx] = {
          ...existingRecentChallenges[existingIdx],
          title: challengeTitle,
          hashtag: challengeHashtag || existingRecentChallenges[existingIdx].hashtag,
          thumbnailUrl: thumbnailUrl || existingRecentChallenges[existingIdx].thumbnailUrl,
          placement:
            placement !== null
              ? existingRecentChallenges[existingIdx].placement
                ? Math.min(existingRecentChallenges[existingIdx].placement!, placement)
                : placement
              : existingRecentChallenges[existingIdx].placement ?? null,
          participated: true,
          badgeWonId:
            action === 'challenge_won'
              ? 'weekly_champion'
              : existingRecentChallenges[existingIdx].badgeWonId
        };
      } else {
        existingRecentChallenges.unshift({
          id: challengeId,
          title: challengeTitle,
          hashtag: challengeHashtag,
          date: nowIso,
          placement,
          participated: true,
          thumbnailUrl,
          badgeWonId: action === 'challenge_won' ? 'weekly_champion' : undefined
        });
        nextChallengeStats.joined += 1;
      }

      if (action === 'challenge_joined') {
        nextChallengeStats.entries += 1;
      }
      if (action === 'challenge_won') {
        nextChallengeStats.wins += 1;
        nextChallengeStats.bestPlace = 1;
      } else if (placement !== null) {
        nextChallengeStats.bestPlace =
          nextChallengeStats.bestPlace === null
            ? placement
            : Math.min(nextChallengeStats.bestPlace, placement);
      }
    }

    const existingBadges: UserEarnedBadge[] = Array.isArray(data.badges) ? [...data.badges] : [];
    const existingBadgeIds = new Set(existingBadges.map((b) => b.id));

    const interimLevelInfo = getLevelProgress(nextXp);
    const eligibleBadgeIds = evaluateEligibleBadgeIds({
      xp: nextXp,
      level: interimLevelInfo.level,
      streak: currentStreak,
      longestStreak: nextLongestStreak,
      daysActive: nextDaysActive,
      wavePoints: Number(data.wavePoints ?? data.points ?? 0),
      postsCount: Number(meta.postsCount ?? 0) + (action === 'post_created' ? 1 : 0),
      likesReceived: nextTotalLikes,
      connectionsCount: Array.isArray(data.followingIds) ? data.followingIds.length : 0,
      challengeStats: nextChallengeStats,
      recentChallenges: existingRecentChallenges,
      badges: existingBadges,
      weeklyWinnerChallengeTitle: data.weeklyWinnerChallengeTitle
    });

    const newlyUnlockedIds: string[] = [];
    for (const badgeId of eligibleBadgeIds) {
      if (!existingBadgeIds.has(badgeId) && BADGE_BY_ID[badgeId]) {
        existingBadges.push({ id: badgeId, awardedAt: nowIso });
        existingBadgeIds.add(badgeId);
        newlyUnlockedIds.push(badgeId);
        nextXp += BADGE_BY_ID[badgeId].xpReward;
      }
    }

    const finalLevelInfo = getLevelProgress(nextXp);
    const leveledUp = finalLevelInfo.level > previousLevelInfo.level;

    existingTracker[action] = effectiveUsedToday + 1;
    clientProgressionDailyMemoryCap.set(memCapKey, effectiveUsedToday + 1);

    await setDoc(
      userRef,
      cleanFirestoreData({
        xp: nextXp,
        level: finalLevelInfo.level,
        streak: currentStreak,
        longestStreak: nextLongestStreak,
        daysActive: nextDaysActive,
        totalLikesReceived: nextTotalLikes,
        badges: existingBadges.slice(0, 50),
        challengeStats: nextChallengeStats,
        recentChallenges: existingRecentChallenges.slice(0, 10),
        xpDailyTracker: existingTracker,
        updatedAt: nowIso
      }),
      { merge: true }
    );

    const result: ProgressionAwardResult = {
      success: true,
      xpAwarded: nextXp - previousXp,
      dailyCapReached: false,
      xp: nextXp,
      level: finalLevelInfo.level,
      previousLevel: previousLevelInfo.level,
      leveledUp,
      tierName: finalLevelInfo.tierName,
      newBadges: newlyUnlockedIds,
      levelInfo: finalLevelInfo
    };

    if (result.leveledUp && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent<LevelUpEventDetail>(LEVEL_UP_EVENT, {
          detail: {
            newLevel: result.level,
            previousLevel: result.previousLevel,
            tierName: result.tierName || 'Creator',
            xpAwarded: result.xpAwarded,
            newBadges: newlyUnlockedIds
          }
        })
      );
    }

    return result;
  } catch {
    return null;
  }
}
