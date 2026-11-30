import {
  doc,
  deleteDoc,
  getDocFromServer,
  increment,
  serverTimestamp,
  writeBatch
} from 'firebase/firestore';
import { auth, db, firebaseConfig, cleanFirestoreData } from '../firebase';

export interface ChatSelfTestCaseResult {
  id: string;
  label: string;
  passed: boolean;
  reason: string;
  debugDetails?: Record<string, any>;
}

export interface ChatSelfTestSummary {
  ranAt: string;
  projectId: string;
  databaseId: string;
  authUid: string | null;
  conversationId: string;
  peerUid: string;
  results: ChatSelfTestCaseResult[];
}

const serializeForDiagnostics = (obj: Record<string, any>): Record<string, any> => {
  const out: Record<string, any> = {};
  Object.entries(obj || {}).forEach(([k, v]) => {
    if (v && typeof v === 'object') {
      if (typeof (v as any)._methodName === 'string') {
        out[k] = `[FieldValue:${(v as any)._methodName}]`;
      } else if (typeof (v as any).toMillis === 'function') {
        out[k] = new Date((v as any).toMillis()).toISOString();
      } else if (Array.isArray(v)) {
        out[k] = v;
      } else {
        out[k] = serializeForDiagnostics(v);
      }
    } else {
      out[k] = v;
    }
  });
  return out;
};

/**
 * Admin-only live Firestore chat self-test.
 * Writes real DM text, photo, and voice-note messages via atomic writeBatch,
 * verifies server persistence via getDocFromServer, verifies receiver inbox metadata & unread count,
 * and cleans up all test documents afterwards.
 */
