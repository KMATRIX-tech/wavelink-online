import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  db,
  handleFirestoreError,
  OperationType,
  batchCacheUserProfiles,
  notifyQuotaExceeded,
  isFirestoreQuotaError,
  normalizeUserProfileData,
  resolveUserAvatarUrl
} from '../firebase';
import { collection, query, orderBy, getDocs, where, limit } from 'firebase/firestore';
import { UserProfile } from '../types';
import { CrystalBadge } from './CrystalBadge';
import { UserDirectorySkeleton } from './PostSkeleton';
import { Users, Search, MessageSquare, Shield, AlertTriangle, ShieldAlert, Sparkles, UserPlus, Check, RefreshCw } from 'lucide-react';
import { isSuperAdminEmail } from '../firebase';
import { toggleFollowUser } from '../services/notificationService';
import { QuotaExceededBanner } from './QuotaExceededBanner';
import { Avatar } from './Avatar';
import { openProfileSheet } from '../context/ProfileSheetContext';
import { usePresence } from '../context/PresenceContext';
import {
  shouldHideTeenFromSearch,
  getTeenRestrictionState,
  submitTeenFollowRequest
} from '../services/parentalService';
import { EmptyState, ErrorState, SearchInput, emitAppToast } from './ui';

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
  const { currentUser, userProfile, isSuperAdmin, isSubAdmin } = useAuth();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [directoryError, setDirectoryError] = useState<{ message: string; isQuota: boolean } | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [followingMap, setFollowingMap] = useState<Record<string, boolean>>({});

  const handleMessageClick = (targetUser: UserProfile) => {
    onStartChat(targetUser.id);
  };

  const [pendingFollowMap, setPendingFollowMap] = useState<Record<string, boolean>>({});

  const handleToggleFollow = async (targetUser: UserProfile) => {
    if (!currentUser || pendingFollowMap[targetUser.id]) return;
    const alreadyFollowing = Boolean(followingMap[targetUser.id]);
    const targetTeen = getTeenRestrictionState(targetUser);
    if (!alreadyFollowing && targetTeen.isTeen && targetTeen.requireFollowerApproval) {
      const reqRes = await submitTeenFollowRequest(targetUser.id);
      setSuccessNotice(
        reqRes.success
          ? `Follow request sent for ${targetUser.displayName}'s parent approval.`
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
        currentUser.displayName || 'A waver',
        targetUser.id,
        targetUser.displayName,
        alreadyFollowing
      );
      setFollowingMap((prev) => ({ ...prev, [targetUser.id]: isNowFollowing }));
      setSuccessNotice(
        isNowFollowing
          ? `You are now following ${targetUser.displayName} 🌟`
          : `Unfollowed ${targetUser.displayName}`
      );
      setTimeout(() => setSuccessNotice(null), 3000);
    } catch {
      setFollowingMap((prev) => ({ ...prev, [targetUser.id]: alreadyFollowing }));
      emitAppToast("Couldn't save action. Try again.", 'error');
    } finally {
      setPendingFollowMap((prev) => ({ ...prev, [targetUser.id]: false }));
    }
  };

  const [isRefreshing, setIsRefreshing] = useState(false);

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

  // Load directory profiles without orderBy(createdAt) so docs missing createdAt are never excluded
  const loadDirectoryUsers = async (showSpinner = false) => {
    if (showSpinner) setIsRefreshing(true);
    else setIsLoading(true);
    setDirectoryError(null);
    try {
      const q = query(collection(db, 'users'), limit(500));
      const snapshot = await getDocs(q);
      const list: UserProfile[] = [];
      snapshot.forEach((d) => list.push(normalizeUserProfileData(d.id, d.data()) as UserProfile));
      list.sort((a, b) => {
        const msA = a.createdAt || a.updatedAt ? Date.parse(a.createdAt || a.updatedAt || '') || 0 : 0;
        const msB = b.createdAt || b.updatedAt ? Date.parse(b.createdAt || b.updatedAt || '') || 0 : 0;
        return msB - msA;
      });
      batchCacheUserProfiles(list);
      setUsers(list);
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
    loadDirectoryUsers();
  }, [currentUser?.uid]);

  const normalizedSearch = searchTerm.trim().toLowerCase();
  const normalizedHandleSearch = normalizedSearch.replace(/^@+/, '');

  const filteredUsers = users.filter((u) => {
    const isConnected =
      Boolean(followingMap[u.id]) ||
      (userProfile?.followingIds || []).includes(u.id) ||
      (u.followingIds || []).includes(currentUser?.uid || '');
    if (shouldHideTeenFromSearch(u, userProfile, isConnected, isSuperAdmin || isSubAdmin)) {
      return false;
    }
    if (!normalizedSearch) return true;
    const displayName = (u.displayName || 'User').toLowerCase();
    const rawUsername = (u.username || '').toLowerCase();
    const cleanUsername = rawUsername.replace(/^@+/, '');
    const email = (u.email || '').toLowerCase();
    const bio = (u.bio || '').toLowerCase();

    const matchesSearch =
      displayName.includes(normalizedSearch) ||
      (normalizedHandleSearch.length > 0 && displayName.includes(normalizedHandleSearch)) ||
      rawUsername.includes(normalizedSearch) ||
      (normalizedHandleSearch.length > 0 && cleanUsername.includes(normalizedHandleSearch)) ||
      email.includes(normalizedSearch) ||
      email.includes(normalizedHandleSearch) ||
      bio.includes(normalizedSearch);
    return matchesSearch;
  });

  return (
    <div className="max-w-5xl mx-auto py-6 px-3 sm:px-6 space-y-6">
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
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-3xl p-6 shadow-xs flex items-center justify-between flex-wrap gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 text-[#2563EB] border border-blue-200/80 text-xs font-bold uppercase tracking-wider mb-2">
            <Users size={13} />
            <span>Community Directory</span>
          </div>
          <h2 className="text-2xl font-extrabold text-[#1C1917] flex items-center gap-2">
            <span>WaveLink Members</span>
            {isLoading ? (
              <span className="inline-block h-6 w-12 rounded-lg bg-stone-200" />
            ) : (
              <span>({users.length})</span>
            )}
          </h2>
          <p className="text-xs sm:text-sm text-[#57534E] mt-1">
            Real registered members across the network. Zero bot profiles or artificial activity.
          </p>
        </div>

        {/* Search */}
        <div className="w-full sm:w-64">
          <SearchInput
            value={searchTerm}
            onChange={setSearchTerm}
            placeholder="Search members..."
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
      ) : filteredUsers.length === 0 ? (
        <EmptyState
          icon={<Users size={24} />}
          title={searchTerm ? 'No matching members' : 'No members found yet'}
          message={
            searchTerm
              ? 'Try another name, handle, or keyword.'
              : 'Members who join WaveLink will appear here.'
          }
          actionLabel={searchTerm ? 'Clear search' : 'Refresh'}
          onAction={() => {
            if (searchTerm) setSearchTerm('');
            else loadDirectoryUsers(true);
          }}
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredUsers.map((user) => {
            const isMe = user.id === currentUser?.uid;

            return (
              <div
                key={user.id}
                className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-3xl p-5 shadow-xs flex flex-col justify-between transition hover:border-[#2563EB]/40 hover:shadow-sm"
              >
                <div>
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <Avatar
                      uid={user.id}
                      src={resolveUserAvatarUrl(user.id, user.photoURL, user)}
                      alt={user.displayName || 'User'}
                      fallbackName={user.displayName || 'User'}
                      size={48}
                      showStatus={!user.isBanned}
                      targetProfile={user}
                      onClick={() => openProfileSheet({ uid: user.id, initialProfile: user })}
                      ringClassName="ring-2 ring-[#2563EB]/20 cursor-pointer"
                    />

                    <div>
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
                  </div>

                  <div className="mb-2">
                    <button
                      type="button"
                      onClick={() => openProfileSheet({ uid: user.id, initialProfile: user })}
                      className="text-left hover:underline cursor-pointer"
                    >
                      <CrystalBadge
                        email={user.email}
                        name={user.displayName || 'User'}
                        isPro={user.isPro}
                        hasBlueStar={user.hasBlueStar || user.isPro}
                        isSubAdmin={user.isSubAdmin || user.role === 'sub_admin'}
                        size="md"
                      />
                    </button>
                    <div className="flex items-center gap-1.5 text-xs text-[#57534E] mt-0.5">
                      <span className="font-mono text-[#2563EB] font-bold">
                        {user.username || (user.email ? `@${user.email.split('@')[0]}` : '@user')}
                      </span>
                      <span>·</span>
                      <span className="truncate">{user.email || 'No email'}</span>
                    </div>
                  </div>

                  <p className="text-xs text-[#57534E] line-clamp-2 mb-4 leading-relaxed">
                    {user.bio || 'WaveLink Community Member'}
                  </p>
                </div>

                <div className="pt-3 border-t border-[#EFECE6] flex items-center justify-between text-xs gap-2">
                  <span className="text-[11px] font-medium text-[#57534E]">
                    Joined {user.createdAt ? new Date(user.createdAt).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : 'Member'}
                  </span>

                  {!isMe && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleFollow(user)}
                        className={`px-3 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1 transition ${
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
                        className="px-3 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1.5 transition bg-blue-500/15 hover:bg-blue-500/25 text-[#2563EB] dark:text-blue-300 border border-blue-500/30 cursor-pointer"
                      >
                        <MessageSquare size={13} />
                        <span>Message</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
