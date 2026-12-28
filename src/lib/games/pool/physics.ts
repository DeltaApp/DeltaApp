/**
 * The table and what the balls do on it, seen from above: x to the right, y down, in millimetres and seconds.
 * Only plain arithmetic and square roots, so a shot ends the same way in every browser.
 */
export const R = 28.575;
export const LENGTH = 1680;
export const WIDTH = 840;
export const STEP = 1 / 240;
/** the hardest hit */
export const FASTEST = 8500;

const GRAVITY = 9810;
const SLIDE = 0.2 * GRAVITY; // slows a ball that slides over the cloth
const ROLL = 0.014 * GRAVITY; // and one that rolls
const TWIST = 900; // slows the spin around the upright axis
const BALL_BOUNCE = 0.95;
const TIGHT = 0.5; // balls closer than this get a push together
const RUBBER_BOUNCE = 0.85;
const RUBBER_GRIP = 0.2;
// a cushion meets the ball a little above its middle: sine and cosine of that angle
const RISE = 0.28;
const FLAT = 0.96;
// how far off its centre the cue can hit, as a part of the radius: further out the tip slips off
const OFFSET = 0.5;
// no shot rolls this long; it only makes sure that a loop ends
const LONGEST = 60 / STEP;

export interface Ball {
  /** 0 is the cue ball */
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** the speed its spin would roll it at: equal to its speed once it rolls, against it after a low hit */
  rx: number;
  ry: number;
  /** spin around the upright axis, as the speed of its equator, positive from x towards y */
  s: number;
  /** the pocket it fell into, -1 on the table */
  pocket: number;
}

export interface Shot {
  /** where to, of any length */
  dx: number;
  dy: number;
  /** 0 to 1 */
  power: number;
  /** where the tip meets the ball, seen by the player: -1 left to 1 right, -1 low to 1 high */
  side: number;
  top: number;
}

/** What the rules need to know about a shot. */
export interface Log {
  /** the ball the cue ball met first, 0 for none */
  first: number;
  /** bit n: ball n reached a cushion after that */
  cushions: number;
  potted: { id: number; pocket: number }[];
}

export type Point = [x: number, y: number];

interface Line {
  x: number;
  y: number;
  /** its direction, of length 1; it pushes to the right of that, seen on the screen */
  tx: number;
  ty: number;
  length: number;
}

const HALF = LENGTH / 2;
const turned = (points: Point[]) => points.map(([x, y]): Point => [LENGTH - x, WIDTH - y]);
const mirrored = (points: Point[]) => points.map(([x, y]): Point => [LENGTH - x, y]).reverse();

/** how thick the cushions are, from the nose to the wood */
export const RUBBER = 40;
// their ends are cut at an angle and make the jaws of the pockets, 87 mm from a corner and 68 from the middle
const LONG: Point[] = [
  [35, -RUBBER],
  [87, 0],
  [HALF - 68, 0],
  [HALF - 58, -RUBBER],
];
const SHORT: Point[] = [
  [-RUBBER, WIDTH - 35],
  [0, WIDTH - 87],
  [0, 87],
  [-RUBBER, 35],
];
/** The outline of each cushion: its end at the wood, the two ends of its nose, its other end at the wood. */
export const CUSHIONS = [
  LONG,
  mirrored(LONG),
  turned(SHORT),
  turned(LONG),
  turned(mirrored(LONG)),
  SHORT,
];

const LINES = CUSHIONS.flatMap((points) =>
  points.slice(1).map(([x2, y2], i): Line => {
    const [x, y] = points[i];
    const length = distance(x2 - x, y2 - y);
    return { x, y, tx: (x2 - x) / length, ty: (y2 - y) / length, length };
  }),
);
const TIPS = CUSHIONS.flatMap((points) => points.slice(1, 3));

/** From the top left to the bottom right. A ball falls when its centre gets as near as `reach`. */
export const POCKETS = [-1, 1].flatMap((down) => [
  { x: -25, y: WIDTH / 2 + down * (WIDTH / 2 + 25), reach: 62 },
  { x: HALF, y: WIDTH / 2 + down * (WIDTH / 2 + 60), reach: 58 },
  { x: LENGTH + 25, y: WIDTH / 2 + down * (WIDTH / 2 + 25), reach: 62 },
]);

