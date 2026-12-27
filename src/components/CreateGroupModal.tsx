import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Check, Search, Users, X } from 'lucide-react';
import { getAvatar } from '../firebase';
import { Avatar } from './Avatar';
import { uploadChatFileToCloudinary } from '../utils/mediaStorage';
import { createGroupChat } from '../services/chatService';
import type { UserProfile } from '../types';

interface CreateGroupModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUserId: string;
  currentUserName: string;
  allUsers: UserProfile[];
  onGroupCreated: (groupId: string) => void;
}

const getPersonName = (user?: Partial<UserProfile> | null): string => {
  const dn = typeof user?.displayName === 'string' ? user.displayName.trim() : '';
  if (dn) return dn;
  const un = typeof user?.username === 'string' ? user.username.trim().replace(/^@+/, '') : '';
  if (un) return `@${un}`;
  return 'User';
};

export const CreateGroupModal: React.FC<CreateGroupModalProps> = ({
  isOpen,
  onClose,
  currentUserId,
  currentUserName,
  allUsers,
  onGroupCreated
}) => {
  const [groupName, setGroupName] = useState('');
  const [search, setSearch] = useState('');
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [photoURL, setPhotoURL] = useState('');
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const usersById = useMemo(() => {
    const map = new Map<string, UserProfile>();
    allUsers.forEach((u) => {
      if (u?.id) map.set(u.id, u);
    });
    return map;
  }, [allUsers]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^@+/, '').replace(/\s+/g, '');
    return allUsers.filter((u) => {
      if (!u || !u.id || u.id === currentUserId) return false;
      if (!q) return true;
      const dn = String(u.displayName || '').toLowerCase().replace(/\s+/g, '');
      const un = String(u.username || '').toLowerCase().replace(/^@+/, '').replace(/\s+/g, '');
      const em = String(u.email || '').toLowerCase().replace(/\s+/g, '');
      return dn.includes(q) || un.includes(q) || em.includes(q);
    });
  }, [allUsers, search, currentUserId]);

  if (!isOpen || typeof document === 'undefined') return null;

  const toggleUser = (uid: string) => {
    setSelectedUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingPhoto(true);
    setErrorText(null);
    try {
      const res = await uploadChatFileToCloudinary(file);
      if (res?.secureUrl) {
        setPhotoURL(res.secureUrl);
      }
    } catch (err: any) {
      setErrorText(err?.message || 'Could not upload group photo.');
    } finally {
      setIsUploadingPhoto(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleCreate = async () => {
    if (isCreating || isUploadingPhoto) return;
    const cleanName = groupName.trim();
    if (!cleanName) {
      setErrorText('Please enter a group name.');
      return;
    }
    if (selectedUids.length === 0) {
      setErrorText('Pick at least one member to add.');
      return;
    }

    setIsCreating(true);
    setErrorText(null);
    try {
      const groupId = await createGroupChat({
        creatorUid: currentUserId,
        creatorName: currentUserName,
        groupName: cleanName,
        memberUids: selectedUids,
        photoURL
      });
      setGroupName('');
      setSearch('');
      setSelectedUids([]);
      setPhotoURL('');
      onGroupCreated(groupId);
      onClose();
    } catch (err: any) {
      setErrorText(err?.message || 'Could not create group.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleDismiss = () => {
    if (isCreating) return;
    setErrorText(null);
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9995] bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={handleDismiss}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[88dvh] rounded-t-3xl sm:rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Users size={18} className="text-[var(--accent-primary)]" />
            <h3 className="text-base font-extrabold text-[var(--text-primary)]">New group</h3>
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Close"
            className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Group photo & name */}
        <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center gap-3 shrink-0">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            onChange={handlePhotoPick}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={isUploadingPhoto}
            aria-label="Upload group photo"
            className="w-12 h-12 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-hairline)] overflow-hidden flex items-center justify-center text-[var(--text-secondary)] shrink-0 cursor-pointer relative"
          >
            {photoURL ? (
              <img src={photoURL} alt="Group" className="w-full h-full object-cover" />
            ) : (
              <Camera size={18} />
            )}
            {isUploadingPhoto && (
              <span className="absolute inset-0 bg-black/45 text-white text-[10px] font-bold flex items-center justify-center">
                ...
              </span>
            )}
          </button>
          <input
            type="text"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            maxLength={80}
            placeholder="Group name"
            className="flex-1 py-2.5 px-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-hidden"
          />
        </div>

        {/* Selected member chips */}
        {selectedUids.length > 0 && (
          <div className="px-4 py-2.5 border-b border-[var(--border-hairline)] flex items-center gap-1.5 overflow-x-auto shrink-0">
            {selectedUids.map((uid) => {
              const user = usersById.get(uid);
              const name = getPersonName(user);
              return (
                <button
                  key={uid}
                  type="button"
                  onClick={() => toggleUser(uid)}
                  className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-full bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] text-xs font-bold shrink-0 cursor-pointer"
                >
                  <span className="max-w-[110px] truncate">{name}</span>
                  <X size={13} />
                </button>
              );
            })}
          </div>
        )}

        {/* Search input */}
        <div className="px-4 py-2.5 border-b border-[var(--border-hairline)] shrink-0">
          <div className="relative flex items-center">
            <Search size={15} className="absolute left-3.5 text-[var(--text-secondary)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search users to add..."
              className="w-full py-2 pl-9 pr-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-hidden"
            />
          </div>
        </div>

        {errorText && (
          <div className="px-4 py-2 bg-rose-500/10 text-xs font-semibold text-rose-500 shrink-0">
            {errorText}
          </div>
        )}

        {/* Searchable user list */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)] px-2 py-1">
          {filteredUsers.length === 0 ? (
            <p className="py-10 text-center text-xs text-[var(--text-secondary)]">No users found</p>
          ) : (
            filteredUsers.map((user) => {
              const isSelected = selectedUids.includes(user.id);
              const displayName = getPersonName(user);
              const handle = user.username ? `@${user.username.replace(/^@+/, '')}` : '';
              return (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => toggleUser(user.id)}
                  className="w-full px-3 py-2.5 flex items-center gap-3 rounded-2xl hover:bg-[var(--bg-subtle)] transition text-left cursor-pointer"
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
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-[var(--text-primary)] truncate">
                      {displayName}
                    </p>
                    {handle && (
                      <p className="text-xs text-[var(--text-secondary)] truncate">{handle}</p>
                    )}
                  </div>
                  <span
                    className={`w-6 h-6 rounded-full flex items-center justify-center border shrink-0 ${
                      isSelected
                        ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-white'
                        : 'border-[var(--border-hairline)]'
                    }`}
                  >
                    {isSelected && <Check size={14} />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-[var(--border-hairline)] shrink-0 safe-area-bottom">
          <button
            type="button"
            disabled={isCreating || isUploadingPhoto || !groupName.trim() || selectedUids.length === 0}
            onClick={handleCreate}
            className="w-full min-h-[48px] px-4 rounded-2xl bg-[var(--accent-primary)] text-white text-sm font-extrabold disabled:opacity-50 cursor-pointer"
          >
            {isCreating
              ? 'Creating...'
              : `Create${selectedUids.length > 0 ? ` (${selectedUids.length + 1})` : ''}`}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
