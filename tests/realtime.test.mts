// run: npx tsx tests/realtime.test.mts
import assert from 'node:assert/strict';
import { connectRealtime } from '../src/lib/api/realtime.ts';

class FakeWS {
  static all: FakeWS[] = [];
  sent: any[] = [];
  closed?: number;
  onopen: any;
  onmessage: any;
  onclose: any;
  onerror: any;
  constructor(public url: string) {
    FakeWS.all.push(this);
    setTimeout(() => this.onopen?.(), 0);
  }
  send(s: string) {
    this.sent.push(JSON.parse(s));
  }
  close(code = 1000) {
    this.closed = code;
  }
  // helpers
  serverSend(op: number, d: unknown) {
    this.onmessage({ data: JSON.stringify({ op, d }) });
  }
  serverClose(code: number, reason = '') {
    this.onclose({ code, reason });
  }
}
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

const events: any[] = [];
const states: string[] = [];
let channels = ['c1', 'c2'];
const rt = connectRealtime({
  url: 'ws://127.0.0.1:7831/ws',
  token: () => 'tok',
  channels: () => channels,
  onEvent: (m) => events.push(m),
  onState: (s) => states.push(s),
  WebSocketImpl: FakeWS as any,
  minDelay: 5,
  maxDelay: 20,
});
await tick();
const a = FakeWS.all[0];
assert.equal(a.url, 'ws://127.0.0.1:7831/ws');
const first = [
  { op: 7, d: { type: 'Bearer', token: 'tok' } },
  { op: 1, d: { channels: ['c1', 'c2'] } },
];
assert.deepEqual(
  a.sent,
  first,
  'IDENTIFY, and JOIN right behind it: HELLO counts what is unread, and nothing may get lost between the two',
);

a.serverSend(3, { id: 'm0', channelId: 'c1' });
assert.deepEqual(events, [], 'nothing counts before HELLO, which has it in its numbers');
a.serverSend(0, { unreadMessages: 0 });
assert.deepEqual(a.sent, first, 'not joined twice');
assert.deepEqual(states, ['connecting'], 'not open yet: a message sent now would not be pushed');

a.serverSend(1, { joined: ['c1', 'c2'] });
assert.deepEqual(states, ['connecting', 'open'], 'open once the channels are joined');
a.serverSend(3, { id: 'm1', channelId: 'c1' });
a.serverSend(6, { id: 'm1' });
assert.deepEqual(
  events.map((e) => e.op),
  [0, 3, 6],
  'HELLO, MESSAGE_CREATE and MENTION reach the app; JOIN acks do not',
);

channels = ['c1', 'c2', 'c3'];
rt.sync(channels);
assert.deepEqual(a.sent[2], { op: 1, d: { channels: ['c3'] } }, 'only new channels are joined');
rt.sync(channels);
assert.equal(a.sent.length, 3, 'no duplicate JOIN');
assert.equal(states.at(-1), 'joining', 'what is sent in c3 may not be pushed yet');
// left and joined again: both are sent, or nothing would arrive after coming back
rt.sync(['c1', 'c2']);
assert.deepEqual(a.sent[3], { op: 2, d: { channels: ['c3'] } });
rt.sync(channels);
assert.deepEqual(a.sent[4], { op: 1, d: { channels: ['c3'] } });
a.serverSend(1, { joined: ['c3'] });
assert.equal(states.at(-1), 'joining', 'the second JOIN is not answered yet');
a.serverSend(1, { joined: ['c3'] });
assert.deepEqual(states, ['connecting', 'open', 'joining', 'open']);
// out of the server and back in before we heard of it: the server ended our JOINs in it, so they are sent again
a.serverSend(14, { id: 'g2', channels: [{ id: 'c2' }, { id: 'c3' }, { id: 'c4' }] });
assert.equal(events.at(-1).op, 14);
assert.deepEqual(
  a.sent.slice(5),
  [{ op: 1, d: { channels: ['c2', 'c3'] } }],
  'only what we may read, and nothing is left',
);
a.serverSend(1, { joined: ['c2', 'c3'] });
assert.deepEqual(
  states,
  ['connecting', 'open', 'joining', 'open', 'joining', 'open'],
  'said again: what was sent in between has to be fetched',
);

// network drop: reconnect with backoff, identify again, rejoin everything
a.serverClose(1006);
assert.equal(states.at(-1), 'closed');
await tick(40);
const b = FakeWS.all[1];
assert.ok(b, 'reconnected');
await tick();
assert.equal(b.sent[0].op, 7);
b.serverSend(0, { unreadMessages: {} });
assert.deepEqual(
  b.sent[1],
  { op: 1, d: { channels: ['c1', 'c2', 'c3'] } },
  'rejoins all channels after reconnect',
);

