// run: pnpm build && npx tsx --test tests/e2e/app.e2e.mts   (or: pnpm test:e2e)
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { preview, type PreviewServer } from 'vite';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from './browser.mts';
import { API, auth, frame, message, mockServer, type Socket } from './mock.mts';
import { goClient, signIn, SKEW, skew } from './signin.mts';

const PORT = 4173;
const BASE = `http://localhost:${PORT}`;
let server: PreviewServer;
let browser: Browser;

before(async () => {
  // in-process, so nothing is left running when the tests end
  server = await preview({ preview: { port: PORT, strictPort: true, open: false } });
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function open(path: string, opts: { theme?: 'dark' | 'light'; token?: boolean; server?: Parameters<typeof mockServer>[2]; width?: number; height?: number } = {}) {
  const theme = opts.theme ?? 'dark';
  const ctx = await browser.newContext({ viewport: { width: opts.width ?? 1000, height: opts.height ?? 700 }, colorScheme: theme });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const sock = await mockServer(ctx, page, opts.server);
  await ctx.addInitScript(`localStorage.setItem('theme','${theme}');localStorage.setItem('server','${API}');`);
  if (opts.token !== false) await signIn(page, BASE);
  await page.goto(BASE + path);
  return { ctx, page, sock, errors };
}
const until = async (fn: () => boolean | Promise<boolean>, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); }
  assert.fail('condition not met in time');
};
const openChat = async () => {
  const t = await open('/channels/g1/c1');
  await t.page.waitForSelector('#m1');
  await until(() => t.sock.conns.length > 0 && t.sock.frames.some((f) => f.op === 1));
  return t;
};

