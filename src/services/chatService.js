import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  writeBatch,
  query,
  orderBy,
  limit,
  limitToLast,
  where,
  onSnapshot,
  serverTimestamp,
  increment,
  arrayUnion,
  arrayRemove
} from 'firebase/firestore';
import { db, cleanFirestoreData, normalizeFirestoreTimestamp } from '../firebase';

/**
 * Extracts the canonical sorted pair of UIDs from either two UIDs or an existing
 * conversation ID (`<uidA>_<uidB>` or `dm_<uidA>_<uidB>`).
 */
export function isGroupChatId(chatId) {
  return String(chatId || '').trim().startsWith('group_');
}

export function resolveOtherParticipantId(chatOrId, myUid) {
  const cleanMyUid = String(myUid || '').trim();
  if (!cleanMyUid) return '';

  if (chatOrId && typeof chatOrId === 'object') {
    if (
      chatOrId.isGroup === true ||
      chatOrId.type === 'group' ||
      isGroupChatId(chatOrId.id)
    ) {
      return '';
    }
    const list = Array.isArray(chatOrId.members)
      ? chatOrId.members
      : Array.isArray(chatOrId.participants)
        ? chatOrId.participants
        : [];
    const found = list.find(
      (id) => typeof id === 'string' && id.trim() && id.trim() !== cleanMyUid
    );
    if (found) return found.trim();
    if (typeof chatOrId.id === 'string' && chatOrId.id.trim()) {
      return resolveOtherParticipantId(chatOrId.id, cleanMyUid);
    }
    return '';
  }

  const raw = String(chatOrId || '').trim();
  if (!raw || isGroupChatId(raw)) return '';

  const body = raw.startsWith('dm_') ? raw.slice(3) : raw;
  if (body === cleanMyUid) return '';

  if (body.startsWith(`${cleanMyUid}_`)) {
    const other = body.slice(cleanMyUid.length + 1).trim();
    return other && other !== cleanMyUid ? other : '';
  }
  if (body.endsWith(`_${cleanMyUid}`)) {
    const other = body.slice(0, body.length - (cleanMyUid.length + 1)).trim();
    return other && other !== cleanMyUid ? other : '';
  }

  // Not a compound ID containing myUid — assume caller already passed the other UID
  return body;
}

/**
 * Generates a deterministic chat ID for DMs by sorting the two user UIDs alphabetically
 * and joining them with "_". Returns group IDs (`group_*`) unchanged.
 * @param {string} a
 * @param {string} b
 * @returns {string}
 */
export function getChatId(a, b) {
  const uidA = String(a || '').trim();
  const rawB = String(b || '').trim();
  if (isGroupChatId(rawB)) return rawB;
  if (isGroupChatId(uidA)) return uidA;
  if (!uidA || !rawB) return '';
  const uidB = resolveOtherParticipantId(rawB, uidA);
  if (!uidB) return '';
  return [uidA, uidB].sort().join('_');
}

/**
 * Maps media types to clean plain-text previews for the inbox.
 * @param {string} text
 * @param {Record<string, any>} [extraFields]
 * @returns {string}
 */
export function getMessagePreviewText(text, extraFields = {}) {
  const trimmedText = typeof text === 'string' ? text.trim() : '';
  if (trimmedText) return trimmedText;
  if (extraFields?.lastMessagePreview) return String(extraFields.lastMessagePreview).trim();
  const mediaType = String(extraFields?.mediaType || extraFields?.type || '').toLowerCase();
  if (mediaType === 'sticker' || extraFields?.stickerId || extraFields?.stickerUrl) return 'Sticker';
  if (mediaType === 'audio' || extraFields?.audioUrl) return 'Voice note';
  if (mediaType === 'video') return 'Video';
  if (mediaType === 'image' || (Array.isArray(extraFields?.mediaUrls) && extraFields.mediaUrls.length > 0)) return 'Photo';
  if (mediaType === 'gif' || extraFields?.gifUrl) return 'GIF';
  if (mediaType === 'file') return 'Attachment';
  return '';
}

/**
 * Sends a direct message using Firestore in a single atomic batch:
 * 1. Trims the text and ignores empty messages (unless media is attached).
 * 2. Upserts `chats/{chatId}` with participants/members, lastMessage, lastMessageAt, updatedAt, lastSenderId, and incremented unread counts for recipient.
 * 3. Writes the message to `chats/{chatId}/messages/{msgId}` (matching the exact path `listenMessages` reads).
 *
 * @param {string} fromUid
 * @param {string} toUidOrChatId
 * @param {string} text
 * @param {Record<string, any>} [extraFields]
 */
