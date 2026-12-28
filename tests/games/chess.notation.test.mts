import assert from 'node:assert/strict';
import { test } from 'node:test';
import { longName, moveNamed, pgn, shortName, spoken } from '../../src/lib/games/chess/notation.ts';
import { Position, START } from '../../src/lib/games/chess/rules.ts';

/** What a move is called in a position, both ways. */
function names(fen: string, move: string) {
  const position = new Position(fen);
  const found = moveNamed(position, move);
  assert.ok(found, `${move} is legal in ${fen}`);
  const both = [shortName(position, found), spoken(position, found)];
  assert.equal(position.fen(), new Position(fen).fen(), 'asking for a name changes nothing');
  return both;
}

test('names of moves', () => {
  for (const [fen, move, short, words] of [
    [START, 'g1f3', 'Nf3', 'knight g1 to f3'],
    [START, 'e2e4', 'e4', 'pawn e2 to e4'],
    [
      'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
      'e4d5',
      'exd5',
      'pawn e4 takes pawn on d5',
    ],
    ['4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', 'e5d6', 'exd6', 'pawn e5 takes pawn on d6 en passant'],
    ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1g1', 'O-O', 'castles kingside'],
    ['r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1', 'e8c8', 'O-O-O', 'castles queenside'],
    ['5k2/8/8/8/8/8/8/4K2R w K - 0 1', 'e1g1', 'O-O+', 'castles kingside, check'],
    [
      '3r4/4P1k1/8/8/8/8/8/4K3 w - - 0 1',
      'e7d8q',
      'exd8=Q',
      'pawn e7 takes rook on d8 and becomes a queen',
    ],
    [
      '8/4P1k1/8/8/8/8/8/4K3 w - - 0 1',
      'e7e8n',
      'e8=N+',
      'pawn e7 to e8 and becomes a knight, check',
    ],
    ['7k/8/6K1/8/8/8/8/R7 w - - 0 1', 'a1a8', 'Ra8#', 'rook a1 to a8, checkmate'],
    // two of a kind that reach the same square: file, rank, both
    ['4k3/8/8/8/8/8/8/R4RK1 w - - 0 1', 'a1d1', 'Rad1', 'rook a1 to d1'],
    ['4k3/8/8/R7/8/8/8/R5K1 w - - 0 1', 'a5a3', 'R5a3', 'rook a5 to a3'],
    ['1k6/8/8/8/4Q2Q/8/8/K6Q w - - 0 1', 'h4e1', 'Qh4e1', 'queen h4 to e1'],
    // the other knight is pinned, so there is nothing to tell apart
    ['4r1k1/8/8/8/8/4N3/8/N3K3 w - - 0 1', 'a1c2', 'Nc2', 'knight a1 to c2'],
  ]) {
    assert.deepEqual(names(fen, move), [short, words]);
  }
});

test('a move named by its squares', () => {
  const position = new Position();
  assert.equal(longName(moveNamed(position, 'e2e4')!), 'e2e4');
  for (const name of ['e2e5', 'e7e5', '', 'e2', 'e2e4q', 'constructor', '__proto__'])
    assert.equal(moveNamed(position, name), undefined, name);
  assert.equal(
    longName(moveNamed(new Position('8/4P1k1/8/8/8/8/8/4K3 w - - 0 1'), 'e7e8r')!),
    'e7e8r',
  );
});

test('PGN: the seven tags, numbered moves, lines under 80 letters', () => {
  const text = pgn(['f3', 'e5', 'g4', 'Qh4#'], {
    white: 'You',
    black: 'Delta bot, level 2',
    started: new Date(2026, 0, 5, 12).getTime(),
    result: '0-1',
  });
  assert.equal(
    text,
    `[Event "Casual game"]
[Site "Delta"]
[Date "2026.01.05"]
[Round "-"]
[White "You"]
[Black "Delta bot, level 2"]
[Result "0-1"]

1. f3 e5 2. g4 Qh4# 0-1
`,
  );
  const long = pgn(Array(160).fill('Nbxd7+'), { white: 'a', black: 'b', started: 0, result: '*' });
  assert.ok(long.split('\n').every((line) => line.length < 80));
  assert.equal(long.split('\n\n')[1].trim().split(/\s+/).length, 160 + 80 + 1);
});
