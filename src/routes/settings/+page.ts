import { hasSession } from '$lib/api/session';
import { ensureSelf } from '$lib/api/self';
import { signInFor } from '$lib/links';
import { redirect } from '@sveltejs/kit';

export const load = async ({ fetch, url }: { fetch: typeof globalThis.fetch; url: URL }) => {
  if (!hasSession()) redirect(303, signInFor(url));
  // a reload on this page has no user yet; the device list needs to know whose keys to open
  await ensureSelf(fetch);
};
