import { LENGTH, POCKETS, R, WIDTH, play, type Log, type Point, type Shot } from './physics';
import { HEAD, judge, lay, place, random, targets, type Frame, type Verdict } from './rules';
import type { Level } from './save';

interface Skill {
  /** how far it misses: the usual error of its aim in radians and of its power as a part of it */
  aim: number;
  power: number;
  /** how many pots it thinks through, with which powers and which spins (low to high) */
  pots: number;
  powers: number[];
  tops: number[];
  /** how often it plays its best ideas in its head, with its own errors */
  tries: number;
  /** how many directions it looks at when there is nothing to pot */
  around: number;
  /** how much it cares about what comes next */
  ahead: number;
}

const SKILLS: Record<Level, Skill> = {
  easy: {
    aim: 0.016,
    power: 0.12,
    pots: 5,
    powers: [0.45],
    tops: [0],
    tries: 0,
    around: 40,
    ahead: 0,
  },
  medium: {
    aim: 0.0065,
    power: 0.07,
    pots: 8,
    powers: [0.35, 0.5],
    tops: [-0.5, 0.3],
    tries: 3,
    around: 90,
    ahead: 0.5,
  },
  hard: {
    aim: 0.0018,
    power: 0.03,
    pots: 12,
    powers: [0.3, 0.42, 0.55, 0.7],
    tops: [-0.7, 0, 0.5],
    tries: 6,
    around: 180,
    ahead: 1,
  },
};

export interface Plan {
  /** where it puts the cue ball, if it may */
  at: Point;
  shot: Shot;
  /** the pocket it calls for the 8 */
  pocket: number;
}

/** A pot that is there: the way is free and the angle possible. */
interface Pot {
  at: Point;
  pocket: number;
  dx: number;
  dy: number;
  /** how far the aim can be off before the ball misses, in radians */
  ease: number;
}

/** Where to send a ball, the way in, and half the room between the jaws. */
const MOUTHS = POCKETS.map((p) => {
  const middle = p.x === LENGTH / 2;
  const top = p.y < WIDTH / 2;
  if (middle) return { x: p.x, y: top ? 0 : WIDTH, nx: 0, ny: top ? -1 : 1, half: 68 };
  const right = p.x > LENGTH / 2;
  return {
    x: right ? LENGTH - 33 : 33,
    y: top ? 33 : WIDTH - 33,
    nx: (right ? 1 : -1) * Math.SQRT1_2,
    ny: (top ? -1 : 1) * Math.SQRT1_2,
    half: 61.5,
  };
});

/** Whether a ball that rolls from one place to another meets one of the others. */
function blocked(balls: Frame['balls'], from: Point, to: Point, but: number) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const d2 = dx * dx + dy * dy;
  return balls.some((b, n) => {
    if (!b || !n || n === but) return false;
    const t = Math.min(1, Math.max(0, ((b[0] - from[0]) * dx + (b[1] - from[1]) * dy) / d2));
    return Math.hypot(from[0] + t * dx - b[0], from[1] + t * dy - b[1]) < 2 * R;
  });
}

const inside = ([x, y]: Point) => x >= R && x <= LENGTH - R && y >= R && y <= WIDTH - R;

/** Every ball of `ids` that can go straight into a pocket, the easiest first. */
export function pots(frame: Frame, ids: number[], hand: boolean): Pot[] {
  const { balls } = frame;
  const found: Pot[] = [];
  for (const id of ids) {
    const ball = balls[id] as Point;
    MOUTHS.forEach((mouth, pocket) => {
      const far = Math.hypot(mouth.x - ball[0], mouth.y - ball[1]);
      const ux = (mouth.x - ball[0]) / far;
      const uy = (mouth.y - ball[1]) / far;
      const room = mouth.half * (ux * mouth.nx + uy * mouth.ny) - R;
      // where the cue ball has to be when it hits
      const ghost: Point = [ball[0] - 2 * R * ux, ball[1] - 2 * R * uy];
      if (room < 3 || !inside(ghost) || blocked(balls, ball, [mouth.x, mouth.y], id)) return;
      const from: Point[] = hand ? [] : [balls[0] as Point];
      if (hand)
        for (const back of [160, 320, 560])
          for (const [c, s] of [
            [1, 0],
            [0.9, 0.44],
            [0.9, -0.44],
            [0.64, 0.77],
            [0.64, -0.77],
          ])
            from.push([ghost[0] - back * (ux * c - uy * s), ghost[1] - back * (uy * c + ux * s)]);
      for (const at of from) {
        const dx = ghost[0] - at[0];
        const dy = ghost[1] - at[1];
        const d = Math.hypot(dx, dy);
        const straight = (dx * ux + dy * uy) / d;
        if (!d || straight < 0.17 || blocked(balls, at, ghost, id)) continue;
        if (
          hand &&
          (!inside(at) ||
            balls.some((b, n) => n && b && Math.hypot(b[0] - at[0], b[1] - at[1]) < 2 * R))
        )
          continue;
        found.push({ at, pocket, dx, dy, ease: ((room / far) * 2 * R * straight) / d });
      }
    });
  }
  return found.sort((a, b) => b.ease - a.ease);
}

