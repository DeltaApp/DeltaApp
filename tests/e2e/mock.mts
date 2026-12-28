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
  const raw = Buffer.concat(
    Array.from({ length: h }, () =>
      Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())]),
    ),
  );
  const chunk = (t: string, d: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(d.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(t), d])) >>> 0);
    return Buffer.concat([len, Buffer.from(t), d, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const now = Date.now();
const ts = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();

const user = (id: string, username: string, roles = 0, bot = false) => ({
  id,
  username,
  handle: `${username}@delta`,
  avatar: id === 'u3' ? null : `${CDN}/avatars/${id}.png`,
  roles,
  disabled: false,
  deleted: false,
  bot,
  system: false,
});
/** noro is you and staff; jules is another staff member; mira is a regular user. */
export const U = {
  u1: user('u1', 'noro', 1),
  u2: user('u2', 'mira'),
  u3: user('u3', 'patchbot', 0, true),
  u4: user('u4', 'jules', 1),
};

export const message = (
  id: string,
  author: keyof typeof U,
  minsAgo: number,
  content = '',
  channelId = 'c1',
) => ({
  id,
  content,
  embeds: [],
  system: false,
  author: U[author],
  channelId,
  guildId: 'g1',
  ephemeral: false,
  readBy: [],
  createdAt: ts(minsAgo),
  mentions: {},
});
/** An encrypted message, without a ciphertext: it was not sent to this device, or it is the answer to sending it. */
export const directMessage = (
  id: string,
  author: keyof typeof U,
  minsAgo: number,
  commitment = 'AAAA',
) => ({
  ...message(id, author, minsAgo, '', 'dm1'),
  guildId: null,
  encrypted: true,
  commitment,
  frankingTag: 'AAAA',
});

export const messages = [
  message('m1', 'u2', 90, 'Morning. The 0.2.3 build is on the update channel.'),
  message('m2', 'u4', 80, 'Verified the signature on Linux and Android, both fine.'),
  message('m3', 'u1', 60, 'Reading the overlay code today.'),
  message('m4', 'u3', 40, 'Build #482 passed: 3 targets, 0 warnings.'),
  message('m5', 'u2', 5, 'ship it 🚀 and **bold** `code`'),
];
/** What each channel holds, oldest first. A channel nobody has set holds the five messages above. */
export const logs: {
  set: Record<string, ReturnType<typeof message>[]>;
  of(id: string): ReturnType<typeof message>[];
} = {
  set: {},
  of(id) {
    return (this.set[id] ??= [...messages]);
  },
};
/** ids grow with time, so the longer or the greater one is newer: that is what is left once a message is deleted */
const newer = (a: string, b: string) => a.length > b.length || (a.length === b.length && a > b);
/** every page of the person that is wired to the fake server */
let pages: Socket[] = [];
/**
 * How far you have read, by channel: the id of a message. HELLO counts what others wrote after it, and every open page of yours hears
 * about it when it moves (READ). At the first HELLO, and when you join a server, all there is counts as read. A channel that was
 * empty then has no entry. With the option `old` it is a server from before read positions, which has none of this.
 */
export const reads = {
  at: {} as Record<string, string>,
  old: false,
  /** the servers that got their first positions */
  known: new Set<string>(),
  /** every position the pages have sent, in order */
  sent: [] as { channelId: string; messageId: string }[],
  /** so many of the next ones are refused with a 500 */
  failNext: 0,
  reset() {
    this.at = {};
    this.sent = [];
    this.failNext = 0;
    this.known.clear();
  },
  unread(channelId: string) {
    const log = channelId === 'dm1' ? (dmLog.history?.(null).messages ?? []) : logs.of(channelId);
    const at = this.at[channelId];
    const i = log.findIndex((m) => m.id === at);
    const theirs = (i < 0 ? log.filter((m) => !at || newer(m.id, at)) : log.slice(i + 1)).filter(
      (m) => m.author.id !== 'u1',
    );
    return {
      unread: Math.min(theirs.length, 150),
      mentions: Math.min(theirs.filter((m) => m.mentions.u1).length, 150),
    };
  },
  /** A position only moves forward. */
  move(guildId: string | null, channelId: string, messageId: string) {
    const order = (guildId ? logs.of(channelId) : []).map((m) => m.id);
    const [from, to] = [order.indexOf(this.at[channelId]), order.indexOf(messageId)];
    const at = this.at[channelId];
    if (this.old || (at && (from < 0 || to < 0 ? !newer(messageId, at) : to <= from))) return;
    this.at[channelId] = messageId;
    for (const p of pages) p.push(8, { channelId, guildId, messageId, ...this.unread(channelId) });
  },
  join(g: ReturnType<typeof guild>) {
    if (this.known.has(g.id)) return;
    this.known.add(g.id);
    for (const { id } of g.channels) {
      const last = logs.of(id).at(-1);
      if (last) this.at[id] ??= last.id;
    }
  },
  leave(g: ReturnType<typeof guild>) {
    this.known.delete(g.id);
    for (const { id } of g.channels) delete this.at[id];
  },
  hello(dm?: boolean) {
    if (this.old) return { unreadMessages: 0 };
    guilds.list.forEach((g) => this.join(g));
    const ids = [
      ...guilds.list.flatMap((g) => g.channels.map((c) => c.id)),
      ...(dm ? ['dm1'] : []),
    ];
    const counts = ids.map((id) => [id, this.unread(id)] as const);
    const some = (key: 'unread' | 'mentions') =>
      Object.fromEntries(counts.filter(([, c]) => c[key]).map(([id, c]) => [id, c[key]]));
    const unreadMessages = some('unread');
    return {
      unreadMessages: Object.keys(unreadMessages).length ? unreadMessages : 0,
      unreadMentions: some('mentions'),
      readPositions: { ...this.at },
    };
  },
};
/** how many messages the page has sent */
let posted = 0;
const PAGE_SIZE = 100;
/** Pages like the real server: the newest 100, or up to 100 before, after or around a message. */
function messagePage(channelId: string, q: URLSearchParams) {
  const all = logs.of(channelId);
  const at = (id: string) => all.findIndex((m) => m.id === id);
  const before = q.get('before');
  const after = q.get('after');
  const around = q.get('around');
  const from = after
    ? at(after) + 1
    : around
      ? Math.max(0, at(around) - PAGE_SIZE / 2)
      : Math.max(0, (before ? at(before) : all.length) - PAGE_SIZE);
  const to = before ? at(before) : from + PAGE_SIZE;
  return {
    currentPage: 1,
    pages: Math.ceil(all.length / PAGE_SIZE),
    messages: all.slice(from, to),
  };
}
const channels = ['general', 'release-notes', 'privacy-review'].map((name, i) => ({
  id: `c${i + 1}`,
  name,
  stickyMessage: null,
  messages: messages.length,
  guildId: 'g1',
  members: Object.keys(U),
  type: 1,
  permissions: 1,
}));
const guild = (
  id: string,
  name: string,
  ownerId: string,
  channels: any[],
  icon: string | null = null,
) => ({
  id,
  name,
  icon,
  memberCount: 4,
  members: Object.keys(U),
  ownerId,
  channels,
  deleted: false,
});
const channelOf = (guildId: string, id: string, name: string) => ({
  ...channels[0],
  id,
  name,
  guildId,
});
/** Delta HQ is yours; Night Shift belongs to mira. A test can empty the list, and creating, joining and leaving change it. */
export const guilds = {
  list: [] as ReturnType<typeof guild>[],
  reset() {
    this.list = [
      guild('g1', 'Delta HQ', 'u1', channels),
      guild(
        'g2',
        'Night Shift',
        'u2',
        [channelOf('g2', 'c21', 'lobby'), channelOf('g2', 'c22', 'music')],
        `${CDN}/avatars/g2.png`,
      ),
    ];
  },
};
guilds.reset();
const me = () => ({ ...U.u1, password: '', token: 't', guilds: guilds.list });

/** `true` when the request was about a server and has been answered */
async function guildRoutes(route: Route, u: URL): Promise<boolean> {
  const req = route.request();
  const m = req.method();
  if (u.pathname === '/guilds' && m === 'POST') {
    const made = guild('g9', JSON.parse(req.postData()!).name, 'u1', [
      channelOf('g9', 'c91', 'general'),
    ]);
    guilds.list = [...guilds.list, made];
    await json(route, made, 201);
    return true;
  }
  const [, id, rest] = u.pathname.match(/^\/guilds\/(\w+)(\/members)?$/) ?? [];
  if (!id) return false;
  const mine = guilds.list.find((g) => g.id === id);
  if (!rest) await json(route, mine ?? { message: 'Not Found' }, mine ? 200 : 404);
  else if (m === 'GET')
    await json(
      route,
      mine
        ? { members: Object.values(U).map((x) => ({ ...x, guilds: [] })) }
        : { message: 'Unauthorized' },
      mine ? 200 : 401,
    );
  else if (m === 'POST' && id !== 'g7') await json(route, { message: 'Not Found' }, 404);
  else {
    if (mine) reads.leave(mine);
    guilds.list =
      m === 'POST'
        ? [...guilds.list, guild('g7', 'Open House', 'u4', [channelOf('g7', 'c71', 'welcome')])]
        : guilds.list.filter((g) => g.id !== id);
    if (m === 'POST') reads.join(guilds.list.at(-1)!);
    await route.fulfill({ status: m === 'POST' ? 202 : 204, headers: cors() });
  }
  return true;
}

/** Where the sign-in, DM and read routes, or what the app sent them, broke docs/openapi.yaml; the suites that sign in assert this stays empty. */
export const contract: string[] = [];
const isDmRoute = (path: string) =>
  /^\/v1\/(direct|devices)(\/|$)/.test(path) || /^\/v1\/users\/\w+\/keys$/.test(path);

/** credentialed CORS: the cookie only travels to an origin that is named, never `*` */
const cors = () => ({
  'access-control-allow-origin': PAGE,
  'access-control-allow-credentials': 'true',
  'access-control-allow-headers': 'content-type, authorization, x-delta-device, x-delta-csrf',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
});

const json = (route: Route, body: unknown, status = 200) => {
  const req = route.request();
  const path = new URL(req.url()).pathname;
  if (isDmRoute(path)) {
    try {
      conforms('response', req.method(), path, status, body);
    } catch (e: any) {
      contract.push(e.message);
    }
  }
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
    headers: cors(),
  });
};

