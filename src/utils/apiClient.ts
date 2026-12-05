/**
 * Centralized WaveLink HTTP client for Render / Backend API requests.
 *
 * - Attaches standard browser headers (`Accept`, `Accept-Language`, `X-Requested-With`,
 *   `X-WaveLink-Client`, and safe `User-Agent` / `X-Client-User-Agent`) so Cloudflare & Render
 *   proxies recognize legitimate human browser sessions.
 * - Uses `credentials: 'include'` exclusively for first-party / Render backend URLs so
 *   Cloudflare clearance cookies (`cf_clearance`, `__cf_bm`) are preserved across requests.
 * - Deduplicates concurrent in-flight requests and caches read responses with configurable TTL
 *   to prevent redundant bursts during React tab switches or re-renders.
 */

export interface ApiCacheEntry<T = unknown> {
  data: T;
  expiresAt: number;
}

const responseCache = new Map<string, ApiCacheEntry>();
const inFlightRequests = new Map<string, Promise<unknown>>();

export function getBrowserUserAgent(): string {
  if (typeof navigator !== 'undefined' && navigator.userAgent) {
    return navigator.userAgent;
  }
  return 'Mozilla/5.0 (compatible; WaveLinkWeb/1.0)';
}

export function getBrowserAcceptLanguage(): string {
  if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
      return navigator.languages.slice(0, 3).join(',');
    }
    if (navigator.language) {
      return navigator.language;
    }
  }
  return 'en-US,en;q=0.9';
}

/**
 * Returns true when `url` targets WaveLink's own origin or configured Render backend,
 * meaning `credentials: 'include'` is safe and preserves Cloudflare clearance cookies.
 */
export function isWaveLinkBackendUrl(url: string): boolean {
  const trimmed = String(url || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(
      trimmed,
      typeof window !== 'undefined' ? window.location.origin : 'https://wavelink-online.onrender.com'
    );
    if (typeof window !== 'undefined' && parsed.origin === window.location.origin) {
      return true;
    }
    if (parsed.hostname.endsWith('.onrender.com') || parsed.hostname.endsWith('.run.app')) {
      return true;
    }
    const envBase =
      (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_NOTIFY_API_URL) ||
      (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL) ||
      '';
    if (envBase) {
      const envOrigin = new URL(String(envBase)).origin;
      if (parsed.origin === envOrigin) return true;
    }
  } catch {
    // non-URL string
  }
  return false;
}

/**
 * Builds standard browser-like request headers for backend API calls.
 * Note: In browser contexts, the Fetch spec forbids JS from overriding the wire `User-Agent`
 * (the browser sends its genuine `User-Agent` automatically), while setting `'User-Agent'` on a
 * `Headers` object in non-browser/test environments works cleanly without throwing in browsers.
 */
