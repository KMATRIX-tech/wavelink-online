import {
  collection,
  doc,
  setDoc,
  addDoc,
  writeBatch,
  query,
  orderBy,
  limit,
  limitToLast,
  where,
  onSnapshot,
  serverTimestamp
} from 'firebase/firestore';
import { db, cleanFirestoreData } from '../firebase';

/**
 * Generates a deterministic chat ID by sorting the two user UIDs alphabetically
 * and joining them with "_".
 * @param {string} a
 * @param {string} b
 * @returns {string}
 */
export function getChatId(a, b) {
  const uidA = String(a || '').trim();
  const uidB = String(b || '').trim();
  if (!uidA || !uidB) return '';
  return [uidA, uidB].sort().join('_');
}

/**
 * Sends a direct message using Firestore:
 * 1. Trims the text and ignores empty messages.
 * 2. Upserts `chats/{chatId}` with `{ members: [uidA, uidB], lastMessage, updatedAt: serverTimestamp() }` using `setDoc(..., { merge: true })`.
 * 3. Adds the message to `chats/{chatId}/messages` with `{ from, to, text, createdAt: serverTimestamp() }` using `addDoc(...)`.
 *
 * @param {string} fromUid
 * @param {string} toUid
 * @param {string} text
 * @param {Record<string, any>} [extraFields]
 */
export async function sendMessage(fromUid, toUid, text, extraFields = {}) {
  const cleanFrom = String(fromUid || '').trim();
  const cleanTo = String(toUid || '').trim();
  const trimmedText = typeof text === 'string' ? text.trim() : '';

  const hasMediaAttachment = Boolean(
    extraFields &&
      (extraFields.mediaUrl ||
        extraFields.audioUrl ||
        extraFields.gifUrl ||
        (Array.isArray(extraFields.mediaUrls) && extraFields.mediaUrls.length > 0))
  );

  if (!cleanFrom || !cleanTo) {
    return null;
  }

  if (!trimmedText && !hasMediaAttachment) {
    return null;
  }

  const chatId = getChatId(cleanFrom, cleanTo);
  const members = [cleanFrom, cleanTo].sort();
  const previewText =
    trimmedText ||
    (extraFields?.lastMessagePreview
      ? String(extraFields.lastMessagePreview)
      : extraFields?.mediaType === 'audio'
        ? '🎵 Voice note'
        : extraFields?.mediaType === 'image'
          ? '📷 Photo'
          : extraFields?.mediaType === 'video'
            ? '🎬 Video'
            : extraFields?.mediaType === 'gif'
              ? 'GIF'
              : extraFields?.mediaType === 'file'
                ? '📎 Attachment'
                : '');

  const chatRef = doc(db, 'chats', chatId);
  const {
    chatMetaExtra,
    lastMessagePreview,
    ...messageExtra
  } = extraFields || {};

  const chatDocData = cleanFirestoreData({
    members,
    lastMessage: previewText,
    updatedAt: serverTimestamp(),
    lastSenderId: cleanFrom,
    ...(chatMetaExtra && typeof chatMetaExtra === 'object' ? chatMetaExtra : {})
  });

  const messagesColRef = collection(db, 'chats', chatId, 'messages');
  const preferredMsgId =
    typeof messageExtra?.id === 'string' && messageExtra.id.trim()
      ? messageExtra.id.trim()
      : '';
  const msgDocRef = preferredMsgId
    ? doc(messagesColRef, preferredMsgId)
    : doc(messagesColRef);

  const messagePayload = cleanFirestoreData({
    ...messageExtra,
    from: cleanFrom,
    to: cleanTo,
    text: trimmedText,
    senderId: cleanFrom,
    receiverId: cleanTo,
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
 * Listens in real time to `chats/{chatId}/messages` ordered by `createdAt` asc, loading the latest N messages (default 30).
 * Returns the Firestore unsubscribe function.
 *
 * @param {string} uidA
 * @param {string} uidB
 * @param {(messages: Array<Record<string, any>>, snapshot: any) => void} callback
 * @param {(error: any) => void} [onError]
 * @param {number} [maxMessages]
 * @returns {() => void}
 */
export function listenMessages(uidA, uidB, callback, onError, maxMessages = 30) {
  const chatId = getChatId(uidA, uidB);
  if (!chatId || !uidA || !uidB) {
    if (typeof callback === 'function') {
      callback([], null);
    }
    return () => {};
  }

  const safeLimit = Math.max(30, Number(maxMessages) || 30);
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
        return {
          ...data,
          id: docSnap.id,
          from,
          to,
          senderId: data.senderId || from,
          receiverId: data.receiverId || to,
          text: typeof data.text === 'string' ? data.text : '',
          createdAt: data.createdAt || data.timestamp || data.clientCreatedAt || null,
          timestamp: data.timestamp || data.createdAt || null,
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
  const q = query(collection(db, 'chats'), where('members', 'array-contains', cleanUid));
  return onSnapshot(
    q,
    (snapshot) => {
      const chats = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data({ serverTimestamps: 'estimate' })
      }));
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