export async function sendMessage(fromUid, toUidOrChatId, text, extraFields = {}) {
  const cleanFrom = String(fromUid || '').trim();
  const cleanTo = resolveOtherParticipantId(toUidOrChatId, cleanFrom);
  const trimmedText = typeof text === 'string' ? text.trim() : '';

  const hasMediaAttachment = Boolean(
    extraFields &&
      (extraFields.mediaUrl ||
        extraFields.audioUrl ||
        extraFields.gifUrl ||
        extraFields.type === 'sticker' ||
        extraFields.stickerId ||
        extraFields.stickerUrl ||
        (Array.isArray(extraFields.mediaUrls) && extraFields.mediaUrls.length > 0))
  );

  if (!cleanFrom || !cleanTo) {
    throw new Error('Missing sender or recipient ID for this chat.');
  }

  if (!trimmedText && !hasMediaAttachment) {
    return null;
  }

  const chatId = [cleanFrom, cleanTo].sort().join('_');
  const members = [cleanFrom, cleanTo].sort();
  const previewText = getMessagePreviewText(trimmedText, extraFields);

  const chatRef = doc(db, 'chats', chatId);
  const {
    chatMetaExtra,
    lastMessagePreview,
    id: preferredMsgIdRaw,
    ...messageExtra
  } = extraFields || {};

  const expiresAtMs =
    typeof messageExtra?.expiresAtMs === 'number' && Number.isFinite(messageExtra.expiresAtMs)
      ? messageExtra.expiresAtMs
      : null;

  const chatDocData = cleanFirestoreData({
    id: chatId,
    members,
    participants: members,
    lastMessage: previewText,
    lastMessageText: previewText,
    lastMessageExpiresAtMs: expiresAtMs,
    lastMessageAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    lastSenderId: cleanFrom,
    unreadCounts: {
      [cleanTo]: increment(1)
    },
    unread: {
      [cleanTo]: increment(1)
    },
    ...(chatMetaExtra && typeof chatMetaExtra === 'object' ? chatMetaExtra : {})
  });

  const messagesColRef = collection(db, 'chats', chatId, 'messages');
  const preferredMsgId =
    typeof preferredMsgIdRaw === 'string' && preferredMsgIdRaw.trim()
      ? preferredMsgIdRaw.trim()
      : '';
  const msgDocRef = preferredMsgId
    ? doc(messagesColRef, preferredMsgId)
    : doc(messagesColRef);

  const messagePayload = cleanFirestoreData({
    ...messageExtra,
    id: msgDocRef.id,
    chatId,
    from: cleanFrom,
    to: cleanTo,
    text: trimmedText,
    senderId: cleanFrom,
    receiverId: cleanTo,
    members,
    participants: members,
    createdAt: serverTimestamp(),
    timestamp: serverTimestamp()
  });

  const batch = writeBatch(db);
  batch.set(chatRef, chatDocData, { merge: true });
  batch.set(msgDocRef, messagePayload);
  await batch.commit();

  return msgDocRef;
}

/**
 * Resets the current user's unread count for a conversation to 0 using merge.
 * Throws on failure so the UI can display a short error.
 * @param {string} myUid
 * @param {string} otherUidOrChatId
 */
export async function markChatRead(myUid, otherUidOrChatId) {
  const cleanMyUid = String(myUid || '').trim();
  const chatId = getChatId(cleanMyUid, otherUidOrChatId);
  if (!cleanMyUid || !chatId) return;
  await setDoc(
    doc(db, 'chats', chatId),
    {
      unreadCounts: { [cleanMyUid]: 0 },
      unread: { [cleanMyUid]: 0 }
    },
    { merge: true }
  );
}

/**
 * Sets `deliveredAt` in one merge batch for any incoming messages that don't have it yet.
 * Never overwrites message text or other fields.
 * @param {string} myUid
 * @param {string} otherUidOrChatId
 * @param {Array<Record<string, any>>} messages
 * @returns {Promise<number>} Number of messages marked delivered
 */
export async function markMessagesDelivered(myUid, otherUidOrChatId, messages) {
  const cleanMyUid = String(myUid || '').trim();
  const chatId = getChatId(cleanMyUid, otherUidOrChatId);
  if (!cleanMyUid || !chatId || !Array.isArray(messages) || messages.length === 0) return 0;

  const toUpdate = messages.filter((m) => {
    if (!m || !m.id) return false;
    const sender = m.senderId || m.from || '';
    return sender && sender !== cleanMyUid && !m.deliveredAt;
  });
  if (toUpdate.length === 0) return 0;

  const batch = writeBatch(db);
  const slice = toUpdate.slice(-200);
  slice.forEach((m) => {
    const ref = doc(db, 'chats', chatId, 'messages', m.id);
    batch.set(ref, { deliveredAt: serverTimestamp() }, { merge: true });
  });
  await batch.commit();
  return slice.length;
}

