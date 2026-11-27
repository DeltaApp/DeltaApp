import { getToken } from '$lib/api/session';
import { redirect } from '@sveltejs/kit';

export const load = () => {
  if (!getToken()) redirect(303, '/');
};
