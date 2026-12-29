// Goes everywhere. From one entrance it tries every key in every place of a room through the real step(), without foes, and
// keeps which state leads to which. So it knows what can be reached, and from where there is no way back.
import { copy, enter, newWorld, step } from '../../src/lib/games/platformer/engine.ts';
import { KEY, type World } from '../../src/lib/games/platformer/state.ts';
import {
  ROOMS,
  START,
  T,
  TILE,
  newProgress,
  roomById,
  type Progress,
  type Room,
} from '../../src/lib/games/platformer/world.ts';

const { LEFT, RIGHT, DOWN, JUMP, FLARE, SQUALL } = KEY;
/** Steps for which one choice of keys is held. */
const HOLD = 4;

/** Two states that look the same here count as one. The place and the rest are two numbers, as big ones make a slow Map. */
function likeness(w: World): [place: number, rest: number] {
  const g = w.glim;
  let place = Math.floor((g.x + 64) / 6);
  place = place * 512 + Math.floor((g.y + 64) / 5);
  place = place * 19 + Math.round(g.vx / 28) + 9;
  let key = Math.round(g.vy / 45) + 5;
  key = key * 2 + Number(g.ground);
  key = key * 2 + Number(g.hold > 0);
  key = key * 2 + Number(!!(w.keys & JUMP));
  key = key * 2 + Number(!g.fresh || g.gustRest > 0 || !w.progress.squall);
  let rest = Number(g.swing > 8);
  for (const r of w.rotten) rest = rest * 2 + Number(r.t >= 28);
  // the clock only matters beside a lift
  const near = w.room.lifts.findIndex((l) => {
    const [x, y] = [g.x / TILE, g.y / TILE];
    return (
      x > Math.min(l.x, l.x + l.dx) - 3 &&
      x < Math.max(l.x, l.x + l.dx) + l.w + 3 &&
      y > Math.min(l.y, l.y + l.dy) - 4 &&
      y < Math.max(l.y, l.y + l.dy) + 3
    );
  });
  if (near >= 0) {
    const round = 2 * (w.room.lifts[near].time + 40);
    rest = rest * 13 + 1 + Math.floor(((w.tick % round) / round) * 12);
  }
  return [place, key * 512 + (rest % 512)];
}

export interface Way {
  /** `<room> <x> <y>`: where one comes in on the other side */
  to: string;
  world: World;
}

/** One room with one set of abilities and open barriers. */
export class Survey {
  /** worlds that are still to be looked at */
  #worlds = new Map<number, World>();
  /** the tile Glim is in, for every state, and whether it stands */
  tiles: number[] = [];
  stands: boolean[] = [];
  #known = new Map<number, Map<number, number>>();
  /** which state leads to which, in pairs */
  #edges = new Int32Array(1 << 16);
  #count = 0;
  #todo: number[] = [];
  entrances = new Map<string, number>();
  ways = new Map<string, Way>();
  /** states that go through a way */
  #through = new Map<string, number[]>();
  /** things touched and barriers that can be opened, the first state each */
  finds = new Set<string>();
  opens = new Set<string>();

  constructor(
    readonly room: Room,
    readonly limit = 2_000_000,
  ) {}

