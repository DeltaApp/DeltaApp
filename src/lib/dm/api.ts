import type { DeviceBundle, DeviceKeys } from './crypto';

export { ApiError } from './errors';
import { plainName } from '$lib/address';
import { refusal } from '$lib/api/refusal';
import { PATIENCE, within } from '$lib/api/within';
import { ApiError } from './errors';
import { entry, isId, list, sealed, text as said, user } from '../api/shape';

export interface DeviceInfo {
  id: string;
  name: string;
  oneTimePreKeyCount?: number;
  lastSeenAt?: string;
  createdAt?: string;
}

export interface WireEnvelope {
  deviceId: string;
  type: number;
  body: string;
}

/** A DM message as the server returns it: no plaintext, at most one ciphertext (the one for this device). */
export interface WireMessage {
  id: string;
  channelId: string;
  author: {
    id: string;
    username: string;
    handle?: string;
    avatar: string | null;
    domain?: string;
    [k: string]: unknown;
  };
  createdAt: string;
  expiresAt?: string | null;
  encrypted?: boolean;
  commitment?: string;
  frankingTag?: string;
  ciphertext?: WireEnvelope | null;
}

export type ReportCategory =
  'spam' | 'harassment' | 'hate' | 'sexual' | 'violence' | 'illegal' | 'other';
/** The report of an encrypted message. `commitment` and `frankingTag` let the server check it when it has the message no more. */
export interface NewReport {
  channelId: string;
  messageId: string;
  category: ReportCategory;
  reason?: string;
  plaintext: string;
  frankingKey: string;
  commitment?: string;
  frankingTag?: string;
}

export interface DmChannel {
  id: string;
  members?: string[];
  [k: string]: unknown;
}

type F = typeof window.fetch;

export interface ApiDeps {
  fetch: F;
  token: () => string | null | Promise<string | null>;
  /** after a 401: the token to replay with (refreshing first), or undefined to give up */
  retryToken?: (failed: string) => Promise<string | undefined>;
  /** full URL for an API path on the configured server */
  url: (path: string) => string;
  deviceId?: () => string | null | undefined;
}

