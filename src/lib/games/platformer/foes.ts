// What lives on the sea floor. Every foe shows what it is about to do (state `warn` or its like) for at least 0.4 seconds,
// does it, and is then slow for a moment: that is when to hit it.

import {
  DT,
  approach,
  cell,
  free,
  moveX,
  moveY,
  solid,
  tell,
  tileAt,
  type Foe,
  type Shot,
  type World,
} from './state';
import { T, TILE, type FoeKind, type Room } from './world';

type Small = Exclude<FoeKind, 'keeper'>;
const SIZES: Record<Small, { w: number; h: number; hp: number; state: string }> = {
  potcrab: { w: 14, h: 12, hp: 2, state: 'walk' },
  gull: { w: 14, h: 10, hp: 1, state: 'fly' },
  barnacle: { w: 14, h: 12, hp: 2, state: 'shut' },
  ghostnet: { w: 14, h: 14, hp: 2, state: 'hang' },
  lure: { w: 14, h: 12, hp: 3, state: 'drift' },
  ironback: { w: 22, h: 20, hp: 4, state: 'walk' },
};

export function newFoe(room: Room, kind: Small, tx: number, ty: number): Foe {
  const { w, h, hp, state } = SIZES[kind];
  const place = { room, tiles: room.tiles };
  let turn = 0;
  if (kind === 'barnacle')
    turn = solid(tileAt(place, tx, ty + 1))
      ? 0
      : solid(tileAt(place, tx, ty - 1))
        ? 2
        : solid(tileAt(place, tx - 1, ty))
          ? 1
          : 3;
  // a barnacle on a wall lies on its side
  const [bw, bh] = turn % 2 ? [h, w] : [w, h];
  const x =
    turn === 1 ? tx * TILE : turn === 3 ? (tx + 1) * TILE - bw : tx * TILE + (TILE - bw) / 2;
  const y =
    turn === 2 || kind === 'ghostnet'
      ? ty * TILE
      : turn % 2
        ? ty * TILE + (TILE - bh) / 2
        : (ty + 1) * TILE - bh;
  return {
    kind,
    x,
    y,
    px: x,
    py: y,
    w: bw,
    h: bh,
    vx: 0,
    vy: 0,
    face: -1,
    hp,
    state,
    t: 30,
    flash: 0,
    hx: x,
    hy: y,
    tx: 0,
    ty: 0,
    turn,
  };
}

export function go(f: Foe, state: string, t = 0): void {
  f.state = state;
  f.t = t;
}

export function shoot(
  w: World,
  kind: Shot['kind'],
  x: number,
  y: number,
  size: number,
  vx: number,
  vy: number,
  pull: number,
  t: number,
): void {
  const at = { x: x - size / 2, y: y - size / 2 };
  w.shots.push({ kind, ...at, px: at.x, py: at.y, w: size, h: size, vx, vy, pull, t });
}

/** A lump of salt that comes down where Glim is now, `time` steps from now. */
export function lob(
  w: World,
  x: number,
  y: number,
  tx: number,
  ty: number,
  time: number,
  pull = 420,
): void {
  const s = time * DT;
  const vx = Math.max(-190, Math.min(190, (tx - x) / s));
  shoot(w, 'glob', x, y, 6, vx, Math.max(-330, (ty - y) / s - (pull * s) / 2), pull, 240);
}

/** Wall, urchins, brine or no floor right in front of something that walks. */
export function blocked(w: World, f: Foe): boolean {
  const x = cell(f.face > 0 ? f.x + f.w + 1 : f.x - 1);
  const foot = cell(f.y + f.h - 1);
  if (tileAt(w, x, foot) || solid(tileAt(w, x, cell(f.y + 1)))) return true;
  const under = tileAt(w, x, foot + 1);
  return !solid(under) && under !== T.PLANK;
}

/** Falls to the floor and moves with vx. */
export function walk(w: World, f: Foe): void {
  f.vy = Math.min(f.vy + 950 * DT, 260);
  if (moveX(w, f, f.vx * DT) !== undefined) f.vx = 0;
  if (moveY(w, f, f.vy * DT)) f.vy = 0;
}

