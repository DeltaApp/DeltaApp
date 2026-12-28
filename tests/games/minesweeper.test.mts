// run: npx tsx --test tests/games/minesweeper.test.mts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COVERED,
  FLAG,
  MAX_HEIGHT,
  MAX_WIDTH,
  MINE,
  OPEN,
  QUESTION,
  SIZES,
  around,
  begin,
  chord,
  maxMines,
  mark,
  minesLeft,
  newGame,
  open,
  pack,
  scatter,
  unpack,
  type Game,
  type Size,
} from '../../src/lib/games/minesweeper/rules.ts';
import { maxSolvable, withoutGuessing } from '../../src/lib/games/minesweeper/solver.ts';
import {
  boardOf,
  DEFAULTS,
  readSave,
  sizeOf,
  validSize,
  writeSave,
} from '../../src/lib/games/minesweeper/save.ts';

/** Random numbers that are the same in every run (mulberry32). */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A game from a drawing: `*` is a mine, anything else is free. */
function drawn(...rows: string[]): Game {
  const mines = [...rows.join('')].flatMap((c, i) => (c === '*' ? i : []));
  return begin(newGame({ width: rows[0].length, height: rows.length, mines: mines.length }), mines);
}

/** What the player sees: a number, `*` for an opened mine, `#` covered, `F` flag, `?` question mark. */
const seen = (g: Game) =>
  Array.from({ length: g.height }, (_, y) =>
    Array.from({ length: g.width }, (_, x) => {
      const i = y * g.width + x;
      if (g.cover[i] === OPEN) return g.ground![i] === MINE ? '*' : g.ground![i];
      return { [COVERED]: '#', [FLAG]: 'F', [QUESTION]: '?' }[g.cover[i]];
    }).join(''),
  );

/** The neighbours the slow way, to check `around` with. */
const touching = ({ width, height }: Size, i: number) =>
  Array.from({ length: width * height }, (_, j) => j).filter(
    (j) =>
      j !== i &&
      Math.abs((j % width) - (i % width)) <= 1 &&
      Math.abs(Math.floor(j / width) - Math.floor(i / width)) <= 1,
  );

test('the classic sizes', () => {
  assert.deepEqual(SIZES, {
    beginner: { width: 9, height: 9, mines: 10 },
    intermediate: { width: 16, height: 16, mines: 40 },
    expert: { width: 30, height: 16, mines: 99 },
  });
});

test('neighbours stop at the edges', () => {
  for (const size of [
    { width: 5, height: 7, mines: 1 },
    { width: 9, height: 5, mines: 1 },
  ])
    for (let i = 0; i < size.width * size.height; i++)
      assert.deepEqual(around(size, i), touching(size, i));
});

test('the numbers count the mines around a cell', () => {
  const size = { width: 12, height: 9, mines: 40 };
  const ground = begin(newGame(size), scatter(size, 0, seeded(3))).ground!;
  ground.forEach((n, i) => {
    if (n !== MINE) assert.equal(n, touching(size, i).filter((j) => ground[j] === MINE).length);
  });
});

test('the first cell opens an area, wherever it is and however full the board', () => {
  const full = { width: 5, height: 5, mines: maxMines(5, 5) };
  for (const size of [...Object.values(SIZES), full])
    for (let first = 0; first < size.width * size.height; first++) {
      const mines = scatter(size, first, seeded(first));
      assert.equal(new Set(mines).size, size.mines);
      const game = open(begin(newGame(size), mines), first);
      assert.notEqual(game.status, 'lost');
      for (const i of [first, ...around(size, first)]) assert.equal(game.cover[i], OPEN);
    }
});

test('mines end up everywhere equally often', () => {
  const size = { width: 6, height: 5, mines: 7 };
  const random = seeded(1);
  const hits = new Array(30).fill(0);
  for (let n = 0; n < 6000; n++) for (const i of scatter(size, 0, random)) hits[i]++;
  assert.deepEqual(
    [0, 1, 6, 7].map((i) => hits[i]),
    [0, 0, 0, 0],
    'never on or around the first cell',
  );
  for (const n of hits.filter(Boolean))
    assert.ok(Math.abs(n / 6000 - 7 / 26) < 0.03, `${n} of 6000`);
});

