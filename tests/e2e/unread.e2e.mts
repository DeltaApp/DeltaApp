// Unread messages: what gets a mark, when a channel counts as read, and the line "New messages".
// run: pnpm build && npx tsx --test tests/e2e/unread.e2e.mts   (or: pnpm test:e2e)
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { preview, type PreviewServer } from 'vite';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from './browser.mts';
import {
  API,
  contract,
  directMessage,
  dmLog,
  frame,
  logs,
  message,
  mockServer,
  reads,
  setPage,
  type Socket,
} from './mock.mts';
import { goClient, signIn } from './signin.mts';
import { b64enc } from '../../src/lib/dm/b64.ts';
import { seal, wrapBody } from '../../src/lib/dm/payload.ts';

let BASE: string;
let server: PreviewServer;
let browser: Browser;
before(async () => {
  // the next free port, so that parts of this file can run side by side (--test-name-pattern)
  server = await preview({ preview: { port: 4310, open: false } });
  BASE = server.resolvedUrls!.local[0].replace(/\/$/, '');
  setPage(BASE);
  browser = await launchBrowser();
});
afterEach(() => {
  dmLog.history = undefined;
  assert.deepEqual(contract.splice(0), []);
});
after(async () => {
  await browser?.close();
  await server?.close();
});

/** the stand-in for the Rust provider: it lives in dm.e2e.mts, and importing that file would run its tests */
const FAKE = eval(
  readFileSync(new URL('./dm.e2e.mts', import.meta.url), 'utf8').match(
    /const FAKE = (`[\s\S]*?`);/,
  )![1],
);
/** lets a test hide the window, or take the focus away from it */
const AWAY = `(() => {
  window.__away = '';
  const focused = document.hasFocus.bind(document);
  document.hasFocus = () => !window.__away && focused();
  Object.defineProperty(document, 'hidden', { get: () => window.__away === 'hidden' });
})();`;
const away = (page: Page, how: '' | 'hidden' | 'unfocused') =>
  page.evaluate(
    `window.__away = '${how}'; document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('${how ? 'blur' : 'focus'}'))`,
  );

type Open = { first?: () => unknown; prepare?: () => unknown; old?: boolean; dm?: boolean };
/**
 * Open a page as noro. `first` runs before they ever connected. `prepare` runs when all of that is read, and before the page under
 * test connects: what it adds was missed.
 */
async function open(path: string, o: Open = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const sock = await mockServer(ctx, page, { old: o.old, dm: o.dm });
  await ctx.addInitScript(
    `localStorage.setItem('theme','dark');localStorage.setItem('server','${API}');` +
      AWAY +
      (o.dm ? FAKE : ''),
  );
  await o.first?.();
  await signIn(page, BASE);
  if (o.dm) await page.waitForFunction(() => localStorage.getItem('dm-device:u1'));
  await until(() => sock.frames.some((f) => f.op === 1));
  await page.goto('about:blank');
  sock.conns.length = sock.frames.length = errors.length = reads.sent.length = 0;
  await o.prepare?.();
  await page.goto(BASE + path);
  await until(() => sock.frames.some((f) => f.op === 1));
  return { ctx, page, sock, errors };
}
const until = async (fn: () => boolean | Promise<boolean>, ms = 6000, what = 'condition') => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`${what} not met in time`);
};

type Extra = { by?: Parameters<typeof message>[1]; ago?: number; mention?: boolean; text?: string };
/** a message in one of the channels: c1 to c3 are in Delta HQ, c21 and c22 in Night Shift */
const msg = (
  id: string,
  channelId: string,
  { by = 'u2', ago = 0, mention, text = `text of ${id}` }: Extra = {},
) =>
  ({
    ...message(id, by, ago, text, channelId),
    guildId: channelId.length > 2 ? 'g2' : 'g1',
    mentions: mention ? { u1: 'noro' } : {},
  }) as ReturnType<typeof message>;
/** sent while nobody of us was connected */
const missed = (...m: ReturnType<typeof message>[]) =>
  m.forEach((x) => logs.of(x.channelId).push(x));
const many = (channelId: string, from: number, n: number, ago = n, step = 1) =>
  Array.from({ length: n }, (_, i) =>
    msg(`m${from + i}`, channelId, { ago: ago - i * step, text: `line ${from + i}` }),
  );

const row = (page: Page, channelId: string) =>
  page.locator(`nav.channels a[href$="/${channelId}"]`);
/** what the badge shows, '' without one */
const mark = async (page: Page, channelId: string) =>
  (await row(page, channelId).locator('.badge [aria-hidden=true]').allInnerTexts())[0]?.trim() ??
  '';
const marked = (page: Page, channelId: string, text: string) =>
  until(
    async () => (await mark(page, channelId)) === text,
    6000,
    `mark ${JSON.stringify(text)} at ${channelId}`,
  );
const rail = (page: Page) => page.getByRole('navigation', { name: 'Servers' });
const line = (page: Page) => page.getByRole('separator', { name: 'New messages' });
/** the message under the line, '' without a line */
const under = (page: Page) =>
  page.evaluate(
    () =>
      document
        .querySelector('[role=separator][aria-label="New messages"]')
        ?.closest('li')
        ?.querySelector('.entry')?.id ?? '',
  );
const offer = (page: Page) => page.getByRole('button', { name: /new messages? Jump to the first/ });
const inView = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => {
    const [a, b] = [el.getBoundingClientRect(), el.closest('.log')!.getBoundingClientRect()];
    return a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  });
const fromEnd = (page: Page) =>
  page.locator('.log').evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
const top = (page: Page, y: number) =>
  page.locator('.log').evaluate((el, to) => void (el.scrollTop = to), y);
const sentFor = (channelId: string) =>
  reads.sent.filter((r) => r.channelId === channelId).map((r) => r.messageId);
/** longer than the page waits before it tells the server */
const settle = (page: Page) => page.waitForTimeout(3300);
const goTo = async (page: Page, channelId: string) => {
  await row(page, channelId).click();
  await page.waitForURL(`**/${channelId}`);
};

