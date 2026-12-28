// The Long Ebb in a real browser against a build: every way to play it, its menus, saves and files.
// run: pnpm build (with DELTA_E2E=1 DELTA_SERVERS=http://localhost:7831) && npx tsx --test tests/games/platformer.e2e.mts
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { preview, type PreviewServer } from 'vite';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from '../e2e/browser.mts';
import { API, mockServer, setPage } from '../e2e/mock.mts';

const PORT = 4406;
/** GAME_PAGE: a dev server that is running already */
const BASE = process.env.GAME_PAGE ?? `http://localhost:${PORT}`;
setPage(BASE);
let server: PreviewServer | undefined;
let browser: Browser;
before(async () => {
  if (!process.env.GAME_PAGE)
    server = await preview({ preview: { port: PORT, strictPort: true, open: false } });
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

const RUN = {
  mooring: 'berth',
  hooks: false,
  squall: false,
  keeper: false,
  flasks: [],
  floats: ['berth/float1'],
  letters: [],
  opened: [],
  rooms: ['berth'],
  played: 61_000,
  falls: 0,
  finished: 0,
  helped: false,
};
const OFF = { sound: false, speed: 1, unhurt: false, grace: false };
const PAD = `
  const pad = { connected: true, axes: [0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) };
  window.pad = pad;
  navigator.getGamepads = () => [pad];`;

async function open({
  width = 900,
  height = 600,
  data = undefined as unknown,
  touch = false,
  script = '',
} = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    acceptDownloads: true,
  });
  ctx.setDefaultTimeout(15_000);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => /Content Security Policy/.test(m.text()) && errors.push(m.text()));
  await ctx.addInitScript(`localStorage.setItem('server','${API}');${script}`);
  if (data)
    await ctx.addInitScript(
      `if (!sessionStorage.filled) { sessionStorage.filled = 1; localStorage.setItem('games:platformer', ${JSON.stringify(JSON.stringify({ v: 1, running: true, data }))}); }`,
    );
  await mockServer(ctx, page);
  await page.goto(`${BASE}/games?play=platformer`);
  await page.waitForSelector('.ebb .slot');
  return { ctx, page, errors };
}
const withRun = (run: object = RUN) => ({ version: 1, runs: [run, null, null], settings: OFF });

/** Where Glim is drawn, in pixels of the game. */
const glim = (page: Page) =>
  page.evaluate(() => {
    const [, x, y] = document
      .querySelector<HTMLElement>('[class*="tle-glim-"]')!
      .style.transform.match(/translate\(([-\d.]+)px, ([-\d.]+)px\)/)!;
    return { x: Number(x), y: Number(y) };
  });
const kept = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('games:platformer') ?? '{}').data);
const inGame = (page: Page) =>
  page.waitForFunction(() => document.activeElement?.matches('.ebb[data-keys]'));
async function until(what: string, check: () => Promise<boolean>) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(what);
}

