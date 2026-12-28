// What a server sends, brought into the shape that the pages draw. Anybody can run a server, and a page that meets a missing
// name or a broken date while it is drawn stops for good. What can't be shown is left out, with one entry of a list and not
// with the whole of it. Fields nobody here knows are passed on.
import { WebSocketOP } from '../types/values';
import type { IChannel, IEmbed, IGuild, IMessage, IUser } from '../types/delta';
import type { CATEGORY_OBJECT, GIF_OBJECT, MEDIA_OBJECT } from '../types/gif';
import type { WireMessage } from '../dm/api';
import type { RealtimeMessage } from './realtime';

/** More than any page of an honest answer; without an end the memory of this device would be the limit. */
const MAX_BYTES = 16 * 1024 * 1024;
/** A server takes 4000 characters, but the mentions in them show the present names, which can be longer. The parser has a limit of its own. */
const MAX_CONTENT = 40_000;
/** as many people as a server takes in a message */
const MAX_MENTIONS = 50;
/** a page of the log has 100 messages */
const MAX_MESSAGES = 200;

type Rough = Record<string, any>;
const rough = (v: unknown): Rough | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? v : undefined;

/** An id goes into addresses and into the names of stored values: `u1`, or `u1@example.org`. */
export const isId = (v: unknown): v is string =>
  typeof v === 'string' && /^[\w-][\w@.:+-]{0,127}$/.test(v);
export const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const isDate = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isId) : []);
/** The entries of a table whose values are texts. */
const texts = (v: unknown, max = Infinity): Record<string, string> =>
  Object.fromEntries(
    Object.entries(rough(v) ?? {})
      .filter(([, x]) => typeof x === 'string')
      .slice(0, max),
  );
const numbers = (v: unknown): Record<string, number> =>
  Object.fromEntries(Object.entries(rough(v) ?? {}).map(([key, x]) => [key, number(x)]));
const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** The entries that `shape` can make something of, each id once: a list with the same id twice can't be drawn. */
export function list<T extends { id: string }>(
  v: unknown,
  shape: (entry: unknown) => T | undefined,
): T[] {
  const known = new Map<string, T>();
  for (const entry of Array.isArray(v) ? v : []) {
    const good = shape(entry);
    if (good && !known.has(good.id)) known.set(good.id, good);
  }
  return [...known.values()];
}
/** Anything that has an id. */
export const entry = (v: unknown): (Rough & { id: string }) | undefined =>
  isId(rough(v)?.id) ? (v as Rough & { id: string }) : undefined;

export function user(v: unknown): IUser | undefined {
  const u = entry(v);
  return (
    u &&
    ({
      ...u,
      username: text(u.username) || 'Unknown user',
      handle: text(u.handle),
      avatar: text(u.avatar, 4000) || null,
      roles: number(u.roles),
    } as IUser)
  );
}

function channel(v: unknown): IChannel | undefined {
  const c = entry(v);
  return (
    c &&
    ({
      ...c,
      name: text(c.name),
      members: ids(c.members),
      permissions: number(c.permissions),
    } as IChannel)
  );
}

/** `members` is left out when it is missing: a push about a server we are in does without it, see `changeSelf`. */
export function guild(v: unknown): IGuild | undefined {
  const g = entry(v);
  return (
    g &&
    ({
      ...g,
      name: text(g.name) || g.id,
      icon: text(g.icon, 4000) || null,
      channels: list(g.channels, channel),
      ...('members' in g && { members: ids(g.members) }),
    } as IGuild)
  );
}

/** The answer of `/users/@me`. */
export function self(v: unknown): IUser | undefined {
  const me = user(v);
  return (
    me && { ...me, guilds: list(me.guilds, guild).map((g) => ({ ...g, members: g.members ?? [] })) }
  );
}

function embed(v: unknown): IEmbed | undefined {
  const e = rough(v);
  if (!e) return undefined;
  const image = rough(e.image);
  const url = text(image?.url, 4000);
  return {
    ...e,
    image: url ? { url, width: number(image!.width), height: number(image!.height) } : undefined,
  } as IEmbed;
}

export function message(v: unknown): IMessage | undefined {
  const m = entry(v);
  if (!m || !isId(m.channelId) || !isDate(m.createdAt)) return undefined;
  return {
    ...m,
    guildId: isId(m.guildId) ? m.guildId : null,
    content: text(m.content, MAX_CONTENT),
    author: user(m.author) ?? {
      id: '',
      username: 'Unknown user',
      handle: '',
      avatar: null,
      roles: 0,
    },
    embeds: (Array.isArray(m.embeds) ? m.embeds : [])
      .slice(0, 20)
      .map(embed)
      .filter((e) => !!e),
    mentions: texts(m.mentions, MAX_MENTIONS),
  } as unknown as IMessage;
}

