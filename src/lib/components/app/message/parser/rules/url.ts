import SimpleMarkdown from '@khanacademy/simple-markdown';
import { extend } from '../extend';

/** The address without the signs that end the sentence around it. A `)` is part of it when it closes a `(` in it. */
function address(source: string): string | undefined {
  const url = /^https?:\/\/[^\s<]+/.exec(source)?.[0];
  if (!url) return undefined;
  let extra = url.split(')').length - url.split('(').length;
  let end = url.length;
  while (/[.,:;"'\]!?]/.test(url[end - 1]) || (url[end - 1] === ')' && extra-- > 0)) end--;
  const link = url.slice(0, end);
  return /^https?:\/\/.{2}/.test(link) ? link : undefined;
}

export const url = extend(
  {
    match: (source) => {
      const link = address(source);
      return link
        ? (Object.assign([link, link], { index: 0, input: source }) as RegExpExecArray)
        : null;
    },
    parse: (capture) => {
      return {
        content: [
          {
            type: 'text',
            content: capture[1],
          },
        ],
        target: capture[1],
      };
    },
  },
  SimpleMarkdown.defaultRules.url,
);
