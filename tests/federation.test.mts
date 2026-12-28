// What our server says about other servers, where invites lead, and blocking a whole server.
// run: npx tsx tests/federation.test.mts
import assert from 'node:assert/strict';
import { get } from 'svelte/store';

(globalThis as any).$state = (v: unknown) => v; // store.svelte.ts, without the compiler
const kept = new Map<string, string>([['server', 'https://api.deltaapp.net']]);
(globalThis as any).localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
};
(globalThis as any).location = new URL('https://deltaapp.net/app');
/** what the fake server was asked, and how it answers next */
const asked: string[] = [];
let answer: (what: string) => [number, unknown?] | undefined = () => [
  404,
  { message: 'Not Found' },
];
(globalThis as any).fetch = async (url: string, init: RequestInit = {}) => {
  if (url.includes('/auth/'))
    return new Response(
      JSON.stringify({ accessToken: 'a', expiresIn: 600, refreshToken: 'r', sessionId: 's' }),
    );
  const { pathname, search } = new URL(url);
  const what = `${init.method ?? 'GET'} ${decodeURIComponent(pathname + search)}`;
  asked.push(what);
  const said = answer(what);
  if (!said) throw new TypeError('offline');
  return new Response(said[1] === undefined ? null : JSON.stringify(said[1]), { status: said[0] });
};
const { signIn } = await import('../src/lib/api/session.ts');
assert.ok((await signIn('login', { username: 'noro', password: 'x' })).ok);
const f = await import('../src/lib/api/federation.ts');
const g = await import('../src/lib/api/guilds.ts');
const live = await import('../src/lib/api/live.ts');
const { currentUser } = await import('../src/lib/store.svelte.ts');
const says = async (body: unknown, status = 200) => {
  answer = () => [status, body];
  await f.loadHome();
  return get(f.home);
};

// ---- our own server ----
assert.equal(get(f.home), undefined);
assert.deepEqual(
  await says({ domain: 'deltaapp.net' }),
  { domain: 'deltaapp.net', connected: false },
  'federation is off',
);
assert.equal(asked.at(-1), 'GET /.well-known/delta');
assert.deepEqual(f.inviteTarget('g1@b.example'), { id: 'g1', address: 'g1@b.example' });
assert.equal((await f.previewGuild({ id: 'g1', address: 'g1@b.example' })).ok, false);
assert.equal(asked.filter((a) => a.includes('lookup')).length, 0, 'nobody is asked then');
assert.deepEqual(
  f.inviteTarget('https://b.example/channels/g5/c1'),
  { id: 'g5' },
  'as before federation',
);
assert.deepEqual(await says({ domain: 'deltaapp.net', federation: {} }), {
  domain: 'deltaapp.net',
  connected: true,
});
answer = () => undefined;
await f.loadHome();
assert.equal(get(f.home)?.connected, true, 'no answer is no news');
for (const bad of [{ domain: 'x' }, { domain: 5 }, {}, null])
  assert.equal(await says(bad), undefined, JSON.stringify(bad));
assert.equal(
  await says({ message: 'Not Found' }, 404),
  undefined,
  'a server from before federation',
);
await says({ domain: 'deltaapp.net', federation: {} });

// ---- where invites lead ----
for (const [text, target] of [
  ['g5', { id: 'g5' }],
  ['g5@deltaapp.net', { id: 'g5' }],
  ['g5@b.example', { id: 'g5', address: 'g5@b.example' }],
  ['https://deltaapp.net/join/g5@b.example', { id: 'g5', address: 'g5@b.example' }],
  ['https://b.example/join/g5@deltaapp.net', { id: 'g5' }],
  ['https://deltaapp.net/channels/g5/c1', { id: 'g5' }],
  ['https://api.deltaapp.net/channels/g5/c1', { id: 'g5' }],
  ['https://b.example/channels/g5/c1', { id: 'g5', address: 'g5@b.example' }],
  ['hello', undefined],
] as const)
  assert.deepEqual(f.inviteTarget(text), target, text);

// ---- what they lead to ----
answer = (what) =>
  what.includes('lookup')
    ? [200, { guild: { name: 'Night\u202e owls\n', icon: 5, memberCount: 'x' } }]
    : [200, { id: 'g5', name: 'Ours', icon: null, memberCount: 3 }];
