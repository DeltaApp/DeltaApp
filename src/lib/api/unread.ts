import { derived, get, writable } from 'svelte/store';
import { isTauri } from '@tauri-apps/api/core';
import type { IMessage } from '$lib/types/delta';
import { getMessages } from './message';
import { apiUrl, scoped } from './host';
import { authFetch, onSessionEnd } from './session';

/**
 * What is unread, and how far each chat was read. Works the same on web and in the Tauri app.
 *
 * The server keeps one read position per channel. HELLO brings them with the counts of what was missed, READ says that another
 * page or device of ours has read further, and what is pushed counts on top. A server from before that has none of it: then
 * everything is counted here, from what is pushed, and kept in localStorage.
 *
 * Direct messages have a key of their own (`dmKey`). The server cannot read them, so only their position comes from it;
 * `$lib/dm/store` does the counting.
 */
export type Unread = Record<string, { count: number; mentions: number }>;

const KEY = scoped('delta:unread');
const OWNER = scoped('delta:unread-user');
const BASE_TITLE = 'Delta';

function load(): Unread {
  try {
    const kept = Object.entries<any>(JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}).filter(
      ([, c]) => c?.count > 0,
    );
    // older versions wrote `mention: true`
    return Object.fromEntries(
      kept.map(([key, c]) => [
        key,
        { count: c.count, mentions: c.mentions ?? (c.mention ? 1 : 0) },
      ]),
    );
  } catch {
    return {};
  }
}

export const unread = writable<Unread>(typeof localStorage === 'undefined' ? {} : load());

unread.subscribe((v) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* storage unavailable: counts just won't survive a reload */
  }
});

/** Call when the signed-in user is known: counts left by another account on this device are dropped. */
export function unreadFor(userId: string) {
  try {
    if (localStorage.getItem(OWNER) === userId) return;
    localStorage.setItem(OWNER, userId);
  } catch {
    return; // storage unavailable: nothing was kept from another account either
  }
  unread.set({});
}

export const dmKey = (channelId: string) => `dm:${channelId}`;
export const isDm = (key: string) => key.startsWith('dm:');

function setCount(key: string, count: number, mentions: number) {
  unread.update(({ [key]: _old, ...rest }) =>
    count > 0 ? { ...rest, [key]: { count, mentions } } : rest,
  );
}

/** Ids hold the second they were made in, so the longer or the greater one is newer. Within a second that is only a guess. */
const newer = (a: string, b: string) => a.length > b.length || (a.length === b.length && a > b);
/** older than any message */
const START = 'm0';

// ---- how far it was read -------------------------------------------------------------------------------

/** the last message read, by the keys of `unread` */
let positions: Record<string, string> = {};
/** the server keeps positions */
let synced = false;
/** messages that were counted one by one as they came in. Deleting one takes it back, and MENTION and MESSAGE_CREATE of it are one */
const counted = new Map<string, { key: string; mention: boolean }>();

/** What comes after a message in a log. */
export function after<T extends { id: string }>(log: T[], messageId: string): T[] {
  const at = log.findIndex((m) => m.id === messageId);
  // it was deleted, or it is not in this log: its id still says when it was
  return at < 0 ? log.filter((m) => newer(m.id, messageId)) : log.slice(at + 1);
}

/** Read up to this message: only what was pushed after it is left, and what the server counts (`left`) if it said so. */
function readTo(key: string, messageId: string, left?: { unread: number; mentions: number }) {
  const pushed = [...counted]
    .filter(([, c]) => c.key === key)
    .map(([id, { mention }]) => ({ id, mention }));
  // the server can have counted before the newest one was stored; about a message that was not pushed here it knows best
  const still = new Set(left && !counted.has(messageId) ? [] : after(pushed, messageId));
  for (const m of pushed) if (!still.has(m)) counted.delete(m.id);
  if (!get(unread)[key]) return;
  setCount(
    key,
    Math.max(left?.unread ?? 0, still.size),
    Math.max(left?.mentions ?? 0, [...still].filter((m) => m.mention).length),
  );
}

