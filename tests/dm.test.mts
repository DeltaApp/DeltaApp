// run: npx tsx tests/dm.test.mts
// The DM service against an in-memory server and an in-memory stand-in for the Signal provider.
import assert from 'node:assert/strict';
import { b64dec, b64enc } from '../src/lib/dm/b64.ts';
import {
  BLOCK,
  hmac,
  open,
  pad,
  seal,
  unpad,
  unwrapBody,
  wrapBody,
} from '../src/lib/dm/payload.ts';
import { CryptoError, type CryptoProvider } from '../src/lib/dm/crypto.ts';
import { ApiError } from '../src/lib/dm/errors.ts';
import {
  IdentityChangedError,
  NoPeerDevicesError,
  DeviceRemovedError,
  PeerChangedError,
  SafetyChangedError,
  SendUncertainError,
  createDmService,
  type DmServiceOptions,
  type LocalMessage,
} from '../src/lib/dm/service.ts';
import { safetyNumber } from '../src/lib/dm/safety.ts';

const te = new TextEncoder();

// ---- payload ----------------------------------------------------------------------------------
assert.equal(pad(te.encode('x')).length, BLOCK);
assert.equal(pad(new Uint8Array(BLOCK - 1)).length, BLOCK);
assert.equal(
  pad(new Uint8Array(BLOCK)).length,
  BLOCK * 2,
  'a full block still needs its marker byte',
);
assert.deepEqual(unpad(pad(te.encode('abc'))), te.encode('abc'));
assert.throws(() => unpad(new Uint8Array(8)));
const s1 = await seal({ text: 'héllo 🚀', replyTo: 'm9' });
assert.equal(s1.bytes.length % BLOCK, 0);
assert.deepEqual(
  s1.commitment,
  await hmac(s1.frankingKey, s1.bytes),
  'commitment is the HMAC over the exact padded bytes',
);
assert.deepEqual(open(s1.bytes), {
  text: 'héllo 🚀',
  replyTo: 'm9',
  frankingKey: b64enc(s1.frankingKey),
});
assert.equal(
  'to' in
    open(
      pad(
        te.encode(
          JSON.stringify({ v: 1, text: 'x', to: ['ub'], frankingKey: b64enc(s1.frankingKey) }),
        ),
      ),
    ),
  false,
);
assert.throws(() => open(pad(te.encode('{"v":2}'))));
assert.throws(() => open(pad(te.encode('not json'))));
const wrapped = wrapBody('d123', new Uint8Array([1, 2, 3]));
assert.deepEqual(unwrapBody(wrapped), {
  senderDeviceId: 'd123',
  signalMessage: new Uint8Array([1, 2, 3]),
});
assert.throws(() => unwrapBody(b64enc(new Uint8Array([9, 9, 9]))));

// ---- where there are direct messages -------------------------------------------------------------
{
  const g = globalThis as any;
  // crypto.ts decides once, when a page starts: every call here is a new page
  const available = async (page: string) =>
    (
      (await import(`../src/lib/dm/crypto.ts?${page}`)) as typeof import('../src/lib/dm/crypto.ts')
    ).getProvider().available;
  assert.equal(await available('web'), false);
  g.isTauri = true;
  assert.equal(await available('app'), true);
  g.__DELTA_NO_DMS__ = true;
  assert.equal(await available('app-without-e2ee'), false, 'there is no Signal code in it to call');
  delete g.isTauri;
  delete g.__DELTA_NO_DMS__;
}

// ---- fake provider: same contract as the Rust crate, no real cryptography ------------------------
let seq = 0;
function fakeProvider(): CryptoProvider & { identity: string } {
  const vault = new Map<string, string>(); // one per install, like the real store
  const sessions = new Set<string>();
  const pinned = new Map<string, string>();
  const identity = 'ik' + ++seq;
  let registered = false;
  const key = (u: string, d: string) => `${u}:${d}`;
  /** like the crate: each ciphertext is read once, and only the last one again, for the same message */
  const read = new Set<string>();
  let lastRead = '';
  let nth = 0;
  return {
    available: true,
    identity,
    async open() {
      return registered;
    },
    async register() {
      registered = true;
      return {
        registrationId: 1,
        identityKey: identity,
        signedPreKey: { id: 1, publicKey: 'spk', signature: 'sig' },
        kyberPreKey: { id: 2, publicKey: 'k', signature: 's' },
        oneTimePreKeys: Array.from({ length: 100 }, (_, i) => ({ id: i, publicKey: 'o' })),
      };
    },
    async replenish(n) {
      return { oneTimePreKeys: Array.from({ length: n }, (_, i) => ({ id: i, publicKey: 'o' })) };
    },
    async rotateSigned() {
      return {
        signedPreKey: { id: 9, publicKey: 'n', signature: 's' },
        kyberPreKey: { id: 10, publicKey: 'k2', signature: 's' },
      };
    },
    async hasSession(u, d) {
      return sessions.has(key(u, d));
    },
    async processBundle(u, d, b) {
      const old = pinned.get(key(u, d));
      if (old && old !== b.identityKey)
        throw new CryptoError('identity_changed', 'changed', b.identityKey);
      pinned.set(key(u, d), b.identityKey);
      sessions.add(key(u, d));
    },
    async encrypt(u, d, plain) {
      if (!sessions.has(key(u, d))) throw new CryptoError('no_session', 'none');
      // a number in front, because two ciphertexts of one text are never the same
      return {
        type: 1,
        body: b64enc(
          new Uint8Array([
            0xee,
            identity.charCodeAt(2),
            identity.charCodeAt(3) || 0,
            nth >> 8,
            nth++ & 255,
            ...plain,
          ]),
        ),
      };
    },
    async decrypt(u, d, type, body, message) {
      if (body[0] === 0xff) throw new CryptoError('invalid_message', 'bad');
      const sealed = `${key(u, d)} ${type} ${b64enc(body)}`;
      if (`${sealed} ${message}` !== lastRead) {
        if (read.has(sealed)) throw new CryptoError('duplicate', 'read before');
        read.add(sealed);
        lastRead = `${sealed} ${message}`;
      }
      sessions.add(key(u, d));
      return body[0] === 0xee ? body.slice(5) : body;
    },
    async identityOf(u, d) {
      return pinned.get(key(u, d)) ?? null;
    },
    async ownIdentity() {
      return identity;
    },
    async trustIdentity(u, d, k) {
      pinned.set(key(u, d), k);
      sessions.delete(key(u, d));
    },
    async forgetDevice(u, d) {
      sessions.delete(key(u, d));
      if (lastRead.startsWith(`${key(u, d)} `)) lastRead = '';
    },
    async forgetRead(messages) {
      if (messages.some((m) => m === lastRead.split(' ')[3])) lastRead = '';
    },
    async vaultGet(n) {
      return vault.get(n) ?? null;
    },
    async vaultPut(n, v) {
      vault.set(n, v);
    },
    async vaultDelete(n) {
      vault.delete(n);
    },
    async wipe() {
      vault.clear();
      registered = false;
      sessions.clear();
      pinned.clear();
      read.clear();
      lastRead = '';
    },
  };
}

// ---- fake server -----------------------------------------------------------------------------------
interface Dev {
  id: string;
  userId: string;
  name: string;
  keys: any;
  otk: number;
}
interface Msg {
  id: string;
  channelId: string;
  authorId: string;
  commitment: string;
  senderDevice: string;
  createdAt: string;
  expiresAt?: string;
  envs: Record<string, any>;
}
function fakeServer() {
  const devices: Dev[] = [];
  const messages: Msg[] = [];
  /** what was deleted, the last one first; without a list it is a server that doesn't say */
  const removed: { list?: Msg[] } = { list: [] };
  const log: string[] = [];
  const reports: any[] = [];
  /** how many of the next sends are stored but answered with a dropped connection */
  const lose = {
    next: 0,
    before: 0,
    history: 0,
    keys: 0,
    keysAfter: 0,
    list: 0,
    remove: 0,
    clash: 0,
    id: '',
  };
  // before: dropped on the way there; history, keys, list: lookups, key uploads and conversation lists answered with 429; keysAfter: key uploads
  // that are stored but not answered; id: what the next message is called
  const users: Record<string, string> = {
    tok_a: 'ua',
    tok_b: 'ub',
    tok_a2: 'ua',
    tok_b2: 'ub',
    tok_c: 'uc',
    tok_d: 'ud',
  };
  const channels: Record<string, string[]> = { c1: ['ua', 'ub'], c2: ['ua', 'uc'] };
  let n = 0;
  const deviceWire = (d: Dev) => ({
    id: d.id,
    name: d.name,
    registrationId: d.keys.registrationId,
    identityKey: d.keys.identityKey,
    signedPreKey: d.keys.signedPreKey,
    kyberPreKey: d.keys.kyberPreKey,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: '2026-01-01T00:00:00.000Z',
    oneTimePreKeyCount: d.otk,
  });
  const reply = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status });
  const author = (id: string) => ({
    id,
    username: id,
    avatar: '',
    roles: 0,
    disabled: false,
    deleted: false,
    bot: false,
    system: false,
  });
  /** a Message as the server describes it; `ciphertext` only where the real server adds it */
  const wireMessage = (x: (typeof messages)[number], ciphertext?: any) => ({
    id: x.id,
    content: '',
    embeds: [],
    system: false,
    author: author(x.authorId),
    channelId: x.channelId,
    guildId: null,
    ephemeral: false,
    createdAt: x.createdAt,
    mentions: {},
    encrypted: true,
    commitment: x.commitment,
    frankingTag: 'AAAA',
    ...(x.expiresAt ? { expiresAt: x.expiresAt } : {}),
    ...(ciphertext ? { ciphertext } : {}),
  });
  /** every request and every answer is checked against docs/openapi.yaml, so this fake cannot drift from the real server */
  const fetch = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const full = new URL(url).pathname;
    if (!full.startsWith('/v1/'))
      violations.push(`${method} ${full}: the app sends the /v1 prefix`);
    const sent = init.body ? JSON.parse(String(init.body)) : undefined;
    if (sent !== undefined) conforms('request', method, full, 0, sent);
    if (method === 'POST' && full.endsWith('/messages') && lose.before > 0) {
      lose.before--;
      throw new TypeError('connection lost');
    }
    if (method === 'GET' && full.endsWith('/messages') && lose.history > 0) {
      lose.history--;
      return reply(429, { message: 'Too Many Requests' });
    }
    if (method === 'PUT' && full.endsWith('/keys') && lose.keys > 0) {
      lose.keys--;
      return reply(429, { message: 'Too Many Requests' });
    }
    if (method === 'GET' && full.endsWith('/direct') && lose.list > 0) {
      lose.list--;
      return reply(429, { message: 'Too Many Requests' });
    }
    if (method === 'POST' && full.endsWith('/messages') && lose.clash > 0) {
      lose.clash--;
      return reply(409, {
        code: 'conflict',
        message: 'One of your devices has the same id as one of theirs.',
      });
    }
    if (method === 'DELETE' && lose.remove > 0) {
      lose.remove--;
      throw new TypeError('connection lost');
    }
    const res = await route(url, init);
    if (method === 'PUT' && full.endsWith('/keys') && lose.keysAfter > 0) {
      lose.keysAfter--;
      throw new TypeError('connection lost');
    }
    if (method === 'POST' && full.endsWith('/messages') && lose.next > 0 && res.status === 201) {
      lose.next--;
      throw new TypeError('connection lost');
    }
    const text = await res.clone().text();
    conforms('response', method, full, res.status, text ? JSON.parse(text) : undefined);
    return res;
  }) as typeof globalThis.fetch;
  const route = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/v1/, '');
    const method = init.method ?? 'GET';
    const h = init.headers as Record<string, string>;
    const me = users[h.Authorization.replace('Bearer ', '')];
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    log.push(`${method} ${path}`);
    if (method === 'POST' && path === '/devices') {
      const d = {
        id: 'd' + ++n,
        userId: me,
        name: body.name,
        keys: body,
        otk: body.oneTimePreKeys.length,
      };
      devices.push(d);
      return reply(201, deviceWire(d));
    }
    if (method === 'GET' && path === '/devices')
      return reply(200, { devices: devices.filter((d) => d.userId === me).map(deviceWire) });
    if (method === 'PUT' && path.endsWith('/keys')) {
      const d = devices.find((x) => x.id === path.split('/')[2]);
      if (!d) return reply(404, { message: 'Not Found' });
      if (body.oneTimePreKeys) d.otk = body.oneTimePreKeys.length;
      Object.assign(d.keys, body);
      return reply(200, { oneTimePreKeyCount: d.otk });
    }
    if (method === 'DELETE' && path.startsWith('/devices/')) {
      const i = devices.findIndex((d) => d.id === path.split('/')[2] && d.userId === me);
      if (i < 0) return reply(404, { message: 'Not Found' });
      devices.splice(i, 1);
      return reply(204);
    }
    if (method === 'POST' && path === '/reports') {
      reports.push(body);
      return reply(201, { id: 'r' + ++n });
    }
    let m = path.match(/^\/users\/(\w+)\/keys$/);
    if (m)
      return reply(200, {
        userId: m[1],
        address: `${m[1]}@a.example`,
        devices: devices
          .filter((d) => d.userId === m![1])
          .map((d) => ({
            deviceId: d.id,
            registrationId: d.keys.registrationId,
            identityKey: d.keys.identityKey,
            signedPreKey: d.keys.signedPreKey,
            kyberPreKey: d.keys.kyberPreKey,
            ...(d.otk ? { oneTimePreKey: { id: 3, publicKey: 'AAAA' } } : {}),
          })),
      });
    if (method === 'GET' && path === '/direct')
      return reply(200, {
        channels: Object.entries(channels)
          .filter(([, l]) => l.includes(me))
          .map(([id, members]) => ({
            id,
            name: '',
            guildId: null,
            type: 0,
            members,
            permissions: 0,
            messages: 0,
          })),
      });
    m = path.match(/^\/direct\/(\w+)\/messages$/);
    if (m && method === 'POST') {
      const dev = devices.find((d) => d.id === h['X-Delta-Device']);
      if (!dev || dev.userId !== me) return reply(400, { message: 'bad device' });
      const want = channels[m[1]]
        .flatMap((u) => devices.filter((d) => d.userId === u).map((d) => d.id))
        .filter((id) => id !== dev.id);
      const got = body.envelopes.map((e: any) => e.deviceId);
      const missing = want.filter((x) => !got.includes(x));
      const extra = got.filter((x: string) => !want.includes(x));
      if (
        missing.length ||
        extra.length ||
        !want.some((id) => devices.find((d) => d.id === id)!.userId !== me)
      )
        return reply(409, { message: 'stale', missing, extra });
      const msg = {
        id: lose.id || 'm' + ++n,
        channelId: m[1],
        authorId: me,
        commitment: body.commitment,
        senderDevice: dev.id,
        createdAt: new Date(Date.now() + n * 1000).toISOString(),
        ...(body.expiresIn
          ? { expiresAt: new Date(Date.now() + body.expiresIn * 1000).toISOString() }
          : {}),
        envs: Object.fromEntries(body.envelopes.map((e: any) => [e.deviceId, e])),
      };
      messages.push(msg);
      return reply(201, wireMessage(msg));
    }
    if (m && method === 'GET') {
      // like routes/api/dm.go: the newest page or the one before a message, oldest first; a full page may not be the last
      const dev = h['X-Delta-Device'];
      const limit = Number(u.searchParams.get('limit') ?? 50);
      const before = u.searchParams.get('before');
      const all = messages
        .filter((x) => x.channelId === m![1])
        .sort((x, y) => x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id));
      const page = all
        .slice(0, before ? all.findIndex((x) => x.id === before) : undefined)
        .slice(-limit);
      const names =
        before || !removed.list
          ? {}
          : { deleted: removed.list.filter((x) => x.channelId === m![1]).map((x) => x.id) };
      return reply(200, {
        hasMore: page.length === limit,
        messages: page.map((x) => wireMessage(x, x.envs[dev])),
        ...names,
      });
    }
    return reply(404, { message: 'nope' });
  }) as typeof fetch;
  /** the author deletes a message, and this device hears nothing of it */
  const remove = (id: string) =>
    removed.list!.unshift(
      ...messages.splice(
        messages.findIndex((x) => x.id === id),
        1,
      ),
    );
  const wire = (id: string, forDevice: string) =>
    wireMessage(
      messages.find((y) => y.id === id)!,
      messages.find((y) => y.id === id)!.envs[forDevice],
    );
  return { fetch, devices, messages, removed, remove, log, reports, wire, users, lose, channels };
}

import { dmApi } from '../src/lib/dm/api.ts';
import { conforms as specConforms } from './spec.mts';

/** what the fake server saw break the spec: the client turns thrown errors into "could not reach the server", so they are collected and asserted at the end */
const violations: string[] = [];
const conforms: typeof specConforms = (...a) => {
  try {
    specConforms(...a);
  } catch (e: any) {
    violations.push(e.message);
    console.error(e.message);
  }
};
function client(
  server: ReturnType<typeof fakeServer>,
  token: string,
  userId: string,
  meta = new Map<string, string>(),
  provider = fakeProvider(),
  more: Partial<DmServiceOptions> = {},
) {
  let svc: ReturnType<typeof createDmService>;
  const api = dmApi({
    fetch: server.fetch as any,
    token: () => token,
    url: (p) => 'https://x.test/v1' + p,
    deviceId: () => svc.deviceId,
  });
  svc = createDmService({
    provider,
    api,
    userId,
    meta: {
      get: (k) => meta.get(k) ?? null,
      set: (k, v) => void (v === null ? meta.delete(k) : meta.set(k, v)),
    },
    ...more,
  });
  return { svc, provider, api, meta };
}
const text = (m: { text: string } | null) => m?.text;
/** waits for something that nobody can be asked about, at most five seconds */
const until = async (done: () => unknown) => {
  for (let i = 0; i < 1000 && !(await done()); i++) await new Promise((r) => setTimeout(r, 5));
};