function distance(x: number, y: number) {
  return Math.sqrt(x * x + y * y);
}

/** Whether a ball can lie there: on the cloth or between the jaws of a pocket, not in the rubber and not over a hole. */
export function onTable(x: number, y: number) {
  const near = R - 0.01;
  return (
    Math.abs(x - LENGTH / 2) < LENGTH / 2 + 15 &&
    Math.abs(y - WIDTH / 2) < WIDTH / 2 + 15 &&
    POCKETS.every((p) => distance(x - p.x, y - p.y) > p.reach - 0.01) &&
    TIPS.every((tip) => distance(x - tip[0], y - tip[1]) > near) &&
    LINES.every((l) => {
      const at = (x - l.x) * l.tx + (y - l.y) * l.ty;
      return at < 0 || at > l.length || (y - l.y) * l.tx - (x - l.x) * l.ty > near;
    })
  );
}

/** How fast the cue ball leaves the cue. */
export const speedOf = (power: number) => FASTEST * power * (0.15 + 0.85 * power);

export function strike(cue: Ball, { dx, dy, power, side, top }: Shot) {
  const speed = speedOf(power);
  const d = distance(dx, dy);
  cue.vx = (dx / d) * speed;
  cue.vy = (dy / d) * speed;
  // a push beside its centre turns a solid ball 2.5 times as fast as one at its edge moves it
  const spin = 2.5 * OFFSET;
  cue.rx = cue.vx * spin * top;
  cue.ry = cue.vy * spin * top;
  cue.s = -speed * spin * side;
}

/** What the cloth does to a moving ball in one step. */
function drag(b: Ball) {
  const ux = b.vx - b.rx;
  const uy = b.vy - b.ry;
  const slip = distance(ux, uy);
  const lost = SLIDE * STEP;
  if (slip > 3.5 * lost) {
    const k = lost / slip;
    b.vx -= k * ux;
    b.vy -= k * uy;
    b.rx += 2.5 * k * ux;
    b.ry += 2.5 * k * uy;
  } else {
    // it grips the cloth and rolls from here on
    const vx = (5 * b.vx + 2 * b.rx) / 7;
    const vy = (5 * b.vy + 2 * b.ry) / 7;
    const v = distance(vx, vy);
    const k = v > ROLL * STEP ? 1 - (ROLL * STEP) / v : 0;
    b.vx = b.rx = vx * k;
    b.vy = b.ry = vy * k;
  }
  b.s = b.s > 0 ? Math.max(0, b.s - TWIST * STEP) : Math.min(0, b.s + TWIST * STEP);
}

/** Two balls meet: they swap the part of their speed that points at each other, less what the bounce costs. */
function collide(a: Ball, b: Ball) {
  const d = distance(b.x - a.x, b.y - a.y);
  const nx = (b.x - a.x) / d;
  const ny = (b.y - a.y) / d;
  const push = (((a.vx - b.vx) * nx + (a.vy - b.vy) * ny) * (1 + BALL_BOUNCE)) / 2;
  a.vx -= push * nx;
  a.vy -= push * ny;
  b.vx += push * nx;
  b.vy += push * ny;
}

/**
 * A touch in a cluster, above all the break. A push needs a moment to pass through a ball, and by then the next ones push
 * back, so for that moment they are springs. One touch after the other would send two balls flying and leave the rest.
 */
