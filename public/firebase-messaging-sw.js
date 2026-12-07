/* eslint-disable no-undef */
// Unified WaveLink Progressive Web App + Firebase Cloud Messaging Service Worker

const BUILD_VERSION = '__WAVELINK_BUILD_ID__';
const CACHE_NAME =
  BUILD_VERSION && !BUILD_VERSION.includes('WAVELINK_BUILD_ID')
    ? `wavelink-pwa-${BUILD_VERSION}`
    : 'wavelink-pwa-dev-v11';
const SW_LIFECYCLE_CONFIG = {
  // Keep skipWaiting false on install so waiting deploys trigger the "New version available - Refresh" bar
  // instead of taking over mid-session while old HTML/chunk hashes are loaded in memory.
  skipWaiting: false,
  clientsClaim: true,
  cleanupOutdatedCaches: true
};
const FCM_LEGACY_DISABLED = true; // Replaced by OneSignal Web Push (legacy FCM code kept intact but turned off)
// Hashed JS/CSS build chunks injected automatically at build time into dist/firebase-messaging-sw.js
const PRECACHE_HASHED_ASSETS = /*__WAVELINK_PRECACHE_ASSETS__*/[];
// Never precache '/' or '/index.html' so new deployments never load stale HTML/chunk references
const ASSETS_TO_CACHE = [
  '/offline.html',
  '/manifest.json',
  '/icon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png'
];

let fcmMessaging = null;
let fcmSdkInitialized = false;

if (!FCM_LEGACY_DISABLED) {
try {
  importScripts('https://www.gstatic.com/firebasejs/11.4.0/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/11.4.0/firebase-messaging-compat.js');

  if (typeof firebase !== 'undefined') {
    if (!firebase.apps || firebase.apps.length === 0) {
      firebase.initializeApp({
        apiKey: 'AIzaSyALKX8B-W86GCjdKYu7hZ_kpoBFL_eCJqI',
        authDomain: 'formal-photon-n48x0.firebaseapp.com',
        projectId: 'formal-photon-n48x0',
        storageBucket: 'formal-photon-n48x0.firebasestorage.app',
        messagingSenderId: '330199068484',
        appId: '1:330199068484:web:5376c71f8157d471e8f111'
      });
    }
    if (typeof firebase.messaging === 'function') {
      fcmMessaging = firebase.messaging();
      fcmSdkInitialized = true;
    }
  }
} catch (err) {
  // Offline or restricted environment: PWA shell and fallback push still work safely
  fcmSdkInitialized = false;
}
}

function sanitizeImageOrIconUrl(rawUrl, fallback) {
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return fallback;
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return fallback;
  if (trimmed.startsWith('https://') || trimmed.startsWith('/')) {
    return trimmed;
  }
  return fallback;
}

async function closeCallNotificationsById(callId) {
  if (!callId) return;
  const tag = `wavelink-call-${callId}`;
  try {
    const notifications = await self.registration.getNotifications({ tag });
    notifications.forEach((n) => n.close());
  } catch {
    // ignore getNotifications errors
  }
}

async function showWaveLinkNotification(payload) {
  const notif = payload?.notification || {};
  const data = payload?.data || {};
  const notifType = String(data.type || 'system');

  // Silent dismissal signal when a ringing call is answered, declined, or ended elsewhere
  if (notifType === 'call_dismiss') {
    const callId = data.callId || data.entityId || '';
    await closeCallNotificationsById(callId);
    return;
  }

  // If the app is currently open and visible in the foreground, don't show a system notification:
  // forward to the client so it shows the in-app banner and updates red dots instead.
  try {
    const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const visibleClients = clientList.filter(
      (c) => c.focused || c.visibilityState === 'visible'
    );
    if (visibleClients.length > 0 && data.forceSystemNotification !== 'true') {
      visibleClients.forEach((client) => {
        client.postMessage({
          type: 'WAVELINK_FOREGROUND_PUSH',
          payload
        });
      });
      return;
    }
  } catch {
    // Proceed with showing system notification
  }

  const isIncomingCall = notifType === 'incoming_call' || notifType === 'call';
  const isMissedCall = notifType === 'missed_call';
  const isSilent = data.silent === 'true' || data.soundAndVibration === 'false';
  const callId = data.callId || data.entityId || 'active';

  const title =
    notif.title ||
    data.title ||
    (isIncomingCall ? 'Incoming WaveLink Call' : isMissedCall ? 'Missed WaveLink Call' : 'WaveLink');
  const body =
    notif.body ||
    data.body ||
    (isIncomingCall
      ? 'Tap Answer to join the call or Decline.'
      : 'Tap to open WaveLink.');

  const icon = sanitizeImageOrIconUrl(notif.icon || data.icon || data.actorPhotoURL, '/pwa-192x192.png');
  const image = sanitizeImageOrIconUrl(notif.image || data.image, undefined);

  const tag =
    isIncomingCall || isMissedCall
      ? `wavelink-call-${callId}`
      : data.tag || (data.channelId ? `wavelink-chat-${data.channelId}` : notifType || 'wavelink-notification');

  const actions = isIncomingCall
    ? [
        { action: 'answer_call', title: 'Answer' },
        { action: 'decline_call', title: 'Decline' }
      ]
    : [];

  let defaultUrl = data.url || '/';
  if (!data.url) {
    if (isIncomingCall) {
      defaultUrl = `/?callAction=answer&callId=${encodeURIComponent(callId)}`;
    } else if (notifType === 'message' && data.channelId) {
      defaultUrl = `/?tab=chat&channelId=${encodeURIComponent(data.channelId)}`;
    } else if (notifType === 'follow' && data.actorId) {
      defaultUrl = `/?tab=settings&userId=${encodeURIComponent(data.actorId)}`;
    } else if ((notifType === 'post_like' || notifType === 'post_comment' || notifType === 'followed_post') && data.postId) {
      defaultUrl = `/?tab=feed&postId=${encodeURIComponent(data.postId)}`;
    }
  }

  const options = {
    body,
    icon,
    badge: '/pwa-192x192.png',
    ...(image ? { image } : {}),
    tag,
    renotify: true,
    silent: isSilent,
    ...(isSilent
      ? {}
      : {
          vibrate: isIncomingCall
            ? [450, 180, 450, 180, 500, 180, 600]
            : [180, 80, 180]
        }),
    requireInteraction: isIncomingCall,
    actions,
    data: {
      url: defaultUrl,
      type: notifType,
      entityId: data.entityId || callId || '',
      callId: isIncomingCall || isMissedCall ? callId : '',
      callType: data.callType || 'video',
      channelId: data.channelId || '',
      postId: data.postId || '',
      actorId: data.actorId || '',
      actorName: data.actorName || ''
    }
  };

  await self.registration.showNotification(title, options);
}