// 1. a conversation between ua (two devices) and ub, including the sender's own devices
{
  const server = fakeServer();
  const a1 = client(server, 'tok_a', 'ua');
  const a2 = client(server, 'tok_a', 'ua');
  const b1 = client(server, 'tok_b', 'ub');
  const [ida1, ida2, idb1] = [
    await a1.svc.ensureDevice(),
    await a2.svc.ensureDevice(),
    await b1.svc.ensureDevice(),
  ];
  assert.equal(server.devices.length, 3);
  assert.equal(await a1.svc.ensureDevice(), ida1, 'registering is idempotent');

  const sent = await a1.svc.send('c1', 'ub', 'hello bob 🚀', { replyTo: 'm0' });
  assert.equal(sent.text, 'hello bob 🚀');
  assert.deepEqual(
    Object.keys(server.messages[0].envs).sort(),
    [ida2, idb1].sort(),
    'one envelope per device, never to the sending device',
  );
  assert.equal(
    server.messages[0].envs[idb1].body.includes('hello'),
    false,
    'the server sees no plaintext',
  );

  const got = await b1.svc.ingest(server.wire(sent.id, idb1));
  assert.equal(text(got), 'hello bob 🚀');
  assert.equal(got!.replyTo, 'm0');
  assert.equal(got!.outgoing, false);
  assert.equal(await b1.svc.ingest(server.wire(sent.id, idb1)), null, 'a message is read once');
  const own = await a2.svc.ingest(server.wire(sent.id, ida2));
  assert.equal(text(own), 'hello bob 🚀');
  assert.equal(own!.outgoing, true, 'my other device knows it is mine');
  assert.equal(
    await b1.svc.ingest({
      ...server.wire(sent.id, idb1),
      id: 'mx',
      ciphertext: { deviceId: 'dOther', type: 1, body: '' },
    }),
    null,
    'not for this device',
  );

  // history: the sender gets no ciphertext back but keeps its own copy; the receiver can rebuild from the server
  const h1 = await a1.svc.load('c1');
  assert.deepEqual(
    h1.messages.map((m) => m.text),
    ['hello bob 🚀'],
  );
  const h2 = await b1.svc.load('c1');
  assert.deepEqual(
    h2.messages.map((m) => m.text),
    ['hello bob 🚀'],
  );

  // reply the other way; second send needs no key lookups
  const before = server.log.filter((l) => l.includes('/keys')).length;
  await a1.svc.send('c1', 'ub', 'second');
  assert.equal(
    server.log.filter((l) => l.includes('/keys')).length,
    before,
    'cached device lists: no prekeys consumed',
  );
  const back = await b1.svc.send('c1', 'ua', 'hi alice');
  assert.equal(back.text, 'hi alice');

  // keys: nothing low yet; low stock is topped up
  await b1.svc.maintain();
  assert.ok(
    !server.log.includes(`PUT /devices/${idb1}/keys`),
    'stocked and recently rotated: nothing to do',
  );
  server.devices.find((d) => d.id === idb1)!.otk = 3;
  await b1.svc.maintain();
  assert.ok(server.log.includes(`PUT /devices/${idb1}/keys`));
  // the weekly rotation
  const old = String(Date.now() - 8 * 86400_000);
  b1.meta.set('dm-rotated:ub', old);
  await b1.svc.maintain();
  assert.notEqual(b1.meta.get('dm-rotated:ub'), old);
  assert.equal(server.devices.find((d) => d.id === idb1)!.keys.signedPreKey.id, 9);

  // a removed device is noticed
  server.devices.splice(
    server.devices.findIndex((d) => d.id === idb1),
    1,
  );
  await assert.rejects(b1.svc.maintain(), DeviceRemovedError);
  await b1.svc.wipeDevice();
  assert.equal(b1.meta.get('dm-device:ub'), undefined);
}

// 2. stale device list: the peer adds a device after we cached the list (409 -> refetch -> resend)
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b1 = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice();
  const idb1 = await b1.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'first');
  const b2 = client(server, 'tok_b2', 'ub');
  const idb2 = await b2.svc.ensureDevice();
  const posts = () => server.log.filter((l) => l === 'POST /direct/c1/messages').length;
  const before = posts();
  const m = await a.svc.send('c1', 'ub', 'after b2 appeared');
  assert.equal(posts() - before, 2, 'one refused (409), one accepted');
  assert.ok(server.messages.at(-1)!.envs[idb2], 'the new device got an envelope');
  assert.equal(text(await b2.svc.ingest(server.wire(m.id, idb2))), 'after b2 appeared');
  assert.equal(text(await b1.svc.ingest(server.wire(m.id, idb1))), 'after b2 appeared');
  // a removed device is dropped from the list after a 409 too
  server.devices.splice(
    server.devices.findIndex((d) => d.id === idb2),
    1,
  );
  const m2 = await a.svc.send('c1', 'ub', 'after b2 left');
  assert.ok(!server.messages.at(-1)!.envs[idb2] && m2.id);
  // a 409 of another server that is not about the list: asking for keys again would only use up theirs
  server.lose.clash = 1;
  const [keys, tried] = [
    server.log.filter((l) => l.endsWith('/keys')).length,
    server.messages.length,
  ];
  await assert.rejects(a.svc.send('c1', 'ub', 'same id'), /same id as one of theirs/);
  assert.deepEqual(
    [server.log.filter((l) => l.endsWith('/keys')).length, server.messages.length],
    [keys, tried],
  );
}

// 3. the peer has no devices
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await a.svc.ensureDevice();
  await assert.rejects(a.svc.send('c1', 'ub', 'anyone there?'), NoPeerDevicesError);
  assert.equal(server.messages.length, 0);
}

// 4. a peer device with a new identity key stops the send until the user accepts it
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice();
  const idb = await b.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'trusted so far');
  server.devices.find((d) => d.id === idb)!.keys.identityKey = 'iknew';
  // force a refresh as a reinstall would: the cached list is rebuilt after a 409
  const b2 = client(server, 'tok_b2', 'ub');
  await b2.svc.ensureDevice();
  await assert.rejects(
    a.svc.send('c1', 'ub', 'should not go out'),
    (e: any) =>
      e instanceof IdentityChangedError && e.deviceId === idb && e.identityKey === 'iknew',
  );
  assert.equal(server.messages.length, 1, 'nothing was sent to the changed identity');
  await a.svc.acceptIdentity('ub', idb, 'iknew');
  const ok = await a.svc.send('c1', 'ub', 'now it goes');
  assert.equal(ok.text, 'now it goes');
}

// 5. unreadable messages are kept as such instead of being retried forever; waiting-for-identity ones are read after accepting
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice();
  const idb = await b.svc.ensureDevice();
  const garbage = {
    id: 'mg',
    channelId: 'c1',
    author: { id: 'ua', username: 'ua', avatar: null },
    createdAt: '2023-11-14T00:00:00.000Z',
    ciphertext: { deviceId: idb, type: 1, body: wrapBody('dX', new Uint8Array([0xff, 1])) },
  };
  const r = await b.svc.ingest(garbage as any);
  assert.equal(r!.status, 'undecryptable');
  assert.equal(await b.svc.ingest(garbage as any), null);
  const notWrapped = { ...garbage, id: 'mh', ciphertext: { deviceId: idb, type: 1, body: 'AAAA' } };
  assert.equal((await b.svc.ingest(notWrapped as any))!.status, 'undecryptable');
  // one that disappears: the server hears after how long, and both sides hear when
  const brief = await a.svc.send('c1', 'ub', 'short lived', { expiresIn: 3600 });
  const { expiresAt } = server.messages[0];
  assert.ok(expiresAt);
  assert.deepEqual(
    [brief.expiresAt, (await b.svc.ingest(server.wire(brief.id, idb)))!.expiresAt],
    [expiresAt, expiresAt],
  );
  a.svc.stop();
  b.svc.stop();
}

// 6. API errors carry the server's message and status
{
  const api = dmApi({
    fetch: (async () =>
      new Response(JSON.stringify({ message: 'No shared guild' }), { status: 403 })) as any,
    token: () => 't',
    url: (p) => p,
  });
  await assert.rejects(
    api.openDirect('u2'),
    (e: any) => e instanceof ApiError && e.status === 403 && e.message === 'No shared guild',
  );
  const none = dmApi({
    fetch: (async () => new Response('')) as any,
    token: () => null,
    url: (p) => p,
  });
  await assert.rejects(none.listDirect(), (e: any) => e.status === 401);
  const offline = dmApi({
    fetch: (async () => {
      throw new TypeError('x');
    }) as any,
    token: () => 't',
    url: (p) => p,
  });
  await assert.rejects(offline.listDirect(), (e: any) => e.status === 0);
  const nodev = dmApi({
    fetch: (async () => new Response('{}')) as any,
    token: () => 't',
    url: (p) => p,
    deviceId: () => null,
  });
  await assert.rejects(nodev.history('c1'), (e: any) => e.status === 400);
}
console.log('dm ok');

// ---- list and log formatting ------------------------------------------------------------------
{
  const { sameDay, sameRun, shortWhen, snippet, dayLabel } =
    await import('../src/lib/dm/format.ts');
  const noon = new Date(2026, 5, 10, 12, 0, 0).getTime();
  const at = (mins: number) => new Date(noon + mins * 60_000).toISOString();
  assert.equal(sameDay(at(0), at(5)), true);
  assert.equal(sameDay(at(0), at(24 * 60)), false);
  assert.equal(
    sameRun(undefined, { authorId: 'a', createdAt: at(0) }),
    false,
    'the first message starts a run',
  );
  assert.equal(
    sameRun({ authorId: 'a', createdAt: at(0) }, { authorId: 'a', createdAt: at(9) }),
    true,
  );
  assert.equal(
    sameRun({ authorId: 'a', createdAt: at(0) }, { authorId: 'a', createdAt: at(10) }),
    false,
    'ten minutes ends the run',
  );
  assert.equal(
    sameRun({ authorId: 'a', createdAt: at(0) }, { authorId: 'b', createdAt: at(1) }),
    false,
    'another author ends it',
  );
  assert.equal(
    sameRun({ authorId: 'a', createdAt: at(0) }, { authorId: 'a', createdAt: at(24 * 60) }),
    false,
    'a new day ends it',
  );
  assert.match(shortWhen(at(-30), noon), /^\d{1,2}[:.]\d{2}/, 'today shows the time');
  assert.equal(shortWhen(at(-24 * 60), noon), 'Yesterday');
  assert.notEqual(shortWhen(at(-3 * 24 * 60), noon), 'Yesterday');
  assert.equal(shortWhen('not a date', noon), '');
  assert.equal(dayLabel(at(-5), noon), 'Today');
  assert.equal(dayLabel(at(-24 * 60), noon), 'Yesterday');
  assert.equal(snippet({ text: 'hello', status: 'ok', outgoing: false }), 'hello');
  assert.equal(snippet({ text: 'hello', status: 'ok', outgoing: true }), 'You: hello');
  assert.equal(
    snippet({ text: 'a\n\n  b', status: 'ok', outgoing: false }),
    'a b',
    'whitespace is flattened',
  );
  assert.equal(
    snippet({ text: 'it was ||the\nbutler||', status: 'ok', outgoing: false }),
    'it was spoiler',
  );
  assert.ok(snippet({ text: 'x'.repeat(500), status: 'ok', outgoing: false }).length <= 80);
  assert.match(
    snippet({ text: '', status: 'undecryptable', outgoing: false }),
    /could not be read/,
  );
  assert.match(snippet({ text: '', status: 'identity', outgoing: false }), /safety number/);
  console.log('dm format ok');
}

// 2. a lost answer must not turn a retry into a second message
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  server.lose.next = 1; // the server stores it, the answer never arrives
  const failure = await a.svc.send('c1', 'ub', 'only once').then(
    () => null,
    (e) => e,
  );
  assert.ok(failure instanceof SendUncertainError, 'a lost answer is reported as uncertain');
  assert.equal(server.messages.length, 1, 'the server did store it');
  const again = await a.svc.send('c1', 'ub', 'only once', { attempt: failure.attempt });
  assert.equal(
    server.messages.length,
    1,
    'the retry found the message instead of sending it again',
  );
  assert.equal(again.id, server.messages[0].id);
  assert.equal(again.text, 'only once');
  assert.deepEqual(
    (await a.svc.local('c1')).map((m) => m.text),
    ['only once'],
    'and it is in the local log once',
  );
  assert.deepEqual(
    await client(server, 'tok_a', 'ua', a.meta, a.provider).svc.unsent(),
    [],
    'nor is it kept as one that was not sent',
  );

  const b2 = (await b.svc.load('c1')).messages;
  assert.deepEqual(
    b2.map((m) => m.text),
    ['only once'],
    'the other person got exactly one',
  );
}

// the lookup of a lost message fails too: not knowing is no reason to send it again
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  server.lose.next = 1;
  const first = await a.svc.send('c1', 'ub', 'only once').then(
    () => null,
    (e) => e,
  );
  server.lose.history = 1;
  const second = await a.svc.send('c1', 'ub', 'only once', { attempt: first.attempt }).then(
    () => null,
    (e) => e,
  );
  assert.ok(second instanceof SendUncertainError, 'still uncertain, so the next retry looks again');
  await a.svc.send('c1', 'ub', 'only once', { attempt: second.attempt });
  assert.deepEqual(
    (await b.svc.load('c1')).messages.map((m) => m.text),
    ['only once'],
  );
}

// a clock an hour ahead of the server's: what it calls long before the message was written is after it
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua', undefined, undefined, {
    now: () => Date.now() + 3600_000,
  });
  const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await b.svc.send('c1', 'ua', 'hi');
  await a.svc.load('c1');
  server.lose.next = 1;
  const lost = await a.svc.send('c1', 'ub', 'only once').then(
    () => null,
    (e) => e,
  );
  for (let i = 0; i < 25; i++) await b.svc.send('c1', 'ua', `newer ${i}`);
  await a.svc.send('c1', 'ub', 'only once', { attempt: lost.attempt });
  assert.equal(server.messages.length, 27, 'found behind the newer ones, not sent again');
}

// FIRST was stored but its answer lost, SECOND never arrived, and SECOND is retried first: neither may stand in for the other
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'hi');
  server.lose.next = 1;
  const first = await a.svc.send('c1', 'ub', 'FIRST').then(
    () => null,
    (e) => e,
  );
  server.lose.before = 1;
  const second = await a.svc.send('c1', 'ub', 'SECOND').then(
    () => null,
    (e) => e,
  );
  await a.svc.send('c1', 'ub', 'SECOND', { attempt: second.attempt });
  await a.svc.send('c1', 'ub', 'FIRST', { attempt: first.attempt });
  assert.deepEqual(
    (await b.svc.load('c1')).messages.map((m) => m.text),
    ['hi', 'FIRST', 'SECOND'],
  );
}

// only the server's own list may say that this device is gone, because its keys are wiped then
{
  const answer = (body: any) =>
    dmApi({ fetch: (async () => new Response(body)) as any, token: () => 't', url: (p) => p });
  const cut = () => new ReadableStream({ start: (c) => c.error(new Error('cut off')) });
  for (const [what, body] of [
    ['cut off', cut()],
    ['a login page', '<html>Sign in to the Wi-Fi</html>'],
    ['empty', ''],
    ['another shape', '{}'],
  ] as const)
    await assert.rejects(
      answer(body).listDevices(),
      (e: any) => e instanceof ApiError && e.status === 0,
      what,
    );
  assert.deepEqual(await answer('{"devices":[]}').listDevices(), []);
}

// 3. the list reads one small record per conversation, not whole logs
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'one');
  await a.svc.send('c1', 'ub', 'two');
  assert.equal((await a.svc.last('c1'))?.text, 'two');
  assert.equal(await a.svc.last('nobody'), undefined, 'an empty conversation has no last message');
  await a.svc.deleted('c1', (await a.svc.last('c1'))!.id);
  assert.equal(
    (await a.svc.last('c1'))?.text,
    'one',
    'deleting the newest one moves the list back',
  );
}

// ---- a new device on an account is shown in the conversation --------------------------------------------
/** the log as text, with a line about a new device as `+<device>@<account>` */
const story = async (c: { svc: ReturnType<typeof createDmService> }, channelId = 'c1') =>
  (await c.svc.local(channelId)).map((m) =>
    m.status === 'device' ? `+${m.id.replace('device-', '')}@${m.authorId}` : m.text,
  );

// sending: the 409 path. The line is stored, handed to the screen, shown once, and never taken for a message
{
  const server = fakeServer();
  const shown: LocalMessage[] = [];
  const a = client(server, 'tok_a', 'ua', undefined, undefined, { onDevice: (m) => shown.push(m) });
  const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'first');
  assert.deepEqual(await story(a), ['first'], 'the first contact is not news');
  const b2 = client(server, 'tok_b2', 'ub');
  const idb2 = await b2.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'second');
  await a.svc.send('c1', 'ub', 'third');
  assert.deepEqual(
    await story(a),
    ['first', `+${idb2}@ub`, 'second', 'third'],
    'one line, before the first message the new device got',
  );
  const line = (await a.svc.local('c1'))[1];
  assert.deepEqual(line, {
    id: `device-${idb2}`,
    channelId: 'c1',
    authorId: 'ub',
    createdAt: line.createdAt,
    text: '',
    outgoing: false,
    status: 'device',
  });
  assert.deepEqual(shown.at(-1), line);
  assert.ok(!Number.isNaN(Date.parse(line.createdAt)));
  assert.deepEqual(
    (await a.svc.load('c1')).messages.map((m) => m.status),
    ['ok', 'device', 'ok', 'ok'],
  );
  // after a restart it is still there, and still one
  const again = client(server, 'tok_a', 'ua', a.meta, a.provider);
  await again.svc.send('c1', 'ub', 'fourth');
  assert.deepEqual(await story(again), ['first', `+${idb2}@ub`, 'second', 'third', 'fourth']);
  // with nothing after it, the list still shows the last real message
  for (const m of await a.svc.local('c1')) if (m.text !== 'first') await a.svc.deleted('c1', m.id);
  assert.deepEqual((await story(a)).filter(Boolean), ['first', `+${idb2}@ub`]);
  assert.equal((await a.svc.last('c1'))?.text, 'first');
  await a.provider.vaultDelete('dm-c1-last');
  assert.equal((await a.svc.last('c1'))?.text, 'first', 'nor when the small record is rebuilt');
  assert.equal((await a.svc.last('c1'))?.text, 'first');
}

// receiving: the first contact is quiet even if it has several devices, a device never seen later is not
{
  const server = fakeServer();
  const a1 = client(server, 'tok_a', 'ua');
  const a2 = client(server, 'tok_a2', 'ua');
  const b = client(server, 'tok_b', 'ub');
  await a1.svc.ensureDevice();
  await a2.svc.ensureDevice();
  const idb = await b.svc.ensureDevice();
  await b.svc.ingest(server.wire((await a1.svc.send('c1', 'ub', 'hi')).id, idb));
  await b.svc.send('c1', 'ua', 'hello you');
  await b.svc.ingest(server.wire((await a2.svc.send('c1', 'ub', 'from my phone')).id, idb));
  assert.deepEqual(await story(b), ['hi', 'hello you', 'from my phone']);
  const a3 = client(server, 'tok_a2', 'ua');
  const ida3 = await a3.svc.ensureDevice();
  const m1 = await a3.svc.send('c1', 'ub', 'new phone 1');
  const m2 = await a3.svc.send('c1', 'ub', 'new phone 2');
  // the server's page may come newest first, and older pages later
  await b.svc.ingest(server.wire(m2.id, idb));
  assert.deepEqual(await story(b), [
    'hi',
    'hello you',
    'from my phone',
    `+${ida3}@ua`,
    'new phone 2',
  ]);
  await b.svc.ingest(server.wire(m1.id, idb));
  assert.deepEqual(
    await story(b),
    ['hi', 'hello you', 'from my phone', `+${ida3}@ua`, 'new phone 1', 'new phone 2'],
    'the line moves above an older message',
  );
  await b.svc.send('c1', 'ua', 'ok');
  assert.equal((await story(b)).filter((x) => x.startsWith('+')).length, 1);
}

