import { emitter } from '$lib/events';
import { derived, get, writable } from 'svelte/store';
import { currentUser } from '$lib/store.svelte';
import { hasSession, onSessionEnd } from '$lib/api/session';
import { scoped } from '$lib/api/host';
import { isDm, noteDeleted, noteDirect, recountDirect, unread } from '$lib/api/unread';
import { announce, plainText } from '$lib/a11y';
import { shortName } from '$lib/address';
import type { WireMessage } from './api';
import { appApi } from './client';
import { ApiError } from './errors';
import { conversations } from './peers';
import { CryptoError, getProvider } from './crypto';
import {
  DeviceRemovedError,
  createDmService,
  type DmService,
  type LocalMessage,
  type SendAttempt,
} from './service';
import { isMessage, snippet } from './format';

export type DmStatus =
  | { status: 'idle' }
  /** the web build: Signal cannot run in a browser. Or an app that was built without it */
  | { status: 'off' }
  | { status: 'starting' }
  | { status: 'ready' }
  | { status: 'removed' }
  | { status: 'error'; message: string };

export const dmState = writable<DmStatus>({ status: 'idle' });
/**
 * every message that was just read from the socket, and every line about a new device (status `device`) when it is stored
 * or moves up; the open DM view merges the ones for its channel by id
 */
export const dmIncoming = emitter<LocalMessage>();
/** the socket is open, or has joined more channels: messages sent before were not pushed */
export const dmReconnected = emitter<void>();
/** what is left of a message that was deleted; it takes the place of the message */
export const dmDeleted = emitter<LocalMessage>();
/** the time of some messages ran out: the whole log of that conversation, without them */
export const dmExpired = emitter<{ channelId: string; messages: LocalMessage[] }>();

/**
 * The last message of each conversation, for the list. Built only from messages this device has already
 * decrypted; it lives in memory and nothing readable is added to the server or to localStorage.
 */
export const dmPreviews = writable<Record<string, { id: string; text: string; at: string }>>({});
export function notePreview(m: LocalMessage) {
  if (!isMessage(m)) return;
  dmPreviews.update((p) => {
    const cur = p[m.channelId];
    if (cur && cur.at > m.createdAt) return p;
    return { ...p, [m.channelId]: { id: m.id, text: snippet(m), at: m.createdAt } };
  });
}

/** The message in the list is gone: show the one before it, or nothing. */
function setPreview(channelId: string, left?: LocalMessage) {
  dmPreviews.update((p) => {
    const { [channelId]: _gone, ...rest } = p;
    return left
      ? { ...rest, [channelId]: { id: left.id, text: snippet(left), at: left.createdAt } }
      : rest;
  });
}

/** A message on its way out: shown at once, and kept with its text if it cannot be sent (in the vault too, see `Held`). */
export type Out = {
  /** unique across restarts: `DmService.hold` keeps the message under it */
  key: string;
  text: string;
  at: string;
  state: 'sending' | 'failed';
  /** why it failed, when the reader can fix it: a key changed, or a device is not part of the safety number they compared */
  why?: 'identity' | 'safety';
  /** set when the server may already have the message (the answer was lost): a retry looks for it before sending again */
  attempt?: SendAttempt;
};
/** Per conversation, so a send that is still going (or has failed) is there when you come back to the chat. */
export const dmOutbox = writable<Record<string, Out[]>>({});

