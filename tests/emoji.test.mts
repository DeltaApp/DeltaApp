// :codes: that become emoji when a message is sent. run: npx tsx tests/emoji.test.mts
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// without SvelteKit
registerHooks({
  resolve: (name, context, next) =>
    name === '$app/paths'
      ? { url: 'data:text/javascript,export const base = ""', shortCircuit: true }
      : next(name, context),
});
const { withEmoji } = await import('../src/lib/emoji/catalog.ts');

for (const [text, emoji] of [
  [':+1:', '👍'],
  [':-1:', '👎'],
  [':thumbsup: :THUMBSDOWN:', '👍 👎'],
  [':100:', '💯'],
  [':ok_hand: :rocket:', '👌 🚀'],
  [':grinning_face: :Grinning-Face:', '😀 😀'],
])
  assert.equal(await withEmoji(text), emoji, text);
for (const text of [':nonsense_code:', ':1:', ':+2:', ':-+1:', 'at 10:30:15', '1:+1'])
  assert.equal(await withEmoji(text), text);
console.log('emoji ok');
