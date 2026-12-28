// addresses of people and servers, and the links that carry them: typed, pasted or sent by somebody, so anything can be in there
import assert from 'node:assert/strict';
import {
  addressOf,
  inviteLink,
  isDomain,
  plainName,
  readInvite,
  shortName,
  splitName,
} from '../src/lib/address.ts';

// ---- domains, by the rules of ValidDomain in DeltaGO ----
for (const d of [
  'b.example',
  'chat.b.example',
  'xn--bcher-kva.example',
  'a-b.c1.example',
  'b.localhost:7832',
  `${'a'.repeat(63)}.example`,
])
  assert.ok(isDomain(d), d);
for (const d of [
  '',
  'B.example',
  'b..example',
  '.b.example',
  'b.example.',
  '-b.example',
  'b-.example',
  'b_c.example',
  'büch.example',
  'b.example/x',
  'b.example@c',
  'b.example:0',
  'b.example:123456',
  'b example.org',
  `${'a'.repeat(64)}.example`,
  `${'a.'.repeat(120)}example`,
])
  assert.ok(!isDomain(d), d);

// ---- what leads to a server ----
for (const [text, invite] of [
  ['g123', { id: 'g123' }],
  ['  g123  ', { id: 'g123' }],
  ['g123@b.example', { id: 'g123', domain: 'b.example' }],
  ['G123@B.Example', { id: 'g123', domain: 'b.example' }],
  ['https://a.example/join/g123@b.example', { id: 'g123', domain: 'b.example' }],
  ['https://a.example/join/g123%40b.example', { id: 'g123', domain: 'b.example' }],
  ['https://a.example/join/g123@b.example/?x=1#y', { id: 'g123', domain: 'b.example' }],
  ['a.example/join/g123@b.example', { id: 'g123', domain: 'b.example' }],
  ['deltaapp://open/join/g123@b.example', { id: 'g123', domain: 'b.example' }],
  // links to a channel: the server is the one that the link leads to
  ['https://chat.b.example/channels/g123/c9', { id: 'g123', host: 'chat.b.example' }],
  ['https://chat.b.example/channels/g123/c9/m1', { id: 'g123', host: 'chat.b.example' }],
  ['https://chat.b.example/join/g123', { id: 'g123', host: 'chat.b.example' }],
  ['http://localhost:4173/channels/g123/c9', { id: 'g123', host: 'localhost:4173' }],
  ['deltaapp://open/channels/g123/c9?server=b.example', { id: 'g123', host: 'b.example' }],
  ['deltaapp://open/channels/g123/c9', { id: 'g123', host: 'deltaapp.net' }],
  // and as it could always be typed
  ['/channels/g123/c9', { id: 'g123' }],
  ['g123/c9', { id: 'g123' }],
] as const)
  assert.deepEqual(readInvite(text), invite, text);
for (const text of [
  '',
  'hello',
  'b.example',
  'u5@b.example',
  'noro@b.example',
  'g123@',
  '@b.example',
  'g@b.example',
  'gg123@b.example',
  'g123@b..example',
  'g123@b.example@c.example',
  'g123@büch.example',
  `g${'1'.repeat(21)}`,
  `g${'1'.repeat(21)}@b.example`,
  'https://a.example/join/g123@evil/../b.example',
  'https://a.example/join/noro@b.example',
  'https://g123@b.example/',
  'https://user@b.example/channels/g123/c9',
  'javascript:alert(1)//channels/g123/c9',
  'https://a.example/?x=/channels/g123/c9',
  'https://a.example/#/join/g123@b.example',
  'deltaapp://open/channels/g1/c1?server=b..example',
  'x'.repeat(5000),
])
  assert.equal(readInvite(text), undefined, text.slice(0, 60));

assert.equal(
  inviteLink('https://a.example', 'g123@b.example'),
  'https://a.example/join/g123@b.example',
);
assert.deepEqual(readInvite(inviteLink('https://a.example', 'g123@b.example')), {
  id: 'g123',
  domain: 'b.example',
});

// what others need to join: ours by our domain, one from elsewhere by its own
assert.equal(addressOf({ id: 'g5' }, 'a.example'), 'g5@a.example');
assert.equal(
  addressOf({ id: 'g5', domain: 'b.example', address: 'g123@b.example' }, 'a.example'),
  'g123@b.example',
);
assert.equal(
  addressOf({ id: 'g5', domain: 'b.example' }, 'a.example'),
  undefined,
  'our id means nothing over there',
);

// ---- names ----
assert.deepEqual(splitName({ username: 'noro@b.example', domain: 'b.example' }), {
  name: 'noro',
  domain: 'b.example',
});
assert.deepEqual(splitName({ username: 'u5@b.example', domain: 'b.example' }), {
  name: 'u5',
  domain: 'b.example',
});
assert.deepEqual(splitName({ username: 'noro' }), { name: 'noro' });
assert.deepEqual(
  splitName({ username: 'noro', domain: 'b.example' }),
  { name: 'noro', domain: 'b.example' },
  'the server is never left out',
);
assert.deepEqual(
  splitName({ username: 'noro@a.example', domain: 'b.example' }),
  { name: 'noro@a.example', domain: 'b.example' },
  'nor does a name stand in for it',
);
assert.deepEqual(splitName({ username: 'old@name' }), { name: 'old@name' });

// too long for its place: the end stays, as that is who owns it
assert.equal(shortName({ username: 'noro@b.example', domain: 'b.example' }), 'noro@b.example');
assert.equal(shortName({ username: 'noro' }), 'noro');
const long = `deltaapp.net.${'a'.repeat(40)}.evil.example`;
assert.equal(
  shortName({ username: `noro@${long}`, domain: long }),
  'noro@…aaaaaaaaaaaaaaaa.evil.example',
  'a title or notification is cut off at its end, where the owner of the domain stands',
);

// names of servers come from other servers
assert.equal(plainName('Night  owls\n'), 'Night owls');
assert.equal(plainName('\u202eslwo thgiN\u200b\ufeff\u0000'), 'slwo thgiN');
assert.equal(
  plainName('Z' + '\u0335\u0321\u034e'.repeat(60) + 'algo'),
  'Z\u0335\u0321\u034ealgo',
  'a pile of marks would draw over its surroundings',
);
assert.equal(plainName('é\u0301 日本 👩‍💻'), 'é\u0301 日本 👩‍💻', 'the joiner in an emoji stays');
assert.equal(plainName('\u200d'), '');
assert.equal([...plainName('x'.repeat(500))].length, 100);
for (const blank of [
  '\u200b\u2060',
  '\u3164',
  '\u115f\u1160',
  '\uffa0',
  '\u2800',
  '\u034f\ufe0f',
  '\u{e0100}',
  '\u180e\u17b4',
])
  assert.equal(
    plainName(blank),
    '',
    `U+${blank.codePointAt(0)!.toString(16)} is a letter that nobody can see`,
  );
assert.equal(plainName('Night\u2800\u2800\u3164owls ❤️'), 'Night owls ❤️');
assert.equal(plainName(undefined), '');
assert.equal(plainName({ toString: () => 'x' }), '', 'text only');
console.log('address ok');
