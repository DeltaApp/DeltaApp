// run: npx tsx --test tests/games/platformer.world.test.mts
// The world of The Long Ebb hangs together. With SURVEY=1 it is also searched completely through the real rules, which takes
// some minutes and up to 3 GB of memory: do that after every change of a room or of how Glim moves.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newWorld, step } from '../../src/lib/games/platformer/engine.ts';
import { exportRun, importRun, newRun } from '../../src/lib/games/platformer/save.ts';
import { solid } from '../../src/lib/games/platformer/state.ts';
import {
  BARRIER_IDS,
  FINDS,
  ROOMS,
  START,
  T,
  completion,
  indexOf,
  newProgress,
} from '../../src/lib/games/platformer/world.ts';
import { LETTERS } from '../../src/lib/games/platformer/words.ts';
import { explore, misfits } from './platformer.survey.mts';

describe('the rooms', () => {
  it('fit each other: every opening leads into another room, and none lie on each other', () => {
    assert.deepEqual(misfits(), []);
  });

  it('have one mooring at most, beacons for their gates, and something to stand on under moorings, beacons and letters', () => {
    for (const r of ROOMS) {
      assert.ok(r.things.filter((t) => t.kind === 'mooring').length <= 1, r.id);
      assert.equal(
        r.barriers.some((b) => b.tile === T.GATE),
        r.things.some((t) => t.kind === 'beacon'),
        `${r.id}: gate without a beacon, or the other way round`,
      );
      for (const t of r.things) {
        if (t.kind === 'float') continue;
        const under = r.tiles[indexOf(r, t.x, t.y + 1)];
        assert.ok(solid(under) || under === T.PLANK, `${t.id} hangs in the air`);
      }
    }
    assert.ok(ROOMS.find((r) => r.id === START)!.things.some((t) => t.kind === 'mooring'));
  });

  it('hold every letter there is a text for, three flasks, both abilities and one Keeper', () => {
    assert.deepEqual([...FINDS.letter].sort(), Object.keys(LETTERS).sort());
    assert.equal(FINDS.flask.length, 3);
    for (const kind of ['hooks', 'squall'])
      assert.equal(ROOMS.flatMap((r) => r.things).filter((t) => t.kind === kind).length, 1);
    assert.equal(ROOMS.flatMap((r) => r.foes).filter((f) => f.kind === 'keeper').length, 1);
  });

  it('drop nobody who walks off an edge onto urchins that were too far below to be seen, on the way down', () => {
    for (const r of ROOMS.filter((r) => ['crane', 'drop'].includes(r.id))) {
      const at = (x: number, y: number) => r.tiles[indexOf(r, x, y)];
      for (let y = 1; y < r.h; y++)
        for (let x = 1; x < r.w - 1; x++)
          for (const side of [-1, 1]) {
            const stands = solid(at(x, y)) || at(x, y) === T.PLANK;
            if (!stands || solid(at(x, y - 1)) || at(x + side, y) || at(x + side, y - 1)) continue;
            let end = y;
            while (end < r.h && !at(x + side, end)) end++;
            // a wide window shows five tiles below Glim
            if (end - y > 4 && end < r.h)
              assert.notEqual(at(x + side, end), T.SPINES, `${r.id}, from ${x}, ${y}`);
          }
    }
  });
});

describe('a whole game', () => {
  it('goes from the first mooring to the end with everything found, without the light going out once', () => {
    // keys and for how many steps each is held, made by platformer.route.mts, which has to run again after a change of the rules
    const runs: number[] = JSON.parse(
      readFileSync(new URL('./platformer.run.json', import.meta.url), 'utf8'),
    );
    const w = newWorld(newProgress(), { grace: false, unhurt: false });
    let { room } = w;
    for (let i = 0; i < runs.length; i += 2)
      for (let n = 0; n < runs[i + 1]; n++) {
        step(w, runs[i]);
        assert.ok(!w.events.some((e) => e.what === 'out'), `the light went out in ${w.room.id}`);
        if (w.room === room) continue;
        room = w.room;
        // and the strict check of files takes every state on the way
        const run = { ...newRun(), ...w.progress };
        assert.deepEqual(importRun(exportRun(run)), run);
      }
    assert.ok(
      w.over && w.progress.keeper,
      'run platformer.route.mts again if a room, a foe or the way Glim moves has changed',
    );
    assert.equal(completion(w.progress), 100);
  });
});

describe('the whole world', { skip: !process.env.SURVEY && 'set SURVEY=1' }, () => {
  it('can be found and opened, and there is a way back to the first mooring from everywhere at any time', () => {
    const { finds, progress, surveys, traps } = explore([], console.log);
    const all = [...FINDS.flask, ...FINDS.float, ...FINDS.letter, ...FINDS.mooring];
    assert.deepEqual(
      all.filter((id) => !finds.has(id)),
      [],
      'never found',
    );
    assert.deepEqual(
      BARRIER_IDS.filter((id) => !progress.opened.includes(id)),
      [],
      'never opened',
    );
    assert.deepEqual(
      ROOMS.filter((r) => !surveys.some((s) => s.room === r)).map((r) => r.id),
      [],
      'never seen',
    );
    assert.deepEqual(traps, []);
  });
});
