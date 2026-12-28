// A session ends, and somebody else signs in before the page is loaded anew. What still waited in memory, or was on its way, must not
// go out in their name. run: npx tsx tests/nextAccount.test.mts
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mock } from 'node:test';
import { get } from 'svelte/store';

const g = globalThis as any;
g.$state = <T,>(value: T) => value; // store.svelte.ts comes without Svelte's compiler
// and the emoji without SvelteKit
registerHooks({
  resolve: (name, context, next) =>
    name === '$app/paths'
      ? { url: 'data:text/javascript,export const base = ""', shortCircuit: true }
      : next(name, context),
});
g.__DELTA_SERVERS__ = 'https://chat.example.org';
console.error = () => {};

/** what reached the server, and by whom */
const asked: string[] = [];
/** answers that take a while: `hold` keeps the next one to this request back, until it is called */
const slow = new Map<string, Promise<Response>>();
function hold(what: string) {
  const { promise, resolve } = Promise.withResolvers<Response>();
  slow.set(what, promise);
  return (status: number, body?: unknown) =>
    resolve(new Response(body === undefined ? null : JSON.stringify(body), { status }));
}
const message = (id: string, channelId = 'c1', by = 'u9') => ({
  id,
  guildId: 'g1',
  channelId,
  content: id,
  author: { id: by },
  createdAt: new Date().toISOString(),
  mentions: {},
});
g.fetch = async (url: string, init: RequestInit = {}) => {
  const body = init.body ? JSON.parse(String(init.body)) : {};
  if (url.endsWith('/auth/login'))
    return new Response(
      JSON.stringify({
        accessToken: `token of ${body.username}`,
        expiresIn: 600,
        refreshToken: 'r',
        sessionId: `session of ${body.username}`,
      }),
    );
  const by = new Headers(init.headers).get('Authorization')!.replace('Bearer token of ', '');
  const what = `${init.method ?? 'GET'} ${new URL(url).pathname.replace('/v1', '')}`;
  asked.push(`${by}: ${what} ${body.content ?? body.messageId ?? body.score ?? ''}`.trim());
  const answer = slow.get(what);
  slow.delete(what);
  if (answer) return answer;
  // only the first one has switched the leaderboard on
  if (what === 'GET /leaderboards/@me')
    return new Response(JSON.stringify({ enabled: by === 'first' }));
  if (what.startsWith('PUT')) return new Response(null, { status: 204 });
  return new Response(
    JSON.stringify(
      what.startsWith('POST')
        ? message(body.content, 'c1', by)
        : { messages: [], pages: 1, currentPage: 1 },
    ),
  );
};

mock.timers.enable({ apis: ['setTimeout'] });
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const reached = async (what: string) => {
  for (let i = 0; i < 5000 && !asked.includes(what); i++) await new Promise((r) => setImmediate(r));
  assert.ok(asked.includes(what), what);
};
/** longer than the page waits before it says what was read */
const waited = async () => {
  mock.timers.tick(3000);
  await settle();
};

const s = await import('../src/lib/api/session.ts');
const { reconnected } = await import('../src/lib/api/live.ts');
const { queueSend } = await import('../src/lib/api/outbox.ts');
const u = await import('../src/lib/api/unread.ts');
const { leaderboard } = await import('../src/lib/games/leaderboard.ts');
const { currentUser, outbox } = await import('../src/lib/store.svelte.ts');

async function signIn(username: string) {
  assert.ok((await s.signIn('login', { username, password: 'x' })).ok);
  currentUser.set({ id: username, guilds: [] } as any);
  u.unreadFor(username);
  u.noteHello({ unreadMessages: 0, unreadMentions: {}, readPositions: {} }, [
    'c1',
    'c2',
    'c3',
    'c4',
  ]);
}
const write = (content: string) => queueSend({ guildId: 'g1', channelId: 'c1', content });
const read = (channelId: string, id: string) => u.seen({ guildId: 'g1', channelId, id });
const score = (board: string, score: number) => leaderboard.submit({ game: 'snake', board, score });
/** what was changed on the server in the name of the second account */
const second = () => asked.filter((a) => a.startsWith('second: ') && !a.startsWith('second: GET '));

await signIn('first');

// messages: one that may have arrived, one on its way, and one that waits for it
const lost = hold('POST /channels/g1/c1/messages');
lost(503);
await write('lost');
assert.deepEqual(
  get(outbox).map((m) => [m.status, m.lost]),
  [['failed', true]],
);
const sending = hold('POST /channels/g1/c1/messages');
void write('on its way');
void write('waits');
await reached('first: POST /channels/g1/c1/messages on its way');

// how far it was read: one that the server is being told, one that waits for its turn, and "Mark as read", which looks for the newest one
const telling = hold('PUT /channels/g1/c2/read');
const leave = u.attend('c2', () => true);
read('c2', 'm2');
leave();
read('c3', 'm3');
const looking = hold('GET /channels/g1/c4/messages');
u.noteMessage(message('m4', 'c4') as any, 'first');
const marked = u.markRead([{ id: 'c4', guildId: 'g1' }]);

// scores: one on its way, and one behind it. And the first one is just switching the leaderboard on
const scoring = hold('PUT /leaderboards/snake/fast-walls');
void score('fast-walls', 4);
void score('slow-open', 5);
await reached('first: PUT /leaderboards/snake/fast-walls 4');
const joining = hold('PUT /leaderboards/@me');
const joined = leaderboard.join();
await reached('first: PUT /leaderboards/@me');

s.endSession('expired');
const shown = get(outbox);
await signIn('second');

sending(200, message('on its way', 'c1', 'first'));
telling(503);
looking(200, { messages: [message('m4', 'c4')], pages: 1, currentPage: 1 });
scoring(200, {});
joining(204);
await joined;
await settle();
reconnected.emit();
await waited();
const allRead = await marked;
await score('fast-walls', 7);
await waited();
assert.deepEqual(
  second(),
  [],
  'and a score only goes out after the server has said that this account is on the leaderboard',
);
assert.deepEqual([shown, allRead], [[], false], 'nor does the next one see what was written');

// what the second one does goes out as ever
await write('mine');
read('c2', 'm9');
await waited();
await leaderboard.join();
await score('fast-walls', 8);
assert.deepEqual(
  second(),
  [
    'POST /channels/g1/c1/messages mine',
    'PUT /channels/g1/c2/read m9',
    'PUT /leaderboards/@me',
    'PUT /leaderboards/snake/fast-walls 8',
  ].map((a) => `second: ${a}`),
);
assert.deepEqual(get(outbox), []);

mock.timers.reset();
console.log('next account ok');