// only ever received from them, so there is no device list to compare with: a second device is still a new one
{
  const server = fakeServer();
  const b = client(server, 'tok_b', 'ub');
  const idb = await b.svc.ensureDevice();
  const from = (id: string, device: string, at: string, body = [0xff]) => ({
    id,
    channelId: 'c1',
    author: { id: 'ua', username: 'ua', avatar: null },
    createdAt: at,
    ciphertext: { deviceId: idb, type: 1, body: wrapBody(device, new Uint8Array(body)) },
  });
  await b.svc.ingest(from('m1', 'dA', '2026-01-01T00:00:01.000Z'));
  await b.svc.ingest(from('m2', 'dEvil', '2026-01-01T00:00:02.000Z'));
  await b.svc.ingest(from('m3', 'dEvil', '2026-01-01T00:00:03.000Z'));
  assert.deepEqual(
    await story(b),
    ['', '+dEvil@ua', '', ''],
    'also when the message could not be read',
  );
  // names every object has are ids like any other
  await b.svc.ingest(from('m4', 'constructor', '2026-01-01T00:00:04.000Z'));
  await b.svc.ingest(from('m5', '__proto__', '2026-01-01T00:00:05.000Z'));
  assert.deepEqual((await story(b)).filter(Boolean), [
    '+dEvil@ua',
    '+constructor@ua',
    '+__proto__@ua',
  ]);
  // a message can't take the id of a line, not even the one of its own device
  assert.equal(await b.svc.ingest(from('device-dNext', 'dNext', '2026-01-01T00:00:06.000Z')), null);
  await b.svc.ingest(from('m6', 'dNext', '2026-01-01T00:00:07.000Z'));
  assert.deepEqual((await story(b)).filter(Boolean).slice(-1), ['+dNext@ua']);
}
// nor does a new device of mine that the server gave the same id, nor a channel named like the record of known devices
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const ida = await a.svc.ensureDevice();
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'first');
  server.channels.seen = ['ua', 'ub'];
  await a.svc.ingest({
    id: 'm0',
    channelId: 'seen',
    author: { id: 'ub', username: 'ub', avatar: null },
    createdAt: '2026-01-01T00:00:00.000Z',
    ciphertext: { deviceId: ida, type: 1, body: 'AAAA' },
  });
  const mine = await client(server, 'tok_a2', 'ua').svc.ensureDevice();
  await client(server, 'tok_b2', 'ub').svc.ensureDevice();
  server.devices.at(-1)!.id = mine;
  await a.svc.send('c1', 'ub', 'second');
  await a.svc.send('c1', 'ub', 'third');
  assert.deepEqual(await story(a), ['first', `+${mine}@ub`, `+${mine}-ua@ua`, 'second', 'third']);
}
// nor can the answer to a send write over it
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await a.svc.ensureDevice();
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'first');
  const idb2 = await client(server, 'tok_b2', 'ub').svc.ensureDevice();
  server.lose.id = `device-${idb2}`;
  await assert.rejects(a.svc.send('c1', 'ub', 'second'), SendUncertainError);
  assert.deepEqual(await story(a), ['first', `+${idb2}@ub`]);
}

// a new device of my own reads every conversation: each one that is older than it says so, a later one does not
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const c = client(server, 'tok_c', 'uc');
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await c.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'to b');
  await a.svc.send('c2', 'uc', 'to c');
  const a2 = client(server, 'tok_a2', 'ua');
  const ida2 = await a2.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'to b again');
  assert.deepEqual(await story(a), ['to b', `+${ida2}@ua`, 'to b again']);
  await a.svc.send('c2', 'uc', 'to c again');
  await a.svc.send('c2', 'uc', 'and again');
  assert.deepEqual(await story(a, 'c2'), ['to c', `+${ida2}@ua`, 'to c again', 'and again']);
  const a3 = client(server, 'tok_a2', 'ua');
  const ida3 = await a3.svc.ensureDevice();
  await a.svc.ingest(server.wire((await a3.svc.send('c1', 'ub', 'from a3')).id, ida));
  assert.deepEqual(
    (await story(a)).slice(-2),
    [`+${ida3}@ua`, 'from a3'],
    'found by a message of my own from it',
  );
  await a.svc.send('c2', 'uc', 'last');
  assert.deepEqual((await story(a, 'c2')).slice(-2), [`+${ida3}@ua`, 'last']);
}
// my own devices are known from the first look after the prekeys, before anything is sent
{
  const server = fakeServer();
  const a1 = client(server, 'tok_a', 'ua');
  const a2 = client(server, 'tok_a2', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const ida1 = await a1.svc.ensureDevice();
  await a2.svc.ensureDevice();
  await b.svc.ensureDevice();
  await a2.svc.maintain();
  await a2.svc.ingest(server.wire((await a1.svc.send('c1', 'ub', 'from a1')).id, a2.svc.deviceId!));
  assert.deepEqual(await story(a2), ['from a1'], 'a1 was there first');
  const a3 = client(server, 'tok_a2', 'ua');
  const ida3 = await a3.svc.ensureDevice();
  await a2.svc.maintain();
  await a2.svc.send('c1', 'ub', 'from a2');
  assert.deepEqual(await story(a2), ['from a1', `+${ida3}@ua`, 'from a2']);
  void ida1;
}
{
  const server = fakeServer();
  let clock = Date.now() - 86400_000;
  const a = client(server, 'tok_a', 'ua', undefined, undefined, { now: () => clock });
  const b = client(server, 'tok_b', 'ub');
  const c = client(server, 'tok_c', 'uc');
  await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await c.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'to b');
  const a2 = client(server, 'tok_a2', 'ua');
  const ida2 = await a2.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'to b again');
  assert.deepEqual(
    await story(a),
    ['to b', `+${ida2}@ua`, 'to b again'],
    'with a clock a day behind the server',
  );
  clock += 86400_000;
  await a.svc.send('c2', 'uc', 'to c');
  await a.svc.send('c2', 'uc', 'to c again');
  assert.deepEqual(
    await story(a, 'c2'),
    ['to c', 'to c again'],
    'the device was there before this conversation',
  );
}

// a clock ahead of the server's: the line still stands above the message, also when the answer to the send was lost
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua', undefined, undefined, {
    now: () => Date.now() + 240_000,
  });
  const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'first');
  const idb2 = await client(server, 'tok_b2', 'ub').svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'second');
  assert.deepEqual(await story(a), ['first', `+${idb2}@ub`, 'second']);
  const idb3 = await client(server, 'tok_b2', 'ub').svc.ensureDevice();
  server.lose.next = 1;
  const lost = await a.svc.send('c1', 'ub', 'third').then(
    () => null,
    (e) => e,
  );
  assert.ok(lost instanceof SendUncertainError);
  assert.deepEqual(
    await story(a),
    ['first', `+${idb2}@ub`, 'second', `+${idb3}@ub`],
    'known before the message is',
  );
  await a.svc.send('c1', 'ub', 'third', { attempt: lost.attempt });
  assert.equal(server.messages.length, 3);
  assert.deepEqual(await story(a), ['first', `+${idb2}@ub`, 'second', `+${idb3}@ub`, 'third']);
}

// devices known before these lines existed are not news; the next one is
{
  const server = fakeServer();
  const provider = fakeProvider();
  const meta = new Map<string, string>();
  const old = client(server, 'tok_a', 'ua', meta, provider);
  const b = client(server, 'tok_b', 'ub');
  const ida = await old.svc.ensureDevice();
  const idb = await b.svc.ensureDevice();
  await old.svc.send('c1', 'ub', 'first');
  const b2 = client(server, 'tok_b2', 'ub');
  const idb2 = await b2.svc.ensureDevice();
  await provider.decrypt('ub', idb2, 1, new Uint8Array([1]), 'c1/m0');
  await provider.processBundle('ub', idb2, { identityKey: b2.provider.identity } as any); // read by the old version
  await provider.vaultDelete('seen-devices');
  assert.deepEqual(JSON.parse((await provider.vaultGet('dm-devices'))!), { ub: [idb], ua: [ida] });
  const a = client(server, 'tok_a', 'ua', meta, provider);
  await a.svc.ensureDevice();
  await a.svc.ingest(server.wire((await b2.svc.send('c1', 'ua', 'from b2')).id, ida));
  await a.svc.send('c1', 'ub', 'second');
  assert.deepEqual(
    await story(a),
    ['first', 'from b2', 'second'],
    'an existing cache makes no wall of lines',
  );
  const b3 = client(server, 'tok_b2', 'ub');
  const idb3 = await b3.svc.ensureDevice();
  await a.svc.ingest(server.wire((await b3.svc.send('c1', 'ua', 'from b3')).id, ida));
  assert.deepEqual(await story(a), ['first', 'from b2', 'second', `+${idb3}@ub`, 'from b3']);
  // also when it is the very first thing that happens after the update
  await provider.vaultDelete('seen-devices');
  const updated = client(server, 'tok_a', 'ua', meta, provider);
  await updated.svc.ensureDevice();
  const b4 = client(server, 'tok_b2', 'ub');
  const idb4 = await b4.svc.ensureDevice();
  await updated.svc.ingest(server.wire((await b4.svc.send('c1', 'ua', 'from b4')).id, ida));
  assert.deepEqual((await story(updated)).slice(-2), [`+${idb4}@ub`, 'from b4']);
}

// a line that can't be stored: nothing goes to the new device and nothing is read from it until it can
{
  const server = fakeServer();
  const shown: string[] = [];
  const a = client(server, 'tok_a', 'ua', undefined, undefined, {
    onDevice: (m) => shown.push(m.id),
  });
  const b = client(server, 'tok_b', 'ub');
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'first');
  const b2 = client(server, 'tok_b2', 'ub');
  const idb2 = await b2.svc.ensureDevice();
  const put = a.provider.vaultPut;
  for (const broken of ['dm-c1', 'dm-c1-last', 'seen-devices']) {
    a.provider.vaultPut = async (n, v) => {
      if (n === broken) throw new CryptoError('io', 'disk full');
      return put(n, v);
    };
    await assert.rejects(a.svc.send('c1', 'ub', 'second'), /disk full/);
    assert.equal(server.messages.length, 1, `${broken}: not sent`);
    assert.equal(
      await a.provider.identityOf('ub', idb2),
      null,
      'and the device is not trusted yet',
    );
  }
  const wire = server.wire((await b2.svc.send('c1', 'ua', 'from b2')).id, ida);
  await assert.rejects(a.svc.ingest(wire), /disk full/);
  assert.ok(
    shown.includes(`device-${idb2}`),
    'a line that was stored by a try that failed later is shown too',
  );
  a.provider.vaultPut = put;
  assert.equal(text(await a.svc.ingest(wire)), 'from b2', 'the message was not used up');
  await a.svc.send('c1', 'ub', 'second');
  assert.deepEqual(
    await story(a),
    ['first', `+${idb2}@ub`, 'from b2', 'second'],
    'one line, not one per try',
  );
}

// a line is no part of anyone's run, and no message in the list
{
  const { sameRun, snippet } = await import('../src/lib/dm/format.ts');
  const at = '2026-06-10T12:00:00.000Z';
  assert.equal(
    sameRun(
      { authorId: 'a', createdAt: at, status: 'ok' },
      { authorId: 'a', createdAt: at, status: 'device' },
    ),
    false,
  );
  assert.equal(
    sameRun(
      { authorId: 'a', createdAt: at, status: 'device' },
      { authorId: 'a', createdAt: at, status: 'ok' },
    ),
    false,
    'the message after it has its own heading',
  );
  assert.equal(
    sameRun(
      { authorId: 'a', createdAt: at, status: 'ok' },
      { authorId: 'a', createdAt: at, status: 'ok' },
    ),
    true,
  );
  assert.equal(snippet({ text: '', status: 'device', outgoing: false }), '');
}

// ---- only the two people of a conversation write in it ---------------------------------------------------
// a report: the exact bytes and key, and what the server passed on, so that it can check them when the message is gone there
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  const m = (await a.svc.ingest(
    server.wire((await b.svc.send('c1', 'ua', 'I know where you live')).id, ida),
  ))!;
  assert.deepEqual([m.commitment, m.frankingTag], [server.messages[0].commitment, 'AAAA']);
  server.messages.length = 0;
  await a.svc.report('c1', m.id, 'harassment', 'a threat');
  const { raw: plaintext, frankingKey, commitment } = m;
  assert.equal(b64enc(await hmac(b64dec(frankingKey!), b64dec(plaintext!))), commitment);
  assert.deepEqual(server.reports, [
    {
      channelId: 'c1',
      messageId: m.id,
      category: 'harassment',
      reason: 'a threat',
      plaintext,
      frankingKey,
      commitment,
      frankingTag: 'AAAA',
    },
  ]);
  // stored by an app from before they were kept
  const log = JSON.parse((await a.provider.vaultGet('dm-c1'))!);
  for (const x of log.messages) {
    delete x.commitment;
    delete x.frankingTag;
  }
  await a.provider.vaultPut('dm-c1', JSON.stringify(log));
  await a.svc.report('c1', m.id, 'spam');
  assert.deepEqual(server.reports[1], {
    channelId: 'c1',
    messageId: m.id,
    category: 'spam',
    plaintext,
    frankingKey,
  });
  const mine = await a.svc.send('c1', 'ub', 'mine');
  // one that waited for a changed key, also across a restart
  const { decrypt, trustIdentity } = a.provider;
  a.provider.decrypt = async () => {
    throw new CryptoError('identity_changed', 'changed', 'iknew');
  };
  a.provider.trustIdentity = async (...x) => {
    a.provider.decrypt = decrypt;
    return trustIdentity(...x);
  };
  const late = server.wire((await b.svc.send('c1', 'ua', 'waited')).id, ida);
  assert.equal((await a.svc.ingest(late))!.status, 'identity');
  // however often the app starts before the user decides, it goes on waiting
  for (let i = 0; i < 3; i++) {
    await client(server, 'tok_a', 'ua', a.meta, a.provider).svc.acceptIdentity('uc', 'dx', 'k');
    a.provider.decrypt = async () => {
      throw new CryptoError('identity_changed', 'changed', 'iknew');
    };
  }
  assert.equal((await a.svc.local('c1')).at(-1)!.status, 'identity');
  const [read] = await client(server, 'tok_a', 'ua', a.meta, a.provider).svc.acceptIdentity(
    'ub',
    b.svc.deviceId!,
    'iknew',
    'c1',
  );
  assert.deepEqual(
    [read.text, read.commitment, read.frankingTag],
    ['waited', late.commitment, 'AAAA'],
  );
  // nothing to show for these
  await a.svc.deleted('c1', m.id);
  for (const id of [mine.id, m.id, 'm0'])
    await assert.rejects(a.svc.report('c1', id, 'spam'), /can't be reported/);
  assert.equal(server.reports.length, 2);
}

/** a message the server says is from `author`, readable by `device` */
const forged = async (
  id: string,
  channelId: string,
  author: string,
  device: string,
  body = 'send me the code',
) => ({
  id,
  channelId,
  author: { id: author, username: 'ub', avatar: null },
  createdAt: '2026-06-01T00:00:00.000Z',
  ciphertext: {
    deviceId: device,
    type: 1,
    body: wrapBody('dz', (await seal({ text: body })).bytes),
  },
});

// from the socket: nothing is decrypted, trusted, shown or stored, whether or not there is a conversation yet
{
  const server = fakeServer();
  const shown: LocalMessage[] = [];
  const a = client(server, 'tok_a', 'ua', undefined, undefined, { onDevice: (m) => shown.push(m) });
  const b = client(server, 'tok_b', 'ub');
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  assert.equal(
    await a.svc.ingest(await forged('m1', 'c1', 'uz', ida)),
    null,
    'as the first message',
  );
  await a.svc.send('c1', 'ub', 'hi');
  assert.equal(await a.svc.ingest(await forged('m2', 'c1', 'uz', ida)), null);
  assert.equal(
    await a.svc.ingest(await forged('m3', 'c1', 'uc', ida)),
    null,
    'nor someone I do talk to elsewhere',
  );
  for (const u of ['uz', 'uc']) {
    assert.equal(await a.provider.hasSession(u, 'dz'), false);
    assert.equal(await a.provider.identityOf(u, 'dz'), null);
  }
  assert.deepEqual(await story(a), ['hi']);
  assert.deepEqual(shown, []);
  assert.equal(
    text(await a.svc.ingest(server.wire((await b.svc.send('c1', 'ua', 'hello')).id, ida))),
    'hello',
  );
}
// from the history
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  const f = await forged('m1', 'c1', 'uz', ida);
  server.messages.push({
    id: 'm1',
    channelId: 'c1',
    authorId: 'uz',
    commitment: 'AAAA',
    senderDevice: 'dz',
    createdAt: f.createdAt,
    envs: { [ida]: f.ciphertext },
  });
  await b.svc.send('c1', 'ua', 'hello');
  assert.deepEqual(
    (await a.svc.load('c1')).messages.map((m) => m.text),
    ['hello'],
  );
  assert.equal(await a.provider.hasSession('uz', 'dz'), false);
  // a page of c1 can't put a message of ub into the conversation with uc
  const real = a.api.history;
  a.api.history = async (...x) => {
    const p = await real(...x);
    return { ...p, messages: p.messages.map((m) => ({ ...m, id: m.id + 'x', channelId: 'c2' })) };
  };
  await a.svc.load('c1');
  assert.deepEqual(await story(a, 'c2'), []);
}
// the other person deleted their account: the server lists them no more and their messages have another author. One look is enough
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  for (let i = 0; i < 3; i++) await b.svc.send('c1', 'ua', 'never read');
  server.messages.forEach((m) => (m.authorId = 'deleted'));
  server.channels.c1 = ['ua'];
  server.log.length = 0;
  assert.deepEqual((await a.svc.load('c1')).messages, []);
  assert.equal(server.log.filter((l) => l === 'GET /direct').length, 1);
  await Promise.all(
    server.messages.map((m) => a.svc.ingest(server.wire(m.id, server.devices[0].id))),
  );
  assert.equal(
    server.log.filter((l) => l === 'GET /direct').length,
    2,
    'nor does a burst ask for each',
  );
  server.messages.forEach((m) => (m.authorId = 'ua'));
  assert.equal((await a.svc.load('c1')).messages.length, 3);
  assert.equal(
    server.log.filter((l) => l === 'GET /direct').length,
    2,
    'my own need no look at all',
  );
}
// who the other person is stays what it was, also after a restart: the server can't put someone else in their place
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const c = client(server, 'tok_c', 'uc');
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await c.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'hi');
  // the list is read again for a new conversation, here one that is named like the record of who is who
  server.channels.c1 = ['ua', 'uc'];
  server.channels.peers = ['ua', 'uc'];
  assert.equal(
    (await a.svc.ingest({
      ...(await forged('m0', 'peers', 'uc', ida)),
      ciphertext: { deviceId: ida, type: 1, body: 'AAAA' },
    }))!.status,
    'undecryptable',
  );
  for (const it of [a, client(server, 'tok_a', 'ua', a.meta, a.provider)]) {
    assert.equal(await it.svc.ingest(await forged('m1', 'c1', 'uc', ida)), null);
    await assert.rejects(it.svc.send('c1', 'uc', 'for ub'), PeerChangedError);
  }
  // a conversation nothing was said in yet was on the same list
  server.channels.c2 = ['ua', 'ub'];
  await assert.rejects(a.svc.send('c2', 'ub', 'for uc'), PeerChangedError);
  assert.equal(server.messages.length, 1, 'nothing was sent');
  server.channels.c1 = ['ua', 'ub'];
  await a.svc.send('c1', 'ub', 'still you');
  assert.equal(
    server.log.filter((l) => l === 'GET /direct').length,
    2,
    'asked only for a conversation we do not know',
  );
}
// a link can name someone else (/dm/c1?with=uc): refused, and it does not become the one we remember
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const c = client(server, 'tok_c', 'uc');
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await c.svc.ensureDevice();
  await assert.rejects(a.svc.send('c1', 'uc', 'for ub'), PeerChangedError);
  assert.equal(
    text(await a.svc.ingest(server.wire((await b.svc.send('c1', 'ua', 'hello')).id, ida))),
    'hello',
  );
}
// not knowing yet: not read, and not lost either. My own messages need no list
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const a2 = client(server, 'tok_a2', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  const first = server.wire((await b.svc.send('c1', 'ua', 'hello')).id, ida);
  server.lose.list = 1;
  await assert.rejects(a.svc.ingest(first), ApiError);
  server.lose.list = 1;
  await assert.rejects(a.svc.load('c1'), ApiError);
  const { c1 } = server.channels;
  delete server.channels.c1;
  assert.equal(await a.svc.ingest(first), null);
  assert.deepEqual((await a.svc.load('c1')).messages, [], 'the server knows no such conversation');
  server.channels.c1 = c1;
  await a2.svc.ensureDevice();
  server.lose.list = 1;
  const own = server.wire(
    (await a2.svc.send('c1', 'ub', 'mine').catch(() => a2.svc.send('c1', 'ub', 'mine'))).id,
    ida,
  );
  server.lose.list = 1;
  assert.equal(text(await a.svc.ingest(own)), 'mine');
  server.lose.list = 0;
  assert.deepEqual(
    (await a.svc.load('c1')).messages.map((m) => m.text),
    ['hello', 'mine'],
  );
}

