// The rules of The Long Ebb. One call of step() is a sixtieth of a second. There is no DOM, no clock and no chance in
// here, so the same keys always lead to the same run.

import { guarded, newFoe, shoot, stepFoe } from './foes';
import { claw, lightKeeper, newKeeper, stepKeeper } from './keeper';
import {
  DT,
  KEY,
  approach,
  cell,
  free,
  liftAt,
  moveX,
  moveY,
  overlap,
  solid,
  tell,
  tileAt,
  type Ease,
  type Foe,
  type Glim,
  type World,
} from './state';
import { T, TILE, indexOf, roomAt, roomById, type Progress, type Room, type Thing } from './world';

// how Glim moves: pixels per second, and steps
const RUN = 112;
const ACCEL = 1100;
const TURN = 1700;
const STOP = 1300;
const AIR = 800;
const GLIDE = 450;
/** how fast speed above RUN is lost while still steering that way */
const EASE_OFF = 350;
const JUMP = 190;
/** longest and shortest time a jump keeps its full speed */
const HOLD = 10;
const TAP = 4;
/** what is left of a jump when the key is let go */
const CUT = 90;
const GRAVITY = 950;
/** at the top of a held jump everything takes a little longer */
const FLOAT = 475;
const FALL = 260;
const COYOTE = 6;
const COYOTE_LONG = 14;
/** a key pressed this many steps too early still counts */
const EARLY = 7;
const SLIDE = 45;
const KICK = 125;
const LOCK = 7;
const GRIP = 6;
const GUST = 250;
const GUST_TIME = 11;
const GUST_END = 130;
const GUST_REST = 20;
const SWING = 18;
export const REACH = 24;
const HURT = 72;
const STUN = 14;
/** pixels by which feet may miss an edge */
const LIP = 4;
const FLAMES = 4;
/** steps from the first touch until rotten planks fall, and until they are back */
const ROTTEN_HOLDS = 28;
const ROTTEN_BACK = 170;
/** every third foe leaves a drop of oil */
const DROP_EVERY = 3;

export function newWorld(progress: Progress, ease: Ease): World {
  const room = roomById(progress.mooring);
  const max = FLAMES + progress.flasks.length;
  const glim: Glim = {
    x: 0,
    y: 0,
    px: 0,
    py: 0,
    w: 10,
    h: 14,
    vx: 0,
    vy: 0,
    face: 1,
    ground: true,
    health: max,
    max,
    coyote: 0,
    jumpKey: 0,
    squallKey: 0,
    flareKey: 0,
    hold: 0,
    jumped: false,
    wall: 0,
    sliding: false,
    grip: 0,
    side: 0,
    lock: 0,
    gust: 0,
    gustRest: 0,
    fresh: true,
    swing: 0,
    hurt: 0,
    stun: 0,
    drop: 0,
    lift: -1,
    safeX: 0,
    safeY: 0,
  };
  const w: World = {
    room,
    tiles: room.tiles,
    glim,
    foes: [],
    shots: [],
    lifts: [],
    rotten: [],
    taken: 0,
    progress,
    ease,
    tick: 0,
    freeze: 0,
    veil: 0,
    veilOf: 0,
    then: '',
    goal: undefined,
    felled: 0,
    over: 0,
    keys: 0,
    events: [],
  };
  moor(w);
  return w;
}

/** To the last mooring, with every flame burning. */
function moor(w: World): void {
  const g = w.glim;
  const room = roomById(w.progress.mooring);
  const post = room.things.find((t) => t.kind === 'mooring')!;
  g.health = g.max;
  g.vx = g.vy = g.hurt = g.stun = g.gust = g.swing = 0;
  g.face = 1;
  enter(w, room, post.x * TILE + (TILE - g.w) / 2, (post.y + 1) * TILE - g.h);
}