export interface Options {
  /** make `/info` fail, as a server without the route would */
  noInfo?: boolean;
  donate?: { name?: string; url: string };
  /** a second tab: the server goes on with what it has */
  keep?: boolean;
  /** serve the encrypted-DM routes */
  dm?: boolean;
  /** a server that knows no read positions */
  old?: boolean;
  /** what `/info` says about new accounts; left out, it says nothing, like a server from before */
  registration?: 'open' | 'invite' | 'closed';
  /** the API is on the page's own origin, as where people host the web app next to their server */
  sameOrigin?: boolean;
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
  logins: 0,
  refreshes: 0,
  logouts: 0,
  csrfMisses: 0,
  expiresIn: 600,
  refreshStatus: 0,
  legacy: false,
  /** refresh tokens that were used up: a second use ends the session, as on the real server */
  spent: new Set<string>(),
  /** the invite code of every registration */
  invites: [] as (string | undefined)[],
  sessions: [] as any[],
  reset() {
    this.valid.clear();
    this.seq = 0;
    this.rt = null;
    this.logins = this.refreshes = this.logouts = this.csrfMisses = 0;
    this.expiresIn = 600;
    this.refreshStatus = 0;
    this.legacy = false;
    this.spent.clear();
    this.invites = [];
    this.sessions = [
      {
        id: 's1',
        mode: 'cookie',
        userAgent: 'Delta e2e browser',
        createdAt: ts(300),
        lastUsedAt: ts(1),
        expiresAt: ts(-9999),
        current: true,
      },
      {
        id: 's2',
        mode: 'token',
        userAgent: 'Delta on a phone',
        createdAt: ts(3000),
        lastUsedAt: ts(200),
        expiresAt: ts(-9999),
        current: false,
      },
    ];
  },
  last: () => `acc${auth.seq}`,
};
auth.reset();

