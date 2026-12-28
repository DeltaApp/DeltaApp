import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createSession,
  FRESH_MS,
  MARGIN_MS,
  SessionUnavailable,
  type Creds,
  type RefreshOutcome,
  type SignInOutcome,
  type Transport,
} from '../src/lib/api/sessionCore.ts';
import { dmApi } from '../src/lib/dm/api.ts';

const grant = (n: number, expiresIn = 600) => ({
  kind: 'ok' as const,
  accessToken: `a${n}`,
  expiresIn,
  sessionId: 's1',
});
const creds: Creds = { username: 'ann', password: 'hunter22' };

/** A transport whose answers the test scripts; counts calls. */
function fakeTransport(o: { persistent?: boolean; mode?: 'cookie' | 'token' | 'tauri' } = {}) {
  const calls = { signIn: 0, refresh: 0, signOut: 0 };
  const t = {
    mode: o.mode ?? 'token',
    persistent: o.persistent ?? false,
    signInResult: grant(1) as SignInOutcome,
    refreshResults: [] as (RefreshOutcome | (() => Promise<RefreshOutcome>))[],
    async signIn() {
      calls.signIn++;
      return t.signInResult;
    },
    async refresh() {
      calls.refresh++;
      const next = t.refreshResults.shift() ?? grant(100 + calls.refresh);
      return typeof next === 'function' ? next() : next;
    },
    told: true,
    async signOut() {
      calls.signOut++;
      return t.told;
    },
  };
  return { t: t as typeof t & Transport, calls };
}

function setup(
  o: {
    persistent?: boolean;
    mode?: 'cookie' | 'token' | 'tauri';
    hint?: string | null;
    owed?: string;
  } = {},
) {
  const { t, calls } = fakeTransport(o);
  let clock = 1_000_000;
  let hint: string | null = o.hint ?? null;
  let owed: string | null = o.owed ?? null;
  const writes: string[] = []; // everything that was "stored": must never be a token
  const s = createSession({
    server: () => 'https://api.test',
    transport: () => t,
    now: () => clock,
    hint: {
      get: () => hint,
      set: (v) => void ((hint = v), writes.push(v)),
      clear: () => void (hint = null),
    },
    owed: { get: () => owed, set: (v) => void (owed = v), clear: () => void (owed = null) },
    lock: (_, f) => f(),
  });
  const ended: string[] = [];
  s.onEnd((r) => ended.push(r));
  return {
    s,
    t,
    calls,
    ended,
    writes,
    tick: (ms: number) => (clock += ms),
    hint: () => hint,
    owed: () => owed,
  };
}

/** a fetch that answers by a token-keyed script and records the Authorization it saw */
function fakeFetch(statusFor: (token: string, n: number) => number) {
  const seen: string[] = [];
  const f = (async (_url: string, init?: RequestInit) => {
    const token = new Headers(init?.headers).get('Authorization')!.replace('Bearer ', '');
    seen.push(token);
    return new Response('{}', { status: statusFor(token, seen.length) });
  }) as typeof fetch;
  return { f, seen };
}

describe('signing in', () => {
  it('keeps the access token and nothing else', async () => {
    const x = setup({ persistent: true });
    const r = await x.s.signIn('login', creds);
    assert.deepEqual(r, { ok: true, legacy: false });
    assert.equal(await x.s.accessToken(), 'a1');
    assert.equal(x.s.hasSession(), true);
    // only the server origin is remembered (so a reload knows to ask), never a token
    assert.deepEqual(x.writes, ['https://api.test']);
  });

  it('writes nothing when the sign-in cannot survive a reload', async () => {
    const x = setup({ persistent: false });
    await x.s.signIn('login', creds);
    assert.deepEqual(x.writes, []);
  });

  it("reports a refused sign-in with the server's words, and stays signed out", async () => {
    const x = setup();
    x.t.signInResult = { kind: 'rejected', message: 'Wrong password' };
    assert.deepEqual(await x.s.signIn('login', creds), { ok: false, message: 'Wrong password' });
    assert.equal(x.s.hasSession(), false);
    assert.equal(await x.s.accessToken(), null);
  });

  it('says the server could not be reached', async () => {
    const x = setup();
    x.t.signInResult = { kind: 'unreachable' };
    const r = await x.s.signIn('login', creds);
    assert.equal(r.ok, false);
    assert.match((r as any).message, /Could not connect/);
  });

  it('falls back to a legacy token: no expiry, never refreshed', async () => {
    const x = setup();
    x.t.signInResult = {
      kind: 'ok',
      accessToken: 'old-year-token',
      expiresIn: 0,
      sessionId: '',
      legacy: true,
    };
    assert.deepEqual(await x.s.signIn('login', creds), { ok: true, legacy: true });
    x.tick(400 * 24 * 3600 * 1000);
    assert.equal(await x.s.accessToken(), 'old-year-token');
    assert.equal(x.calls.refresh, 0);
  });
});