/** Puts Glim into a room as it is on arrival: foes are back, what was opened stays open. */
export function enter(w: World, room: Room, x: number, y: number): void {
  const g = w.glim;
  w.room = room;
  w.tiles = room.tiles;
  for (const b of room.barriers) if (w.progress.opened.includes(b.id)) clear(w, b.tiles);
  w.taken = 0;
  room.things.forEach((t, i) => {
    if (found(w.progress, t)) w.taken |= 1 << i;
  });
  w.foes = room.foes.map((f) =>
    f.kind === 'keeper' ? newKeeper(room, f.x, f.y) : newFoe(room, f.kind, f.x, f.y),
  );
  if (w.progress.keeper) for (const f of w.foes) if (f.kind === 'keeper') f.state = 'lit';
  w.shots = [];
  w.tick = 0;
  w.lifts = room.lifts.map((l) => {
    const at = liftAt(l, 0);
    return { ...at, px: at.x, py: at.y, w: l.w * TILE };
  });
  w.rotten = [];
  room.tiles.forEach((t, i) => {
    if (t !== T.ROTTEN) return;
    const last = w.rotten.at(-1);
    if (last && i % room.w && last.tiles.at(-1) === i - 1) last.tiles.push(i);
    else w.rotten.push({ tiles: [i], t: 0 });
  });
  g.x = g.px = g.safeX = x;
  g.y = g.py = g.safeY = y;
  g.lift = -1;
  g.wall = g.grip = 0;
  if (!w.progress.rooms.includes(room.id))
    w.progress = { ...w.progress, rooms: [...w.progress.rooms, room.id] };
  tell(w, 'room', x, y, room.id);
}

export function found(p: Progress, t: Thing): boolean {
  switch (t.kind) {
    case 'float':
      return p.floats.includes(t.id);
    case 'letter':
      return p.letters.includes(t.id);
    case 'flask':
      return p.flasks.includes(t.id);
    case 'beacon':
      return p.opened.includes(t.id);
    case 'hooks':
      return p.hooks;
    case 'squall':
      return p.squall;
    default:
      return false;
  }
}

/** Takes tiles away. The array may belong to a copy of this world or to the room itself, so it is copied first. */
function clear(w: World, tiles: number[]): void {
  w.tiles = w.tiles.slice();
  for (const i of tiles) w.tiles[i] = T.AIR;
}

function open(w: World, id: string): void {
  w.progress = { ...w.progress, opened: [...w.progress.opened, id] };
}

export function step(w: World, keys: number): void {
  const g = w.glim;
  const pressed = keys & ~w.keys;
  w.keys = keys;
  w.events = [];
  settle(w);
  if (pressed & KEY.JUMP) g.jumpKey = EARLY + 1;
  if (pressed & KEY.SQUALL) g.squallKey = EARLY + 1;
  if (pressed & KEY.FLARE) g.flareKey = EARLY + 1;
  if (w.over) w.over++;
  if (w.veil) return darkness(w);
  if (w.freeze) {
    w.freeze--;
    return;
  }
  w.tick++;
  moveLifts(w);
  rot(w);
  stepGlim(w, keys);
  if (w.veil) return;
  if (g.swing) flare(w);
  for (const f of w.foes) {
    if (f.flash) f.flash--;
    if (f.kind === 'keeper') stepKeeper(w, f);
    else stepFoe(w, f);
  }
  stepShots(w);
  touch(w);
}

/** Nothing has moved yet: the stage draws between p and the new place. */
function settle(w: World): void {
  for (const all of [[w.glim], w.foes, w.shots, w.lifts])
    for (const b of all) {
      b.px = b.x;
      b.py = b.y;
    }
}

function dim(w: World, then: World['then'], steps: number): void {
  w.then = then;
  w.veil = w.veilOf = steps;
}

