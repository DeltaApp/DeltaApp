import type { DmApi, ReportCategory, WireEnvelope, WireMessage } from './api';
import { ApiError } from './errors';
import { isId } from '../api/shape';
import { b64dec, b64enc } from './b64';
import { CryptoError, type CryptoProvider, type DeviceBundle } from './crypto';
import { isMessage } from './format';
import { hmac, open as openPayload, seal, unwrapBody, wrapBody } from './payload';
import { safetyNumber } from './safety';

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
  /** what the server passed on with it: a report needs both once the server has the message no more. Missing in ones stored earlier */
  commitment?: string;
  frankingTag?: string;
  outgoing: boolean;
  /**
   * ok; undecryptable (no way to read it); identity (waiting for the user to accept a new key); device: not a message but
   * a line of this log only, `device-<deviceId>`: from here on the account `authorId` has a device we did not know; deleted:
   * what is left of a message that its author, or only the server, has deleted; expired: of one or more whose time has run out
   */
  status: 'ok' | 'undecryptable' | 'identity' | 'device' | 'deleted' | 'expired';
  /** kept only while status is 'identity', so it can be read once the key is accepted (identityKey is the new key to trust) */
  pending?: {
    senderDeviceId: string;
    type: number;
    body: string;
    identityKey?: string;
    commitment?: string;
    frankingTag?: string;
  };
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
/**
 * Everything needed to try a send again without sending twice. When an answer is lost the message may or may not have
 * been stored; `send` takes this back and first looks for the lost one. If the first try is still on its way, the server
 * tells by the nonce that both are one; it remembers that for ten minutes, and older servers don't.
 */
export interface SendAttempt {
  /** when the first try started (this device's clock) */
  since: number;
  /** when the last message before it was sent, by the server's clock: this one can be wrong */
  after?: string;
  text: string;
  replyTo?: string;
  /** the sealed payload and its franking key, base64: a retry reuses them, so the message stays one message */
  raw: string;
  frankingKey: string;
  commitment: string;
}

/** A message the user wrote that is not known to have arrived. The vault keeps it, so that closing the app does not lose it. */
export interface Held {
  key: string;
  channelId: string;
  text: string;
  /** when it was written (ISO) */
  at: string;
  /** set once it may have reached the server */
  attempt?: SendAttempt;
}

/**
 * The answer to a send was lost, the server failed, or this device could not store what it sent: the server may have the
 * message. Hand `attempt` back to `send`.
 */
export class SendUncertainError extends ApiError {
  constructor(
    cause: Error,
    public attempt: SendAttempt,
  ) {
    super(
      cause instanceof ApiError ? cause.status : 0,
      cause.message,
      cause instanceof ApiError ? cause.body : undefined,
    );
    this.name = 'SendUncertainError';
  }
}

/** The caller, or the server, names another person for this conversation than the one this device knows. */
export class PeerChangedError extends Error {
  constructor() {
    super(
      'This conversation is with someone else, so the message was not sent. Open the chat again from the list.',
    );
    this.name = 'PeerChangedError';
  }
}
/** The user compared the safety number, and now there is a device that was not part of it. Nothing was sent to it. */
export class SafetyChangedError extends Error {
  constructor(public userId: string) {
    super('The safety number changed since you compared it.');
    this.name = 'SafetyChangedError';
  }
}
/** What the two people compare: the number (see safety.ts), and the keys it is made of, one for each device. */
export interface Safety {
  number: string;
  mine: string[];
  theirs: string[];
  /** how many devices this one has seen before and the server doesn't list any more: they are not part of the number */
  gone: number;
  /** how many devices of the two this one had seen by then */
  seen: number;
}
/** Kept once the user says the numbers match. `changed`: a device whose key is not part of it has turned up since. */
export interface Compared {
  mine: string[];
  theirs: string[];
  at: number;
  /** what the other person was called then */
  name: string;
  changed?: boolean;
}
export class NoPeerDevicesError extends Error {
  constructor() {
    super(
      "This person hasn't set up encrypted messages yet. They have to open the Delta app once.",
    );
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
  /** a line about a new device was stored, or moved up; the open screen shows it */
  onDevice?: (line: LocalMessage) => void;
  /** The time of some messages ran out: the log of that conversation as it is now, with a line in their place. */
  onExpired?: (channelId: string, messages: LocalMessage[]) => void;
  /** messages of one conversation that `load` just read for the first time, oldest first: nobody was told about them yet */
  onRead?: (messages: LocalMessage[]) => void;
  /** what is left of messages of one conversation that were deleted while this device was offline, see `deleted` */
  onDeleted?: (left: LocalMessage[]) => void;
}

/** The devices each account was seen with: when one turned up (ms), or 0 if it was there when we met the account. */
type Seen = Record<string, { listed?: boolean; ids: Record<string, number> }>;

type Mark = { id: string; createdAt: string };
/**
 * How far a conversation was fetched without a hole: up to `newest`, and back to `oldest`. Without `oldest` it is complete,
 * with it something is missing before that, down to `floor` (the `newest` of an older part that is complete) or the start.
 */
type Fetched = { newest: Mark; oldest?: Mark; floor?: Mark };

/** What `decryptInto` needs of a message. */
type Sealed = {
  wire: Pick<
    WireMessage,
    'id' | 'channelId' | 'createdAt' | 'expiresAt' | 'commitment' | 'frankingTag'
  > & { author: { id: string } };
  env: { senderDeviceId: string; type: number; body: string };
};

const LOW_PREKEYS = 25;
const WEEK = 7 * 24 * 3600 * 1000;
const MAX_RETRIES = 3;
/** history requests of one `load`: the first is for 50 messages, the others for 100 */
const MAX_PAGES = 10;
/** history requests after which `readAll` waits a minute: the server allows 60 in one, and people open chats too */
const REQUESTS_PER_MINUTE = 30;
/** how far the server's clock may differ from this device's when matching a lost send to the server's copy */
const CLOCK_SKEW = 5 * 60_000;
/** The server names devices, and the key store calls a session `user:device`: with other signs in it, one could read like another. */
const DEVICE_ID = /^\w{1,64}$/;

export function createDmService(o: DmServiceOptions) {
  const { provider, api, userId, meta } = o;
  const now = o.now ?? Date.now;
  const deviceKey = `dm-device:${userId}`;
  const rotatedKey = `dm-rotated:${userId}`;
  const comparedKey = `dm-compared:${userId}`;
  let deviceId: string | null = null;
  let ready: Promise<string> | undefined;
  let maintaining: Promise<void> | undefined;
  /** new signed prekeys (the Kyber one goes with it) the server does not have yet */
  let rotated: Awaited<ReturnType<CryptoProvider['rotateSigned']>> | undefined;
  /** one-time prekeys whose upload failed, and how many the server had left before it */
  let spare: { left: number; keys: Awaited<ReturnType<CryptoProvider['replenish']>> } | undefined;
  let listing: ReturnType<DmApi['listDirect']> | undefined;
  /** conversations `readAll` still has to read, and the run that does */
  const todo = new Set<string>();
  let requests = 0;
  let running: Promise<void> | undefined;
  /** ends the pause it makes */
  let wake = () => {};
  let stopped = false;
  /** messages this run of the app is sending, so they are not left over from an earlier one */
  const ours = new Set<string>();
  /** a message that was decrypted but is not stored yet; null: not known, the last run may have been cut short, the vault says */
  let reading: Sealed | null | undefined = null;
  /** messages `finish` stored, until the one who asked for them asks again */
  const late = new Set<string>();
  /** what the server said was deleted while it was not here: it can be on its way, and must not turn up after that */
  const gone = new Set<string>();
  /** A message of mine, or what is left of it: the server can say that it was deleted before it answers the send. */
  const unlessGone = (m: LocalMessage) => (gone.has(m.id) ? mark(m, 'deleted') : m);

  // The ratchet moves on every encrypt and decrypt, so these never run at the same time.
  let chain: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };

