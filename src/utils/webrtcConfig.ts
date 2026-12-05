import { auth } from '../firebase';
import { cachedApiFetchJson } from './apiClient';

/**
 * Shared WebRTC STUN/TURN client helper.
 * Fetches temporary Metered TURN credentials from /api/ice-servers with Firebase ID token auth,
 * falling back cleanly to free public Google STUN servers when TURN is unavailable.
 */

export const GOOGLE_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
];

export interface FetchIceServersResult {
  iceServers: RTCIceServer[];
  hasRelayServers: boolean;
  isFallback: boolean;
  missingEnvVars: string[];
  reason?: string;
  httpStatus?: number;
}

export function hasRelayIceServer(iceServers: RTCIceServer[]): boolean {
  if (!Array.isArray(iceServers)) return false;
  return iceServers.some((server) => {
    const urls = Array.isArray(server?.urls) ? server.urls : server?.urls ? [server.urls] : [];
    return urls.some((url) => /^turns?:/i.test(String(url).trim()));
  });
}

/**
 * Fetches ICE servers from GET /api/ice-servers for the signed-in user.
 * Always passes the Firebase ID token in the Authorization Bearer header.
 */
export async function fetchIceServersForCall(explicitIdToken?: string | null): Promise<FetchIceServersResult> {
  try {
    let idToken = (explicitIdToken || '').trim();
    if (!idToken && auth.currentUser) {
      idToken = await auth.currentUser.getIdToken();
    }

    if (!idToken) {
      return {
        iceServers: GOOGLE_STUN_SERVERS,
        hasRelayServers: false,
        isFallback: true,
        missingEnvVars: [],
        reason: 'User is not signed in to fetch TURN relay servers.',
      };
    }

    const uid = auth.currentUser?.uid || 'anon';
    const result = await cachedApiFetchJson<{
      iceServers?: RTCIceServer[];
      fallback?: boolean;
      missingEnvVars?: string[];
      reason?: string;
      error?: string;
    }>(`ice_servers:${uid}`, '/api/ice-servers', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: 'application/json'
      },
      ttlMs: 5 * 60 * 1000,
      shouldCache: (payload) => Array.isArray(payload?.iceServers) && payload.iceServers.length > 0
    });

    if (!result.ok) {
      const errMsg =
        typeof result.data?.error === 'string' && result.data.error
          ? result.data.error
          : `HTTP ${result.status}`;
      return {
        iceServers: GOOGLE_STUN_SERVERS,
        hasRelayServers: false,
        isFallback: true,
        missingEnvVars: [],
        reason: errMsg,
        httpStatus: result.status,
      };
    }

    const data = result.data || {};
    const servers =
      Array.isArray(data?.iceServers) && data.iceServers.length > 0
        ? data.iceServers
        : GOOGLE_STUN_SERVERS;
    const hasRelay = hasRelayIceServer(servers);
    const isFallback = Boolean(data?.fallback) || !hasRelay;

    return {
      iceServers: servers,
      hasRelayServers: hasRelay,
      isFallback,
      missingEnvVars: Array.isArray(data?.missingEnvVars) ? data.missingEnvVars : [],
      reason: typeof data?.reason === 'string' ? data.reason : undefined,
      httpStatus: result.status,
    };
  } catch {
    return {
      iceServers: GOOGLE_STUN_SERVERS,
      hasRelayServers: false,
      isFallback: true,
      missingEnvVars: [],
      reason: 'Network error while requesting /api/ice-servers.',
    };
  }
}

/**
 * Extracts the ICE candidate type ('host' | 'srflx' | 'prflx' | 'relay' | 'unknown')
 * across all browser implementations.
 */
export function extractIceCandidateInfo(candidate: RTCIceCandidate): {
  type: string;
  protocol: string;
  address: string;
  port: number | null;
} {
  const raw = candidate.candidate || '';
  const typeMatch = raw.match(/\btyp\s+([a-z]+)/i);
  const type = (candidate.type || typeMatch?.[1] || 'unknown').toLowerCase();
  const protocol = (candidate.protocol || 'udp').toLowerCase();
  const address = candidate.address || '';
  const port = typeof candidate.port === 'number' ? candidate.port : null;
  return { type, protocol, address, port };
}
