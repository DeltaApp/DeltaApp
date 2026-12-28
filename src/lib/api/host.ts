import { writable } from 'svelte/store';
import { limited } from './shape';

/** Delta's own server. Builds for others name theirs in DELTA_SERVERS. */
export const OFFICIAL_SERVER = 'https://api.deltaapp.net';

const KEY = 'server';
const HOME = 'delta:home';

const stored = {
  get(key: string) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  /** Whether it was kept: a browser can refuse to store anything for a site. */
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
};

/** The servers of this build, the first one is where people start. `self`: the server this web app is served next to. */
function builtIn(): string[] {
  const listed = (typeof __DELTA_SERVERS__ === 'string' ? __DELTA_SERVERS__ : '').split(/\s+/);
  // as it is: `normalizeServer` would refuse an IPv6 address
  if (listed.includes('self') && typeof location !== 'undefined') return [location.origin];
  return unique([...listed.filter((s) => s !== 'self'), OFFICIAL_SERVER]);
}

const unique = (list: string[]) => [
  ...new Set(list.map(normalizeServer).filter((s): s is string => !!s)),
];

const BUILT_IN = builtIn();

/**
 * The servers this page may talk to. In the app Rust keeps the list (src-tauri/src/servers.rs) and writes it into every page,
 * next to the policy that enforces it. On the web it is what the build says.
 */
const fromRust =
  typeof document === 'undefined'
    ? undefined
    : document.querySelector<HTMLMetaElement>('meta[name="delta-servers"]')?.content;
export const ALLOWED_SERVERS: string[] =
  fromRust === undefined ? BUILT_IN : unique(fromRust.split(' '));

/** The server this build talks to unless the person picks another one on the sign-in screen. */
export const DEFAULT_SERVER = ALLOWED_SERVERS[0];

export const isAllowed = (base: string) => ALLOWED_SERVERS.includes(base);
export const isBuiltIn = (base: string) => BUILT_IN.includes(base);

/** What a server may say about itself. Every field is optional; see `loadServerInfo`. */
export interface ServerInfo {
  /** Display name of the service, e.g. "Delta". Falls back to the host name. */
  name: string;
  /** who may create an account; servers that don't say take everybody */
  registration: 'open' | 'invite' | 'closed';
  /** why signing in can't work right now: nobody answers, or the server is too new for this app */
  trouble?: 'unreachable' | 'too_new';
  gif: {
    /** false hides the GIF button. Unknown counts as available. */
    enabled: boolean;
    /** Name of the upstream provider, shown as "GIFs by …" only when the server states it. */
    provider?: string;
    /** Path of the GIF search endpoint on this server. */
    endpoint: string;
  };
}

