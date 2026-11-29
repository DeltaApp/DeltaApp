// run: npx tsx tests/a11y.test.mts
import assert from 'node:assert/strict';
import { get } from 'svelte/store';
import { announce, announcement, describeMessage } from '../src/lib/a11y.ts';

assert.equal(describeMessage({ content: 'hi there', author: { username: 'mira' } }), 'mira: hi there');
assert.equal(describeMessage({ content: '', embeds: [{}], author: { username: 'mira' } }), 'mira sent an attachment');
assert.equal(describeMessage({ content: '  ', author: {} }), 'Someone sent a message');
assert.equal(describeMessage({ content: 'hey <@u1> look', author: { username: 'a' } }), 'a: hey @mention look');
assert.equal(describeMessage({ content: 'x ||secret|| y', author: { username: 'a' } }), 'a: x spoiler y');
assert.equal(describeMessage({ content: '```ts\nlet a\n```', author: { username: 'a' } }), 'a: code block');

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