/**
 * Fetches recent incoming messages in a chat and marks any missing `deliveredAt`
 * in one batch (used when the recipient's app loads or receives a message in inbox).
 * @param {string} myUid
 * @param {string} chatId
 * @returns {Promise<number>}
 */
export async function markIncomingChatDelivered(myUid, chatId) {
  const cleanMyUid = String(myUid || '').trim();
  const cleanChatId = String(chatId || '').trim();
  if (!cleanMyUid || !cleanChatId) return 0;
  const messagesRef = collection(db, 'chats', cleanChatId, 'messages');
  const snap = await getDocs(query(messagesRef, orderBy('createdAt', 'desc'), limit(20)));
  if (snap.empty) return 0;
  const incoming = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  return markMessagesDelivered(cleanMyUid, cleanChatId, incoming);
}

/**
 * Sets `readAt` (and `deliveredAt` if missing) in one merge batch for unread incoming messages.
 * Never overwrites message text or other fields.
 * @param {string} myUid
 * @param {string} otherUidOrChatId
 * @param {Array<Record<string, any>>} messages
 * @returns {Promise<number>} Number of messages marked read
 */
export async function markMessagesRead(myUid, otherUidOrChatId, messages) {
  const cleanMyUid = String(myUid || '').trim();
  const chatId = getChatId(cleanMyUid, otherUidOrChatId);
  if (!cleanMyUid || !chatId || !Array.isArray(messages) || messages.length === 0) return 0;

  const toUpdate = messages.filter((m) => {
    if (!m || !m.id) return false;
    const sender = m.senderId || m.from || '';
    return sender && sender !== cleanMyUid && !m.readAt;
  });
  if (toUpdate.length === 0) return 0;

  const batch = writeBatch(db);
  const slice = toUpdate.slice(-200);
  slice.forEach((m) => {
    const ref = doc(db, 'chats', chatId, 'messages', m.id);
    const patch = m.deliveredAt
      ? { readAt: serverTimestamp() }
      : { readAt: serverTimestamp(), deliveredAt: serverTimestamp() };
    batch.set(ref, patch, { merge: true });
  });
  await batch.commit();
  return slice.length;
}

/**
 * Quietly repairs an existing conversation doc if it has no lastMessage by reading
 * its newest message. Never deletes conversations or messages.
 * @param {string} chatId
 */
export async function repairChatLastMessage(chatId) {
  const cleanChatId = String(chatId || '').trim();
  if (!cleanChatId) return null;
  try {
    const messagesRef = collection(db, 'chats', cleanChatId, 'messages');
    let snap = await getDocs(query(messagesRef, orderBy('createdAt', 'desc'), limit(1)));
    if (snap.empty) {
      snap = await getDocs(query(messagesRef, orderBy('timestamp', 'desc'), limit(1)));
    }
    if (snap.empty) return null;
    const msgData = snap.docs[0].data() || {};
    const preview = getMessagePreviewText(msgData.text || '', msgData);
    if (!preview) return null;
    const ts = msgData.createdAt || msgData.timestamp || null;
    const patch = cleanFirestoreData({
      lastMessage: preview,
      lastMessageText: preview,
      ...(ts ? { lastMessageAt: ts, updatedAt: ts } : {}),
      ...(msgData.senderId || msgData.from ? { lastSenderId: msgData.senderId || msgData.from } : {})
    });
    await setDoc(doc(db, 'chats', cleanChatId), patch, { merge: true });
    return {
      lastMessage: preview,
      lastMessageText: preview,
      lastMessageAt: ts ? normalizeFirestoreTimestamp(ts) : undefined
    };
  } catch {
    return null;
  }
}

/**
 * Listens in real time to `chats/{chatId}/messages` ordered by `createdAt` asc, loading the latest N messages.
 * Returns the Firestore unsubscribe function.
 *
 * @param {string} uidA
 * @param {string} uidBOrChatId
 * @param {(messages: Array<Record<string, any>>, snapshot: any) => void} callback
 * @param {(error: any) => void} [onError]
 * @param {number} [maxMessages]
 * @returns {() => void}
 */
