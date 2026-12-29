import { guildHome } from '$lib/guilds';
import { error, redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent }) => {
  const { guild, user } = await parent();
  const home = guildHome(guild, user.id);
  return home ? redirect(302, home) : error(404, 'This server has no channel you can read.');
};
