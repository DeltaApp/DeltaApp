// run: npx tsx tests/pink.test.mts
// The pink palette of s.ily.cat: who gets it, that it is complete, and that everything on it can be read.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { contrast } from '../src/lib/appearance.ts';

const scss = readFileSync('src/app.scss', 'utf8');
const block = (selector: string) => {
  const body = scss.split(`\n${selector} {\n`)[1]?.split('\n}')[0];
  assert.ok(body, selector);
  return Object.fromEntries(
    [...body.matchAll(/^\s*(--[\w-]+): ([^;]+);/gm)].map(([, k, v]) => [k, v]),
  );
};

// ---- the host decides, and nothing else ----
const script = readFileSync('static/theme-init.js', 'utf8');
function run(hostname: string, saved: string | null, prefersDark = true) {
  const html = new Set<string>();
  const body = new Set<string>();
  let found = () => {};
  let watching = false;
  const document: any = { documentElement: { classList: html }, body: null };
  runInNewContext(script, {
    window: {}, // not in a frame
    document,
    location: { hostname },
    localStorage: { getItem: () => saved },
    matchMedia: () => ({ matches: prefersDark }),
    MutationObserver: class {
      constructor(cb: (m: unknown[], o: unknown) => void) {
        found = () => cb([], this);
      }
      observe() {
        watching = true;
      }
      disconnect() {
        watching = false;
      }
    },
  });
  found(); // something else was added first
  assert.ok(watching);
  document.body = { classList: body };
  found();
  assert.ok(!watching, 'still watching');
  return [[...html], [...body]];
}
assert.deepEqual(run('s.ily.cat', 'light'), [['pink'], ['light']]);
assert.deepEqual(run('s.ily.cat', null), [['pink'], ['dark']]);
for (const host of [
  'deltaapp.net',
  'tauri.localhost',
  'localhost',
  'ily.cat',
  'xs.ily.cat',
  's.ily.cat.evil.example',
])
  assert.deepEqual(run(host, null, false), [[], ['light']], host);

// ---- complete: every colour of the shipped themes has its pink one ----
const isColour = (k: string) => !/^--(font|fs|radius|ease|bar|lane|rail)|-w$/.test(k);
const dark = block('.pink body');
const light = { ...dark, ...block('.pink body.light') };
for (const k of Object.keys(block(':root')).filter(isColour)) assert.ok(dark[k], `dark ${k}`);
for (const k of Object.keys(block(':root .light')).filter(isColour))
  assert.ok(block('.pink body.light')[k], `light ${k}`);

