// Shows that each level of the chess bot beats the one below:
//   tsx tests/games/chess.selfplay.mts [games per pair] [processes] [pairs, like 1,2 for 2-1 and 3-2] [positions per ms]
// The clock of the bots counts the positions they look at, 150 for a millisecond unless told otherwise, which is what a slow
// laptop does. So the result doesn't depend on how busy this machine is, and it runs at the lowest priority.
import { spawn } from 'node:child_process';
import { setPriority } from 'node:os';
import { LEVELS } from '../../src/lib/games/chess/levels.ts';
import { Position } from '../../src/lib/games/chess/rules.ts';
import { Search, type Level } from '../../src/lib/games/chess/search.ts';

setPriority(19);
const [, , a = '20', b = '1', pairs = '', perMs = '150', seed] = process.argv;
const PER_MS = Number(perMs);

/** Numbers from 0 to 1, the same ones for the same seed. */
export function numbers(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let n = Math.imul(seed ^ (seed >>> 15), seed | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return ((n ^ (n >>> 14)) >>> 0) / 2 ** 32;
  };
}

function choose(position: Position, level: Level, random: () => number) {
  const search: Search = new Search(position, level, random, () => (search?.nodes ?? 0) / PER_MS);
  while (!search.step(1000));
  return search.answer();
}

/** Six random moves that leave both sides about even. */
function opening(random: () => number): Position {
  for (;;) {
    const position = new Position();
    for (let i = 0; i < 6; i++) {
      const moves = position.legal();
      if (moves.length) position.make(moves[Math.trunc(random() * moves.length)]);
    }
    if (position.ending()) continue;
    if (
      Math.abs(choose(position, { name: '', about: '', depth: 6, limit: 1000 }, random).score) < 80
    )
      return position;
  }
}

/** 1 when the first of the two wins, 0 when it loses, 0.5 for a draw. */
export function game(
  first: Level,
  second: Level,
  position: Position,
  white: boolean,
  random: () => number,
): number {
  for (let i = 0; i < 400; i++) {
    const ending = position.ending();
    if (ending === 'checkmate') return (position.turn === 1) === white ? 1 : 0;
    if (ending) return 0.5;
    const level = (position.turn === 0) === white ? first : second;
    position.make(choose(position, level, random).move);
  }
  return 0.5;
}

function tell(upper: number, results: number[], when: string) {
  const count = (result: number) => results.filter((each) => each === result).length;
  const score = results.reduce((sum, each) => sum + each, 0) / results.length;
  const error =
    1.96 *
    Math.sqrt(results.reduce((sum, each) => sum + (each - score) ** 2, 0) / results.length ** 2);
  const elo = (share: number) =>
    Math.round(-400 * Math.log10(1 / Math.min(Math.max(share, 0.001), 0.999) - 1));
  console.log(
    `${when}: level ${upper + 1} against ${upper}: ${count(1)} won, ${count(0.5)} drawn, ${count(0)} lost = ${(score * 100).toFixed(0)} %, ` +
      `${elo(score)} Elo stronger (${elo(score - error)} to ${elo(score + error)})`,
  );
}

if (seed) {
  // one share of the work: prints a result for each game
  const [upper, lower] = [LEVELS[Number(pairs)], LEVELS[Number(pairs) - 1]];
  const random = numbers(Number(seed));
  for (let i = 0; i < Number(a); i += 2) {
    const fen = opening(random).fen();
    for (const white of [true, false])
      console.log(game(upper, lower, new Position(fen), white, random));
  }
} else {
  const list = pairs ? pairs.split(',').map(Number) : LEVELS.map((_, i) => i).slice(1);
  for (const upper of list) {
    const results: number[] = [];
    const share = Math.ceil(Number(a) / Number(b) / 2) * 2;
    await Promise.all(
      Array.from({ length: Number(b) }, (_, i) => {
        const child = spawn(process.execPath, [
          ...process.execArgv,
          process.argv[1],
          `${share}`,
          '1',
          `${upper}`,
          perMs,
          `${upper * 1000 + i + 1}`,
        ]);
        child.stdout.on('data', (text) => {
          results.push(...String(text).trim().split(/\s+/).map(Number));
          if (results.length % 10 === 0) tell(upper, results, 'so far'); // it may be stopped before the end
        });
        child.stderr.pipe(process.stderr);
        return new Promise((done) => child.on('close', done));
      }),
    );
    tell(upper, results, 'in the end');
  }
}
