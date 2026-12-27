// WaveLink Native Web Push Service Worker

const SW_CACHE_VERSION = 'kelyx-sw-v14-20261227';
const DEFAULT_PROJECT_ID = 'formal-photon-n48x0';
const DEFAULT_DATABASE_ID = 'ai-studio-remixremixwaveli-0bcdbee7-e3d1-46ba-ab1a-3448613d34ac';
const SW_SESSION_DB_NAME = 'wavelink_sw_session_db';
const SW_SESSION_STORE_NAME = 'session';
const SW_SESSION_KEY = 'current';

// Wait in the "installed" state until the user taps Refresh (SKIP_WAITING)
self.addEventListener('install', () => {});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                (key.startsWith('kelyx-sw-') || key.startsWith('wavelink-sw-')) &&
                key !== SW_CACHE_VERSION
            )
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function openIdb(dbName) {
  return new Promise((resolve, reject) => {
    try {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(dbName);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    } catch (err) {
      reject(err);
    }
  });
}

async function readSwSessionRecord() {
  try {
    const db = await openIdb(SW_SESSION_DB_NAME);
    if (!db.objectStoreNames.contains(SW_SESSION_STORE_NAME)) {
      db.close();
      return null;
    }
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction(SW_SESSION_STORE_NAME, 'readonly');
        const store = tx.objectStore(SW_SESSION_STORE_NAME);
        const getReq = store.get(SW_SESSION_KEY);
        getReq.onsuccess = () => resolve(getReq.result || null);
        getReq.onerror = () => resolve(null);
        tx.oncomplete = () => db.close();
        tx.onerror = () => db.close();
      } catch {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

async function writeSwSessionRecord(record) {
  try {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(SW_SESSION_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const dbInst = req.result;
        if (!dbInst.objectStoreNames.contains(SW_SESSION_STORE_NAME)) {
          dbInst.createObjectStore(SW_SESSION_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(SW_SESSION_STORE_NAME, 'readwrite');
        const store = tx.objectStore(SW_SESSION_STORE_NAME);
        if (record) {
          store.put(record, SW_SESSION_KEY);
        } else {
          store.delete(SW_SESSION_KEY);
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      } catch {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      }
    });
  } catch {
    // ignore storage errors
  }
}

async function readFirebaseAuthFallbackSession() {
  try {
    const db = await openIdb('firebaseLocalStorageDb');
    if (!db.objectStoreNames.contains('firebaseLocalStorage')) {
      db.close();
      return null;
    }
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction('firebaseLocalStorage', 'readonly');
        const store = tx.objectStore('firebaseLocalStorage');
        const req = store.getAll();
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? req.result : [];
          for (const row of rows) {
            const val = row && row.value && typeof row.value === 'object' ? row.value : row;
            if (val && typeof val.uid === 'string' && val.uid) {
              const sts = val.stsTokenManager || {};
              resolve({
                uid: val.uid,
                email: val.email || '',
                displayName: val.displayName || '',
                photoURL: val.photoURL || '',
                idToken: sts.accessToken || '',
                refreshToken: sts.refreshToken || '',
                expiresAt: Number(sts.expirationTime || 0),
                apiKey: val.apiKey || '',
                projectId: DEFAULT_PROJECT_ID,
                databaseId: DEFAULT_DATABASE_ID,
                notifyApiBase: ''
              });
              return;
            }
          }
          resolve(null);
        };
        req.onerror = () => resolve(null);
        tx.oncomplete = () => db.close();
        tx.onerror = () => db.close();
      } catch {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

async function getSavedSwSession() {
  const primary = await readSwSessionRecord();
  if (primary && primary.uid) {
    return primary;
  }
  return await readFirebaseAuthFallbackSession();
}

async function getValidSwSessionWithToken() {
  const session = await getSavedSwSession();
  if (!session || !session.uid) return null;

  const now = Date.now();
  const hasFreshToken =
    typeof session.idToken === 'string' &&
    session.idToken.length > 20 &&
    (!session.expiresAt || session.expiresAt > now + 60 * 1000);

  if (hasFreshToken) {
    return session;
  }

  if (!session.refreshToken || !session.apiKey) {
    return session.idToken ? session : null;
  }

  try {
    const resp = await fetch(
      `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(session.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(session.refreshToken)}`
      }
    );
    if (!resp.ok) {
      return null;
    }
    const json = await resp.json().catch(() => null);
    const nextToken = (json && (json.id_token || json.access_token)) || '';
    if (!nextToken) return null;

    const expiresInSec = Number(json.expires_in || 3600);
    const updatedSession = {
      ...session,
      idToken: nextToken,
      refreshToken: json.refresh_token || session.refreshToken,
      expiresAt: Date.now() + Math.max(60, expiresInSec - 60) * 1000,
      updatedAt: Date.now()
    };
    await writeSwSessionRecord(updatedSession);
    return updatedSession;
  } catch {
    return null;
  }
}

function getOtherDmParticipantId(conversationId, myUid) {
  const cleanId = String(conversationId || '').trim();
  const cleanMyUid = String(myUid || '').trim();
  if (!cleanId || !cleanId.startsWith('dm_') || !cleanMyUid) return '';
  const body = cleanId.slice(3);
  if (body.startsWith(`${cleanMyUid}_`)) {
    const other = body.slice(cleanMyUid.length + 1);
    return other && other !== cleanMyUid ? other : '';
  }
  if (body.endsWith(`_${cleanMyUid}`)) {
    const other = body.slice(0, body.length - (cleanMyUid.length + 1));
    return other && other !== cleanMyUid ? other : '';
  }
  return '';
}

function toFirestoreStringArray(arr) {
  return {
    arrayValue: {
      values: arr.map((item) => ({ stringValue: String(item) }))
    }
  };
}

async function sendInlineReplyFromSw(notifData, replyText) {
  const trimmedText = String(replyText || '').trim().slice(0, 4000);
  if (!trimmedText) return false;

  const session = await getValidSwSessionWithToken();
  if (!session || !session.uid || !session.idToken) {
    return false;
  }

  const myUid = String(session.uid).trim();
  const projectId = String(session.projectId || DEFAULT_PROJECT_ID).trim();
  const databaseId = String(session.databaseId || DEFAULT_DATABASE_ID).trim();
  const rawSenderUid = String(notifData.senderUid || notifData.actorId || '').trim();

  let chatId = String(notifData.chatId || notifData.conversationId || '').trim();
  if (!chatId && rawSenderUid && rawSenderUid !== myUid) {
    chatId = `dm_${[myUid, rawSenderUid].sort().join('_')}`;
  }
  if (!chatId || chatId === 'official_updates') {
    return false;
  }

  const isDirectMessage = chatId.startsWith('dm_');
  const otherUid = isDirectMessage ? getOtherDmParticipantId(chatId, myUid) || rawSenderUid : '';
  if (isDirectMessage && (!otherUid || otherUid === myUid)) {
    return false;
  }

  const nowIso = new Date().toISOString();
  const msgId = `msg_${Date.now()}_sw_${Math.random().toString(36).slice(2, 7)}`;
  const senderDisplayName =
    String(session.displayName || '').trim() ||
    (session.email ? String(session.email).split('@')[0] : '') ||
    'Kelyx Member';
  const senderPhotoUrl =
    typeof session.photoURL === 'string' && session.photoURL.startsWith('https://')
      ? session.photoURL
      : '';
  const docsBase = `projects/${projectId}/databases/${databaseId}/documents`;
  const commitUrl = `https://firestore.googleapis.com/v1/${docsBase}:commit`;

  const writes = [];

  if (isDirectMessage) {
    const participants = [myUid, otherUid].sort();
    const dmChatId = participants.join('_');

    const chatMsgFields = {
      id: { stringValue: msgId },
      from: { stringValue: myUid },
      to: { stringValue: otherUid },
      senderId: { stringValue: myUid },
      receiverId: { stringValue: otherUid },
      participants: toFirestoreStringArray(participants),
      channelId: { stringValue: chatId },
      conversationId: { stringValue: chatId },
      senderName: { stringValue: senderDisplayName },
      text: { stringValue: trimmedText },
      mediaType: { stringValue: 'none' },
      isEdited: { booleanValue: false },
      isDeleted: { booleanValue: false },
      readBy: toFirestoreStringArray([myUid]),
      clientCreatedAt: { stringValue: nowIso }
    };
    if (senderPhotoUrl) {
      chatMsgFields.senderPhotoURL = { stringValue: senderPhotoUrl };
    }

    writes.push({
      update: {
        name: `${docsBase}/chats/${dmChatId}/messages/${msgId}`,
        fields: chatMsgFields
      },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'timestamp', setToServerValue: 'REQUEST_TIME' }
      ]
    });

    writes.push({
      update: {
        name: `${docsBase}/chats/${dmChatId}`,
        fields: {
          members: toFirestoreStringArray(participants),
          lastMessage: { stringValue: trimmedText.slice(0, 140) },
          lastSenderId: { stringValue: myUid }
        }
      },
      updateMask: {
        fieldPaths: ['members', 'lastMessage', 'lastSenderId']
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
    });

    const channelMsgFields = {
      id: { stringValue: msgId },
      channelId: { stringValue: chatId },
      conversationId: { stringValue: chatId },
      senderId: { stringValue: myUid },
      receiverId: { stringValue: otherUid },
      participants: toFirestoreStringArray(participants),
      senderName: { stringValue: senderDisplayName },
      text: { stringValue: trimmedText },
      mediaType: { stringValue: 'none' },
      isEdited: { booleanValue: false },
      isDeleted: { booleanValue: false },
      readBy: toFirestoreStringArray([myUid]),
      clientCreatedAt: { stringValue: nowIso }
    };
    if (senderPhotoUrl) {
      channelMsgFields.senderPhotoURL = { stringValue: senderPhotoUrl };
    }

    writes.push({
      update: {
        name: `${docsBase}/channels/${chatId}/messages/${msgId}`,
        fields: channelMsgFields
      },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'timestamp', setToServerValue: 'REQUEST_TIME' }
      ]
    });

    const channelMetaFields = {
      id: { stringValue: chatId },
      conversationId: { stringValue: chatId },
      participants: toFirestoreStringArray(participants),
      lastMessageText: { stringValue: trimmedText.slice(0, 200) },
      lastMessageMediaType: { stringValue: 'none' },
      lastMessageSenderId: { stringValue: myUid },
      lastMessageSenderName: { stringValue: senderDisplayName },
      lastMessageAt: { stringValue: nowIso },
      updatedAt: { stringValue: nowIso },
      lastSeen: {
        mapValue: {
          fields: {
            [myUid]: { stringValue: nowIso }
          }
        }
      },
      unread: {
        mapValue: {
          fields: {
            [myUid]: { integerValue: '0' }
          }
        }
      },
      unreadCounts: {
        mapValue: {
          fields: {
            [myUid]: { integerValue: '0' }
          }
        }
      }
    };
    if (senderPhotoUrl) {
      channelMetaFields.lastMessageSenderPhotoURL = { stringValue: senderPhotoUrl };
    }

    const channelUpdateMask = [
      'id',
      'conversationId',
      'participants',
      'lastMessageText',
      'lastMessageMediaType',
      'lastMessageSenderId',
      'lastMessageSenderName',
      'lastMessageAt',
      'updatedAt',
      `lastSeen.${myUid}`,
      `unread.${myUid}`,
      `unreadCounts.${myUid}`
    ];
    if (senderPhotoUrl) {
      channelUpdateMask.push('lastMessageSenderPhotoURL');
    }

    writes.push({
      update: {
        name: `${docsBase}/channels/${chatId}`,
        fields: channelMetaFields
      },
      updateMask: {
        fieldPaths: channelUpdateMask
      },
      updateTransforms: [
        { fieldPath: 'timestamp', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: `unread.${otherUid}`, increment: { integerValue: '1' } },
        { fieldPath: `unreadCounts.${otherUid}`, increment: { integerValue: '1' } }
      ]
    });
  } else {
    // Group message strictly adhering to isValidChatMessageCreate fields
    const groupMsgFields = {
      id: { stringValue: msgId },
      conversationId: { stringValue: chatId },
      channelId: { stringValue: chatId },
      senderId: { stringValue: myUid },
      senderName: { stringValue: senderDisplayName },
      text: { stringValue: trimmedText },
      mediaType: { stringValue: 'none' },
      isEdited: { booleanValue: false },
      isDeleted: { booleanValue: false },
      readBy: toFirestoreStringArray([myUid]),
      clientCreatedAt: { stringValue: nowIso }
    };
    if (senderPhotoUrl) {
      groupMsgFields.senderPhotoURL = { stringValue: senderPhotoUrl };
    }

    writes.push({
      update: {
        name: `${docsBase}/groups/${chatId}/messages/${msgId}`,
        fields: groupMsgFields
      },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'timestamp', setToServerValue: 'REQUEST_TIME' }
      ]
    });

    writes.push({
      update: {
        name: `${docsBase}/groups/${chatId}`,
        fields: {
          lastMessageText: { stringValue: trimmedText.slice(0, 200) },
          lastMessageMediaType: { stringValue: 'none' },
          lastMessageSenderId: { stringValue: myUid },
          lastMessageSenderName: { stringValue: senderDisplayName },
          lastMessageAt: { stringValue: nowIso },
          updatedAt: { stringValue: nowIso },
          lastSeen: {
            mapValue: {
              fields: {
                [myUid]: { stringValue: nowIso }
              }
            }
          }
        }
      },
      updateMask: {
        fieldPaths: [
          'lastMessageText',
          'lastMessageMediaType',
          'lastMessageSenderId',
          'lastMessageSenderName',
          'lastMessageAt',
          'updatedAt',
          `lastSeen.${myUid}`
        ]
      }
    });
  }

  try {
    const commitResp = await fetch(commitUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.idToken}`
      },
      body: JSON.stringify({ writes })
    });

    if (!commitResp.ok) {
      return false;
    }

    // Best-effort push notification to recipient for DM inline reply
    if (isDirectMessage && otherUid && otherUid !== 'wavelink_support_bot') {
      const notifyBase = String(session.notifyApiBase || '').trim().replace(/\/+$/, '');
      const notifyUrl = notifyBase ? `${notifyBase}/api/notify` : '/api/notify';
      await fetch(notifyUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.idToken}`
        },
        body: JSON.stringify({
          type: 'message',
          conversationId: chatId,
          recipientUid: otherUid,
          body: trimmedText
        })
      }).catch(() => {});
    }

    return true;
  } catch {
    return false;
  }
}

