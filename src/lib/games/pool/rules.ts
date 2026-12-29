import { LENGTH, R, WIDTH, type Ball, type Log, type Point } from './physics';

/** 0 is the person who started the game, 1 the bot or the second person. */
export type Who = 0 | 1;
export type Group = 'solids' | 'stripes';

/** A game between two shots. */
export interface Frame {
  /** where ball n lies, null once it went down; 0 is the cue ball, which is always there */
  balls: (Point | null)[];
  turn: Who;
  stage: 'break' | 'play' | 'over';
  /** what player 0 plays, null while the table is open */
  group: Group | null;
  /** the player may put the cue ball somewhere else first */
  hand: boolean;
  /** the 8 has to go into the pocket that was called */
  call: boolean;
  winner: Who | null;
  /** another one after every shot: the next rack and the luck of the bot come out of it */
  seed: number;
}

export type Foul = 'break' | 'nothing' | 'early' | 'wrong' | 'only-eight' | 'cushion' | 'scratch';
export type End = 'won' | 'early' | 'foul' | 'pocket';

/** What a shot led to. */
export interface Verdict {
  by: Who;
  /** the ball that was hit first, 0 for none */
  first: number;
  /** the balls that went down, without the cue ball, in that order */
  fell: number[];
  fouls: Foul[];
  /** how many balls reached a cushion, which counts at the break */
  spread: number;
  /** the group the shooter plays from now on, if this shot decided it */
  got: Group | null;
  /** why the game is over; `won` is the only one the shooter likes */
  end: End | null;
  frame: Frame;
}

/** The break is played from behind this line. */
export const HEAD = LENGTH / 4;
const FOOT = (LENGTH * 3) / 4;
const MIDDLE = WIDTH / 2;

export const kind = (ball: number): Group => (ball < 8 ? 'solids' : 'stripes');
export const other = (who: Who): Who => (who ? 0 : 1);
const opposite = (group: Group): Group => (group === 'solids' ? 'stripes' : 'solids');
export const groupOf = (frame: Frame, who: Who) =>
  frame.group && (who ? opposite(frame.group) : frame.group);

/** A stream of numbers from 0 to 1 that is the same for the same seed. */
export function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** The balls of player `who` that are still there; the 8 once they are all down. On an open table any but the 8. */
export function targets(frame: Frame, who = frame.turn): number[] {
  const mine = groupOf(frame, who);
  const ids = [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15].filter(
    (n) => frame.balls[n] && (!mine || kind(n) === mine),
  );
  return ids.length ? ids : [8];
}

/** A new game: the 8 in the middle, a solid and a stripe in the back corners, the rest by chance. */
export function rack(seed: number, turn: Who, call: boolean): Frame {
  const chance = random(seed);
  const rest = [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15]
    .map((n) => ({ n, at: chance() }))
    .sort((a, b) => a.at - b.at)
    .map(({ n }) => n);
  const [corner] = rest.splice(0, 1);
  const [across] = rest.splice(
    rest.findIndex((n) => kind(n) !== kind(corner)),
    1,
  );
  // row by row from the front: 1, 2, 3, 4, 5
  const order = [...rest.slice(0, 4), 8, ...rest.slice(4, 9), corner, ...rest.slice(9), across];
  const balls: Frame['balls'] = [[HEAD, MIDDLE]];
  // no two racks are packed quite the same
  const gap = 2 * R + 0.1;
  const nudge = () => (chance() - 0.5) * 0.06;
  for (let row = 0, i = 0; row < 5; row++)
    for (let n = 0; n <= row; n++, i++)
      balls[order[i]] = [
        FOOT + row * gap * Math.sqrt(0.75) + nudge(),
        MIDDLE + (n - row / 2) * gap + nudge(),
      ];
  return { balls, turn, stage: 'break', group: null, hand: true, call, winner: null, seed };
}

const free = (balls: Frame['balls'], x: number, y: number) =>
  balls.every((b) => !b || Math.hypot(b[0] - x, b[1] - y) >= 2 * R);

