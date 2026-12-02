import { get, writable } from 'svelte/store';
import { currentUser } from '$lib/store.svelte';
import type { DmApi, DmChannel } from './api';

export interface Peer {
  id: string;
  username: string;
  handle?: string;
  avatar: string | null;
}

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

/** The other member of a DM channel. The server lists the two participants in `members`. */
export function peerIdOf(channel: DmChannel, me: string): string | undefined {
  const ids = Array.isArray(channel.members) ? channel.members : [];
  return ids.find((id) => id !== me) ?? (ids.length === 1 ? ids[0] : undefined);
}

export async function loadConversations(api: DmApi): Promise<Conversation[]> {
  const me = get(currentUser)?.id;
  const channels = await api.listDirect();
  const out = await Promise.all(
    channels.map(async (c) => {
      const pid = me ? peerIdOf(c, me) : undefined;
      return pid ? { id: c.id, peer: await peerOf(api, pid) } : undefined;
    }),
  );
  const list = out.filter((c): c is Conversation => !!c);
  conversations.set(list);
  return list;
}

/** Open (or create) the DM with a user and return its channel id. Throws ApiError (403 when no guild is shared). */
export async function openWith(api: DmApi, userId: string): Promise<string> {
  const ch = await api.openDirect(userId);
  return ch.id;
}
