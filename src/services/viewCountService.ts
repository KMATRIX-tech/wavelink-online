import { useEffect, useRef } from 'react';
import {
  deleteField,
  doc,
  getDoc,
  increment,
  updateDoc,
  writeBatch
} from 'firebase/firestore';
import { db, isFirestoreQuotaError, notifyQuotaExceeded } from '../firebase';
import { Post, UserProfile, UserStatsDayBucket, UserStatsDoc } from '../types';

const VIEWED_24H_STORAGE_KEY = 'wavelink_viewed_24h_v1';
const DAILY_CAP_STORAGE_KEY = 'wavelink_view_daily_cap_v1';
const DEDUPE_WINDOW_MS = 24 * 60 * 60 * 1000;
const FLUSH_INTERVAL_MS = 30_000;
const RETENTION_DAYS = 30;

// Daily write caps per viewer to protect Firestore free-tier write quotas.
export const MAX_DAILY_POST_VIEW_WRITES = 40;
export const MAX_DAILY_PROFILE_VIEW_WRITES = 20;

interface DailyCapState {
  dateKey: string;
  postViews: number;
  profileViews: number;
}

export function getTodayUtcDateKey(date = new Date()): string {
  return date.toISOString().slice(0, 10); // YYYY-MM-DD
}

export function getDateKeyDaysAgo(daysAgo: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return getTodayUtcDateKey(d);
}

/**
 * Formats a view count compactly (e.g., 42, 1.2K, 3.4M).
 */
