import { emitter } from '../events';
import { limited } from './shape';

/**
 * The session logic, free of any browser or Tauri API so it can be tested with fakes. `session.ts` wires it up.
 *
 * Tokens (docs/AUTH_CLIENTS.md): the access token is short-lived and lives in memory only. The refresh token is
 * never visible here: a transport keeps it (an HttpOnly cookie, the OS keyring behind Rust, or a variable inside the
 * web token transport) and this file only ever sees what a refresh returns.
 */

export type Mode = 'cookie' | 'token' | 'tauri';
export type Kind = 'login' | 'register';
/** `invite` is for signing up on a server that asks for a code. */
export type Creds = { username?: string; handle?: string; password: string; invite?: string };

/** What a sign-in or refresh hands back. `legacy` is a one-year token from a server without sessions: no refresh. */
export type Grant = { accessToken: string; expiresIn: number; sessionId: string; legacy?: boolean };

export type SignInOutcome =
  ({ kind: 'ok' } & Grant) | { kind: 'rejected'; message: string } | { kind: 'unreachable' };
export type RefreshOutcome =
  | ({ kind: 'ok' } & Grant)
  /** 401 (expired, revoked, reuse detected, user disabled) or nothing stored: the session is over */
  | { kind: 'ended' }
  /** 403: cookie mode is misconfigured (CSRF header, origin not listed). Retrying cannot help */
  | { kind: 'forbidden' }
  /** 429, 5xx, network error: keep the session and try again later */
  | { kind: 'transient' };

export interface Transport {
  readonly mode: Mode;
  /** the sign-in survives a reload or a restart */
  readonly persistent: boolean;
  signIn(kind: Kind, creds: Creds): Promise<SignInOutcome>;
  refresh(): Promise<RefreshOutcome>;
  /** `POST /auth/logout` and forget the refresh token. Never throws: signing out always works locally. `false`: the server did not hear of it */
  signOut(): Promise<boolean>;
}

export interface Hint {
  get(): string | null;
  set(server: string): void;
  clear(): void;
}

export interface Deps {
  /** the server the app currently talks to */
  server(): string;
  transport(server: string): Transport;
  /** remembers only *which server* has a cookie session, so a reload knows to ask. Never a token. */
  hint: Hint;
  /** the servers, with a space between, that have not heard of a sign-out in cookie mode: only they can delete their cookie, which is good until then */
  owed: Hint;
  /** one at a time for each server, over all tabs: they share the cookie */
  lock<T>(server: string, f: () => Promise<T>): Promise<T>;
  now?(): number;
}

/** `replaced`: the browser is signed in as someone else by now, in another tab */
export type EndReason = 'signed-out' | 'expired' | 'config' | 'replaced';

/** The refresh failed in a way that may pass (offline, 5xx, rate limit). The session is still there. */
export class SessionUnavailable extends Error {
  constructor() {
    super('The session could not be refreshed right now.');
  }
}

/** Refresh when less than this is left, measured from `expiresIn` at the time the answer arrived. */
export const MARGIN_MS = 30_000;
/** A token this young that gets a 401 is not stale: the 401 is about the request, so do not spend a refresh on it. */
export const FRESH_MS = 10_000;
export const BACKOFF_MIN_MS = 1_000;
export const BACKOFF_MAX_MS = 30_000;
/** How long something that is only read may take, with all of its answer. */
export const READ_MS = 30_000;

const UNREACHABLE = 'Could not connect. Check your connection and try again.';