describe('The Long Ebb', () => {
  it('is played with the keys: a new game, walking, jumping, pause, and it is kept', async () => {
    const { ctx, page, errors } = await open();
    await page.keyboard.press('Enter');
    await page.getByText('One was left on its hook.').waitFor();
    await page.getByRole('button', { name: 'Follow them' }).click();
    await inGame(page);
    const from = await glim(page);
    await page.keyboard.down('ArrowRight');
    await until('walks', async () => (await glim(page)).x > from.x + 30);
    await page.keyboard.up('ArrowRight');
    await page.keyboard.down('Space');
    await until('jumps', async () => (await glim(page)).y < from.y - 25);
    await page.keyboard.up('Space');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: 'Paused' }).waitFor();
    const still = await glim(page);
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(250);
    await page.keyboard.up('ArrowRight');
    assert.deepEqual(await glim(page), still, 'nothing moves in a pause');
    await page.keyboard.press('Escape');
    await inGame(page);
    await until('kept', async () => (await kept(page))?.runs[0]?.played > 0); // nothing is there before the first save
    assert.deepEqual((await kept(page)).runs[0].rooms, ['berth']);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('keeps a letter open when the jump into it is still held', async () => {
    const { ctx, page, errors } = await open({ data: withRun() });
    await page.clock.install();
    await page.keyboard.press('Enter');
    await inGame(page);
    const letter = page.getByRole('dialog', { name: 'A letter in a bottle' });
    // the time of the game: on a slow computer the jumps would be further apart, and lead over the letter
    await page.clock.pauseAt(Date.now() + 10_000);
    await page.keyboard.down('ArrowRight');
    await page.keyboard.down('Space');
    // up the steps beside the first mooring, a new jump whenever the last one is over
    for (let i = 0; i < 40 && !(await letter.count()); i++) {
      await page.keyboard.up('Space');
      await page.keyboard.down('Space');
      await page.clock.runFor(150);
    }
    await page.clock.resume();
    await letter.waitFor();
    // pressed again without being let go is what a held key does
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    await page.waitForTimeout(150);
    assert.equal(await letter.count(), 1);
    await page.keyboard.press('Space');
    await inGame(page);
    // written at most once a second
    await until('kept', async () => (await kept(page)).runs[0].letters.length > 0);
    assert.deepEqual((await kept(page)).runs[0].letters, ['berth/letter1']);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('counts a tap shorter than a frame, and leaves Glim to the keys when the mouse is pushed', async () => {
    const { ctx, page, errors } = await open({ data: withRun() });
    await page.keyboard.press('Enter');
    await inGame(page);
    await page.waitForTimeout(100);
    const from = await glim(page);
    await page.evaluate(() => {
      for (const type of ['keydown', 'keyup'])
        document.activeElement!.dispatchEvent(
          new KeyboardEvent(type, { code: 'Space', key: ' ', bubbles: true, cancelable: true }),
        );
    });
    await until('jumps', async () => (await glim(page)).y < from.y - 8);
    await page.waitForTimeout(700);
    await page.mouse.move(600, 420);
    await page.mouse.move(820, 420, { steps: 4 });
    await page.waitForTimeout(300);
    assert.equal((await glim(page)).x, from.x, 'a pushed mouse');
    await page.mouse.click(820, 420);
    await until('a click hands over', async () => (await glim(page)).x > from.x + 20);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('jumps again when the key is let go and pressed again within a frame', async () => {
    const { ctx, page, errors } = await open({ data: withRun() });
    await page.keyboard.press('Enter');
    await inGame(page);
    await page.waitForTimeout(100);
    const from = await glim(page);
    await page.keyboard.down('Space');
    await until('jumps', async () => (await glim(page)).y < from.y - 8);
    await until('lands', async () => (await glim(page)).y === from.y);
    await page.waitForTimeout(300);
    assert.equal((await glim(page)).y, from.y, 'a held key is one jump');
    await page.evaluate(() => {
      for (const type of ['keyup', 'keydown'])
        document.activeElement!.dispatchEvent(
          new KeyboardEvent(type, { code: 'Space', key: ' ', bubbles: true, cancelable: true }),
        );
    });
    await until('jumps again', async () => (await glim(page)).y < from.y - 8);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('closes the chart and the pause with the keys that opened them', async () => {
    const { ctx, page, errors } = await open({ data: withRun() });
    await page.keyboard.press('Enter');
    for (const [key, name] of [
      ['KeyM', 'Chart'],
      ['KeyP', 'Paused'],
    ]) {
      await inGame(page);
      await page.keyboard.press(key);
      await page.getByRole('dialog', { name }).waitFor();
      await page.keyboard.press(key);
    }
    await inGame(page);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('is played with the mouse alone', async () => {
    const { ctx, page, errors } = await open({ data: withRun() });
    await page
      .getByRole('button', { name: /Slot 1/ })
      .first()
      .click();
    await inGame(page);
    const from = await glim(page);
    await page.mouse.move(600, 420);
    await page.mouse.move(820, 420, { steps: 4 });
    await until('walks to the pointer', async () => (await glim(page)).x > from.x + 30);
    await page.mouse.down();
    await until('jumps', async () => (await glim(page)).y < from.y - 20);
    await page.mouse.up();
    await page.getByRole('button', { name: 'Pause' }).click();
    await page.getByRole('dialog', { name: 'Paused' }).waitFor();
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('takes what comes within the frame in which a menu closes, but not a key that was held in it', async () => {
    for (const how of ['mouse', 'key', 'held key']) {
      const { ctx, page, errors } = await open({ data: withRun() });
      await page.keyboard.press('Enter');
      await inGame(page);
      await page.keyboard.press('Escape');
      await page.getByRole('dialog', { name: 'Paused' }).waitFor();
      const from = await glim(page);
      // closes the pause and goes on in the same breath, before the game has drawn anything
      const ready = await page.evaluate(async (how) => {
        const root = document.querySelector<HTMLElement>('.ebb')!;
        [...root.querySelectorAll('button')].find((b) => b.textContent === 'Go on')!.click();
        for (let i = 0; i < 100 && document.activeElement !== root; i++) await Promise.resolve();
        if (how === 'mouse')
          root
            .querySelector('.scene')!
            .dispatchEvent(
              new PointerEvent('pointermove', {
                clientX: 820,
                clientY: 420,
                movementX: 9,
                pointerType: 'mouse',
                bubbles: true,
              }),
            );
        else
          root.dispatchEvent(
            new KeyboardEvent('keydown', {
              code: 'ArrowRight',
              key: 'ArrowRight',
              repeat: how === 'held key',
              bubbles: true,
              cancelable: true,
            }),
          );
        return document.activeElement === root;
      }, how);
      assert.ok(ready);
      if (how === 'held key') {
        await page.waitForTimeout(400);
        assert.equal((await glim(page)).x, from.x, 'held since before');
      } else await until(`walks with the ${how}`, async () => (await glim(page)).x > from.x + 10);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  });

  it('is played with fingers', async () => {
    const { ctx, page, errors } = await open({
      width: 360,
      height: 640,
      touch: true,
      data: withRun(),
    });
    await page
      .getByRole('button', { name: /Slot 1/ })
      .first()
      .tap();
    await inGame(page);
    const from = await glim(page);
    const walk = (await page.locator('.pad .walk').boundingBox())!;
    const jump = (await page.locator('.pad .jump').boundingBox())!;
    const cdp = await ctx.newCDPSession(page);
    const right = { x: walk.x + walk.width * 0.85, y: walk.y + walk.height * 0.4, id: 1 };
    const up = { x: jump.x + jump.width / 2, y: jump.y + jump.height / 2, id: 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [right] });
    await until('walks', async () => (await glim(page)).x > from.x + 25);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [right, up] });
    await until('jumps while it walks', async () => (await glim(page)).y < from.y - 20);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(900);
    const a = await glim(page);
    await page.waitForTimeout(200);
    assert.equal((await glim(page)).x, a.x, 'and stops with the fingers off');
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('is played with a gamepad, menus too, and the button that closed a menu is no jump', async () => {
    const { ctx, page, errors } = await open({ data: withRun(), script: PAD });
    const press = async (n: number) => {
      await page.evaluate((i) => ((window as any).pad.buttons[i].pressed = true), n);
      await page.waitForTimeout(120);
      await page.evaluate((i) => ((window as any).pad.buttons[i].pressed = false), n);
      await page.waitForTimeout(120);
    };
    await page.evaluate(() => ((window as any).pad.buttons[0].pressed = true));
    await inGame(page);
    const from = await glim(page);
    await page.waitForTimeout(150);
    assert.equal((await glim(page)).y, from.y);
    await page.evaluate(() => ((window as any).pad.buttons[0].pressed = false));
    await page.evaluate(() => ((window as any).pad.axes[0] = 1));
    await until('walks', async () => (await glim(page)).x > from.x + 30);
    await page.evaluate(() => ((window as any).pad.axes[0] = 0));
    await press(9);
    await page.getByRole('dialog', { name: 'Paused' }).waitFor();
    await press(13);
    await press(0);
    await page.getByRole('dialog', { name: 'Chart' }).waitFor();
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('takes a game along as a file and into another slot, and refuses a changed one', async () => {
    const { ctx, page, errors } = await open({ data: withRun() });
    await page.getByRole('button', { name: 'More for slot 1' }).click();
    await page.getByRole('button', { name: 'Export' }).click();
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: /Save/ }).click(),
    ]);
    const text = await readFile(await file.path(), 'utf8');
    assert.equal(JSON.parse(text).played, 61_000);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'More for slot 2' }).click();
    await page.getByRole('button', { name: 'Import' }).click();
    const paste = page.getByLabel('or paste its text');
    await paste.fill(text.replace('"hooks": false', '"hooks": true'));
    await page.getByText('in a room the light never saw').waitFor();
    const take = page
      .getByRole('dialog', { name: 'Import into slot 2' })
      .getByRole('button', { name: 'Import', exact: true });
    assert.equal(await take.count(), 0);
    await paste.fill(text);
    await take.click();
    await until('kept in slot 2', async () => (await kept(page)).runs[1]?.played === 61_000);
    assert.deepEqual((await kept(page)).runs[0], (await kept(page)).runs[1]);
    await page.getByRole('button', { name: 'More for slot 1' }).click();
    await page.getByRole('button', { name: 'Delete' }).click();
    await page
      .getByRole('dialog', { name: 'Delete slot 1?' })
      .getByRole('button', { name: 'Delete' })
      .click();
    await until('deleted, and only that one', async () => {
      const { runs } = await kept(page);
      return runs[0] === null && runs[1]?.played === 61_000;
    });
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('starts whatever is in the save', async () => {
    for (const data of [
      7,
      [],
      { runs: 'x' },
      {
        runs: [
          { ...RUN, mooring: '__proto__', rooms: [1, {}], played: -1 },
          { ...RUN, floats: ['<img>'] },
        ],
        settings: { speed: 1e9, sound: 'yes' },
      },
    ]) {
      const { ctx, page, errors } = await open({ data });
      assert.equal(await page.locator('.slot').count(), 3);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.game-fault').count(), 0);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  });

  it('fits its smallest room', async () => {
    const { ctx, page } = await open({ width: 300, height: 420, data: withRun() });
    await page
      .getByRole('button', { name: /Slot 1/ })
      .first()
      .click();
    await inGame(page);
    for (const key of ['Escape', 'KeyM']) {
      await page.keyboard.press(key);
      const wide = await page.locator('.card').evaluate((el) => [el.scrollWidth, el.clientWidth]);
      assert.ok(wide[0] <= wide[1], `${key}: ${wide}`);
      await page.keyboard.press('Escape');
      await inGame(page);
    }
    await ctx.close();
  });
});
