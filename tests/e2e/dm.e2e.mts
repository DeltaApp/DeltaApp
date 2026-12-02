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

async function open(path: string, o: { app?: boolean } = {}) {
  const app = o.app ?? true;
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  dmLog.sends.length = 0; dmLog.registered.length = 0;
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
    await page.waitForSelector('a.row');
    assert.equal(dmLog.registered.length, 1);
    assert.equal(dmLog.registered[0].name.length > 0, true);
    assert.ok(dmLog.registered[0].kyberPreKey && dmLog.registered[0].oneTimePreKeys.length);
    await until(() => sock.frames.some((f) => f.op === 7 && f.d.deviceId === 'dme'), 8000);
    await page.reload();
    await page.waitForSelector('a.row');
    assert.equal(dmLog.registered.length, 1, 'a second visit does not register again');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('lists the conversation and opens it', async () => {
    const { ctx, page } = await open('/dm');
    await page.waitForSelector('a.row');
    assert.match(await page.locator('a.row').innerText(), /mira/);
    await page.locator('a.row').click();
    await page.waitForSelector('textarea:not([disabled])');
    assert.match(await page.locator('h1').innerText(), /mira/);
    await ctx.close();
  });

  it('sends one envelope per other device, a commitment, and shows the message', async () => {
    const { ctx, page } = await open('/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await page.locator('textarea').fill('hello mira');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.body.innerText.includes('hello mira'));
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
    await page.waitForSelector('a.row');
    await until(() => sock.conns.length > 0);
    sock.conns.at(-1)!.send(await incoming('are you there', 'mdm901'));
    await page.waitForSelector('.badge');
    assert.match(await page.locator('.badge').innerText(), /^1$/);
    await page.locator('a.row').click();
    await page.waitForFunction(() => document.body.innerText.includes('are you there'));
    await page.getByRole('link', { name: '← Messages' }).click();
    await page.waitForSelector('a.row');
    assert.equal(await page.locator('.badge').count(), 0);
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
});
