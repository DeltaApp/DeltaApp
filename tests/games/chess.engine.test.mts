import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate } from '../../src/lib/games/chess/evaluate.ts';
import { JUDGE, LEVELS } from '../../src/lib/games/chess/levels.ts';
import { takesDraw } from '../../src/lib/games/chess/match.ts';
import { longName, moveNamed } from '../../src/lib/games/chess/notation.ts';
import { Position, START, scramble, toOf } from '../../src/lib/games/chess/rules.ts';
import { MATE, Search, type Level } from '../../src/lib/games/chess/search.ts';

/** Numbers from 0 to 1, the same ones for the same seed. */
function numbers(seed: number) {
  return () => (scramble((seed = (seed + 0x3c6ef35f) | 0)) >>> 0) / 2 ** 32;
}

/** A clock that counts positions, so that a busy machine changes nothing: 100 of them in a millisecond. */
function think(position: Position, level: Level, seed = 1, slice = 1000) {
  const search: Search = new Search(
    position,
    level,
    numbers(seed),
    () => (search?.nodes ?? 0) / 100,
  );
  let slices = 1;
  while (!search.step(slice)) slices++;
  return { ...search.answer(), slices };
}

const STRONGEST = LEVELS[LEVELS.length - 1];

/** Positions of random games. */
function* positions(games: number, seed: number) {
  const random = numbers(seed);
  for (let game = 0; game < games; game++) {
    const position = new Position();
    for (let i = 0; i < 160; i++) {
      const moves = position.legal();
      if (!moves.length || position.dead()) break;
      position.make(moves[Math.trunc(random() * moves.length)]);
      yield position;
    }
  }
}

/** The same position with black and white swapped. */
function mirrored(fen: string): string {
  const swap = (text: string) =>
    text.replace(/[a-z]/gi, (letter) =>
      letter === letter.toUpperCase() ? letter.toLowerCase() : letter.toUpperCase(),
    );
  const [rows, turn, rights, passant, ...clock] = fen.split(' ');
  const rank = { 3: '6', 6: '3' }[passant[1]];
  return [
    rows.split('/').reverse().map(swap).join('/'),
    turn === 'w' ? 'b' : 'w',
    rights === '-' ? '-' : swap(rights),
    rank ? passant[0] + rank : '-',
    ...clock,
  ].join(' ');
}

test('a position is worth the same to black as its mirror image to white', () => {
  let count = 0;
  for (const position of positions(120, 3)) {
    assert.equal(
      evaluate(position),
      evaluate(new Position(mirrored(position.fen()))),
      position.fen(),
    );
    count++;
  }
  assert.ok(count > 10000);
});

