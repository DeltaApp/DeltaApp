// Changes of servers and people reach every open page at once: two tabs of one person, or pages of several people.
// run: pnpm build (with the switches of run.mts) && npx tsx --test tests/e2e/live.e2e.mts
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { preview, type PreviewServer } from 'vite';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from './browser.mts';
import { contract, frame, message } from './mock.mts';
import { World, type Tab } from './world.mts';

const PORT = 4320;
const BASE = `http://localhost:${PORT}`;
let server: PreviewServer;
let browser: Browser;
let world: World;

before(async () => {
  server = await preview({ preview: { port: PORT, strictPort: true, open: false } });
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
  await server?.close();
});
beforeEach(() => void (world = new World(BASE)));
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
const rail = (page: Page) => page.getByRole('navigation', { name: 'Servers' });
const servers = async (page: Page) =>
  (await rail(page)
    .getByRole('link')
    .evaluateAll((all) => all.map((a) => a.getAttribute('title')))) as string[];
const members = (page: Page) => page.getByRole('complementary', { name: 'Members' });
const people = async (page: Page) =>
  (await members(page).locator('.name').allInnerTexts()) as string[];
const notice = (page: Page) => page.locator('.notice-bar');
const pick = async (page: Page, server: string, item: string) => {
  await page.getByRole('button', { name: server, exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
};
const dialog = (page: Page) => page.getByRole('dialog');
/** noro in two tabs of one browser */
const twoTabs = async (first: string, second: string): Promise<[Tab, Tab]> => {
  const a = await world.open(browser, 'u1', first);
  return [a, await world.open(browser, 'u1', second, { ctx: a.ctx })];
};

describe('servers in every open tab', () => {
  it('one that is left in a tab disappears in the other, which is led away and told why', async () => {
    const [a, b] = await twoTabs('/channels/g2/c21', '/channels/g2/c22');
    await pick(a.page, 'Night Shift', 'Leave server');
    await dialog(a.page).getByRole('button', { name: 'Leave server' }).click();
    for (const { page } of [a, b]) {
      await page.waitForURL('**/channels/g1/c1');
      assert.deepEqual(await servers(page), ['Delta HQ']);
    }
    await notice(b.page).getByText('You are not in Night Shift any more.').waitFor();
    await until(async () =>
      (await b.page.locator('[role=status][aria-live=polite]').first().innerText()).includes(
        'You are not in Night Shift any more.',
      ),
    );
    assert.equal(await notice(a.page).count(), 0, 'no news to the one who did it');
    assert.equal(await dialog(a.page).count(), 0);
    await until(() => b.sock.frames.some((f) => f.op === 2 && f.d.channels.includes('c21')));
    // it goes when it is dismissed, or with the next step
    await b.page.locator('a[href="/channels/g1/c2"]').click();
    await b.page.waitForURL('**/channels/g1/c2');
    await until(async () => (await notice(b.page).count()) === 0);
  });

  it('a tab that shows another server stays where it is', async () => {
    const [a, b] = await twoTabs('/channels/g2/c21', '/channels/g1/c2');
    await b.page.locator('#composer-input').click();
    await b.page.keyboard.type('half a thought');
    await pick(a.page, 'Night Shift', 'Leave server');
    await dialog(a.page).getByRole('button', { name: 'Leave server' }).click();
    await until(async () => (await servers(b.page)).length === 1);
    assert.match(b.page.url(), /g1\/c2$/);
    assert.equal(await notice(b.page).count(), 0);
    assert.equal(await b.page.locator('#composer-input').innerText(), 'half a thought');
  });

  it('one that is made or joined in a tab appears in the other', async () => {
    const [a, b] = await twoTabs('/channels/g1/c1', '/channels/g1/c1');
    await rail(a.page).getByRole('button', { name: 'Add a server' }).click();
    await a.page.getByLabel('Join a server').fill('g7');
    await a.page.getByRole('button', { name: 'Join' }).click();
    await a.page.waitForURL('**/channels/g7/c71');
    await until(async () => (await servers(b.page)).join() === 'Delta HQ,Night Shift,Open House');
    await until(() => b.sock.frames.some((f) => f.op === 1 && f.d.channels.includes('c71')));
    assert.match(b.page.url(), /g1\/c1$/, 'the other tab is not moved');

    await rail(a.page).getByRole('button', { name: 'Add a server' }).click();
    await a.page.getByLabel('Create a server').fill('Book club');
    await a.page.getByRole('button', { name: 'Create' }).click();
    await a.page.waitForURL('**/channels/g9/c91');
    await rail(b.page).getByRole('link', { name: 'Book club' }).click();
    await b.page.waitForURL('**/channels/g9/c91');
    assert.deepEqual(await people(b.page), ['noro']);
    assert.equal(await dialog(a.page).count(), 0);
  });

  it('one that is joined opens without its push too, and one step back is where they were', async () => {
    const { page } = await world.open(browser, 'u1', '/channels/g1/c2');
    world.silent = true;
    const steps = () => page.evaluate(() => history.length);
    const before = await steps();
    await rail(page).getByRole('button', { name: 'Add a server' }).click();
    await page.getByLabel('Join a server').fill('g7');
    await page.getByRole('button', { name: 'Join' }).click();
    await page.waitForURL('**/channels/g7/c71');
    await until(async () => (await dialog(page).count()) === 0);
    assert.equal(await steps(), before + 1);
    await page.goBack();
    await page.waitForURL('**/channels/g1/c2');
  });

  it('joining says so when the list of servers does not load, and works the second time', async () => {
    const t = await world.open(browser, 'u1', '/channels/g1/c2');
    world.silent = true;
    await rail(t.page).getByRole('button', { name: 'Add a server' }).click();
    await t.page.getByLabel('Join a server').fill('g7');
    const down = (r: any) =>
      r.fulfill({
        status: 503,
        headers: {
          'access-control-allow-origin': BASE,
          'access-control-allow-credentials': 'true',
        },
      });
    await t.ctx.route('**/v1/users/@me', down);
    await t.page.getByRole('button', { name: 'Join' }).click();
    await dialog(t.page)
      .getByRole('alert')
      .getByText('You joined the server, but it could not be opened. Try again.')
      .waitFor();
    await t.ctx.unroute('**/v1/users/@me', down);
    await t.page.getByRole('button', { name: 'Join' }).click();
    await t.page.waitForURL('**/channels/g7/c71');
  });

  it('someone without a server is taken to the one they made in another tab, and back when it is gone', async () => {
    for (const s of world.servers) s.members = s.members.filter((m) => m !== 'u1');
    const [a, b] = await twoTabs('/app', '/app');
    await b.page.getByRole('heading', { name: 'You are not in a server yet' }).waitFor();
    await a.page.getByLabel('Create a server').fill('First');
    await a.page.getByRole('button', { name: 'Create' }).click();
    for (const { page } of [a, b]) await page.waitForURL('**/channels/g9/c91');
    await pick(a.page, 'First', 'Delete server');
    await dialog(a.page).getByLabel('Type First to confirm').fill('First');
    await dialog(a.page).getByRole('button', { name: 'Delete server' }).click();
    for (const { page } of [a, b])
      await page.getByRole('heading', { name: 'You are not in a server yet' }).waitFor();
    await notice(b.page).getByText('First was deleted.').waitFor();
    assert.equal(await notice(a.page).count(), 0);
  });

  it('what was missed while the connection was down is caught up', async () => {
    const [a] = await twoTabs('/channels/g2/c21', '/channels/g1/c1');
    a.sock.refuse = true;
    a.sock.conns.at(-1)!.close({ code: 1006, reason: 'drop' });
    world.edit(world.server('g1'), { name: 'New HQ' });
    world.come(world.server('g7'), 'u1');
    world.go(world.server('g2'), 'u1');
    await a.page.waitForTimeout(300);
    assert.deepEqual(await servers(a.page), ['Delta HQ', 'Night Shift']);
    a.sock.refuse = false;
    await a.page.waitForURL('**/channels/g1/c1', { timeout: 15000 });
    await until(async () => (await servers(a.page)).join() === 'New HQ,Open House');
    await notice(a.page).getByText('You are not in Night Shift any more.').waitFor();
    // and the list of members of the server that is open
    a.sock.refuse = true;
    a.sock.conns.at(-1)!.close({ code: 1006, reason: 'drop' });
    world.go(world.server('g1'), 'u3');
    a.sock.refuse = false;
    await until(async () => (await people(a.page)).join() === 'jules,mira,noro', 15000);
  });

  it('someone who was out for a moment misses nothing, though all they hear is that they are in it', async () => {
    const mira = await world.open(browser, 'u2', '/channels/g1/c1');
    const g1 = world.server('g1');
    const text = (said: string) => mira.page.locator('.log').getByText(said, { exact: true });
    const say = (id: string, said: string) => mira.sock.say(message(id, 'u4', 0, said));
    say('m101', 'before it');
    await text('before it').waitFor();
    const back = world.blink(g1, 'u2');
    say('m102', 'while they are out');
    // who left meanwhile was told to the others only
    g1.members = g1.members.filter((m) => m !== 'u3');
    await mira.page.waitForTimeout(300);
    assert.equal(await text('while they are out').count(), 0);
    back();
    await text('while they are out').waitFor();
    say('m103', 'after it');
    await text('after it').waitFor();
    assert.equal(
      mira.sock.frames.filter((f) => f.op === 1).length,
      2,
      'joined once more, not twice',
    );
    assert.equal(
      mira.sock.frames.some((f) => f.op === 2),
      false,
    );
    assert.match(mira.page.url(), /g1\/c1$/);
    assert.equal(await notice(mira.page).count(), 0);
    await until(async () => (await people(mira.page)).join() === 'jules,mira,noro');
  });

  it('a server that is joined in another tab is complete although the push does not say who is in it', async () => {
    const [a, b] = await twoTabs('/channels/g1/c1', '/channels/g1/c1');
    const g7 = world.server('g7');
    g7.ownerId = 'u1';
    world.come(g7, 'u1');
    for (const { page } of [a, b]) {
      await rail(page).getByRole('link', { name: 'Open House' }).click();
      await page.waitForURL('**/channels/g7/c71');
      await until(async () => (await people(page)).join() === 'jules,noro');
    }
    await members(a.page).getByRole('button', { name: 'jules' }).click();
    await a.page.getByRole('menuitem', { name: 'Remove from server' }).click();
    await dialog(a.page).getByText('They stop getting its messages at once.').waitFor();
    await dialog(a.page).getByRole('button', { name: 'Remove' }).click();
    for (const { page } of [a, b]) await until(async () => (await people(page)).join() === 'noro');
  });

  it('a question about a server that is gone is not asked about the next one', async () => {
    world.server('g2').ownerId = 'u1';
    const [a, b] = await twoTabs('/channels/g2/c21', '/channels/g2/c21');
    await pick(b.page, 'Night Shift', 'Delete server');
    await dialog(b.page).getByLabel('Type Night Shift to confirm').fill('Night Shift');
    world.drop(world.server('g2'));
    for (const { page } of [a, b]) await page.waitForURL('**/channels/g1/c1');
    await until(async () => (await dialog(b.page).count()) === 0);
    await notice(b.page).getByText('Night Shift was deleted.').waitFor();
  });

  it('opcodes of newer servers and changes of unknown servers do no harm', async () => {
    const t = await world.open(browser, 'u1', '/channels/g1/c1');
    for (const f of [
      frame(8, { channelId: 'c1' }),
      frame(77, null),
      frame(9, { guildId: 'g404', user: { id: 'u8' }, memberCount: 1 }),
      frame(10, { guildId: 'g404', userId: 'u1' }),
      frame(11, { guildId: 'g404' }),
      frame(13, { id: 'g404', name: 'x' }),
      frame(12, { id: 'u404', username: 'x' }),
    ])
      t.sock.conns.at(-1)!.send(f);
    world.edit(world.server('g1'), { name: 'Still here' });
    await until(async () => (await servers(t.page)).join() === 'Still here,Night Shift');
    assert.equal((await people(t.page)).length, 4);
  });
});

describe('members', () => {
  it('someone who joins, leaves or is called something else is shown so at once', async () => {
    const a = await world.open(browser, 'u1', '/channels/g1/c1');
    world.go(world.server('g1'), 'u4');
    await until(async () => (await people(a.page)).join() === 'mira,noro,patchbot');
    assert.match(await members(a.page).locator('h2').innerText(), /Members\s*3/);
    world.come(world.server('g1'), 'u4');
    await until(async () => (await people(a.page)).join() === 'jules,mira,noro,patchbot');

    world.rename('u2', { username: 'zoe', avatar: 'https://cdn.test/avatars/new.png' });
    await until(async () => (await people(a.page)).join() === 'jules,noro,patchbot,zoe');
    assert.equal(
      await members(a.page).getByRole('button', { name: 'zoe' }).locator('img').getAttribute('src'),
      'https://cdn.test/avatars/new.png',
    );
    const log = a.page.locator('.log');
    assert.equal(
      await log.getByRole('button', { name: 'mira' }).count(),
      0,
      'also over the messages that are shown',
    );
    assert.ok((await log.getByRole('button', { name: 'zoe' }).count()) > 0);
    world.rename('u1', { username: 'noro2' });
    await a.page.locator('button.who').getByText('noro2').waitFor();
  });

  it('someone who left and came back is not in the private channel any more', async () => {
    world.server('g1').inside = ['u1', 'u2', 'u4'];
    const { page } = await world.open(browser, 'u1', '/channels/g1/c1');
    assert.equal((await people(page)).join(), 'jules,mira,noro');
    world.go(world.server('g1'), 'u4');
    await until(async () => (await people(page)).join() === 'mira,noro');
    world.come(world.server('g1'), 'u4');
    await page.waitForTimeout(300);
    assert.equal((await people(page)).join(), 'mira,noro');
    await page.locator('a[href="/channels/g1/c2"]').click();
    await until(async () => (await people(page)).join() === 'jules,mira,noro,patchbot');
  });

  it('the owner removes one: both see it, and that person is led away', async () => {
    const owner = await world.open(browser, 'u1', '/channels/g1/c1');
    const mira = await world.open(browser, 'u2', '/channels/g1/c1');
    await members(mira.page).getByRole('button', { name: 'jules' }).click();
    assert.equal(
      await mira.page.getByRole('menuitem', { name: /from server/ }).count(),
      0,
      'only the owner is offered it',
    );
    await mira.page.keyboard.press('Escape');

    await members(owner.page).getByRole('button', { name: 'noro' }).click();
    assert.equal(
      await owner.page.getByRole('menuitem', { name: /from server/ }).count(),
      0,
      'not for yourself',
    );
    await owner.page.keyboard.press('Escape');
    await members(owner.page).getByRole('button', { name: 'mira' }).click();
    await owner.page.getByRole('menuitem', { name: 'Remove from server' }).click();
    await dialog(owner.page).getByRole('heading', { name: 'Remove mira from Delta HQ?' }).waitFor();
    await owner.page.keyboard.press('Escape');
    await until(async () => (await dialog(owner.page).count()) === 0);
    assert.equal(
      await owner.page.evaluate(() => document.activeElement?.textContent?.includes('mira')),
      true,
      'the focus is back where it was',
    );
    assert.equal((await people(owner.page)).length, 4);

    world.edit(world.server('g1'), { name: 'Head Office' });
    await members(owner.page).getByRole('button', { name: 'mira' }).click();
    await owner.page.getByRole('menuitem', { name: 'Remove from server' }).click();
    await dialog(owner.page).getByRole('button', { name: 'Remove' }).click();
    await until(async () => (await people(owner.page)).join() === 'jules,noro,patchbot');
    await mira.page.waitForURL('**/channels/g2/c21');
    await notice(mira.page).getByText('You are not in Head Office any more.').waitFor();
    assert.deepEqual(await servers(mira.page), ['Night Shift']);
    assert.equal(await dialog(owner.page).count(), 0);
  });

  it('a blocked person cannot come back until they are unblocked', async () => {
    const owner = await world.open(browser, 'u1', '/channels/g1/c1');
    const mira = await world.open(browser, 'u2', '/channels/g1/c1');
    // over a message, by right click
    await owner.page.locator('#m1 [data-user-target]').first().click({ button: 'right' });
    await owner.page.getByRole('menuitem', { name: 'Block from server' }).click();
    await dialog(owner.page).getByRole('button', { name: 'Block' }).click();
    await until(async () => (await people(owner.page)).join() === 'jules,noro,patchbot');
    await mira.page.waitForURL('**/channels/g2/c21');

    const join = async () => {
      await rail(mira.page).getByRole('button', { name: 'Add a server' }).click();
      await mira.page.getByLabel('Join a server').fill('g1');
      await mira.page.getByRole('button', { name: 'Join' }).click();
    };
    await join();
    await dialog(mira.page)
      .getByRole('alert')
      .getByText('The owner of this server has blocked you, so you cannot join.')
      .waitFor();
    await mira.page.keyboard.press('Escape');

    // someone who is not a member any more can still be blocked, but not removed
    await owner.page.locator('#m1 [data-user-target]').first().click({ button: 'right' });
    assert.equal(await owner.page.getByRole('menuitem', { name: 'Remove from server' }).count(), 0);
    assert.equal(await owner.page.getByRole('menuitem', { name: 'Block from server' }).count(), 1);
    await owner.page.keyboard.press('Escape');

    await pick(owner.page, 'Delta HQ', 'Blocked people');
    await dialog(owner.page).getByRole('button', { name: 'Unblock mira' }).click();
    await dialog(owner.page).getByText('Nobody is blocked.').waitFor();
    await dialog(owner.page).getByRole('button', { name: 'Close' }).click();
    await join();
    await mira.page.waitForURL('**/channels/g1/c1');
    await until(async () => (await people(owner.page)).join() === 'jules,mira,noro,patchbot');
  });
});

describe('the owner', () => {
  it('changes the name and the picture of a server, for everyone', async () => {
    const owner = await world.open(browser, 'u1', '/channels/g1/c1');
    const mira = await world.open(browser, 'u2', '/channels/g1/c1');
    await pick(owner.page, 'Delta HQ', 'Edit server');
    const name = dialog(owner.page).getByLabel('Name');
    const picture = dialog(owner.page).getByLabel('Picture');
    const save = dialog(owner.page).getByRole('button', { name: 'Save' });
    assert.equal(await name.inputValue(), 'Delta HQ');
    await picture.fill('http://cdn.test/avatars/hq.png');
    await save.click();
    assert.equal(
      await picture.evaluate((el: HTMLInputElement) => el.validity.valid),
      false,
      'the app could not show it',
    );
    await name.fill('Delta Head Office');
    await picture.fill('https://cdn.test/avatars/hq.png');
    await save.click();
    await until(async () => (await dialog(owner.page).count()) === 0);
    for (const { page } of [owner, mira]) {
      await until(async () => (await servers(page)).join() === 'Delta Head Office,Night Shift');
      await until(
        async () =>
          (await rail(page).locator('img').getAttribute('src')) ===
          'https://cdn.test/avatars/hq.png',
      );
      await page.getByRole('button', { name: 'Delta Head Office' }).waitFor();
      await until(async () => (await page.title()).includes('Delta Head Office'));
    }
    // only what is changed is sent: another tab changed the name meanwhile
    await pick(owner.page, 'Delta Head Office', 'Edit server');
    world.edit(world.server('g1'), { name: 'Meanwhile' });
    await picture.fill('');
    await save.click();
    await until(async () => (await rail(mira.page).locator('img').count()) === 0);
    assert.equal((await servers(mira.page))[0], 'Meanwhile');
  });

  it('a picture that does not load gives way to the letters, and a new one is tried again', async () => {
    const t = await world.open(browser, 'u1', '/channels/g1/c1');
    await t.ctx.route('https://cdn.test/broken.png', (r) => r.fulfill({ status: 404 }));
    const tile = rail(t.page).getByRole('link').first();
    world.edit(world.server('g1'), { icon: 'https://cdn.test/broken.png' });
    await until(
      async () => (await tile.locator('img').count()) === 0 && (await tile.innerText()) === 'DH',
    );
    world.edit(world.server('g1'), { icon: 'https://cdn.test/avatars/fine.png' });
    await until(
      async () =>
        (await tile
          .locator('img')
          .getAttribute('src')
          .catch(() => '')) === 'https://cdn.test/avatars/fine.png',
    );
  });

  it('deletes a server only after typing its name, and everyone in it is led away', async () => {
    const owner = await world.open(browser, 'u1', '/channels/g1/c1');
    const mira = await world.open(browser, 'u2', '/channels/g1/c2');
    await pick(owner.page, 'Delta HQ', 'Delete server');
    await dialog(owner.page)
      .getByText(
        'Its data is deleted for good after 90 days. Messages that were reported stay with staff until the report is closed.',
      )
      .waitFor();
    const field = dialog(owner.page).getByLabel('Type Delta HQ to confirm');
    const confirm = dialog(owner.page).getByRole('button', { name: 'Delete server' });
    assert.equal(await confirm.isDisabled(), true);
    await field.fill('delta hq');
    await owner.page.keyboard.press('Enter');
    assert.equal(await confirm.isDisabled(), true);
    await field.fill('Delta HQ');
    await owner.page.keyboard.press('Enter');
    for (const { page } of [owner, mira]) await page.waitForURL('**/channels/g2/c21');
    await notice(mira.page).getByText('Delta HQ was deleted.').waitFor();
    assert.equal(await notice(owner.page).count(), 0);
    assert.equal(
      world.servers.some((s) => s.id === 'g1'),
      false,
    );
  });

  it('others can leave a server, but not change it', async () => {
    const mira = await world.open(browser, 'u2', '/channels/g1/c1');
    await mira.page.getByRole('button', { name: 'Delta HQ' }).click();
    assert.deepEqual(await mira.page.getByRole('menuitem').allInnerTexts(), [
      'Copy server ID',
      'Leave server',
    ]);
  });

  it('is told when the server is too old for this, and nothing looks done', async () => {
    world.old = true;
    const { page } = await world.open(browser, 'u1', '/channels/g1/c1');
    const old = 'Your Delta server is too old for this. Ask whoever runs it to update it.';
    await pick(page, 'Delta HQ', 'Edit server');
    await dialog(page).getByLabel('Name').fill('Other');
    await dialog(page).getByRole('button', { name: 'Save' }).click();
    await dialog(page).getByRole('alert').getByText(old).waitFor();
    await page.keyboard.press('Escape');
    await pick(page, 'Delta HQ', 'Blocked people');
    await dialog(page).getByRole('alert').getByText(old).waitFor();
    await page.keyboard.press('Escape');
    for (const what of ['Remove', 'Block']) {
      await members(page).getByRole('button', { name: 'mira' }).click();
      await page.getByRole('menuitem', { name: `${what} from server` }).click();
      await dialog(page).getByRole('button', { name: what }).click();
      await dialog(page).getByRole('alert').getByText(old).waitFor();
      await page.keyboard.press('Escape');
    }
    assert.equal((await people(page)).length, 4);
    assert.deepEqual(await servers(page), ['Delta HQ', 'Night Shift']);
    world.broken = world.broken.filter((e) => !/ has no 404 response /.test(e)); // for the routes it does not have
  });

  it('the developer tools list what the server sends, once they are switched on', async () => {
    const { page, sock } = await world.open(browser, 'u1', '/channels/g1/c1');
    const button = page.getByRole('button', { name: 'Developer tools', exact: true });
    assert.equal(await button.count(), 0);
    await page.goto(`${BASE}/settings`);
    await page.getByRole('checkbox', { name: 'Developer tools' }).check();
    await page.goto(`${BASE}/channels/g1/c1`);
    await members(page).getByText('mira').waitFor();
    const push = (...f: string[]) => f.forEach((x) => sock.conns.at(-1)!.send(x));
    push(frame(77, 'before'));
    await button.click();
    const tools = page.getByRole('complementary', { name: 'Developer tools' });
    const names = () => tools.locator('li .name').allInnerTexts();
    await tools.getByText('What the server sends appears here.').waitFor();
    push(
      frame(77, null),
      frame(13, { id: 'g404', name: '<b>x</b>', deep: { a: { b: 'far down' } } }),
    );
    await until(async () => (await names()).length === 2);
    assert.deepEqual(
      await names(),
      ['GUILD_UPDATE', 'OP 77'],
      'the newest first, and nothing from before they were open',
    );
    await tools.getByRole('searchbox').fill('guild up');
    assert.deepEqual(await names(), ['GUILD_UPDATE']);
    await tools.getByRole('button', { name: /^GUILD_UPDATE/ }).click();
    await tools.getByText('"<b>x</b>"').waitFor();
    assert.equal(await tools.getByText('"far down"').count(), 0, 'deep parts are folded');
    await tools.locator('summary', { hasText: 'a: {}' }).click();
    await tools.getByText('"far down"').waitFor();
    if (process.env.SHOTS)
      for (const [theme, width] of [
        ['dark', 1280],
        ['light', 1280],
        ['dark', 800],
        ['dark', 390],
      ] as const) {
        await page.setViewportSize({ width, height: 800 });
        await page.evaluate((x) => document.body.classList.toggle('light', x === 'light'), theme);
        await page.waitForTimeout(600); // the lists slide away
        await page.screenshot({ path: `${process.env.SHOTS}/devtools-${theme}-${width}.png` });
      }
    await page.setViewportSize({ width: 1280, height: 800 });
    await tools.getByRole('searchbox').fill('');
    await tools.getByRole('button', { name: 'Pause the list of events' }).click();
    push(frame(78, null));
    await page.waitForTimeout(200);
    assert.equal((await names()).length, 2, 'nothing is added in a pause');
    await tools.getByRole('button', { name: 'Close developer tools' }).click();
    await button.click();
    assert.deepEqual(await names(), [], 'nothing is kept while they are closed');
  });
});