test('an empty cell opens its surroundings up to the numbers', () => {
  const start = drawn('..*..', '..*..', '..*..', '..*..', '..*..');
  assert.equal(newGame(start).status, 'new');
  const game = open(start, 0);
  assert.equal(game.status, 'running');
  assert.deepEqual(seen(game), ['02###', '03###', '03###', '03###', '02###']);
  assert.deepEqual(seen(start), Array(5).fill('#####'), 'the game before the move is left alone');
  assert.equal(open(game, 0), game, 'an open cell stays as it is');
});

test('opening leaves flags alone and takes question marks', () => {
  let game = drawn('..*..', '..*..', '..*..', '..*..', '..*..');
  game = mark(game, 1, false);
  game = mark(mark(game, 6, true), 6, true);
  assert.deepEqual(seen(game).slice(0, 2), ['#F###', '#?###']);
  assert.equal(open(game, 1), game, 'a flag has to be taken off first');
  assert.deepEqual(seen(open(game, 0)), ['0F###', '03###', '03###', '03###', '02###']);
  assert.deepEqual(seen(open(game, 6)).slice(0, 2), ['#F###', '#3###']);
});

test('the largest board opens in one go', () => {
  const size = { width: 60, height: 40, mines: 1 };
  const game = open(begin(newGame(size), [2399]), 0);
  assert.equal(game.status, 'won');
  assert.equal(game.cover.filter((c) => c === OPEN).length, 2399);
});

test('flags and question marks', () => {
  const start = newGame(SIZES.beginner);
  const cycle = (questions: boolean) => {
    const states = [];
    for (let game = start, n = 0; n < 4; n++)
      states.push((game = mark(game, 5, questions)).cover[5]);
    return states;
  };
  assert.deepEqual(cycle(false), [FLAG, COVERED, FLAG, COVERED]);
  assert.deepEqual(cycle(true), [FLAG, QUESTION, COVERED, FLAG]);
  const asked = mark(mark(start, 5, true), 5, true);
  assert.equal(
    mark(asked, 5, false).cover[5],
    COVERED,
    'a question mark that is left when the option is switched off',
  );
  assert.equal(minesLeft(start), 10);
  assert.equal(minesLeft(mark(start, 5, false)), 9);
  assert.equal(minesLeft(asked), 10, 'only flags count');
  let many = start;
  for (let i = 0; i < 12; i++) many = mark(many, i, false);
  assert.equal(minesLeft(many), -2, 'too many flags show as such');
  const running = open(drawn('..*..', '..*..', '..*..', '..*..', '..*..'), 0);
  assert.equal(mark(running, 0, false), running, 'an open cell takes no flag');
});

test('chording opens the rest around a number that has its flags', () => {
  const start = open(drawn('*....', '.....', '.....', '....*', '.....'), 6);
  assert.deepEqual(seen(start)[1], '#1###');
  assert.equal(chord(start, 6), start, 'no flag yet');
  assert.equal(chord(start, 7), start, 'a covered cell has no number');
  const flagged = mark(start, 0, false);
  const game = chord(flagged, 6);
  assert.equal(game.status, 'running');
  assert.deepEqual(seen(game), ['F1000', '11000', '00011', '0001#', '0001#']);
  assert.equal(chord(game, 4), game, 'nothing to do around an empty cell');
  assert.equal(chord(game, 6), game, 'nothing left to open');
  assert.equal(chord(mark(flagged, 1, false), 6).cover[2], COVERED, 'one flag too many');
});

test('chording next to a wrong flag loses', () => {
  const start = open(drawn('*....', '.....', '.....', '....*', '.....'), 6);
  const game = chord(mark(start, 1, false), 6);
  assert.equal(game.status, 'lost');
  assert.equal(game.cover[0], OPEN, 'the mine that was hit');
  assert.equal(game.cover[1], FLAG);
  assert.equal(game.cover[19], COVERED, 'the other mine was not');
});