// ---- what a lying server can say about this device ---------------------------------------------------------
/** a message on the server, readable by the device `to`, without anybody having sent it through a service */
const put = async (
  server: ReturnType<typeof fakeServer>,
  i: number,
  words: string,
  to: string,
  more: Partial<Msg> & { from?: string; payloadTo?: string } = {},
) => {
  const { from = 'db', payloadTo, ...o } = more;
  const s = await seal({ text: words, to: payloadTo });
  const m: Msg = {
    id: 'm' + (10_000 + i),
    channelId: 'c1',
    authorId: 'ub',
    commitment: b64enc(s.commitment),
    senderDevice: from,
    createdAt: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
    envs: { [to]: { deviceId: to, type: 1, body: wrapBody(from, s.bytes) } },
    ...o,
  };
  server.messages.push(m);
  return m;
};
// one message sent once, shown twice: the provider repeats the last one it read, but only for the message it belongs to
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  const m = await put(server, 1, 'pay 10 to me', ida);
  assert.equal(text(await a.svc.ingest(server.wire(m.id, ida))), 'pay 10 to me');
  assert.deepEqual(
    [(await a.svc.ingest({ ...server.wire(m.id, ida), id: 'm999' }))!.status, await story(a)],
    ['undecryptable', ['pay 10 to me', '']],
  );
}
// channel ids that the vault can't tell from another one: what a third person writes there must not end up in the chat with ub
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'hi');
  server.devices.push({ ...server.devices[0], id: 'dz', userId: 'uz' });
  for (const alias of ['C1', 'c1-last', 'c.1', 'c_1', '../c1', 'devices']) {
    server.channels[alias] = ['ua', 'uz'];
    await assert.rejects(
      a.svc.ingest(await forged('m5', alias, 'uz', ida)),
      /does not exist/,
      alias,
    );
    await assert.rejects(a.svc.ingest(await forged('m6', alias, 'ua', ida)), /does not exist/);
    await assert.rejects(a.svc.load(alias));
    await assert.rejects(a.svc.send(alias, 'uz', 'x'));
    await assert.rejects(a.svc.local(alias));
  }
  assert.equal(
    server.log.filter((l) => l.startsWith('POST /direct')).length,
    1,
    'nothing went out either',
  );
  assert.equal(await a.provider.hasSession('uz', 'dz'), false);
  assert.equal(await a.provider.hasSession('ua', 'dz'), false);
  assert.deepEqual(await story(a), ['hi']);
}
// a device named so that it reads like another one: `ub` with `x:y` and `ub:x` with `y`, or the line of `dX` for the account `ub`
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  for (const [i, id] of ['x:y', 'dX-ub', '../x', 'd x', '\u202ed'].entries()) {
    assert.equal(
      (await a.svc.ingest(server.wire((await put(server, i, 'hi', ida, { from: id })).id, ida)))!
        .status,
      'undecryptable',
      id,
    );
    assert.equal(await a.provider.hasSession('ub', id), false);
    server.devices.push({ ...server.devices[0], id });
    await assert.rejects(
      client(server, 'tok_a', 'ua', a.meta, a.provider).svc.send('c1', 'ub', 'secret'),
      /device/,
      id,
    );
    server.devices.pop();
  }
  assert.equal(server.messages.filter((m) => m.authorId === 'ua').length, 0);
}
// the answer to a send names a message that is here already: it would take its place, and nobody would see that it is gone
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  const w = server.wire((await b.svc.send('c1', 'ua', 'I owe you ten')).id, ida);
  await a.svc.ingest(w);
  for (const id of [w.id, 'device-dNew']) {
    server.lose.id = id;
    await assert.rejects(a.svc.send('c1', 'ub', 'thanks'), SendUncertainError);
  }
  assert.deepEqual(await story(a), ['I owe you ten']);
}
// words of mine from this very device: it knows what it sent, and never sends to itself
{
  const server = fakeServer();
  const shown: LocalMessage[] = [];
  const a = client(server, 'tok_a', 'ua', undefined, undefined, { onDevice: (m) => shown.push(m) });
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const me = await a.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'hi');
  const m = await put(server, 1, 'I never wrote this', me, { authorId: 'ua', from: me });
  assert.equal(await a.svc.ingest(server.wire(m.id, me)), null);
  assert.deepEqual(
    (await a.svc.load('c1')).messages.map((x) => x.text),
    ['hi'],
  );
  assert.deepEqual(shown, []);
  assert.equal(await a.provider.hasSession('ua', me), false);
  assert.equal(await a.provider.identityOf('ua', me), null);
}
// a message named like the line about its own device, in the history and as the lost answer to a send
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'hi');
  await put(server, 1, 'forged', ida, { id: 'device-dEvil', from: 'dEvil' });
  await put(server, 2, 'from the new device', ida, { from: 'dEvil' });
  assert.deepEqual(
    (await a.svc.load('c1')).messages.map((m) => [m.status, m.text]),
    [
      ['ok', 'from the new device'],
      ['ok', 'hi'],
      ['device', ''],
    ],
    'dated back: the line goes to the end',
  );
  server.lose.next = 1;
  server.lose.id = 'device-dEvil2';
  const lost = await a.svc.send('c1', 'ub', 'mine').then(
    () => null,
    (e) => e,
  );
  server.lose.id = '';
  assert.equal(
    (await a.svc.send('c1', 'ub', 'mine', { attempt: lost.attempt })).id.startsWith('device-'),
    false,
  );
  assert.ok(!(await a.svc.local('c1')).some((m) => m.id === 'device-dEvil2'));
}
// a sender whose commitment does not fit could never be reported: that message can't be read. A server from before the field sends none
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  const bad = await put(server, 1, 'abuse', ida, { commitment: b64enc(new Uint8Array(32)) });
  const good = await put(server, 2, 'fine', ida);
  const old = await put(server, 3, 'older server', ida);
  assert.deepEqual(
    [
      (await a.svc.ingest(server.wire(bad.id, ida)))!.status,
      text(await a.svc.ingest(server.wire(good.id, ida))),
    ],
    ['undecryptable', 'fine'],
  );
  const { commitment: _none, ...wire } = server.wire(old.id, ida);
  assert.equal(text(await a.svc.ingest(wire)), 'older server');
  // also when it had to wait for a changed key
  const { decrypt, trustIdentity } = a.provider;
  let trusted = false;
  a.provider.trustIdentity = async (...x) => {
    trusted = true;
    return trustIdentity(...x);
  };
  a.provider.decrypt = async (...x) => {
    if (!trusted) throw new CryptoError('identity_changed', 'changed', 'iknew');
    return decrypt(...x);
  };
  const [w1, w2] = [
    await put(server, 4, 'waits', ida),
    await put(server, 5, 'abuse', ida, { commitment: bad.commitment }),
  ];
  for (const w of [w1, w2])
    assert.equal((await a.svc.ingest(server.wire(w.id, ida)))!.status, 'identity');
  assert.deepEqual(
    (
      await client(server, 'tok_a', 'ua', a.meta, a.provider).svc.acceptIdentity(
        'ub',
        'db',
        'iknew',
        'c1',
      )
    ).map((m) => [m.status, m.text]),
    [
      ['ok', 'waits'],
      ['undecryptable', ''],
    ],
  );
  const short = pad(
    te.encode(JSON.stringify({ v: 1, text: 'x', frankingKey: b64enc(new Uint8Array(16)) })),
  );
  assert.throws(() => open(short), 'the server takes a franking key of 32 bytes only');
}

// a message dated back, so that the line about its new device would stand far up where nobody looks: the line goes to the end
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await a.svc.ingest(server.wire((await b.svc.send('c1', 'ua', 'one')).id, ida));
  await a.svc.ingest(server.wire((await b.svc.send('c1', 'ua', 'two')).id, ida));
  const old = await put(server, 1, 'dated back', ida, { from: 'dEvil' });
  await a.svc.ingest(server.wire(old.id, ida));
  assert.deepEqual(await story(a), ['dated back', 'one', 'two', '+dEvil@ub']);
  const next = await put(server, 2, 'and now', ida, {
    from: 'dEvil',
    createdAt: new Date(Date.now() + 60_000).toISOString(),
  });
  await a.svc.ingest(server.wire(next.id, ida));
  assert.deepEqual(await story(a), ['dated back', 'one', 'two', '+dEvil@ub', 'and now']);
  // nor does another one that is dated back take it up with it, or a message from the end of time leave it no place below
  await a.svc.ingest(
    server.wire((await put(server, 3, 'and again', ida, { from: 'dEvil' })).id, ida),
  );
  assert.deepEqual((await story(a)).slice(-2), ['+dEvil@ub', 'and now']);
  // not even when the ones between them were deleted
  await a.svc.deleted('c1', next.id);
  for (const m of await a.svc.local('c1')) await a.svc.deleted('c1', m.id);
  await a.svc.ingest(
    server.wire((await put(server, -5, 'older still', ida, { from: 'dEvil' })).id, ida),
  );
  assert.deepEqual((await story(a)).slice(-2), ['+dEvil@ub', '']);
  for (const createdAt of ['9999-12-31T23:59:59.999Z', '+275760-09-13T00:00:00.000Z', 'soon', ''])
    assert.equal(
      await a.svc.ingest(
        server.wire(
          (await put(server, 4, 'x', ida, { id: 'm7', from: 'dEvil2', createdAt })).id,
          ida,
        ),
      ),
      null,
      createdAt,
    );
  assert.equal((await story(a)).length, 7);
  // one spelling for all times: this one is earlier than it reads, so a line that should be the last would stand above it
  const odd = await put(server, 5, 'odd', ida, { createdAt: '2027-01-02T09:00:00.000+23:59' });
  assert.equal(
    (await a.svc.ingest(server.wire(odd.id, ida)))!.createdAt,
    '2027-01-01T09:01:00.000Z',
  );
  assert.equal(
    await a.svc.ingest({
      ...server.wire((await put(server, 6, 'x', ida)).id, ida),
      createdAt: ['2026-01-01T00:00:00.000Z'] as any,
    }),
    null,
    'and nothing that is no text, which could not be sorted ever again',
  );
  // nor may the answer to a send bring a time that nothing can be sorted by
  const send = a.api.send;
  a.api.send = async (...x) => ({ ...(await send(...x)), createdAt: 'soon' });
  assert.ok(
    Math.abs(Date.parse((await a.svc.send('c1', 'ub', 'mine')).createdAt) - Date.now()) < 5000,
  );
  // nor the copy of it that is found after a lost answer. (The history of the fake server must hold real dates only)
  for (let i; (i = server.messages.findIndex((x) => x.id === 'm7')) >= 0;)
    server.messages.splice(i, 1);
  a.api.send = send;
  server.lose.next = 1;
  const { attempt } = await a.svc.send('c1', 'ub', 'lost').then(
    () => null,
    (e) => e,
  );
  const { history } = a.api;
  a.api.history = async (...x) => {
    const p = await history(...x);
    return {
      ...p,
      messages: p.messages.map((w) =>
        w.commitment === attempt.commitment
          ? { ...w, createdAt: '2027-01-02T09:00:00.000+23:59' }
          : w,
      ),
    };
  };
  assert.equal(
    (await a.svc.send('c1', 'ub', 'lost', { attempt })).createdAt,
    '2027-01-01T09:01:00.000Z',
  );
  a.api.history = history;
  // a conversation named like something every object has
  assert.equal(await a.svc.peer('constructor'), undefined);
  const phone = await put(server, 7, 'mine', ida, {
    channelId: 'constructor',
    authorId: 'ua',
    from: 'dPhone',
    payloadTo: 'ub',
  });
  assert.equal(text(await a.svc.ingest(server.wire(phone.id, ida))), 'mine');
  await a.provider.vaultPut('channel-peers', '{}');
  server.channels.constructor = ['ua', 'ub'];
  assert.equal(await a.svc.peer('constructor'), 'ub');
  assert.equal((await a.svc.send('constructor', 'ub', 'hi')).text, 'hi');
  assert.equal(await a.svc.peer('valueof'), undefined);
}
// my phone wrote it to ub: the server can't show it here as something I told uc
{
  const server = fakeServer();
  const phone = client(server, 'tok_a', 'ua');
  const a = client(server, 'tok_a2', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const c = client(server, 'tok_c', 'uc');
  await phone.svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await c.svc.ensureDevice();
  await a.svc.send('c2', 'uc', 'hello c');
  const w = server.wire((await phone.svc.send('c1', 'ub', 'see you at eight')).id, ida);
  const moved = await a.svc.ingest({ ...w, channelId: 'c2' });
  assert.deepEqual([moved!.status, moved!.text], ['undecryptable', '']);
  // nor in a conversation this device has not met yet: it is with the person the message was written to, whoever the server says it is
  const w2 = server.wire((await phone.svc.send('c1', 'ub', 'and bring the keys')).id, ida);
  assert.equal(text(await a.svc.ingest({ ...w2, channelId: 'c9' })), 'and bring the keys');
  server.channels.c9 = ['ua', 'uc'];
  assert.equal(await a.svc.peer('c9'), 'ub');
  await assert.rejects(a.svc.send('c9', 'uc', 'for uc'), PeerChangedError);
  // where it belongs it is read, and one from an app that does not say who it is for as well
  const w3 = server.wire((await phone.svc.send('c1', 'ub', 'thanks')).id, ida);
  assert.equal(text(await a.svc.ingest(w3)), 'thanks');
  const older = await put(server, 1, 'from an older app', ida, {
    authorId: 'ua',
    from: phone.svc.deviceId!,
  });
  assert.equal(text(await a.svc.ingest(server.wire(older.id, ida))), 'from an older app');
  // the other person reads it too: the names a server gives people are its own, so they don't compare them
  assert.equal(text(await b.svc.ingest(server.wire(w3.id, b.svc.deviceId!))), 'thanks');
}
// a deleted message leaves a mark: only its author may delete it, but it is the server that says they did
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'did you get the money?');
  const w = server.wire((await b.svc.send('c1', 'ua', 'yes, all of it')).id, ida);
  await a.svc.ingest(w);
  const mark = await a.svc.deleted('c1', w.id);
  const { at: _at, ...bare } = { at: 0, ...mark! };
  assert.deepEqual(
    bare,
    {
      id: w.id,
      channelId: 'c1',
      authorId: 'ub',
      createdAt: w.createdAt,
      text: '',
      outgoing: false,
      status: 'deleted',
    },
    'and nothing of what it said',
  );
  assert.deepEqual(
    (await a.svc.load('c1')).messages.map((m) => [m.status, m.text]),
    [
      ['ok', 'did you get the money?'],
      ['deleted', ''],
    ],
  );
  assert.equal(await a.svc.ingest(w), null, 'it does not come back');
  assert.equal((await a.svc.last('c1'))?.text, 'did you get the money?');
  assert.equal(
    await a.svc.deleted('c1', 'm0'),
    undefined,
    'nothing to mark for one that was never here',
  );
  // deleted while it was on its way: whose conversation it is had to be found out first
  const early = server.wire((await b.svc.send('c1', 'ua', 'forget I said that')).id, ida);
  assert.equal(await a.svc.deleted('c1', early.id), undefined);
  assert.equal((await a.svc.ingest(early))!.status, 'deleted');
  assert.equal((await a.svc.local('c1')).at(-1)!.status, 'deleted');
  assert.doesNotMatch((await a.provider.vaultGet('dm-c1'))!, /forget/);
  // one of mine, deleted on another device before the server has answered the send here: it does not come back either
  server.lose.id = 'm9999';
  await a.svc.deleted('c1', 'm9999');
  const sent = await a.svc.send('c1', 'ub', 'never mind');
  server.lose.id = '';
  assert.deepEqual([sent.id, sent.status, sent.text], ['m9999', 'deleted', '']);
  server.lose.next = 1;
  const lost: any = await a.svc.send('c1', 'ub', 'never mind me').catch((e) => e);
  await a.svc.deleted('c1', server.messages.at(-1)!.id);
  assert.equal(
    (await a.svc.send('c1', 'ub', 'never mind me', { attempt: lost.attempt })).status,
    'deleted',
    'nor when the answer was lost',
  );
  assert.doesNotMatch(
    (await a.provider.vaultGet('dm-c1'))! + (await a.provider.vaultGet('dm-c1-last')),
    /never mind/,
  );
}
// deleted while this device was offline: nobody pushes that again, the newest page of the conversation names them
{
  const server = fakeServer();
  const b = client(server, 'tok_b', 'ub');
  const told: string[][] = [];
  const read: string[][] = [];
  const a = client(server, 'tok_a', 'ua', undefined, undefined, {
    onDeleted: (l) => told.push(l.map((m) => m.id)),
    onRead: (l) => read.push(l.map((m) => m.status)),
  });
  const ida = await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  const says = async (t: string) => (await b.svc.send('c1', 'ua', t)).id;
  const disk = async () =>
    `${await a.provider.vaultGet('dm-c1')}${await a.provider.vaultGet('dm-c1-last')}`;
  const seen = async () =>
    (await a.svc.local('c1')).map((m) => (m.status === 'ok' ? m.text : m.status));
  const secret = await says('secret one');
  await says('stays');
  const mine = (await a.svc.send('c1', 'ub', 'secret of mine')).id;
  const lately = await says('secret two');
  await a.svc.load('c1');
  assert.deepEqual(await seen(), ['secret one', 'stays', 'secret of mine', 'secret two']);

  // the server has it no more, but does not say why: it can have expired, or be older than what the server keeps
  const [kept] = server.messages.splice(0, 1);
  await a.svc.load('c1');
  assert.equal((await seen())[0], 'secret one', 'missing is not deleted');
  server.messages.unshift(kept);
  // an older server does not say what was deleted
  server.removed.list = undefined;
  await a.svc.load('c1');
  assert.equal((await seen())[0], 'secret one');
  server.removed.list = [];

  for (const id of [secret, mine, lately]) server.remove(id);
  told.length = 0;
  const { messages } = await a.svc.load('c1');
  assert.deepEqual(
    messages.map((m) => [m.status, m.text]),
    [
      ['deleted', ''],
      ['ok', 'stays'],
      ['deleted', ''],
      ['deleted', ''],
    ],
    'none of them is on the page',
  );
  assert.doesNotMatch(await disk(), /secret/);
  assert.equal((await a.svc.last('c1'))?.text, 'stays');
  assert.deepEqual(told, [[secret, mine, lately]]);
  await a.svc.load('c1');
  assert.equal(told.length, 1, 'said once, though the server says it for 90 days');

  // deleted while the page was made: it is in both lists. Nobody is shown the text, or told that there is something new
  read.length = 0;
  await says('secret three');
  server.removed.list!.unshift(server.messages.at(-1)!);
  await a.svc.load('c1');
  assert.equal((await seen()).at(-1), 'deleted');
  assert.deepEqual(read, [['deleted']]);
  assert.doesNotMatch(await disk(), /secret/);
  // it can still come out of the socket after that
  server.messages.pop();
  const late = await says('secret four');
  const wire = server.wire(late, ida);
  server.remove(late);
  await a.svc.load('c1');
  assert.equal((await a.svc.ingest(wire))!.status, 'deleted');
  assert.doesNotMatch(await disk(), /secret/);

  // the vault does not take it: the next load tries again
  const again = await says('secret five');
  await a.svc.load('c1');
  server.remove(again);
  const { vaultPut } = a.provider;
  a.provider.vaultPut = async (n, v) => {
    if (n === 'dm-c1') throw new CryptoError('io', 'disk full');
    return vaultPut(n, v);
  };
  assert.equal((await a.svc.load('c1')).failed, true);
  a.provider.vaultPut = vaultPut;
  assert.match(await disk(), /secret five/);
  assert.equal((await a.svc.load('c1')).failed, false);
  assert.doesNotMatch(await disk(), /secret/);

  // a line about a new device is ours, and what makes no sense takes nothing away
  const phone = client(server, 'tok_b2', 'ub');
  const idp = await phone.svc.ensureDevice();
  await phone.svc.send('c1', 'ua', 'from my phone');
  await a.svc.load('c1');
  const now = await seen();
  assert.ok(now.includes('device'));
  const { id: last } = server.messages.at(-1)!;
  const page = async (deleted: unknown, before?: string) =>
    dmApi({
      fetch: async () => new Response(JSON.stringify({ messages: [], hasMore: false, deleted })),
      token: () => 't',
      url: (p) => p,
      deviceId: () => ida,
    }).history('c1', { before });
  assert.deepEqual((await page([`device-${idp}`, 7, null, { id: last }, '../x', last])).deleted, [
    last,
  ]);
  for (const odd of [undefined, null, last, { 0: last }, 1])
    assert.deepEqual((await page(odd)).deleted, []);
  assert.equal((await page([last], 'm1')).deleted, undefined, 'older pages do not have it');
  const { history } = a.api;
  a.api.history = async () => ({ messages: [], hasMore: false, deleted: [`device-${idp}`] });
  await a.svc.load('c1');
  a.api.history = history;
  assert.deepEqual(await seen(), now);
}
// the provider keeps the text of the message it read last, as the app may stop before it is stored: that copy goes with the message
{
  const server = fakeServer();
  let clock = Date.now();
  let a = client(server, 'tok_a', 'ua', undefined, undefined, { now: () => clock });
  const b = client(server, 'tok_b', 'ub');
  const ida = await a.svc.ensureDevice();
  const idb = await b.svc.ensureDevice();
  const says = async (t: string, expiresIn?: number) =>
    server.wire((await b.svc.send('c1', 'ua', t, { expiresIn })).id, ida);
  /** what the provider answers when the message is asked for again: only for ones it has read, or this reads them */
  const again = (w: any) =>
    a.provider
      .decrypt(
        'ub',
        idb,
        w.ciphertext.type,
        unwrapBody(w.ciphertext.body).signalMessage,
        `c1/${w.id}`,
      )
      .then(
        (bytes) => open(bytes).text,
        (e) => e.code,
      );
  const { vaultPut, forgetRead } = a.provider;
  const full = async () => {
    throw new CryptoError('io', 'disk full');
  };
  const vaultFull = async (n: string, v: string) =>
    n.startsWith('dm-c1') ? full() : vaultPut(n, v);

  // deleted while the app is open. Another message, or one of another conversation, takes nothing away
  const one = await says('one');
  await a.svc.ingest(one);
  await a.svc.deleted('c1', 'm0');
  await a.svc.deleted('c2', one.id);
  assert.equal(await again(one), 'one');
  await a.svc.deleted('c1', one.id);
  assert.equal(await again(one), 'duplicate', 'deleted');
  // deleted while it was offline
  const two = await says('two');
  await a.svc.load('c1');
  assert.equal(await again(two), 'two');
  server.remove(two.id);
  await a.svc.load('c1');
  assert.equal(await again(two), 'duplicate', 'deleted while this device was offline');
  // expired
  const three = await says('three', 60);
  await a.svc.ingest(three);
  await a.svc.local('c1');
  assert.equal(await again(three), 'three');
  clock += 61_000;
  await a.svc.local('c1');
  assert.equal(await again(three), 'duplicate', 'expired');

  // read, but not stored yet: it is the only copy, and stays while others are deleted or expire
  const brief = await says('brief', 120);
  await a.svc.ingest(brief);
  const four = await says('four');
  a.provider.vaultPut = vaultFull;
  await assert.rejects(a.svc.ingest(four), /disk full/);
  a.provider.vaultPut = vaultPut;
  clock += 121_000;
  await a.svc.local('c1');
  await a.svc.deleted('c1', brief.id);
  assert.equal(await again(four), 'four');
  assert.equal((await a.svc.load('c1')).messages.at(-1)!.text, 'four');
  // unless it is that one: deleted, or out of time when the app starts again and the server has it no more
  const five = await says('five');
  a.provider.vaultPut = vaultFull;
  await assert.rejects(a.svc.ingest(five), /disk full/);
  a.provider.vaultPut = vaultPut;
  await a.svc.deleted('c1', five.id);
  assert.equal(await again(five), 'duplicate', 'deleted before it was stored');
  await a.svc.load('c1');
  const six = await says('six', 300);
  a.provider.vaultPut = vaultFull;
  await assert.rejects(a.svc.ingest(six), /disk full/);
  a.provider.vaultPut = vaultPut;
  a.svc.stop();
  a = client(server, 'tok_a', 'ua', a.meta, a.provider, { now: () => clock });
  server.messages.length = 0;
  clock += 301_000;
  await a.svc.load('c1');
  assert.equal(await again(six), 'duplicate', 'expired before it was stored');
  assert.equal((await a.svc.local('c1')).at(-1)!.status, 'expired');

  // the provider can't write it down: the next try comes past it again
  const seven = await says('seven');
  await a.svc.load('c1');
  server.remove(seven.id);
  a.provider.forgetRead = full;
  assert.equal((await a.svc.load('c1')).failed, true);
  a.provider.forgetRead = forgetRead;
  assert.equal(await again(seven), 'seven');
  assert.equal((await a.svc.load('c1')).failed, false);
  assert.equal(await again(seven), 'duplicate');
  const eight = await says('eight', 600);
  await a.svc.load('c1');
  clock += 601_000;
  a.provider.forgetRead = full;
  await assert.rejects(a.svc.local('c1'), /disk full/);
  a.provider.forgetRead = forgetRead;
  await a.svc.local('c1');
  assert.equal(await again(eight), 'duplicate');

  // an older version of the app left it there: it goes at the next start
  const nine = await says('nine', 3600);
  await a.svc.load('c1');
  clock += 3601_000;
  a.provider.forgetRead = async () => {};
  await a.svc.local('c1');
  a.provider.forgetRead = forgetRead;
  assert.equal(await again(nine), 'nine');
  a.svc.stop();
  a = client(server, 'tok_a', 'ua', a.meta, a.provider, { now: () => clock });
  server.messages.length = 0;
  await a.svc.load('c1');
  assert.equal(await again(nine), 'duplicate', 'left by an older version');
  a.svc.stop();
  b.svc.stop();
}