function darkness(w: World): void {
  const g = w.glim;
  w.veil--;
  if (w.veil !== Math.floor(w.veilOf / 2)) return;
  if (w.then === 'room') enter(w, w.goal!.room, w.goal!.x, w.goal!.y);
  else if (w.then === 'moor') moor(w);
  else {
    g.x = g.px = g.safeX;
    g.y = g.py = g.safeY;
    g.vx = g.vy = 0;
    g.lift = -1;
    g.hurt = HURT;
  }
  w.then = '';
}

function moveLifts(w: World): void {
  w.lifts.forEach((l, i) => {
    const at = liftAt(w.room.lifts[i], w.tick);
    l.x = at.x;
    l.y = at.y;
  });
}

/** Rotten planks shake after a step on them, fall, and come back when nobody is in their place. */
function rot(w: World): void {
  const g = w.glim;
  w.rotten.forEach((r, n) => {
    if (!r.t) return;
    const t = r.t + 1;
    const x = (r.tiles[0] % w.room.w) * TILE;
    const y = Math.floor(r.tiles[0] / w.room.w) * TILE;
    if (t === ROTTEN_HOLDS) {
      clear(w, r.tiles);
      tell(w, 'rotten', x + (r.tiles.length * TILE) / 2, y);
    }
    if (t >= ROTTEN_BACK) {
      if (overlap(g, { x, y, w: r.tiles.length * TILE, h: TILE })) return;
      w.tiles = w.tiles.slice();
      for (const i of r.tiles) w.tiles[i] = T.ROTTEN;
    }
    // replaced, not changed: copies of a world share the groups
    w.rotten = w.rotten.with(n, { tiles: r.tiles, t: t >= ROTTEN_BACK ? 0 : t });
  });
}

function stepGlim(w: World, keys: number): void {
  const g = w.glim;
  const dir = ((keys & KEY.RIGHT ? 1 : 0) - (keys & KEY.LEFT ? 1 : 0)) as -1 | 0 | 1;
  const { hooks, squall } = w.progress;
  if (g.jumpKey) g.jumpKey--;
  if (g.squallKey) g.squallKey--;
  if (g.flareKey) g.flareKey--;
  if (g.coyote) g.coyote--;
  if (g.grip) g.grip--;
  if (g.lock) g.lock--;
  if (g.gustRest) g.gustRest--;
  if (g.swing) g.swing--;
  if (g.hurt) g.hurt--;
  if (g.stun) g.stun--;
  if (g.drop) g.drop--;
  if (keys & KEY.DOWN) g.drop = 6;

  if (g.lift >= 0) {
    const l = w.lifts[g.lift];
    moveX(w, g, l.x - l.px);
    g.y = l.y - g.h;
  }

  if (g.squallKey && squall && g.fresh && !g.gust && !g.gustRest && !g.stun) {
    g.squallKey = 0;
    if (g.sliding) g.face = g.wall > 0 ? -1 : 1;
    else if (dir) g.face = dir;
    g.gust = GUST_TIME;
    g.fresh = g.jumped = g.sliding = false;
    g.hold = 0;
    tell(w, 'squall', g.x + g.w / 2, g.y + g.h / 2);
  }
  // a jump ends a squall along the ground and keeps some of its speed
  if (g.gust && g.jumpKey && g.coyote) {
    g.gust = 0;
    g.gustRest = GUST_REST;
    g.vx = g.face * GUST_END;
  }

  if (g.gust) {
    g.gust--;
    g.vx = g.face * (g.gust ? GUST : GUST_END);
    // along the ground it keeps to the ground
    g.vy = g.ground ? 60 : 0;
    if (!g.gust) g.gustRest = GUST_REST;
  } else {
    // just after a jump off a wall one cannot steer back to it
    const away = g.lock > 0 && dir !== 0 && dir === g.side;
    if (!away) {
      const back = dir * g.vx < 0;
      const steer = g.stun ? 0 : dir;
      let rate = steer ? AIR : GLIDE;
      if (steer && !back && Math.abs(g.vx) > RUN) rate = EASE_OFF;
      else if (g.ground && !g.stun) rate = back ? TURN : dir ? ACCEL : STOP;
      g.vx = approach(g.vx, steer * RUN, rate * DT);
    }
    if (dir && !away && !g.stun && g.swing < SWING - 8) g.face = dir;

    g.wall = hooks && !g.ground && !g.stun ? wallBeside(w, dir) : 0;
    g.sliding = g.wall !== 0 && dir === g.wall && g.vy >= 0;
    if (g.wall) {
      g.grip = GRIP;
      g.side = g.wall;
    }
    if (g.sliding) g.fresh = true;

    if (g.jumpKey && !g.stun && (g.coyote || g.grip)) {
      const wall = !g.coyote;
      if (wall) {
        g.vx = -g.side * KICK;
        g.face = g.side > 0 ? -1 : 1;
        g.lock = LOCK;
      }
      g.vy = -JUMP;
      g.hold = HOLD;
      g.jumped = true;
      g.jumpKey = g.coyote = g.grip = 0;
      g.sliding = false;
      tell(w, wall ? 'walljump' : 'jump', g.x + g.w / 2, g.y + g.h);
    }
    if (g.hold && (keys & KEY.JUMP || g.hold > HOLD - TAP)) g.hold--;
    else {
      g.hold = 0;
      if (g.jumped && !(keys & KEY.JUMP) && g.vy < -CUT) g.vy = -CUT;
      const light = g.jumped && keys & KEY.JUMP && Math.abs(g.vy) < 40;
      g.vy = Math.min(g.vy + (light ? FLOAT : GRAVITY) * DT, g.sliding ? SLIDE : FALL);
    }
  }

  if (g.flareKey && !g.swing && !g.stun) {
    g.flareKey = 0;
    g.swing = SWING;
    if (g.sliding) g.face = g.wall > 0 ? -1 : 1;
    tell(w, 'flare', g.x + g.w / 2 + g.face * 14, g.y + g.h / 2);
  }

  sideways(w);
  const was = g.ground;
  const speed = g.vy;
  upOrDown(w);
  if (g.ground) {
    if (!was && speed > 130) tell(w, 'land', g.x + g.w / 2, g.y + g.h);
    g.coyote = (w.ease.grace ? COYOTE_LONG : COYOTE) + 1;
    g.fresh = true;
    g.jumped = false;
    g.hold = 0;
    footing(w);
  }
  if (!harmed(w)) leave(w);
}

