import SimpleMarkdown, { type ParserRule } from '@khanacademy/simple-markdown';
import { UserMentionRegex } from '../../regex';

/**
 * The server writes people from other servers as plain `@noro@b.example`, and `people` says which of those it knows to be meant.
 * The longest comes first, and `@noro@b.example.org` is not `noro@b.example`.
 */
function elsewhere(source: string, people: string[] = [], before = ''): RegExpExecArray | null {
  if (source[0] !== '@' || /[\w.@-]$/.test(before)) return null;
  const name = people.find(
    (p) => source.startsWith(p, 1) && !/^(?:[\w-]|\.\w)/.test(source.slice(p.length + 1)),
  );
  return name
    ? (Object.assign([`@${name}`, name], { index: 0, input: source }) as RegExpExecArray)
    : null;
}

export const user: ParserRule = {
  order: SimpleMarkdown.defaultRules.strong.order,
  match: (source, { people, prevCapture }) =>
    UserMentionRegex.exec(source) ?? elsewhere(source, people, prevCapture?.[0]),
  parse: function (capture) {
    return {
      name: capture[1],
      type: 'user',
    };
  },
};