  // ---- local store -------------------------------------------------------------------------------

  // a file each, and some disks ignore case: two ids that end up in one would put one person's messages into the chat with another
  const docName = (channelId: string) => {
    // `dm-devices` is taken, see `readDevices`
    if (!/^[a-z0-9]+$/.test(channelId) || channelId === 'devices')
      throw new Error('This conversation does not exist.');
    return `dm-${channelId}`;
  };

  async function readChannel(channelId: string): Promise<LocalMessage[]> {
    const raw = await provider.vaultGet(docName(channelId));
    if (!raw) return [];
    try {
      return (JSON.parse(raw).messages ?? []) as LocalMessage[];
    } catch {
      return [];
    }
  }
  const byTime = (a: Mark, b: Mark) =>
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
  const live = (m: LocalMessage) => !m.expiresAt || Date.parse(m.expiresAt) > now();
  /** What is left of a message */
  const mark = (
    { id, channelId, authorId, createdAt, outgoing }: LocalMessage,
    status: 'deleted' | 'expired',
  ): LocalMessage => ({ id, channelId, authorId, createdAt, text: '', outgoing, status });
  /** The server's time in one spelling, which sorts as text and leaves room for a line after it. Nothing for what is no time. */
  const dated = (at: unknown): string | undefined => {
    const t = typeof at === 'string' ? Date.parse(at) : NaN;
    const iso = Number.isNaN(t) ? '' : new Date(t).toISOString();
    return iso.startsWith('2') ? iso : undefined;
  };
  /** Messages of the server in the order they were written, without those that have no time. */
  const inOrder = (messages: WireMessage[]) =>
    messages
      .flatMap((w) => {
        const createdAt = dated(w.createdAt);
        return createdAt ? [{ ...w, createdAt }] : [];
      })
      .sort(byTime);
  const own = <T>(all: Record<string, T>, key: string): T | undefined =>
    Object.hasOwn(all, key) ? all[key] : undefined;
  /** What the provider calls a message that it reads. It keeps the text of the last one: whoever takes a message away calls `forgetRead`. */
  const readName = ({ id, channelId }: { id: string; channelId: string }) => `${channelId}/${id}`;
  async function writeChannel(
    channelId: string,
    messages: LocalMessage[],
  ): Promise<LocalMessage[]> {
    const ended = messages.filter((m) => !live(m));
    // first, so that when it fails the next try finds them again
    if (ended.length) await provider.forgetRead(ended.map(readName));
    // a line is left where messages have expired, one for all that stood together: only the server says how long one lasts
    const sorted = messages
      .map((m) => (live(m) ? m : mark(m, 'expired')))
      .sort(byTime)
      .filter((m, i, all) => m.status !== 'expired' || all[i + 1]?.status !== 'expired');
    await provider.vaultPut(docName(channelId), JSON.stringify({ v: 1, messages: sorted }));
    // the list only needs the newest message: keep it apart so the list never has to open whole conversations
    const last = sorted.findLast(isMessage);
    await provider.vaultPut(lastName(channelId), JSON.stringify({ v: 1, message: last ?? null }));
    watch(channelId, sorted);
    if (ended.length) o.onExpired?.(channelId, sorted);
    return sorted;
  }
  const lastName = (channelId: string) => `${docName(channelId)}-last`;
  /** The log. The text of what has expired leaves the disk too. */
  async function current(channelId: string): Promise<LocalMessage[]> {
    const all = await readChannel(channelId);
    if (!all.every(live)) return writeChannel(channelId, all);
    watch(channelId, all);
    return all;
  }

  /** When the next message of a conversation disappears; too early is no harm, `current` looks again. */
  const due = new Map<string, number>();
  /** A timer can stand still while the computer sleeps, so the clock is looked at this often while something is due. */
  const CLOCK_CHECK = 15_000;
  let dueTimer: ReturnType<typeof setTimeout> | undefined;
  function watch(channelId: string, messages: LocalMessage[]) {
    let next = due.get(channelId) ?? Infinity;
    for (const m of messages) if (m.expiresAt) next = Math.min(next, Date.parse(m.expiresAt));
    if (next === Infinity) return;
    due.set(channelId, next);
    schedule();
  }
  /** One timer, for the next one of all conversations. */
  function schedule() {
    clearTimeout(dueTimer);
    if (stopped || !due.size) return;
    dueTimer = setTimeout(
      expire,
      Math.min(CLOCK_CHECK, Math.max(0, Math.min(...due.values()) - now())),
    );
  }
  async function expire() {
    for (const [channelId, at] of [...due]) {
      if (stopped) return;
      if (at > now()) continue;
      due.delete(channelId);
      await exclusive(() => current(channelId)).catch(() =>
        due.set(channelId, now() + CLOCK_CHECK),
      );
    }
    schedule();
  }

