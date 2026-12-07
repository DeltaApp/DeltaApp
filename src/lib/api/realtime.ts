import { WebSocketOP } from '../types/values';

/**
 * Plain WebSocket client for the Delta server (`GET /ws`), the same code on web and in Tauri.
 *
 * Frames are JSON text `{ op, d }`:
 *   client -> server  IDENTIFY (7) { type: 'Bearer', token, deviceId? }   first frame, within 10 s
 *   server -> client  HELLO (0)    { unreadMessages }          authenticated; we then JOIN our channels
 *   client -> server  JOIN (1)     { channels: [...] }         server answers JOIN { joined: [...] }
 *   server -> client  MESSAGE_CREATE (3) / MESSAGE_UPDATE (4) / MESSAGE_DELETE (5) / MENTION (6)
 * Liveness is native ping/pong, which the browser answers on its own. Every (re)connect asks for a fresh access token
 * first. Close code 4001 means the token was refused: we renew it once and reconnect once, and if that fails too
 * we stop ('unauthorized') instead of retrying forever. Any other close reconnects with exponential backoff.
 * The token is only ever sent in the IDENTIFY frame, never in the URL.
 */
export type RealtimeState = 'connecting' | 'open' | 'closed' | 'unauthorized' | 'revoked';
export type RealtimeMessage = { op: number; d: any };

export interface RealtimeOptions {
  url: string;
  /** a current access token (refreshed if needed), asked again before every connect. Rejects when it cannot be had now */
  token: () => Promise<string | undefined | null> | string | undefined | null;
  /** after close 4001: a renewed token for the token that was refused, or undefined when the session is over */
  renew?: (refused: string) => Promise<string | undefined>;
  /** this install's encrypted-message device id; without it the server sends no DM events */
  deviceId?: () => string | undefined | null;
  /** channel ids to receive events for; asked again on every (re)connect */
  channels: () => string[];
  onEvent: (message: RealtimeMessage) => void;
  onState?: (state: RealtimeState) => void;
  /** injectable for tests */
  WebSocketImpl?: typeof WebSocket;
  minDelay?: number;
  maxDelay?: number;
}

export interface Realtime {
  /** subscribe to more channels (e.g. after moving to another guild); already joined ids are skipped */
  join(ids: string[]): void;
  /** reconnect with the current device id if it changed since the last IDENTIFY */
  reidentify(): void;
  close(): void;
}

export const CLOSE_UNAUTHORIZED = 4001;
/** the device id is not (or no longer) one of this user's devices */
export const CLOSE_DEVICE_REVOKED = 4004;

export function connectRealtime(o: RealtimeOptions): Realtime {
  const WS = o.WebSocketImpl ?? WebSocket;
  const min = o.minDelay ?? 1000;
  const max = o.maxDelay ?? 30_000;

  let ws: WebSocket | undefined;
  let ready = false; // IDENTIFY accepted (HELLO seen)
  let stopped = false;
  let attempts = 0;
  let opening = false;
  let renewed = false; // the one renewal after a 4001 has been used
  let sent = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const joined = new Set<string>();
  let identifiedAs: string | null = null;

  const send = (op: number, d: unknown) => ws?.send(JSON.stringify({ op, d }));
  const state = (s: RealtimeState) => o.onState?.(s);

  function retry() {
    state('closed');
    const delay = Math.min(max, min * 2 ** attempts++) * (0.5 + Math.random() / 2);
    timer = setTimeout(() => void open(), delay);
  }

  async function open() {
    clearTimeout(timer);
    timer = undefined;
    if (stopped || ws || opening) return;
    opening = true;
    let token: string | undefined | null;
    let failed = false;
    try {
      token = await o.token();
    } catch {
      failed = true; // the session could not be refreshed right now (offline, 5xx): try again later
    }
    opening = false;
    if (stopped || ws) return;
    if (failed) return retry();
    if (!token) return state('unauthorized');
    sent = token;
    state('connecting');
    const socket = new WS(o.url);
    ws = socket;
    socket.onopen = () => {
      identifiedAs = o.deviceId?.() ?? null;
      send(WebSocketOP.IDENTIFY, { type: 'Bearer', token, ...(identifiedAs ? { deviceId: identifiedAs } : {}) });
    };
    socket.onmessage = (ev) => {
      let msg: RealtimeMessage;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (typeof msg?.op !== 'number') return;
      if (msg.op === WebSocketOP.HELLO) {
        ready = true;
        attempts = 0;
        renewed = false;
        joined.clear();
        join(o.channels());
        state('open');
      } else if (msg.op === WebSocketOP.JOIN) return; // acknowledgement only
      if (ready) o.onEvent(msg);
    };
    socket.onclose = (ev) => {
      if (ws !== socket) return;
      ws = undefined;
      ready = false;
      if (stopped) return;
      if (ev.code === CLOSE_UNAUTHORIZED) {
        if (renewed || !o.renew) return state('unauthorized');
        renewed = true;
        const refused = sent;
        o.renew(refused).then(
          (t) => (t && !stopped ? void open() : state('unauthorized')),
          () => state('unauthorized'),
        );
        return;
      }
      if (ev.code === CLOSE_DEVICE_REVOKED) return state('revoked');
      retry();
    };
    // an error is always followed by a close event, which does the work
    socket.onerror = () => {};
  }

  function join(ids: string[]) {
    const fresh = ids.filter((id) => !joined.has(id));
    if (!ready || !fresh.length) return;
    fresh.forEach((id) => joined.add(id));
    send(WebSocketOP.JOIN, { channels: fresh });
  }

  // coming back online or to the tab: retry right away instead of waiting out the backoff
  const wake = () => {
    if (!ws && !stopped && (typeof document === 'undefined' || !document.hidden)) {
      attempts = 0;
      void open();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
  }

  void open();

  return {
    join,
    /** the device id changed after we connected (first-run registration): connect again so DM events flow */
    reidentify() {
      if (stopped || (o.deviceId?.() ?? null) === identifiedAs) return;
      const old = ws;
      ws = undefined;
      ready = false;
      renewed = false;
      attempts = 0;
      old?.close(1000);
      void open();
    },
    close() {
      stopped = true;
      clearTimeout(timer);
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', wake);
        document.removeEventListener('visibilitychange', wake);
      }
      const socket = ws;
      ws = undefined;
      ready = false;
      socket?.close(1000);
    },
  };
}
