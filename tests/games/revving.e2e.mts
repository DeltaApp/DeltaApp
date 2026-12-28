// The engines in a browser, on a dev server of its own: node_modules/.bin/tsx --test tests/games/revving.e2e.mts
// SHOTS=<folder> also takes pictures of every state.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Browser, Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { launchBrowser } from '../e2e/browser.mts';

const PORT = 4420;
const HERE = `http://localhost:${PORT}`;
const cacheDir = mkdtempSync(join(tmpdir(), 'revving-vite-'));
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
  await page.goto(`${HERE}/games?play=revving`, { timeout: 240_000 });
  await page.locator('.revving').waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  await page.goto(`${HERE}/games?play=revving`, { timeout: 240_000 });
  await page.locator('.revving').waitFor({ timeout: 120_000 });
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
/** listens to what goes to the speakers, and counts how often there was a way to them */
const EAR = `
  window.contexts = [];
  const Real = window.AudioContext;
  window.AudioContext = class extends Real { constructor(...all) { super(...all); window.contexts.push(this); } };
  const make = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode) make.call(this, (window.ear = this.context.createAnalyser()));
    return make.call(this, to, ...rest);
  };
  window.loud = () => {
    if (!window.ear) return 0;
    const a = new Float32Array(2048);
    window.ear.getFloatTimeDomainData(a);
    return Math.max(...a.map(Math.abs));
  };`;

