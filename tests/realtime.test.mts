// run: npx tsx tests/realtime.test.mts
import assert from 'node:assert/strict';
import { connectRealtime } from '../src/lib/api/realtime.ts';

class FakeWS {
  static all: FakeWS[] = [];
  sent: any[] = [];
  closed?: number;
  onopen: any; onmessage: any; onclose: any; onerror: any;
  constructor(public url: string) { FakeWS.all.push(this); setTimeout(() => this.onopen?.(), 0); }
  send(s: string) { this.sent.push(JSON.parse(s)); }
  close(code = 1000) { this.closed = code; }
  // helpers
  serverSend(op: number, d: unknown) { this.onmessage({ data: JSON.stringify({ op, d }) }); }
  serverClose(code: number) { this.onclose({ code }); }
}
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

const events: any[] = [];
const states: string[] = [];
let channels = ['c1', 'c2'];
const rt = connectRealtime({
  url: 'ws://127.0.0.1:7831/ws', token: () => 'tok', channels: () => channels,
  onEvent: (m) => events.push(m), onState: (s) => states.push(s),
  WebSocketImpl: FakeWS as any, minDelay: 5, maxDelay: 20,
});
await tick();
const a = FakeWS.all[0];
assert.equal(a.url, 'ws://127.0.0.1:7831/ws');
assert.deepEqual(a.sent, [{ op: 7, d: { type: 'Bearer', token: 'tok' } }], 'IDENTIFY is the first and only frame');

a.serverSend(0, { unreadMessages: 0 });
assert.deepEqual(a.sent[1], { op: 1, d: { channels: ['c1', 'c2'] } }, 'HELLO triggers JOIN');
assert.deepEqual(states, ['connecting', 'open']);

a.serverSend(1, { joined: ['c1', 'c2'] });
a.serverSend(3, { id: 'm1', channelId: 'c1' });
a.serverSend(6, { id: 'm1' });
assert.deepEqual(events.map((e) => e.op), [0, 3, 6], 'HELLO, MESSAGE_CREATE and MENTION reach the app; JOIN acks do not');

channels = ['c1', 'c2', 'c3'];
rt.join(channels);
assert.deepEqual(a.sent[2], { op: 1, d: { channels: ['c3'] } }, 'only new channels are joined');
rt.join(channels);
assert.equal(a.sent.length, 3, 'no duplicate JOIN');

// network drop: reconnect with backoff, identify again, rejoin everything
a.serverClose(1006);
assert.equal(states.at(-1), 'closed');
await tick(40);
const b = FakeWS.all[1];
assert.ok(b, 'reconnected');
await tick();
assert.equal(b.sent[0].op, 7);
b.serverSend(0, { unreadMessages: {} });
assert.deepEqual(b.sent[1], { op: 1, d: { channels: ['c1', 'c2', 'c3'] } }, 'rejoins all channels after reconnect');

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

// encrypted DMs: the device id rides in IDENTIFY, and 4004 means the device was revoked (no retry)
{
  const states2: string[] = [];
  let dev: string | null = 'dev1';
  const before = FakeWS.all.length;
  const r2 = connectRealtime({ url: 'ws://x/ws', token: () => 'tok', deviceId: () => dev, channels: () => [], onEvent() {}, onState: (st) => states2.push(st), WebSocketImpl: FakeWS as any, minDelay: 5, maxDelay: 10 });
  await tick();
  const c = FakeWS.all[before];
  assert.deepEqual(c.sent[0], { op: 7, d: { type: 'Bearer', token: 'tok', deviceId: 'dev1' } });
  c.serverClose(4004);
  assert.equal(states2.at(-1), 'revoked');
  await tick(60);
  assert.equal(FakeWS.all.length, before + 1, 'does not reconnect after 4004');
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
    channels: () => [], onEvent() {}, onState: (x) => st.push(x),
    WebSocketImpl: FakeWS as any, minDelay: 5, maxDelay: 10,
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

// 4001 with a renewal that comes back empty (session ended): stop at once
{
  const st: string[] = [];
  const base = FakeWS.all.length;
  const r = connectRealtime({
    url: 'ws://x/v1/ws', token: () => 'x', renew: async () => undefined,
    channels: () => [], onEvent() {}, onState: (x) => st.push(x), WebSocketImpl: FakeWS as any, minDelay: 5, maxDelay: 10,
  });
  await tick();
  FakeWS.all[base].serverClose(4001);
  await tick(20);
  assert.equal(st.at(-1), 'unauthorized');
  assert.equal(FakeWS.all.length, base + 1);
  r.close();
}

// after a successful HELLO the renewal allowance is back
{
  const st: string[] = [];
  let renewals = 0;
  const base = FakeWS.all.length;
  const r = connectRealtime({
    url: 'ws://x/v1/ws', token: () => 'x', renew: async () => (renewals++, 'y'),
    channels: () => [], onEvent() {}, onState: (x) => st.push(x), WebSocketImpl: FakeWS as any, minDelay: 5, maxDelay: 10,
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
    url: 'ws://x/v1/ws', token: async () => { if (++tries < 3) throw new Error('offline'); return 'ok'; },
    channels: () => [], onEvent() {}, WebSocketImpl: FakeWS as any, minDelay: 5, maxDelay: 10,
  });
  await tick(120);
  assert.equal(FakeWS.all.length, base + 1, 'connected once the token could be had');
  assert.equal(FakeWS.all[base].sent[0].d.token, 'ok');
  r.close();
}
console.log('realtime tests passed');