/** The side of the wall within reach of the hooks, the one steered to first. */
function wallBeside(w: World, dir: number): -1 | 0 | 1 {
  const g = w.glim;
  for (const side of dir < 0 ? ([-1, 1] as const) : ([1, -1] as const)) {
    const tx = cell(side > 0 ? g.x + g.w + 1 : g.x - 2);
    if (solid(tileAt(w, tx, cell(g.y + 4))) && solid(tileAt(w, tx, cell(g.y + g.h - 4))))
      return side;
  }
  return 0;
}

function sideways(w: World): void {
  const g = w.glim;
  const to = g.x + g.vx * DT;
  let tx = moveX(w, g, g.vx * DT);
  if (tx === undefined) return;
  if (g.gust && tear(w, tx)) {
    tx = moveX(w, g, to - g.x);
    if (tx === undefined) return;
  }
  // feet that only just miss an edge are helped onto it
  const top = cell(g.y + g.h - 0.01) * TILE;
  if (g.vy > -60 && g.y + g.h - top <= LIP && free(w, to, top - g.h, g.w, g.h)) {
    g.x = to;
    g.y = top - g.h;
    return;
  }
  g.vx = 0;
  if (g.gust) {
    g.gust = 0;
    g.gustRest = GUST_REST;
  }
}

