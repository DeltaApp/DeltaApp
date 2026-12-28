import { WebSocketOP } from '../types/values';

/**
 * Plain WebSocket client for the Delta server (`GET /ws`), the same code on web and in Tauri.
 *
 * Frames are JSON text `{ op, d }`:
 *   client -> server  IDENTIFY (7) { type: 'Bearer', token, deviceId? }   first frame, within 10 s
 *   client -> server  JOIN (1)     { channels: [...] }         right behind it: what is sent from HELLO on is pushed
 *   server -> client  HELLO (0)    { unreadMessages, unreadMentions, readPositions }   authenticated, and what we missed
 *   server -> client  JOIN (1)     { joined: [...] }           the answer to ours
 *   client -> server  LEAVE (2)    { channels: [...] }
 *   server -> client  MESSAGE_CREATE (3) / MESSAGE_UPDATE (4) / MESSAGE_DELETE (5) / MENTION (6) / READ (8)
 * Liveness is native ping/pong, which the browser answers on its own. Every (re)connect asks for a fresh access token
 * first. Close code 4001 means the token was refused: we renew it once and reconnect once, and if that fails too
 * we stop ('unauthorized') instead of retrying forever. Any other close reconnects with exponential backoff.
 * The token is only ever sent in the IDENTIFY frame, never in the URL.
 */
/**
 * 'open': the server has joined our channels and pushes what is sent there. 'joining': connected as well, but it has not
 * answered yet for channels that were added; 'open' is said again when it has.
 */
export type RealtimeState =
  'connecting' | 'open' | 'joining' | 'closed' | 'unauthorized' | 'revoked';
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
  /** receive events for exactly these channels: new ones are joined, the others left (after joining or leaving a server) */
  sync(ids: string[]): void;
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
  let told = false; // IDENTIFY sent: the server takes our frames, in this order
  let ready = false; // IDENTIFY accepted (HELLO seen)
  let stopped = false;
  let attempts = 0;
  let opening = false;
  let renewed = false; // the one renewal after a 4001 has been used
  let sent = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const joined = new Set<string>();
  let unanswered = 0; // JOINs the server has not answered yet
  let identifiedAs: string | null = null;
  let refusedDevice: string | null = null; // closed with 4004: connect without it from now on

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
      const id = o.deviceId?.() ?? null;
      identifiedAs = id === refusedDevice ? null : id;
      send(WebSocketOP.IDENTIFY, {
        type: 'Bearer',
        token,
        ...(identifiedAs ? { deviceId: identifiedAs } : {}),
      });
      told = true;
      joined.clear();
      unanswered = 0;
      sync(o.channels());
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
        if (!joined.size) state('open');
      } else if (msg.op === WebSocketOP.JOIN) {
        unanswered = Math.max(0, unanswered - 1);
        if (!unanswered) state('open');
        return;
      }
      // we can have been out of it for a moment, which ended our JOINs there
      if (msg.op === WebSocketOP.GUILD_CREATE)
        for (const c of Array.isArray(msg.d?.channels) ? msg.d.channels : []) joined.delete(c?.id);
      if (ready) o.onEvent(msg);
      if (msg.op === WebSocketOP.GUILD_CREATE) sync(o.channels());
    };
    socket.onclose = (ev) => {
      if (ws !== socket) return;
      ws = undefined;
      told = ready = false;
      if (stopped) return;
      // servers from before 4008 also close with 4001 when IDENTIFY took too long, on a slow line: that says nothing about the token
      if (ev.code === CLOSE_UNAUTHORIZED && ev.reason !== 'identify timeout') {
        if (renewed || !o.renew) return state('unauthorized');
        renewed = true;
        state('connecting'); // nothing is pushed while the token is renewed
        const refused = sent;
        o.renew(refused).then(
          (t) => {
            if (stopped) return; // the session it was about is over, and somebody else can have signed in since
            if (t) void open();
            else state('unauthorized');
          },
          () => {
            // the server could not be asked right now (offline, 5xx): the session is not over
            if (stopped) return;
            renewed = false;
            retry();
          },
        );
        return;
      }
      if (ev.code === CLOSE_DEVICE_REVOKED) {
        state('revoked');
        // the device is gone, the session is not: carry on without encrypted messages
        if (identifiedAs) {
          refusedDevice = identifiedAs;
          return void open();
        }
      }
      retry();
    };
    // an error is always followed by a close event, which does the work
    socket.onerror = () => {};
  }

  function sync(ids: string[]) {
    if (!told) return;
    const gone = [...joined].filter((id) => !ids.includes(id));
    const fresh = ids.filter((id) => !joined.has(id));
    gone.forEach((id) => joined.delete(id));
    fresh.forEach((id) => joined.add(id));
    if (gone.length) send(WebSocketOP.LEAVE, { channels: gone });
    if (!fresh.length) return;
    // said before it is sent: from then on something can be pushed while what was sent just before it was not
    if (ready && !unanswered) state('joining');
    unanswered++;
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
    sync,
    /** the device id changed after we connected (first-run registration): connect again so DM events flow */
    reidentify() {
      if (stopped || (o.deviceId?.() ?? null) === identifiedAs) return;
      const old = ws;
      ws = undefined;
      told = ready = false;
      renewed = false;
      attempts = 0;
      old?.close(1000);
      state('connecting'); // said now: the token for the new one can take a while, and nothing is pushed until then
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
      told = ready = false;
      socket?.close(1000);
    },
  };
}