describe('refreshing', () => {
  it('reuses the token until 30 s before it expires, then refreshes', async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    x.tick(600_000 - MARGIN_MS - 1);
    assert.equal(await x.s.accessToken(), 'a1');
    assert.equal(x.calls.refresh, 0);
    x.tick(2);
    assert.equal(await x.s.accessToken(), 'a101');
    assert.equal(x.calls.refresh, 1);
  });

  it('measures expiry from expiresIn at the time of the answer, not from a token claim', async () => {
    const x = setup();
    x.t.signInResult = grant(1, 60);
    await x.s.signIn('login', creds);
    x.tick(29_000);
    assert.equal(await x.s.accessToken(), 'a1');
    x.tick(2_000); // 31 s in: inside the 30 s margin of a 60 s token
    assert.equal(await x.s.accessToken(), 'a101');
  });

  it('is single flight: many callers share one refresh', async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    x.tick(600_000);
    let release!: () => void;
    x.t.refreshResults.push(() => new Promise((res) => (release = () => res(grant(7)))));
    const all = Promise.all([
      x.s.accessToken(),
      x.s.accessToken(),
      x.s.accessToken(),
      x.s.accessToken(),
    ]);
    await new Promise((r) => setTimeout(r));
    release();
    assert.deepEqual(await all, ['a7', 'a7', 'a7', 'a7']);
    assert.equal(x.calls.refresh, 1);
  });

  it('a refresh the server refuses (401) ends the session and clears the hint', async () => {
    const x = setup({ persistent: true });
    await x.s.signIn('login', creds);
    x.tick(600_000);
    x.t.refreshResults.push({ kind: 'ended' });
    assert.equal(await x.s.accessToken(), null);
    assert.equal(x.s.hasSession(), false);
    assert.deepEqual(x.ended, ['expired']);
    assert.equal(x.hint(), null);
  });

  it('403 (cookie misconfiguration) ends the session without looping', async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    x.tick(600_000);
    x.t.refreshResults.push({ kind: 'forbidden' });
    assert.equal(await x.s.accessToken(), null);
    assert.deepEqual(x.ended, ['config']);
    assert.equal(await x.s.accessToken(), null);
    assert.equal(x.calls.refresh, 1, 'no second attempt');
  });

  it('a transient failure keeps the session and backs off 1 s, 2 s, 4 s ... up to 30 s', async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    x.tick(600_000);
    const windows = [1000, 2000, 4000, 8000, 16000, 30000, 30000];
    for (const w of windows) {
      x.t.refreshResults.push({ kind: 'transient' });
      const before = x.calls.refresh;
      await assert.rejects(x.s.accessToken(), SessionUnavailable); // this attempt reaches the server and fails
      assert.equal(x.calls.refresh, before + 1);
      assert.equal(x.s.hasSession(), true, 'the session is kept');
      x.tick(w - 1);
      await assert.rejects(x.s.accessToken(), SessionUnavailable); // still backing off: no request
      assert.equal(x.calls.refresh, before + 1);
      x.tick(1); // the window is over: the next call goes to the server again
    }
    assert.deepEqual(x.ended, []);
    x.t.refreshResults.push(grant(9));
    assert.equal(await x.s.accessToken(), 'a9');
  });

  it('a page that comes back as it was asks whose session it is now, however fresh its token looks', async () => {
    const x = setup({ persistent: true, mode: 'cookie' });
    await x.s.signIn('login', creds);
    await x.s.recheck();
    assert.equal(x.s.hasSession(), true);
    x.t.refreshResults = [{ kind: 'transient' }, { ...grant(2), sessionId: 's2' }];
    await x.s.recheck();
    assert.equal(x.s.hasSession(), true, 'offline says nothing');
    x.tick(60_000);
    await x.s.recheck();
    assert.deepEqual(x.ended, ['replaced']);
    const calls = x.calls.refresh;
    await x.s.recheck();
    const y = setup({ persistent: false });
    await y.s.signIn('login', creds);
    await y.s.recheck();
    assert.deepEqual(
      [x.calls.refresh, y.calls.refresh],
      [calls, 0],
      'nobody signed in, or a session no other tab can have',
    );
  });

  it('the session of someone else is not taken over', async () => {
    // all tabs share the cookie: in another one this account signed out and a second one signed in
    const x = setup({ persistent: true, mode: 'cookie' });
    await x.s.signIn('login', creds);
    x.t.refreshResults = [{ ...grant(2), sessionId: 's2' }];
    x.tick(600_000);
    assert.equal(await x.s.accessToken(), null);
    assert.equal(x.s.hasSession(), false);
    assert.deepEqual(
      x.ended,
      ['replaced'],
      'what the browser keeps is about the second one by now',
    );
    assert.equal(
      x.hint(),
      'https://api.test',
      'the other tab, and this one after a reload, stay signed in as the second one',
    );
  });

  it('what the page still does after that does not sign the second one out', async () => {
    const x = setup({ persistent: true, mode: 'cookie' });
    await x.s.signIn('login', creds);
    x.tick(600_000);
    x.t.refreshResults.push({ ...grant(5), sessionId: 's2' });
    assert.equal((await x.s.authFetch('https://api.test/v1/users/@me')).status, 401);
    await x.s.signOut();
    x.s.end('expired'); // what the socket says when it gets no token
    assert.equal(x.hint(), 'https://api.test');
    assert.equal(x.calls.signOut, 0);
    assert.deepEqual(x.ended, ['replaced']);
  });

  it('a late answer after signing out is dropped', async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    x.tick(600_000);
    let release!: () => void;
    x.t.refreshResults.push(() => new Promise((res) => (release = () => res(grant(5)))));
    const p = x.s.accessToken();
    await new Promise((r) => setTimeout(r));
    await x.s.signOut();
    release();
    assert.equal(await p, null);
    assert.equal(x.s.hasSession(), false);
  });
});

