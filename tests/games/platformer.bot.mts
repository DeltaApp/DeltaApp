// A player made of patience: it searches through the real rules (step() of engine.ts, foes and all) for the keys that lead
// from where Glim is to a goal. Used to prove that the world can be finished, and to try out rooms while they are drawn.
import { copy, step } from '../../src/lib/games/platformer/engine.ts';
import { KEY, solid, type World } from '../../src/lib/games/platformer/state.ts';
import { T, TILE, roomAt, type Room } from '../../src/lib/games/platformer/world.ts';

const { LEFT, RIGHT, DOWN, JUMP, FLARE, SQUALL } = KEY;
/** Steps for which one choice of keys is held. */
const HOLD = 5;

export interface Goal {
  name: string;
  /** tiles of the open room that lead there, for the sense of direction */
  tiles(w: World): number[];
  done(w: World): boolean;
}

/** A thing in the open room: touched, or lit if it is a beacon. */
export function thing(room: Room, id: string): Goal {
  const i = room.things.findIndex((t) => t.id === id);
  if (i < 0) throw new Error(`no ${id} in ${room.id}`);
  const t = room.things[i];
  return {
    name: id,
    tiles: () => [t.y * room.w + t.x],
    done: (w) =>
      w.room === room &&
      (t.kind === 'mooring'
        ? w.progress.mooring === room.id && Math.abs(w.glim.x - t.x * TILE) < TILE
        : !!(w.taken & (1 << i))),
  };
}

/** Another room, by any opening that leads there, or by those at one side of the world position given. */
export function exit(
  room: Room,
  to: string,
  only: (x: number, y: number) => boolean = () => true,
): Goal {
  const tiles: number[] = [];
  for (let y = 0; y < room.h; y++)
    for (let x = 0; x < room.w; x++) {
      const steps = [
        x === 0 && [-1, 0],
        x === room.w - 1 && [1, 0],
        y === 0 && [0, -1],
        y === room.h - 1 && [0, 1],
      ].filter(Boolean) as number[][];
      if (solid(room.tiles[y * room.w + x]) || !only(x, y)) continue;
      if (steps.some(([dx, dy]) => roomAt(room.x + x + dx, room.y + y + dy)?.id === to))
        tiles.push(y * room.w + x);
    }
  if (!tiles.length) throw new Error(`${room.id} does not lead to ${to}`);
  return { name: `> ${to}`, tiles: () => tiles, done: (w) => w.room.id === to && !w.veil };
}

export function place(room: Room, x: number, y: number): Goal {
  return {
    name: `${x}, ${y}`,
    tiles: () => [y * room.w + x],
    done: (w) =>
      w.room === room &&
      w.glim.ground &&
      Math.abs(w.glim.x + 5 - x * TILE - 8) < 12 &&
      Math.abs(w.glim.y + 14 - (y + 1) * TILE) < 2,
  };
}

/** Steps it takes at least from every tile to the goal, as if Glim could fly: only a direction to try first. */
function distances(w: World, goal: number[]): Float64Array {
  const { w: across, h: down } = w.room;
  const far = new Float64Array(across * down).fill(Infinity);
  let edge = goal.slice();
  for (const i of edge) far[i] = 0;
  while (edge.length) {
    const next: number[] = [];
    for (const i of edge) {
      const [x, y] = [i % across, Math.floor(i / across)];
      for (const [dx, dy, cost] of [
        [1, 0, 8.6],
        [-1, 0, 8.6],
        [0, 1, 6],
        [0, -1, 6],
        [1, 1, 9],
        [-1, 1, 9],
        [1, -1, 9],
        [-1, -1, 9],
      ]) {
        const [nx, ny] = [x + dx, y + dy];
        if (nx < 0 || ny < 0 || nx >= across || ny >= down) continue;
        const j = ny * across + nx;
        const t = w.tiles[j];
        if (
          t === T.SOLID ||
          t === T.GATE ||
          t === T.SPINES ||
          t === T.BRINE ||
          (t === T.NET && !w.progress.squall)
        )
          continue;
        if (dx && dy && (solid(w.tiles[y * across + nx]) || solid(w.tiles[ny * across + x])))
          continue;
        const f = far[i] + cost + (t === T.CRACK ? 20 : 0);
        if (f < far[j]) {
          far[j] = f;
          next.push(j);
        }
      }
    }
    edge = next;
  }
  return far;
}

