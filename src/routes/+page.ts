import { getToken } from '$lib/api/session';
import { redirect } from '@sveltejs/kit';

export const load = async () => {
  const token = getToken();

  if (token) return redirect(302, '/app');

  return;
};
