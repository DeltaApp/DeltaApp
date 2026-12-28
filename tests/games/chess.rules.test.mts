import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  Position,
  START,
  fromOf,
  nameOf,
  promotionOf,
  toOf,
} from '../../src/lib/games/chess/rules.ts';

/** How many ways there are to play `depth` half moves: the numbers for these positions are known from many other programs. */
function perft(position: Position, depth: number, moves = new Int32Array(256 * depth)): number {
  const at = (depth - 1) * 256;
  let count = 0;
  for (let i = at, end = position.generate(moves, at); i < end; i++) {
    if (!position.make(moves[i])) continue;
    count += depth > 1 ? perft(position, depth - 1, moves) : 1;
    position.unmake();
  }
  return count;
}

const KIWIPETE = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';

for (const [name, fen, counts] of [
  ['start position', START, [20, 400, 8902, 197281, 4865609]],
  ['Kiwipete', KIWIPETE, [48, 2039, 97862, 4085603]],
  [
    'rook endgame with en passant pins',
    '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    [14, 191, 2812, 43238, 674624],
  ],
  [
    'promotions and checks',
    'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
    [6, 264, 9467, 422333],
  ],
  [
    'promotions and checks, mirrored',
    'r2q1rk1/pP1p2pp/Q4n2/bbp1p3/Np6/1B3NBn/pPPP1PPP/R3K2R b KQ - 0 1',
    [6, 264, 9467, 422333],
  ],
  [
    'pawn on the seventh',
    'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
    [44, 1486, 62379, 2103487],
  ],
  [
    'open middlegame',
    'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
    [46, 2079, 89890, 3894594],
  ],
  ['en passant would open the king', '3k4/3p4/8/K1P4r/8/8/8/8 b - - 0 1', [, , , , , 1134888]],
  ['en passant would open a diagonal', '8/8/4k3/8/2p5/8/B2P2K1/8 w - - 0 1', [, , , , , 1015133]],
  ['en passant gives check', '8/8/1k6/2b5/2pP4/8/5K2/8 b - d3 0 1', [, , , , , 1440467]],
  ['castling short gives check', '5k2/8/8/8/8/8/8/4K2R w K - 0 1', [, , , , , 661072]],
  ['castling long gives check', '3k4/8/8/8/8/8/8/R3K3 w Q - 0 1', [, , , , , 803711]],
  ['rights lost by a taken rook', 'r3k2r/1b4bq/8/8/8/8/7B/R3K2R w KQkq - 0 1', [, , , 1274206]],
  ['castling through check', 'r3k2r/8/3Q4/8/8/5q2/8/R3K2R b KQkq - 0 1', [, , , 1720476]],
  ['promotion out of check', '2K2r2/4P3/8/8/8/8/8/3k4 w - - 0 1', [, , , , , 3821001]],
  ['discovered check', '8/8/1P2K3/8/2n5/1q6/8/5k2 b - - 0 1', [, , , , 1004658]],
  ['promotion gives check', '4k3/1P6/8/8/8/8/K7/8 w - - 0 1', [, , , , , 217342]],
  ['underpromotion gives check', '8/P1k5/K7/8/8/8/8/8 w - - 0 1', [, , , , , 92683]],
  ['stalemate of oneself', 'K1k5/8/P7/8/8/8/8/8 w - - 0 1', [, , , , , 2217]],
  ['stalemate and mate', '8/k1P5/8/1K6/8/8/8/8 w - - 0 1', [, , , , , , 567584]],
  ['double check', '8/8/2k5/5q2/5n2/8/5K2/8 b - - 0 1', [, , , 23527]],
] as [string, string, number[]][]) {
  test(`perft: ${name}`, () => {
    const position = new Position(fen);
    counts.forEach((count, i) => assert.equal(perft(position, i + 1), count, `depth ${i + 1}`));
    assert.equal(position.fen(), new Position(fen).fen(), 'everything was taken back');
  });
}

/** Plays moves like `e2e4` or `e7e8q`; each has to be legal. */
function play(position: Position, moves: string): Position {
  for (const text of moves.split(/\s+/).filter(Boolean)) {
    const move = find(position, text);
    assert.ok(move, `${text} is legal in ${position.fen()}`);
    position.make(move);
  }
  return position;
}