assert.deepEqual(await f.previewGuild({ id: 'g5', address: 'g5@b.example' }), {
  ok: true,
  guild: { name: 'Night owls', icon: null, memberCount: 0, domain: 'b.example' },
});
assert.equal(asked.at(-1), 'GET /v1/federation/lookup?address=g5@b.example');
assert.deepEqual(await f.previewGuild({ id: 'g5' }), {
  ok: true,
  guild: { name: 'Ours', icon: null, memberCount: 3, domain: undefined },
});
for (const odd of [{}, { guild: {} }, null, { type: 'server' }]) {
  answer = () => [200, odd];
  assert.equal(
    (await f.previewGuild({ id: 'g5', address: 'g5@b.example' })).ok,
    false,
    JSON.stringify(odd),
  );
}
const away = { code: 'unavailable', message: "b.example can't be reached right now." };
answer = () => [503, away];
assert.deepEqual(await f.previewGuild({ id: 'g5', address: 'g5@b.example' }), {
  ok: false,
  message: away.message,
});
answer = () => [
  429,
  { code: 'rate_limited', message: 'Too many requests to b.example, try again later.' },
];
assert.deepEqual(await g.joinGuild({ id: 'g5', address: 'g5@b.example' }), {
  ok: false,
  message: 'Too many requests to b.example, try again later.',
});
answer = () => [
  403,
  { code: 'forbidden', message: `b.example: \u202eno${'\u0335'.repeat(60)}\nDelta: sign in again` },
];
assert.deepEqual(
  await g.joinGuild({ id: 'g5', address: 'g5@b.example' }),
  { ok: false, message: 'b.example: no\u0335\u0335\u0335 Delta: sign in again' },
  'the end of it can be the words of the other server',
);
answer = () => [404, { message: 'Not Found' }];
assert.deepEqual(
  await g.joinGuild({ id: 'g5' }),
  { ok: false, message: 'There is no server with that ID.' },
  'ours says it in our words',
);
answer = () => [202, { id: 'g77' }];
assert.deepEqual(
  await g.joinGuild({ id: 'g5', address: 'g5@b.example' }),
  { ok: true, id: 'g77' },
  'the id it has here',
);
assert.equal(asked.at(-1), 'POST /v1/guilds/g5@b.example/members');

// ---- the owner ----
const people = [
  { id: 'u1' },
  { id: 'u2', domain: 'b.example' },
  { id: 'u3', domain: 'chat.b.example' },
  { id: 'u4', domain: 'notb.example' },
];
currentUser.set({
  id: 'u1',
  guilds: [
    {
      id: 'g1',
      name: 'x',
      members: people.map((p) => p.id),
      channels: [],
      memberCount: 4,
      federated: false,
    },
  ],
} as any);
live.members.set({ g1: people as any });
answer = () => [400, { message: 'Bad Request' }];
assert.equal((await g.blockDomain('g1', 'b.example')).ok, false);
assert.equal(get(live.members).g1.length, 4, 'refused: they are still there');
answer = () => [204];
assert.ok((await g.blockDomain('g1', 'b.example')).ok);
assert.equal(asked.at(-1), 'PUT /v1/guilds/g1/blocks/@b.example');
assert.deepEqual(
  get(live.members).g1.map((u) => u.id),
  ['u1', 'u4'],
  'and everybody below that domain, but nobody who only sounds like it',
);
assert.deepEqual(
  [get(currentUser).guilds[0].members, get(currentUser).guilds[0].memberCount],
  [['u1', 'u4'], 2],
);
// a server can have 10,000 people of another one in it, and the page must not stand still when they go
const crowd = Array.from({ length: 10_000 }, (_, i) => ({
  id: `u${i + 10}`,
  domain: 'spam.example',
}));
currentUser.set({
  id: 'u1',
  guilds: [
    {
      id: 'g1',
      name: 'x',
      members: ['u1', ...crowd.map((p) => p.id)],
      channels: [1, 2, 3].map((c) => ({ id: `c${c}`, members: crowd.map((p) => p.id) })),
      memberCount: 10_001,
    },
  ],
} as any);
live.members.set({ g1: [{ id: 'u1' }, ...crowd] as any });
answer = () => [204];
const start = performance.now();
assert.ok((await g.blockDomain('g1', 'spam.example')).ok);
const took = performance.now() - start;
assert.deepEqual(
  [
    get(live.members).g1.length,
    get(currentUser).guilds[0].memberCount,
    get(currentUser).guilds[0].channels[0].members.length,
  ],
  [1, 1, 0],
);
assert.ok(took < 500, `${took.toFixed()} ms`);
answer = () => [404, { message: 'Not Found' }];
assert.ok((await g.unblockDomain('g1', 'b.example')).ok, 'not blocked any more is what was wanted');
answer = () => [200, { id: 'g1' }];
assert.ok((await g.updateGuild('g1', { federated: true })).ok);
assert.equal(get(currentUser).guilds[0].federated, true);
answer = () => [
  409,
  { message: "This server isn't connected to other servers, so nobody could join from there." },
];
assert.match(((await g.updateGuild('g1', { federated: false })) as any).message, /isn't connected/);
assert.equal(get(currentUser).guilds[0].federated, true);
answer = () => [200, { users: [] }];
assert.deepEqual(
  await g.blockedUsers('g1'),
  { ok: true, users: [], domains: [] },
  'a server from before whole servers could be blocked',
);

// ---- staff ----
answer = (what) =>
  what.endsWith('/servers')
    ? [200, { servers: [{ domain: 'b.example', status: 'default' }] }]
    : [200, { domain: 'deltaapp.net', mode: 'open' }];
assert.equal(((await f.loadServers()) as any).servers.length, 1);
answer = (what) =>
  what.endsWith('/servers') ? [403, { message: 'Forbidden' }] : [200, { mode: 'open' }];
assert.deepEqual(await f.loadServers(), { ok: false, message: 'Only staff can see this.' });
answer = () => [200, { domain: 'b.example', status: 'blocked' }];
assert.ok((await f.setServer('b.example', 'blocked', 'spam')).ok);
assert.equal(asked.at(-1), 'PUT /v1/admin/federation/servers/b.example');
console.log('federation ok');
process.exit(0);
