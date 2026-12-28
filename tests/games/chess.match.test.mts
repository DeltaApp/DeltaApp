import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bot } from '../../src/lib/games/chess/bot.ts';
import { LEVELS } from '../../src/lib/games/chess/levels.ts';
import { Match, read, takesDraw, write } from '../../src/lib/games/chess/match.ts';
import { moveNamed } from '../../src/lib/games/chess/notation.ts';
import { follow, SPRITES, spritePaths, type Figure } from '../../src/lib/games/chess/pieces.ts';
import { nameOf, Position, START } from '../../src/lib/games/chess/rules.ts';
import type { Answer } from '../../src/lib/games/chess/search.ts';

function play(match: Match, moves: string) {
  for (const name of moves.split(' '))
    assert.ok(match.play(moveNamed(match.position, name) ?? 0), name);
  return match;
}
const kept = (match: Match) =>
  JSON.parse(JSON.stringify(write({ level: 'hard', side: 'random', match })));

test('refuses what is not a move and everything after the end', () => {
  const match = new Match('easy', 0);
  assert.equal(match.play(0), false);
  assert.equal(
    match.play(moveNamed(new Position('4k3/8/8/8/8/8/8/R3K3 w - - 0 1'), 'a1a8')!),
    false,
  );
  assert.ok(match.yours);
  play(match, 'f2f3 e7e5 g2g4 d8h4');
  assert.deepEqual(match.result, { how: 'checkmate', winner: 1 });
  assert.deepEqual(match.names, ['f3', 'e5', 'g4', 'Qh4#']);
  assert.equal(match.yours, false);
  assert.equal(match.play(moveNamed(new Position(START), 'e2e4')!), false);
});

test('takes back to before the own last move, also when the bot thinks or the game is over', () => {
  const white = play(new Match('easy', 0), 'e2e4');
  white.takeBack();
  assert.equal(white.position.fen(), START);
  assert.equal(white.canTakeBack, false);
  white.takeBack();
  assert.equal(white.position.fen(), START);

  play(white, 'f2f3 e7e5 g2g4 d8h4').takeBack();
  assert.equal(white.result, undefined);
  assert.deepEqual(white.names, ['f3', 'e5']);
  assert.ok(white.yours && white.helped);

  const black = play(new Match('easy', 1), 'e2e4');
  assert.equal(black.canTakeBack, false, 'only the bot has moved');
  assert.equal(black.count, 0);
  play(black, 'e7e5 g1f3');
  assert.equal(black.count, 1);
  black.takeBack();
  assert.deepEqual(black.names, ['e4']);
});

test('resigning, agreeing on a draw and the third repetition end it', () => {
  const lost = play(new Match('easy', 1), 'e2e4');
  lost.give('resigned');
  assert.deepEqual(lost.result, { how: 'resigned', winner: 0 });
  lost.give('agreed');
  assert.equal(lost.result!.how, 'resigned');

  const drawn = new Match('easy', 0);
  drawn.give('agreed');
  assert.deepEqual(drawn.result, { how: 'agreed', winner: undefined });

  const again = play(new Match('easy', 0), 'g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8');
  assert.deepEqual(again.result, { how: 'repetition', winner: undefined });
});

test('the bot takes a draw when it is behind, or late in an even game', () => {
  assert.ok(takesDraw(300, 5));
  assert.ok(!takesDraw(0, 5));
  assert.ok(takesDraw(0, 40));
  assert.ok(!takesDraw(-200, 40));
});

test('a save brings back the same game, and every ending', () => {
  for (const [moves, given] of [
    ['e2e4 e7e5 g1f3', undefined],
    ['f2f3 e7e5 g2g4 d8h4', undefined],
    ['e2e4', 'resigned'],
    ['e2e4', 'agreed'],
    ['a2a4 b7b5 a4b5 a7a6 b5a6 c8b7 a6b7 g8f6 b7a8q', undefined],
  ] as const) {
    const match = play(new Match('strongest', 1, 1700000000000), moves);
    if (given) match.give(given);
    const back = read(kept(match));
    assert.equal(back.level, 'hard');
    assert.equal(back.side, 'random');
    assert.deepEqual(back.match, match);
  }
  assert.equal(
    read(JSON.parse(JSON.stringify(write({ level: 'easy', side: 'black' })))).match,
    undefined,
  );
});