async function markChatAsReadFromSw(notifData) {
  const session = await getValidSwSessionWithToken();
  if (!session || !session.uid || !session.idToken) {
    return false;
  }

  const myUid = String(session.uid).trim();
  const projectId = String(session.projectId || DEFAULT_PROJECT_ID).trim();
  const databaseId = String(session.databaseId || DEFAULT_DATABASE_ID).trim();
  const rawSenderUid = String(notifData.senderUid || notifData.actorId || '').trim();

  let chatId = String(notifData.chatId || notifData.conversationId || '').trim();
  if (!chatId && rawSenderUid && rawSenderUid !== myUid) {
    chatId = `dm_${[myUid, rawSenderUid].sort().join('_')}`;
  }
  if (!chatId) return false;

  const nowIso = new Date().toISOString();
  const docsBase = `projects/${projectId}/databases/${databaseId}/documents`;
  const commitUrl = `https://firestore.googleapis.com/v1/${docsBase}:commit`;
  const isDirectMessage = chatId.startsWith('dm_');

  const write = isDirectMessage
    ? {
        update: {
          name: `${docsBase}/channels/${chatId}`,
          fields: {
            lastSeen: {
              mapValue: {
                fields: { [myUid]: { stringValue: nowIso } }
              }
            },
            unread: {
              mapValue: {
                fields: { [myUid]: { integerValue: '0' } }
              }
            },
            unreadCounts: {
              mapValue: {
                fields: { [myUid]: { integerValue: '0' } }
              }
            },
            updatedAt: { stringValue: nowIso }
          }
        },
        updateMask: {
          fieldPaths: [
            `lastSeen.${myUid}`,
            `unread.${myUid}`,
            `unreadCounts.${myUid}`,
            'updatedAt'
          ]
        }
      }
    : {
        update: {
          name: `${docsBase}/groups/${chatId}`,
          fields: {
            lastSeen: {
              mapValue: {
                fields: { [myUid]: { stringValue: nowIso } }
              }
            }
          }
        },
        updateMask: {
          fieldPaths: [`lastSeen.${myUid}`]
        }
      };

  try {
    const resp = await fetch(commitUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.idToken}`
      },
      body: JSON.stringify({ writes: [write] })
    });
    return resp.ok;
  } catch {
    return false;
  }
}

async function showNotificationSafely(title, options) {
  const maxActions =
    typeof Notification !== 'undefined' && typeof Notification.maxActions === 'number'
      ? Notification.maxActions
      : 2;

  const clampedActions = Array.isArray(options.actions)
    ? maxActions > 0
      ? options.actions.slice(0, maxActions)
      : []
    : [];

  const primaryOptions = {
    ...options,
    ...(clampedActions.length > 0 ? { actions: clampedActions } : {})
  };
  if (clampedActions.length === 0) {
    delete primaryOptions.actions;
  }

  try {
    await self.registration.showNotification(title, primaryOptions);
  } catch {
    // Fallback 1: strip inline text options (`type`, `placeholder`) in case browser rejects them
    try {
      const plainActions = clampedActions
        .filter((a) => a && a.action && a.title)
        .map((a) => ({ action: String(a.action), title: String(a.title) }));
      const fallbackOptions = {
        ...primaryOptions,
        ...(plainActions.length > 0 ? { actions: plainActions } : {})
      };
      if (plainActions.length === 0) {
        delete fallbackOptions.actions;
      }
      await self.registration.showNotification(title, fallbackOptions);
    } catch {
      // Fallback 2: show standard notification without any actions so push never breaks
      const minimalOptions = { ...primaryOptions };
      delete minimalOptions.actions;
      await self.registration.showNotification(title, minimalOptions);
    }
  }
}

self.addEventListener('push', (event) => {
  let data = {
    title: 'Kelyx',
    body: 'New message or update on Kelyx',
    url: '/',
    icon: '/wavelink-logo.png',
    badge: '/wavelink-logo.png',
    tag: 'wavelink-notification',
    requireInteraction: false,
    actions: [],
    data: {}
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        data = { ...data, ...parsed };
      }
    }
  } catch {
    try {
      if (event.data) {
        const text = event.data.text();
        if (text) data.body = text;
      }
    } catch {
      // ignore malformed payload
    }
  }

  const title = String(data.title || 'Kelyx');
  const rawUrl = String(data.url || (data.data && data.data.url) || '/');
  const chatId = String(
    data.chatId || (data.data && (data.data.chatId || data.data.conversationId)) || ''
  );
  const notifType = String(data.type || (data.data && data.data.type) || '').toLowerCase();
  const uniqueTag = Date.now().toString();
  const notifData = {
    ...(data.data && typeof data.data === 'object' ? data.data : {}),
    url: rawUrl,
    ...(chatId ? { chatId } : {}),
    pushTag: uniqueTag
  };

  const isIncomingCall = notifType === 'call' || notifType === 'incoming_call';
  const isMissedCall = notifType === 'missed_call';
  const isChatMessage =
    notifType === 'message' ||
    notifType === 'photo' ||
    notifType === 'video' ||
    notifType === 'voice' ||
    notifType === 'file' ||
    (!isIncomingCall && !isMissedCall && Boolean(chatId || rawUrl.includes('openChat')));

  const defaultActions = isChatMessage
    ? [
        { action: 'reply', title: 'Reply', type: 'text', placeholder: 'Type a reply' },
        { action: 'mark_read', title: 'Mark as read' }
      ]
    : isIncomingCall
    ? [
        { action: 'answer_call', title: 'Answer' },
        { action: 'decline_call', title: 'Decline' }
      ]
    : [];

  const isSoundMuted =
    data.silent === true ||
    notifData.soundAndVibration === false ||
    notifData.soundAndVibration === 'false';

  const options = {
    body: String(data.body || 'New message or update on Kelyx'),
    icon: '/wavelink-logo.png',
    badge: '/wavelink-logo.png',
    tag: uniqueTag,
    renotify: true,
    silent: isSoundMuted,
    ...(isSoundMuted ? {} : { vibrate: [200, 100, 200] }),
    requireInteraction: Boolean(data.requireInteraction || isIncomingCall),
    actions: Array.isArray(data.actions) && data.actions.length > 0 ? data.actions : defaultActions,
    data: notifData
  };

  event.waitUntil(
    showNotificationSafely(title, options).then(() => {
      return self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((windowClients) => {
          if (!windowClients || windowClients.length === 0) return;
          for (const client of windowClients) {
            try {
              client.postMessage({
                type: 'WAVELINK_FOREGROUND_PUSH',
                title,
                body: options.body,
                icon: options.icon,
                pushTag: uniqueTag,
                data: notifData
              });
            } catch {
              // ignore postMessage error
            }
          }
        })
        .catch(() => {});
    })
  );
});

async function focusExistingOrOpenChat(targetHref, notifData, action, inlineReplyText) {
  const windowClients = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true
  });

  const matchingClient =
    windowClients.find((c) => c.url && c.url.startsWith(self.location.origin) && 'focus' in c) ||
    windowClients.find((c) => 'focus' in c);

  if (matchingClient) {
    try {
      await matchingClient.focus();
    } catch {
      // focus may fail on certain browsers; still postMessage
    }

    if (action === 'answer_call' || action === 'decline_call') {
      matchingClient.postMessage({
        type: 'WAVELINK_CALL_NOTIFICATION_ACTION',
        action: action === 'decline_call' ? 'decline' : 'answer',
        callId: notifData.callId || '',
        callerId: notifData.senderUid || notifData.callerId || '',
        callerName: notifData.senderName || notifData.callerName || '',
        callType: notifData.callType === 'voice' ? 'voice' : 'video'
      });
      return matchingClient;
    }

    if (action === 'reply' && inlineReplyText) {
      matchingClient.postMessage({
        type: 'WAVELINK_INLINE_REPLY',
        chatId: notifData.chatId || notifData.conversationId || '',
        text: inlineReplyText,
        recipientUid: notifData.senderUid || '',
        url: targetHref,
        data: notifData
      });
      return matchingClient;
    }

    matchingClient.postMessage({
      type: 'WAVELINK_NOTIFICATION_CLICK',
      action,
      focusInput: action === 'reply',
      url: targetHref,
      data: {
        ...notifData,
        ...(action === 'reply' ? { focusInput: 'true' } : {})
      }
    });
    return matchingClient;
  }

  if (self.clients.openWindow) {
    return self.clients.openWindow(targetHref);
  }
  return undefined;
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const notifData =
    event.notification.data && typeof event.notification.data === 'object'
      ? { ...event.notification.data }
      : {};
  const action = event.action || '';
  const inlineReplyText = typeof event.reply === 'string' ? event.reply.trim() : '';

  let targetUrlObj;
  try {
    targetUrlObj = new URL(String(notifData.url || '/'), self.location.origin);
  } catch {
    targetUrlObj = new URL('/', self.location.origin);
  }

  if (action === 'answer_call') {
    targetUrlObj.searchParams.set('callAction', 'answer');
  } else if (action === 'decline_call') {
    targetUrlObj.searchParams.set('callAction', 'decline');
  } else if (action === 'reply') {
    targetUrlObj.searchParams.set('focusInput', 'true');
  }

  const targetHref = targetUrlObj.href;

  if (action === 'mark_read') {
    event.waitUntil(
      (async () => {
        await markChatAsReadFromSw(notifData).catch(() => false);
        const windowClients = await self.clients
          .matchAll({ type: 'window', includeUncontrolled: true })
          .catch(() => []);
        for (const client of windowClients) {
          try {
            client.postMessage({
              type: 'WAVELINK_MARK_READ',
              chatId: notifData.chatId || notifData.conversationId || '',
              recipientUid: notifData.senderUid || ''
            });
          } catch {
            // ignore
          }
        }
      })()
    );
    return;
  }

  if (action === 'reply' && inlineReplyText) {
    event.waitUntil(
      (async () => {
        const sentFromSw = await sendInlineReplyFromSw(notifData, inlineReplyText).catch(
          () => false
        );
        if (sentFromSw) {
          return undefined;
        }
        // Fallback silently to focusing/opening the chat if SW direct send wasn't possible
        return focusExistingOrOpenChat(targetHref, notifData, action, inlineReplyText);
      })()
    );
    return;
  }

  event.waitUntil(focusExistingOrOpenChat(targetHref, notifData, action, inlineReplyText));
});

// Lightweight fetch handler required for browser PWA installability.
// Always bypasses /install, /api/, non-GET, and cross-origin requests.
// Caches only hashed static app files under /assets/ in the versioned app-file cache.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/install' || url.pathname.startsWith('/install/')) {
    event.respondWith(fetch(req, { cache: 'no-store' }));
    return;
  }

  // Hashed static app bundles (/assets/*): cache-first inside versioned app-file cache
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(SW_CACHE_VERSION).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((resp) => {
            if (resp && resp.ok && resp.type === 'basic') {
              cache.put(req, resp.clone()).catch(() => {});
            }
            return resp;
          });
        })
      )
    );
    return;
  }

  // Navigations: always network-first so new deployments and /install are never stale
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('/offline.html'))
    );
  }
});
