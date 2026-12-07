import type { DeviceBundle, DeviceKeys } from './crypto';

export { ApiError } from './errors';
import { ApiError } from './errors';

export interface DeviceInfo {
  id: string;
  name: string;
  oneTimePreKeyCount?: number;
  lastSeen?: string;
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
  author: { id: string; username: string; handle?: string; avatar: string | null; [k: string]: unknown };
  createdAt: string;
  expiresAt?: string | null;
  encrypted?: boolean;
  frankingTag?: string;
  ciphertext?: WireEnvelope | null;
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

  async function req<T>(method: string, path: string, body?: unknown, withDevice = false): Promise<T> {
    let t: string | null;
    try {
      t = await token();
    } catch {
      throw new ApiError(0, 'Could not reach the server.'); // the session could not be refreshed right now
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
    const send = () => doFetch(apiUrl(path), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    try {
      res = await send();
      if (res.status === 401 && opts.retryToken) {
        const next = await opts.retryToken(t).catch(() => undefined);
        if (next) {
          headers.Authorization = `Bearer ${next}`;
          res = await send();
        }
      }
    } catch {
      throw new ApiError(0, 'Could not reach the server.');
    }
    const text = await res.text().catch(() => '');
    let json: any;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      /* not JSON */
    }
    if (!res.ok) throw new ApiError(res.status, json?.message || res.statusText || `The server answered ${res.status}.`, json);
    return json as T;
  }
  const id = encodeURIComponent;

  return {
    registerDevice: (name: string, keys: DeviceKeys) => req<{ id: string }>('POST', '/devices', { name, ...keys }),
    listDevices: () => req<{ devices: DeviceInfo[] } | DeviceInfo[]>('GET', '/devices').then((r) => (Array.isArray(r) ? r : (r?.devices ?? []))),
    removeDevice: (deviceId: string) => req<void>('DELETE', `/devices/${id(deviceId)}`),
    putKeys: (deviceId: string, body: Partial<Pick<DeviceKeys, 'signedPreKey' | 'oneTimePreKeys'>>) =>
      req<void>('PUT', `/devices/${id(deviceId)}/keys`, body),
    /** consumes one one-time prekey per device, so call it only when a session is needed */
    userKeys: (userId: string) =>
      req<{ devices: (DeviceBundle & { deviceId?: string; id?: string })[] }>('GET', `/users/${id(userId)}/keys`).then((r) =>
        (r?.devices ?? []).map((d) => ({ ...d, id: d.id ?? d.deviceId! })),
      ),
    openDirect: (userId: string) => req<DmChannel & { channel?: DmChannel }>('POST', '/direct', { userId }).then((c) => c?.channel ?? c),
    listDirect: () => req<{ channels?: DmChannel[] } | DmChannel[]>('GET', '/direct').then((r) => (Array.isArray(r) ? r : (r?.channels ?? []))),
    history: (channelId: string, o: { limit?: number; before?: string } = {}) => {
      const q = new URLSearchParams({ limit: String(o.limit ?? 50), ...(o.before ? { before: o.before } : {}) });
      return req<{ messages: WireMessage[]; hasMore: boolean }>('GET', `/direct/${id(channelId)}/messages?${q}`, undefined, true);
    },
    send: (channelId: string, body: { envelopes: WireEnvelope[]; commitment: string; expiresIn?: number }) =>
      req<WireMessage>('POST', `/direct/${id(channelId)}/messages`, body, true),
    user: (userId: string) => req<{ id: string; username: string; handle?: string; avatar: string | null }>('GET', `/users/${id(userId)}`),
  };
}

export type DmApi = ReturnType<typeof dmApi>;
