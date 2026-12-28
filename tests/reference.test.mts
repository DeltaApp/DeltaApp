// The model behind /docs, made from docs/openapi.yaml when the app is built.
// run: npx tsx tests/reference.test.mts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reference } from '../src/routes/docs/reference';
import { check, METHODS, spec } from './spec.mts';

const page = reference(readFileSync(new URL('../docs/openapi.yaml', import.meta.url), 'utf8'));
const operations = page.tags.flatMap((t) => t.operations);

const described = Object.values<any>(spec.paths).flatMap((item) => METHODS.filter((m) => item[m]));
assert.equal(
  operations.length,
  described.length,
  'the first tag of every operation is in x-tagGroups',
);

// everything has an address of its own, and every link on the page leads to one
const html = JSON.stringify(page);
const ids = [...page.chapters, ...page.tags, ...operations, ...page.schemas].map((x) => x.id);
const inText = [...html.matchAll(/<h3 id=\\"([^"\\]+)/g)].map((m) => m[1]);
assert.equal(new Set([...ids, ...inText]).size, ids.length + inText.length, 'an id is used twice');
for (const [, id] of html.matchAll(/href=\\"#([^"\\]*)/g))
  assert.ok([...ids, ...inText].includes(id), `#${id} leads nowhere`);

// the text of the spec is Markdown, and all of it is understood
const rest = html
  .replace(/<pre>.*?<\/pre>/g, '')
  .match(/.{0,40}(\*\*\w|\|---|\]\(|\\n(- |#+ |\d\. )).{0,40}/);
assert.equal(rest?.[0], undefined);

// what is shown as an answer fits the spec, so it can be relied on
for (const o of operations) {
  const answers = spec.paths[o.path][o.method.toLowerCase()].responses;
  const good = Object.keys(answers).find((status) => status < '300');
  const schema = good && answers[good].content?.['application/json']?.schema;
  assert.equal(!!o.answer, !!schema, o.id);
  if (schema) assert.deepEqual(check(schema, JSON.parse(o.answer!)), [], `the answer of ${o.id}`);
  assert.ok(
    !o.request || !/[{}]/.test(o.request.split('\n')[0].replace('${DELTA%/v1}', '')),
    `${o.id}: ${o.request}`,
  );
}
console.log(`reference ok (${operations.length} operations, ${page.schemas.length} schemas)`);