const cookieHeader = (rt: string | null) => ({
  'set-cookie': rt
    ? `delta_rt=${rt}; Path=/v1/auth; HttpOnly; SameSite=Lax`
    : 'delta_rt=; Path=/v1/auth; HttpOnly; SameSite=Lax; Max-Age=0',
});

function issue(mode: string) {
  const n = ++auth.seq;
  const access = `acc${n}`;
  auth.valid.add(access);
  auth.rt = `rt${n}`;
  const body: any = {
    accessToken: access,
    tokenType: 'Bearer',
    expiresIn: auth.expiresIn,
    sessionId: 's1',
  };
  if (mode === 'token') body.refreshToken = auth.rt;
  return body;
}

/** `true` when the request was an auth route and has been answered */
async function authRoutes(route: Route, u: URL): Promise<boolean> {
  const req = route.request();
  const m = req.method();
  const path = new URL(req.url()).pathname;
  const ok = (body: unknown, status = 200, headers: Record<string, string> = {}) => {
    // a server that is down keeps to no contract
    if (status < 500)
      try {
        conforms('response', m, path, status, body);
      } catch (e: any) {
        contract.push(e.message);
      }
    return route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
      headers: { ...cors(), ...headers },
    });
  };
  const bearer = ((await req.headerValue('authorization')) ?? '').replace('Bearer ', '');
  const csrf = (await req.headerValue('x-delta-csrf')) === '1';

  if ((u.pathname === '/auth/login' || u.pathname === '/auth/register') && m === 'POST') {
    const body = JSON.parse(req.postData() ?? '{}');
    try {
      conforms('request', m, path, 0, body);
    } catch (e: any) {
      contract.push(e.message);
    }
    if (u.pathname === '/auth/register') auth.invites.push(body.invite);
    if (body.invite === 'USED-USED-USED') {
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          message:
            "This invite code doesn't work. It may be mistyped, used up or expired. Ask for a new one.",
          code: 'invite_invalid',
        }),
        headers: cors(),
      });
      return true;
    }
    if (body.password !== 'hunter22') {
      await ok({ message: 'Invalid credentials' }, 401);
      return true;
    }
    auth.logins++;
    if (auth.legacy) {
      auth.valid.add('legacy-tok');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ token: 'legacy-tok', message: 'ok' }),
        headers: cors(),
      });
      return true;
    }
    if (body.session === 'cookie' && !csrf) {
      auth.csrfMisses++;
      await ok({ message: 'Forbidden' }, 403);
      return true;
    }
    await ok(
      issue(body.session),
      u.pathname === '/auth/register' ? 201 : 200,
      body.session === 'cookie' ? cookieHeader(auth.rt) : {},
    );
    return true;
  }
  if (u.pathname === '/auth/refresh' && m === 'POST') {
    auth.refreshes++;
    if (!csrf) {
      auth.csrfMisses++;
      await ok({ message: 'Forbidden' }, 403);
      return true;
    }
    if (auth.refreshStatus) {
      await ok({ message: 'nope' }, auth.refreshStatus);
      return true;
    }
    const sent = ((await req.headerValue('cookie')) ?? '').match(/delta_rt=([^;]+)/)?.[1];
    if (!sent || sent !== auth.rt) {
      if (sent) auth.spent.add(sent);
      await ok({ message: 'Unauthorized' }, 401, cookieHeader(null));
      return true;
    }
    auth.spent.add(sent);
    await ok(issue('cookie'), 200, cookieHeader(auth.rt));
    return true;
  }
  if (u.pathname === '/auth/logout' && m === 'POST') {
    if (!csrf) {
      auth.csrfMisses++;
      await ok({ message: 'Forbidden' }, 403);
      return true;
    }
    auth.logouts++;
    auth.rt = null;
    await route.fulfill({ status: 204, headers: { ...cors(), ...cookieHeader(null) } });
    return true;
  }
  if (u.pathname === '/auth/sessions' && m === 'GET') {
    await ok({ sessions: auth.sessions });
    return true;
  }
  const one = u.pathname.match(/^\/auth\/sessions\/(\w+)$/);
  if (one && m === 'DELETE') {
    const had = auth.sessions.some((x) => x.id === one[1]);
    auth.sessions = auth.sessions.filter((x) => x.id !== one[1]);
    await route.fulfill({
      status: had ? 204 : 404,
      contentType: 'application/json',
      body: had ? '' : '{"message":"Not Found"}',
      headers: cors(),
    });
    return true;
  }
  void bearer;
  return false;
}

