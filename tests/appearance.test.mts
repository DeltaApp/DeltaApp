// run: npx tsx tests/appearance.test.mts
import assert from 'node:assert/strict';
import { compile } from 'sass';
import {
  DEFAULTS,
  applyAppearance,
  contrast,
  isHex,
  varsFor,
  warnings,
} from '../src/lib/appearance.ts';

assert.ok(isHex('#a1B2c3') && !isHex('#abc') && !isHex('red') && !isHex(undefined));
assert.ok(Math.abs(contrast('#000000', '#ffffff') - 21) < 0.01);
assert.equal(contrast('#777777', '#777777'), 1);

// every shipped palette is readable, so the editor never opens on a warning
for (const t of ['dark', 'light'] as const) assert.deepEqual(warnings(undefined, t), [], t);

// invalid values are dropped, valid ones derive the rest
assert.deepEqual(varsFor(undefined), {});
assert.deepEqual(varsFor({ background: 'nope', accent: 'url(x)' } as any), {});
const v = varsFor({ background: '#101010', accent: '#ffcc00' });
assert.equal(v['--background-color'], '#101010');
assert.equal(v['--accent'], '#ffcc00');
assert.equal(v['--accent-ink'], '#160b04', 'dark ink on a bright accent');
assert.equal(
  varsFor({ accent: '#003366' })['--accent-ink'],
  '#ffffff',
  'white ink on a dark accent',
);
assert.ok(v['--background-hover'].includes('#101010'));

assert.equal(warnings({ text: '#222222', background: '#202020' }, 'dark').length, 1);
assert.match(warnings({ accent: '#14151b' }, 'dark')[0], /accent/i);

// applying: sets on the element, then removes only what it set when the palette changes
const style = new Map<string, string>();
const el = {
  style: {
    setProperty: (k: string, x: string) => void style.set(k, x),
    removeProperty: (k: string) => void style.delete(k),
  },
} as any;
(globalThis as any).document = { documentElement: { style: { removeProperty() {} } } };
applyAppearance(
  { colors: { light: { background: '#fdf6e3' }, dark: { accent: '#00ff00' } } },
  'light',
  el,
);
assert.equal(style.get('--background-color'), '#fdf6e3');
assert.equal(style.has('--accent'), false, 'the other theme is not applied');
applyAppearance(
  { colors: { light: { background: '#fdf6e3' }, dark: { accent: '#00ff00' } } },
  'dark',
  el,
);
assert.equal(style.has('--background-color'), false);
assert.equal(style.get('--accent'), '#00ff00');
applyAppearance({ css: { '--text-color': '#abcdef' } }, 'dark', el);
assert.deepEqual(
  [...style.keys()],
  ['--text-color'],
  'legacy css still works and the rest is cleared',
);
applyAppearance(undefined, 'dark', el);
assert.equal(style.size, 0);
assert.equal(DEFAULTS.dark.background, '#14151a');

// one's own colours are on the body: what :root works out from others would keep following the shipped ones
const app = compile('src/app.scss').css;
assert.doesNotMatch(app.match(/^:root \{[^}]+\}/m)![0], /--[\w-]+: [^;]*var\(/);
assert.match(app.match(/^body \{[^}]+\}/m)![0], /--accent-soft: /);

// code: whatever the dark theme colours, the light one colours too, and more specifically, so that switching leaves nothing behind
const code = compile('src/lib/components/app/message/content/code.scss', {
  loadPaths: ['node_modules'],
}).css.replace(/\/\*[\s\S]*?\*\//g, '');
const rules = { dark: new Set<string>(), light: new Set<string>() };
for (const [, selectors, body] of code.matchAll(/([^{}]+)\{([^}]+)\}/g))
  for (const s of selectors.split(',').map((x) => x.trim()))
    for (const [, property] of body.matchAll(/([\w-]+):/g))
      rules[s.startsWith('.light ') ? 'light' : 'dark'].add(
        `${s.replace(/^\.light /, '')} ${property}`,
      );
assert.ok(rules.dark.has('.hljs-keyword color'));
assert.deepEqual([...rules.light].sort(), [...rules.dark].sort());
console.log('appearance ok');
