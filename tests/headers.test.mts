// The web app gets the same security headers from nginx.conf (the container) and from static/_headers (Cloudflare Pages).
// run: npx tsx --test tests/headers.test.mts
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

type Headers = Record<string, string>;
const read = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : '');

// ---- nginx.conf: `add_header`, and the policy by the type of the file ----
const conf = read('nginx.conf');
const added = [...conf.matchAll(/^\s*add_header (\S+) (?:"([^"]*)"|(\S+?))(?: always)?;$/gm)].map(
  ([, name, quoted, plain]) => [name.toLowerCase(), quoted ?? plain],
);
const map = /map \$sent_http_content_type \$policy \{([^}]*)\}/.exec(conf)?.[1] ?? '';
const [filePolicy, pagePolicy] = ['default', '~^text/html'].map(
  (type) =>
    map
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.startsWith(`${type} `))
      ?.match(/"([^"]*)"/)?.[1],
);
function nginx(isPage: boolean): Headers {
  const all = Object.fromEntries(added);
  assert.equal(all['content-security-policy'], '$policy');
  return { ...all, 'content-security-policy': (isPage ? pagePolicy : filePolicy)! };
}

// ---- _headers: a path that may have one `*`, then its headers, indented. Pages joins the values of all rules that fit with a comma ----
const rules: { path: string; headers: [string, string][] }[] = [];
for (const line of read('static/_headers').split(/\r?\n/)) {
  if (!line.trim() || line.startsWith('#')) continue;
  const header = /^\s+([\w-]+): (.+)$/.exec(line);
  if (header) rules.at(-1)!.headers.push([header[1].toLowerCase(), header[2].trim()]);
  else rules.push({ path: line.trim(), headers: [] });
}
const fits = (rule: string, path: string) =>
  rule.endsWith('*') ? path.startsWith(rule.slice(0, -1)) : rule === path;
function pages(path: string): Headers {
  const all: Headers = {};
  for (const { path: rule, headers } of rules)
    if (fits(rule, path))
      for (const [name, value] of headers)
        all[name] = name in all ? `${all[name]}, ${value}` : value;
  return all;
}

const PAGES = [
  '/',
  '/settings',
  '/settings/devices',
  '/channels/g1/c1',
  '/app/overlay',
  '/imgscan',
];
const FILES = readdirSync('static', { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name !== '_headers')
  .map((f) => `${f.parentPath}/${f.name}`.replaceAll('\\', '/').replace(/^static/, ''));
/** a worker can be made from these, and gets the policy of the file and not of the page */
const CODE = [
  '/_app/immutable/chunks/a.js',
  '/_app/immutable/workers/scan.js',
  '/_app/env.js',
  ...FILES.filter((f) => /\.(m?js|wasm)$/.test(f)),
];

test('nginx.conf was understood', () => {
  assert.match(filePolicy ?? '', /default-src 'self'.*frame-ancestors 'none'/);
  assert.equal(pagePolicy, "frame-ancestors 'none'");
  assert.equal(added.length, 6, 'a header that was added belongs into static/_headers too');
  assert.ok(
    CODE.includes('/theme-init.js') && CODE.some((f) => f.startsWith('/tfjs-wasm/')),
    CODE.join(),
  );
});

for (const [what, paths, isPage] of [
  ['a page', PAGES, true],
  ['code', CODE, false],
] as const)
  test(`${what} has the same headers on Pages as in the container`, () => {
    for (const path of paths) {
      // Pages sends the second one by itself. For the first one see below
      const {
        'cache-control': _keep,
        'x-content-type-options': _nosniff,
        ...wanted
      } = nginx(isPage);
      const { 'content-security-policy': policy = '', ...rest } = pages(path);
      const { 'content-security-policy': wantedPolicy, ...others } = wanted;
      assert.deepEqual(rest, others, path);
      // of several policies each one counts: the right one is there, and no other than what every page has
      assert.deepEqual(
        policy.split(', '),
        isPage ? [wantedPolicy] : [pagePolicy, wantedPolicy],
        path,
      );
    }
  });

test('every other file has at least what a page has', () => {
  for (const path of [...FILES, '/emoji/1f600.svg'])
    assert.deepEqual(
      { ...pages(path), 'content-security-policy': '' },
      { ...pages('/'), 'content-security-policy': '' },
      path,
    );
});

test('nothing is kept for long on Pages', () => {
  // Pages answers with the page for a file that isn't there. Kept under the name of a script, the app would be broken for as long
  assert.ok(rules.length);
  assert.ok(!rules.some((r) => r.headers.some(([name]) => name === 'cache-control')));
});

test('every rule is about something', () => {
  for (const { path, headers } of rules)
    assert.ok(headers.length && [...PAGES, ...CODE].some((p) => fits(path, p)), path);
});
