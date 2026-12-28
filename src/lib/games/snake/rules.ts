// The rules of snake, without a screen or a clock: every step makes a new game out of the last one.
// A cell is a number, y * SIZE + x.

export const SIZE = 16;
const CELLS = SIZE * SIZE;
/** how long the snake is at first */
export const START = 4;
/** a bonus comes after every fifth bite, is worth five and stays long enough to get to any corner */
export const BONUS_EVERY = 5;
export const BONUS_POINTS = 5;
export const BONUS_STEPS = 40;
/** turns that can wait, one for each of the next steps */
const WAITING = 3;

export type Dir = 0 | 1 | 2 | 3;
export const UP = 0;
export const RIGHT = 1;
export const DOWN = 2;
export const LEFT = 3;
const DIRS: readonly Dir[] = [UP, RIGHT, DOWN, LEFT];
export const DX = [0, 1, 0, -1];
export const DY = [-1, 0, 1, 0];
const back = (d: Dir) => ((d + 2) % 4) as Dir;

/** milliseconds for a step at the start, and what they come down to as the snake grows */
const PACE = { slow: [190, 140], normal: [135, 95], fast: [95, 65] };
export type Speed = keyof typeof PACE;
export const SPEEDS = Object.keys(PACE) as Speed[];
/** `open`: out on one side, in on the other */
export type Edges = 'walls' | 'open';
export const EDGES: readonly Edges[] = ['walls', 'open'];

export interface Game {
  readonly speed: Speed;
  readonly edges: Edges;
  /** its cells, the head first */
  readonly snake: readonly number[];
  /** where it went in the last step */
  readonly dir: Dir;
  /** turns asked for and not used yet */
  readonly turns: readonly Dir[];
  /** -1 on a full board */
  readonly food: number;
  /** `left`: the steps it stays */
  readonly bonus: { readonly cell: number; readonly left: number } | undefined;
  /** how many of those were caught */
  readonly caught: number;
  /** `held`: right in front of something, with one step left to turn away */
  readonly state: 'playing' | 'held' | 'lost' | 'won';
  /** for the next random number */
  readonly seed: number;
}

/** The cell beside this one, or -1 for a wall. */
export function next(cell: number, dir: Dir, edges: Edges): number {
  let x = (cell % SIZE) + DX[dir];
  let y = Math.floor(cell / SIZE) + DY[dir];
  if (edges === 'open') {
    x = (x + SIZE) % SIZE;
    y = (y + SIZE) % SIZE;
  }
  return x < 0 || y < 0 || x >= SIZE || y >= SIZE ? -1 : y * SIZE + x;
}

/** Any cell that isn't taken, or -1 when all are; and the next seed (mulberry32). */
function pick(taken: readonly number[], seed: number): [cell: number, seed: number] {
  const used = new Set(taken);
  const free = Array.from({ length: CELLS }, (_, c) => c).filter((c) => !used.has(c));
  seed = (seed + 0x6d2b79f5) | 0;
  let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
  r = ((r ^ (r >>> 14)) >>> 0) / 2 ** 32;
  return [free[Math.floor(r * free.length)] ?? -1, seed];
}

export function newGame(speed: Speed, edges: Edges, seed: number): Game {
  const snake = Array.from({ length: START }, (_, i) => (SIZE / 2) * SIZE + START - i);
  const [food, then] = pick(snake, seed);
  return {
    speed,
    edges,
    snake,
    dir: RIGHT,
    turns: [],
    food,
    bonus: undefined,
    caught: 0,
    state: 'playing',
    seed: then,
  };
}

export const eaten = (g: Game) => g.snake.length - START;
export const score = (g: Game) => eaten(g) + BONUS_POINTS * g.caught;

export function stepMs(g: Game): number {
  const [from, to] = PACE[g.speed];
  return to + (from - to) * 0.97 ** eaten(g);
}