/** The DM routes of the Delta API (see docs/openapi.yaml). Everything it needs is passed in, so tests can fake the server. */
export function dmApi(opts: ApiDeps) {
  const doFetch = opts.fetch;
  const token = opts.token;
  const apiUrl = opts.url;

  async function req<T>(
    method: string,
    path: string,
    body?: unknown,
    withDevice = false,
  ): Promise<T> {
    const signal = AbortSignal.timeout(PATIENCE);
    let t: string | null;
    try {
      t = await within(signal, Promise.resolve(token()));
    } catch {
      throw new ApiError(0, 'Could not connect. Check your connection and try again.'); // the session could not be refreshed right now
    }
    if (!t) throw new ApiError(401, 'You are signed out.');
    const headers: Record<string, string> = { Authorization: `Bearer ${t}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (withDevice) {
      const d = opts.deviceId?.();
      if (!d) throw new ApiError(400, 'This device is not registered yet.');
      headers['X-Delta-Device'] = d;
    }
    let res: Response;
    const send = () =>
      doFetch(apiUrl(path), {
        method,
        headers,
        signal,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    try {
      res = await send();
      if (res.status === 401 && opts.retryToken) {
        const next = await within(signal, opts.retryToken(t)).catch(() => undefined);
        if (next) {
          headers.Authorization = `Bearer ${next}`;
          res = await send();
        }
      }
    } catch {
      throw new ApiError(0, 'Could not connect. Check your connection and try again.');
    }
    const text = await res.text().catch(() => {
      if (res.ok) throw new ApiError(0, 'Could not connect. Check your connection and try again.'); // cut off: it did succeed, but we don't know with what
      return '';
    });
    let json: any;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      if (res.ok) throw new ApiError(0, 'Could not connect. Check your connection and try again.'); // a login page of the network, not our server
    }
    if (!res.ok)
      throw new ApiError(res.status, refusal(res.status, plainName(json?.message, 500)), json);
    return json as T;
  }
  const id = encodeURIComponent;

  return {
    registerDevice: (name: string, keys: DeviceKeys) =>
      req<{ id: string }>('POST', '/devices', { name, ...keys }).then((d) => {
        if (!entry(d)) throw new ApiError(0, 'The answer could not be read. Try again.');
        return d;
      }),
    listDevices: () =>
      req<{ devices: DeviceInfo[] } | DeviceInfo[]>('GET', '/devices').then((r) => {
        const devices = Array.isArray(r) ? r : r?.devices;
        // an empty list wipes this device's keys, so it has to be what the server said
        if (!Array.isArray(devices) || !devices.every(entry))
          throw new ApiError(0, 'The answer could not be read. Try again.');
        return list(devices, (d) => d as DeviceInfo);
      }),
    removeDevice: (deviceId: string) => req<void>('DELETE', `/devices/${id(deviceId)}`),
    putKeys: (
      deviceId: string,
      body: Partial<Pick<DeviceKeys, 'signedPreKey' | 'kyberPreKey' | 'oneTimePreKeys'>>,
    ) => req<void>('PUT', `/devices/${id(deviceId)}/keys`, body),
    /** consumes one one-time prekey per device, so call it only when a session is needed */
    userKeys: (userId: string) =>
      req<{ devices: (DeviceBundle & { deviceId?: string; id?: string })[] }>(
        'GET',
        `/users/${id(userId)}/keys`,
      ).then((r) =>
        // one with an id that reads like something else is not left out: `fetchBundles` refuses the whole list then
        list(
          r?.devices,
          (d: any) =>
            (typeof (d?.id ?? d?.deviceId) === 'string'
              ? { ...d, id: d.id ?? d.deviceId }
              : undefined) as (DeviceBundle & { id: string }) | undefined,
        ),
      ),
    openDirect: (userId: string) =>
      req<DmChannel & { channel?: DmChannel }>('POST', '/direct', { userId }).then((c) => {
        const channel = c?.channel ?? c;
        if (!entry(channel)) throw new ApiError(0, 'The answer could not be read. Try again.');
        return channel;
      }),
    listDirect: () =>
      req<{ channels?: DmChannel[] } | DmChannel[]>('GET', '/direct').then((r) =>
        list(Array.isArray(r) ? r : r?.channels, (c) => entry(c) as DmChannel | undefined),
      ),
    history: (channelId: string, o: { limit?: number; before?: string } = {}) => {
      const q = new URLSearchParams({
        limit: String(o.limit ?? 50),
        ...(o.before ? { before: o.before } : {}),
      });
      return req<{ messages: WireMessage[]; hasMore: boolean; deleted?: string[] }>(
        'GET',
        `/direct/${id(channelId)}/messages?${q}`,
        undefined,
        true,
      ).then((r) => {
        if (!Array.isArray(r?.messages))
          throw new ApiError(0, 'The answer could not be read. Try again.');
        // without `before`: up to 1000 messages that were deleted lately, on this page or not. A line about a new device is none
        const deleted = (Array.isArray(r.deleted) ? r.deleted.slice(0, 1000) : []).filter(
          (x) => isId(x) && !x.startsWith('device-'),
        );
        return {
          messages: list(r.messages, sealed),
          hasMore: r.hasMore,
          ...(o.before ? {} : { deleted }),
        };
      });
    },
    send: (
      channelId: string,
      body: { envelopes: WireEnvelope[]; commitment: string; expiresIn?: number; nonce: string },
    ) =>
      req<WireMessage>('POST', `/direct/${id(channelId)}/messages`, body, true).then((m) => {
        // the id of a line about a new device (LocalMessage): stored under it, the message would take the line's place
        if (!isId(m?.id) || m.id.startsWith('device-') || Number.isNaN(Date.parse(m.createdAt)))
          throw new ApiError(0, 'The answer could not be read. Try again.');
        return m;
      }),
    report: (body: NewReport) => req<{ id: string }>('POST', '/reports', body),
    user: (userId: string) => req<unknown>('GET', `/users/${id(userId)}`).then(user),
  };
}

export type DmApi = ReturnType<typeof dmApi>;
