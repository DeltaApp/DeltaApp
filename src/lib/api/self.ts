import { get } from 'svelte/store';
import { currentUser } from '$lib/store.svelte';
import { apiUrl } from './server';
import { getToken } from './session';

/**
 * Make sure `currentUser` is filled, for pages that can be opened directly (a reload on /settings or
 * /dm). Returns false when the token is rejected, so the caller can send the user to sign in again.
 */
export async function ensureSelf(fetchFn: typeof fetch = fetch): Promise<boolean> {
  if (get(currentUser)?.id) return true;
  const token = getToken();
  if (!token) return false;
  const user = await fetchFn(apiUrl('/users/@me'), { headers: { Authorization: `Bearer ${token}` } })
    .then((r) => r.json())
    .catch(() => undefined);
  if (!user?.id) return false;
  currentUser.set(user);
  return true;
}
