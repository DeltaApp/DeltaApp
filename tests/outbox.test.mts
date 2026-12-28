// A message whose answer was lost is looked for before it is sent again: it must be neither doubled nor taken for another one.
// run: npx tsx tests/outbox.test.mts
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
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

const MINUTE = 60_000;
/** what the server has, the oldest first, by its own clock */
let log: any[] = [];
let lose: '' | 'request' | 'answer' = '';
let posts = 0;
/** what is pushed about a message before its sender gets the answer */
let push = (_message: any) => {};
let ids = 0;
const message = (minutesAgo: number, content: string, author = 'u2') => ({
  id: `m${++ids}`,
  guildId: 'g1',
  channelId: 'c1',
  author: { id: author },
  content,
  createdAt: new Date(realNow() - minutesAgo * MINUTE).toISOString(),
  mentions: {},
});
g.fetch = async (url: string, init: RequestInit) => {
  if (url.includes('/auth/'))
    return new Response(
      JSON.stringify({ accessToken: 'a', expiresIn: 600, refreshToken: 'r', sessionId: 's' }),
    );
  if (init.method === 'POST') {
    if (lose === 'request') throw new TypeError('the request is lost');
    posts++;
    log.push(message(0, JSON.parse(String(init.body)).content, 'u1'));
    push({ ...log.at(-1), nonce: JSON.parse(String(init.body)).nonce });
    if (lose) throw new TypeError('the answer is lost');
    return new Response(JSON.stringify(log.at(-1)));
  }
  const q = new URL(url).searchParams;
  const messages = log
    .slice(0, q.has('before') ? log.findIndex((m) => m.id === q.get('before')) : undefined)
    .slice(-100);
  return new Response(JSON.stringify({ messages, pages: 2, currentPage: 1 }));
};
// a clock that is wrong by this much
const realNow = Date.now;
let wrong = 0;
Date.now = () => realNow() + wrong;

const { signIn } = await import('../src/lib/api/session.ts');
const { getMessages } = await import('../src/lib/api/message.ts');
const { isDeleted, liveFrames, markDeleted, sent } = await import('../src/lib/api/live.ts');
const { queueSend, retrySend } = await import('../src/lib/api/outbox.ts');
const { currentUser, messages, outbox } = await import('../src/lib/store.svelte.ts');
currentUser.set({ id: 'u1', guilds: [] } as any);
const quiet = console.error;
console.error = () => {};

const channel = { guildId: 'g1', channelId: 'c1' };
const mine = (content: string) =>
  log.filter((m) => m.author.id === 'u1' && m.content === content).length;
async function open() {
  assert.ok((await signIn('login', { username: 'noro', password: 'x' })).ok);
  messages.set((await getMessages(channel)).messages);
  posts = 0;
}
/** write it, lose it, and press Retry after `then` */
async function again(content: string, lost: typeof lose, then = () => {}) {
  lose = lost;
  await queueSend({ ...channel, content });
  assert.equal(get(outbox)[0]?.status, 'failed');
  lose = '';
  then();
  await retrySend(get(outbox)[0].id);
  assert.deepEqual(get(outbox), []);
}

// a clock three hours behind: what was written in these hours is older than the message, and not the one that was lost
wrong = -180 * MINUTE;
log = Array.from({ length: 300 }, (_, i) =>
  message(170 - i / 2, i === 150 ? 'ok' : `text ${i}`, i === 150 ? 'u1' : 'u2'),
);
await open();
await again('ok', 'request');
assert.equal(mine('ok'), 2, 'it was sent');

// a clock an hour ahead: the message is there, only by the time of this device it is from long before it was written
wrong = 60 * MINUTE;
log = [message(5, 'coming?')];
await open();
await again('yes', 'answer');
assert.deepEqual([mine('yes'), posts], [1, 1], 'it was not sent twice');

// the same words written on the phone while an old part of the log is open here: they are pushed, but not shown
wrong = 0;
log = [message(5, 'coming?')];
await open();
log.push(message(0, 'sure', 'u1'));
liveFrames.emit({ op: 3, d: log.at(-1) });
await new Promise((r) => setTimeout(r, 5));
await again('sure', 'request');
assert.equal(mine('sure'), 2, 'the one from the phone is another one');

// any number of newer messages can be in front of it
log = [message(5, 'coming?')];
await open();
await new Promise((r) => setTimeout(r, 5));
await again('far up', 'answer', () =>
  log.push(...Array.from({ length: 250 }, (_, i) => message(0, `text ${i}`))),
);
assert.deepEqual([mine('far up'), posts], [1, 1]);

// a bot takes the message away before its answer is here: that must not bring it back
const placed: string[] = [];
sent.on((m) => void placed.push(m.content));
await queueSend({ ...channel, content: 'stays' });
push = (m) => (
  liveFrames.emit({ op: 3, d: m }),
  liveFrames.emit({ op: 5, d: { id: m.id, channelId: 'c1' } })
);
await queueSend({ ...channel, content: 'bad word' });
assert.deepEqual([placed, get(outbox)], [['stays'], []]);
// nor may a page of the log that was on its way
assert.deepEqual(log.slice(-2).map(isDeleted), [false, true]);
markDeleted(log.at(-2).id);
assert.equal(isDeleted(log.at(-2)), true, 'deleted here, and nothing was pushed about it');

console.error = quiet;
console.log('outbox ok');
