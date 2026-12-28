// The page of the games, the small window and picture-in-picture, in a real browser against a build.
// run: pnpm build (with DELTA_E2E=1 DELTA_SERVERS=http://localhost:7831) && npx tsx --test tests/games/hub.e2e.mts
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { preview, type PreviewServer } from 'vite';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from '../e2e/browser.mts';
import { API, contract, mockServer, setPage } from '../e2e/mock.mts';
import { signIn } from '../e2e/signin.mts';

const PORT = 4401;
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

const SNAKE = { speed: 'slow', edges: 'open' };
/** `store`: what the browser kept from an earlier visit */
async function open(
  path: string,
  {
    width = 1000,
    height = 700,
    store = {} as Record<string, unknown>,
    signed = false,
    script = '',
    hasTouch = false,
  } = {},
) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => /Content Security Policy/.test(m.text()) && errors.push(m.text()));
  await ctx.addInitScript(
    `localStorage.setItem('theme','light');localStorage.setItem('server','${API}');${script}`,
  );
  await ctx.addInitScript(
    `if (!sessionStorage.filled) { sessionStorage.filled = 1; for (const [k, v] of Object.entries(${JSON.stringify(store)})) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); }`,
  );
  await mockServer(ctx, page);
  if (signed) await signIn(page, BASE);
  await page.goto(BASE + path);
  return { ctx, page, errors };
}
const kept = (page: Page, key: string) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), `games:${key}`);
const focused = (page: Page) =>
  page.evaluate(() => document.activeElement?.matches('[data-keys]') ?? false);
const link = (page: Page, name: string) => page.getByRole('link', { name: new RegExp(`^${name}`) });