function upOrDown(w: World): void {
  const g = w.glim;
  const from = g.y;
  const dy = g.vy * DT;
  let hit = moveY(w, g, dy, g.drop > 0);
  if (hit < 0) {
    // a head that only just touches a corner slips past it
    for (let by = 1; by <= LIP + 1 && hit; by++)
      for (const x of [g.x + by, g.x - by])
        if (hit && free(w, x, from + dy, g.w, g.h)) {
          g.x = x;
          g.y = from + dy;
          hit = 0;
        }
    if (hit) g.vy = g.hold = 0;
  }
  g.ground = hit > 0;
  g.lift = -1;
  if (!hit && g.vy >= 0 && !g.drop) {
    const i = w.lifts.findIndex(
      (l) => g.x + g.w > l.x && g.x < l.x + l.w && from + g.h <= l.y + 3 && g.y + g.h >= l.y,
    );
    if (i >= 0) {
      g.y = w.lifts[i].y - g.h;
      g.lift = i;
      g.ground = true;
    }
  }
  if (g.ground) g.vy = 0;
}

/** What Glim stands on: rotten planks begin to give way, firm ground is remembered. */
function footing(w: World): void {
  const g = w.glim;
  if (g.lift >= 0) return;
  const row = cell(g.y + g.h + 1);
  const [left, right] = [cell(g.x + 1), cell(g.x + g.w - 1)];
  const under = [tileAt(w, left, row), tileAt(w, right, row)];
  if (under.includes(T.ROTTEN)) {
    const at = [indexOf(w.room, left, row), indexOf(w.room, right, row)];
    w.rotten.forEach((r, n) => {
      if (!r.t && r.tiles.some((i) => at.includes(i)))
        w.rotten = w.rotten.with(n, { tiles: r.tiles, t: 1 });
    });
    return;
  }
  for (let tx = left - 1; tx <= right + 1; tx++)
    if (hurts(tileAt(w, tx, row - 1)) || hurts(tileAt(w, tx, row))) return;
  if (under.every((t) => t === T.SOLID || t === T.PLANK)) {
    g.safeX = g.x;
    g.safeY = g.y;
  }
}

const hurts = (t: number) => t === T.SPINES || t === T.BRINE;

/** Urchins and brine cost a flame and send Glim back to the last good ground. They only count a few pixels deep. */
function harmed(w: World): boolean {
  const g = w.glim;
  if (w.over) return false;
  for (let ty = cell(g.y + 4); ty <= cell(g.y + g.h - 5); ty++)
    for (let tx = cell(g.x + 3); tx <= cell(g.x + g.w - 3); tx++) {
      if (!hurts(tileAt(w, tx, ty))) continue;
      tell(w, 'spines', g.x + g.w / 2, g.y + g.h);
      g.gust = g.swing = 0;
      if (!lose(w)) dim(w, 'back', 36);
      return true;
    }
  return false;
}

/** One flame less. True when it was the last one. */
function lose(w: World): boolean {
  const g = w.glim;
  const [x, y] = [g.x + g.w / 2, g.y + g.h / 2];
  if (!w.ease.unhurt) g.health--;
  tell(w, 'hurt', x, y);
  if (g.health > 0) return false;
  tell(w, 'out', x, y);
  dim(w, 'moor', 120);
  return true;
}

/** Hit by something at `from`. */
function struck(w: World, from: number): void {
  const g = w.glim;
  if (g.hurt || g.gust || w.over) return;
  g.hurt = HURT;
  g.stun = STUN;
  g.vx = (g.x + g.w / 2 < from ? -1 : 1) * 130;
  g.vy = -130;
  g.ground = g.jumped = g.sliding = false;
  g.lift = -1;
  g.coyote = g.hold = g.swing = 0;
  if (!lose(w)) w.freeze = 5;
}

/** When Glim's middle has left the room, the world goes on behind the border. */
function leave(w: World): void {
  const g = w.glim;
  const { room } = w;
  const [cx, cy] = [cell(g.x + g.w / 2), cell(g.y + g.h / 2)];
  if (cx >= 0 && cy >= 0 && cx < room.w && cy < room.h) return;
  const next = roomAt(room.x + cx, room.y + cy);
  if (!next) return;
  w.goal = {
    room: next,
    x: g.x + (room.x - next.x) * TILE,
    y: g.y + (room.y - next.y) * TILE,
  };
  dim(w, 'room', 20);
}

