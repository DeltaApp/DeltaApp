// run: npx tsx tests/donate.test.mts
import assert from 'node:assert/strict';
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { DELTA_DONATE, parseHostDonate, loadHostDonate, hostDonate } =
  await import('../src/lib/donate.ts');
const { get } = await import('svelte/store');

assert.equal(DELTA_DONATE.url, 'https://deltaapp.net/donate');
assert.ok(Object.isFrozen(DELTA_DONATE));
assert.throws(() => {
  'use strict';
  (DELTA_DONATE as any).url = 'https://x.example';
});

assert.deepEqual(parseHostDonate({ url: 'https://ko-fi.com/me' }), {
  name: 'ko-fi.com',
  url: 'https://ko-fi.com/me',
});
assert.equal(parseHostDonate({ url: 'https://ko-fi.com/me', name: ' Chat Co ' })?.name, 'Chat Co');
for (const bad of [
  null,
  'x',
  {},
  { url: 5 },
  { url: 'http://a.example' },
  { url: 'javascript:alert(1)' },
  { url: 'https://u:p@a.example' },
  { url: 'nope' },
])
  assert.equal(parseHostDonate(bad), undefined, JSON.stringify(bad));

const ok =
  (body: unknown, status = 200) =>
  async () =>
    new Response(JSON.stringify(body), { status });
(globalThis as any).fetch = ok({ name: 'Chat Co', url: 'https://ko-fi.com/chatco' });
assert.equal((await loadHostDonate())?.name, 'Chat Co');
assert.equal(get(hostDonate)?.url, 'https://ko-fi.com/chatco');
(globalThis as any).fetch = ok({}, 404);
assert.equal(await loadHostDonate(), undefined);
assert.equal(get(hostDonate), undefined);
(globalThis as any).fetch = async () => {
  throw new Error('offline');
};
assert.equal(await loadHostDonate(), undefined);
console.log('donate tests passed');