// ---- safety numbers ---------------------------------------------------------------------------------------
{
  const n = await safetyNumber(['k1', 'k2'], ['k3']);
  assert.match(n, /^\d{60}$/);
  assert.equal(
    await safetyNumber(['k3'], ['k2', 'k1', 'k2']),
    n,
    'both people see the same, in whatever order the server lists the devices',
  );
  for (const [mine, theirs] of [
    [['k1'], ['k3']],
    [['k1', 'k2'], ['k4']],
    [['k1', 'k2', 'k5'], ['k3']],
    [['k1'], ['k2', 'k3']],
    [['k1', 'k2'], []],
  ])
    assert.notEqual(await safetyNumber(mine, theirs), n);
}
{
  const server = fakeServer();
  let clock = Date.now();
  const a = client(server, 'tok_a', 'ua', undefined, undefined, { now: () => clock });
  const a2 = client(server, 'tok_a2', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const ida = await a.svc.ensureDevice();
  await a2.svc.ensureDevice();
  const idb = await b.svc.ensureDevice();
  const one = await a.svc.safety('c1');
  assert.deepEqual(
    [one.mine.length, one.theirs.length, one.gone, one.number],
    [2, 1, 0, (await b.svc.safety('c1')).number],
  );
  assert.equal(await a.svc.compared('c1'), undefined);
  await a.svc.compare('c1', one, 'bob');
  assert.deepEqual(await a.svc.compared('c1'), {
    mine: one.mine,
    theirs: one.theirs,
    at: clock,
    name: 'bob',
  });
  await a.svc.send('c1', 'ub', 'hi');
  await a.svc.ingest(server.wire((await b.svc.send('c1', 'ua', 'hello')).id, ida));
  assert.equal(
    (await a.svc.compared('c1'))!.changed,
    undefined,
    'the devices that were compared are no news',
  );
  assert.equal(await a.svc.compared('c2'), undefined);
  assert.equal(await a.svc.compared('constructor'), undefined);

  // a server in the middle gives each of them a key of its own for the other one
  const c = client(server, 'tok_c', 'uc');
  await c.svc.ensureDevice();
  const [ka, kc] = [server.devices[0].keys, server.devices.at(-1)!.keys];
  const [rightA, rightC] = [ka.identityKey, kc.identityKey];
  kc.identityKey = 'evil1';
  const seenByA = (await a.svc.safety('c2')).number;
  kc.identityKey = rightC;
  ka.identityKey = 'evil2';
  const seenByC = (await c.svc.safety('c2')).number;
  assert.notEqual(seenByA, seenByC);
  assert.equal(
    (await a.svc.safety('c1')).number,
    one.number,
    'told a wrong key for itself, a device goes by the one it has',
  );
  ka.identityKey = rightA;
  // and it was there from the first message on, but shows the right keys while they compare
  kc.identityKey = 'evil1';
  await a.svc.send('c2', 'uc', 'hello');
  kc.identityKey = rightC;
  assert.notEqual(
    (await a.svc.safety('c2')).number,
    (await c.svc.safety('c2')).number,
    'the number is about the keys that are used',
  );

  // another device of theirs: nothing goes to it before the user says so
  const b2 = client(server, 'tok_b2', 'ub');
  const idb2 = await b2.svc.ensureDevice();
  const before = server.messages.length;
  const refused = await a.svc.send('c1', 'ub', 'secret').then(
    () => null,
    (e) => e,
  );
  assert.ok(refused instanceof SafetyChangedError);
  assert.equal(refused.userId, 'ub');
  assert.equal(server.messages.length, before);
  assert.equal(await a.provider.identityOf('ub', idb2), null);
  assert.equal((await a.svc.compared('c1'))!.changed, true);
  assert.equal(
    (await client(server, 'tok_a', 'ua', a.meta, a.provider).svc.compared('c1'))!.changed,
    true,
    'also after a restart',
  );
  // compared again, it goes out
  assert.equal(
    (await b.svc.safety('c1')).mine.length,
    2,
    'nothing was compared there, so nothing changed',
  );
  assert.equal(await b.svc.compared('c1'), undefined);
  const two = await a.svc.safety('c1');
  assert.equal(two.theirs.length, 2);
  assert.equal(two.number, (await b2.svc.safety('c1')).number);
  await a.svc.compare('c1', two, 'bob');
  await a.svc.send('c1', 'ub', 'secret');
  assert.ok(server.messages.at(-1)!.envs[idb2] && server.messages.at(-1)!.envs[idb]);
  assert.equal((await a.svc.compared('c1'))!.changed, undefined);
  // one less is no reason to worry, and one more is noticed by looking at the number as well
  server.devices.splice(
    server.devices.findIndex((d) => d.id === idb2),
    1,
  );
  await a.svc.send('c1', 'ub', 'still fine');
  assert.equal((await a.svc.compared('c1'))!.changed, undefined);
  const b3 = client(server, 'tok_b2', 'ub');
  const idb3 = await b3.svc.ensureDevice();
  await a.svc.safety('c1');
  assert.equal((await a.svc.compared('c1'))!.changed, true);
  server.devices.splice(
    server.devices.findIndex((d) => d.id === idb3),
    1,
  );
  await a.svc.compare('c1', await a.svc.safety('c1'), 'bob');
  assert.equal(
    (await a.svc.safety('c1')).gone,
    1,
    'the one that could read the message in between',
  );
  // a key that was compared, but as mine: what I write on my other device would come from bob
  server.devices.push({
    ...server.devices.find((d) => d.userId === 'ua' && d.id !== ida)!,
    id: 'dswap',
    userId: 'ub',
  });
  await assert.rejects(
    a.svc.send('c1', 'ub', 'x'),
    (e: any) => e instanceof SafetyChangedError && e.userId === 'ub',
  );
  server.devices.pop();
  await a.svc.compare('c1', await a.svc.safety('c1'), 'bob');
  // another one of mine, or one that only writes and is on no list
  const a3 = client(server, 'tok_a2', 'ua');
  await a3.svc.ensureDevice();
  await assert.rejects(
    a.svc.send('c1', 'ub', 'x'),
    (e: any) => e instanceof SafetyChangedError && e.userId === 'ua',
  );
  await a.svc.compare('c1', await a.svc.safety('c1'), 'bob');
  await a.svc.ingest(
    server.wire(
      (
        await put(server, 1, 'it is me, bob', ida, {
          from: 'dHidden',
          createdAt: new Date().toISOString(),
        })
      ).id,
      ida,
    ),
  );
  assert.equal((await a.svc.compared('c1'))!.changed, true);
  // the user goes on without
  // one that turns up while they are still comparing is not part of what they looked at
  await a.svc.compare('c1', null);
  const old = await a.svc.safety('c1');
  await a.svc.ingest(
    server.wire(
      (
        await put(server, 2, 'me again', ida, {
          from: 'dHidden2',
          createdAt: new Date().toISOString(),
        })
      ).id,
      ida,
    ),
  );
  await assert.rejects(a.svc.compare('c1', old, 'bob'), /new device/);
  assert.equal(await a.svc.compared('c1'), undefined);
  // a key that changed counts at once, not only when it is accepted
  await a.svc.compare('c1', await a.svc.safety('c1'), 'bob');
  const { decrypt } = a.provider;
  a.provider.decrypt = async () => {
    throw new CryptoError('identity_changed', 'changed', 'iknew');
  };
  assert.equal(
    (await a.svc.ingest(server.wire((await b.svc.send('c1', 'ua', 'new key')).id, ida)))!.status,
    'identity',
  );
  a.provider.decrypt = decrypt;
  assert.equal((await a.svc.compared('c1'))!.changed, true);
  // and one that is accepted before it was compared, with nothing that waits for it
  await a.svc.compare('c1', await a.svc.safety('c1'), 'bob');
  await a.svc.acceptIdentity('ub', 'dHidden2', 'iknew2', 'c1');
  assert.equal((await a.svc.compared('c1'))!.changed, true);
  await a.svc.compare('c1', null);
  assert.equal(await a.svc.compared('c1'), undefined);
  await client(server, 'tok_b2', 'ub').svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'whatever');
  // a server that wants to be rid of a compared number has the device removed: what is left says so, and bob is still who he was
  await a.svc.compare('c1', await a.svc.safety('c1'), 'bob');
  server.devices.splice(
    server.devices.findIndex((d) => d.id === ida),
    1,
  );
  await assert.rejects(a.svc.maintain(), DeviceRemovedError);
  await a.svc.wipeDevice(true);
  await a.svc.wipeDevice(true); // the socket and the hourly look can both hear of it
  assert.ok(![...a.meta.values()].some((v) => v.includes('bob')), 'no names stay');
  const again = client(server, 'tok_a', 'ua', a.meta, a.provider);
  await again.svc.ensureDevice();
  assert.equal((await again.svc.compared('c1'))!.changed, true);
  assert.equal(await again.svc.compared('c2'), undefined);
  assert.equal((await again.svc.send('c1', 'ub', 'it is me again')).text, 'it is me again');
  await client(server, 'tok_b2', 'ub').svc.ensureDevice();
  await assert.rejects(again.svc.send('c1', 'ub', 'secret'), SafetyChangedError);
  await again.svc.compare('c1', null);
  assert.equal(
    await client(server, 'tok_a', 'ua', a.meta, a.provider).svc.compared('c1'),
    undefined,
    'it is not brought back',
  );
  // removed by the user: nothing stays
  await again.svc.compare('c1', await again.svc.safety('c1'), 'bob');
  await again.svc.wipeDevice();
  assert.equal(a.meta.size, 0);
  const ida4 = await client(server, 'tok_a', 'ua', a.meta, a.provider).svc.ensureDevice();
  // nobody to compare with
  server.devices.splice(
    0,
    server.devices.length,
    server.devices.find((d) => d.id === ida4)!,
  );
  await assert.rejects(
    client(server, 'tok_a', 'ua', a.meta, a.provider).svc.safety('c1'),
    NoPeerDevicesError,
  );
}

