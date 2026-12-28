import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { conforms } from './spec.mts';
import { httpTransport, readGrant, sameSite, tauriTransport } from '../src/lib/api/transports.ts';

// anything written to browser storage fails the test: tokens must not go there
const trap = () => ({
  getItem: () => null,
  setItem: (k: string) => assert.fail(`wrote ${k} to storage`),
  removeItem: () => {},
});
(globalThis as any).localStorage = trap();
(globalThis as any).sessionStorage = trap();
(globalThis as any).indexedDB = { open: () => assert.fail('opened IndexedDB') };

type Call = { url: string; init: RequestInit };
function server(answers: { status: number; body?: unknown }[]) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const a = answers.shift() ?? { status: 500 };
    return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status });
  }) as typeof fetch;
  return { f, calls };
}
const body = (c: Call) => (c.init.body ? JSON.parse(String(c.init.body)) : undefined);
const header = (c: Call, k: string) => new Headers(c.init.headers).get(k);
const session = (n: number, extra: object = {}) => ({
  status: 200,
  body: { accessToken: `acc${n}`, tokenType: 'Bearer', expiresIn: 600, sessionId: 's1', ...extra },
});
const creds = { username: 'ann', handle: undefined, password: 'hunter22' };

describe('cookie mode (web, same site)', () => {
  it('logs in with the cookie session, credentials and CSRF header, under /v1', async () => {
    const s = server([session(1)]);
    const t = httpTransport('https://api.example.com', 'cookie', s.f);
    const r = await t.signIn('login', creds);
    assert.equal(r.kind, 'ok');
    const c = s.calls[0];
    assert.equal(c.url, 'https://api.example.com/v1/auth/login');
    assert.equal(c.init.credentials, 'include');
    assert.equal(header(c, 'X-Delta-CSRF'), '1');
    assert.equal(body(c).session, 'cookie');
    assert.equal(t.persistent, true);
  });

  it('gives up on a server that never answers', async () => {
    const s = server([session(1), session(2)]);
    const t = httpTransport('https://api.example.com', 'cookie', s.f);
    await t.signIn('login', creds);
    await t.refresh();
    assert.ok(s.calls.every((c) => c.init.signal instanceof AbortSignal));
  });

  it('sends the invite code when there is one', async () => {
    const s = server([session(1), session(2)]);
    const t = httpTransport('https://api.example.com', 'cookie', s.f);
    await t.signIn('register', { ...creds, invite: 'K7QF-2MHT-9XWA' });
    await t.signIn('register', creds);
    assert.equal(s.calls[0].url, 'https://api.example.com/v1/auth/register');
    assert.deepEqual(
      s.calls.map((c) => body(c).invite),
      ['K7QF-2MHT-9XWA', undefined],
    );
  });

  it('refreshes and logs out with the cookie only: no body, CSRF header, credentials', async () => {
    const s = server([session(1), session(2), { status: 204 }]);
    const t = httpTransport('https://api.example.com', 'cookie', s.f);
    await t.signIn('login', creds);
    const r = await t.refresh();
    assert.deepEqual(r, { kind: 'ok', accessToken: 'acc2', expiresIn: 600, sessionId: 's1' });
    await t.signOut();
    for (const c of s.calls.slice(1)) {
      assert.equal(c.init.credentials, 'include');
      assert.equal(header(c, 'X-Delta-CSRF'), '1');
      assert.equal(c.init.body, undefined);
    }
    assert.match(s.calls[1].url, /\/v1\/auth\/refresh$/);
    assert.match(s.calls[2].url, /\/v1\/auth\/logout$/);
  });

  it('never keeps a refresh token even if the server sent one', async () => {
    const s = server([session(1, { refreshToken: 'rt_should_not_matter' }), session(2)]);
    const t = httpTransport('https://api.example.com', 'cookie', s.f);
    await t.signIn('login', creds);
    await t.refresh();
    assert.equal(s.calls[1].init.body, undefined);
  });
});