/** The arc of light in front of Glim, while it burns. */
export function arc(g: Glim): { x: number; y: number; w: number; h: number } | undefined {
  if (g.swing > SWING - 2 || g.swing < SWING - 9) return undefined;
  return { x: g.face > 0 ? g.x + g.w - 3 : g.x - REACH + 3, y: g.y - 4, w: REACH, h: g.h + 6 };
}

function flare(w: World): void {
  const g = w.glim;
  const box = arc(g);
  if (!box) return;
  let push = false;
  for (const f of w.foes) {
    if (f.flash || f.state === 'lit' || !overlap(box, f)) continue;
    const x = g.face > 0 ? Math.max(f.x, box.x + 6) : Math.min(f.x + f.w, box.x + box.w - 6);
    const y = Math.max(f.y, Math.min(g.y + g.h / 2, f.y + f.h));
    f.flash = 14;
    push = true;
    if (guarded(f, g.x + g.w / 2)) {
      tell(w, 'clang', x, y);
      continue;
    }
    f.hp--;
    w.freeze = 3;
    tell(w, 'hit', x, y);
    if (f.hp > 0) {
      if (f.kind !== 'barnacle' && f.kind !== 'ironback' && f.kind !== 'keeper')
        moveX(w, f, g.face * 5);
    } else if (f.kind === 'keeper') lightKeeper(w, f);
    else fell(w, f);
  }
  w.foes = w.foes.filter((f) => f.hp > 0 || f.state === 'lit');
  for (const s of w.shots)
    if (s.kind === 'glob' && overlap(box, s)) {
      s.t = 0;
      tell(w, 'pop', s.x, s.y);
    }
  if (push && !g.gust) g.vx = approach(g.vx, -g.face * 90, 90);

  w.room.things.forEach((t, i) => {
    if (t.kind !== 'beacon' || w.taken & (1 << i)) return;
    if (!overlap(box, { x: t.x * TILE, y: t.y * TILE - 8, w: TILE, h: TILE + 8 })) return;
    w.taken |= 1 << i;
    open(w, t.id);
    tell(w, 'beacon', t.x * TILE + 8, t.y * TILE, t.id);
    if (w.room.things.some((o, j) => o.kind === 'beacon' && !(w.taken & (1 << j)))) return;
    for (const b of w.room.barriers) if (b.tile === T.GATE) unbar(w, b.id, 'gate');
  });
  for (let ty = cell(box.y); ty <= cell(box.y + box.h); ty++)
    for (let tx = cell(box.x); tx <= cell(box.x + box.w); tx++)
      if (tileAt(w, tx, ty) === T.CRACK) unbar(w, barrierAt(w, tx, ty), 'crack');
}

function barrierAt(w: World, tx: number, ty: number): string {
  const i = indexOf(w.room, tx, ty);
  return w.room.barriers.find((b) => b.tiles.includes(i))!.id;
}

/** Opens a gate, a cracked wall or a net for good. */
function unbar(w: World, id: string, what: 'gate' | 'crack' | 'tear'): void {
  if (w.progress.opened.includes(id)) return;
  const { tiles } = w.room.barriers.find((b) => b.id === id)!;
  clear(w, tiles);
  open(w, id);
  const mid = tiles[tiles.length >> 1];
  const { w: across } = w.room;
  tell(w, what, (mid % across) * TILE + 8, Math.floor(mid / across) * TILE + 8, id);
}

/** A squall goes right through old nets. */
function tear(w: World, tx: number): boolean {
  const g = w.glim;
  for (const y of [g.y + 1, g.y + g.h - 1]) {
    if (tileAt(w, tx, cell(y)) !== T.NET) continue;
    unbar(w, barrierAt(w, tx, cell(y)), 'tear');
    return true;
  }
  return false;
}

