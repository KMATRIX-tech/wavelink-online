import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Clock,
  LogOut,
  Search,
  Shield,
  ShieldOff,
  UserMinus,
  UserPlus,
  Users,
  X
} from 'lucide-react';
import { getAvatar } from '../firebase';
import { Avatar } from './Avatar';
import {
  addGroupMembers,
  leaveGroup,
  removeGroupMember,
  toggleGroupAdmin,
  updateGroupSettings,
  DISAPPEARING_OPTIONS,
  setDisappearingMessages
} from '../services/chatService';
import type { UserProfile } from '../types';

export interface GroupChatDoc {
  id: string;
  name?: string;
  photoURL?: string;
  members?: string[];
  admins?: string[];
  createdBy?: string;
  joinedAt?: Record<string, number>;
  settings?: {
    onlyAdminsCanAdd?: boolean;
    onlyAdminsCanLeave?: boolean;
  };
  disappearingDurationSec?: number;
}

interface GroupInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  group: GroupChatDoc | null;
  currentUserId: string;
  currentUserName: string;
  allUsers: UserProfile[];
  usersById: Map<string, UserProfile>;
  onLeftGroup: () => void;
}

const getPersonName = (user?: Partial<UserProfile> | null): string => {
  const dn = typeof user?.displayName === 'string' ? user.displayName.trim() : '';
  if (dn) return dn;
  const un = typeof user?.username === 'string' ? user.username.trim().replace(/^@+/, '') : '';
  if (un) return `@${un}`;
  return 'User';
};