test('a chord can win', () => {
  const start = open(drawn('*....', '.....', '.....', '.....', '.....'), 6);
  const game = chord(mark(start, 0, false), 6);
  assert.equal(game.status, 'won');
});

test('winning flags what is left, and nothing moves after the end', () => {
  const start = open(drawn('..*..', '..*..', '..*..', '..*..', '..*..'), 0);
  const won = open(start, 4);
  assert.equal(won.status, 'won');
  assert.deepEqual(seen(won), ['02F20', '03F30', '03F30', '03F30', '02F20']);
  assert.equal(minesLeft(won), 0);
  const lost = open(start, 2);
  assert.equal(lost.status, 'lost');
  assert.equal(lost.cover[7], COVERED);
  for (const over of [won, lost])
    for (let i = 0; i < 25; i++) {
      assert.equal(open(over, i), over);
      assert.equal(chord(over, i), over);
      assert.equal(mark(over, i, true), over);
    }
});

test('a running game is saved and comes back as it was', () => {
  let game = drawn('..*..', '..*..', '..*..', '..*..', '..*..');
  game = mark(mark(mark(open(game, 0), 2, true), 7, true), 7, true);
  assert.deepEqual(seen(game).slice(0, 2), ['02F##', '03?##']);
  const back = unpack(JSON.parse(JSON.stringify(pack(game))))!;
  assert.deepEqual(back, game);
  assert.equal(open(back, 4).status, 'won', 'and goes on');
  for (const size of [...Object.values(SIZES), { width: 60, height: 40, mines: 500 }]) {
    const first = 3;
    const big = open(begin(newGame(size), scatter(size, first, seeded(8))), first);
    if (big.status === 'running')
      assert.deepEqual(unpack(JSON.parse(JSON.stringify(pack(big)))), big);
  }
});

test('a save that was edited gives no win and no crash', () => {
  const game = open(drawn('..*..', '..*..', '..*..', '..*..', '..*..'), 0);
  const good = JSON.parse(JSON.stringify(pack(game)));
  assert.ok(unpack(good));
  for (const [what, won] of [
    ['open', open(game, 4)],
    ['lost', open(game, 2)],
    ['new', newGame(SIZES.beginner)],
  ] as const)
    assert.equal(
      unpack(JSON.parse(JSON.stringify(pack(won)))),
      undefined,
      `a game that is not running (${what})`,
    );

  for (const bad of [
    undefined,
    null,
    0,
    7,
    NaN,
    '',
    'x',
    true,
    [],
    [1],
    {},
    () => {},
    new Map(),
    good.cells,
  ])
    assert.equal(unpack(bad), undefined);
  for (const width of [
    undefined,
    null,
    0,
    -5,
    4,
    61,
    5.5,
    '5',
    NaN,
    Infinity,
    1e9,
    [5],
    { valueOf: () => 5 },
  ])
    for (const edited of [
      { ...good, width },
      { ...good, width, height: 5 },
      { width, height: width, cells: good.cells },
    ])
      if (width !== 5) assert.equal(unpack(edited), undefined, `width ${String(width)}`);
  for (const cells of [
    undefined,
    null,
    5,
    [],
    '',
    good.cells.slice(1),
    good.cells + '0',
    good.cells.replace(/./, 'x'),
    good.cells.replace(/./, '٣'),
    good.cells.replace(/./, '9'),
    '0'.repeat(25),
    '1'.repeat(25),
    '2'.repeat(25),
    [...good.cells],
    { length: 25 },
    '0'.repeat(1e6),
  ])
    assert.equal(unpack({ ...good, cells }), undefined, `cells ${String(cells).slice(0, 30)}`);
  // a size other than the one it was saved with
  assert.equal(unpack({ ...good, width: 9, height: 9 }), undefined);

  // anything the check lets through is a game that still has to be won
  const random = seeded(5);
  const letters = '0123456789ab';
  let taken = 0;
  for (let n = 0; n < 5000; n++) {
    const cells = Array.from(
      { length: 25 },
      () => letters[Math.floor(random() * (n % 3 ? 8 : 12))],
    ).join('');
    const back = unpack({ width: 5, height: 5, cells });
    if (!back) continue;
    taken++;
    assert.equal(back.status, 'running');
    assert.ok(back.mines > 0);
    for (let i = 0; i < 25; i++)
      for (const move of [open(back, i), chord(back, i), mark(back, i, true)])
        assert.ok(seen(move).length);
  }
  assert.ok(taken > 0);
});

