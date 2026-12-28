// What people see of other Delta servers: names, marks, invites, the settings of an owner, staff, and none of it without federation.
// run: pnpm build (with the switches of run.mts) && npx tsx --test tests/e2e/federation.e2e.mts
// SHOTS=<folder> also saves pictures
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { preview, type PreviewServer } from 'vite';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from './browser.mts';
import { EVIL, FedWorld, LONG } from './fedworld.mts';
import { API, contract, dmLog, frame, logs, message, messages, mockServer, U } from './mock.mts';
import { goClient, signIn } from './signin.mts';

const PORT = 4370;
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;
let server: PreviewServer;
let browser: Browser;
let world: FedWorld;

before(async () => {
  server = await preview({ preview: { port: PORT, strictPort: true, open: false } });
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
  await server?.close();
});
beforeEach(() => {
  logs.set = {};
  world = new FedWorld(BASE);
});
afterEach(async () => {
  const errors = world.tabs.flatMap((t) => t.errors);
  await world.close();
  assert.deepEqual(errors, []);
  assert.deepEqual(
    [...world.broken, ...contract.splice(0)],
    [],
    'the fake server follows docs/openapi.yaml',
  );
});

const until = async (fn: () => boolean | Promise<boolean>, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('condition not met in time');
};
/** The answers from there wait until the returned function is called. */
async function hold(page: Page, where: RegExp): Promise<() => void> {
  let go = () => {};
  const gate = new Promise<void>((r) => (go = r));
  await page.route(where, async (r) => {
    await gate;
    await r.fallback();
  });
  return go;
}
/** the same view in both themes, and on a phone */
async function shot(page: Page, name: string, o: { phone?: boolean; drawer?: string } = {}) {
  if (!SHOTS) return;
  const theme = (light: boolean) =>
    page.evaluate(`document.body.classList.toggle('light', ${light})`);
  await page.waitForTimeout(350);
  const was = await page.evaluate(`document.body.classList.contains('light')`);
  for (const light of [false, true]) {
    await theme(light);
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${SHOTS}/${name}-after${light ? '-light' : ''}.png` });
  }
  await theme(!!was);
  if (o.phone === false) return;
  await page.setViewportSize({ width: 390, height: 800 });
  await page.waitForTimeout(350);
  if (o.drawer) await page.locator('.topbar').getByRole('button', { name: o.drawer }).click();
  if (o.drawer) await page.waitForTimeout(350);
  await page.screenshot({ path: `${SHOTS}/${name}-after-390.png` });
  if (o.drawer) await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 800 });
}
const rail = (page: Page) => page.getByRole('navigation', { name: 'Servers' });
const members = (page: Page) => page.getByRole('complementary', { name: 'Members' });
const dialog = (page: Page) => page.getByRole('dialog');
const pick = async (page: Page, server: string, item: string) => {
  await page.locator('.panel-head .title').click();
  await page.getByRole('menu', { name: server }).getByRole('menuitem', { name: item }).click();
};
const from = (id: 'u5' | 'u6' | 'u7', m: string, minsAgo: number, content: string, more = {}) =>
  ({ ...message(m, 'u2', minsAgo, content), author: (world.people as any)[id], ...more }) as any;
/** noro in Delta HQ, which other servers may join */
const open = async (path = '/channels/g1/c1', as: 'u1' | 'u2' = 'u1') =>
  (await world.open(browser, as, path)).page;
/** whether all of an element can be seen inside another one */
const inside = (page: Page, el: string, box: string) =>
  page.evaluate(
    `(() => { const a = document.querySelector(${JSON.stringify(el)}).getBoundingClientRect(), b = document.querySelector(${JSON.stringify(box)}).getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1 && a.width > 8; })()`,
  );

describe('people from other servers', () => {
  it('are shown with their server, however long their name is, and mentions of them are marked', async () => {
    world.log = [
      ...messages.slice(0, 2),
      from('u5', 'm11', 20, 'hello from the other side'),
      {
        ...message(
          'm12',
          'u1',
          15,
          'hi @noro@b.example, not @noro@b.example.org or `@noro@b.example`',
        ),
        mentions: { u5: 'noro@b.example' },
      } as any,
      from('u6', 'm13', 10, 'my name is longer than the page'),
    ];
    const page = await open();
    const name = page.locator('#m11 .name');
    assert.equal(await name.locator('.sr-only').textContent(), 'noro@b.example');
    assert.equal(await name.locator('.home').first().isVisible(), true);
    assert.deepEqual(await page.locator('#m12 .mention').allTextContents(), ['@noro@b.example']);
    // the one from here has no mark, or it would say nothing
    assert.equal(await page.locator('#m12 .name .remote').count(), 0);
    const list = members(page);
    assert.equal(await list.locator('.name .remote').count(), 3);
    // the end of the domain is who owns it: it is in sight in the narrow list too
    const row = list.locator('.member', { hasText: LONG });
    const box = await row.locator('.domain').evaluate((el) => {
      const text = el.querySelector('bdi')!.getBoundingClientRect();
      const seen = el.getBoundingClientRect();
      return { end: Math.round(text.right - seen.right), wide: seen.width };
    });
    assert.ok(box.end <= 1 && box.wide > 60, JSON.stringify(box));
    await shot(page, 'names', { drawer: 'Show members' });
    await page.locator('#m13 .name').click();
    await page.getByText(`From the Delta server ${EVIL}`).waitFor();
    assert.equal(
      await page.getByRole('menuitem', { name: 'Delete user (staff)' }).count(),
      0,
      'that account is not ours to delete',
    );
    await shot(page, 'profile', { phone: false });
  });

  it('a message that is not proven says so, until it is', async () => {
    world.log = [...messages.slice(0, 2), from('u7', 'm11', 20, 'I say so', { unverified: true })];
    const { page, sock } = await world.open(browser, 'u1', '/channels/g1/c1');
    const note = page.locator('#m11 .unproven');
    assert.match(
      await note.innerText(),
      /Not confirmed: chat\.b\.example has not proven yet that this is from kim@chat\.b\.example\./,
    );
    assert.match(
      (await page.locator('#m11 .more').getAttribute('aria-label'))!,
      /^kim@chat\.b\.example \(not confirmed\): I say so/,
    );
    await shot(page, 'unproven');
    sock.conns.at(-1)!.send(frame(4, from('u7', 'm11', 20, 'I say so')));
    await until(async () => (await note.count()) === 0);
  });
});

describe('servers from elsewhere', () => {
  it('are marked on the rail and under their name, and their address can be copied', async () => {
    world.mirror();
    const page = await open('/channels/g8/c81');
    await rail(page).getByRole('link', { name: 'Night owls, on b.example' }).waitFor();
    assert.equal(await rail(page).locator('.from').count(), 1);
    assert.equal(await page.locator('.panel-head .domain').textContent(), 'b.example');
    await shot(page, 'rail', { drawer: 'Show channels' });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.locator('.panel-head .title').click();
    await shot(page, 'marks');
    if (!(await page.getByRole('menuitem', { name: 'Copy server address' }).count()))
      await page.locator('.panel-head .title').click();
    await page.getByRole('menuitem', { name: 'Copy server address' }).click();
    assert.equal(await page.evaluate('navigator.clipboard.readText()'), 'g123@b.example');
    await page.getByRole('menuitem', { name: 'Copy invite link' }).click();
    assert.equal(
      await page.evaluate('navigator.clipboard.readText()'),
      `${API}/join/g123@b.example`,
    );
  });

  it('can not hide where they are with a long name or domain', async () => {
    Object.assign(world.mirror(), {
      name: 'Delta HQ '.repeat(11),
      domain: EVIL,
      address: `g123@${EVIL}`,
    });
    const page = await open('/channels/g8/c81');
    const box = await page
      .locator('.panel-head .domain')
      .evaluate(
        (el) =>
          el.querySelector('bdi')!.getBoundingClientRect().right - el.getBoundingClientRect().right,
      );
    assert.ok(box <= 1, `the end of the domain is in sight: ${box}`);
    await shot(page, 'long', { drawer: 'Show channels' });
    await goClient(page, `/join/g9@${EVIL}`);
    await page.getByText(`It is on ${EVIL}.`).waitFor();
    await shot(page, 'link-long');
  });

  it('are joined by address, after they were shown', async () => {
    const page = await open();
    await rail(page).getByRole('button', { name: 'Add a server' }).click();
    await page.getByLabel('Join a server').fill('g123@b.example');
    await page.getByRole('button', { name: 'Find' }).click();
    const card = page.locator('.invite');
    await card.waitFor();
    assert.match(await card.innerText(), /^NO\s+Night owls\s+12 members\s+On b\.example\s+Join$/);
    assert.equal(
      world.servers.some((s) => s.id === 'g8'),
      false,
      'nobody joined yet',
    );
    await shot(page, 'join');
    // a link to a channel there leads to the same one, a link to one of ours stays here
    await page.getByLabel('Join a server').fill('https://b.example/channels/g123/c9/m1');
    assert.equal(await card.count(), 0);
    await page.keyboard.press('Enter');
    await card.waitFor();
    assert.deepEqual(world.asked, ['g123@b.example', 'g123@b.example']);
    await page.getByLabel('Join a server').fill(`${BASE}/channels/g7/c71`);
    await page.keyboard.press('Enter');
    await card.getByText('Open House').waitFor();
    assert.equal(world.asked.length, 2);
    await page.getByLabel('Join a server').fill('hello');
    await page.keyboard.press('Enter');
    await dialog(page)
      .getByRole('alert')
      .getByText('That is not the address of a server.')
      .waitFor();
    await page.getByLabel('Join a server').fill('G123@B.example ');
    await page.keyboard.press('Enter');
    await card.getByRole('button', { name: 'Join' }).click();
    await page.waitForURL('**/channels/g8/c81');
    assert.equal(await dialog(page).count(), 0);
  });

  it('are joined by a link, which only shows them, and leads into one we are in', async () => {
    const page = await open();
    await goClient(page, '/join/g123@b.example');
    await page.getByRole('heading', { name: 'You are invited to a server' }).waitFor();
    await page.getByText('It is on b.example.').waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(
      world.asked,
      [],
      'any website can open this: the other server must not hear of it',
    );
    await shot(page, 'link-first');
    await page.getByRole('button', { name: 'Show the server' }).click();
    await page.locator('.invite').waitFor();
    assert.equal(
      world.servers.some((s) => s.id === 'g8'),
      false,
    );
    await shot(page, 'link');
    await page.locator('.invite').getByRole('button', { name: 'Join' }).click();
    await page.waitForURL('**/channels/g8/c81');
    await goClient(page, '/join/g123@b.example');
    await page.waitForURL('**/channels/g8/c81');
    // one of ours goes by the address with our domain, and is looked up here
    world.asked = [];
    await goClient(page, '/join/g7@delta.test');
    await page.locator('.invite', { hasText: 'Open House' }).waitFor();
    assert.deepEqual(world.asked, []);
    await goClient(page, '/join/hello');
    await page.getByRole('heading', { name: 'This invite does not work' }).waitFor();
  });

  it('are not looked up by a link either while our own server has not said who it is', async () => {
    const page = await open();
    // the page and the layout around it ask at the start: neither gets an answer, whoever asks next does
    let tries = 0;
    await page.route(`${API}/.well-known/delta`, (r) => (++tries > 2 ? r.fallback() : r.abort()));
    await page.goto(BASE + '/join/g123@b.example');
    await page.getByRole('heading', { name: 'You are invited to a server' }).waitFor();
    await until(() => tries >= 2);
    await page.waitForTimeout(500);
    assert.deepEqual(world.asked, []);
    await page.getByRole('button', { name: 'Show the server' }).click();
    await page.locator('.invite', { hasText: 'Night owls' }).waitFor();
    assert.deepEqual(world.asked, ['g123@b.example']);
  });

  it('that answer late do not take anybody away from where they are', async () => {
    const page = await open();
    let answer = () => {};
    await page.route(`${API}/v1/guilds/g123%40b.example/members`, async (r) => {
      await new Promise<void>((done) => (answer = done));
      await r.fallback();
    });
    await goClient(page, '/join/g123@b.example');
    await page.getByRole('button', { name: 'Show the server' }).click();
    await page.locator('.invite').getByRole('button', { name: 'Join' }).click();
    await page.getByRole('button', { name: 'Joining…' }).waitFor();
    await goClient(page, '/channels/g1/c2');
    await page.waitForURL('**/channels/g1/c2');
    answer();
    await rail(page).getByRole('link', { name: 'Night owls, on b.example' }).waitFor();
    await page.waitForTimeout(300);
    assert.equal(new URL(page.url()).pathname, '/channels/g1/c2');
  });

  it('say why when they can not be reached', async () => {
    world.down = {
      status: 503,
      code: 'unavailable',
      message: "b.example can't be reached right now.",
    };
    const page = await open();
    await goClient(page, '/join/g123@b.example');
    await page.getByRole('button', { name: 'Show the server' }).click();
    await page.getByRole('alert').getByText("b.example can't be reached right now.").waitFor();
    await shot(page, 'join-away');
    world.down = undefined;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.locator('.invite').waitFor();
    // a message to it isn't lost, and says whose fault it is
    world.mirror();
    world.tell(['u1'], 14, world.seen(world.server('g8')));
    await goClient(page, '/channels/g8/c81');
    await page.waitForURL('**/channels/g8/c81');
    await page.route(`${API}/v1/channels/g8/c81/messages`, (r) =>
      r.request().method() === 'POST'
        ? r.fulfill({
            status: 503,
            json: { code: 'unavailable', message: "b.example can't be reached right now." },
            headers: {
              'access-control-allow-origin': BASE,
              'access-control-allow-credentials': 'true',
            },
          })
        : r.fallback(),
    );
    await page.locator('#composer-input').click();
    await page.keyboard.type('are you there?');
    await page.keyboard.press('Enter');
    await page.locator('.outbox').getByText("b.example can't be reached right now.").waitFor();
    await shot(page, 'away');
  });
});

describe('a channel of another server', () => {
  it('does not say in the next one why its earlier messages did not come', async () => {
    const many = (c: string) =>
      Array.from({ length: 180 }, (_, i) => message(`${c}m${i}`, 'u2', 400 - i, `line ${i}`, c));
    world.log = many('c1') as any;
    const page = await open();
    logs.set.c2 = many('c2') as any;
    let answer = () => {};
    const headers = {
      'access-control-allow-origin': BASE,
      'access-control-allow-credentials': 'true',
    };
    await page.route(/\/channels\/g1\/c1\/messages\?.*before=/, async (r) => {
      await new Promise<void>((done) => (answer = done));
      await r.fulfill({
        status: 503,
        json: { code: 'unavailable', message: "b.example can't be reached right now." },
        headers,
      });
    });
    await page.route(/\/channels\/g1\/c2\/messages\?.*before=/, (r) =>
      r.fulfill({ status: 500, json: { message: 'Internal Server Error' }, headers }),
    );
    const up = () => page.locator('section.log').evaluate((el) => el.scrollTo(0, 0));
    const asked = page.waitForRequest(/c1\/messages\?.*before=/);
    await up();
    await asked;
    await goClient(page, '/channels/g1/c2');
    await page.locator('#c2m179').waitFor();
    await up();
    await page.getByRole('alert').getByText('Could not load earlier messages.').waitFor();
    const late = page.waitForResponse(/c1\/messages\?.*before=/);
    answer();
    await late;
    await page.waitForTimeout(200);
    assert.equal(await page.getByText("b.example can't be reached").count(), 0);
  });
});

describe('the owner', () => {
  it('opens the server to others and closes it', async () => {
    const page = await open();
    await pick(page, 'Delta HQ', 'Edit server');
    const box = dialog(page).getByRole('checkbox', {
      name: 'Let people from other Delta servers join',
    });
    assert.equal(await box.isChecked(), true);
    await box.uncheck();
    await dialog(page)
      .getByText('People who are in it already stay until you remove or block them.')
      .waitFor();
    await shot(page, 'edit');
    await dialog(page).getByRole('button', { name: 'Save' }).click();
    await until(async () => (await dialog(page).count()) === 0);
    assert.equal(world.server('g1').federated, false);
    // its address is of no use to anybody elsewhere now
    await page.locator('.panel-head .title').click();
    await page.getByRole('menuitem', { name: 'Copy server ID' }).waitFor();
    assert.equal(await page.getByRole('menuitem', { name: 'Copy invite link' }).count(), 0);
  });

  it('blocks one person, or everybody of their server, and takes it back', async () => {
    const page = await open();
    const row = (text: string) => members(page).locator('.member', { hasText: text });
    await row('noro@b.example').click();
    await page.getByRole('menuitem', { name: 'Block from server' }).click();
    await shot(page, 'block');
    await dialog(page)
      .getByRole('radio', { name: /^Everyone from b\.example/ })
      .check();
    await dialog(page).getByRole('button', { name: 'Block' }).click();
    await until(async () => (await dialog(page).count()) === 0);
    assert.deepEqual(world.domains, ['b.example']);
    // chat.b.example is below it
    await until(async () => (await members(page).locator('.remote').count()) === 1);
    await pick(page, 'Delta HQ', 'Blocked people');
    const list = page.getByRole('dialog', { name: 'Blocked people' });
    await list.getByText('b.example', { exact: true }).waitFor();
    /** nobody is taken out before the question is answered */
    const block = async (typed: string, domain: string, answer = `Block ${domain}`) => {
      await list.getByLabel('Domain of the Delta server').fill(typed);
      await list.getByRole('button', { name: 'Block…' }).click();
      const question = page.getByRole('dialog', { name: `Block everyone from ${domain}?` });
      await question.waitFor();
      if (domain === 'spam.example') await shot(page, 'block-domain');
      assert.ok(!world.domains.includes(domain));
      await question.getByRole('button', { name: answer }).click();
      await question.waitFor({ state: 'detached' });
    };
    await block('@Spam.example', 'spam.example', 'Cancel');
    assert.equal(world.domains.join(), 'b.example');
    await block('@Spam.example', 'spam.example');
    await until(() => world.domains.join() === 'b.example,spam.example');
    await shot(page, 'blocked');
    await block('nonsense', 'nonsense');
    await list.getByRole('alert').getByText('That is not the domain of a Delta server.').waitFor();
    await list.getByRole('button', { name: 'Unblock b.example' }).click();
    await until(() => world.domains.join() === 'spam.example');
    await list
      .getByRole('status')
      .getByText('People from b.example can join again')
      .waitFor({ state: 'attached' });
    assert.equal(
      await page.evaluate('document.activeElement.getAttribute("aria-label")'),
      'Unblock spam.example',
      'the focus goes on from there',
    );
    // the next one can be typed before the server has answered
    const answer = await hold(page, /\/blocks\/(@|%40)slow\.example$/);
    await block('slow.example', 'slow.example');
    await list.getByLabel('Domain of the Delta server').fill('next.example');
    answer();
    await list.getByRole('button', { name: 'Unblock slow.example' }).waitFor();
    assert.equal(await list.getByLabel('Domain of the Delta server').inputValue(), 'next.example');
  });
});

describe('staff', () => {
  it('see the other servers, allow and block them', async () => {
    const page = await open();
    await goClient(page, '/settings');
    await page.getByRole('link', { name: 'Other Delta servers' }).click();
    await page.getByText("Other Delta servers can't reach it.").waitFor();
    assert.ok(
      (await page.locator('main').innerText()).includes('Calls itself “Delta Support”'),
      'without what turns text around',
    );
    await shot(page, 'staff');
    await page.getByLabel('Domain').fill('friend.example');
    await page.getByLabel('Note for other staff').fill('old friends');
    await page.getByRole('button', { name: 'Allow', exact: true }).click();
    await until(() => world.decided.length === 1);
    assert.deepEqual(world.decided[0], {
      domain: 'friend.example',
      status: 'allowed',
      note: 'old friends',
    });
    await page.getByRole('button', { name: 'Block b.example' }).click();
    assert.equal(world.decided.length, 1, 'it asks first');
    await dialog(page)
      .getByText('Everyone from b.example is removed from the servers here')
      .waitFor();
    await shot(page, 'staff-block', { phone: false });
    await dialog(page).getByRole('button', { name: 'Block b.example' }).click();
    await until(() => world.decided.at(-1).status === 'blocked');
    await page.getByRole('button', { name: 'Undo the decision about spam.example' }).click();
    await until(
      () =>
        world.decided.at(-1).domain === 'spam.example' && world.decided.at(-1).status === 'default',
    );
    // the next one can be typed before the server has answered
    const answer = await hold(page, /\/servers\/slow\.example$/);
    await page.getByLabel('Domain').fill('slow.example');
    await page.getByRole('button', { name: 'Allow', exact: true }).click();
    await page.getByLabel('Domain').fill('next.example');
    answer();
    await page.getByRole('button', { name: 'Undo the decision about slow.example' }).waitFor();
    assert.equal(await page.getByLabel('Domain').inputValue(), 'next.example');
  });

  it('others do not get there', async () => {
    world.people.u1.roles = 0;
    const page = await open();
    await goClient(page, '/settings');
    await page.getByRole('heading', { name: 'Layout' }).waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.getByRole('link', { name: 'Other Delta servers' }).count(), 0);
    await goClient(page, '/settings/servers');
    await page.getByRole('alert').getByText('Only staff can see this.').waitFor();
  });
});

describe('direct messages with somebody from another server', () => {
  it('name both servers, say when theirs is away, and send the same message again', async () => {
    // the stand-in for the encryption of the app, as in dm.e2e.mts
    const FAKE = eval(
      readFileSync(new URL('dm.e2e.mts', import.meta.url), 'utf8').match(
        /const FAKE = (`[\s\S]*?`);/,
      )![1],
    );
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    dmLog.sends.length = 0;
    await mockServer(ctx, page, { dm: true });
    const cors = {
      'access-control-allow-origin': BASE,
      'access-control-allow-credentials': 'true',
    };
    await ctx.route(`${API}/v1/users/u2`, (r) =>
      r.request().method() === 'GET'
        ? r.fulfill({
            json: {
              ...U.u2,
              username: 'mira@b.example',
              handle: 'mira@b.example',
              domain: 'b.example',
            },
            headers: cors,
          })
        : r.fallback(),
    );
    const refused: string[] = [];
    await ctx.route(`${API}/v1/direct/dm1/messages`, (r) => {
      if (r.request().method() !== 'POST' || refused.length) return r.fallback();
      refused.push(r.request().postDataJSON().commitment);
      return r.fulfill({
        status: 503,
        json: { code: 'unavailable', message: "b.example can't be reached right now." },
        headers: cors,
      });
    });
    await ctx.addInitScript(
      `localStorage.setItem('theme','dark');localStorage.setItem('server','${API}');` + FAKE,
    );
    await signIn(page, BASE);
    await page.waitForFunction(() => localStorage.getItem('dm-device:u1'));
    await page.goto(BASE + '/dm/dm1?with=u2');
    await page.waitForSelector('textarea:not([disabled])');
    await page
      .getByText('Your server and b.example both see that you write to each other')
      .waitFor();
    assert.equal(await page.locator('.topbar h1 .sr-only').textContent(), 'mira@b.example');
    assert.equal(await page.locator('.topbar h1 small').count(), 0, 'not the same name twice');
    assert.equal(await page.locator('a.conv .remote').count(), 1);
    await page.locator('textarea').fill('hello over there');
    await page.keyboard.press('Enter');
    await page.getByRole('alert').getByText("b.example can't be reached right now.").waitFor();
    await shot(page, 'dm');
    await page.getByRole('button', { name: /^Retry sending/ }).click();
    await until(() => dmLog.sends.length === 1);
    assert.deepEqual(
      dmLog.sends.map((s) => s.body.commitment),
      refused,
      'their server knows it by that, and stores it once',
    );
    assert.deepEqual(errors, []);
    await ctx.close();
  });
});

describe('without federation', () => {
  it('nothing of it is there', async () => {
    world.mode = 'off';
    world.server('g1').federated = false;
    world.server('g1').members = ['u1', 'u2', 'u3', 'u4'];
    const page = await open();
    await page.locator('.panel-head .title').click();
    await page.getByRole('menuitem', { name: 'Copy server ID' }).waitFor();
    assert.equal(await page.getByRole('menuitem', { name: 'Copy invite link' }).count(), 0);
    await page.getByRole('menuitem', { name: 'Edit server' }).click();
    await dialog(page).getByLabel('Name').waitFor();
    assert.equal(await dialog(page).getByRole('checkbox').count(), 0);
    await page.keyboard.press('Escape');
    await pick(page, 'Delta HQ', 'Blocked people');
    await dialog(page).getByText('Nobody is blocked.').waitFor();
    assert.equal(await dialog(page).getByText('Blocked Delta servers').count(), 0);
    await page.keyboard.press('Escape');
    await rail(page).getByRole('button', { name: 'Add a server' }).click();
    assert.equal(await page.getByLabel('Join a server').getAttribute('placeholder'), 'g123');
    await page.getByLabel('Join a server').fill('g123@b.example');
    await page.getByRole('button', { name: 'Join' }).click();
    await page
      .getByRole('alert')
      .getByText("This server doesn't connect to other servers.")
      .waitFor();
    await page.keyboard.press('Escape');
    await goClient(page, '/join/g123@b.example');
    await page
      .getByRole('alert')
      .getByText('Your Delta server is not connected to others')
      .waitFor();
    assert.deepEqual(world.asked, []);
    await goClient(page, '/settings');
    await page.getByRole('heading', { name: 'Layout' }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Other Delta servers' }).count(), 0);
  });
});
