// The API reference at /docs. run: pnpm build && npx tsx --test tests/e2e/docs.e2e.mts   (or: pnpm test:e2e)
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { preview, type PreviewServer } from 'vite';
import type { Browser } from 'playwright';
import { launchBrowser } from './browser.mts';
import { METHODS, spec } from '../spec.mts';

const PORT = 4390;
const BASE = `http://localhost:${PORT}`;
let server: PreviewServer;
let browser: Browser;

before(async () => {
  server = await preview({ preview: { port: PORT, strictPort: true, open: false } });
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

/** Opens a page with nothing but this app reachable. `elsewhere` lists what it asked other hosts for. */
async function open(path: string, opts: { width?: number; theme?: 'dark' | 'light' } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: opts.width ?? 1280, height: 800 },
    colorScheme: opts.theme ?? 'dark',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  const elsewhere: string[] = [];
  const scripts: Promise<string>[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && errors.push(m.text()));
  page.on('response', (r) => r.request().resourceType() === 'script' && scripts.push(r.text()));
  await ctx.route(
    (url) => url.origin !== BASE,
    (r) => (elsewhere.push(r.request().url()), r.abort()),
  );
  await page.goto(BASE + path);
  return { ctx, page, errors, elsewhere, scripts };
}
const operations = Object.entries<any>(spec.paths).flatMap(([path, item]) =>
  METHODS.filter((m) => item[m]).map((m) => ({ ...item[m], path, method: m.toUpperCase() })),
);

describe('API reference', () => {
  it('shows every operation and schema of docs/openapi.yaml, and needs no other host for it', async () => {
    const { ctx, page, errors, elsewhere } = await open('/docs');
    await page.getByRole('heading', { name: 'Delta API' }).waitFor();
    for (const o of operations) {
      const entry = await page.locator(`article[id="${o.operationId}"]`).innerText();
      for (const text of [o.method, o.path, o.summary, ...Object.keys(o.responses)])
        assert.ok(entry.includes(text), `${o.operationId} shows ${text}`);
    }
    for (const name of Object.keys(spec.components.schemas))
      assert.equal(await page.locator(`article[id="${name}"]`).count(), 1, name);
    assert.deepEqual(errors, []);
    // every page of the app asks the chosen server who it is
    assert.deepEqual(
      elsewhere.filter((url) => !url.endsWith('/v1/info')),
      [],
    );
    await ctx.close();
  });

  it('is loaded on that page only', async () => {
    const text = operations.find((o) => o.operationId === 'sendDirectMessage').summary;
    for (const [path, wanted] of [
      ['/', false],
      ['/terms', false],
      ['/docs', true],
    ] as const) {
      const { ctx, page, scripts } = await open(path);
      await page.waitForLoadState('networkidle');
      const all = await Promise.all(scripts);
      assert.equal(
        all.some((s) => s.includes(text)),
        wanted,
        path,
      );
      await ctx.close();
    }
  });

  it('opens at the entry a link names, and links the names in its text', async () => {
    const { ctx, page } = await open('/docs#sendMessage');
    const top = (id: string) =>
      page.locator(`[id="${id}"]`).evaluate((el) => el.getBoundingClientRect().top);
    await page.waitForFunction(() => scrollY > 0);
    assert.ok(Math.abs(await top('sendMessage')) < 80);
    await page
      .locator('#sendMessage')
      .getByRole('link', { name: 'Message', exact: true })
      .first()
      .click();
    await page.waitForURL('**/docs#Message');
    assert.ok(Math.abs(await top('Message')) < 80);
    assert.equal(await page.locator('nav [aria-current]').innerText(), 'Message');
    const dead = await page.evaluate(() =>
      [...document.querySelectorAll('a[href^="#"]')]
        .map((a) => a.getAttribute('href')!.slice(1))
        .filter((id) => !document.getElementById(id)),
    );
    assert.deepEqual(dead, []);
    await ctx.close();
  });

  it('copies a request', async () => {
    const { ctx, page } = await open('/docs#createGuild');
    const sample = page.locator('#createGuild figure').first();
    await sample.getByRole('button', { name: 'Copy' }).click();
    await sample.getByRole('button', { name: 'Copied' }).waitFor();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(
      text.replaceAll('\r\n', '\n'),
      /^curl "\$DELTA\/guilds" \\\n  -H "Authorization: Bearer \$TOKEN" \\\n/,
    );
    await ctx.close();
  });

  it('fits a phone, in both themes', async () => {
    const grounds = new Set<string>();
    for (const theme of ['dark', 'light'] as const) {
      const { ctx, page } = await open('/docs', { width: 390, theme });
      const toc = page.getByRole('navigation', { name: 'Contents' });
      await page.getByRole('heading', { name: 'Delta API' }).waitFor();
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        390,
        'nothing sticks out to the side',
      );
      assert.equal(await toc.isVisible(), false);
      await page.getByRole('button', { name: 'Contents' }).click();
      await toc.getByRole('link', { name: 'Send a message' }).click();
      await page.waitForURL('**/docs#sendMessage');
      assert.equal(await toc.isVisible(), false, 'the list makes room for the entry');
      const { top } = (await page
        .locator('#sendMessage h3')
        .evaluate((el) => el.getBoundingClientRect().toJSON())) as DOMRect;
      assert.ok(top >= 48 && top < 160, `the entry begins below the bar, at ${top}`);
      grounds.add(await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
      await ctx.close();
    }
    assert.equal(grounds.size, 2);
  });
});
