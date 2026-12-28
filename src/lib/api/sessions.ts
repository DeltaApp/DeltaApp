import { refusal } from './refusal';
import { apiUrl } from './host';
import { authFetch, signOut } from './session';
import { entry, list, text } from './shape';

/** One sign-in on one device (`GET /auth/sessions`). */
export interface SessionInfo {
  id: string;
  mode?: 'cookie' | 'token' | 'old';
  userAgent?: string;
  createdAt?: string;
  lastUsedAt?: string;
  expiresAt?: string;
  /** the session of the access token that made the request */
  current?: boolean;
}

async function fail(res: Response): Promise<never> {
  const body = await res.json().catch(() => undefined);
  throw new Error(refusal(res.status, body?.message));
}

export async function listSessions(f?: typeof fetch): Promise<SessionInfo[]> {
  const res = await authFetch(apiUrl('/auth/sessions'), {}, f).catch(() => {
    throw new Error('Could not connect. Check your connection and try again.');
  });
  if (!res.ok) return fail(res);
  const body = await res.json().catch(() => undefined);
  return list<SessionInfo>(body?.sessions, (v) => {
    const s = entry(v);
    return s && { ...s, userAgent: text(s.userAgent, 500) };
  });
}

/**
 * End one session. Ending the one we are using is an ordinary sign-out; for another one the server stops accepting its
 * tokens at once (on an older server its access token still works until it expires, 10 minutes by default).
 */
export async function revokeSession(
  s: Pick<SessionInfo, 'id' | 'current'>,
  f?: typeof fetch,
): Promise<void> {
  if (s.current) return signOut();
  const res = await authFetch(
    apiUrl(`/auth/sessions/${encodeURIComponent(s.id)}`),
    { method: 'DELETE' },
    f,
  ).catch(() => {
    throw new Error('Could not connect. Check your connection and try again.');
  });
  if (!res.ok && res.status !== 404) return fail(res);
}
