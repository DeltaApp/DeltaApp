// A fake Delta server for the browser tests: REST, GIF search, avatars and the /ws socket, all
// answered inside the browser, so the tests need no network and no backend.
import { deflateSync, crc32 } from 'node:zlib';
import type { BrowserContext, Page, Route, WebSocketRoute } from 'playwright';
import { conforms } from '../spec.mts';

/** The fake server is on the page's own site (localhost, another port), so the sign-in uses the HttpOnly cookie, as the hosted web build does. */
export const API = 'http://localhost:7831';
/** The origin of the app under test (vite preview) */
let PAGE = 'http://localhost:4173';
export const setPage = (origin: string) => void (PAGE = origin);
/** images are only allowed from https by the page's CSP, so avatars live on another (fake) host */
const CDN = 'https://cdn.test';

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
  id, username, handle: `${username}@delta`, avatar: id === 'u3' ? null : `${CDN}/avatars/${id}.png`,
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

/** Where the fake DM routes broke docs/openapi.yaml (the reference server's spec); the tests assert this stays empty. */
export const contract: string[] = [];
const isDmRoute = (path: string) => /^\/v1\/(direct|devices)(\/|$)/.test(path) || /^\/v1\/users\/\w+\/keys$/.test(path);

/** credentialed CORS: the cookie only travels to an origin that is named, never `*` */
const cors = () => ({ 'access-control-allow-origin': PAGE, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type, authorization, x-delta-device, x-delta-csrf', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS' });

const json = (route: Route, body: unknown, status = 200) => {
  const req = route.request();
  const path = new URL(req.url()).pathname;
  if (isDmRoute(path)) {
    try { conforms('response', req.method(), path, status, body); } catch (e: any) { contract.push(e.message); }
  }
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body), headers: cors() });
};

export interface Options {
  /** make `/info` fail, as a server without the route would */
  noInfo?: boolean;
  donate?: { name?: string; url: string };
  /** serve the encrypted-DM routes */
  dm?: boolean;
}


/**
 * The session API of the fake server (docs/AUTH_CLIENTS.md). Access tokens are `acc1`, `acc2`...; the refresh token is an
 * HttpOnly cookie that rotates on every use. A test can empty `valid` to make the next request fail with 401, set
 * `refreshStatus` to make refreshes fail, or `legacy` to answer like a server without sessions.
 */
export const auth = {
  valid: new Set<string>(),
  seq: 0,
  rt: null as string | null,
  logins: 0, refreshes: 0, logouts: 0, csrfMisses: 0,
  expiresIn: 600,
  refreshStatus: 0,
  legacy: false,
  /** refresh tokens that were used up: a second use ends the session, as on the real server */
  spent: new Set<string>(),
  sessions: [] as any[],
  reset() {
    this.valid.clear(); this.seq = 0; this.rt = null; this.logins = this.refreshes = this.logouts = this.csrfMisses = 0;
    this.expiresIn = 600; this.refreshStatus = 0; this.legacy = false; this.spent.clear();
    this.sessions = [
      { id: 's1', mode: 'cookie', userAgent: 'Delta e2e browser', createdAt: ts(300), lastUsedAt: ts(1), expiresAt: ts(-9999), current: true },
      { id: 's2', mode: 'token', userAgent: 'Delta on a phone', createdAt: ts(3000), lastUsedAt: ts(200), expiresAt: ts(-9999), current: false },
    ];
  },
  last: () => `acc${auth.seq}`,
};
auth.reset();

const cookieHeader = (rt: string | null) =>
  ({ 'set-cookie': rt ? `delta_rt=${rt}; Path=/v1/auth; HttpOnly; SameSite=Lax` : 'delta_rt=; Path=/v1/auth; HttpOnly; SameSite=Lax; Max-Age=0' });

function issue(mode: string) {
  const n = ++auth.seq;
  const access = `acc${n}`;
  auth.valid.add(access);
  auth.rt = `rt${n}`;
  const body: any = { accessToken: access, tokenType: 'Bearer', expiresIn: auth.expiresIn, sessionId: 's1' };
  if (mode === 'token') body.refreshToken = auth.rt;
  return body;
}