describe('unread marks', () => {
  it('shows missed messages and mentions right after the start, for eyes and screen readers', async () => {
    const { ctx, page, errors } = await open('/channels/g1/c1', {
      prepare: () =>
        missed(
          msg('m101', 'c2'),
          msg('m103', 'c3'),
          msg('m104', 'c3', { mention: true }),
          msg('m105', 'c3', { mention: true }),
          msg('m106', 'c21'),
          msg('m107', 'c22', { mention: true }),
        ),
    });
    await marked(page, 'c2', '1');
    await marked(page, 'c3', '@2');
    assert.equal(await mark(page, 'c1'), '', 'nothing new in the open one');
    await row(page, 'c2')
      .and(page.getByRole('link', { name: 'release-notes 1 unread message' }))
      .waitFor();
    await row(page, 'c3')
      .and(page.getByRole('link', { name: 'privacy-review 3 unread messages, 2 mentions' }))
      .waitFor();
    await rail(page)
      .getByRole('link', { name: 'Night Shift, 2 unread messages, 1 mention' })
      .waitFor();
    assert.equal(
      await rail(page)
        .getByRole('link', { name: 'Night Shift' })
        .locator('xpath=..')
        .locator('.count')
        .innerText(),
      '1',
    );
    await until(async () => (await page.title()) === '(6) #general · Delta HQ · Delta');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('and after a reconnect: what was missed is marked, what was read on another device is not any more', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1');
    sock.say(msg('m111', 'c2'));
    sock.say(msg('m112', 'c2'));
    await marked(page, 'c2', '2');
    sock.refuse = true;
    sock.conns[0].close({ code: 1006, reason: 'drop' });
    await until(() => sock.conns.length > 1);
    sock.say(msg('m113', 'c3', { mention: true }));
    reads.at.c2 = 'm112'; // on the phone
    sock.refuse = false;
    await marked(page, 'c3', '@1');
    await marked(page, 'c2', '');
    await until(async () => (await page.title()).startsWith('(1) '));
    await ctx.close();
  });

  it('counts each pushed message once, on top of what HELLO said, and takes a deleted one back', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1', {
      prepare: () => missed(msg('m121', 'c2')),
    });
    await marked(page, 'c2', '1');
    sock.say(msg('m122', 'c2', { mention: true })); // comes as MENTION and as MESSAGE_CREATE
    await marked(page, 'c2', '@1');
    await page.getByRole('link', { name: 'release-notes 2 unread messages, 1 mention' }).waitFor();
    sock.say(msg('m123', 'c2', { by: 'u1' })); // written on another device: that reads the channel
    await marked(page, 'c2', '');
    sock.say(msg('m124', 'c2'));
    await marked(page, 'c2', '1');
    sock.conns.at(-1)!.send(frame(5, { id: 'm124' }));
    await marked(page, 'c2', '');
    await ctx.close();
  });

  it('keeps the count in the title when another channel is opened', async () => {
    const { ctx, page } = await open('/channels/g1/c1', {
      prepare: () => missed(msg('m131', 'c21')),
    });
    await until(async () => (await page.title()) === '(1) #general · Delta HQ · Delta');
    await goTo(page, 'c2');
    await until(async () => (await page.title()) === '(1) #release-notes · Delta HQ · Delta');
    await goTo(page, 'c1');
    await rail(page).getByRole('link', { name: 'Night Shift' }).click();
    await until(async () => (await page.title()) === '#lobby · Night Shift · Delta');
    await ctx.close();
  });

  it('forgets a server that was left, and tells the server nothing more about it', async () => {
    const { ctx, page, sock } = await open('/channels/g2/c21', {
      prepare: () => missed(msg('m141', 'c22', { mention: true }), msg('m142', 'c2')),
    });
    await marked(page, 'c22', '@1');
    await page.getByRole('button', { name: 'Night Shift' }).click();
    await page.getByRole('menuitem', { name: 'Leave server' }).click();
    sock.say(msg('m143', 'c21')); // read, and not reported yet
    await page.getByRole('dialog').getByRole('button', { name: 'Leave server' }).click();
    await page.waitForURL('**/channels/g1/c1');
    await until(async () => (await page.title()).startsWith('(1) '));
    await settle(page);
    assert.deepEqual(sentFor('c22'), []);
    assert.ok(reads.sent.every((r) => r.channelId !== 'c21' || r.messageId === 'm143'));
    await ctx.close();
  });
});