test('finds mates, the short way', () => {
  for (const [fen, half, first] of [
    ['6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 1, 'd1d8'],
    ['6k1/3r1ppp/8/8/8/8/5PPP/6K1 b - - 0 1', 1, 'd7d1'],
    ['r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1', 1, 'h5f7'],
    ['7k/8/8/8/8/8/R7/1R4K1 w - - 0 1', 3, undefined],
    ['kbK5/pp6/1P6/8/8/8/8/R7 w - - 0 1', 3, 'a1a6'],
    ['8/8/8/8/8/4k3/4p2q/4K3 b - - 0 1', 1, undefined],
  ] as [string, number, string | undefined][]) {
    const answer = think(new Position(fen), STRONGEST);
    assert.equal(answer.score, MATE - half, fen);
    if (first) assert.equal(longName(answer.move), first, fen);
  }
});

test('takes what is free and leaves what is covered', () => {
  const free = new Position('4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1');
  assert.equal(longName(think(free, STRONGEST).move), 'd1d5');
  const covered = new Position('3rk3/8/8/3p4/8/8/8/3QK3 w - - 0 1');
  assert.notEqual(longName(think(covered, STRONGEST).move), 'd1d5');
});

test('mates a bare king with a queen, a rook and two bishops before fifty moves are over', () => {
  for (const fen of [
    '8/8/8/3k4/8/8/8/Q3K3 w - - 0 1',
    '8/8/8/3k4/8/8/8/R3K3 w - - 0 1',
    '8/8/8/3k4/8/8/8/2B1KB2 w - - 0 1',
  ]) {
    const position = new Position(fen);
    while (!position.ending()) position.make(think(position, { ...STRONGEST, limit: 60 }).move);
    assert.equal(position.ending(), 'checkmate', fen);
  }
});

test('no level gives its last piece to a lone king, and from Medium on each of them mates it', () => {
  for (const [i, level] of LEVELS.entries()) {
    for (const piece of ['Q', 'R']) {
      for (let seed = 1; seed <= 5; seed++) {
        const random = numbers(seed * 77);
        const position = new Position(`8/8/8/3k4/8/8/8/${piece}3K3 w - - 0 1`);
        while (!position.ending()) {
          const moves = position.legal();
          position.make(
            position.turn
              ? moves[Math.trunc(random() * moves.length)]
              : think(position, { ...level, limit: 60 }, seed * 1000 + position.made).move,
          );
        }
        const ending = position.ending();
        const game = `${level.name}, ${piece}, ${seed}: ${ending}, ${position.fen()}`;
        if (i < 2) assert.notEqual(ending, 'material', game);
        else assert.equal(ending, 'checkmate', game);
      }
    }
  }
});

test('an offer of a draw is judged by the position, also when only one move is possible', () => {
  // white is in check, has a queen and a rook less and can only go to g2
  const lost = new Position('k7/2q5/8/8/8/8/8/1r5K w - - 0 40');
  assert.equal(lost.legal().length, 1);
  assert.ok(!takesDraw(think(lost, JUDGE).score, lost.full));
  // here the bot is the one that is lost
  const won = new Position('3r3k/R7/1R6/8/8/8/8/3K4 w - - 0 10');
  assert.ok(takesDraw(think(won, JUDGE).score, won.full));
});

test('goes for a draw when it is losing and avoids it when it is winning', () => {
  // the queen gives check for ever, everything else loses
  const lost = new Position('6k1/6p1/8/7Q/8/8/rq4PP/7K w - - 0 1');
  const check = think(lost, STRONGEST);
  assert.deepEqual(
    [longName(check.move), Math.abs(check.score) < 50],
    ['h5e8', true],
    `${check.score}`,
  );

  const winning = new Position('7k/8/8/8/8/8/6R1/K5R1 w - - 0 1');
  for (const move of ['g2g3', 'h8h7', 'g3g2', 'h7h8', 'g2g3', 'h8h7'])
    assert.ok(winning.make(moveNamed(winning, move)!));
  assert.notEqual(longName(think(winning, STRONGEST).move), 'g3g2', 'that would be the third time');
});

test('never thinks longer than its limit, in slices or in one go', () => {
  const fen = 'r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P1B2/2PBPN2/PP1N1PPP/R2QK2R w KQ - 0 8';
  for (const level of [...LEVELS, JUDGE]) {
    for (const slice of [5, 1e9]) {
      const position = new Position(fen);
      const { nodes, move } = think(position, level, 1, slice);
      // it looks at the clock every 256 positions
      assert.ok(nodes <= level.limit * 100 + 256, `${level.name}: ${nodes / 100} ms`);
      assert.ok(position.legal().includes(move));
      assert.equal(position.fen(), fen, 'the position is as before');
    }
  }
});

test('can be left at any moment, and slices lose little', () => {
  const position = new Position();
  const key = [position.lo, position.hi];
  const search: Search = new Search(position, STRONGEST, numbers(1), () => search?.nodes ?? 0);
  for (let i = 0; i < 50; i++) {
    search.step(300);
    assert.deepEqual([position.lo, position.hi, position.made], [...key, 0]);
    assert.ok(position.legal().includes(search.answer().move));
  }
  const fen = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
  const whole = think(new Position(fen), { ...STRONGEST, limit: 4000 }, 1, 1e9);
  const sliced = think(new Position(fen), { ...STRONGEST, limit: 4000 }, 1, 20);
  assert.ok(sliced.slices > 100);
  assert.ok(
    sliced.depth >= whole.depth - 1,
    `depth ${sliced.depth} in slices, ${whole.depth} in one go`,
  );
});

test('every level plays legal moves, also with a single one or none', () => {
  let i = 0;
  for (const position of positions(20, 8)) {
    if (i++ % 100) continue;
    const moves = position.legal();
    for (const level of LEVELS) {
      const { move } = think(position, { ...level, limit: 20 }, i);
      if (moves.length)
        assert.ok(moves.includes(move), `${level.name}: ${longName(move)} in ${position.fen()}`);
      else assert.equal(move, 0);
    }
  }
  assert.equal(
    think(new Position('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'), STRONGEST).move,
    0,
    'stalemate',
  );
  assert.equal(
    longName(think(new Position('k7/8/8/8/8/8/1r6/K7 w - - 0 1'), STRONGEST).move),
    'a1b2',
  );
});

test('the weak levels overlook things like a beginner does, the strong ones don’t', () => {
  // the queen on d5 can be taken by a rook from far away and by nothing else
  const fen = '3k4/ppp2ppp/8/3q4/8/8/PPP2PPP/3RK3 w - - 0 1';
  const missed = LEVELS.map((level) => {
    let count = 0;
    for (let seed = 0; seed < 60; seed++)
      if (
        toOf(think(new Position(fen), { ...level, limit: 20 }, seed).move) !==
        toOf(moveNamed(new Position(fen), 'd1d5')!)
      )
        count++;
    return count;
  });
  assert.ok(missed[0] > 20 && missed[0] < 55, `the first level misses it ${missed[0]} times in 60`);
  assert.ok(missed[1] < missed[0]);
  assert.deepEqual(
    missed.slice(3),
    LEVELS.slice(3).map(() => 0),
  );
  // and it doesn't always play the same
  const first = new Set(
    Array.from(
      { length: 30 },
      (_, seed) => think(new Position(START), { ...LEVELS[0], limit: 20 }, seed).move,
    ),
  );
  assert.ok(first.size > 5);
});
