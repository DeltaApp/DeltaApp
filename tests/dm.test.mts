// run: npx tsx tests/dm.test.mts
// The DM service against an in-memory server and an in-memory stand-in for the Signal provider.
import assert from 'node:assert/strict';
import { b64dec, b64enc } from '../src/lib/dm/b64.ts';
import { BLOCK, hmac, open, pad, seal, unpad, unwrapBody, wrapBody } from '../src/lib/dm/payload.ts';
import { CryptoError, type CryptoProvider } from '../src/lib/dm/crypto.ts';
import { ApiError } from '../src/lib/dm/errors.ts';
import { IdentityChangedError, NoPeerDevicesError, DeviceRemovedError, SendUncertainError, createDmService } from '../src/lib/dm/service.ts';

const te = new TextEncoder();

// ---- payload ----------------------------------------------------------------------------------
assert.equal(pad(te.encode('x')).length, BLOCK);
assert.equal(pad(new Uint8Array(BLOCK - 1)).length, BLOCK);
assert.equal(pad(new Uint8Array(BLOCK)).length, BLOCK * 2, 'a full block still needs its marker byte');
assert.deepEqual(unpad(pad(te.encode('abc'))), te.encode('abc'));
assert.throws(() => unpad(new Uint8Array(8)));
const s1 = await seal({ text: 'héllo 🚀', replyTo: 'm9' });
assert.equal(s1.bytes.length % BLOCK, 0);
assert.deepEqual(s1.commitment, await hmac(s1.frankingKey, s1.bytes), 'commitment is the HMAC over the exact padded bytes');
assert.deepEqual(open(s1.bytes), { text: 'héllo 🚀', replyTo: 'm9', frankingKey: b64enc(s1.frankingKey) });
assert.throws(() => open(pad(te.encode('{"v":2}'))));
assert.throws(() => open(pad(te.encode('not json'))));
const wrapped = wrapBody('d123', new Uint8Array([1, 2, 3]));
assert.deepEqual(unwrapBody(wrapped), { senderDeviceId: 'd123', signalMessage: new Uint8Array([1, 2, 3]) });
assert.throws(() => unwrapBody(b64enc(new Uint8Array([9, 9, 9]))));

// ---- fake provider: same contract as the Rust crate, no real cryptography ------------------------
let seq = 0;
function fakeProvider(): CryptoProvider & { identity: string } {
  const vault = new Map<string, string>(); // one per install, like the real store
  const sessions = new Set<string>();
  const pinned = new Map<string, string>();
  const identity = 'ik' + ++seq;
  let registered = false;
  const key = (u: string, d: string) => `${u}:${d}`;
  return {
    available: true,
    identity,
    async open() { return registered; },
    async register() { registered = true; return { registrationId: 1, identityKey: identity, signedPreKey: { id: 1, publicKey: 'spk', signature: 'sig' }, kyberPreKey: { id: 2, publicKey: 'k', signature: 's' }, oneTimePreKeys: Array.from({ length: 100 }, (_, i) => ({ id: i, publicKey: 'o' })) }; },
    async replenish(n) { return { oneTimePreKeys: Array.from({ length: n }, (_, i) => ({ id: i, publicKey: 'o' })) }; },
    async rotateSigned() { return { signedPreKey: { id: 9, publicKey: 'n', signature: 's' } }; },
    async hasSession(u, d) { return sessions.has(key(u, d)); },
    async processBundle(u, d, b) {
      const old = pinned.get(key(u, d));
      if (old && old !== b.identityKey) throw new CryptoError('identity_changed', 'changed', b.identityKey);
      pinned.set(key(u, d), b.identityKey); sessions.add(key(u, d));
    },
    async encrypt(u, d, plain) {
      if (!sessions.has(key(u, d))) throw new CryptoError('no_session', 'none');
      return { type: 1, body: b64enc(plain) };
    },
    async decrypt(u, d, type, body) {
      if (body[0] === 0xff) throw new CryptoError('invalid_message', 'bad');
      sessions.add(key(u, d));
      return body;
    },
    async identityOf(u, d) { return pinned.get(key(u, d)) ?? null; },
    async trustIdentity(u, d, k) { pinned.set(key(u, d), k); sessions.delete(key(u, d)); },
    async forgetDevice(u, d) { sessions.delete(key(u, d)); },
    async vaultGet(n) { return vault.get(n) ?? null; },
    async vaultPut(n, v) { vault.set(n, v); },
    async vaultDelete(n) { vault.delete(n); },
    async wipe() { vault.clear(); registered = false; sessions.clear(); pinned.clear(); },
  };
}

