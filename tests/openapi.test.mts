// Fails when the client calls a route that docs/openapi.yaml doesn't describe, or uses another method than the spec gives.
// docs/openapi.yaml is a verbatim copy of the spec of the reference server (DeltaGO):
// when the server changes, copy its openapi.yaml over this one and fix what this test then reports.
// run: npx tsx tests/openapi.test.mts
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { check, spec } from './spec.mts';

assert.ok(Object.keys(spec.paths).length > 20, 'could not read the paths from docs/openapi.yaml');
assert.ok(
  spec.servers.every((s: any) => /\/v1$/.test(s.url)),
  'the spec is expected to be versioned under /v1',
);
const norm = (p: string) => p.replace(/\?.*$/, '').replace(/\$\{[^}]*\}|\{[^}]*\}/g, '{}');

const documented = new Map<string, Set<string>>(); // normalised path -> methods
for (const [p, ops] of Object.entries<any>(spec.paths))
  documented.set(
    norm(p),
    new Set(Object.keys(ops).filter((k) => ['get', 'post', 'put', 'patch', 'delete'].includes(k))),
  );
// the client asks hosts for a donation link; the reference server has no such route and the client treats a 404 as "none"
const optionalExtensions = new Set(['/donate']);

const files: string[] = [];
(function walk(d: string) {
  for (const f of readdirSync(d)) {
    const p = join(d, f).replaceAll('\\', '/'); // Windows
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|svelte)$/.test(p) && !p.includes('/emoji/')) files.push(p); // emoji art is a local static asset, not the API
  }
})('src');

// the DM client builds its paths as req('METHOD', `/path`, ...) with a shared request helper, and guilds.ts and federation.ts as request(...)
const helped = ['src/lib/dm/api.ts', 'src/lib/api/guilds.ts', 'src/lib/api/federation.ts'];
const CALL = /\breq(?:uest)?\b[^(\n]*\(\s*'([A-Z]+)',\s*(?:`(\/[^`]*)`|'(\/[^']*)')/g;

const used = new Set<string>();
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/apiUrl\(\s*(?:`(\/[^`]*)`|'(\/[^']*)'|"(\/[^"]*)")/g))
    used.add(norm(m[1] ?? m[2] ?? m[3]));
  for (const m of text.matchAll(/\$\{base\}(?:\$\{API_PREFIX\}|\/v1)?(\/\w+)/g))
    used.add(norm(m[1]));
}

const methodsOf = new Map<string, Set<string>>();
function sends(method: string, path: string) {
  used.add(path);
  (methodsOf.get(path) ?? methodsOf.set(path, new Set()).get(path)!).add(method);
}
for (const f of helped) {
  const calls = [...readFileSync(f, 'utf8').matchAll(CALL)];
  assert.ok(calls.length, `found no request in ${f}`);
  for (const m of calls) sends(m[1].toLowerCase(), norm(m[2] ?? m[3]));
}
// the app signs in with post(…) and asks a server who it is with get(…)
for (const [f, method] of [
  ['src-tauri/src/auth.rs', 'post'],
  ['src-tauri/src/servers.rs', 'get'],
]) {
  const paths = [...readFileSync(f, 'utf8').matchAll(/format!\("\{\w+\}\/v1(\/[^"]+)"\)/g)].map(
    (m) => m[1],
  );
  assert.ok(paths.length, `found no request in ${f}`);
  for (const path of paths)
    for (const kind of path.includes('{kind}') ? ['login', 'register'] : [''])
      sends(method, norm(path.replace('{kind}', kind)));
}

for (const p of used)
  assert.ok(
    documented.has(p) || optionalExtensions.has(p),
    `client calls ${p} but docs/openapi.yaml does not describe it`,
  );
for (const [p, methods] of methodsOf)
  for (const m of methods)
    assert.ok(
      documented.get(p)?.has(m),
      `client sends ${m.toUpperCase()} ${p} but docs/openapi.yaml has no such operation`,
    );

// check() in spec.mts must know every rule the spec sets: one it doesn't know lets everything pass
const RULES = [
  '$ref',
  'type',
  'const',
  'enum',
  'allOf',
  'oneOf',
  'anyOf',
  'format',
  'pattern',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'items',
  'minItems',
  'maxItems',
  'properties',
  'required',
  'additionalProperties',
  'minProperties',
  'maxProperties',
];
const WORDS = [
  'description',
  'example',
  'examples',
  'default',
  'title',
  'deprecated',
  'readOnly',
  'writeOnly',
];
const rules = new Set<string>();
(function walk(node: any, schema: boolean) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach((x) => walk(x, schema));
  for (const [k, v] of Object.entries(node)) {
    if (schema && !WORDS.includes(k)) rules.add(k);
    if (['example', 'examples', 'required', 'enum'].includes(k)) continue;
    if (k === 'properties' || k === 'schemas')
      Object.values(v as object).forEach((x) => walk(x, true));
    else walk(v, schema || k === 'schema');
  }
})({ paths: spec.paths, components: spec.components }, false);
assert.ok(rules.size > 15, 'could not read the schemas from docs/openapi.yaml');
assert.deepEqual(
  [...rules].filter((k) => !RULES.includes(k)),
  [],
  'check() in spec.mts does not know these',
);
const S = { type: 'string' };
for (const [schema, good, bad] of [
  [{ oneOf: [S, { type: 'null' }] }, ['a', null], [1]],
  [{ oneOf: [S, { type: 'string', maxLength: 1 }] }, ['ab'], ['a']],
  [{ anyOf: [S, { type: 'string', maxLength: 1 }] }, ['ab', 'a'], [1]],
  [{ type: 'string', pattern: '^m' }, ['m1'], ['c1']],
  [{ type: 'object', minProperties: 1, maxProperties: 1 }, [{ a: 1 }], [{}, { a: 1, b: 1 }]],
  [
    { type: 'object', properties: { a: S }, additionalProperties: false },
    [{ a: 'a' }, {}],
    [{ b: 'a' }],
  ],
  [
    { type: 'object', properties: { a: S }, additionalProperties: { type: 'integer' } },
    [{ a: 'a', b: 1 }],
    [{ b: 'a' }],
  ],
] as [object, unknown[], unknown[]][]) {
  for (const value of good)
    assert.deepEqual(check(schema, value), [], JSON.stringify([schema, value]));
  for (const value of bad) assert.ok(check(schema, value).length, JSON.stringify([schema, value]));
}
console.log(
  `openapi test passed (${used.size} client routes, ${[...methodsOf.values()].reduce((n, x) => n + x.size, 0)} operations checked against ${documented.size} documented paths)`,
);
