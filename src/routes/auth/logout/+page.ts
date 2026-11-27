import { clearToken } from '$lib/api/session';
import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

export const load: PageLoad = async () => {
  await clearToken();

  // Redirect to login page
  throw redirect(303, '/');
};