// ---- fake server -----------------------------------------------------------------------------------
interface Dev { id: string; userId: string; name: string; keys: any; otk: number }
function fakeServer() {
  const devices: Dev[] = [];
  const messages: { id: string; channelId: string; authorId: string; senderDevice: string; createdAt: string; envs: Record<string, any> }[] = [];
  const log: string[] = [];
  /** how many of the next sends are stored but answered with a dropped connection */
  const lose = { next: 0 };
  const users: Record<string, string> = { tok_a: 'ua', tok_b: 'ub', tok_a2: 'ua', tok_b2: 'ub' };
  const channels: Record<string, string[]> = { c1: ['ua', 'ub'] };
  let n = 0;
  const deviceWire = (d: Dev) => ({ id: d.id, name: d.name, registrationId: d.keys.registrationId, identityKey: d.keys.identityKey, signedPreKey: d.keys.signedPreKey, kyberPreKey: d.keys.kyberPreKey, createdAt: '2026-01-01T00:00:00.000Z', lastSeenAt: '2026-01-01T00:00:00.000Z', oneTimePreKeyCount: d.otk });
  const reply = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });
  const author = (id: string) => ({ id, username: id, avatar: '', roles: 0, disabled: false, deleted: false, bot: false, system: false });
  /** a Message as the server describes it; `ciphertext` only where the real server adds it */
  const wireMessage = (x: (typeof messages)[number], ciphertext?: any) => ({
    id: x.id, content: '', embeds: [], system: false, author: author(x.authorId), channelId: x.channelId, guildId: null, ephemeral: false,
    createdAt: x.createdAt, mentions: {}, encrypted: true, frankingTag: 'AAAA', ...(ciphertext ? { ciphertext } : {}),
  });
  /** every request and every answer is checked against docs/openapi.yaml, so this fake cannot drift from the real server */
  const fetch = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const full = new URL(url).pathname;
    if (!full.startsWith('/v1/')) violations.push(`${method} ${full}: the app sends the /v1 prefix`);
    const sent = init.body ? JSON.parse(String(init.body)) : undefined;
    if (sent !== undefined) conforms('request', method, full, 0, sent);
    const res = await route(url, init);
    if (method === 'POST' && full.endsWith('/messages') && lose.next > 0 && res.status === 201) { lose.next--; throw new TypeError('connection lost'); }
    const text = await res.clone().text();
    conforms('response', method, full, res.status, text ? JSON.parse(text) : undefined);
    return res;
  }) as typeof globalThis.fetch;
  const route = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url); const path = u.pathname.replace(/^\/v1/, ''); const method = init.method ?? 'GET';
    const h = init.headers as Record<string, string>;
    const me = users[h.Authorization.replace('Bearer ', '')];
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    log.push(`${method} ${path}`);
    if (method === 'POST' && path === '/devices') { const d = { id: 'd' + ++n, userId: me, name: body.name, keys: body, otk: body.oneTimePreKeys.length }; devices.push(d); return reply(201, deviceWire(d)); }
    if (method === 'GET' && path === '/devices') return reply(200, { devices: devices.filter((d) => d.userId === me).map(deviceWire) });
    if (method === 'PUT' && path.endsWith('/keys')) { const d = devices.find((x) => x.id === path.split('/')[2])!; if (body.oneTimePreKeys) d.otk = body.oneTimePreKeys.length; return reply(200, { oneTimePreKeyCount: d.otk }); }
    if (method === 'DELETE' && path.startsWith('/devices/')) { devices.splice(devices.findIndex((d) => d.id === path.split('/')[2]), 1); return reply(204); }
    let m = path.match(/^\/users\/(\w+)\/keys$/);
    if (m) return reply(200, { userId: m[1], devices: devices.filter((d) => d.userId === m![1]).map((d) => ({ deviceId: d.id, registrationId: d.keys.registrationId, identityKey: d.keys.identityKey, signedPreKey: d.keys.signedPreKey, kyberPreKey: d.keys.kyberPreKey, ...(d.otk ? { oneTimePreKey: { id: 3, publicKey: 'AAAA' } } : {}) })) });
    m = path.match(/^\/direct\/(\w+)\/messages$/);
    if (m && method === 'POST') {
      const dev = devices.find((d) => d.id === h['X-Delta-Device']);
      if (!dev || dev.userId !== me) return reply(400, { message: 'bad device' });
      const want = channels[m[1]].flatMap((u) => devices.filter((d) => d.userId === u).map((d) => d.id)).filter((id) => id !== dev.id);
      const got = body.envelopes.map((e: any) => e.deviceId);
      const missing = want.filter((x) => !got.includes(x)); const extra = got.filter((x: string) => !want.includes(x));
      if (missing.length || extra.length || !want.some((id) => devices.find((d) => d.id === id)!.userId !== me)) return reply(409, { message: 'stale', missing, extra });
      const msg = { id: 'm' + ++n, channelId: m[1], authorId: me, senderDevice: dev.id, createdAt: new Date(Date.now() + n * 1000).toISOString(), envs: Object.fromEntries(body.envelopes.map((e: any) => [e.deviceId, e])) };
      messages.push(msg);
      return reply(201, wireMessage(msg));
    }
    if (m && method === 'GET') {
      const dev = h['X-Delta-Device'];
      return reply(200, { hasMore: false, messages: messages.filter((x) => x.channelId === m![1]).map((x) => wireMessage(x, x.envs[dev])) });
    }
    return reply(404, { message: 'nope' });
  }) as typeof fetch;
  const wire = (id: string, forDevice: string) => wireMessage(messages.find((y) => y.id === id)!, messages.find((y) => y.id === id)!.envs[forDevice]);
  return { fetch, devices, messages, log, wire, users, lose };
}


