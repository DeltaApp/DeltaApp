import { get } from 'svelte/store';
import { sendMessage } from './message';
import { draft, outbox, type OutboxItem } from '$lib/store.svelte';

type Draft = Pick<OutboxItem, 'guildId' | 'channelId' | 'content' | 'embeds'>;

const patch = (id: string, change: Partial<OutboxItem>) =>
  outbox.update((all) => all.map((m) => (m.id === id ? { ...m, ...change } : m)));

function reason(e: unknown): string {
  const err = e as { status?: number; body?: { message?: string } };
  if (err?.body?.message) return err.body.message;
  if (err?.status === 401) return 'You are signed out.';
  if (err?.status === 403) return 'You are not allowed to post here.';
  if (err?.status === 429) return 'Too many messages. Wait a moment.';
  if (err?.status && err.status >= 500) return 'The server had a problem.';
  return 'Could not reach the server.';
}

async function attempt(item: OutboxItem) {
  patch(item.id, { status: 'sending', error: undefined });
  try {
    await sendMessage({
      content: item.content,
      embeds: item.embeds,
      guildId: item.guildId,
      channelId: item.channelId,
    });
    // the message itself arrives over the realtime connection
    outbox.update((all) => all.filter((m) => m.id !== item.id));
  } catch (e) {
    patch(item.id, { status: 'failed', error: reason(e) });
  }
}

/** Send a message and keep track of it until the server accepts it, so a failure is never silent. */
export function queueSend(message: Draft) {
  const item: OutboxItem = { ...message, id: crypto.randomUUID(), status: 'sending' };
  outbox.update((all) => [...all, item]);
  return attempt(item);
}

export function retrySend(id: string) {
  const item = get(outbox).find((m) => m.id === id);
  if (item && item.status === 'failed') return attempt(item);
}

export function discardSend(id: string) {
  outbox.update((all) => all.filter((m) => m.id !== id));
}

/** Put a failed text message back into the composer for editing. */
export function editSend(id: string) {
  const item = get(outbox).find((m) => m.id === id);
  if (!item) return;
  if (item.content) draft.set(item.content);
  discardSend(id);
}