describe('token mode (web, other site)', () => {
  it('sends no cookies and no CSRF header, and keeps the refresh token only in memory', async () => {
    const s = server([
      session(1, { refreshToken: 'rt1' }),
      session(2, { refreshToken: 'rt2' }),
      session(3, { refreshToken: 'rt3' }),
    ]);
    const t = httpTransport('https://chat.other.org', 'token', s.f);
    await t.signIn('login', creds);
    assert.equal(s.calls[0].init.credentials, 'omit');
    assert.equal(header(s.calls[0], 'X-Delta-CSRF'), null);
    assert.equal(body(s.calls[0]).session, 'token');
    assert.equal(t.persistent, false);
    await t.refresh();
    assert.deepEqual(body(s.calls[1]), { refreshToken: 'rt1' });
    await t.refresh(); // the rotated token is the one used next
    assert.deepEqual(body(s.calls[2]), { refreshToken: 'rt2' });
  });

  it('keeps the current refresh token when a retried answer leaves it out', async () => {
    const s = server([
      session(1, { refreshToken: 'rt1' }),
      session(2),
      session(3, { refreshToken: 'rt3' }),
    ]);
    const t = httpTransport('https://chat.other.org', 'token', s.f);
    await t.signIn('login', creds);
    await t.refresh();
    await t.refresh();
    assert.deepEqual(body(s.calls[2]), { refreshToken: 'rt1' });
  });

  it('is signed out without a request when it holds no refresh token (after a reload)', async () => {
    const s = server([]);
    const t = httpTransport('https://chat.other.org', 'token', s.f);
    assert.deepEqual(await t.refresh(), { kind: 'ended' });
    assert.equal(s.calls.length, 0);
  });

  it('says whether the server has ended the session', async () => {
    for (const [answer, told] of [
      [{ status: 204 }, true],
      [{ status: 401 }, true],
      [{ status: 429 }, false],
      [{ status: 502 }, false],
      [{ status: 404 }, false],
    ] as const) {
      const t = httpTransport('https://api.example.com', 'cookie', server([answer]).f);
      assert.equal(await t.signOut(), told, String(answer.status));
    }
    const offline = httpTransport('https://api.example.com', 'cookie', (async () => {
      throw new TypeError('offline');
    }) as typeof fetch);
    assert.equal(await offline.signOut(), false);
  });

  it('sign-out sends the refresh token, then forgets it', async () => {
    const s = server([session(1, { refreshToken: 'rt1' }), { status: 204 }]);
    const t = httpTransport('https://chat.other.org', 'token', s.f);
    await t.signIn('login', creds);
    await t.signOut();
    assert.deepEqual(body(s.calls[1]), { refreshToken: 'rt1' });
    assert.deepEqual(await t.refresh(), { kind: 'ended' });
  });

  it('a session login without a refresh token is refused', async () => {
    const t = httpTransport('https://chat.other.org', 'token', server([session(1)]).f);
    assert.equal((await t.signIn('login', creds)).kind, 'rejected');
  });
});

describe('refresh results', () => {
  const run = async (status: number) => {
    const s = server([
      {
        status: 200,
        body: { accessToken: 'a', expiresIn: 60, sessionId: 's', refreshToken: 'rt' },
      },
      { status },
    ]);
    const t = httpTransport('https://x.example.com', 'token', s.f);
    await t.signIn('login', creds);
    return t.refresh();
  };
  it('401 ends the session', async () => assert.deepEqual(await run(401), { kind: 'ended' }));
  it('403 is a configuration error', async () =>
    assert.deepEqual(await run(403), { kind: 'forbidden' }));
  it('429 and 5xx are transient', async () => {
    for (const st of [429, 500, 502, 503])
      assert.deepEqual(await run(st), { kind: 'transient' }, String(st));
  });
  it('a network error is transient', async () => {
    const f = (async () => {
      throw new TypeError('offline');
    }) as typeof fetch;
    const t = httpTransport('https://x.example.com', 'cookie', f);
    assert.deepEqual(await t.refresh(), { kind: 'transient' });
  });
});

describe('sign-in answers', () => {
  it('falls back to the legacy token when the server has no sessions', () => {
    assert.deepEqual(readGrant({ token: 'jwt', message: 'ok' }), {
      accessToken: 'jwt',
      expiresIn: 0,
      sessionId: '',
      legacy: true,
    });
  });
  it('prefers a session when both are present', () => {
    assert.equal(
      readGrant({ token: 'old', accessToken: 'new', expiresIn: 600 })?.accessToken,
      'new',
    );
  });
  it('rejects an answer with neither', () => {
    assert.equal(readGrant({ message: 'nope' }), undefined);
    assert.equal(readGrant(undefined), undefined);
  });
  it('turns failures into messages', async () => {
    const mk = (status: number, b?: unknown) =>
      httpTransport('https://x.example.com', 'cookie', server([{ status, body: b }]).f);
    assert.deepEqual(await mk(401, { message: 'Invalid credentials' }).signIn('login', creds), {
      kind: 'rejected',
      message: 'Invalid credentials',
    });
    assert.match(((await mk(429).signIn('login', creds)) as any).message, /Too many/);
    assert.match(((await mk(503).signIn('login', creds)) as any).message, /problem/);
    const off = httpTransport('https://x.example.com', 'cookie', (async () => {
      throw new TypeError('x');
    }) as typeof fetch);
    assert.deepEqual(await off.signIn('login', creds), { kind: 'unreachable' });
  });
});