const find = (position: Position, text: string) =>
  position
    .legal()
    .find(
      (move) =>
        nameOf(fromOf(move)) + nameOf(toOf(move)) + '  nbrq'[promotionOf(move)].trim() === text,
    );

test('taking back gives exactly the position before, key and piece lists included', () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const seen = new Map<string, string>();
  for (let game = 0; game < 60; game++) {
    const position = new Position(game % 2 ? KIWIPETE : START);
    const before: string[] = [];
    const state = () =>
      JSON.stringify([
        position.fen(),
        position.lo,
        position.hi,
        [...position.squares],
        [...position.counts],
        [...position.kings],
      ]);
    for (let i = 0; i < 160; i++) {
      const moves = position.legal();
      if (!moves.length) break;
      before.push(state());
      assert.ok(position.make(moves[random(moves.length)]));

      const again = new Position(position.fen());
      assert.deepEqual(
        [position.lo, position.hi],
        [again.lo, again.hi],
        `the key grows with the moves: ${position.fen()}`,
      );
      const what = position.fen().split(' ').slice(0, 4).join(' ');
      const key = `${position.lo} ${position.hi}`;
      assert.equal(seen.get(key) ?? what, what, 'one key, one position');
      seen.set(key, what);
    }
    while (before.length) {
      position.unmake();
      assert.equal(state(), before.pop());
    }
  }
  assert.ok(seen.size > 5000);
});

test('checkmate and stalemate', () => {
  assert.equal(play(new Position(), 'f2f3 e7e5 g2g4 d8h4').ending(), 'checkmate');
  assert.equal(play(new Position(), 'e2e4 e7e5 f1c4 b8c6 d1h5 g8f6 h5f7').ending(), 'checkmate');
  assert.equal(new Position('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').ending(), 'stalemate');
  assert.equal(
    new Position('7k/8/8/8/8/8/8/K6R b - - 0 1').ending(),
    undefined,
    'a check with a way out',
  );
});

test('threefold repetition: the third time, with the same rights and captures', () => {
  const shuffle = 'g1f3 g8f6 f3g1 f6g8 ';
  const position = play(new Position(), shuffle);
  assert.equal(position.times(), 2);
  assert.equal(position.ending(), undefined);
  assert.equal(play(position, shuffle).ending(), 'repetition');

  // the first time white could still castle
  const rooks = new Position('4k3/8/8/8/8/8/8/4K2R w K - 0 1');
  play(rooks, 'h1h2 e8e7 h2h1 e7e8 h1h2 e8e7 h2h1 e7e8');
  assert.equal(rooks.times(), 2, 'the start had the right to castle, so it is another position');
  assert.equal(play(rooks, 'h1h2 e8e7 h2h1 e7e8').ending(), 'repetition');

  // after e2e4 black could take on e3 once, later no more
  const pawns = play(new Position('4k3/8/8/8/3p4/8/4P3/4K2R w - - 0 1'), 'e2e4');
  assert.equal(nameOf(pawns.passant), 'e3');
  play(pawns, 'e8e7 h1h2 e7e8 h2h1');
  assert.equal(pawns.times(), 1);

  // the pawn on d4 is pinned to its king, so it never could
  const pinned = play(new Position('8/8/8/8/k2p3R/8/4P3/4K3 w - - 0 1'), 'e2e4');
  assert.equal(pinned.passant, 0);
});

test('fifty moves, but a mate on the last one counts', () => {
  const position = new Position('4k3/8/8/8/8/8/8/R3K3 w - - 98 80');
  assert.equal(play(position, 'a1a2').ending(), undefined);
  assert.equal(play(position, 'e8d8').ending(), 'fifty');
  assert.equal(
    play(new Position('4k3/8/8/8/8/8/P7/R3K3 w - - 99 80'), 'a2a3').ending(),
    undefined,
    'a pawn move starts again',
  );
  assert.equal(play(new Position('7k/8/6K1/8/8/8/8/R7 w - - 99 80'), 'a1a8').ending(), 'checkmate');
});

