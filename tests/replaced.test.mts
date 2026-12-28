// Another tab signs in as somebody else on the same server: the cookie is theirs then, and this page still shows the first account.
// Nothing may be sent as the second one, and what the browser keeps for it stays. run: npx tsx tests/replaced.test.mts
import assert from 'node:assert/strict';
import { get } from 'svelte/store';

const SERVER = 'https://chat.example.org';
const g = globalThis as any;
g.$state = <T,>(value: T) => value; // store.svelte.ts comes without Svelte's compiler
// the server that was used before this one keeps the plain names, so the keys here end in the address
const kept = new Map<string, string>([
  ['server', SERVER],
  ['delta:home', 'https://api.deltaapp.net'],
  ['delta:unread', 'of the home server'],
  ['delta.sign-out', `https://two.example.org ${SERVER}`],
]);
g.localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
};
g.__DELTA_SERVERS__ = SERVER;
g.location = { origin: 'https://app.example.org', hash: '', pathname: '/' };
g.window = { addEventListener() {} };
console.error = () => {};

let clock = Date.now();
Date.now = () => clock;
const grant = (who: string) =>
  new Response(
    JSON.stringify({
      accessToken: `token of ${who}`,
      expiresIn: 600,
      sessionId: `session of ${who}`,
    }),
  );
let cookie = '';
/** the session the server has ended */
let over = '';
const sent: string[] = [];
/** the servers that heard of a sign-out */
const told: string[] = [];
g.fetch = async (url: string, init: RequestInit) => {
  if (url.endsWith('/auth/login')) return grant((cookie = JSON.parse(String(init.body)).username));
  if (url.endsWith('/auth/refresh')) return grant(cookie);
  if (url.endsWith('/auth/logout')) return (told.push(url), new Response(null, { status: 204 }));
  const by = new Headers(init.headers).get('Authorization')!.replace('Bearer token of ', '');
  if (init.method === 'POST') sent.push(by);
  if (by === over) return new Response('{}', { status: 401 });
  return new Response(
    JSON.stringify(
      init.method === 'POST'
        ? {
            id: `m${sent.length}`,
            channelId: 'c1',
            createdAt: new Date().toISOString(),
            author: { id: by },
          }
        : { messages: [], pages: 1, currentPage: 1 },
    ),
  );
};

const s = await import('../src/lib/api/session.ts');
const { unreadFor } = await import('../src/lib/api/unread.ts');
const { queueSend } = await import('../src/lib/api/outbox.ts');
const { reconnected } = await import('../src/lib/api/live.ts');
const { currentUser, outbox } = await import('../src/lib/store.svelte.ts');
const ends: string[] = [];
s.onSessionEnd((why) => void ends.push(why));
// the page was closed during that sign-out: what it had not got to is still there
const left = [
  `delta.session@${SERVER}`,
  `delta:last-channel@${SERVER}`,
  `delta:unread@${SERVER}`,
  'delta:recent-emoji',
];
for (const key of left) kept.set(key, SERVER);
await s.initSession();
assert.deepEqual(
  [left.filter((key) => kept.has(key)), kept.get('delta:unread')],
  [[], 'of the home server'],
);
assert.equal(await s.signOutOwed(), false);
assert.deepEqual(
  [told, kept.has('delta.sign-out')],
  [['https://two.example.org', SERVER].map((to) => `${to}/v1/auth/logout`), false],
  'a page about one server tells the others too',
);
const send = async () => {
  await queueSend({ guildId: 'g1', channelId: 'c1', content: 'from the first account' });
  for (let i = 0; i < 500 && get(outbox).some((m) => m.status === 'sending'); i++)
    await new Promise((r) => setTimeout(r, 5));
};

for (const how of ['the token runs out', 'the server ended the session']) {
  over = '';
  outbox.set([]);
  assert.ok((await s.signIn('login', { username: 'first', password: 'x' })).ok);
  currentUser.set({ id: 'first', guilds: [] } as any);
  unreadFor('first');
  await send();
  assert.deepEqual([sent.splice(0), get(outbox).length], [['first'], 0]);

  // in the other tab
  cookie = 'second';
  kept.set(`delta:unread@${SERVER}`, 'of the second');
  kept.set(`delta:unread-user@${SERVER}`, 'second');
  clock += how === 'the token runs out' ? 600_000 : 60_000;
  if (how !== 'the token runs out') over = 'first';

  await send();
  assert.ok(!sent.includes('second'), `${how}: not sent as the second account`);
  assert.deepEqual(get(outbox), [], `${how}: nor does it wait there for the second account`);
  assert.deepEqual([ends.splice(0), s.hasSession()], [['replaced'], false], how);
  // the connection comes back: the outbox looks for what was lost, but not with the session of the second one
  sent.length = 0;
  reconnected.emit();
  await send();
  assert.deepEqual(sent, [], how);
  assert.equal(kept.get(`delta:unread@${SERVER}`), 'of the second', how);
  assert.equal(kept.get(`delta:unread-user@${SERVER}`), 'second', how);
  // the socket and the list of servers hear "no token" after that, and end the session once more
  s.endSession('expired');
  await s.signOut();
  assert.deepEqual(ends.splice(0), [], how);
  assert.equal(
    kept.get(`delta.session@${SERVER}`),
    SERVER,
    'after a reload this page is the second account, and the other tab goes on',
  );
}

// signing out takes along what is kept for this server, and nothing of another one
assert.ok((await s.signIn('login', { username: 'second', password: 'x' })).ok);
await s.signOut();
for (const key of ['delta:unread', 'delta:unread-user', 'delta.session'])
  assert.equal(kept.has(`${key}@${SERVER}`), false, key);
assert.equal(kept.get('delta:unread'), 'of the home server');
console.log('replaced ok');
