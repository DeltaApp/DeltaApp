// Snake in a browser, on a dev server of its own: node_modules/.bin/tsx --test tests/games/snake.e2e.mts
// SHOTS=<folder> also takes pictures of every state.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Browser, Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { launchBrowser } from '../e2e/browser.mts';
import { SIZE } from '../../src/lib/games/snake/rules.ts';

const PORT = 4410;
const HERE = `http://localhost:${PORT}`;
const cacheDir = mkdtempSync(join(tmpdir(), 'snake-vite-'));
let server: ViteDevServer;
let browser: Browser;

before(async () => {
  server = await createServer({
    server: { port: PORT, strictPort: true, hmr: false },
    cacheDir,
    logLevel: 'error',
  });
  await server.listen();
  browser = await launchBrowser();
  // the first visit makes Vite bundle the packages, which reloads the page
  const page = await browser.newPage();
  await blockOthers(page);
  await page.goto(`${HERE}/games?play=snake`, { timeout: 240_000 });
  await page.locator('.snake').waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  await page.goto(`${HERE}/games?play=snake`, { timeout: 240_000 });
  await page.locator('.snake').waitFor({ timeout: 120_000 });
  await page.close();
});
after(async () => {
  await browser?.close();
  await server?.close();
  rmSync(cacheDir, { recursive: true, force: true });
});

/** No request ever leaves this computer. */
const blockOthers = (page: Page) =>
  page.route(
    (url) => url.origin !== HERE,
    (route) => route.abort(),
  );

const TOPBAR = 48;
const at = (x: number, y: number) => y * SIZE + x;
/** on its way to the right in row 7, one step from its food */
const GAME = {
  speed: 'fast',
  edges: 'walls',
  snake: [at(7, 7), at(6, 7), at(5, 7), at(4, 7)],
  dir: 1,
  food: at(8, 7),
  caught: 0,
  seed: 5,
};
/** much longer, with a bonus out */
const LONG = (() => {
  const snake = [];
  for (let y = 9; y < 15; y++)
    for (let i = 0; i < 14; i++) snake.push(at(y % 2 ? 1 + i : 14 - i, y));
  snake.push(at(1, 8), at(2, 8), at(3, 8));
  const way = snake.slice(0, 84).reverse();
  return {
    ...GAME,
    snake: way,
    dir: way[0] - way[1] === 1 ? 1 : way[0] - way[1] === -1 ? 3 : way[0] < way[1] ? 0 : 2,
    food: at(4, 3),
    bonus: { cell: at(11, 4), left: 27 },
    caught: 2,
  };
})();