describe('reading a channel', () => {
  it('in one tab clears the other, and is reported once', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1', {
      prepare: () => missed(msg('m201', 'c2'), msg('m202', 'c2')),
    });
    const other = await ctx.newPage();
    const otherSock = await mockServer(ctx, other, { keep: true });
    await other.goto(BASE + '/channels/g2/c21');
    await until(() => otherSock.frames.some((f) => f.op === 1));
    await rail(other).getByRole('link', { name: 'Delta HQ, 2 unread messages' }).waitFor();
    await goTo(page, 'c2');
    await marked(page, 'c2', '');
    await rail(other).getByRole('link', { name: 'Delta HQ', exact: true }).waitFor();
    await until(async () => !(await other.title()).startsWith('('));
    // reading on: again one report for what came until then
    for (const n of [3, 4, 5]) sock.say(msg(`m20${n}`, 'c2'));
    await until(() => sentFor('c2').at(-1) === 'm205');
    await settle(page);
    assert.deepEqual(sentFor('c2'), ['m202', 'm205']);
    assert.equal(await rail(other).getByRole('link', { name: 'Delta HQ', exact: true }).count(), 1);
    await ctx.close();
  });

  for (const how of ['hidden', 'unfocused'] as const)
    it(`does not happen in a window that is ${how}`, async () => {
      const { ctx, page, sock } = await open('/channels/g1/c1');
      await settle(page);
      await away(page, how);
      sock.say(msg('m211', 'c1'));
      sock.say(msg('m212', 'c1', { mention: true }));
      await page.waitForSelector('#m212');
      await marked(page, 'c1', '@1');
      await until(async () => (await page.title()).startsWith('(2) '));
      await settle(page);
      assert.deepEqual(reads.sent, []);
      await away(page, '');
      await marked(page, 'c1', '');
      await until(() => sentFor('c1').length > 0);
      assert.deepEqual(sentFor('c1'), ['m212']);
      assert.equal(await under(page), 'm211', 'the line says where they had left off');
      await ctx.close();
    });

  it('does not happen while the reader is further up, only once they are at the end', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1', {
      prepare: () => (logs.set.c1 = many('c1', 1000, 80)) && (reads.at.c1 = 'm1079'),
    });
    await page.waitForSelector('#m1079');
    await settle(page);
    await top(page, 300);
    await page.waitForTimeout(200);
    sock.say(msg('m1080', 'c1'));
    await marked(page, 'c1', '1');
    await settle(page);
    assert.deepEqual(reads.sent, []);
    await page.getByRole('button', { name: 'Jump to bottom' }).click();
    await marked(page, 'c1', '');
    await until(() => sentFor('c1').length > 0);
    assert.deepEqual(sentFor('c1'), ['m1080']);
    await ctx.close();
  });

  it('does not happen by following a link to an old message', async () => {
    const { ctx, page } = await open('/channels/g1/c1', {
      prepare: () => (logs.set.c2 = many('c2', 2000, 300)) && (reads.at.c2 = 'm2250'),
    });
    await marked(page, 'c2', '49');
    await goClient(page, '/channels/g1/c2/m2020');
    await page.waitForSelector('#m2020');
    await page.getByText('You are reading older messages').waitFor();
    await settle(page);
    assert.deepEqual(reads.sent, []);
    assert.equal(await mark(page, 'c2'), '49');
    await page.getByRole('button', { name: 'Jump to the newest' }).click();
    await marked(page, 'c2', '');
    assert.equal(await under(page), 'm2251');
    await until(() => sentFor('c2').at(-1) === 'm2299');
    await ctx.close();
  });

  it('is reported when the channel is left, and when the window goes away, without waiting', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1', {
      prepare: () => missed(msg('m221', 'c2')),
    });
    await goTo(page, 'c2');
    await page.waitForSelector('#m221');
    await marked(page, 'c2', '');
    await row(page, 'c3').click();
    await until(() => sentFor('c2').length === 1, 700, 'report on leaving');
    await page.waitForURL('**/c3');
    await settle(page);
    reads.sent.length = 0;
    sock.say(msg('m222', 'c3'));
    await page.waitForSelector('#m222');
    await away(page, 'hidden');
    await until(() => sentFor('c3').length === 1, 700, 'report on hiding');
    await settle(page);
    assert.deepEqual(reads.sent, [{ channelId: 'c3', messageId: 'm222' }]);
    await ctx.close();
  });

  it('a report that fails is silent and goes out again with the next one', async () => {
    const { ctx, page, sock, errors } = await open('/channels/g1/c1', {
      prepare: () => {
        missed(msg('m231', 'c2'));
        reads.failNext = 1;
      },
    });
    await goTo(page, 'c2');
    await until(() => sentFor('c2').length === 1);
    await settle(page);
    assert.equal(reads.at.c2, 'm5', 'refused');
    assert.equal(await page.getByRole('alert').count(), 0);
    await marked(page, 'c2', '');
    assert.equal(sentFor('c2').length, 1, 'not again on its own');
    await goTo(page, 'c3');
    sock.say(msg('m232', 'c3'));
    await until(() => reads.at.c2 === 'm231' && reads.at.c3 === 'm232');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('the one before is reported when the newest was deleted before the report', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1', {
      prepare: () => missed(msg('m241', 'c2'), msg('m242', 'c2')),
    });
    await goTo(page, 'c2');
    await page.waitForSelector('#m242');
    logs.set.c2 = logs.of('c2').filter((m) => m.id !== 'm242');
    sock.conns.at(-1)!.send(frame(5, { id: 'm242' }));
    await until(() => reads.at.c2 === 'm241');
    await ctx.close();
  });

  it('switching fast never marks the wrong one', async () => {
    const { ctx, page, errors } = await open('/channels/g1/c1', {
      prepare: () => missed(msg('m251', 'c2'), msg('m252', 'c3'), msg('m253', 'c1')),
    });
    await until(() => sentFor('c1').length === 1);
    // c2 and c3 are clicked, but nobody ever sees them
    let slow = 400;
    await page.route(/\/c\d\/messages\?page=1/, async (r) => {
      await new Promise((go) => setTimeout(go, slow));
      await r.fallback();
    });
    await row(page, 'c2').click();
    await page.waitForTimeout(60);
    await row(page, 'c3').click();
    await page.waitForTimeout(60);
    await row(page, 'c1').click();
    await page.waitForTimeout(1000);
    await settle(page);
    assert.equal(await mark(page, 'c2'), '1');
    assert.equal(await mark(page, 'c3'), '1');
    assert.deepEqual(reads.sent, [{ channelId: 'c1', messageId: 'm253' }]);
    // and back and forth, with answers that arrive in the middle of the next click
    slow = 30;
    for (const id of ['c2', 'c3', 'c1', 'c3', 'c2', 'c1', 'c2']) {
      await row(page, id).click();
      await page.waitForTimeout(45);
    }
    await page.waitForURL('**/c2');
    await settle(page);
    for (const { channelId, messageId } of reads.sent)
      assert.ok(
        logs.of(channelId).some((m) => m.id === messageId),
        `${messageId} is not of ${channelId}`,
      );
    assert.equal(reads.at.c2, 'm251');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('a message for the channel that is being left stays unread there', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1');
    await settle(page);
    let answer = () => {};
    await page.route(/\/c2\/messages\?page=1/, async (r) => {
      await new Promise<void>((go) => (answer = go));
      await r.fallback();
    });
    await row(page, 'c2').click();
    await page.waitForTimeout(300); // the skeleton covers the old channel by now
    sock.say(msg('m261', 'c1'));
    await page.waitForTimeout(100);
    answer();
    await page.waitForURL('**/c2');
    await marked(page, 'c1', '1');
    await settle(page);
    assert.deepEqual(sentFor('c1'), []);
    await ctx.close();
  });
});

