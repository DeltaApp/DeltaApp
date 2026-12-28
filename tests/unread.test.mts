// What is unread: the server's numbers and what is pushed on top of them, what reading does, and where the line "New messages" stands.
// run: npx tsx tests/unread.test.mts
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { get } from 'svelte/store';

const kept = new Map<string, string>([
  [
    'delta:unread',
    JSON.stringify({
      c1: { count: 3, mention: true },
      'dm:c9': { count: 2, mention: false },
      c2: { count: 1, mentions: 0 },
      c3: 'junk',
      c4: null,
    }),
  ],
]);
(globalThis as any).localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
};
/** what the page can see */
const doc = {
  querySelector: () => null,
  hidden: false,
  focused: true,
  listeners: [] as (() => void)[],
  hasFocus: () => doc.focused,
  addEventListener: (_: string, fn: () => void) => void doc.listeners.push(fn),
};
(globalThis as any).document = doc;
/** requests to the fake server; `answer` gives their status, and nothing for one that never gets there */
const asked: string[] = [];
let answer: (method: string, path: string) => number | undefined = () => 204;
let newest: string[] = [];
(globalThis as any).fetch = async (url: string, init: RequestInit) => {
  if (url.includes('/auth/'))
    return new Response(
      JSON.stringify({ accessToken: 'a', expiresIn: 600, refreshToken: 'r', sessionId: 's' }),
    );
  const path = new URL(url).pathname.replace('/v1', '');
  if (init.method === 'GET')
    return new Response(
      JSON.stringify({
        pages: 1,
        messages: newest.map((id) => ({ id, channelId: 'c1', createdAt: '2026-12-25T10:00:00Z' })),
      }),
      { status: answer('GET', path) },
    );
  asked.push(`${path.replace('/read', '')} ${JSON.parse(String(init.body)).messageId}`);
  const status = answer('PUT', path);
  if (!status) throw new TypeError('offline');
  return new Response(null, { status });
};
mock.timers.enable({ apis: ['setTimeout'] });
/** longer than the page waits before it tells the server */
const waited = async () => {
  mock.timers.tick(3000);
  await settle();
};
const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await new Promise((r) => setImmediate(r));
};

const { signIn } = await import('../src/lib/api/session.ts');
assert.ok((await signIn('login', { username: 'noro', password: 'x' })).ok);
const u = await import('../src/lib/api/unread.ts');
const now = () => get(u.unread);
const msg = (id: string, channelId = 'c1', by = 'u2', mentions = {}) =>
  ({ id, channelId, author: { id: by }, mentions }) as any;

// marks an older version left behind
assert.deepEqual(now(), {
  c1: { count: 3, mentions: 1 },
  'dm:c9': { count: 2, mentions: 0 },
  c2: { count: 1, mentions: 0 },
});

// ---- a server without positions: all of it is counted here ----
u.noteHello({ unreadMessages: { c1: 150, c2: 150 } }, ['c1', 'c2']);
assert.equal(now().c1.count, 3, 'its numbers mean nothing');
u.noteMessage(msg('m10', 'c2'), 'u1');
u.noteMessage(msg('m11', 'c2', 'u1'), 'u1');
assert.deepEqual(now().c2, { count: 2, mentions: 0 }, 'mine is not new');
assert.equal(u.leftOff('c2'), undefined, 'and there is no line');
u.seen({ guildId: 'g1', channelId: 'c2', id: 'm11' });
assert.equal(now().c2, undefined);
assert.equal(await u.markRead([{ id: 'c1', guildId: 'g1' }]), true);
assert.equal(now().c1, undefined);
await waited();
assert.deepEqual(asked, []);

// ---- HELLO ----
u.noteHello(
  {
    unreadMessages: { c1: 4, c77: 9, c9: 5 },
    unreadMentions: { c1: 1 },
    readPositions: { c1: 'm20', c2: 'm11', c9: 'm5' },
  },
  ['c1', 'c2', 'c3'],
);
assert.deepEqual(
  now(),
  { 'dm:c9': { count: 2, mentions: 0 }, c1: { count: 4, mentions: 1 } },
  'no channel we cannot open, and direct messages are counted here',
);
await waited();
assert.deepEqual(asked, [], 'c2 was read up to there already, the server says');
u.noteHello({ unreadMessages: 0 }, ['c1', 'c2', 'c3']);
assert.equal(now().c1.count, 4, 'it could not say: that is not the same as nothing');