// token refused: no retry
b.serverClose(4001);
assert.equal(states.at(-1), 'unauthorized');
await tick(60);
assert.equal(FakeWS.all.length, 2, 'does not reconnect after 4001');

// garbage is ignored, close() stops everything
const before = events.length;
b.onmessage({ data: 'not json' });
assert.equal(events.length, before);
rt.close();

// encrypted DMs: the device id rides in IDENTIFY, and 4004 means the device was revoked: connect without it
{
  const states2: string[] = [];
  let dev: string | null = 'dev1';
  const before = FakeWS.all.length;
  const r2 = connectRealtime({
    url: 'ws://x/ws',
    token: () => 'tok',
    deviceId: () => dev,
    channels: () => [],
    onEvent() {},
    onState: (st) => states2.push(st),
    WebSocketImpl: FakeWS as any,
    minDelay: 5,
    maxDelay: 10,
  });
  await tick();
  const c = FakeWS.all[before];
  assert.deepEqual(c.sent[0], { op: 7, d: { type: 'Bearer', token: 'tok', deviceId: 'dev1' } });
  c.serverClose(4004);
  assert.ok(states2.includes('revoked'));
  await tick(60);
  assert.equal(FakeWS.all.length, before + 2, 'reconnects once after 4004');
  assert.deepEqual(
    FakeWS.all[before + 1].sent[0],
    { op: 7, d: { type: 'Bearer', token: 'tok' } },
    'without the refused device',
  );
  // a newly registered device is used again
  dev = 'dev2';
  r2.reidentify();
  await tick();
  assert.equal(FakeWS.all[before + 2].sent[0].d.deviceId, 'dev2');
  r2.close();
}

// sessions: a fresh access token before every connect, one renewal after 4001, never a token in the URL
{
  let n = 0;
  const asked: string[] = [];
  const st: string[] = [];
  const base = FakeWS.all.length;
  const hello = (w: FakeWS) => w.serverSend(0, { unreadMessages: {} });
  const r = connectRealtime({
    url: 'ws://x/v1/ws',
    token: async () => `t${++n}`,
    renew: async (refused) => (asked.push(refused), `renewed-${asked.length}`),
    channels: () => [],
    onEvent() {},
    onState: (x) => st.push(x),
    WebSocketImpl: FakeWS as any,
    minDelay: 5,
    maxDelay: 10,
  });
  await tick();
  const w1 = FakeWS.all[base];
  assert.ok(!w1.url.includes('t1'), 'the token is not in the URL');
  assert.equal(w1.sent[0].d.token, 't1');
  hello(w1);
  // a plain drop reconnects with a NEW token, not the old one
  w1.serverClose(1006);
  await tick(40);
  const w2 = FakeWS.all[base + 1];
  assert.equal(w2.sent[0].d.token, 't2', 'fresh token for the reconnect');
  // refused (4001): renew once, then connect once more
  w2.serverClose(4001);
  await tick(20);
  assert.deepEqual(asked, ['t2'], 'renewal is asked about the refused token');
  const w3 = FakeWS.all[base + 2];
  assert.ok(w3, 'reconnects once after the renewal');
  assert.notEqual(st.at(-1), 'unauthorized');
  // refused again before any HELLO: the session is over, no more tries
  w3.serverClose(4001);
  await tick(40);
  assert.equal(st.at(-1), 'unauthorized');
  assert.equal(FakeWS.all.length, base + 3);
  r.close();
}

// no socket while a token is on its way: that must not look like the server still pushes
{
  const st: string[] = [];
  const base = FakeWS.all.length;
  let dev = 'dev1';
  const slow = () => new Promise<string>(() => {});
  let token: () => string | Promise<string> = () => 'x';
  const r = connectRealtime({
    url: 'ws://x/v1/ws',
    token: () => token(),
    renew: slow,
    deviceId: () => dev,
    channels: () => [],
    onEvent() {},
    onState: (x) => st.push(x),
    WebSocketImpl: FakeWS as any,
    minDelay: 5,
    maxDelay: 10,
  });
  await tick();
  FakeWS.all[base].serverSend(0, { unreadMessages: {} });
  dev = 'dev2';
  r.reidentify();
  assert.deepEqual(st, ['connecting', 'open', 'connecting'], 'connecting again as another device');
  await tick();
  FakeWS.all[base + 1].serverSend(0, { unreadMessages: {} });
  assert.equal(st.at(-1), 'open');
  FakeWS.all[base + 1].serverClose(4001);
  assert.equal(st.at(-1), 'connecting', 'refused, and the renewal is not answered yet');
  await tick();
  dev = 'dev3';
  token = slow;
  r.reidentify();
  assert.equal(st.at(-1), 'connecting');
  r.close();
}