export function buildStandardBrowserHeaders(
  baseHeaders?: HeadersInit,
  options?: { accept?: string }
): Headers {
  const headers = new Headers(baseHeaders);
  if (!headers.has('Accept')) {
    headers.set('Accept', options?.accept || 'application/json');
  }
  if (!headers.has('Accept-Language')) {
    headers.set('Accept-Language', getBrowserAcceptLanguage());
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (!headers.has('X-WaveLink-Client')) {
    headers.set('X-WaveLink-Client', 'WaveLink-Web/1.0');
  }
  // Safe attempt to set User-Agent (effective in Node/SSR/polyfills; silently ignored by browser Fetch spec)
  try {
    if (!headers.has('User-Agent')) {
      headers.set('User-Agent', getBrowserUserAgent());
    }
  } catch {
    // ignore if strict runtime rejects forbidden header assignment
  }
  return headers;
}

/**
 * Detects whether an HTTP response was intercepted by a Cloudflare "Verify you are human" / Turnstile challenge.
 */
export function isCloudflareChallengeResponse(resp: Response | null | undefined, bodyText = ''): boolean {
  if (!resp) return false;
  const cfMitigated = resp.headers?.get?.('cf-mitigated') || '';
  if (cfMitigated.toLowerCase().includes('challenge')) return true;
  if (resp.status === 403 || resp.status === 429 || resp.status === 503) {
    const contentType = (resp.headers?.get?.('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') && bodyText) {
      return /verify you are human|just a moment|cf-challenge|challenge-platform|__cf_chl/i.test(bodyText);
    }
  }
  return false;
}

/**
 * Safe JSON reader that gracefully detects Cloudflare HTML challenge responses instead of
 * throwing a cryptic JSON SyntaxError.
 */
export async function safeReadApiJson<T = Record<string, any>>(resp: Response): Promise<T> {
  const rawText = await resp.text().catch(() => '');
  if (isCloudflareChallengeResponse(resp, rawText)) {
    return {
      success: false,
      ok: false,
      cloudflareChallenged: true,
      error: 'Cloudflare security check paused this request. Wait a moment and try again.'
    } as unknown as T;
  }
  if (!rawText) return {} as T;
  try {
    return JSON.parse(rawText) as T;
  } catch {
    return {} as T;
  }
}

export interface ApiFetchOptions extends RequestInit {
  accept?: string;
}

/**
 * Standard `fetch()` wrapper for WaveLink / Render backend APIs.
 * Automatically attaches standard browser headers and `credentials: 'include'` on backend URLs.
 */
export async function apiFetch(input: string, init: ApiFetchOptions = {}): Promise<Response> {
  const { accept, headers: rawHeaders, credentials, ...rest } = init;
  const headers = buildStandardBrowserHeaders(rawHeaders, { accept });
  const resolvedCredentials: RequestCredentials =
    credentials || (isWaveLinkBackendUrl(input) ? 'include' : 'same-origin');

  return fetch(input, {
    ...rest,
    headers,
    credentials: resolvedCredentials
  });
}

export interface CachedApiJsonOptions extends ApiFetchOptions {
  ttlMs?: number;
  forceRefresh?: boolean;
  dedupeInFlight?: boolean;
  shouldCache?: (data: any, resp: Response) => boolean;
}

/**
 * Performs an HTTP JSON request with:
 * - Client-side TTL cache (`responseCache`) so tab switches do not fire duplicate Render requests
 * - In-flight promise deduplication (`inFlightRequests`) so concurrent callers share 1 HTTP request
 * - Standard browser headers + `credentials: 'include'` + Cloudflare challenge protection
 */
export async function cachedApiFetchJson<T = any>(
  cacheKey: string,
  url: string,
  options: CachedApiJsonOptions = {}
): Promise<{ ok: boolean; status: number; data: T; fromCache: boolean }> {
  const {
    ttlMs = 60_000,
    forceRefresh = false,
    dedupeInFlight = true,
    shouldCache,
    ...fetchOptions
  } = options;

  const now = Date.now();
  if (!forceRefresh && ttlMs > 0) {
    const cached = responseCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return {
        ok: true,
        status: 200,
        data: cached.data as T,
        fromCache: true
      };
    }
  }

  if (dedupeInFlight && inFlightRequests.has(cacheKey)) {
    return (await inFlightRequests.get(cacheKey)) as {
      ok: boolean;
      status: number;
      data: T;
      fromCache: boolean;
    };
  }

  const runPromise = (async () => {
    const resp = await apiFetch(url, fetchOptions);
    const data = await safeReadApiJson<T>(resp);
    const canCache =
      resp.ok &&
      ttlMs > 0 &&
      !(data as any)?.cloudflareChallenged &&
      (shouldCache ? shouldCache(data, resp) : true);

    if (canCache) {
      responseCache.set(cacheKey, {
        data,
        expiresAt: Date.now() + ttlMs
      });
    }

    return {
      ok: resp.ok,
      status: resp.status,
      data,
      fromCache: false
    };
  })();

  if (dedupeInFlight) {
    inFlightRequests.set(cacheKey, runPromise);
  }

  try {
    return await runPromise;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

/**
 * Invalidates cached API responses matching an exact key or prefix (e.g. after mutations).
 */
export function invalidateApiCache(keyOrPrefix?: string): void {
  if (!keyOrPrefix) {
    responseCache.clear();
    registeredSessionTimestamps.clear();
    return;
  }
  for (const key of Array.from(responseCache.keys())) {
    if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) {
      responseCache.delete(key);
    }
  }
}

const registeredSessionTimestamps = new Map<string, number>();
const inFlightSessionRegistrations = new Map<string, Promise<boolean>>();
const SESSION_REGISTER_DEDUPE_MS = 30 * 60 * 1000;

/**
 * Deduplicates `/api/security/sessions/register` calls per `uid:deviceId` within a 30-minute window
 * so profile syncs and Security Center mounts do not trigger redundant backend traffic.
 */
export async function registerDeviceSessionOnce(
  uid: string,
  headers: HeadersInit,
  payload: Record<string, unknown>,
  options?: { force?: boolean }
): Promise<boolean> {
  const deviceId = String(payload?.deviceId || 'default').trim();
  const dedupeKey = `${uid}:${deviceId}`;
  const force = Boolean(options?.force);

  if (!force) {
    const lastRegisteredAt = registeredSessionTimestamps.get(dedupeKey) || 0;
    if (lastRegisteredAt && Date.now() - lastRegisteredAt < SESSION_REGISTER_DEDUPE_MS) {
      return true;
    }
    if (inFlightSessionRegistrations.has(dedupeKey)) {
      return (await inFlightSessionRegistrations.get(dedupeKey)) || false;
    }
  }

  const run = (async () => {
    try {
      const resp = await apiFetch('/api/security/sessions/register', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
      });
      if (resp.ok) {
        registeredSessionTimestamps.set(dedupeKey, Date.now());
      }
      return resp.ok;
    } catch {
      return false;
    } finally {
      if (!force) {
        inFlightSessionRegistrations.delete(dedupeKey);
      }
    }
  })();

  if (!force) {
    inFlightSessionRegistrations.set(dedupeKey, run);
  }
  return run;
}

