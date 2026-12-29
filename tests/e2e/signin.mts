import type { Page } from 'playwright';

/** Sign in through the real form. The fake server answers with a cookie session, like the hosted web build gets. */
export async function signIn(page: Page, base: string, password = 'hunter22') {
  await page.goto(base + '/');
  await page.fill('#login', 'noro');
  await page.fill('#password', password);
  await page.check('#terms');
  await page.click('button[type=submit]');
  await page.waitForURL(/\/(app|channels)/);
}

/** A client-side navigation, like following a link: the page (and the access token in its memory) stays. */
export async function goClient(page: Page, path: string) {
  await page.evaluate(
    `(() => { const a = document.createElement('a'); a.href = ${JSON.stringify(path)}; document.body.append(a); a.click(); a.remove(); })()`,
  );
}

/** Make the page's clock run ahead, so a 10-minute access token looks old without waiting for it. */
export const SKEW = `(() => { const now = Date.now.bind(Date); window.__skew = 0; Date.now = () => now() + (window.__skew || 0); })();`;
export const skew = (page: Page, ms: number) => page.evaluate(`window.__skew = ${ms}`);
