// Encrypted direct messages in the browser. The Signal provider is a fake (the real one is Rust inside
// Tauri); everything else is the real app: screens, service, API client and socket handling.
import { after, before, describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { preview, type PreviewServer } from 'vite';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from './browser.mts';
import { API, contract, dmLog, frame, message, mockServer, setPage } from './mock.mts';
import { signIn } from './signin.mts';
import { b64dec } from '../../src/lib/dm/b64.ts';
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
  // everything the app sent to the fake server, and everything it answered, followed docs/openapi.yaml
  assert.deepEqual(contract.splice(0), []);
  dmLog.history = undefined;
  dmLog.asked.length = 0;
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
    async rotateSigned() { return { signedPreKey: { id: 9, publicKey: 'a', signature: 'b' } }; },
    async hasSession() { return !window.__pin; },
    async processBundle() {},
    async encrypt(u, d, plain) { return { type: 1, body: enc(plain) }; },
    async decrypt(u, d, t, body) { return body; },
    async identityOf() { return window.__pin ?? null; },
    async trustIdentity() { window.__pin = null; },
    async forgetDevice() {},
    async vaultGet(n) { return localStorage.getItem('fakevault:' + n); },
    async vaultPut(n, v) { localStorage.setItem('fakevault:' + n, v); },
    async vaultDelete(n) { localStorage.removeItem('fakevault:' + n); },
    async wipe() { Object.keys(localStorage).filter((k) => k.startsWith('fake')).forEach((k) => localStorage.removeItem(k)); },
  };`;

async function open(path: string, o: { app?: boolean; width?: number; height?: number; init?: string } = {}) {
  const app = o.app ?? true;
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 1000, height: o.height ?? 700 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  dmLog.sends.length = 0; dmLog.registered.length = 0; dmLog.failNext = 0;
  const sock = await mockServer(ctx, page, { dm: true });
  await ctx.addInitScript(`localStorage.setItem('theme','dark');localStorage.setItem('server','${API}');` + (app ? FAKE : '') + (o.init ?? ''));
  await signIn(page, BASE);
  await page.goto(BASE + path);
  return { ctx, page, sock, errors };
}
const until = async (fn: () => boolean | Promise<boolean>, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); }
  assert.fail('condition not met in time');
};
/** a message from mira's device `dpeer`, addressed to our device `dme` */
async function incoming(text: string, id: string, channelId = 'dm1') {
  const sealed = await seal({ text });
  return frame(3, {
    ...message(id, 'u2', 0, '', channelId), encrypted: true, content: '',
    ciphertext: { deviceId: 'dme', type: 1, body: wrapBody('dpeer', sealed.bytes) },
  });
}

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
    assert.match(await page.locator('.bar h2').innerText(), /mira/);
    assert.equal(await page.locator('a.conv.on').count(), 1, 'the open conversation is marked in the list');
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
    assert.deepEqual(body.envelopes.map((e: any) => e.deviceId), ['dpeer'], 'not to the sending device');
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

  it('counts a message as unread while the list is showing, then clears it on open', async () => {
    const { ctx, page, sock } = await open('/dm');
    await page.waitForSelector('a.conv');
    await until(() => sock.conns.length > 0);
    sock.conns.at(-1)!.send(await incoming('are you there', 'mdm901'));
    await page.waitForSelector('.badge');
    assert.match(await page.locator('.badge').innerText(), /^1 unread\s+1$/, 'the badge says the count, for screen readers too');
    assert.match(await page.locator('a.conv .snip').innerText(), /are you there/, 'the list previews the last message');
    await page.locator('a.conv').click();
    await page.waitForFunction(() => document.body.innerText.includes('are you there'));
    await until(async () => (await page.locator('.badge').count()) === 0);
    await ctx.close();
  });

  it('keeps an unreadable message as a note instead of failing', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    sock.conns.at(-1)!.send(frame(3, { ...message('mdm902', 'u2', 0, '', 'dm1'), encrypted: true, ciphertext: { deviceId: 'dme', type: 1, body: 'AAAA' } }));
    await page.waitForFunction(() => document.body.innerText.includes('could not be decrypted'));
    await ctx.close();
  });

  it('offers Message in the user menu inside the app, and the device list in Settings', async () => {
    const { ctx, page } = await open('/channels/g1/c1');
    await page.waitForSelector('#m1');
    await page.locator('div[id^="m"]:has-text("Morning") [data-user-target]').first().click({ button: 'right' });
    await page.waitForSelector('[role=menuitem]');
    assert.ok((await page.locator('[role=menuitem]').allInnerTexts()).some((t) => /Message \(encrypted\)/.test(t)));
    await page.keyboard.press('Escape');
    await page.goto(BASE + '/settings');
    await page.waitForSelector('.devices li');
    assert.equal(await page.locator('.devices li').count(), 2);
    assert.match(await page.locator('.devices li').first().innerText(), /this device/);
    await ctx.close();
  });

  it('is switched off on the web: a notice, no registration, no menu item, no device list', async () => {
    const { ctx, page } = await open('/dm', { app: false });
    await page.waitForSelector('.notice');
    assert.match(await page.locator('.notice').innerText(), /need the Delta app/i);
    assert.equal(dmLog.registered.length, 0);
    await page.goto(BASE + '/channels/g1/c1');
    await page.waitForSelector('#m1');
    await page.locator('div[id^="m"]:has-text("Morning") [data-user-target]').first().click({ button: 'right' });
    await page.waitForSelector('[role=menuitem]');
    assert.ok(!(await page.locator('[role=menuitem]').allInnerTexts()).some((t) => /Message \(encrypted\)/.test(t)));
    await page.goto(BASE + '/settings');
    await page.waitForSelector('main');
    assert.equal(await page.locator('.devices').count(), 0);
    await ctx.close();
  });
  it('puts my message on the right, theirs on the left, and groups a run', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    sock.conns.at(-1)!.send(await incoming('first from mira', 'mdm910'));
    sock.conns.at(-1)!.send(await incoming('second from mira', 'mdm911'));
    await page.waitForFunction(() => document.body.innerText.includes('second from mira'));
    await page.locator('textarea').fill('mine');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.item.mine');
    await until(() => dmLog.sends.length === 1);
    await until(async () => (await page.getByText('Sending…').count()) === 0);
    const box = async (t: string) => {
      const b = page.locator('.bubble', { hasText: t });
      await b.waitFor();
      return (await b.boundingBox())!;
    };
    assert.ok((await box('mine')).x > (await box('first from mira')).x, 'mine sits to the right');
    assert.equal(await page.locator('.item.first').count(), 2, 'two runs: theirs, then mine');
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
    assert.equal(await page.locator('.item.mine').count(), 0, 'Shift+Enter does not send');
    assert.equal(await page.getByText('Sending…').count(), 0);
    assert.ok((await ta.boundingBox())!.height > h0, 'the box grew');
    await ta.fill('x'.repeat(3700));
    assert.match(await page.locator('.count').innerText(), /3700\/4000/);
    await ctx.close();
  });

  it('shows a message as Sending, keeps the text when it fails, and sends it on Retry', async () => {
    const { ctx, page } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    dmLog.failNext = 1;
    await page.locator('textarea').fill('will not arrive at first');
    await page.keyboard.press('Enter');
    await page.getByText('Not sent').waitFor();
    assert.ok((await page.locator('.bubble.bad').innerText()).includes('will not arrive at first'), 'the text is kept');
    assert.match(await page.locator('[role=alert]').innerText(), /hiccuped/);
    assert.equal(dmLog.sends.length, 0);
    await page.getByRole('button', { name: 'Retry' }).click();
    await until(() => dmLog.sends.length === 1);
    await until(async () => (await page.getByText('Not sent').count()) === 0);
    assert.ok((await page.locator('.item.mine').innerText()).includes('will not arrive at first'));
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
    for (let i = 0; i < 24; i++) sock.conns.at(-1)!.send(await incoming(`filler line ${i}`, `mdm${920 + i}`));
    await page.waitForFunction(() => document.body.innerText.includes('filler line 23'));
    const atEnd = () => page.locator('.log').evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 4);
    await until(atEnd);
    assert.equal(await page.locator('.pill').count(), 0);
    await page.locator('.log').evaluate((el) => el.scrollTo({ top: 0 }));
    await until(async () => !(await atEnd()));
    sock.conns.at(-1)!.send(await incoming('arrived while reading', 'mdm950'));
    await page.locator('.pill').waitFor();
    assert.equal(await page.locator('.log').evaluate((el) => el.scrollTop < 50), true, 'the reader was not moved');
    await page.locator('.pill').click();
    await until(atEnd);
    assert.equal(await page.locator('.pill').count(), 0);
    await ctx.close();
  });

  it('on a narrow screen shows one pane at a time, with a way back', async () => {
    const { ctx, page } = await open('/dm', { width: 390, height: 800 });
    await page.waitForSelector('a.conv');
    assert.equal(await page.locator('.pane').isVisible(), false, 'only the list at /dm');
    await page.locator('a.conv').click();
    await page.waitForSelector('textarea:not([disabled])');
    assert.equal(await page.locator('a.conv').count() > 0 && (await page.locator('a.conv').first().isVisible()), false, 'only the chat at /dm/<id>');
    await page.getByRole('link', { name: 'Back to messages' }).click();
    await page.waitForSelector('a.conv');
    assert.match(page.url(), /\/dm$/);
    await ctx.close();
  });

  it('locks the page scroll inside direct messages only', async () => {
    const locked = (page: Page) => page.evaluate(() => document.documentElement.classList.contains('dm-lock'));
    const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && getComputedStyle(document.body).overflowY === 'hidden');
    const { ctx, page } = await open('/dm', { height: 420 });
    await page.waitForSelector('a.conv');
    assert.equal(await locked(page), true, 'locked on the list');
    assert.equal(await fits(page), true);
    await page.locator('a.conv').click();
    await page.waitForSelector('textarea:not([disabled])');
    assert.equal(await locked(page), true, 'still locked in a chat');
    assert.equal(await fits(page), true);
    // leave by the in-app link: the lock goes away without a reload
    await page.getByRole('link', { name: 'Back to the app' }).click();
    await until(async () => !(await locked(page)));
    await ctx.close();

    // other pages keep scrolling
    const other = await open('/settings', { height: 360 });
    await other.page.waitForSelector('main');
    assert.equal(await locked(other.page), false);
    assert.notEqual(await other.page.evaluate(() => getComputedStyle(document.body).overflowY), 'hidden');
    await other.page.evaluate(() => scrollTo(0, 200));
    assert.ok((await other.page.evaluate(() => scrollY)) > 0, 'settings still scrolls');
    await other.ctx.close();
  });
  it('shows every message of a burst, not only the last one', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    // built first, then sent back to back, so that they are all handled within one tick of the page
    const burst = await Promise.all(['burst one', 'burst two', 'burst three', 'burst four'].map((t, i) => incoming(t, `mdm98${i}`)));
    for (const f of burst) sock.conns.at(-1)!.send(f);
    await until(async () => (await page.getByText('burst four').count()) > 0);
    for (const t of ['burst one', 'burst two', 'burst three', 'burst four'])
      assert.equal(await page.locator('.log').getByText(t, { exact: true }).count(), 1, `${t} is on screen`);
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
    const geometry = () => page.evaluate(`(() => ({
      app: document.documentElement.style.getPropertyValue('--app-h'),
      box: document.querySelector('.dms').getBoundingClientRect().height,
      composerBottom: document.querySelector('textarea').getBoundingClientRect().bottom,
      extra: document.body.scrollHeight - document.body.clientHeight,
    }))()`) as Promise<{ app: string; box: number; composerBottom: number; extra: number }>;
    assert.equal((await geometry()).app, '', 'no keyboard: 100dvh');

    await page.evaluate(`(() => { __vv.height = 430; __vv.dispatchEvent(new Event('resize')); })()`);
    const open_ = await geometry();
    assert.equal(open_.app, '430px');
    assert.equal(Math.round(open_.box), 430, 'the screen is as tall as the visible part');
    assert.ok(open_.composerBottom <= 430, `the box (${open_.composerBottom}) is above the keyboard (430)`);
    assert.equal(open_.extra, 0, 'the page still does not scroll');

    await page.evaluate(`(() => { __vv.height = innerHeight; __vv.dispatchEvent(new Event('resize')); })()`);
    assert.equal((await geometry()).app, '', 'keyboard closed: back to 100dvh');
    await ctx.close();
  });

  it('measures the message box again when the window changes width', async () => {
    const { ctx, page } = await open('/dm/dm1?with=u2', { width: 1100, height: 700 });
    await page.waitForSelector('textarea:not([disabled])');
    const text = 'a fairly long line of text that is one row in a wide window but wraps in a narrow one '.repeat(2);
    await page.locator('textarea').fill(text);
    const h = () => page.locator('textarea').evaluate((e: HTMLElement) => e.getBoundingClientRect().height);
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
    await page.getByRole('link', { name: 'Back to the app' }).click();
    await until(() => !/\/dm/.test(page.url()));
    await page.goBack();
    await page.waitForSelector('textarea:not([disabled])');
    assert.ok((await page.locator('.bubble.bad').innerText()).includes('this one failed'), 'the failed message is still there');
    assert.equal(await page.locator('textarea').inputValue(), 'half a thought', 'and so is the draft');
    await page.getByRole('button', { name: /^Retry sending/ }).click();
    await until(() => dmLog.sends.length === 1);
    await ctx.close();
  });

  it('pages back from the oldest message the server sent, even when none of that page is readable here', async () => {
    const t0 = Date.now();
    const old = (id: string, mins: number) => ({ ...message(id, 'u2', mins, '', 'dm1'), createdAt: new Date(t0 - mins * 60_000).toISOString(), encrypted: true, content: '' });
    const sealed = await seal({ text: 'from long ago' });
    const readable = { ...old('mdm-r1', 500), ciphertext: { deviceId: 'dme', type: 1, body: wrapBody('dpeer', sealed.bytes) } };
    dmLog.history = (before) => (before === null
      ? { messages: [old('mdm-u2', 200), old('mdm-u3', 100)], hasMore: true } // written before this device existed: no ciphertext
      : before === 'mdm-u2' ? { messages: [readable], hasMore: false } : { messages: [], hasMore: false });
    const { ctx, page } = await open('/dm/dm1?with=u2');
    await page.getByRole('button', { name: 'Load earlier messages' }).click();
    await page.waitForFunction(() => document.body.innerText.includes('from long ago'));
    assert.deepEqual(dmLog.asked, [null, 'mdm-u2'], 'the second request continues from the oldest id of the first page');
    assert.equal(await page.getByRole('button', { name: 'Load earlier messages' }).count(), 0, 'nothing more to load');
    await ctx.close();
  });

  it('keeps the last message in view when the error line or the dialog opens under the log', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2', { height: 420 });
    await page.waitForSelector('textarea:not([disabled])');
    await until(() => sock.conns.length > 0);
    for (let i = 0; i < 14; i++) sock.conns.at(-1)!.send(await incoming(`filler ${i}`, `mdm${600 + i}`));
    await page.waitForFunction(() => document.body.innerText.includes('filler 13'));
    dmLog.failNext = 1;
    await page.locator('textarea').fill('the one that fails');
    await page.keyboard.press('Enter');
    await page.getByText('Not sent').waitFor();
    await page.locator('[role=alert]').waitFor();
    await until(async () => {
      const last = (await page.locator('.item').last().boundingBox())!;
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
    await page.waitForFunction(() => document.querySelector('a.conv .snip')?.textContent?.includes('this will be retracted'));
    sock.conns.at(-1)!.send(frame(5, { id: 'mdm700', channelId: 'dm1' }));
    await until(async () => !(await page.locator('a.conv .snip').innerText()).includes('this will be retracted'));
    await ctx.close();
  });
});
