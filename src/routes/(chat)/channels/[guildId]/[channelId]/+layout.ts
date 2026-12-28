import { getMessages } from '$lib/api/message';
import { noteVisit } from '$lib/guilds';
import { error } from '@sveltejs/kit';
import type { LayoutLoad } from './$types';

export const load: LayoutLoad = async ({ params, fetch, parent }) => {
  const { guild, channels } = await parent();
  const channel = channels.find((c) => c.id === params.channelId);
  if (!channel) return error(404, 'This channel does not exist, or you cannot read it.');

  const messages = await getMessages({ guildId: guild.id, channelId: channel.id, fetch }).catch(
    (e) => {
      // our list of servers can be older than that: deleted, or left on another device
      if (e?.status === 401 || e?.status === 404)
        return error(404, 'This server was deleted, or you are not in it any more.');
      throw e;
    },
  );
  noteVisit(guild.id, channel.id);

  return { channel, messages };
};
