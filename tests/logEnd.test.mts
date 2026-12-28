// Nothing may be missing in the log of a channel without the app knowing: pages of the server that are short, and messages that were
// pushed after a gap. run: npx tsx tests/logEnd.test.mts
import assert from 'node:assert/strict';
import { get } from 'svelte/store';

const g = globalThis as any;
g.$state = <T,>(value: T) => value; // store.svelte.ts comes without Svelte's compiler
const kept = new Map<string, string>();
g.localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
};

/** what the server has, the oldest first; it ends a page after `room` messages, as when they are very long */
let log: any[] = [];
let room = 3;
let lose = false;
const asked: string[] = [];
const message = (n: number, content = `text ${n}`) => ({
  id: `m${n}`,
  guildId: 'g1',
  channelId: 'c1',
  author: { id: 'u1' },
  content,
  createdAt: new Date().toISOString(),
  mentions: {},
});
g.fetch = async (url: string, init: RequestInit) => {
  if (url.includes('/auth/'))
    return new Response(
      JSON.stringify({ accessToken: 'a', expiresIn: 600, refreshToken: 'r', sessionId: 's' }),
    );
  if (init.method === 'POST') {
    const { content } = JSON.parse(String(init.body));
    asked.push(`POST ${content}`);
    log.push(message(log.length + 1, content));
    if (lose) throw new TypeError('the answer is lost');
    return new Response(JSON.stringify(log.at(-1)));
  }
  const q = new URL(url).searchParams;
  asked.push(q.has('page') ? 'newest' : `${[...q.keys()][0]} ${[...q.values()][0]}`);
  const at = (id: string | null) => log.findIndex((m) => m.id === id);
  // the messages next to the named one stay, what does not fit is on its other side
  const messages = q.has('after')
    ? log.slice(at(q.get('after')) + 1).slice(0, room)
    : log.slice(0, q.has('before') ? at(q.get('before')) : undefined).slice(-room);
  return new Response(
    JSON.stringify({
      messages,
      pages: q.has('page') && messages.length < log.length ? 2 : 1,
      ...(q.has('page') ? { currentPage: 1 } : {}),
    }),
  );
};

const { signIn } = await import('../src/lib/api/session.ts');
assert.ok((await signIn('login', { username: 'noro', password: 'x' })).ok);
const { logEnd, lookAgain } = await import('../src/lib/logEnd.ts');
const channel = { guildId: 'g1', channelId: 'c1' };
const logOf = (n: number) => Array.from({ length: n }, (_, i) => message(i + 1));

/** an open channel: what it shows, and how far it is complete */
function open(upTo: string | undefined) {
  const end = logEnd();
  const shown = new Set<string>();
  end.setPushing(true);
  end.reset(upTo);
  const fill = (stopped = () => false) =>
    end.fill(channel, (p) => p.messages.forEach((m) => shown.add(m.id)), stopped);
  return { end, shown, fill };
}

// after a reconnect it goes on until the server has no more, however short the pages are
{
  log = logOf(8);
  const { end, shown, fill } = open('m1');
  assert.equal(await fill(), true);
  assert.deepEqual([...shown], ['m2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8']);
  assert.deepEqual(asked.splice(0), ['after m1', 'after m4', 'after m7', 'after m8']);
  assert.deepEqual([end.upTo, end.caughtUp], ['m8', true]);
}
// what was pushed since the server pushes everything is where the gap ends: in a busy channel there would always be one more page
{
  const { end, fill } = open('m5');
  end.pushed('m8');
  assert.equal(await fill(), true);
  assert.deepEqual(asked.splice(0), ['after m5']);
  end.pushed('m9');
  assert.equal(end.upTo, 'm9', 'from here on each one moves it on');
}
// The reader followed a link to an old message meanwhile, and what was pushed then was dropped. Back at the end the log is another
// one, or it would stop at `m30` and miss the rest.
{
  log = logOf(50);
  room = 10;
  const { end, shown, fill } = open('m5');
  end.pushed('m30');
  end.caughtUp = false; // the page shows m1 to m25 by now, and m31 to m50 were pushed and left out
  end.reset('m25');
  assert.equal(await fill(), true);
  assert.deepEqual(
    [...shown],
    log.slice(25).map((m) => m.id),
    'nothing is missing',
  );
  assert.equal(end.upTo, 'm50');
  log = logOf(8);
  room = 3;
  asked.length = 0;
}
// a channel that was empty when it was opened, one that is far behind, and one that was left meanwhile
{
  const empty = open(undefined);
  assert.equal(await empty.fill(), true);
  assert.deepEqual(
    [asked.splice(0), empty.end.upTo],
    [['newest'], 'm8'],
    'nothing comes after the newest page',
  );
  log = logOf(40);
  const far = open('m1');
  assert.deepEqual([await far.fill(), far.end.upTo, far.end.caughtUp], [false, 'm31', false]);
  const left = open('m1');
  assert.deepEqual(
    [await left.fill(() => true), left.shown.size, left.end.caughtUp],
    [undefined, 0, false],
  );
  asked.length = 0;
}
// edited and deleted while the socket was down: the first message of the channel, one in the middle and one between two pages
{
  const at = (n: number, content?: string) => ({
    ...message(n, content),
    createdAt: new Date(n * 1000).toISOString(),
  });
  const shown: any[] = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => at(n));
  log = [at(2), at(4), at(5), at(6, 'edited'), at(7), at(8), at(9)];
  const texts = (messages: any[]) => messages.map((m) => `${m.id} ${m.content}`);
  const now = ['m2 text 2', 'm4 text 4', 'm5 text 5', 'm6 edited', 'm7 text 7', 'm8 text 8'];
  assert.deepEqual(texts(shown.flatMap(await lookAgain(channel, shown))), now);
  assert.deepEqual(asked.splice(0), ['newest', 'before m7', 'before m4', 'before m2']);
  // what came or was changed while the server was asked is newer than its answer
  const later = [...shown.map((m) => (m.id === 'm6' ? at(6, 'edited again') : m)), at(9), at(10)];
  assert.deepEqual(texts(later.flatMap(await lookAgain(channel, shown))), [
    ...now.map((t) => (t === 'm6 edited' ? 'm6 edited again' : t)),
    'm9 text 9',
    'm10 text 10',
  ]);
  // further up than it was asked for nothing is known
  assert.deepEqual(
    texts(shown.flatMap(await lookAgain(channel, shown, undefined, 1))),
    texts(shown),
  );
  assert.deepEqual(
    texts(shown.flatMap(await lookAgain(channel, shown, undefined, 2))),
    texts(shown).map((t) => (t === 'm6 text 6' ? 'm6 edited' : t)),
  );
  asked.length = 0;
  // a log that ends with an old message: the newer ones are not asked for
  assert.deepEqual(
    texts(shown.slice(0, 5).flatMap(await lookAgain(channel, shown.slice(0, 4), 'm5'))),
    ['m2 text 2', 'm4 text 4', 'm5 text 5'],
  );
  assert.deepEqual(asked.splice(0), ['before m5', 'before m2']);
  // everything was deleted, and an empty log
  log = [];
  assert.deepEqual(shown.flatMap(await lookAgain(channel, shown)), []);
  asked.length = 0;
  await lookAgain(channel, []);
  assert.deepEqual(asked, [], 'there is nothing to ask for');
}

