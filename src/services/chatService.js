import {
  collection,
  doc,
  setDoc,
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
  arrayUnion
} from 'firebase/firestore';
import { db, cleanFirestoreData, normalizeFirestoreTimestamp } from '../firebase';

/**
 * Extracts the canonical sorted pair of UIDs from either two UIDs or an existing
 * conversation ID (`<uidA>_<uidB>` or `dm_<uidA>_<uidB>`).
 */
export function resolveOtherParticipantId(chatOrId, myUid) {
  const cleanMyUid = String(myUid || '').trim();
  if (!cleanMyUid) return '';

  if (chatOrId && typeof chatOrId === 'object') {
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
  if (!raw) return '';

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
 * Generates a deterministic chat ID by sorting the two user UIDs alphabetically
 * and joining them with "_". Safely handles `dm_` prefixed or existing compound IDs.
 * @param {string} a
 * @param {string} b
 * @returns {string}
 */
export function getChatId(a, b) {
  const uidA = String(a || '').trim();
  const rawB = String(b || '').trim();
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
  const mediaType = String(extraFields?.mediaType || '').toLowerCase();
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

  const chatDocData = cleanFirestoreData({
    id: chatId,
    members,
    participants: members,
    lastMessage: previewText,
    lastMessageText: previewText,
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
