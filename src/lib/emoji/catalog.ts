// The emoji catalogue (names, tags, groups). Loaded on first use only, then kept in memory.

/** [glyph, twemoji file stem, name, group index, search tags] */
export type EmojiEntry = [string, string, string, number, string];
export type Catalog = {
  groups: string[];
  list: EmojiEntry[];
  byGlyph: Map<string, EmojiEntry>;
  byCode: Map<string, EmojiEntry>;
  aliases: Map<string, EmojiEntry>;
};

let loading: Promise<Catalog> | undefined;

/** `grinning face with big eyes` -> `grinning_face_with_big_eyes` (what you type between colons) */
export const shortcodeOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** Familiar chat shortcodes that differ from the official Unicode names. */
const ALIASES: Record<string, string> = {
  joy: '😂',
  smile: '😄',
  grin: '😁',
  laughing: '😆',
  sob: '😭',
  cry: '😢',
  heart: '❤️',
  thumbsup: '👍',
  '+1': '👍',
  thumbsdown: '👎',
  '-1': '👎',
  fire: '🔥',
  tada: '🎉',
  ok_hand: '👌',
  pray: '🙏',
  clap: '👏',
  wave: '👋',
  eyes: '👀',
  thinking: '🤔',
  rofl: '🤣',
  sunglasses: '😎',
  wink: '😉',
  blush: '😊',
  sweat_smile: '😅',
  skull: '💀',
  poop: '💩',
  rocket: '🚀',
  star: '⭐',
  check: '✅',
  x: '❌',
  warning: '⚠️',
  100: '💯',
  sparkles: '✨',
  muscle: '💪',
  shrug: '🤷',
};

export function loadCatalog(): Promise<Catalog> {
  loading ??= import('./data.json').then((m) => {
    const data = m.default as { groups: string[]; emoji: EmojiEntry[] };
    const list = data.emoji;
    const aliases = new Map<string, EmojiEntry>();
    for (const [k, g] of Object.entries(ALIASES)) {
      const hit = list.find((e) => e[0] === g);
      if (hit) aliases.set(k, hit);
    }
    const byCode = new Map<string, EmojiEntry>([
      ...list.map((e): [string, EmojiEntry] => [shortcodeOf(e[2]), e]),
      ...aliases,
    ]);
    return {
      groups: data.groups,
      list,
      byGlyph: new Map(list.map((e) => [e[0], e])),
      byCode,
      aliases,
    };
  });
  loading.catch(() => (loading = undefined)); // offline just now: the next one asks again
  return loading;
}

export function searchEmoji(list: EmojiEntry[], query: string): EmojiEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter(([, , name, , tags]) => {
    const hay = `${name} ${tags}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Emoji for a `:partial` typed in the composer. Prefix matches on the name or a word of it rank first. */
export function suggestEmoji(c: Catalog, partial: string, max = 8): EmojiEntry[] {
  const q = shortcodeOf(partial);
  if (q.length < 2) return [];
  // aliases (":joy", ":heart") rank above everything else
  const aliased: EmojiEntry[] = [];
  for (const [k, e] of c.aliases) if (k.startsWith(q) && !aliased.includes(e)) aliased.push(e);
  const starts: EmojiEntry[] = [];
  const words: EmojiEntry[] = [];
  const tags: EmojiEntry[] = [];
  for (const e of c.list) {
    const code = shortcodeOf(e[2]);
    if (code.startsWith(q)) starts.push(e);
    else if (code.split('_').some((w) => w.startsWith(q))) words.push(e);
    else if (e[4].split(' ').some((w) => w.startsWith(q))) tags.push(e);
    if (starts.length >= max) break;
  }
  return [...new Set([...aliased.slice(0, 3), ...starts, ...words, ...tags])].slice(0, max);
}

/** Replace finished `:smile:`-style codes with their emoji (used when sending, so plain text stays portable). */
export function expandShortcodes(text: string, c: Catalog): string {
  return text.replace(/:([a-z0-9_+-]{2,}):/gi, (all, code: string) => {
    // as it is first: `+1` and `-1` are the same without their signs
    const hit = c.byCode.get(code.toLowerCase()) ?? c.byCode.get(shortcodeOf(code));
    return hit ? hit[0] : all;
  });
}

/** Finished :codes: become real emoji before a message is sent. If the catalogue can't be loaded they stay as they are. */
export async function withEmoji(text: string): Promise<string> {
  if (!/:[a-z0-9_+-]{2,}:/i.test(text)) return text;
  const catalog = await loadCatalog().catch(console.error);
  return catalog ? expandShortcodes(text, catalog) : text;
}
