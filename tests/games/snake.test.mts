// run: npx tsx --test tests/games/snake.test.mts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BONUS_EVERY,
  BONUS_POINTS,
  BONUS_STEPS,
  DOWN,
  eaten,
  type Edges,
  type Game,
  LEFT,
  newGame,
  next,
  readSave,
  RIGHT,
  score,
  SIZE,
  START,
  step,
  stepMs,
  turn,
  UP,
} from '../../src/lib/games/snake/rules.ts';
import { type Shape, trace } from '../../src/lib/games/snake/shape.ts';

const at = (x: number, y: number) => y * SIZE + x;
/** a game with the pieces where a test wants them */
const set = (o: Partial<Game> = {}, edges: Edges = 'walls'): Game => ({
  ...newGame('normal', edges, 1),
  food: at(15, 15),
  ...o,
});
const steps = (g: Game, n: number) => {
  for (let i = 0; i < n; i++) g = step(g);
  return g;
};
const head = (g: Game) => [g.snake[0] % SIZE, Math.floor(g.snake[0] / SIZE)];

/** what has to be true after every step, whatever happens */
function sound(g: Game) {
  assert.equal(new Set(g.snake).size, g.snake.length, 'the snake is never twice in a cell');
  assert.ok(
    g.snake.every((c) => Number.isInteger(c) && c >= 0 && c < SIZE * SIZE),
    'it stays on the board',
  );
  assert.ok(!g.snake.includes(g.food), 'food is never inside the snake');
  if (g.bonus) {
    assert.ok(!g.snake.includes(g.bonus.cell), 'the bonus is never inside the snake');
    assert.notEqual(g.bonus.cell, g.food);
    assert.ok(g.bonus.left > 0 && g.bonus.left <= BONUS_STEPS);
  }
  assert.equal(score(g), g.snake.length - START + BONUS_POINTS * g.caught);
}

/** A round trip through every cell: to the right along the top row, then up and down through the rest. Never bites itself. */
function tour(cell: number) {
  const [x, y] = [cell % SIZE, Math.floor(cell / SIZE)];
  if (y === 0) return x < SIZE - 1 ? RIGHT : DOWN;
  if (x % 2) return y < SIZE - 1 ? DOWN : LEFT;
  return y > 1 || x === 0 ? UP : LEFT;
}

describe('turning', () => {
  it('goes on straight without a turn', () => {
    const g = newGame('normal', 'walls', 1);
    const [x, y] = head(g);
    assert.deepEqual(head(step(g)), [x + 1, y]);
  });

  it('uses two quick turns in one step one after the other', () => {
    let g = set();
    const [x, y] = head(g);
    g = turn(turn(g, UP), LEFT);
    g = step(g);
    assert.deepEqual(head(g), [x, y - 1]);
    g = step(g);
    assert.deepEqual(head(g), [x - 1, y - 1]);
    assert.equal(g.state, 'playing', 'a tight turn back is no collision');
  });

  it('keeps three turns, and drops what comes on top', () => {
    const g = turn(turn(turn(turn(set(), UP), LEFT), DOWN), RIGHT);
    assert.deepEqual(g.turns, [UP, LEFT, DOWN]);
  });

  it('never turns back into itself', () => {
    let g = set();
    assert.equal(turn(g, LEFT), g, 'the way it came from');
    assert.equal(turn(g, RIGHT), g, 'the way it goes already');
    g = turn(g, UP);
    assert.equal(turn(g, UP), g, 'the turn it already waits for');
  });

  it('takes the last word when a turn is corrected before it is used', () => {
    assert.deepEqual(turn(turn(set(), UP), DOWN).turns, [DOWN]);
    assert.deepEqual(turn(turn(turn(set(), UP), LEFT), RIGHT).turns, [UP, RIGHT]);
  });
});

describe('growing', () => {
  it('gets one longer in the step it eats, and keeps its tail where it was', () => {
    const g = set();
    const [x, y] = head(g);
    const fed = step({ ...g, food: at(x + 1, y) });
    assert.equal(fed.snake.length, g.snake.length + 1);
    assert.equal(fed.snake.at(-1), g.snake.at(-1));
    assert.equal(eaten(fed), 1);
    assert.equal(score(fed), 1);
    assert.notEqual(fed.food, at(x + 1, y), 'there is new food');
    const on = step({ ...fed, food: at(15, 15) });
    assert.equal(on.snake.length, fed.snake.length);
    assert.equal(on.snake.at(-1), fed.snake.at(-2), 'the tail follows again');
  });

  it('gets gently faster, down to a limit, and never faster than the next speed starts', () => {
    const long = (speed: Game['speed'], n: number) =>
      stepMs({ ...set(), speed, snake: Array.from({ length: START + n }, (_, i) => i) });
    for (const speed of ['slow', 'normal', 'fast'] as const) {
      assert.ok(long(speed, 1) < long(speed, 0));
      assert.ok(long(speed, 0) - long(speed, 1) < 3, 'not to be noticed from one to the next');
      assert.ok(long(speed, 200) >= 60);
    }
    assert.ok(long('slow', 250) >= long('normal', 0));
    assert.ok(long('normal', 250) >= long('fast', 0));
  });
});