interface Way {
  w: World;
  /** steps so far, and with the guess for the rest */
  cost: number;
  rank: number;
  from?: Way;
  keys: number;
  steps: number;
}

/** The smallest rank first. */
class Heap {
  all: Way[] = [];
  push(n: Way) {
    const a = this.all;
    let i = a.push(n) - 1;
    while (i) {
      const up = (i - 1) >> 1;
      if (a[up].rank <= n.rank) break;
      a[i] = a[up];
      i = up;
    }
    a[i] = n;
  }
  pop(): Way | undefined {
    const a = this.all;
    const top = a[0];
    const last = a.pop();
    if (!last || !a.length) return top;
    let i = 0;
    for (;;) {
      let kid = 2 * i + 1;
      if (kid >= a.length) break;
      if (kid + 1 < a.length && a[kid + 1].rank < a[kid].rank) kid++;
      if (a[kid].rank >= last.rank) break;
      a[i] = a[kid];
      i = kid;
    }
    a[i] = last;
    return top;
  }
}

/** Two states that look the same here are tried only once. */
function likeness(w: World): number {
  const g = w.glim;
  let key = (g.x + 64) >> 2;
  key = key * 1024 + ((g.y + 64) >> 2);
  key = key * 8 + Math.round(g.vx / 56) + 4;
  key = key * 12 + Math.round(g.vy / 45) + 5;
  key = key * 2 + Number(g.ground);
  key = key * 2 + Number(g.hold > 0);
  key = key * 2 + Number(!!(w.keys & JUMP));
  key = key * 2 + Number(g.fresh);
  key = key * 2 + Number(g.gustRest > 0);
  let rest = w.progress.opened.length;
  for (const r of w.rotten) rest = rest * 3 + (r.t ? (r.t < 28 ? 1 : 2) : 0);
  if (w.lifts.length) rest = rest * 64 + ((w.tick >> 4) & 63);
  return key * 4096 + (rest % 4096);
}

export interface Found {
  world: World;
  keys: number[];
  tried: number;
}

export interface Search {
  /** how many states to look at before giving up */
  limit?: number;
  /** what a lost flame costs, in steps */
  pain?: number;
  /** how much to trust the sense of direction */
  greed?: number;
  /** collects every tile that Glim has been in, for drawings */
  seen?: Set<number>;
}