  /** Is `m` the line about this device? The second form is for a server that gives devices of both accounts the same id. */
  const isLine = (m: LocalMessage, user: string, device: string) =>
    m.status === 'device' &&
    m.authorId === user &&
    (m.id === `device-${device}` || m.id === `device-${device}-${user}`);
  /** `devices`: what the message came from or went to, by account. The lines about those devices stay above it. */
  async function upsert(m: LocalMessage, devices: Record<string, string[]> = {}) {
    const all = await readChannel(m.channelId);
    const i = all.findIndex((x) => x.id === m.id);
    if (i >= 0) all[i] = m;
    else all.push(m);
    // the same time is enough: the id decides then, and `device-…` sorts before `m…`. Not past another message: the server
    // says when a message was written, and an old date would take the line to where nobody looks
    const moved = all.filter(
      (x) =>
        x.createdAt > m.createdAt &&
        devices[x.authorId]?.some((d) => isLine(x, x.authorId, d)) &&
        !all.some(
          (y) => y.status !== 'device' && y.createdAt > m.createdAt && y.createdAt < x.createdAt,
        ),
    );
    for (const x of moved) x.createdAt = m.createdAt;
    await writeChannel(m.channelId, all);
    for (const x of moved) o.onDevice?.(x);
  }

  const readDevices = async (): Promise<Record<string, string[]>> => {
    try {
      return JSON.parse((await provider.vaultGet('dm-devices')) ?? '{}');
    } catch {
      return {};
    }
  };
  const writeDevices = (d: Record<string, string[]>) =>
    provider.vaultPut('dm-devices', JSON.stringify(d));

  // none of these is `dm-…`: that could be the log of a channel, and the server names those
  const SEEN = 'seen-devices';
  const PEERS = 'channel-peers';
  const DEVICE = 'device-id';
  const FETCHED = 'fetched-channels';
  const READING = 'reading-message';
  const UNSENT = 'unsent-messages';
  const ROTATED = 'rotated-keys';
  const COMPARED = 'compared-safety-numbers';
  const readHeld = async (): Promise<Held[]> =>
    JSON.parse((await provider.vaultGet(UNSENT)) ?? '[]');
  const writeHeld = (h: Held[]) => provider.vaultPut(UNSENT, JSON.stringify(h));
  const readFetched = async (): Promise<Record<string, Fetched>> =>
    JSON.parse((await provider.vaultGet(FETCHED)) ?? '{}');
  const readPeers = async (): Promise<Record<string, string>> =>
    JSON.parse((await provider.vaultGet(PEERS)) ?? '{}');
  /**
   * The other person of a conversation. The server's list says who, once: what this device has seen there stays, so the
   * server can't put someone else in their place later. Undefined when the list doesn't say, throws when it can't be read.
   */
  async function peerOf(channelId: string): Promise<string | undefined> {
    docName(channelId); // throws for an id that can't be one
    const known = own(await readPeers(), channelId);
    if (known) return known;
    const list = await (listing ??= api.listDirect().finally(() => (listing = undefined)));
    return exclusive(async () => {
      const peers = await readPeers();
      for (const c of list) {
        const peer = Array.isArray(c.members) ? c.members.find((m) => m !== userId) : undefined;
        if (peer && !own(peers, c.id)) peers[c.id] = peer;
      }
      await provider.vaultPut(PEERS, JSON.stringify(peers));
      return own(peers, channelId);
    });
  }

  // no fallback when it can't be read: an empty record makes everyone a first contact, and that hides new devices
  const readSeen = async (): Promise<Seen> => JSON.parse((await provider.vaultGet(SEEN)) ?? '{}');
  const writeSeen = (s: Seen) => provider.vaultPut(SEEN, JSON.stringify(s));
  /** an account whose device list is this one, none of them news */
  const metWith = (ids: string[]): Seen[string] => ({
    listed: true,
    ids: Object.fromEntries(ids.map((d) => [d, 0])),
  });

  /**
   * Add a line to the conversation for each of these devices of `user` that is new to us. `from` is the message that came
   * from the device; without it `ids` is the account's whole list, which is about to be sent to.
   * Call it inside `exclusive` and before the device gets a session. Then a line that can't be stored stops the send or
   * the read, and a device with a pinned key but no record here can only be one from before this record existed.
   */
  async function noteDevices(
    channelId: string,
    user: string,
    ids: string[],
    from?: { createdAt: string },
  ) {
    const all = await readSeen();
    const seen = (all[user] ??= { ids: {} });
    // the first list, or the first message while there is no list, says who they were when we met
    const met = seen.listed || (!!from && Object.keys(seen.ids).length > 0);
    let changed = false;
    if (!from && !seen.listed) seen.listed = changed = true;
    for (const id of ids) {
      if (user === userId && id === deviceId) continue;
      const known = Object.hasOwn(seen.ids, id);
      const since = known
        ? seen.ids[id]
        : met && !(await provider.identityOf(user, id))
          ? now()
          : 0;
      if (!known) {
        seen.ids[id] = since;
        changed = true;
      }
      if (!since) continue;
      const log = await readChannel(channelId);
      const had = log.find((m) => isLine(m, user, id));
      if (had) {
        if (!known) o.onDevice?.(had); // stored by a try that failed right after, so nobody has shown it yet
        continue;
      }
      // a new device of mine reads all my conversations: each one that is older than the device says so, on its next message
      if (known && log.every((m) => Date.parse(m.createdAt) > since + CLOCK_SKEW)) continue;
      // before sending the message has no time yet: go below the log, `upsert` moves the line if the server's clock is behind.
      // The same for a message that is older than others here, as its date may be a lie
      const newest = log.at(-1)?.createdAt ?? '';
      const createdAt =
        from && from.createdAt >= newest
          ? from.createdAt
          : new Date(Math.max(now(), (Date.parse(newest) || 0) + 1)).toISOString();
      const taken = log.some((m) => m.status === 'device' && m.id === `device-${id}`);
      const line: LocalMessage = {
        id: taken ? `device-${id}-${user}` : `device-${id}`,
        channelId,
        authorId: user,
        createdAt,
        text: '',
        outgoing: false,
        status: 'device',
      };
      await upsert(line);
      o.onDevice?.(line);
    }
    if (changed) await writeSeen(all);
  }

  // ---- this device -------------------------------------------------------------------------------