/** these answer without a token */
const open = (path: string) =>
  /^\/(info|donate|gif|avatars\/|images\/|auth\/(login|register|refresh|logout))/.test(path);

/** The reference server answers `/v1/...`. A request without the prefix is a client bug, so it is refused here. */
const API_PREFIX = '/v1';
const strip = (url: string) => {
  const x = new URL(url);
  if (x.pathname.startsWith('/avatars/') || x.pathname.startsWith('/images/')) return x.href;
  if (!x.pathname.startsWith(`${API_PREFIX}/`))
    return `${x.origin}/__unversioned${x.pathname}${x.search}`;
  x.pathname = x.pathname.slice(API_PREFIX.length);
  return x.href;
};

async function handler(route: Route, o: Options, sock: Socket) {
  const req = route.request();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors() });
  const parsed = new URL(strip(req.url()));
  if (await authRoutes(route, parsed)) return;
  // everything else needs a token the server has issued and not forgotten
  if (parsed.pathname.startsWith('/__unversioned') === false && !open(parsed.pathname)) {
    const t = ((await req.headerValue('authorization')) ?? '').replace('Bearer ', '');
    if (!auth.valid.has(t)) return json(route, { message: 'Unauthorized' }, 401);
  }
  if (!reads.old && (await readRoute(route, parsed))) return;
  if (o.dm && (await dmRoutes(route))) return;
  const u = strip(route.request().url());
  if (u.endsWith('/users/@me')) return json(route, me());
  if (await guildRoutes(route, new URL(u))) return;
  const log = new URL(u).pathname.match(/^\/channels\/(\w+)\/(\w+)\/messages(?:\/(\w+))?$/);
  if (log) {
    const [, guildId, channelId, id] = log;
    if (req.method() === 'POST') {
      const made = {
        ...message(`m99${++posted}`, 'u1', 0, JSON.parse(req.postData()!).content, channelId),
        guildId,
      };
      sock.say(made);
      return json(route, made);
    }
    if (req.method() === 'DELETE') {
      logs.set[channelId] = logs.of(channelId).filter((m) => m.id !== id);
      return json(route, {});
    }
    return json(route, messagePage(channelId, new URL(u).searchParams));
  }
  if (u.endsWith('/info'))
    return o.noInfo
      ? route.fulfill({ status: 404, body: '' })
      : json(route, {
          name: 'Delta HQ Server',
          registration: o.registration,
          gif: { enabled: true, provider: 'Tenor', endpoint: '/v1/gif' },
          api: { version: 'v1', supported: ['v1'] },
        });
  if (u.endsWith('/donate'))
    return o.donate ? json(route, o.donate) : route.fulfill({ status: 404, body: '' });
  if (u.includes('/avatars/'))
    return route.fulfill({ status: 200, contentType: 'image/png', body: png(), headers: cors() });
  return route.fulfill({ status: 404, body: '' });
}

