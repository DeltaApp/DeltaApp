import { appHome } from '$lib/guilds';
import { currentUser } from '$lib/store.svelte';
import { redirect } from '@sveltejs/kit';
import { get } from 'svelte/store';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent }) => {
  await parent();
  const { guilds, id } = get(currentUser);
  const home = appHome(guilds, id);
  if (home) return redirect(302, home);
};
