import { get, writable } from 'svelte/store';
import { currentUser } from '$lib/store.svelte';
import type { DmApi, DmChannel } from './api';

export interface Peer {
  id: string;
  username: string;
  handle?: string;
  avatar: string | null;
  /** the server they are from, when it is another one */
  domain?: string;
  /** the account was deleted: the conversation can only be read */
  deleted?: boolean;
}
/** The server leaves deleted people out of `members` and does not say who they were. */
const DELETED: Peer = { id: '', username: 'Deleted user', avatar: null, deleted: true };

export interface Conversation {
  id: string;
  peer: Peer;
}

const users = new Map<string, Peer>();
export const conversations = writable<Conversation[]>([]);

export async function peerOf(api: DmApi, id: string): Promise<Peer> {
  const known = users.get(id);
  if (known) return known;
  const u = await api.user(id).catch(() => null);
  const peer: Peer = u ?? { id, username: 'Unknown user', avatar: null };
  if (u) users.set(id, peer);
  return peer;
}

/** Someone has another name or avatar now, or their account was deleted. */
export function changePeer(user: {
  id: string;
  username: string;
  avatar: string | null;
  deleted?: boolean;
}) {
  const now = (p: Peer): Peer =>
    user.deleted ? DELETED : { ...p, username: user.username, avatar: user.avatar };
  const known = users.get(user.id);
  if (known) users.set(user.id, now(known));
  conversations.update((all) =>
    all.map((c) => (c.peer.id === user.id ? { ...c, peer: now(c.peer) } : c)),
  );
}

/** The other member of a DM channel. The server lists the two participants in `members`, less the ones who deleted their account. */
export function peerIdOf(channel: DmChannel, me: string): string | undefined {
  return Array.isArray(channel.members) ? channel.members.find((id) => id !== me) : undefined;
}

export async function loadConversations(api: DmApi): Promise<Conversation[]> {
  const me = get(currentUser)?.id;
  const channels = await api.listDirect();
  const out = await Promise.all(
    channels.map(async (c) => {
      const pid = me && peerIdOf(c, me);
      return { id: c.id, peer: pid ? await peerOf(api, pid) : DELETED };
    }),
  );
  const list = me ? out : [];
  conversations.set(list);
  return list;
}

/**
 * The server's list can name someone else by now, and what is here was said by the person this device knows: so that is who
 * the list shows. `known`: `peer` of the service.
 */
export async function keepPeers(
  api: DmApi,
  known: (channelId: string) => Promise<string | undefined>,
) {
  for (const { id, peer } of get(conversations)) {
    const pid = peer.deleted ? undefined : await known(id).catch(() => undefined);
    if (!pid || pid === peer.id) continue;
    const right = await peerOf(api, pid);
    conversations.update((all) => all.map((c) => (c.id === id ? { ...c, peer: right } : c)));
  }
}

/** Open (or create) the DM with a user and return its channel id. Throws ApiError (403 when no guild is shared). */
export async function openWith(api: DmApi, userId: string): Promise<string> {
  const ch = await api.openDirect(userId);
  return ch.id;
}
