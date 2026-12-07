import { hasSession } from '$lib/api/session';
import { redirect } from '@sveltejs/kit';

export const load = async () => {
  if (hasSession()) return redirect(302, '/app');

  return;
};
