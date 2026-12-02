// Fails when the client calls a route that docs/openapi.yaml doesn't describe (or the reverse).
// run: npx tsx tests/openapi.test.mts
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const yaml = readFileSync('docs/openapi.yaml', 'utf8');
// path keys are the two-space-indented `/route:` lines inside the top-level `paths:` block
const block = yaml.slice(yaml.indexOf('\npaths:\n'), yaml.indexOf('\ncomponents:\n'));
const heads = [...block.matchAll(/^  (\/[^\s:]*):\s*$/gm)];
// routes the server offers but this client doesn't call are marked `x-delta-client: false`
const specPaths = heads
  .filter((m, i) => !block.slice(m.index, heads[i + 1]?.index ?? block.length).includes('x-delta-client: false'))
  .map((m) => m[1]);
assert.ok(specPaths.length > 5, 'could not read the paths from docs/openapi.yaml');
const norm = (p: string) => p.replace(/\?.*$/, '').replace(/\$\{[^}]*\}|\{[^}]*\}/g, '{}');

const documented = new Set(specPaths.map(norm));
// the GIF route is configurable (`gif.endpoint`), so the client has no literal path for it
const configurable = new Set(['/tenor', '/ws']); // built from settings (`gif.endpoint`, `wsUrl()`)

const files: string[] = [];
(function walk(d: string) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|svelte)$/.test(p) && !p.includes('/emoji/')) files.push(p); // emoji art is a local static asset, not the API
  }
})('src');
files.push('src-tauri/src/commands.rs');

const used = new Set<string>();
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/apiUrl\(\s*(?:`(\/[^`]*)`|'(\/[^']*)'|"(\/[^"]*)")/g)) used.add(norm(m[1] ?? m[2] ?? m[3]));
  for (const m of text.matchAll(/\$\{base\}(\/\w+)/g)) used.add(norm(m[1]));
  // the DM client builds its paths as req('METHOD', `/path`, ...) with a shared request helper
  if (f.endsWith('dm/api.ts'))
    for (const m of text.matchAll(/req<[^>]*(?:>[^(]*)?\(\s*'[A-Z]+',\s*(?:`(\/[^`]*)`|'(\/[^']*)')/g)) used.add(norm(m[1] ?? m[2]));
  for (const m of text.matchAll(/\{\}\/auth\/\{kind\}/g)) {
    used.add('/auth/login');
    used.add('/auth/register');
  }
}

for (const p of used) assert.ok(documented.has(p), `client calls ${p} but docs/openapi.yaml does not describe it`);
for (const p of documented)
  assert.ok(used.has(p) || configurable.has(p), `docs/openapi.yaml describes ${p} but no client code calls it`);
console.log(`openapi test passed (${used.size} client routes match ${documented.size} documented paths)`);
