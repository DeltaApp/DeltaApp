// Sending again after a lost answer, how long a message may be, and getting around by keyboard.
// run: pnpm build && npx tsx --test tests/e2e/send.e2e.mts   (or: pnpm test:e2e)
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { preview, type PreviewServer } from 'vite';
import type { Browser, Locator, Page } from 'playwright';
import { launchBrowser } from './browser.mts';
import { API, auth, contract, frame, logs, message, mockServer, setPage } from './mock.mts';
import { SKEW, signIn, skew } from './signin.mts';

const PORT = 4330;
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

/** half a minute, a hundred times faster */
const FAST = `{ const t = AbortSignal.timeout.bind(AbortSignal); AbortSignal.timeout = (ms) => t(ms / 100); }`;
/** Just enough of the Rust provider for a conversation that can be opened. dm.e2e.mts has a complete stand-in. */
const CRYPTO = `window.__deltaTestCrypto = new Proxy({}, { get: (_, name) => name === 'available' || (async () => (name === 'register' ? { registrationId: 1, identityKey: 'ik', signedPreKey: { id: 1, publicKey: 'a', signature: 'b' }, oneTimePreKeys: [] } : undefined)) });`;
const PHONE =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

async function open(
  path = '/channels/g1/c1',
  o: {
    width?: number;
    height?: number;
    init?: string;
    signedIn?: boolean;
    before?: () => void;
    userAgent?: string;
    dm?: boolean;
  } = {},
) {
  const ctx = await browser.newContext({
    viewport: { width: o.width ?? 1000, height: o.height ?? 700 },
    userAgent: o.userAgent,
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const sock = await mockServer(ctx, page, { dm: o.dm });
  o.before?.();
  await ctx.addInitScript(
    `localStorage.setItem('theme','dark');localStorage.setItem('server','${API}');${o.dm ? CRYPTO : ''}${o.init ?? ''}`,
  );
  if (o.signedIn !== false) {
    await signIn(page, BASE);
    await page.goto('about:blank');
    sock.conns.length = sock.frames.length = errors.length = 0;
  }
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
const openChat = async (o: Parameters<typeof open>[1] = {}) => {
  const t = await open('/channels/g1/c1', o);
  await t.page.waitForSelector('.log .entry');
  await until(() => t.sock.frames.some((f) => f.op === 1));
  return { ...t, box: t.page.locator('#composer-input') };
};
const cors = { 'access-control-allow-origin': BASE, 'access-control-allow-credentials': 'true' };
const focused = (at: Locator) => at.evaluate((el) => el === document.activeElement);

/**
 * What the server does with a message, by turns: `ok`; `lose`: it is stored but the answer gets lost; `drop`: the request never
 * arrives; `hang`: it is stored, but no answer ever comes; `gone`: it was stored before and deleted since. Like the real one it
 * stores a nonce once; an `old` one does not know it.
 */
async function posts(
  page: Page,
  turns: ('ok' | 'lose' | 'drop' | 'hang' | 'gone')[],
  { old = false } = {},
) {
  const got: { content?: string; nonce?: unknown }[] = [];
  const stored = new Map<unknown, ReturnType<typeof message>>();
  await page.route(/\/c1\/messages$/, async (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    const body = JSON.parse(r.request().postData()!);
    const turn = turns[got.push(body) - 1] ?? 'ok';
    if (turn === 'drop') return r.abort();
    if (turn === 'gone')
      return r.fulfill({
        status: 410,
        headers: cors,
        contentType: 'application/json',
        body: '{"message":"This message was already sent, and was deleted since."}',
      });
    let m = old ? undefined : stored.get(body.nonce);
    if (!m) {
      m = message(`m98${got.length}`, 'u1', 0, body.content);
      stored.set(body.nonce, m);
      logs.of('c1').push(m);
    }
    if (turn === 'lose') return r.abort();
    if (turn === 'hang') return;
    return r.fulfill({
      status: 200,
      headers: cors,
      contentType: 'application/json',
      body: JSON.stringify(old ? m : { ...m, nonce: body.nonce }),
    });
  });
  return got;
}
const write = async (page: Page, text: string) => {
  await page.locator('#composer-input').click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
};
const inLog = (page: Page, text: string) =>
  page.locator('.log .entry').getByText(text, { exact: true });

describe('sending again after a lost answer', () => {
  for (const old of [false, true])
    it(`Retry finds the message that did arrive${old ? ', also with a server that knows no nonce' : ''}`, async () => {
      const { ctx, page, errors } = await openChat();
      const got = await posts(page, ['lose'], { old });
      await write(page, 'only once, @NORO');
      const failed = page.locator('.outbox .failed');
      await failed.getByRole('button', { name: 'Retry' }).click();
      await until(async () => (await failed.count()) === 0);
      await inLog(page, 'only once, @NORO').waitFor();
      assert.equal(
        logs.of('c1').filter((m) => m.content.startsWith('only once')).length,
        1,
        'stored once',
      );
      assert.equal(await inLog(page, 'only once, @NORO').count(), 1, 'shown once');
      assert.equal(got.length, 1, 'there was no need to send it again');
      assert.match(String(got[0].nonce), /^.{1,64}$/);
      assert.deepEqual(errors, []);
      await ctx.close();
    });

  it('Retry sends the same nonce, for when the first request is still on its way', async () => {
    const { ctx, page } = await openChat();
    const got = await posts(page, ['drop', 'drop']);
    await write(page, 'try me');
    const retry = page.locator('.outbox .failed').getByRole('button', { name: 'Retry' });
    await retry.click();
    await until(() => got.length === 2);
    await retry.click();
    await inLog(page, 'try me').waitFor();
    assert.equal(got.length, 3);
    assert.equal(new Set(got.map((b) => b.nonce)).size, 1);
    await write(page, 'another one');
    await inLog(page, 'another one').waitFor();
    assert.notEqual(got[3].nonce, got[0].nonce, 'every message has its own');
    await ctx.close();
  });

  it('a message that did arrive is no longer offered to send once the connection is back', async () => {
    const { ctx, page, sock } = await openChat();
    const got = await posts(page, ['lose', 'drop']);
    sock.refuse = true;
    sock.conns[0].close({ code: 1006, reason: 'drop' });
    await write(page, 'did it arrive?');
    await write(page, 'this one did not');
    await until(async () => (await page.locator('.outbox .failed').count()) === 2);
    sock.refuse = false;
    await until(async () => (await page.locator('.outbox .failed').count()) === 1, 15000);
    assert.match(
      await page.locator('.outbox .failed').innerText(),
      /this one did not/,
      'one that did not arrive waits for the reader',
    );
    await inLog(page, 'did it arrive?').waitFor();
    assert.equal(await inLog(page, 'did it arrive?').count(), 1);
    assert.equal(got.length, 2, 'nothing is sent by itself');
    await ctx.close();
  });

  it('two messages with the same words are two messages', async () => {
    const { ctx, page } = await openChat();
    const got = await posts(page, ['drop']);
    await write(page, 'ok');
    await page.locator('.outbox .failed').waitFor();
    await write(page, 'ok');
    await until(async () => (await inLog(page, 'ok').count()) === 1);
    await page.getByRole('button', { name: 'Retry' }).click();
    await until(async () => (await inLog(page, 'ok').count()) === 2);
    assert.equal(got.length, 3);
    await ctx.close();
  });

  it('the pushed message takes the place of the one that is being sent', async () => {
    const { ctx, page, sock } = await openChat();
    const got = await posts(page, ['hang']);
    await write(page, 'slow answer');
    await until(() => got.length === 1);
    await page.getByText('Sending…').waitFor();
    sock.conns.at(-1)!.send(frame(3, { ...logs.of('c1').at(-1)!, nonce: got[0].nonce }));
    await until(async () => (await page.locator('.outbox li').count()) === 0);
    assert.equal(await inLog(page, 'slow answer').count(), 1);
    await ctx.close();
  });

  it('gives up on a server that never answers, so the messages after it are sent', async () => {
    const { ctx, page } = await openChat({ init: FAST });
    const got = await posts(page, ['hang']);
    await write(page, 'into the void');
    await write(page, 'after it');
    await inLog(page, 'after it').waitFor();
    assert.match(
      await page.locator('.outbox .failed').innerText(),
      /into the void[\s\S]*Could not connect/,
    );
    assert.equal(got.length, 2);
    await ctx.close();
  });

  it('gives up on a new token that never comes, and does not send late when it does', async () => {
    const { ctx, page } = await openChat({ init: SKEW + FAST });
    const got = await posts(page, []);
    let silent = true;
    // the page hangs up on a request that gets no answer, so the server never sees it: its cookie stays good
    await page.route(/\/auth\/refresh$/, (r) => (silent ? undefined : r.fallback()));
    await skew(page, 11 * 60_000);
    await write(page, 'needs a new token');
    await page.locator('.outbox .failed').waitFor();
    silent = false;
    // longer than the pause after a refresh that failed
    await page.waitForTimeout(1500);
    assert.equal(got.length, 0, 'half a minute later is too late to send it by itself');
    await page.getByRole('button', { name: 'Retry' }).click();
    await inLog(page, 'needs a new token').waitFor();
    assert.equal(got.length, 1);
    await ctx.close();
  });

  it('gives up on looking for a lost message too', async () => {
    const { ctx, page } = await openChat({ init: FAST });
    const got = await posts(page, ['drop']);
    await write(page, 'where am I');
    const retry = page.locator('.outbox .failed').getByRole('button', { name: 'Retry' });
    await retry.waitFor();
    await page.route(/\/c1\/messages\?/, () => {});
    await retry.click();
    await page.getByText('Sending…').waitFor();
    await retry.waitFor();
    assert.equal(got.length, 1);
    await ctx.close();
  });

  /** an old part of a long channel is on screen; long ago somebody (me) said "ok" */
  const old = (length: number) => ({
    before: () =>
      (logs.set.c1 = Array.from({ length }, (_, i) =>
        message(
          `m1${10000 + i}`,
          i === length - 100 ? 'u1' : 'u2',
          length - i,
          i === length - 100 ? 'ok' : `line ${i}`,
        ),
      )),
  });
  const mine = (text: string) =>
    logs.of('c1').filter((m) => m.author.id === 'u1' && m.content === text).length;

  it('Retry does not take a message of long ago for the lost one', async () => {
    const { ctx, page } = await open('/channels/g1/c1/m110010', old(300));
    await page.getByRole('button', { name: /Jump to the newest/ }).waitFor();
    await posts(page, ['drop']);
    await write(page, 'ok');
    await page.locator('.outbox .failed').getByRole('button', { name: 'Retry' }).click();
    await until(async () => (await page.locator('.outbox li').count()) === 0);
    assert.equal(mine('ok'), 2, 'it was sent');
    await ctx.close();
  });

  it('does not take the same words from just before for the lost message', async () => {
    const before = () =>
      void (logs.set.c1 = [message('m1', 'u2', 3, 'coming?'), message('m2', 'u1', 1, 'yes')]);
    const { ctx, page, sock } = await openChat({ before });
    const got = await posts(page, ['drop']);
    sock.refuse = true;
    sock.conns[0].close({ code: 1006, reason: 'drop' });
    await write(page, 'yes');
    const retry = page.locator('.outbox .failed').getByRole('button', { name: 'Retry' });
    await retry.waitFor();
    const looked = page.waitForResponse(
      (r) => r.request().method() === 'GET' && /\/c1\/messages\?/.test(r.url()),
      { timeout: 15000 },
    );
    sock.refuse = false;
    await looked;
    await page.waitForTimeout(500);
    assert.equal(await retry.count(), 1, 'it did not arrive, so it is still offered');
    await retry.click();
    await until(() => got.length === 2);
    await until(async () => (await inLog(page, 'yes').count()) === 2);
    await ctx.close();
  });

  it('Retry finds the message that did arrive however far up the reader was', async () => {
    const { ctx, page } = await open('/channels/g1/c1/m110010', old(1400));
    await page.getByRole('button', { name: /Jump to the newest/ }).waitFor();
    const got = await posts(page, ['lose'], { old: true });
    await write(page, 'look up here');
    await page.locator('.outbox .failed').getByRole('button', { name: 'Retry' }).click();
    await until(async () => (await page.locator('.outbox li').count()) === 0);
    assert.equal(got.length, 1);
    await ctx.close();
  });

  it('Retry while the app looks for the message itself does not send it twice', async () => {
    const { ctx, page, sock } = await openChat();
    const got = await posts(page, ['lose'], { old: true });
    sock.refuse = true;
    sock.conns[0].close({ code: 1006, reason: 'drop' });
    await write(page, 'once is enough');
    const retry = page.locator('.outbox .failed').getByRole('button', { name: 'Retry' });
    await retry.waitFor();
    let looked = 0;
    await page.route(
      /\/c1\/messages\?/,
      async (r) => (looked++, await new Promise((go) => setTimeout(go, 1000)), r.fallback()),
    );
    sock.refuse = false;
    await until(() => looked > 0, 15000);
    await retry.click();
    await until(async () => (await page.locator('.outbox li').count()) === 0);
    await page.waitForTimeout(1500);
    assert.equal(got.length, 1);
    assert.equal(await inLog(page, 'once is enough').count(), 1);
    await ctx.close();
  });

  it('does not offer to send again what was sent and deleted since', async () => {
    const { ctx, page } = await openChat();
    await posts(page, ['drop', 'gone']);
    await write(page, 'gone by now');
    await page.locator('.outbox .failed').getByRole('button', { name: 'Retry' }).click();
    await page.getByText('This message was already sent, and was deleted since.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Retry' }).count(), 0);
    await page.getByRole('button', { name: 'Discard' }).click();
    await until(async () => (await page.locator('.outbox li').count()) === 0);
    await ctx.close();
  });

  it('signing out takes along what was not sent, so it never goes out under the next account', async () => {
    const { ctx, page } = await openChat();
    const got = await posts(page, ['drop', 'hang']);
    await write(page, 'not sent');
    await page.locator('.outbox .failed').waitFor();
    await write(page, 'on its way');
    await write(page, 'waits behind it');
    await until(() => got.length === 2);
    await page.locator('.account-menu .who').click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.waitForSelector('#login');
    await signIn(page, BASE);
    await page.waitForSelector('.log .entry');
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.outbox li').count(), 0);
    assert.deepEqual(
      got.map((b) => b.content),
      ['not sent', 'on its way'],
    );
    await ctx.close();
  });

  it('keeps the order of quick messages while the list of emoji still loads', async () => {
    const { ctx, page } = await openChat();
    const got = await posts(page, []);
    await page.route(/\.js$/, async (r) => {
      const res = await r.fetch();
      const body = await res.text();
      if (body.includes('grinning face')) await new Promise((go) => setTimeout(go, 700));
      await r.fulfill({ response: res, body });
    });
    await write(page, 'first :joy:');
    assert.equal(await page.locator('.outbox li').count(), 1, 'it is in sight meanwhile');
    await write(page, 'second');
    await until(() => got.length === 2);
    assert.deepEqual(
      got.map((b) => b.content),
      ['first 😂', 'second'],
    );
    await ctx.close();
  });
});

describe('how long a message may be', () => {
  it('counts what people see, and refuses before sending instead of after', async () => {
    const { ctx, page, box } = await openChat();
    const got = await posts(page, []);
    const send = page.getByRole('button', { name: 'Send', exact: true });
    await box.fill('a'.repeat(3599));
    assert.equal(await page.locator('.composer .count').count(), 0, 'nothing to say yet');
    await box.fill('@bob '.repeat(799) + '@bob!'); // 4000 characters, with the marks around the names it would be 5600
    assert.equal((await page.locator('.composer .count').innerText()).trim(), '4000/4000');
    await box.press('Enter');
    await until(() => got.length === 1);
    assert.equal(await box.innerText(), '');

    const long = '🚀'.repeat(3998) + ' :)..'; // an emoji is one character, as for the server
    await box.fill(long);
    assert.match(await page.locator('.composer .count').innerText(), /3 characters too many/);
    assert.equal(await send.isDisabled(), true);
    await box.press('Enter');
    await page.waitForTimeout(200);
    assert.equal(await box.innerText(), long, 'nothing is lost');
    assert.equal(got.length, 1);
    for (let i = 0; i < 3; i++) await box.press('Backspace');
    assert.equal(await send.isDisabled(), false);
    await box.press('Enter');
    await until(() => got.length === 2);
    await ctx.close();
  });
});

describe('without a mouse', () => {
  const more = (page: Page, id: string) => page.locator(`#${id} .more`);

  it('opens the menu of a message, walks to others, and comes back', async () => {
    const { ctx, page, box, errors } = await openChat();
    // the newest message is one stop before the message box
    await more(page, 'm5').focus();
    assert.equal(
      await page.locator('.log .more:not([tabindex="-1"])').count(),
      1,
      'the buttons are one tab stop',
    );
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.composer')), true);
    await page.keyboard.press('Shift+Tab');
    assert.ok(await focused(more(page, 'm5')));
    assert.match(
      (await more(page, 'm5').getAttribute('aria-label'))!,
      /mira: ship it/,
      'says which message',
    );

    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    assert.ok(await focused(more(page, 'm3')));
    await page.keyboard.press('ArrowDown');
    assert.ok(await focused(more(page, 'm4')));
    await page.keyboard.press('Enter');
    const link = page.getByRole('menuitem', { name: 'Copy message link' });
    await link.waitFor();
    const at = (await link.boundingBox())!;
    assert.ok(
      at.x >= 0 && at.x + at.width <= 1000 && at.y >= 0 && at.y + at.height <= 700,
      'inside the window',
    );
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute('role')),
      'menuitem',
    );
    await page.keyboard.press('Escape');
    assert.ok(await focused(more(page, 'm4')), 'the focus is back');
    // typing still goes to the message box
    await page.keyboard.type('hey');
    assert.equal(await box.innerText(), 'hey');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('deletes a message and goes on with the next one', async () => {
    const { ctx, page } = await openChat();
    await more(page, 'm3').focus();
    const remove = async () => {
      await page.keyboard.press('Enter');
      await page.getByRole('menuitem', { name: /Delete message/ }).focus();
      await page.keyboard.press('Enter');
      await page.getByText('Delete this message?').waitFor();
    };
    await remove();
    await page.keyboard.press('Escape');
    await until(() => focused(more(page, 'm3')));
    await remove();
    await page.keyboard.press('Enter');
    await until(async () => (await page.locator('#m3').count()) === 0);
    await until(() => focused(more(page, 'm4')));
    await ctx.close();
  });

  it('the button opens the same menu with the mouse', async () => {
    const { ctx, page } = await openChat();
    await page.locator('#m2').hover();
    await more(page, 'm2').click();
    await page.getByRole('menuitem', { name: 'Copy message link' }).waitFor();
    assert.equal(await page.getByRole('menuitem', { name: 'Copy username' }).count(), 0);
    await page.mouse.click(400, 20);
    await until(async () => (await page.getByRole('menuitem').count()) === 0);
    // a name opens the menu of that person, as in the list of members
    await page.locator('#m2').getByRole('button', { name: 'jules', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Copy username' }).waitFor();
    // pages that are served over plain http have no clipboard: what could not be copied is shown until the next click
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
    await page.getByRole('menuitem', { name: 'Copy username' }).click();
    const told = page.getByRole('dialog', { name: 'Could not copy this: jules' });
    await told.waitFor();
    await page.waitForTimeout(300);
    assert.ok(await told.isVisible(), 'the click that opened it does not close it');
    await told.getByRole('button', { name: 'Close' }).click();
    await until(async () => !(await told.isVisible()));
    await ctx.close();
  });

  it('keeps the focus on the server or channel that is opened', async () => {
    const { ctx, page } = await openChat();
    const server = page
      .getByRole('navigation', { name: 'Servers' })
      .getByRole('link', { name: 'Night Shift' });
    await server.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL('**/channels/g2/c21');
    await page.waitForSelector('.log .entry');
    await page.waitForTimeout(200);
    assert.ok(await focused(server), 'on the server');
    const channel = page.locator('a[href="/channels/g2/c22"].channel');
    await channel.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL('**/channels/g2/c22');
    await page.waitForTimeout(200);
    assert.ok(await focused(channel), 'on the channel');
    await ctx.close();
  });

  it('a list that slides in takes the focus, and gives it back', async () => {
    const { ctx, page } = await openChat({ width: 390, height: 800 });
    const inside = (name: string) =>
      page
        .getByRole('complementary', { name })
        .evaluate((el) => el.contains(document.activeElement));
    const channels = page.getByRole('button', { name: 'Show channels' });
    await channels.focus();
    await page.keyboard.press('Enter');
    await until(() => inside('Servers and channels'));
    await page.keyboard.press('Escape');
    const toggle = page.locator('.topbar').getByRole('button').first();
    await until(() => focused(toggle));
    await page.keyboard.press('Enter');
    await until(() => inside('Servers and channels'));
    await page.locator('a[href="/channels/g1/c2"].channel').focus();
    await page.keyboard.press('Enter');
    await page.waitForURL('**/channels/g1/c2');
    await until(() => focused(toggle));
    await page.getByRole('button', { name: 'Show members' }).focus();
    await page.keyboard.press('Enter');
    await until(() => inside('Members'));
    await page.getByRole('button', { name: 'Close members' }).first().focus();
    await page.keyboard.press('Enter');
    await until(() => focused(page.locator('.topbar').getByRole('button').last()));
    await ctx.close();
  });
});

describe('writing', () => {
  const openDm = async (o: Parameters<typeof open>[1] = {}) => {
    const t = await open('/dm/dm1?with=u2', { ...o, dm: true });
    await t.page.waitForSelector('textarea#composer-input:not([disabled])');
    return { ...t, box: t.page.locator('#composer-input') };
  };

  it('starts wherever one types, in a direct message as in a channel', async () => {
    const dm = await openDm();
    await dm.page.locator('.log').focus();
    await dm.page.keyboard.type('hi');
    assert.equal(await dm.box.inputValue(), 'hi');
    await dm.ctx.close();

    const { ctx, page, box } = await openChat();
    await page.locator('#m5 .more').focus();
    await page.keyboard.press('Control+b'); // a shortcut of the browser
    assert.equal(await focused(box), false);
    // @ on a German keyboard: Windows reports AltGr as Ctrl and Alt
    await page
      .locator('#m5 .more')
      .evaluate((el) =>
        el.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: '@',
            ctrlKey: true,
            altKey: true,
            modifierAltGraph: true,
            bubbles: true,
          }),
        ),
      );
    assert.equal(await focused(box), true);
    // not where a menu listens
    await page.locator('.who').click();
    await page.keyboard.type('x');
    assert.equal(await focused(box), false);
    await ctx.close();
  });

  it('typing in a list that covers the chat closes it, so one sees what is written', async () => {
    const { ctx, page, box } = await openChat({ width: 600 });
    await page.getByRole('button', { name: 'Show channels' }).focus();
    await page.keyboard.press('Enter');
    await until(() => page.locator('#nav').evaluate((el) => el.contains(document.activeElement)));
    await page.keyboard.type('hi');
    assert.equal(await focused(box), true);
    assert.equal(await box.innerText(), 'hi');
    assert.equal(await page.locator('#nav').getAttribute('data-open'), 'false');
    await ctx.close();
  });

  it('Enter starts a new line on a phone, in a direct message as in a channel', async () => {
    const { ctx, page, box } = await openDm({ userAgent: PHONE, width: 390 });
    await box.focus();
    await page.keyboard.type('one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('two');
    assert.equal(await box.inputValue(), 'one\ntwo');
    await ctx.close();
  });
});

describe('a direct message that was not sent', () => {
  it('is marked in the list of conversations', async () => {
    const { ctx, page } = await open('/dm/dm1?with=u2', { dm: true });
    await page.waitForSelector('textarea#composer-input:not([disabled])');
    assert.equal(await page.locator('a.conv').getByLabel('A message was not sent').count(), 0);
    await page.fill('#composer-input', 'nobody can encrypt this'); // see CRYPTO
    await page.keyboard.press('Enter');
    await page.locator('a.conv').getByLabel('A message was not sent').waitFor();
    await page.getByRole('button', { name: 'Discard' }).click();
    await until(
      async () => (await page.locator('a.conv').getByLabel('A message was not sent').count()) === 0,
    );
    await ctx.close();
  });
});

describe('the menus of the account and the server', () => {
  it('close when Tab leads on', async () => {
    const { ctx, page } = await openChat();
    for (const button of ['.who', '.panel-head .title']) {
      await page.locator(button).focus();
      await page.keyboard.press('Enter');
      await page.locator('[role=menuitem]').first().waitFor();
      await page.keyboard.press('Tab');
      await until(
        async () =>
          (await page.locator('.account-menu [role=menu], .panel-head [role=menu]').count()) === 0,
      );
      assert.equal(
        await page.evaluate(() => document.activeElement?.tagName !== 'BODY'),
        true,
        button,
      );
    }
    await ctx.close();
  });
});

describe('the log', () => {
  /** What day it is must not depend on when these tests run: midnight may pass meanwhile. */
  const noon = new Date().setHours(12, 0, 0, 0);
  /** `days` before that one, at this time of the day */
  const at = (days: number, clock: string) => {
    const d = new Date(noon);
    d.setDate(d.getDate() - days);
    const [h, m] = clock.split(':').map(Number);
    d.setHours(h, m);
    return d.toISOString();
  };
  /** The clock of the page starts at that noon, and a test can move it. Timers run a hundred times faster. */
  const CLOCK = `{ const now = Date.now.bind(Date); const Real = Date; let ahead = ${noon} - now(); window.__ahead = (ms) => (ahead += ms);
    window.Date = class extends Real { constructor(...a) { a.length ? super(...a) : super(now() + ahead); } static now() { return now() + ahead; } };
    const every = setInterval; window.setInterval = (f, ms, ...a) => every(f, ms / 100, ...a); }`;
  const separators = (page: Page) => page.locator('.log [role=separator]').allInnerTexts();

  it('names the days and starts a run anew on each, like a direct message', async () => {
    const { ctx, page } = await openChat({
      init: CLOCK,
      before: () =>
        (logs.set.c1 = [
          { ...message('m70', 'u2', 0, 'long ago'), createdAt: at(400, '12:00') },
          { ...message('m71', 'u2', 0, 'before midnight'), createdAt: at(1, '23:58') },
          { ...message('m72', 'u2', 0, 'after midnight'), createdAt: at(0, '00:01') },
        ]),
    });
    const days = await separators(page);
    assert.equal(days.length, 3, 'the first message has its day too');
    assert.match(days[0], /\d{4}/, 'with the year when it is not this one');
    assert.deepEqual(days.slice(1), ['Yesterday', 'Today']);
    assert.equal(await page.locator('#m72 .name').innerText(), 'mira', 'a new day says who writes');
    await ctx.close();
  });

  it('"Today" becomes "Yesterday" at midnight, also in an app that stays open', async () => {
    const { ctx, page } = await openChat({
      init: CLOCK,
      before: () =>
        (logs.set.c1 = [{ ...message('m70', 'u2', 0, 'hello'), createdAt: at(0, '11:59') }]),
    });
    assert.deepEqual(await separators(page), ['Today']);
    await page.evaluate(`window.__ahead(24 * 3600_000)`);
    await until(async () => (await separators(page))[0] === 'Yesterday');
    await ctx.close();
  });

  it('shows where a channel begins, also when there are messages', async () => {
    const { ctx, page } = await openChat({
      before: () =>
        (logs.set.c1 = Array.from({ length: 150 }, (_, i) =>
          message(`m1${1000 + i}`, 'u2', 150 - i, `line ${i}`),
        )),
    });
    const start = page.getByText('This is the start of #general');
    assert.equal(await start.count(), 0, 'there is more above');
    await page.locator('.log').evaluate((el) => void (el.scrollTop = 0));
    await page.waitForSelector('#m11000');
    // that there is nothing before it is known once it was asked for
    await page.locator('.log').evaluate((el) => void (el.scrollTop = 0));
    await start.waitFor({ state: 'attached' });
    assert.equal(await page.getByText('No messages yet').count(), 0);
    await ctx.close();
  });

  it('says when earlier messages could not be loaded, and tries again when asked', async () => {
    const { ctx, page } = await openChat({
      before: () =>
        (logs.set.c1 = Array.from({ length: 150 }, (_, i) =>
          message(`m1${1000 + i}`, 'u2', 150 - i, `line ${i}`),
        )),
    });
    let asked = 0;
    let down = true;
    await page.route(/before=/, (r) => (asked++, down ? r.abort() : r.fallback()));
    await page.locator('.log').evaluate((el) => void (el.scrollTop = 0));
    const note = page.getByRole('alert').getByText('Could not load earlier messages');
    await note.waitFor();
    await page.waitForTimeout(300);
    assert.equal(asked, 1, 'not over and over');
    down = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.waitForSelector('#m11000');
    assert.equal(await note.count(), 0);
    await ctx.close();
  });

  it('says when the newest messages could not be loaded', async () => {
    const { ctx, page } = await openChat({
      before: () =>
        (logs.set.c1 = Array.from({ length: 300 }, (_, i) =>
          message(`m1${1000 + i}`, 'u2', 300 - i, `line ${i}`),
        )),
    });
    await page.goto(BASE + '/channels/g1/c1/m11010');
    const present = page.getByRole('button', { name: /Jump to the newest/ });
    await present.waitFor();
    await page.route(/messages\?page=1/, (r) => r.abort());
    await present.click();
    await page.getByText('Could not load the newest messages').waitFor();
    await ctx.close();
  });

  it('calls people without an account the same as direct messages do', async () => {
    const { ctx, page } = await openChat({
      before: () =>
        (logs.set.c1 = [
          {
            ...message('m70', 'u2', 1, 'bye'),
            author: {
              ...message('x', 'u2', 0).author,
              id: 'u1',
              username: 'deleted',
              deleted: true,
              system: true,
            },
          },
        ]),
    });
    assert.equal(await page.locator('#m70 .name').innerText(), 'Deleted user');
    assert.equal(
      await page.locator('#m70 button.name').count(),
      0,
      'there is nothing to do with them',
    );
    await ctx.close();
  });

  it('shows what the server does when staff delete an account: the messages stay, without the name', async () => {
    const { ctx, page } = await openChat();
    await page.route(/\/users\/u2$/, (r) =>
      r.request().method() === 'DELETE' ? r.fulfill({ status: 204, headers: cors }) : r.fallback(),
    );
    await page.locator('#m1 button.name').click();
    await page.getByRole('menuitem', { name: 'Delete user' }).click();
    await page
      .getByText(
        'Their messages stay, without their name. Their name and picture are deleted for good after 90 days.',
      )
      .waitFor();
    await page.fill('#delete-user-confirm', 'mira');
    await page.locator('dialog[open] button[type=submit]').click();
    await until(async () => (await page.locator('#m1 .name').innerText()) === 'Deleted user');
    assert.match(await page.locator('#m1 .content').innerText(), /0\.2\.3 build/);
    await ctx.close();
  });

  it('marks a channel in which a message was not sent', async () => {
    const { ctx, page } = await openChat();
    await posts(page, ['drop']);
    await write(page, 'lost on the way');
    await page.locator('.outbox .failed').waitFor();
    await page.locator('a[href="/channels/g1/c2"].channel').click();
    await page.waitForURL('**/channels/g1/c2');
    const mark = page
      .locator('a[href="/channels/g1/c1"].channel')
      .getByLabel('A message was not sent');
    await mark.waitFor();
    await page.locator('a[href="/channels/g1/c1"].channel').click();
    await page.getByRole('button', { name: 'Discard' }).click();
    await until(async () => (await mark.count()) === 0);
    await ctx.close();
  });

  it('has even gaps in a run of messages', async () => {
    const { ctx, page } = await openChat({
      before: () =>
        (logs.set.c1 = Array.from({ length: 5 }, (_, i) =>
          message(`m7${i}`, 'u2', 5 - i, `line ${i}`),
        )),
    });
    const tops = await page
      .locator('.log .content')
      .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().top));
    const gaps = tops.slice(1).map((y, i) => Math.round((y - tops[i]) * 10) / 10);
    assert.equal(new Set(gaps).size, 1, `gaps of ${gaps.join(', ')} px`);
    await ctx.close();
  });
});

