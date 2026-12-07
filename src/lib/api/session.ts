import { invoke, isTauri } from '@tauri-apps/api/core';
import { getServer } from './server';
import { createSession, type Transport } from './sessionCore';
import { httpTransport, sameSite, tauriTransport } from './transports';

/**
 * Who is signed in, for both builds (the rules are in docs/AUTH_CLIENTS.md).
 *
 * - The access token (10 minutes) is kept in memory, refreshed on demand with one refresh at a time, and never written
 *   to any storage.
 * - Tauri app: the refresh token lives in the OS keyring and is handled in Rust (`auth_*` commands); this process
 *   only ever receives access tokens.
 * - Web build on the same site as the server: the refresh token is an HttpOnly cookie. A reload asks the server for a
 *   new access token with it.
 * - Web build on another site (the server picker): the refresh token is held in memory only, so a reload signs out.
 */

const HINT = 'delta.session';

/** Remembers *which server* has a cookie session, so a reload knows whether to ask. Contains no secret. */
const hint = {
  get() {
    try {
      return localStorage.getItem(HINT);
    } catch {
      return null;
    }
  },
  set(server: string) {
    try {
      localStorage.setItem(HINT, server);
    } catch {
      /* private mode: the next reload starts signed out */
    }
  },
  clear() {
    try {
      localStorage.removeItem(HINT);
    } catch {
      /* nothing to clear */
    }
  },
};

const transports = new Map<string, Transport>();

/** Which kind of session a server gets in this build. One transport per server: the web token transport holds state. */
export function transportFor(server: string): Transport {
  let t = transports.get(server);
  if (!t) {
    t = isTauri()
      ? tauriTransport(server, invoke)
      : httpTransport(server, typeof location !== 'undefined' && sameSite(location.origin, server) ? 'cookie' : 'token');
    transports.set(server, t);
  }
  return t;
}

/** `false` when signing in here lasts only until the page is reloaded (web build, server on another site). */
export const staysSignedIn = (server = getServer()) => transportFor(server).persistent;

const session = createSession({ server: getServer, transport: transportFor, hint });

export const { signIn, signOut, accessToken, authFetch, retryToken, hasSession } = session;
/** Forget the session here without calling the server, for when the server has already said it is over. */
export const endSession = session.end;
/** Runs when the session ends for any reason (signed out, refused refresh). The socket and caches listen. */
export const onSessionEnd = session.onEnd;

/** Older builds left a long-lived token in `localStorage` or in a sealed IndexedDB copy. Neither is read any more. */
function purgeOldWebTokens() {
  try {
    localStorage.removeItem('token');
  } catch {
    /* no storage */
  }
  try {
    indexedDB?.deleteDatabase('delta-session');
  } catch {
    /* no IndexedDB */
  }
}

let ready: Promise<void> | undefined;

/** Pick up a sign-in that survives reloads (cookie or keyring). Awaited before the first route loads. */
export function initSession(): Promise<void> {
  return (ready ??= (async () => {
    if (!isTauri()) purgeOldWebTokens();
    await session.init();
  })());
}