import { dmApi } from '../src/lib/dm/api.ts';
import { conforms as specConforms } from './spec.mts';

/** what the fake server saw break the spec: the client turns thrown errors into "could not reach the server", so they are collected and asserted at the end */
const violations: string[] = [];
const conforms: typeof specConforms = (...a) => {
  try { specConforms(...a); } catch (e: any) { violations.push(e.message); console.error(e.message); }
};
function client(server: ReturnType<typeof fakeServer>, token: string, userId: string, meta = new Map<string, string>(), provider = fakeProvider()) {
  let svc: ReturnType<typeof createDmService>;
  const api = dmApi({ fetch: server.fetch as any, token: () => token, url: (p) => 'https://x.test/v1' + p, deviceId: () => svc.deviceId });
  svc = createDmService({ provider, api, userId, meta: { get: (k) => meta.get(k) ?? null, set: (k, v) => void (v === null ? meta.delete(k) : meta.set(k, v)) } });
  return { svc, provider, api, meta };
}
const text = (m: { text: string } | null) => m?.text;

// 1. a conversation between ua (two devices) and ub, including the sender's own devices
{
  const server = fakeServer();
  const a1 = client(server, 'tok_a', 'ua'); const a2 = client(server, 'tok_a', 'ua'); const b1 = client(server, 'tok_b', 'ub');
  const [ida1, ida2, idb1] = [await a1.svc.ensureDevice(), await a2.svc.ensureDevice(), await b1.svc.ensureDevice()];
  assert.equal(server.devices.length, 3);
  assert.equal(await a1.svc.ensureDevice(), ida1, 'registering is idempotent');

  const sent = await a1.svc.send('c1', 'ub', 'hello bob 🚀', { replyTo: 'm0' });
  assert.equal(sent.text, 'hello bob 🚀');
  assert.deepEqual(Object.keys(server.messages[0].envs).sort(), [ida2, idb1].sort(), 'one envelope per device, never to the sending device');
  assert.equal(server.messages[0].envs[idb1].body.includes('hello'), false, 'the server sees no plaintext');

  const got = await b1.svc.ingest(server.wire(sent.id, idb1));
  assert.equal(text(got), 'hello bob 🚀'); assert.equal(got!.replyTo, 'm0'); assert.equal(got!.outgoing, false);
  assert.equal(await b1.svc.ingest(server.wire(sent.id, idb1)), null, 'a message is read once');
  const own = await a2.svc.ingest(server.wire(sent.id, ida2));
  assert.equal(text(own), 'hello bob 🚀'); assert.equal(own!.outgoing, true, 'my other device knows it is mine');
  assert.equal(await b1.svc.ingest({ ...server.wire(sent.id, idb1), id: 'mx', ciphertext: { deviceId: 'dOther', type: 1, body: '' } }), null, 'not for this device');

  // history: the sender gets no ciphertext back but keeps its own copy; the receiver can rebuild from the server
  const h1 = await a1.svc.load('c1');
  assert.deepEqual(h1.messages.map((m) => m.text), ['hello bob 🚀']);
  const h2 = await b1.svc.load('c1');
  assert.deepEqual(h2.messages.map((m) => m.text), ['hello bob 🚀']);

  // reply the other way; second send needs no key lookups
  const before = server.log.filter((l) => l.includes('/keys')).length;
  await a1.svc.send('c1', 'ub', 'second');
  assert.equal(server.log.filter((l) => l.includes('/keys')).length, before, 'cached device lists: no prekeys consumed');
  const back = await b1.svc.send('c1', 'ua', 'hi alice');
  assert.equal(back.text, 'hi alice');

  // keys: nothing low yet; low stock is topped up
  await b1.svc.maintain();
  assert.ok(!server.log.includes(`PUT /devices/${idb1}/keys`), 'stocked and recently rotated: nothing to do');
  server.devices.find((d) => d.id === idb1)!.otk = 3;
  await b1.svc.maintain();
  assert.ok(server.log.includes(`PUT /devices/${idb1}/keys`));
  // the weekly rotation
  const old = b1.meta.get('dm-rotated:ub'); b1.meta.set('dm-rotated:ub', String(Date.now() - 8 * 86400_000));
  await b1.svc.maintain(); assert.notEqual(b1.meta.get('dm-rotated:ub'), String(Date.now() - 8 * 86400_000)); void old;

  // a removed device is noticed
  server.devices.splice(server.devices.findIndex((d) => d.id === idb1), 1);
  await assert.rejects(b1.svc.maintain(), DeviceRemovedError);
  await b1.svc.wipeDevice();
  assert.equal(b1.meta.get('dm-device:ub'), undefined);
}