// ---- what is pushed ----
u.noteMessage(msg('m30', 'c1', 'u2', { u1: 'noro' }), 'u1', true); // MENTION
u.noteMessage(msg('m30', 'c1', 'u2', { u1: 'noro' }), 'u1'); // MESSAGE_CREATE
assert.deepEqual(now().c1, { count: 5, mentions: 2 });
u.noteMessage(msg('m31'), 'u1');
u.noteDeleted('m30');
u.noteDeleted('m30');
u.noteDeleted('m404');
assert.deepEqual(now().c1, { count: 5, mentions: 1 }, 'a deleted message is taken back once');

// ---- READ ----
const read = (
  messageId: string,
  unread: number,
  mentions = 0,
  channelId = 'c1',
  guildId: string | null = 'g1',
) => u.noteRead({ channelId, guildId, messageId, unread, mentions });
read('m25', 2, 1);
assert.deepEqual(now().c1, { count: 2, mentions: 1 });
read('m24', 3, 1);
assert.deepEqual(
  now().c1,
  { count: 2, mentions: 1 },
  'an older one that was overtaken has more left: it changes nothing, and nothing is ever added this way',
);
u.noteMessage(msg('m32'), 'u1');
assert.equal(now().c1.count, 3);
read('m32', 0);
assert.equal(now().c1, undefined);
u.noteDeleted('m32');
assert.equal(now().c1, undefined);
read('m33', 0);
u.noteMessage(msg('m33', 'c1', 'u2', { u1: 'noro' }), 'u1', true);
u.noteMessage(msg('m33'), 'u1');
assert.equal(now().c1, undefined, 'READ can be faster than the message it is about');
// two servers made the ids of one second: the later message can have the smaller one
u.noteMessage(msg('m36'), 'u1');
read('m36', 0);
u.noteMessage(msg('m35'), 'u1');
assert.equal(now().c1.count, 1);
read('m35', 0);
assert.equal(now().c1, undefined);
u.noteMessage(msg('m36'), 'u1');
read('m34', 0);
assert.equal(now().c1, undefined, 'written on the phone within the same second');
// the server counted before the last one was stored, and its READ came after it
u.noteMessage(msg('m37'), 'u1');
u.noteMessage(msg('m38', 'c1', 'u2', { u1: 'noro' }), 'u1');
read('m37', 0);
assert.deepEqual(now().c1, { count: 1, mentions: 1 });
read('m38', 0);
assert.equal(now().c1, undefined);

// a server that was joined on another device turns up in the list after HELLO, which had its numbers already
u.keepUnread(['c1', 'c2', 'c3', 'c77']);
assert.deepEqual(now().c77, { count: 9, mentions: 0 });
u.keepUnread(['c1', 'c2', 'c3']);
u.keepUnread(['c1', 'c2', 'c3', 'c77']);
assert.equal(now().c77, undefined, 'left and joined again: that is over');
u.keepUnread(['c1', 'c2', 'c3']);
// until it turns up, what is read elsewhere and who mentions us there count for it as well
u.noteHello(
  {
    unreadMessages: { c77: 9, c78: 5 },
    readPositions: { c1: 'm38', c77: 'm1', c78: 'm1', c9: 'm5' },
  },
  ['c1', 'c2', 'c3'],
);
read('m2', 0, 0, 'c77', 'g7');
read('m4', 1, 0, 'c78', 'g7');
read('m3', 2, 0, 'c78', 'g7'); // overtaken by the one before
u.noteMessage(msg('m39', 'c77', 'u2', { u1: 'noro' }), 'u1', true);
u.keepUnread(['c1', 'c2', 'c3', 'c77', 'c78']);
assert.deepEqual(
  [now().c77, now().c78],
  [
    { count: 1, mentions: 1 },
    { count: 1, mentions: 0 },
  ],
);
assert.deepEqual([u.leftOff('c77')!.position, u.leftOff('c78')!.position], ['m2', 'm4']);
u.keepUnread(['c1', 'c2', 'c3']);

// ---- direct messages: the position comes from the server, the count from the log here ----
const log = ['m3', 'm4', 'm6', 'm7', 'm8'].map((id) => ({ id, mine: id === 'm7' }));
const theirs = (m: { mine: boolean }) => !m.mine;
u.noteDirect({ id: 'm5', channelId: 'c9' });
assert.equal(now()['dm:c9'].count, 2, 'read on the phone');
u.noteDirect({ id: 'm8', channelId: 'c9' });
assert.equal(now()['dm:c9'].count, 3);
read('m6', 0, 0, 'c9', null);
assert.equal(now()['dm:c9'].count, 3, 'the server cannot say how many are left');
u.recountDirect('c9', log, theirs);
assert.equal(now()['dm:c9'].count, 1, 'm8, as m7 is mine');
read('m8', 0, 0, 'c9', null);
u.recountDirect('c9', log, theirs);
assert.equal(now()['dm:c9'], undefined);
u.noteDirect({ id: 'm10', channelId: 'c9' });
u.noteDirect({ id: 'm11', channelId: 'c9' });
read('m10', 0, 0, 'c9', null);
u.recountDirect('c9', [...log, { id: 'm10', mine: false }, { id: 'm11', mine: false }], theirs);
u.noteDeleted('m10');
assert.equal(
  now()['dm:c9'].count,
  1,
  'm10 was read on the phone before it was deleted: m11 is still unread',
);
u.noteDeleted('m11');
assert.equal(now()['dm:c9'], undefined);