  #add(w: World, from: number): number {
    const [place, rest] = likeness(w);
    let here = this.#known.get(place);
    if (!here) this.#known.set(place, (here = new Map()));
    let i = here.get(rest);
    if (i === undefined) {
      i =
        this.tiles.push(
          Math.floor((w.glim.y + 7) / TILE) * this.room.w + Math.floor((w.glim.x + 5) / TILE),
        ) - 1;
      this.stands.push(w.glim.ground);
      this.#worlds.set(i, w);
      here.set(rest, i);
      this.#todo.push(i);
      if (i > this.limit) throw new Error(`${this.room.id}: too many states`);
    }
    if (from >= 0 && from !== i) {
      if (this.#count + 2 > this.#edges.length) {
        const more = new Int32Array(this.#edges.length * 2);
        more.set(this.#edges);
        this.#edges = more;
      }
      this.#edges[this.#count++] = from;
      this.#edges[this.#count++] = i;
    }
    return i;
  }

  come(name: string, w: World): void {
    if (this.entrances.has(name)) return;
    const start = copy(w);
    start.foes = [];
    this.entrances.set(name, this.#add(start, -1));
    while (this.#todo.length) this.#look(this.#todo.pop()!);
  }

  #look(i: number): void {
    const at = this.#worlds.get(i)!;
    this.#worlds.delete(i);
    const g = at.glim;
    const { hooks, squall } = at.progress;
    const jump =
      at.keys & JUMP
        ? g.hold > 0 || g.vy < -40
        : g.ground || g.coyote > 0 || (hooks && (g.wall !== 0 || g.grip > 0));
    const gust = squall && g.fresh && !g.gustRest && !g.gust && !(at.keys & SQUALL);
    const moves: number[] = [];
    for (const dir of [RIGHT, LEFT, 0]) {
      moves.push(dir);
      if (jump) moves.push(dir | JUMP);
      if (gust && dir) moves.push(dir | SQUALL | (at.keys & JUMP));
    }
    if (g.ground) moves.push(DOWN);
    if (!g.swing && !(at.keys & FLARE) && this.#mayOpen(at))
      moves.push(FLARE | LEFT, FLARE | RIGHT, FLARE);
    for (const keys of moves) {
      const w = copy(at);
      for (let n = 0; n < HOLD && !w.veil; n++) step(w, keys);
      // urchins and brine lead back to good ground, and nobody is ever out of flames here
      w.glim.health = w.glim.max;
      if (w.then === 'back') while (w.veil) step(w, 0);
      w.glim.hurt = w.glim.stun = 0;
      if (w.veil) {
        const { room, x, y } = w.goal!;
        const to = `${room.id} ${Math.floor((x + 5) / TILE)} ${Math.floor((y + 7) / TILE)}`;
        if (!this.ways.has(to)) {
          while (w.veil) step(w, keys & (LEFT | RIGHT));
          this.ways.set(to, { to, world: w });
          this.#through.set(to, []);
        }
        this.#through.get(to)!.push(i);
        continue;
      }
      for (const [n, t] of this.room.things.entries())
        if (t.kind !== 'beacon' && w.taken & (1 << n)) this.finds.add(t.id);
      if (this.room.things.some((t) => t.kind === 'mooring') && w.progress.mooring === this.room.id)
        this.finds.add(this.room.id);
      if (w.progress.opened.length !== at.progress.opened.length) {
        // what lies behind is looked at by another survey
        for (const id of w.progress.opened)
          if (!at.progress.opened.includes(id)) this.opens.add(id);
        continue;
      }
      // abilities found here are for the next survey as well
      w.progress = at.progress;
      this.#add(w, i);
    }
  }

  #mayOpen(w: World): boolean {
    const g = w.glim;
    const { room } = this;
    if (
      room.things.some(
        (t, i) =>
          t.kind === 'beacon' &&
          !(w.taken & (1 << i)) &&
          Math.abs(t.x * TILE + 3 - g.x) < 40 &&
          Math.abs(t.y * TILE - g.y) < 32,
      )
    )
      return true;
    const [x, y] = [Math.floor((g.x + 5) / TILE), Math.floor((g.y + 7) / TILE)];
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -2; dx <= 2; dx++)
        if (w.tiles[(y + dy) * room.w + x + dx] === T.CRACK) return true;
    return false;
  }

  near(kind: string): number[] {
    const t = this.room.things.find((o) => o.kind === kind)!;
    return this.tiles.flatMap((at, i) => (at === t.y * this.room.w + t.x ? [i] : []));
  }

  /** The room as text: a dot wherever Glim can be, an x where there is no way on from. */
  draw(good?: Uint8Array): string {
    const marks = [...this.room.tiles].map((t) => ' #=^~-%&|'[t]);
    this.tiles.forEach((at, i) => {
      if (good && !good[i] && this.stands[i]) marks[at] = 'x';
      else if (marks[at] === ' ') marks[at] = '.';
    });
    for (const t of this.room.things)
      marks[t.y * this.room.w + t.x] = this.finds.has(t.id) || this.opens.has(t.id) ? '+' : '!';
    return Array.from({ length: this.room.h }, (_, y) =>
      marks.slice(y * this.room.w, (y + 1) * this.room.w).join(''),
    ).join('\n');
  }

  /** Every state from which one of these can be reached. */
  back(ways: Iterable<string>, more: number[] = []): Uint8Array {
    const good = new Uint8Array(this.tiles.length);
    // who leads to state i: from[at[i]] to from[at[i + 1] - 1]
    const at = new Int32Array(this.tiles.length + 1);
    const from = new Int32Array(this.#count / 2);
    for (let e = 1; e < this.#count; e += 2) at[this.#edges[e]]++;
    for (let i = 1; i < at.length; i++) at[i] += at[i - 1];
    for (let e = 0; e < this.#count; e += 2) from[--at[this.#edges[e + 1]]] = this.#edges[e];
    const todo = [...more, ...[...ways].flatMap((to) => this.#through.get(to) ?? [])];
    while (todo.length) {
      const i = todo.pop()!;
      if (good[i]) continue;
      good[i] = 1;
      for (let e = at[i]; e < at[i + 1]; e++) todo.push(from[e]);
    }
    return good;
  }
}

export interface World2 {
  progress: Progress;
  finds: Set<string>;
  surveys: Survey[];
  /** places that are reached and lead nowhere: `<room> <x> <y>` */
  traps: string[];
}

const cache = new Map<string, Survey>();
function survey(room: Room, p: Progress): Survey {
  const own = p.opened.filter((id) => id.startsWith(`${room.id}/`)).sort();
  const key = [room.id, p.hooks, p.squall, ...own].join(' ');
  let s = cache.get(key);
  if (!s) cache.set(key, (s = new Survey(room)));
  return s;
}

/** Everything that can be reached with what one has, stage after stage: what a stage finds is there in the next one. */
export function explore(without: string[] = [], say: (line: string) => void = () => {}): World2 {
  const progress = newProgress();
  const finds = new Set<string>();
  const traps = new Set<string>();
  let surveys: Survey[] = [];
  for (;;) {
    const reached = new Map<string, { s: Survey; names: Set<string> }>();
    const todo: Way[] = [];
    const start = newWorld(progress, { grace: false, unhurt: true });
    const come = (to: string, w: World) => {
      const room = roomById(to.split(' ')[0]);
      const s = survey(room, progress);
      const seen = reached.get(room.id) ?? { s, names: new Set() };
      reached.set(room.id, seen);
      if (seen.names.has(to)) return;
      seen.names.add(to);
      const inside = copy(w);
      inside.progress = progress;
      const { x, y } = w.glim;
      const { vx, vy } = w.glim;
      enter(inside, room, x, y);
      Object.assign(inside.glim, { vx, vy });
      const t = Date.now();
      s.come(to, inside);
      if (Date.now() - t > 500) say(`${to}: ${s.tiles.length} states, ${Date.now() - t} ms`);
      todo.push(...s.ways.values());
    };
    come(`${START} 3 0`, start);
    while (todo.length) {
      const { to, world } = todo.pop()!;
      come(to, world);
    }
    surveys = [...reached.values()].map((r) => r.s);
    // the ones of the stage before are not needed again
    for (const [key, s] of cache) if (!surveys.includes(s)) cache.delete(key);
    // back from the first mooring to everywhere
    const safe = new Set<string>();
    let good = new Map<Survey, Uint8Array>();
    for (let size = -1; size !== safe.size; ) {
      size = safe.size;
      good = new Map();
      for (const { s, names } of reached.values()) {
        const g = s.back(safe, s.room.id === START ? s.near('mooring') : []);
        good.set(s, g);
        for (const name of names) if (g[s.entrances.get(name)!]) safe.add(name);
      }
    }
    let stuck = 0;
    for (const [s, g] of good) {
      const [stand, fine] = [new Set<number>(), new Set<number>()];
      s.tiles.forEach((at, i) => s.stands[i] && (g[i] ? fine : stand).add(at));
      for (const at of stand)
        if (!fine.has(at)) {
          stuck++;
          traps.add(`${s.room.id} ${at % s.room.w} ${Math.floor(at / s.room.w)}`);
        }
    }
    say(
      `with hooks ${progress.hooks}, squall ${progress.squall}, ${progress.opened.length} open: ${stuck} places without a way back to the first mooring`,
    );
    const before = progress.opened.length + Number(progress.hooks) + Number(progress.squall);
    for (const s of surveys) {
      for (const id of s.finds) finds.add(id);
      for (const id of s.opens)
        if (!progress.opened.includes(id) && !without.includes(id)) progress.opened.push(id);
    }
    for (const kind of ['hooks', 'squall'] as const)
      if (!without.includes(kind) && [...finds].some((id) => id.includes(`/${kind}`)))
        progress[kind] = true;
    // the last beacon opens the gate
    for (const { things, barriers } of ROOMS) {
      const beacons = things.filter((t) => t.kind === 'beacon');
      if (beacons.length && beacons.every((t) => progress.opened.includes(t.id)))
        for (const b of barriers)
          if (b.tile === T.GATE && !progress.opened.includes(b.id) && !without.includes(b.id))
            progress.opened.push(b.id);
    }
    if (progress.opened.length + Number(progress.hooks) + Number(progress.squall) === before) break;
  }
  return { progress, finds, surveys, traps: [...traps] };
}

/** Openings in the border of a room that do not fit the room behind it. */
export function misfits(): string[] {
  const out: string[] = [];
  for (const r of ROOMS)
    for (let y = 0; y < r.h; y++)
      for (let x = 0; x < r.w; x++) {
        if (r.tiles[y * r.w + x] === T.SOLID) continue;
        for (const [dx, dy] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ]) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx >= 0 && ny >= 0 && nx < r.w && ny < r.h) continue;
          const o = ROOMS.find(
            (q) =>
              r.x + nx >= q.x && r.y + ny >= q.y && r.x + nx < q.x + q.w && r.y + ny < q.y + q.h,
          );
          if (!o) out.push(`${r.id} ${x} ${y} opens to nothing`);
          else if (o.tiles[(r.y + ny - o.y) * o.w + r.x + nx - o.x] === T.SOLID)
            out.push(`${r.id} ${x} ${y} opens to a wall of ${o.id}`);
        }
      }
  for (const [i, a] of ROOMS.entries())
    for (const b of ROOMS.slice(i + 1))
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)
        out.push(`${a.id} and ${b.id} overlap`);
  return out;
}
