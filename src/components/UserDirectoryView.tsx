import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  db,
  getAvatar,
  notifyQuotaExceeded,
  isFirestoreQuotaError
} from '../firebase';
import { collection, query, getDocs, where, limit } from 'firebase/firestore';
import { UserProfile } from '../types';
import { CrystalBadge } from './CrystalBadge';
import { UserDirectorySkeleton } from './PostSkeleton';
import { Users, MessageSquare, ShieldAlert, AlertTriangle, UserPlus, Check } from 'lucide-react';
import { toggleFollowUser } from '../services/notificationService';
import { QuotaExceededBanner } from './QuotaExceededBanner';
import { Avatar } from './Avatar';
import { openProfileSheet } from '../context/ProfileSheetContext';
import { usePresence } from '../context/PresenceContext';
import {
  getTeenRestrictionState,
  submitTeenFollowRequest
} from '../services/parentalService';
import { EmptyState, ErrorState, SearchInput, emitAppToast } from './ui';
import {
  fetchAllUsersUnfiltered,
  fetchRecentChatPartnerIds,
  getSafeUserDisplayName,
  getSafeUsernameHandle,
  searchUsersWithFirestoreFallback,
  splitAndRankUsersForSearch,
  splitRecentAndSuggestedUsers,
  subscribeToUsers
} from '../utils/userSearch';

const DirectoryPresenceBadge: React.FC<{ user: UserProfile }> = ({ user }) => {
  const presence = usePresence(user.id, user);
  if (presence.status === 'hidden' || presence.status === 'unreachable' || presence.status === 'loading') {
    return null;
  }
  if (presence.status === 'online') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-[#15803d] border border-emerald-200">
        <span className="w-1.5 h-1.5 rounded-full bg-[#22c55e]" />
        <span>Online</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
      <span className="w-1.5 h-1.5 rounded-full bg-[#ef4444]" />
      <span>Offline</span>
    </span>
  );
};

interface UserDirectoryViewProps {
  onStartChat: (userId: string) => void;
}

