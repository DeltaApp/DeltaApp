// The app under its two real host names: pink on s.ily.cat, as shipped everywhere else. The pages come from the
// preview server here, and neither name can be reached from this browser.
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { preview, type PreviewServer } from 'vite';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from './browser.mts';
import { API, contract, logs, message, mockServer, setPage } from './mock.mts';
import { goClient, signIn } from './signin.mts';

const PORT = 4460;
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

/** `slow`: how long theme-init.js takes to arrive */
async function open(host: string, o: { theme?: 'dark' | 'light'; slow?: number } = {}) {
  const base = `https://${host}`;
  setPage(base);
  const ctx = await browser.newContext({
    viewport: { width: 1000, height: 700 },
    colorScheme: 'dark',
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on(
    'console',
    (m) =>
      m.type() === 'error' && /Content Security Policy/.test(m.text()) && errors.push(m.text()),
  );
  await mockServer(ctx, page);
  await ctx.route(`${base}/**`, async (r) => {
    const { pathname, search } = new URL(r.request().url());
    if (pathname === '/theme-init.js' && o.slow)
      await new Promise((done) => setTimeout(done, o.slow));
    await r.fulfill({
      response: await r.fetch({ url: `http://localhost:${PORT}${pathname}${search}` }),
    });
  });
  // every ground the page had in a frame, from the first one on
  await ctx.addInitScript(`if (!localStorage.getItem('server')) { localStorage.setItem('theme','${o.theme ?? 'dark'}'); localStorage.setItem('server','${API}'); }
    window.__grounds = new Set();
    (function look() { if (document.body) window.__grounds.add(getComputedStyle(document.body).backgroundColor); requestAnimationFrame(look); })();`);
  const close = async () => {
    await ctx.unrouteAll({ behavior: 'ignoreErrors' }); // the worker that checks pictures can still be loading
    await ctx.close();
  };
  return { close, page, base, errors };
}
const grounds = (page: Page) => page.evaluate(() => [...(window as any).__grounds]);
/** text and ground, once the change of theme has faded in */
const colours = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished));
      return [getComputedStyle(el).color, getComputedStyle(el).backgroundColor];
    });

describe('the host the app is served from', () => {
  for (const [host, theme, ground] of [
    ['s.ily.cat', 'dark', 'rgb(74, 5, 41)'],
    ['s.ily.cat', 'light', 'rgb(253, 240, 247)'],
    ['deltaapp.net', 'dark', 'rgb(20, 21, 26)'],
    ['deltaapp.net', 'light', 'rgb(236, 238, 241)'],
  ] as const)
    it(`${host}, ${theme}: its colours from the first frame on, however late the script comes`, async () => {
      const { close, page, base, errors } = await open(host, { theme, slow: 700 });
      await page.goto(base + '/');
      await page.waitForSelector('#login');
      // the form can be there before anything was drawn
      await page.waitForFunction(
        () => performance.getEntriesByName('first-paint').length && (window as any).__grounds.size,
      );
      assert.deepEqual(await grounds(page), [ground]);
      const [painted, script] = await page.evaluate(() => [
        performance.getEntriesByName('first-paint')[0].startTime,
        (
          performance.getEntriesByName(
            location.origin + '/theme-init.js',
          )[0] as PerformanceResourceTiming
        ).responseEnd,
      ]);
      assert.ok(painted >= script, `painted at ${painted}, the script came at ${script}`);
      assert.deepEqual(errors, []);
      await close();
    });
});

