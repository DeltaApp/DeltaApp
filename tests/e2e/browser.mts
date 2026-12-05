import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';

/**
 * Launches Chromium for the e2e tests.
 *
 * Normally that is Playwright's own download (`npx playwright install chromium`). Machines that ship a browser
 * of another build (CI images, sandboxes) work too, without symlinks:
 *  - `DELTA_CHROMIUM=/path/to/chrome` always wins;
 *  - otherwise, if Playwright's expected build is missing, any Chromium under `PLAYWRIGHT_BROWSERS_PATH` is used.
 */
export async function launchBrowser(): Promise<Browser> {
  const explicit = process.env.DELTA_CHROMIUM;
  if (explicit) return chromium.launch({ executablePath: explicit });
  try {
    return await chromium.launch();
  } catch (e: any) {
    if (!/Executable doesn't exist/i.test(String(e?.message))) throw e;
    const found = findChromium(process.env.PLAYWRIGHT_BROWSERS_PATH);
    if (!found) throw e;
    return chromium.launch({ executablePath: found });
  }
}

function findChromium(root?: string): string | undefined {
  if (!root || !existsSync(root)) return undefined;
  const dirs = readdirSync(root)
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
  for (const d of dirs) {
    for (const rel of [
      'chrome-linux64/chrome',
      'chrome-linux/chrome',
      'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
      'chrome-win/chrome.exe',
    ]) {
      const p = join(root, d, rel);
      if (existsSync(p)) return p;
    }
  }
  return undefined;
}
