// message links: only web and mail targets are followed, and the app's own sites open inside the app
import assert from 'node:assert/strict';
import {
  afterSignIn,
  deepLinkPath,
  deepLinkServer,
  linkTarget,
  linkText,
  pagePath,
  signInFor,
} from '../src/lib/links.ts';

const here = 'https://app.deltaapp.net/channels/g1/c1';
const t = (raw: string) => linkTarget(raw, here);

assert.deepEqual(t('https://example.com/a?b=1#c'), {
  href: 'https://example.com/a?b=1#c',
  path: undefined,
});
assert.deepEqual(t('http://example.com'), { href: 'http://example.com/', path: undefined });
assert.deepEqual(t('mailto:me@example.com'), { href: 'mailto:me@example.com', path: undefined });
// the pages of the app stay in the app, on the page's own origin and on our own sites, whatever the page's origin is
assert.equal(t('https://app.deltaapp.net/settings')?.path, '/settings');
assert.equal(t('/settings')?.path, '/settings', 'a relative link resolves against the page');
assert.equal(t('https://deltaapp.net/donate')?.path, '/donate');
assert.equal(t('https://s.ily.cat/channels/g1/c1/m2')?.path, '/channels/g1/c1/m2');
// without the hash: one like `#%` left the messages of one channel under the name of another
assert.equal(t('https://deltaapp.net/dm/c5?with=u2#x')?.path, '/dm/c5?with=u2');
assert.equal(t('https://deltaapp.net/channels/g1/c2#%')?.path, '/channels/g1/c2');
assert.equal(
  t('https://deltaapp.net/settings#s-privacy')?.path,
  '/settings#s-privacy',
  'elsewhere it leads to a part of the page',
);
assert.equal(
  t('https://example.com/settings')?.path,
  undefined,
  'a path that matches ours is not ours',
);
assert.equal(
  t('https://deltaapp.net.evil.example/settings')?.path,
  undefined,
  'a look-alike host is not ours',
);
// what is on our sites but not in the app opens like any other link, or it would end at "nothing to show here"
for (const site of [
  'https://deltaapp.net/',
  'https://deltaapp.net/download',
  'https://s.ily.cat/settingsx',
])
  assert.deepEqual(t(site), { href: site, path: undefined });
// on another server the same ids are other channels: Delta's own sites are just links there
assert.equal(
  linkTarget('https://deltaapp.net/channels/g1/c1', 'https://chat.example.org/dm', [])?.path,
  undefined,
);
assert.equal(
  linkTarget('https://chat.example.org/channels/g1/c1', 'https://chat.example.org/dm', [])?.path,
  '/channels/g1/c1',
);
// nothing that runs code or reads local files
for (const bad of [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  'javascript://%0Aalert(1)',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:x',
  'file:///etc/passwd',
  'blob:https://x/y',
  'tauri://localhost',
])
  assert.equal(t(bad), undefined, bad);
// older versions of our site sign out as soon as this opens
for (const bad of [
  '/auth/logout',
  'https://deltaapp.net/auth/logout',
  'https://s.ily.cat//auth/logout?x',
  'https://deltaapp.net/%61uth/logout',
])
  assert.equal(t(bad), undefined, bad);
assert.equal(t('https://example.com/auth/logout')?.path, undefined, 'other sites are just links');
assert.equal(t('https://deltaapp.net/authors')?.path, undefined);
for (const sly of [
  'https://deltaapp.net/channels/../auth/logout',
  'https://deltaapp.net/channels/%2e%2e/auth/logout',
  'https://deltaapp.net/dm\\..\\auth\\logout',
])
  assert.equal(t(sly), undefined, sly);
// what stands before an @ is a user name, but reads like the address
for (const bad of [
  'https://google.com@evil.example/',
  'https://google.com:443@evil.example/x',
  'https://:x@evil.example',
])
  assert.equal(t(bad), undefined, bad);
