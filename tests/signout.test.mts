// run: npx tsx tests/signout.test.mts
// when the page signs out, and when it only can't reach the server
import assert from 'node:assert/strict';

(globalThis as any).$state = (v: unknown) => v; // store.svelte.ts is not compiled here
const kept = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
};
// the session keeps the clock it finds when it is loaded
const { now } = Date;
let later = 0;
Date.now = () => now() + later;
let refresh = 503;
const asked: string[] = [];
(globalThis as any).fetch = async (url: string) => {
  asked.push(url.split('/').at(-1)!);
  return url.endsWith('/refresh') && refresh !== 200
    ? new Response('{}', { status: refresh })
    : new Response(
        JSON.stringify({ accessToken: 'a', expiresIn: 600, refreshToken: 'r', sessionId: 's' }),
      );
};
const session = await import('../src/lib/api/session.ts');
const { load } = await import('../src/routes/(chat)/+layout.ts');
const { ensureSelf } = await import('../src/lib/api/self.ts');
const { currentUser } = await import('../src/lib/store.svelte.ts');
/** what the chat does with this answer to /users/@me */
const open = async (status: number, body = '{"message":"no"}') => {
  asked.length = 0;
  if (!session.hasSession())
    assert.ok((await session.signIn('login', { username: 'ann', password: 'x' })).ok);
  const r = await Promise.resolve(
    load({ fetch: async () => new Response(body, { status }), depends() {} } as any),
  ).catch((e) => e);
  return [r.status ?? 'in', session.hasSession(), asked.includes('logout')];
};
for (const [status, body] of [
  [403],
  [404],
  [408],
  [429],
  [500],
  [200, '{"id":"u1","na'],
  [200, '{}'],
] as [number, string?][])
  assert.deepEqual(
    await open(status, body),
    [503, true, false],
    `${status} is no reason to sign out`,
  );
assert.deepEqual(await open(200, '{"id":"u1"}'), ['in', true, false]);
later += 60_000; // a token this old may be stale, so a 401 asks for another one
assert.deepEqual(
  await open(401),
  [503, true, false],
  'nor is a 401 while the session cannot be renewed right now',
);
assert.ok(asked.includes('refresh'));
// the settings, opened directly
currentUser.set({} as any);
const no = async () => new Response('{}', { status: 401 });
await assert.rejects(ensureSelf(no), /could not be read/, 'not opened without an account');
assert.ok(session.hasSession());
refresh = 401;
later += 60_000;
assert.deepEqual(await open(401), [303, false, false], 'the session layer says when it is over');
assert.equal(await ensureSelf(no), false);
// a browser that keeps nothing for this site refuses locks too, and one that gives them asks the server once as well
for (const request of [
  async () => Promise.reject(new DOMException('denied', 'SecurityError')),
  async (_: string, f: () => Promise<unknown>) => f(),
]) {
  Object.defineProperty(globalThis, 'navigator', {
    value: { locks: { request } },
    configurable: true,
  });
  asked.length = 0;
  assert.deepEqual(await session.signIn('login', { username: 'ann', password: 'x' }), {
    ok: true,
    legacy: false,
  });
  assert.deepEqual(asked, ['login']);
}
console.log('signout ok');
