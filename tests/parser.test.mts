// one message must not be able to freeze or blank a channel for everybody who reads it
import assert from 'node:assert/strict';
import { createServer } from 'vite';

// loaded through vite, because plain node reads the default export of simple-markdown differently
const vite = await createServer({
  configFile: false,
  logLevel: 'error',
  server: { middlewareMode: true, ws: false },
  optimizeDeps: { noDiscovery: true },
});
const { default: parser } = await vite.ssrLoadModule(
  '/src/lib/components/app/message/parser/index.ts',
);

const timed = (name: string, source: string) => {
  const start = performance.now();
  const out = parser(source);
  assert.ok(performance.now() - start < 1000, `${name} took too long`);
  return out as any[];
};
const depth = (nodes: any): number =>
  Array.isArray(nodes) ? 1 + Math.max(0, ...nodes.map((n) => depth(n.content))) : 0;

timed('unclosed code block', '```a' + '\n'.repeat(4000) + 'x');
timed('one long word', 'a'.repeat(16_000));
for (const open of ['-# ', '> ', '**', '||', '~~', '# '])
  assert.ok(
    depth(timed(`nested ${open}`, open.repeat(4000 / open.length) + 'a')) <= 60,
    `${open} is drawn at most 60 levels deep`,
  );
assert.deepEqual(
  parser('-# '.repeat(200) + 'a'),
  [{ type: 'text', content: '-# '.repeat(200) + 'a' }],
  'too deep is shown as written',
);

const code = (s: string) => (parser(s) as any[]).find((n) => n.type === 'codeBlock');
assert.equal(code('```ts\nlet a = 1;\n```').lang, 'ts');
assert.equal(code('```ts\nlet a = 1;\n```').content.trim(), 'let a = 1;');
assert.equal(code('```plain\ntext```').lang, 'plain');
assert.equal(code('```no language```').content, 'no language');
assert.ok(
  (parser('see https://example.com/a now') as any[]).some(
    (n) => n.target === 'https://example.com/a',
  ),
  'links are still found',
);

// a hundred such messages have to open in seconds: one made of too many pieces is shown as it was written
const pieces = (nodes: any): number =>
  Array.isArray(nodes)
    ? nodes.reduce(
        (sum, n) =>
          sum +
          1 +
          (n.type === 'text'
            ? [...n.content.matchAll(/\p{Extended_Pictographic}/gu)].length
            : pieces(n.content)),
        0,
      )
    : 0;
for (const piece of [
  '`a` ',
  '<@a>',
  '||a||',
  '**a**',
  '~~a~~',
  'https://a.b/ ',
  '**😀**',
  '😀 *a* ',
]) {
  const source = piece.repeat(Math.floor(4000 / [...piece].length));
  const text = [{ type: 'text', content: source }];
  assert.deepEqual(
    timed(`many ${piece}`, source),
    piece === '||a||' ? [{ type: 'spoiler', content: text }] : text,
    `many ${piece}`,
  );
  assert.ok(pieces(parser(piece.repeat(20))) >= 20, `a few ${piece} are drawn as such`);
}
// what counts is what is drawn as a picture: some of those are no emoji of their own (a lone skin tone)
for (const picture of [
  '\u{1f3fb}',
  '\u{1f468}\u200d\u{1f469}',
  '\u{1f1e9}\u{1f1ea}',
  '1\ufe0f\u20e3',
  '\u00a9\ufe0f',
]) {
  const source = `${picture.repeat(100)}*a*`.repeat(4);
  assert.deepEqual(
    parser(source),
    [{ type: 'text', content: source }],
    `400 of U+${picture.codePointAt(0)!.toString(16)}`,
  );
}
// some are two elements each
for (const piece of ['<@a>', '```c\n1```'])
  assert.deepEqual(
    [parser(piece.repeat(150)).length, parser(piece.repeat(151)).length],
    [150, 1],
    `more than 300 elements of ${piece}`,
  );