/** How likely a player with this error pots it. */
const odds = (ease: number, aim: number) => Math.sqrt(1 - Math.exp(-0.64 * (ease / aim) ** 2));

/**
 * Looks for a shot by playing them in its head with the same physics and rules, and yields after each one so that the page
 * can breathe in between. How much it looks at is counted, not timed: a slow computer finds the same shot, only later.
 */
export function* think(frame: Frame, level: Level): Generator<void, Plan> {
  const skill = SKILLS[level];
  const chance = random(frame.seed);
  // close to a bell curve, 1 is the usual error
  const luck = () => chance() + chance() + chance() + chance() + chance() + chance() - 3;
  const off = (shot: Shot): Shot => {
    const a = luck() * 1.41 * skill.aim;
    return {
      ...shot,
      dx: shot.dx - shot.dy * a,
      dy: shot.dy + shot.dx * a,
      power: Math.min(1, Math.max(0.05, shot.power * (1 + luck() * 1.41 * skill.power))),
    };
  };
  const cue = frame.balls[0] as Point;

  if (frame.stage === 'break') {
    const at = place(frame, HEAD, WIDTH / 2 + (chance() - 0.5) * 300) ?? cue;
    const front = frame.balls.slice(1).reduce((a, b) => (b && a && b[0] < a[0] ? b : a)) as Point;
    const shot = {
      dx: front[0] - at[0],
      dy: front[1] - at[1],
      power: level === 'easy' ? 0.85 : 0.97,
      side: 0,
      top: 0,
    };
    return { at, pocket: 0, shot: off(shot) };
  }

  const ids = targets(frame);
  const me = frame.turn;
  const hole = (log: Log) => log.potted.find((p) => p.id === 8)?.pocket ?? 0;
  /** plays it and says how good it turned out, about in balls; without a pocket it calls the one the 8 goes into */
  const worth = ({ at, shot, pocket }: Omit<Plan, 'pocket'> & { pocket?: number }) => {
    const balls = lay({ ...frame, balls: [at, ...frame.balls.slice(1)] });
    const log = play(balls, shot);
    const verdict = judge(frame, balls, log, pocket ?? hole(log));
    return { log, verdict, value: value(verdict) };
  };
  const value = ({ end, fell, fouls, frame: next }: Verdict) => {
    if (end) return next.winner === me ? 100 : -100;
    const mine = fell.filter((n) => ids.includes(n)).length;
    const gain = 0.6 * mine - 0.4 * (fell.length - mine) - (fouls.length ? 1.5 : 0);
    if (!skill.ahead) return gain + (next.turn === me ? 1 : 0);
    // how good the next shot is, for whoever has it
    const [best] = pots(next, targets(next), false);
    const then = next.hand ? 0.95 : best ? odds(best.ease, SKILLS.hard.aim * 2) : 0;
    return gain + skill.ahead * (next.turn === me ? 0.6 + then : -then);
  };

  let ideas: { plan: Plan; value: number }[] = [];
  for (const { at, dx, dy, pocket, ease } of pots(frame, ids, frame.hand).slice(
    0,
    skill.pots * (frame.hand ? 2 : 1),
  ))
    for (const power of skill.powers)
      for (const top of skill.tops) {
        const plan = { at, pocket, shot: { dx, dy, power, side: 0, top } };
        const hope = worth(plan);
        // what it is worth when it works, and the odds that it does
        const p = odds(ease, skill.aim);
        ideas.push({ plan, value: hope.value > 0 ? hope.value * p - (1 - p) : hope.value });
        yield;
      }

  ideas.sort((a, b) => b.value - a.value);
  if (!ideas.length || ideas[0].value < 0.4) {
    // nothing to pot: any direction, also over the cushions, that touches the right ball and leaves the other little
    const at = frame.hand ? (place(frame, WIDTH / 2, WIDTH / 2) ?? cue) : cue;
    const start = chance();
    for (let n = 0; n < skill.around; n++) {
      const a = ((n + start) / skill.around) * 2 * Math.PI;
      for (const power of level === 'easy' ? [0.4] : [0.3, 0.5]) {
        const shot = { dx: Math.cos(a), dy: Math.sin(a), power, side: 0, top: 0 };
        const { log, value } = worth({ at, shot });
        ideas.push({ plan: { at, shot, pocket: hole(log) }, value });
        yield;
      }
    }
    ideas.sort((a, b) => b.value - a.value);
  }

  // its best ideas again, this time with its own errors
  if (skill.tries) {
    ideas = ideas.slice(0, 6);
    for (const idea of ideas) {
      let sum = 0;
      for (let n = 0; n < skill.tries; n++) {
        sum += Math.max(
          -10,
          Math.min(10, worth({ ...idea.plan, shot: off(idea.plan.shot) }).value),
        );
        yield;
      }
      idea.value = sum / skill.tries;
    }
    ideas.sort((a, b) => b.value - a.value);
  }
  const { plan } = ideas[0];
  return { ...plan, shot: off(plan.shot) };
}
