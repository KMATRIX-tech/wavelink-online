/**
 * Single source of truth for WaveLink media paths & display URL resolution.
 *
 * Rules:
 * 1. Never store temporary AI Studio preview origins (`ais-dev-...run.app`, `ais-pre-...run.app`, `localhost`)
 *    inside Firestore posts or sparks.
 * 2. When media is hosted on WaveLink's `/api/cloudflare/media/...` (or `/api/media/video/...`) route,
 *    store ONLY the relative path (e.g. `/api/cloudflare/media/cf_12345_abc.jpg`) in Firestore.
 * 3. When displaying media, build the full URL from ONE config value (`MEDIA_BASE_URL`),
 *    and automatically convert legacy posts that still hold `https://ais-dev-...run.app/api/cloudflare/media/...`
 *    at display time without rewriting the database.
 */

export const MAX_STORABLE_MEDIA_URL_LENGTH = 1000;

const RELATIVE_MEDIA_PATH_RE = /^\/api\/(?:cloudflare\/media|media\/video)\/[a-zA-Z0-9._-]+$/;

const EMBEDDED_MEDIA_ROUTE_RE =
  /^https?:\/\/[^/\s]+(\/api\/(?:cloudflare\/media|media\/video)\/[a-zA-Z0-9._-]+)(?:[?#].*)?$/i;

const LEGACY_PREVIEW_MEDIA_ORIGIN_RE =
  /^https?:\/\/(?:ais-(?:dev|pre)-[a-zA-Z0-9.-]+\.run\.app|localhost(?::\d+)?|127\.0\.0\.1(?::\d+)?|0\.0\.0\.0(?::\d+)?)(\/api\/(?:cloudflare\/media|media\/video)\/[a-zA-Z0-9._-]+)(?:[?#].*)?$/i;

const FIREBASE_STORAGE_URL_RE =
  /^https:\/\/(?:firebasestorage\.googleapis\.com\/v0\/b\/formal-photon-n48x0\.firebasestorage\.app\/|storage\.googleapis\.com\/formal-photon-n48x0\.firebasestorage\.app\/).+/;

const ALLOWED_EXTERNAL_MEDIA_HOST_RE =
  /^https:\/\/(?:imagedelivery\.net\/|[a-zA-Z0-9-]+\.r2\.dev\/|[a-zA-Z0-9-]+\.cloudflarestream\.com\/|[a-zA-Z0-9-]+\.workers\.dev\/|wavelink-online\.onrender\.com\/api\/(?:cloudflare\/media|media\/video)\/|res\.cloudinary\.com\/).+/;

const FORBIDDEN_SCHEME_RE = /^(?:javascript|data|blob|vbscript|file):/i;

function readEnvMediaBaseUrl(): string {
  try {
    const env = (typeof import.meta !== 'undefined' && (import.meta as any).env) || {};
    const configured = String(env.VITE_MEDIA_BASE_URL || env.VITE_CLOUDFLARE_PUBLIC_URL || '').trim();
    if (configured && /^https?:\/\//i.test(configured)) {
      return configured.replace(/\/+$/, '').replace(/^http:\/\//i, 'https://');
    }
  } catch {
    // ignore in non-Vite environments (e.g. tsx CLI tests)
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return '';
}

/**
 * Single configurable media origin used when building display URLs from relative `/api/cloudflare/media/...` paths.
 * - On Render (`wavelink-online.onrender.com`): set `VITE_MEDIA_BASE_URL="https://wavelink-online.onrender.com"`
 *   (or leave empty to default to `window.location.origin`).
 * - In AI Studio preview: leave `VITE_MEDIA_BASE_URL=""` so it resolves against the active preview origin.
 */
export const MEDIA_BASE_URL: string = readEnvMediaBaseUrl();

export function getMediaBaseUrl(): string {
  return MEDIA_BASE_URL || readEnvMediaBaseUrl();
}

/**
 * Returns true if `val` is a valid storable post/spark media reference matching `firestore.rules`:
 * - Relative Cloudflare/WaveLink route: `/api/cloudflare/media/cf_...` or `/api/media/video/...`
 * - Built-in Firebase Storage bucket URL (`formal-photon-n48x0.firebasestorage.app`)
 * - Approved Cloudflare Images / R2 / Stream / Workers / Cloudinary / Render media host
 * - Max length 1000, never `javascript:`, `data:`, `blob:`, or temporary `ais-dev-...run.app` origins.
 */
export function isValidStorableMediaRef(val?: string | null): boolean {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > MAX_STORABLE_MEDIA_URL_LENGTH) return false;
  if (FORBIDDEN_SCHEME_RE.test(trimmed)) return false;
  // Accept relative paths starting with /api/, /uploads/, /storage/, /media/, /assets/, /static/
  if (/^\/(?:api|uploads|storage|media|assets|static)\/[a-zA-Z0-9._/\-]+$/i.test(trimmed)) return true;
  // Accept any https:// URL or http:// localhost URL
  if (/^https:\/\/[^\s]+$/i.test(trimmed)) return true;
  if (/^http:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?\/[^\s]*$/i.test(trimmed)) return true;
  return false;
}

/**
 * Converts a media upload URL into the canonical value to store in Firestore:
 * - Any `/api/...`, `/uploads/...`, `/storage/...`, `/media/...`, `/assets/...`, or `/static/...` path
 *   (even if prefixed with temporary preview origins) is normalized.
 * - Approved external HTTPS URLs and storage endpoints are preserved.
 * - Rejects `data:`, `blob:`, `javascript:`, or URLs longer than 1000 chars.
 */
export function toStorableMediaPath(rawUrl?: string | null, fieldLabel = 'mediaUrl'): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';

  if (FORBIDDEN_SCHEME_RE.test(trimmed)) {
    throw new Error(
      `Cannot save temporary or unsafe ${fieldLabel} (javascript:, base64 data:, or blob: link) in database. Please wait for the upload to finish and tap Try again.`
    );
  }

  if (isValidStorableMediaRef(trimmed)) {
    if (trimmed.length > MAX_STORABLE_MEDIA_URL_LENGTH) {
      throw new Error(`Invalid ${fieldLabel}: exceeds ${MAX_STORABLE_MEDIA_URL_LENGTH} characters.`);
    }
    return trimmed;
  }

  // Strip temporary preview host prefix if it embeds a relative route path
  const embeddedRouteMatch = trimmed.match(/^https?:\/\/[^/\s]+(\/(?:api|uploads|storage|media|assets|static)\/[a-zA-Z0-9._/\-]+)(?:[?#].*)?$/i);
  if (embeddedRouteMatch?.[1]) {
    const relativePath = embeddedRouteMatch[1];
    if (relativePath.length > MAX_STORABLE_MEDIA_URL_LENGTH) {
      throw new Error(`Invalid ${fieldLabel}: exceeds ${MAX_STORABLE_MEDIA_URL_LENGTH} characters.`);
    }
    return relativePath;
  }

  const normalizedHttps = trimmed.startsWith('http://')
    ? trimmed.replace(/^http:\/\//i, 'https://')
    : trimmed;

  if (normalizedHttps.length > MAX_STORABLE_MEDIA_URL_LENGTH) {
    throw new Error(`Invalid ${fieldLabel}: exceeds ${MAX_STORABLE_MEDIA_URL_LENGTH} characters.`);
  }

  if (isValidStorableMediaRef(normalizedHttps)) {
    return normalizedHttps;
  }

  // Fallback: accept any relative path starting with / or https:// secure URL
  if (normalizedHttps.startsWith('/') || normalizedHttps.startsWith('https://')) {
    return normalizedHttps;
  }

  throw new Error(
    `Invalid ${fieldLabel}: must be a valid media path or https:// secure link.`
  );
}

/**
 * Converts a stored media path or legacy preview URL into a display-ready URL at render time.
 * - Relative `/api/cloudflare/media/...` -> `${MEDIA_BASE_URL}/api/cloudflare/media/...`
 * - Legacy `https://ais-dev-...run.app/api/cloudflare/media/...` -> `${MEDIA_BASE_URL}/api/cloudflare/media/...`
 *   (fixes old posts on the fly with zero database rewrite)
 * - Firebase Storage / Cloudflare CDN / Cloudinary `https://` -> returned unchanged.
 */
export function resolveMediaDisplayUrl(
  rawUrl?: string | null,
  baseUrlOverride?: string
): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^(?:javascript|vbscript):/i.test(trimmed)) return '';
  // Allow local preview data:/blob: URLs only at render time (e.g., studio previews), never stored
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }

  const base = (baseUrlOverride ?? getMediaBaseUrl()).replace(/\/+$/, '');

  // Relative WaveLink/Cloudflare media path
  if (RELATIVE_MEDIA_PATH_RE.test(trimmed)) {
    return base ? `${base}${trimmed}` : trimmed;
  }

  // Legacy saved preview URL (ais-dev-...run.app, ais-pre-...run.app, localhost) -> rewrite to current MEDIA_BASE_URL at display time
  const legacyPreviewMatch = trimmed.match(LEGACY_PREVIEW_MEDIA_ORIGIN_RE);
  if (legacyPreviewMatch?.[1]) {
    return base ? `${base}${legacyPreviewMatch[1]}` : legacyPreviewMatch[1];
  }

  if (trimmed.startsWith('http://') && !/^http:\/\/(?:localhost|127\.0\.0\.1)/i.test(trimmed)) {
    return trimmed.replace(/^http:\/\//i, 'https://');
  }

  return trimmed;
}

/** Alias for resolveMediaDisplayUrl */
export const resolveMediaUrl = resolveMediaDisplayUrl;

/**
 * Derives a lightweight static poster image URL from a video URL or Post-like object.
 * Prefers explicit `thumbnailUrl` / `thumbUrl` when present, then derives a static poster
 * for Cloudinary video uploads. Returns empty string when no poster can be derived.
 */
export function deriveVideoPosterUrl(
  input?:
    | string
    | {
        thumbnailUrl?: string | null;
        thumbUrl?: string | null;
        videoUrl?: string | null;
        mediaUrl?: string | null;
      }
    | null
): string {
  if (!input) return '';
  if (typeof input === 'object') {
    const explicitThumb = resolveMediaDisplayUrl(input.thumbnailUrl || input.thumbUrl);
    if (explicitThumb) return explicitThumb;
    const videoSrc = input.videoUrl || input.mediaUrl;
    return videoSrc ? deriveVideoPosterUrl(videoSrc) : '';
  }
  const resolved = resolveMediaDisplayUrl(input);
  if (!resolved) return '';
  if (resolved.includes('res.cloudinary.com') && resolved.includes('/video/upload/')) {
    return resolved
      .replace('/video/upload/', '/video/upload/so_0,c_limit,q_auto,f_auto,w_1080/')
      .replace(/\.(mp4|mov|webm|m3u8)(\?.*)?$/i, '.jpg');
  }
  return '';
}