export function formatViewCount(count?: number | null): string {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n < 1000) return String(n);
  if (n < 10_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  if (n < 1_000_000) return `${Math.floor(n / 1000)}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

/**
 * Returns the canonical view count for a post (supporting both new `viewCount` and legacy `viewsCount`).
 */
export function getPostViewCount(post?: Pick<Post, 'viewCount' | 'viewsCount'> | null): number {
  if (!post) return 0;
  const v = typeof post.viewCount === 'number' && Number.isFinite(post.viewCount) ? post.viewCount : 0;
  const legacy =
    typeof post.viewsCount === 'number' && Number.isFinite(post.viewsCount) ? post.viewsCount : 0;
  return Math.max(0, v, legacy);
}

/**
 * Privacy & Teen rule for displaying view counts on a post:
 * - The post owner ALWAYS sees view counts on their own posts.
 * - Other viewers NEVER see view counts by default.
 * - Other viewers see view counts ONLY on VIDEO posts when the author explicitly enabled
 *   `privacySettings.showPublicViewCounts === true` AND the author is NOT a teen account.
 */
export function canShowPostViewCount(params: {
  post?: Pick<Post, 'authorId' | 'videoUrl' | 'hasVideoChunks' | 'mediaType' | 'type'> | null;
  viewerUid?: string | null;
  authorProfile?: Pick<UserProfile, 'isUnder18' | 'privacySettings'> | null;
}): boolean {
  const { post, viewerUid, authorProfile } = params;
  if (!post) return false;
  if (viewerUid && post.authorId === viewerUid) {
    return true;
  }
  const isVideo = Boolean(
    post.videoUrl || post.hasVideoChunks || post.mediaType === 'video' || post.type === 'video'
  );
  if (!isVideo) return false;
  if (!authorProfile) return false;
  const isTeen = Boolean(
    authorProfile.isUnder18 || authorProfile.privacySettings?.isTeenAccount
  );
  if (isTeen) return false;
  return authorProfile.privacySettings?.showPublicViewCounts === true;
}

/* ============================================================================
   LOCAL 24-HOUR DEDUPLICATION & DAILY WRITE BUDGET CAP
   ============================================================================ */

let memoryViewedCache: Record<string, number> | null = null;

function readViewedMap(): Record<string, number> {
  if (memoryViewedCache) return memoryViewedCache;
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(VIEWED_24H_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    const now = Date.now();
    const cleaned: Record<string, number> = {};
    for (const [k, ts] of Object.entries(parsed)) {
      if (typeof ts === 'number' && now - ts < DEDUPE_WINDOW_MS) {
        cleaned[k] = ts;
      }
    }
    memoryViewedCache = cleaned;
    return cleaned;
  } catch {
    memoryViewedCache = {};
    return {};
  }
}

function writeViewedMap(map: Record<string, number>): void {
  memoryViewedCache = map;
  if (typeof window === 'undefined') return;
  try {
    // Keep map compact (at most 500 recent keys)
    const entries = Object.entries(map);
    const trimmed =
      entries.length > 500
        ? Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, 400))
        : map;
    memoryViewedCache = trimmed;
    window.localStorage.setItem(VIEWED_24H_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

function hasViewedInLast24h(key: string): boolean {
  const map = readViewedMap();
  const ts = map[key];
  return typeof ts === 'number' && Date.now() - ts < DEDUPE_WINDOW_MS;
}

function markViewedNow(key: string): void {
  const map = readViewedMap();
  map[key] = Date.now();
  writeViewedMap(map);
}

function readDailyCap(): DailyCapState {
  const today = getTodayUtcDateKey();
  if (typeof window === 'undefined') {
    return { dateKey: today, postViews: 0, profileViews: 0 };
  }
  try {
    const raw = window.localStorage.getItem(DAILY_CAP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DailyCapState>;
      if (parsed.dateKey === today) {
        return {
          dateKey: today,
          postViews: Number(parsed.postViews) || 0,
          profileViews: Number(parsed.profileViews) || 0
        };
      }
    }
  } catch {
    // ignore
  }
  return { dateKey: today, postViews: 0, profileViews: 0 };
}

function incrementDailyCap(kind: 'post' | 'profile'): boolean {
  const state = readDailyCap();
  if (kind === 'post') {
    if (state.postViews >= MAX_DAILY_POST_VIEW_WRITES) return false;
    state.postViews += 1;
  } else {
    if (state.profileViews >= MAX_DAILY_PROFILE_VIEW_WRITES) return false;
    state.profileViews += 1;
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DAILY_CAP_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore
    }
  }
  return true;
}

/* ============================================================================
   BATCHED VIEW QUEUE (FLUSH AT MOST EVERY 30s & ON VISIBILITY HIDDEN / PAGEHIDE)
   ============================================================================ */

const pendingPostViews = new Map<string, string>(); // postId -> authorId
const pendingProfileViews = new Set<string>(); // targetUid
let flushTimerId: number | null = null;
let isFlushing = false;
let lifecycleListenersAttached = false;

function scheduleFlushTimer(): void {
  if (typeof window === 'undefined') return;
  if (flushTimerId !== null) return;
  flushTimerId = window.setTimeout(() => {
    flushTimerId = null;
    void flushPendingViews();
  }, FLUSH_INTERVAL_MS);
}

function attachLifecycleFlushListeners(): void {
  if (lifecycleListenersAttached || typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  lifecycleListenersAttached = true;

  const handleVisibility = () => {
    if (document.visibilityState === 'hidden') {
      void flushPendingViews();
    }
  };
  const handlePageHide = () => {
    void flushPendingViews();
  };

  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('pagehide', handlePageHide);
}

/**
 * Flushes queued post and profile view increments in a batched Firestore write.
 * - At most 1 batch every 30s during active browsing, plus immediate flush on page hide.
 * - Combines multiple post views for the same author into a single `stats/{authorUid}` write.
 */
export async function flushPendingViews(): Promise<void> {
  if (isFlushing) return;
  if (pendingPostViews.size === 0 && pendingProfileViews.size === 0) return;

  isFlushing = true;
  if (flushTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(flushTimerId);
    flushTimerId = null;
  }

  // Snapshot and clear queues immediately so new views during async commit aren't lost
  const postsSnapshot = Array.from(pendingPostViews.entries());
  const profilesSnapshot = Array.from(pendingProfileViews.values());
  pendingPostViews.clear();
  pendingProfileViews.clear();

  try {
    const todayKey = getTodayUtcDateKey();
    const nowIso = new Date().toISOString();

    // Aggregate per-owner stats deltas
    const statsDeltaByUid = new Map<string, { profile: number; posts: number }>();
    for (const targetUid of profilesSnapshot) {
      const entry = statsDeltaByUid.get(targetUid) || { profile: 0, posts: 0 };
      entry.profile += 1;
      statsDeltaByUid.set(targetUid, entry);
    }
    for (const [, authorId] of postsSnapshot) {
      if (!authorId) continue;
      const entry = statsDeltaByUid.get(authorId) || { profile: 0, posts: 0 };
      entry.posts += 1;
      statsDeltaByUid.set(authorId, entry);
    }

    // Commit post viewCount updates + stats/{uid} updates in small safe batches.
    // Note: if any single doc is deleted/blocked, we fall back to individual resilient commits
    // so one stale post never blocks the rest of the batch.
    const ops: Array<() => Promise<void>> = [];

    const batch = writeBatch(db);
    let batchCount = 0;

    for (const [postId] of postsSnapshot) {
      if (batchCount < 20) {
        batch.update(doc(db, 'posts', postId), { viewCount: increment(1) });
        batchCount += 1;
      } else {
        ops.push(async () => {
          await updateDoc(doc(db, 'posts', postId), { viewCount: increment(1) });
        });
      }
    }

    for (const [uid, delta] of statsDeltaByUid.entries()) {
      // Cap per-flush posts delta at 10 to match firestore.rules upper bound
      const safePostDelta = Math.min(delta.posts, 10);
      const safeProfileDelta = Math.min(delta.profile, 1);
      if (safePostDelta === 0 && safeProfileDelta === 0) continue;

      const dayUpdate: Record<string, any> = {};
      if (safeProfileDelta > 0) dayUpdate.profile = increment(safeProfileDelta);
      if (safePostDelta > 0) dayUpdate.posts = increment(safePostDelta);

      const statsPayload: Record<string, any> = {
        dayCounts: {
          [todayKey]: dayUpdate
        },
        lastUpdatedDay: todayKey,
        updatedAt: nowIso
      };
      if (safeProfileDelta > 0) {
        statsPayload.profileViews = increment(safeProfileDelta);
      }

      if (batchCount < 25) {
        batch.set(doc(db, 'stats', uid), statsPayload, { merge: true });
        batchCount += 1;
      } else {
        ops.push(async () => {
          const b = writeBatch(db);
          b.set(doc(db, 'stats', uid), statsPayload, { merge: true });
          await b.commit();
        });
      }
    }

    if (batchCount > 0) {
      try {
        await batch.commit();
      } catch (err) {
        if (isFirestoreQuotaError(err)) {
          notifyQuotaExceeded(err);
        } else {
          // Resilient fallback: commit stats & posts individually so one deleted/blocked doc doesn't drop others
          await Promise.allSettled([
            ...postsSnapshot.map(([postId]) =>
              updateDoc(doc(db, 'posts', postId), { viewCount: increment(1) })
            ),
            ...Array.from(statsDeltaByUid.entries()).map(([uid, delta]) => {
              const safePostDelta = Math.min(delta.posts, 10);
              const safeProfileDelta = Math.min(delta.profile, 1);
              if (safePostDelta === 0 && safeProfileDelta === 0) return Promise.resolve();
              const dayUpdate: Record<string, any> = {};
              if (safeProfileDelta > 0) dayUpdate.profile = increment(safeProfileDelta);
              if (safePostDelta > 0) dayUpdate.posts = increment(safePostDelta);
              const payload: Record<string, any> = {
                dayCounts: { [todayKey]: dayUpdate },
                lastUpdatedDay: todayKey,
                updatedAt: nowIso
              };
              if (safeProfileDelta > 0) payload.profileViews = increment(safeProfileDelta);
              const singleBatch = writeBatch(db);
              singleBatch.set(doc(db, 'stats', uid), payload, { merge: true });
              return singleBatch.commit();
            })
          ]);
        }
      }
    }

    if (ops.length > 0) {
      await Promise.allSettled(ops.map((fn) => fn()));
    }
  } finally {
    isFlushing = false;
    if (pendingPostViews.size > 0 || pendingProfileViews.size > 0) {
      scheduleFlushTimer();
    }
  }
}

/**
 * Queues a qualified post view (never counts own views, deduped per 24h in localStorage,
 * bounded by daily viewer write cap, flushed in 30s batches).
 */
export function recordQualifiedPostView(
  post: Pick<Post, 'id' | 'authorId'>,
  viewerUid?: string | null
): boolean {
  if (!viewerUid || !post?.id || !post?.authorId) return false;
  if (post.authorId === viewerUid) return false; // Own views NEVER count

  const dedupeKey = `p:${viewerUid}:${post.id}`;
  if (hasViewedInLast24h(dedupeKey)) return false;
  if (pendingPostViews.has(post.id)) return false;
  if (!incrementDailyCap('post')) return false;

  markViewedNow(dedupeKey);
  pendingPostViews.set(post.id, post.authorId);
  attachLifecycleFlushListeners();
  scheduleFlushTimer();
  return true;
}

/**
 * Queues a qualified profile view when another user opens a profile sheet or full profile page.
 */
export function recordQualifiedProfileView(
  targetUid?: string | null,
  viewerUid?: string | null
): boolean {
  if (!viewerUid || !targetUid) return false;
  if (targetUid === viewerUid) return false; // Own profile views NEVER count

  const dedupeKey = `u:${viewerUid}:${targetUid}`;
  if (hasViewedInLast24h(dedupeKey)) return false;
  if (pendingProfileViews.has(targetUid)) return false;
  if (!incrementDailyCap('profile')) return false;

  markViewedNow(dedupeKey);
  pendingProfileViews.add(targetUid);
  attachLifecycleFlushListeners();
  scheduleFlushTimer();
  return true;
}

/* ============================================================================
   REACT HOOK: QUALIFIED POST VIEW TRACKING
   - Video: >= 3 seconds of active playback
   - Photo/Text: >= 50% visible on screen for >= 1 second
   ============================================================================ */

export function usePostViewTracker(params: {
  post?: Pick<Post, 'id' | 'authorId' | 'videoUrl' | 'hasVideoChunks' | 'mediaType' | 'type'> | null;
  viewerUid?: string | null;
  elementRef: React.RefObject<HTMLElement | null>;
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  isVideo?: boolean;
  enabled?: boolean;
}): void {
  const { post, viewerUid, elementRef, videoRef, isVideo = false, enabled = true } = params;
  const countedRef = useRef(false);
  const watchedSecondsRef = useRef(0);
  const lastTimeRef = useRef<number | null>(null);

  useEffect(() => {
    countedRef.current = false;
    watchedSecondsRef.current = 0;
    lastTimeRef.current = null;
  }, [post?.id, viewerUid]);

  // Video tracking: cumulative >= 3.0 seconds of active playback
  useEffect(() => {
    if (!enabled || !isVideo || !post?.id || !post?.authorId || !viewerUid) return;
    if (post.authorId === viewerUid) return;
    const videoEl = videoRef?.current;
    if (!videoEl) return;

    const handleTimeUpdate = () => {
      if (countedRef.current) return;
      if (videoEl.paused || videoEl.ended || document.visibilityState !== 'visible') {
        lastTimeRef.current = null;
        return;
      }
      const nowTime = videoEl.currentTime;
      if (lastTimeRef.current !== null) {
        const delta = nowTime - lastTimeRef.current;
        if (delta > 0 && delta < 2.0) {
          watchedSecondsRef.current += delta;
        }
      }
      lastTimeRef.current = nowTime;
      if (watchedSecondsRef.current >= 3.0) {
        countedRef.current = true;
        recordQualifiedPostView(post, viewerUid);
      }
    };

    const handlePause = () => {
      lastTimeRef.current = null;
    };

    videoEl.addEventListener('timeupdate', handleTimeUpdate);
    videoEl.addEventListener('pause', handlePause);
    videoEl.addEventListener('ended', handlePause);
    return () => {
      videoEl.removeEventListener('timeupdate', handleTimeUpdate);
      videoEl.removeEventListener('pause', handlePause);
      videoEl.removeEventListener('ended', handlePause);
    };
  }, [enabled, isVideo, post, viewerUid, videoRef]);

  // Photo / text tracking: >= 50% visible on screen for >= 1 second
  useEffect(() => {
    if (!enabled || isVideo || !post?.id || !post?.authorId || !viewerUid) return;
    if (post.authorId === viewerUid) return;
    const el = elementRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    let dwellTimer: number | null = null;
    const clearDwell = () => {
      if (dwellTimer !== null) {
        window.clearTimeout(dwellTimer);
        dwellTimer = null;
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry || countedRef.current) {
          clearDwell();
          return;
        }
        if (
          entry.isIntersecting &&
          entry.intersectionRatio >= 0.5 &&
          document.visibilityState === 'visible'
        ) {
          if (dwellTimer === null) {
            dwellTimer = window.setTimeout(() => {
              dwellTimer = null;
              if (!countedRef.current && document.visibilityState === 'visible') {
                countedRef.current = true;
                recordQualifiedPostView(post, viewerUid);
              }
            }, 1000);
          }
        } else {
          clearDwell();
        }
      },
      { threshold: [0, 0.5, 0.75] }
    );

    observer.observe(el);
    return () => {
      clearDwell();
      observer.disconnect();
    };
  }, [enabled, isVideo, post, viewerUid, elementRef]);
}

/* ============================================================================
   OWNER INSIGHTS LOADER (1 READ + AUTOMATIC >30-DAY PRUNING)
   ============================================================================ */

export interface DaySeriesPoint {
  dateKey: string;
  label: string;
  profileViews: number;
  postViews: number;
}

export interface OwnerInsightsSummary {
  todayProfileViews: number;
  last7DaysProfileViews: number;
  last30DaysProfileViews: number;
  allTimeProfileViews: number;
  last7DaysPostViews: number;
  last7DaysSeries: DaySeriesPoint[];
}

export async function fetchOwnerInsightsAndPrune(ownerUid: string): Promise<OwnerInsightsSummary> {
  const emptySeries: DaySeriesPoint[] = Array.from({ length: 7 }).map((_, idx) => {
    const daysAgo = 6 - idx;
    const dateKey = getDateKeyDaysAgo(daysAgo);
    const d = new Date(`${dateKey}T00:00:00Z`);
    return {
      dateKey,
      label: d.toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' }),
      profileViews: 0,
      postViews: 0
    };
  });

  if (!ownerUid) {
    return {
      todayProfileViews: 0,
      last7DaysProfileViews: 0,
      last30DaysProfileViews: 0,
      allTimeProfileViews: 0,
      last7DaysPostViews: 0,
      last7DaysSeries: emptySeries
    };
  }

  const snap = await getDoc(doc(db, 'stats', ownerUid));
  if (!snap.exists()) {
    return {
      todayProfileViews: 0,
      last7DaysProfileViews: 0,
      last30DaysProfileViews: 0,
      allTimeProfileViews: 0,
      last7DaysPostViews: 0,
      last7DaysSeries: emptySeries
    };
  }

  const data = snap.data() as UserStatsDoc;
  const dayCounts: Record<string, UserStatsDayBucket> =
    data.dayCounts && typeof data.dayCounts === 'object' ? data.dayCounts : {};

  const todayKey = getTodayUtcDateKey();
  const cutoff7 = getDateKeyDaysAgo(6); // inclusive 7 days
  const cutoff30 = getDateKeyDaysAgo(RETENTION_DAYS - 1); // inclusive 30 days

  let todayProfileViews = 0;
  let last7DaysProfileViews = 0;
  let last30DaysProfileViews = 0;
  let last7DaysPostViews = 0;
  const staleKeys: string[] = [];

  for (const [dayKey, bucket] of Object.entries(dayCounts)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) continue;
    if (dayKey < cutoff30) {
      staleKeys.push(dayKey);
      continue;
    }
    const pViews = Math.max(0, Number(bucket?.profile) || 0);
    const postV = Math.max(0, Number(bucket?.posts) || 0);
    last30DaysProfileViews += pViews;
    if (dayKey >= cutoff7) {
      last7DaysProfileViews += pViews;
      last7DaysPostViews += postV;
    }
    if (dayKey === todayKey) {
      todayProfileViews = pViews;
    }
  }

  const last7DaysSeries = emptySeries.map((pt) => {
    const bucket = dayCounts[pt.dateKey];
    return {
      ...pt,
      profileViews: Math.max(0, Number(bucket?.profile) || 0),
      postViews: Math.max(0, Number(bucket?.posts) || 0)
    };
  });

  // Prune keys older than 30 days quietly in the background (owner-only rule)
  if (staleKeys.length > 0) {
    const prunePayload: Record<string, any> = {
      updatedAt: new Date().toISOString()
    };
    for (const oldKey of staleKeys) {
      prunePayload[`dayCounts.${oldKey}`] = deleteField();
    }
    updateDoc(doc(db, 'stats', ownerUid), prunePayload).catch(() => {});
  }

  return {
    todayProfileViews,
    last7DaysProfileViews,
    last30DaysProfileViews,
    allTimeProfileViews: Math.max(
      Math.max(0, Number(data.profileViews) || 0),
      last30DaysProfileViews
    ),
    last7DaysPostViews,
    last7DaysSeries
  };
}
