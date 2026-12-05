import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { UserProfile } from '../types';
import { hasActiveBackLayer } from '../utils/scrollAndBack';

export interface ProfileSheetTarget {
  uid?: string;
  username?: string;
  initialProfile?: Partial<UserProfile> | null;
}

interface ProfileSheetContextValue {
  stack: ProfileSheetTarget[];
  isOpen: boolean;
  openProfile: (target: ProfileSheetTarget) => void;
  closeTopProfile: () => void;
  closeAllProfiles: () => void;
}

const ProfileSheetContext = createContext<ProfileSheetContextValue | null>(null);

// Module-level coordination flags so App.tsx popstate & non-hook callers stay 100% synced
let activeSheetDepth = 0;
let lastPopHandledBySheetAt = 0;

/**
 * Returns true if a ProfileSheet is currently open or just consumed a popstate event.
 * Used by App.tsx so Back closes the sheet first without changing tabs or screens underneath.
 */
export function isProfileSheetActiveOrJustClosed(): boolean {
  return activeSheetDepth > 0 || Date.now() - lastPopHandledBySheetAt < 120;
}

/**
 * ONE shared helper to open any user's profile from anywhere in WaveLink
 * (Feed, Reels, Comments, Chat headers/rows/inbox, Notifications, Search, Challenges, Leaderboards, Mentions).
 * Preserves current screen scroll position and pauses/resumes playing videos automatically.
 */
export function openProfileSheet(
  target: string | ProfileSheetTarget
): void {
  if (typeof window === 'undefined') return;
  const payload: ProfileSheetTarget =
    typeof target === 'string' ? { uid: target.trim() } : target;
  if (!payload.uid && !payload.username) return;
  window.dispatchEvent(
    new CustomEvent('wavelink:open-profile', {
      detail: {
        userId: payload.uid,
        uid: payload.uid,
        username: payload.username,
        initialProfile: payload.initialProfile
      }
    })
  );
}

interface PausedVideoSnapshot {
  video: HTMLVideoElement;
  time: number;
}