describe('a request that gets 401', () => {
  it('refreshes once, replays once, and the second try carries the new token', async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    x.tick(FRESH_MS + 1); // a token older than the freshness window may really be stale
    const { f, seen } = fakeFetch((t) => (t === 'a1' ? 401 : 200));
    const res = await x.s.authFetch('https://api.test/v1/users/@me', {}, f);
    assert.equal(res.status, 200);
    assert.deepEqual(seen, ['a1', 'a101']);
    assert.equal(x.calls.refresh, 1);
  });

  it('parallel requests that fail with the same stale token cause one refresh', async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    x.tick(FRESH_MS + 1);
    const { f, seen } = fakeFetch((t) => (t === 'a1' ? 401 : 200));
    const rs = await Promise.all(
      [1, 2, 3].map(() => x.s.authFetch('https://api.test/v1/x', {}, f)),
    );
    assert.deepEqual(
      rs.map((r) => r.status),
      [200, 200, 200],
    );
    assert.equal(x.calls.refresh, 1);
    assert.equal(seen.filter((t) => t === 'a101').length, 3);
  });

  it('a 401 that survives the replay is returned, and does not end the session', async () => {
    // several routes answer 401 for "not a member" / "not your chat"
    const x = setup();
    await x.s.signIn('login', creds);
    x.tick(FRESH_MS + 1);
    const { f, seen } = fakeFetch(() => 401);
    const res = await x.s.authFetch('https://api.test/v1/guilds/g9/channels', {}, f);
    assert.equal(res.status, 401);
    assert.equal(seen.length, 2, 'one replay, not more');
    assert.equal(x.s.hasSession(), true);
    assert.deepEqual(x.ended, []);
  });

  it('does not spend a refresh on a token that was just issued', async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    const { f, seen } = fakeFetch(() => 401);
    const res = await x.s.authFetch('https://api.test/v1/guilds/g9/channels', {}, f);
    assert.equal(res.status, 401);
    assert.equal(seen.length, 1);
    assert.equal(x.calls.refresh, 0);
  });

  it('when the refresh is refused the user is signed out and the 401 is returned', async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    x.tick(FRESH_MS + 1);
    x.t.refreshResults.push({ kind: 'ended' });
    const { f, seen } = fakeFetch(() => 401);
    const res = await x.s.authFetch('https://api.test/v1/x', {}, f);
    assert.equal(res.status, 401);
    assert.equal(seen.length, 1);
    assert.deepEqual(x.ended, ['expired']);
  });

  it('a refused legacy token ends the session (it cannot be refreshed)', async () => {
    const x = setup();
    x.t.signInResult = {
      kind: 'ok',
      accessToken: 'old',
      expiresIn: 0,
      sessionId: '',
      legacy: true,
    };
    await x.s.signIn('login', creds);
    const { f } = fakeFetch(() => 401);
    await x.s.authFetch('https://api.test/v1/x', {}, f);
    assert.deepEqual(x.ended, ['expired']);
    assert.equal(x.calls.refresh, 0);
  });

  it('in the app a refused legacy token is given up in Rust too, which holds it and the open messages', async () => {
    for (const [mode, times] of [
      ['tauri', 1],
      ['cookie', 0],
      ['token', 0],
    ] as const) {
      const x = setup({ mode });
      x.t.signInResult = {
        kind: 'ok',
        accessToken: 'old',
        expiresIn: 0,
        sessionId: '',
        legacy: true,
      };
      await x.s.signIn('login', creds);
      await x.s.authFetch('https://api.test/v1/x', {}, fakeFetch(() => 401).f);
      assert.deepEqual([x.calls.signOut, x.ended], [times, ['expired']], mode);
    }
  });

  it('a legacy token is only given up when the server refuses the token, not when it refuses the request', async () => {
    // it can't be refreshed to find that out, and 401 is also the answer to someone who was taken out of a guild
    for (const [me, ended] of [
      [200, []],
      [503, []],
      [401, ['expired']],
    ] as const) {
      const x = setup({ mode: 'tauri' });
      x.t.signInResult = {
        kind: 'ok',
        accessToken: 'old',
        expiresIn: 0,
        sessionId: '',
        legacy: true,
      };
      await x.s.signIn('login', creds);
      const asked: string[] = [];
      const f = (async (url: string) => (
        asked.push(url),
        new Response('{}', { status: url.endsWith('/users/@me') ? me : 401 })
      )) as typeof fetch;
      const res = await x.s.authFetch('https://api.test/v1/channels/g1/c1/messages', {}, f);
      assert.equal(res.status, 401);
      assert.deepEqual([x.ended, x.calls.signOut], [ended, ended.length], `/users/@me ${me}`);
      assert.deepEqual(asked, [
        'https://api.test/v1/channels/g1/c1/messages',
        'https://api.test/v1/users/@me',
      ]);
    }
    // no answer says nothing either
    const x = setup({ mode: 'tauri' });
    x.t.signInResult = {
      kind: 'ok',
      accessToken: 'old',
      expiresIn: 0,
      sessionId: '',
      legacy: true,
    };
    await x.s.signIn('login', creds);
    const f = (async (url: string) => {
      if (url.endsWith('/users/@me')) throw new TypeError('offline');
      return new Response('{}', { status: 401 });
    }) as typeof fetch;
    assert.equal(
      (await x.s.authFetch('https://api.test/v1/channels/g1/c1/messages', {}, f)).status,
      401,
    );
    assert.equal(x.s.hasSession(), true);
    // the socket and the direct messages ask by themselves: the socket tries again later
    await assert.rejects(x.s.retryToken('old', f), SessionUnavailable);
    await assert.rejects(x.s.retryToken('old', fakeFetch(() => 200).f), SessionUnavailable);
    assert.equal(x.s.hasSession(), true);
    assert.equal(await x.s.retryToken('old', fakeFetch(() => 401).f), undefined);
    assert.equal(x.s.hasSession(), false);
  });

  it('is not sent again in the name of somebody else who signed in while it waited', async () => {
    type Ask = (x: ReturnType<typeof setup>, f: typeof fetch) => Promise<number>;
    const asks: Record<string, Ask> = {
      authFetch: (x, f) =>
        x.s.authFetch('https://api.test/v1/x', { method: 'POST' }, f).then((r) => r.status),
      dmApi: (x, f) =>
        dmApi({ fetch: f, token: x.s.accessToken, retryToken: x.s.retryToken, url: (p) => p })
          .openDirect('u2')
          .then(
            () => 200,
            (e) => e.status,
          ),
    };
    for (const legacy of [false, true]) {
      for (const [what, ask] of Object.entries(asks)) {
        const x = setup();
        await x.s.signIn('login', creds);
        x.tick(FRESH_MS + 1);
        const seen: (string | null)[] = [];
        const f = (async (_: string, init?: RequestInit) => {
          seen.push(new Headers(init?.headers).get('Authorization'));
          if (seen.length > 1) return new Response('{"id":"c1"}');
          await x.s.signOut();
          x.t.signInResult = { ...grant(2), sessionId: 's2', legacy };
          await x.s.signIn('login', { username: 'bea', password: 'hunter23' });
          return new Response('{}', { status: 401 });
        }) as typeof fetch;
        assert.equal(await ask(x, f), 401, what);
        assert.deepEqual(seen, ['Bearer a1'], what);
        // the socket asks by itself. That the first one is refused says nothing about the second one
        assert.equal(await x.s.retryToken('a1', fakeFetch(() => 401).f), undefined);
        assert.deepEqual(
          [await x.s.accessToken(), x.ended, x.calls.refresh],
          ['a2', ['signed-out'], 0],
          what,
        );
      }
    }
  });

  it('is sent again when the token was refreshed more than once while it waited', async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    const seen: (string | null)[] = [];
    const f = (async (_: string, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get('Authorization'));
      if (seen.length > 1) return new Response('{}');
      for (let i = 0; i < 2; i++) {
        x.tick(600_000);
        await x.s.accessToken();
      }
      return new Response('{}', { status: 401 });
    }) as typeof fetch;
    assert.equal((await x.s.authFetch('https://api.test/v1/x', { method: 'POST' }, f)).status, 200);
    assert.deepEqual([seen, x.calls.refresh], [['Bearer a1', 'Bearer a102'], 2]);
  });

  it('while signed out it never calls the network', async () => {
    const x = setup();
    const { f, seen } = fakeFetch(() => 200);
    const res = await x.s.authFetch('https://api.test/v1/x', {}, f);
    assert.equal(res.status, 401);
    assert.equal(seen.length, 0);
  });

  it("keeps the caller's own headers and body when it replays", async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    x.tick(FRESH_MS + 1);
    const bodies: string[] = [];
    const f = (async (_u: string, init?: RequestInit) => {
      bodies.push(String(init?.body) + '|' + new Headers(init?.headers).get('Content-Type'));
      return new Response('{}', {
        status: new Headers(init?.headers).get('Authorization') === 'Bearer a1' ? 401 : 200,
      });
    }) as typeof fetch;
    await x.s.authFetch(
      'https://api.test/v1/x',
      { method: 'POST', body: '{"a":1}', headers: { 'Content-Type': 'application/json' } },
      f,
    );
    assert.deepEqual(bodies, ['{"a":1}|application/json', '{"a":1}|application/json']);
  });
});

