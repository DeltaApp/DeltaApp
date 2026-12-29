import SimpleMarkdown, { type ParserRule } from '@khanacademy/simple-markdown';
import { SmoltextRegex } from '../regex';

export const smoltext: ParserRule = {
  order: SimpleMarkdown.defaultRules.heading.order - 0.5,
  match: function (source, _state, prevSource) {
    return /^$|\n$/.test(prevSource) ? SmoltextRegex.exec(source) : null;
  },
  parse: function (capture, parse, state) {
    return {
      content: parse(capture[1], state),
    };
  },
};
