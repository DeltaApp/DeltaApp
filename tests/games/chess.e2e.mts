// The chess game in a browser, on a dev server of its own: node_modules/.bin/tsx --test tests/games/chess.e2e.mts
// SHOTS=<folder> also takes pictures of every state.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Browser, BrowserContextOptions, Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { launchBrowser } from '../e2e/browser.mts';

const PORT = 4430;
const HERE = `http://localhost:${PORT}`;
const cacheDir = mkdtempSync(join(tmpdir(), 'chess-vite-'));
let server: ViteDevServer;
let browser: Browser;

/** No request ever leaves this computer. */
const blockOthers = (page: Page) =>
  page.route(
    (url) => url.origin !== HERE,
    (route) => route.abort(),
  );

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
  for (let i = 0; i < 3; i++) {
    await page.goto(`${HERE}/games?play=chess`);
    await page
      .locator('.chess')
      .waitFor({ timeout: 60_000 })
      .catch(() => {});
    await page.waitForTimeout(3000);
  }
  await page.close();
});
after(async () => {
  await browser?.close();
  await server?.close();
  rmSync(cacheDir, { recursive: true, force: true });
});

const TOPBAR = 48;
const game = (moves: string, you = 0, more: object = {}) => ({
  level: 'newcomer',
  side: 'white',
  match: { level: 'newcomer', you, started: 1700000000000, helped: false, moves, ...more },
});

/** `width` and `height` of the game, below the bar of the page. */
async function open(
  save?: unknown,
  {
    width = 420,
    height = 560,
    theme = 'dark',
    worker = true,
    ...more
  }: BrowserContextOptions & {
    width?: number;
    height?: number;
    theme?: string;
    worker?: boolean;
  } = {},
) {
  const context = await browser.newContext({
    viewport: { width, height: height + TOPBAR },
    ...more,
  });
  const page = await context.newPage();
  await blockOthers(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.addInitScript(
    ([data, look, has]) => {
      localStorage.setItem('theme', look as string);
      if (data && !localStorage.getItem('games:chess'))
        localStorage.setItem('games:chess', JSON.stringify({ v: 1, running: true, data }));
      const Real = globalThis.Worker;
      const count = Object.assign(globalThis, { workers: 0 });
      // a class with a name of its own would need a helper of the compiler that the page doesn't have
      globalThis.Worker = (
        has
          ? new Proxy(Real, {
              construct(target, args) {
                count.workers++;
                const worker = Reflect.construct(target, args);
                worker.terminate = () => (count.workers--, Real.prototype.terminate.call(worker));
                return worker;
              },
            })
          : undefined
      ) as typeof Worker;
    },
    [save, theme, worker] as const,
  );
  await page.goto(`${HERE}/games?play=chess`);
  await page.locator('.chess').waitFor();
  return { page, errors, close: () => context.close() };
}
const cell = (page: Page, square: string) =>
  page.locator(`[role=gridcell][aria-label^="${square},"]`);
const status = (page: Page) => page.locator('.status b');
const yours = (page: Page) =>
  page.waitForFunction(() =>
    /Your turn$/.test(document.querySelector('.status b')?.textContent ?? ''),
  );
const middle = async (page: Page, square: string) => {
  const box = (await cell(page, square).boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2] as const;
};
const holds = async (page: Page, square: string, what: string) =>
  assert.match(
    (await cell(page, square).getAttribute('aria-label'))!,
    new RegExp(`^${square}, ${what}`),
  );
/** How many workers of the page are alive. */
const workers = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as { workers: number }).workers);
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOTS) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(process.env.SHOTS, `${name}.png`) });
};

test('a new game: level, side, a click on the piece and on its square, and the bot answers from a worker', async () => {
  const { page, errors, close } = await open();
  await page.getByRole('radio', { name: 'Newcomer' }).check({ force: true });
  await page.getByRole('radio', { name: 'White' }).check({ force: true });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await cell(page, 'e2').click();
  assert.equal(await page.locator('.target').count(), 2);
  await cell(page, 'e4').click();
  await holds(page, 'e4', 'white pawn');
  await page.waitForFunction(() =>
    /is thinking/.test(document.querySelector('.status b')!.textContent!),
  );
  assert.equal(await workers(page), 1);
  await yours(page);
  assert.equal(await page.locator('.last').count(), 2);
  assert.match(
    (await page.locator('.chess > [role=status]').textContent())!,
    /^Newcomer: \w+ [a-h][78] to /,
  );
  assert.deepEqual(errors, []);
  await close();
});