describe('the bonus', () => {
  /** eats n times, with the food put right in front of it */
  function feed(g: Game, n: number) {
    for (let i = 0; i < n; i++) {
      const cell = next(g.snake[0], tour(g.snake[0]), g.edges);
      g = step(turn({ ...g, bonus: undefined, food: cell }, tour(g.snake[0])));
    }
    return g;
  }
  const start = (): Game => set({ snake: [at(6, 0), at(5, 0), at(4, 0), at(3, 0)] });

  it('comes after every fifth bite', () => {
    let g = start();
    for (let i = 1; i <= 2 * BONUS_EVERY; i++) {
      g = feed(g, 1);
      assert.equal(!!g.bonus, i % BONUS_EVERY === 0, `after ${i}`);
    }
  });

  it('gives its points once, without a longer snake', () => {
    const g = feed(start(), BONUS_EVERY);
    const cell = next(g.snake[0], tour(g.snake[0]), 'walls');
    const caught = step(
      turn({ ...g, food: at(0, 15), bonus: { cell, left: 1 } }, tour(g.snake[0])),
    );
    assert.equal(caught.snake.length, g.snake.length);
    assert.equal(score(caught), BONUS_EVERY + BONUS_POINTS);
    assert.equal(caught.bonus, undefined);
  });

  it('leaves when its time is over, which is long enough to get to any corner', () => {
    assert.ok(BONUS_STEPS >= 2 * (SIZE - 1));
    const g = set({
      snake: [at(4, 0), at(3, 0), at(2, 0), at(1, 0)],
      bonus: { cell: at(9, 9), left: 2 },
    });
    assert.deepEqual(step(g).bonus, { cell: at(9, 9), left: 1 });
    assert.equal(steps(g, 2).bonus, undefined);
  });
});

