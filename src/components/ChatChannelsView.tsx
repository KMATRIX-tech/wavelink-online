import React, { useState, useEffect, useRef, useMemo } from 'react';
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
  collection,
  doc,
  onSnapshot,
  query,
  getDocs,
  where,
  limit
} from 'firebase/firestore';
import { ChannelMessage, UserProfile, CallRecipient, ChatGroup } from '../types';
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
  Trash2
} from 'lucide-react';
import { computeDmConversationId } from '../utils/chatIds';
import {
  sendMessage,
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
  deleteMessageForEveryone
} from '../services/chatService';
import {
  formatPresenceSubtitle,
  formatPresenceTime12h,
  isUserOnlineFromLastSeen,
  canUserShareLastSeenAndReceipts,
  parseTimestampToMs
} from '../utils/presenceFormat';
import { useLanguage } from '../context/LanguageContext';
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
  const [activeGroup, setActiveGroup] = useState<ChatGroup | null>(null);
  const [fullscreenMedia, setFullscreenMedia] = useState<{ type: 'image' | 'video'; url: string } | null>(null);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceRecordSeconds, setVoiceRecordSeconds] = useState(0);
  const [presenceNow, setPresenceNow] = useState<number>(() => Date.now());
  const [livePeerProfile, setLivePeerProfile] = useState<UserProfile | null>(null);
  const [replyingTo, setReplyingTo] = useState<LocalChatMessage | null>(null);
  const [actionMenuMsg, setActionMenuMsg] = useState<LocalChatMessage | null>(null);
  const [deleteDialogMsg, setDeleteDialogMsg] = useState<LocalChatMessage | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [swipeState, setSwipeState] = useState<{ msgId: string; offsetX: number } | null>(null);
  const [localHiddenMsgIds, setLocalHiddenMsgIds] = useState<Record<string, boolean>>({});
  const [localDeletedEveryoneIds, setLocalDeletedEveryoneIds] = useState<Record<string, boolean>>({});

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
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
  const touchStartRef = useRef<{ x: number; y: number; msgId: string } | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  const activeChannel = activeConversationId;
  const isGroupChat = Boolean(activeChannel && activeChannel.startsWith('group_'));
  const myPrivacyAllowsReceipts = canUserShareLastSeenAndReceipts(userProfile);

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
        sorted.forEach((convo: any) => {
          const myUnreadMap = convo.unreadCounts || convo.unread || {};
          const unreadCount = Number(myUnreadMap[currentUser.uid] || 0);
          if (
            convo.id &&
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
    if (!currentUser?.uid || isGroupChat || !activeOtherUid) return;
    if (document.visibilityState !== 'visible') return;

    const myUnreadMap = activeConvoObj?.unreadCounts || activeConvoObj?.unread || {};
    const myUnreadCount = Number(myUnreadMap[currentUser.uid] || 0);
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
      setActiveGroup(null);
      setChatError(null);
      return;
    }

    setPendingMessages([]);
    latestMsgsRef.current = [];
    setChatError(null);

    if (isGroupChat) {
      getDocs(query(collection(db, 'chatGroups'), where('id', '==', activeChannel), limit(1)))
        .then((snap) => {
          if (!snap.empty) {
            setActiveGroup(snap.docs[0].data() as ChatGroup);
          }
        })
        .catch(() => {});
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
      document.removeEventListener('visibilitychange', handleVis);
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
        return true;
      })
      .map((m) =>
        localDeletedEveryoneIds[m.id] && !m.deletedForEveryone
          ? { ...m, deletedForEveryone: true, isDeleted: true, text: '', mediaUrl: '', mediaType: 'none' as const }
          : m
      );
  }, [serverMessages, pendingMessages, currentUser?.uid, localHiddenMsgIds, localDeletedEveryoneIds]);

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
      await sendMessage(currentUser.uid, targetUid, text, {
        id: msgId,
        ...(mediaPayload?.url ? { mediaUrl: mediaPayload.url } : {}),
        ...(mediaPayload?.type ? { mediaType: mediaPayload.type } : {}),
        ...(replyPayload ? { replyTo: replyPayload } : {}),
        senderName: localMsg.senderName,
        senderEmail: localMsg.senderEmail,
        lastMessagePreview: getMessagePreviewText(text, {
          mediaType: mediaPayload?.type
        })
      });
      // Mark as no longer sending (Firestore snapshot will also replace it cleanly)
      setPendingMessages((prev) =>
        prev.map((m) =>
          m.id === msgId ? { ...m, isSending: false, hasFailed: false, errorText: undefined } : m
        )
      );

      // Dispatch Web Push notification to recipient for direct messages
      if (!isGroupChat && targetUid && targetUid !== currentUser.uid) {
        const pushType =
          mediaPayload?.type === 'image'
            ? 'photo'
            : mediaPayload?.type === 'video'
            ? 'video'
            : mediaPayload?.type === 'audio'
            ? 'voice'
            : 'message';
        triggerOneSignalNotifyNonBlocking({
          type: pushType,
          recipientUid: targetUid,
          conversationId: activeChannel,
          title: localMsg.senderName,
          body: text || displayText
        });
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

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleMsgTouchStart = (e: React.TouchEvent, msg: LocalChatMessage) => {
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, msgId: msg.id };
    clearLongPress();
    longPressTimerRef.current = window.setTimeout(() => {
      setActionMenuMsg(msg);
      longPressTimerRef.current = null;
    }, 500);
  };

  const handleMsgTouchMove = (e: React.TouchEvent, msg: LocalChatMessage) => {
    const start = touchStartRef.current;
    const touch = e.touches[0];
    if (!start || !touch || start.msgId !== msg.id) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
      clearLongPress();
    }
    if (dx > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      setSwipeState({ msgId: msg.id, offsetX: Math.min(56, dx) });
    }
  };

  const handleMsgTouchEnd = (msg: LocalChatMessage) => {
    clearLongPress();
    if (swipeState && swipeState.msgId === msg.id && swipeState.offsetX >= 40) {
      setActionMenuMsg(msg);
    }
    touchStartRef.current = null;
    setSwipeState(null);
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
    if (!currentUser?.uid || !activeChannel || msg.senderId !== currentUser.uid) return;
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
    if (activeGroup) return activeGroup.name;
    if (activeRecipient) return getInboxPersonName(activeRecipient);
    if (activeOtherUid) {
      const fromMap = usersById.get(activeOtherUid);
      if (fromMap) return getInboxPersonName(fromMap);
    }
    return 'User';
  };

  const getRecipientPhoto = () => {
    if (activeGroup) return activeGroup.logoUrl;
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
      if (messages[i]?.senderId === currentUser?.uid && !messages[i]?.hasFailed) {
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
          <button
            type="button"
            onClick={() => setIsNewChatOpen(true)}
            aria-label="New chat"
            className="w-10 h-10 rounded-full bg-[var(--accent-primary)] text-white flex items-center justify-center shadow-md transition active:scale-95 cursor-pointer"
          >
            <Plus size={20} />
          </button>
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
              const otherUid = currentUser?.uid ? resolveOtherParticipantId(convo, currentUser.uid) : '';
              const peerProfile = otherUid ? usersById.get(otherUid) : undefined;
              const title = peerProfile ? getInboxPersonName(peerProfile) : 'User';
              const photo = peerProfile
                ? getAvatar(peerProfile)
                : undefined;
              const lastMsg = getInboxPreview(convo) || 'Message';
              const timeStr = formatConvoTime(convo.lastMessageAt || convo.updatedAt);
              const myUnreadMap = convo.unreadCounts || convo.unread || {};
              const unread = currentUser?.uid ? Number(myUnreadMap[currentUser.uid] || 0) : 0;
              const showPeerPresence = Boolean(
                peerProfile && myPrivacyAllowsReceipts && canUserShareLastSeenAndReceipts(peerProfile)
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
                    <Avatar
                      uid={otherUid || convo.id}
                      src={photo}
                      alt={title}
                      fallbackName={title}
                      targetProfile={peerProfile}
                      size={48}
                      className="shrink-0 rounded-full"
                    />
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
              </div>

              <div className="flex items-center gap-1 shrink-0">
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
              </div>
            </div>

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
            <div className="flex-1 overflow-y-auto px-4 py-4 flex flex-col">
              <div className="mt-auto space-y-4">
              {groupedMessages.map((group) => (
                <div key={group.dateLabel} className="space-y-3">
                  <div className="flex justify-center my-2">
                    <span className="px-3 py-1 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[10px] font-extrabold text-[var(--text-secondary)]">
                      {group.dateLabel}
                    </span>
                  </div>

                  {group.messages.map((msg) => {
                    const isOwn = msg.senderId === currentUser?.uid;
                    const timeStr = formatMessageTime(msg.timestamp);
                    const isPending = Boolean(msg.isSending || msg._hasPendingWrites);
                    const isDeletedAll = Boolean(msg.deletedForEveryone || msg.isDeleted);
                    const isSwipingThis = swipeState?.msgId === msg.id;
                    const isHighlighted = highlightedMsgId === msg.id;
                    const replyMeta = msg.replyTo;
                    const originalReplyMsg = replyMeta?.messageId
                      ? messagesById.get(replyMeta.messageId)
                      : undefined;
                    const replySnippetText =
                      originalReplyMsg?.deletedForEveryone || originalReplyMsg?.isDeleted
                        ? 'Message deleted'
                        : replyMeta?.snippet || '';

                    return (
                      <div
                        key={msg.id}
                        id={`chat-msg-${msg.id}`}
                        onTouchStart={(e) => handleMsgTouchStart(e, msg)}
                        onTouchMove={(e) => handleMsgTouchMove(e, msg)}
                        onTouchEnd={() => handleMsgTouchEnd(msg)}
                        onTouchCancel={() => {
                          clearLongPress();
                          setSwipeState(null);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setActionMenuMsg(msg);
                        }}
                        style={{
                          transform: isSwipingThis
                            ? `translate3d(${swipeState.offsetX}px, 0, 0)`
                            : 'translate3d(0, 0, 0)',
                          transition: isSwipingThis ? 'none' : 'transform 160ms ease-out'
                        }}
                        className={`flex flex-col select-none sm:select-text ${isOwn ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          style={
                            isOwn
                              ? { backgroundColor: 'var(--accent-primary)', color: '#FFFFFF' }
                              : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }
                          }
                          className={`max-w-[75%] px-4 py-2.5 rounded-2xl shadow-xs text-sm break-words relative ${
                            isOwn ? 'rounded-br-sm' : 'rounded-bl-sm border border-[var(--border-hairline)]'
                          } ${isHighlighted ? 'ring-2 ring-[var(--accent-primary)] ring-offset-2 ring-offset-[var(--bg-surface)]' : ''}`}
                        >
                          {!isDeletedAll && replyMeta && (
                            <button
                              type="button"
                              onClick={() => handleJumpToMessage(replyMeta.messageId)}
                              className={`w-full text-left mb-2 pl-2.5 pr-2 py-1 rounded-r-lg border-l-2 cursor-pointer ${
                                isOwn
                                  ? 'border-white/80 bg-black/15 text-white'
                                  : 'border-[var(--accent-primary)] bg-black/5 dark:bg-white/5 text-[var(--text-primary)]'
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
                              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                                <span className="text-[10px] font-mono text-[var(--text-secondary)]">{timeStr}</span>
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
                                      <Clock size={12} className="text-[var(--text-secondary)]" />
                                    ) : isRead ? (
                                      <CheckCheck size={14} className="text-sky-500" aria-label="Read" />
                                    ) : isDelivered ? (
                                      <CheckCheck size={14} className="text-[var(--text-secondary)]" aria-label="Delivered" />
                                    ) : (
                                      <Check size={13} className="text-[var(--text-secondary)]" aria-label="Sent" />
                                    )}
                                  </span>
                                )}
                              </div>
                              {showSeenLabel && readAtMs && (
                                <span className="text-[10px] text-sky-500 font-medium mt-0.5">
                                  Seen {formatPresenceTime12h(readAtMs)}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    );
                  })}
                </div>
              ))}
              <div ref={messagesEndRef} />
              </div>
            </div>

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

            {/* (c) INPUT BAR: Fixed at the bottom above the keyboard */}
            <div className="p-3 bg-[var(--bg-surface)] border-t border-[var(--border-hairline)] shrink-0 flex items-end gap-2">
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
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
              >
                <Plus size={20} />
              </button>

              <textarea
                ref={inputRef}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Type a message..."
                rows={1}
                className="flex-1 py-2.5 px-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)] resize-none max-h-28 overflow-y-auto focus:outline-hidden"
              />

              {inputText.trim() ? (
                <button
                  type="button"
                  onClick={() => handleSendMessage()}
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
      {/* MESSAGE ACTION MENU (Reply, Copy, Delete) */}
      {actionMenuMsg && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-3"
          onClick={() => setActionMenuMsg(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-xl overflow-hidden divide-y divide-[var(--border-hairline)]"
          >
            {!(actionMenuMsg.deletedForEveryone || actionMenuMsg.isDeleted) && (
              <button
                type="button"
                onClick={() => {
                  setReplyingTo(actionMenuMsg);
                  setActionMenuMsg(null);
                  inputRef.current?.focus();
                }}
                className="w-full px-4 py-3 text-sm font-bold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center gap-3 cursor-pointer"
              >
                <Reply size={16} />
                <span>Reply</span>
              </button>
            )}
            {!(actionMenuMsg.deletedForEveryone || actionMenuMsg.isDeleted) &&
              Boolean(actionMenuMsg.text) &&
              !actionMenuMsg.mediaUrl && (
                <button
                  type="button"
                  onClick={() => handleCopyMessage(actionMenuMsg)}
                  className="w-full px-4 py-3 text-sm font-bold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center gap-3 cursor-pointer"
                >
                  <Copy size={16} />
                  <span>Copy</span>
                </button>
              )}
            <button
              type="button"
              onClick={() => {
                setDeleteDialogMsg(actionMenuMsg);
                setActionMenuMsg(null);
              }}
              className="w-full px-4 py-3 text-sm font-bold text-rose-500 hover:bg-rose-500/10 flex items-center gap-3 cursor-pointer"
            >
              <Trash2 size={16} />
              <span>Delete</span>
            </button>
          </div>
        </div>
      )}

      {/* IN-APP DELETE MESSAGE CONFIRMATION DIALOG */}
      {deleteDialogMsg && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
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
              {deleteDialogMsg.senderId === currentUser?.uid &&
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
        </div>
      )}
    </div>
  );
};