type Hello = {
  unreadMessages?: Record<string, number> | 0;
  unreadMentions?: Record<string, number>;
  readPositions?: Record<string, string>;
};
/** What HELLO said, until we know the channel: a server joined on another device can turn up in our list after it. */
let news = new Map<string, { position: string; count: number; mentions: number }>();

function adopt(channelIds: string[]) {
  const known = channelIds.filter((id) => news.has(id));
  if (!known.length) return;
  const now = { ...get(unread) };
  for (const id of known) {
    const { position, ...counts } = news.get(id)!;
    news.delete(id);
    positions[id] = position;
    if (counts.count) now[id] = counts;
    else delete now[id];
  }
  unread.set(now);
}

/** HELLO: the server has counted what was missed in the channels we can open, so its numbers replace ours. */
export function noteHello(d: Hello, channelIds: string[]) {
  // a server that keeps none, or that cannot say right now: go on with what was counted here
  if (!d.readPositions) return;
  synced = true;
  const { readPositions, unreadMentions = {} } = d;
  const counts = d.unreadMessages || {};
  const ids = [...channelIds, ...Object.keys(counts), ...Object.keys(readPositions)];
  // a channel without a position was empty before, so all of it is new
  news = new Map(
    ids.map((id) => [
      id,
      {
        position: readPositions[id] ?? START,
        count: counts[id] ?? 0,
        mentions: unreadMentions[id] ?? 0,
      },
    ]),
  );
  positions = {};
  adopt(channelIds);
  // the others are direct messages, or in a server we have not heard of
  for (const [id, position] of Object.entries(readPositions))
    if (news.has(id)) positions[dmKey(id)] = position;
  for (const [id, { key }] of counted)
    if (key in positions && !newer(id, positions[key])) counted.delete(id);
  // what was read while it could not be reported, less what the server knows by now
  for (const [key, { messageId }] of unsent) if (positions[key] === messageId) unsent.delete(key);
  clearTimeout(timer);
  timer = setTimeout(report); // the open chat has its say first, so that one report is enough
}

/** READ: another page or device has read further, or we wrote something there. What is new does not come this way, it is pushed. */
export function noteRead(d: {
  channelId: string;
  guildId: string | null;
  messageId: string;
  unread: number;
  mentions: number;
}) {
  const key = d.guildId ? d.channelId : dmKey(d.channelId);
  const later = news.get(key);
  if (later) {
    if (d.unread <= later.count)
      news.set(key, { position: d.messageId, count: d.unread, mentions: d.mentions });
    return;
  }
  if (unsent.get(key)?.messageId === d.messageId) unsent.delete(key); // no need to say it again
  if (positions[key] === d.messageId) return;
  // of two that arrive in the wrong order, the older one has more left than we show. Direct messages are counted here, see recountDirect
  if (!isDm(key) && d.unread > (get(unread)[key]?.count ?? 0)) return;
  positions[key] = d.messageId;
  if (!isDm(key)) readTo(key, d.messageId, d);
}

// ---- counting what comes in ----------------------------------------------------------------------------

/** One more message, unless it is being read right now. */
function countMessage(key: string, messageId: string, mention = false) {
  if (reading(key) || counted.has(messageId)) return;
  counted.set(messageId, { key, mention });
  const later = news.get(key);
  if (later)
    return void news.set(key, {
      ...later,
      count: later.count + 1,
      mentions: later.mentions + (mention ? 1 : 0),
    });
  const { count, mentions } = get(unread)[key] ?? { count: 0, mentions: 0 };
  setCount(key, count + 1, mentions + (mention ? 1 : 0));
}

/** A message arrived over the socket: as MESSAGE_CREATE, and just before that as MENTION (`mentioned`) if it mentions us. */
export function noteMessage(m: IMessage, selfId: string | undefined, mentioned = false) {
  if (!m.channelId || m.author?.id === selfId) return;
  // read on another device, and READ was faster. Only this very one: within a second a later message can have the smaller id
  if (positions[m.channelId] === m.id) return;
  countMessage(m.channelId, m.id, mentioned || (!!selfId && !!m.mentions?.[selfId]));
}

