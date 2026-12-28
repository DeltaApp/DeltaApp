// Encrypted direct messages in the browser. The Signal provider is a fake (the real one is Rust inside
// Tauri); everything else is the real app: screens, service, API client and socket handling.
import { after, before, describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { preview, type PreviewServer } from 'vite';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from './browser.mts';
import { API, contract, directMessage, dmLog, frame, mockServer, setPage } from './mock.mts';
import { goClient, signIn } from './signin.mts';
import { b64dec, b64enc } from '../../src/lib/dm/b64.ts';
import { open as openPayload, seal, wrapBody } from '../../src/lib/dm/payload.ts';

const PORT = 4174;
const BASE = `http://localhost:${PORT}`;
setPage(BASE);
let server: PreviewServer;
let browser: Browser;
before(async () => {
  server = await preview({ preview: { port: PORT, strictPort: true, open: false } });
  browser = await launchBrowser();
});
afterEach(() => {
  dmLog.history = undefined;
  dmLog.alone = dmLog.hang = undefined;
  dmLog.asked.length = 0;
  // everything the app sent to the fake server, and everything it answered, followed docs/openapi.yaml
  assert.deepEqual(contract.splice(0), []);
});
after(async () => {
  await browser?.close();
  await server?.close();
});

/** A stand-in for the Rust provider: the same interface, "encryption" is a passthrough. */
const FAKE = `
  const store = (k) => ({ get: () => localStorage.getItem('fake:' + k), set: (v) => localStorage.setItem('fake:' + k, v) });
  const enc = (u8) => btoa(String.fromCharCode(...u8));
  const dec = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  window.__deltaTestCrypto = {
    available: true,
    async open() { return store('registered').get() === '1'; },
    async register() { store('registered').set('1'); return { registrationId: 1, identityKey: 'ik', signedPreKey: { id: 1, publicKey: 'a', signature: 'b' }, kyberPreKey: { id: 2, publicKey: 'a', signature: 'b' }, oneTimePreKeys: [{ id: 3, publicKey: 'o' }] }; },
    async replenish() { return { oneTimePreKeys: [] }; },
    async rotateSigned() { return { signedPreKey: { id: 9, publicKey: 'a', signature: 'b' }, kyberPreKey: { id: 10, publicKey: 'a', signature: 'b' } }; },
    async hasSession() { return !window.__pin; },
    async processBundle() {},
    async encrypt(u, d, plain) { return { type: 1, body: enc(plain) }; },
    async decrypt(u, d, t, body, message) { return body; },
    async identityOf() { return window.__pin ?? null; },
    async trustIdentity() { window.__pin = null; },
    async forgetDevice() {},
    async forgetRead() {},
    async vaultGet(n) { return localStorage.getItem('fakevault:' + n); },
    async vaultPut(n, v) { localStorage.setItem('fakevault:' + n, v); },
    async vaultDelete(n) { localStorage.removeItem('fakevault:' + n); },
    async wipe() { Object.keys(localStorage).filter((k) => k.startsWith('fake')).forEach((k) => localStorage.removeItem(k)); },
  };`;

async function open(
  path: string,
  o: { app?: boolean; width?: number; height?: number; init?: string } = {},
) {
  const app = o.app ?? true;
  const ctx = await browser.newContext({
    viewport: { width: o.width ?? 1000, height: o.height ?? 700 },
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  dmLog.sends.length = 0;
  dmLog.registered.length = 0;
  dmLog.failNext = 0;
  const sock = await mockServer(ctx, page, { dm: true });
  await ctx.addInitScript(
    `localStorage.setItem('theme','dark');localStorage.setItem('server','${API}');` +
      (app ? FAKE : '') +
      (o.init ?? ''),
  );
  await signIn(page, BASE);
  // signing in already registers this device: a reload half way would leave that one behind and register another
  if (app) await page.waitForFunction(() => localStorage.getItem('dm-device:u1'));
  await page.goto(BASE + path);
  return { ctx, page, sock, errors };
}
const until = async (fn: () => boolean | Promise<boolean>, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('condition not met in time');
};
/** a message addressed to our device `dme`, from mira's device `dpeer` unless told otherwise */
async function sent(
  text: string,
  id: string,
  {
    from = 'u2',
    device = 'dpeer',
    minsAgo = 0,
  }: { from?: 'u1' | 'u2'; device?: string; minsAgo?: number } = {},
) {
  const sealed = await seal({ text });
  return {
    ...directMessage(id, from, minsAgo, b64enc(sealed.commitment)),
    ciphertext: { deviceId: 'dme', type: 1, body: wrapBody(device, sealed.bytes) },
  };
}
const incoming = async (...a: Parameters<typeof sent>) => frame(3, await sent(...a));
/** the log as a reader sees it: every row on one line, day separators left out */
const story = (page: Page) =>
  page.locator('.log li').evaluateAll((all) =>
    all.map((li) =>
      [...li.children]
        .filter((e) => e.getAttribute('role') !== 'separator')
        .map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim())
        .join(''),
    ),
  );

describe('encrypted direct messages', () => {
  it('registers this device once and identifies with it on the socket', async () => {
    const { ctx, page, sock, errors } = await open('/dm');
    await page.waitForSelector('a.conv');
    assert.equal(dmLog.registered.length, 1);
    assert.equal(dmLog.registered[0].name.length > 0, true);
    assert.ok(dmLog.registered[0].kyberPreKey && dmLog.registered[0].oneTimePreKeys.length);
    await until(() => sock.frames.some((f) => f.op === 7 && f.d.deviceId === 'dme'), 8000);
    await page.reload();
    await page.waitForSelector('a.conv');
    assert.equal(dmLog.registered.length, 1, 'a second visit does not register again');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('lists the conversation and opens it', async () => {
    const { ctx, page } = await open('/dm');
    await page.waitForSelector('a.conv');
    assert.match(await page.locator('a.conv').innerText(), /mira/);
    await page.locator('a.conv').click();
    await page.waitForSelector('textarea:not([disabled])');
    assert.match(await page.locator('.topbar h1').innerText(), /mira/);
    assert.match(await page.locator('.topbar').innerText(), /mira@delta[\s\S]*Encrypted/);
    assert.equal(
      await page.locator('a.conv[aria-current=page]').count(),
      1,
      'the open conversation is marked in the list',
    );
    assert.match(page.url(), /\/dm\/dm1/);
    await ctx.close();
  });

  it('sends one envelope per other device, a commitment, and shows the message', async () => {
    const { ctx, page } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await page.locator('textarea').fill('hello mira');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.body.innerText.includes('hello mira'));
    await until(() => dmLog.sends.length === 1); // the message shows at once, the request follows
    assert.equal(dmLog.sends.length, 1);
    const { device, body } = dmLog.sends[0];
    assert.equal(device, 'dme', 'X-Delta-Device is sent');
    assert.deepEqual(
      body.envelopes.map((e: any) => e.deviceId),
      ['dpeer'],
      'not to the sending device',
    );
    assert.equal(b64dec(body.commitment).length, 32);
    assert.equal(JSON.stringify(body).includes('hello mira'), false, 'no plaintext on the wire');
    // the peer's device can read it: the envelope is wrapped with our device id, then the payload
    const raw = b64dec(body.envelopes[0].body);
    assert.equal(raw[0], 1);
    assert.equal(new TextDecoder().decode(raw.subarray(2, 2 + raw[1])), 'dme');
    assert.equal(openPayload(raw.subarray(2 + raw[1])).text, 'hello mira');
    assert.equal(await page.locator('textarea').inputValue(), '', 'composer is cleared');
    await ctx.close();
  });

  it('shows a message pushed over the socket and announces it', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    sock.conns.at(-1)!.send(await incoming('hi from mira', 'mdm900'));
    await page.waitForFunction(() => document.body.innerText.includes('hi from mira'));
    const live = page.locator('[role=status][aria-live=polite]').first();
    await until(async () => (await live.innerText()).includes('mira: hi from mira'));
    // it is stored on this device: a reload shows it without the server holding any plaintext
    await page.reload();
    await page.waitForFunction(() => document.body.innerText.includes('hi from mira'));
    await ctx.close();
  });

  it('a spoiler that was opened stays open when the next message comes', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    sock.conns.at(-1)!.send(await incoming('it was ||the butler||', 'mdm905', { minsAgo: 1 }));
    await page.locator('.spoiler[role=button]').click();
    await page.locator('.spoiler.shown').waitFor();
    sock.conns.at(-1)!.send(await incoming('really?', 'mdm906'));
    await page.locator('.entry', { hasText: 'really?' }).waitFor();
    assert.equal(await page.locator('.spoiler.shown').innerText(), 'the butler');
    await ctx.close();
  });

  it('counts a message as unread while the list is showing, then clears it on open', async () => {
    const { ctx, page, sock } = await open('/dm');
    await page.waitForSelector('a.conv');
    await until(() => sock.conns.length > 0);
    sock.conns.at(-1)!.send(await incoming('are you there', 'mdm901'));
    await page.waitForSelector('a.conv .badge');
    assert.match(
      await page.locator('a.conv .badge').innerText(),
      /^1 unread\s+1$/,
      'the badge says the count, for screen readers too',
    );
    assert.match(
      await page.locator('a.conv .snip').innerText(),
      /are you there/,
      'the list previews the last message',
    );
    await page.locator('a.conv').click();
    await page.waitForFunction(() => document.body.innerText.includes('are you there'));
    await until(async () => (await page.locator('a.conv .badge').count()) === 0);
    await ctx.close();
  });

  it('keeps an unreadable message as a note instead of failing', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    sock.conns
      .at(-1)!
      .send(
        frame(3, {
          ...directMessage('mdm902', 'u2', 0),
          ciphertext: { deviceId: 'dme', type: 1, body: 'AAAA' },
        }),
      );
    await page.waitForFunction(() => document.body.innerText.includes('could not be decrypted'));
    await ctx.close();
  });

  it('offers Message in the user menu inside the app, and the device list in Settings', async () => {
    const { ctx, page } = await open('/channels/g1/c1');
    await page.waitForSelector('#m1');
    await page
      .locator('div[id^="m"]:has-text("Morning") [data-user-target]')
      .first()
      .click({ button: 'right' });
    await page.waitForSelector('[role=menuitem]');
    assert.ok(
      (await page.locator('[role=menuitem]').allInnerTexts()).some((t) =>
        /Message \(encrypted\)/.test(t),
      ),
    );
    await page.keyboard.press('Escape');
    await page.goto(BASE + '/settings');
    await page.waitForSelector('.devices li');
    assert.equal(await page.locator('.devices li').count(), 2);
    assert.match(await page.locator('.devices li').first().innerText(), /this device/);
    assert.match(
      await page.locator('.devices li').last().innerText(),
      /Added .*20\d\d.* · last seen .*20\d\d/,
    );
    await ctx.close();
  });

  it('follows the other person: a new name, and that their account was deleted', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    const change = (username: string, deleted = false) =>
      sock.conns
        .at(-1)!
        .send(
          frame(12, {
            id: 'u2',
            username,
            avatar: '',
            roles: 0,
            disabled: false,
            deleted,
            bot: false,
            system: deleted,
          }),
        );
    await until(async () => (change('zoe'), /zoe/.test(await page.locator('a.conv').innerText())));
    assert.match(await page.locator('.topbar h1').innerText(), /zoe/);
    change('deleted', true);
    await page.getByText('This person deleted their account').waitFor();
    assert.equal(await page.locator('textarea').count(), 0);
    assert.match(await page.locator('a.conv').innerText(), /Deleted user/, 'as after a reload');
    await ctx.close();
  });

  it('is switched off on the web: a notice, no registration, no menu item, no device list', async () => {
    const { ctx, page } = await open('/dm', { app: false });
    await page.waitForSelector('.notice');
    assert.match(await page.locator('.notice').innerText(), /need the Delta app/i);
    assert.equal(dmLog.registered.length, 0);
    const says = () => page.locator('body').innerText();
    assert.doesNotMatch(await says(), /Pick a conversation|Right-click/);
    // the list is closed, or there is only the list, or a chat is open: the notice is there, once
    await page.getByRole('button', { name: 'Hide channels' }).click();
    await until(async () => (await page.locator('.notice:visible').count()) === 1);
    await page.setViewportSize({ width: 390, height: 800 });
    await until(async () => (await page.locator('.notice:visible').count()) === 1);
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.goto(BASE + '/dm/dm1?with=u2');
    await until(async () => (await page.locator('.notice:visible').count()) === 1);
    assert.equal(await page.locator('textarea').count(), 0, 'nothing to write with');
    assert.doesNotMatch(await says(), /start of your conversation/);
    await page.goto(BASE + '/channels/g1/c1');
    await page.waitForSelector('#m1');
    await page
      .locator('div[id^="m"]:has-text("Morning") [data-user-target]')
      .first()
      .click({ button: 'right' });
    await page.waitForSelector('[role=menuitem]');
    assert.ok(
      !(await page.locator('[role=menuitem]').allInnerTexts()).some((t) =>
        /Message \(encrypted\)/.test(t),
      ),
    );
    await page.goto(BASE + '/settings');
    await page.waitForSelector('main');
    assert.equal(await page.locator('.devices').count(), 0);
    await ctx.close();
  });
  it('puts both sides in one column, like a server channel, and groups a run', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    sock.conns.at(-1)!.send(await incoming('first from mira', 'mdm910', { minsAgo: 4 }));
    sock.conns.at(-1)!.send(await incoming('second from mira', 'mdm911', { minsAgo: 3 }));
    await page.waitForFunction(() => document.body.innerText.includes('second from mira'));
    await page.locator('textarea').fill('mine');
    await page.keyboard.press('Enter');
    await until(() => dmLog.sends.length === 1);
    await until(async () => (await page.locator('.entry[data-state=sent]').count()) === 3);
    const x = async (t: string) =>
      (await page.locator('.entry .content', { hasText: t }).boundingBox())!.x;
    assert.equal(await x('mine'), await x('first from mira'), 'both sides start at the same edge');
    assert.equal(await x('second from mira'), await x('first from mira'));
    assert.deepEqual(
      await page.locator('.entry .name').allInnerTexts(),
      ['mira', 'noro'],
      'two runs: theirs, then mine, each with its author',
    );
    assert.equal(await page.locator('.entry img.avatar').count(), 2);
    // the rest of a run keeps its time in the lane, for hover
    const stamp = page.locator('.entry', { hasText: 'second from mira' }).locator('.lane time');
    const color = () => stamp.evaluate((e) => getComputedStyle(e).color);
    assert.equal(await color(), 'rgba(0, 0, 0, 0)');
    await stamp.hover();
    await until(async () => (await color()) !== 'rgba(0, 0, 0, 0)');
    const row = async () =>
      page
        .locator('.entry')
        .first()
        .evaluate((e) => {
          const c = getComputedStyle(e);
          const t = getComputedStyle(e.querySelector('.content')!);
          return [
            c.padding,
            c.margin,
            c.gridTemplateColumns.split(' ')[0],
            t.fontSize,
            t.lineHeight,
            t.color,
            e.querySelector('.content')!.getBoundingClientRect().x,
          ];
        });
    const here = await row();
    await goClient(page, '/channels/g1/c1');
    await page.waitForSelector('#m1');
    assert.deepEqual(here, await row(), 'the same row as in a channel');
    await ctx.close();
  });

  it('keeps Enter for sending and Shift+Enter for a new line, and grows the box', async () => {
    const { ctx, page } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    const ta = page.locator('textarea');
    const h0 = (await ta.boundingBox())!.height;
    await ta.fill('one');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('two');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('three');
    assert.equal(await page.locator('.entry').count(), 0, 'Shift+Enter does not send');
    assert.equal(await page.getByText('Sending…').count(), 0);
    assert.ok((await ta.boundingBox())!.height > h0, 'the box grew');
    await ta.fill('x'.repeat(3700));
    assert.match(await page.locator('.count').innerText(), /3700\/4000/);
    await ctx.close();
  });

  it('gives up on a server that never answers, so the messages after it are sent', async () => {
    // half a minute, a hundred times faster
    const { ctx, page } = await open('/dm/dm1?with=u2', {
      init: `{ const t = AbortSignal.timeout.bind(AbortSignal); AbortSignal.timeout = (ms) => t(ms / 100); }`,
    });
    await page.waitForSelector('textarea:not([disabled])');
    dmLog.hang = true;
    await page.locator('textarea').fill('into the void');
    await page.keyboard.press('Enter');
    await until(() => dmLog.sends.length === 1);
    dmLog.hang = undefined;
    await page.locator('textarea').fill('after it');
    await page.keyboard.press('Enter');
    await page.getByText('Not sent').waitFor();
    await until(() => dmLog.sends.length === 2);
    await until(async () => (await page.getByText('Sending…').count()) === 0);
    assert.equal(await page.getByText('Not sent').count(), 1);
    await ctx.close();
  });

  it('does not offer to send again what was sent and deleted since', async () => {
    const { ctx, page } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    dmLog.failNext = 1;
    await page.locator('textarea').fill('gone by now');
    await page.keyboard.press('Enter');
    await page.getByText('Not sent').waitFor();
    const said = 'This message was already sent, and was deleted since.';
    await page.route(/\/direct\/dm1\/messages$/, (r) =>
      r.request().method() === 'POST'
        ? r.fulfill({
            status: 410,
            headers: {
              'access-control-allow-origin': BASE,
              'access-control-allow-credentials': 'true',
            },
            contentType: 'application/json',
            body: JSON.stringify({ message: said }),
          })
        : r.fallback(),
    );
    await page.getByRole('button', { name: 'Retry' }).click();
    await page.getByText(said).waitFor();
    assert.equal(await page.getByText('Not sent').count(), 0);
    await ctx.close();
  });

  it('shows a message as Sending, keeps the text when it fails, and sends it on Retry', async () => {
    const { ctx, page } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    dmLog.failNext = 1;
    await page.locator('textarea').fill('will not arrive at first');
    await page.keyboard.press('Enter');
    await page.getByText('Not sent').waitFor();
    assert.ok(
      (await page.locator('.entry[data-state=failed]').innerText()).includes(
        'will not arrive at first',
      ),
      'the text is kept',
    );
    assert.match(await page.locator('[role=alert]').innerText(), /hiccuped/);
    assert.equal(dmLog.sends.length, 0);
    await page.getByRole('button', { name: 'Retry' }).click();
    await until(() => dmLog.sends.length === 1);
    await until(async () => (await page.getByText('Not sent').count()) === 0);
    assert.ok(
      (await page.locator('.entry[data-state=sent]').innerText()).includes(
        'will not arrive at first',
      ),
    );
    // and a failed message can be thrown away
    dmLog.failNext = 1;
    await page.locator('textarea').fill('throw me away');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Discard' }).click();
    await until(async () => (await page.getByText('throw me away').count()) === 0);
    await ctx.close();
  });

  it('pins to the bottom, and offers New messages when the reader has scrolled up', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2', { height: 520 });
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    for (let i = 0; i < 24; i++)
      sock.conns.at(-1)!.send(await incoming(`filler line ${i}`, `mdm${920 + i}`));
    await page.waitForFunction(() => document.body.innerText.includes('filler line 23'));
    const atEnd = () =>
      page.locator('.log').evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 4);
    await until(atEnd);
    assert.equal(await page.locator('.pill').count(), 0);
    // the page hears of it a moment later than the position changes
    await page.locator('.log').evaluate(
      (el) =>
        new Promise((heard) => {
          el.addEventListener('scroll', heard, { once: true });
          el.scrollTo({ top: 0 });
        }),
    );
    assert.equal(await atEnd(), false);
    sock.conns.at(-1)!.send(await incoming('arrived while reading', 'mdm950'));
    await page.locator('.pill').waitFor();
    assert.equal(
      await page.locator('.log').evaluate((el) => el.scrollTop < 50),
      true,
      'the reader was not moved',
    );
    await page.locator('.pill').click();
    await until(atEnd);
    assert.equal(await page.locator('.pill').count(), 0);
    await ctx.close();
  });

  it('on a narrow screen shows one pane at a time, with a way back', async () => {
    const { ctx, page } = await open('/dm', { width: 390, height: 800 });
    await page.waitForSelector('a.conv');
    assert.equal(await page.locator('.screen').isVisible(), false, 'only the list at /dm');
    await page.locator('a.conv').click();
    await page.waitForSelector('textarea:not([disabled])');
    const right = async () => {
      const b = await page.locator('a.conv').first().boundingBox();
      return b ? b.x + b.width : 0;
    };
    await until(async () => (await right()) <= 0); // the list is out of the window, only the chat is left at /dm/<id>
    const bar = (await page.locator('.topbar').boundingBox())!;
    const chip = (await page.getByText('Encrypted', { exact: true }).boundingBox())!;
    assert.ok(chip.x + chip.width <= bar.x + bar.width, 'the bar fits');
    await page.getByRole('link', { name: 'Back to messages' }).click();
    await page.waitForURL(/\/dm$/);
    assert.equal(await page.locator('.screen').isVisible(), false);
    assert.ok((await right()) > 300, 'the list is back');
    await ctx.close();
  });

  it('locks the page scroll in direct messages, not on the other pages', async () => {
    const locked = (page: Page) =>
      page.evaluate(() => document.documentElement.classList.contains('chat-lock'));
    const fits = (page: Page) =>
      page.evaluate(
        () =>
          document.documentElement.scrollHeight <= innerHeight &&
          getComputedStyle(document.body).overflowY === 'hidden',
      );
    const { ctx, page } = await open('/dm', { height: 420 });
    await page.waitForSelector('a.conv');
    assert.equal(await locked(page), true, 'locked on the list');
    assert.equal(await fits(page), true);
    await page.locator('a.conv').click();
    await page.waitForSelector('textarea:not([disabled])');
    assert.equal(await locked(page), true, 'still locked in a chat');
    assert.equal(await fits(page), true);
    // leave inside the app: the lock goes away without a reload
    await page.getByRole('button', { name: 'noro' }).click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
    await until(async () => !(await locked(page)));
    await ctx.close();

    // other pages keep scrolling
    const other = await open('/settings', { height: 360 });
    await other.page.waitForSelector('main');
    assert.equal(await locked(other.page), false);
    assert.notEqual(
      await other.page.evaluate(() => getComputedStyle(document.body).overflowY),
      'hidden',
    );
    await other.page.evaluate(() => scrollTo(0, 200));
    assert.ok((await other.page.evaluate(() => scrollY)) > 0, 'settings still scrolls');
    await other.ctx.close();
  });
  it('shows every message of a burst, not only the last one', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    // built first, then sent back to back, so that they are all handled within one tick of the page
    const burst = await Promise.all(
      ['burst one', 'burst two', 'burst three', 'burst four'].map((t, i) =>
        incoming(t, `mdm98${i}`),
      ),
    );
    for (const f of burst) sock.conns.at(-1)!.send(f);
    await until(async () => (await page.getByText('burst four').count()) > 0);
    for (const t of ['burst one', 'burst two', 'burst three', 'burst four'])
      assert.equal(
        await page.locator('.log').getByText(t, { exact: true }).count(),
        1,
        `${t} is on screen`,
      );
    await ctx.close();
  });

  it('keeps the composer above a soft keyboard that only shrinks the visual viewport (iOS)', async () => {
    // Safari does not resize the layout, only `visualViewport` shrinks: a stand-in with the same events, there from the start
    const init = `(() => {
      const vv = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, width: innerWidth });
      Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
      window.__vv = vv;
    })();`;
    const { ctx, page } = await open('/dm/dm1?with=u2', { width: 390, height: 780, init });
    await page.waitForSelector('textarea:not([disabled])');
    const geometry = () =>
      page.evaluate(`(() => ({
      app: document.documentElement.style.getPropertyValue('--app-h'),
      box: document.querySelector('.shell').getBoundingClientRect().height,
      composerBottom: document.querySelector('textarea').getBoundingClientRect().bottom,
      extra: document.body.scrollHeight - document.body.clientHeight,
    }))()`) as Promise<{ app: string; box: number; composerBottom: number; extra: number }>;
    assert.equal((await geometry()).app, '', 'no keyboard: 100dvh');

    await page.evaluate(
      `(() => { __vv.height = 430; __vv.dispatchEvent(new Event('resize')); })()`,
    );
    const open_ = await geometry();
    assert.equal(open_.app, '430px');
    assert.equal(Math.round(open_.box), 430, 'the screen is as tall as the visible part');
    assert.ok(
      open_.composerBottom <= 430,
      `the box (${open_.composerBottom}) is above the keyboard (430)`,
    );
    assert.equal(open_.extra, 0, 'the page still does not scroll');

    await page.evaluate(
      `(() => { __vv.height = innerHeight; __vv.dispatchEvent(new Event('resize')); })()`,
    );
    assert.equal((await geometry()).app, '', 'keyboard closed: back to 100dvh');
    await ctx.close();
  });

  it('measures the message box again when the window changes width', async () => {
    const { ctx, page } = await open('/dm/dm1?with=u2', { width: 1100, height: 700 });
    await page.waitForSelector('textarea:not([disabled])');
    const text =
      'a fairly long line of text that is one row in a wide window but wraps in a narrow one '.repeat(
        2,
      );
    await page.locator('textarea').fill(text);
    const h = () =>
      page.locator('textarea').evaluate((e: HTMLElement) => e.getBoundingClientRect().height);
    const wide = await h();
    await page.setViewportSize({ width: 390, height: 700 });
    await until(async () => (await h()) > wide + 10);
    await page.setViewportSize({ width: 1100, height: 700 });
    await until(async () => Math.abs((await h()) - wide) < 4);
    await ctx.close();
  });

  it('sends every message that a changed key refused, oldest first, after one Accept', async () => {
    const { ctx, page } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await page.evaluate(() => ((window as any).__pin = 'ik-the-old-one'));
    let n = 0;
    for (const t of ['first', 'second', 'third']) {
      await page.locator('textarea').fill(t);
      await page.keyboard.press('Enter');
      n++;
      await until(async () => (await page.getByText('Not sent').count()) === n);
    }
    await page.getByRole('alertdialog').waitFor();
    assert.equal(dmLog.sends.length, 0, 'nothing went out under the old key');
    await page.getByRole('button', { name: 'Accept and send' }).click();
    await until(() => dmLog.sends.length === 3);
    const texts = dmLog.sends.map(({ body }) => {
      const raw = b64dec(body.envelopes[0].body);
      return openPayload(raw.subarray(2 + raw[1])).text;
    });
    assert.deepEqual(texts, ['first', 'second', 'third'], 'sent in the order they were written');
    await until(async () => (await page.getByText('Not sent').count()) === 0);
    await ctx.close();
  });

  it('keeps a failed message and a half-written one when you leave the chat and come back', async () => {
    const { ctx, page } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    dmLog.failNext = 1;
    await page.locator('textarea').fill('this one failed');
    await page.keyboard.press('Enter');
    await page.getByText('Not sent').waitFor();
    await page.locator('textarea').fill('half a thought');
    await page.getByRole('link', { name: 'Delta HQ' }).click();
    await page.waitForSelector('#m1');
    await page.goBack();
    await page.waitForSelector('textarea:not([disabled])');
    assert.ok(
      (await page.locator('.entry[data-state=failed]').innerText()).includes('this one failed'),
      'the failed message is still there',
    );
    assert.equal(
      await page.locator('textarea').inputValue(),
      'half a thought',
      'and so is the draft',
    );
    await page.getByRole('button', { name: /^Retry sending/ }).click();
    await until(() => dmLog.sends.length === 1);
    await ctx.close();
  });

  it('says where messages are missing when too many came while it was closed, and loads them there', async () => {
    const old = (n: number) => sent(`number ${n}`, `mdm-h${n}`, { minsAgo: 100 - n });
    const all = [await old(1)];
    // pages of one message, so that ten pages are not enough
    dmLog.history = (before) => {
      const at = before ? all.findIndex((m) => m.id === before) : all.length;
      return { messages: all.slice(at - 1, at), hasMore: at > 1 };
    };
    const { ctx, page, sock } = await open('/dm/dm1?with=u2');
    const seen = async () =>
      (await page.locator('.entry .content').allInnerTexts()).map((t) =>
        Number(t.match(/number (\d+)/)![1]),
      );
    await until(async () => (await seen()).length === 1);
    for (let n = 2; n <= 13; n++) all.push(await old(n));
    sock.conns.at(-1)!.close({ code: 1006, reason: 'drop' });
    await until(async () => (await seen()).length === 11, 10_000);
    assert.deepEqual(await seen(), [1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    const button = page.getByRole('button', { name: 'Load the messages missing here' });
    const li = page.locator('li', { has: button });
    assert.match(await li.innerText(), /number 4/, 'it stands in the hole');
    await button.click();
    await until(async () => (await seen()).length === 12);
    await button.click();
    await until(async () => (await seen()).length === 13);
    assert.deepEqual(await seen(), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    assert.equal(
      await page.getByRole('button', { name: /^Load/ }).count(),
      1,
      'message 1 is what the next page has to reach',
    );
    await button.click();
    await until(async () => (await page.getByRole('button', { name: /^Load/ }).count()) === 0);
    await ctx.close();
  });

  it('shows a conversation with a deleted account as such, to read only', async () => {
    dmLog.alone = true;
    const { ctx, page } = await open('/dm');
    await page.waitForSelector('a.conv');
    assert.match(await page.locator('a.conv').innerText(), /Deleted user/);
    await page.locator('a.conv').click();
    await page.getByText('This person deleted their account').waitFor();
    assert.match(await page.locator('.topbar h1').innerText(), /Deleted user/);
    assert.equal(await page.locator('textarea').count(), 0);
    await ctx.close();
  });

  it('says so when the address is not one of my conversations', async () => {
    const { ctx, page } = await open('/dm/dm404?with=u3');
    await page.getByText('This conversation does not exist, or you are not in it.').waitFor();
    const says = await page.locator('body').innerText();
    assert.doesNotMatch(says, /start of|Unauthorized|Not Found/);
    assert.equal(await page.locator('.topbar h1').innerText(), 'Direct message');
    assert.equal(await page.locator('textarea').count(), 0);
    await ctx.close();
  });

  it('finds a message again that was on its way when the app was closed, or offers to send it', async () => {
    const { ctx, page } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    dmLog.hang = true;
    for (const t of ['the server has this', 'this one waits']) {
      await page.locator('textarea').fill(t);
      await page.keyboard.press('Enter');
    }
    await until(() => dmLog.sends.length === 1);
    dmLog.hang = undefined;
    dmLog.history = () => ({
      messages: [directMessage('mdm-found', 'u1', 0, dmLog.sends[0].body.commitment)],
      hasMore: false,
    });
    await page.reload();
    await page.locator('.entry[data-state=sent]', { hasText: 'the server has this' }).waitFor();
    await page.locator('.entry[data-state=failed]', { hasText: 'this one waits' }).waitFor();
    assert.equal(await page.locator('.entry').count(), 2);
    assert.equal(dmLog.sends.length, 1, 'nothing goes out by itself');
    await page.getByRole('button', { name: /^Retry/ }).click();
    await until(() => dmLog.sends.length === 2);
    await until(async () => (await page.locator('.entry[data-state=sent]').count()) === 2);
    await page.reload();
    await page.locator('.entry').nth(1).waitFor();
    assert.equal(await page.locator('.entry[data-state=failed]').count(), 0);
    await ctx.close();
  });

  it('shows what was sent while the app was closed in the list, without opening the chat', async () => {
    const slept = await sent('while you slept', 'mdm-slept', { minsAgo: 3 });
    dmLog.history = () => ({ messages: [slept], hasMore: false });
    const { ctx, page } = await open('/dm');
    await page.locator('a.conv .badge').waitFor();
    assert.match(await page.locator('a.conv .badge').innerText(), /^1 unread/);
    assert.equal(await page.locator('a.conv .snip').innerText(), 'while you slept');
    await page.reload();
    await page.locator('a.conv .badge').waitFor();
    await page.waitForTimeout(500);
    assert.match(await page.locator('a.conv .badge').innerText(), /^1 unread/, 'counted once');
    await ctx.close();
  });

  it('leaves a reader of older messages where they are, and follows for one at the end', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2', { height: 520 });
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    for (let i = 0; i < 40; i++)
      sock.conns.at(-1)!.send(await incoming(`filler line ${i}`, `mdm${100 + i}`));
    await page.waitForFunction(() => document.body.innerText.includes('filler line 39'));
    const log = page.locator('.log');
    const left = () => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    const top = () => log.evaluate((el) => el.scrollTop);
    await until(async () => (await left()) < 4);
    // at the end: a message taller than the log, a growing box, a smaller window
    sock.conns.at(-1)!.send(await incoming('tall\n'.repeat(40), 'mdm150'));
    await until(async () => (await page.getByText('tall').count()) > 0 && (await left()) < 4);
    sock.conns.at(-1)!.send(await incoming('tall again\n'.repeat(40), 'mdm151'));
    await until(async () => (await page.getByText('tall again').count()) > 0 && (await left()) < 4);
    await page.locator('textarea').fill('a\n'.repeat(6));
    await until(async () => (await left()) < 4);
    await page.setViewportSize({ width: 1000, height: 400 });
    await until(async () => (await left()) < 4);
    await page.locator('textarea').fill('');
    // further up: none of it moves them
    await log.evaluate((el) => el.scrollTo({ top: 200 }));
    await until(async () => (await top()) === 200);
    const reading = async () =>
      Math.round((await page.locator('.entry', { hasText: 'filler line 12' }).boundingBox())!.y);
    const place = await reading();
    const still = async (what: string) => {
      await page.waitForTimeout(150);
      assert.ok(Math.abs((await reading()) - place) <= 1, what);
    };
    await page.locator('textarea').fill('a\n'.repeat(6));
    await still('the box grew');
    await page.setViewportSize({ width: 1000, height: 520 });
    await still('the window grew');
    sock.conns.at(-1)!.send(await incoming('arrived', 'mdm152'));
    await page.locator('.pill').waitFor();
    await still('a message came');
    dmLog.failNext = 1;
    await page.locator('textarea').fill('will fail');
    await page.keyboard.press('Enter');
    await until(async () => (await left()) < 4); // sending goes to the end first
    await log.evaluate((el) => el.scrollTo({ top: 200 }));
    await page.getByText('Not sent').waitFor();
    await still('a message failed');
    await page.getByRole('button', { name: /^Retry/ }).evaluate((b: HTMLElement) => b.click());
    await until(() => dmLog.sends.length === 1);
    await still('a message was sent after they went up');
    await ctx.close();
  });

  it('loads what was sent while the socket was down', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    const missed = await sent('while you were away', 'mdm-away');
    dmLog.history = () => ({ messages: [missed], hasMore: false });
    sock.conns.at(-1)!.close({ code: 1006, reason: 'drop' });
    await page.locator('section.log').getByText('while you were away').waitFor({ timeout: 8000 });
    assert.equal(
      await page.locator('a.conv .snip').innerText(),
      'while you were away',
      'the list shows it too',
    );
    await ctx.close();
  });

  it('loads the list of conversations again once the connection is back', async () => {
    const slept = await sent('while you slept', 'mdm-slept', { minsAgo: 3 });
    dmLog.history = () => ({ messages: [slept], hasMore: false });
    const { ctx, page, sock } = await open('/dm');
    await page.locator('a.conv .badge').waitFor();
    let down = true;
    await page.route(/\/v1\/direct$/, (r) => (down ? r.abort() : r.fallback()));
    sock.conns.length = 0;
    await page.reload();
    const alert = page.locator('.chats').getByRole('alert');
    await alert.getByText('Could not connect').waitFor();
    await until(() => sock.conns.length > 0);
    down = false;
    sock.conns.at(-1)!.close({ code: 1006, reason: 'drop' });
    await page.waitForSelector('a.conv', { timeout: 8000 });
    assert.equal(await alert.count(), 0);
    await until(async () => (await page.locator('a.conv .snip').innerText()) === 'while you slept');
    await ctx.close();
  });

  it('forgets a request for the list that was lost before the connection came back', async () => {
    const { ctx, page } = await open('/dm');
    await page.waitForSelector('a.conv');
    let lose: (() => Promise<void>) | undefined;
    await page.route(/\/v1\/direct$/, (r) => (lose ? r.fallback() : void (lose = () => r.abort())));
    await page.reload();
    // the socket opens while the first request still waits
    await page.waitForSelector('a.conv', { timeout: 8000 });
    await lose!();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.chats').getByRole('alert').count(), 0);
    assert.equal(await page.locator('a.conv').count(), 1);
    await ctx.close();
  });

  it('keeps the last message in view when the error line or the dialog opens under the log', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2', { height: 420 });
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    for (let i = 0; i < 14; i++)
      sock.conns.at(-1)!.send(await incoming(`filler ${i}`, `mdm${600 + i}`));
    await page.waitForFunction(() => document.body.innerText.includes('filler 13'));
    dmLog.failNext = 1;
    await page.locator('textarea').fill('the one that fails');
    await page.keyboard.press('Enter');
    await page.getByText('Not sent').waitFor();
    await page.locator('[role=alert]').waitFor();
    await until(async () => {
      const last = (await page.locator('.entry').last().boundingBox())!;
      const logBox = (await page.locator('section.log').boundingBox())!;
      return last.y + last.height <= logBox.y + logBox.height + 1;
    });
    await ctx.close();
  });

  it('removes the text of a deleted message from the conversation list', async () => {
    const { ctx, page, sock } = await open('/dm');
    await page.waitForSelector('a.conv');
    await until(() => sock.conns.length > 0);
    sock.conns.at(-1)!.send(await incoming('this will be retracted', 'mdm700'));
    await page.waitForFunction(() =>
      document.querySelector('a.conv .snip')?.textContent?.includes('this will be retracted'),
    );
    sock.conns.at(-1)!.send(frame(5, { id: 'mdm700', channelId: 'dm1' }));
    await until(
      async () =>
        !(await page.locator('a.conv .snip').innerText()).includes('this will be retracted'),
    );
    await ctx.close();
  });

  it('removes the text of a message that was deleted while the socket was down or the app closed', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    for (const [text, id] of [
      ['this one stays', 'mdm710'],
      ['sent by mistake', 'mdm711'],
      ['and this one too', 'mdm712'],
    ]) {
      sock.conns.at(-1)!.send(await incoming(text, id));
      await page.locator('.entry', { hasText: text }).waitFor();
    }
    dmLog.history = (before) => ({
      messages: [],
      hasMore: false,
      ...(before ? {} : { deleted: ['mdm711'] }),
    });
    sock.conns.at(-1)!.close({ code: 1006, reason: 'drop' });
    await page.getByText('sent by mistake').waitFor({ state: 'detached', timeout: 8000 });
    assert.deepEqual(
      (await story(page)).map((t) => /This message was deleted/.test(t)),
      [false, true, false],
    );
    assert.equal(await page.locator('a.conv .snip').innerText(), 'and this one too');

    dmLog.history = () => ({ messages: [], hasMore: false, deleted: ['mdm712', 'mdm711'] });
    await page.goto(`${BASE}/dm`);
    await until(async () => (await page.locator('a.conv .snip').innerText()) === 'this one stays');
    assert.doesNotMatch(
      await page.evaluate(() => JSON.stringify(localStorage)),
      /and this one too|sent by mistake/,
    );
    await ctx.close();
  });

  it('says in the log when someone starts using a new device', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2', { height: 420 });
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    const send = async (...a: Parameters<typeof incoming>) => {
      sock.conns.at(-1)!.send(await incoming(...a));
      await page.locator('.entry', { hasText: a[0] }).waitFor();
    };
    await send('from the old laptop', 'mdm800', { minsAgo: 9 });
    await send('from the new one', 'mdm801', { minsAgo: 8, device: 'dpeer2' });
    await send('and once more', 'mdm802', { minsAgo: 7, device: 'dpeer2' });
    await send('from my phone', 'mdm803', { minsAgo: 6, from: 'u1', device: 'dphone' });
    const time = /\d\d:\d\d/g;
    assert.deepEqual(
      (await story(page)).map((t) => t.replace(time, '-')),
      [
        'mira - from the old laptop',
        'mira started using a new device. If they did not add one, ask them in person or in a call.',
        'mira - from the new one', // the line ends the run: name and avatar again
        '- and once more',
        'A new device was added to your account. If that was not you, remove it and sign out every other device in Settings.',
        'noro - from my phone',
      ],
    );
    const line = page.locator('.device').first();
    assert.equal(await line.locator('img, button').count(), 0, 'no avatar, nothing to retry');
    assert.equal(await line.evaluate((e) => getComputedStyle(e).textAlign), 'center');
    assert.equal(
      await page.locator('a.conv .snip').innerText(),
      'You: from my phone',
      'the list previews messages only',
    );

    // it is no message: a reader further up is not told about "New messages" (nor for what I wrote myself)
    for (let i = 0; i < 12; i++) await send(`filler ${i}`, `mdm81${i}`, { minsAgo: 5 });
    await page.locator('.log').evaluate((el) => el.scrollTo({ top: 0 }));
    await send('from my tablet', 'mdm830', { minsAgo: 4, from: 'u1', device: 'dtablet' });
    assert.equal(await page.locator('.device').count(), 3);
    assert.equal(await page.locator('.pill').count(), 0);
    await page.locator('.device a').last().click();
    await page.waitForURL('**/settings');
    await ctx.close();
  });

  it('puts an emoji from the picker at the caret and sends :codes: as emoji', async () => {
    const { ctx, page } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    const ta = page.locator('textarea');
    await ta.fill('good  morning');
    for (let i = 0; i < ' morning'.length; i++) await page.keyboard.press('ArrowLeft');
    await page.getByRole('button', { name: 'Emoji' }).click();
    const picker = page.getByRole('dialog', { name: 'Emoji picker' });
    await picker.getByRole('searchbox').fill('rocket');
    await page.keyboard.press('Enter');
    assert.equal(dmLog.sends.length, 0, 'Enter in the search does not send');
    await picker.getByRole('button', { name: 'rocket', exact: true }).click();
    assert.equal(await ta.inputValue(), 'good 🚀 morning');
    await page.keyboard.type('!');
    assert.equal(await ta.inputValue(), 'good 🚀! morning', 'the caret is behind it');
    await page.keyboard.press('Escape');
    assert.equal(await picker.count(), 0);
    assert.equal(await ta.evaluate((e) => e === document.activeElement), true);

    await ta.fill('x'.repeat(3999));
    await page.getByRole('button', { name: 'Emoji' }).click();
    const grin = picker.getByRole('button', { name: 'grinning face', exact: true }).first(); // later also among the recent ones
    const canSend = () => page.getByRole('button', { name: 'Send' }).isEnabled();
    await grin.click();
    assert.equal(await canSend(), true, 'an emoji is one character, as people see it');
    await grin.click();
    assert.equal(await canSend(), false, 'the limit holds for the picker too');
    await page.locator('.topbar h1').click();
    assert.equal(await picker.count(), 0, 'a click elsewhere closes it');

    await ta.fill(':tada: done :nonsense_code:');
    await page.getByRole('button', { name: 'Send' }).click();
    await until(() => dmLog.sends.length === 1);
    const raw = b64dec(dmLog.sends[0].body.envelopes[0].body);
    assert.equal(openPayload(raw.subarray(2 + raw[1])).text, '🎉 done :nonsense_code:');
    await ctx.close();
  });

  it('reads a message that waited for a changed safety number once that is accepted', async () => {
    const body = Buffer.from((await seal({ text: 'behind the new key' })).bytes).toString('base64');
    const locked = {
      id: 'mdm870',
      channelId: 'dm1',
      authorId: 'u2',
      createdAt: new Date().toISOString(),
      text: '',
      outgoing: false,
      status: 'identity',
      pending: { senderDeviceId: 'dpeer', type: 1, body, identityKey: 'ik-new' },
    };
    const vault = {
      'fake:registered': '1',
      'dm-device:u1': 'dme',
      'dm-rotated:u1': String(Date.now()),
      'fakevault:dm-dm1': JSON.stringify({ v: 1, messages: [locked] }),
    };
    const { ctx, page } = await open('/dm/dm1?with=u2', {
      init: `if (!localStorage.getItem('fake:registered')) Object.entries(${JSON.stringify(vault)}).forEach(([k, v]) => localStorage.setItem(k, v));`,
    });
    await page.getByRole('button', { name: 'Review and accept' }).click();
    await page.getByRole('alertdialog').waitFor();
    assert.equal(await page.getByText('behind the new key').count(), 0);
    await page.getByRole('button', { name: 'Accept and read' }).click();
    await page.locator('.entry', { hasText: 'behind the new key' }).waitFor();
    assert.equal(await page.getByRole('alertdialog').count(), 0);
    assert.equal(await page.locator('a.conv .snip').innerText(), 'behind the new key');
    await ctx.close();
  });

  it('counts every message that arrives while the window is hidden, and reads them when it comes back', async () => {
    const init = `window.__hidden = false; Object.defineProperty(document, 'hidden', { get: () => window.__hidden });`;
    const { ctx, page, sock } = await open('/dm/dm1?with=u2', { init });
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    const hide = (hidden: boolean) =>
      page.evaluate(
        `window.__hidden = ${hidden}; document.dispatchEvent(new Event('visibilitychange'))`,
      );
    await hide(true);
    for (const n of [1, 2, 3]) sock.conns.at(-1)!.send(await incoming(`unseen ${n}`, `mdm88${n}`));
    await until(
      async () =>
        (await page.locator('a.conv .badge').count()) === 1 &&
        /^3 unread/.test(await page.locator('a.conv .badge').innerText()),
    );
    await hide(false);
    await until(async () => (await page.locator('a.conv .badge').count()) === 0);
    await ctx.close();
  });
});
