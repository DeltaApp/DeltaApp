import { authFetch, hasSession } from '$lib/api/session';
import { apiUrl } from './server';

export type DeleteUserResult = { ok: true } | { ok: false; message: string };

/**
 * Staff action: `DELETE /users/:id` on the configured server, authorised by the staff member's token.
 * The server decides whether the caller may do this; the UI only hides the option from non-staff.
 */
export async function deleteUser(id: string): Promise<DeleteUserResult> {
  if (!hasSession()) return { ok: false, message: 'You are signed out.' };

  const res = await authFetch(apiUrl(`/users/${encodeURIComponent(id)}`), {
    method: 'DELETE',
  }).catch(() => undefined);

  if (!res) return { ok: false, message: 'Could not reach the server.' };
  if (res.ok) return { ok: true };

  const body = await res.json().catch(() => undefined);
  return {
    ok: false,
    message: body?.message || res.statusText || `The server refused (${res.status}).`,
  };
}
