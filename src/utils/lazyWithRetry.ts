import React, { ComponentType, lazy } from 'react';

export const CHUNK_RELOAD_SESSION_KEY = 'wavelink_chunk_retry_reloaded_v1';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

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

/**
 * Clears all browser Cache Storage buckets (caches.keys()) and nudges the PWA service worker
 * to check for updates while leaving OneSignal's isolated push subscription intact.
 */
export async function clearOutdatedBrowserCaches(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if ('caches' in window && window.caches) {
      const cacheKeys = await window.caches.keys();
      await Promise.all(
        cacheKeys.map((key) => window.caches.delete(key).catch(() => false))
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
 * Unregisters stale PWA service workers (keeping OneSignalSDKWorker separate),
 * clears all browser caches & session state, and reloads cleanly to `/`.
 */
export async function unregisterStaleServiceWorkersAndResetToRoot(): Promise<void> {
  if (typeof window === 'undefined') return;

  try {
    sessionStorage.clear();
    localStorage.removeItem('wavelink_last_active_tab');
    localStorage.removeItem('wavelink_last_chat_target');
    localStorage.removeItem('wavelink_last_chat_channel');
  } catch {
    // ignore storage errors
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
          // Keep OneSignalSDKWorker separate unless its scope is root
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
      await Promise.all(keys.map((k) => window.caches.delete(k).catch(() => false)));
    }
  } catch (err) {
    console.warn('[WaveLink Reset] Cache clear notice:', err);
  }

  window.location.replace('/');
}

/**
 * Checks whether we are allowed to trigger a one-time automatic page reload for a stale chunk.
 * Guarded by sessionStorage so it NEVER enters an infinite reload loop.
 */
export function tryTriggerOneTimeChunkReload(chunkName = 'module'): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const rawFlag = sessionStorage.getItem(CHUNK_RELOAD_SESSION_KEY);
    if (rawFlag) {
      const prevTs = Number(rawFlag) || 0;
      // If we already reloaded recently in this session, do not reload again
      if (prevTs > 0) {
        return false;
      }
    }
    sessionStorage.setItem(CHUNK_RELOAD_SESSION_KEY, String(Date.now()));
  } catch {
    // If sessionStorage is blocked in private mode, avoid automatic reload loop
    return false;
  }

  console.warn(
    `[WaveLink lazyWithRetry] Stale chunk detected while loading "${chunkName}". Clearing caches and reloading once...`
  );

  void clearOutdatedBrowserCaches().finally(() => {
    window.location.reload();
  });
  return true;
}

/**
 * Clears the one-time reload guard once a lazy route chunk loads and mounts cleanly
 * (after the cooldown window), so future deployments in the same tab session can also recover.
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
 * Wraps React.lazy(...) with automatic cache cleanup, in-place retry, and one-time guarded page reload
 * when a dynamic chunk import fails after a deployment.
 * Also resets the lazy initializer on rejection so tapping "Try again" in ErrorBoundary
 * re-fetches and re-renders the active tab directly instead of hitting a permanently poisoned React.lazy promise.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  chunkName = 'route'
): ComponentType<React.ComponentProps<T>> {
  let ActiveLazyComponent: React.LazyExoticComponent<T>;

  const buildLazyInstance = (): React.LazyExoticComponent<T> =>
    lazy(async () => {
      try {
        const mod = await importer();
        clearChunkReloadGuardAfterSuccess();
        return mod;
      } catch (firstError) {
        console.warn(
          `[WaveLink lazyWithRetry] Initial import failed for "${chunkName}":`,
          firstError
        );

        // Step 1: Clear outdated browser caches and retry the dynamic import once in-place
        await clearOutdatedBrowserCaches();
        await new Promise((resolve) => setTimeout(resolve, 250));

        try {
          const retryMod = await importer();
          clearChunkReloadGuardAfterSuccess();
          return retryMod;
        } catch (secondError) {
          // Swap to a fresh lazy instance so a subsequent "Try again" tap in ErrorBoundary
          // will re-run importer() instead of reading React.lazy's cached rejection
          ActiveLazyComponent = buildLazyInstance();

          // Step 2: If this is a ChunkLoadError / failed dynamic module fetch, trigger a one-time reload
          if (isChunkLoadError(secondError) || isChunkLoadError(firstError)) {
            const reloading = tryTriggerOneTimeChunkReload(chunkName);
            if (reloading) {
              // Keep Suspense fallback visible while the browser reloads
              return await new Promise<{ default: T }>(() => {});
            }
          }

          throw secondError;
        }
      }
    });

  ActiveLazyComponent = buildLazyInstance();

  const RetryableLazyWrapper: React.FC<React.ComponentProps<T>> = (props) => {
    const CurrentLazy = ActiveLazyComponent;
    return React.createElement(CurrentLazy, props);
  };

  RetryableLazyWrapper.displayName = `LazyWithRetry(${chunkName})`;
  return RetryableLazyWrapper;
}