describe('signing out', () => {
  it('tells the server, forgets the token and announces it, even if the server fails', async () => {
    const x = setup({ persistent: true });
    await x.s.signIn('login', creds);
    x.t.signOut = async () => {
      throw new Error('offline');
    };
    await x.s.signOut();
    assert.equal(x.s.hasSession(), false);
    assert.equal(await x.s.accessToken(), null);
    assert.deepEqual(x.ended, ['signed-out']);
    assert.equal(x.hint(), null);
  });

  it("calls the transport's sign-out once", async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    await x.s.signOut();
    assert.equal(x.calls.signOut, 1);
  });

  it('that the server did not hear of is made up for at the next start, before anything else', async () => {
    const x = setup({ persistent: true, mode: 'cookie' });
    await x.s.signIn('login', creds);
    x.t.told = false;
    await x.s.signOut();
    assert.deepEqual(
      [x.s.hasSession(), x.owed(), await x.s.signOutOwed()],
      [false, 'https://api.test', true],
      'the cookie is still good',
    );

    const next = setup({
      persistent: true,
      mode: 'cookie',
      owed: 'https://api.test',
      hint: 'https://api.test',
    });
    next.t.told = false;
    await next.s.init();
    assert.deepEqual(
      [next.s.hasSession(), next.calls, await next.s.signOutOwed()],
      [false, { signIn: 0, refresh: 0, signOut: 1 }, true],
      'whoever puts the hint back is not signed in',
    );
    next.t.told = true;
    await next.s.init();
    assert.deepEqual(
      [await next.s.signOutOwed(), next.owed(), next.calls.signOut],
      [false, null, 2],
    );
  });

  it('is noted before the server answers, as the page can be closed until then', async () => {
    const x = setup({ persistent: true, mode: 'cookie' });
    await x.s.signIn('login', creds);
    let during: string | null = null;
    x.t.signOut = async () => ((during = x.owed()), true);
    await x.s.signOut();
    assert.deepEqual([during, x.owed()], ['https://api.test', null]);
  });

  it('is settled by the next sign-in, which waits for the one under way: its answer deletes the cookie', async () => {
    const x = setup({ persistent: true, mode: 'cookie', owed: 'https://api.test' });
    let answer!: () => void;
    x.t.signOut = () => new Promise<boolean>((r) => (answer = () => r(false)));
    await x.s.init();
    const p = x.s.signIn('login', creds);
    await new Promise((r) => setTimeout(r));
    assert.equal(x.calls.signIn, 0);
    answer();
    assert.ok((await p).ok);
    assert.equal(x.owed(), null);
  });

  it('is owed to each server by itself, and all are told at the next start, whichever is open then', async () => {
    const [one, two, three] = ['https://one.test', 'https://two.test', 'https://three.test'];
    let owed: string | null = null;
    let down = [one, two];
    const told: string[] = [];
    /** a page about `server`; all of them share what the browser keeps */
    const page = (server: string) =>
      createSession({
        server: () => server,
        transport: (to) => ({
          ...fakeTransport({ persistent: true, mode: 'cookie' }).t,
          signOut: async () => (told.push(to), !down.includes(to)),
        }),
        hint: { get: () => null, set() {}, clear() {} },
        owed: { get: () => owed, set: (v) => void (owed = v), clear: () => void (owed = null) },
        lock: (_, f) => f(),
      });
    for (const server of [one, two, one]) {
      const s = page(server);
      await s.signIn('login', creds);
      await s.signOut();
    }
    told.length = 0;
    const s = page(three);
    await s.init();
    assert.deepEqual(
      [told.sort(), await s.signOutOwed()],
      [[one, two], false],
      'both are asked, and the third one is owed nothing',
    );
    assert.deepEqual(
      [await page(one).signOutOwed(), await page(two).signOutOwed()],
      [true, true],
      'neither answered',
    );

    await page(one).signIn('login', creds);
    assert.deepEqual(
      [await page(one).signOutOwed(), await page(two).signOutOwed()],
      [false, true],
      'signing in settles it for that server only',
    );
    told.length = 0;
    down = [];
    await page(three).init();
    await new Promise((r) => setTimeout(r));
    assert.deepEqual([told, owed], [[two], null]);
  });

  it('that is made up for in one tab does not end the session somebody starts in another one', async () => {
    let owed: string | null = 'https://api.test';
    const order: string[] = [];
    let turn: Promise<unknown> = Promise.resolve();
    let answer!: () => void;
    const tab = () =>
      createSession({
        server: () => 'https://api.test',
        transport: () => ({
          ...fakeTransport({ persistent: true, mode: 'cookie' }).t,
          signIn: () => (
            order.push('sign in'),
            new Promise<SignInOutcome>(
              (r) => (answer = () => (order.push('signed in'), r(grant(1)))),
            )
          ),
          signOut: async () => (order.push('sign out'), true),
        }),
        hint: { get: () => null, set() {}, clear() {} },
        owed: { get: () => owed, set: (v) => void (owed = v), clear: () => void (owed = null) },
        lock: (_, f) => {
          const mine = turn.then(f);
          turn = mine.catch(() => {});
          return mine;
        },
      });
    const signingIn = tab().signIn('login', creds);
    await new Promise((r) => setTimeout(r));
    const other = tab();
    await other.init();
    await new Promise((r) => setTimeout(r));
    answer();
    assert.ok((await signingIn).ok);
    assert.deepEqual(
      [await other.signOutOwed(), order, owed],
      [false, ['sign in', 'signed in'], null],
    );

    // the other way round the cookie is deleted before there is a new one
    owed = 'https://api.test';
    order.length = 0;
    await tab().init();
    const after = tab().signIn('login', creds);
    await new Promise((r) => setTimeout(r));
    answer();
    assert.ok((await after).ok);
    assert.deepEqual(order, ['sign out', 'sign in', 'signed in']);
  });

  it('waits for its turn as well: neither its answer nor a late start ends the session somebody starts in another tab', async () => {
    let owed: string | null = null;
    let hint: string | null = null;
    const order: string[] = [];
    let turn: Promise<unknown> = Promise.resolve();
    let answer = () => {};
    const slow = <T,>(what: string, r: T) => (
      order.push(what),
      new Promise<T>((done) => (answer = () => (order.push(`${what}: done`), done(r))))
    );
    const tab = () => {
      const s = createSession({
        server: () => 'https://api.test',
        transport: () => ({
          ...fakeTransport({ persistent: true, mode: 'cookie' }).t,
          signIn: () => slow<SignInOutcome>('sign in', grant(1)),
          signOut: () => slow('sign out', true),
        }),
        hint: { get: () => hint, set: (v) => void (hint = v), clear: () => void (hint = null) },
        owed: { get: () => owed, set: (v) => void (owed = v), clear: () => void (owed = null) },
        lock: (_, f) => {
          const mine = turn.then(f);
          turn = mine.catch(() => {});
          return mine;
        },
      });
      const ended: string[] = [];
      s.onEnd((r) => ended.push(r));
      return { s, ended };
    };
    const soon = () => new Promise((r) => setTimeout(r));
    const signedIn = async (t: ReturnType<typeof tab>) => {
      const p = t.s.signIn('login', creds);
      await soon();
      answer();
      assert.ok((await p).ok);
    };

    // the answer to the sign-out is slow, and somebody signs in meanwhile
    const [a, b] = [tab(), tab()];
    await signedIn(a);
    order.length = 0;
    const out = a.s.signOut();
    const next = b.s.signIn('login', creds);
    await soon();
    assert.deepEqual([order, owed], [['sign out'], 'https://api.test']);
    answer();
    await out;
    await soon();
    answer();
    assert.ok((await next).ok);
    assert.deepEqual(
      [order, a.ended, owed, hint],
      [
        ['sign out', 'sign out: done', 'sign in', 'sign in: done'],
        ['signed-out'],
        null,
        'https://api.test',
      ],
    );

    // somebody signs in, and the sign-out in the other tab has to wait for it
    order.length = 0;
    const c = tab();
    const first = c.s.signIn('login', creds);
    await soon();
    const late = b.s.signOut();
    await soon();
    assert.deepEqual(order, ['sign in']);
    answer();
    assert.ok((await first).ok);
    await late;
    assert.deepEqual(
      [order, b.ended, b.s.hasSession()],
      [['sign in', 'sign in: done'], ['replaced'], false],
      'its cookie is gone already',
    );
    assert.deepEqual([c.s.hasSession(), owed, hint], [true, null, 'https://api.test']);
  });

  it('is told to the server also where the browser keeps nothing', async () => {
    const { t, calls } = fakeTransport({ persistent: true, mode: 'cookie' });
    const nothing = { get: () => null, set() {}, clear() {} };
    const s = createSession({
      server: () => 'https://api.test',
      transport: () => t,
      hint: nothing,
      owed: nothing,
      lock: (_, f) => f(),
    });
    await s.signIn('login', creds);
    await s.signOut();
    assert.deepEqual([calls.signOut, s.hasSession()], [1, false]);
  });

  it('is only owed where a cookie stays behind', async () => {
    for (const mode of ['token', 'tauri'] as const) {
      const x = setup({ persistent: mode === 'tauri', mode });
      await x.s.signIn('login', creds);
      x.t.told = false;
      await x.s.signOut();
      assert.equal(x.owed(), null, mode);
    }
  });
});

