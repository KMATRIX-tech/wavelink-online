import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../context/AuthContext';
import {
  db,
  fetchUserProfileCached,
  getAvatar
} from '../firebase';
import {
  subscribeToUsers,
  getLiveUsersSnapshot,
  fetchAllUsersUnfiltered,
  searchUsersWithFirestoreFallback
} from '../utils/userSearch';
import {
  doc,
  onSnapshot
} from 'firebase/firestore';
import { ChannelMessage, UserProfile, CallRecipient } from '../types';
import { Avatar } from './Avatar';
import {
  uploadChatFileToCloudinary,
  uploadVideoChunkedToServer
} from '../utils/mediaStorage';
import {
  Send,
  Plus,
  X,
  Search,
  Check,
  CheckCheck,
  Mic,
  ArrowLeft,
  Video,
  PhoneCall,
  Clock,
  AlertTriangle,
  Reply,
  Copy,
  Trash2,
  Users,
  Smile,
  MoreVertical,
  Palette
} from 'lucide-react';
import { computeDmConversationId } from '../utils/chatIds';
import {
  sendMessage,
  sendGroupMessage,
  isGroupChatId,
  listenMessages,
  listenUserChats,
  resolveOtherParticipantId,
  markChatRead,
  markMessagesDelivered,
  markIncomingChatDelivered,
  markMessagesRead,
  repairChatLastMessage,
  getMessagePreviewText,
  deleteMessageForMe,
  deleteMessageForEveryone,
  DISAPPEARING_OPTIONS,
  getDisappearingLabel,
  setDisappearingMessages,
  purgeExpiredMessages
} from '../services/chatService';
import { CreateGroupModal } from './CreateGroupModal';
import { GroupInfoModal, type GroupChatDoc } from './GroupInfoModal';
import { EmojiStickerPanel, type SelectedStickerPayload } from './EmojiStickerPanel';
import { renderBuiltInSticker } from '../data/stickerPacks';
import {
  formatPresenceSubtitle,
  formatPresenceTime12h,
  isUserOnlineFromLastSeen,
  canUserShareLastSeenAndReceipts,
  parseTimestampToMs
} from '../utils/presenceFormat';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { ChatThemeModal } from './ChatThemeModal';
import {
  ChatThemeConfig,
  getContrastTextColor,
  getPresetById,
  isEffectiveWallpaperDark,
  loadChatTheme,
  readCurrentAccentColor
} from '../utils/chatThemeStorage';
import { triggerOneSignalNotifyNonBlocking } from '../services/nativePushService';

interface ChatChannelsViewProps {
  onOpenCall: (type: 'video' | 'voice', recipient?: CallRecipient) => void;
  activeConversationId: string;
  onSelectConversation: (conversationId: string) => void;
  focusInputNonce?: number;
}

type LocalChatMessage = ChannelMessage & {
  hasFailed?: boolean;
  errorText?: string;
  isSending?: boolean;
  _hasPendingWrites?: boolean;
  isSystem?: boolean;
  systemAction?: string;
  type?: string;
  stickerId?: string;
  stickerPack?: string;
  stickerUrl?: string;
  expiresAt?: string;
  expiresAtMs?: number;
};

const getReadableError = (err: unknown): string => {
  if (!err) return 'Failed to send message';
  if (typeof err === 'string') return err;
  const e = err as { code?: string; message?: string };
  if (e.code && e.message) return `${e.code}: ${e.message}`;
  if (e.message) return e.message;
  if (e.code) return e.code;
  return String(err);
};

const getInboxPersonName = (user?: Partial<UserProfile> | null): string => {
  const dn = typeof user?.displayName === 'string' ? user.displayName.trim() : '';
  if (dn && dn.toLowerCase() !== 'chat') return dn;
  const rawUname = typeof user?.username === 'string' ? user.username.trim().replace(/^@+/, '') : '';
  if (rawUname) return `@${rawUname}`;
  return 'User';
};

const getInboxPreview = (convo: any): string => {
  const raw =
    typeof convo?.lastMessage === 'string' && convo.lastMessage.trim()
      ? convo.lastMessage.trim()
      : typeof convo?.lastMessageText === 'string' && convo.lastMessageText.trim()
      ? convo.lastMessageText.trim()
      : '';
  if (raw) {
    if (raw === '🎵 Voice note') return 'Voice note';
    if (raw === '📷 Photo') return 'Photo';
    if (raw === '🎬 Video') return 'Video';
    return raw;
  }
  const mediaType = String(convo?.lastMessageType || convo?.mediaType || '').toLowerCase();
  if (mediaType === 'audio') return 'Voice note';
  if (mediaType === 'video') return 'Video';
  if (mediaType === 'image') return 'Photo';
  return '';
};

const formatConvoTime = (iso?: string): string => {
  if (!iso) return '';
  const date = new Date(iso);
  if (isNaN(date.getTime())) return '';
  const now = new Date();
  const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const msgDayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((todayStart - msgDayStart) / 86400000);
  if (diffDays === 0) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  if (diffDays === 1) return 'Yesterday';
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

const formatMessageTime = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
};

const getDateDividerLabel = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const msgDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - msgDayStart) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
};

