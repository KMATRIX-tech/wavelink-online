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
 * - Enforces a strict rate limit (max API requests per minute) and session reload guard
 *   to prevent Cloudflare bot-detection challenge loops.
 */

export interface ApiCacheEntry<T = unknown> {
  data: T;
  expiresAt: number;
}

const responseCache = new Map<string, ApiCacheEntry>();
const inFlightRequests = new Map<string, Promise<unknown>>();

// Request Rate Limiting: max 90 API requests per 60 seconds per session
const API_RATE_LIMIT_WINDOW_MS = 60_000;
const API_MAX_REQUESTS_PER_WINDOW = 90;
const apiRequestTimestamps: number[] = [];

export function checkAndRecordApiRateLimit(): boolean {
  if (typeof window === 'undefined') return true;
  const now = Date.now();
  while (apiRequestTimestamps.length > 0 && now - apiRequestTimestamps[0] > API_RATE_LIMIT_WINDOW_MS) {
    apiRequestTimestamps.shift();
  }
  if (apiRequestTimestamps.length >= API_MAX_REQUESTS_PER_WINDOW) {
    console.warn('[WaveLink RateLimiter] Max API request rate reached (90/min). Throttling non-essential request.');
    return false;
  }
  apiRequestTimestamps.push(now);
  return true;
}

const SESSION_RELOAD_COUNTER_KEY = 'wavelink_session_reload_count_v1';
const MAX_SESSION_AUTO_RELOADS = 1;

/**
 * Checks whether the browser is permitted to perform an automatic reload/refresh in this session.
 * Enforces at most 1 automatic reload per session to prevent Cloudflare bot-detection loops.
 */
export function canPerformAutomaticReload(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const rawCount = sessionStorage.getItem(SESSION_RELOAD_COUNTER_KEY);
    const count = rawCount ? Number(rawCount) || 0 : 0;
    return count < MAX_SESSION_AUTO_RELOADS;
  } catch {
    return false;
  }
}

export function recordAutomaticReloadPerformed(): void {
  if (typeof window === 'undefined') return;
  try {
    const rawCount = sessionStorage.getItem(SESSION_RELOAD_COUNTER_KEY);
    const count = rawCount ? Number(rawCount) || 0 : 0;
    sessionStorage.setItem(SESSION_RELOAD_COUNTER_KEY, String(count + 1));
  } catch {
    // ignore
  }
}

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
  skipRateLimit?: boolean;
  skipRetry?: boolean;
}

const recentLoggedErrors = new Map<string, number>();

export function shouldSendFailureLog(key: string): boolean {
  const now = Date.now();
  const prev = recentLoggedErrors.get(key) || 0;
  if (now - prev < 30_000) return false;
  recentLoggedErrors.set(key, now);
  return true;
}

function isLikelyCloudflareChallengeHeader(resp: Response): boolean {
  const cfMitigated = (resp.headers?.get?.('cf-mitigated') || '').toLowerCase();
  if (cfMitigated.includes('challenge')) return true;
  const contentType = (resp.headers?.get?.('content-type') || '').toLowerCase();
  // Cloudflare challenge / Waiting Room pages return text/html with 403/429/503
  if ((resp.status === 403 || resp.status === 429 || resp.status === 503) && contentType.includes('text/html')) {
    return true;
  }
  return false;
}

/**
 * Standard `fetch()` wrapper for WaveLink / Render backend APIs.
 * Automatically attaches standard browser headers, `credentials: 'include'`,
 * and rate-limiting / exponential backoff on genuine transient errors (never retrying Cloudflare challenges).
 */
export async function apiFetch(input: string, init: ApiFetchOptions = {}): Promise<Response> {
  const { accept, headers: rawHeaders, credentials, skipRateLimit, skipRetry, ...rest } = init;

  if (!skipRateLimit && !checkAndRecordApiRateLimit()) {
    // If rate-limited, return a synthetic 429 response rather than spamming Render/Cloudflare
    return new Response(JSON.stringify({ ok: false, error: 'Rate limit reached. Please wait a moment.' }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const headers = buildStandardBrowserHeaders(rawHeaders, { accept });
  const resolvedCredentials: RequestCredentials =
    credentials || (isWaveLinkBackendUrl(input) ? 'include' : 'same-origin');

  let attempt = 0;
  const maxRetries = skipRetry ? 0 : 2;
  let lastResp: Response | null = null;

  while (attempt <= maxRetries) {
    attempt += 1;
    try {
      const resp = await fetch(input, {
        ...rest,
        headers,
        credentials: resolvedCredentials
      });
      lastResp = resp;

      // Never retry Cloudflare challenge pages (503/403/429 HTML or cf-mitigated)
      if (isLikelyCloudflareChallengeHeader(resp)) {
        return resp;
      }

      // Retry only genuine transient Render wake-up errors (502, 504, or non-HTML 503) with exponential backoff
      if ((resp.status === 502 || resp.status === 503 || resp.status === 504) && attempt <= maxRetries) {
        const backoffMs = Math.min(1000 * Math.pow(2, attempt - 1), 6000);
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }
      return resp;
    } catch (err) {
      if (attempt <= maxRetries) {
        const backoffMs = Math.min(1000 * Math.pow(2, attempt - 1), 6000);
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }
      throw err;
    }
  }

  return lastResp || new Response(null, { status: 504, statusText: 'Gateway Timeout' });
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