/** `true` when the request was a read position and has been answered */
async function readRoute(route: Route, u: URL): Promise<boolean> {
  const req = route.request();
  const [, guildId = null, channelId] =
    u.pathname.match(/^\/(?:channels\/(\w+)|direct)\/(\w+)\/read$/) ?? [];
  if (!channelId || req.method() !== 'PUT') return false;
  const body = JSON.parse(req.postData() ?? '{}');
  try {
    conforms('request', 'PUT', new URL(req.url()).pathname, 0, body);
  } catch (e: any) {
    contract.push(e.message);
  }
  reads.sent.push({ channelId, messageId: body.messageId });
  const mine =
    !guildId ||
    guilds.list.some((g) => g.id === guildId && g.channels.some((c) => c.id === channelId));
  const known = guildId
    ? logs.of(channelId).some((m) => m.id === body.messageId)
    : /^m/.test(body.messageId);
  const status = reads.failNext > 0 ? 500 : !mine ? 401 : !known ? 404 : 204;
  if (status === 500) reads.failNext--;
  if (status === 204) reads.move(guildId, channelId, body.messageId);
  await route.fulfill({ status, headers: cors() });
  return true;
}

/**
 * What the fake server saw on the DM routes, and what a test can make it do:
 * `failNext` is how many of the next sends it refuses with a 500; `history` answers GET messages (default: empty)
 * and `asked` lists the `before` cursor of every history request. `alone`: the other person deleted their account.
 * `hang`: it takes the next sends without ever answering.
 */