/** The free place nearest to a spot on the middle line, for a ball that comes back. */
function spot(balls: Frame['balls'], x: number): Point {
  for (let d = 0; d < LENGTH; d++)
    for (const at of [x + d, x - d])
      if (at >= R && at <= LENGTH - R && free(balls, at, MIDDLE)) return [at, MIDDLE];
  return [x, MIDDLE];
}

/** Where the cue ball goes when someone wants it at (x, y): as near as there is room, null if there is none. */
export function place(frame: Frame, x: number, y: number): Point | null {
  const others = frame.balls.slice(1);
  for (let n = 0; n < 30; n++) {
    x = Math.min(Math.max(x, R), frame.stage === 'break' ? HEAD : LENGTH - R);
    y = Math.min(Math.max(y, R), WIDTH - R);
    const near = others.find((b) => b && Math.hypot(b[0] - x, b[1] - y) < 2 * R);
    if (!near) return [x, y];
    const d = Math.hypot(x - near[0], y - near[1]);
    x = near[0] + (d ? (x - near[0]) / d : 1) * (2 * R + 0.01);
    y = near[1] + (d ? (y - near[1]) / d : 0) * (2 * R + 0.01);
  }
  return null;
}

/** The balls of a game for the physics. */
export const lay = (frame: Frame): Ball[] =>
  frame.balls.map((at, id) => ({
    id,
    x: at ? at[0] : 0,
    y: at ? at[1] : 0,
    vx: 0,
    vy: 0,
    rx: 0,
    ry: 0,
    s: 0,
    pocket: at ? -1 : 0,
  }));

/** Applies the rules to a shot: `after` and `log` are what the physics made of it, `called` the pocket for the 8. */
export function judge(frame: Frame, after: Ball[], log: Log, called: number): Verdict {
  const by = frame.turn;
  const breaking = frame.stage === 'break';
  const aims = targets(frame);
  const fell = log.potted.filter((p) => p.id).map((p) => p.id);
  const scratch = log.potted.some((p) => !p.id);
  let spread = 0;
  for (let n = 1; n < 16; n++) if (log.cushions & (1 << n)) spread++;

  const fouls: Foul[] = [];
  if (breaking) {
    if (!fell.length && spread < 4) fouls.push('break');
  } else if (!log.first) fouls.push('nothing');
  else {
    if (!aims.includes(log.first))
      fouls.push(log.first === 8 ? 'early' : aims[0] === 8 ? 'only-eight' : 'wrong');
    if (!fell.length && !scratch && !log.cushions) fouls.push('cushion');
  }
  if (scratch) fouls.push('scratch');

  const seed = (frame.seed + 1) >>> 0;
  const verdict = { by, first: log.first, fell, fouls, spread, got: null, end: null };
  if (fouls[0] === 'break') return { ...verdict, frame: rack(seed, other(by), frame.call) };

  const balls = after.map((b): Point | null => (b.pocket < 0 ? [b.x, b.y] : null));
  balls[0] ??= spot(balls, HEAD);
  const next: Frame = { ...frame, balls, stage: 'play', hand: fouls.length > 0, seed };

  if (fell.includes(8)) {
    if (breaking) balls[8] = spot(balls, FOOT);
    else {
      const pocket = log.potted.find((p) => p.id === 8)?.pocket;
      const end: End =
        aims[0] !== 8
          ? 'early'
          : fouls.length
            ? 'foul'
            : frame.call && pocket !== called
              ? 'pocket'
              : 'won';
      const winner = end === 'won' ? by : other(by);
      return { ...verdict, end, frame: { ...next, stage: 'over', hand: false, winner } };
    }
  }

  let got: Group | null = null;
  if (!breaking && !frame.group && fell.length && !fouls.length) {
    got = kind(fell[0]);
    next.group = by ? opposite(got) : got;
  }
  const mine = groupOf(next, by);
  const again = !fouls.length && fell.some((n) => breaking || kind(n) === mine);
  if (!again) next.turn = other(by);
  return { ...verdict, got, frame: next };
}
