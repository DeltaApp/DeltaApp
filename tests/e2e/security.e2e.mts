// What a hostile author, website or person at the same computer can do. Run like app.e2e.mts.
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { preview, type PreviewServer } from 'vite';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from './browser.mts';
import {
  API,
  auth,
  contract,
  dmLog,
  frame,
  logs,
  message,
  mockServer,
  setPage,
  U,
} from './mock.mts';
import { goClient, signIn } from './signin.mts';
import { seal, wrapBody } from '../../src/lib/dm/payload.ts';

const PORT = 4340;
const BASE = `http://localhost:${PORT}`;
setPage(BASE);
/** another website */
const EVIL = 'http://evil.localhost:4349';
let server: PreviewServer;
let evil: Server;
let browser: Browser;
before(async () => {
  server = await preview({ preview: { port: PORT, strictPort: true, open: false } });
  evil = createServer((req, res) => {
    if (req.url === '/redirect')
      return void res.writeHead(302, { location: `${BASE}/auth/logout` }).end();
    res
      .writeHead(200, { 'content-type': 'text/html' })
      .end(`<iframe src="${BASE}/" width="900" height="600"></iframe>`);
  }).listen(4349, '127.0.0.1');
  browser = await launchBrowser();
});
afterEach(() => assert.deepEqual(contract.splice(0), []));
after(async () => {
  await browser?.close();
  evil?.close();
  await server?.close();
});

/** Signed in, with this log in #general. */
async function openWith(log: ReturnType<typeof message>[], path = '/channels/g1/c1') {
  const ctx = await browser.newContext({
    viewport: { width: 1000, height: 700 },
    colorScheme: 'dark',
  });
  const page = await ctx.newPage();
  const sock = await mockServer(ctx, page);
  await ctx.addInitScript(
    `try { localStorage.setItem('theme', 'dark'); localStorage.setItem('server', '${API}'); } catch {}`,
  );
  await signIn(page, BASE);
  await page.goto('about:blank');
  logs.set.c1 = log;
  await page.goto(BASE + path, { waitUntil: 'commit' });
  return { ctx, page, sock };
}
const until = async (fn: () => boolean | Promise<boolean>, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('condition not met in time');
};
const from = (id: string, content: string, embeds: unknown[] = []) => ({
  ...message(id, 'u2', 5, content),
  embeds: embeds as never[],
});
const fill = (content: string) => Array.from({ length: 100 }, (_, i) => from(`m${i + 1}`, content));

