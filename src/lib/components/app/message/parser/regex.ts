import { DOMAIN } from '../../../../address';

// `\v` stands for a tab, see `parser`

/**
 * Matches block quotes in two formats:
 * 1. Single line: ">>> text"
 * 2. Multi-line: "> text\n> more text"
 *
 * @example >>> This is a block quote
 */
export const BlockQuoteRegex =
  /^([ \v]*>>>[ \v]([\s\S]*))|^([ \v]*>[ \v][^\n]*(\n[ \v]*>[ \v][^\n]*)*\n?)/;

/**
 * Matches code blocks with optional language specification.
 *
 * @example ```javascript
 * const example = "code";
 * ```
 */
export const CodeBlockRegex = /^```(([a-z0-9_+\-.#]+?)\n)?([^]+?)```/i;

/**
 * Matches the ¯\_(ツ)_/¯ emoticon.
 */
export const EmoticonRegex = /^(¯\\_\(ツ\)_\/¯)/;

/**
 * Matches spoiler text wrapped in double pipes.
 *
 * @example ||This is a spoiler||
 */
export const SpoilerRegex = /^\|\|([\s\S]+?)\|\|/;

/**
 * Matches strikethrough text wrapped in tildes.
 *
 * @example ~~This text is strikethrough~~
 */
export const StrikeThroughRegex = /^~~([\s\S]+?)~~(?!_)/;

/**
 * Matches plain text content in messages.
 *
 * It goes up to the next sign that another rule can start with, so a new rule may need one more here. Every stop costs a try of
 * all rules, so it must not stop at each emoji or letter of another alphabet.
 */
export const TextRegex = /^[\s\S]+?(?=[\\*_~|`<>#@¯\n-]|https?:\/\/|$)/;

/**
 * Matches markdown headings (H1-H3 level).
 *
 * @example # Heading
 * @example ## Subheading
 * @example ### Subsubheading
 */
export const HeadingRegex = /^(#{1,3})[ \v]+([^\n]+?)(\n|$)/;

/**
 * Matches subtext in markdown headings.
 *
 * @example -# Subtext
 */
export const SubtextRegex = /^-#[ \v]+([^\n]+?)(\n|$)/;

/**
 * Matches stupid "subsubtext" in markdown headings.
 *
 * @example --# Smol Text
 */
export const SmoltextRegex = /^--#[ \v]+([^\n]+?)(\n|$)/;

/**
 * Matches user mentions in the format <@username> or <@id>
 *
 * @example <@noro>, <@noro@b.example> or <@u1234567890>
 */
export const UserMentionRegex = new RegExp(`^<@([\\w.-]+(?:@${DOMAIN})?)>`);