/** `true` when the request was an auth route and has been answered */
async function authRoutes(route: Route, u: URL): Promise<boolean> {
  const req = route.request(); const m = req.method(); const path = new URL(req.url()).pathname;
  const ok = (body: unknown, status = 200, headers: Record<string, string> = {}) => {
    try { conforms('response', m, path, status, body); } catch (e: any) { contract.push(e.message); }
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body), headers: { ...cors(), ...headers } });
  };
  const bearer = ((await req.headerValue('authorization')) ?? '').replace('Bearer ', '');
  const csrf = (await req.headerValue('x-delta-csrf')) === '1';

  if ((u.pathname === '/auth/login' || u.pathname === '/auth/register') && m === 'POST') {
    const body = JSON.parse(req.postData() ?? '{}');
    try { conforms('request', m, path, 0, body); } catch (e: any) { contract.push(e.message); }
    if (body.password !== 'hunter22') { await ok({ message: 'Invalid credentials' }, 401); return true; }
    auth.logins++;
    if (auth.legacy) { auth.valid.add('legacy-tok'); await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token: 'legacy-tok', message: 'ok' }), headers: cors() }); return true; }
    if (body.session === 'cookie' && !csrf) { auth.csrfMisses++; await ok({ message: 'Forbidden' }, 403); return true; }
    await ok(issue(body.session), u.pathname === '/auth/register' ? 201 : 200, body.session === 'cookie' ? cookieHeader(auth.rt) : {});
    return true;
  }
  if (u.pathname === '/auth/refresh' && m === 'POST') {
    auth.refreshes++;
    if (!csrf) { auth.csrfMisses++; await ok({ message: 'Forbidden' }, 403); return true; }
    if (auth.refreshStatus) { await ok({ message: 'nope' }, auth.refreshStatus); return true; }
    const sent = ((await req.headerValue('cookie')) ?? '').match(/delta_rt=([^;]+)/)?.[1];
    if (!sent || sent !== auth.rt) { if (sent) auth.spent.add(sent); await ok({ message: 'Unauthorized' }, 401, cookieHeader(null)); return true; }
    auth.spent.add(sent);
    await ok(issue('cookie'), 200, cookieHeader(auth.rt));
    return true;
  }
  if (u.pathname === '/auth/logout' && m === 'POST') {
    if (!csrf) { auth.csrfMisses++; await ok({ message: 'Forbidden' }, 403); return true; }
    auth.logouts++; auth.rt = null;
    await route.fulfill({ status: 204, headers: { ...cors(), ...cookieHeader(null) } });
    return true;
  }
  if (u.pathname === '/auth/sessions' && m === 'GET') { await ok({ sessions: auth.sessions }); return true; }
  const one = u.pathname.match(/^\/auth\/sessions\/(\w+)$/);
  if (one && m === 'DELETE') {
    const had = auth.sessions.some((x) => x.id === one[1]);
    auth.sessions = auth.sessions.filter((x) => x.id !== one[1]);
    await route.fulfill({ status: had ? 204 : 404, contentType: 'application/json', body: had ? '' : '{"message":"Not Found"}', headers: cors() });
    return true;
  }
  void bearer;
  return false;
}

/** these answer without a token */
const open = (path: string) => /^\/(info|donate|gif|avatars\/|images\/|auth\/(login|register|refresh|logout))/.test(path);

/** The reference server answers `/v1/...`. A request without the prefix is a client bug, so it is refused here. */
const API_PREFIX = '/v1';
const strip = (url: string) => {
  const x = new URL(url);
  if (x.pathname.startsWith('/avatars/') || x.pathname.startsWith('/images/')) return x.href;
  if (!x.pathname.startsWith(`${API_PREFIX}/`)) return `${x.origin}/__unversioned${x.pathname}${x.search}`;
  x.pathname = x.pathname.slice(API_PREFIX.length);
  return x.href;
};

async function handler(route: Route, o: Options) {
  const req = route.request();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors() });
  const parsed = new URL(strip(req.url()));
  if (await authRoutes(route, parsed)) return;
  // everything else needs a token the server has issued and not forgotten
  if (parsed.pathname.startsWith('/__unversioned') === false && !open(parsed.pathname)) {
    const t = ((await req.headerValue('authorization')) ?? '').replace('Bearer ', '');
    if (!auth.valid.has(t)) return json(route, { message: 'Unauthorized' }, 401);
  }
  if (o.dm && (await dmRoutes(route))) return;
  const u = strip(route.request().url());
  if (u.endsWith('/users/@me')) return json(route, me);
  if (u.includes('/guilds/g1/members')) return json(route, { members: Object.values(U).map((x) => ({ ...x, guilds: [] })) });
  if (u.includes('/guilds/g1')) return json(route, guild);
  if (u.includes('/messages')) return json(route, { currentPage: 1, pages: 1, messages });
  if (u.endsWith('/info')) return o.noInfo ? route.fulfill({ status: 404, body: '' }) : json(route, { name: 'Delta HQ Server', gif: { enabled: true, provider: 'Tenor', endpoint: '/v1/gif' }, api: { version: 'v1', supported: ['v1'] } });
  if (u.endsWith('/donate')) return o.donate ? json(route, o.donate) : route.fulfill({ status: 404, body: '' });
  if (u.includes('/avatars/')) return route.fulfill({ status: 200, contentType: 'image/png', body: png(), headers: cors() });
  return route.fulfill({ status: 404, body: '' });
}