  async function setup(): Promise<string> {
    const registered = await provider.open(userId);
    const stored = meta.get(deviceKey);
    // the id is kept beside the keys too, as localStorage can be cleared on its own. That copy wins: it belongs to these keys
    const kept = registered
      ? await provider.vaultGet(DEVICE).catch((e) => {
          if (!stored) throw e; // no id at all means a first run that was cut short, which wipes
          return undefined;
        })
      : null;
    const id = kept ?? stored;
    if (registered && id) {
      if (kept === null) await provider.vaultPut(DEVICE, id).catch(() => {}); // the next start tries again
      if (id !== stored) meta.set(deviceKey, id);
      if (!(await provider.vaultGet(SEEN))) {
        // from before the lines about new devices: whoever was sent to so far is no news
        const old = Object.entries(await readDevices()).filter(([, ids]) => ids.length);
        await writeSeen(Object.fromEntries(old.map(([user, ids]) => [user, metWith(ids)])));
      }
      deviceId = id;
      return id;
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
    await provider.vaultPut(DEVICE, created.id).catch(() => {}); // the next start tries again
    deviceId = created.id;
    return created.id;
  }

  /** Register this device on first use. Safe to call often. */
  function ensureDevice(): Promise<string> {
    return (ready ??= setup()
      .then(async (id) => {
        const left = meta.get(comparedKey); // see `wipeDevice`
        if (left) {
          await provider.vaultPut(COMPARED, left);
          meta.set(comparedKey, null);
        }
        return id;
      })
      .catch((e) => {
        ready = undefined;
        throw e;
      }));
  }

  /**
   * Keep prekeys stocked and rotate the signed one weekly. Throws DeviceRemovedError if the server forgot us.
   * Safe to call often: calls that overlap share one run.
   */
  function maintain(): Promise<void> {
    return (maintaining ??= stock().finally(() => (maintaining = undefined)));
  }
  async function stock() {
    const id = await ensureDevice();
    const list = await api.listDevices();
    const mine = list.find((d) => d.id === id);
    if (!mine) throw new DeviceRemovedError();
    // my own devices are known from the start, not from the first send: one that is added in between is new
    await exclusive(async () => {
      const all = await readSeen();
      if (all[userId]?.listed) return;
      const met = metWith(list.map((d) => d.id));
      await writeSeen({ ...all, [userId]: { ...met, ids: { ...met.ids, ...all[userId]?.ids } } });
    });
    // only making the keys needs its turn: an upload that hangs must not hold up messages
    const left = mine.oneTimePreKeyCount ?? 100;
    // more than before the upload that failed: it did arrive, and a key must not be handed out twice
    if (spare && left > spare.left) spare = undefined;
    if (left < LOW_PREKEYS) {
      // try again with the same keys: the private halves of ones the server never got stay in the store for good
      spare ??= { left, keys: await exclusive(() => provider.replenish(100)) };
      await api.putKeys(id, spare.keys);
      spare = undefined;
    }
    if (now() - Number(meta.get(rotatedKey) ?? 0) > WEEK) {
      // try again with the same keys, also after a restart: each new pair drops the oldest, soon the one the server still hands out
      rotated ??= JSON.parse((await provider.vaultGet(ROTATED)) ?? 'null') ?? undefined;
      if (!rotated) {
        // a first message can only be read with the prekeys it was written for: read what waits in chats nobody opened
        await readAll();
        rotated = await exclusive(() => provider.rotateSigned());
        await provider.vaultPut(ROTATED, JSON.stringify(rotated));
      }
      await api.putKeys(id, rotated!);
      rotated = undefined;
      await provider.vaultDelete(ROTATED);
      meta.set(rotatedKey, String(now()));
    }
  }

  /**
   * Remove this device: from the server, then its keys, its messages and its id from here. Works when the key store can't be
   * opened, and may be called again. The service is of no use afterwards. Throws the provider's CryptoError when the local
   * files could not be deleted (nothing is forgotten then), and an ApiError when only the server could not be told:
   * everything here is gone, but it still lists the device.
   *
   * `byServer`: it is the server that says the device was removed. It may only want to be rid of the safety numbers, so the
   * conversations that had one will say that it changed. Nothing stays of them but ids and public keys.
   */
  async function wipeDevice(byServer = false) {
    const opened = await provider.open(userId).catch(() => false);
    const numbers =
      byServer && opened ? Object.entries(await readCompared().catch(() => ({}))) : [];
    const id =
      deviceId ??
      (opened ? await provider.vaultGet(DEVICE).catch(() => null) : null) ??
      meta.get(deviceKey);
    const untold = id
      ? await api.removeDevice(id).then(
          () => undefined,
          (e) => (e.status === 404 ? undefined : e),
        )
      : undefined;
    await provider.wipe();
    meta.set(deviceKey, null);
    meta.set(rotatedKey, null);
    const left = numbers.map(([channelId, c]): [string, Compared] => [
      channelId,
      { ...c, name: '', changed: true },
    ]);
    // none to be found the second time: what the first one left stays
    if (left.length || !byServer)
      meta.set(comparedKey, left.length ? JSON.stringify(Object.fromEntries(left)) : null);
    deviceId = null;
    // an open chat still holds this service: it must not register the device again
    ready = Promise.reject(new DeviceRemovedError());
    ready.catch(() => {});
    if (untold) throw untold;
  }

  // ---- sessions ----------------------------------------------------------------------------------

  async function fetchBundles(user: string): Promise<(DeviceBundle & { id: string })[]> {
    const list = (await api.userKeys(user)) as (DeviceBundle & { id: string })[];
    if (!list.every((d) => DEVICE_ID.test(d.id)))
      throw new Error("The server listed a device that can't be written to.");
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
      if (pinned && pinned !== b.identityKey)
        throw new IdentityChangedError(user, b.id, b.identityKey);
      if (await provider.hasSession(user, b.id)) continue;
      try {
        await provider.processBundle(user, b.id, b);
      } catch (e) {
        if (e instanceof CryptoError && e.code === 'identity_changed')
          throw new IdentityChangedError(user, b.id, e.identityKey ?? b.identityKey);
        throw e;
      }
    }
  }

  // ---- safety numbers ----------------------------------------------------------------------------

  const readCompared = async (): Promise<Record<string, Compared>> =>
    JSON.parse((await provider.vaultGet(COMPARED)) ?? '{}');
  const writeCompared = async (channelId: string, c: Compared | undefined) =>
    provider.vaultPut(COMPARED, JSON.stringify({ ...(await readCompared()), [channelId]: c }));