describe('chat', () => {
  it('shows messages with avatars and no page errors', async () => {
    const { ctx, page, errors } = await openChat();
    assert.equal(await page.locator('div[id^="m"]').count(), 5);
    assert.ok((await page.locator('img[src*="/avatars/"]').count()) > 0, 'avatars render');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('identifies, then joins every channel', async () => {
    const { ctx, sock } = await openChat();
    assert.deepEqual(sock.frames[0], { op: 7, d: { type: 'Bearer', token: auth.last() } });
    assert.deepEqual(sock.frames.find((f) => f.op === 1)!.d.channels, ['c1', 'c2', 'c3']);
    await ctx.close();
  });

  it('adds a live message and announces it to screen readers, but not your own', async () => {
    const { ctx, page, sock } = await openChat();
    const live = page.locator('[role=status][aria-live=polite]').first();
    sock.conns[0].send(frame(3, message('m900', 'u2', 0, 'live over the socket')));
    await page.waitForFunction(() => document.body.innerText.includes('live over the socket'));
    await until(async () => (await live.innerText()).includes('mira: live over the socket'));
    sock.conns[0].send(frame(3, message('m901', 'u1', 0, 'my own words')));
    await page.waitForFunction(() => document.body.innerText.includes('my own words'));
    await page.waitForTimeout(300);
    assert.ok(!(await live.innerText()).includes('my own words'), 'own messages are not read out');
    await ctx.close();
  });

  it('counts a message in another channel as unread', async () => {
    const { ctx, page, sock } = await openChat();
    sock.conns[0].send(frame(3, message('m950', 'u2', 0, 'elsewhere', 'c2')));
    await page.waitForSelector('.badge');
    assert.match(await page.locator('.badge').first().innerText(), /^1\b/);
    await ctx.close();
  });

  it('shows the reconnect banner after a drop and recovers on its own', async () => {
    const { ctx, page, sock } = await openChat();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.banner').count(), 0);
    sock.refuse = true; // the server goes away: the first retry is refused too
    sock.conns[0].close({ code: 1006, reason: 'drop' });
    await page.waitForSelector('.banner', { timeout: 8000 }); // appears after a short grace period
    assert.match(await page.locator('.banner').innerText(), /Reconnecting/);
    sock.refuse = false; // and comes back
    await until(async () => (await page.locator('.banner').count()) === 0, 15000);
    assert.ok(sock.frames.filter((f) => f.op === 7).length >= 2, 'identifies again');
    await ctx.close();
  });

  it('does not reconnect after the server closes with 4001', async () => {
    const { ctx, page, sock } = await openChat();
    sock.conns[0].close({ code: 4001, reason: 'unauthorized' });
    await page.waitForTimeout(3500);
    assert.equal(sock.conns.length, 1);
    await ctx.close();
  });
});

describe('accessibility', () => {
  it('has a skip link that moves focus to the message box', async () => {
    const { ctx, page } = await openChat();
    const skip = page.locator('a.skip');
    assert.equal(
      await skip.evaluate((e) => document.querySelector('a[href], button, input, [tabindex]') === e),
      true,
      'first focusable element on the page',
    );
    await skip.focus();
    assert.ok((await skip.boundingBox())!.y >= 0, 'visible while focused');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#composer-input').evaluate((e) => e === document.activeElement), true);
    await ctx.close();
  });
});

describe('page scroll lock', () => {
  const classes = (page: Page) => page.evaluate(() => [...document.documentElement.classList].filter((c) => c.endsWith('-lock')));
  // `overflow: hidden` on <body> clips what sticks out instead of making the page taller, so look at the body
  // itself as well as at the document: both must have nothing to scroll.
  const overflow = (page: Page) => page.evaluate(() => { scrollTo(0, 99999); const b = document.body; return { extra: document.documentElement.scrollHeight - innerHeight, bodyExtra: b.scrollHeight - b.clientHeight, scrollY: Math.round(scrollY) }; });

  for (const [w, h] of [[1000, 700], [390, 800], [1000, 420]]) {
    it(`never scrolls the page inside a channel (${w}x${h}), with every edge still on screen`, async () => {
      const t = await open('/channels/g1/c1', { width: w, height: h });
      const { ctx, page, sock } = t;
      await page.waitForSelector('#m1');
      await until(() => sock.conns.length > 0);
      assert.deepEqual(await classes(page), ['chat-lock']);
      // prove the live handler is attached before the flood, or early frames can be dropped
      sock.conns[0].send(frame(3, message('mf-probe', 'u2', 0, 'probe line')));
      await page.waitForFunction(() => document.body.innerText.includes('probe line'));
      for (let i = 0; i < 60; i++) sock.conns[0].send(frame(3, message(`mf${i}`, 'u2', 0, `filler line ${i} with a few words so it takes some room`)));
      await page.waitForFunction(() => document.body.innerText.includes('filler line 59'));
      assert.deepEqual(await overflow(page), { extra: 0, bodyExtra: 0, scrollY: 0 }, 'the page itself has nothing to scroll');
      // the composer growing must not push the page either
      await page.locator('#composer-input').click();
      const before = (await page.locator('.composer').boundingBox())!.height;
      for (const c of 'abcdefgh') {
        await page.keyboard.type(c);
        await page.keyboard.press('Shift+Enter'); // plain Enter would send
      }
      await page.waitForFunction((h) => document.querySelector('.composer')!.getBoundingClientRect().height > h, before);
      // the log follows the composer through a measured binding: give it a frame to settle, then it must be exact
      await page.waitForFunction(() => document.body.scrollHeight - document.body.clientHeight === 0, null, { timeout: 2000 });
      assert.deepEqual(await overflow(page), { extra: 0, bodyExtra: 0, scrollY: 0 }, 'a tall composer does not overflow');
      // the top bar and the bottom of the composer (its border included) are both inside the window
      const edges = await page.evaluate(() => ({ top: document.querySelector('header.topbar')!.getBoundingClientRect().top, bottom: document.querySelector('.composer')!.getBoundingClientRect().bottom, h: innerHeight }));
      assert.ok(edges.top >= 0 && edges.bottom <= edges.h + 0.5, JSON.stringify(edges));
      // what scrolls is the log
      assert.ok(await page.locator('section.log').evaluate((el) => el.scrollHeight > el.clientHeight), 'the log scrolls inside');
      await ctx.close();
    });
  }

  it('lets Settings scroll, and locks the channel again when you come back', async () => {
    const t = await open('/channels/g1/c1', { height: 360 });
    const { ctx, page } = t;
    await page.waitForSelector('#m1');
    assert.deepEqual(await classes(page), ['chat-lock']);
    await page.locator('button.who').click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
    await page.waitForSelector('main.settings');
    assert.deepEqual(await classes(page), [], 'the lock goes when the chat is left');
    await page.evaluate(() => scrollTo(0, 200));
    assert.ok((await page.evaluate(() => scrollY)) > 0, 'Settings scrolls');
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).overflowY), 'hidden');
    await page.goBack();
    await page.waitForSelector('#m1');
    assert.deepEqual(await classes(page), ['chat-lock']);
    assert.deepEqual(await overflow(page), { extra: 0, bodyExtra: 0, scrollY: 0 });
    await ctx.close();
  });

  it('does not lock a page that is opened directly', async () => {
    for (const path of ['/settings', '/donate', '/terms']) {
      const { ctx, page } = await open(path, { height: 300 });
      await page.waitForSelector('main');
      assert.deepEqual(await classes(page), [], path);
      assert.ok((await page.evaluate(() => document.documentElement.scrollHeight)) > 300, `${path} is taller than the window and scrolls`);
      await ctx.close();
    }
  });
});