export function listenMessages(uidA, uidBOrChatId, callback, onError, maxMessages = 50) {
  const chatId = getChatId(uidA, uidBOrChatId);
  if (!chatId || !uidA || !uidBOrChatId) {
    if (typeof callback === 'function') {
      callback([], null);
    }
    return () => {};
  }

  const safeLimit = Math.max(30, Number(maxMessages) || 50);
  const messagesRef = collection(db, 'chats', chatId, 'messages');
  const q = query(messagesRef, orderBy('createdAt', 'asc'), limitToLast(safeLimit));

  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const items = snapshot.docs.map((docSnap) => {
        const data = docSnap.data({ serverTimestamps: 'estimate' }) || {};
        const from = data.from || data.senderId || '';
        const to = data.to || data.receiverId || '';
        const rawTime = data.createdAt || data.timestamp || data.clientCreatedAt || null;
        const isoTime = rawTime ? normalizeFirestoreTimestamp(rawTime) : new Date().toISOString();
        const deliveredIso = data.deliveredAt ? normalizeFirestoreTimestamp(data.deliveredAt) : undefined;
        const readIso = data.readAt ? normalizeFirestoreTimestamp(data.readAt) : undefined;
        return {
          ...data,
          id: docSnap.id,
          from,
          to,
          senderId: data.senderId || from,
          receiverId: data.receiverId || to,
          text: typeof data.text === 'string' ? data.text : '',
          createdAt: isoTime,
          timestamp: isoTime,
          ...(deliveredIso ? { deliveredAt: deliveredIso } : {}),
          ...(readIso ? { readAt: readIso } : {}),
          _hasPendingWrites: docSnap.metadata.hasPendingWrites,
          _fromCache: docSnap.metadata.fromCache
        };
      });
      if (typeof callback === 'function') {
        callback(items, snapshot);
      }
    },
    (error) => {
      if (typeof onError === 'function') {
        onError(error);
      } else {
        console.error('[chatService] listenMessages error:', error);
      }
    }
  );
}

/**
 * Listens in real time to all `chats/{chatId}` documents where `members` contains `uid`.
 *
 * @param {string} uid
 * @param {(chats: Array<Record<string, any>>, snapshot: any) => void} callback
 * @param {(error: any) => void} [onError]
 * @returns {() => void}
 */
export function listenUserChats(uid, callback, onError) {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid) {
    return () => {};
  }
  const q = query(
    collection(db, 'chats'),
    where('members', 'array-contains', cleanUid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const chats = snapshot.docs.map((docSnap) => {
        const data = docSnap.data({ serverTimestamps: 'estimate' }) || {};
        const rawTime = data.lastMessageAt || data.updatedAt || data.createdAt || null;
        const normalizedTime = rawTime ? normalizeFirestoreTimestamp(rawTime) : '';
        return {
          ...data,
          id: docSnap.id,
          lastMessageAt: normalizedTime || undefined,
          updatedAt: data.updatedAt ? normalizeFirestoreTimestamp(data.updatedAt) : normalizedTime || undefined
        };
      });
      if (typeof callback === 'function') {
        callback(chats, snapshot);
      }
    },
    (error) => {
      if (typeof onError === 'function') {
        onError(error);
      }
    }
  );
}

/**
 * Hides a message only for the current user by adding their UID to `deletedFor`.
 * Uses setDoc(..., { merge: true }) so no other message fields are overwritten.
 * @param {string} myUid
 * @param {string} otherUidOrChatId
 * @param {string} messageId
 */
export async function deleteMessageForMe(myUid, otherUidOrChatId, messageId) {
  const cleanMyUid = String(myUid || '').trim();
  const cleanMsgId = String(messageId || '').trim();
  const chatId = getChatId(cleanMyUid, otherUidOrChatId);
  if (!cleanMyUid || !cleanMsgId || !chatId) {
    throw new Error('Missing message details');
  }
  await setDoc(
    doc(db, 'chats', chatId, 'messages', cleanMsgId),
    {
      deletedFor: arrayUnion(cleanMyUid)
    },
    { merge: true }
  );
}

/**
 * Marks a message as deleted for everyone, clears text and media URL/type,
 * and updates the chat inbox preview if it was the latest message.
 * @param {string} myUid
 * @param {string} otherUidOrChatId
 * @param {string} messageId
 * @param {boolean} isLastMessage
 */
