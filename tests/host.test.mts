// which servers a page may talk to, which one it belongs to, and what is stored for it
import assert from 'node:assert/strict';
import { get } from 'svelte/store';

const store = new Map<string, string>();
const g = globalThis as any;
g.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

let n = 0;
/** host.ts reads everything once, when a page starts: every call here is a new page. */
async function page(
  o: {
    servers?: string;
    app?: string;
    origin?: string;
    stored?: Record<string, string>;
    keep?: boolean;
  } = {},
) {
  if (!o.keep) store.clear();
  for (const [k, v] of Object.entries(o.stored ?? {})) store.set(k, v);
  g.__DELTA_SERVERS__ = o.servers ?? '';
  g.location = { origin: o.origin ?? 'https://web.test' };
  g.document = {
    querySelector: (q: string) =>
      q === 'meta[name="delta-servers"]' && o.app !== undefined ? { content: o.app } : null,
  };
  return (await import(
    `../src/lib/api/host.ts?page=${++n}`
  )) as typeof import('../src/lib/api/host.ts');
}
const OFFICIAL = 'https://api.deltaapp.net';

// the build says which servers there are, and the first one is where people start
assert.deepEqual((await page()).ALLOWED_SERVERS, [OFFICIAL]);
{
  const s = await page({
    servers: ' https://chat.example.org  https://two.example.org/ nonsense:// ',
  });
  assert.deepEqual(s.ALLOWED_SERVERS, [
    'https://chat.example.org',
    'https://two.example.org',
    OFFICIAL,
  ]);
  assert.equal(s.getServer(), 'https://chat.example.org');
  assert.equal(s.DEFAULT_SERVER, 'https://chat.example.org');
}
// the web app that stands next to its server talks to that one only, whatever its domain is
{
  const s = await page({ servers: 'self', origin: 'https://chat.example.org' });
  assert.deepEqual(s.ALLOWED_SERVERS, ['https://chat.example.org']);
  assert.equal(s.getServer(), 'https://chat.example.org');
  assert.equal(s.apiUrl('/users/@me'), 'https://chat.example.org/v1/users/@me');
  assert.equal(s.wsUrl(), 'wss://chat.example.org/v1/ws');
  // an address without a name too, which nobody could type
  const six = await page({ servers: 'self', origin: 'http://[::1]:8080' });
  assert.deepEqual(
    [six.ALLOWED_SERVERS, six.getServer(), six.wsUrl()],
    [['http://[::1]:8080'], 'http://[::1]:8080', 'ws://[::1]:8080/v1/ws'],
  );
}
// the app: Rust's list is the only one that counts, and what the page has stored can't add to it
{
  const app = `${OFFICIAL} https://chat.example.org`;
  assert.equal(
    (await page({ app, stored: { server: 'https://chat.example.org' } })).getServer(),
    'https://chat.example.org',
  );
  assert.equal(
    (await page({ app, stored: { server: 'https://evil.example' } })).getServer(),
    OFFICIAL,
  );
  const s = await page({ app, servers: 'https://listed-in-the-build.example' });
  assert.deepEqual(s.ALLOWED_SERVERS, [OFFICIAL, 'https://chat.example.org']);
  assert.deepEqual(
    [s.isBuiltIn(OFFICIAL), s.isBuiltIn('https://chat.example.org')],
    [true, false],
    'only the added one can be removed',
  );
}

// what people type
{
  const { normalizeServer: norm, findKnown } = await page({ servers: 'https://chat.example.org' });
  assert.equal(norm('chat.example.org'), 'https://chat.example.org');
  assert.equal(
    norm('  HTTPS://Chat.Example.org:8443/channels/g1?x#y '),
    'https://chat.example.org:8443',
  );
  assert.equal(norm('chat.example.org.'), 'https://chat.example.org', 'one server, one name');
  assert.equal(norm('https://chat.example.org/#invite=K7QF-2MHT-9XWA'), 'https://chat.example.org');
  assert.equal(norm('http://localhost:7831'), 'http://localhost:7831');
  for (const bad of [
    '',
    '   ',
    'ftp://x.org',
    'https://u:p@x.org',
    'https://',
    'two words',
    'javascript:alert(1)',
    '*',
    'https://*.example.org',
    'https://a;b',
    'https://a..b',
    'https://[::1]',
  ])
    assert.equal(norm(bad), undefined, bad);
  // the domain is enough for a server we know, also when its API has a name of its own
  assert.equal(findKnown('https://chat.example.org'), 'https://chat.example.org');
  assert.equal(findKnown('https://deltaapp.net'), OFFICIAL);
  for (const other of [
    'https://net',
    'https://example.net',
    'https://evil-chat.example.org',
    'http://chat.example.org',
  ])
    assert.equal(findKnown(other), undefined, other);
}

// an invite: the link the operator's command prints, or only the code
{
  const { inviteIn } = await page();
  assert.equal(inviteIn('https://chat.example.org/#invite=K7QF-2MHT-9XWA'), 'K7QF-2MHT-9XWA');
  assert.equal(inviteIn('#invite=k7qf%202mht%209xwa'), 'k7qf 2mht 9xwa');
  for (const none of [
    '',
    '#',
    '#invite=',
    'https://chat.example.org/',
    '#invite=%',
    `#invite=${'x'.repeat(65)}`,
    '#invite=<b>',
  ])
    assert.equal(inviteIn(none), '', none);
}