test('dragging: to a square that is possible, to one that is not, and off the board', async () => {
  const { page, close } = await open(game('e2e4 e7e5'));
  const drag = async (from: string, x: number, y: number) => {
    await page.mouse.move(...(await middle(page, from)));
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 5 });
    await page.mouse.up();
  };
  await drag('g1', ...(await middle(page, 'g4')));
  await holds(page, 'g1', 'white knight');
  await drag('g1', 5, 5);
  await holds(page, 'g1', 'white knight');
  // off the board in one go, let go there, and back: nothing hangs on the pointer
  await page.mouse.move(...(await middle(page, 'g1')));
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await page.mouse.move(...(await middle(page, 'd4')));
  await page.mouse.move(...(await middle(page, 'd5')));
  assert.equal(await page.locator('.lifted').count(), 0);
  await drag('e7', ...(await middle(page, 'e5')));
  await holds(page, 'e5', 'black pawn');
  await drag('g1', ...(await middle(page, 'f3')));
  await holds(page, 'f3', 'white knight');
  await yours(page);
  // right after a drag the keyboard still works
  await cell(page, 'a2').focus();
  await page.keyboard.press('Enter');
  assert.equal(await cell(page, 'a2').getAttribute('aria-selected'), 'true');
  await close();
});

test('the keyboard alone is enough', async () => {
  const { page, close } = await open();
  // the focus is in the dialog
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'gridcell');
  assert.match(
    (await page.evaluate(() => document.activeElement!.getAttribute('aria-label')))!,
    /^e2, white pawn/,
  );
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.target').count(), 0);
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  assert.match(
    (await page.evaluate(() => document.activeElement!.getAttribute('aria-label')))!,
    /^e4, empty, possible move/,
  );
  await page.keyboard.press('Enter');
  await holds(page, 'e4', 'white pawn');
  await yours(page);
  await close();
});

test('touch: taps, and a drag that does not scroll', async () => {
  const { page, close } = await open(game('e2e4 e7e5'), {
    hasTouch: true,
    isMobile: true,
    width: 360,
    height: 560,
  });
  const [x, y] = await middle(page, 'g1');
  const to = await middle(page, 'f3');
  const touch = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: readonly [number, number]) =>
    touch.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: at ? [{ x: at[0], y: at[1] }] : [],
    });
  await send('touchStart', [x, y]);
  for (let i = 1; i <= 5; i++) {
    await send('touchMove', [x + ((to[0] - x) * i) / 5, y + ((to[1] - y) * i) / 5]);
    await page.waitForTimeout(40); // as slow as a finger: after a drag that takes no time the browser swallows the next tap
  }
  await shot(page, 'touch-drag');
  await send('touchEnd');
  await holds(page, 'f3', 'white knight');
  await yours(page);
  await cell(page, 'a2').tap();
  await cell(page, 'a3').tap();
  await holds(page, 'a3', 'white pawn');
  await close();
});

test('a pawn on the last rank becomes what the person picks', async () => {
  const { page, close } = await open(game('a2a4 b7b5 a4b5 a7a6 b5a6 c8b7 a6b7 g8f6'));
  await cell(page, 'b7').click();
  await cell(page, 'a8').click();
  await page.getByRole('dialog', { name: 'Your pawn becomes' }).waitFor();
  await shot(page, 'promotion');
  await page.keyboard.press('Escape');
  await holds(page, 'b7', 'white pawn');
  await cell(page, 'b7').click();
  await cell(page, 'a8').click();
  await page.getByRole('button', { name: 'knight' }).click();
  await holds(page, 'a8', 'white knight');
  await close();
});