test('too little left to mate', () => {
  for (const [fen, dead] of [
    ['8/8/4k3/8/8/3K4/8/8', true],
    ['8/8/4k3/8/8/3K1N2/8/8', true],
    ['8/8/4k1b1/8/8/3K4/8/8', true],
    ['8/8/4k1b1/8/8/3K1B2/8/8', true],
    ['8/8/4kb2/8/8/3K1B2/8/8', false],
    ['8/6b1/4k3/8/8/2BK4/8/8', true],
    ['8/6b1/4k3/8/8/2BK1B2/8/8', false],
    ['8/8/4k3/8/8/3K1NN1/8/8', false],
    ['8/8/4k1n1/8/8/3K1N2/8/8', false],
    ['8/8/4k3/8/8/3K4/P7/8', false],
    ['8/8/4k3/8/8/3K4/R7/8', false],
  ] as [string, boolean][]) {
    assert.equal(new Position(`${fen} w - - 0 1`).ending(), dead ? 'material' : undefined, fen);
  }
});

test('castling needs its rights, an empty way and no attacked square on it', () => {
  const can = (fen: string, move: string) => !!find(new Position(fen), move);
  assert.ok(can('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1g1'));
  assert.ok(can('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1', 'e8c8'));
  assert.ok(!can('r3k2r/8/8/8/8/8/8/R3K2R w kq - 0 1', 'e1g1'), 'the right is gone');
  assert.ok(!can('r3k2r/8/8/8/8/8/8/RN2K2R w KQkq - 0 1', 'e1c1'), 'a knight in the way');
  assert.ok(
    can('1r2k3/8/8/8/8/8/8/R3K3 w Q - 0 1', 'e1c1'),
    'only the rook crosses an attacked square',
  );
  assert.ok(
    !can('3rk3/8/8/8/8/8/8/R3K3 w Q - 0 1', 'e1c1'),
    'the king would cross an attacked square',
  );
  assert.ok(!can('4k3/8/8/8/8/8/4r3/R3K2R w KQ - 0 1', 'e1g1'), 'out of check');
  assert.ok(!can('4k3/8/8/8/8/8/8/4K3 w KQ - 0 1', 'e1g1'), 'rights without a rook are ignored');
  assert.ok(
    !find(
      play(new Position('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'), 'h1h2 a8a7 h2h1 a7a8'),
      'e1g1',
    ),
    'the rook has moved',
  );
  assert.equal(
    play(new Position('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'), 'e1c1 e8g8').fen(),
    'r4rk1/8/8/8/8/8/8/2KR3R w - - 2 2',
  );
});

test('en passant only right after the two steps', () => {
  const position = play(new Position(), 'e2e4 a7a6 e4e5 d7d5');
  assert.equal(nameOf(position.passant), 'd6');
  assert.ok(find(position, 'e5d6'));
  const taken = play(new Position(position.fen()), 'e5d6');
  assert.equal(taken.fen(), 'rnbqkbnr/1pp1pppp/p2P4/8/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 3');
  play(position, 'h2h3 h7h6');
  assert.ok(!find(position, 'e5d6'));
});

test('a promotion offers four pieces', () => {
  const moves = new Position('3r4/4P1k1/8/8/8/8/8/4K3 w - - 0 1')
    .legal()
    .filter((move) => promotionOf(move));
  assert.equal(moves.length, 8, 'e8 and the capture on d8, four pieces each');
  assert.equal(
    play(new Position('3r4/4P1k1/8/8/8/8/8/4K3 w - - 0 1'), 'e7d8n').fen(),
    '3N4/6k1/8/8/8/8/8/4K3 b - - 0 1',
  );
});

test('FEN: read and written back, nonsense refused', () => {
  for (const fen of [
    START,
    KIWIPETE,
    'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R b - - 12 34',
    '8/8/1k6/2b5/2pP4/8/5K2/8 b - d3 0 1',
  ]) {
    assert.equal(new Position(fen).fen(), fen);
  }
  for (const fen of [
    '',
    'hello',
    '8/8/8/8/8/8/8/8 w - - 0 1',
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP w KQkq - 0 1',
    'rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQQBNR w KQkq - 0 1',
    'rnbqkbnP/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    '4k3/8/8/8/8/8/8/4RK2 w - - 0 1',
  ]) {
    assert.throws(() => new Position(fen), /FEN/, fen);
  }
});