export function createSession(deps: Deps) {
  const now = deps.now ?? Date.now;
  const ended = emitter<EndReason>();

  let bound: { server: string; transport: Transport } | null = null;
  let access: {
    token: string;
    sessionId: string;
    issuedAt: number;
    expiresAt: number;
    legacy: boolean;
  } | null = null;
  /** the last tokens of this sign-in, the newest first: a request that was sent with another one is not ours to send again */
  let own: string[] = [];
  let inflight: Promise<string | null> | null = null;
  /** the sign-out at this server that `init` is making up for */
  let owing: Promise<void> | undefined;
  let failures = 0;
  let retryAt = 0;
  /** bumped whenever the session changes hands, so an answer that arrives late is dropped */
  let epoch = 0;

  const owed = () => (deps.owed.get() ?? '').split(' ').filter(Boolean);
  function settle(server: string) {
    const left = owed().filter((s) => s !== server);
    if (left.length) deps.owed.set(left.join(' '));
    else deps.owed.clear();
  }

  const fresh = () => !!access && now() < access.expiresAt - MARGIN_MS;

  function adopt(server: string, transport: Transport, g: Grant) {
    epoch++;
    bound = { server, transport };
    failures = 0;
    retryAt = 0;
    const t = now();
    access = {
      token: g.accessToken,
      sessionId: g.sessionId,
      issuedAt: t,
      expiresAt: g.legacy ? Infinity : t + g.expiresIn * 1000,
      legacy: !!g.legacy,
    };
    own = [g.accessToken, ...own].slice(0, 10);
    if (transport.persistent) deps.hint.set(server);
  }

  /** Drop everything held in memory, and the hint. Listeners (the socket, the caches) hear about it once. */
  function end(reason: EndReason) {
    if (bound) deps.hint.clear(); // or it is over already, and the hint may be about whoever signed in after that
    drop(reason);
  }
  function drop(reason: EndReason) {
    epoch++;
    const had = bound;
    bound = null;
    access = null;
    own = [];
    inflight = null;
    failures = 0;
    retryAt = 0;
    if (had) ended.emit(reason);
  }

  async function refresh(): Promise<string | null> {
    const b = bound;
    if (!b) return null;
    const e = epoch;
    const r = await b.transport.refresh();
    if (e !== epoch) return null; // signed out or in as someone else while we waited
    switch (r.kind) {
      case 'ok':
        // another tab signed in as someone else, and the cookie is theirs now: this page still shows the account before
        if (access?.sessionId && r.sessionId && r.sessionId !== access.sessionId) {
          drop('replaced');
          return null;
        }
        adopt(b.server, b.transport, r);
        return access!.token;
      case 'ended':
        end('expired');
        return null;
      case 'forbidden':
        end('config');
        return null;
      default:
        failures++;
        retryAt = now() + Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** (failures - 1));
        throw new SessionUnavailable();
    }
  }

  /** One refresh at a time: every caller awaits the same promise (rotation makes parallel refreshes dangerous). */
  function refreshShared(): Promise<string | null> {
    if (inflight) return inflight;
    if (now() < retryAt) return Promise.reject(new SessionUnavailable());
    const p = refresh().finally(() => {
      if (inflight === p) inflight = null;
    });
    return (inflight = p);
  }

  /** A usable access token, refreshed first when it is about to expire. `null`: not signed in. */
  async function accessToken(): Promise<string | null> {
    if (!bound || deps.server() !== bound.server) return null; // never carry a token to another server
    if (fresh()) return access!.token;
    return refreshShared();
  }

  /** Ask the server whose session it is now: tabs share it, and this page may not have heard what another one did. */
  async function recheck() {
    if (bound?.transport.persistent && !access?.legacy) await refreshShared().catch(() => {});
  }

  /**
   * After a 401 with `failed`: the token to replay the request with, or undefined when there is nothing to retry.
   * A second caller whose request failed with the same stale token shares the refresh the first one started.
   */
  async function retryToken(failed: string, f: typeof fetch = fetch): Promise<string | undefined> {
    if (!bound || !access) return undefined;
    if (!own.includes(failed)) return undefined; // somebody else has signed in meanwhile: it would be sent in their name
    if (access.token !== failed && fresh()) return access.token; // someone refreshed meanwhile
    if (access.legacy) {
      // it can't be refreshed to find out whether the 401 is about the request, so ask whose token it is
      const e = epoch;
      const me = await f(`${bound.server}/v1/users/@me`, withAuth(undefined, failed)).catch(
        () => undefined,
      );
      if (!me || me.status === 429 || me.status >= 500) throw new SessionUnavailable();
      if (e !== epoch) return undefined;
      if (me.status !== 401) throw new SessionUnavailable(); // the token is good: for the socket, undefined would end the session
      // Rust can't see the refusal: it would keep the token and leave the direct messages open
      if (bound.transport.mode === 'tauri') void bound.transport.signOut();
      end('expired'); // a one-year token that is refused is simply invalid
      return undefined;
    }
    if (access.token === failed && now() - access.issuedAt < FRESH_MS) return undefined;
    return (await refreshShared()) ?? undefined;
  }

  const withAuth = (init: RequestInit | undefined, token: string): RequestInit => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token}`);
    // pages wait for what they read: a server that never answers must not keep them from opening
    const signal =
      init?.signal ??
      (init?.method && init.method !== 'GET' ? undefined : AbortSignal.timeout(READ_MS));
    return { ...init, headers, signal };
  };

  /**
   * `fetch` with the access token attached. On a 401 it refreshes once and replays once. If that is still a 401 the
   * response is returned as it is: several routes answer 401 for "not yours" (not a member, not in this chat), so a
   * refused request alone does not end the session; only a refresh the server refuses does.
   */
  async function authFetch(
    url: string,
    init: RequestInit = {},
    f: typeof fetch = fetch,
  ): Promise<Response> {
    const token = await accessToken();
    if (!token) {
      return new Response(JSON.stringify({ message: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const res = limited(await f(url, withAuth(init, token)));
    if (res.status !== 401) return res;
    const next = await retryToken(token, f).catch(() => undefined);
    return next ? limited(await f(url, withAuth(init, next))) : res;
  }

  async function signIn(
    kind: Kind,
    creds: Creds,
  ): Promise<{ ok: true; legacy: boolean } | { ok: false; message: string }> {
    const server = deps.server();
    const transport = deps.transport(server);
    await owing; // its answer would delete the new cookie
    const r = await deps.lock(server, async () => {
      const r = await transport.signIn(kind, creds);
      if (r.kind === 'ok') settle(server); // the new cookie has taken the place of the old one
      return r;
    });
    if (r.kind === 'ok') {
      own = [];
      adopt(server, transport, r);
      return { ok: true, legacy: !!r.legacy };
    }
    return { ok: false, message: r.kind === 'rejected' ? r.message : UNREACHABLE };
  }

  /** Ask the server to end the session, then wipe what we hold, even if the server could not be reached. */
  async function signOut() {
    if (bound) {
      const { server, transport } = bound;
      // before it is asked: the page can be closed until the answer comes. A server without sessions has nothing to end
      if (transport.mode === 'cookie' && !access?.legacy)
        deps.owed.set([...new Set([...owed(), server])].join(' '));
      const noted = owed().includes(server); // not where the browser keeps nothing
      const told = await deps.lock(server, async () => {
        // somebody can have signed in there in another tab while this one waited: it would end their session
        if (noted && !owed().includes(server)) return false;
        await tell(server, transport);
        return true;
      });
      if (!told) return drop('replaced');
    }
    end('signed-out');
  }
  async function tell(server: string, transport: Transport) {
    // local sign-out does not depend on the server
    if (await transport.signOut().catch(() => false)) settle(server);
  }
  /** Is the last person to sign out here still signed in on the server, as it could not be told? */
  async function signOutOwed() {
    await owing;
    return owed().includes(deps.server());
  }

  /** Called once at start: a sign-in that survives reloads (cookie, keyring) is picked up here. */
  async function init() {
    const server = deps.server();
    for (const s of owed()) {
      const told = deps.lock(s, async () => {
        // somebody can have signed in there in another tab meanwhile: it would end their session
        if (owed().includes(s)) await tell(s, deps.transport(s));
      });
      if (s === server) owing = told; // a sign-in here has no reason to wait for the others
    }
    if (owing) return; // signed out, whatever the hint says
    const transport = deps.transport(server);
    if (!transport.persistent) return;
    if (transport.mode !== 'tauri' && deps.hint.get() !== server) return;
    bound = { server, transport };
    try {
      await refreshShared();
    } catch {
      /* offline at start: the session stays, the next request tries again */
    }
  }

  return {
    init,
    signIn,
    signOut,
    signOutOwed,
    accessToken,
    retryToken,
    recheck,
    authFetch,
    /** signed in, whether or not an access token is at hand right now */
    hasSession: () => bound !== null && deps.server() === bound.server,
    /** forget the session locally without telling the server (it already said it is over) */
    end,
    onEnd: ended.on,
  };
}