assert.equal(
  linkTarget('https://example.com', 'not a url'),
  undefined,
  'a bad base is refused, not thrown',
);
// a hash leads to a part of a page; one that cannot be decoded, or one in the chat, stays behind
const p = (raw: string) => pagePath(new URL(raw, here));
assert.equal(p('/settings?a=1#s-privacy'), '/settings?a=1#s-privacy');
assert.equal(p('/settings#%'), '/settings');
assert.equal(p('/settings#%E0%A4%A'), '/settings');
assert.equal(p('/channels/g1/c2?old=1#rest'), '/channels/g1/c2?old=1');
assert.equal(p('/dm/c5?with=u2#x'), '/dm/c5?with=u2');
assert.equal(p('/dm#x'), '/dm');
// the text of a link is its address, and nothing in it can make it read like another one
assert.equal(linkText('https://example.com/a?b=1#c'), 'https://example.com/a?b=1#c');
assert.equal(
  linkText('https://example.com/ünï/名'),
  'https://example.com/ünï/名',
  'letters stay readable',
);
assert.equal(
  linkText('https://evil.example/\u202e/moc.elgoog//:sptth'),
  'https://evil.example/%E2%80%AE/moc.elgoog//:sptth',
  'nothing is drawn backwards',
);
for (const c of [
  '\u200b',
  '\u200e',
  '\u200f',
  '\u061c',
  '\u2066',
  '\u2069',
  '\u202a',
  '\u2060',
  '\ufeff',
  '\u00ad',
  '\u0007',
  '\u{e0041}',
])
  assert.equal(
    linkText(`https://a.example/${c}x`),
    `https://a.example/${encodeURIComponent(c)}x`,
    `U+${c.codePointAt(0)!.toString(16)} is not hidden`,
  );
// it begins with where the link leads: some letters are blank or look like a slash, and the rest of the host stands far below
const shown = (raw: string) => linkText(raw, t(raw)!.href);
assert.equal(
  shown('https://Example.com:443/a?b=1#c'),
  'https://Example.com:443/a?b=1#c',
  'as it was typed',
);
assert.equal(shown('https://example.com/ünï/名'), 'https://example.com/ünï/名');
for (const c of [
  '\u3164',
  '\u115f',
  '\u1160',
  '\uffa0',
  '\u2800',
  '\u034f',
  '\ufe0f',
  '\u2044',
  '\u2215',
  '\u29f8',
  '\u{1d159}',
  '\u4e3f',
])
  for (const raw of [
    `https://google.com${c}.evil.example/x`,
    `https:///google.com${c}.evil.example/google.com.evil.example`,
  ])
    assert.match(
      shown(raw),
      /^https:\/\/google\.(com|xn--[\w-]+)\.evil\.example\//,
      `U+${c.codePointAt(0)!.toString(16)} in a host`,
    );
assert.equal(
  shown('https://g\u043e\u043egle.com/'),
  'https://xn--ggle-55da.com/',
  'letters of another alphabet',
);
assert.equal(
  shown('https://\u0430\u0440\u0440\u04cf\u0435.com/'),
  'https://xn--80ak6aa92e.com/',
  'nor when all of them are',
);
// links that open the app come from anywhere: they show a page and never act
assert.equal(deepLinkPath('deltaapp://open/channels/g1/c1/m2'), '/channels/g1/c1/m2');
assert.equal(deepLinkPath('deltaapp://open/dm/c5?with=u2'), '/dm/c5?with=u2');
// on Android the links to our site do too
assert.equal(deepLinkPath('https://deltaapp.net/channels/g1/c1/m2'), '/channels/g1/c1/m2');
assert.equal(deepLinkPath('https://DeltaApp.net:443/dm/c5?with=u2#x'), '/dm/c5?with=u2');
assert.equal(deepLinkPath('https://deltaapp.net/terms'), '/terms');
for (const bad of [
  'deltaapp://open/auth/logout',
  'deltaapp://open//auth/logout',
  'deltaapp://open/channels/../auth/logout',
  'deltaapp://open/%61uth/logout',
  'deltaapp://open/app/overlay',
  'deltaapp://open/channels/\\..\\..\\auth\\logout',
  'deltaapp://open/dm/..\\auth/logout',
  'deltaapp://open/channels/%2e%2e/auth/logout',
  'deltaapp://open/dm/..\\app\\overlay',
  'deltaapp:',
  'nonsense',
  '',
  'null',
  // another app can start ours with any address: only our own site counts, exactly
  'http://deltaapp.net/channels/g1/c1',
  'https://deltaapp.net:8443/channels/g1/c1',
  'https://www.deltaapp.net/channels/g1/c1',
  'https://deltaapp.net./channels/g1/c1',
  'https://deltaapp.net.evil.example/channels/g1/c1',
  'https://deltaapp.net@evil.example/channels/g1/c1',
  'https://evil.example\\@deltaapp.net/channels/g1/c1',
  'https://evil.example/channels/g1/c1',
  'https://evil.example/https://deltaapp.net/channels/g1/c1',
  'https://xn--dltaapp-bya.net/channels/g1/c1',
  'https://s.ily.cat/channels/g1/c1',
  'intent://deltaapp.net/channels/g1/c1',
  'content://deltaapp.net/channels/g1/c1',
  'file:///channels/g1/c1',
  'javascript:alert(1)//deltaapp.net/channels',
  'blob:https://deltaapp.net/channels/g1',
  // and of that only the pages that show something
  'https://deltaapp.net',
  'https://deltaapp.net/',
  'https://deltaapp.net/app/overlay',
  'https://deltaapp.net/imgscan',
  'https://deltaapp.net/channelsx',
  'https://deltaapp.net/auth/logout',
  'https://deltaapp.net//auth/logout',
  'https://deltaapp.net/%61uth/logout',
  'https://deltaapp.net/channels/../auth/logout',
  'https://deltaapp.net/channels/%2E%2e/auth/logout',
  'https://deltaapp.net/channels\\..\\auth\\logout',
])
  assert.equal(deepLinkPath(bad), undefined, bad);