describe('sessions', () => {
  /** a context on the fake server's site, signed in through the form, with a page clock a test can push forward */
  async function session(o: { signedIn?: boolean; legacy?: boolean; init?: string } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    const page = await ctx.newPage();
    const sock = await mockServer(ctx, page);
    auth.legacy = !!o.legacy;
    await ctx.addInitScript(`localStorage.setItem('theme','dark');localStorage.setItem('server','${API}');` + SKEW + (o.init ?? ''));
    if (o.signedIn !== false) await signIn(page, BASE);
    return { ctx, page, sock };
  }
  const goChat = async (page: Page, path = '/channels/g1/c1') => {
    await page.goto(BASE + path);
    await page.waitForSelector('#m1');
  };
  const dump = (page: Page) =>
    page.evaluate(`(async () => ({
      cookie: document.cookie,
      local: JSON.stringify(Object.assign({}, localStorage)),
      session: JSON.stringify(Object.assign({}, sessionStorage)),
      idb: JSON.stringify(await indexedDB.databases()),
    }))()`) as Promise<{ cookie: string; local: string; session: string; idb: string }>;

  it('signs in with an HttpOnly cookie and keeps no token in any storage', async () => {
    const { ctx, page, sock } = await session();
    await goChat(page);
    await until(() => sock.frames.some((f) => f.op === 7));
    const d = await dump(page);
    assert.equal(d.cookie, '', 'the refresh cookie is HttpOnly: scripts cannot see it');
    for (const text of [d.local, d.session, d.idb]) assert.doesNotMatch(text, /acc\d|rt\d|legacy-tok/, 'no token in storage');
    assert.equal(JSON.parse(d.local)['delta.session'], API, 'only the server is remembered, so a reload knows to ask');
    assert.equal(auth.csrfMisses, 0, 'every cookie request carried the CSRF header');
    await ctx.close();
  });

  it('a reload restores the session from the cookie', async () => {
    const { ctx, page, sock } = await session();
    await goChat(page);
    const before = auth.refreshes;
    sock.frames.length = 0;
    await page.reload();
    await page.waitForSelector('#m1');
    await until(() => sock.frames.some((f) => f.op === 7));
    assert.equal(auth.refreshes, before + 1);
    assert.equal(sock.frames.find((f) => f.op === 7)!.d.token, auth.last());
    await ctx.close();
  });

  it('refreshes before a request when the access token is about to expire', async () => {
    const { ctx, page } = await session();
    await goChat(page);
    const before = auth.refreshes;
    await skew(page, 580_000); // 20 s left of 600: inside the 30 s margin
    await goClient(page, '/channels/g1/c2');
    await page.waitForURL(/c2$/);
    await until(() => auth.refreshes === before + 1);
    await page.waitForSelector('#m1');
    assert.equal(auth.refreshes, before + 1, 'one refresh, not one per request');
    await ctx.close();
  });

  it('refreshes once and replays a request the server refused with 401', async () => {
    const { ctx, page } = await session();
    await goChat(page);
    const before = auth.refreshes;
    auth.valid.clear(); // the server forgot the token, e.g. a rotated secret
    await skew(page, 11_000); // old enough that a refresh is worth trying
    await goClient(page, '/channels/g1/c2');
    await page.waitForURL(/c2$/);
    await page.waitForSelector('#m1');
    assert.equal(auth.refreshes, before + 1);
    assert.ok(auth.valid.has(auth.last()));
    assert.equal(await page.locator('#login').count(), 0, 'still signed in');
    await ctx.close();
  });

  it('a refresh the server refuses ends the session and shows the sign-in page', async () => {
    const { ctx, page } = await session();
    await goChat(page);
    auth.valid.clear();
    auth.refreshStatus = 401;
    await skew(page, 11_000);
    await goClient(page, '/channels/g1/c2');
    await page.waitForSelector('#login');
    assert.equal(await page.evaluate(`localStorage.getItem('delta.session')`), null, 'the reload hint is gone too');
    await ctx.close();
  });

  it('a refresh that fails for a passing reason keeps the session', async () => {
    const { ctx, page } = await session();
    await goChat(page);
    auth.valid.clear();
    auth.refreshStatus = 503;
    await skew(page, 11_000);
    await goClient(page, '/channels/g1/c2');
    await until(() => auth.refreshes > 0);
    assert.equal(await page.locator('#login').count(), 0, 'not signed out by an outage');
    assert.equal(await page.evaluate(`localStorage.getItem('delta.session')`), API);
    auth.refreshStatus = 0;
    await page.reload(); // the cookie still works once the server is back
    await page.waitForSelector('#m1');
    await ctx.close();
  });

  it('the socket gets a renewed token after close code 4001, once', async () => {
    const { ctx, page, sock } = await session();
    await goChat(page);
    await until(() => sock.frames.some((f) => f.op === 1));
    const before = auth.refreshes;
    auth.valid.clear();
    await skew(page, 11_000);
    sock.conns[0].close({ code: 4001, reason: 'bad token' });
    await until(() => sock.conns.length === 2 && sock.frames.filter((f) => f.op === 7).length === 2);
    assert.equal(auth.refreshes, before + 1);
    assert.equal(sock.frames.filter((f) => f.op === 7)[1].d.token, auth.last(), 'the new socket identifies with the renewed token');
    await ctx.close();
  });

  it('signing out tells the server, drops the cookie and the reload hint, and shows sign-in', async () => {
    const { ctx, page } = await session();
    await goChat(page);
    await goClient(page, '/auth/logout');
    await page.waitForSelector('#login');
    assert.equal(auth.logouts, 1);
    assert.equal(auth.rt, null);
    assert.equal(await page.evaluate(`localStorage.getItem('delta.session')`), null);
    await page.goto(BASE + '/channels/g1/c1');
    await page.waitForSelector('#login'); // nothing restores it
    await ctx.close();
  });

  it('settings lists the sessions and ends another one', async () => {
    const { ctx, page } = await session();
    page.on('dialog', (d) => d.accept());
    await page.goto(BASE + '/settings');
    await page.waitForSelector('text=Delta on a phone');
    assert.match(await page.locator('.sessions li', { hasText: 'Delta e2e browser' }).innerText(), /this device/);
    await page.locator('.sessions li', { hasText: 'Delta on a phone' }).getByRole('button', { name: /Sign out/ }).click();
    await page.waitForFunction(() => !document.body.innerText.includes('Delta on a phone'));
    assert.deepEqual(auth.sessions.map((x) => x.id), ['s1']);
    await ctx.close();
  });

  it('a server without sessions still signs in with its one-year token, kept in memory only', async () => {
    const { ctx, page, sock } = await session({ legacy: true });
    await goClient(page, '/channels/g1/c1');
    await page.waitForSelector('#m1');
    await until(() => sock.frames.some((f) => f.op === 7));
    assert.equal(sock.frames.find((f) => f.op === 7)!.d.token, 'legacy-tok');
    assert.doesNotMatch((await dump(page)).local, /legacy-tok/);
    await ctx.close();
  });

  it('removes a token an older build left in localStorage or IndexedDB', async () => {
    const { ctx, page } = await session({
      signedIn: false,
      init: `localStorage.setItem('token','old-token'); indexedDB.open('delta-session', 1);`,
    });
    await page.goto(BASE + '/');
    await page.waitForFunction(`localStorage.getItem('token') === null`);
    await page.waitForFunction(`indexedDB.databases().then((l) => !l.some((d) => d.name === 'delta-session'))`);
    await ctx.close();
  });

  it('tells people on a server of another site that signing in lasts until a reload', async () => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await mockServer(ctx, page);
    await page.goto(BASE + '/'); // no server chosen: the default, api.deltaapp.net, is another site
    assert.match(await page.locator('[data-testid=reload-note]').innerText(), /until you reload/);
    await page.evaluate(`localStorage.setItem('server','${API}')`);
    await page.reload();
    await page.waitForSelector('#login');
    assert.equal(await page.locator('[data-testid=reload-note]').count(), 0, 'a server on this site keeps you signed in');
    await ctx.close();
  });
});