// every sign that could open something looks for its end in all that follows: a hundred messages of these took ten seconds
for (const [a, b] of [
  ['__', '**'],
  ['> ', '*'],
  ['>>> ', '<'],
  ['\\', '_'],
]) {
  const source = (a + b.repeat(4000)).slice(0, 4000);
  assert.deepEqual(parser(source), [{ type: 'text', content: source }], `4000 of ${a} and ${b}`);
}
// nor may text without any sign: a hundred of these took two to four seconds
for (const letter of ['😀', 'я', '!']) {
  const start = performance.now();
  for (let i = 0; i < 100; i++) parser(letter.repeat(4000));
  assert.ok(performance.now() - start < 1000, `a hundred messages of 4000 ${letter} took too long`);
}
assert.deepEqual(
  parser('a\n'.repeat(2000)),
  [{ type: 'text', content: 'a\n'.repeat(2000) }],
  'lines are text, the log keeps its line breaks',
);
assert.deepEqual(
  parser('one\n**two**\n\nthree').map((n: any) => n.type),
  ['text', 'strong', 'text'],
);
// U+202E turns everything after it around, a link as well: this one read https://google.com
assert.deepEqual(
  parser('\u202esee https://evil.example/moc.elgoog//:sptth').map(
    (n: any) => n.content[0].content ?? n.content,
  ),
  ['see ', 'https://evil.example/moc.elgoog//:sptth'],
);
assert.equal(
  code('```\nrm \u202d\u202e-rf```').content.trim(),
  'rm -rf',
  'code reads like what it copies',
);
// two of these (U+2067 around U+2066 … U+2069) draw the second half of a line before the first
const inline = (s: string) => (parser(s) as any[]).find((n) => n.type === 'inlineCode').content;
for (const read of [
  (s: string) => code('```\n' + s + '```').content,
  (s: string) => inline('`' + s + '`'),
]) {
  assert.equal(read('\u2067\u2066if (admin)\u2069 \u2066// no\u2069\u2069'), 'if (admin) // no');
  assert.equal(read('user\u200bName\u200d = \ufeff1;\u200e'), 'userName = 1;');
  assert.equal(
    read('"👨‍👩‍👧 می‌خواهم"'),
    '"👨‍👩‍👧 می‌خواهم"',
    'emoji and Persian are written with joiners',
  );
}
assert.equal(parser('\u2067שלום\u2069')[0].content, '\u2067שלום\u2069', 'text needs them');
// code is copied as it was sent
assert.equal(code('```py\n    if a:\n        b()\n```').content, '    if a:\n        b()');
assert.equal(code('```\n\n  \n  a:\n    b\n\n```').content, '  a:\n    b');
assert.equal(code('```make\nall:\n\tgo build\n```').content, 'all:\n\tgo build');
assert.equal(inline('`a\tb`'), 'a\tb');
assert.deepEqual(parser('a\tb'), [{ type: 'text', content: 'a    b' }]);
assert.deepEqual(
  ['#\ta', '-#\ta', '--#\ta', '>\ta', '>>>\ta', '\t> a'].map((s) => parser(s)[0].type),
  ['heading', 'subtext', 'smoltext', 'blockQuote', 'blockQuote', 'blockQuote'],
  'a tab after a mark is as good as a space',
);
assert.equal(parser('https://a.example/x\tthere')[0].target, 'https://a.example/x');
// an address ends where the sentence goes on
for (const [source, target] of [
  ['https://en.wikipedia.org/wiki/Foo_(bar)', 'https://en.wikipedia.org/wiki/Foo_(bar)'],
  ['https://en.wikipedia.org/wiki/Foo_(bar).', 'https://en.wikipedia.org/wiki/Foo_(bar)'],
  ['(see https://a.example/x)', 'https://a.example/x'],
  ['(see https://a.example/Foo_(bar)), or', 'https://a.example/Foo_(bar)'],
  ['look at https://a.example/x!', 'https://a.example/x'],
  ['is it https://a.example/x?', 'https://a.example/x'],
  ['https://a.example/x?y=(1', 'https://a.example/x?y=(1'],
])
  assert.equal((parser(source) as any[]).find((n) => n.type === 'url')?.target, target, source);
