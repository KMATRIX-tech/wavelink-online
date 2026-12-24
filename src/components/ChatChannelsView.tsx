import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  db,
  fetchUserProfileCached,
  resolveUserAvatarUrl
} from '../firebase';
import { fetchAllUsersUnfiltered, getSafeUserDisplayName } from '../utils/userSearch';
import {
  collection,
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
  CheckCheck,
  Mic,
  ArrowLeft,
  Video,
  PhoneCall,
  Clock,
  AlertTriangle
} from 'lucide-react';
import { computeDmConversationId, getOtherDmParticipantId } from '../utils/chatIds';
import { sendMessage, listenMessages, listenUserChats } from '../services/chatService';
import { formatPresenceSubtitle } from '../utils/presenceFormat';
import { useLanguage } from '../context/LanguageContext';

interface ChatChannelsViewProps {
  onOpenCall: (type: 'video' | 'voice', recipient?: CallRecipient) => void;
  activeConversationId: string;
  onSelectConversation: (conversationId: string) => void;
  focusInputNonce?: number;
}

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
  const [messages, setMessages] = useState<(ChannelMessage & { hasFailed?: boolean })[]>([]);
  const [inputText, setInputText] = useState('');
  const [isNewChatOpen, setIsNewChatOpen] = useState(false);
  const [newChatSearch, setNewChatSearch] = useState('');
  const [allPlatformUsers, setAllPlatformUsers] = useState<UserProfile[]>([]);
  const [isSearchingUsers, setIsSearchingUsers] = useState(false);
  const [activeRecipient, setActiveRecipient] = useState<UserProfile | null>(null);
  const [activeGroup, setActiveGroup] = useState<ChatGroup | null>(null);
  const [fullscreenMedia, setFullscreenMedia] = useState<{ type: 'image' | 'video'; url: string } | null>(null);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceRecordSeconds, setVoiceRecordSeconds] = useState(0);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const voiceMediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<number | null>(null);

  const activeChannel = activeConversationId;
  const isDirectChat = activeChannel && activeChannel.startsWith('dm_');
  const isGroupChat = activeChannel && activeChannel.startsWith('group_');

  // Load user chats for inbox
  useEffect(() => {
    if (!currentUser?.uid) return;
    const unsub = listenUserChats(currentUser.uid, (rawList: any) => {
      const sorted = (rawList || []).sort((a: any, b: any) => {
        const ta = new Date(a.lastMessageAt || a.updatedAt || 0).getTime();
        const tb = new Date(b.lastMessageAt || b.updatedAt || 0).getTime();
        return tb - ta;
      });
      setConversations(sorted);
    });
    return () => {
      try {
        unsub?.();
      } catch {}
    };
  }, [currentUser?.uid]);

  // Load messages when an active chat is selected
  useEffect(() => {
    if (!activeChannel || !currentUser?.uid) {
      setMessages([]);
      setActiveRecipient(null);
      setActiveGroup(null);
      return;
    }

    let otherId = '';
    if (isDirectChat) {
      otherId = getOtherDmParticipantId(activeChannel, currentUser.uid);
      if (otherId) {
        fetchUserProfileCached(otherId)
          .then((prof) => {
            if (prof) setActiveRecipient(prof);
          })
          .catch(() => {});
      }
    } else if (isGroupChat) {
      getDocs(query(collection(db, 'chatGroups'), where('id', '==', activeChannel), limit(1)))
        .then((snap) => {
          if (!snap.empty) {
            setActiveGroup(snap.docs[0].data() as ChatGroup);
          }
        })
        .catch(() => {});
    }

    const unsubMsgs = listenMessages(currentUser.uid, otherId || activeChannel, (rawMsgs: any) => {
      const cleaned = (rawMsgs || []).map((m: any) => ({
        ...m,
        timestamp: m.timestamp || m.createdAt || new Date().toISOString()
      }));
      setMessages(cleaned);
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 50);
    });

    return () => {
      try {
        unsubMsgs?.();
      } catch {}
    };
  }, [activeChannel, currentUser?.uid, isDirectChat, isGroupChat]);

  // Fetch all users for New Chat sheet
  useEffect(() => {
    if (!isNewChatOpen) return;
    setIsSearchingUsers(true);
    fetchAllUsersUnfiltered()
      .then((users) => {
        const filtered = (users || []).filter((u) => u.id !== currentUser?.uid);
        setAllPlatformUsers(filtered);
      })
      .catch(() => {})
      .finally(() => setIsSearchingUsers(false));
  }, [isNewChatOpen, currentUser?.uid]);

  // Auto focus input on select or focus nonce
  useEffect(() => {
    if (activeChannel && inputRef.current) {
      inputRef.current.focus();
    }
  }, [activeChannel, focusInputNonce]);

  // Scroll to bottom when messages change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages.length]);

  const handleSelectUser = (user: UserProfile) => {
    if (!currentUser?.uid) return;
    const dmId = computeDmConversationId(currentUser.uid, user.id);
    onSelectConversation(dmId);
    setIsNewChatOpen(false);
    setNewChatSearch('');
  };

  const handleSendMessage = async (textOverride?: string, mediaPayload?: { type: 'image' | 'video' | 'audio'; url: string }) => {
    const text = (textOverride !== undefined ? textOverride : inputText).trim();
    if (!activeChannel || (!text && !mediaPayload)) return;

    if (!currentUser?.uid) return;

    const tempId = `temp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const nowIso = new Date().toISOString();

    const newMsg: ChannelMessage & { hasFailed?: boolean } = {
      channelId: activeChannel,
      id: tempId,
      senderId: currentUser.uid,
      senderEmail: currentUser.email || '',
      senderName: userProfile?.displayName || currentUser.displayName || 'You',
      text: text || (mediaPayload?.type === 'audio' ? 'Voice note' : mediaPayload?.type === 'video' ? 'Video' : 'Photo'),
      timestamp: nowIso,
      createdAt: nowIso,
      mediaUrl: mediaPayload?.url,
      mediaType: mediaPayload?.type
    };

    // Optimistic append
    setMessages((prev) => [...prev, newMsg]);
    if (textOverride === undefined) setInputText('');

    try {
      let recipientId = '';
      if (isDirectChat) {
        recipientId = getOtherDmParticipantId(activeChannel, currentUser.uid);
      }

      await sendMessage(currentUser.uid, recipientId || activeChannel, newMsg.text, {
        mediaUrl: newMsg.mediaUrl,
        mediaType: newMsg.mediaType,
        senderName: newMsg.senderName
      });
    } catch (err) {
      console.error('[WaveLink Chat Send Error]:', err);
      setMessages((prev) => prev.map((m) => (m.id === tempId ? { ...m, hasFailed: true } : m)));
    }
  };

  const handleRetryFailed = async (failed: ChannelMessage & { hasFailed?: boolean }) => {
    await handleSendMessage(failed.text, failed.mediaUrl ? { type: (failed.mediaType as any) || 'image', url: failed.mediaUrl } : undefined);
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
      alert(err?.message || 'Failed to upload media');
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
          } catch {
            alert('Failed to send voice note');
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
      alert('Microphone access denied or unavailable.');
    }
  };

  const stopVoiceRecording = () => {
    if (voiceMediaRecorderRef.current && voiceMediaRecorderRef.current.state !== 'inactive') {
      voiceMediaRecorderRef.current.stop();
    }
  };

  // Filter users for new chat search (250ms debounce)
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(newChatSearch), 250);
    return () => clearTimeout(t);
  }, [newChatSearch]);

  const searchedUsers = allPlatformUsers.filter((u) => {
    const queryStr = debouncedSearch.trim().toLowerCase().replace(/^@/, '');
    if (!queryStr) return true;
    const name = getSafeUserDisplayName(u).toLowerCase();
    const uname = (u.username || '').toLowerCase().replace(/^@/, '');
    const email = (u.email || '').toLowerCase();
    return name.includes(queryStr) || uname.includes(queryStr) || email.includes(queryStr);
  });

  const getRecipientName = () => {
    if (activeGroup) return activeGroup.name;
    if (activeRecipient) return getSafeUserDisplayName(activeRecipient);
    if (isDirectChat && currentUser?.uid) {
      const otherId = getOtherDmParticipantId(activeChannel, currentUser.uid);
      return otherId ? 'Waver' : 'Chat';
    }
    return 'Chat';
  };

  const getRecipientPhoto = () => {
    if (activeGroup) return activeGroup.logoUrl;
    if (activeRecipient) return resolveUserAvatarUrl(activeRecipient.id, activeRecipient.photoURL);
    return undefined;
  };

  // Group messages by date
  const groupedMessages: { dateLabel: string; messages: (ChannelMessage & { hasFailed?: boolean })[] }[] = [];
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

        {/* Conversations List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
          {conversations.length === 0 ? (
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
            conversations.map((convo) => {
              const isSelected = convo.id === activeChannel;
              const title = convo.name || 'Chat';
              const photo = convo.photoURL;
              const lastMsg = convo.lastMessageText || 'Started conversation';
              const timeStr = formatConvoTime(convo.lastMessageAt || convo.updatedAt);
              const unread = convo.unreadCount || 0;

              return (
                <div
                  key={convo.id}
                  onClick={() => onSelectConversation(convo.id)}
                  className={`px-4 py-3 flex items-center gap-3.5 cursor-pointer transition ${
                    isSelected ? 'bg-[var(--bg-subtle)]' : 'hover:bg-[var(--bg-subtle)]/50'
                  }`}
                >
                  <Avatar
                    uid={convo.id}
                    src={photo}
                    alt={title}
                    fallbackName={title}
                    size={48}
                    className="shrink-0 rounded-full"
                  />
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
                <Avatar
                  uid={activeChannel}
                  src={getRecipientPhoto()}
                  alt={getRecipientName()}
                  fallbackName={getRecipientName()}
                  size={38}
                  className="shrink-0 rounded-full"
                />
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[var(--text-primary)] truncate">{getRecipientName()}</h3>
                  <p className="text-[11px] text-[var(--text-secondary)] truncate">
                    {activeRecipient ? formatPresenceSubtitle({ isOnline: Boolean(activeRecipient.isOnline), lastSeenIso: activeRecipient.lastSeen, language }) : 'Online'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenCall('voice', activeRecipient ? { id: activeRecipient.id, name: getRecipientName(), photoURL: getRecipientPhoto() } : undefined)}
                  aria-label="Voice call"
                  className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <PhoneCall size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenCall('video', activeRecipient ? { id: activeRecipient.id, name: getRecipientName(), photoURL: getRecipientPhoto() } : undefined)}
                  aria-label="Video call"
                  className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <Video size={18} />
                </button>
              </div>
            </div>

            {/* (b) MESSAGES AREA: flex 1, scrolls, newest message at the bottom */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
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

                    return (
                      <div key={msg.id} className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}>
                        <div
                          style={
                            isOwn
                              ? { backgroundColor: 'var(--accent-primary)', color: '#FFFFFF' }
                              : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }
                          }
                          className={`max-w-[75%] px-4 py-2.5 rounded-2xl shadow-xs text-sm break-words relative ${
                            isOwn ? 'rounded-br-sm' : 'rounded-bl-sm border border-[var(--border-hairline)]'
                          }`}
                        >
                          {msg.mediaUrl ? (
                            msg.mediaType === 'video' ? (
                              <div
                                onClick={() => setFullscreenMedia({ type: 'video', url: msg.mediaUrl! })}
                                className="rounded-xl overflow-hidden cursor-pointer max-w-xs relative bg-black"
                              >
                                <video src={msg.mediaUrl} className="w-full max-h-64 object-cover" controls playsInline />
                              </div>
                            ) : msg.mediaType === 'audio' ? (
                              <div className="py-1">
                                <span className="text-xs font-bold block mb-1">🎤 Voice note</span>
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

                        {/* Time & ticks */}
                        <div className="flex items-center gap-1.5 mt-1 px-1">
                          <span className="text-[10px] font-mono text-[var(--text-secondary)]">{timeStr}</span>
                          {isOwn && (
                            <span className="text-[var(--accent-primary)]">
                              {msg.hasFailed ? (
                                <button
                                  type="button"
                                  onClick={() => handleRetryFailed(msg)}
                                  className="text-[10px] font-bold text-rose-600 flex items-center gap-1 hover:underline cursor-pointer"
                                >
                                  <AlertTriangle size={12} />
                                  <span>Not sent, tap to retry</span>
                                </button>
                              ) : (
                                <CheckCheck size={13} />
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
              <div ref={messagesEndRef} />
            </div>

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
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    // Enter on phone keyboard makes new line
                  }
                }}
                placeholder="Type a message..."
                rows={1}
                className="flex-1 py-2.5 px-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)] resize-none max-h-32 focus:outline-hidden"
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
                  placeholder="Search by name or @username..."
                  className="w-full py-2.5 pl-10 pr-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-hidden"
                  autoFocus
                />
              </div>
            </div>

            {/* Users List */}
            <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)] p-2">
              {isSearchingUsers ? (
                <div className="py-12 text-center text-xs text-[var(--text-secondary)]">Loading users...</div>
              ) : searchedUsers.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-secondary)]">No users found</div>
              ) : (
                searchedUsers.map((user) => {
                  const displayName = getSafeUserDisplayName(user);
                  const handle = user.username ? `@${user.username.replace(/^@/, '')}` : '';

                  return (
                    <div
                      key={user.id}
                      onClick={() => handleSelectUser(user)}
                      className="px-3 py-3 flex items-center gap-3 rounded-2xl hover:bg-[var(--bg-subtle)] cursor-pointer transition"
                    >
                      <Avatar
                        uid={user.id}
                        src={user.photoURL}
                        alt={displayName}
                        fallbackName={displayName}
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
    </div>
  );
};
