import { loadSelf } from '$lib/api/live';
import { hasSession } from '$lib/api/session';
import { unreadFor } from '$lib/api/unread';
import { signInFor } from '$lib/links';
import { error, redirect } from '@sveltejs/kit';
import type { LayoutLoad } from './$types';

export const prerender = false;
export const ssr = false;

/**
 * Who is signed in and which servers they are in. Loaded once; `delta:me` asks again. What the server pushes later is only
 * in `$currentUser`, not in the `user` returned here.
 */
export const load: LayoutLoad = async ({ fetch, depends, url }) => {
  depends('delta:me');
  if (!hasSession()) return redirect(303, signInFor(url));

  const { user } = await loadSelf(fetch);
  // no answer to this is a reason to sign out, it can come from a proxy too: when the session is over, a refresh says so
  if (!user)
    return hasSession()
      ? error(503, 'Could not connect. Check your connection and try again.')
      : redirect(303, '/');
  unreadFor(user.id);

  return { user };
};
