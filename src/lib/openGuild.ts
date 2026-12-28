import { goto } from '$app/navigation';
import { page } from '$app/state';
import { get } from 'svelte/store';
import { loadSelf } from './api/live';
import { guildHome } from './guilds';
import { currentUser } from './store.svelte';

/** Go to a server we are in now, by making or joining it. False when our servers could not be loaded. */
export async function openGuild(id: string): Promise<boolean> {
  const find = () => get(currentUser).guilds.find((g) => g.id === id);
  // an older server does not push it, and a newer one maybe a moment later
  if (!find()) await loadSelf();
  const guild = find();
  const home = guild && guildHome(guild, get(currentUser).id);
  if (home) await goto(home, { replace: /^\/(app$|join\/)/.test(page.url.pathname) });
  return !!guild;
}