/** A direct message that is new on this device, unless another one of ours has shown it already. */
export function noteDirect(m: { id: string; channelId: string }) {
  const key = dmKey(m.channelId);
  if (!positions[key] || newer(m.id, positions[key])) countMessage(key, m.id);
}

/** The position in a direct message conversation can have moved. Only its log on this device says how many are left. */
export function recountDirect<T extends { id: string }>(
  channelId: string,
  log: T[],
  theirs: (m: T) => boolean,
) {
  const key = dmKey(channelId);
  const now = get(unread)[key];
  if (!now || !positions[key]) return;
  const left = new Set(
    after(log, positions[key])
      .filter(theirs)
      .map((m) => m.id),
  );
  for (const [id, c] of counted) if (c.key === key && !left.has(id)) counted.delete(id);
  setCount(key, Math.min(now.count, left.size), 0);
}

/** A deleted message is not waiting to be read any more. */
export function noteDeleted(messageId: string) {
  const c = counted.get(messageId);
  if (!c) return;
  counted.delete(messageId);
  const now = get(unread)[c.key];
  if (now) setCount(c.key, now.count - 1, now.mentions - (c.mention ? 1 : 0));
}

/** Forget channels we cannot open any more (a server left or deleted), or their count could never be cleared. */
export function keepUnread(channelIds: string[]) {
  adopt(channelIds);
  const gone = (key: string) => !isDm(key) && !channelIds.includes(key);
  for (const key of Object.keys(get(unread)).filter(gone)) clearUnread(key);
  // who comes back starts afresh
  for (const key of Object.keys(positions).filter(gone)) delete positions[key];
  for (const key of [...unsent.keys()].filter(gone)) unsent.delete(key);
}

export function clearUnread(key: string) {
  for (const [id, c] of counted) if (c.key === key) counted.delete(id);
  if (get(unread)[key]) setCount(key, 0, 0);
}

// ---- reading -------------------------------------------------------------------------------------------

/** the chat that is open, and whether the end of its log is in sight with nothing missing before it */
let open: { key: string; atEnd: () => boolean } | undefined;

/**
 * An open chat says so for as long as it is there: what comes in while `atEnd` is read. That must not be true while messages can be
 * missing in the log: reading the newest one reads all before it. Returns how to stop.
 */
export function attend(key: string, atEnd: () => boolean): () => void {
  const mine = (open = { key, atEnd });
  return () => {
    if (open === mine) open = undefined;
    report();
  };
}

/** Is this the window the person is looking at? */
export const looking = () => !document.hidden && document.hasFocus();
/** Is what comes in there on screen: in the open chat, at the end of it, in the window the person is looking at? */
export const reading = (key: string) => open?.key === key && open.atEnd() && looking();

/** positions the server was not told yet. One that failed waits here for the next one */
let unsent = new Map<string, { guildId?: string; channelId: string; messageId: string }>();
// a new one for whoever signs in next: a report that fails after that puts its position back into the old one
onSessionEnd(() => void (unsent = new Map()));
let timer: ReturnType<typeof setTimeout> | undefined;
// not at every message of a fast conversation, and at random, as everybody who has the channel open reads it at the same moment
const reportSoon = () => (timer ??= setTimeout(report, 1000 + Math.random() * 2000));
if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => document.hidden && report()); // maybe for good

/** The newest message of the open chat is on screen, and nothing is missing before it. */
export function seen(m: { guildId?: string; channelId: string; id: string }) {
  const key = m.guildId ? m.channelId : dmKey(m.channelId);
  clearUnread(key);
  if (positions[key] === m.id) return;
  positions[key] = m.id;
  unsent.set(key, { guildId: m.guildId, channelId: m.channelId, messageId: m.id });
  reportSoon();
}

const tell = ({
  guildId,
  channelId,
  messageId,
}: {
  guildId?: string;
  channelId: string;
  messageId: string;
}) => {
  const id = encodeURIComponent(channelId);
  return authFetch(
    guildId ? apiUrl(`/channels/${guildId}/${id}/read`) : apiUrl(`/direct/${id}/read`),
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId }),
      keepalive: true, // also from a page that is being closed
    },
  ).catch(() => undefined);
};