export const UserDirectoryView: React.FC<UserDirectoryViewProps> = ({ onStartChat }) => {
  const { currentUser, userProfile } = useAuth();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [recentPartnerIds, setRecentPartnerIds] = useState<string[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [directoryError, setDirectoryError] = useState<{ message: string; isQuota: boolean } | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [followingMap, setFollowingMap] = useState<Record<string, boolean>>({});
  const [pendingFollowMap, setPendingFollowMap] = useState<Record<string, boolean>>({});
  const [isRefreshing, setIsRefreshing] = useState(false);

  // 250ms debounce for typing search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearchTerm(searchTerm);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);

  const handleMessageClick = (targetUser: UserProfile) => {
    onStartChat(targetUser.id);
  };

  const handleToggleFollow = async (targetUser: UserProfile) => {
    if (!currentUser || pendingFollowMap[targetUser.id]) return;
    const safeTargetName = getSafeUserDisplayName(targetUser);
    const alreadyFollowing = Boolean(followingMap[targetUser.id]);
    const targetTeen = getTeenRestrictionState(targetUser);
    if (!alreadyFollowing && targetTeen.isTeen && targetTeen.requireFollowerApproval) {
      const reqRes = await submitTeenFollowRequest(targetUser.id);
      setSuccessNotice(
        reqRes.success
          ? `Follow request sent for ${safeTargetName}'s parent approval.`
          : reqRes.error || 'Could not send follow request.'
      );
      setTimeout(() => setSuccessNotice(null), 4000);
      return;
    }

    const optimisticNext = !alreadyFollowing;
    setPendingFollowMap((prev) => ({ ...prev, [targetUser.id]: true }));
    setFollowingMap((prev) => ({ ...prev, [targetUser.id]: optimisticNext }));

    try {
      const isNowFollowing = await toggleFollowUser(
        currentUser.uid,
        currentUser.displayName || 'User',
        targetUser.id,
        safeTargetName,
        alreadyFollowing
      );
      setFollowingMap((prev) => ({ ...prev, [targetUser.id]: isNowFollowing }));
      setSuccessNotice(
        isNowFollowing
          ? `You are now following ${safeTargetName} 🌟`
          : `Unfollowed ${safeTargetName}`
      );
      setTimeout(() => setSuccessNotice(null), 3000);
    } catch {
      setFollowingMap((prev) => ({ ...prev, [targetUser.id]: alreadyFollowing }));
      emitAppToast("Couldn't save action. Try again.", 'error');
    } finally {
      setPendingFollowMap((prev) => ({ ...prev, [targetUser.id]: false }));
    }
  };

  // Load currentUser's follows once with limit(50)
  useEffect(() => {
    if (!currentUser) return;
    let isMounted = true;
    const fetchFollows = async () => {
      try {
        const q = query(collection(db, 'follows'), where('followerId', '==', currentUser.uid), limit(50));
        const snap = await getDocs(q);
        if (!isMounted) return;
        const map: Record<string, boolean> = {};
        (userProfile?.followingIds || []).forEach((uid) => {
          if (uid) map[uid] = true;
        });
        snap.forEach((d) => {
          const data = d.data();
          const followedUid = data.followingId || data.targetUserId;
          if (followedUid) map[followedUid] = true;
        });
        setFollowingMap(map);
      } catch (err) {
        console.warn('Follows fetch notice:', err);
      }
    };
    fetchFollows();
    return () => {
      isMounted = false;
    };
  }, [currentUser, userProfile?.followingIds]);

  // Load all users from users collection without orderBy or where filters on optional fields
  const loadDirectoryUsers = async (showSpinner = false) => {
    if (showSpinner) setIsRefreshing(true);
    else setIsLoading(true);
    setDirectoryError(null);
    try {
      const [list, recentIds] = await Promise.all([
        fetchAllUsersUnfiltered(showSpinner),
        fetchRecentChatPartnerIds(currentUser?.uid)
      ]);
      setUsers(list);
      setRecentPartnerIds(recentIds);
      setDirectoryError(null);
    } catch (err) {
      console.warn('Directory users fetch notice:', err);
      const isQuota = isFirestoreQuotaError(err);
      if (isQuota) notifyQuotaExceeded(err);
      setDirectoryError({
        isQuota,
        message: isQuota
          ? 'Member directory is temporarily busy due to quota limits.'
          : 'Could not load members right now.'
      });
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    const unsubUsers = subscribeToUsers((liveUsers) => {
      setUsers(liveUsers);
      setIsLoading(false);
    });
    loadDirectoryUsers();
    return () => {
      unsubUsers();
    };
  }, [currentUser?.uid]);

  const rankedSearch = useMemo(
    () => splitAndRankUsersForSearch(users, debouncedSearchTerm, currentUser?.uid),
    [users, debouncedSearchTerm, currentUser?.uid]
  );

  // If a search query returns 0 matches from the live in-memory list, query Firestore directly
  useEffect(() => {
    const q = debouncedSearchTerm.trim();
    if (q.length < 2 || rankedSearch.matches.length > 0) return;
    let cancelled = false;
    searchUsersWithFirestoreFallback(q)
      .then((found) => {
        if (!cancelled && found.length > 0) {
          setUsers((prev) => {
            const map = new Map(prev.map((u) => [u.id, u]));
            found.forEach((u) => map.set(u.id, u));
            return Array.from(map.values());
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [debouncedSearchTerm, rankedSearch.matches.length]);

  const emptySections = useMemo(
    () =>
      splitRecentAndSuggestedUsers(
        users,
        currentUser?.uid,
        recentPartnerIds,
        userProfile?.followingIds || []
      ),
    [users, currentUser?.uid, recentPartnerIds, userProfile?.followingIds]
  );

  const visibleCount = rankedSearch.hasQuery
    ? rankedSearch.ordered.length
    : emptySections.recentUsers.length + emptySections.suggestedUsers.length;

  const renderUserRow = (user: UserProfile) => {
    const safeName = getSafeUserDisplayName(user);
    const safeHandle = getSafeUsernameHandle(user);

    return (
      <div
        key={user.id}
        className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-3.5 sm:px-4 sm:py-3 shadow-xs flex items-center justify-between gap-3 transition hover:border-[#2563EB]/40"
      >
        <div
          onClick={() => openProfileSheet({ uid: user.id, initialProfile: user })}
          className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer"
        >
          <Avatar
            uid={user.id}
            src={getAvatar(user)}
            alt={safeName}
            fallbackName={safeName}
            size={46}
            showStatus={!user.isBanned}
            targetProfile={user}
            ringClassName="ring-2 ring-[#2563EB]/20"
          />

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <CrystalBadge
                email={user.email}
                userId={user.id}
                name={safeName}
                isPro={user.isPro}
                hasBlueStar={user.hasBlueStar || user.isPro}
                isSubAdmin={user.isSubAdmin || user.role === 'sub_admin'}
                size="md"
              />
              {user.isBanned ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200 uppercase">
                  <ShieldAlert size={10} />
                  Banned
                </span>
              ) : user.status === 'warned' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200 uppercase">
                  <AlertTriangle size={10} />
                  Warned
                </span>
              ) : (
                <DirectoryPresenceBadge user={user} />
              )}
            </div>
            <p className="text-xs font-mono text-[#2563EB] font-bold truncate mt-0.5">
              {safeHandle}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => handleToggleFollow(user)}
            className={`min-h-[38px] px-3 py-1.5 rounded-xl font-bold text-xs hidden sm:flex items-center gap-1 transition cursor-pointer ${
              followingMap[user.id]
                ? 'bg-teal-50 text-[#0D9488] border border-teal-200 hover:bg-teal-100'
                : 'bg-[#FAF7F2] text-[#1C1917] border border-[#D6D3CD] hover:bg-[#2563EB] hover:text-white hover:border-[#2563EB]'
            }`}
          >
            {followingMap[user.id] ? (
              <>
                <Check size={12} className="text-[#0D9488]" />
                <span>Following</span>
              </>
            ) : (
              <>
                <UserPlus size={12} />
                <span>Follow</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => handleMessageClick(user)}
            className="min-h-[38px] px-3.5 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1.5 transition bg-[#2563EB] hover:bg-blue-700 text-white cursor-pointer"
          >
            <MessageSquare size={13} />
            <span>Message</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="max-w-4xl mx-auto py-6 px-3 sm:px-6 space-y-5">
      <QuotaExceededBanner onRetry={() => loadDirectoryUsers(true)} />

      {successNotice && (
        <div className="p-4 rounded-2xl bg-teal-50 border border-teal-300 text-teal-950 text-xs sm:text-sm font-semibold flex items-center justify-between gap-3 animate-in fade-in">
          <span>{successNotice}</span>
          <button
            type="button"
            onClick={() => setSuccessNotice(null)}
            className="text-teal-800 hover:text-teal-950 text-xs px-2 py-1 rounded-lg hover:bg-teal-100"
          >
            ✕
          </button>
        </div>
      )}

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-3xl p-5 sm:p-6 shadow-xs flex items-center justify-between flex-wrap gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 text-[#2563EB] border border-blue-200/80 text-xs font-bold uppercase tracking-wider mb-2">
            <Users size={13} />
            <span>Community Directory</span>
          </div>
          <h2 className="text-2xl font-extrabold text-[var(--text-primary)] flex items-center gap-2">
            <span>WaveLink Members</span>
            {isLoading ? (
              <span className="inline-block h-6 w-12 rounded-lg bg-stone-200" />
            ) : (
              <span>({visibleCount})</span>
            )}
          </h2>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-1">
            Find anyone by name, @username, or email.
          </p>
        </div>

        {/* Search */}
        <div className="w-full sm:w-72">
          <SearchInput
            value={searchTerm}
            onChange={setSearchTerm}
            placeholder="Search name, @username, or email..."
            ariaLabel="Search members"
          />
        </div>
      </div>

      {isLoading ? (
        <UserDirectorySkeleton count={6} />
      ) : directoryError && users.length === 0 ? (
        <ErrorState
          isQuotaExceeded={directoryError.isQuota}
          message={directoryError.message}
          onRetry={() => loadDirectoryUsers(true)}
        />
      ) : visibleCount === 0 ? (
        <EmptyState
          icon={<Users size={24} />}
          title="No members found yet"
          message="Members who join WaveLink will appear here."
          actionLabel="Refresh"
          onAction={() => loadDirectoryUsers(true)}
        />
      ) : rankedSearch.hasQuery ? (
        <div className="space-y-4">
          {rankedSearch.matches.length > 0 ? (
            <div className="space-y-2.5">
              <p className="px-1 text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                Matching People ({rankedSearch.matches.length})
              </p>
              <div className="space-y-2">{rankedSearch.matches.map(renderUserRow)}</div>
            </div>
          ) : (
            <div className="px-4 py-3 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
              No direct match for &ldquo;{debouncedSearchTerm.trim()}&rdquo; — showing everyone below.
            </div>
          )}

          {rankedSearch.others.length > 0 && (
            <div className="space-y-2.5">
              <p className="px-1 text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                Everyone Else ({rankedSearch.others.length})
              </p>
              <div className="space-y-2">{rankedSearch.others.map(renderUserRow)}</div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {emptySections.recentUsers.length > 0 && (
            <div className="space-y-2.5">
              <p className="px-1 text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                Recent Chats ({emptySections.recentUsers.length})
              </p>
              <div className="space-y-2">{emptySections.recentUsers.map(renderUserRow)}</div>
            </div>
          )}

          <div className="space-y-2.5">
            <p className="px-1 text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
              {emptySections.recentUsers.length > 0
                ? `Suggested People (${emptySections.suggestedUsers.length})`
                : `Suggested & All People (${emptySections.suggestedUsers.length})`}
            </p>
            <div className="space-y-2">{emptySections.suggestedUsers.map(renderUserRow)}</div>
          </div>
        </div>
      )}
    </div>
  );
};