describe('a hostile author', () => {
  // any member can write these within a minute, and everyone who opens the channel has to draw them
  for (const [name, content] of [
    ['4000 emoji', '😀'.repeat(4000)],
    ['2000 lines', 'a\n'.repeat(2000)],
    ['800 spoilers', '||a||'.repeat(800)],
    ['code that is slow to colour', '```xquery\n' + '>{<a'.repeat(990) + '```'],
    ['code in 2000 colours', '```c\n' + '1 '.repeat(1990) + '```'],
    ['150 mentions', '<@a>'.repeat(150)],
    ['150 code blocks', '```c\n1```'.repeat(150)],
    ['code in 4 x 990 colours', ('```bf\n' + '[]'.repeat(495) + '```').repeat(4)],
  ])
    it(
      `cannot freeze a channel with a hundred messages of ${name}`,
      { timeout: 60_000 },
      async () => {
        const { ctx, page } = await openWith(fill(content));
        await page.waitForSelector('#m100', { timeout: 15_000 });
        const count = await page.locator('.log *').count();
        assert.ok(count < 40_000, `${count} elements`);
        // and it answers while it is still at work
        const click = Date.now();
        await page.locator('.who').click({ timeout: 5000 });
        await page.waitForSelector('[role=menuitem]');
        assert.ok(Date.now() - click < 1500, `answered after ${Date.now() - click} ms`);
        await ctx.close();
      },
    );

  it('cannot draw over the messages of others', async () => {
    const picture = async (content: string) => {
      const { ctx, page } = await openWith([
        message('m1', 'u4', 90, 'Honest message above'),
        from('m2', content),
        message('m3', 'u4', 1, 'Honest message below'),
      ]);
      await page.waitForSelector('#m3');
      await page.evaluate('document.fonts.ready');
      await page.waitForTimeout(300);
      const shots = [
        await page.locator('#m1').screenshot(),
        await page.locator('#m3').screenshot(),
      ];
      await ctx.close();
      return shots;
    };
    const [plain, marks] = [
      await picture('Z'),
      await picture('Z' + '\u0301\u0302\u0303\u0316\u0317'.repeat(400)),
    ];
    assert.ok(plain[0].equals(marks[0]), 'the message above looks the same');
    assert.ok(plain[1].equals(marks[1]), 'the message below looks the same');
  });

  it('cannot make a link read like another address', async () => {
    const { ctx, page } = await openWith([
      from('m1', '\u202ego to https://evil.example/moc.elgoog//:sptth'),
      from('m2', 'https://evil.example/\u2066\u200bx'),
      from('m3', 'https://google.com@evil.example/x'),
      from('m4', 'https://google.com' + '\u00ad'.repeat(50) + '.evil.example/'),
      from('m5', 'https://google.com' + '\u3164'.repeat(3000) + '.evil.example/'),
    ]);
    await page.waitForSelector('#m5');
    const a = page.locator('#m1 a');
    assert.deepEqual(
      [await a.innerText(), await a.getAttribute('title')],
      ['https://evil.example/moc.elgoog//:sptth', 'https://evil.example/moc.elgoog//:sptth'],
    );
    assert.equal(
      await page.locator('#m1 .content').innerText(),
      'go to https://evil.example/moc.elgoog//:sptth',
    );
    assert.equal(
      await a.evaluate((e) => getComputedStyle(e).unicodeBidi),
      'isolate',
      'text before it cannot turn it around',
    );
    assert.equal(
      await page.locator('#m2 a').innerText(),
      'https://evil.example/%E2%81%A6%E2%80%8Bx',
    );
    assert.equal(await page.locator('#m3 a').count(), 0);
    assert.equal(
      await page.locator('#m4 a').innerText(),
      'https://google.com.evil.example/',
      'blank letters hide nothing',
    );
    // a browser takes this one as `xn--…`, or for no address at all: it is no link then
    for (const text of await page.locator('#m5 a').allInnerTexts())
      assert.match(text, /^https:\/\/google\.xn--\S+\.evil\.example\/$/);
    await ctx.close();
  });

  it('cannot break the app with a link to the window of the desktop app', async () => {
    const { ctx, page } = await openWith([
      from('m1', 'https://deltaapp.net/app/overlay'),
      from('m2', `${BASE}/app/overlay`),
    ]);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    for (const id of ['m1', 'm2']) {
      // it opens beside the chat, like any other site
      const [beside] = await Promise.all([
        ctx.waitForEvent('page'),
        page.locator(`#${id} a`).click(),
      ]);
      await beside.close();
      assert.equal(page.url(), `${BASE}/channels/g1/c1`);
      assert.equal(await page.locator('#composer-input').count(), 1);
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('is not told by an image where the reader is', async () => {
    const { ctx, page } = await openWith([]);
    const told: (string | undefined)[] = [];
    page.on('request', async (r) => {
      if (r.url().startsWith('https://cdn.test/')) told.push((await r.allHeaders()).referer);
    });
    logs.set.c1 = [
      from('m1', 'look', [
        { type: 'image', image: { url: 'https://cdn.test/look.png', width: 20, height: 20 } },
      ]),
    ];
    await page.goto(BASE + '/channels/g1/c1');
    await page.waitForSelector('#m1 .embeds img');
    await until(() => told.length > 2);
    assert.deepEqual(
      [...new Set(told)],
      [undefined],
      'neither with the picture nor with the avatars',
    );
    await ctx.close();
  });

  it('cannot blank a channel with messages that are not shown', async () => {
    const hidden = Array.from({ length: 250 }, (_, i) => ({
      ...from(`m${i + 2}`, 'hidden'),
      ephemeral: true,
    }));
    const { ctx, page } = await openWith([]);
    await page.waitForSelector('#composer-input');
    logs.set.c1 = [message('m1', 'u4', 90, 'what everybody else wrote'), ...hidden];
    // nor when an older page fails for a while: there is nothing to scroll that would ask for it again
    let failed = 0;
    await ctx.route(/\/messages\?.*before=/, (r) =>
      failed++ > 2
        ? r.fallback()
        : r.fulfill({
            status: 500,
            body: '{}',
            headers: {
              'access-control-allow-origin': BASE,
              'access-control-allow-credentials': 'true',
            },
          }),
    );
    await page.goto(BASE + '/channels/g1/c1');
    await page.waitForFunction(() => document.body.innerText.includes('what everybody else wrote'));
    // three that fail, two pages, and the empty one that says there is nothing before them: then it stops
    await until(() => failed === 6);
    await page.waitForTimeout(500);
    assert.equal(failed, 6);
    await ctx.close();
  });

  it('cannot get a picture past the image check by keeping it from being checked', async () => {
    const { ctx, page, sock } = await openWith([]);
    await page.waitForSelector('#composer-input');
    // the host of this picture lets somebody else read it. (Playwright allows it to everyone when nothing is said.)
    const body = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    await ctx.route('https://cdn.test/look.png*', (r) =>
      r.fulfill({
        contentType: 'image/png',
        body,
        headers: { 'access-control-allow-origin': 'https://other.example' },
      }),
    );
    logs.set.c1 = [
      from('m1', 'look', [
        { type: 'image', image: { url: 'https://cdn.test/look.png', width: 200, height: 150 } },
      ]),
    ];
    await page.evaluate(() =>
      localStorage.setItem(
        'appearance',
        JSON.stringify({ sideMenuPinned: true, scanImages: true }),
      ),
    );
    await page.goto(BASE + '/channels/g1/c1');
    await page.waitForSelector('#m1 >> text=Could not check this image');
    const picture = page.locator('#m1 .embeds img');
    assert.match(await picture.evaluate((e) => getComputedStyle(e).filter), /blur/);
    await page.getByRole('button', { name: 'Show image' }).click();
    assert.equal(await picture.evaluate((e) => getComputedStyle(e).filter), 'none');
    // shown was that one, and not whatever the author puts there next: here one so small that the cover needs more room than it has
    await until(() => sock.frames.some((f) => f.op === 1));
    sock.conns
      .at(-1)!
      .send(
        frame(
          4,
          from('m1', 'look', [
            { type: 'image', image: { url: 'https://cdn.test/look.png?2', width: 4, height: 4 } },
          ]),
        ),
      );
    await until(async () => (await picture.getAttribute('src'))!.endsWith('?2'));
    await page.waitForSelector('#m1 >> text=Could not check this image');
    assert.match(await picture.evaluate((e) => getComputedStyle(e).filter), /blur/);
    const box = async (s: string) => (await page.locator(`#m1 ${s}`).boundingBox())!;
    const [cover, name, button] = [
      await box('.unchecked'),
      await box('.name'),
      await box('.reveal'),
    ];
    assert.ok(cover.y >= name.y + name.height, 'the cover does not reach the name');
    assert.ok(
      button.y + button.height <= (await box('.embeds')).y + (await box('.embeds')).height + 4,
      'and the button is in the row',
    );
    await page.getByRole('button', { name: 'Show image' }).click();
    await ctx.close();
  });

  it('still gets code coloured, in the languages the highlighter knows', async () => {
    const { ctx, page } = await openWith([
      from('m1', '```js\nconst a = "<img src=x onerror=alert(1)>";\n```'),
      from('m2', '```svelte\n<script>let a = 1;</script>\n```'),
      from('m3', '```nonsense\nplain <b>text</b>\n```'),
      from('m4', '```no language```'),
    ]);
    await page.waitForSelector('#m1 .hljs-keyword');
    await page.waitForSelector('#m2 [class*=hljs-]');
    assert.equal(
      await page.locator('#m1 code').innerText(),
      'const a = "<img src=x onerror=alert(1)>";',
    );
    assert.equal(await page.locator('#m3 code').innerText(), 'plain <b>text</b>');
    assert.equal(await page.locator('#m4 code').innerText(), 'no language');
    assert.equal(
      await page.locator('code :not(span)').count(),
      0,
      'nothing but the spans of the highlighter',
    );
    await ctx.close();
  });
});

describe('a lying server', () => {
  it('cannot break a channel with a message from no time', async () => {
    const { ctx, page, sock } = await openWith([message('m1', 'u4', 5, 'hello')]);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.waitForSelector('#m1');
    await until(() => sock.frames.some((f) => f.op === 1));
    sock.conns
      .at(-1)!
      .send(frame(3, { ...message('m2', 'u2', 0, 'when was this?'), createdAt: 'soon' }));
    sock.conns.at(-1)!.send(frame(3, message('m3', 'u4', 0, 'still here')));
    await page.waitForFunction(() => document.body.innerText.includes('still here'));
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('cannot break the window that shows mentions, which empties itself', async () => {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 100 } });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await ctx.addInitScript(`isTauri = true; const calls = (window.calls = []); let n = 0; const back = (window.back = {}); window.on = {};
      __TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'message_overlay' }, currentWebview: { label: 'message_overlay', windowLabel: 'message_overlay' } },
        transformCallback: (f) => (back[++n] = f, n), unregisterCallback() {},
        invoke: async (cmd, args) => { calls.push(cmd); if (cmd === 'plugin:event|listen') on[args.event] = back[args.handler]; if (cmd === 'auth_refresh') throw { kind: 'transient' }; return null; },
      }; __TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }; __TAURI_OS_PLUGIN_INTERNALS__ = { platform: 'linux' };`);
    await page.clock.install();
    await page.goto(BASE + '/app/overlay');
    await page.waitForFunction(() => (window as any).on.message);
    const show = (m: unknown) =>
      page.evaluate(
        (payload) => (window as any).on.message({ event: 'message', id: 1, payload }),
        m,
      );
    await show({ ...from('m1', 'first'), createdAt: 'x' });
    await page.waitForSelector('text=first');
    await page.clock.runFor(10_000);
    await show(from('m2', 'second ||third||'));
    await page.waitForSelector('text=second');
    assert.match(
      (await page.locator('.card').getAttribute('aria-label'))!,
      /: second spoiler, open mention$/,
      'a screen reader says the text, and no secrets',
    );
    await page.clock.runFor(10_000);
    assert.equal(
      await page.locator('text=second').count(),
      1,
      'the time starts again with each message',
    );
    const hides = () =>
      page.evaluate(
        () => (window as any).calls.filter((c: string) => c === 'plugin:window|hide').length,
      );
    const before = await hides();
    await page.clock.runFor(6000);
    await page.waitForFunction(() => !document.body.innerText.includes('second'));
    assert.equal(await hides(), before + 1);
    // a link in a mention does not lead the window away, the click opens the message like everywhere else on it
    await show(from('m3', 'https://deltaapp.net/channels/g1/c1'));
    const link = (await page.locator('.text a').boundingBox())!;
    const sent = () =>
      page.evaluate(
        () => (window as any).calls.filter((c: string) => c === 'plugin:event|emit_to').length,
      );
    const sentBefore = await sent();
    await page.mouse.click(link.x + link.width / 2, link.y + link.height / 2);
    await page.waitForFunction(() => !document.querySelector('.text'));
    assert.equal(await sent(), sentBefore + 1);
    assert.equal(new URL(page.url()).pathname, '/app/overlay');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  /** A stand-in for the Rust provider that remembers which keys it has seen. "Encryption" is a passthrough. */
  const FAKE = `
    const get = (k) => localStorage.getItem('fake:' + k); const set = (k, v) => localStorage.setItem('fake:' + k, v);
    const enc = (u8) => btoa(String.fromCharCode(...u8));
    window.__deltaTestCrypto = {
      available: true,
      async open() { return get('registered') === '1'; },
      async register() { set('registered', '1'); return { registrationId: 1, identityKey: 'ikme', signedPreKey: { id: 1, publicKey: 'a', signature: 'b' }, kyberPreKey: { id: 2, publicKey: 'a', signature: 'b' }, oneTimePreKeys: [{ id: 3, publicKey: 'o' }] }; },
      async replenish() { return { oneTimePreKeys: [] }; },
      async rotateSigned() { return { signedPreKey: { id: 9, publicKey: 'a', signature: 'b' }, kyberPreKey: { id: 10, publicKey: 'a', signature: 'b' } }; },
      async hasSession(u, d) { return !!get('pin:' + u + d); },
      async processBundle(u, d, b) { set('pin:' + u + d, b.identityKey); },
      async encrypt(u, d, plain) { return { type: 1, body: enc(plain) }; },
      async decrypt(u, d, t, body) { if (!get('pin:' + u + d)) set('pin:' + u + d, 'ik' + d); return body; },
      async identityOf(u, d) { return get('pin:' + u + d); },
      async ownIdentity() { return 'ikme'; },
      async trustIdentity(u, d, k) { set('pin:' + u + d, k); },
      async forgetDevice() {},
      async forgetRead() {},
      async vaultGet(n) { return get('vault:' + n); },
      async vaultPut(n, v) { set('vault:' + n, v); },
      async vaultDelete(n) { localStorage.removeItem('fake:vault:' + n); },
      async wipe() { Object.keys(localStorage).filter((k) => k.startsWith('fake:')).forEach((k) => localStorage.removeItem(k)); },
    };`;
  /** The chat with mira in the app. `lies.list` answers GET /direct, `lies.devices` are the devices of mira. */
  async function openDm(path = '/dm/dm1') {
    const ctx = await browser.newContext({
      viewport: { width: 1000, height: 700 },
      colorScheme: 'dark',
    });
    const page = await ctx.newPage();
    const lies: { list?: Record<string, string>; devices: string[] } = { devices: ['dpeer'] };
    dmLog.sends.length = 0;
    const sock = await mockServer(ctx, page, { dm: true });
    const cors = {
      'access-control-allow-origin': BASE,
      'access-control-allow-credentials': 'true',
    };
    await ctx.route(`${API}/v1/direct`, (r) =>
      r.request().method() === 'GET' && lies.list
        ? r.fulfill({
            json: {
              channels: Object.entries(lies.list).map(([id, peer]) => ({
                id,
                name: '',
                guildId: null,
                type: 0,
                members: ['u1', peer],
                permissions: 0,
                messages: 0,
              })),
            },
            headers: cors,
          })
        : r.fallback(),
    );
    await ctx.route(`${API}/v1/users/u2/keys`, (r) =>
      r.request().method() === 'GET'
        ? r.fulfill({
            json: {
              userId: 'u2',
              address: 'u2@delta.test',
              devices: lies.devices.map((id) => ({
                deviceId: id,
                registrationId: 1,
                identityKey: 'ik' + id,
                signedPreKey: { id: 1, publicKey: 'AAAA', signature: 'AAAA' },
                kyberPreKey: { id: 2, publicKey: 'AAAA', signature: 'AAAA' },
              })),
            },
            headers: cors,
          })
        : r.fallback(),
    );
    // like the real server: the envelopes have to be for exactly the devices there are
    await ctx.route(`${API}/v1/direct/dm1/messages`, (r) => {
      const got =
        r.request().method() === 'POST' &&
        r
          .request()
          .postDataJSON()
          .envelopes.map((e: any) => e.deviceId);
      return got && lies.devices.some((d) => !got.includes(d))
        ? r.fulfill({
            status: 409,
            json: { message: 'stale', missing: lies.devices, extra: [] },
            headers: cors,
          })
        : r.fallback();
    });
    await ctx.addInitScript(
      `localStorage.setItem('theme', 'dark'); localStorage.setItem('server', '${API}');${FAKE}`,
    );
    await signIn(page, BASE);
    await page.waitForFunction(() => localStorage.getItem('dm-device:u1'));
    await page.goto(BASE + path);
    await page.waitForSelector('textarea:not([disabled])');
    const say = async (text: string) => {
      await page.locator('textarea').fill(text);
      await page.keyboard.press('Enter');
    };
    return { ctx, page, sock, lies, say };
  }
  const incoming = async (id: string, text: string, device = 'dpeer') =>
    frame(3, {
      ...message(id, 'u2', 0, '', 'dm1'),
      encrypted: true,
      content: '',
      ciphertext: {
        deviceId: 'dme',
        type: 1,
        body: wrapBody(device, (await seal({ text })).bytes),
      },
    });

  it('cannot show the words of one person under the name of another', async () => {
    const { ctx, page, sock, lies } = await openDm();
    sock.conns.at(-1)!.send(await incoming('m1', 'the code is 4711'));
    await page.waitForFunction(() => document.body.innerText.includes('4711'));
    lies.list = { dm1: 'u4', dm2: 'u2' };
    await page.reload();
    await page.waitForFunction(() => document.body.innerText.includes('4711'));
    await page.waitForTimeout(500);
    assert.match(await page.locator('.topbar h1').innerText(), new RegExp(U.u2.username));
    assert.equal(await page.locator('.entry .name').first().innerText(), U.u2.username);
    const row = page.locator('a.conv', { hasText: '4711' });
    assert.match(await row.innerText(), new RegExp(U.u2.username), 'nor in the list');
    // nor with a link that names someone
    await page.goto(BASE + '/dm/dm1?with=u4');
    await page.waitForFunction(() => document.body.innerText.includes('4711'));
    await until(async () => (await page.locator('.topbar h1').innerText()).includes(U.u2.username));
    await ctx.close();
  });

  it('cannot take a message back without a trace', async () => {
    const { ctx, page, sock } = await openDm();
    sock.conns.at(-1)!.send(await incoming('m1', 'I will pay you back on Friday'));
    await page.waitForFunction(() => document.body.innerText.includes('Friday'));
    sock.conns.at(-1)!.send(frame(5, { id: 'm1', channelId: 'dm1' }));
    await page.waitForSelector('text=This message was deleted.');
    assert.ok(!(await page.locator('body').innerText()).includes('Friday'));
    // nor by saying how long it lasts
    sock.conns
      .at(-1)!
      .send(
        (await incoming('m2', 'or on Monday')).replace(
          '"encrypted":true',
          `"encrypted":true,"expiresAt":"${new Date(Date.now() + 2000).toISOString()}"`,
        ),
      );
    await page.waitForFunction(() => document.body.innerText.includes('Monday'));
    await page.waitForTimeout(2100);
    await page.reload();
    await page.waitForSelector('text=Messages that were here have disappeared.');
    assert.ok(!(await page.locator('body').innerText()).includes('Monday'));
    await ctx.close();
  });

  it('cannot add a device to a conversation whose safety number was compared', async () => {
    const { ctx, page, sock, lies, say } = await openDm();
    await say('hello');
    await until(() => dmLog.sends.length === 1);
    const chip = page.locator('button.chip');
    assert.match(await chip.innerText(), /Encrypted/);
    await chip.click();
    await page.waitForSelector('dialog .number');
    const number = (await page.locator('dialog .number').innerText()).replace(/\s/g, '');
    assert.match(number, /^\d{60}$/);
    assert.match(
      await page.locator('dialog').innerText(),
      /1 device of yours and 1 device of mira/,
    );
    await page.getByRole('button', { name: 'The numbers are the same' }).click();
    await until(async () => /Compared/.test(await chip.innerText()));

    lies.devices.push('dspy');
    await say('my new address is');
    await page.waitForSelector('text=mira has a device that was not there');
    assert.equal(dmLog.sends.length, 1, 'nothing was sent');
    assert.match(await chip.innerText(), /Number changed/);
    // said again after a restart, until the reader decides
    await page.getByRole('button', { name: "Don't send" }).click();
    await page.waitForSelector('text=The safety number changed since you compared it.');
    await page.reload();
    await page.waitForSelector('text=The safety number changed since you compared it.');
    // comparing again sends what waited, but not what the reader had decided against
    await say('not this one');
    await page.getByRole('button', { name: "Don't send" }).click();
    await say('and my phone number');
    await page.getByRole('button', { name: 'Compare again' }).first().click();
    await page.waitForSelector('dialog .number');
    assert.notEqual((await page.locator('dialog .number').innerText()).replace(/\s/g, ''), number);
    assert.match(await page.locator('dialog').innerText(), /It changed since you compared it on/);
    await page.getByRole('button', { name: 'The numbers are the same' }).click();
    await until(() => dmLog.sends.length === 2);
    await page.waitForTimeout(500);
    assert.equal(dmLog.sends.length, 2);
    assert.equal(
      await page
        .getByRole('button', { name: /^Retry sending: (my new address is|not this one)$/ })
        .count(),
      2,
    );
    assert.deepEqual(dmLog.sends[1].body.envelopes.map((e: any) => e.deviceId).sort(), [
      'dpeer',
      'dspy',
    ]);
    await until(async () => /Compared/.test(await chip.innerText()));

    // a device that only writes and is on no list
    sock.conns.at(-1)!.send(await incoming('m5', 'it is me', 'dhidden'));
    await page.waitForSelector('text=The safety number changed since you compared it.');
    // going on without
    lies.devices.push('dspy2');
    await say('whatever');
    await page.getByRole('button', { name: 'Send without comparing' }).click();
    await until(() => dmLog.sends.length === 3);
    await until(async () => /Encrypted/.test(await chip.innerText()));
    await ctx.close();
  });
});

describe('another website', () => {
  it('cannot show the app in a frame', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    const page = await ctx.newPage();
    await mockServer(ctx, page);
    await page.goto(EVIL);
    await page.waitForTimeout(2500);
    assert.equal(page.frames().length, 2);
    for (const f of page.frames().slice(1))
      assert.equal(await f.locator('#login').count(), 0, f.url());
    await ctx.close();
  });

  it('cannot sign anyone out with a link', async () => {
    const { ctx, page } = await openWith([message('m1', 'u4', 5, 'hello')]);
    await page.waitForSelector('#m1');
    for (const url of [`${BASE}/auth/logout`, `${EVIL}/redirect`]) {
      const tab = await ctx.newPage();
      await mockServer(ctx, tab, { keep: true });
      await tab.goto(url);
      await tab.waitForTimeout(1000);
      assert.equal(auth.logouts, 0, url);
      await tab.close();
    }
    assert.equal(await page.locator('#m1').count(), 1, 'the open chat stays');
    await ctx.close();
  });
});

describe('the next person at this computer', () => {
  const leave = async (page: Page) => {
    await page.locator('.who').click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.waitForSelector('#login');
  };
  /** what may stay: how the app looks and which server it talks to. Of the unread messages only an empty list */
  const onlySettingsLeft = async (page: Page) => {
    const {
      appearance,
      theme,
      'delta:unread': unread = '{}',
      ...kept
    } = await page.evaluate(() => ({ ...localStorage }) as Record<string, string>);
    assert.deepEqual(kept, {
      server: API,
      'delta:home': API,
      'delta:server-names': JSON.stringify({ [API]: 'Delta HQ Server' }),
    });
    assert.equal(unread, '{}');
  };

  it('finds nothing about the account that was signed in', async () => {
    const { ctx, page, sock } = await openWith([message('m1', 'u4', 5, 'hello')]);
    await page.waitForSelector('#m1');
    await until(() => sock.frames.some((f) => f.op === 1));
    sock.conns.at(-1)!.send(frame(3, message('m950', 'u2', 0, 'elsewhere', 'c2')));
    await page.waitForSelector('.badge');
    await leave(page);
    await onlySettingsLeft(page);
    assert.equal(auth.logouts, 1);
    await ctx.close();
  });

  it('finds nothing either when the session ended while the app was closed', async () => {
    const { ctx, page } = await openWith([message('m1', 'u4', 5, 'hello')]);
    await page.waitForSelector('#m1');
    assert.ok(await page.evaluate(() => localStorage.getItem('delta:unread-user')));
    auth.refreshStatus = 401;
    await page.reload();
    await page.waitForSelector('#login');
    await onlySettingsLeft(page);
    await ctx.close();
  });

  it('does not get the old chat back with the Back button', async () => {
    const { ctx, page } = await openWith([message('m1', 'u4', 5, 'a private word')]);
    await page.waitForSelector('#m1');
    // browsers may keep a page as it was and show it again on Back. That can't be switched on here, so stop where it would be kept
    await page.route(BASE + '/', () => {});
    await page.locator('.who').click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await until(() => auth.logouts === 1);
    await page.waitForTimeout(200);
    await page.unroute(BASE + '/');
    await page
      .evaluate(() => {
        window.stop();
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      })
      .catch(() => {});
    await page.waitForSelector('#login', { timeout: 5000 });
    assert.ok(!(await page.locator('body').innerText()).includes('a private word'));
    await ctx.close();
  });

  it('nor when somebody signed out, or in as another person, in another tab meanwhile', async () => {
    for (const meanwhile of ['out', 'in']) {
      const { ctx, page } = await openWith([message('m1', 'u4', 5, 'a private word')]);
      await page.waitForSelector('#m1');
      const kept = await page.evaluate(() => localStorage.getItem('delta:unread-user'));
      // a page that is kept hears nothing of what another tab does
      if (meanwhile === 'out') await page.evaluate(() => localStorage.removeItem('delta.session'));
      else
        await ctx.route(`${API}/v1/auth/refresh`, (r) =>
          r.fulfill({
            json: {
              accessToken: [...auth.valid][0],
              tokenType: 'Bearer',
              expiresIn: 600,
              sessionId: 's-other',
            },
            headers: {
              'access-control-allow-origin': BASE,
              'access-control-allow-credentials': 'true',
            },
          }),
        );
      await Promise.all([
        page.waitForEvent('load'),
        page.evaluate(() =>
          window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
        ),
      ]);
      if (meanwhile === 'out') await page.waitForSelector('#login', { timeout: 5000 });
      else
        assert.equal(
          await page.evaluate(() => localStorage.getItem('delta:unread-user')),
          kept,
          'that is about the other person by now',
        );
      await ctx.close();
    }
  });

  it('coming back to a page that is still signed in keeps it', async () => {
    const { ctx, page } = await openWith([message('m1', 'u4', 5, 'hello')]);
    await page.waitForSelector('#m1');
    await page.evaluate(() => {
      (window as any).same = true;
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => (window as any).same), true, 'not loaded again');
    await goClient(page, '/settings');
    await page.waitForSelector('text=Where you are signed in');
    await ctx.close();
  });
});