/**
 * What the fake server saw on the DM routes, and what a test can make it do:
 * `failNext` is how many of the next sends it refuses with a 500; `history` answers GET messages (default: empty)
 * and `asked` lists the `before` cursor of every history request.
 */
export const dmLog: {
  sends: { device: string | null; body: any }[];
  registered: any[];
  failNext: number;
  history?: (before: string | null) => { messages: any[]; hasMore: boolean };
  asked: (string | null)[];
} = { sends: [], registered: [], failNext: 0, asked: [] };

const device = (id: string, name: string, oneTimePreKeyCount: number) => ({
  id, name, registrationId: 1, identityKey: btoa('ik' + id), signedPreKey: { id: 1, publicKey: 'AAAA', signature: 'AAAA' },
  createdAt: ts(1000), lastSeenAt: ts(1), oneTimePreKeyCount,
});
const channel = (peer: string) => ({ id: 'dm1', name: '', guildId: null, type: 0, members: ['u1', peer], permissions: 0, messages: 0 });

async function dmRoutes(route: Route): Promise<boolean> {
  const req = route.request(); const u = new URL(strip(req.url())); const m = req.method();
  const body = req.postData() ? JSON.parse(req.postData()!) : undefined;
  if (body !== undefined) {
    try { conforms('request', m, new URL(req.url()).pathname, 0, body); } catch (e: any) { contract.push(e.message); }
  }
  if (u.pathname === '/devices' && m === 'POST') { dmLog.registered.push(body); await json(route, device('dme', 'Delta app on Linux', 100), 201); return true; }
  if (u.pathname === '/devices' && m === 'GET') { await json(route, { devices: [device('dme', 'Delta app on Linux', 100), device('dold', 'Old phone', 40)] }); return true; }
  const k = u.pathname.match(/^\/users\/(\w+)\/keys$/);
  if (k) { const id = k[1] === 'u1' ? 'dme' : 'dpeer'; await json(route, { userId: k[1], devices: [{ deviceId: id, registrationId: 1, identityKey: btoa('ik' + id), signedPreKey: { id: 1, publicKey: 'AAAA', signature: 'AAAA' }, kyberPreKey: { id: 2, publicKey: 'AAAA', signature: 'AAAA' } }] }); return true; }
  if (u.pathname === '/direct' && m === 'GET') { await json(route, { channels: [channel('u2')] }); return true; }
  if (u.pathname === '/direct' && m === 'POST') { await json(route, channel(body.userId)); return true; }
  if (u.pathname === '/direct/dm1/messages' && m === 'GET') {
    const before = u.searchParams.get('before');
    dmLog.asked.push(before);
    await json(route, dmLog.history?.(before) ?? { messages: [], hasMore: false });
    return true;
  }
  if (u.pathname === '/direct/dm1/messages' && m === 'POST') {
    if (dmLog.failNext > 0) {
      dmLog.failNext--;
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'The server hiccuped.' }), headers: cors() });
      return true;
    }
    dmLog.sends.push({ device: await req.headerValue('x-delta-device'), body });
    await json(route, { ...message('mdm' + dmLog.sends.length, 'u1', 0, '', 'dm1'), guildId: null, encrypted: true, frankingTag: 'AAAA' }, 201); return true;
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
  auth.reset();
  const sock: Socket = { conns: [], frames: [], refuse: false };
  await ctx.route(`${API}/**`, (r) => handler(r, o));
  await ctx.route(`${CDN}/**`, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: png() }));
  await page.routeWebSocket(`ws://localhost:7831/v1/ws`, (ws) => {
    sock.conns.push(ws);
    if (sock.refuse) return void ws.close({ code: 1006, reason: 'down' });
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw));
      sock.frames.push(m);
      if (m.op === 7) {
        if (!auth.valid.has(m.d.token)) return void ws.close({ code: 4001, reason: 'bad token' });
        ws.send(JSON.stringify({ op: 0, d: { unreadMessages: 0 } }));
      }
      if (m.op === 1) ws.send(JSON.stringify({ op: 1, d: { joined: m.d.channels } }));
    });
  });
  return sock;
}

export const frame = (op: number, d: unknown) => JSON.stringify({ op, d });