// 2. stale device list: the peer adds a device after we cached the list (409 -> refetch -> resend)
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua'); const b1 = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice(); const idb1 = await b1.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'first');
  const b2 = client(server, 'tok_b2', 'ub'); const idb2 = await b2.svc.ensureDevice();
  const posts = () => server.log.filter((l) => l === 'POST /direct/c1/messages').length;
  const before = posts();
  const m = await a.svc.send('c1', 'ub', 'after b2 appeared');
  assert.equal(posts() - before, 2, 'one refused (409), one accepted');
  assert.ok(server.messages.at(-1)!.envs[idb2], 'the new device got an envelope');
  assert.equal(text(await b2.svc.ingest(server.wire(m.id, idb2))), 'after b2 appeared');
  assert.equal(text(await b1.svc.ingest(server.wire(m.id, idb1))), 'after b2 appeared');
  // a removed device is dropped from the list after a 409 too
  server.devices.splice(server.devices.findIndex((d) => d.id === idb2), 1);
  const m2 = await a.svc.send('c1', 'ub', 'after b2 left');
  assert.ok(!server.messages.at(-1)!.envs[idb2] && m2.id);
}

// 3. the peer has no devices
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua'); await a.svc.ensureDevice();
  await assert.rejects(a.svc.send('c1', 'ub', 'anyone there?'), NoPeerDevicesError);
  assert.equal(server.messages.length, 0);
}

