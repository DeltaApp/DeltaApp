import type { DmApi, WireEnvelope, WireMessage } from './api';
import { ApiError } from './errors';
import { b64dec, b64enc } from './b64';
import { CryptoError, type CryptoProvider, type DeviceBundle } from './crypto';
import { open as openPayload, seal, unwrapBody, wrapBody } from './payload';

export interface LocalMessage {
  id: string;
  channelId: string;
  authorId: string;
  createdAt: string;
  expiresAt?: string | null;
  text: string;
  replyTo?: string;
  /** the exact decrypted bytes (base64) and franking key, kept so the message can be reported later */
  raw?: string;
  frankingKey?: string;
  outgoing: boolean;
  /** ok; undecryptable (no way to read it); identity (waiting for the user to accept a new key) */
  status: 'ok' | 'undecryptable' | 'identity';
  /** kept only while status is 'identity', so it can be read once the key is accepted (identityKey is the new key to trust) */
  pending?: { senderDeviceId: string; type: number; body: string; identityKey?: string };
}

export class IdentityChangedError extends Error {
  constructor(
    public userId: string,
    public deviceId: string,
    public identityKey: string,
  ) {
    super('The safety number of this conversation changed.');
    this.name = 'IdentityChangedError';
  }
}
export class NoPeerDevicesError extends Error {
  constructor() {
    super("They haven't set up encrypted messages yet.");
    this.name = 'NoPeerDevicesError';
  }
}
export class DeviceRemovedError extends Error {
  constructor() {
    super('This device was removed from your account.');
    this.name = 'DeviceRemovedError';
  }
}

/** Small persistent values that are not secret: this install's device id and when keys were last rotated. */
export interface MetaStore {
  get(key: string): string | null;
  set(key: string, value: string | null): void;
}

export interface DmServiceOptions {
  provider: CryptoProvider;
  api: DmApi;
  /** the signed-in user's id */
  userId: string;
  meta: MetaStore;
  deviceName?: string;
  now?: () => number;
}

const LOW_PREKEYS = 25;
const WEEK = 7 * 24 * 3600 * 1000;
const MAX_RETRIES = 3;