describe('signing in', () => {
  it('leads on to the message that was asked for', async () => {
    const { ctx, page } = await open('/channels/g1/c2/m3', { signedIn: false });
    await page.fill('#login', 'noro');
    await page.fill('#password', 'hunter22');
    await page.check('#terms');
    await page.click('button[type=submit]');
    await page.waitForURL('**/channels/g1/c2');
    await page.waitForSelector('#m3');
    await ctx.close();
  });

  it('does not lead anywhere else, whoever wrote the address', async () => {
    for (const to of [
      '/auth/logout',
      'https://evil.example/channels/x',
      '//evil.example/channels/x',
      '/channels/../auth/logout',
      'javascript:alert(1)',
      '/\\evil.example/channels',
    ]) {
      const { ctx, page } = await open('/?to=' + encodeURIComponent(to), { signedIn: false });
      await page.fill('#login', 'noro');
      await page.fill('#password', 'hunter22');
      await page.check('#terms');
      await page.click('button[type=submit]');
      await page.waitForSelector('.log .entry, .fault');
      assert.equal(new URL(page.url()).origin, BASE, to);
      assert.equal(auth.logouts, 0, to);
      await ctx.close();
    }
  });

  it('takes a short password: the server decides', async () => {
    const { ctx, page } = await open('/', { signedIn: false });
    await page.fill('#login', 'noro');
    await page.fill('#password', 'short');
    await page.check('#terms');
    await page.click('button[type=submit]');
    await page.getByRole('alert').getByText('Invalid credentials').waitFor();
    await ctx.close();
  });
});

