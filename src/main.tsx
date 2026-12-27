import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import {
  clearTemporaryAppStatePreservingAuth,
  isChunkLoadError,
  tryTriggerOneTimeChunkReload
} from './utils/lazyWithRetry.ts';
import { purgeLegacyFeedCaches } from './utils/offlineCache.ts';
import './index.css';

// Clean up temporary cache-bust query parameter on load and purge any stale local feed lists
if (typeof window !== 'undefined') {
  purgeLegacyFeedCaches();
  try {
    const currentUrl = new URL(window.location.href);
    if (
      currentUrl.searchParams.has('_wl_r') ||
      currentUrl.searchParams.has('_wl_reset') ||
      currentUrl.searchParams.has('_wl_chk')
    ) {
      currentUrl.searchParams.delete('_wl_r');
      currentUrl.searchParams.delete('_wl_reset');
      currentUrl.searchParams.delete('_wl_chk');
      const cleaned = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`;
      window.history.replaceState(window.history.state, '', cleaned || '/');
    }
  } catch {
    // ignore URL/history cleanup error
  }

  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    tryTriggerOneTimeChunkReload('vite:preloadError');
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = (reason && (reason.message || String(reason))) || '';
    const code = (reason && reason.code) || '';
    if (
      code === 'auth/network-request-failed' ||
      msg.includes('auth/network-request-failed') ||
      msg.includes('network-request-failed')
    ) {
      // Prevent browser host/console from flagging this as an unhandled app crash
      event.preventDefault();
      console.warn('Caught and handled cross-origin Firebase Auth network notice:', msg);
      return;
    }
    if (isChunkLoadError(reason)) {
      const reloaded = tryTriggerOneTimeChunkReload('unhandledrejection');
      if (reloaded) {
        event.preventDefault();
      }
    }
  });

  // Ensure only one media video plays at a time and pause media videos when tab is hidden
  document.addEventListener(
    'play',
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLVideoElement)) return;
      if (target.srcObject || target.closest('[aria-hidden="true"]')) return;
      document.querySelectorAll('video').forEach((vid) => {
        if (
          vid !== target &&
          !vid.paused &&
          !vid.srcObject &&
          !vid.closest('[aria-hidden="true"]')
        ) {
          try {
            vid.pause();
          } catch {
            // ignore
          }
        }
      });
    },
    true
  );

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      document.querySelectorAll('video').forEach((vid) => {
        if (!vid.paused && !vid.srcObject) {
          try {
            vid.pause();
          } catch {
            // ignore
          }
        }
      });
    }
  });
}

// Register a SINGLE unified PWA + OneSignal service worker at root scope '/'
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    try {
      (window as any).__wavelinkWaitingSW = null;
    } catch {
      // ignore
    }
  });

  window.addEventListener('load', () => {
    const targetSwUrl = '/sw.js';

    // Clean up any legacy OneSignal, Workbox/dev-sw, or Firebase Messaging SWs so /sw.js owns '/'
    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) =>
        Promise.all(
          registrations.map((reg) => {
            const scriptUrl =
              reg.active?.scriptURL ||
              reg.waiting?.scriptURL ||
              reg.installing?.scriptURL ||
              '';
            const lowerUrl = scriptUrl.toLowerCase();
            const isOneSignalSw = lowerUrl.includes('onesignal');
            const isLegacyFcmSw = scriptUrl.endsWith('/firebase-messaging-sw.js');
            const isWorkboxOrDevSw =
              lowerUrl.includes('/dev-sw.js') ||
              lowerUrl.includes('workbox-precache-sw.js');

            if (isOneSignalSw || isLegacyFcmSw || isWorkboxOrDevSw) {
              return reg.unregister().catch(() => false);
            }
            return Promise.resolve(false);
          })
        )
      )
      .catch(() => {})
      .finally(() => {
        navigator.serviceWorker
          .register(targetSwUrl, { scope: '/', updateViaCache: 'none' })
          .then((registration) => {
            registration.update().catch(() => {});

            const notifyWaiting = (worker: ServiceWorker | null) => {
              if (worker && navigator.serviceWorker.controller) {
                try {
                  (window as any).__wavelinkWaitingSW = worker;
                } catch {
                  // ignore
                }
                window.dispatchEvent(
                  new CustomEvent('wavelink:sw-update-available', { detail: worker })
                );
              }
            };

            if (registration.waiting) {
              notifyWaiting(registration.waiting);
            }

            if (registration.installing) {
              const initialInstalling = registration.installing;
              initialInstalling.addEventListener('statechange', () => {
                if (initialInstalling.state === 'installed') {
                  notifyWaiting(registration.waiting || initialInstalling);
                }
              });
            }

            registration.addEventListener('updatefound', () => {
              const newWorker = registration.installing;
              if (!newWorker) return;
              newWorker.addEventListener('statechange', () => {
                if (newWorker.state === 'installed') {
                  notifyWaiting(registration.waiting || newWorker);
                }
              });
            });

            // Check for new deployments when user returns to an installed PWA window/tab (throttled to 60s)
            let lastUpdateCheckAt = Date.now();
            document.addEventListener('visibilitychange', () => {
              if (document.visibilityState === 'visible' && Date.now() - lastUpdateCheckAt > 60_000) {
                lastUpdateCheckAt = Date.now();
                registration.update().catch(() => {});
              }
            });

            // Also check for updates every 30 minutes while the app remains open
            window.setInterval(() => {
              lastUpdateCheckAt = Date.now();
              registration.update().catch(() => {});
            }, 30 * 60 * 1000);
          })
          .catch((err) => {
            console.warn('ServiceWorker registration note:', err);
          });
      });
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary
    pageName="Kelyx App"
    onReset={() => {
      clearTemporaryAppStatePreservingAuth();
    }}
  >
    <App />
  </ErrorBoundary>
);