const meta = {
  get(key: string) {
    try {
      return localStorage.getItem(scoped(key));
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null) {
    try {
      if (value === null) localStorage.removeItem(scoped(key));
      else localStorage.setItem(scoped(key), value);
    } catch {
      /* private mode: the device id would be lost, so this device registers again next time */
    }
  },
};

let service: DmService | undefined;
/** the last one started, also when its key store could not be opened: removing the device is the way out then */
let latest: DmService | undefined;
let serviceFor: string | undefined;
let starting: Promise<DmService | undefined> | undefined;

/** The id to IDENTIFY with: the live one, or the stored one while the key store is still opening. */
export const dmDeviceId = () => {
  const me = get(currentUser)?.id;
  return (told =
    service?.deviceId ?? (me && getProvider().available ? meta.get(`dm-device:${me}`) : null));
};
let told: string | null | undefined;
export const dmService = () => service;

/**
 * Get encrypted messages ready: open the key store, register this device on first use, top up prekeys.
 * Does nothing on the web. Safe to call from several places; it runs once per signed-in user.
 */
export function startDm(): Promise<DmService | undefined> {
  const me = get(currentUser)?.id;
  if (!me) return Promise.resolve(undefined);
  if (!getProvider().available) {
    dmState.set({ status: 'off' });
    return Promise.resolve(undefined);
  }
  // set up again after a restart only, or removing a device would last until the next page
  if (get(dmState).status === 'removed') return Promise.resolve(undefined);
  if (starting && serviceFor === me) return starting;
  stopUpkeep();
  if (serviceFor && serviceFor !== me) {
    dmPreviews.set({});
    dmOutbox.set({});
  }
  serviceFor = me;
  dmState.set({ status: 'starting' });
  const svc = createDmService({
    provider: getProvider(),
    api: appApi(() => svc.deviceId),
    userId: me,
    meta,
    deviceName: deviceName(),
    onDevice: dmIncoming.emit,
    onExpired: (channelId, messages) => {
      if (serviceFor !== me) return;
      announce(''); // its text may be what the screen reader was told last
      const shown = get(dmPreviews)[channelId]?.id;
      if (shown && !messages.some((m) => m.id === shown && isMessage(m)))
        setPreview(channelId, messages.findLast(isMessage));
      dmExpired.emit({ channelId, messages });
    },
    onRead: (messages) => messages.forEach(arrived),
    onDeleted: (left) => {
      if (serviceFor !== me) return;
      for (const m of left) {
        noteDeleted(m.id);
        void showDeleted(m, m);
      }
      void recount(); // those that an earlier run of the app has counted
    },
  });
  latest = svc;
  starting = (async () => {
    try {
      await svc.ensureDevice();
      if (serviceFor !== me) return undefined; // somebody else has signed in meanwhile
      service = svc;
      dmState.set({ status: 'ready' });
      if (hasSession()) startUpkeep(svc);
      return svc;
    } catch (e) {
      starting = undefined;
      dmState.set({
        status: 'error',
        message:
          e instanceof CryptoError || e instanceof Error
            ? e.message
            : 'Could not start encrypted messages.',
      });
      return undefined;
    }
  })();
  return starting;
}

/** how often `startUpkeep` looks again while the app stays open; others use prekeys up when they write to us first */
const UPKEEP = 60 * 60_000;
let stopUpkeep = () => {};
/** Look after the prekeys of `svc`, and after messages that were missed or not sent: now, every hour and after a reconnect, until `stopUpkeep`. */
function startUpkeep(svc: DmService) {
  stopUpkeep();
  // all of it is housekeeping: a failure here must not block messaging, and the next run tries again
  const run = () => {
    svc.maintain().catch((e) => {
      // an answer that comes after the stop may be about another account's devices: it must not wipe these keys
      if (e instanceof DeviceRemovedError && stopUpkeep === stop) onRemoved(svc);
    });
    svc.readAll().catch(() => {});
    showUnsent(svc).catch(() => {});
  };
  const timer = setInterval(run, UPKEEP);
  const offReconnected = dmReconnected.on(run);
  const stop = () => {
    clearInterval(timer);
    offReconnected();
    svc.stop();
    stopUpkeep = () => {};
  };
  stopUpkeep = stop;
  run();
}
/** Messages that were on their way when the app was closed: in the log if the server has them, or as not sent. */
async function showUnsent(svc: DmService) {
  for (const { held, sent } of await svc.unsent()) {
    if (svc !== service) return;
    if (sent) arrived(sent);
    dmOutbox.update((all) => {
      const rest = (all[held.channelId] ?? []).filter((o) => o.key !== held.key);
      const { key, text, at, attempt } = held;
      return {
        ...all,
        [held.channelId]: sent
          ? rest
          : [...rest, { key, text, at, state: 'failed' as const, attempt }].sort((a, b) =>
              a.at.localeCompare(b.at),
            ),
      };
    });
  }
}
onSessionEnd(() => {
  stopUpkeep();
  starting = undefined; // signing in again starts over, upkeep included
});

function deviceName() {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Mac OS/.test(ua)
      ? 'macOS'
      : /Android/.test(ua)
        ? 'Android'
        : /Linux/.test(ua)
          ? 'Linux'
          : '';
  return os ? `Delta app on ${os}` : 'Delta app';
}

/** The server forgot this device (revoked elsewhere): drop its keys and go back to a clean start. */
export async function onRemoved(svc?: DmService) {
  if (!svc) {
    // the socket starts with the id in localStorage and can be faster than the key store. If the keys have another one, it
    // is not them that were refused. Nobody can tell before they are open; the first `maintain` asks the server then
    svc = service;
    if (!svc || (told && told !== svc.deviceId)) return;
  }
  stopUpkeep();
  await svc.wipeDevice(true).then(forget, (e) => {
    // the server need not hear it from us, but files that could not be deleted are still here
    if (e instanceof ApiError) forget();
    else dmState.set({ status: 'error', message: e.message });
  });
}
/**
 * Settings > Remove this device, also when its key store can't be opened. Throws a CryptoError when the files here could not
 * be deleted (try again), and an ApiError when they were but the server could not be told: it still lists the device then.
 */
export async function removeThisDevice() {
  const svc = (await startDm()) ?? latest;
  stopUpkeep();
  await svc?.wipeDevice().catch((e) => {
    if (e instanceof ApiError) forget();
    else dmState.set({ status: 'error', message: e.message });
    throw e;
  });
  forget();
}
function forget() {
  service = undefined;
  latest = undefined;
  starting = undefined;
  // nothing readable may outlive the keys
  dmPreviews.set({});
  dmOutbox.set({});
  dmState.set({ status: 'removed' });
}

/** written by the other person, so it can be new; a line about a device is no message, nor is what is left of one */
export const isTheirs = (m: LocalMessage) => !m.outgoing && isMessage(m);
/** Another device of ours has read further, now or while this one was away: count what is left. */
async function recount() {
  const some = Object.keys(get(unread)).filter(isDm);
  const svc = some.length ? await startDm() : undefined;
  for (const channelId of some.map((key) => key.slice(3))) {
    const log = await svc?.local(channelId).catch(() => undefined);
    if (log) recountDirect(channelId, log, isTheirs);
  }
}

/** It came too late, like after the computer slept: the log has a line in its place already. */
const isOver = (m: LocalMessage) => !!m.expiresAt && Date.parse(m.expiresAt) <= Date.now();
/** Tell the open chat and the list about a message that was not here before. */
export function arrived(m: LocalMessage) {
  if (isOver(m)) return;
  if (isTheirs(m)) noteDirect(m); // otherwise I sent it, from this or another device, or it is gone
  dmIncoming.emit(m);
  notePreview(m);
}
/** messages that could not be read yet, because the server could not say whose conversation it is */
let waiting: WireMessage[] = [];
/** An encrypted MESSAGE_CREATE from the socket. */
export async function handleDmCreate(wire: WireMessage) {
  const svc = (await startDm()) ?? service;
  if (!svc) return;
  const m = await svc.ingest(wire).catch((e) => {
    if (e instanceof ApiError) waiting.push(wire); // anything else is read again by `readAll`
    return null;
  });
  if (!m) return;
  arrived(m);
  if (m.outgoing || !isMessage(m) || isOver(m)) return;
  if (m.status === 'ok') announce(`${shortName(wire.author)}: ${plainText(m.text)}`);
  else announce(`${shortName(wire.author)} sent a message that could not be read`);
}

function readWaiting() {
  const again = waiting;
  waiting = [];
  for (const wire of again) void handleDmCreate(wire);
}
conversations.subscribe(readWaiting);
dmReconnected.on(readWaiting);

export async function handleDmDelete(d: { id: string; channelId: string }) {
  if (d.id.startsWith('device-')) return; // a line about a new device is ours: the server must not take it away
  // while the key store is still opening too, or its text would stay here
  const svc = (await startDm()) ?? service;
  await showDeleted(d, await svc?.deleted(d.channelId, d.id).catch(() => undefined));
}
/** `left`: what is left of the message, when it was here. */
async function showDeleted(d: { id: string; channelId: string }, left?: LocalMessage) {
  // the list must not keep showing the text of a message that was deleted
  if (get(dmPreviews)[d.channelId]?.id === d.id) {
    setPreview(d.channelId, await service?.last(d.channelId).catch(() => undefined));
  }
  if (!left) return;
  announce(''); // its text may be what the screen reader was told last
  dmDeleted.emit(left);
}

/**
 * Offer every socket frame to the DM layer first, less what it says about positions. Returns true when it was an encrypted
 * message and has been dealt with, so the guild code must not look at it.
 */
export function handleDmFrame(msg: { op: number; d: any }): boolean {
  if (msg.op === 3 && msg.d?.encrypted) {
    void handleDmCreate(msg.d as WireMessage);
    return true;
  }
  // HELLO, or READ for a direct message
  if (msg.op === 0 || (msg.op === 8 && !msg.d.guildId)) void recount();
  // a DM delete names its channel; remove the local copy, then let the guild code ignore it as unknown
  if (
    msg.op === 5 &&
    msg.d &&
    typeof msg.d === 'object' &&
    typeof msg.d.id === 'string' &&
    typeof msg.d.channelId === 'string'
  ) {
    void handleDmDelete(msg.d);
  }
  return false;
}

/** DM counters live in the shared unread store, so the title and app badge include them. */
export const dmUnreadTotal = derived(unread, ($u) =>
  Object.entries($u).reduce((n, [k, v]) => (isDm(k) ? n + v.count : n), 0),
);
