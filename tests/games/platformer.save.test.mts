// run: node_modules/.bin/tsx --test tests/games/platformer.save.test.mts
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clock,
  exportRun,
  exportSlot,
  fileName,
  importRun,
  isRun,
  MAX_SIZE,
  newRun,
  readRun,
  readStore,
  type Run,
  SaveError,
  SPEEDS,
  type Store,
  textOf,
} from '../../src/lib/games/platformer/save.ts';
import {
  BARRIER_IDS,
  FINDS,
  newProgress,
  ROOMS,
  START,
  T,
} from '../../src/lib/games/platformer/world.ts';

const HOUR = 3_600_000;
const has = (kind: string) =>
  ROOMS.filter((r) => r.things.some((t) => t.kind === kind)).map((r) => r.id);
const KEEPER = ROOMS.filter((r) => r.foes.some((f) => f.kind === 'keeper')).map((r) => r.id);
/** Every room, each one beside a room before it, as in a real run. */
const WALK = [START];
for (const id of WALK) {
  const a = ROOMS.find((r) => r.id === id)!;
  for (const b of ROOMS)
    if (
      !WALK.includes(b.id) &&
      a.x <= b.x + b.w &&
      b.x <= a.x + a.w &&
      a.y <= b.y + b.h &&
      b.y <= a.y + a.h
    )
      WALK.push(b.id);
}
const NETS = ROOMS.flatMap((r) => r.barriers.filter((b) => b.tile === T.NET).map((b) => b.id));

/** Everything the world has at the moment, found in one run. */
const full = (): Run => ({
  ...newProgress(),
  mooring: FINDS.mooring.at(-1)!,
  hooks: has('hooks').length > 0,
  squall: has('squall').length > 0,
  keeper: KEEPER.length > 0,
  flasks: [...FINDS.flask],
  floats: [...FINDS.float],
  letters: [...FINDS.letter],
  opened: BARRIER_IDS.filter((id) => has('squall').length > 0 || !NETS.includes(id)),
  rooms: [...WALK],
  played: 3 * HOUR,
  falls: 41,
  finished: KEEPER.length > 0 ? 2 * HOUR : 0,
  helped: true,
});
/** After the first steps: only the first room. */
const early = (): Run => ({ ...newRun(), rooms: [START], played: 90_000, falls: 2 });

/** A file with some fields changed; `undefined` takes a field away. */
const file = (change: Record<string, unknown> = {}, run = full()) =>
  JSON.stringify({ ...JSON.parse(exportRun(run)), ...change }, null, 2);

