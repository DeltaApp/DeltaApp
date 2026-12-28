// Boards that can be cleared without a guess. On a random board there is nearly always a place where only luck helps, so
// each one is played here with logic alone, and where that gets stuck a few mines that nothing is known about yet change
// places. Numbers that were already read can change by that too, which is why a board only counts once it was played from
// the first cell to the last without any change.

import { around, draw, scatter, type Size } from './rules';

/** With more mines than this a large board takes too long to find. */
export const maxSolvable = (width: number, height: number) => Math.floor(width * height * 0.22);

const SAFE = 1;
const MINED = 2;

/** Places for the mines so that logic alone gets from `first` to the end, or nothing when none were found in time. */
export function withoutGuessing(
  size: Size,
  first: number,
  random = Math.random,
): number[] | undefined {
  const near = Array.from({ length: size.width * size.height }, (_, i) => around(size, i));
  const end = performance.now() + 80;
  while (performance.now() < end) {
    const mined = new Uint8Array(near.length);
    for (const i of scatter(size, first, random)) mined[i] = 1;
    for (let changes: number | undefined = 1; changes;) {
      changes = play(near, mined, first, random, end);
      if (changes === 0) return [...mined.keys()].filter((i) => mined[i]);
    }
  }
}

/** Plays a board, moving mines in `mined` where logic gets stuck. Returns how often, or nothing if it did not get to the end. */
function play(
  near: number[][],
  mined: Uint8Array,
  first: number,
  random: () => number,
  end: number,
): number | undefined {
  const known = new Uint8Array(near.length); // SAFE and MINED, everything else is still covered
  const news = new Set<number>(); // open numbers around which something changed
  const unclear = new Set<number>(); // those that say too little on their own

  /** What an open number says: the covered cells around it, and how many mines are among them. */
  const read = (i: number) => {
    const cells = [];
    let mines = 0;
    for (const j of near[i])
      if (!known[j]) {
        cells.push(j);
        mines += mined[j];
      }
    return { cells, mines };
  };
  const tell = (i: number) => {
    for (const j of near[i]) if (known[j] === SAFE) news.add(j);
  };
  const learn = (cells: number[], what: number) => {
    for (const i of cells) {
      known[i] = what;
      if (what === SAFE) news.add(i);
      tell(i);
    }
  };

  learn([first], SAFE);
  for (let changes = 0; ;) {
    for (const i of news) {
      news.delete(i);
      const { cells, mines } = read(i);
      if (!mines || mines === cells.length) learn(cells, mines ? MINED : SAFE);
      else unclear.add(i);
    }
    for (const i of unclear) {
      unclear.delete(i);
      compare(i);
      if (news.size) break;
    }
    if (news.size) continue;
    const covered = [...known.keys()].filter((i) => !known[i]);
    const hidden = covered.filter((i) => mined[i]).length;
    // the mine counter says that the rest is free, or full
    if (!hidden || hidden === covered.length) return changes;
    if (performance.now() > end || !rearrange(covered)) return;
    changes++;
  }

  /** What an open number says together with each other one that shares covered cells with it. */
  function compare(i: number) {
    const a = read(i);
    for (const j of new Set(a.cells.flatMap((c) => near[c]))) {
      if (known[j] !== SAFE || j === i) continue;
      const b = read(j);
      const shared = a.cells.filter((c) => b.cells.includes(c)).length;
      // the fewest and the most mines the shared cells can hold, and what that leaves for the others
      const least = Math.max(
        0,
        a.mines - a.cells.length + shared,
        b.mines - b.cells.length + shared,
      );
      const most = Math.min(shared, a.mines, b.mines);
      for (const [one, two] of [
        [a, b],
        [b, a],
      ]) {
        const rest = one.cells.length - shared;
        if (!rest || (one.mines > least && one.mines - most < rest)) continue;
        learn(
          one.cells.filter((c) => !two.cells.includes(c)),
          one.mines === least ? SAFE : MINED,
        );
      }
      if (news.size) return;
    }
  }

  /** Around one number that says too little, all covered cells become free or all become mines, in exchange with others. */
  function rearrange(covered: number[]): boolean {
    const stuck = [...known.keys()].filter(
      (i) => known[i] === SAFE && near[i].some((j) => !known[j]),
    );
    if (!stuck.length) return false;
    const { cells } = read(stuck[Math.floor(random() * stuck.length)]);
    const others = covered.filter((i) => !cells.includes(i));
    // best from where no number is open yet: that changes nothing that was read
    const inner = others.filter((i) => !near[i].some((j) => known[j] === SAFE));
    const outer = others.filter((i) => near[i].some((j) => known[j] === SAFE));
    const fill =
      inner.filter((i) => mined[i]).length * near.length >
      inner.length * mined.filter(Boolean).length;
    for (const full of [fill, !fill]) {
      const change = cells.filter((i) => mined[i] !== +full);
      const pick = (from: number[], n: number) =>
        draw(
          from.filter((i) => mined[i] === +full),
          n,
          random,
        );
      const swap = pick(inner, change.length);
      swap.push(...pick(outer, change.length - swap.length));
      if (swap.length < change.length) continue;
      for (const i of [...change, ...swap]) {
        mined[i] ^= 1;
        tell(i);
      }
      return true;
    }
    return false;
  }
}