export const dmLog: {
  sends: { device: string | null; body: any }[];
  registered: any[];
  failNext: number;
  history?: (before: string | null) => { messages: any[]; hasMore: boolean; deleted?: string[] };
  asked: (string | null)[];
  alone?: boolean;
  hang?: boolean;
} = { sends: [], registered: [], failNext: 0, asked: [] };

const device = (id: string, name: string, oneTimePreKeyCount: number) => ({
  id,
  name,
  registrationId: 1,
  identityKey: btoa('ik' + id),
  signedPreKey: { id: 1, publicKey: 'AAAA', signature: 'AAAA' },
  createdAt: ts(1000),
  lastSeenAt: ts(1),
  oneTimePreKeyCount,
});
const channel = (peer: string) => ({
  id: 'dm1',
  name: '',
  guildId: null,
  type: 0,
  members: dmLog.alone ? ['u1'] : ['u1', peer],
  permissions: 0,
  messages: 0,
});

async function dmRoutes(route: Route): Promise<boolean> {
  const req = route.request();
  const u = new URL(strip(req.url()));
  const m = req.method();
  const body = req.postData() ? JSON.parse(req.postData()!) : undefined;
  if (body !== undefined) {
    try {
      conforms('request', m, new URL(req.url()).pathname, 0, body);
    } catch (e: any) {
      contract.push(e.message);
    }
  }
  if (u.pathname === '/devices' && m === 'POST') {
    dmLog.registered.push(body);
    await json(route, device('dme', 'Delta app on Linux', 100), 201);
    return true;
  }
  if (u.pathname === '/devices' && m === 'GET') {
    await json(route, {
      devices: [device('dme', 'Delta app on Linux', 100), device('dold', 'Old phone', 40)],
    });
    return true;
  }
  const k = u.pathname.match(/^\/users\/(\w+)\/keys$/);
  if (k) {
    const id = k[1] === 'u1' ? 'dme' : 'dpeer';
    await json(route, {
      userId: k[1],
      address: `${k[1]}@delta.test`,
      devices: [
        {
          deviceId: id,
          registrationId: 1,
          identityKey: btoa('ik' + id),
          signedPreKey: { id: 1, publicKey: 'AAAA', signature: 'AAAA' },
          kyberPreKey: { id: 2, publicKey: 'AAAA', signature: 'AAAA' },
        },
      ],
    });
    return true;
  }
  if (u.pathname === '/direct' && m === 'GET') {
    await json(route, { channels: [channel('u2')] });
    return true;
  }
  if (u.pathname === '/direct' && m === 'POST') {
    await json(route, channel(body.userId));
    return true;
  }
  if (u.pathname === '/direct/dm1/messages' && m === 'GET') {
    const before = u.searchParams.get('before');
    dmLog.asked.push(before);
    await json(route, dmLog.history?.(before) ?? { messages: [], hasMore: false });
    return true;
  }
  if (u.pathname === '/direct/dm1/messages' && m === 'POST') {
    if (dmLog.failNext > 0) {
      dmLog.failNext--;
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'The server hiccuped.' }),
        headers: cors(),
      });
      return true;
    }
    dmLog.sends.push({ device: await req.headerValue('x-delta-device'), body });
    if (dmLog.hang) return true;
    reads.move(null, 'dm1', 'mdm' + dmLog.sends.length);
    await json(route, directMessage('mdm' + dmLog.sends.length, 'u1', 0, body.commitment), 201);
    return true;
  }
  const one = u.pathname.match(/^\/users\/(u\d)$/);
  if (one && one[1] !== 'u1') {
    await json(route, { ...U[one[1] as keyof typeof U] });
    return true;
  }
  return false;
}

