// run: npx tsx --test tests/games/platformer.test.mts
// The rules of The Long Ebb: how Glim moves, what hurts, what the foes do, and that the world holds together.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { copy, enter, newWorld, step } from '../../src/lib/games/platformer/engine.ts';
import {
  KEY,
  free,
  moveX,
  moveY,
  solid,
  type Body,
  type World,
} from '../../src/lib/games/platformer/state.ts';
import {
  ROOMS,
  T,
  TILE,
  newProgress,
  readRoom,
  roomById,
  type Progress,
  type Lift,
} from '../../src/lib/games/platformer/world.ts';

const { LEFT, RIGHT, DOWN, JUMP, FLARE, SQUALL } = KEY;

/** Glim in a room of the test's own, standing on the tile marked @. */
function put(
  grid: string,
  has: Partial<Progress> = {},
  more: { lifts?: Lift[]; grace?: boolean; unhurt?: boolean } = {},
): World {
  const rows = grid
    .replace(/^\n|\n\s*$/g, '')
    .split('\n')
    .map((r) => r.trim());
  const y = rows.findIndex((r) => r.includes('@'));
  const x = rows[y].indexOf('@');
  const room = readRoom({
    id: 'test',
    name: 'Test',
    area: 0,
    at: [5000, 5000],
    lifts: more.lifts,
    grid: rows.join('\n').replace('@', '.'),
  });
  const w = newWorld(
    { ...newProgress(), ...has },
    { grace: more.grace ?? false, unhurt: more.unhurt ?? false },
  );
  enter(w, room, x * TILE + 3, (y + 1) * TILE - w.glim.h);
  play(w, 0, 2);
  return w;
}

/** Holds keys for some steps and collects what happened. */
function play(w: World, keys: number, steps: number): string[] {
  const seen: string[] = [];
  for (let i = 0; i < steps; i++) {
    step(w, keys);
    seen.push(...w.events.map((e) => e.what));
  }
  return seen;
}