// choosing one: remembered for the next page, while this page goes on belonging to its server
{
  const servers = 'https://a.example https://b.example';
  const s = await page({ servers });
  const went: string[] = [];
  g.location = {
    pathname: '/',
    hash: '',
    reload: () => went.push('reload ' + g.location.hash),
    assign: (to: string) => went.push('assign ' + to),
  };
  assert.equal(s.switchServer('https://b.example', 'K7QF-2MHT-9XWA'), true);
  assert.equal(s.getServer(), 'https://a.example', 'everything in memory is about this one');
  g.location.pathname = '/settings';
  g.location.hash = '';
  assert.equal(s.switchServer('https://b.example'), true);
  assert.deepEqual(went, ['reload invite=K7QF-2MHT-9XWA', 'assign /'], 'always a new page');
  assert.equal((await page({ servers, keep: true })).getServer(), 'https://b.example');
  g.localStorage.setItem = () => {
    throw new Error('blocked');
  };
  assert.equal(
    s.switchServer('https://a.example'),
    false,
    'a browser that stores nothing would start with the old one again',
  );
  assert.equal(went.length, 2);
  g.localStorage.setItem = (k: string, v: string) => void store.set(k, v);
  // whatever is stored, a page only ever talks to a server that is on its list
  assert.equal(
    (await page({ servers, stored: { server: 'https://evil.example' } })).getServer(),
    'https://a.example',
  );
}

// two servers can have a user, a channel and a guild with the same id: nothing stored for one is read for the other
{
  const servers = 'https://a.example https://b.example';
  const key = (s: { scoped(k: string): string }) => s.scoped('delta:unread');
  const a = key(await page({ servers }));
  const b = key(await page({ servers, keep: true, stored: { server: 'https://b.example' } }));
  assert.notEqual(a, b);
  assert.equal(
    key(await page({ servers, keep: true, stored: { server: 'https://a.example' } })),
    a,
    'and it is found again',
  );
  assert.equal(
    key(await page({ servers: 'https://b.example https://a.example', keep: true })),
    a,
    'also when the next build lists them differently',
  );
  // what builds before this one stored has no server in its name: it belongs to the one that was in use
  const old = await page({
    servers,
    stored: { server: 'https://b.example', 'delta:unread': '{"c1":{"count":3}}' },
  });
  assert.equal(key(old), 'delta:unread');
  assert.notEqual(
    key(await page({ servers, keep: true, stored: { server: 'https://a.example' } })),
    'delta:unread',
  );
}

// what a server says about itself
{
  const s = await page();
  const answers = async (status: number, body?: unknown) => {
    g.fetch = async () =>
      body === undefined
        ? new Response('<!doctype html>', { status })
        : new Response(JSON.stringify(body), { status });
    const info = await s.loadServerInfo();
    assert.deepEqual(get(s.serverInfo), info);
    return info;
  };
  const full = await answers(200, {
    name: ' Example Chat ',
    registration: 'invite',
    gif: { enabled: false },
    api: { version: 'v1', supported: ['v1'] },
  });
  assert.deepEqual(
    [full.name, full.registration, full.gif.enabled, full.trouble],
    ['Example Chat', 'invite', false, undefined],
  );
  assert.equal((await answers(200, { name: 'x', registration: 'closed' })).registration, 'closed');
  assert.deepEqual(
    s.serverNames(),
    { [OFFICIAL]: 'x' },
    'the name it uses now is remembered for the list',
  );
  // characters that turn or hide what stands next to them have no place in a name, and a name of nothing else is none
  assert.equal(
    (await answers(200, { name: '\u202Eten ppaatled ipa\n\u2066' })).name,
    'ten ppaatled ipa',
  );
  assert.equal((await answers(200, { name: '\u202E \u200B' })).name, 'api.deltaapp.net');
  assert.equal(
    (await answers(200, { name: 'x', gif: { provider: '\u202Erotnet' } })).gif.provider,
    'rotnet',
  );
  // nor has another server's address, also with the full stops of other scripts and with something between them
  for (const name of [
    'deltaapp.net',
    'Delta · api.deltaapp.net',
    'api\u3002deltaapp\uFF0Enet',
    'api\u200B.\u200Bdeltaapp.net',
    '\u202Eten.ppaatled.ipa',
  ])
    assert.equal((await answers(200, { name })).name, 'api.deltaapp.net', name);
  for (const name of ['Delta', 'Mira & Co. KG', 'Version 2. Ours!'])
    assert.equal((await answers(200, { name })).name, name);
  // a server from before that says nothing about it takes everybody, as it always did
  assert.equal((await answers(200, { name: 'x' })).registration, 'open');
  assert.equal((await answers(200, { name: 'x', registration: 'maybe' })).registration, 'open');
  assert.deepEqual(
    [(await answers(404)).trouble, (await answers(200)).trouble],
    [undefined, undefined],
    'the route is optional',
  );
  assert.equal(
    (await answers(200, { name: 'x', api: { version: 'v9', supported: ['v9', 'v8'] } })).trouble,
    'too_new',
  );
  g.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  assert.equal((await s.loadServerInfo()).trouble, 'unreachable');
}

// links people share lead to this server's own web app
assert.equal((await page()).webAddress(), 'https://deltaapp.net');
assert.equal(
  (await page({ servers: 'self', origin: 'https://chat.example.org' })).webAddress(),
  'https://chat.example.org',
);
console.log('server ok');
process.exit(0);