test('a save that was changed by hand gives defaults, never an error', () => {
  const good = kept(play(new Match('easy', 0, 1700000000000), 'e2e4 e7e5'));
  const fresh = { level: LEVELS[1].id, side: 'white', match: undefined };
  for (const bad of [
    undefined,
    null,
    0,
    'x',
    [],
    {},
    { level: 7, side: {}, match: [] },
    { level: '__proto__', side: 'toString', match: 'x' },
  ]) {
    assert.deepEqual(read(bad), fresh);
  }
  const odd: [string, unknown][] = [
    ['level', 'constructor'],
    ['level', 2],
    ['you', 2],
    ['you', '0'],
    ['you', null],
    ['moves', undefined],
    ['moves', ['e2e4']],
    ['moves', 'e2e5'],
    ['moves', 'e2e4 e7e5 '],
    ['moves', 'e2e4  e7e5'],
    ['moves', 'f2f3 e7e5 g2g4 d8h4 a2a3'],
    ['moves', 'e2e4 '.repeat(100000)],
  ];
  for (const [field, value] of odd) {
    assert.equal(
      read({ ...good, match: { ...good.match, [field]: value } }).match,
      undefined,
      `${field}: ${String(value).slice(0, 20)}`,
    );
  }
  // these can be mended
  for (const started of [NaN, -1, 1e300, '5', null])
    assert.ok(read({ ...good, match: { ...good.match, started } }).match!.started <= Date.now());
  assert.equal(
    read({ ...good, match: { ...good.match, helped: 'no' } }).match!.helped,
    true,
    'no best score from a save that is odd',
  );
  assert.equal(read({ ...good, match: { ...good.match, given: 'won' } }).match!.result, undefined);
});

const QUICK = { name: '', about: '', depth: 64, limit: 200 };
const question = { moves: play(new Match('easy', 0), 'e2e4 e7e5').moves, level: QUICK };

test('without a worker the bot thinks on the page (chess.e2e.mts measures that it stays quick)', async () => {
  const bot = new Bot(() => {
    throw new Error('blocked');
  });
  const answer = await new Promise<Answer>((done) => bot.ask(question, done));
  assert.ok(answer.move && answer.depth > 2);

  let asked = false;
  bot.ask(question, () => (asked = true));
  bot.cancel();
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(asked, false, 'a cancelled question is not answered');
  bot.close();
});

test('a worker is kept between questions, ended when one is dropped, and replaced by the page when it breaks', async () => {
  const made: {
    ended: boolean;
    asked: number;
    onmessage?: (e: unknown) => void;
    onerror?: () => void;
  }[] = [];
  const bot = new Bot(() => {
    const worker = {
      ended: false,
      asked: 0,
      postMessage: () => worker.asked++,
      terminate: () => (worker.ended = true),
    };
    made.push(worker);
    return worker as unknown as Worker;
  });
  const answers: number[] = [];
  bot.ask(question, ({ move }) => answers.push(move));
  made[0].onmessage!({ data: { move: 1 } });
  bot.ask(question, ({ move }) => answers.push(move));
  assert.equal(made.length, 1);
  assert.equal(made[0].asked, 2);

  bot.cancel();
  assert.ok(made[0].ended);
  const answer = new Promise<Answer>((done) => bot.ask(question, done));
  assert.equal(made.length, 2);
  made[1].onerror!();
  assert.ok(made[1].ended);
  assert.ok((await answer).move);
  assert.deepEqual(answers, [1]);
  bot.close();
});

test('a figure on the screen stays the same one wherever it goes', () => {
  const position = new Position();
  let figures = follow([], position);
  assert.equal(figures.length, 32);
  const at = (list: Figure[], square: string) =>
    list.find((figure) => nameOf(figure.square) === square)?.id;
  const go = (name: string) => {
    position.make(moveNamed(position, name)!);
    const next = follow(figures, position);
    assert.equal(new Set(next.map(({ id }) => id)).size, next.length);
    const before = figures;
    figures = next;
    return before;
  };
  let before = figures;
  for (const [name, from, to] of [
    ['a2a4', 'a2', 'a4'],
    ['b7b5', 'b7', 'b5'],
    ['a4b5', 'a4', 'b5'],
    ['a7a6', 'a7', 'a6'],
    ['b5a6', 'b5', 'a6'],
    ['c8b7', 'c8', 'b7'],
    ['a6b7', 'a6', 'b7'],
    ['g8f6', 'g8', 'f6'],
    ['b7a8q', 'b7', 'a8'],
  ]) {
    before = go(name);
    assert.equal(at(figures, to), at(before, from), name);
  }
  position.unmake();
  const back = follow(figures, position);
  assert.equal(at(back, 'b7'), at(figures, 'a8'), 'the queen is the pawn again');
  assert.equal(back.length, figures.length + 1, 'and what it took is there');
});

test('two moves taken back at once: what was taken is there again, and the piece that took it goes back', () => {
  const position = new Position('4k3/8/2n5/8/3P4/8/8/3QK3 b - - 0 1');
  const before = follow([], position);
  let figures = before;
  for (const name of ['c6d4', 'd1d4']) {
    position.make(moveNamed(position, name)!);
    figures = follow(figures, position);
  }
  const queen = figures.find(({ square }) => nameOf(square) === 'd4')!;
  assert.equal(queen.id, before.find(({ square }) => nameOf(square) === 'd1')!.id);
  position.unmake();
  position.unmake();
  assert.equal(
    follow(figures, position).find(({ square }) => nameOf(square) === 'd1')!.id,
    queen.id,
  );
});

test('every piece is drawn in 16 x 16 pixels, nothing outside', () => {
  for (const sprite of SPRITES.slice(1)) {
    assert.equal(sprite.length, 16);
    for (const row of sprite) assert.match(row, /^[.#ox]{16}$/);
  }
  for (const { d } of spritePaths(6)) assert.match(d, /^(M\d+ \d+h\d+v1h-\d+z)+$/);
});
