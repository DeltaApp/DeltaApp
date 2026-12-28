// What SvelteKit 3 does differently from 2, where this app relies on the old way: links to the open page, goto() to an
// address that is no page, errors while drawing, and the policy in the built pages.
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { preview, type PreviewServer } from 'vite';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from './browser.mts';
import { API, contract, frame, logs, message, mockServer, setPage } from './mock.mts';
import { signIn } from './signin.mts';

const PORT = 4300;
const BASE = `http://localhost:${PORT}`;
setPage(BASE);
let server: PreviewServer;
let browser: Browser;
before(async () => {
  server = await preview({ preview: { port: PORT, strictPort: true, open: false } });
  browser = await launchBrowser();
});
afterEach(() => assert.deepEqual(contract.splice(0), []));
after(async () => {
  await browser?.close();
  await server?.close();
});

const cors = { 'access-control-allow-origin': BASE, 'access-control-allow-credentials': 'true' };

/** #general is open, and its five messages are there */
async function openChat(width = 1000) {
  const ctx = await browser.newContext({ viewport: { width, height: 700 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const sock = await mockServer(ctx, page);
  await ctx.addInitScript(
    `localStorage.setItem('theme','dark');localStorage.setItem('server','${API}');`,
  );
  await signIn(page, BASE);
  await page.waitForSelector('#m5');
  await page.waitForFunction(() => !document.querySelector('.banner'));
  const asked: string[] = [];
  page.on(
    'request',
    (r) =>
      r.url().startsWith(API) && r.method() !== 'OPTIONS' && asked.push(new URL(r.url()).pathname),
  );
  return { ctx, page, sock, errors, asked };
}
const channel = (page: Page, name: string) => page.locator('nav.channels a', { hasText: name });
const shown = (page: Page) =>
  page.locator('div[id^="m"]').evaluateAll((all) => all.map((m) => m.id));

describe('a link to the channel that is open', () => {
  it('loads nothing again, so it cannot take the chat away when the server is out of reach', async () => {
    const { ctx, page, asked, errors } = await openChat();
    asked.length = 0;
    await channel(page, 'general').click();
    await page.waitForTimeout(500);
    assert.deepEqual(asked, []);
    await ctx.route(`${API}/**`, (r) => r.abort());
    await channel(page, 'general').click();
    await page.waitForTimeout(500);
    assert.equal((await shown(page)).length, 5, 'the messages are still there');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('ends the switch to a channel that does not arrive, and loads nothing either', async () => {
    const { ctx, page, asked } = await openChat();
    await page.route(/\/c2\/messages/, () => {}); // never answered
    await channel(page, 'release-notes').click();
    await page.waitForFunction(
      () => document.querySelector('.view')?.getAttribute('aria-busy') === 'true',
    );
    asked.length = 0;
    await ctx.route(`${API}/**`, (r) => r.abort());
    await channel(page, 'general').click();
    await page.waitForFunction(
      () => document.querySelector('.view')?.getAttribute('aria-busy') === 'false',
    );
    await page.waitForTimeout(300);
    assert.deepEqual(asked, []);
    assert.equal((await shown(page)).length, 5);
    assert.equal(page.url(), BASE + '/channels/g1/c1');
    await ctx.close();
  });

  it('goes on to the channel that Back is loading, without asking who we are again', async () => {
    const { ctx, page, asked } = await openChat();
    await channel(page, 'release-notes').click();
    await page.waitForFunction(() =>
      document.querySelector('.topbar h1')?.textContent?.includes('release-notes'),
    );
    let first = true;
    await page.route(/\/c1\/messages/, (r) => (first ? void (first = false) : r.fallback())); // the first answer never comes
    await page.evaluate('history.back()'); // the address changes at once, the page only when it is loaded
    await page.waitForFunction(() => location.pathname === '/channels/g1/c1');
    await page.waitForFunction(
      () => document.querySelector('.view')?.getAttribute('aria-busy') === 'true',
    );
    asked.length = 0;
    await channel(page, 'general').click();
    await page.waitForFunction(() =>
      document.querySelector('.topbar h1')?.textContent?.includes('general'),
    );
    assert.deepEqual(
      asked.filter((p) => !p.endsWith('/messages')),
      [],
    );
    await ctx.close();
  });

  it('closes the list on a phone at once', async () => {
    const { ctx, page } = await openChat(390);
    await ctx.route(`${API}/**`, async (r) => {
      await new Promise((done) => setTimeout(done, 2000));
      await r.fallback();
    });
    await page.getByRole('button', { name: 'Show channels' }).click();
    await page.waitForSelector('aside.nav[data-open=true]');
    await channel(page, 'general').click();
    await page.waitForSelector('aside.nav[data-open=false]', { state: 'attached', timeout: 1000 });
    await ctx.close();
  });

  it('tries again when that channel could not be loaded', async () => {
    const { ctx, page } = await openChat();
    let down = true;
    await page.route(/\/c2\/messages/, (r) =>
      down ? r.fulfill({ status: 502, headers: cors, body: '' }) : r.fallback(),
    );
    await channel(page, 'release-notes').click();
    await page.waitForSelector('.fault');
    down = false;
    await channel(page, 'release-notes').click();
    await page.waitForSelector('#m5');
    await ctx.close();
  });
});

describe('an address that is no page of the app', () => {
  it('opens beside the chat when a message links to it', async () => {
    const { ctx, page, sock, errors } = await openChat();
    sock.conns
      .at(-1)!
      .send(frame(3, message('m970', 'u2', 0, `the logo is ${BASE}/delta.svg here`)));
    const [tab] = await Promise.all([ctx.waitForEvent('page'), page.locator('#m970 a').click()]);
    await tab.waitForURL(`${BASE}/delta.svg`);
    assert.equal((await shown(page)).length, 6, 'the chat stays');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('cannot leave the messages of one channel under the name of another', async () => {
    const { ctx, page, sock, errors } = await openChat();
    logs.set.c2 = [message('m21', 'u2', 3, 'written in release-notes', 'c2')];
    sock.conns
      .at(-1)!
      .send(frame(3, message('m970', 'u2', 0, `look at ${BASE}/channels/g1/c2#% here`)));
    await page.locator('#m970 a').click();
    await page.waitForFunction(() =>
      document.querySelector('.topbar h1')?.textContent?.includes('release-notes'),
    );
    await page.waitForSelector('#m21', { timeout: 3000 });
    assert.deepEqual(await shown(page), ['m21']);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('still starts the app when only what follows its # is broken', async () => {
    const { ctx, page, errors } = await openChat();
    await page.goto(BASE + '/imgscan#%'); // any website can link here like this
    await page.evaluate('window.__same = true');
    await page.locator('a[href="/app"]').click();
    await page.waitForSelector('#m5');
    assert.equal(await page.evaluate('window.__same'), true, 'a link does not load the app anew');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('is nothing a deltaapp:// link can do harm with: the page that is open stays', async () => {
    // any website can open one, so neither an unknown page nor one that cannot be decoded may reload or replace what is open
    for (const [link, ends] of [
      ['donate/nowhere', '/terms'],
      ['channels/%', '/terms'],
      ['donate', '/donate'],
    ]) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      // the few answers of the Tauri shell that opening a link needs
      await ctx.addInitScript(`window.isTauri = true; window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } }, transformCallback: () => 1,
        invoke: async (cmd) => (cmd === 'plugin:deep-link|get_current' ? ((window.__asked = true), ['deltaapp://open/${link}']) : null) };`);
      await page.goto(BASE + '/terms');
      await page.evaluate('window.__same = true');
      await page.waitForFunction('window.__asked');
      await page.waitForTimeout(500);
      assert.equal(page.url(), BASE + ends, link);
      assert.equal(await page.evaluate('window.__same'), true, `${link}: not loaded anew`);
      assert.deepEqual(errors, [], link);
      await ctx.close();
    }
  });
});

describe('an error while drawing', () => {
  // nothing a server can send is known to throw here (see api/shape.ts), so the page gets a fault of its own: it stands for the next bug
  const broken = (id: string, minsAgo = 0) => message(id, 'u4', minsAgo, 'cannot be drawn');
  const openFaulty = async () => {
    const chat = await openChat();
    await chat.page.evaluate(`{
      const { get } = Map.prototype, { replace } = String.prototype;
      Map.prototype.get = function (key) { if (key === 'cannot be drawn') throw new Error('text'); return get.call(this, key); };
      String.prototype.replace = function (...a) { if (String(this) === 'nor the page') throw new Error('page'); return replace.apply(this, a); };
    }`);
    return chat;
  };

  it('in one message leaves its author, the other messages and the other channels', async () => {
    const { ctx, page, sock, errors } = await openFaulty();
    sock.conns.at(-1)!.send(frame(3, broken('m971')));
    await page.locator('#m971', { hasText: 'This message could not be shown.' }).waitFor();
    assert.match(await page.locator('#m971').innerText(), /jules/);
    logs.set.c2 = [
      message('m21', 'u2', 9, 'before'),
      broken('m22', 8),
      message('m23', 'u4', 7, 'after'),
    ];
    await channel(page, 'release-notes').click();
    await page.waitForSelector('#m23');
    assert.deepEqual(await shown(page), ['m21', 'm22', 'm23']);
    assert.equal(
      errors.length,
      2,
      'both are reported like any other error of the page, so the other tests notice such a bug',
    );
    // the page itself is fine, so a click on its channel still loads nothing
    await ctx.route(`${API}/**`, (r) => r.abort());
    await channel(page, 'release-notes').click();
    await page.waitForTimeout(500);
    assert.equal((await shown(page)).length, 3);
    await ctx.close();
  });

  it('in one message is over once that message was edited', async () => {
    const { ctx, page, sock } = await openFaulty();
    sock.conns.at(-1)!.send(frame(3, broken('m971')));
    await page.locator('#m971', { hasText: 'This message could not be shown.' }).waitFor();
    sock.conns.at(-1)!.send(frame(4, message('m971', 'u4', 0, 'now it can')));
    await page.locator('#m971', { hasText: 'now it can' }).waitFor({ timeout: 3000 });
    assert.doesNotMatch(await page.locator('#m971').innerText(), /could not be shown/);
    await ctx.close();
  });

  it('of the whole page says so, and Try again draws it anew', async () => {
    const { ctx, page } = await openFaulty();
    let bad = true;
    await page.route(/\/c2\/messages/, (r) =>
      bad
        ? r.fulfill({
            status: 200,
            headers: cors,
            contentType: 'application/json',
            body: JSON.stringify({
              pages: 1,
              currentPage: 1,
              messages: [message('m21', 'u2', 1, 'nor the page')],
            }),
          })
        : r.fallback(),
    );
    await channel(page, 'release-notes').click();
    await page.waitForSelector('.fault');
    assert.match(await page.locator('.fault').innerText(), /This page could not be shown/);
    bad = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.waitForSelector('#m5');
    await channel(page, 'privacy-review').click();
    await page.waitForFunction(() =>
      document.querySelector('.topbar h1')?.textContent?.includes('privacy-review'),
    );
    assert.equal((await shown(page)).length, 5, 'and the next channel is drawn as well');
    await ctx.close();
  });
});

it('Try again after a failed switch shows the messages of the new channel, not of the last one', async () => {
  const { ctx, page } = await openChat();
  logs.set.c2 = [message('m21', 'u2', 3, 'written in release-notes', 'c2')];
  let down = true;
  await page.route(/\/c2\/messages/, (r) =>
    down ? r.fulfill({ status: 502, headers: cors, body: '' }) : r.fallback(),
  );
  await channel(page, 'release-notes').click();
  await page.waitForSelector('.fault');
  down = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.waitForSelector('#m21');
  assert.deepEqual(await shown(page), ['m21']);
  await ctx.close();
});

it('a link to a message leaves the plain address of its channel', async () => {
  const { ctx, page, sock } = await openChat();
  sock.conns
    .at(-1)!
    .send(frame(3, message('m970', 'u2', 0, `${BASE}/channels/g1/c2/m2?old=1#rest`)));
  await page.locator('#m970 a').click();
  await page.waitForFunction(() => document.getElementById('m2')?.style.animation);
  assert.equal(page.url(), BASE + '/channels/g1/c2');
  await ctx.close();
});

it('a link to a message is forgotten when another channel is opened before its own has arrived', async () => {
  for (const [other, path] of [
    ['general', '/channels/g1/c1'],
    ['privacy-review', '/channels/g1/c3'],
  ]) {
    const { ctx, page, sock } = await openChat();
    await page.route(/\/c2\/messages/, () => {}); // never answered
    sock.conns.at(-1)!.send(frame(3, message('m970', 'u2', 0, `${BASE}/channels/g1/c2/m77`)));
    await page.locator('#m970 a').click();
    await page.waitForFunction(
      () => document.querySelector('.view')?.getAttribute('aria-busy') === 'true',
    );
    const around: string[] = [];
    page.on('request', (r) => r.url().includes('around=') && around.push(r.url()));
    await channel(page, other).click();
    await page.waitForFunction(
      () => document.querySelector('.view')?.getAttribute('aria-busy') === 'false',
    );
    await page.waitForTimeout(500);
    assert.equal(page.url(), BASE + path);
    assert.deepEqual(around, [], `${other} is not asked for a message of another channel`);
    assert.equal(await page.locator('.notice').count(), 0, other);
    await ctx.close();
  }
});

it('starting at a link to a message whose channel fails does not leave the next one empty', async () => {
  const { ctx, page } = await openChat();
  let down = true;
  await page.route(/\/c[12]\/messages/, (r) =>
    down ? r.fulfill({ status: 502, headers: cors, body: '' }) : r.fallback(),
  );
  await page.goto(BASE + '/channels/g1/c2/m77');
  await page.waitForSelector('.fault');
  await channel(page, 'general').click();
  await page.waitForURL(BASE + '/channels/g1/c1');
  down = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.waitForSelector('.fault', { state: 'detached' });
  await page.waitForSelector('#m5');
  assert.equal(await page.locator('.link-failed').count(), 0);
  await ctx.close();
});

it('a link to a part of one of our pages leads to that part', async () => {
  const { ctx, page, sock } = await openChat();
  sock.conns.at(-1)!.send(frame(3, message('m970', 'u2', 0, `${BASE}/settings#s-privacy`)));
  await page.locator('#m970 a').click();
  await page.waitForSelector('#s-privacy');
  assert.equal(page.url(), BASE + '/settings#s-privacy');
  await page.waitForTimeout(300);
  const top = await page.locator('#s-privacy').evaluate((el) => el.getBoundingClientRect().top);
  assert.ok(top < 700, `it is ${top} px down, out of sight`);
  await ctx.close();
});

it('there is no build without the policy: it stops when NODE_ENV would leave it out', () => {
  // one part of it only: a whole build first deletes the last one, which the other suites are being served
  const build = `const builder = await (await import('vite')).createBuilder(); await builder.build(builder.environments.client)`;
  for (const NODE_ENV of ['development', 'test']) {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', build], {
      env: { ...process.env, NODE_ENV },
      encoding: 'utf8',
      timeout: 60_000,
    });
    assert.equal(r.status, 1, `NODE_ENV=${NODE_ENV}: ${r.error ?? 'built'}`);
    assert.match(
      r.stderr,
      new RegExp(`NODE_ENV is ${NODE_ENV}: the pages would have no security policy`),
    );
  }
});

it('every built page has the policy before anything loads, and it allows its own inline script only', () => {
  const pages = readdirSync('build', { recursive: true, encoding: 'utf8' }).filter((f) =>
    f.endsWith('.html'),
  );
  assert.ok(pages.length >= 8, `only ${pages.length} pages`);
  for (const f of pages) {
    const html = readFileSync(`build/${f}`, 'utf8');
    const policy = html.match(/<meta http-equiv="content-security-policy" content="([^"]+)"/);
    assert.ok(policy, `${f} has no policy`);
    assert.ok(
      policy.index! < html.search(/<script|<link href="[^"]*_app/),
      `${f}: something loads before the policy`,
    );
    const scripts = policy[1].match(/script-src ([^;]+)/)![1].split(' ');
    const own = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
      (m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`,
    );
    assert.deepEqual(scripts, ["'self'", "'wasm-unsafe-eval'", ...own], f);
  }
});
