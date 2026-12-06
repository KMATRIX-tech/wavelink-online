import React, { ComponentType, lazy } from 'react';

export const CHUNK_RELOAD_SESSION_KEY = 'wavelink_chunk_retry_reloaded_v2';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;
const LAZY_RETRY_ATTEMPTS = 2; // Initial attempt + 2 retries = 3 total attempts

/**
 * Detects whether a runtime error was caused by a failed dynamic import / stale JS or CSS chunk hash
 * after a new deployment.
 */
export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const errObj = error as { name?: string; message?: string; stack?: string };
  const name = String(errObj?.name || '');
  const message = String(errObj?.message || error || '');
  const combined = `${name} ${message}`;

  if (name === 'ChunkLoadError') return true;

  return /ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|Loading chunk [\w-]+ failed|Loading CSS chunk [\w-]+ failed|Expected a JavaScript-or-Wasm module script|Unexpected token '<'/i.test(
    combined
  );
}

/**
 * Formats a concise, readable error code for the bottom of the ErrorBoundary card
 * (e.g., "Err: ChunkLoadError" or "Err: TypeError (reading 'map')").
 */
export function formatErrorBoundaryCode(error: Error | null | undefined): string {
  if (!error) return 'Err: UnknownRenderError';
  if (isChunkLoadError(error)) {
    return 'Err: ChunkLoadError';
  }
  const rawName = (error.name || 'Error').trim();
  const rawMsg = (error.message || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  if (!rawMsg) return `Err: ${rawName}`;
  return `Err: ${rawName} (${rawMsg})`;
}

import { canPerformAutomaticReload, recordAutomaticReloadPerformed } from './apiClient';

/**
 * Performs a cache-busted navigation to the current path (or `/`) so an installed PWA
 * bypasses stale HTTP/browser memory caches for `index.html`.
 * Guarded by canPerformAutomaticReload() so at most 1 automatic reload happens per session.
 */
export function performCacheBustedReload(targetPath?: string): void {
  if (typeof window === 'undefined') return;
  if (!canPerformAutomaticReload()) {
    console.warn('[WaveLink ReloadGuard] Maximum automatic reloads per session reached (1). Suppressing reload loop.');
    return;
  }
  recordAutomaticReloadPerformed();
  try {
    const url = new URL(targetPath || window.location.href, window.location.origin);
    url.searchParams.set('_wl_r', String(Date.now()));
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

/**
 * Checks whether the active document's Vite entry script hash still matches what the server
 * currently serves at `/index.html`. Returns `true` if a newer deployment is live.
 */
export async function detectNewDeploymentFromIndexHtml(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const activeScripts = Array.from(document.querySelectorAll('script[src]'))
      .map((el) => el.getAttribute('src') || '')
      .filter((src) => src.includes('/assets/'));
    const activeStyles = Array.from(document.querySelectorAll('link[rel="stylesheet"][href]'))
      .map((el) => el.getAttribute('href') || '')
      .filter((href) => href.includes('/assets/'));
    const activeAssets = [...activeScripts, ...activeStyles];
    if (activeAssets.length === 0) return false;

    const resp = await fetch(`/index.html?_wl_chk=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' }
    });
    if (!resp.ok) return false;
    const html = await resp.text();
    if (!html || !html.includes('<script')) return false;

    // If any active hashed bundle script or stylesheet is missing from fresh index.html, a new deploy is live
    return activeAssets.some((src) => !html.includes(src));
  } catch {
    return false;
  }
}

/**
 * Clears all browser Cache Storage buckets (`caches.keys()`) and nudges the PWA service worker
 * to check for updates while leaving OneSignal's isolated push subscription intact.
 */
export async function clearOutdatedBrowserCaches(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if ('caches' in window && window.caches) {
      const cacheKeys = await window.caches.keys();
      await Promise.all(
        cacheKeys
          .filter((key) => !key.toLowerCase().includes('onesignal'))
          .map((key) => window.caches.delete(key).catch(() => false))
      );
    }
  } catch (err) {
    console.warn('[WaveLink Cache Recovery] Failed to clear Cache Storage:', err);
  }

  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        registrations.map((reg) => {
          const scriptUrl =
            reg.active?.scriptURL ||
            reg.waiting?.scriptURL ||
            reg.installing?.scriptURL ||
            '';
          // Keep OneSignalSDKWorker separate without conflicts
          if (scriptUrl.includes('OneSignalSDK')) {
            return Promise.resolve();
          }
          if (reg.waiting) {
            try {
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            } catch {
              // ignore
            }
          }
          return reg.update().catch(() => undefined);
        })
      );
    }
  } catch {
    // ignore SW update errors
  }
}

/**
 * Removes temporary WaveLink UI/navigation state from Web Storage while preserving login/auth data
 * (Firebase Auth keys in IndexedDB/localStorage and user preferences stay intact).
 */
export function clearTemporaryAppStatePreservingAuth(): void {
  if (typeof window === 'undefined') return;
  try {
    const tempSessionKeys = [
      CHUNK_RELOAD_SESSION_KEY,
      'wavelink_chunk_retry_reloaded_v1'
    ];
    for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
      const k = sessionStorage.key(i);
      if (!k) continue;
      // Preserve Firebase auth/redirect session keys while clearing temporary WaveLink UI/scroll/retry state
      if (k.startsWith('firebase:')) continue;
      if (
        k.startsWith('wavelink_') ||
        k.startsWith('wl_') ||
        tempSessionKeys.includes(k)
      ) {
        sessionStorage.removeItem(k);
      }
    }
  } catch {
    // ignore sessionStorage errors
  }

  try {
    const tempLocalKeys = [
      'wavelink_last_active_tab',
      'wavelink_last_chat_target',
      'wavelink_last_chat_channel',
      'wavelink_scroll_positions'
    ];
    tempLocalKeys.forEach((k) => {
      try {
        localStorage.removeItem(k);
      } catch {
        // ignore
      }
    });
  } catch {
    // ignore localStorage errors
  }
}

/**
 * Unregisters stale PWA service workers (keeping OneSignalSDKWorker separate),
 * clears all browser caches & temporary app state (preserving login/auth data),
 * and reloads cleanly to `/`.
 */
export async function unregisterStaleServiceWorkersAndResetToRoot(): Promise<void> {
  if (typeof window === 'undefined') return;

  clearTemporaryAppStatePreservingAuth();

  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        registrations.map((reg) => {
          const scriptUrl =
            reg.active?.scriptURL ||
            reg.waiting?.scriptURL ||
            reg.installing?.scriptURL ||
            '';
          // Keep OneSignalSDKWorker separate unless it somehow claimed root scope
          if (scriptUrl.includes('OneSignalSDK') && reg.scope.includes('/push/onesignal/')) {
            return Promise.resolve(false);
          }
          return reg.unregister().catch(() => false);
        })
      );
    }
  } catch (err) {
    console.warn('[WaveLink Reset] Service worker unregister notice:', err);
  }

  try {
    if ('caches' in window && window.caches) {
      const keys = await window.caches.keys();
      await Promise.all(
        keys
          .filter((k) => !k.toLowerCase().includes('onesignal'))
          .map((k) => window.caches.delete(k).catch(() => false))
      );
    }
  } catch (err) {
    console.warn('[WaveLink Reset] Cache clear notice:', err);
  }

  performCacheBustedReload('/');
}

/**
 * Checks whether we are allowed to trigger a one-time automatic page reload for a stale chunk.
 * Guarded by sessionStorage timestamp so it NEVER enters an infinite reload loop.
 */
export function tryTriggerOneTimeChunkReload(chunkName = 'module', forceAllow = false): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (!forceAllow) {
      const rawFlag = sessionStorage.getItem(CHUNK_RELOAD_SESSION_KEY);
      if (rawFlag) {
        const prevTs = Number(rawFlag) || 0;
        if (prevTs > 0 && Date.now() - prevTs < CHUNK_RELOAD_COOLDOWN_MS) {
          return false;
        }
      }
    }
    sessionStorage.setItem(CHUNK_RELOAD_SESSION_KEY, String(Date.now()));
  } catch {
    // If sessionStorage is blocked in private mode, avoid automatic reload loop unless explicitly triggered
    if (!forceAllow) return false;
  }

  console.warn(
    `[WaveLink lazyWithRetry] Stale chunk detected while loading "${chunkName}". Clearing caches and reloading cleanly...`
  );

  void clearOutdatedBrowserCaches().finally(() => {
    performCacheBustedReload();
  });
  return true;
}

/**
 * Clears the one-time reload guard once the app/route settles cleanly after cooldown
 * so future deployments in the same tab or installed PWA session can also auto-recover.
 */
export function clearChunkReloadGuardAfterSuccess(): void {
  if (typeof window === 'undefined') return;
  try {
    const rawFlag = sessionStorage.getItem(CHUNK_RELOAD_SESSION_KEY);
    if (!rawFlag) return;
    const prevTs = Number(rawFlag) || 0;
    if (Date.now() - prevTs > CHUNK_RELOAD_COOLDOWN_MS) {
      sessionStorage.removeItem(CHUNK_RELOAD_SESSION_KEY);
    }
  } catch {
    // ignore
  }
}

/**
 * Wraps `React.lazy(...)` with:
 * - Up to 2 automatic retries (3 total attempts) with cache clearing + short backoff
 * - Never reusing a rejected `React.lazy` promise (rotates to a fresh lazy instance on error or manual retry)
 * - Guarded one-time cache-busted page reload when a stale deploy chunk fails to load
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  chunkName = 'route'
): ComponentType<React.ComponentProps<T>> {
  let ActiveLazyComponent: React.LazyExoticComponent<T>;

  const attemptImportWithRetries = async (): Promise<{ default: T }> => {
    let lastError: unknown = null;

    for (let attempt = 0; attempt <= LAZY_RETRY_ATTEMPTS; attempt += 1) {
      try {
        const mod = await importer();
        clearChunkReloadGuardAfterSuccess();
        return mod;
      } catch (err) {
        lastError = err;
        console.warn(
          `[WaveLink lazyWithRetry] Attempt ${attempt + 1}/${LAZY_RETRY_ATTEMPTS + 1} failed for "${chunkName}":`,
          err
        );

        if (attempt < LAZY_RETRY_ATTEMPTS) {
          await clearOutdatedBrowserCaches();
          const backoffMs = attempt === 0 ? 250 : 650;
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
        }
      }
    }

    // Never leave ActiveLazyComponent pointing to a cached rejected React.lazy promise
    ActiveLazyComponent = buildLazyInstance();

    if (isChunkLoadError(lastError)) {
      const reloading = tryTriggerOneTimeChunkReload(chunkName);
      if (reloading) {
        // Hold Suspense fallback briefly while browser navigates to cache-busted URL
        return await new Promise<{ default: T }>(() => {});
      }
    }

    throw lastError;
  };

  const buildLazyInstance = (): React.LazyExoticComponent<T> => lazy(() => attemptImportWithRetries());

  ActiveLazyComponent = buildLazyInstance();

  const RetryableLazyWrapper: React.FC<React.ComponentProps<T>> = (props) => {
    // Always read the current non-poisoned lazy reference on render
    const CurrentLazy = ActiveLazyComponent;
    return React.createElement(CurrentLazy, props);
  };

  RetryableLazyWrapper.displayName = `LazyWithRetry(${chunkName})`;
  return RetryableLazyWrapper;
}
