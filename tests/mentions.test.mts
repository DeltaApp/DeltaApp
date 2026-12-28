// what is typed as @name reaches the server as <@name>, and nothing else in the message changes
import assert from 'node:assert/strict';
import { markMentions, MAX_MESSAGE, messageLength, plainMentions } from '../src/lib/mentions.ts';
import { UserMentionRegex } from '../src/lib/components/app/message/parser/regex.ts';

for (const [typed, sent] of [
  ['@bob', '<@bob>'],
  ['hi @bob, and (@ann)!', 'hi <@bob>, and (<@ann>)!'],
  ['@a.b-c_d.', '<@a.b-c_d>.'],
  ['@bob\nsecond line', '<@bob>\nsecond line'],
  ['@bob  two spaces', '<@bob>  two spaces'],
  ['me@example.com', 'me@example.com'],
  ['https://example.com/@bob', 'https://example.com/@bob'],
  ['npm i @types/node', 'npm i @types/node'],
  ['<@bob> @ @@', '<@bob> @ @@'],
])
  assert.equal(markMentions(typed), sent, typed);

const long = '@' + 'a.'.repeat(2000) + '/';
const start = performance.now();
markMentions(long);
assert.ok(performance.now() - start < 200, 'no backtracking blow-up');

assert.equal(
  UserMentionRegex.exec('<@a.b-c_d> hi')?.[1],
  'a.b-c_d',
  'and it is shown as a mention',
);

// people see the name, so that is what counts, and what is read out. The server counts the same (internal/mentions in DeltaGO)
assert.equal(plainMentions('<@a.b-c_d> and <@bob>, <@> < @bob>'), '@a.b-c_d and @bob, <@> < @bob>');
for (const [text, n] of [
  ['', 0],
  ['héllo', 5],
  ['  two lines\n', 9],
  ['@bob', 4],
  ['<@bob>', 4],
  ['🚀', 1],
  ['@bob '.repeat(800), 3999],
] as const) {
  assert.equal(messageLength(text), n, text);
  assert.equal(messageLength(markMentions(text)), n, `${text}, the way it is sent`);
}
assert.equal(MAX_MESSAGE, 4000);
console.log('mentions ok');

// people from other servers are called noro@b.example
for (const [typed, sent] of [
  ['@noro@b.example', '<@noro@b.example>'],
  ['hi @noro@chat.b.example, look', 'hi <@noro@chat.b.example>, look'],
  ['ask @noro@b.example.', 'ask <@noro@b.example>.'],
  ['@a.b-c_d@b-1.example: yes', '<@a.b-c_d@b-1.example>: yes'],
  ['(@noro@b.example) @bob', '(<@noro@b.example>) <@bob>'],
  ['@noro@b.localhost:7832 hi', '<@noro@b.localhost:7832> hi'],
  ['noro@b.example', 'noro@b.example'],
  ['@noro@b', '@noro@b'],
  ['@noro@b..example', '@noro@b..example'],
  ['@noro@b.example@c.example', '@noro@b.example@c.example'],
  ['https://a.example/@noro@b.example', 'https://a.example/@noro@b.example'],
] as const)
  assert.equal(markMentions(typed), sent, typed);
assert.equal(plainMentions('<@noro@b.example> and <@bob>'), '@noro@b.example and @bob');
assert.equal(messageLength('<@noro@b.example>'), 15);
assert.equal(UserMentionRegex.exec('<@noro@b.example> hi')?.[1], 'noro@b.example');
const manyDots = '@a@' + 'a.'.repeat(4000);
const began = performance.now();
markMentions(manyDots);
markMentions('@a@' + 'a-'.repeat(4000));
assert.ok(performance.now() - began < 200, 'no backtracking blow-up with a domain either');
console.log('mentions with a domain ok');