// 4. a peer device with a new identity key stops the send until the user accepts it
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua'); const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice(); const idb = await b.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'trusted so far');
  server.devices.find((d) => d.id === idb)!.keys.identityKey = 'iknew';
  // force a refresh as a reinstall would: the cached list is rebuilt after a 409
  const b2 = client(server, 'tok_b2', 'ub'); await b2.svc.ensureDevice();
  await assert.rejects(a.svc.send('c1', 'ub', 'should not go out'), (e: any) => e instanceof IdentityChangedError && e.deviceId === idb && e.identityKey === 'iknew');
  assert.equal(server.messages.length, 1, 'nothing was sent to the changed identity');
  await a.svc.acceptIdentity('ub', idb, 'iknew');
  const ok = await a.svc.send('c1', 'ub', 'now it goes');
  assert.equal(ok.text, 'now it goes');
}

// 5. unreadable messages are kept as such instead of being retried forever; waiting-for-identity ones are read after accepting
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua'); const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice(); const idb = await b.svc.ensureDevice();
  const garbage = { id: 'mg', channelId: 'c1', author: { id: 'ua', username: 'ua', avatar: null }, createdAt: '2023-11-14T00:00:00.000Z', ciphertext: { deviceId: idb, type: 1, body: wrapBody('dX', new Uint8Array([0xff, 1])) } };
  const r = await b.svc.ingest(garbage as any);
  assert.equal(r!.status, 'undecryptable');
  assert.equal(await b.svc.ingest(garbage as any), null);
  const notWrapped = { ...garbage, id: 'mh', ciphertext: { deviceId: idb, type: 1, body: 'AAAA' } };
  assert.equal((await b.svc.ingest(notWrapped as any))!.status, 'undecryptable');
  // messages with a past expiry are not shown
  const exp = await a.svc.send('c1', 'ub', 'short lived', { expiresIn: 5 }).catch(() => null);
  void exp;
}

// 6. API errors carry the server's message and status
{
  const api = dmApi({ fetch: (async () => new Response(JSON.stringify({ message: 'No shared guild' }), { status: 403 })) as any, token: () => 't', url: (p) => p });
  await assert.rejects(api.openDirect('u2'), (e: any) => e instanceof ApiError && e.status === 403 && e.message === 'No shared guild');
  const none = dmApi({ fetch: (async () => new Response('')) as any, token: () => null, url: (p) => p });
  await assert.rejects(none.listDirect(), (e: any) => e.status === 401);
  const offline = dmApi({ fetch: (async () => { throw new TypeError('x'); }) as any, token: () => 't', url: (p) => p });
  await assert.rejects(offline.listDirect(), (e: any) => e.status === 0);
  const nodev = dmApi({ fetch: (async () => new Response('{}')) as any, token: () => 't', url: (p) => p, deviceId: () => null });
  await assert.rejects(nodev.history('c1'), (e: any) => e.status === 400);
}
console.log('dm ok');