describe('the line "New messages"', () => {
  it('stands above the first unread message, does not move while reading, and goes when the channel is left', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1', {
      prepare: () => missed(msg('m301', 'c2'), msg('m302', 'c2'), msg('m303', 'c2', { by: 'u4' })),
    });
    await goTo(page, 'c2');
    await line(page).waitFor();
    assert.equal(await under(page), 'm301');
    assert.equal(
      await page.locator('#m301 .name').innerText(),
      'mira',
      'who wrote it is said again under the line',
    );
    assert.equal(await offer(page).count(), 0, 'it is in sight, so nothing leads there');
    await marked(page, 'c2', '');
    // more comes in, also my own words, which the server knows I have read
    await until(() => sentFor('c2').length === 1);
    sock.say(msg('m304', 'c2'));
    await until(() => sentFor('c2').at(-1) === 'm304');
    await page.locator('#composer-input').click();
    await page.keyboard.type('mine');
    await page.keyboard.press('Enter');
    await page.locator('[id^="m99"]').getByText('mine').waitFor();
    await settle(page);
    assert.deepEqual(sentFor('c2'), ['m303', 'm304']);
    sock.say(msg('m305', 'c2'));
    await page.waitForSelector('#m305');
    assert.equal(await under(page), 'm301');
    // the first unread one is deleted: the line stays between what was read and what was not
    sock.conns.at(-1)!.send(frame(5, { id: 'm301' }));
    await until(async () => (await under(page)) === 'm302');
    await goTo(page, 'c3');
    await page.waitForSelector('#m5');
    assert.equal(await line(page).count(), 0);
    await goTo(page, 'c2');
    await page.waitForSelector('#m305');
    await page.waitForTimeout(300);
    assert.equal(await line(page).count(), 0, 'all of it was read');
    await ctx.close();
  });

  it('is there in the channel the app starts with, although that opens before the server says what is unread', async () => {
    const { ctx, page } = await open('/channels/g1/c1', {
      prepare: () => missed(msg('m311', 'c1'), msg('m312', 'c1')),
    });
    await line(page).waitFor();
    assert.equal(await under(page), 'm311');
    await until(() => sentFor('c1').length > 0);
    assert.deepEqual(sentFor('c1'), ['m312']);
    await until(async () => !(await page.title()).startsWith('('));
    await ctx.close();
  });

  it('stands above what was missed while the connection was down', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1');
    await settle(page);
    sock.refuse = true;
    sock.conns[0].close({ code: 1006, reason: 'drop' });
    await until(() => sock.conns.length > 1);
    sock.say(msg('m321', 'c1'));
    sock.say(msg('m322', 'c1'));
    sock.refuse = false;
    await page.waitForSelector('#m322', { timeout: 15000 });
    await until(async () => (await under(page)) === 'm321');
    await until(() => sentFor('c1').at(-1) === 'm322');
    await ctx.close();
  });

  it('leads there when it is further up in what is loaded', async () => {
    const { ctx, page } = await open('/channels/g1/c1', {
      prepare: () => (logs.set.c2 = many('c2', 3000, 90)) && (reads.at.c2 = 'm3029'),
    });
    await marked(page, 'c2', '60');
    await goTo(page, 'c2');
    await offer(page).waitFor();
    assert.match(await offer(page).innerText(), /^60 new messages\s+Jump to the first$/);
    assert.ok((await fromEnd(page)) < 2, 'it opens at the end');
    assert.equal(await under(page), 'm3030');
    await offer(page).click();
    await until(
      async () =>
        (await inView(page, '#m3030')) && (await inView(page, '[aria-label="New messages"]')),
    );
    await until(async () => (await offer(page).count()) === 0);
    // back at the end it is not offered again
    await page.getByRole('button', { name: 'Jump to bottom' }).click();
    await until(async () => (await fromEnd(page)) < 2);
    await page.waitForTimeout(200);
    assert.equal(await offer(page).count(), 0);
    assert.equal(await under(page), 'm3030');
    await ctx.close();
  });

  it('is there as well for someone who came through a link to an old message and wrote something', async () => {
    const { ctx, page } = await open('/channels/g1/c1', {
      prepare: () => (logs.set.c2 = many('c2', 2000, 300)) && (reads.at.c2 = 'm2250'),
    });
    await marked(page, 'c2', '49');
    await goClient(page, '/channels/g1/c2/m2020');
    await page.getByText('You are reading older messages').waitFor();
    await page.locator('#composer-input').click();
    await page.keyboard.type('answering an old one');
    await page.keyboard.press('Enter');
    await page.locator('[id^="m99"]').getByText('answering an old one').waitFor();
    await marked(page, 'c2', '');
    await until(async () => (await under(page)) === 'm2251');
    await offer(page).waitFor();
    await ctx.close();
  });

  it('is not offered any more once it was scrolled to, or sent away', async () => {
    const prepare = () => {
      for (const [id, from] of [
        ['c2', 3000],
        ['c3', 4000],
      ] as const) {
        logs.set[id] = many(id, from, 90);
        reads.at[id] = `m${from + 29}`;
      }
    };
    const { ctx, page } = await open('/channels/g1/c1', { prepare });
    await goTo(page, 'c2');
    await offer(page).waitFor();
    await line(page).scrollIntoViewIfNeeded();
    await until(async () => (await offer(page).count()) === 0);
    await goTo(page, 'c3');
    await offer(page).waitFor();
    await page.getByRole('button', { name: 'Dismiss' }).click();
    assert.equal(await offer(page).count(), 0);
    assert.equal(await under(page), 'm4030', 'the line itself stays');
    await ctx.close();
  });

  it('leads there when it is older than the first page, and the rest is loaded while reading on', async () => {
    const { ctx, page, sock, errors } = await open('/channels/g1/c1', {
      prepare: () => (logs.set.c2 = many('c2', 5000, 480)) && (reads.at.c2 = 'm5099'),
    });
    await marked(page, 'c2', '99+');
    await goTo(page, 'c2');
    await offer(page).waitFor();
    assert.match(await offer(page).innerText(), /^99\+ new messages/);
    assert.equal(
      await line(page).count(),
      0,
      'the first unread message is not loaded, so no line claims to stand above it',
    );
    await until(() => sentFor('c2').length > 0);
    await offer(page).click();
    await page.waitForSelector('#m5100');
    await until(
      async () =>
        (await inView(page, '#m5100')) && (await inView(page, '[aria-label="New messages"]')),
    );
    assert.equal(await under(page), 'm5100');
    await until(async () => (await offer(page).count()) === 0);
    // reading on, down to the newest
    for (let i = 0; i < 40 && !(await page.locator('#m5479').count()); i++) {
      await page.locator('.log').evaluate((el) => void (el.scrollTop = el.scrollHeight));
      await page.waitForTimeout(100);
    }
    const ids = await page
      .locator('.log .entry')
      .evaluateAll((all) => all.map((e) => Number(e.id.slice(1))));
    assert.deepEqual(
      ids.slice(ids.indexOf(5100)),
      Array.from({ length: 380 }, (_, i) => 5100 + i),
      'all of them, once and in order',
    );
    await until(async () => (await page.getByText('You are reading older messages').count()) === 0);
    sock.say(msg('m5480', 'c2'));
    await page.waitForSelector('#m5480');
    assert.equal(await under(page), 'm5100');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('leads to the very first message of a channel that was empty when they joined', async () => {
    const { ctx, page, errors } = await open('/channels/g1/c1', {
      first: () => {
        logs.set.c3 = [];
      },
      prepare: () => missed(...many('c3', 2000, 130)),
    });
    await goTo(page, 'c3');
    await offer(page).click();
    await page.waitForSelector('#m2000');
    await until(async () => (await under(page)) === 'm2000' && (await inView(page, '#m2000')));
    await until(async () => (await offer(page).count()) === 0);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('is found by scrolling up as well', async () => {
    const { ctx, page } = await open('/channels/g1/c1', {
      prepare: () => (logs.set.c2 = many('c2', 6000, 250)) && (reads.at.c2 = 'm6129'),
    });
    await goTo(page, 'c2');
    await offer(page).waitFor();
    await top(page, 0);
    await page.waitForSelector('#m6130', { state: 'attached' });
    await until(async () => (await under(page)) === 'm6130');
    await ctx.close();
  });

  it('knows where to stand when the message read last was deleted, or nothing was there before', async () => {
    const { ctx, page } = await open('/channels/g1/c1', {
      first: () => {
        logs.set.c3 = [];
      },
      prepare: () => {
        logs.set.c2 = many('c2', 7000, 30).filter((m) => m.id !== 'm7019');
        reads.at.c2 = 'm7019';
        missed(...many('c3', 8000, 4));
      },
    });
    await marked(page, 'c2', '10');
    await marked(page, 'c3', '4');
    await goTo(page, 'c2');
    await until(async () => (await under(page)) === 'm7020');
    await goTo(page, 'c3');
    await until(async () => (await under(page)) === 'm8000');
    await ctx.close();
  });
});

describe('mark as read', () => {
  it('a channel, from its menu, by mouse and keyboard', async () => {
    const { ctx, page } = await open('/channels/g1/c1', {
      prepare: () =>
        missed(msg('m401', 'c2'), msg('m402', 'c2', { mention: true }), msg('m403', 'c3')),
    });
    await marked(page, 'c2', '@1');
    await row(page, 'c2').click({ button: 'right' });
    const item = page.getByRole('menuitem', { name: 'Mark as read' });
    await item.waitFor();
    await page.keyboard.press('Escape');
    await until(async () => !(await item.isVisible()));
    await page.waitForTimeout(300);
    assert.equal(await mark(page, 'c2'), '@1', 'Escape marks nothing');
    await row(page, 'c2').click({ button: 'right' });
    await item.click();
    await marked(page, 'c2', '');
    assert.deepEqual(reads.sent, [{ channelId: 'c2', messageId: 'm402' }]);
    assert.match(page.url(), /c1$/, 'it was not opened');
    await row(page, 'c3').focus();
    await page.keyboard.press('Shift+F10');
    await item.waitFor();
    await page.keyboard.press('Enter');
    await marked(page, 'c3', '');
    assert.equal(reads.at.c3, 'm403');
    // nothing to mark: the menu of the browser, as before
    await row(page, 'c3').click({ button: 'right' });
    await page.waitForTimeout(200);
    assert.equal(await item.isVisible(), false);
    await ctx.close();
  });

  it('a whole server, from its menu, and only that one', async () => {
    const { ctx, page } = await open('/channels/g1/c1', {
      prepare: () =>
        missed(msg('m411', 'c2'), msg('m412', 'c3', { mention: true }), msg('m413', 'c22')),
    });
    await marked(page, 'c3', '@1');
    await page.getByRole('button', { name: 'Delta HQ' }).click();
    await page.getByRole('menuitem', { name: 'Mark as read' }).click();
    await marked(page, 'c2', '');
    await marked(page, 'c3', '');
    assert.deepEqual(reads.sent.map((r) => r.messageId).sort(), ['m411', 'm412']);
    await until(async () => (await page.title()).startsWith('(1) '));
    await rail(page).getByRole('link', { name: 'Night Shift, 1 unread message' }).waitFor();
    // with nothing left it is not offered
    await page.getByRole('button', { name: 'Delta HQ' }).click();
    assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), [
      'Copy server ID',
      'Edit server',
      'Blocked people',
      'Delete server',
    ]);
    await ctx.close();
  });

  it('says so when it did not work, and the mark stays', async () => {
    const { ctx, page } = await open('/channels/g1/c1', {
      prepare: () => {
        missed(msg('m421', 'c2'));
        reads.failNext = 2;
      },
    });
    await marked(page, 'c2', '1');
    await row(page, 'c2').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Mark as read' }).click();
    await page.getByText('Could not mark it as read').waitFor();
    await page.mouse.click(5, 5);
    assert.equal(await mark(page, 'c2'), '1');
    await page.getByRole('button', { name: 'Delta HQ' }).click();
    await page.getByRole('menuitem', { name: 'Mark as read' }).click();
    await page.getByRole('menuitem', { name: 'Not all marked. Try again' }).waitFor();
    assert.equal(await mark(page, 'c2'), '1');
    await page.getByRole('menuitem', { name: 'Not all marked. Try again' }).click();
    await marked(page, 'c2', '');
    await ctx.close();
  });
});

