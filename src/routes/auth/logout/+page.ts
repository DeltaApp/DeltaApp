import { signOut } from '$lib/api/session';
import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

export const load: PageLoad = async () => {
  // tells the server, wipes the tokens in memory and in the keyring, and closes the socket (via onSessionEnd)
  await signOut();

  // Redirect to login page
  throw redirect(303, '/');
};