  /**
   * The safety number of a conversation. Asks the server for the devices of both people as they are now, but goes by the keys
   * this device really uses: its own, and for the others the one it knows them by.
   */
  async function safety(channelId: string): Promise<Safety> {
    await ensureDevice();
    const peer = await peerOf(channelId);
    const listed = peer ? await fetchBundles(peer) : [];
    if (!peer || !listed.length) throw new NoPeerDevicesError();
    const others = (await fetchBundles(userId)).filter((b) => b.id !== deviceId);
    return exclusive(async () => {
      const seen = await readSeen();
      const keysOf = (user: string, list: typeof listed) =>
        Promise.all(
          list.map(async (b) => (await provider.identityOf(user, b.id)) ?? b.identityKey),
        );
      const goneOf = (user: string, list: typeof listed) =>
        Object.keys(own(seen, user)?.ids ?? {}).filter(
          (id) => id !== deviceId && !list.some((b) => b.id === id),
        ).length;
      const mine = [await provider.ownIdentity(), ...(await keysOf(userId, others))];
      const theirs = await keysOf(peer, listed);
      for (const k of mine) await covered(channelId, userId, k);
      for (const k of theirs) await covered(channelId, peer, k);
      return {
        number: await safetyNumber(mine, theirs),
        mine,
        theirs,
        gone: goneOf(userId, others) + goneOf(peer, listed),
        seen: await seenIn(channelId),
      };
    });
  }
  async function seenIn(channelId: string) {
    const seen = await readSeen();
    return [userId, own(await readPeers(), channelId) ?? ''].reduce(
      (n, user) => n + Object.keys(own(seen, user)?.ids ?? {}).length,
      0,
    );
  }
  /**
   * The user has compared it with the other person and both have the same. `null`: go on without. Throws when a device has
   * turned up since `s` was worked out: they have not looked at that one.
   */
  const compare = (channelId: string, s: Safety | null, name = '') =>
    exclusive(async () => {
      if (s && (await seenIn(channelId)) !== s.seen)
        throw new Error(
          'A new device turned up while you compared. Close this and compare the number again.',
        );
      await writeCompared(
        channelId,
        s ? { mine: s.mine, theirs: s.theirs, at: now(), name } : undefined,
      );
    });
  const compared = (channelId: string): Promise<Compared | undefined> =>
    exclusive(async () => own(await readCompared(), channelId));
  /**
   * Is this the key of a device that the user has compared, if they did, and as one of the same person? When not, that is
   * remembered. Call it inside `exclusive`.
   */
  async function covered(channelId: string, user: string, key: string | null): Promise<boolean> {
    const c = own(await readCompared(), channelId);
    if (!c || (key && (user === userId ? c.mine : c.theirs).includes(key))) return true;
    if (!c.changed) await writeCompared(channelId, { ...c, changed: true });
    return false;
  }

  // ---- sending -----------------------------------------------------------------------------------

  /**
   * After a lost answer: is the message already on the server? It is ours (this account), came from this device (so
   * no envelope for this device came back), is not stored here yet, is from around the time of the first try and has the
   * commitment of this very message (servers before that field: the oldest that fits). If it is stored here, only the
   * small record for the list failed, and storing it again repairs that.
   */
  async function recover(channelId: string, a: SendAttempt): Promise<LocalMessage | null> {
    await ensureDevice();
    const log = await exclusive(() => readChannel(channelId));
    const stored = log.find((m) => m.outgoing && m.raw === a.raw);
    if (stored) {
      await exclusive(() => upsert(stored));
      return stored;
    }
    const known = new Set(log.map((m) => m.id));
    const early = (w: WireMessage) =>
      Date.parse(w.createdAt) < (a.after ? Date.parse(a.after) : a.since) - CLOCK_SKEW;
    const fits = (w: WireMessage) =>
      w.author.id === userId &&
      !w.ciphertext &&
      !known.has(w.id) &&
      !w.id.startsWith('device-') &&
      (w.commitment ? w.commitment === a.commitment : !early(w));
    // back to when it was written: after a restart any number of newer messages can be in front of it
    let lost: WireMessage | undefined;
    let before: string | undefined;
    for (let n = 0; ; n++) {
      // 20,000 messages: a server that always has more would keep every other message waiting
      if (n > 200) throw new ApiError(0, 'Could not find out whether this message was sent.');
      const page = await api.history(channelId, before ? { before, limit: 100 } : { limit: 20 });
      const list = inOrder(page.messages);
      lost = list.find(fits) ?? lost;
      if (lost?.commitment || !page.hasMore || !list.length || early(list[0])) break;
      before = list[0].id;
    }
    if (!lost) return null;
    const msg: LocalMessage = {
      id: lost.id,
      channelId,
      authorId: userId,
      createdAt: lost.createdAt,
      expiresAt: lost.expiresAt ?? null,
      text: a.text,
      ...(a.replyTo ? { replyTo: a.replyTo } : {}),
      raw: a.raw,
      frankingKey: a.frankingKey,
      outgoing: true,
      status: 'ok',
    };
    await exclusive(async () => upsert(unlessGone(msg), await readDevices()));
    return unlessGone(msg);
  }

