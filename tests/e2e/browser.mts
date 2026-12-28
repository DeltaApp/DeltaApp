import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';

/** No other host has an address here: what a test forgets to answer itself must not reach a real server, such as api.deltaapp.net. */
const args = [
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE *.localhost, EXCLUDE 127.0.0.1',
];

/**
 * Launches Chromium for the e2e tests. It reaches nothing but this computer.
 *
 * Normally that is Playwright's own download (`npx playwright install chromium`). Machines that ship a browser
 * of another build (CI images, sandboxes) work too, without symlinks: if Playwright's expected build is missing, any
 * Chromium under `PLAYWRIGHT_BROWSERS_PATH` is used.
 */
export async function launchBrowser(): Promise<Browser> {
  try {
    return await chromium.launch({ args });
  } catch (e: any) {
    if (!/Executable doesn't exist/i.test(String(e?.message))) throw e;
    const found = findChromium(process.env.PLAYWRIGHT_BROWSERS_PATH);
    if (!found) throw e;
    return chromium.launch({ executablePath: found, args });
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