/**
 * The covered cells that are free for certain, from nothing but the open numbers and the mine counter: for each cell beside
 * a number it looks for an arrangement of mines with a mine right there. Another way than the solver's, and it finds
 * everything the numbers say.
 */
function surelyFree(game: Game): number[] {
  const covered = [...game.cover.keys()].filter((i) => game.cover[i] !== OPEN);
  const numbers = [...game.cover.keys()]
    .filter((i) => game.cover[i] === OPEN)
    .map((i) => ({
      cells: around(game, i).filter((j) => game.cover[j] !== OPEN),
      mines: game.ground![i],
    }))
    .filter((n) => n.cells.length);
  const beside = new Map<number, typeof numbers>();
  for (const n of numbers) for (const i of n.cells) beside.set(i, [...(beside.get(i) ?? []), n]);

  function fits(mines: Map<number, boolean>, i: number, mine: boolean): boolean {
    mines = new Map(mines).set(i, mine);
    const todo = [...beside.get(i)!];
    for (let n = todo.pop(); n; n = todo.pop()) {
      const open = n.cells.filter((j) => !mines.has(j));
      const rest = n.mines - n.cells.filter((j) => mines.get(j)).length;
      if (rest < 0 || rest > open.length) return false;
      if (open.length && (rest === 0 || rest === open.length))
        for (const j of open) {
          mines.set(j, rest > 0);
          todo.push(...beside.get(j)!);
        }
    }
    // go on where something was decided; numbers nothing touched yet are fine as they really are
    const next = numbers.find(
      (n) => n.cells.some((j) => mines.has(j)) && n.cells.some((j) => !mines.has(j)),
    );
    if (!next) return true;
    const j = next.cells.find((c) => !mines.has(c))!;
    const really = game.ground![j] === MINE;
    return fits(mines, j, really) || fits(mines, j, !really);
  }
  const mines = [...beside.keys()].filter((i) => !fits(new Map(), i, false));
  // every mine is found: the counter says that the rest is free
  if (mines.length === game.mines) return covered.filter((i) => !mines.includes(i));
  return [...beside.keys()].filter((i) => !fits(new Map(), i, true));
}

/** Clears a board without ever taking a chance, as far as that goes. */
function clearedByLogic(size: Size, mines: number[], first: number) {
  let game = open(begin(newGame(size), mines), first);
  for (let free = [-1]; game.status === 'running' && free.length;) {
    free = surelyFree(game);
    for (const i of free) game = open(game, i);
  }
  assert.notEqual(game.status, 'lost', 'the checker itself is wrong');
  return game.status === 'won';
}

test('a board without guessing can be cleared by logic, a random one mostly not', () => {
  const dense = { width: 14, height: 14, mines: maxSolvable(14, 14) };
  // the number of boards: the checker is slow on large ones
  const sizes: [Size, number][] = [
    [SIZES.beginner, 20],
    [SIZES.intermediate, 8],
    [SIZES.expert, 2],
    [{ width: 5, height: 5, mines: maxSolvable(5, 5) }, 40],
    [{ width: 12, height: 5, mines: maxSolvable(12, 5) }, 20],
    [dense, 4],
  ];
  for (const [size, boards] of sizes)
    for (let n = 0; n < boards; n++) {
      const random = seeded(n);
      const first = Math.floor(random() * size.width * size.height);
      const mines = withoutGuessing(size, first, random);
      assert.ok(mines, 'found in time');
      assert.equal(new Set(mines).size, size.mines, 'all the mines are there');
      assert.ok(clearedByLogic(size, mines, first), `${size.width}x${size.height} board ${n}`);
    }
  const lucky = Array.from({ length: 10 }, (_, n) =>
    clearedByLogic(dense, scatter(dense, 100, seeded(n)), 100),
  );
  assert.ok(lucky.filter(Boolean).length < 5, 'or this test would prove nothing');
});