// whatever is let through is a path of this app and nothing the browser would take for another site
for (const odd of [
  'deltaapp://open//evil.example/channels/g1',
  'https://deltaapp.net//evil.example/channels/g1',
  'https://deltaapp.net/channels//evil.example',
  'https://deltaapp.net/channels/%2f%2fevil.example',
  'https://deltaapp.net/dm/?with=//evil.example',
  'https://deltaapp.net/dm/..;/auth/logout/..\\..\\..\\auth/logout',
])
  assert.match(deepLinkPath(odd) ?? '/channels', /^\/(channels|dm)(\/|$)/, odd);
// the same ids mean something else on another server, so a link says which one it is about
for (const [link, server] of [
  ['deltaapp://open/channels/g1/c1', 'https://api.deltaapp.net'],
  ['https://deltaapp.net/channels/g1/c1', 'https://api.deltaapp.net'],
  ['deltaapp://open/channels/g1/c1?server=chat.example.org', 'https://chat.example.org'],
  ['deltaapp://open/dm/c1?with=u2&server=Example.org', 'https://example.org'],
  [
    'deltaapp://open/channels/g1/c1?server=https://google.com@evil.example',
    'https://api.deltaapp.net',
  ],
  ['deltaapp://open/join/g1', 'https://api.deltaapp.net'],
  ['deltaapp://open/join/g1@b.example', undefined],
  ['deltaapp://open/join/g1%40b.example', undefined],
  ['deltaapp://open/settings', undefined],
  ['deltaapp://open/auth/logout?server=b.example', undefined],
  ['nonsense', undefined],
] as const)
  assert.equal(deepLinkServer(link), server, link);
assert.equal(deepLinkPath('deltaapp://open/join/g1@b.example'), '/join/g1@b.example');
for (const bad of [
  'deltaapp://open/join',
  'deltaapp://open/join/a/b',
  'deltaapp://open/join/../auth/logout',
])
  assert.equal(deepLinkPath(bad), undefined, bad);
// after signing in it goes on to the page that was asked for, by the same rules
const via = (to: string) =>
  afterSignIn(new URL('https://deltaapp.net/?to=' + encodeURIComponent(to)));
for (const to of ['/channels/g1/c1/m2', '/dm/c5?with=u2', '/settings'])
  assert.equal(
    afterSignIn(new URL(signInFor(new URL('https://deltaapp.net' + to)), 'https://deltaapp.net')),
    to,
  );
assert.equal(signInFor(new URL('https://deltaapp.net/app')), '/');
assert.equal(afterSignIn(new URL('https://deltaapp.net/')), '/app');
for (const bad of [
  '',
  '/',
  '/app/overlay',
  '/auth/logout',
  '//auth/logout',
  '/channels/../auth/logout',
  '/\\..\\auth\\logout',
  'channels/g1',
  'javascript:alert(1)',
  'https://evil.example',
  '@evil.example/',
  ':80/auth/logout',
  '/channels/%',
  '/channels/%c3',
  '/channels',
  '/channels/a/b/c/d',
  '/dm/a/b',
  '/donate/nowhere',
])
  assert.equal(via(bad), '/app', bad);
for (const odd of [
  'https://evil.example/channels/x',
  '//evil.example/channels/x',
  '/\\evil.example/channels/x',
  '@evil.example/channels/x',
  '.evil.example/channels/x',
])
  assert.match(via(odd), /^\/(app$|channels\/)/, odd);
console.log('links ok');