test('winning is a best score, but not after taking back', async () => {
  for (const helped of [false, true]) {
    const { page, close } = await open(game('f2f3 e7e5 g2g4', 1, { helped }));
    await cell(page, 'd8').click();
    await cell(page, 'h4').click();
    await page.getByRole('heading', { name: 'You won' }).waitFor();
    await page.waitForTimeout(1100);
    await shot(page, `won-${helped ? 'helped' : 'best'}`);
    const best = await page.evaluate(() => localStorage.getItem('games:chess:best'));
    assert.equal(best && JSON.parse(best).data.newcomer, helped ? null : 2);
    await page.waitForTimeout(1100);
    assert.equal(
      JSON.parse((await page.evaluate(() => localStorage.getItem('games:chess')))!).running,
      false,
    );
    await close();
  }
});

test('take back, a draw that is refused and one that is taken, resigning', async () => {
  const { page, close } = await open(game('e2e4 e7e5'));
  await page.getByRole('button', { name: 'Offer draw' }).click();
  await page.waitForFunction(() =>
    /No draw/.test(document.querySelector('.status b')!.textContent!),
  );
  assert.ok(await page.getByRole('button', { name: 'Offer draw' }).isDisabled());
  await page.getByRole('button', { name: 'Take back' }).click();
  await holds(page, 'e2', 'white pawn');
  await holds(page, 'e7', 'black pawn');
  assert.ok(await page.getByRole('button', { name: 'Take back' }).isDisabled());
  await cell(page, 'd2').click();
  await cell(page, 'd4').click();
  await yours(page);
  await page.getByRole('button', { name: 'Resign' }).click();
  await shot(page, 'resign');
  await page.getByRole('button', { name: 'Play on' }).click();
  await page.getByRole('button', { name: 'Resign' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Resign' }).click();
  await page.getByRole('heading', { name: 'You lost' }).waitFor();
  await close();

  const ahead = await open(game('f2f3 e7e5 g2g4', 1));
  await ahead.page.getByRole('button', { name: 'Offer draw' }).click();
  await ahead.page.getByRole('heading', { name: 'Draw' }).waitFor();
  await ahead.close();
});

test('taking back, a new game, the small window and closing drop the thought, and no worker is left', async () => {
  const save = game('e2e4 e7e5');
  const { page, errors, close } = await open({
    ...save,
    match: { ...save.match, level: 'strongest' },
  });
  const thinking = () =>
    page.waitForFunction(() =>
      /is thinking/.test(document.querySelector('.status b')!.textContent!),
    );
  const knight = async () => {
    await cell(page, 'g1').click();
    await cell(page, 'f3').click();
    await thinking();
    await page.waitForTimeout(300);
  };
  await knight();
  await page.getByRole('button', { name: 'Take back' }).click();
  await holds(page, 'g1', 'white knight');
  assert.equal(await workers(page), 0);
  await page.waitForTimeout(3500); // longer than it thinks
  assert.equal(
    await page
      .locator('.moves b')
      .allTextContents()
      .then((all) => all.join(' ')),
    'e4 e5',
    'no late answer',
  );

  await knight();
  await page.getByRole('button', { name: 'New game' }).click();
  await page.getByLabel('Strongest').check({ force: true });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  assert.equal(await workers(page), 0);
  await page.waitForTimeout(3500);
  assert.equal(await page.locator('.moves li').count(), 0);

  await knight();
  await page.getByRole('button', { name: 'Small window' }).click();
  await page.locator('.floating .chess').waitFor();
  await thinking();
  assert.equal(await workers(page), 1);
  await yours(page);
  await holds(page, 'f3', 'white knight');
  await page.getByRole('button', { name: 'Close the game' }).click();
  await page.locator('.chess').waitFor({ state: 'detached' });
  assert.equal(await workers(page), 0);
  assert.deepEqual(errors, []);
  await close();
});

test('the end can be looked at again after the board, with its moves to copy', async () => {
  const { page, close } = await open(game('f2f3 e7e5 g2g4', 1), {
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  await cell(page, 'd8').click();
  await cell(page, 'h4').click();
  await page.getByRole('button', { name: 'See the board' }).click();
  await page.getByRole('button', { name: 'Result' }).click();
  await page.getByRole('heading', { name: 'You won' }).waitFor();
  await page.getByRole('button', { name: 'Copy the moves' }).click();
  await page.getByText('Copied').waitFor();
  assert.match(
    await page.evaluate(() => navigator.clipboard.readText()),
    /\[Result "0-1"\]\s+1\. f3 e5 2\. g4 Qh4# 0-1/,
  );
  await close();
});

test('a game goes on after a reload, also when the bot was thinking', async () => {
  const { page, close } = await open(game('e2e4'));
  await yours(page);
  await cell(page, 'd2').click();
  await cell(page, 'd4').click();
  await page.reload();
  await yours(page);
  await holds(page, 'd4', '');
  await holds(page, 'e4', '');
  await close();
});

test('the page never freezes while the strongest bot thinks, with a worker or without', async () => {
  const save = game('e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1');
  for (const worker of [true, false]) {
    const { page, errors, close } = await open(
      { ...save, match: { ...save.match, level: 'strongest' } },
      { worker },
    );
    const gaps = await page.evaluate(async () => {
      const all: number[] = [];
      let last = performance.now();
      while (/thinking/.test(document.querySelector('.status b')!.textContent!)) {
        await new Promise(requestAnimationFrame);
        all.push(performance.now() - last);
        last = performance.now();
      }
      return all.sort((a, b) => b - a);
    });
    assert.equal(await workers(page), worker ? 1 : 0, 'one worker at most, whatever was dropped');
    console.log(
      `${worker ? 'worker' : 'page'}: ${gaps.length} frames, the longest ${gaps.slice(0, 3).map(Math.round)} ms`,
    );
    assert.ok(
      gaps.length > 20 && gaps[2] < 100,
      `${gaps.length} frames, the longest ${gaps.slice(0, 5).map(Math.round)}`,
    );
    assert.deepEqual(errors, []);
    await close();
  }
});

test('fits every size, and looks the same in dark and light mode', async () => {
  const long =
    'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8 h2h3 c6a5 b3c2 c7c5 d2d4 d8c7';
  const looks = new Set<string>();
  for (const [width, height] of [
    [300, 360],
    [420, 560],
    [390, 750],
    [560, 380],
    [800, 552],
    [1280, 752],
  ]) {
    for (const theme of ['dark', 'light']) {
      const { page, close } = await open(game(long), { width, height, theme });
      const out = await page.evaluate(() => {
        const area = document.querySelector('.game-area')!.getBoundingClientRect();
        const els = document.querySelectorAll(
          '.chess .board, .chess .actions .g-btn, .chess .status',
        );
        return [...els]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return (
              r.left < area.left ||
              r.right > area.right + 0.5 ||
              r.top < area.top ||
              r.bottom > area.bottom + 0.5 ||
              !r.width
            );
          })
          .map((el) => el.className);
      });
      assert.deepEqual(out, [], `${width}x${height}`);
      const side = (await page.locator('.board').boundingBox())!.width;
      assert.ok(side % 16 === 0 && side >= 250, `${width}x${height}: a board of ${side}`);
      if (width === 1280) looks.add((await page.locator('.chess').screenshot()).toString('base64'));
      await cell(page, 'f3').click();
      if (theme === 'dark' || width === 420)
        await shot(page, `play-${width}x${height}${theme === 'light' ? '-light' : ''}`);
      await page.getByRole('button', { name: 'New game' }).click();
      if (theme === 'dark') await shot(page, `new-${width}x${height}`);
      await close();
    }
  }
  assert.equal(looks.size, 1);
  if (process.env.SHOTS) {
    const { page, close } = await open(game('e2e4 f7f6 d2d4 g7g5 d1h5', 1), {
      width: 600,
      height: 420,
    });
    await page.waitForTimeout(1200);
    await shot(page, 'mated-old-save');
    await close();
    const check = await open(game('e2e4 f7f6 d2d4 g7g6 a2a3 a7a6 a3a4 e8f7 f1c4', 1), {
      width: 420,
      height: 560,
    });
    await shot(check.page, 'check-black');
    await check.close();
  }
});
