import SimpleMarkdown, { type ParserRule } from '@khanacademy/simple-markdown';
import twemoji from '@twemoji/api';
import {
  autolink,
  blockQuote,
  br,
  codeBlock,
  em,
  emoticon,
  heading,
  spoiler,
  strikethrough,
  subtext,
  smoltext,
  text,
  url,
  user,
} from './rules';
import { CodeBlockRegex } from './regex';

// rules normal users can use
export const rules: Record<string, ParserRule> = {
  blockQuote,
  codeBlock,
  newline: SimpleMarkdown.defaultRules.newline,
  escape: SimpleMarkdown.defaultRules.escape,
  autolink,
  url,
  em,
  strong: SimpleMarkdown.defaultRules.strong,
  underline: SimpleMarkdown.defaultRules.u,
  strikethrough,
  inlineCode: SimpleMarkdown.defaultRules.inlineCode,
  text,
  emoticon,
  br,
  spoiler,
  heading,
  subtext,
  smoltext,
  user,
};

const base = SimpleMarkdown.parserFor(rules, { inline: true });

/** Deeper nesting overflows the stack while drawing, so such a message is shown as it was written. */
const MAX_DEPTH = 50;
/** So is one with more pieces than this (elements, emoji pictures): a page of those would take a minute to draw. */
const MAX_PIECES = 300;
/** And one longer than anyone can write (4000 characters): the time it takes to parse grows with the square of the length. */
const MAX_LENGTH = 8000;
/** And one with more signs than this that can open something: each looks for its end in all the text after it. */
const MAX_SIGNS = 1000;
const SIGNS = /[*_~|`<>\\]/;
/** A code block that nothing before it can reach into, as only whole lines without a sign stand there. */
const CODE_FIRST = new RegExp(`^(?:[^*_~|\`<>\\\\]*\\n)?${CodeBlockRegex.source.slice(1)}`, 'i');
/** Drawn as two elements */
const DOUBLE = ['user', 'codeBlock', 'subtext', 'smoltext'];

type Node = { type: string; content?: unknown } & Record<string, unknown>;

/** How many signs can open something. Those in a code block can't, but only one that is certain to be read as such is left out. */
function signs(source: string) {
  for (let code: RegExpExecArray | null; (code = CODE_FIRST.exec(source));)
    source = source.slice(code[0].length);
  return source.split(SIGNS).length;
}

/** Characters that can't be seen, and ones that change the order of those around them. Emoji and Persian need the joiners. */
const UNSEEN =
  /[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]|(?<![\u0080-\uffff])[\u200c\u200d]|[\u200c\u200d](?![\u0080-\uffff])/g;
/** Code reads like what it copies, and that has the tabs it was sent with: `parser` hands them on as `\v`. */
const codeText = (text: string) => text.replace(UNSEEN, '').replace(/\v/g, '\t');

/**
 * The text rule can emit one node per UTF-16 unit, which cuts every emoji (a surrogate pair, or a
 * longer ZWJ/flag sequence) into lone halves that nothing can recognise. Joining neighbouring text
 * nodes, at every depth, restores the real characters so they can be drawn as Twemoji. Line breaks are text too: the log
 * keeps them (white-space: pre-line).
 */
function mergeText(nodes: Node[], depth = 0): Node[] {
  if (depth > MAX_DEPTH) throw new RangeError('nested too deep');
  const out: Node[] = [];
  for (let n of nodes) {
    if (n.type === 'br') n = { type: 'text', content: '\n' };
    else if (typeof n.content === 'string')
      n = {
        ...n,
        content: n.type === 'text' ? n.content.replace(/\v/g, '    ') : codeText(n.content),
      };
    const last = out[out.length - 1];
    if (
      n.type === 'text' &&
      last?.type === 'text' &&
      typeof n.content === 'string' &&
      typeof last.content === 'string'
    ) {
      out[out.length - 1] = { ...last, content: last.content + n.content };
    } else if (Array.isArray(n.content)) {
      out.push({ ...n, content: mergeText(n.content as Node[], depth + 1) });
    } else out.push(n);
  }
  return out;
}

function pictures(text: string) {
  let n = 0;
  twemoji.replace(text, () => String(n++));
  return n;
}
const pieces = (nodes: Node[]): number =>
  nodes.reduce(
    (sum, n) =>
      sum +
      (DOUBLE.includes(n.type) ? 2 : 1) +
      (Array.isArray(n.content)
        ? pieces(n.content)
        : n.type === 'text'
          ? pictures(String(n.content))
          : 0),
    0,
  );

/** The message as it was written. What stands between the first and the last `||` is hidden: every spoiler is in there. */
function unparsed(source: string): Node[] {
  let from = source.indexOf('||');
  let to = source.lastIndexOf('||') + 2;
  if (to < from + 4) return [{ type: 'text', content: source }];
  // all in one, as more emoji than this are only drawn as letters when they stand in the same text
  if (pictures(source) > MAX_PIECES) [from, to] = [0, source.length];
  return [
    { type: 'text', content: source.slice(0, from) },
    { type: 'spoiler', content: [{ type: 'text', content: source.slice(from, to) }] },
    { type: 'text', content: source.slice(to) },
  ].filter((n) => n.content);
}

/** `mentions` of the message: who is meant, by the name to show. */
const parser = (written: string, mentions: Record<string, string> = {}): Node[] => {
  // the first two turn around everything after them, links and code too, so that it reads like something else
  const source = written.replace(/[\u202d\u202e\f\v]/g, '');
  const people = Object.values(mentions ?? {})
    .filter((name) => name.includes('@'))
    .sort((a, b) => b.length - a.length);
  try {
    if (source.length <= MAX_LENGTH && signs(source) <= MAX_SIGNS) {
      // simple-markdown makes spaces of tabs, in code too. `\v` is a space for every rule as well, and it leaves those alone
      const nodes = mergeText(base(source.replace(/\t/g, '\v'), { people }) as Node[]);
      if (pieces(nodes) <= MAX_PIECES) return nodes;
    }
  } catch {
    // nested too deep
  }
  return unparsed(source);
};

export default parser;
