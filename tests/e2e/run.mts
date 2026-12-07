// pnpm test:e2e: build with the test-only crypto switch, then run the browser tests.
import { spawnSync } from 'node:child_process';
import { build } from 'vite';

process.env.DELTA_E2E = '1';
// the fake server is on the page's own site, so the web build signs in with the HttpOnly cookie
process.env.DELTA_SERVERS = 'http://localhost:7831';
await build({ logLevel: 'warn' });
const r = spawnSync('npx', ['tsx', '--test', 'tests/e2e/app.e2e.mts', 'tests/e2e/dm.e2e.mts'], { stdio: 'inherit', shell: true });
process.exit(r.status ?? 1);