/** A small generator of numbers, so a failure can be repeated. */
function dice(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

const FLOOR = `
  ################################
  #..............................#
  #..............................#
  #..............................#
  #..............................#
  #..............................#
  #..............................#
  #..............................#
  #.@............................#
  ################################`;

describe('walking', () => {
  it('is at full speed within 7 steps and stands within 6', () => {
    const w = put(FLOOR);
    play(w, RIGHT, 7);
    assert.equal(w.glim.vx, 112);
    play(w, RIGHT, 30);
    assert.equal(w.glim.vx, 112, 'and gets no faster');
    play(w, 0, 6);
    assert.equal(w.glim.vx, 0);
    assert.equal(w.glim.face, 1);
    play(w, LEFT, 1);
    assert.equal(w.glim.face, -1);
  });

  it('stands still with both directions held, and at a wall', () => {
    const w = put(FLOOR);
    const { x } = w.glim;
    play(w, LEFT | RIGHT, 20);
    assert.equal(w.glim.x, x);
    play(w, LEFT, 60);
    assert.equal(w.glim.x, TILE);
    assert.equal(w.glim.vx, 0);
  });
});

/** How high a jump goes with the key held for some steps, in tiles. */
function height(hold: number): number {
  const w = put(FLOOR);
  const { y } = w.glim;
  let top = y;
  for (let i = 0; i < 80; i++) {
    step(w, i < hold ? JUMP : 0);
    top = Math.min(top, w.glim.y);
  }
  assert.ok(w.glim.ground, 'and comes down again');
  return (y - top) / TILE;
}

describe('jumping', () => {
  it('goes as high as the key is held: about one tile for a tap, a bit over three at most', () => {
    const [tap, half, full] = [height(1), height(8), height(60)];
    assert.ok(tap > 0.9 && tap < 1.4, `tap ${tap}`);
    assert.ok(half > tap + 0.4 && half < full - 0.4, `half ${half}`);
    assert.ok(full > 3.1 && full < 3.5, `full ${full}`);
    assert.ok(height(25) <= full);
  });

  /** Runs off an edge, jumps `late` steps after it, and says whether the gap was crossed. */
  function leap(gap: number, late = 0, grace = false, squall = false): boolean {
    const row = '.'.repeat(12) + '#'.repeat(10) + '.'.repeat(gap) + '#'.repeat(14);
    const air = '.'.repeat(row.length);
    const w = put(
      [
        air,
        air,
        air,
        air,
        air,
        air.replace(/^.{14}/, '.'.repeat(13) + '@'),
        row,
        air,
        air,
        air,
        air,
      ].join('\n'),
      { squall },
      { grace },
    );
    const edge = 22 * TILE;
    let left = 0;
    for (let i = 0; i < 200; i++) {
      const g = w.glim;
      const over = g.x >= edge;
      if (over) left++;
      const jump = late > 0 ? left >= late : g.x + g.w + 2 >= edge;
      const gust = squall && left > 22;
      step(w, RIGHT | (jump ? JUMP : 0) | (gust ? SQUALL : 0));
      if (w.glim.y > 6 * TILE + 40) return false;
      if (w.glim.ground && w.glim.x > edge + 8) return true;
    }
    return false;
  }

  it('crosses four tiles easily and never seven, with a squall eight', () => {
    assert.equal(leap(4), true);
    assert.equal(leap(5), true);
    assert.equal(leap(7), false);
    assert.equal(leap(7, 6), false, 'not even from the last moment');
    assert.equal(leap(8, 4, false, true), true);
    assert.equal(leap(8, 4, true), false, 'the help with edges does not replace a squall');
  });

  it('still works a moment after an edge, longer with that help on', () => {
    const jumped = (late: number, grace: boolean) => leap(4, late, grace);
    assert.equal(jumped(5, false), true);
    assert.equal(jumped(12, false), false);
    assert.equal(jumped(12, true), true);
    assert.equal(jumped(24, true), false);
  });

  it('remembers a key pressed shortly before the ground', () => {
    const fall = (early: number) => {
      const w = put(FLOOR.replace('@', '.').replace(/#\.{30}#/, '#.@' + '.'.repeat(28) + '#'));
      let until = 0;
      const probe = copy(w);
      while (!probe.glim.ground) {
        step(probe, 0);
        until++;
      }
      play(w, 0, until - early);
      return play(w, JUMP, early + 2).includes('jump');
    };
    assert.equal(fall(1), true);
    assert.equal(fall(6), true);
    assert.equal(fall(14), false);
  });

  it('slips past a corner that the head only just touches, and lifts feet that only just miss an edge', () => {
    const w = put(`
      ##########
      #........#
      #........#
      #........#
      #..###...#
      #........#
      #........#
      #@.......#
      ##########`);
    // the block above ends at x = 48; Glim's right side is 3 pixels under it
    w.glim.x = 6 * TILE - 3;
    play(w, JUMP, 24);
    assert.ok(w.glim.y < 4.5 * TILE, `got past the block, y ${w.glim.y}`);

    const e = put(`
      ##########
      #........#
      #........#
      #@.......#
      ####.....#
      ####.....#
      ####..####
      ####..####
      ##########`);
    const g = e.glim;
    g.x = 6 * TILE - g.w - 1;
    g.y = 6 * TILE - g.h + 3;
    g.vx = 112;
    g.vy = 40;
    play(e, RIGHT, 1);
    assert.equal(g.y + g.h, 6 * TILE);
    assert.ok(g.vx > 0, 'and it goes on running');
  });

  it('goes up through planks, stands on them and drops through with Down', () => {
    const w = put(`
      ##########
      #........#
      #........#
      #........#
      #.====...#
      #........#
      #..@.....#
      ##########`);
    play(w, JUMP, 40);
    play(w, 0, 20);
    assert.equal(w.glim.y + w.glim.h, 4 * TILE);
    play(w, 0, 60);
    assert.equal(w.glim.y + w.glim.h, 4 * TILE, 'the plank holds');
    play(w, DOWN, 4);
    play(w, 0, 30);
    assert.equal(w.glim.y + w.glim.h, 7 * TILE);
  });
});

describe('walls', () => {
  const SHAFT = `
    ##########
    #........#
    #........#
    #........#
    #........#
    #........#
    #........#
    #........#
    #........#
    #........#
    #........#
    #@.......#
    ##########`;

  it('hold nobody without hooks', () => {
    const w = put(SHAFT);
    play(w, JUMP | LEFT, 20);
    const seen = play(w, LEFT, 12);
    assert.equal(w.glim.wall, 0);
    assert.ok(w.glim.vy > 45);
    assert.ok(!seen.includes('walljump') && !play(w, LEFT | JUMP, 4).includes('walljump'));
  });

  it('slow the fall with hooks, and a jump off them leads away', () => {
    const w = put(SHAFT, { hooks: true });
    play(w, JUMP | LEFT, 26);
    play(w, LEFT, 14);
    assert.equal(w.glim.sliding, true);
    assert.equal(w.glim.vy, 45);
    const { x, y } = w.glim;
    assert.ok(play(w, LEFT | JUMP, 7).includes('walljump'));
    assert.ok(w.glim.x > x + 10, 'even while steering back');
    assert.ok(w.glim.y < y - 15);
    assert.equal(w.glim.face, 1);
  });

  it('can be climbed one wall at a time', () => {
    const w = put(SHAFT, { hooks: true });
    let top = w.glim.y;
    for (let i = 0; i < 400; i++) {
      const g = w.glim;
      step(
        w,
        LEFT |
          (g.wall || g.ground || (g.vy < 0 && w.keys & JUMP)
            ? g.hold || g.vy < -20
              ? JUMP
              : w.keys & JUMP
                ? 0
                : JUMP
            : 0),
      );
      top = Math.min(top, w.glim.y);
    }
    assert.ok(top < 3 * TILE, `reached ${top / TILE}`);
  });
});

describe('collision', () => {
  /** A body somewhere in the air of a room. */
  const body = (x: number, y: number): Body => ({ x, y, px: x, py: y, w: 10, h: 14, vx: 0, vy: 0 });

  it('no speed gets through a wall of one tile', () => {
    const w = put(`
      ######################
      #....#....#..........#
      #....#....#..........#
      #.@..#....#..........#
      ######################
      #....................#
      ######################`);
    for (const speed of [1, 15, 16, 17, 100, 1000, 1e6]) {
      const b = body(40, 20);
      assert.equal(moveX(w, b, speed) === undefined, b.x + b.w < 5 * TILE);
      assert.ok(b.x + b.w <= 5 * TILE, `right at ${speed}`);
      const l = body(7 * TILE, 20);
      moveX(w, l, -speed);
      assert.ok(l.x >= 6 * TILE, `left at ${speed}`);
      const d = body(40, 20);
      moveY(w, d, speed);
      assert.ok(d.y + d.h <= 4 * TILE, `down at ${speed}`);
      const u = body(40, 5 * TILE + 1);
      moveY(w, u, -speed);
      assert.ok(u.y >= 5 * TILE, `up at ${speed}`);
    }
  });

  it('keeps Glim out of the ground, whatever the keys, the room and the speed', () => {
    const roll = dice(7);
    for (let round = 0; round < 60; round++) {
      const rows = Array.from({ length: 16 }, (_, y) =>
        Array.from({ length: 24 }, (_, x) => {
          if (!x || !y || x === 23 || y === 15) return '#';
          const r = roll();
          return r < 0.2
            ? '#'
            : r < 0.26
              ? '='
              : r < 0.29
                ? '-'
                : r < 0.3
                  ? '%'
                  : r < 0.32
                    ? '&'
                    : '.';
        }).join(''),
      );
      rows[1] = '#@.' + rows[1].slice(3);
      rows[2] = '##' + rows[2].slice(2);
      const w = put(rows.join('\n'), { hooks: roll() < 0.5, squall: roll() < 0.7 });
      let keys = 0;
      for (let i = 0; i < 900; i++) {
        if (roll() < 0.15) keys = Math.floor(roll() * 64);
        // now and then a shove no foe could give
        if (roll() < 0.01) w.glim.vx = (roll() - 0.5) * 4000;
        if (roll() < 0.01) w.glim.vy = (roll() - 0.5) * 4000;
        step(w, keys);
        const { x, y, w: gw, h } = w.glim;
        assert.ok(
          free(w, x, y, gw, h),
          `room ${round}, step ${i}: inside the ground at ${x}, ${y}`,
        );
        assert.ok(
          x > TILE - 0.01 &&
            x + gw < 23 * TILE + 0.01 &&
            y > TILE - 0.01 &&
            y + h < 15 * TILE + 0.01,
          `room ${round}, step ${i}: left the room at ${x}, ${y}`,
        );
      }
    }
  });
});

describe('what hurts and what helps', () => {
  const PIT = `
    ############
    #..........#
    #..........#
    #..........#
    #.@........#
    ####^^^#####
    ############`;

  it('urchins cost a flame and lead back to the last good ground', () => {
    const w = put(PIT);
    const { max } = w.glim;
    const seen = play(w, RIGHT, 40);
    assert.ok(seen.includes('spines'));
    play(w, 0, 40);
    assert.equal(w.glim.health, max - 1);
    assert.ok(w.glim.ground && w.glim.x < 4 * TILE);
  });

  it('the last flame leads back to the mooring, and every flame burns again', () => {
    const w = put(PIT);
    w.glim.health = 1;
    const seen = play(w, RIGHT, 40);
    assert.ok(seen.includes('out'));
    play(w, 0, 130);
    assert.equal(w.room.id, 'berth');
    assert.equal(w.glim.health, w.glim.max);
  });

  it('with that help on nothing takes a flame', () => {
    const w = put(PIT, {}, { unhurt: true });
    play(w, RIGHT, 300);
    assert.equal(w.glim.health, w.glim.max);
  });

  it('rotten planks fall after a step on them and come back', () => {
    const w = put(`
      ########
      #......#
      #.@....#
      #----..#
      #......#
      #......#
      ########`);
    const plank = () => w.tiles[3 * 8 + 2];
    assert.equal(plank(), T.ROTTEN);
    play(w, 0, 30);
    assert.equal(plank(), T.AIR);
    play(w, 0, 180);
    assert.equal(plank(), T.ROTTEN);
    assert.ok(w.glim.y > 4 * TILE);
  });

  it('a flare breaks a cracked wall and no net, a squall tears the net', () => {
    const WALL = `
      ##########
      #........#
      #..@%.&..#
      ##########`;
    const w = put(WALL, { squall: true });
    const wide = w.tiles;
    play(w, FLARE, 12);
    assert.deepEqual(w.progress.opened, ['test/crack1']);
    assert.equal(wide[2 * 10 + 4], T.CRACK, 'the tiles of the room itself stay as they are');
    play(w, RIGHT, 30);
    play(w, RIGHT | FLARE, 12);
    play(w, RIGHT, 20);
    assert.ok(w.glim.x < 6 * TILE && w.progress.opened.length === 1);
    play(w, RIGHT | SQUALL, 12);
    assert.deepEqual(w.progress.opened, ['test/crack1', 'test/net1']);
    play(w, RIGHT, 30);
    assert.ok(w.glim.x > 6 * TILE);
  });

  it('the last beacon opens the gate, and a saved game keeps it open', () => {
    const w = put(`
      ############
      #..........#
      #L@.....L.|#
      ############`);
    play(w, LEFT, 2);
    play(w, FLARE, 12);
    assert.deepEqual(w.progress.opened, ['test/beacon1']);
    play(w, RIGHT, 44);
    play(w, FLARE, 12);
    assert.deepEqual(w.progress.opened, ['test/beacon1', 'test/beacon2', 'test/gate1']);
    enter(w, w.room, 40, 34);
    assert.equal(w.tiles[2 * 12 + 10], T.AIR);
    assert.equal(w.taken, 3);
  });

  it('a lift carries Glim, and a flask adds a flame', () => {
    const w = put(
      `
      ##########
      #........#
      #........#
      #........#
      #.@......#
      #........#
      #........#
      #....F...#
      ##########`,
      {},
      { lifts: [{ x: 1, y: 5, w: 3, dx: 4, dy: 0, time: 60 }] },
    );
    const { x } = w.glim;
    play(w, 0, 60);
    assert.ok(w.glim.x > x + 40, 'carried');
    assert.equal(w.glim.y + w.glim.h, 5 * TILE);
    const { max } = w.glim;
    play(w, DOWN | LEFT, 1);
    w.glim.x = 5 * TILE;
    w.glim.y = 7 * TILE;
    play(w, 0, 1);
    assert.equal(w.glim.max, max + 1);
    assert.equal(w.glim.health, max + 1);
  });
});

describe('foes', () => {
  /** Glim stands in a box with one of them, which may come from the left or from above. */
  const pit = (kind: string, high = false) =>
    put(`
    ####################
    #..................#
    #.......${high ? kind : '.'}..........#
    #..................#
    #..................#
    #.......${high ? '@' : '.'}..........#
    #..${high ? '.....' : `${kind}....`}${high ? '.' : '@'}..........#
    ####################`);

  for (const [kind, high] of [
    ['c', false],
    ['g', true],
    ['s', false],
    ['n', true],
    ['l', true],
    ['i', false],
  ] as const)
    it(`${kind} gives a sign at least 0.4 seconds before it hurts somebody who stands still`, () => {
      const w = pit(kind, high);
      let sign = -1;
      for (let i = 0; i < 1200; i++) {
        const seen = play(w, 0, 1);
        // the one that hits is the last sign before it
        if (seen.includes('warn')) sign = i;
        if (!seen.includes('hurt')) continue;
        assert.ok(sign >= 0 && i - sign >= 24, `sign at ${sign}, hurt at ${i}`);
        return;
      }
      // a slow walker that never got there is no danger either
      assert.ok(sign >= 0 || kind === 'i', 'it never did anything');
    });

  it('fall to a few flares, and every third leaves oil', () => {
    const w = pit('c');
    w.felled = 2;
    w.foes[0].x = w.glim.x + 22;
    w.glim.face = 1;
    let seen: string[] = [];
    for (let i = 0; i < 12 && w.foes.length; i++)
      seen = [...seen, ...play(w, FLARE, 2), ...play(w, 0, 20)];
    assert.ok(seen.includes('hit') && seen.includes('felled'));
    assert.equal(w.foes.length, 0);
    assert.ok(w.shots.some((s) => s.kind === 'drop') || seen.includes('drop'));
  });

  it('an ironback lets nothing through its plate while it is on guard', () => {
    const w = pit('i');
    const f = w.foes[0];
    f.x = w.glim.x - 40;
    f.face = 1;
    w.glim.face = -1;
    const { hp } = f;
    assert.ok(play(w, FLARE, 4).includes('clang') || play(w, 0, 4).includes('clang'));
    assert.equal(f.hp, hp);
  });
});

describe('the Keeper', () => {
  it('can be beaten: in and out between its attacks, jumping over what it sends', () => {
    const w = newWorld(
      { ...newProgress(), hooks: true, squall: true },
      { grace: false, unhurt: true },
    );
    enter(w, roomById('lantern'), 40 * TILE, 17 * TILE - w.glim.h);
    for (let i = 0; i < 60 * 180 && !w.over; i++) {
      const [g, f] = [w.glim, w.foes[0]];
      const dx = f.x + f.w / 2 - g.x - 5;
      const gap = Math.abs(dx) - 33;
      const [to, off] = dx > 0 ? [RIGHT, LEFT] : [LEFT, RIGHT];
      const near = w.shots.some((s) => Math.abs(s.x + s.w / 2 - g.x - 5) < 34 && s.y > g.y - 40);
      let keys = 0;
      if (
        ['rest', 'stunned', 'wake', 'sleep', 'rear', 'spit'].includes(f.state) ||
        (f.state === 'stand' && f.t > 14)
      ) {
        const seen = Math.sign(dx) === g.face;
        keys = gap > 16 || (gap > 7 && !seen) ? to : gap < 8 ? off : 0;
        if (gap < 22 && seen && !g.swing) keys |= FLARE;
      } else if (f.state === 'rush') keys = gap < 50 ? JUMP | to : 0;
      else if (gap < 46) keys = off;
      if ((near && g.ground) || (!g.ground && w.keys & JUMP && g.vy < 0)) keys |= JUMP;
      step(w, keys);
    }
    assert.ok(w.over, `${w.foes[0].hp} left`);
    assert.equal(w.progress.keeper, true);
    enter(w, w.room, 40 * TILE, 17 * TILE - w.glim.h);
    assert.equal(w.foes[0].state, 'lit', 'and it stays that way');
  });
});

describe('every room', () => {
  it('holds whoever presses anything at all, foes and all', () => {
    const roll = dice(11);
    for (const room of ROOMS)
      for (const w of [0, 1].map((n) =>
        newWorld({ ...newProgress(), hooks: !!n, squall: !!n }, { grace: false, unhurt: true }),
      )) {
        const at = room.tiles.findIndex(
          (t, i) =>
            t === T.AIR &&
            i % room.w > 1 &&
            i % room.w < room.w - 2 &&
            room.tiles[i + room.w] === T.SOLID,
        );
        enter(w, room, (at % room.w) * TILE + 3, (Math.floor(at / room.w) + 1) * TILE - w.glim.h);
        let keys = 0;
        for (let i = 0; i < 4000; i++) {
          if (roll() < 0.12) keys = Math.floor(roll() * 64);
          step(w, keys);
          const g = w.glim;
          assert.ok(Number.isFinite(g.x + g.y + g.vx + g.vy), room.id);
          if (!w.veil)
            assert.ok(
              free(w, g.x, g.y, g.w, g.h),
              `${w.room.id}, step ${i}: inside the ground at ${g.x}, ${g.y}`,
            );
          for (const f of w.foes)
            assert.ok(
              Number.isFinite(f.x + f.y) && f.y < w.room.h * TILE && f.y > -TILE,
              `${f.kind} left ${w.room.id}`,
            );
        }
      }
  });
});

describe('a run', () => {
  it('is the same every time, and a copy leaves the original alone', () => {
    const roll = dice(3);
    const start = newWorld(newProgress(), { grace: false, unhurt: false });
    const keys = Array.from(
      { length: 1500 },
      () => (roll() < 0.8 ? RIGHT : 0) | (roll() < 0.4 ? JUMP : 0) | (roll() < 0.1 ? FLARE : 0),
    );
    const before = JSON.stringify(start);
    const [a, b] = [copy(start), copy(start)];
    for (const k of keys) step(a, k);
    for (const k of keys) step(b, k);
    assert.equal(JSON.stringify(a), JSON.stringify(b));
    assert.equal(JSON.stringify(start), before);
    assert.notEqual(JSON.stringify(a), before);
    assert.ok(!solid(0));
  });
});
