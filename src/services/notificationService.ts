import { db, auth, cleanFirestoreData, sanitizeAvatarUrlForFirestore } from '../firebase';
import {
  collection,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  updateDoc,
  getDocs,
  query,
  where,
  limit,
  arrayUnion,
  arrayRemove
} from 'firebase/firestore';
import {
  AppNotification,
  NotificationType,
  UserFollow,
  UserNotificationSettings
} from '../types';
import { DEFAULT_NOTIFICATION_SETTINGS } from './fcmService';
import { triggerOneSignalNotifyNonBlocking, type OneSignalNotifyType } from './oneSignalService';

export interface SendNotificationParams {
  recipientId: string;
  type: NotificationType;
  title: string;
  body: string;
  entityId?: string;
  actorId?: string;
  actorName?: string;
  actorUsername?: string;
  actorPhotoURL?: string;
  actorAvatar?: string;
  actionUrl?: string;
}

/**
 * Formats a short, privacy-safe preview for message notifications so full private message
 * content is never exposed in notifications, and hides the preview completely if the
 * recipient disabled `showMessagePreviews`.
 */
export function buildShortMessagePreview(
  rawBody: string,
  showMessagePreviews: boolean = true
): string {
  if (!showMessagePreviews) {
    return 'Sent you a new message';
  }
  const cleaned = (rawBody || '')
    .replace(/\s+/g, ' ')
    .replace(/^.*sent you a (private )?message:\s*/i, '')
    .replace(/^["']|["']$/g, '')
    .trim();
  if (!cleaned) return 'Sent you a new message';
  return cleaned.length > 48 ? `${cleaned.slice(0, 48).trim()}…` : cleaned;
}

/**
 * Saves an in-app notification document to Firestore.
 * External Web Push notifications are sent exclusively by Firebase Cloud Functions
 * triggered by Firestore events (never from the browser).
 */
export async function sendNotification(params: SendNotificationParams): Promise<void> {
  const currentAuthUser = auth.currentUser;
  const actorId = params.actorId || currentAuthUser?.uid || 'system';

  // Do not send notifications to oneself
  if (!params.recipientId || params.recipientId === actorId) {
    return;
  }

  try {
    // Load recipient's notification settings from their public user profile if available
    let recipientSettings: UserNotificationSettings = { ...DEFAULT_NOTIFICATION_SETTINGS };
    try {
      const recipSnap = await getDoc(doc(db, 'users', params.recipientId));
      if (recipSnap.exists()) {
        const data = recipSnap.data();
        if (data?.notificationSettings) {
          recipientSettings = {
            ...DEFAULT_NOTIFICATION_SETTINGS,
            ...data.notificationSettings
          };
        }
      }
    } catch {
      // fallback to default settings if offline
    }

    const actorName = params.actorName || currentAuthUser?.displayName || 'A Waver';
    const isMessageNotif = params.type === 'message';
    const safeBody = isMessageNotif
      ? buildShortMessagePreview(params.body, recipientSettings.showMessagePreviews !== false)
      : params.body;
    const safeTitle =
      isMessageNotif && recipientSettings.showMessagePreviews === false
        ? `New message from ${actorName}`
        : params.title;

    const rawActorPhoto = params.actorPhotoURL || params.actorAvatar || currentAuthUser?.photoURL;
    const notifId = `notif_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const notification: AppNotification = {
      id: notifId,
      recipientId: params.recipientId,
      actorId,
      actorName,
      actorUsername:
        params.actorUsername ||
        (currentAuthUser?.email ? `@${currentAuthUser.email.split('@')[0]}` : undefined),
      actorPhotoURL: rawActorPhoto
        ? sanitizeAvatarUrlForFirestore(rawActorPhoto, actorId)
        : undefined,
      type: params.type,
      title: safeTitle,
      body: safeBody,
      entityId: params.entityId,
      read: false,
      createdAt: new Date().toISOString()
    };

    const sanitized = cleanFirestoreData(notification);
    await setDoc(doc(db, 'notifications', notifId), sanitized);

    // Trigger automatic background Web Push for social/community alerts (chat messages & calls dispatch via ChatChannelsView/CallingModal)
    if (
      params.type !== 'message' &&
      params.type !== 'incoming_call' &&
      currentAuthUser?.uid &&
      currentAuthUser.uid === actorId
    ) {
      const pushType: OneSignalNotifyType = (
        ['follow', 'post_like', 'post_reaction', 'spark_like', 'post_comment', 'post_reply', 'post_tip', 'post_boost', 'payment_verified', 'announcement', 'challenge', 'system'].includes(params.type)
          ? params.type
          : 'system'
      ) as OneSignalNotifyType;
      triggerOneSignalNotifyNonBlocking({
        type: pushType,
        recipientUid: params.recipientId,
        title: safeTitle,
        body: safeBody,
        entityId: params.entityId
      });
    }
  } catch (err) {
    console.warn('Notification dispatch error (non-fatal):', err);
  }
}

/**
 * Broadcasts an announcement notification to recent community members via server push & in-app feed
 */
export async function broadcastAnnouncementNotification(params: {
  announcementId: string;
  authorId: string;
  authorName: string;
  authorPhotoURL?: string;
  title: string;
}): Promise<void> {
  try {
    const usersSnap = await getDocs(query(collection(db, 'users'), limit(25)));
    const tasks: Promise<void>[] = [];
    usersSnap.forEach((uDoc) => {
      if (uDoc.id && uDoc.id !== params.authorId) {
        tasks.push(
          sendNotification({
            recipientId: uDoc.id,
            actorId: params.authorId,
            actorName: params.authorName,
            actorPhotoURL: params.authorPhotoURL,
            type: 'announcement',
            title: `Notice Board: ${params.title.slice(0, 48)}`,
            body: `${params.authorName} posted a new community announcement.`,
            entityId: params.announcementId
          })
        );
      }
    });
    await Promise.allSettled(tasks);
  } catch (err) {
    console.warn('Announcement notification broadcast notice:', err);
  }
}

/**
 * Mark a single notification as read
 */
export async function markNotificationAsRead(notificationId: string): Promise<void> {
  try {
    const notifRef = doc(db, 'notifications', notificationId);
    await updateDoc(notifRef, { read: true });
  } catch (err) {
    console.warn('Failed to mark notification as read:', err);
  }
}

/**
 * Mark all notifications for user as read
 */
export async function markAllNotificationsAsRead(recipientId: string): Promise<void> {
  try {
    const q = query(
      collection(db, 'notifications'),
      where('recipientId', '==', recipientId),
      limit(50)
    );
    const snap = await getDocs(q);
    const promises = snap.docs
      .filter((d) => d.data()?.read === false)
      .map((d) => updateDoc(d.ref, { read: true }));
    await Promise.all(promises);
  } catch (err) {
    console.warn('Failed to mark all notifications as read:', err);
  }
}

/**
 * Delete a notification
 */
export async function deleteNotification(notificationId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'notifications', notificationId));
  } catch (err) {
    console.warn('Failed to delete notification:', err);
  }
}

/**
 * Toggle follow user + send notification
 */
export async function toggleFollowUser(
  followerId: string,
  followerName: string,
  targetUserId: string,
  targetUserName?: string,
  currentlyFollowing?: boolean
): Promise<boolean> {
  if (followerId === targetUserId) return false;

  const followId = `follow_${followerId}_${targetUserId}`;
  const legacyFollowId = `${followerId}_${targetUserId}`;
  const followRef = doc(db, 'follows', followId);
  const legacyFollowRef = doc(db, 'follows', legacyFollowId);
  const followerUserRef = doc(db, 'users', followerId);

  let isFollowingNow = currentlyFollowing;
  let hasDirectDoc = true;
  let hasLegacyDoc = false;

  if (typeof isFollowingNow !== 'boolean') {
    const [directSnap, legacySnap] = await Promise.all([
      getDoc(followRef),
      getDoc(legacyFollowRef)
    ]);
    hasDirectDoc = directSnap.exists();
    hasLegacyDoc = legacySnap.exists();
    isFollowingNow = hasDirectDoc || hasLegacyDoc;
  }

  if (isFollowingNow) {
    // Unfollow
    const deletePromises: Promise<unknown>[] = [
      deleteDoc(followRef).catch(() => {}),
      updateDoc(followerUserRef, {
        followingIds: arrayRemove(targetUserId),
        updatedAt: new Date().toISOString()
      })
    ];
    if (hasLegacyDoc || typeof currentlyFollowing === 'boolean') {
      deletePromises.push(deleteDoc(legacyFollowRef).catch(() => {}));
    }
    await Promise.all(deletePromises);
    return false; // Not following anymore
  } else {
    // Follow
    const followData: UserFollow = {
      id: followId,
      followerId,
      followerName,
      targetUserId,
      targetUserName,
      createdAt: new Date().toISOString()
    };
    await Promise.all([
      setDoc(followRef, followData),
      updateDoc(followerUserRef, {
        followingIds: arrayUnion(targetUserId),
        updatedAt: new Date().toISOString()
      })
    ]);

    // Send follow notification to target user non-blockingly
    void sendNotification({
      recipientId: targetUserId,
      type: 'follow',
      title: 'New Follower! 🌟',
      body: `${followerName} started following your waves.`,
      entityId: followerId,
      actorId: followerId,
      actorName: followerName
    });

    return true; // Now following
  }
}
