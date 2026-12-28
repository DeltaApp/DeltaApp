// pnpm test:e2e: build with the test-only crypto switch, then run the browser tests.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

function run(servers: string, ...command: string[]) {
  const env = { ...process.env, DELTA_E2E: '1', DELTA_SERVERS: servers };
  const r = spawnSync('npx', command, { stdio: 'inherit', shell: true, env });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
// the web app that people host next to their own server
run('self', 'vite', 'build', '--logLevel', 'warn');
run('self', 'tsx', '--test', 'tests/e2e/servers.e2e.mts');
// the fake server is on the page's own site, so the web build signs in with the HttpOnly cookie
const API = 'http://localhost:7831';
const suites = ['tests/e2e', 'tests/games'].flatMap((dir) =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.e2e.mts'))
    .map((f) => `${dir}/${f}`),
);
run(API, 'vite', 'build', '--logLevel', 'warn');
run(API, 'tsx', '--test', ...suites);
