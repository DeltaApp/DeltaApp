// The pool game in a browser, on a dev server of its own: node_modules/.bin/tsx --test tests/games/pool.e2e.mts
// SHOTS=<folder> also takes pictures of every state.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Browser, Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { launchBrowser } from '../e2e/browser.mts';

const PORT = 4450;
const HERE = `http://localhost:${PORT}`;
const cacheDir = mkdtempSync(join(tmpdir(), 'pool-vite-'));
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
  await page.goto(`${HERE}/games?play=pool`);
  await page.locator('.pool').waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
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
type Balls = Record<number, [number, number]>;
const frame = (balls: Balls, more: object = {}) => ({
  balls: Array.from({ length: 16 }, (_, n) => balls[n] ?? null),
  turn: 0,
  stage: 'play',
  group: null,
  hand: false,
  call: false,
  winner: null,
  seed: 1,
  ...more,
});
const game = (rival: string, balls: Balls, more?: object) => ({
  rival,
  call: false,
  row: { easy: 2 },
  game: { rival, frame: frame(balls, more) },
});

async function visit(
  data?: unknown,
  {
    width = 1280,
    height = 752,
    touch = false,
    theme = 'dark',
    rack = undefined as number | undefined,
  } = {},
) {
  const context = await browser.newContext({
    viewport: { width, height: height + TOPBAR },
    hasTouch: touch,
  });
  const page = await context.newPage();
  const faults: string[] = [];
  page.on('pageerror', (e) => faults.push(String(e)));
  await blockOthers(page);
  // a plain window in its place: no browser under test opens a real one
  await context.addInitScript(
    `window.documentPictureInPicture = { requestWindow: async ({ width, height }) => window.open('about:blank', 'pip', 'popup,width=' + width + ',height=' + height) };`,
  );
  await context.addInitScript(
    ([save, theme]) => {
      localStorage.setItem('theme', theme!);
      if (save && !sessionStorage.getItem('seen')) localStorage.setItem('games:pool', save);
      sessionStorage.setItem('seen', '1');
    },
    [data === undefined ? null : JSON.stringify({ v: 1, running: true, data }), theme],
  );
  if (rack !== undefined)
    await context.addInitScript((rack) => {
      const real = crypto.getRandomValues.bind(crypto);
      crypto.getRandomValues = (to) =>
        to instanceof Uint32Array && to.length === 1 ? to.fill(rack) : real(to);
    }, rack);
  await page.goto(`${HERE}/games?play=pool`);
  await page.locator('.pool .g-card').waitFor();
  return {
    page,
    status: page.locator('.pool .said'),
    save: () => page.evaluate(() => JSON.parse(localStorage.getItem('games:pool') ?? 'null')),
    /** where a spot of the table is on the screen */
    at: (x: number, y: number) =>
      page.locator('.area svg > g').evaluate(
        (g, [x, y]) => {
          const m = (g as SVGGElement).getScreenCTM()!;
          return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
        },
        [x, y],
      ),
    angle: () =>
      page.locator('.stick').evaluate((g) => parseFloat((g as SVGGElement).style.rotate)),
    async end() {
      assert.deepEqual(faults, []);
      await context.close();
    },
  };
}
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}.png`) });
};
/** Hits the cue ball below its middle, so that it doesn't follow the other one into the pocket. */
async function low(page: Page) {
  await page.getByRole('button', { name: /^Where the cue hits/ }).focus();
  for (let n = 0; n < 4; n++) await page.keyboard.press('ArrowDown');
  await page.getByRole('button', { name: 'low 40%' }).waitFor();
}
/** The person's next turn has begun. */
const ready = (page: Page) =>
  page.locator('.controls input[type=range]:enabled').waitFor({ timeout: 60_000 });

test('a game with keys only: start, break, and the bot answers', async () => {
  // always the same rack: with others nobody is next for minutes, or the break pots a ball and the bot has nothing to answer
  const { page, status, end } = await visit(undefined, { rack: 1 });
  await page.keyboard.press('Enter');
  await status.getByText('You break.').waitFor();
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('games:pool') ?? '{}').running === true,
  );
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Space');
  const stored = await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('games:pool')!).data.game.frame.stage === 'play',
  );
  assert.ok(stored, 'the result is kept while the balls still roll');
  await shot(page, 'rolling-1280');
  await status.getByText(/The bot (is next|may put)/).waitFor({ timeout: 30_000 });
  await status.getByText(/You (are next|may put)/).waitFor({ timeout: 30_000 });
  await ready(page);
  assert.ok(
    await page.locator('.pool').evaluate((el) => el === document.activeElement),
    'the keys still reach the game',
  );
  await end();
});

test('aiming with the mouse, the wheel, keys and buttons, then a pot', async () => {
  const { page, status, at, angle, end } = await visit(
    game('friend', { 0: [840, 600], 11: [840, 200], 1: [300, 300], 8: [1400, 400] }),
  );
  await page.getByRole('button', { name: 'Go on' }).click();
  const near = async (want: number) =>
    assert.ok(Math.abs((await angle()) - want) < 0.01, `${await angle()} instead of ${want}`);
  const left = await at(300, 600);
  await page.mouse.click(left.x, left.y);
  assert.ok(Math.abs(Math.abs(await angle()) - 180) < 0.5);
  const up = await at(840, 100);
  await page.mouse.move(left.x, left.y);
  await page.mouse.down();
  await page.mouse.move(up.x, up.y, { steps: 4 });
  await page.mouse.up();
  const start = await angle();
  assert.ok(Math.abs(start + 90) < 0.5, `straight up: ${start}`);
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(100);
  await near(start + 0.1);
  await page.getByRole('button', { name: 'Turn the cue a little to the left' }).click();
  await near(start);
  await page.keyboard.press('ArrowRight');
  await near(start + 1);
  await page.keyboard.press('ArrowLeft');
  await page.locator('.power input').fill('35');
  await low(page);
  await shot(page, 'aim-1280');
  await page.getByRole('button', { name: 'Shoot' }).click();
  await status
    .getByText('Player 1 potted the 11. Player 1 plays stripes (9 to 15) from now on.')
    .waitFor({ timeout: 30_000 });
  await end();
});

test('touch: a tap aims, a drag turns the cue, the cue ball follows the finger when it may', async () => {
  const { page, at, angle, save, end } = await visit(
    game(
      'friend',
      { 0: [840, 600], 11: [840, 200], 1: [300, 300], 8: [1400, 400] },
      { hand: true },
    ),
    { width: 390, height: 752, touch: true },
  );
  await page.getByRole('button', { name: 'Go on' }).tap();
  await shot(page, 'hand-390');
  const spot = await at(840, 100);
  await page.touchscreen.tap(spot.x, spot.y);
  assert.ok(Math.abs((await angle()) + 90) < 1, `a tap: ${await angle()}`);

  const client = await page.context().newCDPSession(page);
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    for (let n = 1; n <= 8; n++)
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { x: from.x + ((to.x - from.x) * n) / 8, y: from.y + ((to.y - from.y) * n) / 8 },
        ],
      });
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const before = await angle();
  await drag(await at(840, 100), await at(940, 100));
  const turned = (await angle()) - before;
  assert.ok(turned > 1 && turned < 11, `a drag turns it slower than the finger: ${turned}`);

  await drag(await at(840, 600), await at(500, 500));
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('games:pool')!).data);
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.reload();
  await page.locator('.pool .g-card').waitFor();
  const [x, y] = (await save()).data.game.frame.balls[0];
  assert.ok(Math.hypot(x - 500, y - 500) < 15, `the cue ball is at ${x}, ${y}`);
  await end();
});

test('the 8: a pocket is called, the game is won and counted once', async () => {
  const { page, status, save, end } = await visit(
    game('easy', { 0: [840, 600], 8: [840, 200], 9: [300, 300] }, { group: 'solids', call: true }),
  );
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Choose a pocket' }).waitFor();
  await page.keyboard.press('Space');
  assert.equal(
    (await save()).data.game.frame.stage,
    'play',
    'nothing happens before a pocket is called',
  );
  await page.getByRole('button', { name: 'Call the top middle pocket' }).focus();
  await page.keyboard.press('Enter');
  await shot(page, 'call-1280');
  await page.locator('.power input').fill('35');
  await low(page);
  await page.getByRole('button', { name: 'Shoot' }).click();
  await page.getByRole('heading', { name: 'You win' }).waitFor({ timeout: 30_000 });
  await page.getByText('Wins in a row: 3. Best: 3.').waitFor();
  assert.match((await status.textContent())!, /You potted the 8\. You win\.$/);
  await shot(page, 'won-1280');
  await page.waitForTimeout(1200);
  const kept = await save();
  assert.deepEqual([kept.running, kept.data.row.easy, kept.data.game], [false, 3, undefined]);
  await page.keyboard.press('Enter');
  await status.getByText('The bot breaks.').waitFor();
  await end();
});

test('review: a pocket called with the mouse leaves the keys to the game, and the cue is read out', async () => {
  const { page, save, end } = await visit(
    game(
      'friend',
      { 0: [840, 600], 8: [840, 200], 9: [300, 300] },
      { group: 'solids', call: true },
    ),
  );
  await page.getByRole('button', { name: 'Go on' }).click();
  await page
    .getByText('The cue points at the 8, which would go to the top middle pocket.')
    .waitFor();
  await page.keyboard.press('ArrowDown');
  await page.getByText('Power 45%.').waitFor();
  await page.getByRole('button', { name: 'Call the top middle pocket' }).click();
  await page.keyboard.press('Space');
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('games:pool')!).data.game === undefined,
    null,
    { timeout: 10_000 },
  );
  assert.equal((await save()).running, false);
  await end();
});

test('review: every turn starts from the same power, also after a break and after the bot', async () => {
  const { page, status, end } = await visit(
    game('friend', { 0: [840, 600], 11: [300, 300], 1: [840, 300], 8: [1400, 400] }),
  );
  await page.getByRole('button', { name: 'Go on' }).click();
  await page.locator('.power input').fill('100');
  await page.locator('.pool').focus();
  await page.keyboard.press('Space');
  await status.getByText(/Player [12]/).waitFor({ timeout: 30_000 });
  await ready(page);
  assert.equal(await page.locator('.power input').inputValue(), '50');
  await end();
});

test('review: Escape opens the menu, which stops the balls, and closes it again', async () => {
  const { page, end } = await visit(game('friend', MANY));
  await page.getByRole('button', { name: 'Go on' }).click();
  await page.locator('.power input').fill('100');
  await page.locator('.power input').press('Escape');
  await page.getByRole('button', { name: 'Go on' }).waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Space');
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  const where = () =>
    page
      .locator('.still > g')
      .evaluateAll((all) => all.map((g) => g.getAttribute('transform')).join());
  const at = await where();
  await page.waitForTimeout(300);
  assert.equal(await where(), at, 'nothing rolls behind the menu');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  assert.notEqual(await where(), at, 'and it goes on from there');
  await end();
});

test('review: moved to picture-in-picture in the middle of a drag and of a shot', async () => {
  const { page, at, angle, end } = await visit(game('friend', MANY));
  await page.getByRole('button', { name: 'Go on' }).click();
  const [from, to] = [await at(420, 100), await at(700, 420)];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // out of the document and in again, as a move does it: the browser tells nobody that the drag ended
  await page.locator('.game-host').evaluate((host) => {
    const home = host.parentElement!;
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    host.remove();
    home.append(host);
    Object.defineProperty(document, 'hidden', { value: false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await page.mouse.click(to.x, to.y);
  assert.ok(Math.abs(await angle()) < 0.5, `the mouse still aims: ${await angle()}`);

  await page.locator('.power input').fill('100');
  await page.locator('.pool').focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  const [small] = await Promise.all([
    page.context().waitForEvent('page'),
    page.getByTitle('Play in a window that stays on top of all others').click(),
  ]);
  await small
    .locator('.said')
    .getByText(/Player [12]/)
    .waitFor({ timeout: 30_000 });
  await small.locator('.power input:enabled').waitFor();
  await small.keyboard.press('ArrowUp');
  await small.getByText('Power 55%.').waitFor();
  await end();
});

test('review: a finger takes the cue ball on the smallest table', async () => {
  const { page, at, save, end } = await visit(
    game('friend', { 0: [840, 600], 1: [300, 300], 8: [1400, 400] }, { hand: true }),
    { width: 300, height: 360, touch: true },
  );
  await page.getByRole('button', { name: 'Go on' }).tap();
  const [ball, goal] = [await at(840, 600), await at(500, 500)];
  // 18 pixels beside its middle
  const start = { x: ball.x + 18, y: ball.y };
  const client = await page.context().newCDPSession(page);
  const touch = (type: string, points: object[]) =>
    client.send('Input.dispatchTouchEvent', {
      type: type as 'touchStart',
      touchPoints: points as [],
    });
  await touch('touchStart', [start]);
  for (let n = 1; n <= 8; n++)
    await touch('touchMove', [
      { x: start.x + ((goal.x - start.x) * n) / 8, y: start.y + ((goal.y - start.y) * n) / 8 },
    ]);
  await touch('touchEnd', []);
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.reload();
  await page.locator('.pool .g-card').waitFor();
  const [x, y] = (await save()).data.game.frame.balls[0];
  assert.ok(Math.hypot(x - 500, y - 500) < 15, `the cue ball is at ${x}, ${y}`);
  await end();
});

test('ending a game against the bot ends the row of wins', async () => {
  const { page, end } = await visit(game('easy', { 0: [840, 600], 8: [840, 200], 9: [300, 300] }));
  await page.getByText('Ending it counts as a loss.').waitFor();
  await page.getByRole('button', { name: 'End this game' }).click();
  await page.getByText('Wins in a row: 0.').waitFor();
  await end();
});

test('a save that makes no sense starts a new game', async () => {
  for (const bad of [
    7,
    { game: { rival: 'easy', frame: frame({ 0: [840, 1e9], 8: [1, 1] }) } },
    { row: 'x', game: { rival: 'easy', frame: { stage: 'break' } } },
  ]) {
    const { page, end } = await visit(bad);
    await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
    await end();
  }
});

const MANY: Balls = {
  0: [420, 420],
  1: [1200, 300],
  2: [900, 600],
  3: [700, 200],
  4: [1500, 700],
  5: [300, 700],
  6: [1100, 500],
  7: [1000, 100],
  8: [1260, 420],
  9: [600, 500],
  10: [1400, 150],
  11: [200, 200],
  12: [1600, 420],
  13: [800, 380],
  14: [500, 780],
  15: [1300, 640],
};
for (const [width, height, theme] of [
  [300, 360, 'dark'],
  [420, 560, 'light'],
  [390, 752, 'dark'],
  [844, 360, 'dark'],
  [560, 280, 'dark'],
  [1280, 752, 'light'],
] as const)
  test(`everything fits into ${width} x ${height}`, async () => {
    const { page, end } = await visit(game('hard', MANY, { group: 'solids' }), {
      width,
      height,
      theme,
    });
    await shot(page, `menu-${width}`);
    await page.getByRole('button', { name: 'Go on' }).click();
    await shot(page, `play-${width}`);
    const wrong = await page.locator('.pool').evaluate((pool) => {
      const box = pool.getBoundingClientRect();
      const out =
        pool.scrollWidth > pool.clientWidth || pool.scrollHeight > pool.clientHeight
          ? ['it scrolls']
          : [];
      for (const el of pool.querySelectorAll('button, input, .player, .said, .area > svg')) {
        const r = el.getBoundingClientRect();
        if (
          r.left < box.left ||
          r.top < box.top ||
          r.right > box.right + 0.5 ||
          r.bottom > box.bottom + 0.5
        )
          out.push(el.outerHTML.slice(0, 80));
        if (el.scrollWidth > el.clientWidth + 1 && el.matches('button, .said'))
          out.push(`cut off: ${el.textContent}`);
      }
      return [
        ...out,
        `ball ${pool.querySelector('.ball circle')!.getBoundingClientRect().width.toFixed(1)}px`,
      ];
    });
    console.log(width, height, wrong.at(-1));
    assert.deepEqual(wrong.slice(0, -1), []);
    await end();
  });

test('while the bot thinks and the balls roll the page stays smooth', async () => {
  const { page, status, end } = await visit(game('hard', MANY, { group: 'solids', turn: 1 }));
  // as text: the name helper that tsx adds to functions is not there in the page
  await page.evaluate(`{
    window.gaps = [];
    let last = performance.now();
    requestAnimationFrame(function frame(now) {
      gaps.push(now - last);
      last = now;
      requestAnimationFrame(frame);
    });
  }`);
  await page.getByRole('button', { name: 'Go on' }).click();
  const from = Date.now();
  await page.locator('.stick').waitFor({ timeout: 60_000 });
  const thought = Date.now() - from;
  await status.getByText(/^(The bot|Foul|You)/).waitFor({ timeout: 60_000 });
  const gaps: number[] = await page.evaluate(() =>
    (window as any).gaps.sort((a: number, b: number) => a - b),
  );
  console.log(
    `thought ${thought} ms; frames: median ${gaps[gaps.length >> 1].toFixed(1)}, 99% ${gaps[Math.floor(gaps.length * 0.99)].toFixed(1)}, longest ${gaps.at(-1)!.toFixed(1)} ms`,
  );
  assert.ok(gaps[Math.floor(gaps.length * 0.95)] < 50);
  await end();
});