export const GroupInfoModal: React.FC<GroupInfoModalProps> = ({
  isOpen,
  onClose,
  group,
  currentUserId,
  currentUserName,
  allUsers,
  usersById,
  onLeftGroup
}) => {
  const [isAddMode, setIsAddMode] = useState(false);
  const [addSearch, setAddSearch] = useState('');
  const [pickedUids, setPickedUids] = useState<string[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'leave' }
    | { type: 'remove'; targetUid: string; targetName: string }
    | null
  >(null);

  const members = Array.isArray(group?.members) ? group!.members! : [];
  const admins = Array.isArray(group?.admins) ? group!.admins! : [];
  const isMember = members.includes(currentUserId);
  const isAdmin = admins.includes(currentUserId);
  const onlyAdminsCanAdd = group?.settings?.onlyAdminsCanAdd !== false;
  const onlyAdminsCanLeave = Boolean(group?.settings?.onlyAdminsCanLeave);
  const canAddPeople = isMember && (isAdmin || !onlyAdminsCanAdd);
  const canLeave = isMember && (isAdmin || !onlyAdminsCanLeave);

  const availableToAdd = useMemo(() => {
    const q = addSearch.trim().toLowerCase().replace(/^@+/, '').replace(/\s+/g, '');
    return allUsers.filter((u) => {
      if (!u || !u.id || members.includes(u.id)) return false;
      if (!q) return true;
      const dn = String(u.displayName || '').toLowerCase().replace(/\s+/g, '');
      const un = String(u.username || '').toLowerCase().replace(/^@+/, '').replace(/\s+/g, '');
      const em = String(u.email || '').toLowerCase().replace(/\s+/g, '');
      return dn.includes(q) || un.includes(q) || em.includes(q);
    });
  }, [allUsers, members, addSearch]);

  if (!isOpen || !group || typeof document === 'undefined') return null;

  const resolveName = (uid: string) => {
    if (uid === currentUserId) return currentUserName || 'You';
    return getPersonName(usersById.get(uid));
  };

  const handleToggleSetting = async (key: 'onlyAdminsCanAdd' | 'onlyAdminsCanLeave', nextVal: boolean) => {
    if (!isAdmin || busyKey) return;
    setBusyKey(key);
    setErrorText(null);
    try {
      await updateGroupSettings({
        groupId: group.id,
        actorUid: currentUserId,
        settingsPatch: { [key]: nextVal }
      });
    } catch (err: any) {
      setErrorText(err?.message || 'Could not update setting.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleAdmin = async (targetUid: string, targetName: string, makeAdmin: boolean) => {
    if (!isAdmin || busyKey) return;
    setBusyKey(`admin_${targetUid}`);
    setErrorText(null);
    try {
      await toggleGroupAdmin({
        groupId: group.id,
        actorUid: currentUserId,
        actorName: currentUserName,
        targetUid,
        targetName,
        makeAdmin
      });
    } catch (err: any) {
      setErrorText(err?.message || 'Could not update admin status.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmRemove = async (targetUid: string, targetName: string) => {
    if (!isAdmin || busyKey) return;
    setConfirmAction(null);
    setBusyKey(`remove_${targetUid}`);
    setErrorText(null);
    try {
      await removeGroupMember({
        groupId: group.id,
        actorUid: currentUserId,
        actorName: currentUserName,
        targetUid,
        targetName
      });
    } catch (err: any) {
      setErrorText(err?.message || 'Could not remove member.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmLeave = async () => {
    if (!canLeave || busyKey) return;
    setConfirmAction(null);
    setBusyKey('leave');
    setErrorText(null);
    try {
      await leaveGroup({
        groupId: group.id,
        userUid: currentUserId,
        userName: currentUserName,
        resolveName
      });
      onClose();
      onLeftGroup();
    } catch (err: any) {
      setErrorText(err?.message || 'Could not leave group.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddSelected = async () => {
    if (!canAddPeople || pickedUids.length === 0 || busyKey) return;
    setBusyKey('add_members');
    setErrorText(null);
    try {
      await addGroupMembers({
        groupId: group.id,
        actorUid: currentUserId,
        actorName: currentUserName,
        usersToAdd: pickedUids.map((uid) => ({ id: uid, name: resolveName(uid) }))
      });
      setPickedUids([]);
      setAddSearch('');
      setIsAddMode(false);
    } catch (err: any) {
      setErrorText(err?.message || 'Could not add people.');
    } finally {
      setBusyKey(null);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9995] bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[88dvh] rounded-t-3xl sm:rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between shrink-0">
          <h3 className="text-base font-extrabold text-[var(--text-primary)]">
            {isAddMode ? 'Add people' : 'Group info'}
          </h3>
          <button
            type="button"
            onClick={() => (isAddMode ? setIsAddMode(false) : onClose())}
            aria-label="Close"
            className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {errorText && (
          <div className="px-4 py-2 bg-rose-500/10 text-xs font-semibold text-rose-500 shrink-0">
            {errorText}
          </div>
        )}

        {isAddMode ? (
          <>
            <div className="px-4 py-2.5 border-b border-[var(--border-hairline)] shrink-0">
              <div className="relative flex items-center">
                <Search size={15} className="absolute left-3.5 text-[var(--text-secondary)]" />
                <input
                  type="text"
                  value={addSearch}
                  onChange={(e) => setAddSearch(e.target.value)}
                  placeholder="Search people..."
                  className="w-full py-2 pl-9 pr-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-hidden"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)] px-2 py-1">
              {availableToAdd.length === 0 ? (
                <p className="py-10 text-center text-xs text-[var(--text-secondary)]">
                  Everyone matching is already in this group
                </p>
              ) : (
                availableToAdd.map((user) => {
                  const selected = pickedUids.includes(user.id);
                  const displayName = getPersonName(user);
                  return (
                    <button
                      key={user.id}
                      type="button"
                      onClick={() =>
                        setPickedUids((prev) =>
                          prev.includes(user.id)
                            ? prev.filter((id) => id !== user.id)
                            : [...prev, user.id]
                        )
                      }
                      className="w-full px-3 py-2.5 flex items-center gap-3 rounded-2xl hover:bg-[var(--bg-subtle)] text-left cursor-pointer"
                    >
                      <Avatar
                        uid={user.id}
                        src={getAvatar(user)}
                        alt={displayName}
                        fallbackName={displayName}
                        targetProfile={user}
                        size={40}
                        className="rounded-full shrink-0"
                      />
                      <span className="flex-1 text-sm font-bold text-[var(--text-primary)] truncate">
                        {displayName}
                      </span>
                      <span
                        className={`w-6 h-6 rounded-full flex items-center justify-center border shrink-0 ${
                          selected
                            ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-white'
                            : 'border-[var(--border-hairline)]'
                        }`}
                      >
                        {selected && <Check size={14} />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
            <div className="p-4 border-t border-[var(--border-hairline)] shrink-0 safe-area-bottom">
              <button
                type="button"
                disabled={pickedUids.length === 0 || busyKey === 'add_members'}
                onClick={handleAddSelected}
                className="w-full min-h-[46px] rounded-2xl bg-[var(--accent-primary)] text-white text-sm font-extrabold disabled:opacity-50 cursor-pointer"
              >
                {busyKey === 'add_members'
                  ? 'Adding...'
                  : `Add${pickedUids.length > 0 ? ` (${pickedUids.length})` : ''}`}
              </button>
            </div>
          </>
        ) : (
          <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
            {/* Group identity */}
            <div className="p-5 flex flex-col items-center text-center gap-2">
              <div className="w-16 h-16 rounded-full bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] overflow-hidden flex items-center justify-center">
                {group.photoURL ? (
                  <img src={group.photoURL} alt={group.name || 'Group'} className="w-full h-full object-cover" />
                ) : (
                  <Users size={28} />
                )}
              </div>
              <h4 className="text-lg font-extrabold text-[var(--text-primary)]">
                {group.name || 'Group'}
              </h4>
              <p className="text-xs font-semibold text-[var(--text-secondary)]">
                {members.length} member{members.length === 1 ? '' : 's'}
              </p>
            </div>

            {/* Disappearing messages (any member can change) */}
            <div className="p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <Clock size={15} className="text-[var(--accent-primary)] shrink-0" />
                <p className="text-sm font-bold text-[var(--text-primary)]">
                  Disappearing messages
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DISAPPEARING_OPTIONS.map((opt) => {
                  const active = Number(group.disappearingDurationSec || 0) === opt.seconds;
                  return (
                    <button
                      key={opt.seconds}
                      type="button"
                      disabled={busyKey === 'disappearing'}
                      onClick={async () => {
                        if (active) return;
                        setBusyKey('disappearing');
                        setErrorText(null);
                        try {
                          await setDisappearingMessages({
                            chatId: group.id,
                            durationSec: opt.seconds,
                            actorUid: currentUserId,
                            actorName: currentUserName
                          });
                        } catch (err: any) {
                          setErrorText(err?.message || 'Could not update disappearing messages.');
                        } finally {
                          setBusyKey(null);
                        }
                      }}
                      className={`px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer disabled:opacity-50 ${
                        active
                          ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-white'
                          : 'bg-[var(--bg-subtle)] border-[var(--border-hairline)] text-[var(--text-primary)] hover:opacity-90'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Admin-only settings */}
            {isAdmin && (
              <div className="p-4 space-y-3">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                  Admin settings
                </p>
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    Only admins can add people
                  </span>
                  <input
                    type="checkbox"
                    checked={onlyAdminsCanAdd}
                    disabled={busyKey === 'onlyAdminsCanAdd'}
                    onChange={(e) => handleToggleSetting('onlyAdminsCanAdd', e.target.checked)}
                    className="w-5 h-5 accent-[var(--accent-primary)] cursor-pointer"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    Only admins can leave
                  </span>
                  <input
                    type="checkbox"
                    checked={onlyAdminsCanLeave}
                    disabled={busyKey === 'onlyAdminsCanLeave'}
                    onChange={(e) => handleToggleSetting('onlyAdminsCanLeave', e.target.checked)}
                    className="w-5 h-5 accent-[var(--accent-primary)] cursor-pointer"
                  />
                </label>
              </div>
            )}

            {/* Add people action */}
            {canAddPeople && (
              <div className="p-2">
                <button
                  type="button"
                  onClick={() => setIsAddMode(true)}
                  className="w-full px-3 py-3 rounded-2xl hover:bg-[var(--bg-subtle)] flex items-center gap-3 text-sm font-bold text-[var(--accent-primary)] cursor-pointer"
                >
                  <UserPlus size={18} />
                  <span>Add people</span>
                </button>
              </div>
            )}

            {/* Members list */}
            <div className="p-3 space-y-1">
              <p className="px-2 pb-1 text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                Members ({members.length})
              </p>
              {members.map((uid) => {
                const profile = usersById.get(uid);
                const name = uid === currentUserId ? `${currentUserName || 'You'} (You)` : getPersonName(profile);
                const rawName = resolveName(uid);
                const memberIsAdmin = admins.includes(uid);
                const memberIsCreator = uid === group.createdBy;
                const showAdminControls = isAdmin && uid !== currentUserId;

                return (
                  <div
                    key={uid}
                    className="px-2 py-2 flex items-center gap-2.5 rounded-2xl hover:bg-[var(--bg-subtle)]"
                  >
                    <Avatar
                      uid={uid}
                      src={profile ? getAvatar(profile) : undefined}
                      alt={rawName}
                      fallbackName={rawName}
                      targetProfile={profile}
                      size={38}
                      className="rounded-full shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-sm font-bold text-[var(--text-primary)] truncate">
                          {name}
                        </span>
                        {memberIsAdmin && (
                          <span className="px-1.5 py-0.5 rounded-md bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] text-[10px] font-extrabold shrink-0">
                            Admin
                          </span>
                        )}
                      </div>
                      {memberIsCreator && (
                        <span className="text-[10px] text-[var(--text-secondary)] font-semibold">
                          Creator
                        </span>
                      )}
                    </div>

                    {showAdminControls && (
                      <div className="flex items-center gap-1 shrink-0">
                        {!memberIsCreator && (
                          <button
                            type="button"
                            disabled={busyKey === `admin_${uid}`}
                            onClick={() => handleToggleAdmin(uid, rawName, !memberIsAdmin)}
                            title={memberIsAdmin ? 'Remove admin' : 'Make admin'}
                            aria-label={memberIsAdmin ? 'Remove admin' : 'Make admin'}
                            className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                          >
                            {memberIsAdmin ? <ShieldOff size={15} /> : <Shield size={15} />}
                          </button>
                        )}
                        {!memberIsCreator && (
                          <button
                            type="button"
                            disabled={busyKey === `remove_${uid}`}
                            onClick={() =>
                              setConfirmAction({ type: 'remove', targetUid: uid, targetName: rawName })
                            }
                            title="Remove member"
                            aria-label="Remove member"
                            className="w-8 h-8 rounded-full flex items-center justify-center text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                          >
                            <UserMinus size={15} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Leave group */}
            {isMember && (
              <div className="p-3 safe-area-bottom">
                {canLeave ? (
                  <button
                    type="button"
                    disabled={busyKey === 'leave'}
                    onClick={() => setConfirmAction({ type: 'leave' })}
                    className="w-full min-h-[44px] px-4 rounded-2xl bg-rose-500/10 hover:bg-rose-500/15 text-rose-500 text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <LogOut size={16} />
                    <span>{busyKey === 'leave' ? 'Leaving...' : 'Leave group'}</span>
                  </button>
                ) : (
                  <p className="text-center text-xs font-semibold text-[var(--text-secondary)] py-2">
                    Only admins can leave this group.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* In-app confirm dialog */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-[9999] bg-black/50 flex items-center justify-center p-4"
          onClick={() => setConfirmAction(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-xl p-5 space-y-3"
          >
            <h4 className="text-base font-extrabold text-[var(--text-primary)]">
              {confirmAction.type === 'leave'
                ? 'Leave this group?'
                : `Remove ${confirmAction.targetName}?`}
            </h4>
            <p className="text-xs text-[var(--text-secondary)]">
              {confirmAction.type === 'leave'
                ? 'If you are the last admin, the oldest member will become admin.'
                : 'They will no longer be able to read or send messages in this group.'}
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="min-h-[38px] px-4 rounded-xl text-xs font-bold text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() =>
                  confirmAction.type === 'leave'
                    ? handleConfirmLeave()
                    : handleConfirmRemove(confirmAction.targetUid, confirmAction.targetName)
                }
                className="min-h-[38px] px-4 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-extrabold cursor-pointer"
              >
                {confirmAction.type === 'leave' ? 'Leave' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
};
