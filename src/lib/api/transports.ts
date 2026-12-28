import {
  READ_MS,
  type Creds,
  type Grant,
  type Kind,
  type Mode,
  type RefreshOutcome,
  type SignInOutcome,
  type Transport,
} from './sessionCore';
import { limited } from './shape';

/** The API version prefix. The refresh cookie is only sent to `/v1/auth/*`, so the prefix is not optional here. */
const BASE = '/v1';

const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac']);

/**
 * Whether two origins are on the same *site* (the registrable domain, not the port): `localhost:1420` and
 * `localhost:7831` are, `localhost` and `127.0.0.1` are not. Without the public suffix list this is an approximation
 * (the last two labels, three under `co.uk`-style suffixes); a server that disagrees answers `403` to the cookie
 * login, which the sign-in form reports.
 */
export function sameSite(a: string, b: string): boolean {
  let x: URL, y: URL;
  try {
    x = new URL(a);
    y = new URL(b);
  } catch {
    return false;
  }
  if (x.protocol !== y.protocol) return false;
  if (x.hostname === y.hostname) return true;
  const ip = /^[\d.]+$|:/;
  if (ip.test(x.hostname) || ip.test(y.hostname)) return false;
  const site = (h: string) => {
    const l = h.split('.');
    const n =
      l.length >= 3 && l[l.length - 1].length === 2 && SECOND_LEVEL.has(l[l.length - 2]) ? 3 : 2;
    return l.slice(-n).join('.');
  };
  return (
    x.hostname.includes('.') && y.hostname.includes('.') && site(x.hostname) === site(y.hostname)
  );
}

async function json(res: Response): Promise<any> {
  return limited(res)
    .json()
    .catch(() => undefined);
}

/** Read an auth answer: a session grant, a legacy `{ token }` from a server without sessions, or neither. */
export function readGrant(body: any): Grant | undefined {
  if (body && typeof body.accessToken === 'string' && body.accessToken) {
    const n = Number(body.expiresIn);
    return {
      accessToken: body.accessToken,
      expiresIn: Number.isFinite(n) && n > 0 ? n : 600,
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : '',
    };
  }
  // rollout: a server that does not know sessions ignores `session` and answers with the one-year token
  if (body && typeof body.token === 'string' && body.token) {
    return { accessToken: body.token, expiresIn: 0, sessionId: '', legacy: true };
  }
  return undefined;
}

/**
 * Web build. `cookie`: the refresh token is an HttpOnly cookie that scripts cannot read, so this object holds nothing
 * secret. `token`: the refresh token lives in this closure and nowhere else (not storage, not a URL), so a reload
 * signs the user out.
 */
export function httpTransport(
  server: string,
  mode: 'cookie' | 'token',
  f: typeof fetch = (...a) => fetch(...a),
): Transport {
  const cookie = mode === 'cookie';
  let refreshToken: string | null = null;

  const init = (body?: unknown): RequestInit => ({
    method: 'POST',
    // cookie mode sends the cookie and the CSRF header; token mode must not send cookies at all
    credentials: cookie ? 'include' : 'omit',
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { 'X-Delta-CSRF': '1' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    // the first page waits for a refresh, and nobody can pick another server before there is one
    signal: AbortSignal.timeout(READ_MS),
  });
  const url = (path: string) => `${server}${BASE}/auth/${path}`;

  return {
    mode,
    persistent: cookie,

    async signIn(kind: Kind, c: Creds): Promise<SignInOutcome> {
      let res: Response;
      try {
        res = await f(url(kind), init({ ...c, session: mode }));
      } catch {
        return { kind: 'unreachable' };
      }
      const body = await json(res);
      const g = res.ok ? readGrant(body) : undefined;
      if (!g) {
        const message =
          res.status === 429
            ? 'Too many attempts. Wait a minute and try again.'
            : res.status >= 500
              ? 'The server had a problem. Try again in a moment.'
              : typeof body?.message === 'string' && body.message
                ? body.message
                : 'Sign-in failed. Check your details and try again.';
        return { kind: 'rejected', message };
      }
      if (!cookie && !g.legacy) {
        if (typeof body.refreshToken !== 'string')
          return { kind: 'rejected', message: 'The server did not start a session.' };
        refreshToken = body.refreshToken; // kept before the access token is used
      }
      return { kind: 'ok', ...g };
    },

    async refresh(): Promise<RefreshOutcome> {
      if (!cookie && !refreshToken) return { kind: 'ended' };
      let res: Response;
      try {
        res = await f(url('refresh'), init(cookie ? undefined : { refreshToken }));
      } catch {
        return { kind: 'transient' };
      }
      if (res.status === 401 || res.status === 400) return { kind: 'ended' };
      if (res.status === 403) return { kind: 'forbidden' };
      if (!res.ok) return { kind: 'transient' }; // 429, 5xx
      const body = await json(res);
      const g = readGrant(body);
      if (!g || g.legacy) return { kind: 'transient' };
      // a retried answer may leave the token unchanged: keep the one we have
      if (!cookie && typeof body.refreshToken === 'string') refreshToken = body.refreshToken;
      return { kind: 'ok', ...g };
    },

    async signOut() {
      const token = refreshToken;
      refreshToken = null;
      if (!cookie && !token) return true;
      try {
        const res = await f(url('logout'), {
          ...init(cookie ? undefined : { refreshToken: token }),
          signal: AbortSignal.timeout(5000),
        });
        return res.ok || res.status === 401; // 401: it was over already
      } catch {
        return false; // the caller wipes everything either way
      }
    },
  };
}

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/** What the Rust commands fail with (`auth.rs`, `AuthFail`). */
type Fail =
  | { kind: 'rejected'; message?: string }
  | { kind: 'ended' }
  | { kind: 'forbidden' }
  | { kind: 'transient' };

/**
 * Tauri build. The refresh token never reaches this process: Rust keeps it in the OS keyring and each command
 * returns only `{ accessToken, expiresIn, sessionId }`.
 */
export function tauriTransport(server: string, invoke: Invoke): Transport {
  const grant = (r: any): Grant => ({
    accessToken: r.accessToken,
    expiresIn: r.expiresIn,
    sessionId: r.sessionId ?? '',
    ...(r.legacy ? { legacy: true } : {}),
  });
  const failure = (e: unknown): Fail =>
    e && typeof e === 'object' && 'kind' in e ? (e as Fail) : { kind: 'transient' };

  return {
    mode: 'tauri' as Mode,
    persistent: true,

    async signIn(kind, c): Promise<SignInOutcome> {
      try {
        const r = await invoke<any>(kind === 'login' ? 'auth_login' : 'auth_register', {
          server,
          credentials: c,
        });
        return { kind: 'ok', ...grant(r) };
      } catch (e) {
        const f = failure(e);
        return f.kind === 'rejected'
          ? {
              kind: 'rejected',
              message: f.message || 'Sign-in failed. Check your details and try again.',
            }
          : { kind: 'unreachable' };
      }
    },

    async refresh(): Promise<RefreshOutcome> {
      try {
        return { kind: 'ok', ...grant(await invoke<any>('auth_refresh', { server })) };
      } catch (e) {
        const f = failure(e);
        return f.kind === 'ended' || f.kind === 'forbidden'
          ? { kind: f.kind }
          : { kind: 'transient' };
      }
    },

    async signOut() {
      await invoke('auth_logout', { server }).catch(() => undefined);
      return true; // Rust deletes the token whether or not the server answers
    },
  };
}
