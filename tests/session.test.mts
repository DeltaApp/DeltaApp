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

const grant = (n: number, expiresIn = 600) => ({ kind: 'ok' as const, accessToken: `a${n}`, expiresIn, sessionId: 's1' });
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
    async signOut() {
      calls.signOut++;
    },
  };
  return { t: t as typeof t & Transport, calls };
}

function setup(o: { persistent?: boolean; mode?: 'cookie' | 'token' | 'tauri'; hint?: string | null } = {}) {
  const { t, calls } = fakeTransport(o);
  let clock = 1_000_000;
  let hint: string | null = o.hint ?? null;
  const writes: string[] = []; // everything that was "stored": must never be a token
  const s = createSession({
    server: () => 'https://api.test',
    transport: () => t,
    now: () => clock,
    hint: {
      get: () => hint,
      set: (v) => void (hint = v, writes.push(v)),
      clear: () => void (hint = null),
    },
  });
  const ended: string[] = [];
  s.onEnd((r) => ended.push(r));
  return { s, t, calls, ended, writes, tick: (ms: number) => (clock += ms), hint: () => hint };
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

  it('reports a refused sign-in with the server\'s words, and stays signed out', async () => {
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
    assert.match((r as any).message, /reach the server/);
  });

  it('falls back to a legacy token: no expiry, never refreshed', async () => {
    const x = setup();
    x.t.signInResult = { kind: 'ok', accessToken: 'old-year-token', expiresIn: 0, sessionId: '', legacy: true };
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
    const all = Promise.all([x.s.accessToken(), x.s.accessToken(), x.s.accessToken(), x.s.accessToken()]);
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
    const rs = await Promise.all([1, 2, 3].map(() => x.s.authFetch('https://api.test/v1/x', {}, f)));
    assert.deepEqual(rs.map((r) => r.status), [200, 200, 200]);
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
    x.t.signInResult = { kind: 'ok', accessToken: 'old', expiresIn: 0, sessionId: '', legacy: true };
    await x.s.signIn('login', creds);
    const { f } = fakeFetch(() => 401);
    await x.s.authFetch('https://api.test/v1/x', {}, f);
    assert.deepEqual(x.ended, ['expired']);
    assert.equal(x.calls.refresh, 0);
  });

  it('while signed out it never calls the network', async () => {
    const x = setup();
    const { f, seen } = fakeFetch(() => 200);
    const res = await x.s.authFetch('https://api.test/v1/x', {}, f);
    assert.equal(res.status, 401);
    assert.equal(seen.length, 0);
  });

  it('keeps the caller\'s own headers and body when it replays', async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    x.tick(FRESH_MS + 1);
    const bodies: string[] = [];
    const f = (async (_u: string, init?: RequestInit) => {
      bodies.push(String(init?.body) + '|' + new Headers(init?.headers).get('Content-Type'));
      return new Response('{}', { status: new Headers(init?.headers).get('Authorization') === 'Bearer a1' ? 401 : 200 });
    }) as typeof fetch;
    await x.s.authFetch('https://api.test/v1/x', { method: 'POST', body: '{"a":1}', headers: { 'Content-Type': 'application/json' } }, f);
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

  it('calls the transport\'s sign-out once', async () => {
    const x = setup();
    await x.s.signIn('login', creds);
    await x.s.signOut();
    assert.equal(x.calls.signOut, 1);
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
    const s = createSession({ server: () => server, transport: () => t, hint: { get: () => null, set() {}, clear() {} } });
    await s.signIn('login', creds);
    assert.equal(await s.accessToken(), 'a1');
    server = 'https://b.test';
    assert.equal(await s.accessToken(), null);
    assert.equal(s.hasSession(), false);
  });
});
