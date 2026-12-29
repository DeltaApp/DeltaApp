// What is going on in the open room, and how bodies move through its tiles.

import { T, TILE, indexOf, type FoeKind, type Lift, type Progress, type Room } from './world';

/** Length of a step in seconds. All speeds are pixels per second, all durations are steps. */
export const DT = 1 / 60;

export const KEY = { LEFT: 1, RIGHT: 2, DOWN: 4, JUMP: 8, FLARE: 16, SQUALL: 32 } as const;

/** x and y are the upper left corner, px and py where it was a step ago (the stage draws between the two). */
export interface Body {
  x: number;
  y: number;
  px: number;
  py: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
}

export interface Glim extends Body {
  face: 1 | -1;
  ground: boolean;
  health: number;
  max: number;
  /** steps left in which a jump still works after leaving the ground */
  coyote: number;
  /** steps for which a key pressed too early is remembered */
  jumpKey: number;
  squallKey: number;
  flareKey: number;
  /** steps for which holding the key still carries a jump up */
  hold: number;
  /** going up because of a jump, so letting go of the key ends it */
  jumped: boolean;
  /** side of the wall beside Glim, 0 without hooks or wall */
  wall: -1 | 0 | 1;
  /** sliding down that wall */
  sliding: boolean;
  /** steps left in which a jump off the last wall works, and the side of that wall */
  grip: number;
  side: -1 | 0 | 1;
  /** steps after a jump off a wall in which steering back to it does nothing */
  lock: number;
  /** steps left of a squall, the pause after it, and whether there is one left before the next ground or wall */
  gust: number;
  gustRest: number;
  fresh: boolean;
  /** steps left of a flare */
  swing: number;
  /** steps in which nothing can hurt, and those without control after a hit */
  hurt: number;
  stun: number;
  /** falling through planks */
  drop: number;
  /** index of the lift Glim stands on, or -1 */
  lift: number;
  /** last good ground, where brine and urchins send Glim back to */
  safeX: number;
  safeY: number;
}

export interface Foe extends Body {
  kind: FoeKind;
  face: 1 | -1;
  hp: number;
  state: string;
  /** steps left in this state */
  t: number;
  /** steps since a flare hit it, counting down; it cannot be hit again meanwhile */
  flash: number;
  /** where it lives */
  hx: number;
  hy: number;
  /** what it aims at */
  tx: number;
  ty: number;
  /** quarter turns of a barnacle: 0 on the floor, 1 on a wall at its left, 2 under a ceiling, 3 on a wall at its right */
  turn: number;
}

export interface Shot extends Body {
  /** `drop` is oil, it heals; everything else hurts */
  kind: 'glob' | 'wave' | 'stone' | 'drop';
  pull: number;
  t: number;
}

export type What =
  | 'jump'
  | 'land'
  | 'walljump'
  | 'squall'
  | 'flare'
  | 'hit'
  | 'clang'
  | 'felled'
  | 'hurt'
  | 'out'
  | 'spines'
  | 'moor'
  | 'float'
  | 'letter'
  | 'flask'
  | 'hooks'
  | 'squallfound'
  | 'drop'
  | 'beacon'
  | 'gate'
  | 'crack'
  | 'tear'
  | 'rotten'
  | 'warn'
  | 'dive'
  | 'spit'
  | 'pop'
  | 'splash'
  | 'slam'
  | 'rumble'
  | 'stun'
  | 'keeper'
  | 'room';

/** Something the eye or the ear should notice. */
export interface Happening {
  what: What;
  x: number;
  y: number;
  id?: string;
}

/** Help for the player that changes the rules. A slower game is the business of the clock outside. */
export interface Ease {
  unhurt: boolean;
  grace: boolean;
}