export interface Socket {
  /** every connection the page has opened, oldest first */
  conns: WebSocketRoute[];
  /** every frame the page sent, as {op, d} */
  frames: { op: number; d: any }[];
  /** while true, new connections are closed at once (a server that is down) */
  refuse: boolean;
  /** while true, nothing gets to the page any more, and it is not told: a connection that died without a close */
  dead: boolean;
  /** the answer to JOIN waits for this. The channels are joined by then, as on the real server */
  holdJoin?: Promise<void>;
  /** Someone posts: the message is stored, and pushed to every page that is connected and joined its channel. */
  say(m: ReturnType<typeof message>): void;
  /** a frame for this page, if it is connected and, with `channelId`, joined that channel */
  push(op: number, d: unknown, channelId?: string): void;
  /** They are out of the server of these channels, which ends their JOINs. */
  evict(channels: string[]): void;
}

/** Wire a page to the fake server. Returns the socket log; send frames with `sock.conns.at(-1).send(...)`. */
export async function mockServer(
  ctx: BrowserContext,
  page: Page,
  o: Options = {},
): Promise<Socket> {
  if (!o.keep) {
    auth.reset();
    guilds.reset();
    logs.set = {};
    reads.reset();
    reads.old = !!o.old;
    pages = [];
  }
  let online = false;
  let joined = new Set<string>();
  const sock: Socket = {
    conns: [],
    frames: [],
    refuse: false,
    dead: false,
    say(m) {
      logs.of(m.channelId).push(m);
      for (const p of pages) {
        if ('u1' in m.mentions && m.author.id !== 'u1') p.push(6, m);
        p.push(3, m, m.channelId);
      }
      if (m.author.id === 'u1') reads.move(m.guildId, m.channelId, m.id);
    },
    push(op, d, channelId) {
      if (online && !sock.dead && (!channelId || joined.has(channelId)))
        sock.conns.at(-1)?.send(frame(op, d));
    },
    evict: (channels) => channels.forEach((id) => joined.delete(id)),
  };
  pages.push(sock);
  posted = 0;
  const at = o.sameOrigin ? PAGE : API;
  await ctx.route(o.sameOrigin ? `${at}/v1/**` : `${at}/**`, (r) => handler(r, o, sock));
  await ctx.route(`${CDN}/**`, (r) =>
    r.fulfill({
      status: 200,
      contentType: 'image/png',
      body: r.request().url().endsWith('/tall.png') ? png(1, 3000) : png(),
    }),
  );
  await page.routeWebSocket(`${at.replace('http', 'ws')}/v1/ws`, (ws) => {
    sock.conns.push(ws);
    joined = new Set();
    online = false;
    if (sock.refuse) return void ws.close({ code: 1006, reason: 'down' });
    ws.onMessage(async (raw) => {
      const m = JSON.parse(String(raw));
      sock.frames.push(m);
      if (m.op === 7) {
        if (!auth.valid.has(m.d.token)) return void ws.close({ code: 4001, reason: 'bad token' });
        online = true;
        ws.send(JSON.stringify({ op: 0, d: reads.hello(o.dm) }));
      }
      if (m.op === 1) {
        for (const id of m.d.channels) joined.add(id);
        if (sock.holdJoin) await sock.holdJoin;
        ws.send(JSON.stringify({ op: 1, d: { joined: m.d.channels } }));
      }
      if (m.op === 2) for (const id of m.d.channels) joined.delete(id);
    });
  });
  return sock;
}

export const frame = (op: number, d: unknown) => JSON.stringify({ op, d });
