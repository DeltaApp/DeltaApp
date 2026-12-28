// The rules of Minesweeper, without Svelte and without a page. A move never changes the game it is given: it returns the
// next one, or the same one when the move does nothing.

export interface Size {
  width: number;
  height: number;
  mines: number;
}

export const SIZES = {
  beginner: { width: 9, height: 9, mines: 10 },
  intermediate: { width: 16, height: 16, mines: 40 },
  expert: { width: 30, height: 16, mines: 99 },
} as const satisfies Record<string, Size>;

/** For a size of one's own. */
export const MIN_SIDE = 5;
export const MAX_WIDTH = 60;
export const MAX_HEIGHT = 40;
/** The first cell and the eight around it are always free. */
export const maxMines = (width: number, height: number) => width * height - 9;

export const COVERED = 0;
export const OPEN = 1;
export const FLAG = 2;
export const QUESTION = 3;

/** In `Game.ground`, where every other cell holds the number of mines around it. */
export const MINE = 9;

export interface Game extends Size {
  /** What lies under each cell. Missing until the first cell is opened. */
  ground?: Uint8Array;
  /** What the player made of each cell: COVERED, OPEN, FLAG or QUESTION. */
  cover: Uint8Array;
  status: 'new' | 'running' | 'won' | 'lost';
}

export const newGame = ({ width, height, mines }: Size): Game => ({
  width,
  height,
  mines,
  cover: new Uint8Array(width * height),
  status: 'new',
});

/** The up to eight cells that touch cell `i`. */
export function around({ width, height }: Size, i: number): number[] {
  const x = i % width;
  const y = (i - x) / width;
  const cells = [];
  for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++)
    for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++)
      if (nx !== x || ny !== y) cells.push(ny * width + nx);
  return cells;
}

/** `n` of these cells, or all if there are fewer, each as likely as any other. */
export function draw(cells: number[], n: number, random: () => number): number[] {
  for (let k = 0; k < Math.min(n, cells.length); k++) {
    const other = k + Math.floor(random() * (cells.length - k));
    [cells[k], cells[other]] = [cells[other], cells[k]];
  }
  return cells.slice(0, n);
}

/** Random places for the mines, none of them on or around `first`. */
export function scatter(size: Size, first: number, random = Math.random): number[] {
  const free = new Set([first, ...around(size, first)]);
  const cells = Array.from({ length: size.width * size.height }, (_, i) => i);
  return draw(
    cells.filter((i) => !free.has(i)),
    size.mines,
    random,
  );
}

/** Lays the mines and counts them around every other cell. */
export function begin(game: Game, mines: number[]): Game {
  const ground = new Uint8Array(game.cover.length);
  for (const i of mines) ground[i] = MINE;
  for (let i = 0; i < ground.length; i++)
    if (ground[i] !== MINE) ground[i] = around(game, i).filter((j) => ground[j] === MINE).length;
  return { ...game, ground, status: 'running' };
}

export function open(game: Game, i: number): Game {
  const takes = game.cover[i] === COVERED || game.cover[i] === QUESTION;
  return game.status === 'running' && takes ? dig(game, [i]) : game;
}

/** On an open number with as many flags around it: opens the other cells around it. */
export function chord(game: Game, i: number): Game {
  if (game.status !== 'running' || game.cover[i] !== OPEN) return game;
  const cells = around(game, i);
  const flags = cells.filter((j) => game.cover[j] === FLAG).length;
  const rest = cells.filter((j) => game.cover[j] === COVERED || game.cover[j] === QUESTION);
  return rest.length && flags === game.ground![i] ? dig(game, rest) : game;
}

/** Opens these cells, and from every empty one on what is around it. */
function dig(game: Game, cells: number[]): Game {
  const cover = game.cover.slice();
  const ground = game.ground!;
  // a list and not recursion: the largest board is deeper than the call stack
  while (cells.length) {
    const i = cells.pop()!;
    if (cover[i] === OPEN || cover[i] === FLAG) continue;
    cover[i] = OPEN;
    if (ground[i] === 0) cells.push(...around(game, i));
  }
  const status = statusOf(ground, cover);
  if (status === 'won') ground.forEach((under, i) => under === MINE && (cover[i] = FLAG));
  return { ...game, cover, status };
}

function statusOf(ground: Uint8Array, cover: Uint8Array): Game['status'] {
  if (ground.some((under, i) => under === MINE && cover[i] === OPEN)) return 'lost';
  return ground.some((under, i) => under !== MINE && cover[i] !== OPEN) ? 'running' : 'won';
}

/** Covered, flag, question mark if those are wanted, and covered again. */
export function mark(game: Game, i: number, questions: boolean): Game {
  if (game.status === 'won' || game.status === 'lost' || game.cover[i] === OPEN) return game;
  const cover = game.cover.slice();
  cover[i] = cover[i] === COVERED ? FLAG : cover[i] === FLAG && questions ? QUESTION : COVERED;
  return { ...game, cover };
}

/** What the counter shows. Below zero when there are more flags than mines. */
export const minesLeft = (game: Game) => game.mines - game.cover.filter((c) => c === FLAG).length;

/** One digit per cell: what the player made of it, plus 4 where a mine lies. */
export const pack = ({ width, height, ground, cover }: Game) => ({
  width,
  height,
  cells: Array.from(cover, (c, i) => c + (ground?.[i] === MINE ? 4 : 0)).join(''),
});

/** The game in a save. Only one that is still running: whatever else people write into it starts nothing and wins nothing. */
export function unpack(save: unknown): Game | undefined {
  const { width, height, cells } = (save ?? {}) as Record<string, unknown>;
  if (!within(width, MAX_WIDTH) || !within(height, MAX_HEIGHT)) return;
  if (typeof cells !== 'string' || cells.length !== width * height || !/^[0-7]*$/.test(cells))
    return;
  const mines = [...cells].flatMap((c, i) => (+c > 3 ? i : []));
  const game = begin(newGame({ width, height, mines: mines.length }), mines);
  const cover = Uint8Array.from(cells, (c) => +c % 4);
  if (mines.length && cover.includes(OPEN) && statusOf(game.ground!, cover) === 'running')
    return { ...game, cover };
}

const within = (side: unknown, max: number): side is number =>
  Number.isInteger(side) && (side as number) >= MIN_SIDE && (side as number) <= max;