export interface World {
  room: Room;
  /** the tiles as they are now; copied before a change, so copies of a world can share them */
  tiles: Uint8Array;
  glim: Glim;
  foes: Foe[];
  shots: Shot[];
  lifts: { x: number; y: number; px: number; py: number; w: number }[];
  /** groups of rotten planks: t counts from the step on them */
  rotten: { tiles: number[]; t: number }[];
  /** bits of the things in this room that are found or lit */
  taken: number;
  progress: Progress;
  ease: Ease;
  /** steps since this room was entered */
  tick: number;
  /** steps in which everything stands still, so a hit is felt */
  freeze: number;
  /** a short darkness: steps left, its length, and what happens in the middle of it */
  veil: number;
  veilOf: number;
  then: '' | 'back' | 'moor' | 'room';
  goal?: { room: Room; x: number; y: number };
  /** foes felled, every third leaves a drop of oil */
  felled: number;
  /** steps since the great lamp was lit, 0 before */
  over: number;
  keys: number;
  events: Happening[];
}

export type Place = Pick<World, 'room' | 'tiles'>;

/** Keeps a body that touches an edge out of the tile behind it. */
const EPS = 0.001;

export const solid = (t: number) => t === T.SOLID || t >= T.CRACK;
const bears = (t: number) => t === T.PLANK || t === T.ROTTEN;

export const tileAt = (w: Place, tx: number, ty: number) => w.tiles[indexOf(w.room, tx, ty)];
export const cell = (v: number) => Math.floor(v / TILE);

/** No ground inside this rectangle. */
export function free(w: Place, x: number, y: number, bw: number, bh: number): boolean {
  for (let ty = cell(y + EPS); ty <= cell(y + bh - EPS); ty++)
    for (let tx = cell(x + EPS); tx <= cell(x + bw - EPS); tx++)
      if (solid(tileAt(w, tx, ty))) return false;
  return true;
}

/**
 * Moves a body sideways up to the first wall. Every column on the way is looked at, so no speed gets through one.
 * Returns the column that stopped it, or undefined.
 */
export function moveX(w: Place, b: Body, dx: number): number | undefined {
  if (!dx) return undefined;
  const way = dx > 0 ? 1 : -1;
  const edge = dx > 0 ? b.x + b.w - EPS : b.x + EPS;
  const top = cell(b.y + EPS);
  const bottom = cell(b.y + b.h - EPS);
  for (let tx = cell(edge) + way; way * tx <= way * cell(edge + dx); tx += way)
    for (let ty = top; ty <= bottom; ty++)
      if (solid(tileAt(w, tx, ty))) {
        b.x = dx > 0 ? tx * TILE - b.w : (tx + 1) * TILE;
        return tx;
      }
  b.x += dx;
  return undefined;
}

/** Moves a body up or down. Planks only stop what comes from above, and nothing with `through`. Returns 1 for a floor, -1 for a ceiling. */
export function moveY(w: Place, b: Body, dy: number, through = false): -1 | 0 | 1 {
  const left = cell(b.x + EPS);
  const right = cell(b.x + b.w - EPS);
  if (dy > 0) {
    const foot = b.y + b.h;
    for (let ty = Math.ceil((foot - EPS) / TILE); ty * TILE < foot + dy; ty++)
      for (let tx = left; tx <= right; tx++) {
        const t = tileAt(w, tx, ty);
        if (solid(t) || (!through && bears(t))) {
          b.y = ty * TILE - b.h;
          return 1;
        }
      }
  } else {
    for (let ty = cell(b.y + EPS) - 1; (ty + 1) * TILE > b.y + dy; ty--)
      for (let tx = left; tx <= right; tx++)
        if (solid(tileAt(w, tx, ty))) {
          b.y = (ty + 1) * TILE;
          return -1;
        }
  }
  b.y += dy;
  return 0;
}

export const overlap = (
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const approach = (v: number, to: number, by: number) =>
  v < to ? Math.min(v + by, to) : Math.max(v - by, to);

/** Steps a lift waits at both ends. */
const LIFT_WAIT = 40;

/** Where a lift is at a step: it leaves and arrives gently. */
export function liftAt(l: Lift, tick: number): { x: number; y: number } {
  const t = tick % (2 * (l.time + LIFT_WAIT));
  const back = t - l.time - LIFT_WAIT;
  const f = t < l.time ? t / l.time : back < 0 ? 1 : back < l.time ? 1 - back / l.time : 0;
  const s = f * f * (3 - 2 * f);
  return { x: (l.x + l.dx * s) * TILE, y: (l.y + l.dy * s) * TILE };
}

export function tell(w: World, what: What, x: number, y: number, id?: string): void {
  w.events.push({ what, x, y, id });
}
