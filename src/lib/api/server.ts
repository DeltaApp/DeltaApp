import { writable } from 'svelte/store';

/** The server this build talks to unless the person picks another one on the sign-in screen. */
export const DEFAULT_SERVER = 'https://api.deltaapp.net';

const KEY = 'server';

/** Servers this build may talk to: the default plus origins listed in DELTA_SERVERS at build time. */
export const ALLOWED_SERVERS: string[] = [
  DEFAULT_SERVER,
  ...(typeof __DELTA_SERVERS__ === 'string' ? __DELTA_SERVERS__ : '').split(/\s+/).filter(Boolean),
]
  .map((s) => normalizeServer(s))
  .filter((s): s is string => !!s);

export const isAllowed = (base: string) => ALLOWED_SERVERS.includes(base);

/** What a server may say about itself. Every field is optional; see `loadServerInfo`. */
export interface ServerInfo {
  /** Display name of the service, e.g. "Delta". Falls back to the host name. */
  name: string;
  gif: {
    /** false hides the GIF button. Unknown counts as available. */
    enabled: boolean;
    /** Name of the upstream provider, shown as "GIFs by …" only when the server states it. */
    provider?: string;
    /** Path of the GIF search endpoint on this server. */
    endpoint: string;
  };
}

/** Normalise user input to an origin-only base URL, or undefined if it is not a usable http(s) URL. */
export function normalizeServer(input: string): string | undefined {
  let raw = input.trim();
  if (!raw) return undefined;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    if (url.username || url.password || !url.hostname) return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

/** True for plain-http servers that are not on this machine: the connection would be readable. */
export function isInsecure(base: string): boolean {
  try {
    const url = new URL(base);
    return url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

export function getServer(): string {
  try {
    const saved = localStorage.getItem(KEY);
    const base = saved && normalizeServer(saved);
    return base && isAllowed(base) ? base : DEFAULT_SERVER;
  } catch {
    return DEFAULT_SERVER;
  }
}

/** Remember the server (or forget it, when given the default). Returns the normalised URL. */
export function setServer(input: string): string | undefined {
  const base = normalizeServer(input);
  if (!base || !isAllowed(base)) return undefined;
  try {
    if (base === DEFAULT_SERVER) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, base);
  } catch {
    /* storage unavailable: the choice lasts until reload */
  }
  return base;
}

/** The API version this client speaks. The server answers unversioned paths too, but its spec asks clients to send the prefix. */
export const API_PREFIX = '/v1';

/** `path` may already carry the prefix (the server's `gif.endpoint` does): it is never added twice. */
export const versioned = (path: string) => {
  const p = path.startsWith('/') ? path : `/${path}`;
  return p === API_PREFIX || p.startsWith(`${API_PREFIX}/`) ? p : `${API_PREFIX}${p}`;
};

export const apiUrl = (path: string) => `${getServer()}${versioned(path)}`;

/** WebSocket endpoint: the API origin with the websocket scheme, at `/ws` (http -> ws, https -> wss). */
export const wsUrl = () => `${getServer().replace(/^http/, 'ws')}${API_PREFIX}/ws`;

const fallback = (base: string): ServerInfo => ({
  name: new URL(base).hostname,
  gif: { enabled: true, endpoint: `${API_PREFIX}/gif` },
});

export const serverInfo = writable<ServerInfo>(fallback(DEFAULT_SERVER));

/**
 * Ask the server to describe itself with `GET /info`:
 *   { "name": "My Server", "gif": { "enabled": true, "provider": "Tenor", "endpoint": "/v1/gif" } }
 * Servers without that route (or with a different shape) just get sensible defaults.
 */
export async function loadServerInfo(base = getServer()): Promise<ServerInfo> {
  const info = fallback(base);
  try {
    const res = await fetch(`${base}${API_PREFIX}/info`, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const body = await res.json();
      if (typeof body?.name === 'string' && body.name.trim())
        info.name = body.name.trim().slice(0, 40);
      const gif = body?.gif;
      if (gif && typeof gif === 'object') {
        if (gif.enabled === false) info.gif.enabled = false;
        if (typeof gif.provider === 'string' && gif.provider.trim())
          info.gif.provider = gif.provider.trim().slice(0, 40);
        // relative paths only: the server may not redirect GIF traffic to another host
        if (typeof gif.endpoint === 'string' && /^\/[\w\-./]*$/.test(gif.endpoint))
          info.gif.endpoint = gif.endpoint;
      }
    }
  } catch {
    /* no /info, offline or blocked: defaults stand */
  }
  if (base === getServer()) serverInfo.set(info);
  return info;
}