describe('the end', () => {
  it('stops at a wall for one step, then the game is over', () => {
    const g = set({ snake: [at(15, 5), at(14, 5), at(13, 5), at(12, 5)] });
    const held = step(g);
    assert.equal(held.state, 'held');
    assert.deepEqual(held.snake, g.snake);
    const lost = step(held);
    assert.equal(lost.state, 'lost');
    assert.deepEqual(lost.snake, g.snake);
    assert.equal(step(lost), lost, 'nothing moves any more');
    assert.equal(turn(lost, UP), lost);
  });

  it('can still turn away in that step', () => {
    const held = step(set({ snake: [at(15, 5), at(14, 5), at(13, 5), at(12, 5)] }));
    const saved = step(turn(held, UP));
    assert.equal(saved.state, 'playing');
    assert.deepEqual(head(saved), [15, 4]);
    // also when it was a turn that led there: up into the wall, then the way it went before
    const up = step(turn(set({ snake: [at(6, 0), at(5, 0), at(4, 0), at(3, 0)] }), UP));
    assert.equal(up.state, 'held');
    assert.deepEqual(head(step(turn(up, RIGHT))), [7, 0]);
    assert.equal(step(turn(up, LEFT)).state, 'lost', 'but not back into itself');
  });

  it('ends at every wall', () => {
    const at4 = (cells: [number, number][]) => cells.map(([x, y]) => at(x, y));
    for (const [dir, snake] of [
      [
        UP,
        at4([
          [3, 0],
          [3, 1],
          [3, 2],
          [3, 3],
        ]),
      ],
      [
        RIGHT,
        at4([
          [15, 3],
          [14, 3],
          [13, 3],
          [12, 3],
        ]),
      ],
      [
        DOWN,
        at4([
          [3, 15],
          [3, 14],
          [3, 13],
          [3, 12],
        ]),
      ],
      [
        LEFT,
        at4([
          [0, 3],
          [1, 3],
          [2, 3],
          [3, 3],
        ]),
      ],
    ] as const)
      assert.equal(steps(set({ snake, dir, food: at(9, 9) }), 2).state, 'lost');
  });

  it('comes in on the other side when the edges are open', () => {
    const line = (x: number, y: number, dx: number, dy: number) =>
      [0, 1, 2, 3].map((i) => at((x + i * dx + SIZE) % SIZE, (y + i * dy + SIZE) % SIZE));
    for (const [dir, from, to] of [
      [UP, line(3, 0, 0, 1), [3, 15]],
      [RIGHT, line(15, 3, -1, 0), [0, 3]],
      [DOWN, line(3, 15, 0, -1), [3, 0]],
      [LEFT, line(0, 3, 1, 0), [15, 3]],
    ] as const) {
      const g = step(set({ snake: from, dir, food: at(9, 9) }, 'open'));
      assert.equal(g.state, 'playing');
      assert.deepEqual(head(g), to);
      assert.equal(steps(g, SIZE).state, 'playing', 'all the way around');
    }
  });

  it('ends when it bites itself', () => {
    // heading left, with its body curled round above
    const snake = [at(5, 5), at(6, 5), at(6, 4), at(5, 4), at(4, 4), at(3, 4)];
    const g = step(turn(set({ snake, dir: LEFT }), UP));
    assert.equal(g.state, 'held');
    assert.equal(step(g).state, 'lost');
  });

  it('may move into the cell its tail is leaving', () => {
    // a closed ring of four: the head always goes where the tail was
    const ring = set({ snake: [at(5, 5), at(6, 5), at(6, 4), at(5, 4)], dir: LEFT });
    const g = step(turn(ring, UP));
    assert.equal(g.state, 'playing');
    assert.deepEqual(g.snake, [at(5, 4), at(5, 5), at(6, 5), at(6, 4)]);
    // one cell longer, that cell is not free in time
    const longer = set({ snake: [...ring.snake, at(4, 4)], dir: LEFT });
    assert.equal(step(turn(longer, UP)).state, 'held');
  });

  for (const edges of ['walls', 'open'] as const)
    it(`is won when the board is full (${edges})`, () => {
      let g = newGame('fast', edges, 7);
      let moves = 0;
      while (g.state === 'playing') {
        sound(g);
        const before = g;
        g = step(turn(g, tour(g.snake[0])));
        if (before.snake.length < g.snake.length) assert.equal(g.snake[0], before.food);
        assert.ok(++moves < SIZE ** 4, 'gets there');
      }
      assert.equal(g.state, 'won');
      assert.equal(g.snake.length, SIZE * SIZE);
      assert.equal(new Set(g.snake).size, SIZE * SIZE);
      assert.equal(g.food, -1, 'no food where there is no room');
      assert.equal(g.bonus, undefined);
      assert.ok(g.caught > 0, 'caught a bonus on the way');
      assert.equal(step(g), g);
    });

  it('puts the food where the bonus is when that is the last free cell', () => {
    // the whole tour but two cells: food in front, the bonus behind it
    const cells = [at(0, 0)];
    while (cells.length < SIZE * SIZE)
      cells.push(next(cells.at(-1)!, tour(cells.at(-1)!), 'walls'));
    const [bonus, food, ...snake] = cells.reverse();
    const g = step({
      ...set(),
      snake,
      dir: tour(snake[1]),
      turns: [tour(snake[0])],
      food,
      bonus: { cell: bonus, left: 9 },
    });
    assert.equal(g.food, bonus);
    assert.equal(g.bonus, undefined);
    assert.equal(step(turn(g, tour(g.snake[0]))).state, 'won');
  });
});

describe('chance', () => {
  const play = (seed: number) => {
    let g = newGame('normal', 'open', seed);
    const seen: number[] = [];
    for (let i = 0; i < 2000; i++) {
      g = step(turn(g, tour(g.snake[0])));
      seen.push(g.food, g.bonus?.cell ?? -1);
    }
    return seen;
  };

  it('gives the same game for the same seed, and another one for another seed', () => {
    assert.deepEqual(play(42), play(42));
    assert.notDeepEqual(play(42), play(43));
  });

  it('puts food in every free cell, about as often', () => {
    const count = new Map<number, number>();
    const free = SIZE * SIZE - START;
    for (let seed = 0; seed < free * 40; seed++) {
      const g = newGame('slow', 'walls', seed);
      assert.ok(!g.snake.includes(g.food));
      count.set(g.food, (count.get(g.food) ?? 0) + 1);
    }
    assert.equal(count.size, free);
    assert.ok(Math.min(...count.values()) > 12 && Math.max(...count.values()) < 80);
  });

  it('holds with any keys, on any seed', () => {
    for (let seed = 0; seed < 300; seed++) {
      let g = newGame('normal', seed % 2 ? 'open' : 'walls', seed);
      for (let i = 0; i < 400 && g.state !== 'lost'; i++) {
        // no pattern in it, and the same in every run
        for (let k = (seed * 7 + i * i) % 4; k > 1; k--)
          g = turn(g, ((seed + i * 13 + k * 5) % 4) as Game['dir']);
        g = step(g);
        sound(g);
      }
    }
  });
});

