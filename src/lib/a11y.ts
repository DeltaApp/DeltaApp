import { writable } from 'svelte/store';

/** Text for the polite live region in the chat layout. */
export const announcement = writable('');

let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * Say something to screen readers without moving focus. The region is emptied first so that the
 * same sentence twice in a row (two "ok" messages) is still read out.
 */
export function announce(text: string) {
  announcement.set('');
  clearTimeout(timer);
  timer = setTimeout(() => announcement.set(text.replace(/\s+/g, ' ').trim().slice(0, 200)), 60);
}

/** What a new message sounds like: "mira: text", or what it carries when it has no text. */
export function describeMessage(m: {
  content?: string;
  embeds?: unknown[];
  author?: { username?: string };
}): string {
  const who = m.author?.username ?? 'Someone';
  const text = (m.content ?? '')
    .replace(/<@!?(\w+)>/g, '@mention')
    .replace(/\|\|[\s\S]*?\|\|/g, 'spoiler')
    .replace(/```[\s\S]*?```/g, 'code block');
  if (text.trim()) return `${who}: ${text}`;
  return m.embeds?.length ? `${who} sent an attachment` : `${who} sent a message`;
}
