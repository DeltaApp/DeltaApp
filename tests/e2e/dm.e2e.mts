// Encrypted direct messages in the browser. The Signal provider is a fake (the real one is Rust inside
// Tauri); everything else is the real app: screens, service, API client and socket handling.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { preview, type PreviewServer } from 'vite';
import { chromium, type Browser, type Page } from 'playwright';
import { dmLog, frame, message, mockServer } from './mock.mts';
import { b64dec } from '../../src/lib/dm/b64.ts';
import { open as openPayload, seal, wrapBody } from '../../src/lib/dm/payload.ts';

const PORT = 4174;
const BASE = `http://localhost:${PORT}`;
let server: PreviewServer;
let browser: Browser;
before(async () => {
  server = await preview({ preview: { port: PORT, strictPort: true, open: false } });
  browser = await chromium.launch();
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
    async hasSession() { return true; },
    async processBundle() {},
    async encrypt(u, d, plain) { return { type: 1, body: enc(plain) }; },
    async decrypt(u, d, t, body) { return body; },
    async identityOf() { return null; },
    async trustIdentity() {},
    async forgetDevice() {},
    async vaultGet(n) { return localStorage.getItem('fakevault:' + n); },
    async vaultPut(n, v) { localStorage.setItem('fakevault:' + n, v); },
    async vaultDelete(n) { localStorage.removeItem('fakevault:' + n); },
    async wipe() { Object.keys(localStorage).filter((k) => k.startsWith('fake')).forEach((k) => localStorage.removeItem(k)); },
  };`;

async function open(path: string, o: { app?: boolean; width?: number; height?: number } = {}) {
  const app = o.app ?? true;
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 1000, height: o.height ?? 700 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  dmLog.sends.length = 0; dmLog.registered.length = 0; dmLog.failNext = 0;
  const sock = await mockServer(ctx, page, { dm: true });
  await ctx.addInitScript(`localStorage.setItem('theme','dark');localStorage.setItem('token','tok123');` + (app ? FAKE : ''));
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
    assert.match(await page.locator('.badge').innerText(), /^1$/);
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
    assert.equal(dmLog.sends.length, 0, 'Shift+Enter does not send');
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
});
