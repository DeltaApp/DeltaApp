import SimpleMarkdown, { type ParserRule } from '@khanacademy/simple-markdown';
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

type Node = { type: string; content?: unknown } & Record<string, unknown>;

/**
 * The text rule can emit one node per UTF-16 unit, which cuts every emoji (a surrogate pair, or a
 * longer ZWJ/flag sequence) into lone halves that nothing can recognise. Joining neighbouring text
 * nodes, at every depth, restores the real characters so they can be drawn as Twemoji.
 */
function mergeText(nodes: Node[]): Node[] {
  const out: Node[] = [];
  for (const n of nodes) {
    const last = out[out.length - 1];
    if (n.type === 'text' && last?.type === 'text' && typeof n.content === 'string' && typeof last.content === 'string') {
      out[out.length - 1] = { ...last, content: last.content + n.content };
    } else if (Array.isArray(n.content)) {
      out.push({ ...n, content: mergeText(n.content as Node[]) });
    } else out.push(n);
  }
  return out;
}

const parser = (source: string) => mergeText(base(source) as Node[]);

export default parser;
