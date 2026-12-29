import { DOMAIN } from './address';

/** `noro`, or `noro@b.example` for somebody from another server */
const NAME = `\\w(?:[\\w.-]*\\w)?(?:@${DOMAIN})?`;
const typed = new RegExp(`(?<![\\w<./@-])@(${NAME})(?=[\\s,.!?:;)'"]|$)`, 'g');
const marked = new RegExp(`<@([\\w.-]+(?:@${DOMAIN})?)>`, 'g');

/**
 * Marks every `@name` in a message as `<@name>`, the form the server resolves (it turns unknown names back into `@name`).
 * Names may contain `-` and `.` but a trailing one is punctuation. Addresses such as `a@b.c` and links are left alone.
 */
export const markMentions = (text: string) =>
  text.replace(typed, '<@$1>');

/** Message text the way people see it: `<@name>` is shown as `@name`. */
export const plainMentions = (text: string) => text.replace(marked, '@$1');

/** The longest message, in the characters `messageLength` counts. The server has the same limit for its channels. */
export const MAX_MESSAGE = 4000;

/** How many characters of a message people see. The server counts like this too, so one emoji is one character for most of them. */
export const messageLength = (text: string) => [...plainMentions(text.trim())].length;
