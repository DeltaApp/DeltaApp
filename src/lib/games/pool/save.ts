import { R, onTable, type Point } from './physics';
import { rack, type Frame, type Who } from './rules';

// What the game keeps on this device. People can change it, so every field is checked, and whatever makes no sense is left out.

/** Who the person plays against: the bot, or `friend`, someone at the same screen. */
export const RIVALS = ['easy', 'medium', 'hard', 'friend'] as const;
export type Rival = (typeof RIVALS)[number];
export type Level = Exclude<Rival, 'friend'>;

/** The longest row of wins that is counted. */
export const MOST = 9999;

export interface Save {
  rival: Rival;
  call: boolean;
  /** wins in a row against each bot */
  row: Record<Level, number>;
  game?: { rival: Rival; frame: Frame };
}

type Loose = Record<string, unknown>;
const object = (value: unknown): Loose =>
  value && typeof value === 'object' ? (value as Loose) : {};
const isRival = (value: unknown): value is Rival => RIVALS.includes(value as Rival);
const count = (value: unknown) =>
  Number.isInteger(value) && (value as number) > 0 ? Math.min(value as number, MOST) : 0;

/** Null went down, undefined can't be. */
function readBall(value: unknown): Point | null | undefined {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length !== 2) return;
  const [x, y] = value;
  if (Number.isFinite(x) && Number.isFinite(y) && onTable(x, y)) return [x, y];
}

function readFrame(value: unknown): Frame | undefined {
  const { balls, turn, stage, group, hand, call, seed } = object(value);
  if ((turn !== 0 && turn !== 1) || typeof call !== 'boolean') return;
  if (!Number.isInteger(seed) || (seed as number) < 0 || (seed as number) >= 2 ** 32) return;
  // before the break the balls lie where the seed puts them
  if (stage === 'break') return rack(seed as number, turn as Who, call);
  if (stage !== 'play' || !Array.isArray(balls) || balls.length !== 16) return;
  if ((group !== null && group !== 'solids' && group !== 'stripes') || typeof hand !== 'boolean')
    return;

  const read = balls.map(readBall);
  if (read.includes(undefined) || !read[0] || !read[8]) return;
  const there = read.filter((b) => b) as Point[];
  const apart = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]) > 2 * R - 0.01;
  if (!there.every((a, i) => there.slice(i + 1).every((b) => apart(a, b)))) return;
  return {
    balls: read as Frame['balls'],
    turn: turn as Who,
    stage,
    group,
    hand,
    call,
    winner: null,
    seed: seed as number,
  };
}

export function readSave(value: unknown): Save {
  const { rival, call, row, game } = object(value);
  const rows = object(row);
  const running = object(game);
  const frame = readFrame(running.frame);
  return {
    rival: isRival(rival) ? rival : 'easy',
    call: call === true,
    row: { easy: count(rows.easy), medium: count(rows.medium), hard: count(rows.hard) },
    game: frame && isRival(running.rival) ? { rival: running.rival, frame } : undefined,
  };
}