export async function runAdminChatSelfTest(targetPeerUid?: string): Promise<ChatSelfTestSummary> {
  const user = auth.currentUser;
  const projectId = firebaseConfig.projectId || '(unknown)';
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const ranAt = new Date().toISOString();

  if (!user) {
    return {
      ranAt,
      projectId,
      databaseId,
      authUid: null,
      conversationId: '',
      peerUid: '',
      results: [
        {
          id: 'auth_check',
          label: 'Sign-in & Firebase check',
          passed: false,
          reason: 'Not signed in — please sign in as admin before running the chat test.'
        }
      ]
    };
  }

  const trimmedPeer = String(targetPeerUid || '').trim();
  const isSyntheticPeer = !trimmedPeer || trimmedPeer === user.uid;
  const peerUid = isSyntheticPeer ? `selftestpeer${Date.now()}` : trimmedPeer;
  const participants = [user.uid, peerUid].sort();
  const conversationId = `dm_${participants[0]}_${participants[1]}`;
  const results: ChatSelfTestCaseResult[] = [];
  const createdMessageIds: string[] = [];

  const runMessageWriteCase = async (params: {
    caseId: string;
    label: string;
    text: string;
    mediaType: 'none' | 'image' | 'audio';
    mediaUrl?: string;
    mediaUrls?: string[];
    audioUrl?: string;
    audioDuration?: number;
    includeChannelCreateFields?: boolean;
  }) => {
    const nowIso = new Date().toISOString();
    const msgId = `msg_selftest_${params.caseId}_${Date.now()}`;
    const msgPayload = cleanFirestoreData({
      id: msgId,
      conversationId,
      channelId: conversationId,
      senderId: user.uid,
      receiverId: peerUid,
      participants,
      senderEmail: user.email || 'admin@wavelink.app',
      senderName: user.displayName || 'WaveLink Admin',
      senderPhotoURL: user.photoURL || '',
      text: params.text,
      mediaType: params.mediaType,
      ...(params.mediaUrl ? { mediaUrl: params.mediaUrl } : {}),
      ...(params.mediaUrls ? { mediaUrls: params.mediaUrls } : {}),
      ...(params.audioUrl ? { audioUrl: params.audioUrl } : {}),
      ...(typeof params.audioDuration === 'number' ? { audioDuration: params.audioDuration } : {}),
      moderationChecked: true,
      moderationCheckedAt: nowIso,
      isEdited: false,
      isDeleted: false,
      readBy: [user.uid],
      timestamp: serverTimestamp(),
      createdAt: serverTimestamp(),
      clientCreatedAt: nowIso
    });

    const channelPayload = cleanFirestoreData({
      id: conversationId,
      conversationId,
      participants,
      ...(params.includeChannelCreateFields
        ? {
            initiatedBy: user.uid,
            createdAt: nowIso,
            acceptedBy: participants,
            requestStatus: 'accepted',
            senderMessageCount: 1
          }
        : {}),
      lastMessageText: params.text || (params.mediaType === 'audio' ? '🎤 Voice note' : '📷 Photo'),
      lastMessageMediaType: params.mediaType,
      lastMessageSenderId: user.uid,
      lastMessageSenderName: user.displayName || 'WaveLink Admin',
      lastMessageAt: nowIso,
      lastSeen: { [user.uid]: nowIso },
      unread: {
        [user.uid]: 0,
        [peerUid]: increment(1)
      },
      unreadCounts: {
        [user.uid]: 0,
        [peerUid]: increment(1)
      },
      timestamp: serverTimestamp(),
      updatedAt: nowIso
    });

    const debugBase = {
      projectId,
      databaseId,
      uid: user.uid,
      conversationId,
      participants,
      messageObject: serializeForDiagnostics(msgPayload)
    };

    try {
      console.log(`[WaveLink Chat Self-Test] Running ${params.caseId}`, debugBase);
      const batch = writeBatch(db);
      const msgRef = doc(db, 'channels', conversationId, 'messages', msgId);
      const channelRef = doc(db, 'channels', conversationId);
      batch.set(msgRef, msgPayload);
      batch.set(channelRef, channelPayload, { merge: true });
      await batch.commit();
      createdMessageIds.push(msgId);

      // Verify true server persistence (bypassing local cache)
      const serverSnap = await getDocFromServer(msgRef);
      if (!serverSnap.exists()) {
        results.push({
          id: params.caseId,
          label: params.label,
          passed: false,
          reason: 'Batch resolved, but getDocFromServer returned no document on the server.',
          debugDetails: { ...debugBase, errorCode: 'not-found', errorMessage: 'Missing on server' }
        });
        return;
      }

      const serverData = serverSnap.data();
      const hasServerTimestamp = Boolean(
        serverData?.createdAt && typeof serverData.createdAt.toMillis === 'function'
      );

      results.push({
        id: params.caseId,
        label: params.label,
        passed: hasServerTimestamp,
        reason: hasServerTimestamp
          ? `Saved atomically to server and verified via getDocFromServer (msgId=${msgId}, server createdAt=${new Date(
              serverData.createdAt.toMillis()
            ).toISOString()}).`
          : 'Document saved on server, but createdAt was not a server Timestamp.',
        debugDetails: {
          ...debugBase,
          serverCreatedAt: hasServerTimestamp
            ? new Date(serverData.createdAt.toMillis()).toISOString()
            : String(serverData?.createdAt || '')
        }
      });
    } catch (err: any) {
      const errorCode = String(err?.code || 'unknown');
      const errorMessage = String(err?.message || err);
      console.error(`[WaveLink Chat Self-Test Error] ${params.caseId}`, {
        ...debugBase,
        errorCode,
        errorMessage
      });
      results.push({
        id: params.caseId,
        label: params.label,
        passed: false,
        reason: `${errorCode}: ${errorMessage}`,
        debugDetails: {
          ...debugBase,
          errorCode,
          errorMessage
        }
      });
    }
  };

  // 1. Text message + atomic DM channel doc
  await runMessageWriteCase({
    caseId: 'text_message',
    label: '1. Text message + atomic DM creation (server readback)',
    text: `WaveLink chat self-test text (${ranAt})`,
    mediaType: 'none',
    includeChannelCreateFields: isSyntheticPeer
  });

  // 2. Photo message
  await runMessageWriteCase({
    caseId: 'photo_message',
    label: '2. Photo message with mediaUrl (server readback)',
    text: 'Self-test photo',
    mediaType: 'image',
    mediaUrl: '/api/cloudflare/media/cf_selftest_photo.jpg',
    mediaUrls: ['/api/cloudflare/media/cf_selftest_photo.jpg']
  });

  // 3. Voice note message
  await runMessageWriteCase({
    caseId: 'voice_message',
    label: '3. Voice note with audioUrl & audioDuration (server readback)',
    text: '',
    mediaType: 'audio',
    mediaUrl: '/api/cloudflare/media/cf_selftest_voice.webm',
    audioUrl: '/api/cloudflare/media/cf_selftest_voice.webm',
    audioDuration: 3
  });

  // 4. Verify receiver inbox visibility & unread badge metadata on server
  try {
    const channelServerSnap = await getDocFromServer(doc(db, 'channels', conversationId));
    if (!channelServerSnap.exists()) {
      results.push({
        id: 'receiver_inbox_check',
        label: '4. Receiver inbox participants & unread counter (server readback)',
        passed: false,
        reason: 'Parent channels/{conversationId} document does not exist on server.',
        debugDetails: { projectId, databaseId, uid: user.uid, conversationId, participants }
      });
    } else {
      const chData = channelServerSnap.data() || {};
      const storedParticipants: string[] = Array.isArray(chData.participants)
        ? chData.participants
        : [];
      const hasBothParticipants =
        storedParticipants.includes(user.uid) && storedParticipants.includes(peerUid);
      const receiverUnread = Number(chData.unread?.[peerUid] ?? chData.unreadCounts?.[peerUid] ?? 0);
      const hasLastMessage = Boolean(chData.lastMessageAt && chData.lastMessageText);
      const passed = hasBothParticipants && receiverUnread >= 1 && hasLastMessage;

      results.push({
        id: 'receiver_inbox_check',
        label: '4. Receiver inbox participants & unread counter (server readback)',
        passed,
        reason: passed
          ? `Server channel doc has both UIDs in participants, lastMessageAt="${chData.lastMessageAt}", and unread[${peerUid}]=${receiverUnread}.`
          : `Check failed — hasBothParticipants=${hasBothParticipants}, receiverUnread=${receiverUnread}, hasLastMessage=${hasLastMessage}.`,
        debugDetails: {
          projectId,
          databaseId,
          uid: user.uid,
          conversationId,
          storedParticipants,
          unread: chData.unread || {},
          lastMessageText: chData.lastMessageText || '',
          lastMessageAt: chData.lastMessageAt || ''
        }
      });
    }
  } catch (err: any) {
    results.push({
      id: 'receiver_inbox_check',
      label: '4. Receiver inbox participants & unread counter (server readback)',
      passed: false,
      reason: `${err?.code || 'error'}: ${err?.message || String(err)}`,
      debugDetails: {
        projectId,
        databaseId,
        uid: user.uid,
        conversationId,
        participants,
        errorCode: String(err?.code || 'unknown'),
        errorMessage: String(err?.message || err)
      }
    });
  }

  // 5. Cleanup test messages (and synthetic channel doc if not targeting a real friend)
  const cleanupErrors: string[] = [];
  for (const msgId of createdMessageIds) {
    try {
      await deleteDoc(doc(db, 'channels', conversationId, 'messages', msgId));
    } catch (err: any) {
      cleanupErrors.push(`${msgId}: ${err?.code || err?.message || err}`);
    }
  }
  if (isSyntheticPeer) {
    try {
      await deleteDoc(doc(db, 'channels', conversationId));
    } catch (err: any) {
      cleanupErrors.push(`channel ${conversationId}: ${err?.code || err?.message || err}`);
    }
  }

  results.push({
    id: 'cleanup',
    label: '5. Test cleanup',
    passed: cleanupErrors.length === 0,
    reason:
      cleanupErrors.length === 0
        ? isSyntheticPeer
          ? `Deleted ${createdMessageIds.length} test message(s) and synthetic test conversation ${conversationId}.`
          : `Deleted ${createdMessageIds.length} test message(s) from ${conversationId} (kept existing conversation document).`
        : `Cleanup warnings: ${cleanupErrors.join('; ')}`,
    debugDetails: {
      deletedMessageIds: createdMessageIds,
      deletedSyntheticChannel: isSyntheticPeer,
      cleanupErrors
    }
  });

  return {
    ranAt,
    projectId,
    databaseId,
    authUid: user.uid,
    conversationId,
    peerUid,
    results
  };
}