/** holds the requests that match back until `go` */
async function hold(page: Page, url: RegExp) {
  const h = { asked: 0, go: () => {} };
  const free = new Promise<void>((go) => (h.go = go));
  await page.route(url, async (r) => {
    h.asked++;
    await free;
    await r.fallback();
  });
  return h;
}
/** the connection breaks, `meanwhile` happens, and it comes back */
async function drop(sock: Socket, meanwhile: () => unknown) {
  const joins = () => sock.frames.filter((f) => f.op === 1).length;
  const [conns, before] = [sock.conns.length, joins()];
  sock.refuse = true;
  sock.conns.at(-1)!.close({ code: 1006, reason: 'drop' });
  await until(() => sock.conns.length > conns);
  await meanwhile();
  sock.refuse = false;
  await until(() => joins() > before, 20000, 'reconnect');
}
const entries = (page: Page) =>
  page.locator('.log .entry').evaluateAll((all) => all.map((e) => e.id));

describe('gaps', () => {
  it('what I send over a connection that is dead already does not hide what was missed before it', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1');
    await settle(page);
    sock.dead = true;
    sock.say(msg('m901', 'c1', { ago: 0.02 }));
    sock.say(msg('m902', 'c1', { ago: 0.01 }));
    await page.locator('#composer-input').click();
    await page.keyboard.type('anyone here?');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#m991');
    assert.equal(await page.locator('#m901').count(), 0);
    sock.dead = false;
    await drop(sock, () => {});
    await page.waitForSelector('#m902');
    assert.deepEqual((await entries(page)).slice(-3), ['m901', 'm902', 'm991']);
    await ctx.close();
  });

  it('nor does what is pushed before the server has answered JOIN', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1');
    sock.holdJoin = new Promise(() => {});
    await rail(page).getByRole('button', { name: 'Add a server' }).click();
    await page.getByLabel('Join a server').fill('g7');
    await page.getByRole('button', { name: 'Join' }).click();
    await page.waitForURL('**/channels/g7/c71');
    await until(() => sock.frames.some((f) => f.op === 1 && f.d.channels.includes('c71')));
    await page.waitForSelector('#m5');
    await settle(page);
    const at = (id: string, ago: number) => ({ ...msg(id, 'c71', { ago }), guildId: 'g7' });
    missed(at('m911', 0.02)); // after the page was loaded, before the server had joined us
    sock.say(at('m912', 0.01));
    await page.waitForSelector('#m912');
    await settle(page);
    assert.ok(!sentFor('c71').includes('m912'), 'not read past a message that is not there');
    sock.holdJoin = undefined;
    await drop(sock, () => {});
    await page.waitForSelector('#m911');
    await until(() => sentFor('c71').at(-1) === 'm912');
    await ctx.close();
  });

  it('the mark of the open channel stays until what was missed is on screen', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1');
    await settle(page);
    const h = await hold(page, /\/c1\/messages\?.*after=/);
    await drop(sock, () => ['m321', 'm322', 'm323'].forEach((id) => sock.say(msg(id, 'c1'))));
    await until(() => h.asked > 0);
    await marked(page, 'c1', '3');
    await page.waitForTimeout(300);
    assert.equal(await mark(page, 'c1'), '3');
    // a new one is on screen, the three before it are not
    sock.say(msg('m324', 'c1'));
    await page.waitForSelector('#m324');
    await goTo(page, 'c2');
    await settle(page);
    assert.equal(await mark(page, 'c1'), '4');
    assert.deepEqual(sentFor('c1'), []);
    h.go();
    await goTo(page, 'c1');
    await marked(page, 'c1', '');
    await until(() => sentFor('c1').at(-1) === 'm324');
    assert.equal(await under(page), 'm321');
    await ctx.close();
  });

  it('reading on from an old message does not jump over the last page', async () => {
    const { ctx, page } = await open('/channels/g1/c1', {
      prepare: () => (logs.set.c2 = many('c2', 2000, 260)) && (reads.at.c2 = 'm2100'),
    });
    const h = await hold(page, /after=m2199/);
    await goClient(page, '/channels/g1/c2/m2020');
    await page.waitForSelector('#m2020');
    await until(async () => {
      await top(page, 1e6);
      return h.asked > 0;
    });
    await top(page, 1e6);
    await page.waitForTimeout(200);
    h.go();
    await page.waitForSelector('#m2259', { state: 'attached' });
    await settle(page);
    assert.ok((await fromEnd(page)) > 1000, 'the reader is still where they were');
    assert.deepEqual(sentFor('c2'), []);
    assert.equal(await mark(page, 'c2'), '99+');
    await top(page, 1e6);
    await marked(page, 'c2', '');
    await ctx.close();
  });

  it('more than 1000 messages behind, and the newest cannot be loaded at first: it says so and tries again', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1');
    await settle(page);
    const note = page.getByText('Some messages could not be loaded yet');
    let failed = 0;
    await page.route(/\/c1\/messages\?page=1/, (r) => (failed++ ? r.fallback() : r.abort()));
    await drop(sock, () => missed(...many('c1', 10000, 1150, 4, 0.003)));
    await until(() => failed > 0, 20000);
    sock.say(msg('m11150', 'c1'));
    let said = 0;
    await until(
      async () => {
        said += await note.count();
        return (await entries(page)).at(-2) === 'm11149';
      },
      15000,
      'the second try',
    );
    assert.ok(said);
    const ids = (await entries(page)).map((id) => Number(id.slice(1))).filter((id) => id > 5); // after the five from before
    assert.ok(
      ids.every((id, i) => !i || id === ids[i - 1] + 1),
      'without a hole',
    );
    await until(async () => (await note.count()) === 0);
    await offer(page).waitFor();
    await ctx.close();
  });

  it('more than 1000 messages behind: who reads further up stays there, and goes on from there', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1', {
      prepare: () => (logs.set.c1 = many('c1', 9000, 100, 3000)) && (reads.at.c1 = 'm9099'),
    });
    await page.waitForSelector('#m9099');
    await settle(page);
    await top(page, 600);
    await page.waitForTimeout(200);
    await drop(sock, () => missed(...many('c1', 10000, 1150)));
    await page.waitForSelector('#m10999', { state: 'attached' });
    await settle(page);
    assert.ok(await page.locator('#m9050').count(), 'the log is still there');
    await page.getByText('You are reading older messages').waitFor();
    assert.ok((await fromEnd(page)) > 5000);
    assert.deepEqual(sentFor('c1'), []);
    assert.equal(await mark(page, 'c1'), '99+');
    await page.getByRole('button', { name: 'Jump to the newest' }).click();
    await page.waitForSelector('#m11149');
    await marked(page, 'c1', '');
    await ctx.close();
  });

  it('a link to a message that is loaded already does not read the channel on the way', async () => {
    const { ctx, page } = await open('/channels/g1/c1', {
      prepare: () => (logs.set.c2 = many('c2', 2000, 90)) && (reads.at.c2 = 'm2079'),
    });
    await marked(page, 'c2', '10');
    await goClient(page, '/channels/g1/c2/m2010');
    await until(
      async () => (await page.locator('#m2010').count()) > 0 && (await inView(page, '#m2010')),
    );
    await settle(page);
    assert.ok((await fromEnd(page)) > 500);
    assert.deepEqual(sentFor('c2'), []);
    assert.equal(await mark(page, 'c2'), '10');
    await page.getByRole('button', { name: 'Jump to bottom' }).click();
    await marked(page, 'c2', '');
    // to one on the last screen: the newest is in sight there
    await goTo(page, 'c1');
    missed(msg('m2090', 'c2'));
    await goClient(page, '/channels/g1/c2/m2088');
    await until(() => sentFor('c2').at(-1) === 'm2090');
    await ctx.close();
  });

  it('what arrives while the rest is still being asked for gets no line if they are watching', async () => {
    const { ctx, page, sock } = await open('/channels/g1/c1');
    await settle(page);
    const h = await hold(page, /\/c2\/messages\?.*after=/);
    await goTo(page, 'c2');
    await page.waitForSelector('#m5');
    await until(() => h.asked > 0);
    sock.say(msg('m921', 'c2'));
    await page.waitForSelector('#m921');
    h.go();
    await marked(page, 'c2', '');
    await until(() => sentFor('c2').at(-1) === 'm921');
    assert.equal(await line(page).count(), 0);
    await ctx.close();
  });

  it('the keyboard stays in the log when the bar goes', async () => {
    const prepare = () => {
      for (const [id, from] of [
        ['c2', 3000],
        ['c3', 4000],
      ] as const) {
        logs.set[id] = many(id, from, 90);
        reads.at[id] = `m${from + 29}`;
      }
    };
    const { ctx, page } = await open('/channels/g1/c1', { prepare });
    const focused = () => page.evaluate(() => document.activeElement?.classList.contains('log'));
    await goTo(page, 'c2');
    await offer(page).focus();
    await page.keyboard.press('Enter');
    await until(async () => (await offer(page).count()) === 0);
    assert.equal(await focused(), true, 'after the jump');
    await goTo(page, 'c3');
    await offer(page).waitFor();
    await page.getByRole('button', { name: 'Dismiss' }).focus();
    await page.keyboard.press('Enter');
    await until(async () => (await offer(page).count()) === 0);
    assert.equal(await focused(), true, 'after Dismiss');
    await ctx.close();
  });
});

