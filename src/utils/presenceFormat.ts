/**
 * Helper to determine online state and format a user's presence & last seen timestamp.
 * - Online: lastSeen is under 90 seconds old (and isOnline is not explicitly false).
 * - Offline: "Last seen today at 3:40 PM" / "Last seen yesterday" / "Last seen Dec 20".
 */

export const ONLINE_THRESHOLD_MS = 90_000;

export function parseTimestampToMs(raw: unknown): number | null {
  if (!raw) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  if (typeof raw === 'object' && raw !== null) {
    const obj = raw as { toMillis?: () => number; seconds?: number };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) && ms > 0 ? ms : null;
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      return obj.seconds * 1000;
    }
  }
  return null;
}

export function canUserShareLastSeenAndReceipts(profile?: {
  privacySettings?: {
    showLastSeenAndReadReceipts?: boolean;
    showLastSeen?: boolean;
    showOnlineStatus?: boolean;
    showReadReceipts?: boolean;
  } | null;
} | null): boolean {
  const ps = profile?.privacySettings;
  if (!ps) return true;
  if (ps.showLastSeenAndReadReceipts === false) return false;
  if (ps.showLastSeen === false) return false;
  if (ps.showOnlineStatus === false) return false;
  return true;
}

export function isUserOnlineFromLastSeen(
  profile?: {
    isOnline?: boolean;
    lastSeen?: unknown;
    lastSeenAt?: unknown;
    privacySettings?: {
      showLastSeenAndReadReceipts?: boolean;
      showLastSeen?: boolean;
      showOnlineStatus?: boolean;
    } | null;
  } | null,
  nowMs: number = Date.now()
): boolean {
  if (!profile) return false;
  if (!canUserShareLastSeenAndReceipts(profile)) return false;
  if (profile.isOnline === false) return false;
  const lastSeenMs = parseTimestampToMs(profile.lastSeen) ?? parseTimestampToMs(profile.lastSeenAt);
  if (!lastSeenMs) return false;
  return nowMs - lastSeenMs < ONLINE_THRESHOLD_MS;
}

export function formatPresenceTime12h(timeMs: number): string {
  return new Date(timeMs).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  });
}

export function formatPresenceSubtitle(params: {
  isOnline: boolean;
  lastChanged?: number;
  lastSeenIso?: string;
  language?: 'en' | 'sw';
  showLastSeen?: boolean;
  nowMs?: number;
}): string {
  const {
    isOnline,
    lastChanged,
    lastSeenIso,
    language = 'en',
    showLastSeen = true,
    nowMs = Date.now()
  } = params;

  if (!showLastSeen) {
    return '';
  }

  // Derive timestamp in milliseconds
  const timeMs =
    (typeof lastChanged === 'number' && lastChanged > 0 ? lastChanged : null) ??
    parseTimestampToMs(lastSeenIso);

  const isFreshlyOnline =
    isOnline && (timeMs === null ? true : nowMs - timeMs < ONLINE_THRESHOLD_MS);

  if (isFreshlyOnline) {
    return language === 'sw' ? 'mtandaoni' : 'online';
  }

  if (!timeMs) {
    return '';
  }

  const dateObj = new Date(timeMs);
  const nowDate = new Date(nowMs);
  const timeStr = formatPresenceTime12h(timeMs);

  const isToday =
    dateObj.getDate() === nowDate.getDate() &&
    dateObj.getMonth() === nowDate.getMonth() &&
    dateObj.getFullYear() === nowDate.getFullYear();

  if (isToday) {
    return language === 'sw'
      ? `Ameonekana leo saa ${timeStr}`
      : `Last seen today at ${timeStr}`;
  }

  const yesterday = new Date(nowMs);
  yesterday.setDate(nowDate.getDate() - 1);
  const isYesterday =
    dateObj.getDate() === yesterday.getDate() &&
    dateObj.getMonth() === yesterday.getMonth() &&
    dateObj.getFullYear() === yesterday.getFullYear();

  if (isYesterday) {
    return language === 'sw' ? 'Ameonekana jana' : 'Last seen yesterday';
  }

  const monthDay = dateObj.toLocaleDateString(language === 'sw' ? 'sw-TZ' : 'en-US', {
    month: 'short',
    day: 'numeric'
  });

  return language === 'sw'
    ? `Ameonekana ${monthDay}`
    : `Last seen ${monthDay}`;
}