describe('a save', () => {
  /** a game some way in, with a bonus out */
  function running(edges: Edges = 'walls') {
    let g = newGame('fast', edges, 3);
    while (!(g.bonus && g.caught)) g = step(turn(g, tour(g.snake[0])));
    return g;
  }
  const json = (v: unknown) => JSON.parse(JSON.stringify(v));

  it('comes back as it was, for both kinds of edges', () => {
    for (const edges of ['walls', 'open'] as const) {
      const game = running(edges);
      const back = readSave(json({ speed: 'fast', edges, game }));
      assert.deepEqual(back, { speed: 'fast', edges, game: { ...game, turns: [] } });
      assert.deepEqual(step(back.game!), step({ ...game, turns: [] }), 'and goes on the same way');
    }
  });

  it('comes back with the snake half over an open edge', () => {
    const game = set(
      { snake: [at(1, 3), at(0, 3), at(15, 3), at(14, 3), at(14, 2)], food: at(9, 9) },
      'open',
    );
    assert.deepEqual(readSave(json({ speed: 'normal', edges: 'open', game })).game, game);
    assert.equal(
      readSave(json({ speed: 'normal', edges: 'walls', game: { ...game, edges: 'walls' } })).game,
      undefined,
    );
  });

  it('is replaced by the defaults when it is nonsense', () => {
    const fresh = { speed: 'normal', edges: 'walls', game: undefined };
    for (const bad of [
      undefined,
      null,
      0,
      1,
      '',
      'x',
      true,
      [],
      [1],
      {},
      { speed: 7 },
      { speed: 'constructor', edges: '__proto__' },
      { speed: ['slow'], edges: {} },
      { game: 5 },
      { game: [] },
      { game: {} },
    ])
      assert.deepEqual(readSave(bad), fresh, JSON.stringify(bad));
    assert.deepEqual(
      readSave({ speed: 'slow', edges: 'nowhere' }),
      { ...fresh, speed: 'slow' },
      'the good half stays',
    );
  });

  it('drops a running game with anything wrong in it, but keeps the settings', () => {
    const good = json(running());
    const [h, neck, ...rest] = good.snake;
    const bad: Record<string, unknown> = {
      'no snake': { ...good, snake: undefined },
      'snake is text': { ...good, snake: 'abc' },
      'too short': { ...good, snake: good.snake.slice(0, START - 1) },
      'too long': { ...good, snake: Array.from({ length: 1e5 }, (_, i) => i) },
      full: { ...good, snake: Array.from({ length: SIZE * SIZE }, (_, i) => i) },
      gap: { ...good, snake: [h, ...rest] },
      'twice in a cell': { ...good, snake: [h, neck, h, ...rest] },
      'text cell': { ...good, snake: [String(h), neck, ...rest] },
      'half cell': { ...good, snake: [h + 0.5, neck, ...rest] },
      'off the board': { ...good, snake: [-1, neck, ...rest] },
      'null cell': { ...good, snake: [null, neck, ...rest] },
      'no direction': { ...good, dir: undefined },
      'fifth direction': { ...good, dir: 4 },
      'looks the wrong way': { ...good, dir: (good.dir + 2) % 4 },
      'direction as text': { ...good, dir: String(good.dir) },
      'food in the snake': { ...good, food: h },
      'food off the board': { ...good, food: SIZE * SIZE },
      'no food': { ...good, food: null },
      'bonus in the snake': { ...good, bonus: { cell: h, left: 5 } },
      'bonus on the food': { ...good, bonus: { cell: good.food, left: 5 } },
      'bonus for ever': { ...good, bonus: { ...good.bonus, left: 1e9 } },
      'bonus gone': { ...good, bonus: { ...good.bonus, left: 0 } },
      'bonus is a number': { ...good, bonus: 5 },
      'more caught than came': {
        ...good,
        caught: 1 + Math.floor((good.snake.length - START) / BONUS_EVERY),
      },
      'less than none caught': { ...good, caught: -1 },
      'caught as text': { ...good, caught: '1' },
      'no seed': { ...good, seed: undefined },
      'seed is no number': { ...good, seed: 'x' },
      'unknown speed': { ...good, speed: 'warp' },
      'unknown edges': { ...good, edges: 'toString' },
    };
    for (const [what, game] of Object.entries(bad))
      assert.deepEqual(
        readSave({ speed: 'fast', edges: 'open', game }),
        { speed: 'fast', edges: 'open', game: undefined },
        what,
      );
    assert.ok(readSave({ game: good }).game, 'the untouched one is fine');
  });

  it('takes nothing over that is not part of a game', () => {
    const game = readSave(
      json({ game: { ...running(), state: 'won', turns: [9, 'x'], extra: 1 } }),
    ).game!;
    assert.equal(game.state, 'playing');
    assert.deepEqual(game.turns, []);
    assert.ok(!('extra' in game));
  });
});

