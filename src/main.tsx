import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import {
  isChunkLoadError,
  tryTriggerOneTimeChunkReload
} from './utils/lazyWithRetry.ts';
import './index.css';

// Gracefully handle iframe cross-origin authentication ping rejections & Vite dynamic chunk preload failures
if (typeof window !== 'undefined') {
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
}

// Register PWA service worker for offline shell, installability, and update prompt (keeping OneSignalSDKWorker.js separate)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/firebase-messaging-sw.js', { scope: '/', updateViaCache: 'none' })
      .then((registration) => {
        registration.update().catch(() => {});

        const notifyWaiting = (worker: ServiceWorker | null) => {
          if (worker && navigator.serviceWorker.controller) {
            window.dispatchEvent(
              new CustomEvent('wavelink:sw-update-available', { detail: worker })
            );
          }
        };

        if (registration.waiting) {
          notifyWaiting(registration.waiting);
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
      })
      .catch((err) => {
        console.warn('ServiceWorker registration note:', err);
      });
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
