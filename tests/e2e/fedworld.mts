// The fake server of world.mts when it is connected to others: people and servers from elsewhere, what an address leads to,
// whole servers that are blocked, and the page for staff.
import type { BrowserContext, Route } from 'playwright';
import { conforms } from '../spec.mts';
import { API, auth, logs, U } from './mock.mts';
import { World, type Person, type Server } from './world.mts';

type Id = keyof typeof U;
const person = (id: string, domain: string, name: string): Person =>
  ({
    id,
    username: `${name}@${domain}`,
    handle: `${name}@${domain}`,
    avatar: null,
    roles: 0,
    disabled: false,
    deleted: false,
    bot: false,
    system: false,
    domain,
  }) as Person;

export const LONG = 'a-very-long-name-that-goes-on-too';
export const EVIL = `delta.test.${'really-'.repeat(6)}long.evil.example`;

export class FedWorld extends World {
  mode: 'off' | 'open' = 'open';
  /** why the other servers can't be asked */
  down?: { status: number; code: string; message: string };
  domains: string[] = [];
  asked: string[] = [];
  /** what is in c1, when it is not the usual */
  log?: (typeof logs.set)[string];
  others: any[] = [
    {
      domain: 'b.example',
      name: 'Example Chat',
      status: 'default',
      connected: true,
      note: '',
      updatedBy: '',
      updatedAt: null,
      users: 2,
      lastSeenAt: '2026-12-25T10:00:00Z',
    },
    {
      domain: 'spam.example',
      name: '\u202eDelta\u200b Support',
      status: 'blocked',
      connected: false,
      note: 'spam wave',
      updatedBy: 'u4',
      updatedAt: '2026-12-24T10:00:00Z',
      users: 0,
      lastSeenAt: null,
    },
  ];
  decided: any[] = [];

  constructor(base: string) {
    super(base);
    Object.assign(this.people, {
      u5: person('u5', 'b.example', 'noro'),
      u6: person('u6', EVIL, LONG),
      u7: person('u7', 'chat.b.example', 'kim'),
    });
    for (const id of ['u5', 'u6', 'u7'] as string[]) this.server('g1').members.push(id as Id);
    this.server('g1').federated = true;
  }
  /** a server that lives on b.example, and that noro is in */
  mirror(): Server {
    const s = {
      id: 'g8',
      name: 'Night owls',
      icon: null,
      ownerId: 'u5' as Id,
      members: ['u1', 'u5'] as Id[],
      blocked: [],
      channels: ['c81'],
      domain: 'b.example',
      address: 'g123@b.example',
    };
    this.servers.push(s);
    return s;
  }

  protected async wire(ctx: BrowserContext) {
    if (this.log) logs.set.c1 = this.log; // the first page empties it
    await ctx.route(`${API}/.well-known/delta`, (route) =>
      route.fulfill({
        json: {
          version: 1,
          domain: 'delta.test',
          name: 'Delta HQ Server',
          api: API,
          registration: 'open',
          ...(this.mode !== 'off' && {
            federation: {
              versions: [1],
              endpoint: `${API}/federation/v1`,
              mode: this.mode,
              keys: [],
            },
          }),
        },
        headers: { 'access-control-allow-origin': '*' },
      }),
    );
  }

  protected async answer(route: Route, as: Id) {
    const req = route.request();
    const url = new URL(req.url());
    const path = decodeURIComponent(url.pathname.slice('/v1'.length));
    const method = req.method();
    const token = ((await req.headerValue('authorization')) ?? '').replace('Bearer ', '');
    if (method === 'OPTIONS' || !auth.valid.has(token)) return super.answer(route, as);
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

    if (path === '/federation/lookup') {
      const address = url.searchParams.get('address')!;
      this.asked.push(address);
      if (this.down) return reply(this.down.status, this.down);
      if (address !== 'g123@b.example')
        return reply(404, { code: 'not_found', message: 'There is no such server.' });
      return reply(200, {
        type: 'guild',
        address,
        server: { domain: 'b.example', name: 'Example Chat', api: 'https://b.example' },
        guild: { id: 'g123', name: 'Night\u202e owls', icon: null, memberCount: 12 },
      });
    }
    if (path === '/guilds/g123@b.example/members' && method === 'POST') {
      if (this.mode === 'off')
        return reply(403, {
          code: 'federation_off',
          message: "This server doesn't connect to other servers.",
        });
      if (this.down) return reply(this.down.status, this.down);
      if (!this.servers.some((s) => s.id === 'g8')) {
        const s = this.mirror();
        this.tell([as], 14, this.seen(s));
      }
      return reply(202, { id: 'g8' });
    }
    const [, guild, blocked] = path.match(/^\/guilds\/(\w+)\/blocks(?:\/@(.+))?$/) ?? [];
    if (guild && (blocked || method === 'GET')) {
      const s = this.server(guild);
      if (s.ownerId !== as) return reply(403, { message: 'Forbidden' });
      if (method === 'GET')
        return reply(200, {
          users: s.blocked.map((b) => this.publicly(this.people[b])),
          domains: this.domains,
        });
      if (method === 'DELETE') {
        this.domains = this.domains.filter((d) => d !== blocked);
        return reply(204);
      }
      if (!/^([a-z0-9-]+\.)+[a-z]+$/.test(blocked)) return reply(400, { message: 'Bad Request' });
      this.domains = [...this.domains, blocked];
      // as the real one does for many: not every member is told
      s.members = s.members.filter((m) => !`.${this.people[m].domain}`.endsWith(`.${blocked}`));
      return reply(204);
    }
    if (path.startsWith('/admin/federation')) {
      if (!(this.people[as].roles & 1)) return reply(403, { message: 'Forbidden' });
      if (path === '/admin/federation')
        return reply(200, {
          domain: 'delta.test',
          mode: this.mode,
          endpoint: `${API}/federation/v1`,
          keys: [],
          check: {
            ok: false,
            message: 'delta.test answers with a page. Send /.well-known/delta to the Delta server.',
          },
          queues: [
            {
              domain: 'b.example',
              waiting: 3,
              since: '2026-12-25T09:00:00Z',
              attempts: 4,
              nextAt: null,
              lastError: "b.example can't be reached right now.",
            },
          ],
        });
      if (path === '/admin/federation/servers') return reply(200, { servers: this.others });
      const domain = path.split('/').at(-1)!;
      if (!domain.includes('.'))
        return reply(400, { code: 'invalid', message: `${domain} isn't a domain.` });
      this.decided.push({ domain, ...body });
      const s = {
        ...(this.others.find((o) => o.domain === domain) ?? {
          domain,
          name: '',
          users: 0,
          lastSeenAt: null,
        }),
        note: body.note ?? '',
        status: body.status,
        connected: body.status !== 'blocked',
        updatedBy: as,
        updatedAt: new Date().toISOString(),
      };
      this.others = [s, ...this.others.filter((o) => o.domain !== domain)];
      return reply(200, s);
    }
    return super.answer(route, as);
  }
}