describe('user menu', () => {
  const menuItems = async (page: Page, author: string) => {
    await page.locator(`div[id^="m"]:has-text("${author}") [data-user-target]`).first().click({ button: 'right' });
    await page.waitForSelector('[role=menuitem]');
    return page.locator('[role=menuitem]').allInnerTexts();
  };
  it('offers Delete user for a regular user', async () => {
    const { ctx, page } = await openChat();
    assert.ok((await menuItems(page, 'Morning')).some((t) => /Delete user/.test(t)));
    await ctx.close();
  });
  it('hides Delete user for another staff account', async () => {
    const { ctx, page } = await openChat();
    const items = await menuItems(page, 'Verified the signature');
    assert.ok(items.some((t) => /Copy handle/.test(t)), 'menu opened');
    assert.ok(!items.some((t) => /Delete user/.test(t)));
    await ctx.close();
  });
});

describe('settings', () => {
  const bodyVar = (page: Page, name: string) => page.evaluate((n) => document.body.style.getPropertyValue(n), name);
  const pick = (page: Page, label: string, hex: string) =>
    page.locator(`.swatch:has-text("${label}") input`).evaluate((el, v) => {
      const i = el as HTMLInputElement; i.value = v as string; i.dispatchEvent(new Event('input', { bubbles: true }));
    }, hex);

  it('applies custom colours in the light theme (they used to lose to the light variables)', async () => {
    const { ctx, page } = await open('/settings', { theme: 'light' });
    await page.waitForSelector('.swatch');
    await pick(page, 'Background', '#fdf6e3');
    const painted = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(painted, 'rgb(253, 246, 227)');
    await pick(page, 'Accent', '#0057b8');
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--accent').trim()), '#0057b8');
    await ctx.close();
  });

  it('keeps each theme’s colours apart and survives a reload', async () => {
    const { ctx, page } = await open('/settings', { theme: 'light' });
    await page.waitForSelector('.swatch');
    await pick(page, 'Background', '#fdf6e3');
    await page.reload();
    await page.waitForSelector('.swatch');
    assert.equal(await bodyVar(page, '--background-color'), '#fdf6e3');
    await page.locator('label.choice:has-text("Dark")').click();
    assert.equal(await bodyVar(page, '--background-color'), '', 'dark theme is untouched');
    await page.locator('label.choice:has-text("Light")').click();
    assert.equal(await bodyVar(page, '--background-color'), '#fdf6e3');
    await ctx.close();
  });

  it('warns about unreadable text and resets', async () => {
    const { ctx, page } = await open('/settings', { theme: 'dark' });
    await page.waitForSelector('.swatch');
    await pick(page, 'Text', '#15161b');
    await page.waitForSelector('.note');
    assert.match(await page.locator('.note').innerText(), /hard to read/);
    await page.getByRole('button', { name: 'Reset dark colours' }).click();
    assert.equal(await page.locator('.note').count(), 0);
    assert.equal(await bodyVar(page, '--text-color'), '');
    await ctx.close();
  });

  it('opens straight away, without the loading skeleton', async () => {
    const { ctx, page } = await open('/settings');
    await page.waitForSelector('main.settings');
    assert.equal(await page.locator('.sk').count(), 0);
    await ctx.close();
  });
});

describe('donate page', () => {
  it('shows the Delta link and, lazily, the host link', async () => {
    const { ctx, page } = await open('/donate', { server: { donate: { name: 'Chat Co', url: 'https://ko-fi.com/chatco' } } });
    await page.waitForSelector('a[href="https://deltaapp.net/donate"]');
    await page.waitForSelector('a[href="https://ko-fi.com/chatco"]');
    assert.match(await page.locator('a[href="https://ko-fi.com/chatco"]').innerText(), /Chat Co/);
    await ctx.close();
  });
  it('shows only the Delta link when the server has no /donate', async () => {
    const { ctx, page } = await open('/donate');
    await page.waitForSelector('a[href="https://deltaapp.net/donate"]');
    await page.waitForTimeout(500);
    assert.equal(await page.locator('a[href^="https://ko-fi.com"]').count(), 0);
    await ctx.close();
  });
});