export async function deleteMessageForEveryone(
  myUid,
  otherUidOrChatId,
  messageId,
  isLastMessage = false
) {
  const cleanMyUid = String(myUid || '').trim();
  const cleanMsgId = String(messageId || '').trim();
  const chatId = getChatId(cleanMyUid, otherUidOrChatId);
  if (!cleanMyUid || !cleanMsgId || !chatId) {
    throw new Error('Missing message details');
  }

  const batch = writeBatch(db);
  batch.set(
    doc(db, 'chats', chatId, 'messages', cleanMsgId),
    {
      text: '',
      mediaUrl: '',
      mediaType: 'none',
      deletedForEveryone: true,
      isDeleted: true,
      deletedAt: serverTimestamp()
    },
    { merge: true }
  );

  if (isLastMessage) {
    batch.set(
      doc(db, 'chats', chatId),
      {
        lastMessage: 'This message was deleted',
        lastMessageText: 'This message was deleted'
      },
      { merge: true }
    );
  }

  await batch.commit();
}

/**
 * Writes a system event message into a group chat and updates its inbox preview.
 */
async function appendGroupSystemMessage(batch, groupId, actorUid, text, extraMeta = {}) {
  const msgRef = doc(collection(db, 'chats', groupId, 'messages'));
  batch.set(
    msgRef,
    cleanFirestoreData({
      id: msgRef.id,
      chatId: groupId,
      senderId: actorUid,
      senderName: 'System',
      text,
      isSystem: true,
      createdAt: serverTimestamp(),
      timestamp: serverTimestamp(),
      ...extraMeta
    })
  );
  batch.set(
    doc(db, 'chats', groupId),
    cleanFirestoreData({
      lastMessage: text,
      lastMessageText: text,
      lastSenderId: actorUid,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }),
    { merge: true }
  );
}

/**
 * Creates a new group chat in `chats/{groupId}` with an initial creation system message.
 */
