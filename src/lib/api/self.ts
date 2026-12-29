import { get } from 'svelte/store';
import { currentUser } from '$lib/store.svelte';
import { apiUrl } from './host';
import { authFetch, hasSession } from './session';
import { self } from './shape';

/**
 * Make sure `currentUser` is filled, for pages that can be opened directly (a reload on /settings or
 * /dm). Returns false when the session is over (so the caller can send the user to sign in again) and throws when
 * the server cannot be reached, which is not a reason to sign anyone out.
 */
export async function ensureSelf(fetchFn: typeof fetch = fetch): Promise<boolean> {
  if (get(currentUser)?.id) return true;
  if (!hasSession()) return false;
  const res = await authFetch(apiUrl('/users/@me'), {}, fetchFn).catch(() => {
    throw new Error('Could not connect. Check your connection and reload.');
  });
  if (res.status === 401 && !hasSession()) return false;
  const user = res.ok ? self(await res.json().catch(() => undefined)) : undefined;
  if (!user) throw new Error('The answer could not be read. Try again.');
  currentUser.set(user);
  return true;
}
