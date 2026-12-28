import { get, writable } from 'svelte/store';
import { changeMembers, changeSelf, withChanges, type Change } from '../changes';
import { changePeer } from '../dm/peers';
import { emitter } from '../events';
import { currentUser, messages } from '../store.svelte';
import type { IMessage, IUser } from '../types/delta';
import { WebSocketOP } from '../types/values';
import type { RealtimeMessage } from './realtime';
import { apiUrl } from './host';
import { authFetch } from './session';
import { list, self, user } from './shape';

/** Server frames from the one socket the chat shell keeps open. The channel on screen picks out its own. */
export const liveFrames = emitter<RealtimeMessage>();
/**
 * The server pushes all that is sent in our channels. False while the socket is down, and from every JOIN until its answer:
 * then something can be pushed although what was sent before it was not.
 */
export const pushing = writable(false);
/** The server pushes new messages from now on. What was sent before, or while the socket was down, was not pushed. */
export const reconnected = emitter<void>();
/** The server took a message of ours. Its own frame may be missing: the socket can be down while sending works. */
export const sent = emitter<IMessage>();

/** Messages that were deleted. An answer that comes after that must not bring them back. */
const deleted = new Set<string>();
/** Also for one that was deleted here, as the socket can be down while requests work. */
export const markDeleted = (id: string) => void deleted.add(id);
liveFrames.on(({ op, d }) => void (op === WebSocketOP.MESSAGE_DELETE && markDeleted(d.id)));
export const isDeleted = (m: Pick<IMessage, 'id'>) => deleted.has(m.id);

// ---- servers and people: loaded once, then kept up to date by what the server pushes ------------------------

/** The people in each server that was opened, as they are now. */
export const members = writable<Record<string, IUser[]>>({});

/** ops 9 to 14 when they were taken over, and HELLO for a new connection */
export const changes = emitter<Change>();

/** Take over a change: pushed by the server, or made by this tab, as the socket can be down while requests work. */
export function applyChange(change: Change) {
  currentUser.update((me) => me && changeSelf(me, change));
  members.update((all) =>
    Object.fromEntries(
      Object.entries(all).map(([id, list]) => [id, changeMembers(list, id, change)]),
    ),
  );
  if (change.op === WebSocketOP.USER_UPDATE) {
    const { d: user } = change;
    messages.update((all) =>
      all.map((m) => (m.author.id === user.id ? { ...m, author: { ...m.author, ...user } } : m)),
    );
    changePeer(user);
  }
  changes.emit(change);
}

/** The signed-in person and their servers. `user` is missing when the server did not say who we are. */
export async function loadSelf(fetchFn?: typeof fetch): Promise<{ status: number; user?: IUser }> {
  const answer = await withChanges(
    changes,
    async () => {
      const res = await authFetch(apiUrl('/users/@me'), {}, fetchFn).catch(() => undefined);
      return {
        status: res?.status ?? 0,
        user: res?.ok ? self(await res.json().catch(console.error)) : undefined,
      };
    },
    ({ status, user }, change) => ({ status, user: user && changeSelf(user, change) }),
  );
  if (answer.user) currentUser.set(answer.user);
  return answer;
}

/** Who is in a server. The chat works without the list: without an answer it stays as it was. */
export async function loadMembers(guildId: string, fetchFn?: typeof fetch): Promise<boolean> {
  const people = await withChanges<IUser[] | undefined>(
    changes,
    async () => {
      const res = await authFetch(apiUrl(`/guilds/${guildId}/members`), {}, fetchFn).catch(
        console.error,
      );
      const body = res?.ok ? await res.json().catch(console.error) : undefined;
      return body?.members && list(body.members, user);
    },
    (all, change) => all && changeMembers(all, guildId, change),
  );
  if (people) members.update((all) => ({ ...all, [guildId]: people }));
  return !!people;
}

let asked = 0;
/**
 * Nothing is pushed while there is no connection, so ask again what can have changed since: our servers, and who is in the
 * open one. Without an answer it is tried again, until `stopCatchingUp`.
 */
export async function catchUp(guildId: string | undefined) {
  const turn = ++asked;
  changes.emit({ op: WebSocketOP.HELLO, d: undefined }); // what is being loaded right now may be from before the gap
  const { user } = await loadSelf();
  // a server we are not in any more has no list for us
  const list =
    !guildId ||
    !get(currentUser)?.guilds.some((g) => g.id === guildId) ||
    (await loadMembers(guildId));
  if (!(user && list) && turn === asked) setTimeout(() => turn === asked && catchUp(guildId), 5000);
}
export const stopCatchingUp = () => void asked++;