  async function send(
    channelId: string,
    peerId: string,
    text: string,
    opts: {
      replyTo?: string;
      expiresIn?: number;
      attempt?: SendAttempt;
      key?: string;
      at?: string;
    } = {},
  ): Promise<LocalMessage> {
    const me = await ensureDevice();
    // `peerId` may come from a link or from a server that changed its mind
    const peer = await peerOf(channelId);
    if (peer && peer !== peerId) throw new PeerChangedError();
    if (opts.attempt) {
      const { attempt } = opts;
      const already = await recover(channelId, attempt).catch((e) => {
        throw new SendUncertainError(e, attempt);
      });
      if (already) {
        await release(opts.key ?? attempt.commitment);
        return already;
      }
    }
    const sealed = opts.attempt
      ? {
          bytes: b64dec(opts.attempt.raw),
          frankingKey: b64dec(opts.attempt.frankingKey),
          commitment: b64dec(opts.attempt.commitment),
        }
      : await seal({ text, replyTo: opts.replyTo, to: peerId });
    if (opts.attempt) {
      text = opts.attempt.text;
      opts = { ...opts, replyTo: opts.attempt.replyTo };
    }
    const commitment = b64enc(sealed.commitment);
    const attempt: SendAttempt = opts.attempt ?? {
      since: now(),
      after: (await last(channelId))?.createdAt,
      text,
      ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
      raw: b64enc(sealed.bytes),
      frankingKey: b64enc(sealed.frankingKey),
      commitment,
    };
    const key = opts.key ?? commitment;
    // written down before it can reach the server, or closing the app in between would lose it here
    await hold({
      key,
      channelId,
      text,
      at: opts.at ?? new Date(attempt.since).toISOString(),
      attempt,
    });

    let cache = await readDevices();
    let fresh: Record<string, (DeviceBundle & { id: string })[]> = {};
    // first time with these people: ask the server who they are (this is what consumes one-time prekeys)
    for (const user of new Set([peerId, userId])) {
      // an empty list is asked for again: they may have set up since
      if (!cache[user]?.length) fresh[user] = await fetchBundles(user);
    }
    cache = await readDevices();

    for (let tries = 0; ; tries++) {
      const envelopes: WireEnvelope[] = [];
      await exclusive(async () => {
        for (const user of [peerId, userId]) {
          const others = () => (cache[user] ?? []).filter((d) => !(user === userId && d === me));
          // a device we know about but never opened a session with (an earlier send failed half way), or that never answered. It
          // can be gone by now
          for (const d of others())
            if (!fresh[user] && !(await provider.hasSession(user, d)))
              fresh[user] = await fetchBundles(user);
          if (fresh[user]) cache[user] = fresh[user].map((b) => b.id);
          const ids = others();
          if (user === peerId && ids.length === 0) throw new NoPeerDevicesError();
          await noteDevices(channelId, user, cache[user] ?? []);
          for (const d of ids)
            if (
              !(await covered(
                channelId,
                user,
                fresh[user]?.find((b) => b.id === d)?.identityKey ??
                  (await provider.identityOf(user, d)),
              ))
            )
              throw new SafetyChangedError(user);
          if (fresh[user]) await establish(user, fresh[user]);
          for (const d of ids) {
            const enc = await provider.encrypt(user, d, sealed.bytes);
            envelopes.push({ deviceId: d, type: enc.type, body: wrapBody(me, b64dec(enc.body)) });
          }
        }
      });
      try {
        const res = await api.send(channelId, {
          envelopes,
          commitment,
          nonce: commitment,
          ...(opts.expiresIn ? { expiresIn: opts.expiresIn } : {}),
        });
        const msg: LocalMessage = {
          id: res.id,
          channelId,
          authorId: userId,
          createdAt: dated(res.createdAt) ?? new Date(now()).toISOString(),
          expiresAt: res.expiresAt ?? null,
          text,
          ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
          raw: b64enc(sealed.bytes),
          frankingKey: b64enc(sealed.frankingKey),
          outgoing: true,
          status: 'ok',
        };
        await exclusive(async () => {
          // it would take the place of what is there under this name, without a trace. By the nonce the server can also answer with
          // this very message
          if (
            msg.id.startsWith('device-') ||
            (await readChannel(channelId)).some((m) => m.id === msg.id && m.raw !== msg.raw)
          )
            throw new Error('The server gave the message the name of another one.');
          await upsert(unlessGone(msg), cache);
        });
        await release(key);
        return unlessGone(msg);
      } catch (e) {
        // no answer, or a server error: it may have stored the message anyway. Anything else that is no answer of the
        // server went wrong after it took the message (this device could not store it)
        if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500)
          throw new SendUncertainError(e as Error, attempt);
        // 409: our device lists were out of date. Nothing was stored, so look again and resend.
        // Without the lists it is about something else that trying again does not change.
        if (e.status !== 409 || !(e.body?.missing || e.body?.extra) || tries >= MAX_RETRIES - 1)
          throw e;
        const missing: string[] = e.body?.missing ?? [];
        const extra: string[] = Array.isArray(e.body?.extra) ? e.body.extra.filter(isId) : [];
        fresh = {};
        for (const user of [peerId, userId]) fresh[user] = await fetchBundles(user);
        cache = await readDevices();
        if (!(cache[peerId] ?? []).length) throw new NoPeerDevicesError();
        await exclusive(async () => {
          await finish(); // the provider may have the only copy of a message from there
          for (const d of extra)
            for (const user of [peerId, userId]) await provider.forgetDevice(user, d);
        });
        void missing; // new devices are covered by the refetch: they have no session yet, so `establish` builds one
      }
    }
  }

  /** Write down a message that is about to be sent. Rejects when the vault does not take it. */
  function hold(h: Held): Promise<void> {
    ours.add(h.key);
    return exclusive(async () =>
      writeHeld([...(await readHeld()).filter((x) => x.key !== h.key), h]),
    );
  }
  /** It arrived, or the user threw it away. If that can't be written, `unsent` finds the message in the log next time. */
  function release(key: string): Promise<void> {
    return exclusive(async () => {
      const all = await readHeld();
      if (all.some((h) => h.key === key)) await writeHeld(all.filter((h) => h.key !== key));
    }).catch(() => {});
  }
  /**
   * What an earlier run of the app was sending when it was closed. `sent`: the server has it after all, and it is in the log
   * now. Otherwise it did not arrive, or nobody can say right now; it is kept, and only the user sends it again.
   */
  async function unsent(): Promise<{ held: Held; sent?: LocalMessage }[]> {
    await ensureDevice();
    const out: { held: Held; sent?: LocalMessage }[] = [];
    for (const held of await exclusive(readHeld)) {
      if (ours.has(held.key)) continue;
      const sent = held.attempt && (await recover(held.channelId, held.attempt).catch(() => null));
      if (sent) await release(held.key);
      // sent again or thrown away in the meantime
      else if (ours.has(held.key) || !(await exclusive(readHeld)).some((h) => h.key === held.key))
        continue;
      out.push({ held, ...(sent ? { sent } : {}) });
    }
    return out;
  }

  // ---- receiving ---------------------------------------------------------------------------------

  const unreadable = ({
    id,
    channelId,
    author,
    createdAt,
    expiresAt,
  }: Sealed['wire']): LocalMessage => ({
    id,
    channelId,
    authorId: author.id,
    createdAt,
    expiresAt: expiresAt ?? null,
    text: '',
    outgoing: author.id === userId,
    status: 'undecryptable',
  });

  async function decryptInto({ wire, env }: Sealed): Promise<LocalMessage> {
    const base = unreadable(wire);
    const { commitment, frankingTag } = wire;
    const franking = {
      ...(commitment ? { commitment } : {}),
      ...(frankingTag ? { frankingTag } : {}),
    };
    try {
      const bytes = await provider.decrypt(
        wire.author.id,
        env.senderDeviceId,
        env.type,
        b64dec(env.body),
        readName(wire),
      );
      const p = openPayload(bytes);
      // the server lets a message be reported only if this fits. A server from before the field sends none
      if (commitment && b64enc(await hmac(b64dec(p.frankingKey), bytes)) !== commitment)
        throw new Error('bad commitment');
      if (base.outgoing && p.to) {
        const peers = await readPeers();
        const known = own(peers, wire.channelId);
        if (known && known !== p.to) throw new Error('written to somebody else');
        if (!known)
          await provider.vaultPut(PEERS, JSON.stringify({ ...peers, [wire.channelId]: p.to }));
      }
      await covered(
        wire.channelId,
        wire.author.id,
        await provider.identityOf(wire.author.id, env.senderDeviceId),
      );
      return {
        ...base,
        text: p.text,
        ...(p.replyTo ? { replyTo: p.replyTo } : {}),
        raw: b64enc(bytes),
        frankingKey: p.frankingKey,
        ...franking,
        status: 'ok',
      };
    } catch (e) {
      // trouble with the store and not with the message: the provider has put its keys back, so it can be read later
      if (e instanceof CryptoError && (e.code === 'io' || e.code === 'not_open')) throw e;
      if (e instanceof CryptoError && e.code === 'identity_changed') {
        await covered(wire.channelId, wire.author.id, e.identityKey ?? null);
        return {
          ...base,
          status: 'identity',
          pending: {
            ...env,
            ...(e.identityKey ? { identityKey: e.identityKey } : {}),
            ...franking,
          },
        };
      }
      return base;
    }
  }

  /**
   * Decrypt a message and store it. A message can be decrypted once, except that the provider repeats the last one it read.
   * So it is written down first, and nothing else is read before it is stored: see `finish`.
   */
  async function readInto(
    { wire: { id, channelId, author, createdAt, expiresAt, commitment, frankingTag }, env }: Sealed,
    again = false,
  ): Promise<LocalMessage> {
    const s: Sealed = {
      wire: {
        id,
        channelId,
        author: { id: author.id },
        createdAt,
        expiresAt,
        commitment,
        frankingTag,
      },
      env,
    };
    if (gone.has(id)) {
      const left = mark(unreadable(s.wire), 'deleted');
      await upsert(left);
      return left;
    }
    await provider.vaultPut(READING, JSON.stringify({ ...s, again }));
    const m = await decryptInto(s);
    reading = s;
    await upsert(m, { [author.id]: [env.senderDeviceId] });
    reading = undefined;
    return m;
  }
  /** Store the message that was being read when the vault failed or the app was closed. Call it before reading another one. */
  async function finish() {
    if (reading === undefined) return;
    const s: (Sealed & { again?: boolean }) | null =
      reading ?? JSON.parse((await provider.vaultGet(READING)) ?? 'null');
    if (s) {
      const had = (await readChannel(s.wire.channelId)).find((m) => m.id === s.wire.id);
      // after a restart one more try is all it gets: a message that brings the app down must not do so at every start
      if (!had || (had.status === 'identity' && !s.again)) {
        if (s.again) await upsert(unreadable(s.wire));
        else await readInto(s, reading === null);
        late.add(s.wire.id);
      } else if (!isMessage(had)) await provider.forgetRead([readName(s.wire)]); // it went under a version that left its text there
    }
    reading = undefined;
  }

  /**
   * Read one message from the socket or from history. Returns null when it is not ours to read or already known, and when
   * its author is not one of the two people of the conversation. Throws an ApiError when the server can't say who they are
   * right now: nothing was used up then, so the message can be read later.
   */
  async function ingest(wire: WireMessage): Promise<LocalMessage | null> {
    await ensureDevice(); // `read` has to know which device this is
    return read(wire, wire.author.id === userId ? undefined : await peerOf(wire.channelId));
  }
  function read(wire: WireMessage, peer: string | undefined): Promise<LocalMessage | null> {
    return exclusive(async () => {
      // before anything is decrypted, trusted or stored: only the two people write here, and the message can't say who they are
      if (wire.author.id !== userId && wire.author.id !== peer) return null;
      if (wire.id.startsWith('device-')) return null; // the id of a line about a new device: it would take the line's place
      const createdAt = dated(wire.createdAt);
      if (!createdAt) return null;
      wire = { ...wire, createdAt };
      const env = wire.ciphertext;
      if (!env || env.deviceId !== deviceId) return null;
      await finish();
      const known = (await readChannel(wire.channelId)).find((m) => m.id === wire.id);
      if (known) return late.delete(wire.id) ? known : null; // a ratchet can read a message once only; the stored copy is the message
      let parsed: { senderDeviceId: string; signalMessage: Uint8Array };
      try {
        parsed = unwrapBody(env.body);
        if (!DEVICE_ID.test(parsed.senderDeviceId)) throw new Error('no device id');
      } catch {
        const m = unreadable(wire);
        await upsert(m);
        return m;
      }
      // this device knows what it sent and never writes to itself: the server is putting words in my mouth
      if (wire.author.id === userId && parsed.senderDeviceId === deviceId) return null;
      await noteDevices(wire.channelId, wire.author.id, [parsed.senderDeviceId], wire);
      return readInto({
        wire,
        env: {
          senderDeviceId: parsed.senderDeviceId,
          type: env.type,
          body: b64enc(parsed.signalMessage),
        },
      });
    });
  }

  /** The user accepted a changed key: trust it and read what was waiting. Returns the messages that became readable. */
  async function acceptIdentity(
    user: string,
    device: string,
    identityKey: string,
    channelId?: string,
  ): Promise<LocalMessage[]> {
    return exclusive(async () => {
      await finish(); // first, or it would read a waiting message itself once the key is trusted
      await provider.trustIdentity(user, device, identityKey);
      const out: LocalMessage[] = [];
      if (!channelId) return out;
      await covered(channelId, user, identityKey);
      for (const m of await readChannel(channelId)) {
        if (
          m.status !== 'identity' ||
          !m.pending ||
          m.authorId !== user ||
          m.pending.senderDeviceId !== device
        )
          continue;
        const { commitment, frankingTag, senderDeviceId, type, body } = m.pending;
        out.push(
          await readInto({
            wire: { ...m, author: { id: user }, commitment, frankingTag },
            env: { senderDeviceId, type, body },
          }),
        );
      }
      return out;
    });
  }

  /**
   * Bring a conversation up to date from the server and return everything readable, oldest first. It asks for older messages
   * until nothing this device can read is missing, but only so many at a time and only while the server answers. `hasMore`
   * says that something is still missing before `since`, and `earlier` goes on from there. Stored messages from before the
   * hole are returned too. `failed`: the key store could not read some messages right now, the next load tries them again.
   */
  async function load(
    channelId: string,
    { earlier }: { earlier?: boolean } = {},
  ): Promise<{ messages: LocalMessage[]; hasMore: boolean; since?: string; failed: boolean }> {
    await ensureDevice();
    const had: Fetched | undefined = (await readFetched())[channelId];
    // `joined`: past the newest message of the last load, where that one ended is where this one goes on
    let joined = !!earlier && !!had?.oldest;
    let newest = joined ? had?.newest : undefined;
    let oldest = joined ? had?.oldest : undefined;
    let done = false;
    const found: WireMessage[] = [];
    const named: string[] = [];
    for (let n = joined ? MAX_PAGES - 1 : 0; n < MAX_PAGES && !done; n++) {
      let page;
      requests++;
      try {
        page = await api.history(channelId, oldest && { before: oldest.id, limit: 100 });
      } catch (e) {
        if (!found.length) throw e;
        break; // what did come is worth showing
      }
      const list = inOrder(page.messages);
      found.push(...list);
      named.push(...(page.deleted ?? []));
      newest ??= list.at(-1);
      oldest = list[0] ?? oldest;
      const goal = joined ? had?.floor : had?.newest;
      const reached = !!goal && list.some((w) => w.id === goal.id || w.createdAt < goal.createdAt);
      if (reached && !joined && had?.oldest) {
        joined = true;
        oldest = had.oldest;
      } else {
        // the other person's message without an envelope for this device is from before it existed, and so are all older ones
        done =
          reached ||
          !page.hasMore ||
          !list.length ||
          list.some((w) => !w.ciphertext && w.author.id !== userId);
      }
    }

    const mine = found.filter((w) => w.ciphertext && w.channelId === channelId).sort(byTime); // the ratchet moves in this order
    // once for all: when the other person is gone the server lists nobody, and every message would ask again
    const theirs = mine.some((w) => w.author.id !== userId);
    const peer = theirs ? await peerOf(channelId) : undefined;
    const fresh: LocalMessage[] = [];
    let failed = false;
    for (const w of mine) {
      const m = await read(w, peer).catch(() => void (failed = true));
      if (m) fresh.push(m);
    }
    // after the messages, as one that was deleted while the page was made is in both lists
    let left: LocalMessage[] = [];
    if (named.length) left = await allDeleted(channelId, named).catch(() => ((failed = true), []));
    if (fresh.length) o.onRead?.(fresh.map((m) => left.find((x) => x.id === m.id) ?? m));
    if (left.length) o.onDeleted?.(left);

    const point = ({ id, createdAt }: Mark): Mark => ({ id, createdAt });
    const floor = joined || had?.oldest ? had?.floor : had?.newest;
    const messages = await exclusive(async () => {
      // one that was read but not stored can have expired since: then nothing on the page leads to it
      await finish().catch(() => (failed = true));
      // not when some were left unread, for now or because nobody could say who the other person is: the next load comes past them again
      if (newest && !failed && !(theirs && !peer)) {
        const now: Fetched = {
          newest: point(newest),
          ...(done ? {} : { oldest: point(oldest!), ...(floor ? { floor } : {}) }),
        };
        await provider.vaultPut(
          FETCHED,
          JSON.stringify({ ...(await readFetched()), [channelId]: now }),
        );
      }
      return current(channelId);
    });
    return { messages, hasMore: !done, ...(done ? {} : { since: oldest!.createdAt }), failed };
  }

  /**
   * Load every conversation, as nothing says where something new is: for what was sent while the app was closed or the socket
   * down. One that fails does not stop the others. Called again while it runs, it also reads again what it has read already.
   * Rejects when the server can't be reached or is asked too often; the next call begins with what is left.
   */
  async function readAll(): Promise<void> {
    const list = await Promise.all(
      (await api.listDirect()).map(async ({ id }) => ({
        id,
        at: (await last(id).catch(() => undefined))?.createdAt ?? '',
      })),
    );
    // people who never wrote before, then the newest
    list.sort((a, b) => Number(!!a.at) - Number(!!b.at) || b.at.localeCompare(a.at));
    for (const { id } of list) todo.add(id);
    while (todo.size) await (running ??= readTodo().finally(() => (running = undefined)));
  }
  async function readTodo() {
    let from = requests;
    for (const id of todo) {
      if (requests - from >= REQUESTS_PER_MINUTE) {
        await new Promise<void>((r) => {
          const pause = setTimeout(r, 60_000);
          wake = () => (clearTimeout(pause), r());
        });
        from = requests;
      }
      if (stopped) throw new ApiError(0, 'Stopped.');
      todo.delete(id);
      await load(id).catch((e) => {
        if (e instanceof ApiError && (e.status === 0 || e.status === 429)) throw e; // that is not about this conversation
      });
    }
  }
  /** No more work in the background: signed out, or another account. */
  function stop() {
    stopped = true;
    wake();
    clearTimeout(dueTimer);
  }

  /** Messages already stored on this device, without asking the server. */
  function local(channelId: string): Promise<LocalMessage[]> {
    return exclusive(() => current(channelId));
  }

  /**
   * The newest readable message of a conversation, for the list. Reads one small record, not the whole log;
   * a conversation written before that record existed is read once in full and gets one.
   */
  async function last(channelId: string): Promise<LocalMessage | undefined> {
    return exclusive(async () => {
      const shown = (m: LocalMessage) => isMessage(m) && live(m);
      try {
        const raw = await provider.vaultGet(lastName(channelId));
        if (raw) {
          const m = JSON.parse(raw).message;
          if (m === null) return undefined;
          if (shown(m)) {
            watch(channelId, [m]);
            return m;
          }
        }
      } catch {
        /* fall through to the full log */
      }
      const all = await current(channelId);
      if (all.length && !(await provider.vaultGet(lastName(channelId))))
        await writeChannel(channelId, all);
      return all.findLast(shown);
    });
  }

  /**
   * The server says that the author deleted a message. Its text goes, but not without a trace: nobody can check who wanted it
   * gone. Returns what is left of it, or nothing when it is not here.
   */
  const deleted = async (channelId: string, id: string): Promise<LocalMessage | undefined> =>
    (await allDeleted(channelId, [id]))[0];
  /** The same for many: what is left of those that are here. */
  function allDeleted(channelId: string, ids: string[]): Promise<LocalMessage[]> {
    return exclusive(async () => {
      const log = await readChannel(channelId);
      for (const id of ids) gone.add(id); // also when it is here: a send that is not through yet would show it again
      await provider.forgetRead(ids.map((id) => readName({ id, channelId }))); // also when it is not: it may not have been stored
      const all = new Set(ids);
      const left = new Map(
        log.filter((m) => all.has(m.id) && isMessage(m)).map((m) => [m.id, mark(m, 'deleted')]),
      );
      if (left.size)
        await writeChannel(
          channelId,
          log.map((m) => left.get(m.id) ?? m),
        );
      return [...left.values()];
    });
  }

  /** Report a message of the other person: only this shows it to the staff of the server, which checks that it was not made up. */
  async function report(
    channelId: string,
    id: string,
    category: ReportCategory,
    reason?: string,
  ): Promise<void> {
    const m = (await local(channelId)).find((x) => x.id === id);
    if (!m || m.outgoing || !m.raw || !m.frankingKey)
      throw new Error("This message can't be reported.");
    const { raw: plaintext, frankingKey, commitment, frankingTag } = m;
    await api.report({
      channelId,
      messageId: id,
      category,
      reason,
      plaintext,
      frankingKey,
      commitment,
      frankingTag,
    });
  }

  return {
    get deviceId() {
      return deviceId;
    },
    ensureDevice,
    maintain,
    peer: peerOf,
    safety,
    compare,
    compared,
    wipeDevice,
    stop,
    send,
    hold,
    release,
    unsent,
    readAll,
    ingest,
    acceptIdentity,
    load,
    local,
    last,
    deleted,
    report,
  };
}

export type DmService = ReturnType<typeof createDmService>;
