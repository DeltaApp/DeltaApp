// run: npx tsx tests/a11y.test.mts
import assert from 'node:assert/strict';
import { get } from 'svelte/store';
import { announce, announcement, describeMessage, plainText } from '../src/lib/a11y.ts';
import { notificationText } from '../src/lib/native/notification.ts';

// a notification shows what was written: Linux desktops would make a link or bold text of it
assert.equal(
  notificationText('<a href="https://evil.example">Sign in again</a> & more', 'linux'),
  '&lt;a href="https://evil.example"&gt;Sign in again&lt;/a&gt; &amp; more',
);
for (const os of ['windows', 'macos', 'android'])
  assert.equal(notificationText('1 < 2 & <b>', os), '1 < 2 & <b>', os);

assert.equal(
  describeMessage({ content: 'hi there', author: { username: 'mira' } }),
  'mira: hi there',
);
assert.equal(
  describeMessage({ content: '', embeds: [{}], author: { username: 'mira' } }),
  'mira sent an attachment',
);
assert.equal(describeMessage({ content: '  ', author: {} }), 'Someone sent a message');
assert.equal(
  describeMessage({ content: 'hey <@b.c> look', author: { username: 'a' } }),
  'a: hey @b.c look',
);
assert.equal(
  describeMessage({ content: 'x ||secret|| y', author: { username: 'a' } }),
  'a: x spoiler y',
);
assert.equal(plainText('hey <@u1>, ||the butler||'), 'hey @u1, spoiler');
// the chat hides "secret" in all of these
for (const content of [
  '`a || b` is ||secret||',
  '||||secret||',
  '\\|| x ||secret||',
  '**a ||b** c|| ||secret||',
  '<https://a.example/`> ||secret|| `x`',
  '|\f|secret|\u202e|',
])
  assert.doesNotMatch(plainText(content), /secret/, content);
assert.equal(
  describeMessage({ content: '```ts\nlet a\n```', author: { username: 'a' } }),
  'a: code block',
);

// 80 characters of this name a message for screen readers: whose it is has to be in them
const far = `delta.example.${'really-'.repeat(8)}long.evil.example`;
assert.equal(
  describeMessage({
    content: 'hi',
    unverified: true,
    author: { username: `${'a'.repeat(32)}@${far}`, domain: far },
  }),
  `${'a'.repeat(32)}@…ally-really-long.evil.example (not confirmed): hi`,
);

// the same sentence twice is still re-announced: the region empties in between
const seen: string[] = [];
announcement.subscribe((v) => seen.push(v));
announce('mira: ok');
await new Promise((r) => setTimeout(r, 120));
announce('mira: ok');
await new Promise((r) => setTimeout(r, 120));
assert.deepEqual(seen.filter(Boolean), ['mira: ok', 'mira: ok']);
assert.equal(seen.filter((v) => v === '').length >= 2, true);
announce('a'.repeat(500));
await new Promise((r) => setTimeout(r, 120));
assert.equal(get(announcement).length, 200);
console.log('a11y ok');
