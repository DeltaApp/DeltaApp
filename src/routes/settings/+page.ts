import { hasSession } from '$lib/api/session';
import { ensureSelf } from '$lib/api/self';
import { redirect } from '@sveltejs/kit';

export const load = async ({ fetch }: { fetch: typeof globalThis.fetch }) => {
  if (!hasSession()) redirect(303, '/');
  // a reload on this page has no user yet; the device list needs to know whose keys to open
  await ensureSelf(fetch);
};
