import { get } from 'svelte/store';
import { isDeleted, liveFrames, reconnected, sent } from './live';
import { getMessages, newestIn, noteTime, sendMessage } from './message';
import { refusal } from './refusal';
import { onSessionEnd } from './session';
import { PATIENCE, within } from './within';
import { withEmoji } from '$lib/emoji/catalog';
import { plainMentions } from '$lib/mentions';
import { currentUser, draft, outbox, type OutboxItem } from '$lib/store.svelte';
import type { IMessage } from '$lib/types/delta';
import { WebSocketOP } from '$lib/types/values';

type Draft = Pick<OutboxItem, 'guildId' | 'channelId' | 'content' | 'embeds'>;

const patch = (id: string, change: Partial<OutboxItem>) =>
  outbox.update((all) => all.map((m) => (m.id === id ? { ...m, ...change } : m)));

function reason(e: unknown): string {
  const err = e as { status?: number; body?: { message?: string; code?: string } };
  if (err?.body?.code && err.body.message) return err.body.message; // about another server
  // 401 when looking for a message in a channel one can't read any more. Being signed out ends the session, and this page
  if (err?.status === 401 || err?.status === 403) return 'You are not allowed to post here.';
  if (err?.status === 429) return 'Too many messages. Wait a moment.';
  return err?.status ? refusal(err.status, err.body?.message) : 'Could not connect.';
}

/** Messages of ours that belong to an item already: two with the same words must not be taken for one. */
const taken = new Set<string>();

function arrived(id: string, message: IMessage) {
  taken.add(message.id);
  discardSend(id);
}

/**
 * A message whose answer was lost, if it is on the server: among the newest, back to the last one there was when it was
 * written. The nonce alone won't do: the server forgets it after ten minutes, and older ones never knew it.
 */
async function findLost(
  { guildId, channelId, after, content, embeds }: OutboxItem,
  signal: AbortSignal,
): Promise<IMessage | undefined> {
  const seen = (text = '') => plainMentions(text).trim().toLowerCase(); // the server corrects the case of names
  let before: string | undefined;
  for (let i = 0; i < 10; i++) {
    const page = await getMessages({ guildId, channelId, before, signal });
    const since = page.messages.filter((m) => new Date(m.createdAt).getTime() > after);
    const found = since.find(
      (m) =>
        m.author.id === get(currentUser).id &&
        !taken.has(m.id) &&
        seen(m.content) === seen(content) &&
        m.embeds?.[0]?.image?.url === embeds?.[0]?.image?.url,
    );
    // a page that is short can still have more before it, see `messagesAfter`
    if (found || !page.messages.length || since.length < page.messages.length) return found;
    before = page.messages[0].id;
  }
}

/** Gets the message onto the server and returns it as it is there. Nothing if it turned up in another way meanwhile. */
async function deliver(item: OutboxItem, signal: AbortSignal): Promise<IMessage | undefined> {
  // once it may be on the server its text stays as it is
  if (item.content && !item.lost) item = { ...item, content: await withEmoji(item.content) };
  patch(item.id, { content: item.content });
  const found = item.lost && (await findLost(item, signal));
  if (found) return found;
  if (!get(outbox).some((m) => m.id === item.id)) return;
  return sendMessage({ ...item, nonce: item.id, signal });
}

async function attempt(item: OutboxItem) {
  patch(item.id, { status: 'sending', error: undefined });
  // Trying again is safe, waiting on would hold up the next messages. What comes too late is stopped by the signal: a
  // message must not go out by itself after the reader was told that it did not.
  const signal = AbortSignal.timeout(PATIENCE);
  try {
    const message = await within(signal, deliver(item, signal));
    if (!message) return;
    arrived(item.id, message);
    if (!isDeleted(message)) sent.emit(message);
  } catch (e) {
    const { status = 0 } = e as { status?: number };
    const refused = status >= 400 && status < 500; // anything else leaves it open whether the server has it
    const gone = status === 410;
    patch(item.id, {
      status: 'failed',
      error: reason(e),
      lost: !gone && (item.lost || !refused),
      gone,
    });
  }
}

// our own message, pushed by the server: faster than the answer, or there although the answer is lost
liveFrames.on(({ op, d }) => {
  if (op !== WebSocketOP.MESSAGE_CREATE) return;
  noteTime(d);
  if (d.nonce) arrived(d.nonce, d);
});

// An answer is mostly lost together with the connection. Once that is back, see what became of the message, but never
// send it by itself: it may be too late for what it says.
reconnected.on(async () => {
  for (const item of get(outbox).filter((m) => m.status === 'failed' && m.lost)) {
    const message = await findLost(item, AbortSignal.timeout(PATIENCE)).catch(() => undefined);
    if (message) arrived(item.id, message);
  }
});

/** the last send of each channel: the next one waits for it, or quick messages could arrive in another order */
const last = new Map<string, Promise<void>>();
// what still waits must not go out in the name of whoever signs in next: `deliver` sends only what is in the outbox
onSessionEnd(() => {
  last.clear();
  outbox.set([]);
});

/** Send a message and keep track of it until the server accepts it, so a failure is never silent. */
export function queueSend(message: Draft) {
  const item: OutboxItem = {
    ...message,
    // not randomUUID: pages that are served over plain http don't have it
    id: btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))),
    status: 'sending',
    after: newestIn(message.channelId),
  };
  outbox.update((all) => [...all, item]);
  const turn = (last.get(item.channelId) ?? Promise.resolve()).then(() => attempt(item));
  last.set(item.channelId, turn);
  return turn;
}

export function retrySend(id: string) {
  const item = get(outbox).find((m) => m.id === id);
  if (item && item.status === 'failed') return attempt(item);
}

export function discardSend(id: string) {
  outbox.update((all) => all.filter((m) => m.id !== id));
}

/** Put a failed text message back into the composer for editing, after what is already being written there. */
export function editSend(id: string) {
  const item = get(outbox).find((m) => m.id === id);
  if (!item) return;
  if (item.content) draft.update((d) => (d?.trim() ? `${d}\n${item.content}` : item.content));
  discardSend(id);
}
