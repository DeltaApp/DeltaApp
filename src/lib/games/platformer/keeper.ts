// The Keeper, at the bottom of everything: an old hermit crab in the lamp room of a lighthouse. Its attacks come in a fixed
// order, each one with a sign before it and a rest after it. Below half its strength it does two of a kind in a row.

import { tell, type Foe, type World } from './state';
import { TILE, type Room } from './world';
import { blocked, go, lob, shoot, walk } from './foes';

export const KEEPER_HP = 24;
const CALM = ['slam', 'spit', 'rush'];
const ANGRY = ['rush', 'slam', 'spit', 'slam'];

export function newKeeper(room: Room, tx: number, ty: number): Foe {
  const [w, h] = [56, 44];
  const x = tx * TILE;
  const y = (ty + 1) * TILE - h;
  return {
    kind: 'keeper',
    x,
    y,
    px: x,
    py: y,
    w,
    h,
    vx: 0,
    vy: 0,
    face: -1,
    hp: KEEPER_HP,
    state: 'sleep',
    t: 0,
    flash: 0,
    hx: room.w * TILE,
    hy: y,
    tx: 0,
    ty: 0,
    turn: 0,
  };
}

/** Where its claw comes down, while it does. */
export function claw(f: Foe): { x: number; y: number; w: number; h: number } | undefined {
  if (f.kind !== 'keeper' || f.state !== 'slam' || f.t < 10) return undefined;
  return { x: f.face > 0 ? f.x + f.w : f.x - 30, y: f.y + 10, w: 30, h: f.h - 10 };
}

/** Stones come loose above Glim and beside it, and shake for half a second before they fall. */
function stones(w: World): void {
  const g = w.glim;
  const floor = g.y;
  for (const at of [0, -72, 72]) {
    const x = g.x + g.w / 2 + at;
    let y = Math.floor(floor / TILE) * TILE;
    while (y > TILE && !w.tiles[Math.floor(y / TILE - 1) * w.room.w + Math.floor(x / TILE)])
      y -= TILE;
    if (x > TILE && x < (w.room.w - 1) * TILE) shoot(w, 'stone', x, y + 6, 12, 0, 0, 0, 260);
  }
}

export function stepKeeper(w: World, f: Foe): void {
  const g = w.glim;
  if (f.t) f.t--;
  const dx = g.x + g.w / 2 - f.x - f.w / 2;
  const angry = f.hp <= KEEPER_HP / 2;
  const look = () => (f.face = dx < 0 ? -1 : 1);
  const middle = f.x + f.w / 2;
  const warn = (state: string, t: number) => {
    go(f, state, t);
    tell(w, 'warn', middle, f.y);
  };
  f.vx = 0;
  // `turn` counts the attacks, `ty` is 1 in the second of a pair
  switch (f.state) {
    case 'lit':
      return;
    case 'sleep':
      if (Math.abs(dx) < 170) {
        go(f, 'wake', 80);
        tell(w, 'rumble', middle, f.y + f.h);
      }
      return;
    case 'wake':
      if (!f.t) go(f, 'stand', 40);
      return;
    case 'stand': {
      if (Math.abs(dx) > 12) look();
      if (Math.abs(dx) > 50) f.vx = f.face * (angry ? 36 : 26);
      if (f.t) break;
      const order = angry ? ANGRY : CALM;
      const next = order[f.turn++ % order.length];
      if (next === 'slam') warn('raise', angry ? 34 : 42);
      else if (next === 'spit') warn('rear', angry ? 32 : 40);
      else warn('crouch', angry ? 38 : 46);
      break;
    }
    case 'raise':
      if (f.t) break;
      go(f, 'slam', 18);
      for (const way of angry ? [f.face, -f.face] : [f.face])
        shoot(
          w,
          'wave',
          middle + way * (way === f.face ? 44 : 20),
          f.y + f.h - 6,
          12,
          way * 165,
          0,
          0,
          170,
        );
      tell(w, 'slam', middle + f.face * 44, f.y + f.h);
      break;
    case 'slam':
      if (f.t) break;
      if (angry && !f.ty) {
        f.ty = 1;
        look();
        warn('raise', 30);
      } else {
        f.ty = 0;
        go(f, 'rest', 44);
      }
      break;
    case 'rear':
      if (!f.t) go(f, 'spit', angry ? 60 : 36);
      break;
    case 'spit':
      if (f.t % 12 === 6) {
        const n = Math.floor(f.t / 12);
        lob(
          w,
          middle + f.face * 22,
          f.y + 6,
          g.x + g.w / 2 + (n - (angry ? 2 : 1)) * 34,
          g.y + g.h,
          58,
        );
        tell(w, 'spit', middle + f.face * 22, f.y + 6);
      }
      if (!f.t) go(f, 'rest', 40);
      break;
    case 'crouch':
      if (f.t === 12) look();
      if (!f.t) {
        go(f, 'rush', 240);
        tell(w, 'dive', middle, f.y + f.h);
      }
      break;
    case 'rush':
      f.vx = f.face * (angry ? 270 : 235);
      if (!blocked(w, f) && f.t) break;
      f.vx = 0;
      tell(w, 'rumble', f.face > 0 ? f.x + f.w : f.x, f.y + f.h / 2);
      stones(w);
      if (angry && !f.ty) {
        f.ty = 1;
        f.face = f.face > 0 ? -1 : 1;
        warn('crouch', 30);
      } else {
        f.ty = 0;
        go(f, 'stunned', angry ? 84 : 100);
        tell(w, 'stun', middle, f.y);
      }
      break;
    default:
      // rest and stunned
      if (!f.t) go(f, 'stand', angry ? 24 : 42);
  }
  walk(w, f);
}

/** The last flare did it: the great lamp burns again and the crab keeps still. */
export function lightKeeper(w: World, f: Foe): void {
  f.hp = 0;
  f.vx = f.vy = 0;
  go(f, 'lit');
  w.shots = [];
  w.over = 1;
  w.progress = { ...w.progress, keeper: true };
  tell(w, 'keeper', f.x + f.w / 2, f.y);
}
