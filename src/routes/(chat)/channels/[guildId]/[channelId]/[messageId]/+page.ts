import { messageLinking, messageLinkingIn } from '$lib/store.svelte';
import type { PageLoad } from './$types';
import { redirect } from '@sveltejs/kit';

export const load: PageLoad = async ({ params }) => {
  // TODO: maybe handle this in a better way, like setting some global variable or something for it
  messageLinkingIn.set(params.channelId);
  messageLinking.set(params.messageId);
  return redirect(307, `/channels/${params.guildId}/${params.channelId}`);
};