// 4001 with a renewal that comes back empty (session ended): stop at once
{
  const st: string[] = [];
  const base = FakeWS.all.length;
  const r = connectRealtime({
    url: 'ws://x/v1/ws',
    token: () => 'x',
    renew: async () => undefined,
    channels: () => [],
    onEvent() {},
    onState: (x) => st.push(x),
    WebSocketImpl: FakeWS as any,
    minDelay: 5,
    maxDelay: 10,
  });
  await tick();
  FakeWS.all[base].serverClose(4001);
  await tick(20);
  assert.equal(st.at(-1), 'unauthorized');
  assert.equal(FakeWS.all.length, base + 1);
  r.close();
}

// closed while the token is renewed, as the session ended: the answer must not sign out whoever has signed in by then
for (const answer of [undefined, 'y']) {
  const st: string[] = [];
  const base = FakeWS.all.length;
  let renewal!: (token: string | undefined) => void;
  const r = connectRealtime({
    url: 'ws://x/v1/ws',
    token: () => 'x',
    renew: () => new Promise((done) => (renewal = done)),
    channels: () => [],
    onEvent() {},
    onState: (x) => st.push(x),
    WebSocketImpl: FakeWS as any,
    minDelay: 5,
    maxDelay: 10,
  });
  await tick();
  FakeWS.all[base].serverClose(4001);
  r.close();
  renewal(answer);
  await tick(20);
  assert.ok(!st.includes('unauthorized'), `renewed: ${answer}`);
  assert.equal(FakeWS.all.length, base + 1);
}

// 4001 while the refresh fails for now (offline, 5xx): keep the session and try again
{
  const st: string[] = [];
  const base = FakeWS.all.length;
  let down = true;
  const r = connectRealtime({
    url: 'ws://x/v1/ws',
    token: () => 'x',
    renew: async () => {
      if (down) throw new Error('502');
      return 'y';
    },
    channels: () => [],
    onEvent() {},
    onState: (x) => st.push(x),
    WebSocketImpl: FakeWS as any,
    minDelay: 5,
    maxDelay: 10,
  });
  await tick();
  FakeWS.all[base].serverClose(4001);
  await tick(40);
  assert.ok(!st.includes('unauthorized'), 'not signed out');
  assert.equal(FakeWS.all.length, base + 2, 'tried again');
  down = false;
  FakeWS.all[base + 1].serverClose(4001);
  await tick(40);
  FakeWS.all[base + 2].serverSend(0, { unreadMessages: 0 });
  assert.equal(st.at(-1), 'open');
  r.close();
}

// IDENTIFY took too long on a slow line (4008, and 4001 from servers before that): that says nothing about the session
for (const [code, reason] of [
  [4008, ''],
  [4001, 'identify timeout'],
] as const) {
  const st: string[] = [];
  let renewals = 0;
  const base = FakeWS.all.length;
  const r = connectRealtime({
    url: 'ws://x/v1/ws',
    token: () => 'x',
    renew: async () => (renewals++, 'y'),
    channels: () => [],
    onEvent() {},
    onState: (x) => st.push(x),
    WebSocketImpl: FakeWS as any,
    minDelay: 5,
    maxDelay: 10,
  });
  await tick();
  for (let i = 0; i < 3; i++) {
    FakeWS.all[base + i].serverClose(code, reason);
    await tick(40);
  }
  assert.deepEqual(
    [renewals, st.includes('unauthorized'), FakeWS.all.length],
    [0, false, base + 4],
  );
  r.close();
}

// after a successful HELLO the renewal allowance is back
{
  const st: string[] = [];
  let renewals = 0;
  const base = FakeWS.all.length;
  const r = connectRealtime({
    url: 'ws://x/v1/ws',
    token: () => 'x',
    renew: async () => (renewals++, 'y'),
    channels: () => [],
    onEvent() {},
    onState: (x) => st.push(x),
    WebSocketImpl: FakeWS as any,
    minDelay: 5,
    maxDelay: 10,
  });
  await tick();
  FakeWS.all[base].serverClose(4001);
  await tick(20);
  FakeWS.all[base + 1].serverSend(0, { unreadMessages: {} });
  FakeWS.all[base + 1].serverClose(4001);
  await tick(20);
  assert.equal(renewals, 2);
  assert.equal(FakeWS.all.length, base + 3);
  r.close();
}

// a token that cannot be had right now (offline refresh) retries with backoff instead of giving up
{
  let tries = 0;
  const base = FakeWS.all.length;
  const r = connectRealtime({
    url: 'ws://x/v1/ws',
    token: async () => {
      if (++tries < 3) throw new Error('offline');
      return 'ok';
    },
    channels: () => [],
    onEvent() {},
    WebSocketImpl: FakeWS as any,
    minDelay: 5,
    maxDelay: 10,
  });
  await tick(120);
  assert.equal(FakeWS.all.length, base + 1, 'connected once the token could be had');
  assert.equal(FakeWS.all[base].sent[0].d.token, 'ok');
  r.close();
}
console.log('realtime tests passed');
