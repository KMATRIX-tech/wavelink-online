// WaveLink Native Web Push Service Worker

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {
    title: 'WaveLink',
    body: 'New message or update on WaveLink',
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

  const title = String(data.title || 'WaveLink');
  const rawUrl = String(data.url || (data.data && data.data.url) || '/');
  const chatId = String(data.chatId || (data.data && (data.data.chatId || data.data.conversationId)) || '');
  const uniqueTag = Date.now().toString();
  const notifData = {
    ...(data.data && typeof data.data === 'object' ? data.data : {}),
    url: rawUrl,
    ...(chatId ? { chatId } : {}),
    pushTag: uniqueTag
  };

  const options = {
    body: String(data.body || 'New message or update on WaveLink'),
    icon: '/wavelink-logo.png',
    badge: '/wavelink-logo.png',
    tag: uniqueTag,
    renotify: true,
    vibrate: [200, 100, 200],
    requireInteraction: Boolean(data.requireInteraction),
    actions: Array.isArray(data.actions) ? data.actions : [],
    data: notifData
  };

  // Wrap showNotification directly inside event.waitUntil() so the mobile OS keeps the Service Worker alive
  // until the banner appears on the lock screen / status bar, even when the app is completely closed.
  event.waitUntil(
    self.registration
      .showNotification(title, options)
      .then(() => {
        // Optional sync to any open foreground windows (non-fatal if 0 windows exist)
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

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const notifData =
    event.notification.data && typeof event.notification.data === 'object'
      ? { ...event.notification.data }
      : {};
  const action = event.action || '';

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
  }

  const targetHref = targetUrlObj.href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (windowClients) => {
        // Prefer any same-origin window client (PWA standalone or browser tab)
        const matchingClient =
          windowClients.find(
            (c) => c.url && c.url.startsWith(self.location.origin) && 'focus' in c
          ) || windowClients.find((c) => 'focus' in c);

        if (matchingClient) {
          try {
            await matchingClient.focus();
          } catch {
            // focus may fail on certain browsers; still dispatch message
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

          matchingClient.postMessage({
            type: 'WAVELINK_NOTIFICATION_CLICK',
            url: targetHref,
            data: notifData
          });
          return matchingClient;
        }

        // App is completely closed: launch the app directly into the target chat / call / screen
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetHref);
        }
        return undefined;
      })
  );
});
