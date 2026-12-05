import { emitter } from '$lib/events';
import { derived, get, writable } from 'svelte/store';
import { currentUser } from '$lib/store.svelte';
import { unread } from '$lib/api/unread';
import { announce } from '$lib/a11y';
import type { WireMessage } from './api';
import { appApi } from './client';
import { CryptoError, getProvider } from './crypto';
import { DeviceRemovedError, createDmService, type DmService, type LocalMessage, type SendAttempt } from './service';
import { snippet } from './format';

export type DmStatus =
  | { status: 'idle' }
  /** the web build: Signal cannot run in a browser */
  | { status: 'off' }
  | { status: 'starting' }
  | { status: 'ready' }
  | { status: 'removed' }
  | { status: 'error'; message: string };

export const dmState = writable<DmStatus>({ status: 'idle' });
/** the channel the DM view is showing, so its messages are not counted as unread */
export const dmActive = writable<string | undefined>();
/** every message that was just read from the socket; the open DM view appends the ones for its channel */
export const dmIncoming = emitter<LocalMessage>();
/** a message was deleted by its sender */
export const dmDeleted = emitter<{ id: string; channelId: string }>();

/**
 * The last message of each conversation, for the list. Built only from messages this device has already
 * decrypted; it lives in memory and nothing readable is added to the server or to localStorage.
 */
export const dmPreviews = writable<Record<string, { id: string; text: string; at: string }>>({});
export function notePreview(m: LocalMessage) {
  dmPreviews.update((p) => {
    const cur = p[m.channelId];
    if (cur && cur.at > m.createdAt) return p;
    return { ...p, [m.channelId]: { id: m.id, text: snippet(m), at: m.createdAt } };
  });
}

/** A message on its way out: shown at once, and kept with its text if it cannot be sent. Memory only. */
export type Out = {
  key: string;
  text: string;
  at: string;
  state: 'sending' | 'failed';
  /** why it failed, when the reader can fix it: the other person's keys changed */
  why?: 'identity';
  /** set when the server may already have the message (the answer was lost): a retry looks for it before sending again */
  attempt?: SendAttempt;
};
/** Per conversation, so a send that is still going (or has failed) is there when you come back to the chat. */
export const dmOutbox = writable<Record<string, Out[]>>({});

const meta = {
  get(key: string) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      /* private mode: the device id would be lost, so this device registers again next time */
    }
  },
};

let service: DmService | undefined;
let serviceFor: string | undefined;
let starting: Promise<DmService | undefined> | undefined;

/** The id to IDENTIFY with: the live one, or the stored one while the key store is still opening. */
export const dmDeviceId = () => {
  const me = get(currentUser)?.id;
  return service?.deviceId ?? (me && getProvider().available ? meta.get(`dm-device:${me}`) : null);
};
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
  if (starting && serviceFor === me) return starting;
  serviceFor = me;
  dmState.set({ status: 'starting' });
  const svc = createDmService({
    provider: getProvider(),
    api: appApi(() => svc.deviceId),
    userId: me,
    meta,
    deviceName: deviceName(),
  });
  starting = (async () => {
    try {
      await svc.ensureDevice();
      service = svc;
      dmState.set({ status: 'ready' });
      // stocking prekeys is housekeeping: a failure here must not block messaging
      svc.maintain().catch((e) => {
        if (e instanceof DeviceRemovedError) onRemoved(svc);
      });
      return svc;
    } catch (e) {
      starting = undefined;
      dmState.set({ status: 'error', message: e instanceof CryptoError || e instanceof Error ? e.message : 'Could not start encrypted messages.' });
      return undefined;
    }
  })();
  return starting;
}

function deviceName() {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `Delta app on ${os}` : 'Delta app';
}

/** The server forgot this device (revoked elsewhere): drop its keys and go back to a clean start. */
export async function onRemoved(svc: DmService | undefined = service) {
  await svc?.wipeDevice().catch(() => {});
  service = undefined;
  starting = undefined;
  // nothing readable may outlive the keys
  dmPreviews.set({});
  dmOutbox.set({});
  dmState.set({ status: 'removed' });
}

/** Count a DM as unread unless it is the one on screen. */
function noteUnread(channelId: string) {
  if (get(dmActive) === channelId && typeof document !== 'undefined' && !document.hidden) return;
  unread.update((u) => {
    const prev = u[dmKey(channelId)] ?? { count: 0, mention: false };
    return { ...u, [dmKey(channelId)]: { count: prev.count + 1, mention: true } };
  });
}

/** An encrypted MESSAGE_CREATE from the socket. */
export async function handleDmCreate(wire: WireMessage) {
  const svc = (await startDm()) ?? service;
  if (!svc) return;
  const m = await svc.ingest(wire).catch(() => null);
  if (!m) return;
  dmIncoming.emit(m);
  notePreview(m);
  if (m.outgoing) return; // sent from another of my devices
  noteUnread(m.channelId);
  if (m.status === 'ok') announce(`${wire.author.username}: ${m.text}`);
  else announce(`${wire.author.username} sent a message that could not be read`);
}

export async function handleDmDelete(d: { id: string; channelId: string }) {
  await service?.remove(d.channelId, d.id).catch(() => {});
  // the list must not keep showing the text of a message that was deleted
  if (get(dmPreviews)[d.channelId]?.id === d.id) {
    const left = await service?.last(d.channelId).catch(() => undefined);
    dmPreviews.update((p) => {
      const { [d.channelId]: _gone, ...rest } = p;
      return left ? { ...rest, [d.channelId]: { id: left.id, text: snippet(left), at: left.createdAt } } : rest;
    });
  }
  dmDeleted.emit(d);
}

/**
 * Offer every socket frame to the DM layer first. Returns true when it was an encrypted message and
 * has been dealt with, so the guild code must not look at it.
 */
export function handleDmFrame(msg: { op: number; d: any }): boolean {
  if (msg.op === 3 && msg.d?.encrypted) {
    void handleDmCreate(msg.d as WireMessage);
    return true;
  }
  // a DM delete names its channel; remove the local copy, then let the guild code ignore it as unknown
  if (msg.op === 5 && msg.d && typeof msg.d === 'object' && typeof msg.d.id === 'string' && typeof msg.d.channelId === 'string') {
    void handleDmDelete(msg.d);
  }
  return false;
}

/** DM counters live in the shared unread store under a `dm:` prefix, so the title and app badge include them. */
export const dmKey = (channelId: string) => `dm:${channelId}`;
export const dmUnreadTotal = derived(unread, ($u) =>
  Object.entries($u).reduce((n, [k, v]) => (k.startsWith('dm:') ? n + v.count : n), 0),
);