async function visit(
  data?: object,
  { width = 1000, height = 652, touch = false, theme = 'dark', still = false, script = '' } = {},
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
    `localStorage.setItem('theme', '${theme}');
    if (!sessionStorage.seen) localStorage.setItem('games:revving', ${JSON.stringify(JSON.stringify({ v: 1, running: false, data }))});
    sessionStorage.seen = 1;${script}`,
  );
  await page.goto(`${HERE}/games?play=revving`);
  await page.locator('.revving').waitFor();
  await page.waitForFunction(() => document.activeElement?.matches('.revving'));
  const text = (pattern: RegExp, timeout = 20_000) =>
    page.locator('.line').filter({ hasText: pattern }).waitFor({ timeout });
  return {
    page,
    text,
    button: (name: string) => page.getByRole('button', { name, exact: true }),
    speed: async () => parseInt((await page.locator('.dial .speed').textContent())!),
    gear: () => page.locator('.dial .gear').textContent(),
    /** the engine runs by itself */
    async started() {
      await page.keyboard.press('e');
      await text(/Rev it/);
      await page.waitForTimeout(1200);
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

test('keys: start, drive, 0 to 100, stop', async () => {
  const { page, text, started, speed, gear, end } = await visit({ engine: 'carillon' });
  await started();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.down('ArrowUp');
  await text(/0 to 100 km\/h in/, 60_000);
  assert.notEqual(await gear(), '1', 'the gearbox shifts by itself');
  await page.keyboard.up('ArrowUp');
  const best = await page.evaluate(
    () => JSON.parse(localStorage.getItem('games:revving:best')!).data,
  );
  assert.ok(best.carillon > 4000 && best.carillon < 20_000, JSON.stringify(best));
  await page.keyboard.down('ArrowDown');
  await page.waitForFunction(
    () => document.querySelector('.dial .speed')!.textContent === '0 km/h',
  );
  await page.keyboard.up('ArrowDown');
  assert.equal(await speed(), 0);
  await page.keyboard.press('e');
  await text(/Start the engine/);
  await end();
});

test('Space is the clutch, also after a click on a button', async () => {
  const { page, button, text, end } = await visit();
  await button('Start').click();
  await text(/Rev it/);
  await button('By hand').click();
  await button('Gear up').click();
  await page.keyboard.down('Space');
  assert.equal(await button('Clutch').getAttribute('aria-pressed'), 'true');
  await page.keyboard.up('Space');
  assert.equal(await button('Clutch').getAttribute('aria-pressed'), 'false');
  await button('Stop').waitFor();
  assert.equal(await button('By hand').getAttribute('aria-pressed'), 'true');
  await end();
});

test('a screen reader and the Tab key reach everything', async () => {
  const { page, button, text, end } = await visit();
  await button('Start').focus();
  await page.keyboard.press('Enter');
  await text(/Rev it/);
  await button('Gas').focus();
  await page.keyboard.press('Space');
  assert.equal(await button('Gas').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Space');
  assert.equal(await button('Gas').getAttribute('aria-pressed'), 'false');
  assert.ok(
    await button('Gas').evaluate((el) => el === document.activeElement),
    'and the focus stays',
  );
  await end();
});

test('sound: none before a click, silent when paused, and gone when it is closed', async () => {
  const loud = (page: Page, over: number) =>
    page.waitForFunction((over) => (window as unknown as { loud(): number }).loud() > over, over);
  const states = (page: Page) => page.evaluate('contexts.map((c) => c.state)');
  const hide = (hidden: boolean) =>
    page.evaluate(`Object.defineProperty(document, 'hidden', { get: () => ${hidden}, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));`);
  // switched on in an earlier visit
  const { page, button, end } = await visit(
    { sound: true, volume: 1, engine: 'sexton' },
    { script: EAR },
  );
  await page.waitForTimeout(800);
  assert.deepEqual(await states(page), []);
  await button('Start').click();
  await loud(page, 0.02);
  await page.keyboard.down('ArrowUp');
  await loud(page, 0.2);
  await page.keyboard.up('ArrowUp');
  await page.keyboard.press('m');
  await page.waitForTimeout(300);
  assert.ok(((await page.evaluate('loud()')) as number) < 0.001, 'M switches it off');
  await page.keyboard.press('m');
  await loud(page, 0.02);
  // a hidden tab
  await hide(true);
  await page.waitForFunction("contexts[0].state === 'suspended'");
  await hide(false);
  await page.waitForFunction("contexts[0].state === 'running'");
  await page.getByRole('button', { name: '← Back' }).click();
  await page.waitForFunction("contexts[0].state === 'closed'");
  assert.deepEqual(await states(page), ['closed'], 'one is enough');
  await end();
});

test('a browser without sound says so, and the engine still runs', async () => {
  const { page, button, text, end } = await visit(undefined, {
    script: 'delete window.AudioContext;',
  });
  await button('Sound').click();
  await text(/No sound here/);
  assert.equal(await button('Sound').getAttribute('aria-pressed'), 'false');
  await button('Start').click();
  await button('Stop').waitFor();
  await page.waitForFunction(
    () => document.querySelector('.needle')!.closest('g')!.style.transform !== 'rotate(-125deg)',
  );
  await end();
});

test('touch: a tap keeps the brake down, the gas slides', async () => {
  const { page, button, text, end } = await visit(
    { engine: 'cinder' },
    { width: 390, height: 640, touch: true },
  );
  await button('Start').tap();
  await text(/Rev it/);
  await page.waitForTimeout(1200);
  await button('Gear up').tap();
  await button('Brake').tap();
  assert.equal(await button('Brake').getAttribute('aria-pressed'), 'true');
  const box = (await button('Gas').boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, points: object[]) =>
    cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points as [] });
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await touch('touchStart', [{ x, y }]);
  await shot(page, 'held-touch');
  await touch('touchMove', [{ x, y: y - 40 }]);
  await page.waitForFunction(
    () => document.querySelector('.dial .speed')!.textContent !== '0 km/h',
  );
  assert.equal(
    await button('Brake').getAttribute('aria-pressed'),
    'false',
    'sliding up lets it go',
  );
  await touch('touchEnd', []);
  assert.equal(await button('Gas').getAttribute('aria-pressed'), 'false');
  await end();
});

test('the walls stand still with reduced motion', async () => {
  for (const still of [true, false]) {
    const { page, started, end } = await visit({ engine: 'cinder' }, { still });
    await started();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.down('ArrowUp');
    await page.waitForFunction(
      () => parseInt(document.querySelector('.dial .speed')!.textContent!) > 20,
    );
    const way = () => page.locator('.cave').evaluate((el) => el.style.getPropertyValue('--way'));
    const before = await way();
    await page.waitForTimeout(500);
    assert.equal((await way()) === before, still);
    await end();
  }
});

test('nonsense in the save is replaced field by field', async () => {
  const { page, button, end } = await visit({
    engine: '__proto__',
    manual: 'yes',
    sound: 1,
    volume: 99,
  });
  await page.getByRole('heading', { name: 'Gnat' }).waitFor();
  assert.equal(await button('Sound').getAttribute('aria-pressed'), 'false');
  await button('Sound').click();
  assert.equal(await page.getByRole('slider', { name: 'Volume' }).inputValue(), '0.7');
  await end();
});

test('fits from 300 x 360 on, and looks the same in light mode', async () => {
  for (const [width, height, engine] of [
    [300, 360, 'gnat'],
    [420, 560, 'bellows'],
    [800, 300, 'sexton'],
    [1280, 752, 'carillon'],
  ] as const) {
    const looks = [];
    for (const theme of ['dark', 'light']) {
      const { page, started, end } = await visit(
        { engine, manual: true, sound: true },
        { width, height, theme },
      );
      await started();
      const look = await page.locator('.revving').evaluate((el) => {
        const outer = el.getBoundingClientRect();
        const out = [...el.querySelectorAll('button, input, .view, .line')].filter((part) => {
          const r = part.getBoundingClientRect();
          return (
            r.left < outer.left ||
            r.right > outer.right ||
            r.top < outer.top ||
            r.bottom > outer.bottom
          );
        });
        const view = el.querySelector('.view')!.getBoundingClientRect();
        const dial = el.querySelector('.dial svg')!.getBoundingClientRect();
        return {
          dial: dial.top >= view.top && dial.bottom <= view.bottom && dial.right <= view.right,
          out: out.map((o) => o.textContent),
          view: view.height,
          colours: [
            getComputedStyle(el).color,
            getComputedStyle(el.closest('.games')!).backgroundColor,
          ],
        };
      });
      assert.deepEqual(look.out, [], `${width}`);
      assert.ok(look.dial, `the dial is cut off at ${width} x ${height}`);
      assert.ok(look.view > 120, `${width}: ${look.view}`);
      looks.push(look.colours);
      await shot(page, `idle-${width}-${theme}`);
      await end();
    }
    assert.deepEqual(looks[0], looks[1]);
  }
});
