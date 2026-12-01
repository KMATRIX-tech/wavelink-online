import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

// Gracefully handle iframe cross-origin authentication ping rejections in embedded environments
if (typeof window !== 'undefined') {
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
    }
  });
}

// Register PWA & FCM service worker for offline shell, installability, update prompt, and push notifications
if ('serviceWorker' in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/firebase-messaging-sw.js', { scope: '/' })
      .then((registration) => {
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