describe('switching themes, on deltaapp.net', () => {
  it('leaves no code colours of the other theme, and the open channel takes one’s own accent', async () => {
    const { close, page, base, errors } = await open('deltaapp.net');
    logs.set.c1 = [message('m1', 'u2', 5, '```js\nconst a = 1;\n```')];
    await signIn(page, base);
    const keyword = async () => (await colours(page, '#m1 .hljs-keyword'))[0];
    await page.waitForSelector('#m1 .hljs-keyword');
    assert.equal(await keyword(), 'rgb(255, 123, 114)');
    await page.getByRole('button', { name: 'Switch to light theme' }).click();
    assert.equal(await keyword(), 'rgb(215, 58, 73)');
    await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    assert.equal(await keyword(), 'rgb(255, 123, 114)');
    const before = (await colours(page, '.channel.active'))[1];
    await page.evaluate(() => document.body.style.setProperty('--accent', '#00ff00'));
    await page.waitForFunction(
      (was) => getComputedStyle(document.querySelector('.channel.active')!).backgroundColor !== was,
      before,
    );
    assert.deepEqual(errors, []);
    await close();
  });
});

describe('pink', () => {
  it('reaches the servers, the lists, mentions and code, in both themes', async () => {
    const { close, page, base, errors } = await open('s.ily.cat');
    logs.set.c1 = [
      message('m1', 'u2', 5, 'hey <@noro>, see `this` ||psst||\n```js\n// why\nconst a = 1;\n```'),
    ];
    await signIn(page, base);
    await page.waitForSelector('#m1 pre');
    assert.deepEqual(await colours(page, '.servers'), [
      'rgb(255, 240, 247)',
      await page.evaluate(
        `(() => { const i = document.createElement('i'); i.style.background = 'color-mix(in oklab, #4a0529 72%, black)'; document.body.append(i); const c = getComputedStyle(i).backgroundColor; i.remove(); return c; })()`,
      ),
    ]);
    assert.equal((await colours(page, '.channel.active'))[1], 'rgb(74, 5, 41)');
    assert.deepEqual(await colours(page, '#m1 .mention'), [
      'rgb(249, 168, 212)',
      'rgb(132, 10, 74)',
    ]);
    for (const code of ['#m1 pre', '#m1 .inline-code'])
      assert.equal((await colours(page, code))[1], 'rgb(53, 3, 30)', code);
    assert.equal((await colours(page, '#m1 .spoiler'))[1], 'rgb(100, 7, 57)');
    await page.getByRole('button', { name: 'Switch to light theme' }).click();
    assert.deepEqual(await colours(page, '.servers'), ['rgb(51, 6, 29)', 'rgb(244, 114, 182)']);
    assert.equal((await colours(page, '.channel.active'))[1], 'rgb(253, 240, 247)');
    assert.deepEqual(await colours(page, '#m1 .mention'), [
      'rgb(132, 10, 74)',
      'rgb(249, 168, 212)',
    ]);
    for (const code of ['#m1 pre', '#m1 .inline-code'])
      assert.equal((await colours(page, code))[1], 'rgb(255, 255, 255)', code);
    assert.deepEqual(errors, []);
    await close();
  });

  it('is where the editor starts, and gives way to one’s own colours until they are reset', async () => {
    const { close, page, base } = await open('s.ily.cat', { theme: 'light' });
    await signIn(page, base);
    await goClient(page, '/settings');
    const swatches = () =>
      page
        .locator('.swatch input')
        .evaluateAll((all) => all.map((i) => (i as HTMLInputElement).value));
    await page.waitForSelector('.swatch');
    assert.deepEqual(await swatches(), ['#fdf0f7', '#f9a8d4', '#33061d', '#840a4a']);
    await page
      .locator('.swatch input')
      .first()
      .evaluate((el) => {
        (el as HTMLInputElement).value = '#eeffee';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    assert.equal((await colours(page, 'body'))[1], 'rgb(238, 255, 238)');
    await goClient(page, '/app');
    await page.waitForSelector('.servers');
    assert.notEqual(
      (await colours(page, '.servers'))[1],
      'rgb(244, 114, 182)',
      'the server rail follows the background',
    );
    await goClient(page, '/settings');
    await page.getByRole('button', { name: 'Reset light colours' }).click();
    assert.equal((await colours(page, 'body'))[1], 'rgb(253, 240, 247)');
    assert.deepEqual(await swatches(), ['#fdf0f7', '#f9a8d4', '#33061d', '#840a4a']);
    await close();
  });
});
