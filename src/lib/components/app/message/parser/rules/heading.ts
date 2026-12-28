import SimpleMarkdown from '@khanacademy/simple-markdown';
import { extend } from '../extend';
import { HeadingRegex } from '../regex';

export const heading = extend(
  {
    match: function (source, _state, prevSource) {
      return /^$|\n$/.test(prevSource) ? HeadingRegex.exec(source) : null;
    },
  },
  SimpleMarkdown.defaultRules.heading,
);
