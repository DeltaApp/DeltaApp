import { scoped } from '$lib/api/host';
import { ChannelPermissions } from '$lib/types/values';
import type { IChannel, IGuild } from '$lib/types/delta';

type Channels = Pick<IGuild, 'id' | 'channels'>;

const LAST = scoped('delta:last-channel');

/** A server as it is now. `loaded` is how it was when its page was loaded, for when it is not in the list any more. */
export const guildNow = (guilds: IGuild[], loaded: IGuild) =>
  guilds.find((g) => g.id === loaded.id) ?? loaded;

/** The channels of a server this person may open: the public ones and the private ones they are in. */
export const readableChannels = (guild: Channels, userId: string): IChannel[] =>
  (guild.channels ?? []).filter(
    (c) => c.members.includes(userId) || c.permissions & ChannelPermissions.PUBLIC,
  );

function lastChannels(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(LAST) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** Remember where someone was, so picking the server again (or starting the app) goes back there. */
export function noteVisit(guildId: string, channelId: string) {
  try {
    // the newest visit goes last: that is the server the app opens with
    const { [guildId]: _old, ...rest } = lastChannels();
    localStorage.setItem(LAST, JSON.stringify({ ...rest, [guildId]: channelId }));
  } catch {
    /* storage unavailable: the first channel is opened instead */
  }
}

/** Where a click on the server goes: the channel visited last, else the first one. Undefined when none can be read. */
export function guildHome(guild: Channels, userId: string): string | undefined {
  const open = readableChannels(guild, userId);
  const last = lastChannels()[guild.id];
  const channel = open.find((c) => c.id === last) ?? open[0];
  return channel && `/channels/${guild.id}/${channel.id}`;
}

/** Where the app starts: the server visited last, else the first one. Undefined when there is no server to open. */
export function appHome(guilds: Channels[], userId: string): string | undefined {
  const visited = Object.keys(lastChannels()).reverse();
  const last = visited.map((id) => guilds.find((g) => g.id === id)).find((g) => g);
  return [last, ...guilds].map((g) => g && guildHome(g, userId)).find((path) => path);
}

/** Up to three letters that stand in for a server without an icon: "Delta HQ" gives "DH". */
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .map((word) => [...word][0] ?? '')
    .join('')
    .toUpperCase();
