// run: npx tsx --test tests/games/revving.sound.test.mts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Drive } from '../../src/lib/games/revving/drive.ts';
import { engines, type Engine } from '../../src/lib/games/revving/engines.ts';
import { Synth } from '../../src/lib/games/revving/synth.ts';

const RATE = 48_000;
const FRAME = 1 / 60;

/** an engine that runs, and what it sounds like while `gas` is given for some seconds */
function bench(e: Engine) {
  const d = new Drive(e);
  d.tape = [];
  const synth = new Synth(RATE);
  synth.use(e);
  synth.on = true;
  synth.volume = 1;
  const play = (seconds: number, gas = 0, feed = true) => {
    const all = new Float32Array(Math.round(seconds * 60) * (RATE / 60));
    for (let i = 0; i < all.length; i += RATE / 60) {
      d.step(FRAME, { gas, brake: 0, clutch: false });
      const points = d.tape!.splice(0);
      if (feed) synth.feed(points);
      synth.render(all.subarray(i, i + RATE / 60));
    }
    return all;
  };
  d.start();
  play(3);
  return { d, synth, play };
}
const loudness = (a: Float32Array) => Math.sqrt(a.reduce((sum, v) => sum + v * v, 0) / a.length);
/** how much the sound repeats itself after that many samples, 1 is exactly */
function repeats(a: Float32Array, lag: number) {
  let [same, one, two] = [0, 0, 0];
  for (let i = 0; i + lag < a.length; i++) {
    same += a[i] * a[i + lag];
    one += a[i] ** 2;
    two += a[i + lag] ** 2;
  }
  return same / Math.sqrt(one * two);
}

for (const e of engines) {
  test(`${e.name}: clean, louder with gas, and in time with its crank`, () => {
    const { d, play } = bench(e);
    const idle = play(1);
    // one cycle of the engine is what repeats
    const cycle = ((e.strokes / 2) * 60 * RATE) / d.rpm;
    const near = Array.from({ length: 41 }, (_, i) =>
      repeats(idle, Math.round(cycle * (0.98 + i * 0.001))),
    );
    assert.ok(Math.max(...near) > 0.35, `repeats itself only ${Math.max(...near).toFixed(2)}`);
    const full = play(2, 1);
    const off = play(1);
    for (const part of [idle, full, off])
      assert.ok(part.every((v) => Number.isFinite(v) && Math.abs(v) <= 0.95));
    assert.ok(loudness(full) > 3 * loudness(idle));
    assert.ok(
      loudness(idle) > 0.015 && loudness(full) > 0.15 && loudness(full) < 0.4,
      `${loudness(idle)} and ${loudness(full)}`,
    );
  });
}

test('is silent until it is switched on, and soon after it is switched off', () => {
  const { synth, play } = bench(engines[3]);
  synth.on = false;
  play(0.2, 1);
  assert.ok(play(0.2, 1).every((v) => v === 0));
  assert.equal(synth.render(new Float32Array(128)), false);
  synth.on = true;
  play(0.2, 1);
  assert.ok(loudness(play(0.2, 1)) > 0.1);
  const quiet = new Synth(RATE);
  quiet.use(engines[0]);
  assert.equal(quiet.render(new Float32Array(128)), false);
});

test('fades out when nothing comes any more, instead of holding a tone', () => {
  const { play } = bench(engines[4]);
  play(1, 1);
  play(0.8, 1, false);
  assert.ok(loudness(play(0.2, 1, false)) < 0.002);
  play(0.3, 1);
  assert.ok(loudness(play(0.3, 1)) > 0.1, 'and comes back');
});

test('stays clean with nonsense on the tape and at any rate', () => {
  for (const rate of [8000, 44_100, 96_000, 192_000]) {
    const synth = new Synth(rate);
    synth.use(engines[2]);
    synth.on = true;
    const odd = [NaN, Infinity, -5, 1e9, 0, 1];
    const out = new Float32Array(128);
    for (let i = 0; i < 3000; i++) {
      synth.feed(Array.from({ length: 6 }, (_, k) => odd[(i * 7 + k) % odd.length]));
      synth.render(out);
      assert.ok(
        out.every((v) => Number.isFinite(v) && Math.abs(v) <= 1),
        `${rate}, ${i}`,
      );
    }
  }
});

test('a slow page does not make the sound fall behind', () => {
  const synth = new Synth(RATE);
  synth.use(engines[0]);
  synth.on = true;
  synth.feed(new Array(6 * 5000).fill(0));
  assert.ok((synth as unknown as { tape: number[] }).tape.length <= 6 * 12);
});
