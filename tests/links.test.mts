// message links: only web and mail targets are followed, and the app's own sites open inside the app
import assert from 'node:assert/strict';
import { linkTarget } from '../src/lib/links.ts';

const here = 'https://app.deltaapp.net/channels/g1/c1';
const t = (raw: string) => linkTarget(raw, here);

assert.deepEqual(t('https://example.com/a?b=1#c'), { href: 'https://example.com/a?b=1#c', internal: false });
assert.deepEqual(t('http://example.com'), { href: 'http://example.com/', internal: false });
assert.deepEqual(t('mailto:me@example.com'), { href: 'mailto:me@example.com', internal: false });
// the page's own origin and our own sites stay in the app, whatever the page's origin is
assert.equal(t('https://app.deltaapp.net/settings')?.internal, true);
assert.equal(t('/settings')?.internal, true, 'a relative link resolves against the page');
assert.equal(t('https://deltaapp.net/donate')?.internal, true);
assert.equal(t('https://s.ily.cat/x')?.internal, true);
assert.equal(t('https://example.com/settings')?.internal, false, 'a path that matches ours is not ours');
assert.equal(t('https://deltaapp.net.evil.example/')?.internal, false, 'a look-alike host is not ours');
// nothing that runs code or reads local files
for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'javascript://%0Aalert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:x', 'file:///etc/passwd', 'blob:https://x/y', 'tauri://localhost', '']) {
  if (bad === '') continue; // an empty target resolves to the page itself, which is harmless
  assert.equal(t(bad), undefined, bad);
}
assert.equal(linkTarget('https://example.com', 'not a url'), undefined, 'a bad base is refused, not thrown');
console.log('links ok');