// ---- reading ----
let atEnd = true;
let leave = u.attend('c1', () => atEnd);
const say = (id: string) => u.noteMessage(msg(id), 'u1');
say('m40');
assert.equal(now().c1, undefined, 'on screen');
doc.hidden = true;
say('m41');
doc.hidden = false;
doc.focused = false;
say('m42');
doc.focused = true;
atEnd = false;
say('m43');
assert.equal(
  now().c1.count,
  3,
  'not in a hidden window, not in one behind another, not further up',
);
u.noteMessage(msg('m44', 'c2'), 'u1');
assert.equal(now().c2.count, 1, 'nor in another channel');
atEnd = true;
const here = (id: string) => u.seen({ guildId: 'g1', channelId: 'c1', id });
here('m43');
assert.equal(now().c1, undefined);
assert.deepEqual(asked, []);
await waited();
assert.deepEqual(asked.splice(0), ['/channels/g1/c1 m43'], 'one report for all of it');
here('m43');
await waited();
assert.deepEqual(asked, [], 'and never twice for the same message');
here('m45');
leave();
await settle();
assert.deepEqual(asked.splice(0), ['/channels/g1/c1 m45'], 'at once when the channel is left');
await waited();
leave = u.attend('c1', () => true);
here('m46');
doc.hidden = true;
doc.listeners.forEach((fn) => fn());
await settle();
doc.hidden = false;
assert.deepEqual(asked.splice(0), ['/channels/g1/c1 m46'], 'or the window goes away');
here('m47');
read('m47', 0);
await waited();
assert.deepEqual(asked, [], 'my own message: the server says so first');
u.seen({ channelId: 'c9', id: 'm9' });
await waited();
assert.deepEqual(asked.splice(0), ['/direct/c9 m9']);

// a failure waits for the next report, and one that is refused for good does not come again
answer = () => undefined;
here('m50');
await waited();
answer = () => 503;
here('m51');
await waited();
await waited();
assert.deepEqual(
  asked.splice(0),
  ['/channels/g1/c1 m50', '/channels/g1/c1 m51'],
  'the newer one is enough, and nothing goes out by itself',
);
answer = () => 204;
u.seen({ guildId: 'g1', channelId: 'c2', id: 'm52' });
await waited();
assert.deepEqual(asked.splice(0).sort(), ['/channels/g1/c1 m51', '/channels/g1/c2 m52']);
answer = () => 404;
here('m53');
await waited();
answer = () => 204;
u.seen({ guildId: 'g1', channelId: 'c2', id: 'm54' });
await waited();
assert.deepEqual(asked.splice(0), ['/channels/g1/c1 m53', '/channels/g1/c2 m54']);
// the one that failed goes out after a reconnect too, unless the server got further meanwhile
answer = () => 500;
here('m55');
u.seen({ guildId: 'g1', channelId: 'c2', id: 'm56' });
await waited();
asked.length = 0;
answer = () => 204;
u.noteHello({ unreadMessages: 0, unreadMentions: {}, readPositions: { c1: 'm53', c2: 'm56' } }, [
  'c1',
  'c2',
  'c3',
]);
await waited();
assert.deepEqual(asked.splice(0), ['/channels/g1/c1 m55']);
leave();

// ---- mark as read ----
for (const [id, c] of [
  ['m60', 'c1'],
  ['m61', 'c2'],
  ['m62', 'c2'],
])
  u.noteMessage(msg(id, c), 'u1');
const both = [
  { id: 'c1', guildId: 'g1' },
  { id: 'c2', guildId: 'g1' },
  { id: 'c3', guildId: 'g1' },
];
answer = (_, path) => (path.includes('c2') ? 500 : 200);
newest = ['m59', 'm60'];
assert.equal(await u.markRead(both), false);
assert.deepEqual(
  asked.splice(0),
  ['/channels/g1/c1 m60'],
  'nothing unread in c3, so nothing to ask',
);
assert.deepEqual(now(), { c2: { count: 2, mentions: 0 } }, 'the one that failed keeps its mark');
answer = () => 200;
newest = ['m61'];
assert.equal(await u.markRead(both), true);
assert.equal(now().c2.count, 1, 'm62 came while it was being marked');
newest = [];
assert.equal(await u.markRead(both), true);
assert.equal(now().c2, undefined, 'nothing is left in it');
asked.length = 0;