/** A page of the log, or nothing when it is none. */
export function messagePage(
  v: unknown,
): { currentPage: number; pages: number; messages: IMessage[] } | undefined {
  const p = rough(v);
  return p && Array.isArray(p.messages)
    ? {
        currentPage: number(p.currentPage),
        pages: number(p.pages),
        messages: list(p.messages.slice(-MAX_MESSAGES), message),
      }
    : undefined;
}

/** An encrypted message. What is in it is checked where it is decrypted. */
export function sealed(v: unknown): WireMessage | undefined {
  const m = entry(v);
  const author = user(m?.author);
  if (!m || !author || !isId(m.channelId) || !isDate(m.createdAt)) return undefined;
  const c = rough(m.ciphertext);
  const ciphertext = c && typeof c.body === 'string' && typeof c.type === 'number' ? c : null;
  return {
    ...m,
    author,
    expiresAt: isDate(m.expiresAt) ? m.expiresAt : null,
    ciphertext,
  } as unknown as WireMessage;
}

/** What the socket pushes, or nothing when it can't be used. */
export function frame({ op, d }: RealtimeMessage): RealtimeMessage | undefined {
  switch (op) {
    case WebSocketOP.MESSAGE_CREATE:
    case WebSocketOP.MESSAGE_UPDATE:
    case WebSocketOP.MENTION: {
      const good = rough(d)?.encrypted ? sealed(d) : message(d);
      return good && { op, d: good };
    }
    case WebSocketOP.MESSAGE_DELETE:
      return entry(d) && { op, d };
    case WebSocketOP.HELLO: {
      const { unreadMessages, unreadMentions, readPositions, ...rest } = rough(d) ?? {};
      return {
        op,
        d: {
          ...rest,
          unreadMessages: numbers(unreadMessages),
          ...(rough(unreadMentions) && { unreadMentions: numbers(unreadMentions) }),
          ...(rough(readPositions) && { readPositions: texts(readPositions) }),
        },
      };
    }
    case WebSocketOP.READ:
      return isId(rough(d)?.channelId) && isId(d.messageId)
        ? { op, d: { ...d, unread: number(d.unread), mentions: number(d.mentions) } }
        : undefined;
    case WebSocketOP.GUILD_CREATE: {
      const g = guild(d);
      return g && { op, d: g };
    }
    case WebSocketOP.GUILD_UPDATE:
      return (
        entry(d) && {
          op,
          d: {
            ...d,
            ...('name' in d && { name: text(d.name) || d.id }),
            ...('icon' in d && { icon: text(d.icon, 4000) || null }),
          },
        }
      );
    case WebSocketOP.USER_UPDATE: {
      const u = user(d);
      if (!u) return undefined;
      const { handle: _none, ...said } = u;
      return { op, d: 'handle' in d ? u : said }; // what is not said stays as it is
    }
    case WebSocketOP.MEMBER_JOIN: {
      const u = user(rough(d)?.user);
      return u && isId(d.guildId)
        ? { op, d: { ...d, user: u, memberCount: number(d.memberCount) } }
        : undefined;
    }
    case WebSocketOP.MEMBER_LEAVE:
    case WebSocketOP.GUILD_DELETE:
      return isId(rough(d)?.guildId) ? { op, d } : undefined;
    default:
      return { op, d };
  }
}

const picture = (v: unknown): v is MEDIA_OBJECT =>
  typeof rough(v)?.url === 'string' && Array.isArray(rough(v)!.dims);
/** A GIF to pick: the small one is shown, the big one is sent. */
export function gif(v: unknown): GIF_OBJECT | undefined {
  const g = entry(v);
  return g && picture(g.media_formats?.tinygif) && picture(g.media_formats?.gif)
    ? (g as unknown as GIF_OBJECT)
    : undefined;
}
export const gifCategories = (v: unknown): CATEGORY_OBJECT[] =>
  (Array.isArray(v) ? v : [])
    .filter((c) => typeof rough(c)?.name === 'string' && typeof c.image === 'string')
    .slice(0, 100);

/** The same answer, which breaks off when there is no end to it. Whoever reads it sees that as a server that went away. */
export function limited(res: Response, max = MAX_BYTES): Response {
  if (!res.body) return res;
  // these have no body, but Chromium has a stream for it, which the new answer would not take
  if ([204, 205, 304].includes(res.status)) return new Response(null, res);
  let seen = 0;
  const count = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      seen += chunk.byteLength;
      if (seen > max) out.error(new Error('This answer is too long.'));
      else out.enqueue(chunk);
    },
  });
  return new Response(res.body.pipeThrough(count), res);
}