function crunch(balls: Ball[], a: Ball, b: Ball): boolean {
  const group = [a, b];
  const links: { a: Ball; b: Ball; nx: number; ny: number; deep: number }[] = [];
  for (let i = 0; i < group.length; i++) {
    const p = group[i];
    for (const q of balls) {
      const k = group.indexOf(q);
      if (q.pocket >= 0 || (k >= 0 && k <= i)) continue;
      const d = distance(q.x - p.x, q.y - p.y);
      if (d > 2 * R + TIGHT) continue;
      if (k < 0) group.push(q);
      links.push({ a: p, b: q, nx: (q.x - p.x) / d, ny: (q.y - p.y) / d, deep: 2 * R - d });
    }
  }
  if (links.length < 2) return false;
  const tick = 4e-6;
  for (let n = 0, busy = true; busy && n < 2000; n++) {
    busy = false;
    for (const l of links) {
      const v = (l.a.vx - l.b.vx) * l.nx + (l.a.vy - l.b.vy) * l.ny;
      l.deep += v * tick;
      busy ||= v > 0 || l.deep > 0;
      if (l.deep <= 0) continue;
      // hard as a real ball, and a little weaker on the way out: that is what the bounce costs
      const push =
        9.8e7 * l.deep * Math.sqrt(l.deep) * tick * (v < 0 ? BALL_BOUNCE * BALL_BOUNCE : 1);
      l.a.vx -= push * l.nx;
      l.a.vy -= push * l.ny;
      l.b.vx += push * l.nx;
      l.b.vy += push * l.ny;
    }
  }
  return true;
}

/** A ball meets rubber that pushes towards (nx, ny). The rubber also grips its surface, so spin turns into speed and back. */
function rebound(b: Ball, nx: number, ny: number) {
  const tx = -ny;
  const ty = nx;
  const vn = b.vx * nx + b.vy * ny;
  const push = -(1 + RUBBER_BOUNCE) * FLAT * vn;
  // how fast its surface slips over the rubber: along the cushion, and up or down
  const along = b.vx * tx + b.vy * ty + RISE * (b.rx * tx + b.ry * ty) - FLAT * b.s;
  const down = -(RISE * vn + b.rx * nx + b.ry * ny);
  const slip = distance(along, down);
  const grip = slip ? Math.min(RUBBER_GRIP * push, (2 / 7) * slip) / slip : 0;
  const jt = -grip * along;
  const jd = -grip * down;
  const out = FLAT * push - RISE * jd;
  b.vx += out * nx + jt * tx;
  b.vy += out * ny + jt * ty;
  b.rx += 2.5 * (RISE * jt * tx - jd * nx);
  b.ry += 2.5 * (RISE * jt * ty - jd * ny);
  b.s -= 2.5 * FLAT * jt;
}

/** The time until something at (px, py) with the speed (vx, vy) is `reach` away from the origin, coming from outside. */
function meet(px: number, py: number, vx: number, vy: number, reach: number) {
  const b = px * vx + py * vy;
  if (b >= 0) return Infinity;
  const c = px * px + py * py - reach * reach;
  if (c <= 0) return 0;
  const root = b * b - (vx * vx + vy * vy) * c;
  return root < 0 ? Infinity : c / (Math.sqrt(root) - b);
}

/** The next touch on the table: ball `a` with ball `b`, with a pocket, or with the rubber at (x, y). */
interface Touch {
  after: number;
  a: Ball | null;
  b: Ball | null;
  pocket: number;
  x: number;
  y: number;
}

/** Looks for the first thing the moving ball number i of the list will touch, and notes it if it comes sooner. */
function look(balls: Ball[], i: number, touch: Touch) {
  const p = balls[i];
  for (let k = 0; k < balls.length; k++) {
    const q = balls[k];
    // two moving balls are looked at once, by the first of them
    if (q.pocket >= 0 || (k <= i && (k === i || q.vx !== 0 || q.vy !== 0))) continue;
    const t = meet(q.x - p.x, q.y - p.y, q.vx - p.vx, q.vy - p.vy, 2 * R);
    if (t >= touch.after) continue;
    touch.after = t;
    touch.a = p;
    touch.b = q;
  }

  const nearX = R + Math.abs(p.vx) * touch.after;
  const nearY = R + Math.abs(p.vy) * touch.after;
  if (p.x > nearX && p.x < LENGTH - nearX && p.y > nearY && p.y < WIDTH - nearY) return;

  for (let k = 0; k < POCKETS.length; k++) {
    const t = meet(p.x - POCKETS[k].x, p.y - POCKETS[k].y, p.vx, p.vy, POCKETS[k].reach);
    if (t >= touch.after) continue;
    touch.after = t;
    touch.a = p;
    touch.b = null;
    touch.pocket = k;
  }
  for (const l of LINES) {
    const v = p.vy * l.tx - p.vx * l.ty;
    const far = (p.y - l.y) * l.tx - (p.x - l.x) * l.ty - R;
    if (v >= 0 || far < -1) continue;
    const t = Math.max(0, far / -v);
    if (t >= touch.after) continue;
    const at = (p.x + p.vx * t - l.x) * l.tx + (p.y + p.vy * t - l.y) * l.ty;
    if (at < 0 || at > l.length) continue;
    touch.after = t;
    touch.a = p;
    touch.b = null;
    touch.pocket = -1;
    touch.x = l.x + at * l.tx;
    touch.y = l.y + at * l.ty;
  }
  for (const tip of TIPS) {
    const t = meet(p.x - tip[0], p.y - tip[1], p.vx, p.vy, R);
    if (t >= touch.after) continue;
    touch.after = t;
    touch.a = p;
    touch.b = null;
    touch.pocket = -1;
    touch.x = tip[0];
    touch.y = tip[1];
  }
}

