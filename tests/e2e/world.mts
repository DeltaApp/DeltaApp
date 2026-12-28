// Servers and people that change while several pages look on. It stands over the fake server of mock.mts, which answers
// everything else, and does what the real one does in routes/api/guilds.go, routes/api/guild_owner.go and internal/live.
import type { Browser, BrowserContext, Page, Route } from 'playwright';
import { conforms } from '../spec.mts';
import { API, auth, frame, mockServer, setPage, U, type Socket } from './mock.mts';
import { goClient, signIn } from './signin.mts';

type Id = keyof typeof U;
export type Person = (typeof U)[Id] & { domain?: string };
export interface Server {
  id: string;
  name: string;
  icon: string | null;
  ownerId: Id;
  members: Id[];
  blocked: Id[];
  channels: string[];
  /** the first channel is private, for these */ inside?: Id[];
  domain?: string;
  address?: string;
  federated?: boolean;
}

export interface Tab {
  as: Id;
  ctx: BrowserContext;
  page: Page;
  sock: Socket;
  errors: string[];
}

export class World {
  people: Record<Id, Person> = structuredClone(U);
  servers: Server[] = [
    {
      id: 'g1',
      name: 'Delta HQ',
      icon: null,
      ownerId: 'u1',
      members: ['u1', 'u2', 'u3', 'u4'],
      blocked: [],
      channels: ['c1', 'c2'],
    },
    {
      id: 'g2',
      name: 'Night Shift',
      icon: null,
      ownerId: 'u4',
      members: ['u1', 'u2', 'u4'],
      blocked: [],
      channels: ['c21', 'c22'],
    },
    {
      id: 'g7',
      name: 'Open House',
      icon: null,
      ownerId: 'u4',
      members: ['u4'],
      blocked: [],
      channels: ['c71'],
    },
  ];
  tabs: Tab[] = [];
  /** answers that did not follow docs/openapi.yaml */
  broken: string[] = [];
  /** answer the routes of the owner like a server from before them */
  old = false;
  /** nothing is pushed, by an older server or not yet */
  silent = false;
  base: string;
  constructor(base: string) {
    this.base = base;
    setPage(base);
  }

  /** Open a page as somebody. The first tab of a person signs in; another one in the same `ctx` shares the cookie. */
  async open(
    browser: Browser,
    as: Id,
    path: string,
    o: { ctx?: BrowserContext; width?: number; height?: number; theme?: 'dark' | 'light' } = {},
  ): Promise<Tab> {
    const ctx =
      o.ctx ??
      (await browser.newContext({ viewport: { width: o.width ?? 1280, height: o.height ?? 800 } }));
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const sock = await mockServer(ctx, page, { keep: this.tabs.length > 0 });
    await ctx.route(`${API}/v1/**`, (route) => this.answer(route, as));
    await this.wire(ctx);
    const tab = { as, ctx, page, sock, errors };
    this.tabs.push(tab);
    if (o.ctx) await page.goto(this.base + path);
    else {
      await ctx.addInitScript(
        `localStorage.setItem('theme','${o.theme ?? 'dark'}');localStorage.setItem('server','${API}');`,
      );
      await signIn(page, this.base);
      if (new URL(page.url()).pathname !== path) await goClient(page, path);
    }
    await page.waitForURL('**' + path);
    for (let i = 0; !sock.frames.some((f) => f.op === 7); i++) {
      if (i > 500) throw new Error(`${path} did not connect`);
      await page.waitForTimeout(20);
    }
    return tab;
  }
  /** more routes, before the page loads */
  protected async wire(_ctx: BrowserContext) {}
  async close() {
    await Promise.all([...new Set(this.tabs.map((t) => t.ctx))].map((c) => c.close()));
  }

  // ---- what happens, and who is told ---------------------------------------------------------------------

  server = (id: string) => this.servers.find((s) => s.id === id)!;
  tell(ids: Id[], op: number, d: unknown) {
    if (this.silent) return;
    for (const t of this.tabs)
      if (ids.includes(t.as) && !t.sock.refuse && !t.page.isClosed())
        t.sock.conns.at(-1)?.send(frame(op, d));
  }
  seen = (s: Server) => ({
    id: s.id,
    name: s.name,
    icon: s.icon,
    memberCount: s.members.length,
    members: s.members,
    ownerId: s.ownerId,
    deleted: false,
    ...(s.domain && { domain: s.domain, address: s.address }),
    ...(s.federated && { federated: true }),
    channels: s.channels.map((id, i) => ({
      id,
      name: ['general', 'music'][i],
      messages: 5,
      guildId: s.id,
      members: i ? [] : (s.inside ?? []),
      type: 1,
      permissions: s.inside && !i ? 0 : 1,
    })),
  });
  /** as it is pushed: without the members, who can be too many for one frame */
  pushed = (s: Server) => ({ ...this.seen(s), members: undefined });
  publicly = ({ handle: _, ...u }: Person) => ({ ...u, avatar: u.avatar ?? '' });