if (!FCM_LEGACY_DISABLED) {
if (fcmSdkInitialized && fcmMessaging) {
  fcmMessaging.onBackgroundMessage((payload) => {
    return showWaveLinkNotification(payload);
  });
} else {
  // Fallback push listener only when Firebase compat SDK could not initialize (e.g., offline)
  self.addEventListener('push', (event) => {
    let payload = {};
    if (event.data) {
      try {
        payload = event.data.json();
      } catch {
        payload = {
          notification: {
            title: 'WaveLink',
            body: event.data.text() || 'You have a new update on WaveLink.'
          }
        };
      }
    }
    event.waitUntil(showWaveLinkNotification(payload));
  });
}
}

// Allow active client pages to dismiss stale call notifications cleanly
self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'WAVELINK_CLOSE_CALL_NOTIFICATION' && msg.callId) {
    event.waitUntil(closeCallNotificationsById(String(msg.callId)));
  } else if (msg.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

if (!FCM_LEGACY_DISABLED) {
// Handle notification clicks & incoming call Answer / Decline action buttons
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification.data || {};
  const action = event.action || 'open';
  const callAction =
    action === 'answer_call'
      ? 'answer'
      : action === 'decline_call'
      ? 'decline'
      : null;

  const targetCallId = notifData.callId || notifData.entityId || '';
  const targetUrl = callAction
    ? `/?callAction=${encodeURIComponent(callAction)}&callId=${encodeURIComponent(
        targetCallId
      )}&callerId=${encodeURIComponent(notifData.actorId || '')}&callType=${encodeURIComponent(
        notifData.callType || 'video'
      )}`
    : notifData.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({
            type: callAction ? 'WAVELINK_CALL_NOTIFICATION_ACTION' : 'WAVELINK_NOTIFICATION_CLICK',
            action: callAction || 'open',
            callId: targetCallId,
            callerId: notifData.actorId || '',
            callerName: notifData.actorName || '',
            callType: notifData.callType || 'video',
            url: targetUrl,
            data: notifData
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
}

// PWA install, activate, and offline-resilient fetch strategy
// - index.html & SW script: Network-first (never long-cached)
// - Hashed JS/CSS files (/assets/*): Cache-first from versioned cache (never caching text/html fallbacks)
// - Activate: delete all old caches & claim clients cleanly after user-triggered Refresh
self.addEventListener('install', (event) => {
  if (SW_LIFECYCLE_CONFIG.skipWaiting) {
    self.skipWaiting();
  }
  const urlsToPrecache = Array.from(
    new Set([...ASSETS_TO_CACHE, ...(Array.isArray(PRECACHE_HASHED_ASSETS) ? PRECACHE_HASHED_ASSETS : [])])
  );
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await Promise.all(
          urlsToPrecache.map(async (assetUrl) => {
            try {
              const resp = await fetch(assetUrl, { cache: 'no-cache' });
              const cType = (resp.headers.get('content-type') || '').toLowerCase();
              if (resp.ok && !cType.includes('text/html')) {
                await cache.put(assetUrl, resp);
              }
            } catch {
              // Do not fail entire SW install if a single optional icon or chunk fetch hiccups
            }
          })
        );
      })
      .catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      if (SW_LIFECYCLE_CONFIG.cleanupOutdatedCaches) {
        const cacheNames = await caches.keys();
        await Promise.all(
          cacheNames
            .filter((name) => name !== CACHE_NAME && !name.toLowerCase().includes('onesignal'))
            .map((name) => caches.delete(name))
        );
      }
      // Ensure '/' and '/index.html' are never left in the active versioned cache
      try {
        const activeCache = await caches.open(CACHE_NAME);
        await activeCache.delete('/');
        await activeCache.delete('/index.html');
      } catch {
        // ignore
      }
      if (SW_LIFECYCLE_CONFIG.clientsClaim) {
        await self.clients.claim();
      }
    })()
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  // Strictly ignore cross-origin, API, Auth, Firestore, FCM, Cloudinary, and OneSignal / SW script requests
  // (Leaving SW script requests to bypass Cache Storage keeps SW update checks strictly network-first)
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.pathname === '/health' ||
    url.pathname === '/firebase-messaging-sw.js' ||
    url.pathname === '/sw.js' ||
    url.pathname === '/OneSignalSDKWorker.js' ||
    url.pathname === '/OneSignalSDKUpdaterWorker.js' ||
    url.pathname.startsWith('/push/onesignal/') ||
    url.hostname.includes('onesignal.com') ||
    url.hostname.includes('googleapis.com') ||
    url.hostname.includes('firebase') ||
    url.hostname.includes('cloudinary.com')
  ) {
    return;
  }

  // 1. Navigation & HTML requests (/, /index.html): Network-First, NEVER cached long-term
  if (
    event.request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname === '/index.html' ||
    (url.pathname.endsWith('.html') && url.pathname !== '/offline.html')
  ) {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' }).catch(async () => {
        const offlinePage = await caches.match('/offline.html');
        return offlinePage || new Response('Offline', { status: 503 });
      })
    );
    return;
  }

  // 2. Hashed JS & CSS files (/assets/*): Cache-First backed by this deploy's versioned cache
  const isHashedAsset =
    url.pathname.startsWith('/assets/') && /\.(?:js|mjs|css)$/i.test(url.pathname);

  if (isHashedAsset) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cachedAsset = await cache.match(event.request);
        if (cachedAsset) {
          const cachedType = (cachedAsset.headers.get('content-type') || '').toLowerCase();
          if (!cachedType.includes('text/html')) {
            return cachedAsset;
          }
          await cache.delete(event.request);
        }

        try {
          const networkResponse = await fetch(event.request);
          const contentType = (networkResponse.headers.get('content-type') || '').toLowerCase();
          const isHtmlFallback = contentType.includes('text/html');

          if (isHtmlFallback) {
            // Host returned index.html SPA fallback for a missing chunk hash: return 404 plain text
            // so lazyWithRetry immediately detects ChunkLoadError instead of crashing on "Unexpected token <"
            return new Response('Chunk not found', {
              status: 404,
              statusText: 'Not Found',
              headers: { 'Content-Type': 'text/plain; charset=utf-8' }
            });
          }

          if (networkResponse.ok && networkResponse.type === 'basic') {
            cache.put(event.request, networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch {
          return new Response('Asset unavailable offline', { status: 504 });
        }
      })
    );
    return;
  }

  // 3. Non-hashed JS/CSS (e.g. dev mode modules): Network-First, never cache HTML fallbacks
  const isUnversionedScript = /\.(?:js|mjs|css)$/i.test(url.pathname);
  if (isUnversionedScript) {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          const contentType = (networkResponse.headers.get('content-type') || '').toLowerCase();
          if (contentType.includes('text/html')) {
            return new Response('Chunk not found', {
              status: 404,
              statusText: 'Not Found',
              headers: { 'Content-Type': 'text/plain; charset=utf-8' }
            });
          }
          return networkResponse;
        })
        .catch(() => new Response('', { status: 504 }))
    );
    return;
  }

  // 4. Static icons, manifest, and fonts: cache-first inside versioned cache
  const isStaticIconOrFont = /\.(?:svg|png|ico|woff2?|json)$/i.test(url.pathname);
  if (!isStaticIconOrFont) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cachedResponse = await cache.match(event.request);
      if (cachedResponse) {
        return cachedResponse;
      }
      return fetch(event.request)
        .then((networkResponse) => {
          const contentType = (networkResponse.headers.get('content-type') || '').toLowerCase();
          if (
            networkResponse &&
            networkResponse.ok &&
            networkResponse.type === 'basic' &&
            !contentType.includes('text/html')
          ) {
            cache.put(event.request, networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        })
        .catch(() => new Response('', { status: 504 }));
    })
  );
});

// Background Sync API progressive enhancement for WaveLink's IndexedDB post upload queue
self.addEventListener('sync', (event) => {
  if (event.tag === 'wavelink-post-upload-sync') {
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        clients.forEach((client) => {
          try {
            client.postMessage({ type: 'WAVELINK_BACKGROUND_UPLOAD_SYNC' });
          } catch (_) {
            // ignore client postMessage errors
          }
        });
      })
    );
  }
});
