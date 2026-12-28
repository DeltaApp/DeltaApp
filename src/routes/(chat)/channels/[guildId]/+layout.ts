import { loadMembers } from '$lib/api/live';
import { readableChannels } from '$lib/guilds';
import { currentUser } from '$lib/store.svelte';
import { error } from '@sveltejs/kit';
import { get } from 'svelte/store';
import type { LayoutLoad } from './$types';

export const load: LayoutLoad = async ({ params, fetch, parent }) => {
  await parent();
  const user = get(currentUser);
  const guild = user.guilds.find((g) => g.id === params.guildId);
  if (!guild) return error(404, 'You are not in this server, or it no longer exists.');

  // TODO: use the member interface in guilds, backend-wise too
  await loadMembers(guild.id, fetch);

  return { guild, channels: readableChannels(guild, user.id) };
};