// ---- readable: every pair the components put together ----
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function lab(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
/** color-mix(in oklab, a share, b) */
function mix(a: string, share: number, b: string) {
  const y = lab(b);
  const [L, A, B] = lab(a).map((v, i) => v * share + y[i] * (1 - share));
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return (
    '#' +
    rgb
      .map((c) =>
        Math.round(gam(Math.min(1, Math.max(0, c))) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}
/** a on b with this opacity, as the browser lays them over each other */
const over = (a: string, alpha: number, b: string) =>
  '#' +
  [1, 3, 5]
    .map((i) =>
      Math.round(
        parseInt(a.slice(i, i + 2), 16) * alpha + parseInt(b.slice(i, i + 2), 16) * (1 - alpha),
      )
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

const failed: string[] = [];
for (const [theme, vars] of Object.entries({ dark, light })) {
  const c = (name: string): string => {
    const ref = vars[`--${name}`].match(/^var\(--(.+)\)$/);
    return ref ? c(ref[1]) : vars[`--${name}`];
  };
  const [page, panel, hover, code] = [
    c('background-color'),
    c('higher-color'),
    c('background-hover'),
    c('code-ground'),
  ];
  const row = over(hover, 0.7, page); // a message under the pointer
  const servers =
    vars['--servers-ground'] ?? mix(page, parseInt(vars['--servers-shade']) / 100, '#000000');
  const grounds = { page, panel, hover, row, servers, code };
  const pairs: [string, string, Record<string, string>, number][] = [
    [
      'text',
      c('text-color'),
      {
        ...grounds,
        soft: c('accent-soft'),
        spoiler: c('spoiler-ground'),
        pulse: mix(c('accent'), 0.3, page),
      },
      4.5,
    ],
    [
      'muted',
      c('muted'),
      { page, panel, hover, row, code, soft: c('accent-soft'), spoiler: c('spoiler-ground') },
      4.5,
    ],
    ['placeholder', over(c('muted'), 0.8, page), { page }, 4.5],
    ['link', c('link-color'), { page, panel, hover, row }, 4.5],
    ['link hover', c('link-hover'), { page, panel, hover, row }, 4.5],
    ['accent text', c('accent-text'), { page, panel, hover, row, soft: c('accent-soft') }, 4.5],
    ['ink', c('accent-ink'), { accent: c('accent') }, 4.5],
    [
      'danger',
      c('danger'),
      {
        page,
        panel,
        hover,
        row,
        item: mix(c('danger'), 0.16, panel),
        outbox: mix(c('danger'), 0.12, panel),
      },
      4.5,
    ],
    ['white', '#ffffff', { 'danger fill': c('danger-fill') }, 4.5],
    ['ok', c('ok'), { page }, 4.5],
    // marks, focus rings and the edges of fields and buttons
    ['accent', c('accent'), { page, panel, hover, servers }, 3],
    ['rule', c('rule'), { page, panel }, 3],
    ['muted edge', c('muted'), { page, panel, servers }, 3],
  ];
  // highlight.js: github's colours, with the ones app.scss replaces
  const own = Object.fromEntries(
    [
      ...scss.matchAll(
        theme === 'dark'
          ? /^\.pink body (\.hljs-\w+) \{\s*color: (#\w+)/gm
          : /^\.pink body\.light (?::is\()?(\.hljs-[^{]+?)\)? \{\s*color: (#\w+)/gm,
      ),
    ].flatMap(([, s, v]) => s.split(', ').map((x) => [x, v])),
  );
  assert.equal(Object.keys(own).length, theme === 'dark' ? 1 : 3);
  const css = readFileSync(
    `node_modules/highlight.js/styles/github${theme === 'dark' ? '-dark' : ''}.css`,
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '');
  let colours = 0;
  for (const [, selectors, rules] of css.matchAll(/([^{}]+)\{([^}]+)\}/g)) {
    const colour = rules.match(/(?:^|[;\s])color:\s*(#\w{6})/)?.[1];
    if (!colour || /background/.test(rules)) continue; // added and removed lines bring their own ground
    for (const s of selectors.split(',').map((x) => x.trim()))
      (pairs.push([s, own[s] ?? colour, { code }, 4.5]), colours++);
  }
  assert.ok(colours > 20, 'the code colours were read');
  for (const [name, colour, on, least] of pairs)
    for (const [ground, value] of Object.entries(on)) {
      const got = contrast(colour, value);
      if (!(got >= least))
        failed.push(
          `${theme}: ${name} ${colour} on ${ground} ${value} is ${got.toFixed(2)}, not ${least}`,
        );
    }
}
assert.deepEqual(failed, []);

// ---- the editor starts from pink there, and people's own colours win ----
const style = new Map<string, string>();
const el = {
  style: {
    setProperty: (k: string, v: string) => void style.set(k, v),
    removeProperty: (k: string) => void style.delete(k),
  },
} as any;
(globalThis as any).document = {
  documentElement: {
    classList: { contains: (k: string) => k === 'pink' },
    style: { removeProperty() {} },
  },
};
// another address, so that it is loaded again: the palette is chosen once per page
const pink: typeof import('../src/lib/appearance.ts') = await import(
  '../src/lib/appearance.ts?pink' as string
);
for (const [t, vars] of Object.entries({ dark, light }) as [
  'dark' | 'light',
  Record<string, string>,
][]) {
  const { background, surface, text, accent } = pink.DEFAULTS[t];
  assert.deepEqual(
    [background, surface, text, accent],
    ['background-color', 'higher-color', 'text-color', 'accent'].map((k) => vars[`--${k}`]),
    t,
  );
  assert.deepEqual(pink.warnings(undefined, t), [], t);
}
pink.applyAppearance({ colors: { light: { background: '#eeffee' } } }, 'light', el);
assert.equal(style.get('--servers-ground'), 'initial', 'the server rail follows an own background');
assert.equal(style.has('--code-ground'), false);
pink.applyAppearance({ css: { '--higher-color': '#ddffdd' } }, 'light', el);
assert.deepEqual(
  [...style],
  [
    ['--higher-color', '#ddffdd'],
    ['--code-ground', 'initial'],
  ],
);
pink.applyAppearance(undefined, 'light', el);
assert.equal(style.size, 0);
console.log('pink ok');