export function stepFoe(w: World, f: Foe): void {
  const g = w.glim;
  if (f.t) f.t--;
  // from the middle of the foe to the middle of Glim
  const dx = g.x + g.w / 2 - f.x - f.w / 2;
  const dy = g.y + g.h / 2 - f.y - f.h / 2;
  const side = dx < 0 ? -1 : 1;
  const warn = (state: string, t: number) => {
    go(f, state, t);
    tell(w, 'warn', f.x + f.w / 2, f.y);
  };

  switch (f.kind) {
    case 'potcrab':
      if (f.state === 'walk') {
        f.vx = f.face * 24;
        if (blocked(w, f)) f.face = f.face > 0 ? -1 : 1;
        else if (!f.t && Math.abs(dy) < 18 && side === f.face && Math.abs(dx) < 88)
          warn('warn', 28);
      } else if (f.state === 'warn') {
        f.vx = 0;
        if (!f.t) go(f, 'rush', 40);
      } else if (f.state === 'rush') {
        f.vx = f.face * 130;
        if (blocked(w, f) || !f.t) go(f, 'rest', 48);
      } else {
        f.vx = 0;
        if (!f.t) go(f, 'walk', 20);
      }
      return walk(w, f);

    case 'gull':
      if (f.state === 'fly') {
        if (f.x > f.hx + 36) f.face = -1;
        if (f.x < f.hx - 36) f.face = 1;
        if (!free(w, f.x + f.face * 4, f.y, f.w, f.h)) f.face = f.face > 0 ? -1 : 1;
        f.x += f.face * 30 * DT;
        // up and down by 3 pixels in 80 steps
        const beat = w.tick % 80;
        f.y = f.hy + (beat < 40 ? beat : 80 - beat) * 0.15 - 3;
        if (!f.t && Math.abs(dx) < 92 && dy > 16 && dy < 136) warn('warn', 30);
      } else if (f.state === 'warn') {
        f.face = side;
        if (!f.t) {
          f.tx = dx;
          f.ty = dy;
          go(f, 'dive', 64);
          tell(w, 'dive', f.x, f.y);
        }
      } else if (f.state === 'dive') {
        // a bow through the place where Glim was when it let go, and up again on the other side
        const s = 1 - f.t / 32;
        const x = f.x + f.tx / 32;
        const y = f.hy + f.ty * (1 - s * s);
        if (f.t && free(w, x, y, f.w, f.h)) {
          f.x = x;
          f.y = y;
        } else go(f, 'back');
      } else {
        // home, wherever the bow ended
        f.face = f.hx < f.x ? -1 : 1;
        f.x = approach(f.x, f.hx, 48 * DT);
        f.y = approach(f.y, f.hy, 60 * DT);
        if (f.x === f.hx && f.y === f.hy) go(f, 'fly', 50);
      }
      return;

    case 'barnacle':
      if (f.state === 'shut') {
        if (!f.t && dx * dx + dy * dy < 176 * 176) warn('open', 30);
      } else if (f.state === 'open') {
        if (!f.t) {
          const x = f.x + f.w / 2 + (f.turn === 1 ? 8 : f.turn === 3 ? -8 : 0);
          const y = f.y + f.h / 2 + (f.turn === 0 ? -8 : f.turn === 2 ? 8 : 0);
          lob(w, x, y, g.x + g.w / 2, g.y + g.h / 2, 46);
          tell(w, 'spit', x, y);
          go(f, 'spit', 14);
        }
      } else if (!f.t) go(f, 'shut', 84);
      return;

    case 'ghostnet':
      if (f.state === 'hang') {
        if (!f.t && Math.abs(dx) < 22 && dy > 0 && dy < 180) warn('shake', 24);
      } else if (f.state === 'shake') {
        if (!f.t) go(f, 'fall');
      } else if (f.state === 'fall') {
        f.vy = Math.min(f.vy + 900 * DT, 270);
        if (moveY(w, f, f.vy * DT)) {
          f.vy = 0;
          go(f, 'heap', 60);
          tell(w, 'splash', f.x + f.w / 2, f.y + f.h);
        }
      } else if (f.state === 'heap') {
        if (!f.t) go(f, 'climb');
      } else {
        f.y = approach(f.y, f.hy, 42 * DT);
        if (f.y === f.hy) go(f, 'hang', 30);
      }
      return;

    case 'lure': {
      const far = Math.sqrt(dx * dx + dy * dy) || 1;
      if (f.state === 'drift') {
        f.face = side;
        const calm = far > 176;
        const wx = calm ? f.hx - f.x : dx;
        const wy = calm ? f.hy - f.y : dy - 24;
        const long = Math.max(24, Math.sqrt(wx * wx + wy * wy));
        f.vx = approach(f.vx, (wx / long) * 24, 60 * DT);
        f.vy = approach(f.vy, (wy / long) * 24, 60 * DT);
        if (!f.t && far < 84) warn('warn', 34);
      } else if (f.state === 'warn') {
        f.face = side;
        f.vx = f.vy = 0;
        if (!f.t) {
          f.vx = (dx / far) * 215;
          f.vy = (dy / far) * 215;
          go(f, 'lunge', 24);
          tell(w, 'dive', f.x, f.y);
        }
      } else if (f.state === 'lunge') {
        if (!f.t) go(f, 'rest', 64);
      } else {
        f.vx = approach(f.vx, 0, 520 * DT);
        f.vy = approach(f.vy, 0, 520 * DT);
        if (!f.t) go(f, 'drift', 24);
      }
      if (moveX(w, f, f.vx * DT) !== undefined) f.vx = 0;
      if (moveY(w, f, f.vy * DT, true)) f.vy = 0;
      return;
    }

    case 'ironback':
      if (f.state === 'walk') {
        f.vx = f.face * 16;
        if (blocked(w, f)) f.face = f.face > 0 ? -1 : 1;
        else if (Math.abs(dy) < 30 && Math.abs(dx) < 130) {
          // it notices slowly that somebody went round it
          if (side !== f.face) go(f, 'turn', 34);
          else if (Math.abs(dx) < 46 && !f.t) warn('raise', 38);
        }
      } else if (f.state === 'turn') {
        f.vx = 0;
        if (!f.t) {
          f.face = side;
          go(f, 'walk', 10);
        }
      } else if (f.state === 'raise') {
        f.vx = 0;
        if (!f.t) {
          go(f, 'slam', 14);
          shoot(w, 'wave', f.x + f.w / 2 + f.face * 14, f.y + f.h - 6, 12, f.face * 150, 0, 0, 36);
          tell(w, 'slam', f.x + f.w / 2 + f.face * 14, f.y + f.h);
        }
      } else if (f.state === 'slam') {
        if (!f.t) go(f, 'rest', 56);
      } else if (!f.t) go(f, 'walk', 24);
      return walk(w, f);
  }
}

/** Whether a flare from this side does nothing: the plate in front of an ironback holds while it is on guard. */
export function guarded(f: Foe, from: number): boolean {
  return (
    f.kind === 'ironback' &&
    (f.state === 'walk' || f.state === 'turn') &&
    Math.sign(from - f.x - f.w / 2) === f.face
  );
}