export const ChatChannelsView: React.FC<ChatChannelsViewProps> = ({
  onOpenCall,
  activeConversationId,
  onSelectConversation,
  focusInputNonce
}) => {
  const { currentUser, userProfile } = useAuth();
  const { language } = useLanguage();
  const { isDarkTheme, isChristmasTheme, colorTheme } = useTheme();

  // State
  const [conversations, setConversations] = useState<any[]>([]);
  const [chatError, setChatError] = useState<string | null>(null);
  const [inboxError, setInboxError] = useState<string | null>(null);
  const [serverMessages, setServerMessages] = useState<LocalChatMessage[]>([]);
  const [pendingMessages, setPendingMessages] = useState<LocalChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [isNewChatOpen, setIsNewChatOpen] = useState(false);
  const [newChatSearch, setNewChatSearch] = useState('');
  const [allPlatformUsers, setAllPlatformUsers] = useState<UserProfile[]>(() => getLiveUsersSnapshot());
  const [resolvedPeerProfiles, setResolvedPeerProfiles] = useState<Record<string, UserProfile>>({});
  const [isSearchingUsers, setIsSearchingUsers] = useState(false);
  const [activeRecipient, setActiveRecipient] = useState<UserProfile | null>(null);
  const [activeGroupDoc, setActiveGroupDoc] = useState<GroupChatDoc | null>(null);
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [isGroupInfoOpen, setIsGroupInfoOpen] = useState(false);
  const [isEmojiPanelOpen, setIsEmojiPanelOpen] = useState(false);
  const [isChatSettingsOpen, setIsChatSettingsOpen] = useState(false);
  const [isChatThemeOpen, setIsChatThemeOpen] = useState(false);
  const [activeChatTheme, setActiveChatTheme] = useState<ChatThemeConfig | null>(null);
  const [activeChatDisappearingSec, setActiveChatDisappearingSec] = useState<number>(0);
  const [isUpdatingDisappearing, setIsUpdatingDisappearing] = useState(false);
  const [fullscreenMedia, setFullscreenMedia] = useState<{ type: 'image' | 'video'; url: string } | null>(null);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceRecordSeconds, setVoiceRecordSeconds] = useState(0);
  const [presenceNow, setPresenceNow] = useState<number>(() => Date.now());
  const [livePeerProfile, setLivePeerProfile] = useState<UserProfile | null>(null);
  const [replyingTo, setReplyingTo] = useState<LocalChatMessage | null>(null);
  const [actionMenuMsg, setActionMenuMsg] = useState<LocalChatMessage | null>(null);
  const [menuAnchorRect, setMenuAnchorRect] = useState<{
    top: number;
    bottom: number;
    left: number;
    right: number;
    isOwn: boolean;
  } | null>(null);
  const [deleteDialogMsg, setDeleteDialogMsg] = useState<LocalChatMessage | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [swipeState, setSwipeState] = useState<{ msgId: string; offsetX: number } | null>(null);
  const [localHiddenMsgIds, setLocalHiddenMsgIds] = useState<Record<string, boolean>>({});
  const [localDeletedEveryoneIds, setLocalDeletedEveryoneIds] = useState<Record<string, boolean>>({});

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const inputBarRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const voiceMediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<number | null>(null);
  const repairedChatIdsRef = useRef<Set<string>>(new Set());
  const requestedPeerIdsRef = useRef<Set<string>>(new Set());
  const deliveredChatKeysRef = useRef<Set<string>>(new Set());
  const deliveredMsgIdsRef = useRef<Set<string>>(new Set());
  const readMsgIdsRef = useRef<Set<string>>(new Set());
  const latestMsgsRef = useRef<LocalChatMessage[]>([]);
  const longPressTimerRef = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; msgId: string; isDeleted: boolean } | null>(null);
  const swipeLockedRef = useRef<'none' | 'horizontal' | 'vertical'>('none');
  const swipeOffsetRef = useRef<number>(0);
  const swipeVibratedRef = useRef<boolean>(false);
  const highlightTimerRef = useRef<number | null>(null);
  const purgedInboxIdsRef = useRef<Set<string>>(new Set());

  const activeChannel = activeConversationId;
  const isGroupChat = Boolean(activeChannel && isGroupChatId(activeChannel));
  const myPrivacyAllowsReceipts = canUserShareLastSeenAndReceipts(userProfile);
  const isGroupMember = Boolean(
    !isGroupChat ||
      !activeGroupDoc ||
      (currentUser?.uid && Array.isArray(activeGroupDoc.members) && activeGroupDoc.members.includes(currentUser.uid))
  );
  const isGroupAdmin = Boolean(
    isGroupChat &&
      currentUser?.uid &&
      Array.isArray(activeGroupDoc?.admins) &&
      activeGroupDoc.admins.includes(currentUser.uid)
  );

  // Build quick lookup map from shared live users list + cached peer lookups
  const usersById = useMemo(() => {
    const map = new Map<string, UserProfile>();
    Object.values(resolvedPeerProfiles).forEach((p) => {
      if (p?.id) map.set(p.id, p);
    });
    allPlatformUsers.forEach((p) => {
      if (p?.id) map.set(p.id, p);
    });
    return map;
  }, [allPlatformUsers, resolvedPeerProfiles]);

  // Subscribe to the single shared live users list
  useEffect(() => {
    const unsub = subscribeToUsers((liveUsers) => {
      setAllPlatformUsers(liveUsers);
    });
    if (getLiveUsersSnapshot().length === 0) {
      fetchAllUsersUnfiltered(false)
        .then((users) => {
          if (users?.length) setAllPlatformUsers(users);
        })
        .catch(() => {});
    }
    return () => {
      unsub();
    };
  }, []);

  // Lightweight 30s tick so "online" transitions to "Last seen..." smoothly after 90s
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        setPresenceNow(Date.now());
      }
    }, 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Load user chats for inbox & mark newly received incoming chats as delivered
  useEffect(() => {
    if (!currentUser?.uid) return;
    setInboxError(null);
    const unsub = listenUserChats(
      currentUser.uid,
      (rawList: any) => {
        const sorted = [...(rawList || [])].sort((a: any, b: any) => {
          const ta = new Date(a.lastMessageAt || a.updatedAt || 0).getTime() || 0;
          const tb = new Date(b.lastMessageAt || b.updatedAt || 0).getTime() || 0;
          return tb - ta;
        });
        setConversations(sorted);
        setInboxError(null);

        // Mark incoming unread messages delivered once app receives them in inbox
        // and clean up expired messages for chats whose latest message has expired
        const nowMs = Date.now();
        sorted.forEach((convo: any) => {
          if (
            convo.id &&
            typeof convo.lastMessageExpiresAtMs === 'number' &&
            convo.lastMessageExpiresAtMs <= nowMs &&
            !purgedInboxIdsRef.current.has(convo.id)
          ) {
            purgedInboxIdsRef.current.add(convo.id);
            purgeExpiredMessages(convo.id).catch(() => {});
          }
          const myUnreadMap = convo.unreadCounts || convo.unread || {};
          const unreadCount = Number(myUnreadMap[currentUser.uid] || 0);
          if (
            convo.id &&
            !isGroupChatId(convo.id) &&
            convo.lastSenderId &&
            convo.lastSenderId !== currentUser.uid &&
            unreadCount > 0
          ) {
            const key = `${convo.id}:${convo.lastMessageAt || convo.updatedAt || unreadCount}`;
            if (!deliveredChatKeysRef.current.has(key)) {
              deliveredChatKeysRef.current.add(key);
              markIncomingChatDelivered(currentUser.uid, convo.id).catch((err) => {
                deliveredChatKeysRef.current.delete(key);
                setInboxError(getReadableError(err));
              });
            }
          }
        });
      },
      (err: any) => {
        setInboxError(getReadableError(err));
      }
    );
    return () => {
      try {
        unsub?.();
      } catch {}
    };
  }, [currentUser?.uid]);

  // Resolve missing peer profiles for inbox rows & quietly repair conversations missing lastMessage
  useEffect(() => {
    if (!currentUser?.uid || conversations.length === 0) return;

    conversations.forEach((convo) => {
      const otherUid = resolveOtherParticipantId(convo, currentUser.uid);
      if (otherUid && !usersById.has(otherUid) && !requestedPeerIdsRef.current.has(otherUid)) {
        requestedPeerIdsRef.current.add(otherUid);
        fetchUserProfileCached(otherUid)
          .then((prof) => {
            if (prof) {
              setResolvedPeerProfiles((prev) => ({ ...prev, [prof.id]: prof }));
            }
          })
          .catch(() => {});
      }

      const preview = getInboxPreview(convo);
      if (!preview && convo.id && !repairedChatIdsRef.current.has(convo.id)) {
        repairedChatIdsRef.current.add(convo.id);
        repairChatLastMessage(convo.id)
          .then((repaired) => {
            if (!repaired) return;
            setConversations((prev) =>
              prev.map((c) => (c.id === convo.id ? { ...c, ...repaired } : c))
            );
          })
          .catch(() => {});
      }
    });
  }, [conversations, currentUser?.uid, usersById]);

  // Determine the active conversation object & other participant ID
  const activeConvoObj = useMemo(
    () => conversations.find((c) => c.id === activeChannel) || null,
    [conversations, activeChannel]
  );

  const activeOtherUid = useMemo(() => {
    if (!activeChannel || isGroupChat || !currentUser?.uid) return '';
    return resolveOtherParticipantId(activeConvoObj || activeChannel, currentUser.uid);
  }, [activeChannel, activeConvoObj, isGroupChat, currentUser?.uid]);

  // Listen ONLY to the single user whose chat is currently open (no global presence listener)
  useEffect(() => {
    if (!activeOtherUid || isGroupChat) {
      setLivePeerProfile(null);
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'users', activeOtherUid),
      (snap) => {
        if (!snap.exists()) return;
        const prof = { id: snap.id, ...(snap.data() as any) } as UserProfile;
        setLivePeerProfile(prof);
        setActiveRecipient(prof);
        setResolvedPeerProfiles((prev) => ({ ...prev, [prof.id]: prof }));
      },
      (err) => {
        setChatError(getReadableError(err));
      }
    );
    return () => {
      try {
        unsub();
      } catch {}
    };
  }, [activeOtherUid, isGroupChat]);

  // Keep activeRecipient synced from cached profiles before single-user snapshot arrives
  useEffect(() => {
    if (!activeOtherUid) {
      setActiveRecipient(null);
      return;
    }
    if (livePeerProfile && livePeerProfile.id === activeOtherUid) {
      setActiveRecipient(livePeerProfile);
      return;
    }
    const fromMap = usersById.get(activeOtherUid);
    if (fromMap) {
      setActiveRecipient(fromMap);
    } else {
      fetchUserProfileCached(activeOtherUid)
        .then((prof) => {
          if (prof) {
            setActiveRecipient(prof);
            setResolvedPeerProfiles((prev) => ({ ...prev, [prof.id]: prof }));
          }
        })
        .catch(() => {});
    }
  }, [activeOtherUid, usersById, livePeerProfile]);

  // Helper to mark current chat's incoming unread messages as read (single batch) & clear unread count
  const flushReadAndUnread = (msgs: LocalChatMessage[]) => {
    if (!currentUser?.uid) return;
    if (document.visibilityState !== 'visible') return;

    const myUnreadMap = activeConvoObj?.unreadCounts || activeConvoObj?.unread || {};
    const myUnreadCount = Number(myUnreadMap[currentUser.uid] || 0);

    if (isGroupChat) {
      if (myUnreadCount > 0 && activeChannel) {
        markChatRead(currentUser.uid, activeChannel).catch((err) => {
          setChatError(`Could not clear unread count: ${getReadableError(err)}`);
        });
      }
      return;
    }

    if (!activeOtherUid) return;
    if (myUnreadCount > 0) {
      markChatRead(currentUser.uid, activeOtherUid).catch((err) => {
        setChatError(`Could not clear unread count: ${getReadableError(err)}`);
      });
    }

    if (!myPrivacyAllowsReceipts) return;
    const toMarkRead = msgs.filter(
      (m) =>
        m.id &&
        m.senderId &&
        m.senderId !== currentUser.uid &&
        !m.readAt &&
        !readMsgIdsRef.current.has(m.id)
    );
    if (toMarkRead.length > 0) {
      toMarkRead.forEach((m) => readMsgIdsRef.current.add(m.id));
      markMessagesRead(currentUser.uid, activeOtherUid, toMarkRead).catch((err) => {
        toMarkRead.forEach((m) => readMsgIdsRef.current.delete(m.id));
        setChatError(`Could not send read receipt: ${getReadableError(err)}`);
      });
    }
  };

  // Load messages when an active chat is selected
  useEffect(() => {
    if (!activeChannel || !currentUser?.uid) {
      setServerMessages([]);
      setPendingMessages([]);
      latestMsgsRef.current = [];
      setActiveGroupDoc(null);
      setIsGroupInfoOpen(false);
      setActiveChatDisappearingSec(0);
      setChatError(null);
      return;
    }

    setPendingMessages([]);
    latestMsgsRef.current = [];
    setChatError(null);

    // Purge any expired messages on chat open (bounded batch)
    purgeExpiredMessages(activeChannel).catch(() => {});

    // Load per-chat wallpaper theme from local device storage (IndexedDB only)
    let cancelledTheme = false;
    setActiveChatTheme(null);
    loadChatTheme(activeChannel)
      .then((saved) => {
        if (!cancelledTheme) setActiveChatTheme(saved);
      })
      .catch(() => {
        if (!cancelledTheme) setActiveChatTheme(null);
      });

    let unsubGroupDoc: (() => void) | null = null;
    if (isGroupChat) {
      unsubGroupDoc = onSnapshot(
        doc(db, 'chats', activeChannel),
        (snap) => {
          if (!snap.exists()) {
            setActiveGroupDoc(null);
            setActiveChatDisappearingSec(0);
            setServerMessages([]);
            setChatError('This group no longer exists.');
            return;
          }
          const data = snap.data() as Record<string, any>;
          const disappearingSec = Number(data.disappearingDurationSec || 0);
          setActiveChatDisappearingSec(disappearingSec);
          const groupData: GroupChatDoc = {
            id: snap.id,
            name: typeof data.name === 'string' ? data.name : 'Group',
            photoURL: typeof data.photoURL === 'string' ? data.photoURL : '',
            members: Array.isArray(data.members) ? data.members : [],
            admins: Array.isArray(data.admins) ? data.admins : [],
            createdBy: typeof data.createdBy === 'string' ? data.createdBy : '',
            joinedAt: data.joinedAt && typeof data.joinedAt === 'object' ? data.joinedAt : {},
            settings: {
              onlyAdminsCanAdd: data.settings?.onlyAdminsCanAdd !== false,
              onlyAdminsCanLeave: data.settings?.onlyAdminsCanLeave === true
            },
            disappearingDurationSec: disappearingSec
          };
          setActiveGroupDoc(groupData);

          if (!groupData.members?.includes(currentUser.uid)) {
            setServerMessages([]);
            setChatError('You are no longer a member of this group.');
            return;
          }

          if (document.visibilityState === 'visible') {
            const unreadMap = data.unreadCounts || data.unread || {};
            if (Number(unreadMap[currentUser.uid] || 0) > 0) {
              markChatRead(currentUser.uid, activeChannel).catch(() => {});
            }
          }
        },
        (err) => {
          setChatError(getReadableError(err));
        }
      );
    } else {
      setActiveGroupDoc(null);
      unsubGroupDoc = onSnapshot(
        doc(db, 'chats', activeChannel),
        (snap) => {
          if (!snap.exists()) {
            setActiveChatDisappearingSec(0);
            return;
          }
          const data = snap.data() as Record<string, any>;
          setActiveChatDisappearingSec(Number(data.disappearingDurationSec || 0));
        },
        () => {}
      );
    }

    const peerOrGroupId = isGroupChat ? activeChannel : activeOtherUid || activeChannel;
    const unsubMsgs = listenMessages(
      currentUser.uid,
      peerOrGroupId,
      (rawMsgs: any) => {
        const cleaned: LocalChatMessage[] = (rawMsgs || []).map((m: any) => ({
          ...m,
          timestamp: m.timestamp || m.createdAt || new Date().toISOString(),
          isSending: false
        }));
        latestMsgsRef.current = cleaned;
        setServerMessages(cleaned);
        setChatError(null);
        const serverIds = new Set(cleaned.map((m) => m.id));
        setPendingMessages((prev) => prev.filter((pm) => !serverIds.has(pm.id)));

        if (!isGroupChat && activeOtherUid) {
          // 1) Mark incoming messages delivered even if tab is hidden or read receipts are off
          const toDeliver = cleaned.filter(
            (m) =>
              m.id &&
              m.senderId &&
              m.senderId !== currentUser.uid &&
              !m.deliveredAt &&
              !deliveredMsgIdsRef.current.has(m.id)
          );
          if (toDeliver.length > 0) {
            toDeliver.forEach((m) => deliveredMsgIdsRef.current.add(m.id));
            markMessagesDelivered(currentUser.uid, activeOtherUid, toDeliver).catch((err) => {
              toDeliver.forEach((m) => deliveredMsgIdsRef.current.delete(m.id));
              setChatError(`Could not update delivery status: ${getReadableError(err)}`);
            });
          }

          // 2) Clear unread & set readAt in one batch only while chat is open and visible
          if (document.visibilityState === 'visible') {
            markChatRead(currentUser.uid, activeOtherUid).catch((err) => {
              setChatError(`Could not clear unread count: ${getReadableError(err)}`);
            });
            if (myPrivacyAllowsReceipts) {
              const toMarkRead = cleaned.filter(
                (m) =>
                  m.id &&
                  m.senderId &&
                  m.senderId !== currentUser.uid &&
                  !m.readAt &&
                  !readMsgIdsRef.current.has(m.id)
              );
              if (toMarkRead.length > 0) {
                toMarkRead.forEach((m) => readMsgIdsRef.current.add(m.id));
                markMessagesRead(currentUser.uid, activeOtherUid, toMarkRead).catch((err) => {
                  toMarkRead.forEach((m) => readMsgIdsRef.current.delete(m.id));
                  setChatError(`Could not send read receipt: ${getReadableError(err)}`);
                });
              }
            }
          }
        }

        setTimeout(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }, 50);
      },
      (err: any) => {
        setChatError(getReadableError(err));
      }
    );

    const handleVis = () => {
      if (document.visibilityState === 'visible' && latestMsgsRef.current.length > 0) {
        flushReadAndUnread(latestMsgsRef.current);
      }
    };
    document.addEventListener('visibilitychange', handleVis);

    return () => {
      cancelledTheme = true;
      document.removeEventListener('visibilitychange', handleVis);
      try {
        unsubGroupDoc?.();
      } catch {}
      try {
        unsubMsgs?.();
      } catch {}
    };
  }, [activeChannel, activeOtherUid, currentUser?.uid, isGroupChat, myPrivacyAllowsReceipts]);

  // Merge server messages + unsaved/failed local messages (deduplicated by id)
  // Also apply deletedFor filtering and optimistic deletedForEveryone overlay
  const messages = useMemo(() => {
    const serverIds = new Set(serverMessages.map((m) => m.id));
    const stillPending = pendingMessages.filter((pm) => !serverIds.has(pm.id));
    const myUid = currentUser?.uid || '';
    return [...serverMessages, ...stillPending]
      .filter((m) => {
        if (localHiddenMsgIds[m.id]) return false;
        if (myUid && Array.isArray(m.deletedFor) && m.deletedFor.includes(myUid)) return false;
        const expMs =
          typeof m.expiresAtMs === 'number'
            ? m.expiresAtMs
            : m.expiresAt
            ? Date.parse(m.expiresAt)
            : NaN;
        if (Number.isFinite(expMs) && expMs <= presenceNow) return false;
        return true;
      })
      .map((m) =>
        localDeletedEveryoneIds[m.id] && !m.deletedForEveryone
          ? { ...m, deletedForEveryone: true, isDeleted: true, text: '', mediaUrl: '', mediaType: 'none' as const }
          : m
      );
  }, [serverMessages, pendingMessages, currentUser?.uid, localHiddenMsgIds, localDeletedEveryoneIds, presenceNow]);

  const messagesById = useMemo(() => {
    const map = new Map<string, LocalChatMessage>();
    messages.forEach((m) => map.set(m.id, m));
    return map;
  }, [messages]);

  // Clear reply/menu state when switching conversations
  useEffect(() => {
    setReplyingTo(null);
    setActionMenuMsg(null);
    setDeleteDialogMsg(null);
    setSwipeState(null);
    setIsEmojiPanelOpen(false);
    setIsChatSettingsOpen(false);
  }, [activeChannel]);

  // Auto focus input on select or focus nonce
  useEffect(() => {
    if (activeChannel && inputRef.current) {
      inputRef.current.focus();
    }
  }, [activeChannel, focusInputNonce]);

  // Auto-grow textarea up to 4 lines
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [inputText]);

  // Scroll to bottom when messages change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages.length]);

  const handleSelectUser = (user: UserProfile) => {
    if (!currentUser?.uid) return;
    setResolvedPeerProfiles((prev) => ({ ...prev, [user.id]: user }));
    const dmId = computeDmConversationId(currentUser.uid, user.id);
    onSelectConversation(dmId);
    setIsNewChatOpen(false);
    setNewChatSearch('');
  };

  const handleSendMessage = async (
    textOverride?: string,
    mediaPayload?: { type: 'image' | 'video' | 'audio'; url: string },
    retryMessageId?: string
  ) => {
    const text = (textOverride !== undefined ? textOverride : inputText).trim();
    if (!activeChannel || (!text && !mediaPayload)) return;
    if (!currentUser?.uid) return;

    if (isGroupChat && !isGroupMember) {
      setChatError('Only group members can send messages here.');
      return;
    }

    const targetUid = isGroupChat
      ? activeChannel
      : activeOtherUid || resolveOtherParticipantId(activeChannel, currentUser.uid);

    if (!targetUid) {
      setChatError('Could not determine recipient for this conversation.');
      return;
    }

    const msgId =
      retryMessageId || `msg_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    const nowIso = new Date().toISOString();
    const displayText =
      text ||
      (mediaPayload?.type === 'audio'
        ? 'Voice note'
        : mediaPayload?.type === 'video'
        ? 'Video'
        : mediaPayload?.type === 'image'
        ? 'Photo'
        : '');

    const replyPayload =
      !retryMessageId && replyingTo
        ? {
            messageId: replyingTo.id,
            senderId: replyingTo.senderId,
            senderName:
              replyingTo.senderId === currentUser.uid
                ? 'You'
                : replyingTo.senderName || getRecipientName(),
            snippet: replyingTo.deletedForEveryone
              ? 'Message deleted'
              : replyingTo.mediaType === 'image'
              ? 'Photo'
              : replyingTo.mediaType === 'video'
              ? 'Video'
              : replyingTo.mediaType === 'audio'
              ? 'Voice note'
              : String(replyingTo.text || '').slice(0, 120),
            type: (replyingTo.mediaType && replyingTo.mediaType !== 'none'
              ? replyingTo.mediaType
              : 'text') as 'text' | 'image' | 'video' | 'audio' | 'file'
          }
        : undefined;

    const expiryMs =
      activeChatDisappearingSec > 0 ? Date.now() + activeChatDisappearingSec * 1000 : undefined;
    const expiryIso = expiryMs ? new Date(expiryMs).toISOString() : undefined;

    const localMsg: LocalChatMessage = {
      channelId: activeChannel,
      id: msgId,
      senderId: currentUser.uid,
      senderEmail: currentUser.email || '',
      senderName: userProfile?.displayName || currentUser.displayName || 'User',
      text: displayText,
      timestamp: nowIso,
      createdAt: nowIso,
      mediaUrl: mediaPayload?.url,
      mediaType: mediaPayload?.type,
      ...(expiryMs ? { expiresAtMs: expiryMs, expiresAt: expiryIso } : {}),
      ...(replyPayload ? { replyTo: replyPayload } : {}),
      isSending: true,
      hasFailed: false,
      errorText: undefined
    };

    // Show immediately with clock icon until Firestore write succeeds
    setPendingMessages((prev) => {
      const exists = prev.some((m) => m.id === msgId);
      if (exists) {
        return prev.map((m) => (m.id === msgId ? localMsg : m));
      }
      return [...prev, localMsg];
    });
    if (textOverride === undefined && !retryMessageId) setInputText('');
    if (!retryMessageId && replyingTo) setReplyingTo(null);
    setChatError(null);

    try {
      const extraFields = {
        id: msgId,
        ...(mediaPayload?.url ? { mediaUrl: mediaPayload.url } : {}),
        ...(mediaPayload?.type ? { mediaType: mediaPayload.type } : {}),
        ...(expiryMs ? { expiresAtMs: expiryMs, expiresAt: expiryIso } : {}),
        ...(replyPayload ? { replyTo: replyPayload } : {}),
        senderName: localMsg.senderName,
        senderEmail: localMsg.senderEmail,
        lastMessagePreview: getMessagePreviewText(text, {
          mediaType: mediaPayload?.type
        })
      };

      const pushType =
        mediaPayload?.type === 'image'
          ? 'photo'
          : mediaPayload?.type === 'video'
          ? 'video'
          : mediaPayload?.type === 'audio'
          ? 'voice'
          : 'message';

      if (isGroupChat) {
        const result = await sendGroupMessage({
          groupId: activeChannel,
          senderUid: currentUser.uid,
          senderName: localMsg.senderName,
          senderEmail: localMsg.senderEmail,
          text,
          extraFields
        });
        setPendingMessages((prev) =>
          prev.map((m) =>
            m.id === msgId ? { ...m, isSending: false, hasFailed: false, errorText: undefined } : m
          )
        );
        // Dispatch Web Push ONLY to other group members (never sender, never non-members)
        const groupTitle = String(result?.groupData?.name || activeGroupDoc?.name || 'Group').trim();
        const recipients = Array.isArray(result?.recipients) ? result.recipients : [];
        recipients.forEach((recipientUid) => {
          if (recipientUid && recipientUid !== currentUser.uid) {
            triggerOneSignalNotifyNonBlocking({
              type: pushType,
              recipientUid,
              conversationId: activeChannel,
              title: `${localMsg.senderName} · ${groupTitle}`,
              body: text || displayText
            });
          }
        });
      } else {
        await sendMessage(currentUser.uid, targetUid, text, extraFields);
        // Mark as no longer sending (Firestore snapshot will also replace it cleanly)
        setPendingMessages((prev) =>
          prev.map((m) =>
            m.id === msgId ? { ...m, isSending: false, hasFailed: false, errorText: undefined } : m
          )
        );

        // Dispatch Web Push notification to recipient for direct messages
        if (targetUid && targetUid !== currentUser.uid) {
          triggerOneSignalNotifyNonBlocking({
            type: pushType,
            recipientUid: targetUid,
            conversationId: activeChannel,
            title: localMsg.senderName,
            body: text || displayText
          });
        }
      }
    } catch (err) {
      const errText = getReadableError(err);
      console.error('[WaveLink Chat Send Error]:', err);
      setChatError(errText);
      setPendingMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? { ...m, isSending: false, hasFailed: true, errorText: errText }
            : m
        )
      );
    }
  };

  const handleRetryFailed = async (failed: LocalChatMessage) => {
    const media = failed.mediaUrl
      ? { type: ((failed.mediaType as any) || 'image') as 'image' | 'video' | 'audio', url: failed.mediaUrl }
      : undefined;
    const rawText = media && (failed.text === 'Photo' || failed.text === 'Video' || failed.text === 'Voice note')
      ? ''
      : failed.text;
    await handleSendMessage(rawText, media, failed.id);
  };

  const getMessageSnippet = (msg: LocalChatMessage): string => {
    if (msg.deletedForEveryone) return 'Message deleted';
    if (msg.mediaType === 'image') return 'Photo';
    if (msg.mediaType === 'video') return 'Video';
    if (msg.mediaType === 'audio') return 'Voice note';
    return String(msg.text || '').trim();
  };

  const closeActionMenu = () => {
    setActionMenuMsg(null);
    setMenuAnchorRect(null);
  };

  const openActionMenuForMsg = (msg: LocalChatMessage, anchorEl?: Element | null) => {
    const bubbleEl =
      anchorEl?.querySelector('[data-msg-bubble="true"]') ||
      document.querySelector(`#chat-msg-${msg.id} [data-msg-bubble="true"]`) ||
      anchorEl ||
      document.getElementById(`chat-msg-${msg.id}`);
    if (bubbleEl) {
      const rect = bubbleEl.getBoundingClientRect();
      setMenuAnchorRect({
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        isOwn: msg.senderId === currentUser?.uid
      });
    } else {
      setMenuAnchorRect(null);
    }
    setActionMenuMsg(msg);
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!actionMenuMsg) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeActionMenu();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actionMenuMsg]);

  const handleMsgTouchStart = (e: React.TouchEvent, msg: LocalChatMessage) => {
    const touch = e.touches[0];
    if (!touch) return;
    const isDeleted = Boolean(msg.deletedForEveryone || msg.isDeleted);
    const currentTarget = e.currentTarget;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, msgId: msg.id, isDeleted };
    swipeLockedRef.current = 'none';
    swipeOffsetRef.current = 0;
    swipeVibratedRef.current = false;
    clearLongPress();
    longPressTimerRef.current = window.setTimeout(() => {
      if (swipeLockedRef.current === 'none') {
        openActionMenuForMsg(msg, currentTarget);
      }
      longPressTimerRef.current = null;
    }, 500);
  };

  const handleMsgTouchMove = (e: React.TouchEvent, msg: LocalChatMessage) => {
    const start = touchStartRef.current;
    const touch = e.touches[0];
    if (!start || !touch || start.msgId !== msg.id) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;

    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
      clearLongPress();
    }

    if (swipeLockedRef.current === 'vertical') return;

    if (swipeLockedRef.current === 'none') {
      if (Math.abs(dy) >= 10 && Math.abs(dy) >= Math.abs(dx)) {
        swipeLockedRef.current = 'vertical';
        return;
      }
      if (!start.isDeleted && dx >= 10 && dx > Math.abs(dy) * 1.4) {
        swipeLockedRef.current = 'horizontal';
      } else {
        return;
      }
    }

    // Horizontal swipe-to-reply is locked: stop propagation so page-swipe never triggers
    e.stopPropagation();
    const clamped =
      dx <= 0 ? 0 : dx <= 60 ? dx : 60 + Math.min(16, (dx - 60) * 0.35);
    swipeOffsetRef.current = clamped;
    setSwipeState({ msgId: msg.id, offsetX: clamped });

    if (clamped >= 60 && !swipeVibratedRef.current) {
      swipeVibratedRef.current = true;
      try {
        navigator.vibrate?.(15);
      } catch {
        // ignore unsupported vibrate
      }
    }
  };

  const handleMsgTouchEnd = (msg: LocalChatMessage) => {
    clearLongPress();
    const shouldReply =
      swipeLockedRef.current === 'horizontal' &&
      swipeOffsetRef.current >= 60 &&
      !(msg.deletedForEveryone || msg.isDeleted);

    touchStartRef.current = null;
    swipeLockedRef.current = 'none';
    swipeOffsetRef.current = 0;
    swipeVibratedRef.current = false;
    setSwipeState(null);

    if (shouldReply) {
      setReplyingTo(msg);
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 40);
    }
  };

  const handleCopyMessage = async (msg: LocalChatMessage) => {
    const textToCopy = msg.text || '';
    setActionMenuMsg(null);
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedMsgId(msg.id);
      window.setTimeout(() => setCopiedMsgId(null), 1600);
    } catch {
      setChatError('Could not copy message.');
    }
  };

  const handleJumpToMessage = (messageId?: string) => {
    if (!messageId) return;
    const el = document.getElementById(`chat-msg-${messageId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(messageId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedMsgId(null);
      highlightTimerRef.current = null;
    }, 1600);
  };

  const handleDeleteForMe = async (msg: LocalChatMessage) => {
    if (!currentUser?.uid || !activeChannel) return;
    const targetKey = isGroupChat
      ? activeChannel
      : activeOtherUid || resolveOtherParticipantId(activeChannel, currentUser.uid);
    setDeleteDialogMsg(null);
    setActionMenuMsg(null);
    if (replyingTo?.id === msg.id) setReplyingTo(null);

    // Optimistic hide
    setLocalHiddenMsgIds((prev) => ({ ...prev, [msg.id]: true }));
    setChatError(null);
    try {
      await deleteMessageForMe(currentUser.uid, targetKey, msg.id);
    } catch (err) {
      // Rollback on failure and show real error text
      setLocalHiddenMsgIds((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
      setChatError(`Could not delete message: ${getReadableError(err)}`);
    }
  };

  const handleDeleteForEveryone = async (msg: LocalChatMessage) => {
    const canDeleteEveryone = Boolean(
      msg.senderId === currentUser?.uid || (isGroupChat && isGroupAdmin)
    );
    if (!currentUser?.uid || !activeChannel || !canDeleteEveryone) return;
    const targetKey = isGroupChat
      ? activeChannel
      : activeOtherUid || resolveOtherParticipantId(activeChannel, currentUser.uid);
    const isLastMessage =
      serverMessages.length > 0 && serverMessages[serverMessages.length - 1]?.id === msg.id;

    setDeleteDialogMsg(null);
    setActionMenuMsg(null);
    if (replyingTo?.id === msg.id) setReplyingTo(null);

    // Optimistic replace with deleted placeholder
    setLocalDeletedEveryoneIds((prev) => ({ ...prev, [msg.id]: true }));
    setChatError(null);
    try {
      await deleteMessageForEveryone(currentUser.uid, targetKey, msg.id, isLastMessage);
    } catch (err) {
      // Rollback on failure and show real error text
      setLocalDeletedEveryoneIds((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
      setChatError(`Could not delete message for everyone: ${getReadableError(err)}`);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeChannel) return;
    try {
      const isVid = file.type.startsWith('video/');
      let uploadedUrl = '';
      if (isVid) {
        uploadedUrl = (await uploadVideoChunkedToServer(activeChannel, file)) || '';
      } else {
        const res = await uploadChatFileToCloudinary(file);
        uploadedUrl = res.secureUrl;
      }
      if (uploadedUrl) {
        await handleSendMessage('', { type: isVid ? 'video' : 'image', url: uploadedUrl });
      }
    } catch (err: any) {
      setChatError(getReadableError(err));
    } finally {
      if (e.target) e.target.value = '';
    }
  };

  // Voice recording press and hold
  const startVoiceRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      voiceMediaRecorderRef.current = recorder;
      voiceChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          voiceChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(voiceChunksRef.current, { type: 'audio/webm' });
        if (blob.size > 0 && voiceRecordSeconds >= 1) {
          try {
            const file = new File([blob], `voice_${Date.now()}.webm`, { type: 'audio/webm' });
            const res = await uploadChatFileToCloudinary(file);
            if (res.secureUrl) {
              await handleSendMessage('', { type: 'audio', url: res.secureUrl });
            }
          } catch (err) {
            setChatError(getReadableError(err));
          }
        }
        setIsRecordingVoice(false);
        setVoiceRecordSeconds(0);
        if (voiceTimerRef.current) clearInterval(voiceTimerRef.current);
      };

      recorder.start();
      setIsRecordingVoice(true);
      setVoiceRecordSeconds(0);
      voiceTimerRef.current = window.setInterval(() => {
        setVoiceRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setChatError('Microphone access denied or unavailable.');
    }
  };

  const stopVoiceRecording = () => {
    if (voiceMediaRecorderRef.current && voiceMediaRecorderRef.current.state !== 'inactive') {
      voiceMediaRecorderRef.current.stop();
    }
  };

  // Debounced search for New Chat sheet (250ms)
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(newChatSearch), 250);
    return () => clearTimeout(t);
  }, [newChatSearch]);

  const searchedUsers = useMemo(() => {
    const queryStr = debouncedSearch.trim().toLowerCase().replace(/^@+/, '').replace(/\s+/g, '');
    return allPlatformUsers.filter((u) => {
      if (!u || !u.id || u.id === currentUser?.uid) return false;
      if (!u.email || !String(u.email).trim()) return false;
      if (!queryStr) return true;
      const name = String(u.displayName || '').toLowerCase().replace(/\s+/g, '');
      const uname = String(u.username || '').toLowerCase().replace(/^@+/, '').replace(/\s+/g, '');
      const email = String(u.email || '').toLowerCase().replace(/\s+/g, '');
      return name.includes(queryStr) || uname.includes(queryStr) || email.includes(queryStr);
    });
  }, [allPlatformUsers, debouncedSearch, currentUser?.uid]);

  // Direct Firestore fallback if a person is not yet in the loaded in-memory list
  useEffect(() => {
    if (!isNewChatOpen) return;
    const q = debouncedSearch.trim();
    if (q.length < 2 || searchedUsers.length > 0) return;
    let cancelled = false;
    setIsSearchingUsers(true);
    searchUsersWithFirestoreFallback(q)
      .then((found) => {
        if (!cancelled && found.length > 0) {
          setAllPlatformUsers((prev) => {
            const map = new Map(prev.map((u) => [u.id, u]));
            found.forEach((u) => map.set(u.id, u));
            return Array.from(map.values());
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsSearchingUsers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isNewChatOpen, debouncedSearch, searchedUsers.length]);

  const getRecipientName = () => {
    if (isGroupChat) return activeGroupDoc?.name || activeConvoObj?.name || 'Group';
    if (activeRecipient) return getInboxPersonName(activeRecipient);
    if (activeOtherUid) {
      const fromMap = usersById.get(activeOtherUid);
      if (fromMap) return getInboxPersonName(fromMap);
    }
    return 'User';
  };

  const getRecipientPhoto = () => {
    if (isGroupChat) return activeGroupDoc?.photoURL || activeConvoObj?.photoURL || undefined;
    if (activeRecipient) return getAvatar(activeRecipient);
    if (activeOtherUid) {
      const fromMap = usersById.get(activeOtherUid);
      if (fromMap) return getAvatar(fromMap);
    }
    return undefined;
  };

  // Show only conversations that have at least one message (or preview)
  const visibleConversations = useMemo(
    () =>
      conversations.filter((convo) => {
        const preview = getInboxPreview(convo);
        return Boolean(preview || convo.lastMessageAt || convo.lastSenderId);
      }),
    [conversations]
  );

  // Identify my last message ID for displaying the "Seen 3:42 PM" label
  const lastOwnMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (
        !messages[i]?.isSystem &&
        messages[i]?.senderId === currentUser?.uid &&
        !messages[i]?.hasFailed
      ) {
        return messages[i].id;
      }
    }
    return '';
  }, [messages, currentUser?.uid]);

  const activePeerAllowsPresence = canUserShareLastSeenAndReceipts(activeRecipient);
  const canShowActivePeerPresence = Boolean(
    !isGroupChat && activeRecipient && myPrivacyAllowsReceipts && activePeerAllowsPresence
  );
  const isActivePeerOnline = Boolean(
    canShowActivePeerPresence && isUserOnlineFromLastSeen(activeRecipient, presenceNow)
  );
  const activePeerSubtitle = canShowActivePeerPresence
    ? formatPresenceSubtitle({
        isOnline: isActivePeerOnline,
        lastSeenIso: activeRecipient?.lastSeen || activeRecipient?.lastSeenAt,
        showLastSeen: true,
        nowMs: presenceNow,
        language
      })
    : '';

  // Group messages by date
  const groupedMessages: { dateLabel: string; messages: LocalChatMessage[] }[] = [];
  messages.forEach((m) => {
    const label = getDateDividerLabel(m.timestamp);
    let group = groupedMessages.find((g) => g.dateLabel === label);
    if (!group) {
      group = { dateLabel: label, messages: [] };
      groupedMessages.push(group);
    }
    group.messages.push(m);
  });

  return (
    <div className="relative w-full h-[calc(100dvh-64px)] overflow-hidden bg-[var(--bg-surface)] flex flex-col md:flex-row">
      {/* INBOX (left column on desktop, full screen on mobile when no active conversation) */}
      <div
        className={`w-full md:w-[380px] h-full border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] flex flex-col shrink-0 ${
          activeChannel ? 'hidden md:flex' : 'flex'
        }`}
      >
        {/* Inbox Header */}
        <div className="px-4 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between shrink-0">
          <h2 className="text-xl font-extrabold text-[var(--text-primary)]">Messages</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsCreateGroupOpen(true)}
              aria-label="New group"
              title="New group"
              className="w-10 h-10 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[var(--text-primary)] flex items-center justify-center transition active:scale-95 cursor-pointer hover:opacity-90"
            >
              <Users size={18} />
            </button>
            <button
              type="button"
              onClick={() => setIsNewChatOpen(true)}
              aria-label="New chat"
              title="New chat"
              className="w-10 h-10 rounded-full bg-[var(--accent-primary)] text-white flex items-center justify-center shadow-md transition active:scale-95 cursor-pointer"
            >
              <Plus size={20} />
            </button>
          </div>
        </div>

        {inboxError && (
          <div className="px-4 py-2 bg-rose-500/10 border-b border-rose-500/20 text-xs font-semibold text-rose-500 flex items-center gap-2">
            <AlertTriangle size={14} className="shrink-0" />
            <span className="truncate">{inboxError}</span>
          </div>
        )}

        {/* Conversations List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
          {visibleConversations.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center space-y-4">
              <p className="text-sm font-bold text-[var(--text-secondary)]">You have no conversation yet</p>
              <button
                type="button"
                onClick={() => setIsNewChatOpen(true)}
                className="px-5 py-2.5 rounded-full bg-[var(--accent-primary)] text-white text-xs font-extrabold shadow-md cursor-pointer"
              >
                Create new chat
              </button>
            </div>
          ) : (
            visibleConversations.map((convo) => {
              const isSelected = convo.id === activeChannel;
              const isConvoGroup = Boolean(
                convo.isGroup || convo.type === 'group' || isGroupChatId(convo.id)
              );
              const otherUid =
                !isConvoGroup && currentUser?.uid
                  ? resolveOtherParticipantId(convo, currentUser.uid)
                  : '';
              const peerProfile = otherUid ? usersById.get(otherUid) : undefined;
              const title = isConvoGroup
                ? String(convo.name || 'Group').trim() || 'Group'
                : peerProfile
                ? getInboxPersonName(peerProfile)
                : 'User';
              const photo = isConvoGroup
                ? convo.photoURL || undefined
                : peerProfile
                ? getAvatar(peerProfile)
                : undefined;
              const isLastMsgExpired = Boolean(
                typeof convo.lastMessageExpiresAtMs === 'number' &&
                  convo.lastMessageExpiresAtMs <= presenceNow
              );
              const lastMsg = isLastMsgExpired
                ? 'Message expired'
                : isConvoGroup &&
                  convo.lastMessageAction === 'created' &&
                  convo.lastSenderId === currentUser?.uid
                ? 'You created this group'
                : getInboxPreview(convo) || 'Message';
              const timeStr = formatConvoTime(convo.lastMessageAt || convo.updatedAt);
              const myUnreadMap = convo.unreadCounts || convo.unread || {};
              const unread = currentUser?.uid ? Number(myUnreadMap[currentUser.uid] || 0) : 0;
              const showPeerPresence = Boolean(
                !isConvoGroup &&
                  peerProfile &&
                  myPrivacyAllowsReceipts &&
                  canUserShareLastSeenAndReceipts(peerProfile)
              );
              const peerOnline = Boolean(
                showPeerPresence && isUserOnlineFromLastSeen(peerProfile, presenceNow)
              );
              const peerPresenceText = showPeerPresence
                ? formatPresenceSubtitle({
                    isOnline: peerOnline,
                    lastSeenIso: peerProfile?.lastSeen || peerProfile?.lastSeenAt,
                    showLastSeen: true,
                    nowMs: presenceNow,
                    language
                  })
                : '';

              return (
                <div
                  key={convo.id}
                  onClick={() => onSelectConversation(convo.id)}
                  className={`px-4 py-3 flex items-center gap-3.5 cursor-pointer transition ${
                    isSelected ? 'bg-[var(--bg-subtle)]' : 'hover:bg-[var(--bg-subtle)]/50'
                  }`}
                >
                  <div className="relative shrink-0">
                    {isConvoGroup && !photo ? (
                      <div className="w-12 h-12 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-center justify-center text-[var(--accent-primary)] shrink-0">
                        <Users size={22} />
                      </div>
                    ) : (
                      <Avatar
                        uid={otherUid || convo.id}
                        src={photo}
                        alt={title}
                        fallbackName={title}
                        targetProfile={isConvoGroup ? undefined : peerProfile}
                        size={48}
                        className="shrink-0 rounded-full"
                      />
                    )}
                    {peerOnline && (
                      <span
                        aria-label="online"
                        className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-[var(--bg-surface)]"
                      />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-[var(--text-primary)] truncate">{title}</h4>
                      <span className="text-[11px] font-mono font-semibold text-[var(--text-secondary)] shrink-0">
                        {timeStr}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-1">
                      <p className="text-xs text-[var(--text-secondary)] truncate">{lastMsg}</p>
                      {unread > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-[var(--accent-primary)] text-white text-[10px] font-extrabold shrink-0">
                          {unread}
                        </span>
                      )}
                    </div>
                    {peerPresenceText && (
                      <p
                        className={`text-[10px] mt-0.5 truncate ${
                          peerOnline
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {peerPresenceText}
                      </p>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* OPEN CHAT SCREEN (right column on desktop, full screen on mobile when chat is active) */}
      <div
        className={`w-full flex-1 h-full flex flex-col bg-[var(--bg-surface)] ${
          !activeChannel ? 'hidden md:flex' : 'flex'
        }`}
      >
        {!activeChannel ? (
          <div className="hidden md:flex flex-1 flex-col items-center justify-center p-6 text-center text-[var(--text-secondary)]">
            <p className="text-sm font-bold">Select a conversation or start a new chat</p>
          </div>
        ) : (
          <>
            {/* (a) HEADER: Flat bar pinned directly under top bar with thin bottom line */}
            <div className="px-4 py-2.5 bg-[var(--bg-surface)] border-b border-[var(--border-hairline)] flex items-center justify-between shrink-0 z-10">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectConversation('')}
                  aria-label="Back to inbox"
                  className="md:hidden w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <ArrowLeft size={20} />
                </button>
                {isGroupChat ? (
                  <button
                    type="button"
                    onClick={() => setIsGroupInfoOpen(true)}
                    className="flex items-center gap-3 min-w-0 text-left hover:opacity-85 transition cursor-pointer"
                    aria-label="Open group info"
                  >
                    <div className="relative shrink-0">
                      {getRecipientPhoto() ? (
                        <Avatar
                          uid={activeChannel}
                          src={getRecipientPhoto()}
                          alt={getRecipientName()}
                          fallbackName={getRecipientName()}
                          size={38}
                          className="shrink-0 rounded-full"
                        />
                      ) : (
                        <div className="w-[38px] h-[38px] rounded-full bg-[var(--bg-subtle)] border border-[var(--border-hairline)] flex items-center justify-center text-[var(--accent-primary)] shrink-0">
                          <Users size={18} />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-[var(--text-primary)] truncate">
                        {getRecipientName()}
                      </h3>
                      <p className="text-[11px] text-[var(--text-secondary)] truncate">
                        {(() => {
                          const count = activeGroupDoc?.members?.length || activeConvoObj?.members?.length || 0;
                          return count === 1 ? '1 member · Tap for info' : `${count} members · Tap for info`;
                        })()}
                      </p>
                    </div>
                  </button>
                ) : (
                  <>
                    <div className="relative shrink-0">
                      <Avatar
                        uid={activeOtherUid || activeChannel}
                        src={getRecipientPhoto()}
                        alt={getRecipientName()}
                        fallbackName={getRecipientName()}
                        targetProfile={activeRecipient || undefined}
                        size={38}
                        className="shrink-0 rounded-full"
                      />
                      {isActivePeerOnline && (
                        <span
                          aria-label="online"
                          className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-[var(--bg-surface)]"
                        />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-[var(--text-primary)] truncate">{getRecipientName()}</h3>
                      {activePeerSubtitle && (
                        <p
                          className={`text-[11px] truncate ${
                            isActivePeerOnline
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          {activePeerSubtitle}
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {!isGroupChat && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCall(
                          'voice',
                          activeRecipient
                            ? { id: activeRecipient.id, name: getRecipientName(), photoURL: getRecipientPhoto() }
                            : undefined
                        )
                      }
                      aria-label="Voice call"
                      className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      <PhoneCall size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCall(
                          'video',
                          activeRecipient
                            ? { id: activeRecipient.id, name: getRecipientName(), photoURL: getRecipientPhoto() }
                            : undefined
                        )
                      }
                      aria-label="Video call"
                      className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                    >
                      <Video size={18} />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setIsChatSettingsOpen((v) => !v)}
                  aria-label="Chat settings"
                  title="Chat settings"
                  className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <MoreVertical size={18} />
                </button>
              </div>
            </div>

            {/* Disappearing messages subtle notice line */}
            {activeChatDisappearingSec > 0 && (
              <div className="px-4 py-1.5 bg-[var(--bg-subtle)]/70 border-b border-[var(--border-hairline)] flex items-center justify-center gap-1.5 shrink-0">
                <Clock size={12} className="text-[var(--accent-primary)] shrink-0" />
                <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  Messages disappear after {getDisappearingLabel(activeChatDisappearingSec)}
                </span>
              </div>
            )}

            {chatError && (
              <div className="px-4 py-2 bg-rose-500/10 border-b border-rose-500/20 text-xs font-semibold text-rose-500 flex items-center justify-between gap-2 shrink-0">
                <span className="flex items-center gap-1.5 min-w-0">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span className="truncate">{chatError}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setChatError(null)}
                  className="text-rose-500/80 hover:text-rose-500 shrink-0 cursor-pointer"
                  aria-label="Dismiss error"
                >
                  <X size={14} />
                </button>
              </div>
            )}

            {/* (b) MESSAGES AREA: flex 1, scrolls, newest message at the bottom */}
            {(() => {
              const hasWallpaper = Boolean(activeChatTheme && activeChatTheme.kind !== 'default');
              const activePreset =
                activeChatTheme?.kind === 'preset' ? getPresetById(activeChatTheme.presetId) : null;
              const wallpaperDark = isEffectiveWallpaperDark(activeChatTheme, isDarkTheme);
              const accentHex =
                typeof window !== 'undefined' ? readCurrentAccentColor() : '#2563EB';
              const ownBubbleTextColor = getContrastTextColor(accentHex);
              // Recompute cleanly when theme/colorTheme/Christmas changes
              void colorTheme;
              void isChristmasTheme;
              const floatingPillStyle: React.CSSProperties | undefined = hasWallpaper
                ? {
                    backgroundColor: wallpaperDark
                      ? 'rgba(15, 23, 42, 0.78)'
                      : 'rgba(255, 255, 255, 0.88)',
                    color: wallpaperDark ? '#F8FAFC' : '#0F172A',
                    borderColor: wallpaperDark
                      ? 'rgba(255, 255, 255, 0.16)'
                      : 'rgba(15, 23, 42, 0.12)'
                  }
                : undefined;
              const timestampClass = hasWallpaper
                ? wallpaperDark
                  ? 'text-slate-100 bg-slate-900/60 px-1.5 py-0.5 rounded-full'
                  : 'text-slate-900 bg-white/75 px-1.5 py-0.5 rounded-full'
                : 'text-[var(--text-secondary)]';
              const peerBubbleStyle: React.CSSProperties = hasWallpaper
                ? isDarkTheme
                  ? {
                      backgroundColor: '#1E293B',
                      color: '#F8FAFC',
                      borderColor: 'rgba(255, 255, 255, 0.14)'
                    }
                  : {
                      backgroundColor: '#FFFFFF',
                      color: '#0F172A',
                      borderColor: 'rgba(15, 23, 42, 0.12)'
                    }
                : {
                    backgroundColor: 'var(--bg-subtle)',
                    color: 'var(--text-primary)'
                  };

              return (
                <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
                  {/* Optional per-chat wallpaper layer (stored strictly on this device in IndexedDB) */}
                  {hasWallpaper && activeChatTheme && (
                    <>
                      {activeChatTheme.kind === 'photo' && activeChatTheme.photoDataUrl ? (
                        <div
                          aria-hidden="true"
                          className="absolute inset-0 bg-center bg-cover pointer-events-none"
                          style={{
                            backgroundImage: `url(${activeChatTheme.photoDataUrl})`,
                            filter: activeChatTheme.blur ? 'blur(8px)' : 'none',
                            transform: activeChatTheme.blur ? 'scale(1.08)' : 'none'
                          }}
                        />
                      ) : activePreset ? (
                        <div
                          aria-hidden="true"
                          className="absolute inset-0 pointer-events-none"
                          style={{
                            backgroundColor: activePreset.bgColor,
                            backgroundImage: activePreset.patternCss || 'none',
                            backgroundSize: activePreset.backgroundSize || 'auto',
                            filter: activeChatTheme.blur ? 'blur(6px)' : 'none',
                            transform: activeChatTheme.blur ? 'scale(1.06)' : 'none'
                          }}
                        />
                      ) : null}
                      <div
                        aria-hidden="true"
                        className="absolute inset-0 pointer-events-none"
                        style={{ backgroundColor: `rgba(0, 0, 0, ${activeChatTheme.dim ?? 0.35})` }}
                      />
                    </>
                  )}

                  <div className="relative z-10 flex-1 overflow-y-auto px-4 py-4 flex flex-col">
                    <div className="mt-auto space-y-4">
              {groupedMessages.map((group) => (
                <div key={group.dateLabel} className="space-y-3">
                  <div className="flex justify-center my-2">
                    <span
                      style={floatingPillStyle}
                      className="px-3 py-1 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[10px] font-extrabold text-[var(--text-secondary)]"
                    >
                      {group.dateLabel}
                    </span>
                  </div>

                  {group.messages.map((msg) => {
                    if (msg.isSystem) {
                      const systemText =
                        msg.systemAction === 'created' && msg.senderId === currentUser?.uid
                          ? 'You created this group'
                          : msg.text;
                      return (
                        <div key={msg.id} className="flex justify-center my-2 px-4">
                          <span
                            style={floatingPillStyle}
                            className="px-3 py-1 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[11px] font-semibold text-[var(--text-secondary)] text-center"
                          >
                            {systemText}
                          </span>
                        </div>
                      );
                    }

                    const isOwn = msg.senderId === currentUser?.uid;
                    const timeStr = formatMessageTime(msg.timestamp);
                    const isPending = Boolean(msg.isSending || msg._hasPendingWrites);
                    const isDeletedAll = Boolean(msg.deletedForEveryone || msg.isDeleted);
                    const isSwipingThis = swipeState?.msgId === msg.id;
                    const swipeOffset = isSwipingThis ? swipeState.offsetX : 0;
                    const swipeProgress = Math.min(1, swipeOffset / 60);
                    const isSwipeReady = swipeOffset >= 60;
                    const isHighlighted = highlightedMsgId === msg.id || actionMenuMsg?.id === msg.id;
                    const replyMeta = msg.replyTo;
                    const originalReplyMsg = replyMeta?.messageId
                      ? messagesById.get(replyMeta.messageId)
                      : undefined;
                    const replySnippetText =
                      originalReplyMsg?.deletedForEveryone || originalReplyMsg?.isDeleted
                        ? 'Message deleted'
                        : replyMeta?.snippet || '';
                    const senderProfile = !isOwn && msg.senderId ? usersById.get(msg.senderId) : undefined;
                    const incomingSenderLabel =
                      isGroupChat && !isOwn
                        ? msg.senderName || (senderProfile ? getInboxPersonName(senderProfile) : 'Member')
                        : '';

                    return (
                      <div
                        key={msg.id}
                        id={`chat-msg-${msg.id}`}
                        onTouchStart={(e) => handleMsgTouchStart(e, msg)}
                        onTouchMove={(e) => handleMsgTouchMove(e, msg)}
                        onTouchEnd={() => handleMsgTouchEnd(msg)}
                        onTouchCancel={() => {
                          clearLongPress();
                          touchStartRef.current = null;
                          swipeLockedRef.current = 'none';
                          swipeOffsetRef.current = 0;
                          swipeVibratedRef.current = false;
                          setSwipeState(null);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          openActionMenuForMsg(msg, e.currentTarget);
                        }}
                        className={`relative flex flex-col select-none sm:select-text touch-pan-y ${isOwn ? 'items-end' : 'items-start'}`}
                      >
                        {isSwipingThis && swipeOffset > 6 && (
                          <span
                            aria-hidden="true"
                            style={{
                              opacity: swipeProgress,
                              transform: `translateY(-50%) scale(${0.65 + swipeProgress * 0.35})`
                            }}
                            className={`pointer-events-none absolute left-1 top-1/2 w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                              isSwipeReady
                                ? 'bg-[var(--accent-primary)] text-white'
                                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-hairline)]'
                            }`}
                          >
                            <Reply size={15} />
                          </span>
                        )}
                        <div
                          style={{
                            transform: isSwipingThis ? `translateX(${swipeOffset}px)` : 'translateX(0px)',
                            transition: isSwipingThis ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)'
                          }}
                          className={`flex flex-col max-w-full ${isOwn ? 'items-end' : 'items-start'}`}
                        >
                        {incomingSenderLabel && (
                          <span
                            style={
                              hasWallpaper
                                ? {
                                    backgroundColor: wallpaperDark
                                      ? 'rgba(15, 23, 42, 0.72)'
                                      : 'rgba(255, 255, 255, 0.85)',
                                    color: wallpaperDark ? '#F8FAFC' : '#0F172A'
                                  }
                                : undefined
                            }
                            className={`text-[11px] font-bold mb-0.5 truncate max-w-[75%] ${
                              hasWallpaper
                                ? 'px-2 py-0.5 rounded-full'
                                : 'text-[var(--text-secondary)] px-1'
                            }`}
                          >
                            {incomingSenderLabel}
                          </span>
                        )}
                        {!isDeletedAll && (msg.type === 'sticker' || msg.stickerId || msg.stickerUrl) ? (
                          <div
                            data-msg-bubble="true"
                            className={`p-1 select-none ${
                              isHighlighted
                                ? 'ring-2 ring-[var(--accent-primary)] rounded-2xl'
                                : ''
                            }`}
                          >
                            {msg.stickerUrl ? (
                              <img
                                src={msg.stickerUrl}
                                alt="Sticker"
                                className="w-36 h-36 object-contain rounded-2xl"
                                draggable={false}
                              />
                            ) : (
                              <div className="w-36 h-36 flex items-center justify-center">
                                {renderBuiltInSticker(msg.stickerId || '', 136)}
                              </div>
                            )}
                          </div>
                        ) : (
                        <div
                          data-msg-bubble="true"
                          style={
                            isOwn
                              ? { backgroundColor: accentHex, color: ownBubbleTextColor }
                              : peerBubbleStyle
                          }
                          className={`max-w-[75%] px-4 py-2.5 rounded-2xl shadow-xs text-sm break-words relative ${
                            isOwn ? 'rounded-br-sm' : 'rounded-bl-sm border border-[var(--border-hairline)]'
                          } ${isHighlighted ? 'ring-2 ring-[var(--accent-primary)] ring-offset-2 ring-offset-[var(--bg-surface)] z-10' : ''}`}
                        >
                          {!isDeletedAll && replyMeta && (
                            <button
                              type="button"
                              onClick={() => handleJumpToMessage(replyMeta.messageId)}
                              style={
                                isOwn
                                  ? {
                                      color: ownBubbleTextColor,
                                      borderColor: ownBubbleTextColor,
                                      backgroundColor:
                                        ownBubbleTextColor === '#FFFFFF'
                                          ? 'rgba(0, 0, 0, 0.18)'
                                          : 'rgba(255, 255, 255, 0.35)'
                                    }
                                  : undefined
                              }
                              className={`w-full text-left mb-2 pl-2.5 pr-2 py-1 rounded-r-lg border-l-2 cursor-pointer ${
                                isOwn
                                  ? ''
                                  : 'border-[var(--accent-primary)] bg-black/5 dark:bg-white/5'
                              }`}
                            >
                              <span className="block text-[11px] font-extrabold truncate opacity-95">
                                {replyMeta.senderName || 'Message'}
                              </span>
                              <span className="block text-[11px] truncate opacity-80">
                                {replySnippetText}
                              </span>
                            </button>
                          )}

                          {isDeletedAll ? (
                            <p className="italic opacity-80 text-xs sm:text-sm">
                              This message was deleted
                            </p>
                          ) : msg.mediaUrl ? (
                            msg.mediaType === 'video' ? (
                              <div
                                onClick={() => setFullscreenMedia({ type: 'video', url: msg.mediaUrl! })}
                                className="rounded-xl overflow-hidden cursor-pointer max-w-xs relative bg-black"
                              >
                                <video src={msg.mediaUrl} className="w-full max-h-64 object-cover" controls playsInline />
                              </div>
                            ) : msg.mediaType === 'audio' ? (
                              <div className="py-1">
                                <span className="text-xs font-bold block mb-1">Voice note</span>
                                <audio src={msg.mediaUrl} controls className="w-full max-w-[220px]" />
                              </div>
                            ) : (
                              <div
                                onClick={() => setFullscreenMedia({ type: 'image', url: msg.mediaUrl! })}
                                className="rounded-xl overflow-hidden cursor-pointer max-w-xs"
                              >
                                <img src={msg.mediaUrl} alt="Attachment" className="w-full max-h-64 object-cover" />
                              </div>
                            )
                          ) : (
                            <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>
                          )}
                        </div>
                        )}
                        {copiedMsgId === msg.id && (
                          <span className="text-[10px] font-bold text-emerald-500 mt-0.5 px-1">
                            Copied
                          </span>
                        )}

                        {/* Time & status ticks */}
                        {(() => {
                          const canShowReadState = Boolean(
                            myPrivacyAllowsReceipts && activePeerAllowsPresence
                          );
                          const readAtMs = canShowReadState
                            ? parseTimestampToMs(msg.readAt)
                            : null;
                          const isRead = Boolean(readAtMs);
                          const isDelivered = Boolean(msg.deliveredAt || isRead);
                          const showSeenLabel = Boolean(
                            isOwn && msg.id === lastOwnMessageId && readAtMs
                          );
                          return (
                            <div className="flex flex-col items-end mt-1 px-1">
                              <div className={`flex items-center gap-1.5 flex-wrap justify-end ${timestampClass}`}>
                                <span className="text-[10px] font-mono">{timeStr}</span>
                                {isOwn && (
                                  <span className="flex items-center gap-1">
                                    {msg.hasFailed ? (
                                      <button
                                        type="button"
                                        onClick={() => handleRetryFailed(msg)}
                                        className="text-[10px] font-bold text-rose-500 flex items-center gap-1 hover:underline cursor-pointer"
                                      >
                                        <AlertTriangle size={12} />
                                        <span>{msg.errorText ? `Not sent (${msg.errorText}) — Retry` : 'Not sent, tap to retry'}</span>
                                      </button>
                                    ) : isPending ? (
                                      <Clock size={12} />
                                    ) : isRead ? (
                                      <CheckCheck size={14} className="text-sky-400" aria-label="Read" />
                                    ) : isDelivered ? (
                                      <CheckCheck size={14} aria-label="Delivered" />
                                    ) : (
                                      <Check size={13} aria-label="Sent" />
                                    )}
                                  </span>
                                )}
                              </div>
                              {showSeenLabel && readAtMs && (
                                <span
                                  className={`text-[10px] font-medium mt-0.5 ${
                                    hasWallpaper
                                      ? wallpaperDark
                                        ? 'text-sky-300 bg-slate-900/60 px-1.5 py-0.5 rounded-full'
                                        : 'text-sky-700 bg-white/80 px-1.5 py-0.5 rounded-full'
                                      : 'text-sky-500'
                                  }`}
                                >
                                  Seen {formatPresenceTime12h(readAtMs)}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
              <div ref={messagesEndRef} />
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Reply preview bar above message input */}
            {replyingTo && (
              <div className="px-4 py-2 bg-[var(--bg-subtle)] border-t border-[var(--border-hairline)] flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0 pl-2.5 border-l-2 border-[var(--accent-primary)]">
                  <p className="text-[11px] font-extrabold text-[var(--accent-primary)] truncate">
                    {replyingTo.senderId === currentUser?.uid
                      ? 'You'
                      : replyingTo.senderName || getRecipientName()}
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] truncate">
                    {getMessageSnippet(replyingTo)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  aria-label="Cancel reply"
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer shrink-0"
                >
                  <X size={16} />
                </button>
              </div>
            )}

            {/* (c) EMOJI & STICKER PANEL + INPUT BAR */}
            {isGroupChat && activeGroupDoc && !isGroupMember ? (
              <div
                ref={inputBarRef}
                className="px-4 py-4 bg-[var(--bg-surface)] border-t border-[var(--border-hairline)] shrink-0 text-center"
              >
                <p className="text-xs font-bold text-[var(--text-secondary)]">
                  You are no longer a member of this group
                </p>
              </div>
            ) : (
              <>
                <EmojiStickerPanel
                  isOpen={isEmojiPanelOpen}
                  onClose={() => setIsEmojiPanelOpen(false)}
                  currentUserId={currentUser?.uid}
                  onSelectEmoji={(emoji) => {
                    setInputText((prev) => `${prev}${emoji}`);
                  }}
                  onSelectSticker={async (sticker: SelectedStickerPayload) => {
                    if (!currentUser?.uid || !activeChannel) return;
                    if (isGroupChat && !isGroupMember) return;
                    setIsEmojiPanelOpen(false);

                    const msgId = `msg_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
                    const nowIso = new Date().toISOString();
                    const expiryMs =
                      activeChatDisappearingSec > 0
                        ? Date.now() + activeChatDisappearingSec * 1000
                        : undefined;
                    const expiryIso = expiryMs ? new Date(expiryMs).toISOString() : undefined;
                    const senderName = userProfile?.displayName || currentUser.displayName || 'User';

                    const extraFields = {
                      id: msgId,
                      type: 'sticker',
                      stickerId: sticker.stickerId,
                      stickerPack: sticker.stickerPack || 'reactions',
                      ...(sticker.url ? { stickerUrl: sticker.url } : {}),
                      ...(expiryMs ? { expiresAtMs: expiryMs, expiresAt: expiryIso } : {}),
                      senderName,
                      senderEmail: currentUser.email || '',
                      lastMessagePreview: 'Sticker'
                    };

                    const localStickerMsg: LocalChatMessage = {
                      channelId: activeChannel,
                      id: msgId,
                      senderId: currentUser.uid,
                      senderEmail: currentUser.email || '',
                      senderName,
                      text: '',
                      type: 'sticker',
                      stickerId: sticker.stickerId,
                      stickerPack: sticker.stickerPack,
                      stickerUrl: sticker.url,
                      ...(expiryMs ? { expiresAtMs: expiryMs, expiresAt: expiryIso } : {}),
                      timestamp: nowIso,
                      createdAt: nowIso,
                      isSending: true
                    };
                    setPendingMessages((prev) => [...prev, localStickerMsg]);
                    setChatError(null);

                    try {
                      if (isGroupChat) {
                        const result = await sendGroupMessage({
                          groupId: activeChannel,
                          senderUid: currentUser.uid,
                          senderName,
                          senderEmail: currentUser.email || '',
                          text: '',
                          extraFields
                        });
                        const groupTitle = String(result?.groupData?.name || activeGroupDoc?.name || 'Group').trim();
                        (result?.recipients || []).forEach((recipientUid) => {
                          if (recipientUid && recipientUid !== currentUser.uid) {
                            triggerOneSignalNotifyNonBlocking({
                              type: 'message',
                              recipientUid,
                              conversationId: activeChannel,
                              title: `${senderName} · ${groupTitle}`,
                              body: 'Sent a sticker'
                            });
                          }
                        });
                      } else {
                        const targetUid =
                          activeOtherUid || resolveOtherParticipantId(activeChannel, currentUser.uid);
                        if (!targetUid) throw new Error('Could not determine recipient.');
                        await sendMessage(currentUser.uid, targetUid, '', extraFields);
                        if (targetUid !== currentUser.uid) {
                          triggerOneSignalNotifyNonBlocking({
                            type: 'message',
                            recipientUid: targetUid,
                            conversationId: activeChannel,
                            title: senderName,
                            body: 'Sent a sticker'
                          });
                        }
                      }
                      setPendingMessages((prev) =>
                        prev.map((m) => (m.id === msgId ? { ...m, isSending: false } : m))
                      );
                    } catch (err) {
                      setChatError(getReadableError(err));
                      setPendingMessages((prev) =>
                        prev.map((m) =>
                          m.id === msgId ? { ...m, isSending: false, hasFailed: true } : m
                        )
                      );
                    }
                  }}
                />
                <div ref={inputBarRef} className="p-3 bg-[var(--bg-surface)] border-t border-[var(--border-hairline)] shrink-0 flex items-end gap-1.5">
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileUpload}
                    accept="image/*,video/*"
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Attach photo or video"
                    className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
                  >
                    <Plus size={20} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEmojiPanelOpen((v) => !v)}
                    aria-label="Open emojis and stickers"
                    title="Emojis & stickers"
                    className={`w-10 h-10 min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center transition cursor-pointer shrink-0 ${
                      isEmojiPanelOpen
                        ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <Smile size={20} />
                  </button>

                  <textarea
                    ref={inputRef}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    onFocus={() => setIsEmojiPanelOpen(false)}
                    placeholder="Type a message..."
                    rows={1}
                    className="flex-1 py-2.5 px-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)] resize-none max-h-28 overflow-y-auto focus:outline-hidden"
                  />

                  {inputText.trim() ? (
                    <button
                      type="button"
                      onClick={() => {
                        setIsEmojiPanelOpen(false);
                        handleSendMessage();
                      }}
                      aria-label="Send message"
                      className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-[var(--accent-primary)] text-white flex items-center justify-center shadow-md cursor-pointer shrink-0"
                    >
                      <Send size={18} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onMouseDown={startVoiceRecording}
                      onMouseUp={stopVoiceRecording}
                      onTouchStart={startVoiceRecording}
                      onTouchEnd={stopVoiceRecording}
                      aria-label="Hold to record voice note"
                      className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center transition cursor-pointer shrink-0 ${
                        isRecordingVoice ? 'bg-rose-600 text-white animate-pulse' : 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                      }`}
                      title="Press and hold to record voice note"
                    >
                      <Mic size={18} />
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* NEW CHAT BOTTOM SHEET / MODAL */}
      {isNewChatOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setIsNewChatOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[85dvh] rounded-t-[32px] sm:rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200"
          >
            {/* Sheet Header */}
            <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between shrink-0">
              <h3 className="text-base font-extrabold text-[var(--text-primary)]">New Chat</h3>
              <button
                type="button"
                onClick={() => setIsNewChatOpen(false)}
                aria-label="Close"
                className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* New Group entry */}
            <div className="px-4 pt-3 pb-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsNewChatOpen(false);
                  setIsCreateGroupOpen(true);
                }}
                className="w-full px-3.5 py-2.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] hover:opacity-90 flex items-center gap-3 cursor-pointer transition"
              >
                <span className="w-9 h-9 rounded-full bg-[var(--accent-primary)] text-white flex items-center justify-center shrink-0">
                  <Users size={17} />
                </span>
                <span className="text-sm font-extrabold text-[var(--text-primary)]">New group</span>
              </button>
            </div>

            {/* Search Input */}
            <div className="p-4 border-b border-[var(--border-hairline)] shrink-0">
              <div className="relative flex items-center">
                <Search size={16} className="absolute left-3.5 text-[var(--text-secondary)]" />
                <input
                  type="text"
                  value={newChatSearch}
                  onChange={(e) => setNewChatSearch(e.target.value)}
                  placeholder="Search by name, @username, or email..."
                  className="w-full py-2.5 pl-10 pr-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-hidden"
                  autoFocus
                />
              </div>
            </div>

            {/* Users List */}
            <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)] p-2">
              {isSearchingUsers && searchedUsers.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-secondary)]">Searching users...</div>
              ) : searchedUsers.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-secondary)]">No users found</div>
              ) : (
                searchedUsers.map((user) => {
                  const displayName = getInboxPersonName(user);
                  const handle = user.username ? `@${user.username.replace(/^@+/, '')}` : '';

                  return (
                    <div
                      key={user.id}
                      onClick={() => handleSelectUser(user)}
                      className="px-3 py-3 flex items-center gap-3 rounded-2xl hover:bg-[var(--bg-subtle)] cursor-pointer transition"
                    >
                      <Avatar
                        uid={user.id}
                        src={getAvatar(user)}
                        alt={displayName}
                        fallbackName={displayName}
                        targetProfile={user}
                        size={42}
                        className="rounded-full shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <h4 className="text-sm font-bold text-[var(--text-primary)] truncate">{displayName}</h4>
                        {handle && <p className="text-xs text-[var(--text-secondary)] truncate">{handle}</p>}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* FULLSCREEN MEDIA MODAL */}
      {fullscreenMedia && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
          onClick={() => setFullscreenMedia(null)}
        >
          <button
            type="button"
            onClick={() => setFullscreenMedia(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-black/60 text-white flex items-center justify-center z-50 cursor-pointer"
          >
            <X size={20} />
          </button>
          <div onClick={(e) => e.stopPropagation()} className="max-w-4xl max-h-[90dvh] overflow-hidden">
            {fullscreenMedia.type === 'video' ? (
              <video src={fullscreenMedia.url} controls autoPlay className="max-w-full max-h-[85dvh] object-contain rounded-2xl" />
            ) : (
              <img src={fullscreenMedia.url} alt="Fullscreen" className="max-w-full max-h-[85dvh] object-contain rounded-2xl" />
            )}
          </div>
        </div>
      )}
      {/* MESSAGE ACTION MENU (Reply, Copy, Delete) rendered in top-layer portal */}
      {actionMenuMsg &&
        typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const isDeletedMenuMsg = Boolean(
              actionMenuMsg.deletedForEveryone || actionMenuMsg.isDeleted
            );
            const canCopy =
              !isDeletedMenuMsg && Boolean(actionMenuMsg.text) && !actionMenuMsg.mediaUrl;
            const itemCount = (isDeletedMenuMsg ? 0 : 1) + (canCopy ? 1 : 0) + 1;
            const menuWidth = 200;
            const menuHeight = itemCount * 48 + 4;

            const vv = window.visualViewport;
            const vvTop = vv ? vv.offsetTop : 0;
            const vvHeight = vv ? vv.height : window.innerHeight;
            const vvBottom = vvTop + vvHeight;
            const viewportW = window.innerWidth;

            const inputRect = inputBarRef.current?.getBoundingClientRect();
            const safeBottom = inputRect && inputRect.top > vvTop + 120
              ? Math.min(vvBottom, inputRect.top) - 10
              : vvBottom - 76;
            const safeTop = vvTop + 12;

            let useBottomSheet = true;
            let posTop = 0;
            let posLeft = 12;

            if (menuAnchorRect && safeBottom - safeTop >= menuHeight + 16) {
              const roomBelow = safeBottom - (menuAnchorRect.bottom + 8);
              const roomAbove = menuAnchorRect.top - 8 - safeTop;
              if (roomBelow >= menuHeight) {
                posTop = menuAnchorRect.bottom + 8;
                useBottomSheet = false;
              } else if (roomAbove >= menuHeight) {
                posTop = menuAnchorRect.top - 8 - menuHeight;
                useBottomSheet = false;
              }

              if (!useBottomSheet) {
                const desiredLeft = menuAnchorRect.isOwn
                  ? menuAnchorRect.right - menuWidth
                  : menuAnchorRect.left;
                posLeft = Math.max(12, Math.min(viewportW - menuWidth - 12, desiredLeft));
              }
            }

            const bottomOffsetPx = Math.max(12, Math.round(window.innerHeight - safeBottom));

            return (
              <div
                className="fixed inset-0 z-[9999] bg-black/35"
                onClick={closeActionMenu}
                onContextMenu={(e) => {
                  e.preventDefault();
                  closeActionMenu();
                }}
              >
                <div
                  role="menu"
                  onClick={(e) => e.stopPropagation()}
                  style={
                    useBottomSheet
                      ? { bottom: `${bottomOffsetPx}px`, left: '12px', right: '12px' }
                      : { top: `${posTop}px`, left: `${posLeft}px`, width: `${menuWidth}px` }
                  }
                  className={`fixed rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-2xl overflow-hidden divide-y divide-[var(--border-hairline)] ${
                    useBottomSheet ? 'mx-auto max-w-sm' : ''
                  }`}
                >
                  {!isDeletedMenuMsg && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setReplyingTo(actionMenuMsg);
                        closeActionMenu();
                        window.setTimeout(() => inputRef.current?.focus(), 40);
                      }}
                      className="w-full min-h-[48px] px-4 py-3 text-sm font-bold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center gap-3 cursor-pointer"
                    >
                      <Reply size={16} />
                      <span>Reply</span>
                    </button>
                  )}
                  {canCopy && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        handleCopyMessage(actionMenuMsg);
                        closeActionMenu();
                      }}
                      className="w-full min-h-[48px] px-4 py-3 text-sm font-bold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center gap-3 cursor-pointer"
                    >
                      <Copy size={16} />
                      <span>Copy</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDeleteDialogMsg(actionMenuMsg);
                      closeActionMenu();
                    }}
                    className="w-full min-h-[48px] px-4 py-3 text-sm font-bold text-rose-500 hover:bg-rose-500/10 flex items-center gap-3 cursor-pointer"
                  >
                    <Trash2 size={16} />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            );
          })(),
          document.body
        )}

      {/* IN-APP DELETE MESSAGE CONFIRMATION DIALOG (portal above input bar & nav) */}
      {deleteDialogMsg &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] bg-black/50 flex items-center justify-center p-4"
            onClick={() => setDeleteDialogMsg(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xs rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-xl p-5 space-y-3"
            >
              <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                Delete message?
              </h3>
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleDeleteForMe(deleteDialogMsg)}
                  className="w-full min-h-[42px] px-4 rounded-xl bg-[var(--bg-subtle)] hover:opacity-90 text-sm font-bold text-[var(--text-primary)] cursor-pointer"
                >
                  Delete for me
                </button>
                {(deleteDialogMsg.senderId === currentUser?.uid || (isGroupChat && isGroupAdmin)) &&
                  !(deleteDialogMsg.deletedForEveryone || deleteDialogMsg.isDeleted) && (
                    <button
                      type="button"
                      onClick={() => handleDeleteForEveryone(deleteDialogMsg)}
                      className="w-full min-h-[42px] px-4 rounded-xl bg-rose-500 hover:bg-rose-600 text-sm font-extrabold text-white cursor-pointer"
                    >
                      Delete for everyone
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => setDeleteDialogMsg(null)}
                  className="w-full min-h-[40px] px-4 rounded-xl text-sm font-bold text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* CREATE GROUP MODAL */}
      {currentUser?.uid && (
        <CreateGroupModal
          isOpen={isCreateGroupOpen}
          onClose={() => setIsCreateGroupOpen(false)}
          currentUserId={currentUser.uid}
          currentUserName={userProfile?.displayName || currentUser.displayName || 'User'}
          allUsers={allPlatformUsers}
          onGroupCreated={(groupId) => {
            setIsCreateGroupOpen(false);
            onSelectConversation(groupId);
          }}
        />
      )}

      {/* GROUP INFO MODAL */}
      {currentUser?.uid && (
        <GroupInfoModal
          isOpen={isGroupInfoOpen}
          onClose={() => setIsGroupInfoOpen(false)}
          group={activeGroupDoc}
          currentUserId={currentUser.uid}
          currentUserName={userProfile?.displayName || currentUser.displayName || 'User'}
          allUsers={allPlatformUsers}
          usersById={usersById}
          onLeftGroup={() => {
            setIsGroupInfoOpen(false);
            onSelectConversation('');
          }}
        />
      )}

      {/* CHAT SETTINGS MODAL (Disappearing messages) */}
      {isChatSettingsOpen &&
        currentUser?.uid &&
        activeChannel &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[9998] bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setIsChatSettingsOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-2xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between">
                <h3 className="text-base font-extrabold text-[var(--text-primary)]">Chat settings</h3>
                <button
                  type="button"
                  onClick={() => setIsChatSettingsOpen(false)}
                  aria-label="Close chat settings"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="p-5 space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsChatSettingsOpen(false);
                    setIsChatThemeOpen(true);
                  }}
                  className="w-full px-4 py-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm font-extrabold text-[var(--text-primary)] hover:opacity-90 flex items-center justify-between cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <Palette size={17} className="text-[var(--accent-primary)] shrink-0" />
                    <span>Chat theme</span>
                  </span>
                  <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                    {activeChatTheme?.kind === 'photo'
                      ? 'Photo'
                      : activeChatTheme?.kind === 'preset'
                      ? getPresetById(activeChatTheme.presetId)?.label || 'Custom'
                      : 'Default'}
                  </span>
                </button>

                <div className="h-px bg-[var(--border-hairline)] my-1" />

                <div className="flex items-center gap-2">
                  <Clock size={16} className="text-[var(--accent-primary)] shrink-0" />
                  <h4 className="text-sm font-extrabold text-[var(--text-primary)]">
                    Disappearing messages
                  </h4>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">
                  New messages sent in this chat will disappear after the selected time.
                </p>
                <div className="space-y-1.5 pt-1">
                  {DISAPPEARING_OPTIONS.map((opt) => {
                    const active = activeChatDisappearingSec === opt.seconds;
                    return (
                      <button
                        key={opt.seconds}
                        type="button"
                        disabled={isUpdatingDisappearing}
                        onClick={async () => {
                          if (active) {
                            setIsChatSettingsOpen(false);
                            return;
                          }
                          setIsUpdatingDisappearing(true);
                          setChatError(null);
                          try {
                            await setDisappearingMessages({
                              chatId: activeChannel,
                              durationSec: opt.seconds,
                              actorUid: currentUser.uid,
                              actorName: userProfile?.displayName || currentUser.displayName || 'Someone'
                            });
                            setActiveChatDisappearingSec(opt.seconds);
                            setIsChatSettingsOpen(false);
                          } catch (err) {
                            setChatError(`Could not update disappearing messages: ${getReadableError(err)}`);
                          } finally {
                            setIsUpdatingDisappearing(false);
                          }
                        }}
                        className={`w-full px-4 py-2.5 rounded-2xl border flex items-center justify-between text-sm font-bold transition cursor-pointer disabled:opacity-50 ${
                          active
                            ? 'bg-[var(--accent-primary)]/10 border-[var(--accent-primary)] text-[var(--accent-primary)]'
                            : 'bg-[var(--bg-subtle)] border-[var(--border-hairline)] text-[var(--text-primary)] hover:opacity-90'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {active && <Check size={16} />}
                      </button>
                    );
                  })}
                </div>
                {isGroupChat && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsChatSettingsOpen(false);
                      setIsGroupInfoOpen(true);
                    }}
                    className="w-full mt-2 px-4 py-2.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm font-bold text-[var(--text-primary)] hover:opacity-90 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Users size={16} />
                    <span>Open group info</span>
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* PER-CHAT WALLPAPER THEME MODAL (IndexedDB only, never uploaded) */}
      {isChatThemeOpen && activeChannel && (
        <ChatThemeModal
          isOpen={isChatThemeOpen}
          chatId={activeChannel}
          currentConfig={activeChatTheme}
          onClose={() => setIsChatThemeOpen(false)}
          onApply={(next) => setActiveChatTheme(next)}
        />
      )}
    </div>
  );
};