function fell(w: World, f: Foe): void {
  const [x, y] = [f.x + f.w / 2, f.y + f.h / 2];
  tell(w, 'felled', x, y, f.kind);
  w.felled++;
  if (w.felled % DROP_EVERY === 0) shoot(w, 'drop', x, y, 8, 0, -110, 420, 900);
}

function stepShots(w: World): void {
  const g = w.glim;
  for (const s of w.shots) {
    if (!s.t) continue;
    s.t--;
    // a stone shakes under the ceiling before it falls
    if (s.kind === 'stone' && s.t === 224) s.pull = 760;
    s.vy = Math.min(s.vy + s.pull * DT, 300);
    if (s.kind === 'drop') {
      if (moveY(w, s, s.vy * DT)) s.vy = 0;
      if (!overlap(g, s)) continue;
      s.t = 0;
      if (g.health < g.max) g.health++;
      tell(w, 'drop', s.x, s.y);
      continue;
    }
    const under = tileAt(w, cell(s.x + s.w / 2), cell(s.y + s.h + 1));
    const end = s.kind === 'wave' && !solid(under) && under !== T.PLANK;
    if (end || moveX(w, s, s.vx * DT) !== undefined || (s.vy && moveY(w, s, s.vy * DT))) {
      s.t = 0;
      tell(w, 'splash', s.x + s.w / 2, s.y + s.h);
    }
  }
  w.shots = w.shots.filter((s) => s.t);
}

/** Everything that Glim runs into. */
function touch(w: World): void {
  const g = w.glim;
  // a little smaller than Glim, so a near miss is a miss
  const body = { x: g.x + 1, y: g.y + 2, w: g.w - 2, h: g.h - 3 };
  for (const f of w.foes) {
    if (f.state === 'lit' || f.state === 'stunned') continue;
    const claws = claw(f);
    if (
      overlap(body, { x: f.x + 1, y: f.y + 2, w: f.w - 2, h: f.h - 2 }) ||
      (claws && overlap(body, claws))
    )
      struck(w, f.x + f.w / 2);
  }
  for (const s of w.shots)
    if (s.kind !== 'drop' && !g.hurt && !g.gust && overlap(body, s)) {
      if (s.kind !== 'wave') s.t = 0;
      struck(w, s.x + s.w / 2 - Math.sign(s.vx));
    }
  w.room.things.forEach((t, i) => {
    if (w.taken & (1 << i) || t.kind === 'beacon') return;
    if (!overlap(g, { x: t.x * TILE, y: t.y * TILE, w: TILE, h: TILE })) return;
    const p = w.progress;
    const [x, y] = [t.x * TILE + 8, t.y * TILE + 8];
    if (t.kind === 'mooring') {
      if (p.mooring === w.room.id && g.health === g.max) return;
      g.health = g.max;
      w.progress = { ...p, mooring: w.room.id };
      return tell(w, 'moor', x, y);
    }
    w.taken |= 1 << i;
    if (t.kind === 'float') w.progress = { ...p, floats: [...p.floats, t.id] };
    if (t.kind === 'letter') w.progress = { ...p, letters: [...p.letters, t.id] };
    if (t.kind === 'hooks') w.progress = { ...p, hooks: true };
    if (t.kind === 'squall') w.progress = { ...p, squall: true };
    if (t.kind === 'flask') {
      w.progress = { ...p, flasks: [...p.flasks, t.id] };
      g.health = ++g.max;
    }
    tell(w, t.kind === 'squall' ? 'squallfound' : t.kind, x, y, t.id);
  });
}

/** A copy that can go its own way. */
export function copy(w: World): World {
  return {
    ...w,
    glim: { ...w.glim },
    foes: w.foes.map((f) => ({ ...f })),
    shots: w.shots.map((s) => ({ ...s })),
    lifts: w.lifts.map((l) => ({ ...l })),
    events: [],
  };
}