const MARK = '<img src=x onerror=alert(1)>';
const said = new Set<string>();
/** The text is refused, with a sentence of ours that has nothing of the text in it. */
function refused(text: string, about?: RegExp, name = text.slice(0, 60)) {
  let run: Run | undefined;
  try {
    run = importRun(text);
  } catch (e) {
    assert.ok(e instanceof SaveError, `${name}: ${e}`);
    assert.match(e.message, /^[A-Z][^<>{}[\]"\\]{20,170}\.$/, name);
    if (about) assert.match(e.message, about, name);
    said.add(e.message);
    return;
  }
  assert.fail(`${name}: was read as ${JSON.stringify(run)}`);
}

describe('files', () => {
  it('come back as they went out', () => {
    for (const run of [newRun(), early(), full()]) {
      const text = exportRun(run);
      assert.deepEqual(importRun(text), run);
      assert.equal(exportRun(importRun(text)), text);
    }
  });

  it('can be read by people', () => {
    const lines = exportRun(full()).split('\n');
    assert.equal(lines[0], '{');
    assert.match(lines[1], /^ {2}"game": "the-long-ebb",$/);
    assert.match(lines[2], /^ {2}"version": 1,$/);
    assert.equal(fileName(1), 'the-long-ebb-2.json');
  });

  it('hold the fields of a run and nothing else, whatever else hangs on it', () => {
    const run = { ...early(), secret: MARK, world: { tiles: [1] } } as Run;
    assert.ok(!exportRun(run).includes('secret') && !exportRun(run).includes('tiles'));
    assert.deepEqual(importRun(exportRun(run)), early());
  });

  it('give a new run every time, not a part of the text or of another run', () => {
    const text = file();
    const [a, b] = [importRun(text), importRun(text)];
    a.rooms.push('x');
    a.flasks.push('x');
    assert.deepEqual(b, full());
    assert.notEqual(newRun().rooms, newRun().rooms);
  });

  it('are fine with what a mail, an editor or a clipboard does to them', () => {
    const text = file();
    const same = {
      'a byte order mark': '\ufeff' + text,
      'Windows line ends': text.replaceAll('\n', '\r\n'),
      'both, and an empty line': '\ufeff' + text.replaceAll('\n', '\r\n') + '\r\n\r\n',
      'space around it': ` \u00a0\t\n${text}\n \u00a0`,
      'everything in one line': JSON.stringify(JSON.parse(text)),
      'four spaces': JSON.stringify(JSON.parse(text), null, 4),
      'four spaces and Windows line ends': JSON.stringify(JSON.parse(text), null, 4).replaceAll(
        '\n',
        '\r\n',
      ),
      'another order': JSON.stringify(
        Object.fromEntries(Object.entries(JSON.parse(text)).reverse()),
      ),
      'escaped letters': text.replace('"berth"', '"\\u0062erth"'),
    };
    for (const [name, t] of Object.entries(same)) assert.deepEqual(importRun(t), full(), name);
  });

  it('are small, and the biggest honest one fits', () => {
    const big = exportRun({
      ...full(),
      played: 9_999 * HOUR,
      finished: 9_999 * HOUR,
      falls: 999_999,
    });
    assert.ok(big.length <= MAX_SIZE);
    assert.ok(MAX_SIZE < 2 * big.length + 1000, 'the margin is small');
    assert.match(big, /^[\x20-\x7e\n]*$/, 'a letter is a byte');
  });
});

describe('what is refused', () => {
  it('no saved game at all', () => {
    for (const text of ['', ' ', '\n\r\n', '\ufeff']) refused(text, /nothing/i);
    for (const text of [
      'null',
      'true',
      '0',
      '"the-long-ebb"',
      '[]',
      '{}',
      '[{"game":"the-long-ebb"}]',
    ])
      refused(text, /not a saved game/);
    refused(JSON.stringify({ game: 'chess', version: 1, moves: ['e4'] }), /not a saved game/);
    refused(file({ game: undefined }), /not a saved game/);
    refused(file({ game: ['the-long-ebb'] }), /not a saved game/);
    refused(file({ game: 'The-Long-Ebb' }), /not a saved game/);
    refused(`hello ${MARK}`, /damaged/);
  });

  it('another version', () => {
    for (const version of [2, 3, 99, 1e9]) refused(file({ version }), /newer version/);
    // even when everything else in it is strange as well
    refused(JSON.stringify({ game: 'the-long-ebb', version: 2, runs: [MARK] }), /newer version/);
    for (const version of [undefined, null, 0, -1, 0.5, 1.5, '1', '2', [1], true])
      refused(file({ version }));
  });

  it('a file that is cut off, at every place', () => {
    const text = file().trimEnd();
    for (let n = 1; n < text.length; n += 7) refused(text.slice(0, n), /damaged/, `cut at ${n}`);
    refused(text.slice(1), /damaged/);
    const short = file({}, early());
    refused(short + short, /damaged/);
    refused(text + ',', /damaged/);
  });

  it('what is far too big, before it is looked at', () => {
    const parse = JSON.parse;
    let parsed = 0;
    JSON.parse = (...args) => (parsed++, parse(...args));
    try {
      for (const text of [
        '['.repeat(50_000_000),
        ' '.repeat(50_000_000),
        '{"a":'.repeat(1_000_000),
        'x'.repeat(MAX_SIZE + 1),
      ])
        refused(text, /much bigger/);
    } finally {
      JSON.parse = parse;
    }
    assert.equal(parsed, 0);
  });

  it('deep nesting', () => {
    const n = Math.floor(MAX_SIZE / 2) - 1;
    refused('['.repeat(n), /damaged/);
    refused('['.repeat(n) + ']'.repeat(n), /not a saved game/);
    const deep = Math.floor((MAX_SIZE - file({}, early()).length) / 8);
    refused(
      file({}, early()).replace('"rooms": [', `"rooms": [${'['.repeat(deep)}${']'.repeat(deep)},`),
    );
    refused(
      file({}, early()).replace(
        '"played": 90000',
        `"played": ${'{"a":'.repeat(deep)}1${'}'.repeat(deep)}`,
      ),
    );
  });

  it('a field too many or too few', () => {
    for (const name of Object.keys(newRun()))
      refused(file({ [name]: undefined }), /missing/, `without ${name}`);
    for (const name of [
      'extra',
      MARK,
      'toString',
      'constructor',
      'prototype',
      'hasOwnProperty',
      'Rooms',
      'rооms',
      'rooms ',
      '',
    ])
      refused(file({ [name]: 1 }), /does not belong/, `with ${name}`);
  });

  it('names that mean something to JavaScript', () => {
    const start = (text: string) => file({}, early()).replace('{', '{' + text + ',');
    refused(start('"__proto__": {"helped": true}'), /does not belong/);
    refused(start('"__proto__": null'), /does not belong/);
    refused(start('"constructor": {"prototype": {"polluted": 1}}'), /does not belong/);
    // a field from a prototype is no field
    refused(file({ helped: undefined }).replace('{', '{"__proto__": {"helped": true},'));
    for (const name of ['mooring', 'rooms', 'flasks', 'opened'])
      for (const id of ['__proto__', 'constructor', 'toString', 'length'])
        refused(
          file({ [name]: name === 'mooring' ? id : [START, id] }),
          undefined,
          `${name}: ${id}`,
        );
    assert.equal(({} as any).polluted, undefined);
    assert.equal(({} as any).helped, undefined);
  });

  it('values of another kind', () => {
    const wrong = [null, 'true', 0, 1, '', [], {}, MARK, ['berth'], [[]]];
    for (const name of ['hooks', 'squall', 'keeper', 'helped'])
      for (const v of wrong) refused(file({ [name]: v }), undefined, `${name}: ${v}`);
    for (const name of ['played', 'falls', 'finished'])
      for (const v of [null, '5', true, [], [5], {}, 0.5, -1, 1e15, 2 ** 53, -1e300])
        refused(file({ [name]: v }), undefined, `${name}: ${v}`);
    for (const name of ['flasks', 'floats', 'letters', 'opened', 'rooms'])
      for (const v of [null, 'berth', { 0: 'berth', length: 1 }, 5, true])
        refused(file({ [name]: v }), undefined, `${name}: ${v}`);
    for (const v of [null, 5, true, [START], { id: START }, ''])
      refused(file({ mooring: v }), undefined, `mooring: ${v}`);
  });

  it('numbers JSON or the game cannot have', () => {
    const played = (n: string) => file({}, early()).replace('"played": 90000', `"played": ${n}`);
    for (const n of [
      'NaN',
      'Infinity',
      '-Infinity',
      '0x10',
      '1_000',
      '01',
      '+1',
      '.5',
      'undefined',
    ])
      refused(played(n), /damaged/, n);
    for (const n of ['1e999', '-1e999', '1e-3', '-1', '9007199254740993', '1e400'])
      refused(played(n), /time/, n);
    // harmless other ways to write a number
    assert.equal(importRun(played('9e4')).played, 90000);
    assert.equal(importRun(played('90000.0')).played, 90000);
    const zero = importRun(file({}, early()).replace('"finished": 0', '"finished": -0'));
    assert.ok(Object.is(zero.finished, 0), 'no minus zero');
    assert.equal(exportRun(zero), exportRun(early()));
  });

  it('lists with what does not exist, twice, or without end', () => {
    for (const name of ['flasks', 'floats', 'letters', 'opened', 'rooms'] as const) {
      const list = full()[name];
      refused(file({ [name]: [...list, 'nowhere/float1'] }), /does not have/, name);
      refused(file({ [name]: [...list, MARK] }), /does not have/, name);
      refused(file({ [name]: [...list, null] }), /does not have/, name);
      refused(file({ [name]: Array(9).fill(0) }), /does not have/, name);
      if (!list.length) continue;
      refused(file({ [name]: [...list, list[0]] }), /twice/, name);
      refused(file({ [name]: [list[0], list[0]] }), /twice/, name);
      refused(file({ [name]: [list[0].toUpperCase(), ...list.slice(1)] }), /does not have/, name);
      refused(file({ [name]: [` ${list[0]}`, ...list.slice(1)] }), /does not have/, name);
      // a Cyrillic letter that looks the same
      refused(
        file({
          [name]: [
            list[0].replace(/[aeo]/, (c) => ({ a: 'а', e: 'е', o: 'о' })[c]!),
            ...list.slice(1),
          ],
        }),
        /does not have/,
        name,
      );
      refused(file({ [name]: [list[0] + '\u200b', ...list.slice(1)] }), /does not have/, name);
    }
    // a thing of one kind is not one of another kind
    if (FINDS.float.length) refused(file({ letters: [FINDS.float[0]] }), /does not have/);
    refused(file({ opened: [FINDS.float[0] ?? FINDS.letter[0]] }), /does not have/);
  });

  it('the same field twice: the last one counts, and is checked like any other', () => {
    const text = file({}, early());
    assert.equal(
      importRun(text.replace('"helped": false', '"helped": false, "helped": true')).helped,
      true,
    );
    refused(
      text.replace('"rooms": [', '"rooms": ["berth"], "rooms": ["nowhere", '),
      /does not have/,
    );
    refused(text.replace('"version": 1', '"version": 1, "version": 2'), /newer version/);
  });
});

describe('what the game can never have', () => {
  const first = ROOMS.find((r) => r.id === START)!;
  const far = ROOMS.find((r) => r.x > first.x + first.w)!;

  it('a light that rests where there is no mooring, or where it never was', () => {
    const without = ROOMS.find((r) => !FINDS.mooring.includes(r.id));
    if (without) refused(file({ mooring: without.id }), /mooring/);
    const other = FINDS.mooring.find((id) => id !== START);
    if (other) refused(file({ mooring: other }, early()), /mooring/);
    refused(file({ mooring: MARK }), /mooring/);
  });

  it('rooms that do not hang together with the first one', () => {
    refused(file({ rooms: [START, far.id] }, early()), /rooms/);
    refused(file({ rooms: WALK.slice(1), mooring: START }), /rooms/);
    refused(file({ rooms: [...WALK].reverse() }), /rooms/);
  });

  it('things and open walls in rooms it never saw', () => {
    for (const [name, ids] of Object.entries({
      flasks: FINDS.flask,
      floats: FINDS.float,
      letters: FINDS.letter,
      opened: BARRIER_IDS,
    })) {
      const id = ids.find((i) => !i.startsWith(START + '/'));
      if (id) refused(file({ [name]: [id] }, early()), /never/, name);
    }
  });

  it('hooks, a squall or an end without having been where they are', () => {
    for (const name of ['hooks', 'squall', 'keeper'])
      refused(file({ [name]: true }, early()), /never/, name);
    if (NETS.length) refused(file({ squall: false }), /net/);
  });

  it('a gate that does not fit its beacons', () => {
    for (const room of ROOMS) {
      const gate = room.barriers.find((b) => b.tile === T.GATE)?.id;
      if (!gate) continue;
      for (const id of [gate, ...room.things.filter((t) => t.kind === 'beacon').map((t) => t.id)])
        refused(file({ opened: full().opened.filter((o) => o !== id) }), /gate/, `without ${id}`);
      refused(file({ opened: [gate] }), /gate/, gate);
    }
  });

  it('an end that is none', () => {
    refused(file({ finished: 60_000 }, early()), /finished/);
    if (KEEPER.length) {
      refused(file({ finished: 3 * HOUR + 1 }), /finished/);
      assert.equal(importRun(file({ finished: 0 })).finished, 0, 'the last scene is still running');
      assert.equal(importRun(file({ finished: 3 * HOUR })).finished, 3 * HOUR);
    }
  });
});

describe('readRun', () => {
  it('is as strict as a file, and copies', () => {
    const run = full();
    const read = readRun(run);
    assert.deepEqual(read, run);
    assert.notEqual(read.rooms, run.rooms);
    for (const v of [
      undefined,
      null,
      5,
      'x',
      [],
      {},
      new Map(),
      () => {},
      { ...run, game: 'the-long-ebb' },
      Object.create(run),
    ])
      assert.throws(() => readRun(v), SaveError);
  });
});

describe('the three slots', () => {
  const store = (): Store => ({
    version: 1,
    runs: [early(), null, full()],
    settings: { sound: true, speed: 0.7, unhurt: true, grace: true },
  });
  const fresh: Store = {
    version: 1,
    runs: [null, null, null],
    settings: { sound: false, speed: 1, unhurt: false, grace: false },
  };

  it('come back as they were', () => {
    assert.deepEqual(readStore(JSON.parse(JSON.stringify(store()))), store());
    assert.deepEqual(readStore(readStore(store())), store());
  });

  it('are new and quiet when there is nothing or only rubbish', () => {
    for (const v of [
      undefined,
      null,
      0,
      'x',
      MARK,
      [],
      {},
      [[[]]],
      NaN,
      true,
      { runs: 5 },
      { runs: 'abc', settings: 'x' },
      { settings: [] },
      { runs: { 0: early() } },
      { version: 1, runs: [5, MARK, []], settings: null },
    ])
      assert.deepEqual(readStore(v), fresh, JSON.stringify(v));
    assert.notEqual(readStore(undefined).runs, readStore(undefined).runs);
  });

  it('never throw, even with a value that bites', () => {
    const bites = new Proxy(
      {},
      {
        get: () => {
          throw new Error('no');
        },
        ownKeys: () => {
          throw new Error('no');
        },
      },
    );
    const { runs } = readStore({ runs: [bites, null, early()], settings: {} });
    assert.equal(isRun(runs[0]), false);
    assert.deepEqual(runs.slice(1), [null, early()]);
  });

  it('keep a time that is no whole number', () => {
    const run = { ...early(), played: 90_000.4, finished: -0 };
    assert.deepEqual(readStore({ runs: [run] }).runs[0], early());
    assert.deepEqual(importRun(exportRun(run)), early(), 'and it can be exported');
  });

  it('keep every good slot next to a broken one', () => {
    for (const bad of [
      { ...early(), played: 'x' },
      { ...early(), rooms: 'x' },
      { ...early(), extra: 1, mooring: undefined },
      { mooring: START },
      {},
    ]) {
      const read = readStore({ ...store(), runs: [early(), bad, full()] });
      assert.deepEqual(read.runs, [early(), { version: 1, kept: bad }, full()]);
      assert.equal(isRun(read.runs[1]), false);
      assert.deepEqual(readStore(read), read, 'and the next save changes nothing in it');
      assert.deepEqual(JSON.parse(exportSlot(read.runs[1]!)), JSON.parse(JSON.stringify(bad)));
    }
    for (const rubbish of ['x', 7, [], { version: 2, kept: 'x' }])
      assert.equal(readStore({ runs: [early(), rubbish] }).runs[1], null);
  });

  it('keep what a newer version saved, as it is', () => {
    const newer = { ...early(), sails: MARK };
    const read = readStore({ ...store(), version: 2, runs: [newer, null, full()] });
    assert.deepEqual(read.runs, [{ version: 2, kept: newer }, null, { version: 2, kept: full() }]);
    assert.deepEqual(readStore(JSON.parse(JSON.stringify(read))), read);
    assert.deepEqual(JSON.parse(exportSlot(read.runs[0]!)), newer);
    assert.deepEqual(read.settings, store().settings);
  });

  it('read a kept slot as soon as they can', () => {
    assert.deepEqual(readStore({ runs: [{ version: 1, kept: early() }] }).runs[0], early());
  });

  it('are always three', () => {
    assert.deepEqual(readStore({ runs: [early()] }).runs, [early(), null, null]);
    assert.deepEqual(readStore({ runs: [null, null, null, early(), early()] }).runs, [
      null,
      null,
      null,
    ]);
  });

  it('take a half-written or strange setting for itself', () => {
    const read = (settings: unknown) => readStore({ ...store(), settings }).settings;
    assert.deepEqual(read({ sound: true }), { ...fresh.settings, sound: true });
    assert.deepEqual(read({ sound: 1, speed: 0.9, unhurt: 'yes', grace: true, more: MARK }), {
      ...fresh.settings,
      grace: true,
    });
    for (const speed of [0, -1, 2, '1', null, 1e999, NaN]) assert.equal(read({ speed }).speed, 1);
    for (const speed of SPEEDS) assert.equal(read({ speed }).speed, speed);
    assert.deepEqual(readStore({ runs: store().runs }).runs, store().runs, 'no settings at all');
  });

  it('are read from an older version as far as they make sense', () => {
    assert.deepEqual(readStore({ ...store(), version: 0 }), store());
    assert.deepEqual(readStore({ runs: store().runs, settings: store().settings }), store());
    assert.deepEqual(readStore({ ...store(), clouds: MARK }), store());
  });

  it('do not lose a run because an update took a room or a thing out of the world', () => {
    const old = {
      ...full(),
      mooring: 'gone',
      rooms: ['gone', ...full().rooms],
      floats: ['gone/float1', ...full().floats],
      opened: [...full().opened, 'gone/net1'],
    };
    assert.deepEqual(readStore({ runs: [old] }).runs[0], { ...full(), mooring: START });
  });

  it('stay as they are when an import fails', () => {
    const freeze = (v: any): any => (
      Object.values(v ?? {}).forEach((x) => typeof x === 'object' && freeze(x)),
      v && Object.freeze(v)
    );
    const kept = freeze(store());
    const before = JSON.stringify(kept);
    refused(file({ rooms: [MARK] }));
    refused('');
    assert.equal(JSON.stringify(kept), before);
    assert.deepEqual(readStore(kept), store());
  });
});

it('the time is written as on a clock', () => {
  for (const [ms, text] of [
    [0, '0:00'],
    [999, '0:00'],
    [61_000, '1:01'],
    [3_599_999, '59:59'],
    [3_600_000, '1:00:00'],
    [36_000_000_000, '10000:00:00'],
    [5_025_000, '1:23:45'],
  ] as const)
    assert.equal(clock(ms), text);
});

describe('a chosen file', () => {
  it('is read when it is small', async () => {
    assert.deepEqual(importRun(await textOf(new Blob([exportRun(full())]))), full());
    assert.deepEqual(
      importRun(await textOf(new Blob(['\ufeff', exportRun(early()).replaceAll('\n', '\r\n')]))),
      early(),
    );
    // UTF-16, as an old editor writes it
    refused(await textOf(new Blob([Buffer.from('\ufeff' + exportRun(early()), 'utf16le')])));
    refused(await textOf(new Blob([new Uint8Array(300).map((_, i) => i)])));
  });

  it('is not even opened when it is big', async () => {
    const big = { size: 50_000_000, text: () => assert.fail('opened') } as unknown as Blob;
    await assert.rejects(
      textOf(big),
      (e) => e instanceof SaveError && /much bigger/.test(e.message),
    );
  });

  it('may be a folder, or gone', async () => {
    const gone = { size: 0, text: () => Promise.reject(new Error(MARK)) } as unknown as Blob;
    await assert.rejects(textOf(gone), (e) => e instanceof SaveError && !e.message.includes(MARK));
  });
});

describe('ten thousand damaged files', () => {
  it('are refused with one of our sentences, or are a game that could be', () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    const letters = '{}[]",:0123456789-+.eEtruefalsn \n\\/абo\u0000\u2028' + 'berthstandlofts';
    const text = file();
    let good = 0;
    for (let i = 0; i < 10_000; i++) {
      let t = text;
      for (let n = 1 + random(3); n; n--) {
        const at = random(t.length);
        const kind = random(4);
        if (kind === 0) t = t.slice(0, at) + letters[random(letters.length)] + t.slice(at + 1);
        else if (kind === 1) t = t.slice(0, at) + t.slice(at + 1 + random(30));
        else if (kind === 2) t = t.slice(0, at) + letters[random(letters.length)] + t.slice(at);
        else t = t.slice(0, at) + t.slice(random(t.length), random(t.length)) + t.slice(at);
      }
      try {
        const run = importRun(t);
        assert.deepEqual(importRun(exportRun(run)), run);
        good++;
      } catch (e) {
        assert.ok(e instanceof SaveError, `${e}\n${t}`);
        said.add((e as Error).message);
      }
    }
    assert.ok(good > 0 && good < 5_000, `${good}`);
    // two dozen sentences for all these texts, so none of them holds something out of a file
    assert.ok(said.size < 25, [...said].join('\n'));
  });
});