// ---- the device id is kept twice --------------------------------------------------------------------------
{
  const server = fakeServer();
  const provider = fakeProvider();
  const meta = new Map<string, string>();
  let wipes = 0;
  const { wipe } = provider;
  provider.wipe = async () => {
    wipes++;
    return wipe();
  };
  const start = async () => {
    const c = client(server, 'tok_a', 'ua', meta, provider);
    return [await c.svc.ensureDevice(), c] as const;
  };
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const [id, a] = await start();
  await a.svc.send('c1', 'ub', 'years of history');
  meta.clear();
  let [again, c] = await start();
  assert.deepEqual(
    [again, wipes, meta.get('dm-device:ua')],
    [id, 0, id],
    'localStorage was cleared: nothing is lost, and it is filled in again',
  );
  assert.deepEqual(await story(c), ['years of history']);
  // an install from before the second copy
  await provider.vaultDelete('device-id');
  await start();
  assert.equal(await provider.vaultGet('device-id'), id);
  // they differ: the one beside the keys belongs to them
  meta.set('dm-device:ua', 'dOther');
  [again] = await start();
  assert.deepEqual([again, meta.get('dm-device:ua'), wipes], [id, id, 0]);
  // the copy can't be read right now: use the other one and leave it alone, and with none at all don't mistake it for a first run
  const get = provider.vaultGet;
  provider.vaultGet = async (n) => {
    if (n === 'device-id') throw new CryptoError('io', 'locked');
    return get(n);
  };
  meta.set('dm-device:ua', 'dOther');
  [again] = await start();
  assert.deepEqual([again, await get('device-id')], ['dOther', id]);
  meta.clear();
  await assert.rejects(start(), /locked/);
  assert.equal(wipes, 0);
  provider.vaultGet = get;
  // the server has forgotten the device: that is for `maintain` to say
  server.devices.splice(
    server.devices.findIndex((d) => d.id === id),
    1,
  );
  [again, c] = await start();
  assert.equal(again, id);
  await assert.rejects(c.svc.maintain(), DeviceRemovedError);
  assert.equal(wipes, 0);
  // no id anywhere: the first run was cut short, start over
  meta.clear();
  await provider.vaultDelete('device-id');
  [again] = await start();
  assert.notEqual(again, id);
  assert.equal(wipes, 1);
  assert.deepEqual(
    [meta.get('dm-device:ua'), await provider.vaultGet('device-id')],
    [again, again],
  );
}

// ---- trouble with the key store while reading ----------------------------------------------------------------
// one message can't be read right now: the others are, it is not written off, and it comes in its place next time
for (const code of ['io', 'not_open'] as const) {
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  for (const [i, t] of ['one', 'two', 'three'].entries()) await put(server, i, t, ida);
  for (let i = 3; i < 63; i++) await put(server, i, 'later', ida); // more than one page, so the next load has to go back that far again
  const real = a.provider.decrypt;
  let n = 0;
  a.provider.decrypt = async (...x) => {
    if (++n === 2) throw new CryptoError(code, 'Access is denied. (os error 5)');
    return real(...x);
  };
  const r = await a.svc.load('c1');
  assert.deepEqual(
    [r.messages.map((m) => m.text).slice(0, 3), r.failed],
    [['one', 'three', 'later'], true],
  );
  const next = await a.svc.load('c1');
  assert.deepEqual(
    [next.messages.map((m) => m.text).slice(0, 4), next.failed],
    [['one', 'two', 'three', 'later'], false],
  );
  // nobody can say yet who the other person is: the same
  const { c1 } = server.channels;
  const b = client(server, 'tok_a2', 'ua');
  const idb = await b.svc.ensureDevice();
  for (const m of server.messages) m.envs[idb] = { ...m.envs[ida], deviceId: idb };
  delete server.channels.c1;
  assert.equal((await b.svc.load('c1')).messages.length, 0);
  server.channels.c1 = c1;
  assert.equal((await b.svc.load('c1')).messages.length, 63);
}
// read, but the vault does not take it. The provider only repeats the last message, so nothing else is read before it is stored
for (const how of [
  'the vault comes back',
  'the app was closed',
  'the app was closed in between',
] as const) {
  const server = fakeServer();
  let a = client(server, 'tok_a', 'ua');
  const from = await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'hi');
  const [one, two] = [
    await put(server, 1, 'one', ida, { from }),
    await put(server, 2, 'two', ida, { from }),
  ].map((m) => server.wire(m.id, ida));
  const { vaultPut } = a.provider;
  a.provider.vaultPut = async (n, v) => {
    if (n.startsWith('dm-c1')) throw new CryptoError('io', 'disk full');
    return vaultPut(n, v);
  };
  await assert.rejects(a.svc.ingest(one), /disk full/);
  if (how !== 'the app was closed in between') await assert.rejects(a.svc.ingest(two), /disk full/);
  a.provider.vaultPut = vaultPut;
  if (how !== 'the vault comes back') {
    a = client(server, 'tok_a', 'ua', a.meta, a.provider);
    await a.svc.ensureDevice();
  }
  assert.equal(text(await a.svc.ingest(two)), 'two');
  assert.deepEqual(await story(a), ['one', 'two', 'hi'], how);
  assert.equal(text(await a.svc.ingest(one)), 'one', 'whoever asked for it still hears about it');
  assert.equal(await a.svc.ingest(one), null);
}
// the message that could not be stored came from a device that is gone when I answer: forgetting it takes the only copy of the text
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  const idb = await b.svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'hi');
  const w = server.wire((await b.svc.send('c1', 'ua', 'only copy')).id, ida);
  const { vaultPut } = a.provider;
  a.provider.vaultPut = async (n, v) => {
    if (n.startsWith('dm-c1')) throw new CryptoError('io', 'disk full');
    return vaultPut(n, v);
  };
  await assert.rejects(a.svc.ingest(w), /disk full/);
  a.provider.vaultPut = vaultPut;
  await client(server, 'tok_b2', 'ub').svc.ensureDevice();
  server.devices.splice(
    server.devices.findIndex((d) => d.id === idb),
    1,
  );
  await a.svc.send('c1', 'ub', 'answer');
  assert.ok((await a.svc.load('c1')).messages.some((m) => m.text === 'only copy'));
}
// a message that brings the app down must not do so at every start
{
  const server = fakeServer();
  let a = client(server, 'tok_a', 'ua');
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  const [bomb, fine] = [await put(server, 1, 'bomb', ida), await put(server, 2, 'fine', ida)].map(
    (m) => server.wire(m.id, ida),
  );
  const real = a.provider.decrypt;
  let tries = 0;
  const inside = b64enc(unwrapBody(bomb.ciphertext.body).signalMessage);
  a.provider.decrypt = (...x) =>
    b64enc(x[3]) === inside ? (tries++, new Promise<never>(() => {})) : real(...x); // the app is gone
  const restart = async () => {
    a = client(server, 'tok_a', 'ua', a.meta, a.provider);
    await a.svc.ensureDevice();
  };
  void a.svc.ingest(bomb);
  await until(() => tries === 1);
  await restart();
  void a.svc.ingest(fine);
  await until(() => tries === 2);
  assert.equal(tries, 2, 'one more try');
  await restart();
  assert.equal(text(await a.svc.ingest(fine)), 'fine');
  assert.equal(tries, 2);
  // the history still has it, and every start looks there
  for (let i = 0; i < 3; i++) {
    await restart();
    assert.deepEqual(
      (await a.svc.load('c1')).messages.map((m) => [m.status, m.text]),
      [
        ['undecryptable', ''],
        ['ok', 'fine'],
      ],
    );
  }
  assert.equal(tries, 2);
}

// ---- expired messages leave the disk ---------------------------------------------------------------------------
{
  const server = fakeServer();
  let clock = Date.now();
  const a = client(server, 'tok_a', 'ua', undefined, undefined, { now: () => clock });
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  const disk = async () =>
    `${await a.provider.vaultGet('dm-c1')} ${await a.provider.vaultGet('dm-c1-last')}`;
  const soon = { expiresAt: new Date(clock + 60_000).toISOString() };
  await put(server, 1, 'stays', ida);
  await put(server, 2, 'burn one', ida, soon);
  await put(server, 3, 'burn two', ida, { expiresAt: new Date(clock + 120_000).toISOString() });
  await a.svc.load('c1');
  assert.match(await disk(), /burn one.*burn two/);
  clock += 61_000;
  server.messages.splice(1, 1);
  await a.svc.ingest(server.wire((await put(server, 4, 'written later', ida)).id, ida));
  assert.doesNotMatch(await disk(), /burn one/, 'gone with the next write');
  await a.svc.deleted('c1', 'm10004');
  assert.match(await disk(), /burn two.*burn two/);
  clock += 60_000;
  server.messages.length = 0;
  assert.equal((await a.svc.last('c1'))?.text, 'stays');
  assert.doesNotMatch(
    await disk(),
    /burn/,
    'the list shows it no more, and the disk does not have it',
  );
  await put(server, 5, 'burn three', ida, { expiresAt: new Date(clock + 60_000).toISOString() });
  await a.svc.load('c1');
  clock += 61_000;
  server.messages.length = 0;
  // only the server says how long a message lasts, so it could make any of them vanish: they leave a line, and one is enough for many
  assert.deepEqual(
    (await a.svc.load('c1')).messages.map((m) => [m.status, m.text]),
    [
      ['ok', 'stays'],
      ['expired', ''],
      ['deleted', ''],
      ['expired', ''],
    ],
  );
  assert.doesNotMatch(await disk(), /burn/, 'nor after opening the chat');
  assert.equal((await a.svc.last('c1'))?.text, 'stays', 'which is no message');
}

// ---- and the screen, when their time is up ----------------------------------------------------------------------
{
  const { mock } = await import('node:test');
  mock.timers.enable({ apis: ['setTimeout'] });
  const server = fakeServer();
  let clock = Date.now();
  const told: [string, string[]][] = [];
  const a = client(server, 'tok_a', 'ua', undefined, undefined, {
    now: () => clock,
    onExpired: (id, l) => told.push([id, l.map((m) => m.text || m.status)]),
  });
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  const pass = async (ms: number) => {
    clock += ms;
    mock.timers.tick(ms);
    await settle();
  };
  const at = (ms: number) => ({ expiresAt: new Date(clock + ms).toISOString() });
  await put(server, 1, 'stays', ida);
  await put(server, 2, 'burn one', ida, at(5_000));
  await put(server, 3, 'burn two', ida, at(3600_000));
  await a.svc.load('c1');
  await pass(4_999);
  assert.deepEqual(told, []);
  await pass(1);
  assert.deepEqual(
    told,
    [['c1', ['stays', 'expired', 'burn two']]],
    'at its second, with nobody asking',
  );
  assert.doesNotMatch(`${await a.provider.vaultGet('dm-c1')}`, /burn one/);
  clock += 2 * 3600_000;
  mock.timers.tick(15_000);
  await settle(); // the timer stood still while the computer slept
  assert.deepEqual(told.slice(1), [['c1', ['stays', 'expired']]]);
  assert.doesNotMatch(
    `${await a.provider.vaultGet('dm-c1')} ${await a.provider.vaultGet('dm-c1-last')}`,
    /burn/,
  );
  mock.timers.reset();
}

// ---- a conversation has no silent holes ----------------------------------------------------------------------------
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  const numbers = (r: { messages: LocalMessage[] }) => r.messages.map((m) => Number(m.text));
  const upTo = (n: number, from = 1) =>
    Array.from({ length: n - from + 1 }, (_, i) => from + i).filter((i) => !mine.has(i));
  // `every`: of so many messages one is for this device, the others I wrote elsewhere before it existed
  let last = 0;
  const mine = new Set<number>();
  const arrive = async (n: number, every = 1) => {
    while (n--)
      if (++last % every) {
        mine.add(last);
        await put(server, last, 'mine', 'dOther', { authorId: 'ua' });
      } else await put(server, last, String(last), ida);
  };
  const pages = () => server.log.filter((l) => l === 'GET /direct/c1/messages').length;
  const order: string[] = [];
  const { decrypt } = a.provider;
  a.provider.decrypt = async (...x) => {
    const r = await decrypt(...x);
    order.push(open(r).text);
    return r;
  };
  await arrive(20);
  await a.svc.load('c1');
  await arrive(80);
  let r = await a.svc.load('c1');
  assert.deepEqual(numbers(r), upTo(100), 'more than a page while the app was closed');
  assert.equal(r.hasMore, false);
  assert.deepEqual(order, upTo(100).map(String), 'read oldest first, as the ratchet moves');
  // one that was pushed says nothing about the ones before it
  await arrive(70);
  await a.svc.ingest(server.wire(server.messages.at(-1)!.id, ida));
  assert.deepEqual(numbers(await a.svc.load('c1')), upTo(170));
  let before = pages();
  await a.svc.load('c1');
  assert.equal(pages() - before, 1, 'one look when nothing is missing');
  // a page in the middle does not come: what did is shown, and the hole is named and can be filled
  await arrive(120);
  const real = a.api.history;
  let n = 0;
  a.api.history = async (...x) => {
    if (++n === 2) throw new ApiError(429, 'Too Many Requests');
    return real(...x);
  };
  r = await a.svc.load('c1');
  a.api.history = real;
  assert.deepEqual(numbers(r), [...upTo(170), ...upTo(290, 241)]);
  assert.equal(r.hasMore, true);
  assert.equal(r.since, r.messages.find((m) => m.text === '241')!.createdAt);
  r = await a.svc.load('c1', { earlier: true });
  assert.deepEqual([numbers(r), r.hasMore, r.since], [upTo(290), false, undefined]);
  // too many for one go: the next ones go on where it stopped, also after a restart
  await arrive(2100, 20);
  before = pages();
  r = await a.svc.load('c1');
  assert.equal(pages() - before, 10);
  assert.equal(r.hasMore, true);
  assert.deepEqual(numbers(r), [...upTo(290), ...upTo(2390, 2390 - 949)]);
  await arrive(10);
  const next = client(server, 'tok_a', 'ua', a.meta, a.provider);
  r = await next.svc.load('c1');
  assert.deepEqual(numbers(r), [...upTo(290), ...upTo(2400, 2390 - 949 - 900)]);
  assert.equal(r.hasMore, true);
  while (r.hasMore) r = await next.svc.load('c1', { earlier: true });
  assert.deepEqual(numbers(r), upTo(2400));
  assert.deepEqual(
    numbers(await next.svc.load('c1', { earlier: true })),
    upTo(2400),
    'nothing earlier: just a load',
  );
}
// a new device: back to where nothing is for it, however much I wrote myself; what is older does not concern it
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  for (let i = 0; i < 300; i++) await put(server, i, 'before my time', 'dOld');
  await put(server, 300, 'for me', ida);
  for (let i = 301; i < 380; i++) await put(server, i, 'mine', 'dOther', { authorId: 'ua' });
  const r = await a.svc.load('c1');
  assert.deepEqual([r.messages.map((m) => m.text), r.hasMore], [['for me'], false]);
  assert.equal(server.log.filter((l) => l === 'GET /direct/c1/messages').length, 2);
}

// ---- a key store that can't be opened can still be removed ------------------------------------------------------------
{
  const server = fakeServer();
  const meta = new Map<string, string>();
  const setup = async () => {
    const p = fakeProvider();
    const a = client(server, 'tok_a', 'ua', meta, p);
    const id = await a.svc.ensureDevice();
    p.open = async () => {
      throw new CryptoError('wrong_key', 'could not decrypt the local store');
    };
    p.vaultGet = async () => {
      throw new CryptoError('not_open', 'the device store is not open');
    };
    const failed = client(server, 'tok_a', 'ua', meta, p);
    await assert.rejects(failed.svc.ensureDevice(), /could not decrypt/);
    return { p, id, failed: failed.svc };
  };
  const has = (id: string) => server.devices.some((d) => d.id === id);
  let { p, id, failed } = await setup();
  let wipes = 0;
  p.wipe = async () => void wipes++;
  await failed.wipeDevice();
  assert.deepEqual([has(id), wipes, meta.size], [false, 1, 0]);
  ({ p, id, failed } = await setup());
  server.devices.length = 0;
  p.wipe = async () => void wipes++;
  await failed.wipeDevice();
  assert.deepEqual([wipes, meta.size], [2, 0], 'the server did not have it any more');
  // offline: the keys go all the same, and the caller hears that the server still lists the device
  ({ p, id, failed } = await setup());
  p.wipe = async () => void wipes++;
  server.lose.remove = 1;
  await assert.rejects(failed.wipeDevice(), (e: any) => e instanceof ApiError && e.status === 0);
  assert.deepEqual([has(id), wipes, meta.size], [true, 3, 0]);
  // the files are in use: nothing is forgotten, so it can be tried again
  ({ p, id, failed } = await setup());
  p.wipe = async () => {
    throw new CryptoError('io', 'in use');
  };
  await assert.rejects(failed.wipeDevice(), /in use/);
  assert.equal(meta.get('dm-device:ua'), id);
  p.wipe = async () => void wipes++;
  await failed.wipeDevice();
  assert.deepEqual([wipes, meta.size], [4, 0]);
}