async function visit(
  data?: unknown,
  { width = 1000, height = 652, touch = false, theme = 'dark', best = {}, still = false } = {},
) {
  const context = await browser.newContext({
    viewport: { width, height: height + TOPBAR },
    hasTouch: touch,
    isMobile: touch,
    reducedMotion: still ? 'reduce' : 'no-preference',
  });
  const page = await context.newPage();
  const faults: string[] = [];
  page.on('pageerror', (e) => faults.push(String(e)));
  await blockOthers(page);
  await context.addInitScript(
    ([save, best, theme]) => {
      localStorage.setItem('theme', theme!);
      if (sessionStorage.getItem('seen')) return;
      if (save) localStorage.setItem('games:snake', save);
      localStorage.setItem('games:snake:best', best!);
      sessionStorage.setItem('seen', '1');
    },
    [
      data === undefined ? null : JSON.stringify({ v: 1, running: true, data }),
      JSON.stringify({ v: 1, data: best }),
      theme,
    ],
  );
  await page.goto(`${HERE}/games?play=snake`);
  await page.locator('.snake .g-card').waitFor();
  return {
    page,
    kept: (key = 'snake') =>
      page.evaluate((k) => JSON.parse(localStorage.getItem(`games:${k}`) ?? 'null')?.data, key),
    title: (name: string) => page.getByRole('heading', { name }).waitFor({ timeout: 15_000 }),
    /** after the countdown */
    async run() {
      await page.locator('.snake').press('Enter');
      await page.locator('.count').waitFor();
      await page.locator('.count').waitFor({ state: 'detached' });
    },
    async end() {
      assert.deepEqual(faults, []);
      await context.close();
    },
  };
}
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}.png`) });
};
const save = (game: object, more: object = {}) => ({
  speed: 'fast',
  edges: 'walls',
  game,
  ...more,
});

test('keys only: play, turn, lose, play again', async () => {
  const { page, title, kept, end } = await visit();
  await page.keyboard.press('ArrowUp');
  await page.locator('.g-veil').waitFor({ state: 'detached' });
  await title('Game over');
  await page.getByText('You ran into the thorns.').waitFor();
  // it is written once a second
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('games:snake')!).running === false,
  );
  assert.equal((await kept()).game, undefined, 'a lost game does not go on');
  await page.keyboard.press('Enter');
  await page.locator('.g-veil').waitFor({ state: 'detached' });
  await end();
});

test('the keys still work after a click on Pause and on End this game', async () => {
  const { page, title, run, end } = await visit(
    save({ ...GAME, speed: 'slow' }, { speed: 'slow' }),
  );
  await run();
  await page.getByRole('button', { name: 'Pause' }).click();
  await title('Paused');
  await page.keyboard.press('Space');
  await page.locator('.g-veil').waitFor({ state: 'detached' });
  await page.keyboard.press('p');
  await title('Paused');
  await page.getByRole('button', { name: 'End this game' }).click();
  await title('Game over');
  await page.keyboard.press('Enter');
  await page.locator('.g-veil').waitFor({ state: 'detached' });
  await end();
});

test('it waits when the person clicks elsewhere, and can be ended from there', async () => {
  const { page, title, run, end } = await visit(
    save({ ...GAME, speed: 'slow' }, { speed: 'slow' }),
  );
  await run();
  await page.mouse.click(500, 20);
  await title('Paused');
  await page.getByRole('button', { name: 'End this game' }).click();
  await title('Game over');
  await end();
});

test('a bite is a bulge until the tail has passed it, and not again later', async () => {
  const slow = { speed: 'slow', edges: 'open' };
  const { page, run, end } = await visit(save({ ...GAME, ...slow }, slow));
  // the light moves with every step
  await page.evaluate(`
    window.steps = window.bulges = 0;
    let was = false;
    const root = document.querySelector('.snake');
    new MutationObserver((all) => {
      if (all.some((m) => m.target.matches('.light'))) steps++;
      const is = !!root.querySelector('.full');
      if (is && !was) bulges++;
      was = is;
    }).observe(root, { subtree: true, childList: true, attributes: true });`);
  await run();
  // once around, over the same cell
  await page.waitForFunction('steps > 24', undefined, { timeout: 60_000 });
  assert.equal(await page.evaluate('bulges'), 1);
  assert.equal(
    await page.locator('.hud b').first().textContent(),
    '1',
    'nothing else was in the way',
  );
  await end();
});

test('the best score belongs to the speed and edges that were played', async () => {
  // the settings of an edited save do not match its game
  const { page, title, run, kept, end } = await visit(save(GAME, { speed: 'slow' }), {
    best: { 'slow-walls': 7 },
  });
  assert.match(await page.locator('.hud').innerText(), /Best\s*0/);
  await run();
  await title('Game over');
  await page.getByText('1 point, a new best').waitFor();
  assert.deepEqual(await kept('snake:best'), { 'slow-walls': 7, 'fast-walls': 1 });
  await page.getByText('Best here: 7').waitFor();
  await page.getByText('Normal', { exact: true }).click();
  await page.getByText('Best here: 0').waitFor();
  assert.match(await page.locator('.hud').innerText(), /Best\s*1/, 'of the game on the field');
  await end();
});

test('mouse: it turns towards the click', async () => {
  const { page, run, kept, end } = await visit(
    save({ ...GAME, speed: 'slow', food: 0 }, { speed: 'slow' }),
  );
  await run();
  const box = (await page.locator('.field').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.1);
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('games:snake')!).data.game?.dir === 0,
  );
  assert.ok((await kept()).game);
  await end();
});

test('touch: the pad and a swipe', async () => {
  const { page, run, end } = await visit(
    save({ ...GAME, speed: 'slow', food: 0 }, { speed: 'slow' }),
    {
      width: 390,
      height: 700,
      touch: true,
    },
  );
  await shot(page, 'paused-touch');
  await run();
  const dir = (d: number) =>
    page.waitForFunction(
      (d) => JSON.parse(localStorage.getItem('games:snake')!).data.game?.dir === d,
      d,
    );
  await page.getByRole('button', { name: 'Up' }).tap();
  await dir(0);
  await shot(page, 'run-touch');
  const box = (await page.locator('.field').boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const touch = (type: string, points: object[]) =>
    cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points as [] });
  await touch('touchStart', [{ x, y }]);
  await touch('touchMove', [{ x: x - 40, y: y + 4 }]);
  await touch('touchEnd', []);
  await dir(3);
  await end();
});

const SIZES = [
  [300, 360],
  [420, 560],
  [1280, 752],
];
test('fits from 300 x 360 on, on whole pixels, and looks the same in light mode', async () => {
  for (const [width, height] of SIZES) {
    const looks = [];
    for (const theme of ['dark', 'light']) {
      const { page, end } = await visit(save(LONG), { width, height, theme });
      await shot(page, `paused-${width}-${theme}`);
      // the field as it was left, without the card over it
      await page.addStyleTag({ content: '.snake .g-veil { display: none }' });
      await shot(page, `field-${width}-${theme}`);
      const look = await page.locator('.snake').evaluate((el) => {
        const cell = el.querySelector('.field')!.getBoundingClientRect().width / 16;
        const outer = el.getBoundingClientRect();
        const fits = [...el.querySelectorAll('.board, .hud, .hud .g-btn')].every((part) => {
          const r = part.getBoundingClientRect();
          return (
            r.left >= outer.left &&
            r.right <= outer.right &&
            r.top >= outer.top &&
            r.bottom <= outer.bottom
          );
        });
        const style = getComputedStyle(el);
        return {
          cell,
          fits,
          colours: [style.color, getComputedStyle(el.closest('.games')!).backgroundColor],
        };
      });
      assert.ok(look.fits, `${width}`);
      assert.equal(look.cell % 4, 0, `a cell of ${look.cell}`);
      looks.push(look);
      await end();
    }
    assert.deepEqual(looks[0], looks[1]);
    const { page, end } = await visit(undefined, { width, height });
    const card = (await page.locator('.g-card').boundingBox())!;
    assert.ok(
      card.y >= TOPBAR && card.y + card.height <= height + TOPBAR,
      'the menu needs no scrolling',
    );
    await shot(page, `menu-${width}`);
    await end();
  }
});

test('nonsense in the save starts a new game', async () => {
  for (const bad of [
    5,
    [],
    { speed: '__proto__', edges: 1, game: { ...GAME, snake: [1, 1, 1, 1] } },
    save({ ...GAME, food: 1e9 }),
  ]) {
    const { page, end } = await visit(bad);
    await page.getByRole('button', { name: 'Play' }).waitFor();
    await page.keyboard.press('Enter');
    await page.locator('.g-veil').waitFor({ state: 'detached' });
    await end();
  }
});

test('with reduced motion it still runs', async () => {
  const { page, run, end } = await visit(save({ ...GAME, speed: 'slow' }, { speed: 'slow' }), {
    still: true,
  });
  await run();
  await page.waitForFunction(() => document.querySelector('.hud b')?.textContent === '1');
  await page.keyboard.press('p');
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('games:snake')!).data.game?.snake.length === 5,
  );
  await end();
});

test('keeps moving on a slow processor, with a long snake', async () => {
  const { page, run, end } = await visit(
    save({ ...LONG, edges: 'open', speed: 'slow' }, { edges: 'open' }),
  );
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await run();
  // in its first second the browser still compiles the game: that has few frames, whatever the game does
  await page.waitForTimeout(1000);
  await cdp.send('Performance.enable');
  const work = async () =>
    (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration')!
      .value;
  const before = await work();
  // as text: the compiler would put a helper of its own into a function
  const frames = (await page.evaluate(`new Promise((done) => {
    let n = 0;
    const from = performance.now();
    requestAnimationFrame(function frame(now) {
      n++;
      if (now - from < 1000) requestAnimationFrame(frame);
      else done(n);
    });
  })`)) as number;
  const busy = (await work()) - before;
  console.log(`${frames} frames in a second, ${Math.round(busy * 1000)} ms of work`);
  // far below what is wanted, as the computer may be busy
  assert.ok(frames > 20, `${frames}`);
  await end();
});