describe('settings', () => {
  it('keeps the list of sessions when one could not be ended, and says why in plain words', async () => {
    const { ctx, page } = await open('/settings');
    await page.getByText('Delta on a phone').waitFor();
    await page.route(/\/auth\/sessions\/s2$/, (r) =>
      r.request().method() === 'DELETE'
        ? r.fulfill({
            status: 429,
            headers: cors,
            contentType: 'application/json',
            body: '{"message":"Too Many Requests"}',
          })
        : r.fallback(),
    );
    await page.locator('.sessions li', { hasText: 'Delta on a phone' }).getByRole('button').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
    await page
      .getByRole('alert')
      .getByText('Too many tries. Wait a minute and try again.')
      .waitFor();
    assert.equal(await page.getByText('Delta on a phone').count(), 1);
    await ctx.close();
  });

  it('offers to load the sessions again', async () => {
    let down = true;
    const { ctx, page } = await open('/settings');
    // left while its refresh is on its way, the page would lose the new cookie, and the fake server refuses the old one
    await page.getByText('Delta on a phone').waitFor();
    await page.route(/\/auth\/sessions$/, (r) =>
      down && r.request().method() === 'GET'
        ? r.fulfill({
            status: 500,
            headers: cors,
            contentType: 'application/json',
            body: '{"message":"Internal Server Error"}',
          })
        : r.fallback(),
    );
    await page.reload();
    await page.getByRole('alert').getByText('The server had a problem').waitFor();
    down = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByText('Delta on a phone').waitFor();
    assert.equal(await page.locator('.sessions').getByRole('alert').count(), 0);
    await ctx.close();
  });
});

