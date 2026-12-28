import SimpleMarkdown from '@khanacademy/simple-markdown';
import { extend } from '../extend';
import { CodeBlockRegex } from '../regex';

export const codeBlock = extend(
  {
    match: SimpleMarkdown.inlineRegex(CodeBlockRegex),

    parse: function (capture, _parse, state) {
      return {
        lang: (capture[2] || '').trim(),
        // without the empty lines around it, but the first line keeps its indentation
        content: (capture[3] || '').trimEnd().replace(/^(?:[ \v]*\n)+/, ''),
        inQuote: state.inQuote || false,
      };
    },
  },
  SimpleMarkdown.defaultRules.codeBlock,
);
