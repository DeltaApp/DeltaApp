import type { Emitter } from '$lib/events';
import type { IGuild, IUser } from '$lib/types/delta';
import { WebSocketOP } from '$lib/types/values';

/**
 * What the server pushes about servers and people (docs/openapi.yaml, ops 9 to 14). It is said in the order in which it
 * happened, and saying it twice changes nothing.
 */
export type Change = { op: number; d: any };

export const isChange = ({ op }: { op: number }) =>
  op >= WebSocketOP.MEMBER_JOIN && op <= WebSocketOP.GUILD_CREATE;

const without = (ids: string[], id: string) => ids.filter((x) => x !== id);
/** Who left: one person, or `userIds` when this tab took out everybody of another server at once. */
const leavers = (d: any): Set<string> => d.userIds ?? new Set([d.userId]);

/** Who we are and which servers we are in, after a change. The same object when it is not about us. */
export function changeSelf(me: IUser, { op, d }: Change): IUser {
  const edit = (id: string, change: (g: IGuild) => IGuild) =>
    me.guilds.some((g) => g.id === id)
      ? { ...me, guilds: me.guilds.map((g) => (g.id === id ? change(g) : g)) }
      : me;

  switch (op) {
    case WebSocketOP.GUILD_CREATE: {
      // the push leaves out who is in it: they can be too many
      const guild = { members: [], ...me.guilds.find((g) => g.id === d.id), ...d };
      // in the order of GET /users/@me, so it does not jump after a reload
      return {
        ...me,
        guilds: [...me.guilds.filter((g) => g.id !== d.id), guild].sort((a, b) =>
          a.id < b.id ? -1 : 1,
        ),
      };
    }
    case WebSocketOP.GUILD_DELETE:
      return { ...me, guilds: me.guilds.filter((g) => g.id !== d.guildId) };
    case WebSocketOP.GUILD_UPDATE:
      return edit(d.id, (g) => ({ ...g, ...d }));
    case WebSocketOP.MEMBER_JOIN:
      return edit(d.guildId, (g) => ({
        ...g,
        memberCount: d.memberCount,
        members: [...without(g.members, d.user.id), d.user.id],
      }));
    case WebSocketOP.MEMBER_LEAVE:
      return edit(d.guildId, (g) => {
        const gone = leavers(d);
        const members = g.members.filter((x) => !gone.has(x));
        const channels = g.channels.map((c) => ({
          ...c,
          members: c.members.filter((x) => !gone.has(x)),
        }));
        // no count: this tab removed them and says so itself, see api/guilds.ts
        return {
          ...g,
          members,
          channels,
          memberCount: d.memberCount ?? g.memberCount - g.members.length + members.length,
        };
      });
    case WebSocketOP.USER_UPDATE:
      return d.id === me.id ? { ...me, ...d } : me;
  }
  return me;
}

/** The people in a server after a change. */
export function changeMembers(list: IUser[], guildId: string, { op, d }: Change): IUser[] {
  switch (op) {
    case WebSocketOP.MEMBER_JOIN:
      return d.guildId === guildId ? [...list.filter((u) => u.id !== d.user.id), d.user] : list;
    case WebSocketOP.MEMBER_LEAVE: {
      const gone = leavers(d);
      return d.guildId === guildId ? list.filter((u) => !gone.has(u.id)) : list;
    }
    case WebSocketOP.USER_UPDATE:
      return list.some((u) => u.id === d.id)
        ? list.map((u) => (u.id === d.id ? { ...u, ...d } : u))
        : list;
  }
  return list;
}

/**
 * The answer to a request, and then the changes that were pushed while it was on its way: it can be older than they are.
 * `pushed` also says HELLO for a new connection: what happened before that was not pushed, so the answer is asked for again.
 */
export async function withChanges<T>(
  pushed: Emitter<Change>,
  request: () => Promise<T>,
  apply: (data: T, change: Change) => T,
): Promise<T> {
  let meanwhile: Change[];
  const stop = pushed.on((c) => meanwhile.push(c));
  try {
    let data: T;
    do {
      meanwhile = [];
      data = await request();
    } while (meanwhile.some((c) => c.op === WebSocketOP.HELLO));
    return meanwhile.reduce(apply, data);
  } finally {
    stop();
  }
}

/**
 * Wait for the answer to a change that this tab asked for, and take it over too: the push about it can be missing, without
 * a connection or with an older server. When it did come meanwhile, something newer may have come after it already.
 * `already`: the status that says that it is so without us.
 */
export async function takeOver<R extends { ok: boolean; status: number }>(
  pushed: Emitter<Change>,
  apply: (change: Change) => void,
  change: Change,
  answer: Promise<R | undefined>,
  already?: number,
): Promise<R | undefined> {
  const about = ({ op, d }: Change) => [op, d.id, d.guildId, d.userId].join();
  let told = false;
  const stop = pushed.on((c) => void (told ||= isChange(c) && about(c) === about(change)));
  const res = await answer;
  stop();
  if (res && (res.ok || res.status === already) && !told) apply(change);
  return res;
}