describe('the games page', () => {
  it('works without an account, keeps a game and goes on with it', async () => {
    const { ctx, page, errors } = await open('/games');
    await link(page, 'Minesweeper.*Play').click();
    await page.waitForSelector('.cells');
    assert.ok(await focused(page), 'the keys belong to the game at once');
    await page.keyboard.press('Space');
    const opened = await page.locator('.cell.open').count();
    assert.ok(opened > 3);
    await page.getByRole('button', { name: '← Back' }).click();
    await link(page, 'Minesweeper.*Continue').waitFor();
    assert.equal((await kept(page, 'minesweeper')).running, true);
    await page.reload();
    await link(page, 'Minesweeper.*Continue').click();
    await page.waitForSelector('.cells');
    assert.equal(await page.locator('.cell.open').count(), opened);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('opens a new game when the save can not be read, says so, and puts the old one aside', async () => {
    const { ctx, page, errors } = await open('/games?play=minesweeper', {
      store: { 'games:minesweeper': '{"v":99' },
    });
    await page.getByText("Your saved game can't be read").waitFor();
    await page.waitForSelector('.cells');
    await page.keyboard.press('Space');
    await page.getByRole('button', { name: '← Back' }).click();
    await page.waitForSelector('.chambers');
    assert.equal(
      await page.evaluate(() => localStorage.getItem('games:minesweeper:unreadable')),
      '{"v":99',
    );
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('does not break on nonsense in any save', async () => {
    const junk = {
      a: 1,
      game: { cells: '9'.repeat(81), width: 9, height: 9, snake: [1, 1, -5], turns: 'x' },
      size: '__proto__',
      engine: 7,
      speed: [],
      volume: 'loud',
    };
    for (const id of ['minesweeper', 'snake', 'revving']) {
      const { ctx, page, errors } = await open(`/games?play=${id}`, {
        store: {
          [`games:${id}`]: { v: 1, running: true, data: junk },
          [`games:${id}:best`]: { v: 1, data: { beginner: '<b>', x: 1 } },
        },
      });
      await page.waitForSelector('[data-keys]');
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.game-fault').count(), 0, id);
      assert.deepEqual(errors, [], id);
      await ctx.close();
    }
  });

  it('shows best scores, and deletes everything only after asking', async () => {
    const store = {
      'games:snake:best': { v: 1, data: { 'slow-open': 41 } },
      'games:snake': { v: 1, running: false, data: SNAKE },
      other: '"stays"',
    };
    const { ctx, page } = await open('/games', { store });
    await page.getByText('Slow, open edges').waitFor();
    assert.equal(await page.locator('dd').innerText(), '41');
    await page.getByRole('button', { name: 'Delete my game data' }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    assert.ok(await kept(page, 'snake:best'));
    await page.getByRole('button', { name: 'Delete my game data' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByText('Your game data is deleted.').waitFor();
    assert.equal(await page.locator('dd').count(), 0);
    assert.deepEqual(
      await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('games:'))),
      [],
    );
    assert.equal(await page.evaluate(() => localStorage.getItem('other')), '"stays"');
    await ctx.close();
  });

  it('keeps its own colours whatever the person has set for the app', async () => {
    const colours = async (appearance: unknown, theme: string) => {
      const { ctx, page } = await open('/games', {
        store: { appearance },
        script: `localStorage.setItem('theme','${theme}');`,
      });
      await page.waitForSelector('.chambers');
      const own =
        (appearance as { colors?: { light: { accent: string } } }).colors?.light.accent ?? '';
      await page.waitForFunction(
        (accent) => document.body.style.getPropertyValue('--accent') === accent,
        own,
      );
      const all = await page.evaluate(() =>
        ['.games-page', '.chambers h2', '.act', '.data .g-btn'].map((s) => {
          const c = getComputedStyle(document.querySelector(s)!);
          return [c.color, c.backgroundColor, c.borderColor];
        }),
      );
      await ctx.close();
      return all;
    };
    const plain = await colours({}, 'dark');
    const loud = { background: '#ff0000', surface: '#00ff00', text: '#0000ff', accent: '#ffff00' };
    assert.deepEqual(await colours({ colors: { light: loud, dark: loud } }, 'light'), plain);
  });
});

describe('the leaderboard', () => {
  it('is not there without an account or on a server without one, and off until it is switched on', async () => {
    const { ctx, page, errors } = await open('/games', {
      signed: true,
      store: { 'games:snake:best': { v: 1, data: { 'slow-open': 41 } } },
    });
    await page.waitForSelector('.chambers');
    await page.waitForTimeout(500);
    assert.equal(
      await page.getByRole('heading', { name: 'Leaderboard' }).count(),
      0,
      'the fake server knows no leaderboards',
    );

    const asked: string[] = [];
    let enabled = false;
    await page.route(/\/v1\/leaderboards\//, (r) => {
      const req = r.request();
      const headers = {
        'access-control-allow-origin': BASE,
        'access-control-allow-credentials': 'true',
        'access-control-allow-headers': 'content-type, authorization',
        'access-control-allow-methods': 'GET, PUT, DELETE',
      };
      if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
      const path = req.url().split('/leaderboards/')[1];
      asked.push(`${req.method()} ${path} ${req.postData() ?? ''}`.trim());
      if (path === '@me' && req.method() !== 'GET')
        return ((enabled = req.method() === 'PUT'), r.fulfill({ status: 204, headers }));
      const top = [
        { rank: 1, user: { id: 'u2', username: '<b>mira</b>' }, score: 77 },
        ...(enabled ? [{ rank: 2, user: { id: 'u1', username: 'noro' }, score: 41 }] : []),
      ];
      return r.fulfill({
        status: 200,
        headers,
        contentType: 'application/json',
        body: JSON.stringify(
          path === '@me'
            ? { enabled }
            : { better: 'high', top, me: enabled ? { rank: 2, score: 41 } : null },
        ),
      });
    });
    await page.reload();
    await page.getByText('<b>mira</b>').waitFor();
    assert.deepEqual(
      asked,
      ['GET @me', 'GET snake/slow-open'],
      'it shows the one the person has a score on, and sends nothing',
    );
    if (process.env.SHOTS)
      await page.locator('.ranking').screenshot({ path: `${process.env.SHOTS}/leaderboard.png` });
    asked.length = 0;
    await page.getByRole('checkbox', { name: 'Show my best scores here' }).check();
    await page.getByRole('button', { name: 'Add the best scores from this device' }).click();
    await page.getByText('Your best scores are added.').waitFor();
    await page.getByText('You are number 2 with 41.').waitFor();
    assert.deepEqual(
      asked,
      ['PUT @me', 'GET snake/slow-open', 'PUT snake/slow-open {"score":41}', 'GET snake/slow-open'],
      'nothing goes before the button',
    );
    await page.getByRole('checkbox', { name: 'Show my best scores here' }).uncheck();
    await page.getByText('You are number 2').waitFor({ state: 'detached' });
    assert.ok(asked.includes('DELETE @me'));
    assert.deepEqual(errors, []);
    await ctx.close();
  });
});

describe('the small window', () => {
  it('carries the running game over the chat, and back', async () => {
    const { ctx, page, errors } = await open('/channels/g1/c1', { signed: true });
    await page.waitForSelector('#m5');
    await page.locator('button.who').click();
    await page.getByRole('menuitem', { name: 'Games' }).click();
    await link(page, 'Minesweeper').click();
    await page.waitForSelector('.cells');
    await page.keyboard.press('Space');
    const opened = await page.locator('.cell.open').count();
    await page.getByRole('button', { name: 'Small window' }).click();
    await page.waitForSelector('.floating .cells');
    await page.waitForSelector('#m5');
    assert.equal(await page.locator('.cell.open').count(), opened, 'the same game');
    assert.ok(await focused(page));

    // over the chat, but not over the message box, and not smaller than promised
    const box = (await page.locator('.floating').boundingBox())!;
    const composer = (await page.locator('.composer').boundingBox())!;
    assert.ok(box.y + box.height <= composer.y);
    assert.ok(box.width >= 300 && box.height >= 404);

    // letters typed into the game stay there, and the chat still takes them
    await page.keyboard.press('f');
    assert.equal((await page.locator('#composer-input').innerText()).trim(), '');
    await page.locator('#composer-input').click();
    await page.keyboard.type('hello');
    assert.equal((await page.locator('#composer-input').innerText()).trim(), 'hello');

    // with the keys: moved, and it stays there after a reload of the page
    await page.locator('.move').focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
    assert.equal((await page.locator('.floating').boundingBox())!.x, box.x - 80);

    await page.getByRole('button', { name: 'Minimise' }).click();
    assert.equal(await page.locator('.floating .cells').isVisible(), false);
    await page.getByRole('button', { name: 'Show the game' }).click();
    await page.getByRole('button', { name: 'Open on the games page' }).click();
    await page.waitForSelector('.stage .cells');
    assert.equal(await page.locator('.floating').count(), 0);
    assert.equal(await page.locator('.cell.open').count(), opened);
    await page.reload();
    await page.waitForSelector('.stage .cells');
    await page.getByRole('button', { name: 'Small window' }).click();
    await page.waitForSelector('.floating .cells');
    assert.equal((await page.locator('.floating').boundingBox())!.x, box.x - 80);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('closes, and the game is still there the next time', async () => {
    const { ctx, page, errors } = await open('/channels/g1/c1', {
      signed: true,
      width: 390,
      height: 800,
    });
    await page.waitForSelector('#m5');
    await page.goto(`${BASE}/games?play=minesweeper`);
    await page.waitForSelector('.cells');
    await page.keyboard.press('Space');
    await page.getByRole('button', { name: 'Small window' }).click();
    await page.waitForSelector('.floating .cells');
    // on a phone it sits below the app, and nothing sticks out at the side
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.getByRole('button', { name: 'Close the game' }).click();
    assert.equal(await page.locator('.floating').count(), 0);
    assert.equal(
      await page.evaluate(() => document.documentElement.className.includes('game-')),
      false,
    );
    assert.equal((await kept(page, 'minesweeper')).running, true);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
});

describe('a second tab', () => {
  it('goes on with the game, and the first one stops instead of overwriting it', async () => {
    const { ctx, page, errors } = await open('/games?play=minesweeper');
    await page.waitForSelector('.cells');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => localStorage.getItem('games:minesweeper'));
    const other = await ctx.newPage();
    await mockServer(ctx, other);
    await other.goto(`${BASE}/games?play=minesweeper`);
    await other.waitForSelector('.cell.open');
    await other.locator('.cell.covered').last().click({ button: 'right' });
    await page.getByText('was changed in another tab').waitFor();
    assert.equal(await page.locator('.cells').count(), 0);
    await page.getByRole('button', { name: 'Play it here' }).click();
    await page.waitForSelector('.cells .flag');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
});

describe('picture-in-picture', () => {
  // the browser of the tests has no such window: an ordinary second one stands in, which is another document just the same
  const PIP = `window.documentPictureInPicture = { requestWindow: async ({ width, height }) => window.open('about:blank', 'pip', 'popup,width=' + width + ',height=' + height) };`;

  it('moves the game into the other window, where it takes keys and clicks, and back when that is closed', async () => {
    const { ctx, page, errors } = await open('/games?play=minesweeper', { script: PIP });
    await page.waitForSelector('.cells');
    await page.keyboard.press('Space');
    // while requests go through the test, Chromium loads no stylesheet in a second window
    await ctx.unrouteAll();
    const others: string[] = [];
    ctx.on('request', (r) => new URL(r.url()).hostname !== 'localhost' && others.push(r.url()));
    const [pip] = await Promise.all([
      ctx.waitForEvent('page'),
      page.getByRole('button', { name: 'Picture-in-picture' }).click(),
    ]);
    await pip.waitForSelector('.cells');
    assert.equal(await page.locator('.cells').count(), 0);
    await page.getByText('is in its picture-in-picture window').waitFor();
    assert.equal(
      await pip.evaluate(() => getComputedStyle(document.body).backgroundColor),
      'rgb(12, 15, 23)',
      'the styles came along',
    );
    const covered = pip.locator('.cell.covered');
    const before = await covered.count();
    await covered.first().click({ button: 'right' });
    assert.equal(await pip.locator('.cell.flag').count(), 1);
    assert.equal(await covered.count(), before - 1);
    await pip.waitForTimeout(1200);
    assert.notEqual(await pip.locator('.clock').innerText(), 'Time:0:00', 'its clock runs');
    await pip.close();
    await page.waitForSelector('.stage .cells');
    assert.equal(await page.locator('.cell.flag').count(), 1);
    assert.deepEqual([errors, others], [[], []]);
    await ctx.close();
  });
});

describe('Minesweeper', () => {
  it('takes a finger: a tap opens, a longer press flags, and so does a tap in flag mode', async () => {
    const { ctx, page, errors } = await open('/games?play=minesweeper', {
      width: 300,
      height: 408,
      hasTouch: true,
    });
    await page.waitForSelector('.cells');
    assert.ok(
      await page.evaluate(() =>
        [...document.querySelectorAll('.game-area, .field')].every(
          (el) => el.scrollWidth <= el.clientWidth,
        ),
      ),
      'fits 300 x 360',
    );
    await page.locator('[data-i="0"]').tap();
    const covered = page.locator('.cell.covered').last();
    const id = await covered.getAttribute('data-i');
    const box = (await covered.boundingBox())!;
    const touch = await ctx.newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: box.x + 10, y: box.y + 10 }],
    });
    await page.waitForSelector(`[data-i="${id}"].flag`);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.cell.flag').count(), 1, 'letting go changes nothing');
    await page.locator(`[data-i="${id}"]`).tap();
    assert.equal(await page.locator('.cell.flag').count(), 1, 'a tap does not open a flagged cell');
    await page.getByRole('button', { name: 'Flag mode' }).tap();
    await page.locator(`[data-i="${id}"]`).tap();
    assert.equal(await page.locator('.cell.flag').count(), 0);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('counts a win, and takes own sizes within their limits only', async () => {
    const { ctx, page, errors } = await open('/games?play=minesweeper');
    await page.waitForSelector('.cells');
    await page.keyboard.press('Space');
    await page.waitForTimeout(1200);
    const { cells } = (await kept(page, 'minesweeper')).data.game;
    for (const [i, c] of [...cells].entries()) {
      const cell = page.locator(`[data-i="${i}"].covered`);
      if (c === '0' && (await cell.count())) await cell.click();
    }
    await page.getByText('A new best.').waitFor();
    assert.ok((await kept(page, 'minesweeper:best')).data.beginner >= 1000);
    await page.waitForFunction(
      () => JSON.parse(localStorage.getItem('games:minesweeper')!).running === false,
    );
    await page.getByRole('button', { name: 'Options' }).click();
    await page.getByLabel('Own size').check();
    await page.getByLabel('Width').fill('61');
    await page.getByRole('button', { name: 'New game' }).last().click();
    assert.equal(await page.locator('.cell').count(), 81, 'refused');
    await page.getByLabel('Width').fill('60');
    await page.getByLabel('Height').fill('40');
    await page.getByRole('spinbutton', { name: 'Mines' }).fill('500');
    await page.getByRole('button', { name: 'New game' }).last().click();
    await page.waitForFunction(() => document.querySelectorAll('.cell').length === 2400);
    await page.keyboard.press('Space');
    await page.waitForSelector('.cell.open');
    assert.deepEqual(errors, []);
    await ctx.close();
  });
});

describe('Snake', () => {
  it('runs, waits while the person writes, and goes on', async () => {
    const { ctx, page, errors } = await open('/channels/g1/c1', {
      signed: true,
      store: { 'games:snake': { v: 1, running: false, data: SNAKE } },
    });
    await page.waitForSelector('#m5');
    await page.locator('button.who').click();
    await page.getByRole('menuitem', { name: 'Games' }).click();
    await link(page, 'Snake').click();
    await page.waitForSelector('.snake');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Small window' }).click();
    await page.waitForSelector('.floating .snake');
    const cells = async () => JSON.stringify((await kept(page, 'snake'))?.data?.game?.snake);
    const moves = (from: string) =>
      page.waitForFunction(
        (was) =>
          JSON.stringify(JSON.parse(localStorage.getItem('games:snake')!).data.game?.snake) !== was,
        from,
        { timeout: 15_000 },
      );
    await moves(await cells());
    await page.locator('#composer-input').click();
    await page.getByRole('heading', { name: 'Paused' }).waitFor();
    await page.waitForTimeout(1200);
    const resting = await cells();
    await page.waitForTimeout(1500);
    assert.equal(await cells(), resting, 'it waits');
    await page.keyboard.type('brb');
    assert.equal((await page.locator('#composer-input').innerText()).trim(), 'brb');
    await page.getByRole('button', { name: 'Go on' }).click();
    await moves(resting);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it('is steered with keys, and records a best score', async () => {
    // in row 7 and one step from the food, on its way to the right
    const game = {
      speed: 'fast',
      edges: 'walls',
      snake: [119, 118, 117, 116],
      dir: 1,
      food: 120,
      caught: 0,
      seed: 5,
    };
    const { ctx, page, errors } = await open('/games?play=snake', {
      store: {
        'games:snake': { v: 1, running: true, data: { speed: 'fast', edges: 'walls', game } },
      },
    });
    await page.getByRole('heading', { name: 'Paused' }).waitFor();
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => document.querySelector('.hud b')?.textContent === '1',
      undefined,
      { timeout: 8000 },
    );
    await page.keyboard.press('ArrowUp');
    await page.getByRole('heading', { name: 'Game over' }).waitFor({ timeout: 8000 });
    await page.getByText('1 point, a new best').waitFor();
    assert.deepEqual((await kept(page, 'snake:best')).data, { 'fast-walls': 1 });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.g-veil'));
    assert.deepEqual(errors, []);
    await ctx.close();
  });
});

describe('Revving', () => {
  it('starts, revs and is heard, under the policy of the page', async () => {
    // the sound that goes to the speakers, listened to
    const EAR = `const make = AudioNode.prototype.connect; AudioNode.prototype.connect = function (to, ...rest) {
      if (to instanceof AudioDestinationNode) { const ear = window.__ear = this.context.createAnalyser(); make.call(this, ear); }
      return make.call(this, to, ...rest); };
      window.__loud = () => { if (!window.__ear) return -1; const a = new Float32Array(2048); window.__ear.getFloatTimeDomainData(a); return Math.max(...a.map(Math.abs)); };`;
    const { ctx, page, errors } = await open('/games?play=revving', { script: EAR });
    await page.waitForSelector('.revving');
    await page.getByRole('button', { name: 'Start' }).click();
    assert.equal(await page.evaluate('window.__loud()'), -1, 'no sound until it is switched on');
    await page.getByRole('button', { name: 'Sound' }).click();
    // functions, as the policy of the page allows no text to be run as code
    await page.waitForFunction(() => (window as any).__loud() > 0.02, undefined, { timeout: 8000 });
    await page.locator('.gas').hover();
    await page.mouse.down();
    await page.waitForFunction(() => (window as any).__loud() > 0.2, undefined, { timeout: 8000 });
    await page.mouse.up();
    await page.keyboard.press('m');
    await page.waitForTimeout(300);
    assert.ok(((await page.evaluate('window.__loud()')) as number) < 0.001, 'silent at once');
    await page.waitForFunction(
      () => JSON.parse(localStorage.getItem('games:revving')!).data.sound === false,
    );
    assert.deepEqual(errors, []);
    await ctx.close();
  });
});