export async function createGroupChat({
  creatorUid,
  creatorName,
  groupName,
  memberUids = [],
  photoURL = ''
}) {
  const cleanCreator = String(creatorUid || '').trim();
  const cleanName = String(groupName || '').trim().slice(0, 80);
  const safeCreatorName = String(creatorName || 'Someone').trim() || 'Someone';

  if (!cleanCreator) throw new Error('You must be signed in to create a group.');
  if (!cleanName) throw new Error('Please enter a group name.');

  const uniqueMembers = Array.from(
    new Set([
      cleanCreator,
      ...(Array.isArray(memberUids) ? memberUids.map((u) => String(u || '').trim()).filter(Boolean) : [])
    ])
  );
  if (uniqueMembers.length < 2) {
    throw new Error('Please pick at least one other member.');
  }

  const groupId = `group_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const nowMs = Date.now();
  const joinedAt = {};
  const unread = {};
  uniqueMembers.forEach((uid, idx) => {
    joinedAt[uid] = nowMs + idx;
    unread[uid] = uid === cleanCreator ? 0 : 1;
  });

  const creationText = `${safeCreatorName} created this group`;
  const batch = writeBatch(db);
  batch.set(
    doc(db, 'chats', groupId),
    cleanFirestoreData({
      id: groupId,
      type: 'group',
      isGroup: true,
      name: cleanName,
      photoURL: String(photoURL || '').trim(),
      members: uniqueMembers,
      participants: uniqueMembers,
      admins: [cleanCreator],
      createdBy: cleanCreator,
      joinedAt,
      settings: {
        onlyAdminsCanAdd: true,
        onlyAdminsCanLeave: false
      },
      unread,
      unreadCounts: unread,
      lastMessageAction: 'created',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      lastMessageAt: serverTimestamp(),
      lastMessage: creationText,
      lastMessageText: creationText,
      lastSenderId: cleanCreator
    })
  );

  appendGroupSystemMessage(batch, groupId, cleanCreator, creationText, {
    systemAction: 'created'
  });

  await batch.commit();
  return groupId;
}

/**
 * Sends a message to a group chat (members only, checked in app code).
 * Returns recipients list (other members only) for push delivery via /api/notify.
 */
export async function sendGroupMessage({
  groupId,
  senderUid,
  senderName,
  senderEmail = '',
  text = '',
  extraFields = {}
}) {
  const cleanGroupId = String(groupId || '').trim();
  const cleanSender = String(senderUid || '').trim();
  const trimmedText = typeof text === 'string' ? text.trim() : '';

  const hasMediaAttachment = Boolean(
    extraFields &&
      (extraFields.mediaUrl ||
        extraFields.audioUrl ||
        extraFields.gifUrl ||
        extraFields.type === 'sticker' ||
        extraFields.stickerId ||
        extraFields.stickerUrl ||
        (Array.isArray(extraFields.mediaUrls) && extraFields.mediaUrls.length > 0))
  );

  if (!isGroupChatId(cleanGroupId) || !cleanSender) {
    throw new Error('Missing group or sender details.');
  }
  if (!trimmedText && !hasMediaAttachment) {
    return null;
  }

  const groupRef = doc(db, 'chats', cleanGroupId);
  const groupSnap = await getDoc(groupRef);
  if (!groupSnap.exists()) {
    throw new Error('This group no longer exists.');
  }
  const groupData = groupSnap.data() || {};
  const members = Array.isArray(groupData.members) ? groupData.members : [];
  if (!members.includes(cleanSender)) {
    throw new Error('Only group members can send messages here.');
  }

  const recipients = members.filter((uid) => uid && uid !== cleanSender);
  const previewText = getMessagePreviewText(trimmedText, extraFields);
  const {
    id: preferredMsgIdRaw,
    lastMessagePreview,
    chatMetaExtra,
    ...messageExtra
  } = extraFields || {};

  const expiresAtMs =
    typeof messageExtra?.expiresAtMs === 'number' && Number.isFinite(messageExtra.expiresAtMs)
      ? messageExtra.expiresAtMs
      : null;

  const unreadPatch = {};
  recipients.forEach((uid) => {
    unreadPatch[uid] = increment(1);
  });

  const messagesColRef = collection(db, 'chats', cleanGroupId, 'messages');
  const preferredMsgId =
    typeof preferredMsgIdRaw === 'string' && preferredMsgIdRaw.trim()
      ? preferredMsgIdRaw.trim()
      : '';
  const msgDocRef = preferredMsgId ? doc(messagesColRef, preferredMsgId) : doc(messagesColRef);

  const batch = writeBatch(db);
  batch.set(
    groupRef,
    cleanFirestoreData({
      lastMessage: previewText,
      lastMessageText: previewText,
      lastMessageExpiresAtMs: expiresAtMs,
      lastMessageAction: 'message',
      lastSenderId: cleanSender,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      ...(recipients.length > 0
        ? {
            unread: unreadPatch,
            unreadCounts: unreadPatch
          }
        : {}),
      ...(chatMetaExtra && typeof chatMetaExtra === 'object' ? chatMetaExtra : {})
    }),
    { merge: true }
  );

  batch.set(
    msgDocRef,
    cleanFirestoreData({
      ...messageExtra,
      id: msgDocRef.id,
      chatId: cleanGroupId,
      from: cleanSender,
      senderId: cleanSender,
      senderName: String(senderName || 'Member').trim() || 'Member',
      senderEmail: String(senderEmail || '').trim(),
      text: trimmedText,
      members,
      participants: members,
      createdAt: serverTimestamp(),
      timestamp: serverTimestamp()
    })
  );

  await batch.commit();
  return { msgDocRef, groupData, recipients };
}

/**
 * Adds one or more users to a group (enforces `onlyAdminsCanAdd` in app code).
 */
export async function addGroupMembers({
  groupId,
  actorUid,
  actorName,
  usersToAdd = []
}) {
  const cleanGroupId = String(groupId || '').trim();
  const groupRef = doc(db, 'chats', cleanGroupId);
  const snap = await getDoc(groupRef);
  if (!snap.exists()) throw new Error('Group not found.');

  const group = snap.data() || {};
  const members = Array.isArray(group.members) ? group.members : [];
  const admins = Array.isArray(group.admins) ? group.admins : [];
  const onlyAdminsCanAdd = group.settings?.onlyAdminsCanAdd !== false;

  if (!members.includes(actorUid)) {
    throw new Error('Only group members can add people.');
  }
  if (onlyAdminsCanAdd && !admins.includes(actorUid)) {
    throw new Error('Only admins can add people to this group.');
  }

  const freshUsers = usersToAdd.filter((u) => u && u.id && !members.includes(u.id));
  if (freshUsers.length === 0) return;

  const nowMs = Date.now();
  const joinedPatch = {};
  const newUids = [];
  freshUsers.forEach((u, i) => {
    newUids.push(u.id);
    joinedPatch[u.id] = nowMs + i;
  });

  const namesList = freshUsers.map((u) => u.name || 'someone').join(', ');
  const batch = writeBatch(db);
  batch.set(
    groupRef,
    {
      members: arrayUnion(...newUids),
      participants: arrayUnion(...newUids),
      joinedAt: joinedPatch,
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );
  appendGroupSystemMessage(batch, cleanGroupId, actorUid, `${actorName || 'Someone'} added ${namesList}`, {
    systemAction: 'member_added'
  });
  await batch.commit();
}

/**
 * Removes a member from a group (admin only; creator cannot be removed).
 */
export async function removeGroupMember({
  groupId,
  actorUid,
  actorName,
  targetUid,
  targetName
}) {
  const cleanGroupId = String(groupId || '').trim();
  const groupRef = doc(db, 'chats', cleanGroupId);
  const snap = await getDoc(groupRef);
  if (!snap.exists()) throw new Error('Group not found.');

  const group = snap.data() || {};
  const admins = Array.isArray(group.admins) ? group.admins : [];
  if (!admins.includes(actorUid)) {
    throw new Error('Only admins can remove members.');
  }
  if (targetUid === group.createdBy) {
    throw new Error('The group creator cannot be removed.');
  }

  const batch = writeBatch(db);
  batch.set(
    groupRef,
    {
      members: arrayRemove(targetUid),
      participants: arrayRemove(targetUid),
      admins: arrayRemove(targetUid),
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );
  appendGroupSystemMessage(
    batch,
    cleanGroupId,
    actorUid,
    `${actorName || 'Admin'} removed ${targetName || 'a member'}`,
    { systemAction: 'member_removed' }
  );
  await batch.commit();
}

/**
 * Grants or revokes admin status for another group member (admin only).
 */
export async function toggleGroupAdmin({
  groupId,
  actorUid,
  actorName,
  targetUid,
  targetName,
  makeAdmin
}) {
  const cleanGroupId = String(groupId || '').trim();
  const groupRef = doc(db, 'chats', cleanGroupId);
  const snap = await getDoc(groupRef);
  if (!snap.exists()) throw new Error('Group not found.');

  const group = snap.data() || {};
  const members = Array.isArray(group.members) ? group.members : [];
  const admins = Array.isArray(group.admins) ? group.admins : [];

  if (!admins.includes(actorUid)) {
    throw new Error('Only admins can change admin permissions.');
  }
  if (!members.includes(targetUid)) {
    throw new Error('That user is not in this group.');
  }
  if (!makeAdmin && targetUid === group.createdBy) {
    throw new Error('The group creator must stay an admin.');
  }

  const text = makeAdmin
    ? `${actorName || 'Admin'} made ${targetName || 'a member'} an admin`
    : `${actorName || 'Admin'} removed ${targetName || 'a member'} as admin`;

  const batch = writeBatch(db);
  batch.set(
    groupRef,
    {
      admins: makeAdmin ? arrayUnion(targetUid) : arrayRemove(targetUid),
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );
  appendGroupSystemMessage(batch, cleanGroupId, actorUid, text, {
    systemAction: makeAdmin ? 'admin_added' : 'admin_removed'
  });
  await batch.commit();
}

/**
 * Lets a user leave a group (enforces `onlyAdminsCanLeave` in app code).
 * If the last admin leaves, promotes the oldest remaining member to admin.
 */
export async function leaveGroup({
  groupId,
  userUid,
  userName,
  resolveName
}) {
  const cleanGroupId = String(groupId || '').trim();
  const groupRef = doc(db, 'chats', cleanGroupId);
  const snap = await getDoc(groupRef);
  if (!snap.exists()) throw new Error('Group not found.');

  const group = snap.data() || {};
  const members = Array.isArray(group.members) ? group.members : [];
  const admins = Array.isArray(group.admins) ? group.admins : [];
  const joinedAt = group.joinedAt && typeof group.joinedAt === 'object' ? group.joinedAt : {};
  const onlyAdminsCanLeave = Boolean(group.settings?.onlyAdminsCanLeave);

  if (!members.includes(userUid)) {
    throw new Error('You are not a member of this group.');
  }
  if (onlyAdminsCanLeave && !admins.includes(userUid)) {
    throw new Error('Only admins can leave this group.');
  }

  const remainingMembers = members.filter((uid) => uid !== userUid);
  const remainingAdmins = admins.filter((uid) => uid !== userUid);

  let promotedUid = '';
  if (remainingMembers.length > 0 && remainingAdmins.length === 0) {
    const sorted = [...remainingMembers].sort((a, b) => {
      const ta = Number(joinedAt[a] ?? Number.MAX_SAFE_INTEGER);
      const tb = Number(joinedAt[b] ?? Number.MAX_SAFE_INTEGER);
      return ta - tb;
    });
    promotedUid = sorted[0];
  }

  const batch = writeBatch(db);
  batch.set(
    groupRef,
    {
      members: remainingMembers,
      participants: remainingMembers,
      admins: promotedUid ? [promotedUid] : remainingAdmins,
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );

  appendGroupSystemMessage(batch, cleanGroupId, userUid, `${userName || 'Someone'} left`, {
    systemAction: 'member_left'
  });

  if (promotedUid) {
    const promotedName = typeof resolveName === 'function' ? resolveName(promotedUid) : 'A member';
    appendGroupSystemMessage(
      batch,
      cleanGroupId,
      userUid,
      `${promotedName || 'A member'} is now an admin`,
      { systemAction: 'admin_auto_promoted' }
    );
  }

  await batch.commit();
  return { promotedUid };
}

/**
 * Updates group admin settings (admin only in app code).
 */
export async function updateGroupSettings({
  groupId,
  actorUid,
  settingsPatch = {}
}) {
  const cleanGroupId = String(groupId || '').trim();
  const groupRef = doc(db, 'chats', cleanGroupId);
  const snap = await getDoc(groupRef);
  if (!snap.exists()) throw new Error('Group not found.');

  const group = snap.data() || {};
  const admins = Array.isArray(group.admins) ? group.admins : [];
  if (!admins.includes(actorUid)) {
    throw new Error('Only admins can change group settings.');
  }

  const nextSettings = {
    onlyAdminsCanAdd: group.settings?.onlyAdminsCanAdd !== false,
    onlyAdminsCanLeave: Boolean(group.settings?.onlyAdminsCanLeave),
    ...settingsPatch
  };

  await setDoc(
    groupRef,
    {
      settings: nextSettings,
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );
  return nextSettings;
}

export const DISAPPEARING_OPTIONS = [
  { seconds: 0, label: 'Off' },
  { seconds: 86400, label: '24 hours' },
  { seconds: 432000, label: '5 days' },
  { seconds: 604800, label: '1 week' },
  { seconds: 2592000, label: '30 days' }
];

export function getDisappearingLabel(seconds) {
  const n = Number(seconds || 0);
  const match = DISAPPEARING_OPTIONS.find((opt) => opt.seconds === n);
  return match ? match.label : 'Off';
}

/**
 * Sets disappearing messages duration for a DM or group chat and logs a centered system line.
 */
export async function setDisappearingMessages({
  chatId,
  durationSec,
  actorUid,
  actorName
}) {
  const cleanChatId = String(chatId || '').trim();
  const cleanActor = String(actorUid || '').trim();
  if (!cleanChatId || !cleanActor) {
    throw new Error('Missing chat or user details.');
  }
  const safeDuration = DISAPPEARING_OPTIONS.some((o) => o.seconds === Number(durationSec))
    ? Number(durationSec)
    : 0;
  const label = getDisappearingLabel(safeDuration);
  const who = String(actorName || 'Someone').trim() || 'Someone';
  const systemText =
    safeDuration > 0
      ? `${who} turned on disappearing messages (${label})`
      : `${who} turned off disappearing messages`;

  const chatRef = doc(db, 'chats', cleanChatId);
  const batch = writeBatch(db);
  batch.set(
    chatRef,
    {
      disappearingDurationSec: safeDuration,
      disappearingUpdatedBy: cleanActor,
      disappearingUpdatedAt: new Date().toISOString(),
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );

  appendGroupSystemMessage(batch, cleanChatId, cleanActor, systemText, {
    systemAction: 'disappearing_changed'
  });

  await batch.commit();
  return safeDuration;
}

/**
 * Deletes expired messages (expiresAtMs <= now) from a chat in a bounded batch.
 * Safe to call when opening a chat or inbox.
 */
export async function purgeExpiredMessages(chatId) {
  const cleanChatId = String(chatId || '').trim();
  if (!cleanChatId) return 0;

  const nowMs = Date.now();
  const messagesCol = collection(db, 'chats', cleanChatId, 'messages');
  let expiredDocs = [];

  try {
    const q = query(messagesCol, where('expiresAtMs', '<=', nowMs), limit(100));
    const snap = await getDocs(q);
    expiredDocs = snap.docs;
  } catch {
    // Fallback if field/index isn't ready yet: bounded recent scan
    try {
      const snap = await getDocs(query(messagesCol, orderBy('createdAt', 'asc'), limit(100)));
      expiredDocs = snap.docs.filter((d) => {
        const data = d.data() || {};
        const expMs =
          typeof data.expiresAtMs === 'number'
            ? data.expiresAtMs
            : data.expiresAt
            ? Date.parse(data.expiresAt)
            : NaN;
        return Number.isFinite(expMs) && expMs <= nowMs;
      });
    } catch {
      return 0;
    }
  }

  if (expiredDocs.length === 0) return 0;

  const batch = writeBatch(db);
  expiredDocs.slice(0, 100).forEach((d) => {
    batch.delete(d.ref);
  });
  await batch.commit();
  return Math.min(100, expiredDocs.length);
}

