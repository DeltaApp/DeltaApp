import { writable } from 'svelte/store';
import { shortName } from './address';
import { plainMentions } from './mentions';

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

/** How a script scrolls: the rule for less motion in app.scss does not reach that. */
export const smoothly = (): ScrollBehavior =>
  matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';

/**
 * The text of a message where it is not drawn: nobody has asked for what is in a spoiler there. Which `||` belong together
 * only the parser of the messages can say, so all from the first to the last is left out. It doesn't see the signs taken out here.
 */
export const plainText = (content: string) =>
  plainMentions(content.replace(/[\u202d\u202e\f\v]/g, ''))
    .replace(/\|\|[\s\S]*\|\|/, 'spoiler')
    .replace(/```[\s\S]*?```/g, 'code block');

/** What a new message sounds like: "mira: text", or what it carries when it has no text. */
export function describeMessage(m: {
  content?: string;
  embeds?: unknown[];
  unverified?: boolean;
  author?: { username?: string; domain?: string };
}): string {
  const who = `${shortName({ username: m.author?.username ?? 'Someone', domain: m.author?.domain })}${m.unverified ? ' (not confirmed)' : ''}`;
  const text = plainText(m.content ?? '');
  if (text.trim()) return `${who}: ${text}`;
  return m.embeds?.length ? `${who} sent an attachment` : `${who} sent a message`;
}
