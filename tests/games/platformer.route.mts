// Finds the keys for a whole game, everything found, and keeps them in platformer.run.json, which platformer.world.test.mts
// plays again. Run it after every change of a room, a foe or of how Glim moves (a few minutes):
//   npx tsx tests/games/platformer.route.mts
import { writeFileSync } from 'node:fs';
import { newWorld, step } from '../../src/lib/games/platformer/engine.ts';
import { KEY, type World } from '../../src/lib/games/platformer/state.ts';
import { completion, newProgress } from '../../src/lib/games/platformer/world.ts';
import { exit, seek, thing } from './platformer.bot.mts';

// `>` leads into the next room, everything else is a thing in the room
const ROUTE = `
  letter1 float1 >ropewalk float1 beacon1 >stairs letter1 mooring1 >lofts hooks1 float1 letter1 >crane float1 >breakwater
  mooring1 letter1 beacon1 float1 >stairs >cellar float1 flask1 >stairs float1 >breakwater >keel letter1 float1 >stand
  mooring1 float1 >wreck float1 letter1 >hold mooring1 letter1 float1 squall1 beacon1 >stand >wreck >nursery flask1 >wreck
  >stand >keel >grove mooring1 letter1 beacon1 beacon2 float1 >drop float1 >vents float1 beacon1 >whalefall mooring1 letter1
  float1 >ribs flask1 float1 >whalefall >sill letter1 mooring1 >lantern`
  .trim()
  .split(/\s+/);

/** In and out between the attacks of the Keeper, jumping over what it sends. */
export function duel(w: World): number {
  const [g, f] = [w.glim, w.foes[0]];
  const dx = f.x + f.w / 2 - g.x - 5;
  const gap = Math.abs(dx) - 33;
  const [to, off] = dx > 0 ? [KEY.RIGHT, KEY.LEFT] : [KEY.LEFT, KEY.RIGHT];
  const near = w.shots.some((s) => Math.abs(s.x + s.w / 2 - g.x - 5) < 34 && s.y > g.y - 40);
  let keys = 0;
  if (
    ['rest', 'stunned', 'wake', 'sleep', 'rear', 'spit'].includes(f.state) ||
    (f.state === 'stand' && f.t > 14)
  ) {
    const seen = Math.sign(dx) === g.face;
    keys = gap > 16 || (gap > 7 && !seen) ? to : gap < 8 ? off : 0;
    if (gap < 22 && seen && !g.swing) keys |= KEY.FLARE;
  } else if (f.state === 'rush') keys = gap < 50 ? KEY.JUMP | to : 0;
  else if (gap < 46) keys = off;
  if ((near && g.ground) || (!g.ground && w.keys & KEY.JUMP && g.vy < 0)) keys |= KEY.JUMP;
  return keys;
}

if (process.argv[1]?.endsWith('platformer.route.mts')) {
  let w = newWorld(newProgress(), { grace: false, unhurt: false });
  const keys: number[] = [];
  for (const name of ROUTE) {
    const { room } = w;
    const goal = name.startsWith('>')
      ? exit(room, name.slice(1))
      : thing(room, `${room.id}/${name}`);
    const t = Date.now();
    let found;
    // with less trust in the shortest way when that does not lead there
    for (const [greed, pain, limit] of [
      [1.6, 200, 60_000],
      [1.2, 60, 200_000],
      [3, 30, 400_000],
    ])
      if ((found = seek(w, goal, { greed, pain, limit }))) break;
    if (!found)
      throw new Error(
        `${room.id}: no way to ${name}, with ${w.glim.health} flames, at ${w.glim.x}, ${w.glim.y}`,
      );
    keys.push(...found.keys);
    w = found.world;
    console.log(
      `${room.id} ${name}: ${(found.keys.length / 60).toFixed(1)} s, ${found.tried} tried, ${Date.now() - t} ms, ${w.glim.health} of ${w.glim.max} flames`,
    );
  }
  for (let i = 0; i < 60 * 240 && !w.over && w.then !== 'moor'; i++) {
    const k = duel(w);
    keys.push(k);
    step(w, k);
  }
  console.log(
    w.over ? 'the light burns' : `the Keeper won, ${w.foes[0]?.hp} left`,
    completion(w.progress),
    '%',
    (keys.length / 3600).toFixed(1),
    'minutes',
  );
  // keys and for how many steps they are held
  const runs: number[] = [];
  for (const k of keys) k === runs.at(-2) ? runs[runs.length - 1]++ : runs.push(k, 1);
  writeFileSync(new URL('./platformer.run.json', import.meta.url), JSON.stringify(runs) + '\n');
}