// Out of the server and back in: the JOIN is sent again. What was sent before the server took it is not pushed, and what is pushed
// just before its answer must not hide that.
{
  class FakeWS {
    static last: FakeWS;
    static opened: () => void;
    onopen: any;
    onmessage: any;
    onclose: any;
    constructor() {
      FakeWS.last = this;
      setTimeout(() => (this.onopen(), FakeWS.opened()));
    }
    send() {}
    close() {}
    push(op: number, d: unknown) {
      this.onmessage({ data: JSON.stringify({ op, d }) });
    }
  }
  const { connectRealtime } = await import('../src/lib/api/realtime.ts');
  log = logOf(5);
  const { end, shown, fill } = open('m5');
  let filled: Promise<unknown> = Promise.resolve();
  const opened = new Promise<void>((r) => (FakeWS.opened = r));
  const rt = connectRealtime({
    url: 'ws://x',
    token: () => 't',
    channels: () => ['c1'],
    WebSocketImpl: FakeWS as any,
    // as (chat)/+layout.svelte does it
    onState: (state) => {
      end.setPushing(state === 'open');
      if (state === 'open') filled = fill();
    },
    onEvent: ({ op, d }) => void (op === 3 && (shown.add(d.id), end.pushed(d.id))),
  });
  await opened;
  const ws = FakeWS.last;
  ws.push(0, { unreadMessages: 0 });
  ws.push(1, { joined: ['c1'] });
  await filled;
  assert.equal(end.caughtUp, true);
  asked.length = 0;

  ws.push(14, { id: 'g1', channels: [{ id: 'c1' }] });
  assert.equal(end.caughtUp, false, 'over before anything can be pushed after a gap');
  log.push(message(6), message(7));
  ws.push(3, log.at(-1)); // the server took the JOIN after m6
  assert.equal(end.upTo, 'm5', 'm7 does not move it past m6');
  ws.push(1, { joined: ['c1'] });
  await filled;
  assert.deepEqual([...shown], ['m7', 'm6']);
  assert.deepEqual([asked.splice(0)[0], end.upTo, end.caughtUp], ['after m5', 'm7', true]);
  rt.close();
}

// a message whose answer was lost is looked for through short pages as well, and not sent twice
{
  const { queueSend, retrySend } = await import('../src/lib/api/outbox.ts');
  const { currentUser, outbox } = await import('../src/lib/store.svelte.ts');
  const quiet = console.error;
  console.error = () => {};
  currentUser.set({ id: 'u1', guilds: [] } as any);
  log = [];
  lose = true;
  await queueSend({ ...channel, content: 'only once' });
  for (let i = 0; i < 500 && get(outbox)[0]?.status !== 'failed'; i++)
    await new Promise((r) => setTimeout(r, 5));
  assert.equal(get(outbox)[0].lost, true);
  lose = false;
  for (let n = 2; n <= 9; n++) log.push(message(n));
  asked.length = 0;
  retrySend(get(outbox)[0].id);
  for (let i = 0; i < 500 && get(outbox).length; i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(get(outbox), []);
  assert.deepEqual(
    asked.filter((a) => a.startsWith('POST')),
    [],
  );
  console.error = quiet;
}
console.log('log end ok');