export function createDmService(o: DmServiceOptions) {
  const { provider, api, userId, meta } = o;
  const now = o.now ?? Date.now;
  const deviceKey = `dm-device:${userId}`;
  const rotatedKey = `dm-rotated:${userId}`;
  let deviceId: string | null = null;
  let ready: Promise<string> | undefined;

  // The ratchet moves on every encrypt and decrypt, so these never run at the same time.
  let chain: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };

  // ---- local store -------------------------------------------------------------------------------

  const docName = (channelId: string) => `dm-${channelId.replace(/[^A-Za-z0-9_-]/g, '_')}`;

  async function readChannel(channelId: string): Promise<LocalMessage[]> {
    const raw = await provider.vaultGet(docName(channelId));
    if (!raw) return [];
    try {
      return (JSON.parse(raw).messages ?? []) as LocalMessage[];
    } catch {
      return [];
    }
  }
  async function writeChannel(channelId: string, messages: LocalMessage[]) {
    const sorted = [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    await provider.vaultPut(docName(channelId), JSON.stringify({ v: 1, messages: sorted }));
  }
  async function upsert(m: LocalMessage) {
    const all = await readChannel(m.channelId);
    const i = all.findIndex((x) => x.id === m.id);
    if (i >= 0) all[i] = m;
    else all.push(m);
    await writeChannel(m.channelId, all);
  }

  const readDevices = async (): Promise<Record<string, string[]>> => {
    try {
      return JSON.parse((await provider.vaultGet('dm-devices')) ?? '{}');
    } catch {
      return {};
    }
  };
  const writeDevices = (d: Record<string, string[]>) => provider.vaultPut('dm-devices', JSON.stringify(d));

  // ---- this device -------------------------------------------------------------------------------

  async function setup(): Promise<string> {
    const registered = await provider.open(userId);
    const stored = meta.get(deviceKey);
    if (registered && stored) {
      deviceId = stored;
      return stored;
    }
    if (registered) {
      // keys but no server device (an interrupted first run): start over, nothing was ever shared
      await provider.wipe();
      await provider.open(userId);
    }
    const keys = await provider.register();
    const created = await api.registerDevice(o.deviceName ?? 'Delta app', keys);
    meta.set(deviceKey, created.id);
    meta.set(rotatedKey, String(now()));
    deviceId = created.id;
    return created.id;
  }

  /** Register this device on first use. Safe to call often. */
  function ensureDevice(): Promise<string> {
    return (ready ??= setup().catch((e) => {
      ready = undefined;
      throw e;
    }));
  }

  /** Keep prekeys stocked and rotate the signed one weekly. Throws DeviceRemovedError if the server forgot us. */
  async function maintain() {
    const id = await ensureDevice();
    const mine = (await api.listDevices()).find((d) => d.id === id);
    if (!mine) throw new DeviceRemovedError();
    if ((mine.oneTimePreKeyCount ?? 100) < LOW_PREKEYS) {
      await exclusive(async () => api.putKeys(id, await provider.replenish(100)));
    }
    if (now() - Number(meta.get(rotatedKey) ?? 0) > WEEK) {
      await exclusive(async () => api.putKeys(id, await provider.rotateSigned()));
      meta.set(rotatedKey, String(now()));
    }
  }

  /** The server removed or the user revoked this device: forget everything about it. */
  async function wipeDevice() {
    await provider.open(userId).catch(() => {});
    await provider.wipe();
    meta.set(deviceKey, null);
    meta.set(rotatedKey, null);
    deviceId = null;
    ready = undefined;
  }

  // ---- sessions ----------------------------------------------------------------------------------

  async function fetchBundles(user: string): Promise<(DeviceBundle & { id: string })[]> {
    const list = (await api.userKeys(user)) as (DeviceBundle & { id: string })[];
    const cache = await readDevices();
    cache[user] = list.map((d) => d.id);
    await writeDevices(cache);
    return list;
  }

  /** Make sure there is a session with every device in `bundles` (and refuse changed identities). */
  async function establish(user: string, bundles: (DeviceBundle & { id: string })[]) {
    for (const b of bundles) {
      if (user === userId && b.id === deviceId) continue;
      const pinned = await provider.identityOf(user, b.id);
      if (pinned && pinned !== b.identityKey) throw new IdentityChangedError(user, b.id, b.identityKey);
      if (await provider.hasSession(user, b.id)) continue;
      try {
        await provider.processBundle(user, b.id, b);
      } catch (e) {
        if (e instanceof CryptoError && e.code === 'identity_changed') throw new IdentityChangedError(user, b.id, e.identityKey ?? b.identityKey);
        throw e;
      }
    }
  }

  // ---- sending -----------------------------------------------------------------------------------

  async function send(channelId: string, peerId: string, text: string, opts: { replyTo?: string; expiresIn?: number } = {}): Promise<LocalMessage> {
    const me = await ensureDevice();
    const sealed = await seal({ text, replyTo: opts.replyTo });
    const commitment = b64enc(sealed.commitment);

    let cache = await readDevices();
    let fresh: Record<string, (DeviceBundle & { id: string })[]> = {};
    // first time with these people: ask the server who they are (this is what consumes one-time prekeys)
    for (const user of new Set([peerId, userId])) {
      if (!cache[user]) fresh[user] = await fetchBundles(user);
    }
    cache = await readDevices();

    for (let attempt = 0; ; attempt++) {
      const envelopes: WireEnvelope[] = [];
      await exclusive(async () => {
        for (const user of [peerId, userId]) {
          const ids = (cache[user] ?? []).filter((d) => !(user === userId && d === me));
          if (user === peerId && ids.length === 0) throw new NoPeerDevicesError();
          // a device we know about but never opened a session with (an earlier send failed half way)
          if (!fresh[user]) {
            for (const d of ids) if (!(await provider.hasSession(user, d))) fresh[user] = await fetchBundles(user);
          }
          if (fresh[user]) await establish(user, fresh[user]);
          for (const d of ids) {
            const enc = await provider.encrypt(user, d, sealed.bytes);
            envelopes.push({ deviceId: d, type: enc.type, body: wrapBody(me, b64dec(enc.body)) });
          }
        }
      });
      try {
        const res = await api.send(channelId, { envelopes, commitment, ...(opts.expiresIn ? { expiresIn: opts.expiresIn } : {}) });
        const msg: LocalMessage = {
          id: res.id,
          channelId,
          authorId: userId,
          createdAt: res.createdAt,
          expiresAt: res.expiresAt ?? null,
          text,
          ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
          raw: b64enc(sealed.bytes),
          frankingKey: b64enc(sealed.frankingKey),
          outgoing: true,
          status: 'ok',
        };
        await exclusive(() => upsert(msg));
        return msg;
      } catch (e) {
        // 409: our device lists were out of date. Nothing was stored, so look again and resend.
        if (!(e instanceof ApiError) || e.status !== 409 || attempt >= MAX_RETRIES - 1) throw e;
        const missing: string[] = e.body?.missing ?? [];
        const extra: string[] = e.body?.extra ?? [];
        fresh = {};
        for (const user of [peerId, userId]) fresh[user] = await fetchBundles(user);
        cache = await readDevices();
        if (!(cache[peerId] ?? []).length) throw new NoPeerDevicesError();
        for (const d of extra) for (const user of [peerId, userId]) await provider.forgetDevice(user, d);
        void missing; // new devices are covered by the refetch: they have no session yet, so `establish` builds one
      }
    }
  }

  // ---- receiving ---------------------------------------------------------------------------------

  async function decryptInto(wire: Pick<WireMessage, 'id' | 'channelId' | 'author' | 'createdAt' | 'expiresAt'>, env: { senderDeviceId: string; type: number; body: string }): Promise<LocalMessage> {
    const base = { id: wire.id, channelId: wire.channelId, authorId: wire.author.id, createdAt: wire.createdAt, expiresAt: wire.expiresAt ?? null, outgoing: wire.author.id === userId };
    try {
      const bytes = await provider.decrypt(wire.author.id, env.senderDeviceId, env.type, b64dec(env.body));
      const p = openPayload(bytes);
      return { ...base, text: p.text, ...(p.replyTo ? { replyTo: p.replyTo } : {}), raw: b64enc(bytes), frankingKey: p.frankingKey, status: 'ok' };
    } catch (e) {
      if (e instanceof CryptoError && e.code === 'identity_changed')
        return { ...base, text: '', status: 'identity', pending: { ...env, ...(e.identityKey ? { identityKey: e.identityKey } : {}) } };
      return { ...base, text: '', status: 'undecryptable' };
    }
  }

  /** Read one message from the socket or from history. Returns null when it is not ours to read or already known. */
  function ingest(wire: WireMessage): Promise<LocalMessage | null> {
    return exclusive(async () => {
      const env = wire.ciphertext;
      if (!env || (deviceId && env.deviceId !== deviceId)) return null;
      const known = (await readChannel(wire.channelId)).find((m) => m.id === wire.id);
      if (known) return null; // a ratchet can read a message once only; the stored copy is the message
      let parsed: { senderDeviceId: string; signalMessage: Uint8Array };
      try {
        parsed = unwrapBody(env.body);
      } catch {
        const m: LocalMessage = { id: wire.id, channelId: wire.channelId, authorId: wire.author.id, createdAt: wire.createdAt, expiresAt: wire.expiresAt ?? null, text: '', outgoing: false, status: 'undecryptable' };
        await upsert(m);
        return m;
      }
      const m = await decryptInto(wire, { senderDeviceId: parsed.senderDeviceId, type: env.type, body: b64enc(parsed.signalMessage) });
      await upsert(m);
      return m;
    });
  }

  /** The user accepted a changed key: trust it and read what was waiting. Returns the messages that became readable. */
  async function acceptIdentity(user: string, device: string, identityKey: string, channelId?: string): Promise<LocalMessage[]> {
    return exclusive(async () => {
      await provider.trustIdentity(user, device, identityKey);
      const out: LocalMessage[] = [];
      if (!channelId) return out;
      for (const m of await readChannel(channelId)) {
        if (m.status !== 'identity' || !m.pending || m.authorId !== user || m.pending.senderDeviceId !== device) continue;
        const r = await decryptInto({ id: m.id, channelId, author: { id: user, username: '', avatar: null }, createdAt: m.createdAt, expiresAt: m.expiresAt }, m.pending);
        await upsert(r);
        out.push(r);
      }
      return out;
    });
  }

  /** Bring a channel up to date from the server and return everything readable, oldest first. */
  async function load(channelId: string, o: { before?: string } = {}): Promise<{ messages: LocalMessage[]; hasMore: boolean }> {
    await ensureDevice();
    const page = await api.history(channelId, { before: o.before });
    for (const w of page.messages) {
      if (w.ciphertext) await ingest(w);
    }
    const t = now();
    const messages = (await exclusive(() => readChannel(channelId))).filter((m) => !m.expiresAt || Date.parse(m.expiresAt) > t);
    return { messages, hasMore: page.hasMore };
  }

  /** Messages already stored on this device, without asking the server. */
  async function local(channelId: string): Promise<LocalMessage[]> {
    const t = now();
    return (await exclusive(() => readChannel(channelId))).filter((m) => !m.expiresAt || Date.parse(m.expiresAt) > t);
  }

  function remove(channelId: string, id: string) {
    return exclusive(async () => writeChannel(channelId, (await readChannel(channelId)).filter((m) => m.id !== id)));
  }

  return {
    get deviceId() {
      return deviceId;
    },
    ensureDevice,
    maintain,
    wipeDevice,
    send,
    ingest,
    acceptIdentity,
    load,
    local,
    remove,
  };
}

export type DmService = ReturnType<typeof createDmService>;