/** Tell the server how far it was read. A failure is nobody's concern: the next report has it again. */
function report() {
  clearTimeout(timer);
  timer = undefined;
  if (!synced) return;
  const mine = unsent;
  for (const [key, position] of [...mine]) {
    mine.delete(key);
    void tell(position).then((res) => {
      // refused for good: the channel is gone, or the message
      if (res && res.status < 500 && res.status !== 429) return;
      if (!mine.has(key)) mine.set(key, position);
    });
  }
}

/** "Mark as read" for these channels, up to the newest message in them. False when that did not work for all of them. */
export async function markRead(channels: { id: string; guildId: string }[]): Promise<boolean> {
  const mine = unsent;
  const done = await Promise.all(
    channels.map(async ({ id, guildId }) => {
      if (!get(unread)[id]) return true;
      const page = synced
        ? await getMessages({ guildId, channelId: id }).catch(() => undefined)
        : { messages: [] };
      if (mine !== unsent) return false; // the session has ended meanwhile
      const newest = page?.messages.at(-1);
      if (newest && !(await tell({ guildId, channelId: id, messageId: newest.id }))?.ok)
        return false;
      if (newest) {
        positions[id] = newest.id;
        readTo(id, newest.id);
      } else if (page) clearUnread(id);
      return !!page;
    }),
  );
  return done.every(Boolean);
}

// ---- where the line "New messages" stands --------------------------------------------------------------

/**
 * Where a chat was left off: after `position`. HELLO knew none for a channel of a server joined since, and for a direct message
 * nobody read before: there it is at `first`, the first message that was counted here.
 */
export type Left = { position?: string; first?: string; count: number };

export function leftOff(key: string): Left | undefined {
  if (!synced) return undefined;
  const first = [...counted].find(([, c]) => c.key === key)?.[0];
  return { position: positions[key], first, count: get(unread)[key]?.count ?? 0 };
}

/**
 * The first unread message of a log, or 'earlier' when it is further up than the log goes. `theirs`: what I wrote is never new.
 * `whole`: there is nothing before this log.
 */
export function firstNew<T extends { id: string }>(
  log: T[],
  { position, first, count }: Left,
  theirs: (m: T) => boolean,
  whole: boolean,
): T | 'earlier' | undefined {
  if (!position) return log.find((m) => m.id === first);
  if (!log.some((m) => m.id === position)) {
    if (!count) return undefined;
    if (!whole && log.length && newer(log[0].id, position)) return 'earlier';
  }
  return after(log, position).find(theirs);
}

// ---- showing it ----------------------------------------------------------------------------------------

export const badge = (count: number) => (count > 99 ? '99+' : String(count));

/** What a mark says to screen readers, such as "3 unread messages, 1 mention". */
export function spoken({ count, mentions }: { count: number; mentions: number }) {
  const some = (n: number, what: string) => `${badge(n)} ${what}${n === 1 ? '' : 's'}`;
  return some(count, 'unread message') + (mentions ? `, ${some(mentions, 'mention')}` : '');
}

/** every unread message */
const total = derived(unread, ($u) => Object.values($u).reduce((n, c) => n + c.count, 0));

/** The number on the app's icon in the dock or taskbar. */
export async function showBadge(count: number) {
  if (!isTauri()) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    // undefined clears the badge; unsupported platforms (or a missing permission) just throw, which is fine
    await getCurrentWindow().setBadgeCount(count || undefined);
  } catch {
    /* badge is optional */
  }
}

/** Keeps "(3) Delta" in the tab/window title, and the dock/taskbar badge in the desktop app. Returns how to stop. */
export function followTotal(): () => void {
  const title = () => {
    const count = get(total);
    const base = document.title.replace(/^\(\d+\+?\)\s*/, '') || BASE_TITLE;
    const next = count ? `(${badge(count)}) ${base}` : base;
    if (document.title !== next) document.title = next;
  };
  // every page writes a title of its own over it
  const pages = new MutationObserver(title);
  pages.observe(document.querySelector('title')!, { childList: true });
  const off = total.subscribe((count) => {
    title();
    void showBadge(count);
  });
  return () => {
    pages.disconnect();
    off();
  };
}