/** Where a ball gets to on a straight way, for the guide line: the spot, and the ball or the pocket it meets there. */
export function reach(balls: Ball[], ball: Ball, dx: number, dy: number) {
  const d = distance(dx, dy);
  const touch: Touch = { after: Infinity, a: null, b: null, pocket: -1, x: 0, y: 0 };
  const still = balls.map((b) => ({
    ...b,
    vx: b.id === ball.id ? dx / d : 0,
    vy: b.id === ball.id ? dy / d : 0,
  }));
  look(still, balls.indexOf(ball), touch);
  const { after, b, pocket } = touch;
  return {
    x: ball.x + (dx / d) * after,
    y: ball.y + (dy / d) * after,
    far: after,
    ball: b?.id ?? 0,
    pocket: b ? -1 : pocket,
  };
}

/**
 * One step of the clock. Within it the balls move in straight lines from touch to touch, each at its exact time, so
 * nothing passes through anything at any speed. False once all balls lie still.
 */
export function step(balls: Ball[], log: Log): boolean {
  let moving = false;
  for (const b of balls) {
    if (b.pocket >= 0) continue;
    const rolls = b.vx !== 0 || b.vy !== 0 || b.rx !== 0 || b.ry !== 0;
    if (rolls || b.s) drag(b);
    moving ||= rolls;
  }
  if (!moving) return false;

  let time = STEP;
  // far more touches than a step can hold: should the balls ever jam, they wait for the next step
  for (let n = 0; n < 1000; n++) {
    const touch: Touch = { after: time, a: null, b: null, pocket: -1, x: 0, y: 0 };
    for (let i = 0; i < balls.length; i++)
      if (balls[i].pocket < 0 && (balls[i].vx !== 0 || balls[i].vy !== 0)) look(balls, i, touch);

    const { a, b, after } = touch;
    for (const p of balls) {
      if (p.pocket >= 0 || (p.vx === 0 && p.vy === 0)) continue;
      p.x += p.vx * after;
      p.y += p.vy * after;
    }
    if (!a) break;
    time -= after;
    if (b) {
      if (!crunch(balls, a, b)) collide(a, b);
      if (a.id === 0 && !log.first) {
        log.first = b.id;
        log.cushions = 0;
      }
    } else if (touch.pocket >= 0) {
      a.pocket = touch.pocket;
      log.potted.push({ id: a.id, pocket: touch.pocket });
    } else {
      rebound(a, (a.x - touch.x) / R, (a.y - touch.y) / R);
      log.cushions |= 1 << a.id;
    }
  }
  return true;
}

export const newLog = (): Log => ({ first: 0, cushions: 0, potted: [] });

/** A whole shot at once, until all balls lie still. */
export function play(balls: Ball[], shot: Shot): Log {
  const log = newLog();
  strike(balls[0], shot);
  for (let n = 0; n < LONGEST && step(balls, log); n++);
  for (const b of balls) b.vx = b.vy = b.rx = b.ry = b.s = 0;
  return log;
}
