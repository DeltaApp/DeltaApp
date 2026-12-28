// The reference API contract (docs/openapi.yaml is a verbatim copy of deltaapp/deltago's openapi.yaml) as a test tool:
// `conforms()` checks a request or response body against the schema the spec gives for that operation, so the fake
// servers in the tests can't drift away from the real one. Only the parts of JSON Schema the spec uses are handled
// (openapi.test.mts checks that it uses no others), and of the formats only `byte` and `date-time`.
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

export const spec: any = parse(
  readFileSync(new URL('../docs/openapi.yaml', import.meta.url), 'utf8'),
);

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const templates = Object.keys(spec.paths).map((p) => ({
  path: p,
  re: new RegExp('^' + p.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{[^}]+\}/g, '[^/]+') + '$'),
}));

const deref = (node: any): any => {
  let n = node;
  for (let i = 0; n && typeof n === 'object' && n.$ref && i < 20; i++) {
    n = n.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce((o: any, k: string) => o?.[k], spec);
  }
  return n;
};

/** The operation of a request path (with or without the `/v1` prefix). */
export function operation(method: string, path: string) {
  const bare = path.replace(/^\/v1(?=\/|$)/, '').replace(/\?.*$/, '');
  const t = templates.find((x) => x.re.test(bare) && spec.paths[x.path][method.toLowerCase()]);
  return t ? { path: t.path, op: spec.paths[t.path][method.toLowerCase()] } : undefined;
}

const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Problems found when checking `value` against `schema` (empty when it conforms). */
export function check(schema: any, value: unknown, at = '$'): string[] {
  const s = deref(schema);
  if (!s || typeof s !== 'object') return [];
  const errs: string[] = [];
  if (s.allOf) for (const part of s.allOf) errs.push(...check(part, value, at));
  for (const either of [s.oneOf, s.anyOf]) {
    if (!either) continue;
    const tried: string[][] = either.map((part: any) => check(part, value, at));
    const fits = tried.filter((e) => !e.length).length;
    if (!fits)
      errs.push(`${at}: fits none of ${either.length}: ${tried.map((e) => e[0]).join('; ')}`);
    if (fits > 1 && either === s.oneOf)
      errs.push(`${at}: fits ${fits} of ${either.length}, not one`);
  }
  if (s.const !== undefined && value !== s.const)
    errs.push(`${at}: expected ${JSON.stringify(s.const)}`);
  if (s.enum && !s.enum.includes(value))
    errs.push(`${at}: ${JSON.stringify(value)} is not one of ${s.enum.join(', ')}`);
  const types: string[] | undefined = s.type ? [].concat(s.type) : undefined;
  if (types) {
    const kind =
      value === null
        ? 'null'
        : Array.isArray(value)
          ? 'array'
          : Number.isInteger(value)
            ? 'integer'
            : typeof value;
    const ok = types.some((t) => t === kind || (t === 'number' && kind === 'integer'));
    if (!ok) return [...errs, `${at}: expected ${types.join('|')}, got ${kind}`];
  }
  if (value === null) return errs;
  if (typeof value === 'string') {
    if (s.format === 'byte' && !B64.test(value)) errs.push(`${at}: not base64`);
    if (s.format === 'date-time' && Number.isNaN(Date.parse(value)))
      errs.push(`${at}: not a date-time`);
    if (s.maxLength !== undefined && value.length > s.maxLength)
      errs.push(`${at}: longer than ${s.maxLength}`);
    if (s.minLength !== undefined && value.length < s.minLength)
      errs.push(`${at}: shorter than ${s.minLength}`);
    if (s.pattern !== undefined && !new RegExp(s.pattern, 'u').test(value))
      errs.push(`${at}: does not match ${s.pattern}`);
  }
  if (typeof value === 'number') {
    if (s.minimum !== undefined && value < s.minimum) errs.push(`${at}: below ${s.minimum}`);
    if (s.maximum !== undefined && value > s.maximum) errs.push(`${at}: above ${s.maximum}`);
  }
  if (Array.isArray(value)) {
    if (s.minItems !== undefined && value.length < s.minItems)
      errs.push(`${at}: fewer than ${s.minItems} items`);
    if (s.maxItems !== undefined && value.length > s.maxItems)
      errs.push(`${at}: more than ${s.maxItems} items`);
    if (s.items) value.forEach((v, i) => errs.push(...check(s.items, v, `${at}[${i}]`)));
  } else if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    const count = Object.keys(o).length;
    if (s.minProperties !== undefined && count < s.minProperties)
      errs.push(`${at}: fewer than ${s.minProperties} fields`);
    if (s.maxProperties !== undefined && count > s.maxProperties)
      errs.push(`${at}: more than ${s.maxProperties} fields`);
    for (const k of s.required ?? []) if (!(k in o)) errs.push(`${at}: missing "${k}"`);
    for (const [k, sub] of Object.entries<any>(s.properties ?? {}))
      if (k in o) errs.push(...check(sub, o[k], `${at}.${k}`));
    for (const [k, v] of Object.entries(o)) {
      if (s.properties && k in s.properties) continue;
      if (s.additionalProperties === false) errs.push(`${at}: "${k}" is not allowed`);
      else if (typeof s.additionalProperties === 'object')
        errs.push(...check(s.additionalProperties, v, `${at}.${k}`));
    }
  }
  return errs;
}

const jsonSchema = (content: any) => deref(content)?.content?.['application/json']?.schema;

/** Fails (throws) when a request body or a response differs from what the spec says for that operation. */
export function conforms(
  kind: 'request' | 'response',
  method: string,
  path: string,
  status: number,
  body: unknown,
) {
  const found = operation(method, path);
  if (!found) throw new Error(`${method} ${path} is not in docs/openapi.yaml`);
  let schema: any;
  if (kind === 'request') schema = jsonSchema(found.op.requestBody);
  else {
    const r = found.op.responses?.[String(status)];
    if (!r)
      throw new Error(`${method} ${found.path} has no ${status} response in docs/openapi.yaml`);
    schema = jsonSchema(r);
  }
  if (!schema) return;
  const errs = check(schema, body);
  if (errs.length)
    throw new Error(
      `${kind} of ${method} ${found.path}${kind === 'response' ? ` (${status})` : ''} breaks the spec:\n  ${errs.join('\n  ')}`,
    );
}

export { METHODS };