describe('starting up', () => {
  it('a transport that cannot survive a reload starts signed out without a request', async () => {
    const x = setup({ persistent: false });
    await x.s.init();
    assert.equal(x.s.hasSession(), false);
    assert.equal(x.calls.refresh, 0);
  });

  it('cookie mode without a hint does not ask the server', async () => {
    const x = setup({ persistent: true, mode: 'cookie' });
    await x.s.init();
    assert.equal(x.calls.refresh, 0);
    assert.equal(x.s.hasSession(), false);
  });

  it('waits only so long for what it reads, and as long as it takes for what it sends', async () => {
    const x = setup({ persistent: true, mode: 'tauri' });
    await x.s.init();
    const signals: unknown[] = [];
    const f = (async (_: string, init: RequestInit) => (
      signals.push(init.signal),
      new Response('{}')
    )) as typeof fetch;
    const own = new AbortController().signal;
    await x.s.authFetch('https://api.test/v1/x', {}, f);
    await x.s.authFetch('https://api.test/v1/x', { method: 'POST' }, f);
    await x.s.authFetch('https://api.test/v1/x', { signal: own }, f);
    assert.ok(signals[0] instanceof AbortSignal);
    assert.deepEqual([signals[1], signals[2] === own], [undefined, true]);
  });

  it('cookie mode with a hint restores the session from the cookie', async () => {
    const x = setup({ persistent: true, mode: 'cookie', hint: 'https://api.test' });
    await x.s.init();
    assert.equal(x.s.hasSession(), true);
    assert.equal(await x.s.accessToken(), 'a101');
  });

  it('a dead cookie leaves the user signed out and clears the hint', async () => {
    const x = setup({ persistent: true, mode: 'cookie', hint: 'https://api.test' });
    x.t.refreshResults.push({ kind: 'ended' });
    await x.s.init();
    assert.equal(x.s.hasSession(), false);
    assert.equal(x.hint(), null);
  });

  it('the app (keyring) always asks Rust, with no hint', async () => {
    const x = setup({ persistent: true, mode: 'tauri' });
    await x.s.init();
    assert.equal(x.calls.refresh, 1);
    assert.equal(x.s.hasSession(), true);
  });

  it('offline at start keeps the session; the first request tries again', async () => {
    const x = setup({ persistent: true, mode: 'tauri' });
    x.t.refreshResults.push({ kind: 'transient' });
    await x.s.init();
    assert.equal(x.s.hasSession(), true);
    x.tick(1_001);
    assert.equal(await x.s.accessToken(), 'a102');
  });
});

describe('servers', () => {
  it('never hands a token to another server', async () => {
    let server = 'https://a.test';
    const { t } = fakeTransport();
    const s = createSession({
      server: () => server,
      transport: () => t,
      hint: { get: () => null, set() {}, clear() {} },
      owed: { get: () => null, set() {}, clear() {} },
      lock: (_, f) => f(),
    });
    await s.signIn('login', creds);
    assert.equal(await s.accessToken(), 'a1');
    server = 'https://b.test';
    assert.equal(await s.accessToken(), null);
    assert.equal(s.hasSession(), false);
  });
});