describe('the image scanner', () => {
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );

  it('says so when a file is no picture, and checks the next one', async () => {
    const { ctx, page, errors } = await open('/imgscan');
    await page.setInputFiles('#file', {
      name: 'notes.png',
      mimeType: 'image/png',
      buffer: Buffer.from('not a picture'),
    });
    await page.getByRole('alert').getByText('could not be read as an image').waitFor();
    assert.equal(page.workers().length, 0, 'the model is loaded when there is something to check');
    await page.setInputFiles('#file', { name: 'dot.png', mimeType: 'image/png', buffer: PNG });
    await page.locator('.seal.clear, .seal.flagged').waitFor({ timeout: 30_000 });
    assert.equal(await page.getByRole('alert').count(), 0);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('gives up on a model that does not load, and starts anew with the next image', async () => {
    const { ctx, page } = await open('/imgscan', {
      init: `{ const now = performance.now.bind(performance); performance.now = () => now() * (window.__faster ?? 100); }`,
    });
    let down = true;
    await ctx.route('**/models/**', (r) => (down ? r.abort() : r.continue()));
    await page.setInputFiles('#file', { name: 'dot.png', mimeType: 'image/png', buffer: PNG });
    await page.getByRole('alert').getByText('The image could not be checked').waitFor();
    down = false;
    await page.evaluate('window.__faster = 1');
    await page.setInputFiles('#file', { name: 'again.png', mimeType: 'image/png', buffer: PNG });
    await page.locator('.seal.clear, .seal.flagged').waitFor({ timeout: 30_000 });
    await ctx.close();
  });
});

describe('GIF search', () => {
  it('says when it was asked too often', async () => {
    const { ctx, page } = await openChat();
    await page.getByRole('button', { name: 'GIFs' }).click();
    await page.route(/\/gif$/, (r) =>
      r.fulfill({
        status: 429,
        headers: cors,
        contentType: 'application/json',
        body: '{"message":"Too Many Requests"}',
      }),
    );
    await page.getByRole('searchbox').fill('cats');
    await page
      .getByRole('alert')
      .getByText('Too many searches. Wait a minute and try again.')
      .waitFor();
    await ctx.close();
  });
});

describe('what the app starts', () => {
  it('no image classifier unless it is used', async () => {
    const { ctx, page } = await openChat();
    await page.waitForTimeout(500);
    assert.equal(page.workers().length, 0);
    await ctx.close();
  });
});

describe('the message overlay', () => {
  it('leads to the start page in a normal browser, without an error', async () => {
    const { ctx, page, errors } = await open('/app/overlay', { signedIn: false });
    await page.waitForSelector('#login');
    assert.equal(new URL(page.url()).pathname, '/');
    assert.deepEqual(errors, []);
    // its see-through background must not stay behind
    assert.equal(
      await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
      'rgb(20, 21, 26)',
    );
    await ctx.close();
  });
});
