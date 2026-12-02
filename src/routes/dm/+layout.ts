import { getToken } from '$lib/api/session';
import { ensureSelf } from '$lib/api/self';
import { redirect } from '@sveltejs/kit';
import type { LayoutLoad } from './$types';

export const ssr = false;
export const prerender = false;

export const load: LayoutLoad = async ({ fetch }) => {
  if (!getToken()) return redirect(303, '/');
  if (!(await ensureSelf(fetch))) return redirect(303, '/auth/logout');
  return {};
};
