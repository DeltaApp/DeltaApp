import twemoji from '@twemoji/api';
import data from './data.json';

/** [glyph, twemoji file stem, name, group index, search tags] */
export type EmojiEntry = [string, string, string, number, string];

export const emojiGroups: string[] = data.groups;
export const emojiList = data.emoji as EmojiEntry[];

// Twemoji SVGs come from the `@twemoji/svg` package and are emitted as build assets (never a CDN).
// `no-inline` keeps Vite from base64-ing the small ones into the JS bundle.
const files = import.meta.glob('/node_modules/@twemoji/svg/*.svg', {
  query: '?no-inline',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const urls = new Map<string, string>();
for (const [path, url] of Object.entries(files)) {
  urls.set(path.slice(path.lastIndexOf('/') + 1, -'.svg'.length), url);
}

/** Twemoji file stem for an emoji glyph, e.g. "1f600" (the library applies the FE0F rules). */
export function emojiFile(glyph: string): string | undefined {
  let icon: string | undefined;
  twemoji.parse(glyph, {
    callback: (i) => {
      icon = i;
      return false;
    },
  });
  return icon && urls.has(icon) ? icon : undefined;
}

export const emojiSrc = (file: string) => urls.get(file) ?? '';

export type TextPart = { text: string } | { glyph: string; file: string };

const MARK = '\u0000';

/** Split text into plain runs and Twemoji glyphs. Emoji the bundled set lacks stay as text. */
export function splitEmoji(text: string): TextPart[] {
  if (!twemoji.test(text)) return [{ text }];
  const found: string[] = [];
  const marked = twemoji.replace(text, (m) => {
    found.push(m);
    return MARK;
  });
  const out: TextPart[] = [];
  marked.split(MARK).forEach((run, i) => {
    if (run) out.push({ text: run });
    const glyph = found[i];
    if (glyph === undefined) return;
    const file = emojiFile(glyph);
    out.push(file ? { glyph, file } : { text: glyph });
  });
  return out;
}

export function searchEmoji(query: string): EmojiEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return emojiList;
  return emojiList.filter(([, , name, , tags]) => {
    const hay = `${name} ${tags}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