/** Asks for a turn. Several in one step are used one after the other; the way back into itself is no turn. */
export function turn(g: Game, dir: Dir): Game {
  if (g.state === 'lost' || g.state === 'won') return g;
  // the turn it waited for may be what led here, so only the new one counts
  if (g.state === 'held') return dir === back(g.dir) ? g : { ...g, turns: [dir] };
  const last = g.turns.at(-1) ?? g.dir;
  if (dir === last) return g;
  // up, then down before it went up: a correction
  if (dir === back(last))
    return g.turns.length ? { ...g, turns: [...g.turns.slice(0, -1), dir] } : g;
  return g.turns.length < WAITING ? { ...g, turns: [...g.turns, dir] } : g;
}

export function step(g: Game): Game {
  if (g.state === 'lost' || g.state === 'won') return g;
  const dir = g.turns[0] ?? g.dir;
  const head = next(g.snake[0], dir, g.edges);
  const eats = head === g.food;
  // the end of the tail leaves its cell in the same step, unless the snake grows
  const rest = eats ? g.snake : g.snake.slice(0, -1);
  if (head < 0 || rest.includes(head)) return { ...g, state: g.state === 'held' ? 'lost' : 'held' };

  const snake = [head, ...rest];
  const catches = head === g.bonus?.cell;
  let { food, seed, bonus } = g;
  bonus =
    bonus && !catches && bonus.left > 1 ? { cell: bonus.cell, left: bonus.left - 1 } : undefined;
  if (eats) {
    [food, seed] = pick(bonus ? [...snake, bonus.cell] : snake, seed);
    if (food < 0 && bonus) {
      food = bonus.cell;
      bonus = undefined;
    }
    if (!bonus && (snake.length - START) % BONUS_EVERY === 0) {
      const [cell, then] = pick([...snake, food], seed);
      seed = then;
      if (cell >= 0) bonus = { cell, left: BONUS_STEPS };
    }
  }
  return {
    ...g,
    snake,
    dir,
    turns: g.turns.slice(1),
    food,
    bonus,
    caught: g.caught + +catches,
    state: food < 0 ? 'won' : 'playing',
    seed,
  };
}

/** What is kept on the device: the choices for the next game, and the one that is running. */
export interface Save {
  speed: Speed;
  edges: Edges;
  game: Game | undefined;
}

/** Reads a save that anybody may have edited. A game with anything wrong in it is dropped as a whole. */
export function readSave(value: unknown): Save {
  const { speed, edges, game } = Object(value);
  return {
    speed: SPEEDS.includes(speed) ? speed : 'normal',
    edges: EDGES.includes(edges) ? edges : 'walls',
    game: readGame(game),
  };
}

function readGame(value: unknown): Game | undefined {
  const { speed, edges, snake, dir, food, bonus, caught, seed } = Object(value);
  const isCell = (c: unknown) => Number.isInteger(c) && (c as number) >= 0 && (c as number) < CELLS;
  if (!SPEEDS.includes(speed) || !EDGES.includes(edges) || !DIRS.includes(dir)) return;
  if (
    !Array.isArray(snake) ||
    snake.length < START ||
    snake.length >= CELLS ||
    !snake.every(isCell)
  )
    return;
  if (new Set(snake).size < snake.length) return;
  // each part is beside the one before it, and the head is where its last step led
  if (!snake.every((c, i) => !i || DIRS.some((d) => next(c, d, edges) === snake[i - 1]))) return;
  if (next(snake[1], dir, edges) !== snake[0]) return;
  if (!isCell(food) || snake.includes(food)) return;
  if (!Number.isInteger(caught) || caught < 0 || caught > (snake.length - START) / BONUS_EVERY)
    return;
  if (!Number.isInteger(seed)) return;
  const { cell, left } = Object(bonus);
  if (bonus !== undefined) {
    if (!isCell(cell) || cell === food || snake.includes(cell)) return;
    if (!Number.isInteger(left) || left < 1 || left > BONUS_STEPS) return;
  }
  return {
    speed,
    edges,
    snake,
    dir,
    turns: [],
    food,
    bonus: bonus && { cell, left },
    caught,
    state: 'playing',
    seed,
  };
}