  come(s: Server, id: Id) {
    if (s.members.includes(id)) return;
    s.members = [...s.members, id].sort();
    this.back(s, id);
  }
  /** They are in it, and are told so. */
  private back(s: Server, id: Id) {
    this.tell([id], 14, this.pushed(s));
    this.tell(s.members, 9, {
      guildId: s.id,
      user: this.publicly(this.people[id]),
      memberCount: s.members.length,
    });
  }
  private evict(s: Server, ids: Id[]) {
    for (const t of this.tabs) if (ids.includes(t.as)) t.sock.evict(s.channels);
  }
  /** Out and in again before the server got to tell the first: it only tells how things are. Returns what brings them back. */
  blink(s: Server, id: Id) {
    this.evict(s, [id]);
    return () => this.back(s, id);
  }
  go(s: Server, id: Id) {
    const was = s.members.includes(id);
    s.members = s.members.filter((m) => m !== id);
    if (!was) return false;
    s.inside = s.inside?.filter((m) => m !== id);
    this.evict(s, [id]);
    this.tell([id], 11, { guildId: s.id });
    this.tell(s.members, 10, { guildId: s.id, userId: id, memberCount: s.members.length });
    return true;
  }
  drop(s: Server) {
    this.servers = this.servers.filter((x) => x !== s);
    this.evict(s, s.members);
    this.tell(s.members, 11, { guildId: s.id });
  }
  edit(s: Server, change: Partial<Pick<Server, 'name' | 'icon'>>) {
    Object.assign(s, change);
    this.tell(s.members, 13, { id: s.id, name: s.name, icon: s.icon });
  }
  rename(id: Id, change: Partial<Person>) {
    Object.assign(this.people[id], change);
    this.tell(Object.keys(this.people) as Id[], 12, this.publicly(this.people[id]));
  }

  // ---- the routes ----------------------------------------------------------------------------------------

  protected async answer(route: Route, as: Id) {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.slice('/v1'.length);
    const method = req.method();
    const token = ((await req.headerValue('authorization')) ?? '').replace('Bearer ', '');
    if (method === 'OPTIONS' || !auth.valid.has(token)) return route.fallback();
    const body = req.postData() ? JSON.parse(req.postData()!) : undefined;

    const reply = (status: number, answer?: unknown) => {
      try {
        if (body !== undefined) conforms('request', method, url.pathname, 0, body);
        conforms('response', method, url.pathname, status, answer);
      } catch (e: any) {
        this.broken.push(e.message);
      }
      return route.fulfill({
        status,
        contentType: 'application/json',
        body: answer === undefined ? '' : JSON.stringify(answer),
        headers: {
          'access-control-allow-origin': this.base,
          'access-control-allow-credentials': 'true',
        },
      });
    };
    const no = (status: number, message = 'no') => reply(status, { message });

    if (path === '/users/@me')
      return reply(200, {
        ...this.publicly(this.people[as]),
        handle: this.people[as].handle,
        password: '********',
        guilds: this.servers.filter((s) => s.members.includes(as)).map(this.seen),
      });

    if (path === '/guilds' && method === 'POST') {
      const made: Server = {
        id: 'g9',
        name: body.name,
        icon: null,
        ownerId: as,
        members: [as],
        blocked: [],
        channels: ['c91'],
      };
      this.servers.push(made);
      this.tell([as], 14, this.pushed(made));
      return reply(201, this.seen(made));
    }

    const [, kind, id, what, who] =
      path.match(/^\/(guilds|channels)\/(\w+)(?:\/(\w+))?(?:\/(\w+))?$/) ?? [];
    if (!id) return route.fallback();
    const s = this.servers.find((x) => x.id === id);
    if (kind === 'channels')
      return !s ? no(404) : s.members.includes(as) ? route.fallback() : no(401);
    if (!s) return no(404);
    if (!what && method === 'GET')
      return s.members.includes(as)
        ? reply(200, this.seen(s))
        : reply(200, {
            id: s.id,
            name: s.name,
            icon: s.icon,
            memberCount: s.members.length,
            deleted: false,
          });

    if (what === 'members' && !who) {
      if (method === 'GET')
        return s.members.includes(as)
          ? reply(200, { members: s.members.map((m) => this.publicly(this.people[m])) })
          : no(401);
      if (method === 'POST') {
        if (s.blocked.includes(as)) return no(403, 'The owner has blocked you from joining');
        this.come(s, as);
        return reply(202, { id: s.id });
      }
      if (s.ownerId === as) return no(409);
      return this.go(s, as) ? reply(204) : no(404);
    }

    // for the owner
    if (this.old && (what || method === 'PATCH')) return no(404, 'Not Found');
    if (s.ownerId !== as) return no(403);
    const target = who as Id;
    switch (`${method} ${what ?? ''}`.trim()) {
      case 'PATCH':
        if ('federated' in body) s.federated = body.federated;
        this.edit(s, {
          ...('name' in body && { name: body.name }),
          ...('icon' in body && { icon: body.icon || null }),
        });
        return reply(200, this.seen(s));
      case 'DELETE':
        this.drop(s);
        return reply(204);
      case 'DELETE members':
        return this.go(s, target) ? reply(204) : no(404);
      case 'GET blocks':
        return reply(200, {
          users: s.blocked.map((b) => this.publicly(this.people[b])),
          domains: [],
        });
      case 'PUT blocks':
        s.blocked = [...new Set([...s.blocked, target])];
        this.go(s, target);
        return reply(204);
      case 'DELETE blocks': {
        const was = s.blocked.includes(target);
        s.blocked = s.blocked.filter((b) => b !== target);
        return was ? reply(204) : no(404);
      }
    }
    return no(404);
  }
}