test('a board without guessing is there in under 100 ms, whatever the size', () => {
  const largest = {
    width: MAX_WIDTH,
    height: MAX_HEIGHT,
    mines: maxSolvable(MAX_WIDTH, MAX_HEIGHT),
  };
  for (const size of [...Object.values(SIZES), largest]) {
    // the time of the middle one, and not every one has to be found: this machine may be busy with something else
    let found = 0;
    const times = Array.from({ length: 15 }, (_, n) => {
      const start = performance.now();
      if (withoutGuessing(size, n * 5, seeded(n))) found++;
      return performance.now() - start;
    }).sort((a, b) => a - b);
    assert.ok(
      found > 10 && times[7] < 50,
      `${size.width}x${size.height}: ${found} of 15, ${times[7].toFixed(1)} ms`,
    );
  }
  // a board that cannot be had: it gives up in time and says so (the best of a few tries, as other programs run too)
  const times = Array.from({ length: 4 }, () => {
    const start = performance.now();
    assert.equal(withoutGuessing({ ...largest, mines: 1500 }, 0), undefined);
    return performance.now() - start;
  });
  assert.ok(Math.min(...times) < 100, `gave up after ${times.map((t) => t.toFixed(0))} ms`);
});

test('the settings and a running game come back from a save, a finished game does not', () => {
  const settings = {
    size: 'own',
    own: { width: 5, height: 6, mines: 3 },
    questions: true,
    noGuess: false,
  } as const;
  const game = open(drawn('*....', '.....', '.....', '..*..', '.....', '....*'), 4);
  const text = (g: Game, lucky = false) =>
    JSON.parse(JSON.stringify(writeSave(settings, 1234.5, g, lucky)));
  assert.deepEqual(readSave(text(game)), { ...settings, ms: 1235, lucky: false, game });
  assert.equal(
    readSave(text(game, true)).lucky,
    true,
    'a board that may need a guess still says so',
  );
  assert.deepEqual(readSave(text({ ...game, status: 'won' }, true)), {
    ...settings,
    ms: 0,
    lucky: false,
    game: undefined,
  });
  assert.deepEqual(readSave(text(newGame(settings.own))), {
    ...settings,
    ms: 0,
    lucky: false,
    game: undefined,
  });
});

test('a save is believed field by field', () => {
  const fresh = { ...DEFAULTS, ms: 0, lucky: false, game: undefined };
  for (const bad of [
    undefined,
    null,
    0,
    'x',
    [],
    {},
    { size: 'toString', own: 5, questions: 1, noGuess: 'no', ms: 1, game: 'x' },
  ])
    assert.deepEqual(readSave(bad), fresh);
  for (const size of [
    { width: 4, height: 9, mines: 5 },
    { width: 61, height: 9, mines: 5 },
    { width: 9, height: 41, mines: 5 },
    { width: 9, height: 9, mines: 0 },
    { width: 9, height: 9, mines: 73 },
    { width: 9.5, height: 9, mines: 5 },
    { width: '9', height: 9, mines: 5 },
    null,
  ])
    assert.equal(validSize(size), undefined, JSON.stringify(size));
  assert.deepEqual(validSize({ width: 60, height: 40, mines: 2391, more: 1 }), {
    width: 60,
    height: 40,
    mines: 2391,
  });
  const game = pack(open(drawn('*....', '.....', '.....', '..*..', '.....'), 4));
  for (const ms of [-1, NaN, Infinity, '5', 1.5, null, undefined])
    assert.equal(readSave({ ms, game }).game, undefined, String(ms));
});

test('best times belong to the board itself, whatever the settings say', () => {
  assert.equal(boardOf(newGame(SIZES.expert)), 'expert');
  assert.equal(boardOf({ width: 9, height: 9, mines: 9 }), undefined);
  assert.deepEqual(sizeOf(DEFAULTS), SIZES.beginner);
  assert.equal(sizeOf({ ...DEFAULTS, size: 'own' }), DEFAULTS.own);
});