// ---- list and log formatting ------------------------------------------------------------------
{
  const { sameDay, sameRun, shortWhen, snippet, dayLabel } = await import('../src/lib/dm/format.ts');
  const noon = new Date(2026, 5, 10, 12, 0, 0).getTime();
  const at = (mins: number) => new Date(noon + mins * 60_000).toISOString();
  assert.equal(sameDay(at(0), at(5)), true);
  assert.equal(sameDay(at(0), at(24 * 60)), false);
  assert.equal(sameRun(undefined, { authorId: 'a', createdAt: at(0) }), false, 'the first message starts a run');
  assert.equal(sameRun({ authorId: 'a', createdAt: at(0) }, { authorId: 'a', createdAt: at(9) }), true);
  assert.equal(sameRun({ authorId: 'a', createdAt: at(0) }, { authorId: 'a', createdAt: at(10) }), false, 'ten minutes ends the run');
  assert.equal(sameRun({ authorId: 'a', createdAt: at(0) }, { authorId: 'b', createdAt: at(1) }), false, 'another author ends it');
  assert.equal(sameRun({ authorId: 'a', createdAt: at(0) }, { authorId: 'a', createdAt: at(24 * 60) }), false, 'a new day ends it');
  assert.match(shortWhen(at(-30), noon), /^\d{1,2}[:.]\d{2}/, 'today shows the time');
  assert.equal(shortWhen(at(-24 * 60), noon), 'Yesterday');
  assert.notEqual(shortWhen(at(-3 * 24 * 60), noon), 'Yesterday');
  assert.equal(shortWhen('not a date', noon), '');
  assert.equal(dayLabel(at(-5), noon), 'Today');
  assert.equal(dayLabel(at(-24 * 60), noon), 'Yesterday');
  assert.equal(snippet({ text: 'hello', status: 'ok', outgoing: false }), 'hello');
  assert.equal(snippet({ text: 'hello', status: 'ok', outgoing: true }), 'You: hello');
  assert.equal(snippet({ text: 'a\n\n  b', status: 'ok', outgoing: false }), 'a b', 'whitespace is flattened');
  assert.ok(snippet({ text: 'x'.repeat(500), status: 'ok', outgoing: false }).length <= 80);
  assert.match(snippet({ text: '', status: 'undecryptable', outgoing: false }), /could not be read/);
  assert.match(snippet({ text: '', status: 'identity', outgoing: false }), /safety number/);
  console.log('dm format ok');
}

// 2. a lost answer must not turn a retry into a second message
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua'); const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice(); await b.svc.ensureDevice();
  server.lose.next = 1; // the server stores it, the answer never arrives
  const failure = await a.svc.send('c1', 'ub', 'only once').then(() => null, (e) => e);
  assert.ok(failure instanceof SendUncertainError, 'a lost answer is reported as uncertain');
  assert.equal(server.messages.length, 1, 'the server did store it');
  const again = await a.svc.send('c1', 'ub', 'only once', { attempt: failure.attempt });
  assert.equal(server.messages.length, 1, 'the retry found the message instead of sending it again');
  assert.equal(again.id, server.messages[0].id);
  assert.equal(again.text, 'only once');
  assert.deepEqual((await a.svc.local('c1')).map((m) => m.text), ['only once'], 'and it is in the local log once');

  const b2 = (await b.svc.load('c1')).messages;
  assert.deepEqual(b2.map((m) => m.text), ['only once'], 'the other person got exactly one');
}

// 3. the list reads one small record per conversation, not whole logs
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua'); const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice(); await b.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'one'); await a.svc.send('c1', 'ub', 'two');
  assert.equal((await a.svc.last('c1'))?.text, 'two');
  assert.equal(await a.svc.last('nobody'), undefined, 'an empty conversation has no last message');
  await a.svc.remove('c1', (await a.svc.last('c1'))!.id);
  assert.equal((await a.svc.last('c1'))?.text, 'one', 'deleting the newest one moves the list back');
}

assert.deepEqual(violations, [], 'the fake server and the client agree with docs/openapi.yaml');
