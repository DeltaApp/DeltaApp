// run: pnpm build && npx tsx --test tests/e2e/app.e2e.mts   (or: pnpm test:e2e)
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { preview, type PreviewServer } from 'vite';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from './browser.mts';
import {
  API,
  auth,
  contract,
  frame,
  guilds,
  logs,
  message,
  mockServer,
  type Socket,
} from './mock.mts';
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
afterEach(() => assert.deepEqual(contract.splice(0), []));
after(async () => {
  await browser?.close();
  await server?.close();
});

async function open(
  path: string,
  opts: {
    theme?: 'dark' | 'light';
    token?: boolean;
    server?: Parameters<typeof mockServer>[2];
    width?: number;
    height?: number;
  } = {},
) {
  const theme = opts.theme ?? 'dark';
  const ctx = await browser.newContext({
    viewport: { width: opts.width ?? 1000, height: opts.height ?? 700 },
    colorScheme: theme,
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const sock = await mockServer(ctx, page, opts.server);
  await ctx.addInitScript(
    `localStorage.setItem('theme','${theme}');localStorage.setItem('server','${API}');`,
  );
  if (opts.token !== false) {
    await signIn(page, BASE);
    // the page it lands on connects too: start over, so conns[0] is the page under test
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
const openChat = async () => {
  const t = await open('/channels/g1/c1');
  await t.page.waitForSelector('#m1');
  await until(() => t.sock.conns.length > 0 && t.sock.frames.some((f) => f.op === 1));
  return t;
};
/** the connection breaks, `meanwhile` happens without a push, and it comes back */
const away = async (sock: Socket, meanwhile: () => unknown) => {
  const conns = sock.conns.length;
  sock.refuse = true;
  sock.conns.at(-1)!.close({ code: 1006, reason: 'drop' });
  await until(() => sock.conns.length > conns);
  meanwhile();
  sock.refuse = false;
};

describe('chat', () => {
  it('shows messages with avatars and no page errors', async () => {
    const { ctx, page, errors } = await openChat();
    assert.equal(await page.locator('div[id^="m"]').count(), 5);
    assert.ok((await page.locator('img[src*="/avatars/"]').count()) > 0, 'avatars render');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('identifies, then joins the channels of every server', async () => {
    const { ctx, sock } = await openChat();
    assert.deepEqual(sock.frames[0], { op: 7, d: { type: 'Bearer', token: auth.last() } });
    assert.deepEqual(sock.frames.find((f) => f.op === 1)!.d.channels, [
      'c1',
      'c2',
      'c3',
      'c21',
      'c22',
    ]);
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

  it('a broken or empty message does not take the others down with it', async () => {
    const { ctx, page, sock, errors } = await openChat();
    sock.conns[0].send(
      frame(3, { ...message('m960', 'u2', 0, 'broken embed'), embeds: [{ type: 'image' }] }),
    );
    sock.conns[0].send(frame(3, message('m961', 'u2', 0, '')));
    sock.conns[0].send(frame(3, message('m962', 'u2', 0, 'still here')));
    await page.waitForFunction(() => document.body.innerText.includes('still here'));
    assert.equal(await page.locator('#m1').count(), 1);
    assert.deepEqual(errors, []);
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
    await page.setViewportSize({ width: 800, height: 600 });
    const at = (await page.locator('.banner').boundingBox())!;
    assert.ok(
      at.x > (await page.locator('.screen').boundingBox())!.x && at.x + at.width < 800,
      'beside the channels, not under them',
    );
    sock.refuse = false; // and comes back
    await until(async () => (await page.locator('.banner').count()) === 0, 15000);
    assert.ok(sock.frames.filter((f) => f.op === 7).length >= 2, 'identifies again');
    await ctx.close();
  });

  it('loads what was sent while the socket was down', async () => {
    const { ctx, page, sock } = await openChat();
    const asked: (string | null)[] = [];
    await page.route(/\/messages\?/, (r) => {
      if (sock.conns.length > 1) asked.push(new URL(r.request().url()).searchParams.get('after')); // the ones before are from opening the channel
      return r.fallback();
    });
    await away(sock, () =>
      logs.of('c1').push(message('m950', 'u2', 0, 'sent while you were away')),
    );
    await page.waitForSelector('#m950', { timeout: 15000 });
    await until(() => asked.length > 2);
    await page.waitForTimeout(300);
    assert.deepEqual(
      asked,
      ['m5', 'm950', null],
      'asks for what came after the last message, until there is nothing more, and then for the ones it shows',
    );
    assert.equal(await page.locator('div[id^="m"]').count(), 6, 'the messages already shown stay');
    await ctx.close();
  });

  it('shows what was edited and deleted while the socket was down', async () => {
    const { ctx, page, sock } = await openChat();
    await away(sock, () => {
      logs.set.c1 = logs
        .of('c1')
        .filter((m) => m.id !== 'm2')
        .map((m) => (m.id === 'm3' ? { ...m, content: 'changed meanwhile' } : m));
    });
    await page.locator('#m3').getByText('changed meanwhile').waitFor({ timeout: 15000 });
    assert.deepEqual(
      await page.locator('div[id^="m"]').evaluateAll((all) => all.map((el) => el.id)),
      ['m1', 'm3', 'm4', 'm5'],
    );
    await ctx.close();
  });

  it('a spoiler that was opened stays open when something else happens, and an edit hides what it brings', async () => {
    const { ctx, page, sock } = await openChat();
    sock.say(message('m970', 'u2', 0, 'it was ||the butler||'));
    const [hidden, shown] = [
      page.locator('#m970 .spoiler[role=button]'),
      page.locator('#m970 .spoiler.shown'),
    ];
    await hidden.click();
    await shown.waitFor();
    sock.say(message('m971', 'u2', 0, 'really?'));
    await page.waitForSelector('#m971');
    sock.conns.at(-1)!.send(frame(4, message('m971', 'u2', 0, 'no way')));
    await page.locator('#m971').getByText('no way').waitFor();
    sock.conns.at(-1)!.send(frame(5, { id: 'm971', channelId: 'c1' }));
    await until(async () => (await page.locator('#m971').count()) === 0);
    assert.equal(await shown.innerText(), 'the butler');
    sock.conns.at(-1)!.send(frame(4, message('m970', 'u2', 0, 'it was ||the cook||')));
    await hidden.getByText('the cook').waitFor();
    assert.equal(await shown.count(), 0);
    await ctx.close();
  });

  it('shows what you sent while the socket was down, and what others sent before it', async () => {
    const { ctx, page, sock } = await openChat();
    sock.refuse = true;
    sock.conns[0].close({ code: 1006, reason: 'drop' });
    await until(() => sock.conns.length > 1);
    sock.say(message('m961', 'u2', 0, 'said before yours'));
    await page.locator('#composer-input').click();
    await page.keyboard.type('sent without a socket');
    await page.keyboard.press('Enter');
    await page.locator('[id^="m99"]').getByText('sent without a socket').waitFor();
    assert.equal(await page.locator('#m961').count(), 0);
    sock.refuse = false;
    await page.waitForSelector('#m961', { timeout: 15000 });
    assert.equal(await page.getByText('sent without a socket').count(), 1, 'shown once');
    await ctx.close();
  });

  it('shows what was sent while the channel was still loading', async () => {
    const { ctx, page, sock } = await openChat();
    let answer = () => {};
    const slow = new Promise<void>((r) => (answer = r));
    const read = new Promise<void>((done) => {
      void page.route(/\/c2\/messages\?page=1/, async (r) => {
        done();
        await slow;
        await r.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: {
            'access-control-allow-origin': BASE,
            'access-control-allow-credentials': 'true',
          },
          body: JSON.stringify({ currentPage: 1, pages: 1, messages: logs.of('c2').slice(0, 5) }),
        });
      });
    });
    await page.locator('a[href="/channels/g1/c2"]').click();
    await read;
    sock.say(message('m962', 'u2', 0, 'while you were on your way', 'c2'));
    await page.waitForTimeout(100);
    answer();
    await page.waitForSelector('#m962');
    await ctx.close();
  });

  it('loads earlier messages once, also when you leave and come back meanwhile', async () => {
    const t = await open('/settings');
    const { ctx, page, sock, errors } = t;
    logs.set.c1 = Array.from({ length: 300 }, (_, i) =>
      message(`m1${1000 + i}`, 'u2', 300 - i, `line ${i}`),
    );
    await goClient(page, '/channels/g1/c1');
    await page.waitForSelector('#m11299');
    const cors = {
      'access-control-allow-origin': BASE,
      'access-control-allow-credentials': 'true',
    };
    const answers: (() => void)[] = [];
    await page.route(/before=m11200/, async (r) => {
      await new Promise<void>((go) => answers.push(go));
      await r.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: cors,
        body: JSON.stringify({ currentPage: 1, pages: 3, messages: logs.of('c1').slice(100, 200) }),
      });
    });
    const up = () => page.locator('.log').evaluate((el) => void (el.scrollTop = 0));
    await up();
    await until(() => answers.length === 1);
    await page.locator('a[href="/channels/g1/c2"]').click();
    await page.waitForSelector('#m5');
    await page.locator('a[href="/channels/g1/c1"]').click();
    await page.waitForSelector('#m11299');
    await page.waitForTimeout(200);
    await up();
    await until(() => answers.length === 2);
    answers.forEach((go) => go());
    await page.waitForSelector('#m11100');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#m11100').count(), 1);
    sock.say(message('m963', 'u2', 0, 'still alive'));
    await page.waitForSelector('#m963');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('a link to a deleted message says so, and leaves the other channels alone', async () => {
    const { ctx, page, sock } = await openChat();
    await goClient(page, '/channels/g1/c1/m404');
    await page.getByText('That message was deleted').waitFor();
    assert.equal(await page.locator('#m5').count(), 1, 'the channel stays as it was');
    await page.locator('a[href="/channels/g1/c2"]').click();
    await page.waitForURL('**/channels/g1/c2');
    await until(async () => (await page.getByText('That message was deleted').count()) === 0);
    assert.equal(await page.getByText('You are reading older messages').count(), 0);
    sock.say(message('m964', 'u2', 0, 'live', 'c2'));
    await page.waitForSelector('#m964');
    // opened directly there is nothing else on screen yet: the newest messages are shown
    await page.goto(BASE + '/channels/g1/c1/m404');
    await page.getByText('That message was deleted').waitFor();
    await page.waitForSelector('#m5');
    await ctx.close();
  });

  it('keeps following after a message taller than the window', async () => {
    const { ctx, page, sock } = await openChat();
    const fromEnd = () =>
      page.locator('.log').evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
    sock.say(
      message('m966', 'u2', 0, Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n')),
    );
    await page.waitForSelector('#m966');
    await until(async () => (await fromEnd()) < 2);
    sock.say(message('m967', 'u2', 0, 'right after it'));
    await page.waitForSelector('#m967');
    await until(async () => (await fromEnd()) < 2);
    // someone reading further up is left alone, and told that there is more
    await page.locator('.log').evaluate((el) => void (el.scrollTop = 0));
    const jump = page.getByRole('button', { name: 'Jump to bottom' });
    await jump.waitFor();
    sock.say(message('m968', 'u2', 0, 'not in sight'));
    await page.waitForSelector('#m968', { state: 'attached' });
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.log').evaluate((el) => el.scrollTop), 0);
    // also only a little further up
    await jump.click();
    await until(async () => (await fromEnd()) < 2 && !(await jump.isVisible()));
    await page.locator('.log').evaluate((el) => void (el.scrollTop -= 300));
    await page.waitForTimeout(200);
    assert.equal(await jump.isVisible(), false);
    sock.say(message('m969', 'u2', 0, 'just below'));
    await jump.waitFor();
    assert.ok((await fromEnd()) > 290);
    // your own message takes you to the end
    await page.locator('#composer-input').click();
    await page.keyboard.type('mine');
    await page.keyboard.press('Enter');
    await until(async () => (await fromEnd()) < 2 && !(await jump.isVisible()));
    await ctx.close();
  });

  it('sends quick messages in the order they were written', async () => {
    const { ctx, page } = await openChat();
    const cors = {
      'access-control-allow-origin': BASE,
      'access-control-allow-credentials': 'true',
    };
    const got: string[] = [];
    await page.route(/\/c1\/messages$/, async (r) => {
      if (r.request().method() !== 'POST') return r.fallback();
      const { content } = JSON.parse(r.request().postData()!);
      if (content === 'one') await new Promise((go) => setTimeout(go, 400)); // the first one is slow on its way
      got.push(content);
      await r.fulfill({
        status: 200,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify(message(`m98${got.length}`, 'u1', 0, content)),
      });
    });
    await page.locator('#composer-input').click();
    for (const text of ['one', 'two', 'three']) {
      await page.keyboard.type(text);
      await page.keyboard.press('Enter');
    }
    await until(() => got.length === 3);
    assert.deepEqual(got, ['one', 'two', 'three']);
    await ctx.close();
  });

  it('keeps a very tall picture small', async () => {
    const { ctx, page, sock } = await openChat();
    sock.say({
      ...message('m965', 'u2', 0),
      embeds: [{ type: 'image', image: { url: 'https://cdn.test/tall.png', width: 420 } }] as any,
    });
    const img = page.locator('#m965 img[src*="tall"]');
    await img.waitFor();
    await until(() => img.evaluate((el: HTMLImageElement) => el.naturalHeight === 3000));
    assert.ok((await img.boundingBox())!.height <= 422);
    // the server says 0 when the sender gave no size
    sock.say({
      ...message('m9651', 'u2', 0),
      embeds: [
        { type: 'image', image: { url: 'https://cdn.test/plain.png', width: 0, height: 0 } },
      ] as any,
    });
    const plain = page.locator('#m9651 img[src*="plain"]');
    await until(async () => ((await plain.boundingBox())?.height ?? 0) > 50);
    await ctx.close();
  });

  it('says so when a message could not be deleted', async () => {
    const { ctx, page } = await openChat();
    const cors = {
      'access-control-allow-origin': BASE,
      'access-control-allow-credentials': 'true',
    };
    let status = 429;
    await page.route(/\/messages\/m3$/, (r) =>
      r.request().method() === 'DELETE'
        ? r.fulfill({ status, headers: cors, contentType: 'application/json', body: '{}' })
        : r.fallback(),
    );
    const del = async () => {
      await page.locator('#m3 .content').click({ button: 'right' });
      await page.getByRole('menuitem', { name: /Delete message/ }).click({ modifiers: ['Shift'] });
    };
    await del();
    await page.getByText('Too many tries').waitFor();
    assert.equal(await page.locator('#m3').count(), 1);
    await page.mouse.click(5, 5);
    status = 404;
    await del();
    await until(async () => (await page.locator('#m3').count()) === 0);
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
      await skip.evaluate(
        (e) => document.querySelector('a[href], button, input, [tabindex]') === e,
      ),
      true,
      'first focusable element on the page',
    );
    await skip.focus();
    assert.ok((await skip.boundingBox())!.y >= 0, 'visible while focused');
    await page.keyboard.press('Enter');
    assert.equal(
      await page.locator('#composer-input').evaluate((e) => e === document.activeElement),
      true,
    );
    await ctx.close();
  });
});

describe('keyboard', () => {
  it('Enter opens the focused channel, and typing goes to the message box', async () => {
    const { ctx, page } = await openChat();
    const link = page.locator('a[href="/channels/g1/c2"]').first();
    await link.focus();
    await page.keyboard.press('Shift');
    assert.ok(
      await link.evaluate((el) => el === document.activeElement),
      'a key that types nothing leaves the focus alone',
    );
    await page.keyboard.press('Enter');
    await page.waitForURL('**/channels/g1/c2');
    await link.focus();
    await page.keyboard.press('h');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'composer-input');
    await ctx.close();
  });
});

describe('servers', () => {
  const rail = (page: Page) => page.getByRole('navigation', { name: 'Servers' });

  it('lists the servers, marks news in the others and opens one where you left it', async () => {
    const { ctx, page, sock, errors } = await openChat();
    assert.equal(
      await rail(page).getByRole('link').count(),
      2,
      'no direct messages on the web, where they cannot work',
    );
    assert.equal(
      await rail(page).getByRole('link', { name: 'Delta HQ' }).getAttribute('aria-current'),
      'true',
    );
    sock.conns[0].send(frame(3, message('m970', 'u2', 0, 'over here', 'c22')));
    await rail(page).getByRole('link', { name: 'Night Shift, 1 unread message' }).click();
    await page.waitForURL('**/channels/g2/c21');
    await page.locator('a[href="/channels/g2/c22"]').click();
    await page.waitForURL('**/channels/g2/c22');
    await until(
      async () =>
        (await rail(page).getByRole('link', { name: 'Night Shift', exact: true }).count()) === 1,
    );
    await rail(page).getByRole('link', { name: 'Delta HQ' }).click();
    await page.waitForURL('**/channels/g1/c1');
    await rail(page).getByRole('link', { name: 'Night Shift' }).click();
    await page.waitForURL('**/channels/g2/c22');
    assert.equal(sock.conns.length, 1, 'one connection for all of them');
    // the app starts where you were
    await page.goto(BASE + '/app');
    await page.waitForURL('**/channels/g2/c22');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('counts a mention in another server', async () => {
    const { ctx, page, sock } = await openChat();
    const m = {
      ...message('m971', 'u2', 0, 'hey <@noro>', 'c21'),
      guildId: 'g2',
      mentions: { u1: 'noro' },
    };
    sock.conns[0].send(frame(6, m));
    sock.conns[0].send(frame(3, m));
    await rail(page)
      .getByRole('link', { name: 'Night Shift, 1 unread message, 1 mention' })
      .waitFor();
    assert.equal(await rail(page).locator('.count').innerText(), '1');
    await ctx.close();
  });

  it('creates a server and opens it', async () => {
    const { ctx, page, sock } = await openChat();
    await rail(page).getByRole('button', { name: 'Add a server' }).click();
    await page.getByLabel('Create a server').fill('Book club');
    await page.getByRole('button', { name: 'Create' }).click();
    await page.waitForURL('**/channels/g9/c91');
    await rail(page).getByRole('link', { name: 'Book club' }).waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 0);
    await until(() => sock.frames.some((f) => f.op === 1 && f.d.channels.includes('c91')));
    await ctx.close();
  });

  it('joins with an ID or a link, says what is wrong otherwise, and leaves again', async () => {
    const { ctx, page, sock } = await openChat();
    await rail(page).getByRole('button', { name: 'Add a server' }).click();
    const id = page.getByLabel('Join a server');
    const join = page.getByRole('button', { name: 'Join' });
    await id.fill('hello');
    await join.click();
    await page.getByRole('alert').getByText('That is not a server ID').waitFor();
    await id.fill('g404');
    await join.click();
    await page.getByRole('alert').getByText('There is no server with that ID').waitFor();
    await id.fill('https://deltaapp.net/channels/g7/c71');
    await join.click();
    await page.waitForURL('**/channels/g7/c71');
    await until(() => sock.frames.some((f) => f.op === 1 && f.d.channels.includes('c71')));

    await page.getByRole('button', { name: 'Open House' }).click();
    await page.getByRole('menuitem', { name: 'Leave server' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Leave server' }).click();
    await page.waitForURL('**/channels/g1/c1');
    assert.equal(await rail(page).getByRole('link', { name: 'Open House' }).count(), 0);
    await until(() => sock.frames.some((f) => f.op === 2 && f.d.channels.includes('c71')));
    // your own server cannot be left, so it is not offered
    await page.getByRole('button', { name: 'Delta HQ' }).click();
    assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), [
      'Copy server ID',
      'Edit server',
      'Blocked people',
      'Delete server',
    ]);
    await ctx.close();
  });

  it('forgets the unread messages of a server you left', async () => {
    const { ctx, page, sock } = await openChat();
    sock.say({ ...message('m972', 'u2', 0, 'news', 'c22'), guildId: 'g2' });
    await until(async () => (await page.title()).startsWith('(1)'));
    await rail(page).getByRole('link', { name: 'Night Shift' }).click();
    await page.waitForURL('**/channels/g2/c21');
    await page.getByRole('button', { name: 'Night Shift' }).click();
    await page.getByRole('menuitem', { name: 'Leave server' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Leave server' }).click();
    await page.waitForURL('**/channels/g1/c1');
    await until(async () => !(await page.title()).startsWith('('));
    await ctx.close();
  });

  it('leads away from a server that was deleted', async () => {
    const { ctx, page } = await openChat();
    await rail(page).getByRole('link', { name: 'Night Shift' }).click();
    await page.waitForURL('**/channels/g2/c21');
    const cors = {
      'access-control-allow-origin': BASE,
      'access-control-allow-credentials': 'true',
    };
    await page.route(/\/channels\/g2\//, (r) =>
      r.fulfill({
        status: 404,
        headers: cors,
        contentType: 'application/json',
        body: '{"message":"Not Found"}',
      }),
    );
    guilds.list = guilds.list.filter((g) => g.id !== 'g2');
    await page.locator('a[href="/channels/g2/c22"]').click();
    await page.getByRole('link', { name: 'Go to your servers' }).click();
    await page.waitForURL('**/channels/g1/c1');
    assert.equal(await rail(page).getByRole('link', { name: 'Night Shift' }).count(), 0);
    await ctx.close();
  });

  it('someone in no server is offered to create or join one', async () => {
    const { ctx, page } = await openChat();
    guilds.list = [];
    await page.goto(BASE + '/app');
    await page.getByRole('heading', { name: 'You are not in a server yet' }).waitFor();
    await page.getByLabel('Create a server').fill('First');
    await page.getByRole('button', { name: 'Create' }).click();
    await page.waitForURL('**/channels/g9/c91');
    await ctx.close();
  });

  it('says so when a server or channel cannot be opened, with the servers still there', async () => {
    const { ctx, page } = await open('/channels/g5/c1');
    await page.getByText('You are not in this server').waitFor();
    await rail(page).getByRole('link', { name: 'Delta HQ' }).click();
    await page.waitForSelector('#m1');
    await goClient(page, '/channels/g1/c999');
    await page.getByText('This channel does not exist').waitFor();
    await ctx.close();
  });

  it('says so when a server has no channel you can read, with the servers still there', async () => {
    const { ctx, page, errors } = await open('/settings');
    guilds.list = guilds.list.map((g) =>
      g.id === 'g2'
        ? { ...g, channels: g.channels.map((c) => ({ ...c, members: [], permissions: 0 })) }
        : g,
    );
    await goClient(page, '/channels/g2');
    await page.locator('main').getByText('This server has no channel you can read').waitFor();
    await rail(page).getByRole('link', { name: 'Delta HQ' }).click();
    await page.waitForSelector('#m1');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('keeps what you were writing in each channel', async () => {
    const { ctx, page } = await openChat();
    const box = page.locator('#composer-input');
    await box.click();
    await page.keyboard.type('half a thought');
    await page.locator('a[href="/channels/g1/c2"]').click();
    await page.waitForURL('**/channels/g1/c2');
    await until(async () => (await box.innerText()) === '');
    await page.locator('a[href="/channels/g1/c1"]').click();
    await until(async () => (await box.innerText()) === 'half a thought');
    await ctx.close();
  });

  it('opens a menu for a member, by mouse and keyboard', async () => {
    const t = await open('/channels/g1/c1', { width: 1280 });
    const { ctx, page } = t;
    const members = page.getByRole('complementary', { name: 'Members' });
    await members.getByRole('button', { name: 'mira' }).click();
    const item = page.getByRole('menuitem', { name: 'Copy username' });
    await item.waitFor();
    const at = (await item.boundingBox())!;
    assert.ok(at.x >= 0 && at.x + at.width <= 1280, 'inside the window');
    await page.keyboard.press('Escape');
    await until(async () => !(await item.isVisible()));
    await members.getByRole('button', { name: 'jules' }).focus();
    await page.keyboard.press('Enter');
    await item.waitFor();
    await page.keyboard.press('Escape');
    assert.equal(
      await page.evaluate(() => document.activeElement?.textContent?.includes('jules')),
      true,
      'the focus is back where it was',
    );
    // the list can be closed, and stays closed
    await page.getByRole('button', { name: 'Hide members' }).click();
    assert.equal(await members.isVisible(), false);
    await page.reload();
    await page.waitForSelector('#m1');
    assert.equal(await members.isVisible(), false);
    await ctx.close();
  });

  it('on a phone the servers and channels slide in, and close on a choice, the scrim or Escape', async () => {
    const { ctx, page } = await open('/channels/g1/c1', { width: 390, height: 800 });
    await page.waitForSelector('#m1');
    const side = page.getByRole('complementary', { name: 'Servers and channels' });
    const shown = async () => ((await page.locator('aside.nav').boundingBox())?.x ?? -999) >= 0;
    assert.equal(await shown(), false);
    assert.equal(
      await page.locator('aside.nav').evaluate((el: HTMLElement) => el.inert),
      true,
      'nothing in it can be reached by keyboard',
    );
    const button = page.getByRole('button', { name: 'Show channels' });
    await button.click();
    await until(shown);
    await page.keyboard.press('Escape');
    await until(async () => !(await shown()));
    await button.click();
    await until(shown);
    await page.locator('.scrim').click({ position: { x: 380, y: 400 } });
    await until(async () => !(await shown()));
    await button.click();
    await until(shown);
    await side.locator('a[href="/channels/g1/c2"]').click();
    await page.waitForURL('**/channels/g1/c2');
    await until(async () => !(await shown()));
    await ctx.close();
  });

  it('goes back to the newest messages from a linked old one', async () => {
    const { ctx, page, sock } = await openChat();
    // more than one page of them, so the newest are not among what is loaded around the linked one
    logs
      .of('c1')
      .unshift(
        message('m0a', 'u2', 9000, 'long ago'),
        ...Array.from({ length: 150 }, (_, i) =>
          message(`m0b${i}`, 'u4', 8990 - i, `also long ago ${i}`),
        ),
      );
    await goClient(page, '/channels/g1/c1/m0a');
    await page.waitForSelector('#m0a');
    await page.getByText('You are reading older messages').waitFor();
    sock.conns[0].send(frame(3, message('m980', 'u2', 0, 'brand new')));
    await page.waitForTimeout(300);
    assert.equal(
      await page.locator('#m980').count(),
      0,
      'not shown as if it followed the old ones',
    );
    await page.getByRole('button', { name: /Jump to the newest/ }).click();
    await page.waitForSelector('#m5');
    await until(async () => (await page.getByText('You are reading older messages').count()) === 0);
    assert.equal(await page.locator('#m0a').count(), 0);
    await ctx.close();
  });
});

describe('page scroll lock', () => {
  const classes = (page: Page) =>
    page.evaluate(() => [...document.documentElement.classList].filter((c) => c.endsWith('-lock')));
  // `overflow: hidden` on <body> clips what sticks out instead of making the page taller, so look at the body
  // itself as well as at the document: both must have nothing to scroll.
  const overflow = (page: Page) =>
    page.evaluate(() => {
      scrollTo(0, 99999);
      const b = document.body;
      return {
        extra: document.documentElement.scrollHeight - innerHeight,
        bodyExtra: b.scrollHeight - b.clientHeight,
        scrollY: Math.round(scrollY),
      };
    });

  for (const [w, h] of [
    [1000, 700],
    [390, 800],
    [1000, 420],
  ]) {
    it(`never scrolls the page inside a channel (${w}x${h}), with every edge still on screen`, async () => {
      const t = await open('/channels/g1/c1', { width: w, height: h });
      const { ctx, page, sock } = t;
      await page.waitForSelector('#m1');
      await until(() => sock.conns.length > 0);
      assert.deepEqual(await classes(page), ['chat-lock']);
      // prove the live handler is attached before the flood, or early frames can be dropped
      sock.conns[0].send(frame(3, message('mf-probe', 'u2', 0, 'probe line')));
      await page.waitForFunction(() => document.body.innerText.includes('probe line'));
      for (let i = 0; i < 60; i++)
        sock.conns[0].send(
          frame(
            3,
            message(`mf${i}`, 'u2', 0, `filler line ${i} with a few words so it takes some room`),
          ),
        );
      await page.waitForFunction(() => document.body.innerText.includes('filler line 59'));
      assert.deepEqual(
        await overflow(page),
        { extra: 0, bodyExtra: 0, scrollY: 0 },
        'the page itself has nothing to scroll',
      );
      // the composer growing must not push the page either
      await page.locator('#composer-input').click();
      const before = (await page.locator('.composer').boundingBox())!.height;
      for (const c of 'abcdefgh') {
        await page.keyboard.type(c);
        await page.keyboard.press('Shift+Enter'); // plain Enter would send
      }
      await page.waitForFunction(
        (h) => document.querySelector('.composer')!.getBoundingClientRect().height > h,
        before,
      );
      // the log follows the composer through a measured binding: give it a frame to settle, then it must be exact
      await page.waitForFunction(
        () => document.body.scrollHeight - document.body.clientHeight === 0,
        null,
        { timeout: 2000 },
      );
      assert.deepEqual(
        await overflow(page),
        { extra: 0, bodyExtra: 0, scrollY: 0 },
        'a tall composer does not overflow',
      );
      // the top bar and the bottom of the composer (its border included) are both inside the window
      const edges = await page.evaluate(() => ({
        top: document.querySelector('header.topbar')!.getBoundingClientRect().top,
        bottom: document.querySelector('.composer')!.getBoundingClientRect().bottom,
        h: innerHeight,
      }));
      assert.ok(edges.top >= 0 && edges.bottom <= edges.h + 0.5, JSON.stringify(edges));
      // what scrolls is the log
      assert.ok(
        await page.locator('section.log').evaluate((el) => el.scrollHeight > el.clientHeight),
        'the log scrolls inside',
      );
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
      assert.ok(
        (await page.evaluate(() => document.documentElement.scrollHeight)) > 300,
        `${path} is taller than the window and scrolls`,
      );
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
    await ctx.addInitScript(
      `localStorage.setItem('theme','dark');localStorage.setItem('server','${API}');` +
        SKEW +
        (o.init ?? ''),
    );
    if (o.signedIn !== false) {
      await signIn(page, BASE);
      // a one-year token lives in the memory of that page, so that one stays
      if (!o.legacy) {
        await page.goto('about:blank');
        sock.conns.length = sock.frames.length = 0;
      }
    }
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
    for (const text of [d.local, d.session, d.idb])
      assert.doesNotMatch(text, /acc\d|rt\d|legacy-tok/, 'no token in storage');
    assert.equal(
      JSON.parse(d.local)['delta.session'],
      API,
      'only the server is remembered, so a reload knows to ask',
    );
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
    assert.equal(
      await page.evaluate(`localStorage.getItem('delta.session')`),
      null,
      'the reload hint is gone too',
    );
    await ctx.close();
  });

  it('a refresh that fails for a passing reason keeps the session', async () => {
    const { ctx, page } = await session();
    await goChat(page);
    const before = auth.refreshes;
    auth.valid.clear();
    auth.refreshStatus = 503;
    await skew(page, 11_000);
    await goClient(page, '/channels/g1/c2');
    await until(() => auth.refreshes > before);
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#login').count(), 0, 'not signed out by an outage');
    assert.equal(await page.evaluate(`localStorage.getItem('delta.session')`), API);
    auth.refreshStatus = 0;
    await page.reload(); // the cookie still works once the server is back
    await page.waitForSelector('#m1');
    await ctx.close();
  });

  it('a restarting server while switching channels keeps the session', async () => {
    const { ctx, page } = await openChat();
    const cors = {
      'access-control-allow-origin': BASE,
      'access-control-allow-credentials': 'true',
    };
    await page.route('**/channels/g1/c2/messages*', (r) =>
      r.fulfill({ status: 502, headers: cors, body: '' }),
    );
    await goClient(page, '/channels/g1/c2');
    await page.waitForFunction(() => document.body.innerText.includes('Could not connect'));
    // the servers and channels stay, so there is a way on
    await page.locator('a[href="/channels/g1/c3"]').click();
    await page.waitForSelector('#m1');
    // and the same at the start, when not even the account can be loaded
    await page.route('**/users/@me', (r) => r.fulfill({ status: 502, headers: cors, body: '' }));
    await page.reload();
    await page.waitForFunction(() => document.body.innerText.includes('Could not connect'));
    assert.equal(auth.logouts, 0);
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
    await until(
      () => sock.conns.length === 2 && sock.frames.filter((f) => f.op === 7).length === 2,
    );
    assert.equal(auth.refreshes, before + 1);
    assert.equal(
      sock.frames.filter((f) => f.op === 7)[1].d.token,
      auth.last(),
      'the new socket identifies with the renewed token',
    );
    await ctx.close();
  });

  it('signing out tells the server, drops the cookie and the reload hint, and shows sign-in', async () => {
    const { ctx, page } = await session();
    await goChat(page);
    await page.locator('.who').click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.waitForSelector('#login');
    assert.equal(auth.logouts, 1);
    assert.equal(auth.rt, null);
    assert.equal(await page.evaluate(`localStorage.getItem('delta.session')`), null);
    await page.goto(BASE + '/channels/g1/c1');
    await page.waitForSelector('#login'); // nothing restores it
    await ctx.close();
  });

  it('signing out in one tab signs the other one out too', async () => {
    const { ctx, page } = await openChat();
    const other = await ctx.newPage();
    await mockServer(ctx, other, { keep: true });
    await other.goto(BASE + '/channels/g1/c1');
    await other.waitForSelector('#m1');
    await page.locator('.who').click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.waitForSelector('#login');
    await other.waitForSelector('#login');
    await ctx.close();
  });

  it('settings lists the sessions and ends another one', async () => {
    const { ctx, page } = await session();
    await page.goto(BASE + '/settings');
    await page.waitForSelector('text=Delta on a phone');
    assert.match(
      await page.locator('.sessions li', { hasText: 'Delta e2e browser' }).innerText(),
      /this device/,
    );
    await page
      .locator('.sessions li', { hasText: 'Delta on a phone' })
      .getByRole('button', { name: /Sign out/ })
      .click();
    const question = page.getByRole('dialog', { name: 'Sign out Delta on a phone?' });
    await question.getByText('It is signed out within minutes.').waitFor();
    assert.deepEqual(
      auth.sessions.map((x) => x.id),
      ['s1', 's2'],
      'it asks first',
    );
    await question.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForFunction(() => !document.body.innerText.includes('Delta on a phone'));
    assert.deepEqual(
      auth.sessions.map((x) => x.id),
      ['s1'],
    );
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
    await page.waitForFunction(
      `indexedDB.databases().then((l) => !l.some((d) => d.name === 'delta-session'))`,
    );
    await ctx.close();
  });

  it('tells people on a server of another site that signing in lasts until a reload', async () => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await mockServer(ctx, page);
    await page.goto(BASE + '/'); // no server chosen: the first one of this build, on the page's own site
    await page.waitForSelector('#login');
    assert.equal(
      await page.locator('[data-testid=reload-note]').count(),
      0,
      'a server on this site keeps you signed in',
    );
    await page.evaluate(`localStorage.setItem('server','https://api.deltaapp.net')`);
    await page.reload();
    assert.match(await page.locator('[data-testid=reload-note]').innerText(), /until you reload/);
    await ctx.close();
  });
});

describe('user menu', () => {
  const menuItems = async (page: Page, author: string) => {
    await page
      .locator(`div[id^="m"]:has-text("${author}") [data-user-target]`)
      .first()
      .click({ button: 'right' });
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
    assert.ok(
      items.some((t) => /Copy username/.test(t)),
      'menu opened',
    );
    assert.ok(!items.some((t) => /Delete user/.test(t)));
    await ctx.close();
  });
});

describe('settings', () => {
  const bodyVar = (page: Page, name: string) =>
    page.evaluate((n) => document.body.style.getPropertyValue(n), name);
  const pick = (page: Page, label: string, hex: string) =>
    page.locator(`.swatch:has-text("${label}") input`).evaluate((el, v) => {
      const i = el as HTMLInputElement;
      i.value = v as string;
      i.dispatchEvent(new Event('input', { bubbles: true }));
    }, hex);

  it('applies custom colours in the light theme (they used to lose to the light variables)', async () => {
    const { ctx, page } = await open('/settings', { theme: 'light' });
    await page.waitForSelector('.swatch');
    await pick(page, 'Background', '#fdf6e3');
    const painted = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(painted, 'rgb(253, 246, 227)');
    await pick(page, 'Accent', '#0057b8');
    assert.equal(
      await page.evaluate(() =>
        getComputedStyle(document.body).getPropertyValue('--accent').trim(),
      ),
      '#0057b8',
    );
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
    const { ctx, page } = await open('/donate', {
      server: { donate: { name: 'Chat Co', url: 'https://ko-fi.com/chatco' } },
    });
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
