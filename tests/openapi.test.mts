// Fails when the client calls a route that docs/openapi.yaml doesn't describe, or uses another method than the spec gives.
// docs/openapi.yaml is a verbatim copy of the reference server's spec (deltaapp/deltago, branch feat/claude-test-rewrite):
// when the server changes, copy its openapi.yaml over this one and fix what this test then reports.
// run: npx tsx tests/openapi.test.mts
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spec } from './spec.mts';

assert.ok(Object.keys(spec.paths).length > 20, 'could not read the paths from docs/openapi.yaml');
assert.ok(spec.servers.every((s: any) => /\/v1$/.test(s.url)), 'the spec is expected to be versioned under /v1');
const norm = (p: string) => p.replace(/\?.*$/, '').replace(/\$\{[^}]*\}|\{[^}]*\}/g, '{}');

const documented = new Map<string, Set<string>>(); // normalised path -> methods
for (const [p, ops] of Object.entries<any>(spec.paths))
  documented.set(norm(p), new Set(Object.keys(ops).filter((k) => ['get', 'post', 'put', 'patch', 'delete'].includes(k))));
// the client asks hosts for a donation link; the reference server has no such route and the client treats a 404 as "none"
const optionalExtensions = new Set(['/donate']);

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
  for (const m of text.matchAll(/\$\{base\}(?:\$\{API_PREFIX\}|\/v1)?(\/\w+)/g)) used.add(norm(m[1]));
  // the DM client builds its paths as req('METHOD', `/path`, ...) with a shared request helper
  if (f.endsWith('dm/api.ts'))
    for (const m of text.matchAll(/req<[^>]*(?:>[^(]*)?\(\s*'[A-Z]+',\s*(?:`(\/[^`]*)`|'(\/[^']*)')/g)) used.add(norm(m[1] ?? m[2]));
  for (const m of text.matchAll(/\{\}\/auth\/\{kind\}/g)) {
    used.add('/auth/login');
    used.add('/auth/register');
  }
}

const methodsOf = new Map<string, Set<string>>();
for (const f of files) {
  if (!f.endsWith('dm/api.ts')) continue;
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/req<[^>]*(?:>[^(]*)?\(\s*'([A-Z]+)',\s*(?:`(\/[^`]*)`|'(\/[^']*)')/g)) {
    const path = norm(m[2] ?? m[3]);
    (methodsOf.get(path) ?? methodsOf.set(path, new Set()).get(path)!).add(m[1].toLowerCase());
  }
}

for (const p of used) assert.ok(documented.has(p) || optionalExtensions.has(p), `client calls ${p} but docs/openapi.yaml does not describe it`);
for (const [p, methods] of methodsOf)
  for (const m of methods) assert.ok(documented.get(p)?.has(m), `client sends ${m.toUpperCase()} ${p} but docs/openapi.yaml has no such operation`);
console.log(`openapi test passed (${used.size} client routes, ${[...methodsOf.values()].reduce((n, x) => n + x.size, 0)} DM operations checked against ${documented.size} documented paths)`);