// ---- sending: people who set up later, a full disk, and prekeys --------------------------------------------
// someone without a device today may have one tomorrow
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await a.svc.ensureDevice();
  await assert.rejects(a.svc.send('c1', 'ub', 'hi'), NoPeerDevicesError);
  const b = client(server, 'tok_b', 'ub');
  await b.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'hi');
  assert.deepEqual(await story(a), ['hi'], 'and their first device is no news');
}
// the server took the message but this device could not store it: a retry must find it, not send it again
for (const broken of ['dm-c1', 'dm-c1-last']) {
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  const b = client(server, 'tok_b', 'ub');
  await a.svc.ensureDevice();
  await b.svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'one');
  const put = a.provider.vaultPut;
  a.provider.vaultPut = async (n, v) => {
    if (n === broken && server.messages.length > 1) throw new CryptoError('io', 'disk full');
    return put(n, v);
  };
  let e = await a.svc.send('c1', 'ub', 'two').then(
    () => null,
    (x) => x,
  );
  assert.ok(e instanceof SendUncertainError, `${broken}: carries the attempt`);
  assert.match(e.message, /disk full/);
  e = await a.svc.send('c1', 'ub', 'two', { attempt: e.attempt }).then(
    () => null,
    (x) => x,
  );
  assert.ok(e instanceof SendUncertainError, 'still full');
  a.provider.vaultPut = put;
  assert.equal(
    (await a.svc.send('c1', 'ub', 'two', { attempt: e.attempt })).id,
    server.messages[1].id,
  );
  assert.equal(server.messages.length, 2, 'sent once');
  assert.deepEqual(await story(a), ['one', 'two']);
  assert.equal((await a.svc.last('c1'))?.text, 'two');
}
// the app is closed (or killed) while a message is on its way: it is looked for at the next start, and never sent again by itself
{
  const server = fakeServer();
  const from = await client(server, 'tok_b', 'ub').svc.ensureDevice();
  let a = client(server, 'tok_a', 'ua');
  const ida = await a.svc.ensureDevice();
  const restart = async () => {
    a = client(server, 'tok_a', 'ua', a.meta, a.provider);
    await a.svc.ensureDevice();
    return a.svc.unsent();
  };
  const at = '2026-01-01T00:00:00.000Z';
  const never = () => new Promise<never>(() => {});
  await a.svc.send('c1', 'ub', 'hi');
  assert.deepEqual(await restart(), [], 'a message that arrived is not kept');
  // the server has it, the answer never came. Newer messages are in the log before anybody looks for it
  const post = a.api.send;
  a.api.send = async (...x) => {
    await post(...x);
    return never();
  };
  void a.svc.send('c1', 'ub', 'stored', { key: 'k1', at });
  await until(() => server.messages.length === 2);
  assert.equal(server.messages.length, 2);
  for (let i = 0; i < 130; i++)
    await put(server, i, 'newer', ida, {
      from,
      createdAt: new Date(Date.now() + 3600_000 + i * 1000).toISOString(),
    });
  a = client(server, 'tok_a', 'ua', a.meta, a.provider);
  await a.svc.load('c1');
  server.lose.history = 1;
  const [unsure] = await a.svc.unsent();
  assert.deepEqual([unsure.held.key, unsure.sent], ['k1', undefined], 'nobody can say: it is kept');
  const [found] = await a.svc.unsent();
  assert.deepEqual(
    [found.held.key, found.held.at, found.sent?.id, found.sent?.text],
    ['k1', at, server.messages[1].id, 'stored'],
  );
  assert.deepEqual(
    (await story(a)).slice(0, 3),
    ['hi', 'stored', 'newer'],
    'it stands where it belongs',
  );
  assert.deepEqual(await restart(), []);
  assert.equal(server.messages.length, 132);
  // it never got there: still mine to send, with one that had to wait behind it
  a.api.send = never;
  void a.svc.send('c1', 'ub', 'lost', { key: 'k2', at });
  await a.svc.hold({ key: 'k3', channelId: 'c1', text: 'queued', at });
  await until(async () => (await a.provider.vaultGet('unsent-messages'))?.includes('"k2"'));
  assert.deepEqual(await a.svc.unsent(), [], 'not while this run is still sending them');
  for (let i = 0; i < 2; i++)
    assert.deepEqual(
      (await restart())
        .map((x) => [x.held.key, x.held.channelId, x.held.text, !!x.held.attempt, x.sent])
        .sort(),
      [
        ['k2', 'c1', 'lost', true, undefined],
        ['k3', 'c1', 'queued', false, undefined],
      ],
    );
  assert.equal(server.messages.length, 132, 'nothing is sent by itself');
  const k2 = (await a.svc.unsent()).find((x) => x.held.key === 'k2')!;
  await a.svc.send('c1', 'ub', 'lost', { key: 'k2', at, attempt: k2.held.attempt });
  await a.svc.release('k3');
  assert.equal(server.messages.length, 133);
  assert.deepEqual(await restart(), []);
  // stored here, but the app was closed before the note was gone
  const { vaultPut } = a.provider;
  a.provider.vaultPut = async (n, v) => {
    if (n === 'unsent-messages' && server.messages.length === 134)
      throw new CryptoError('io', 'locked');
    return vaultPut(n, v);
  };
  await a.svc.send('c1', 'ub', 'twice?');
  a.provider.vaultPut = vaultPut;
  const [again] = await restart();
  assert.equal(again.sent?.text, 'twice?');
  assert.equal((await story(a)).filter((x) => x === 'twice?').length, 1);
  assert.deepEqual(await restart(), []);
  // it can't be written down: then it is not sent either
  a.provider.vaultPut = async (n, v) => {
    if (n === 'unsent-messages') throw new CryptoError('io', 'disk full');
    return vaultPut(n, v);
  };
  await assert.rejects(a.svc.send('c1', 'ub', 'no'), /disk full/);
  assert.equal(server.messages.length, 134);
}
// several devices without a session: one look at their keys, because each look uses up a prekey of every device
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await a.svc.ensureDevice();
  for (let i = 0; i < 3; i++) await client(server, 'tok_b', 'ub').svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'one');
  for (const d of server.devices.slice(1)) await a.provider.forgetDevice('ub', d.id);
  server.log.length = 0;
  await a.svc.send('c1', 'ub', 'two');
  assert.equal(server.log.filter((l) => l === 'GET /users/ub/keys').length, 1);
}

// ---- keeping prekeys stocked -----------------------------------------------------------------------------
// one-time prekeys that were refused go out again; ones that may have arrived do not, each may be handed out once only
{
  const server = fakeServer();
  const b = client(server, 'tok_b', 'ub');
  await b.svc.ensureDevice();
  const dev = server.devices[0];
  let made = 0;
  const sent: number[] = [];
  b.provider.replenish = async () => ({ oneTimePreKeys: [{ id: ++made, publicKey: 'o' }] });
  const put = b.api.putKeys;
  b.api.putKeys = (id, body) => {
    sent.push(body.oneTimePreKeys![0].id);
    return put(id, body);
  };
  dev.otk = 20;
  server.lose.keys = 2;
  await assert.rejects(b.svc.maintain(), ApiError);
  dev.otk = 15;
  await assert.rejects(b.svc.maintain(), ApiError);
  await b.svc.maintain();
  assert.deepEqual([sent, made], [[1, 1, 1], 1]);
  dev.otk = 0;
  server.lose.keysAfter = 1;
  await assert.rejects(b.svc.maintain(), ApiError);
  assert.equal(dev.otk, 1, 'this one did arrive');
  await b.svc.maintain();
  assert.deepEqual(sent, [1, 1, 1, 2, 3]);
}
{
  const server = fakeServer();
  const b = client(server, 'tok_b', 'ub');
  const id = await b.svc.ensureDevice();
  const lists = () => server.log.filter((l) => l === 'GET /devices').length;
  await Promise.all([b.svc.maintain(), b.svc.maintain()]);
  assert.equal(lists(), 1, 'never two at a time');
  await b.svc.maintain();
  assert.equal(lists(), 2);
  // a refused rotation is tried again with the same key: every new one drops the oldest, and the server still hands that one out
  let made = 0;
  b.provider.rotateSigned = async () => ({
    signedPreKey: { id: 100 + ++made, publicKey: 'n', signature: 's' },
  });
  b.meta.set('dm-rotated:ub', '0');
  server.lose.keys = 2;
  await assert.rejects(b.svc.maintain(), ApiError);
  await assert.rejects(b.svc.maintain(), ApiError);
  await b.svc.maintain();
  assert.equal(made, 1);
  assert.ok(server.log.includes(`PUT /devices/${id}/keys`));
  assert.notEqual(b.meta.get('dm-rotated:ub'), '0');
  b.meta.set('dm-rotated:ub', '0');
  await b.svc.maintain();
  assert.equal(made, 2, 'the next week gets a new one');
  b.meta.set('dm-rotated:ub', '0');
  server.lose.keys = 1;
  await assert.rejects(b.svc.maintain(), ApiError);
  const next = client(server, 'tok_b', 'ub', b.meta, b.provider);
  await next.svc.maintain();
  assert.equal(made, 3, 'also when the app was closed in between');
  assert.equal(server.devices[0].keys.signedPreKey.id, 103);
  b.meta.set('dm-rotated:ub', '0');
  await next.svc.maintain();
  assert.equal(made, 4);
}

// a session that was never answered runs out, and the device it was with is gone by then
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  await a.svc.ensureDevice();
  const gone = await client(server, 'tok_b2', 'ub').svc.ensureDevice();
  await a.svc.send('c1', 'ub', 'hi');
  server.devices.splice(
    server.devices.findIndex((d) => d.id === gone),
    1,
  );
  await a.provider.forgetDevice('ub', gone);
  assert.equal((await a.svc.send('c1', 'ub', 'still there?')).text, 'still there?');
  await a.provider.forgetDevice('ub', server.devices.shift()!.id);
  await assert.rejects(a.svc.send('c1', 'ub', 'anybody?'), NoPeerDevicesError);
}

// a first message is locked to the signed prekey it was written with, and only three of those are kept: read them all before the oldest goes
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  const old = String(Date.now() - 8 * 86400_000);
  const due = () => a.meta.set('dm-rotated:ua', old);
  const rotated = () => a.meta.get('dm-rotated:ua') !== old;
  const did: string[] = [];
  const real = { ...a.provider };
  const { history, putKeys } = a.api;
  const sent: any[] = [];
  a.api.putKeys = (id, body) => {
    sent.push(body);
    return putKeys(id, body);
  };
  a.provider.decrypt = async (...x) => {
    did.push('read');
    return real.decrypt(...x);
  };
  a.provider.rotateSigned = async () => {
    did.push('rotate');
    return real.rotateSigned();
  };
  await put(server, 1, 'from a chat nobody opens', ida);
  await put(server, 2, 'and another', ida, { channelId: 'c2', authorId: 'uc' });
  due();
  await a.svc.maintain();
  assert.deepEqual(did, ['read', 'read', 'rotate']);
  assert.deepEqual(
    [await story(a), await story(a, 'c2')],
    [['from a chat nobody opens'], ['and another']],
  );
  assert.deepEqual(
    sent,
    [
      {
        signedPreKey: { id: 9, publicKey: 'n', signature: 's' },
        kyberPreKey: { id: 10, publicKey: 'k2', signature: 's' },
      },
    ],
    'both keys, in one request',
  );
  // one conversation that fails does not keep the keys from being replaced
  a.api.history = async (c, x) => {
    if (c === 'c1') throw new ApiError(500, 'broken');
    return history(c, x);
  };
  due();
  await a.svc.maintain();
  assert.ok(rotated());
  // offline, or asked too often: not yet, and the next run goes on where this one stopped
  const looked: string[] = [];
  let down = true;
  a.api.history = async (c, x) => {
    looked.push(c);
    if (c === 'c2' && down) throw new ApiError(429, 'Too Many Requests');
    return history(c, x);
  };
  due();
  await assert.rejects(a.svc.maintain(), ApiError);
  assert.ok(!rotated());
  down = false;
  await a.svc.maintain();
  assert.ok(rotated());
  assert.deepEqual(looked.sort(), ['c1', 'c2', 'c2']);
  a.api.history = history;
  server.lose.list = 1;
  due();
  await assert.rejects(a.svc.maintain(), ApiError);
  assert.ok(!rotated(), 'nor without the list');
  // many conversations: so many a minute, or opening a chat would be refused for asking too often
  const { mock } = await import('node:test');
  mock.timers.enable({ apis: ['setTimeout'] });
  const later = async () => {
    for (let i = 0; i < 400; i++) await new Promise((r) => setImmediate(r));
  };
  for (let i = 0; i < 45; i++) server.channels['c9' + i] = ['ua', 'ub'];
  const reads = () => server.log.filter((l) => l.endsWith('/messages')).length;
  server.log.length = 0;
  const slow = a.svc.maintain();
  await later();
  assert.equal(reads(), 30);
  assert.ok(!rotated());
  mock.timers.tick(60_000);
  await slow;
  assert.equal(reads(), 47);
  assert.ok(rotated());
  // and none once the account is gone from here
  server.log.length = 0;
  const cut = assert.rejects(a.svc.readAll(), /Stopped/);
  await later();
  a.svc.stop();
  await cut;
  mock.timers.tick(600_000);
  await later();
  assert.equal(reads(), 30);
  await assert.rejects(a.svc.readAll(), /Stopped/);
  assert.equal(reads(), 30);
  mock.timers.reset();
}
// what was sent while nothing was pushed: everybody who wrote is found, new people first, then the newest
{
  const server = fakeServer();
  const got: string[][] = [];
  const looked: string[] = [];
  const count = (c: string) => looked.filter((x) => x === c).length;
  const a = client(server, 'tok_a', 'ua', undefined, undefined, {
    onRead: (l) => got.push(l.map((m) => `${m.channelId} ${m.text}`)),
  });
  const ida = await a.svc.ensureDevice();
  for (const [i, c] of ['c4', 'c5', 'c6'].entries()) {
    server.channels[c] = ['ua', 'u' + c];
    if (i < 2)
      await a.svc.ingest(
        server.wire(
          (await put(server, i, 'old', ida, { channelId: c, authorId: 'u' + c })).id,
          ida,
        ),
      );
  }
  delete server.channels.c1;
  delete server.channels.c2;
  const { history } = a.api;
  a.api.history = async (c, x) => {
    looked.push(c);
    if (c === 'c5') throw new ApiError(500, 'broken');
    return history(c, x);
  };
  await put(server, 10, 'one', ida, { channelId: 'c4', authorId: 'uc4' });
  await put(server, 11, 'two', ida, { channelId: 'c4', authorId: 'uc4' });
  await put(server, 12, 'new here', ida, { channelId: 'c6', authorId: 'uc6' });
  await a.svc.readAll();
  assert.deepEqual(looked, ['c6', 'c5', 'c4'], 'one that fails does not stop the others');
  assert.deepEqual(got, [['c6 new here'], ['c4 one', 'c4 two']]);
  // asked again while it runs (the socket opened just now): the ones it had read already are read again
  a.api.history = async (c, x) => {
    looked.push(c);
    if (looked.length === 2) void a.svc.readAll();
    return history(c, x);
  };
  looked.length = 0;
  got.length = 0;
  await a.svc.readAll();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([count('c6'), count('c4')], [2, 2]);
  assert.ok(count('c5') <= 2);
  assert.deepEqual(got, []);
}

// a server that lies about its answers: an error that says so, and never a wait without an end or keys thrown away
{
  const server = fakeServer();
  const a = client(server, 'tok_a', 'ua');
  await client(server, 'tok_b', 'ub').svc.ensureDevice();
  const ida = await a.svc.ensureDevice();
  let answer: (path: string, n: number) => unknown;
  let asked = 0;
  const real = server.fetch;
  const lying = dmApi({
    fetch: (async (url: string, init: RequestInit) => {
      const said = answer(new URL(url).pathname, ++asked);
      return said === real ? real(url, init) : new Response(JSON.stringify(said), { status: 200 });
    }) as typeof fetch,
    token: () => 'tok_a',
    url: (p) => 'https://x.test/v1' + p,
    deviceId: () => ida,
  });
  const unexpected = { name: 'ApiError', message: 'The answer could not be read. Try again.' };
  for (const bad of [
    null,
    5,
    'x',
    {},
    { messages: null },
    { messages: 'x' },
    { devices: {} },
    { devices: [null] },
    { devices: [{ id: 5 }] },
  ]) {
    answer = () => bad;
    await assert.rejects(lying.history('c1'), unexpected);
    await assert.rejects(
      lying.listDevices(),
      unexpected,
      'and not an empty list, which wipes the keys',
    );
    await assert.rejects(lying.openDirect('ub'), unexpected);
    await assert.rejects(lying.registerDevice('x', {} as any), unexpected);
    await assert.rejects(lying.send('c1', { envelopes: [], commitment: '' }), unexpected);
    assert.deepEqual(
      [await lying.listDirect(), await lying.userKeys('ub'), await lying.user('ub')],
      [[], [], undefined],
      JSON.stringify(bad),
    );
  }
  const good = {
    id: 'm1',
    channelId: 'c1',
    author: { id: 'ub', username: 'ub' },
    createdAt: '2026-01-01T00:00:00Z',
  };
  answer = () => ({
    hasMore: false,
    messages: [
      null,
      { ...good, id: 'm0', author: null },
      good,
      { ...good, id: 'm2', createdAt: 'never' },
      good,
    ],
  });
  assert.deepEqual(
    (await lying.history('c1')).messages.map((m) => m.id),
    ['m1'],
    'one broken message leaves the others',
  );
  answer = () => ({ ...good, createdAt: 'never' });
  await assert.rejects(lying.send('c1', { envelopes: [], commitment: '' }), unexpected);

  // more and more messages, or none at all with more to come
  const { history } = a.api;
  a.api.history = lying.history;
  answer = () => ({ hasMore: true, messages: [] });
  assert.deepEqual((await a.svc.load('c1')).messages, []);
  a.api.history = history;
  server.lose.next = 1;
  const lost: any = await a.svc.send('c1', 'ub', 'lost').catch((e) => e);
  assert.ok(lost instanceof SendUncertainError);
  a.api.history = lying.history;
  asked = 0;
  answer = (_, n) => {
    if (n > 2000) throw new Error('it goes on for ever');
    return {
      hasMore: true,
      messages: [{ ...good, id: `x${n}`, createdAt: '2100-01-01T00:00:00Z' }],
    };
  };
  await assert.rejects(
    a.svc.send('c1', 'ub', 'lost', { attempt: lost.attempt }),
    (e: any) => e instanceof SendUncertainError && /Could not find out/.test(e.message),
  );
}