assert.equal(
  (parser('https://...') as any[]).some((n) => n.type === 'url'),
  false,
);
timed('an address of brackets', `https://a.b/${'('.repeat(3900)}${')'.repeat(3900)}`);
// a quote is a line as well
for (const [mark, type] of [
  ['# ', 'heading'],
  ['-# ', 'subtext'],
  ['--# ', 'smoltext'],
]) {
  assert.deepEqual(
    parser(`> quote\n${mark}source`).map((n: any) => n.type),
    ['blockQuote', type],
  );
  // and has such lines in it, the last one of the message too
  for (const source of [`> ${mark}a`, `>>> ${mark}a`, `text\n> ${mark}a`, `text\n  > ${mark}a`])
    assert.equal((parser(source) as any[]).at(-1).content[0].type, type, source);
  assert.deepEqual(
    (parser(`> a\n> ${mark}b`) as any[])[0].content.map((n: any) => n.type),
    ['text', type],
  );
  assert.deepEqual(
    parser(`a ${mark}b`).map((n: any) => n.type),
    ['text'],
    'only at the start of a line',
  );
}
// signs in code open nothing, however many there are
const table = '| a | b |\n'.repeat(390);
for (const before of ['', 'look:\n', '```x```\n'])
  assert.equal(
    (parser(before + '```\n' + table + '```') as any[]).at(-1).content,
    table.trimEnd(),
    JSON.stringify(before),
  );
// but in front of the code nothing may turn it back into text: there they all count
for (const before of ['\\', 'https://a.b/', '> ', '# a '])
  assert.deepEqual(
    parser(before + '```' + '*a '.repeat(1100) + '```'),
    [{ type: 'text', content: before + '```' + '*a '.repeat(1100) + '```' }],
    before,
  );
// what is too much to be drawn still keeps its secret
assert.deepEqual(parser('😀 *a* '.repeat(400) + 'x ||it was him|| y'), [
  {
    type: 'spoiler',
    content: [{ type: 'text', content: '😀 *a* '.repeat(400) + 'x ||it was him|| y' }],
  },
]);
assert.deepEqual(parser('*'.repeat(1000) + ' ||it was him|| y'), [
  { type: 'text', content: '*'.repeat(1000) + ' ' },
  { type: 'spoiler', content: [{ type: 'text', content: '||it was him||' }] },
  { type: 'text', content: ' y' },
]);
assert.deepEqual(parser('|\f|a|\u202e|'), [
  { type: 'spoiler', content: [{ type: 'text', content: 'a' }] },
]);
// the server allows 4000 characters, but the other side of a direct message can put 64 KB in one
for (const piece of ['**', '*a ', '~~a', '_', '```a\n', '<a'])
  assert.equal(
    timed(`64 KB of ${piece}`, piece.repeat(Math.floor(65_000 / piece.length))).length,
    1,
    `64 KB of ${piece}`,
  );

// people from other servers are written `@noro@b.example`, and `mentions` says who is really meant
const named = (source: string, ...people: string[]) => {
  const flat = (nodes: any[]): any[] =>
    nodes.flatMap((n) => (Array.isArray(n.content) ? flat(n.content) : [n]));
  return flat(parser(source, Object.fromEntries(people.map((p, i) => [`u${i}`, p]))))
    .filter((n) => n.type === 'user')
    .map((n) => n.name);
};
assert.deepEqual(named('hi @noro@b.example, look', 'noro@b.example'), ['noro@b.example']);
assert.deepEqual(
  named('**@noro@b.example** and @a_b_c@b.example.', 'noro@b.example', 'a_b_c@b.example'),
  ['noro@b.example', 'a_b_c@b.example'],
);
assert.deepEqual(
  named('@noro@b.example @noro@b.example.org', 'noro@b.example', 'noro@b.example.org'),
  ['noro@b.example', 'noro@b.example.org'],
  'the longest one is meant',
);
for (const text of [
  '@noro@b.example',
  '@noro@b.example.org',
  '@noro@b.example-x',
  '`@noro@b.example`',
  'https://a.example/@noro@b.example',
  'x@noro@b.example',
])
  assert.deepEqual(
    named(text, ...(text === '@noro@b.example' ? ['mira', 'kim@b.example'] : ['noro@b.example'])),
    [],
    text,
  );
assert.deepEqual(named('<@noro@b.example>'), ['noro@b.example']);
assert.deepEqual(
  parser('@mira', { u1: 'mira' }).map((n: any) => n.type),
  ['text'],
  'people from here come as <@mira>',
);

await vite.close();
console.log('parser ok');
