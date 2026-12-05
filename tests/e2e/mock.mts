// A fake Delta server for the browser tests: REST, GIF search, avatars and the /ws socket, all
// answered inside the browser, so the tests need no network and no backend.
import { deflateSync, crc32 } from 'node:zlib';
import type { BrowserContext, Page, Route, WebSocketRoute } from 'playwright';

export const API = 'https://api.deltaapp.net';

function png(w = 64, h = 64, rgb = [90, 100, 120]) {
  const raw = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())])));
  const chunk = (t: string, d: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(d.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(t), d])) >>> 0);
    return Buffer.concat([len, Buffer.from(t), d, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const now = Date.now();
const ts = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();

const user = (id: string, username: string, roles = 0, bot = false) => ({
  id, username, handle: `${username}@delta`, avatar: id === 'u3' ? null : `${API}/avatars/${id}.png`,
  roles, disabled: false, deleted: false, bot, system: false,
});
/** noro is you and staff; jules is another staff member; mira is a regular user. */
export const U = { u1: user('u1', 'noro', 1), u2: user('u2', 'mira'), u3: user('u3', 'patchbot', 0, true), u4: user('u4', 'jules', 1) };

export const message = (id: string, author: keyof typeof U, minsAgo: number, content = '', channelId = 'c1') => ({
  id, content, embeds: [], system: false, author: U[author], channelId, guildId: 'g1', ephemeral: false,
  readBy: [], createdAt: ts(minsAgo), mentions: {},
});

export const messages = [
  message('m1', 'u2', 90, 'Morning. The 0.2.3 build is on the update channel.'),
  message('m2', 'u4', 80, 'Verified the signature on Linux and Android, both fine.'),
  message('m3', 'u1', 60, 'Reading the overlay code today.'),
  message('m4', 'u3', 40, 'Build #482 passed: 3 targets, 0 warnings.'),
  message('m5', 'u2', 5, 'ship it 🚀 and **bold** `code`'),
];
const channels = ['general', 'release-notes', 'privacy-review'].map((name, i) => ({
  id: `c${i + 1}`, name, stickyMessage: null, messages: messages.length, guildId: 'g1', members: Object.keys(U), type: 1, permissions: 1,
}));
const guild = { id: 'g1', name: 'Delta HQ', icon: null, memberCount: 4, members: Object.keys(U), ownerId: 'u1', channels, deleted: false };
const me = { ...U.u1, password: '', token: 't', guilds: [guild] };

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body), headers: { 'access-control-allow-origin': '*' } });

export interface Options {
  /** make `/info` fail, as a server without the route would */
  noInfo?: boolean;
  donate?: { name?: string; url: string };
  /** serve the encrypted-DM routes */
  dm?: boolean;
}

async function handler(route: Route, o: Options) {
  if (o.dm && (await dmRoutes(route))) return;
  const u = route.request().url();
  if (u.endsWith('/users/@me')) return json(route, me);
  if (u.includes('/guilds/g1/members')) return json(route, { members: Object.values(U).map((x) => ({ ...x, guilds: [] })) });
  if (u.includes('/guilds/g1')) return json(route, guild);
  if (u.includes('/messages')) return json(route, { currentPage: 1, pages: 1, messages });
  if (u.endsWith('/info')) return o.noInfo ? route.fulfill({ status: 404, body: '' }) : json(route, { name: 'Delta HQ Server', gif: { enabled: true, provider: 'Tenor', endpoint: '/tenor' } });
  if (u.endsWith('/donate')) return o.donate ? json(route, o.donate) : route.fulfill({ status: 404, body: '' });
  if (u.includes('/avatars/')) return route.fulfill({ status: 200, contentType: 'image/png', body: png(), headers: { 'access-control-allow-origin': '*' } });
  return route.fulfill({ status: 404, body: '' });
}

/** What the fake server saw on the DM routes. */
/** `failNext`: how many of the next sends the server should refuse with a 500 */
export const dmLog: { sends: { device: string | null; body: any }[]; registered: any[]; failNext: number } = { sends: [], registered: [], failNext: 0 };

async function dmRoutes(route: Route): Promise<boolean> {
  const req = route.request(); const u = new URL(req.url()); const m = req.method();
  const body = req.postData() ? JSON.parse(req.postData()!) : undefined;
  if (u.pathname === '/devices' && m === 'POST') { dmLog.registered.push(body); await json(route, { id: 'dme' }); return true; }
  if (u.pathname === '/devices' && m === 'GET') { await json(route, { devices: [{ id: 'dme', name: 'Delta app on Linux', oneTimePreKeyCount: 100 }, { id: 'dold', name: 'Old phone', oneTimePreKeyCount: 40 }] }); return true; }
  const k = u.pathname.match(/^\/users\/(\w+)\/keys$/);
  if (k) { const id = k[1] === 'u1' ? 'dme' : 'dpeer'; await json(route, { devices: [{ id, registrationId: 1, identityKey: 'ik-' + id, signedPreKey: { id: 1, publicKey: 'a', signature: 'b' }, kyberPreKey: { id: 2, publicKey: 'a', signature: 'b' }, oneTimePreKey: null }] }); return true; }
  if (u.pathname === '/direct' && m === 'GET') { await json(route, { channels: [{ id: 'dm1', members: ['u1', 'u2'] }] }); return true; }
  if (u.pathname === '/direct' && m === 'POST') { await json(route, { id: 'dm1', members: ['u1', body.userId] }); return true; }
  if (u.pathname === '/direct/dm1/messages' && m === 'GET') { await json(route, { messages: [], hasMore: false }); return true; }
  if (u.pathname === '/direct/dm1/messages' && m === 'POST') {
    if (dmLog.failNext > 0) {
      dmLog.failNext--;
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'The server hiccuped.' }), headers: { 'access-control-allow-origin': '*' } });
      return true;
    }
    dmLog.sends.push({ device: await req.headerValue('x-delta-device'), body });
    await json(route, { id: 'mdm' + dmLog.sends.length, createdAt: new Date().toISOString() }); return true;
  }
  const one = u.pathname.match(/^\/users\/(u\d)$/);
  if (one && one[1] !== 'u1') { await json(route, { ...U[one[1] as keyof typeof U] }); return true; }
  return false;
}

export interface Socket {
  /** every connection the page has opened, oldest first */
  conns: WebSocketRoute[];
  /** every frame the page sent, as {op, d} */
  frames: { op: number; d: any }[];
  /** while true, new connections are closed at once (a server that is down) */
  refuse: boolean;
}

/** Wire a page to the fake server. Returns the socket log; send frames with `sock.conns.at(-1).send(...)`. */
export async function mockServer(ctx: BrowserContext, page: Page, o: Options = {}): Promise<Socket> {
  const sock: Socket = { conns: [], frames: [], refuse: false };
  await ctx.route(`${API}/**`, (r) => handler(r, o));
  await page.routeWebSocket(`wss://api.deltaapp.net/ws`, (ws) => {
    sock.conns.push(ws);
    if (sock.refuse) return void ws.close({ code: 1006, reason: 'down' });
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw));
      sock.frames.push(m);
      if (m.op === 7) ws.send(JSON.stringify({ op: 0, d: { unreadMessages: 0 } }));
      if (m.op === 1) ws.send(JSON.stringify({ op: 1, d: { joined: m.d.channels } }));
    });
  });
  return sock;
}

export const frame = (op: number, d: unknown) => JSON.stringify({ op, d });