// ---- a server that was left ----
u.noteMessage(msg('m70', 'c2'), 'u1');
answer = () => 500;
u.seen({ guildId: 'g1', channelId: 'c3', id: 'm71' });
await waited();
asked.length = 0;
answer = () => 204;
u.keepUnread(['c1']);
assert.equal(now().c2, undefined);
u.seen({ guildId: 'g1', channelId: 'c1', id: 'm72' });
await waited();
assert.deepEqual(asked.splice(0), ['/channels/g1/c1 m72'], 'nothing more about c3');
u.keepUnread(['c1', 'c2']);
assert.deepEqual(
  u.leftOff('c2'),
  { position: undefined, first: undefined, count: 0 },
  'who comes back starts afresh',
);
u.noteMessage(msg('m73', 'c2'), 'u1');
u.noteMessage(msg('m74', 'c2'), 'u1');
assert.deepEqual(u.leftOff('c2'), { position: undefined, first: 'm73', count: 2 });
// another account on this device
u.unreadFor('u1');
assert.deepEqual(now(), {});

// ---- where the line stands ----
const rows = (...ids: string[]) => ids.map((id) => ({ id, mine: id.endsWith('5') }));
const line = (
  all: ReturnType<typeof rows>,
  left: Parameters<typeof u.firstNew>[1],
  whole = false,
) => {
  const f = u.firstNew(all, left, theirs, whole);
  return typeof f === 'object' ? f.id : f;
};
assert.equal(line(rows('m11', 'm12', 'm13'), { position: 'm11', count: 2 }), 'm12');
assert.equal(
  line(rows('m14', 'm15', 'm16'), { position: 'm14', count: 1 }),
  'm16',
  'not above my own',
);
assert.equal(line(rows('m11', 'm12'), { position: 'm12', count: 0 }), undefined);
assert.equal(
  line(rows('m11', 'm12'), { position: 'm11', count: 0 }),
  'm12',
  'the log knows better than the count',
);
assert.equal(line(rows('m21', 'm22'), { position: 'm9', count: 30 }), 'earlier');
assert.equal(
  line(rows('m21', 'm22'), { position: 'm9', count: 2 }, true),
  'm21',
  'nothing is further up',
);
assert.equal(
  line(rows('m21', 'm23', 'm24'), { position: 'm22', count: 2 }),
  'm23',
  'the one read last was deleted',
);
assert.equal(
  line(rows('m21', 'm22'), { position: 'm9', count: 0 }),
  undefined,
  'nothing is unread, whatever is not loaded',
);
assert.equal(line(rows('m21', 'm22', 'm23'), { first: 'm22', count: 2 }), 'm22');
assert.equal(line(rows(), { position: 'm9', count: 3 }), undefined);
u.noteHello({ unreadMessages: { c1: 2 }, unreadMentions: {}, readPositions: {} }, ['c1']);
assert.equal(
  line(rows('m21', 'm22'), u.leftOff('c1')!, true),
  'm21',
  'no position: nothing was there before, all of it is new',
);
u.noteHello({ unreadMessages: { c1: 2, c8: 5 }, unreadMentions: {}, readPositions: { c9: 'm3' } }, [
  'c1',
]);
assert.equal(u.leftOff('dm:c9')!.position, 'm3');
u.noteDirect({ id: 'm90', channelId: 'c8' });
assert.deepEqual(
  u.leftOff('dm:c8'),
  { position: undefined, first: 'm90', count: 1 },
  'the server counts 5, but this device knows what is new here',
);

// ---- how it is said ----
assert.equal(u.spoken({ count: 1, mentions: 0 }), '1 unread message');
assert.equal(u.spoken({ count: 150, mentions: 2 }), '99+ unread messages, 2 mentions');
// everybody who has the channel open reads a new message at the same moment: they tell the server one to three seconds later, at random
await waited(); // what is still waiting from above
for (const [chance, wait] of [
  [0, 1000],
  [0.5, 2000],
  [0.999, 2998],
]) {
  const random = mock.method(Math, 'random', () => chance);
  asked.length = 0;
  u.seen({ guildId: 'g1', channelId: 'c1', id: `m8${wait}` });
  mock.timers.tick(wait - 1);
  await settle();
  assert.deepEqual(asked, [], `not before ${wait} ms`);
  mock.timers.tick(1);
  await settle();
  assert.equal(asked.length, 1, `after ${wait} ms`);
  random.mock.restore();
}
mock.timers.reset();
console.log('unread tests passed');