export function seek(
  start: World,
  goal: Goal,
  { limit = 400_000, pain = 200, greed = 1.6, seen }: Search = {},
): Found | undefined {
  let map = distances(start, goal.tiles(start));
  let opened = start.progress.opened.length;
  const guess = (w: World) => {
    const g = w.glim;
    const x = Math.max(0, Math.min(w.room.w - 1, Math.floor((g.x + 5) / TILE)));
    const y = Math.max(0, Math.min(w.room.h - 1, Math.floor((g.y + 7) / TILE)));
    const far = map[y * w.room.w + x];
    return Number.isFinite(far) ? far : 2000;
  };
  const heap = new Heap();
  const known = new Map<number, number>();
  heap.push({ w: copy(start), cost: 0, rank: 0, keys: start.keys, steps: 0 });
  let tried = 0;
  for (let at = heap.pop(); at && tried < limit; at = heap.pop()) {
    if (goal.done(at.w)) {
      const keys: number[] = [];
      for (let n: Way | undefined = at; n?.from; n = n.from)
        for (let i = 0; i < n.steps; i++) keys.push(n.keys);
      return { world: at.w, keys: keys.reverse(), tried };
    }
    tried++;
    if (at.w.progress.opened.length !== opened) {
      // something has opened: the way may be another one now
      opened = at.w.progress.opened.length;
      map = distances(at.w, goal.tiles(at.w));
    }
    const { glim: g, progress, veil } = at.w;
    const moves: number[] = [];
    if (veil) moves.push(at.keys & (LEFT | RIGHT));
    else {
      const jump =
        at.keys & JUMP
          ? g.hold > 0 || g.vy < -40
          : g.ground || g.coyote > 0 || (progress.hooks && (g.wall || g.grip));
      const gust = progress.squall && g.fresh && !g.gustRest && !g.gust && !(at.keys & SQUALL);
      const flare = !g.swing && !(at.keys & FLARE) && worthFlaring(at.w);
      for (const dir of [RIGHT, LEFT, 0]) {
        moves.push(dir);
        if (jump) moves.push(dir | JUMP);
        if (gust && dir) moves.push(dir | SQUALL | (at.keys & JUMP));
        if (flare) moves.push(dir | FLARE);
      }
      // through planks
      if (g.ground) moves.push(DOWN);
    }
    for (const keys of moves) {
      const w = copy(at.w);
      const before = w.glim.health;
      const room = w.room;
      let steps = 0;
      for (; steps < HOLD || (w.veil && steps < 200); steps++) {
        step(w, keys);
        if (goal.done(w) || w.then === 'moor') {
          steps++;
          break;
        }
      }
      if (w.then === 'moor' || (w.room !== room && !goal.done(w))) continue;
      seen?.add(Math.floor((w.glim.y + 7) / TILE) * w.room.w + Math.floor((w.glim.x + 5) / TILE));
      const cost = at.cost + steps + Math.max(0, before - w.glim.health) * pain;
      const key = likeness(w);
      if ((known.get(key) ?? Infinity) <= cost) continue;
      known.set(key, cost);
      heap.push({
        w,
        cost,
        rank: cost + greed * (goal.done(w) ? 0 : guess(w)),
        from: at,
        keys,
        steps,
      });
    }
  }
  return undefined;
}

/** Something a flare can reach within the next moment. */
function worthFlaring(w: World): boolean {
  const g = w.glim;
  const near = (x: number, y: number) => Math.abs(x - g.x - 5) < 44 && Math.abs(y - g.y - 7) < 26;
  if (w.foes.some((f) => near(f.x + f.w / 2, f.y + f.h / 2))) return true;
  if (
    w.room.things.some(
      (t, i) =>
        t.kind === 'beacon' && !(w.taken & (1 << i)) && near(t.x * TILE + 8, t.y * TILE + 8),
    )
  )
    return true;
  const [x, y] = [Math.floor((g.x + 5) / TILE), Math.floor((g.y + 7) / TILE)];
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -2; dx <= 2; dx++)
      if (w.tiles[(y + dy) * w.room.w + x + dx] === T.CRACK) return true;
  return false;
}

/** The room as text with the way through it, for the person who draws rooms. */
export function sketch(start: World, keys: number[]): string {
  const w = copy(start);
  const { room } = w;
  const marks = [...room.tiles].map((t) => '.#=^~-%&|'[t]);
  for (const t of room.things)
    marks[t.y * room.w + t.x] = (
      {
        mooring: 'M',
        beacon: 'L',
        float: 'o',
        letter: 'b',
        flask: 'F',
        hooks: 'H',
        squall: 'S',
      } as const
    )[t.kind];
  for (const k of keys) {
    if (w.room !== room) break;
    const [x, y] = [Math.floor((w.glim.x + 5) / TILE), Math.floor((w.glim.y + 7) / TILE)];
    if (marks[y * room.w + x] === '.') marks[y * room.w + x] = '*';
    step(w, k);
  }
  return Array.from({ length: room.h }, (_, y) =>
    marks.slice(y * room.w, (y + 1) * room.w).join(''),
  ).join('\n');
}