describe('the app (Tauri)', () => {
  it('passes credentials in and gets only the access grant back', async () => {
    const seen: any[] = [];
    const t = tauriTransport('https://api.deltaapp.net', async (cmd: string, args: any) => {
      seen.push([cmd, args]);
      return { accessToken: 'a1', expiresIn: 600, sessionId: 's1' } as any;
    });
    assert.deepEqual(await t.signIn('login', creds), {
      kind: 'ok',
      accessToken: 'a1',
      expiresIn: 600,
      sessionId: 's1',
    });
    assert.equal(seen[0][0], 'auth_login');
    assert.equal(seen[0][1].server, 'https://api.deltaapp.net');
    assert.equal(t.persistent, true);
    await t.signIn('register', { ...creds, invite: 'K7QF-2MHT-9XWA' });
    assert.equal(seen[1][0], 'auth_register');
    assert.equal(seen[1][1].credentials.invite, 'K7QF-2MHT-9XWA');
  });

  it("maps the commands' failures", async () => {
    const fail = (e: unknown) =>
      tauriTransport('https://x', (async () => {
        throw e;
      }) as any);
    assert.deepEqual(await fail({ kind: 'ended' }).refresh(), { kind: 'ended' });
    assert.deepEqual(await fail({ kind: 'forbidden' }).refresh(), { kind: 'forbidden' });
    assert.deepEqual(await fail({ kind: 'transient' }).refresh(), { kind: 'transient' });
    assert.deepEqual(await fail('boom').refresh(), { kind: 'transient' });
    assert.deepEqual(
      await fail({ kind: 'rejected', message: 'Wrong password' }).signIn('login', creds),
      { kind: 'rejected', message: 'Wrong password' },
    );
    assert.deepEqual(await fail({ kind: 'transient' }).signIn('login', creds), {
      kind: 'unreachable',
    });
  });

  it('refresh and sign-out ask Rust by server only', async () => {
    const seen: any[] = [];
    const t = tauriTransport('https://api.deltaapp.net', (async (cmd: string, args: any) => {
      seen.push([cmd, args]);
      return { accessToken: 'a2', expiresIn: 60, sessionId: 's' };
    }) as any);
    await t.refresh();
    await t.signOut();
    assert.deepEqual(seen, [
      ['auth_refresh', { server: 'https://api.deltaapp.net' }],
      ['auth_logout', { server: 'https://api.deltaapp.net' }],
    ]);
  });

  it('a legacy answer from Rust stays marked as legacy', async () => {
    const t = tauriTransport('https://x', (async () => ({
      accessToken: 'old',
      expiresIn: 0,
      sessionId: '',
      legacy: true,
    })) as any);
    assert.deepEqual(await t.refresh(), {
      kind: 'ok',
      accessToken: 'old',
      expiresIn: 0,
      sessionId: '',
      legacy: true,
    });
  });
});

describe('same site', () => {
  it('port does not matter, localhost and 127.0.0.1 differ', () => {
    assert.equal(sameSite('http://localhost:1420', 'http://localhost:7831'), true);
    assert.equal(sameSite('http://localhost:1420', 'http://127.0.0.1:7831'), false);
  });
  it('subdomains of one registrable domain are the same site', () => {
    assert.equal(sameSite('https://app.example.com', 'https://api.example.com'), true);
    assert.equal(sameSite('https://example.com', 'https://api.example.com'), true);
  });
  it('different domains, or a public suffix shared, are not', () => {
    assert.equal(sameSite('https://app.example.com', 'https://api.example.org'), false);
    assert.equal(sameSite('https://a.co.uk', 'https://b.co.uk'), false);
    assert.equal(sameSite('https://x.a.co.uk', 'https://y.a.co.uk'), true);
  });
  it('plain http and https are never the same site for a Secure cookie', () => {
    assert.equal(sameSite('https://app.example.com', 'http://api.example.com'), false);
  });
  it('garbage is not same site', () => assert.equal(sameSite('nope', 'https://a.com'), false));
});

describe('the requests and the answers follow docs/openapi.yaml', () => {
  it('login, register, refresh and logout bodies, in both modes', async () => {
    for (const mode of ['cookie', 'token'] as const) {
      const login = mode === 'token' ? session(1, { refreshToken: 'rt1' }) : session(1);
      const refresh = mode === 'token' ? session(2, { refreshToken: 'rt2' }) : session(2);
      const s = server([login, session(1, { refreshToken: 'rt1' }), refresh, { status: 204 }]);
      const t = httpTransport('https://api.example.com', mode, s.f);
      await t.signIn('login', creds);
      await t.signIn('register', { ...creds, handle: 'ann@example.com' });
      await t.refresh();
      await t.signOut();
      const op = ['login', 'register', 'refresh', 'logout'];
      s.calls.forEach((c, i) => {
        if (c.init.body) conforms('request', 'post', `/auth/${op[i]}`, 0, body(c));
      });
      conforms('response', 'post', '/auth/login', 200, login.body);
      conforms('response', 'post', '/auth/refresh', 200, refresh.body);
    }
  });

  it('the session list the settings page reads', () => {
    conforms('response', 'get', '/auth/sessions', 200, {
      sessions: [
        {
          id: 's1',
          mode: 'token',
          userAgent: 'Delta',
          createdAt: '2026-12-01T10:00:00Z',
          lastUsedAt: '2026-12-02T10:00:00Z',
          expiresAt: '2027-01-01T10:00:00Z',
          current: true,
        },
      ],
    });
  });
});
