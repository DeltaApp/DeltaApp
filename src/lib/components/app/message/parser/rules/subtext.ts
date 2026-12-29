import SimpleMarkdown, { type ParserRule } from '@khanacademy/simple-markdown';
import { SubtextRegex } from '../regex';

export const subtext: ParserRule = {
  order: SimpleMarkdown.defaultRules.heading.order - 0.5,
  match: function (source, _state, prevSource) {
    return /^$|\n$/.test(prevSource) ? SubtextRegex.exec(source) : null;
  },
  parse: function (capture, parse, state) {
    return {
      content: parse(capture[1], state),
    };
  },
};