/** Normalise user input to an origin-only base URL, or undefined if it is not a usable http(s) URL. The same rule as `origin_of` in Rust. */
export function normalizeServer(input: string): string | undefined {
  let raw = input.trim();
  if (!raw) return undefined;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    // `example.org.` is `example.org`, and one server must not have two names here
    url.hostname = url.hostname.replace(/\.$/, '');
    // browsers let other characters pass, some of which mean something in a policy
    if (url.username || url.password || !/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(url.hostname))
      return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

/** The server we know under this address: its own, or the domain above it (`example.org` for `chat.example.org`). */
export function findKnown(base: string): string | undefined {
  if (isAllowed(base)) return base;
  const { protocol, host } = new URL(base);
  if (!host.includes('.')) return undefined;
  return ALLOWED_SERVERS.find(
    (s) => new URL(s).protocol === protocol && new URL(s).host.endsWith(`.${host}`),
  );
}

/** The code in an invite link (`https://chat.example.org/#invite=K7QF-2MHT-9XWA`), or nothing. */
export function inviteIn(link: string): string {
  try {
    return /#invite=([\w -]{1,64})$/.exec(decodeURIComponent(link.trim()))?.[1] ?? '';
  } catch {
    return '';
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

/** A page belongs to one server from start to end: all it holds in memory is about that one, so another one needs a new page. */
const server = (() => {
  const saved = normalizeServer(stored.get(KEY) ?? '');
  // the dev server's pages have no policy and no list from Rust: the choice alone counts there
  return saved && (isAllowed(saved) || import.meta.env?.DEV) ? saved : DEFAULT_SERVER;
})();
export const getServer = () => server;

/**
 * Leave for a page that belongs to `base`, with `invite` filled in on its sign-up form. False when the browser stores nothing
 * for this site: the next page would be about the same server again. `to`: the page to show there, after signing in if need be.
 */
export function switchServer(base: string, invite = '', to = ''): boolean {
  if (!stored.set(KEY, base)) return false;
  if (to) {
    location.assign(`/?to=${encodeURIComponent(to)}`);
    return true;
  }
  if (invite) location.hash = `invite=${invite}`;
  // the page to go on to after signing in (`?to=`) is one of the server before
  if (location.pathname === '/' && !location.search) location.reload();
  else location.assign(`/${location.hash}`);
  return true;
}

/**
 * The key for a stored value that belongs to one server only, as two servers can have users, channels and guilds with the same
 * id. The server in use when these names came in keeps the plain ones: what older builds stored is about that one.
 */
let home = stored.get(HOME);
if (!home) stored.set(HOME, (home = server));
export const scoped = (key: string, base = server) => (base === home ? key : `${key}@${base}`);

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

/** Where links that people share lead. Delta's own web app has a domain of its own, everyone else has both on one. */
export const webAddress = () => (server === OFFICIAL_SERVER ? 'https://deltaapp.net' : server);

const fallback = (base: string): ServerInfo => ({
  name: new URL(base).hostname,
  registration: 'open',
  gif: { enabled: true, endpoint: `${API_PREFIX}/gif` },
});

export const serverInfo = writable<ServerInfo>(fallback(server));

const NAMES = 'delta:server-names';
/** What each server called itself the last time we asked, for the list to pick from. */
export function serverNames(): Record<string, string> {
  try {
    const v = JSON.parse(stored.get(NAMES) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/**
 * Ask the server to describe itself with `GET /info`:
 *   { "name": "My Server", "registration": "open", "gif": { "enabled": true, "provider": "Tenor", "endpoint": "/v1/gif" } }
 * Servers without that route (or with a different shape) just get sensible defaults.
 */
export async function loadServerInfo(): Promise<ServerInfo> {
  // without the characters that turn or hide what is written next to them, such as the host
  const label = (text: unknown) =>
    typeof text === 'string'
      ? text
          .replace(/[\p{Cc}\p{Cf}]/gu, '')
          .trim()
          .slice(0, 40)
      : '';
  const info = fallback(server);
  try {
    const res = await fetch(`${server}${API_PREFIX}/info`, { signal: AbortSignal.timeout(4000) });
    const body = res.ok
      ? await limited(res)
          .json()
          .catch(() => undefined)
      : undefined;
    // the host stands next to the name, which must not be taken for one: `api.deltaapp.net · evil.example`
    const name = label(body?.name);
    if (name && !/[\p{L}\p{N}-][.\u3002\uFF0E\uFF61][\p{L}\p{N}-]/u.test(name)) {
      info.name = name;
      stored.set(NAMES, JSON.stringify({ ...serverNames(), [server]: info.name }));
    }
    if (body?.registration === 'invite' || body?.registration === 'closed')
      info.registration = body.registration;
    if (Array.isArray(body?.api?.supported) && !body.api.supported.includes(API_PREFIX.slice(1)))
      info.trouble = 'too_new';
    const gif = body?.gif;
    if (gif && typeof gif === 'object') {
      if (gif.enabled === false) info.gif.enabled = false;
      if (label(gif.provider)) info.gif.provider = label(gif.provider);
      // relative paths only: the server may not redirect GIF traffic to another host
      if (typeof gif.endpoint === 'string' && /^\/[\w\-./]*$/.test(gif.endpoint))
        info.gif.endpoint = gif.endpoint;
    }
  } catch {
    info.trouble = 'unreachable';
  }
  serverInfo.set(info);
  return info;
}