export const ProfileSheetProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [stack, setStack] = useState<ProfileSheetTarget[]>([]);
  const stackRef = useRef<ProfileSheetTarget[]>([]);
  const pushedHistoryEntriesRef = useRef(0);
  const programmaticPopCountRef = useRef(0);
  const pausedVideosRef = useRef<PausedVideoSnapshot[]>([]);

  useEffect(() => {
    stackRef.current = stack;
    activeSheetDepth = stack.length;
  }, [stack]);

  // Pause currently playing video(s) when sheet opens; resume at exact position when fully closed
  const pauseActiveVideosIfNeeded = useCallback(() => {
    if (pausedVideosRef.current.length > 0 || typeof document === 'undefined') return;
    const snapshots: PausedVideoSnapshot[] = [];
    const videos = Array.from(document.querySelectorAll('video'));
    for (const v of videos) {
      try {
        if (!v.paused && !v.ended && v.readyState >= 2) {
          const currentTime = Number.isFinite(v.currentTime) ? v.currentTime : 0;
          v.pause();
          snapshots.push({ video: v, time: currentTime });
        }
      } catch {
        // ignore video errors
      }
    }
    pausedVideosRef.current = snapshots;
    try {
      window.dispatchEvent(new CustomEvent('wavelink:profile-sheet-open'));
    } catch {
      // ignore
    }
  }, []);

  const resumePausedVideosIfNeeded = useCallback(() => {
    const snapshots = pausedVideosRef.current;
    pausedVideosRef.current = [];
    if (snapshots.length > 0) {
      window.requestAnimationFrame(() => {
        for (const snap of snapshots) {
          try {
            if (snap.video && document.contains(snap.video)) {
              if (Math.abs(snap.video.currentTime - snap.time) > 0.35) {
                snap.video.currentTime = snap.time;
              }
              const p = snap.video.play();
              if (p && typeof p.catch === 'function') {
                p.catch(() => {});
              }
            }
          } catch {
            // ignore resume errors
          }
        }
      });
    }
    try {
      window.dispatchEvent(new CustomEvent('wavelink:profile-sheet-close'));
    } catch {
      // ignore
    }
  }, []);

  const openProfile = useCallback(
    (target: ProfileSheetTarget) => {
      const uid = target.uid?.trim() || undefined;
      const username = target.username?.trim().replace(/^@+/, '') || undefined;
      if (!uid && !username) return;

      const current = stackRef.current;
      const top = current[current.length - 1];
      // Prevent duplicate consecutive push of the exact same profile
      if (
        top &&
        ((uid && top.uid === uid) ||
          (!uid && username && top.username?.toLowerCase() === username.toLowerCase()))
      ) {
        return;
      }

      if (current.length === 0) {
        pauseActiveVideosIfNeeded();
      }

      const nextStack = [...current, { uid, username, initialProfile: target.initialProfile || null }];
      stackRef.current = nextStack;
      activeSheetDepth = nextStack.length;
      setStack(nextStack);

      try {
        pushedHistoryEntriesRef.current += 1;
        window.history.pushState(
          {
            ...(window.history.state && typeof window.history.state === 'object'
              ? window.history.state
              : {}),
            wavelinkProfileSheetDepth: nextStack.length
          },
          ''
        );
      } catch {
        // ignore history errors in sandboxed iframes
      }
    },
    [pauseActiveVideosIfNeeded]
  );

  const closeTopProfile = useCallback(() => {
    const current = stackRef.current;
    if (current.length === 0) return;

    const nextStack = current.slice(0, -1);
    stackRef.current = nextStack;
    activeSheetDepth = nextStack.length;
    setStack(nextStack);

    if (nextStack.length === 0) {
      resumePausedVideosIfNeeded();
    }

    if (pushedHistoryEntriesRef.current > 0) {
      pushedHistoryEntriesRef.current -= 1;
      programmaticPopCountRef.current += 1;
      lastPopHandledBySheetAt = Date.now();
      try {
        window.history.back();
      } catch {
        programmaticPopCountRef.current = Math.max(0, programmaticPopCountRef.current - 1);
      }
    }
  }, [resumePausedVideosIfNeeded]);

  const closeAllProfiles = useCallback(() => {
    const current = stackRef.current;
    if (current.length === 0) return;

    const entriesToUnwind = pushedHistoryEntriesRef.current;
    pushedHistoryEntriesRef.current = 0;
    stackRef.current = [];
    activeSheetDepth = 0;
    setStack([]);
    resumePausedVideosIfNeeded();

    if (entriesToUnwind > 0) {
      programmaticPopCountRef.current += 1;
      lastPopHandledBySheetAt = Date.now();
      try {
        window.history.go(-entriesToUnwind);
      } catch {
        programmaticPopCountRef.current = Math.max(0, programmaticPopCountRef.current - 1);
      }
    }
  }, [resumePausedVideosIfNeeded]);

  // Listen to global 'wavelink:open-profile' events so every component uses ONE shared opener
  useEffect(() => {
    const onOpenEvent = (e: Event) => {
      const detail = (
        e as CustomEvent<
          | string
          | {
              userId?: string;
              uid?: string;
              handle?: string;
              username?: string;
              initialProfile?: Partial<UserProfile> | null;
            }
        >
      ).detail;
      if (!detail) return;
      if (typeof detail === 'string') {
        const trimmed = detail.trim();
        if (trimmed.startsWith('@')) {
          openProfile({ username: trimmed.slice(1) });
        } else {
          openProfile({ uid: trimmed });
        }
        return;
      }
      const uid = detail.uid || detail.userId;
      const username = detail.username || detail.handle;
      if (uid || username) {
        openProfile({ uid, username, initialProfile: detail.initialProfile || null });
      }
    };

    window.addEventListener('wavelink:open-profile', onOpenEvent);
    return () => {
      window.removeEventListener('wavelink:open-profile', onOpenEvent);
    };
  }, [openProfile]);

  // Capture-phase popstate handler: browser Back / hardware Back / swipe-back closes top sheet FIRST
  useEffect(() => {
    const onPopState = () => {
      if (programmaticPopCountRef.current > 0) {
        programmaticPopCountRef.current -= 1;
        lastPopHandledBySheetAt = Date.now();
        return;
      }
      if (hasActiveBackLayer()) {
        lastPopHandledBySheetAt = Date.now();
        return;
      }
      if (stackRef.current.length > 0) {
        lastPopHandledBySheetAt = Date.now();
        if (pushedHistoryEntriesRef.current > 0) {
          pushedHistoryEntriesRef.current -= 1;
        }
        const nextStack = stackRef.current.slice(0, -1);
        stackRef.current = nextStack;
        activeSheetDepth = nextStack.length;
        setStack(nextStack);
        if (nextStack.length === 0) {
          resumePausedVideosIfNeeded();
        }
      }
    };

    window.addEventListener('popstate', onPopState, true);
    return () => {
      window.removeEventListener('popstate', onPopState, true);
    };
  }, [resumePausedVideosIfNeeded]);

  // Escape key closes top sheet on desktop
  useEffect(() => {
    if (stack.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeTopProfile();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stack.length, closeTopProfile]);

  return (
    <ProfileSheetContext.Provider
      value={{
        stack,
        isOpen: stack.length > 0,
        openProfile,
        closeTopProfile,
        closeAllProfiles
      }}
    >
      {children}
    </ProfileSheetContext.Provider>
  );
};

export function useProfileSheet(): ProfileSheetContextValue {
  const ctx = useContext(ProfileSheetContext);
  if (!ctx) {
    return {
      stack: [],
      isOpen: false,
      openProfile: (t) => openProfileSheet(t),
      closeTopProfile: () => {},
      closeAllProfiles: () => {}
    };
  }
  return ctx;
}
