import { apiUrl } from './server';
import { authFetch, signOut } from './session';

/** One sign-in on one device (`GET /auth/sessions`). */
export interface SessionInfo {
  id: string;
  mode?: 'cookie' | 'token';
  userAgent?: string;
  createdAt?: string;
  lastUsedAt?: string;
  expiresAt?: string;
  /** the session of the access token that made the request */
  current?: boolean;
}

async function fail(res: Response, what: string): Promise<never> {
  const body = await res.json().catch(() => undefined);
  throw new Error(body?.message || res.statusText || `${what} (${res.status}).`);
}

export async function listSessions(f?: typeof fetch): Promise<SessionInfo[]> {
  const res = await authFetch(apiUrl('/auth/sessions'), {}, f).catch(() => {
    throw new Error('Could not reach the server.');
  });
  if (!res.ok) return fail(res, 'Could not load your sessions');
  const body = await res.json().catch(() => undefined);
  return Array.isArray(body?.sessions) ? body.sessions : [];
}

/**
 * End one session. Ending the one we are using is an ordinary sign-out; for another one the server stops accepting its
 * refresh token at once (its access token still works until it expires, 10 minutes by default).
 */
export async function revokeSession(s: Pick<SessionInfo, 'id' | 'current'>, f?: typeof fetch): Promise<void> {
  if (s.current) return signOut();
  const res = await authFetch(apiUrl(`/auth/sessions/${encodeURIComponent(s.id)}`), { method: 'DELETE' }, f).catch(() => {
    throw new Error('Could not reach the server.');
  });
  if (!res.ok && res.status !== 404) return fail(res, 'Could not end the session');
}