describe('a server without read positions', () => {
  it('works as before: counted here, cleared by opening, no line and no reports', async () => {
    const { ctx, page, sock, errors } = await open('/channels/g1/c1', {
      old: true,
      prepare: () => missed(msg('m501', 'c3')),
    });
    sock.say(msg('m502', 'c2'));
    sock.say(msg('m503', 'c2', { mention: true }));
    await marked(page, 'c2', '@1');
    await page.getByRole('link', { name: 'release-notes 2 unread messages, 1 mention' }).waitFor();
    assert.equal(await mark(page, 'c3'), '', 'it cannot know what it missed');
    sock.conns[0].close({ code: 1006, reason: 'drop' });
    await until(() => sock.frames.filter((f) => f.op === 1).length === 2, 8000);
    await page.waitForTimeout(200);
    assert.equal(
      await mark(page, 'c2'),
      '@1',
      'a HELLO without positions says nothing about the counts',
    );
    await page.reload();
    await marked(page, 'c2', '@1');
    await goTo(page, 'c2');
    await page.waitForSelector('#m503');
    await marked(page, 'c2', '');
    assert.equal(await line(page).count(), 0);
    sock.say(msg('m504', 'c3'));
    await marked(page, 'c3', '1');
    await row(page, 'c3').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Mark as read' }).click();
    await marked(page, 'c3', '');
    await settle(page);
    assert.deepEqual(reads.sent, []);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('marks an older version of the app has left behind still count', async () => {
    const { ctx, page } = await open('/channels/g1/c1', { old: true });
    await page.evaluate(() =>
      localStorage.setItem(
        'delta:unread',
        JSON.stringify({
          c2: { count: 3, mention: true },
          c3: { count: 2, mention: false },
          c21: 'junk',
        }),
      ),
    );
    await page.reload();
    await marked(page, 'c2', '@1');
    await marked(page, 'c3', '2');
    await until(async () => (await page.title()).startsWith('(5) '));
    await ctx.close();
  });
});

describe('unread direct messages', () => {
  const sealed = async (id: string, text: string, ago = 0) => {
    const { bytes, commitment } = await seal({ text });
    return {
      ...directMessage(id, 'u2', ago, b64enc(commitment)),
      ciphertext: { deviceId: 'dme', type: 1, body: wrapBody('dpeer', bytes) },
    };
  };
  const tell = async (sock: Socket, id: string, text = `text of ${id}`) =>
    sock.push(3, await sealed(id, text));
  const news = async (page: Page) =>
    (await page.locator('a.conv .badge [aria-hidden=true]').allInnerTexts())[0]?.trim() ?? '';
  const dmLine = (page: Page) =>
    page.evaluate(
      () =>
        document
          .querySelector('[role=separator][aria-label="New messages"]')
          ?.closest('li')
          ?.querySelector('.entry .content')
          ?.textContent?.trim() ?? '',
    );

  it('that were read on another device are not marked here, the others are, whatever the server counts', async () => {
    const all = await Promise.all(
      [1, 2, 3, 4].map((n) => sealed(`mdm60${n}`, `number ${n}`, 10 - n)),
    );
    const { ctx, page } = await open('/dm', {
      dm: true,
      prepare: () => {
        // the last one is from before this device: the server counts it, but nobody can read it here
        dmLog.history = () => ({
          messages: [...all, directMessage('mdm605', 'u2', 0)],
          hasMore: false,
        });
        reads.at.dm1 = 'mdm602';
      },
    });
    await until(async () => (await news(page)) === '2');
    await until(async () => (await page.title()).startsWith('(2) '));
    // and now the phone reads on
    reads.move(null, 'dm1', 'mdm603');
    await until(async () => (await news(page)) === '1');
    reads.move(null, 'dm1', 'mdm604');
    await until(async () => (await news(page)) === '');
    await until(async () => !(await page.title()).startsWith('('));
    await ctx.close();
  });

  it('have the line too, and reading them is reported', async () => {
    const all = await Promise.all(
      Array.from({ length: 60 }, (_, i) => sealed(`mdm${700 + i}`, `number ${i}`, 60 - i)),
    );
    const { ctx, page, sock, errors } = await open('/dm', {
      dm: true,
      prepare: () => {
        dmLog.history = () => ({ messages: all, hasMore: false });
        reads.at.dm1 = 'mdm719';
      },
    });
    await until(async () => (await news(page)) === '40');
    await page.locator('a.conv').click();
    await page.waitForSelector('textarea:not([disabled])');
    await until(async () => (await dmLine(page)) === 'number 20');
    await until(() => sentFor('dm1').length > 0);
    assert.deepEqual(sentFor('dm1'), ['mdm759']);
    await until(async () => (await news(page)) === '');
    assert.match(await offer(page).innerText(), /^40 new messages/);
    await offer(page).click();
    await until(async () => await inView(page, '[aria-label="New messages"]'));
    await until(async () => (await offer(page).count()) === 0);
    // further up: a new one is not read until they are back at the end
    await tell(sock, 'mdm760');
    await page.locator('.pill').waitFor();
    await until(async () => (await news(page)) === '1');
    await settle(page);
    assert.deepEqual(sentFor('dm1'), ['mdm759']);
    await page.locator('.pill').click();
    await until(() => sentFor('dm1').at(-1) === 'mdm760');
    await until(async () => (await news(page)) === '');
    assert.equal(await dmLine(page), 'number 20');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('that arrive in a hidden window stay unread until it is back', async () => {
    const { ctx, page, sock } = await open('/dm/dm1?with=u2', { dm: true });
    await page.waitForSelector('textarea:not([disabled])');
    await tell(sock, 'mdm801');
    await until(() => sentFor('dm1').at(-1) === 'mdm801');
    await away(page, 'hidden');
    await tell(sock, 'mdm802');
    await tell(sock, 'mdm803');
    await until(async () => (await news(page)) === '2');
    await settle(page);
    assert.deepEqual(sentFor('dm1'), ['mdm801']);
    await away(page, '');
    await until(async () => (await news(page)) === '');
    await until(() => sentFor('dm1').at(-1) === 'mdm803');
    assert.equal(await dmLine(page), 'text of mdm802');
    await ctx.close();
  });

  it('missed ones stay unread when a newer one is on screen before them', async () => {
    const all = await Promise.all(
      [0, 1, 2, 3, 4].map((n) => sealed(`mdm90${n}`, `number ${n}`, 5 - n)),
    );
    const { ctx, page, sock } = await open('/dm/dm1?with=u2', {
      dm: true,
      prepare: () => {
        dmLog.history = () => ({ messages: all.slice(0, 1), hasMore: false });
        reads.at.dm1 = 'mdm900';
      },
    });
    await page.locator('.log').getByText('number 0').waitFor();
    await settle(page);
    const h = await hold(page, /\/direct\/dm1\/messages/);
    await drop(sock, () => (dmLog.history = () => ({ messages: all, hasMore: false })));
    await until(() => h.asked > 0);
    sock.push(3, all[4]);
    await page.locator('.log').getByText('number 4').waitFor();
    await goClient(page, '/dm');
    await page.waitForURL('**/dm');
    await settle(page);
    assert.deepEqual(sentFor('dm1'), []);
    h.go();
    await until(async () => (await news(page)) === '4');
    await page.locator('a.conv').click();
    await until(async () => (await news(page)) === '');
    await until(() => sentFor('dm1').at(-1) === 'mdm904');
    assert.equal(await dmLine(page), 'number 1');
    await ctx.close();
  });

  it('are asked for again when that failed, and are read once they are there', async () => {
    const all = await Promise.all([0, 1, 2].map((n) => sealed(`mdm91${n}`, `number ${n}`, 5 - n)));
    const { ctx, page, sock } = await open('/dm/dm1?with=u2', {
      dm: true,
      prepare: () => {
        dmLog.history = () => ({ messages: all.slice(0, 1), hasMore: false });
        reads.at.dm1 = 'mdm910';
      },
    });
    await page.locator('.log').getByText('number 0').waitFor();
    await settle(page);
    let down = true;
    await page.route(/\/direct\/dm1\/messages/, (r) => (down ? r.abort() : r.fallback()));
    await drop(sock, () => (dmLog.history = () => ({ messages: all, hasMore: false })));
    sock.push(3, all[2]);
    await page.locator('.log').getByText('number 2').waitFor();
    await settle(page);
    assert.deepEqual(sentFor('dm1'), []);
    down = false;
    await until(
      async () => (await page.locator('.log').getByText('number 1').count()) > 0,
      8000,
      'the second try',
    );
    await until(() => sentFor('dm1').at(-1) === 'mdm912');
    await until(async () => (await news(page)) === '');
    await ctx.close();
  });

  it('keep their mark in a chat that could not be shown', async () => {
    const { ctx, page } = await open('/dm', { dm: true });
    await ctx.addInitScript(
      `localStorage.setItem('delta:unread', '{"dm:dm1":{"count":3,"mentions":0}}'); window.__deltaTestCrypto.open = async () => { throw new Error('no key store'); };`,
    );
    await page.goto(BASE + '/dm/dm1?with=u2');
    await page.getByText('Direct message').first().waitFor();
    await settle(page);
    assert.match(await page.title(), /^\(3\) /);
    await ctx.close();
  });
});
