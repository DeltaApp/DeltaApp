import twemoji from '@twemoji/api';

// Light module: everything the message view needs to draw Twemoji. The big emoji catalogue
// (names, search, shortcodes) lives in ./catalog and is only loaded when the picker or the
// `:shortcode` list needs it, so ordinary page loads never pay for it.

/** Twemoji graphics are static files at /emoji/<codepoints>.svg (see vite.config.ts), fetched on demand. */
export const emojiSrc = (file: string) => `/emoji/${file}.svg`;

/** Twemoji file stem for an emoji glyph, e.g. "1f600" (the library applies the FE0F rules). */
export function emojiFile(glyph: string): string | undefined {
  let icon: string | undefined;
  twemoji.parse(glyph, {
    callback: (i) => {
      icon = i;
      return false;
    },
  });
  return icon;
}

export type TextPart = { text: string } | { glyph: string; file: string };

const MARK = '\u0000';
/** Text with more emoji than this keeps the native characters: each picture is an element, and thousands of them freeze the page. */
const MAX_PICTURES = 300;
const cache = new Map<string, TextPart[]>();

/**
 * Split text into plain runs and Twemoji glyphs. Results are memoised (a message list re-renders
 * the same strings often). A glyph without a graphic falls back to the native character through
 * `useNative` on the <img> (emoji newer than the bundled set).
 */
export function splitEmoji(text: string): TextPart[] {
  const hit = cache.get(text);
  if (hit) return hit;
  let out: TextPart[];
  if (!twemoji.test(text)) out = [{ text }];
  else {
    const found: string[] = [];
    const marked = twemoji.replace(text, (m) => {
      found.push(m);
      return MARK;
    });
    out = [];
    if (found.length > MAX_PICTURES) out.push({ text });
    else
      marked.split(MARK).forEach((run, i) => {
        if (run) out.push({ text: run });
        const glyph = found[i];
        if (glyph === undefined) return;
        const file = emojiFile(glyph);
        out.push(file ? { glyph, file } : { text: glyph });
      });
  }
  if (cache.size > 500) cache.clear();
  cache.set(text, out);
  return out;
}

/** <img onerror>: no graphic for this glyph, so swap the image for the native emoji character. */
let warned = false;
export function useNative(e: Event) {
  const img = e.currentTarget as HTMLImageElement;
  if (!warned) {
    warned = true;
    console.warn(
      `[emoji] could not load ${img.src}; showing native emoji. Is /emoji served (pnpm install, then rebuild)?`,
    );
  }
  img.replaceWith(document.createTextNode(img.alt));
}
