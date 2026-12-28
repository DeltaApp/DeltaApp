import { invoke, isTauri } from '@tauri-apps/api/core';
import { getServer, scoped } from './host';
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

const HINT = scoped('delta.session');

const remember = (key: string) => ({
  get() {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(server: string) {
    try {
      localStorage.setItem(key, server);
    } catch {
      /* private mode: the next reload starts signed out */
    }
  },
  clear() {
    try {
      localStorage.removeItem(key);
    } catch {
      /* nothing to clear */
    }
  },
});
/** Remembers *which server* has a cookie session, so a reload knows whether to ask. Contains no secret. */
const hint = remember(HINT);

const transports = new Map<string, Transport>();

/** Which kind of session a server gets in this build. One transport per server: the web token transport holds state. */
export function transportFor(server: string): Transport {
  let t = transports.get(server);
  if (!t) {
    t = isTauri()
      ? tauriTransport(server, invoke)
      : httpTransport(
          server,
          typeof location !== 'undefined' && sameSite(location.origin, server) ? 'cookie' : 'token',
        );
    transports.set(server, t);
  }
  return t;
}

/** `false` when signing in here lasts only until the page is reloaded (web build, server on another site). */
export const staysSignedIn = (server = getServer()) => transportFor(server).persistent;

/** `delta.sign-out` is not scoped: it lists servers, and a page about any of them tells them all */
const owed = remember('delta.sign-out');

function lock<T>(server: string, f: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks as LockManager | undefined;
  if (!locks) return f(); // pages that are served over plain http don't have them
  return new Promise((done, failed) => {
    let started = false;
    const run = () => {
      started = true;
      return f().then(done, failed);
    };
    // a browser that keeps nothing for this site refuses locks as well
    locks.request(`delta.sign-out ${server}`, run).catch(() => (started ? undefined : run()));
  });
}

const session = createSession({ server: getServer, transport: transportFor, hint, owed, lock });

export const { signIn, signOut, signOutOwed, accessToken, authFetch, retryToken, hasSession } =
  session;
/** Forget the session here without calling the server, for when the server has already said it is over. */
export const endSession = session.end;
/** Runs when the session ends for any reason (signed out, refused refresh). The socket and caches listen. */
export const onSessionEnd = session.onEnd;

/** What the browser keeps about the account: where it was, what it had not read, its emoji. Not for the next one here. */
export function forgetAccount(server = getServer()) {
  try {
    for (const key of ['delta:unread', 'delta:unread-user', 'delta:last-channel'])
      localStorage.removeItem(scoped(key, server));
    if (server === getServer()) localStorage.removeItem('delta:recent-emoji');
  } catch {
    /* no storage */
  }
}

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
    // before `init`, which can find out that the session is over. Not when somebody else has signed in: it is theirs by then
    onSessionEnd((why) => why !== 'replaced' && forgetAccount());
    // the page was closed while it signed out, before it got to this
    if (owed.get()?.split(' ').includes(getServer())) {
      hint.clear();
      forgetAccount();
    }
    if (!isTauri()) {
      purgeOldWebTokens();
      // signed out in another tab: this one shared its session, and would go on showing messages
      const signedOut = () => !hint.get() && staysSignedIn() && endSession('signed-out');
      window.addEventListener('storage', (e) => e.key === HINT && signedOut());
      // Back can bring a page back as it was, and it has heard nothing meanwhile
      window.addEventListener('pageshow', (e) => {
        if (!e.persisted) return;
        signedOut();
        void session.recheck();
      });
    }
    await session.init();
  })());
}