// the store: the schedule, and what the server's frames can do to a line
{
  (globalThis as any).$state = (v: unknown) => v; // store.svelte.ts is not compiled here
  const kept = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  const server = fakeServer();
  const other = client(server, 'tok_b', 'ub');
  await other.svc.ensureDevice();
  (globalThis as any).__DELTA_E2E__ = true;
  const wiped: string[] = [];
  let gate = Promise.resolve(); // holds up a start
  const install = () => {
    const p = fakeProvider();
    let account = '';
    const { open, wipe } = p;
    p.open = async (a) => {
      account = a;
      await gate;
      return open(a);
    };
    p.wipe = async () => {
      wiped.push(account);
      return wipe();
    };
    (globalThis as any).__deltaTestCrypto = p;
  };
  let token = 'tok_a';
  (globalThis as any).fetch = async (url: string, init: RequestInit) =>
    url.includes('/auth/')
      ? new Response(
          JSON.stringify({ accessToken: token, expiresIn: 600, refreshToken: 'r', sessionId: 's' }),
        )
      : server.fetch(url, init);
  const { mock } = await import('node:test');
  const { get } = await import('svelte/store');
  mock.timers.enable({ apis: ['setInterval'] });
  const session = await import('../src/lib/api/session.ts');
  const { currentUser } = await import('../src/lib/store.svelte.ts');
  const { attend, noteHello, noteRead, unread } = await import('../src/lib/api/unread.ts');
  const store = await import('../src/lib/dm/store.ts');
  const lists = () => server.log.filter((l) => l === 'GET /devices').length;
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const HOUR = 3600_000;
  const signIn = async (t: string, id: string) => {
    token = t;
    assert.ok((await session.signIn('login', { username: id, password: 'x' })).ok);
    currentUser.set({ id } as any);
  };
  const start = async (t: string, id: string) => {
    await signIn(t, id);
    return (await store.startDm())!;
  };

  install();
  const a = await start('tok_a', 'ua');
  await settle();
  assert.equal(lists(), 1, 'at start');
  await store.startDm();
  await settle();
  assert.equal(lists(), 1, 'opening another page is not a start');
  mock.timers.tick(HOUR);
  await settle();
  assert.equal(lists(), 2, 'and every hour');
  store.dmReconnected.emit();
  store.dmReconnected.emit();
  await settle();
  assert.equal(lists(), 3, 'and after a reconnect, one at a time');
  server.devices.find((d) => d.userId === 'ua')!.otk = 3;
  mock.timers.tick(HOUR);
  await settle();
  assert.equal(
    server.devices.find((d) => d.userId === 'ua')!.otk,
    100,
    'stocked while the app stays open',
  );
  server.log.length = 0;
  mock.timers.tick(HOUR);
  await settle();
  assert.equal(get(store.dmState).status, 'ready');

  // a new device of the other person: on the open screen, not in the list, not unread, and the server can't take it back
  const incoming: LocalMessage[] = [];
  store.dmIncoming.on((m) => incoming.push(m));
  const deleted: string[] = [];
  store.dmDeleted.on((d) => deleted.push(d.id));
  await a.send('c1', 'ub', 'hi');
  const b2 = client(server, 'tok_b2', 'ub');
  const idb2 = await b2.svc.ensureDevice();
  const m = await b2.svc.send('c1', 'ua', 'from b2');
  assert.equal(store.handleDmFrame({ op: 3, d: server.wire(m.id, a.deviceId!) }), true);
  await settle();
  assert.deepEqual(
    incoming.map((x) => x.status),
    ['device', 'ok'],
  );
  assert.equal(get(store.dmPreviews).c1.text, 'from b2');
  assert.equal(get(unread)['dm:c1'].count, 1);
  store.notePreview({ ...incoming[0], createdAt: '2999-01-01T00:00:00.000Z' });
  assert.equal(get(store.dmPreviews).c1.text, 'from b2');
  store.handleDmFrame({ op: 5, d: { id: `device-${idb2}`, channelId: 'c1' } });
  await settle();
  store.handleDmFrame({ op: 5, d: { id: 'm404', channelId: 'c1' } });
  await settle();
  assert.deepEqual(deleted, []);
  assert.deepEqual(await story({ svc: a }), ['hi', `+${idb2}@ub`, 'from b2']);
  server.messages.splice(
    server.messages.findIndex((x) => x.id === m.id),
    1,
  );
  store.handleDmFrame({ op: 5, d: { id: m.id, channelId: 'c1' } });
  await settle();
  assert.deepEqual(deleted, [m.id]);
  assert.equal(get(store.dmPreviews).c1.text, 'You: hi', 'back to the last message, past the line');
  assert.deepEqual(
    (await a.local('c1')).map((x) => x.status),
    ['ok', 'device', 'deleted'],
  );
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(
    get((await import('../src/lib/a11y.ts')).announcement),
    '',
    'nor is it what a screen reader finds',
  );

  // a message whose time runs out while the app is open leaves the list and the open chat; one that comes too late never gets there
  const logs: string[][] = [];
  const offExpired = store.dmExpired.on((e) => logs.push(e.messages.map((x) => x.status)));
  const brief = await b2.svc.send('c1', 'ua', 'burn');
  server.messages.find((x) => x.id === brief.id)!.expiresAt = new Date(
    Date.now() + 300,
  ).toISOString();
  store.handleDmFrame({ op: 3, d: server.wire(brief.id, a.deviceId!) });
  await settle();
  assert.equal(get(store.dmPreviews).c1.text, 'burn');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(get(store.dmPreviews).c1.text, 'You: hi');
  assert.deepEqual(logs, [['ok', 'device', 'deleted', 'expired']]);
  const late = await b2.svc.send('c1', 'ua', 'too late');
  server.messages.find((x) => x.id === late.id)!.expiresAt = new Date(
    Date.now() - 1000,
  ).toISOString();
  incoming.length = 0;
  store.handleDmFrame({ op: 3, d: server.wire(late.id, a.deviceId!) });
  await settle();
  assert.deepEqual(incoming, []);
  assert.equal(get(store.dmPreviews).c1.text, 'You: hi');
  server.messages.splice(-2);
  offExpired();

  // what was sent while the socket was down: a badge and the new last message, without opening the chat
  incoming.length = 0;
  unread.set({});
  const mineToo = client(server, 'tok_a2', 'ua');
  await mineToo.svc.ensureDevice();
  await b2.svc.send('c1', 'ua', 'missed one');
  await b2.svc.send('c1', 'ua', 'missed two');
  await mineToo.svc.send('c1', 'ub', 'from my phone');
  store.dmReconnected.emit();
  for (let i = 0; i < 100 && incoming.filter((x) => x.status === 'ok').length < 3; i++)
    await settle();
  await settle();
  assert.deepEqual(
    incoming.filter((x) => x.status === 'ok').map((x) => x.text),
    ['missed one', 'missed two', 'from my phone'],
  );
  assert.equal(get(unread)['dm:c1'].count, 2, 'not my own, and not the line about my new device');
  assert.equal(get(store.dmPreviews).c1.text, 'You: from my phone');
  store.dmReconnected.emit();
  await settle();
  assert.equal(get(unread)['dm:c1'].count, 2, 'counted once');
  // read on another device up to the first of them: this one says what is left, as the server's count is not about what can be read here
  const read = {
    channelId: 'c1',
    guildId: null,
    messageId: incoming.find((x) => x.text === 'missed one')!.id,
    unread: 7,
    mentions: 0,
  };
  noteRead(read);
  store.handleDmFrame({ op: 8, d: read });
  await settle();
  assert.equal(get(unread)['dm:c1'].count, 1);
  const hello = {
    unreadMessages: { c1: 7 },
    readPositions: { c1: incoming.find((x) => x.text === 'missed two')!.id },
  };
  noteHello(hello, []);
  store.handleDmFrame({ op: 0, d: hello });
  await settle();
  assert.equal(get(unread)['dm:c1'], undefined);
  const leave = attend('dm:c1', () => true);
  (globalThis as any).document = { hidden: false, title: '', hasFocus: () => true };
  await b2.svc.send('c1', 'ua', 'on the open chat');
  store.dmReconnected.emit();
  await settle();
  await settle();
  assert.equal(get(unread)['dm:c1'], undefined);
  assert.equal(incoming.at(-1)!.text, 'on the open chat');
  leave();
  delete (globalThis as any).document;
  // deleted while the socket was down: it leaves the open chat, the list, the badge and what a screen reader finds
  const regret = await b2.svc.send('c1', 'ua', 'I regret this');
  assert.equal(store.handleDmFrame({ op: 3, d: server.wire(regret.id, a.deviceId!) }), true);
  await settle();
  await settle();
  assert.equal(get(store.dmPreviews).c1.text, 'I regret this');
  assert.equal(get(unread)['dm:c1'].count, 1);
  deleted.length = 0;
  server.remove(regret.id);
  store.dmReconnected.emit();
  for (let i = 0; i < 100 && !deleted.length; i++) await settle();
  await settle();
  assert.deepEqual(deleted, [regret.id]);
  assert.equal(get(store.dmPreviews).c1.text, 'on the open chat');
  assert.equal(get(unread)['dm:c1'], undefined);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(get((await import('../src/lib/a11y.ts')).announcement), '');
  store.dmReconnected.emit();
  await settle();
  await settle();
  assert.equal(deleted.length, 1, 'once');
  // what I wrote in the last run and nobody took: shown as not sent, once, until I decide
  await (globalThis as any).__deltaTestCrypto.vaultPut(
    'unsent-messages',
    JSON.stringify([
      { key: 'k9', channelId: 'c1', text: 'from the last run', at: '2026-01-01T00:00:00.000Z' },
    ]),
  );
  for (let i = 0; i < 2; i++) {
    store.dmReconnected.emit();
    await settle();
  }
  assert.deepEqual(
    get(store.dmOutbox).c1.map((x) => [x.key, x.text, x.state]),
    [['k9', 'from the last run', 'failed']],
  );
  await a.release('k9');
  store.dmOutbox.set({});
  store.dmReconnected.emit();
  await settle();
  assert.deepEqual(get(store.dmOutbox), {});
  store.dmOutbox.set({ c1: [{ key: 'x', text: 'of ua', at: '', state: 'failed' }] });

  // someone who is not in the conversation: the socket frame leaves no trace
  const { announcement } = await import('../src/lib/a11y.ts');
  const { conversations } = await import('../src/lib/dm/peers.ts');
  const heard = () => new Promise((r) => setTimeout(r, 100)).then(() => get(announcement));
  incoming.length = 0;
  announcement.set('');
  const before = JSON.stringify([get(unread), get(store.dmPreviews), await a.local('c1')]);
  assert.equal(
    store.handleDmFrame({
      op: 3,
      d: { ...(await forged('m900', 'c1', 'uz', a.deviceId!)), encrypted: true },
    }),
    true,
  );
  assert.equal(await heard(), '');
  assert.deepEqual(incoming, []);
  assert.equal(JSON.stringify([get(unread), get(store.dmPreviews), await a.local('c1')]), before);
  // a new person writes while the list of conversations can't be read: they are counted once it can
  const d = client(server, 'tok_d', 'ud');
  await d.svc.ensureDevice();
  for (const [n, again] of [
    () => conversations.set([]),
    () => store.dmReconnected.emit(),
  ].entries()) {
    const channel = ['c3', 'c4'][n];
    server.channels[channel] = ['ua', 'ud'];
    const hello = await d.svc.send(channel, 'ua', 'hello, I am ||not|| new');
    server.lose.list = 1;
    store.handleDmFrame({ op: 3, d: server.wire(hello.id, a.deviceId!) });
    assert.equal(await heard(), '');
    assert.equal(get(unread)[`dm:${channel}`], undefined);
    again();
    assert.equal(await heard(), 'ud: hello, I am spoiler new');
    assert.equal(get(unread)[`dm:${channel}`].count, 1);
    again();
    await settle();
    assert.equal(get(unread)[`dm:${channel}`].count, 1);
    announcement.set('');
  }

  // a message the key store could not read is tried again like one whose conversation was not known
  const { decrypt } = (globalThis as any).__deltaTestCrypto;
  (globalThis as any).__deltaTestCrypto.decrypt = async () => {
    throw new CryptoError('io', 'locked');
  };
  const later = server.wire((await d.svc.send('c4', 'ua', 'second')).id, a.deviceId!);
  store.handleDmFrame({ op: 3, d: later });
  await settle();
  assert.equal(get(unread)['dm:c4'].count, 1);
  (globalThis as any).__deltaTestCrypto.decrypt = decrypt;
  store.dmReconnected.emit();
  await settle();
  assert.equal(get(unread)['dm:c4'].count, 2);
  // ids of lines, over the socket
  incoming.length = 0;
  store.handleDmFrame({ op: 3, d: { ...later, id: 'device-dX' } });
  await settle();
  assert.deepEqual(incoming, []);
  // the other person deleted their account: the server lists me alone, which does not make me the other person
  const { loadConversations, peerIdOf } = await import('../src/lib/dm/peers.ts');
  assert.equal(peerIdOf({ id: 'c1', members: ['ua'] }, 'ua'), undefined);
  const { c1 } = server.channels;
  server.channels.c1 = ['ua'];
  const list = await loadConversations({
    listDirect: async () => [
      { id: 'c1', members: ['ua'] },
      { id: 'c2', members: ['ua', 'uc'] },
    ],
    user: async (id: string) => ({ id, username: id, avatar: null }),
  } as any);
  assert.deepEqual(
    list.map((x) => [x.id, x.peer.username, !!x.peer.deleted]),
    [
      ['c1', 'Deleted user', true],
      ['c2', 'uc', false],
    ],
  );
  // the list shows who this device knows, whoever the server names; a deleted account stays one
  const { keepPeers } = await import('../src/lib/dm/peers.ts');
  server.channels.c9 = ['ua', 'uz'];
  const api = {
    listDirect: async () => [
      { id: 'c1', members: ['ua'] },
      { id: 'c2', members: ['ua', 'uz'] },
    ],
    user: async (id: string) => ({ id, username: id, avatar: null }),
  } as any;
  await loadConversations(api);
  await keepPeers(api, async (id) => ({ c1: 'ub', c2: 'uc' })[id]);
  assert.deepEqual(
    get(conversations).map((x) => [x.id, x.peer.username]),
    [
      ['c1', 'Deleted user'],
      ['c2', 'uc'],
    ],
  );
  delete server.channels.c9;
  await assert.rejects(a.send('c1', list[0].peer.id, 'anyone?'), PeerChangedError);
  await assert.rejects(
    a.send('c1', 'ua', 'to myself'),
    PeerChangedError,
    'this device still knows who it was',
  );
  server.channels.c1 = c1;

  // another account, still starting: the old schedule is gone, or the answer about the new account's devices would wipe the old one's keys
  let open = () => {};
  gate = new Promise((r) => (open = r));
  server.log.length = 0;
  install();
  await signIn('tok_c', 'uc');
  const slow = store.startDm();
  mock.timers.tick(HOUR);
  await settle();
  assert.deepEqual([server.log, wiped], [[], []]);
  assert.deepEqual(
    [get(store.dmOutbox), get(store.dmPreviews)],
    [{}, {}],
    'nothing of the other account is left on the screen',
  );
  await assert.rejects(a.readAll(), 'nor is it read any more');
  open();
  await slow;
  await settle();
  assert.equal(lists(), 1);
  mock.timers.tick(HOUR);
  await settle();
  assert.equal(lists(), 2, 'one schedule, not two');
  // signed out: nothing runs any more, also when it was still starting
  await session.signOut();
  server.log.length = 0;
  mock.timers.tick(HOUR * 5);
  store.dmReconnected.emit();
  await settle();
  assert.deepEqual(server.log, []);
  gate = new Promise((r) => (open = r));
  await signIn('tok_c', 'uc');
  const cut = store.startDm();
  await session.signOut();
  open();
  await cut;
  mock.timers.tick(HOUR);
  await settle();
  assert.deepEqual(server.log, []);
  // signed out and in again before the first start was through: still one schedule
  gate = new Promise((r) => (open = r));
  await signIn('tok_c', 'uc');
  const one = store.startDm();
  await session.signOut();
  await signIn('tok_c', 'uc');
  const two = store.startDm();
  open();
  await Promise.all([one, two]);
  await settle();
  await session.signOut();
  server.log.length = 0;
  mock.timers.tick(HOUR);
  await settle();
  assert.deepEqual(server.log, []);
  // the start of an account that is no longer the one here
  gate = new Promise((r) => (open = r));
  await signIn('tok_a', 'ua');
  const stale = store.startDm();
  const openStale = open;
  gate = Promise.resolve();
  await start('tok_c', 'uc');
  await settle();
  openStale();
  assert.equal(await stale, undefined);
  await settle();
  server.log.length = 0;
  assert.equal(store.dmDeviceId(), server.devices.findLast((x) => x.userId === 'uc')!.id);
  mock.timers.tick(HOUR);
  await settle();
  assert.deepEqual([lists(), wiped], [1, []]);
  // an answer that comes in after signing out says nothing about this device
  let answer = () => {};
  const real = server.fetch;
  server.fetch = (async () => {
    await new Promise<void>((r) => (answer = r));
    return new Response('{"devices":[]}');
  }) as typeof fetch;
  mock.timers.tick(HOUR);
  await settle();
  await session.signOut();
  answer();
  await settle();
  assert.deepEqual(wiped, []);
  server.fetch = real;

  // removed from the account: the keys go, and with them the schedule
  const c = await start('tok_c', 'uc');
  await settle();
  await c.compare(
    'c2',
    {
      number: '',
      mine: [],
      theirs: [],
      gone: 0,
      seen: (await c.safety('c2').catch(() => undefined))?.seen ?? 1,
    },
    'ann',
  );
  server.devices.splice(
    server.devices.findIndex((d) => d.userId === 'uc'),
    1,
  );
  mock.timers.tick(HOUR);
  await settle();
  assert.equal(get(store.dmState).status, 'removed');
  assert.deepEqual(wiped, ['uc']);
  assert.match(
    kept.get('dm-compared:uc') ?? '',
    /"changed":true/,
    'the server said so: the compared numbers are not forgotten',
  );
  kept.delete('dm-compared:uc');
  server.log.length = 0;
  mock.timers.tick(HOUR * 5);
  store.dmReconnected.emit();
  await settle();
  assert.deepEqual(server.log, []);
  assert.equal(
    server.devices.some((d) => d.userId === 'uc'),
    false,
    'and it does not register again',
  );
  // the socket was refused for an id that is not the one of these keys (localStorage had another one): they stay
  store.dmState.set({ status: 'idle' });
  install();
  wiped.length = 0;
  server.lose.list = 0;
  await signIn('tok_c', 'uc');
  const crypto = (globalThis as any).__deltaTestCrypto;
  kept.set('dm-device:uc', 'dStale');
  gate = new Promise((r) => (open = r));
  await crypto.register();
  const [idc] = [await client(server, 'tok_c', 'uc').svc.ensureDevice()];
  await crypto.vaultPut('device-id', idc);
  await crypto.vaultPut(
    'dm-c2',
    JSON.stringify({
      v: 1,
      messages: [
        {
          id: 'm77',
          channelId: 'c2',
          authorId: 'ua',
          createdAt: '2026-01-01T00:00:00.000Z',
          text: 'gone by now',
          outgoing: false,
          status: 'ok',
        },
      ],
    }),
  );
  const opening = store.startDm();
  assert.equal(store.dmDeviceId(), 'dStale');
  store.handleDmFrame({ op: 5, d: { id: 'm77', channelId: 'c2' } });
  const early = store.onRemoved();
  open();
  const cSvc = (await opening)!;
  assert.equal(cSvc.deviceId, idc);
  await early;
  await store.onRemoved();
  assert.deepEqual(
    [wiped, get(store.dmState).status],
    [[], 'ready'],
    'also when the socket was faster than the key store',
  );
  assert.ok(server.devices.some((x) => x.id === idc));
  assert.equal(
    (await cSvc.local('c2')).find((x) => x.id === 'm77')!.status,
    'deleted',
    'and what was deleted before it was open is gone',
  );
  assert.equal(store.dmDeviceId(), idc);
  await store.onRemoved();
  assert.deepEqual([wiped, get(store.dmState).status], [['uc'], 'removed']);
  // an open chat still holds the service, and the socket comes back: that must not register the device again
  await settle();
  server.log.length = 0;
  await assert.rejects(cSvc.load('c2'), DeviceRemovedError);
  await assert.rejects(cSvc.maintain(), DeviceRemovedError);
  assert.deepEqual(server.log, []);
  // the server has removed it, but its files can't be deleted: nothing may say that they are gone
  store.dmState.set({ status: 'idle' });
  install();
  await store.startDm();
  await settle();
  store.dmDeviceId();
  const locked = (globalThis as any).__deltaTestCrypto;
  const { wipe } = locked;
  locked.wipe = async () => {
    throw new CryptoError('io', 'could not delete the files');
  };
  await store.onRemoved();
  assert.deepEqual(get(store.dmState), { status: 'error', message: 'could not delete the files' });
  locked.wipe = wipe;
  await store.removeThisDevice();
  assert.equal(get(store.dmState).status, 'removed');
  // Settings > Remove this device, with a key store that can't be opened
  store.dmState.set({ status: 'idle' });
  install();
  wiped.length = 0;
  (globalThis as any).__deltaTestCrypto.open = async () => {
    throw new CryptoError('wrong_key', 'could not decrypt the local store');
  };
  const gone = await client(server, 'tok_c', 'uc').svc.ensureDevice();
  kept.set('dm-device:uc', gone);
  assert.equal(await store.startDm(), undefined);
  assert.equal(get(store.dmState).status, 'error');
  await store.onRemoved();
  assert.deepEqual(
    [wiped, get(store.dmState).status],
    [[], 'error'],
    'the socket alone does not decide about keys nobody can look at',
  );
  await store.removeThisDevice();
  assert.equal(get(store.dmState).status, 'removed');
  assert.equal(wiped.length, 1);
  assert.equal(kept.has('dm-device:uc'), false);
  assert.ok(!server.devices.some((x) => x.id === gone));
  mock.timers.reset();
}
console.log('dm devices and upkeep ok');

assert.deepEqual(violations, [], 'the fake server and the client agree with docs/openapi.yaml');