describe('the drawing', () => {
  /** the points of a line, in cells: where it starts, its corners, where it ends */
  const points = (d: string) =>
    d
      .slice(1)
      .split(/[LQ]/)
      .map((p) => p.trim().split(/[ ,]+/).map(Number));
  const first = (d: string) => points(d)[0];
  const last = (d: string) => points(d).at(-1)!.slice(-2);
  const near = (a: number[], b: number[], what?: string) =>
    a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.002, `${what ?? ''} ${a} is not ${b}`));

  it('slides from cell to cell, head and tail alike', () => {
    const g = set({ snake: [at(5, 5), at(4, 5), at(3, 5), at(2, 5)] });
    const { lines, heads, length } = trace(g, at(1, 5), 0.25);
    assert.equal(lines.length, 1);
    near(heads[0], [4.75, 5.5]);
    near(first(lines[0].d), [1.75, 5.5]);
    near(last(lines[0].d), [4.75, 5.5]);
    assert.ok(Math.abs(length - 3) < 1e-9);
  });

  it('keeps the tail still in the step it grows', () => {
    const g = set({ snake: [at(5, 5), at(4, 5), at(3, 5), at(2, 5), at(1, 5)] });
    for (const t of [0, 0.5, 1]) near(first(trace(g, undefined, t).lines[0].d), [1.5, 5.5]);
  });

  it('runs out on one side and in on the other at an open edge', () => {
    const g = set({ snake: [at(0, 3), at(15, 3), at(14, 3), at(13, 3)] }, 'open');
    const { lines, heads } = trace(g, at(12, 3), 0.25);
    assert.equal(lines.length, 2);
    near(last(lines[0].d), [15.75, 3.5], 'leaves');
    near(first(lines[1].d), [-0.5, 3.5], 'comes in from outside');
    near(last(lines[1].d), [-0.25, 3.5]);
    assert.equal(heads.length, 2, 'the head is on both sides');
    assert.equal(trace(set(), undefined, 1).heads.length, 1);
  });

  it('never jumps: a step ends where the next one starts', () => {
    // the first line is all outside once the tail is through an open edge
    const tail = (s: Shape) =>
      s.lines.map((l) => first(l.d)).find((p) => p.every((v) => v > 0 && v < SIZE))!;
    for (const edges of ['walls', 'open'] as const)
      for (let seed = 0; seed < 40; seed++) {
        let g = newGame('normal', edges, seed);
        let gone: number | undefined;
        for (let i = 0; i < 300; i++) {
          const before = trace(g, gone, 1);
          const old = g;
          // eats all the time, so the snake gets long, and turns without a pattern
          g = step(
            turn(
              { ...g, food: next(g.snake[0], g.dir, edges) },
              ((seed * 3 + i * i) % 4) as Game['dir'],
            ),
          );
          if (g.state !== 'playing') break;
          gone = g.snake.length > old.snake.length ? undefined : old.snake.at(-1);
          const after = trace(g, gone, 0);
          near(last(before.lines.at(-1)!.d), after.heads.at(-1)!, 'head');
          near(tail(before), tail(after), 'tail');
          assert.ok(
            Math.abs(before.length - after.length) < 1e-6,
            `${before.length} ${after.length}`,
          );
          for (const t of [0.2, 0.6])
            assert.ok(
              trace(g, gone, t).lines.every((l) => !/NaN|undefined/.test(l.d) && l.start > -1e-9),
            );
        }
      }
  });

  it('measures the way along the snake across an open edge', () => {
    // three cells before the edge, two behind it, no corners
    const g = set({ snake: [at(1, 3), at(0, 3), at(15, 3), at(14, 3), at(13, 3)] }, 'open');
    const { lines, length } = trace(g, undefined, 1);
    assert.equal(length, 4);
    assert.deepEqual(
      lines.map((l) => l.start),
      [0, 2],
      'the second one starts at the last cell before the edge',
    );
  });
});
