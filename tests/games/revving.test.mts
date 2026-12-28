// run: npx tsx --test tests/games/revving.test.mts
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Drive, shiftFrom, type Moment, type Pedals } from '../../src/lib/games/revving/drive.ts';
import { engines, type Engine } from '../../src/lib/games/revving/engines.ts';
import { readSave } from '../../src/lib/games/revving/save.ts';

const off: Pedals = { gas: 0, brake: 0, clutch: false };
const gas: Pedals = { ...off, gas: 1 };
const FRAME = 1 / 60;

/** lets `seconds` go by; `each` runs before every frame */
function go(d: Drive, seconds: number, pedals: Pedals, frame = FRAME, each?: () => void) {
  for (let n = Math.round(seconds / frame); n > 0; n--) {
    each?.();
    d.step(frame, pedals);
  }
}
/** what happened since the last look */
const seen = (d: Drive) => d.moments.splice(0);
const verdicts = (all: Moment[]) =>
  all.flatMap((m) => ('verdict' in m ? `${m.type} ${m.verdict}` : []));

/** a driver who goes up a gear each time the needle gets to `at` */
function shifter(d: Drive, at: number) {
  let ready = true;
  return () => {
    if (ready && d.rpm >= at && d.gear < d.engine.gears.length) d.shift(1);
    ready = d.rpm < at;
  };
}

function running(e: Engine, manual = false) {
  const d = new Drive(e);
  d.manual = manual;
  d.start();
  go(d, 4, off);
  seen(d);
  return d;
}

/** 0 to 100: holds the needle at `revs` first, or just steps on it, and shifts by hand at `shiftAt` */
function sprint(e: Engine, { revs = 0, manual = false, shiftAt = 0.95 * e.red } = {}) {
  const d = running(e, manual);
  const hold = manual ? { clutch: true } : { brake: 1 };
  d.step(FRAME, { ...off, ...(revs && hold) });
  d.shift(1);
  if (revs)
    for (let i = 0; i < 1500; i++) d.step(1 / 500, { ...off, ...hold, gas: d.rpm < revs ? 1 : 0 });
  let spun = 0;
  const change = shifter(d, shiftAt);
  for (let i = 0; i < 60 * 30; i++) {
    if (manual) change();
    d.step(FRAME, gas);
    if (d.rim - d.speed > 1) spun += FRAME;
    const done = d.moments.find((m) => m.type === 'hundred');
    if (done) return { ms: done.ms, spun, verdicts: verdicts(d.moments) };
  }
  throw new Error(`${e.id} never got to 100`);
}

for (const e of engines) {
  describe(e.name, () => {
    const inBand = (e.launch[0] + e.launch[1]) / 2;

    test('starts, idles steadily, and stops', () => {
      const d = new Drive(e);
      go(d, 1, gas);
      assert.equal(d.rpm, 0, 'gas alone does nothing');
      d.start();
      go(d, 0.5, off);
      assert.ok(d.rpm > 100 && d.rpm < 400, `the starter turns it at ${d.rpm}`);
      go(d, 3.5, off);
      assert.deepEqual(
        seen(d).map((m) => m.type),
        ['running'],
      );
      go(d, 5, off, FRAME, () =>
        assert.ok(Math.abs(d.rpm / e.idle - 1) < 0.02, `idles at ${d.rpm}`),
      );
      d.stop();
      go(d, 8, off);
      assert.equal(d.rpm, 0);
      assert.deepEqual(
        seen(d).map((m) => m.type),
        ['stopped'],
      );
    });

    test('answers the gas at once', () => {
      const d = running(e);
      go(d, 0.1, gas);
      assert.ok(d.rpm > 1.15 * e.idle, `only ${d.rpm} after a tenth of a second`);
      let up = 0.1;
      for (; d.cut <= 0 && up < 3; up += FRAME) d.step(FRAME, gas);
      assert.ok(up < 1.2, `${up} s to the limiter`);
      go(d, 0.3, off);
      assert.ok(d.rpm < 0.93 * e.red);
    });

    test('the limiter holds it, and lets it bounce', () => {
      const d = running(e);
      go(d, 2, gas);
      let cuts = 0;
      let cut = false;
      let lowest = Infinity;
      go(d, 2, gas, 1 / 500, () => {
        if (!cut && d.cut > 0) cuts++;
        cut = d.cut > 0;
        lowest = Math.min(lowest, d.rpm);
        assert.ok(d.rpm < 1.01 * e.red, `${d.rpm} is over the limit`);
      });
      assert.ok(cuts >= 10 && cuts <= 50, `${cuts} cuts in two seconds`);
      assert.ok(lowest > 0.9 * e.red && lowest < 0.99 * e.red, `falls to ${lowest}`);
    });

    test('does the same at any frame rate', () => {
      const drive = (frame: number) => {
        const d = running(e);
        const at: number[] = [];
        const look = () => at.push(d.rpm / e.red, d.speed / 30, d.gear / 5);
        go(d, 1, gas, frame);
        look();
        go(d, 1, off, frame);
        look();
        d.shift(1);
        go(d, 3, gas, frame);
        look();
        go(d, 1, { ...off, brake: 1 }, frame);
        look();
        return at;
      };
      const smooth = drive(1 / 60);
      for (const rate of [24, 30, 50, 144, 240]) {
        for (const [i, v] of drive(1 / rate).entries()) {
          assert.ok(Math.abs(v - smooth[i]) < 0.03, `${rate} fps: ${v} instead of ${smooth[i]}`);
        }
      }
    });

    test('a perfect launch beats the mark, stepping on it does not', () => {
      const plain = sprint(e);
      assert.ok(plain.ms > e.mark, `gas alone takes ${plain.ms}, the mark is ${e.mark}`);
      for (const revs of [1.03 * e.launch[0], inBand, 0.95 * e.launch[1]]) {
        const run = sprint(e, { revs });
        assert.deepEqual(run.verdicts, ['launch perfect']);
        assert.ok(run.ms < e.mark, `${run.ms} from ${revs}, the mark is ${e.mark}`);
        assert.equal(run.spun, 0);
      }
    });

    test('with too few revs it is slower, with too many the wheels spin', () => {
      const best = sprint(e, { revs: inBand });
      const low = sprint(e, { revs: 0.7 * e.launch[0] });
      assert.deepEqual(low.verdicts, ['launch early']);
      assert.ok(low.ms > best.ms);
      const d = running(e);
      d.shift(1);
      d.step(FRAME, { ...off, brake: 1 });
      d.rpm = 1.1 * e.launch[1];
      let spun = 0;
      go(d, 2, gas, FRAME, () => (spun += d.rim - d.speed > 1 ? FRAME : 0));
      assert.deepEqual(verdicts(d.moments), ['launch late']);
      assert.ok(spun > 0.8, `spun for ${spun} s`);
      go(d, 0.3, off);
      go(d, 0.5, gas);
      assert.ok(d.rim - d.speed < 0.5, 'easing off brings the grip back');
    });

    test('the right moment to shift is really the fastest', () => {
      const best = sprint(e, { revs: inBand, manual: true, shiftAt: 0.95 * e.red });
      assert.ok(
        best.verdicts.length > 1 && best.verdicts.every((v) => v.endsWith('perfect')),
        best.verdicts.join(),
      );
      const early = sprint(e, { revs: inBand, manual: true, shiftAt: 0.75 * e.red });
      assert.ok(early.verdicts.slice(1).every((v) => v === 'shift early'));
      assert.ok(early.ms > best.ms + 100, `${early.ms} is not slower than ${best.ms}`);
      assert.ok(best.ms < sprint(e, { revs: inBand }).ms, 'faster than the automatic gearbox');
      const d = running(e, true);
      d.shift(1);
      go(d, 6, gas);
      d.shift(1);
      assert.deepEqual(
        verdicts(seen(d)),
        ['shift late'],
        'after hitting the limiter it is too late',
      );
    });

    test('the automatic gearbox goes up and down without hunting', () => {
      const d = running(e);
      d.shift(1);
      const gears: number[] = [];
      const note = () => gears.at(-1) !== d.gear && gears.push(d.gear);
      go(d, 25, gas, FRAME, note);
      assert.deepEqual(
        gears,
        gears.map((_, i) => i + 1),
        'one gear after the other',
      );
      assert.ok(gears.length >= e.gears.length - 1, `only up to ${gears.at(-1)}`);
      for (const part of [0.25, 0.5, 0.75]) {
        gears.length = 0;
        go(d, 25, { ...off, gas: part }, FRAME, note);
        assert.ok(gears.length <= e.gears.length + 1, `with ${part} gas: ${gears.join()}`);
      }
      go(d, 12, { ...off, brake: 1 });
      assert.equal(d.speed, 0);
      assert.equal(d.gear, 1);
      assert.ok(Math.abs(d.rpm / e.idle - 1) < 0.05, 'and the engine is still alive');
      d.shift(-1);
      assert.equal(d.gear, 0);
    });

    test('nothing makes it spit out something that is no number', () => {
      const d = running(e, true);
      const odd = [NaN, Infinity, -Infinity, -1, 0, 1, 7, 1e9, undefined as unknown as number];
      for (let i = 0; i < 4000; i++) {
        const pick = (n: number) => odd[(i * n) % odd.length];
        d.step(i % 7 ? FRAME : pick(5), {
          gas: pick(3),
          brake: i % 11 ? 0 : pick(2),
          clutch: i % 13 === 0,
        });
        if (i % 17 === 0) d.shift(i % 34 ? 1 : -1);
        if (i % 401 === 0) d.manual = !d.manual;
        if (i % 997 === 0) d.swap(engines[i % engines.length]);
        for (const v of [d.rpm, d.speed, d.rim, d.throttle, d.boost, d.fire, d.cut])
          assert.ok(Number.isFinite(v));
        assert.ok(d.rpm >= 0 && d.rpm < 1.3 * d.engine.red, `${d.rpm} of ${d.engine.red}`);
        assert.ok(d.gear >= 0 && d.gear <= d.engine.gears.length);
      }
    });
  });
}

const sexton = engines.find((e) => e.id === 'sexton')!;

test('a gear that is too low for the speed is refused', () => {
  const d = running(sexton, true);
  d.shift(1);
  go(d, 9, gas, FRAME, shifter(d, shiftFrom(sexton)));
  while (d.rpm > 0.55 * sexton.red) d.step(FRAME, off);
  seen(d);
  const { gear } = d;
  assert.ok(gear > 2);
  d.shift(-1);
  go(d, 0.4, off);
  assert.ok(d.rpm > 0.65 * sexton.red, 'the lower gear brings the revs up');
  assert.ok(!seen(d).some((m) => m.type === 'refused'));
  d.shift(-1);
  assert.deepEqual(seen(d), [{ type: 'refused' }]);
  assert.equal(d.gear, gear - 1);
});

test('the clutch lets the engine turn freely, and shifting with it counts the revs it was opened at', () => {
  const d = running(sexton, true);
  d.shift(1);
  while (d.rpm < 0.94 * sexton.red) d.step(1 / 500, gas);
  const { speed } = d;
  go(d, 0.1, { ...gas, clutch: true });
  assert.ok(d.rpm > 0.96 * sexton.red, 'the revs shoot up');
  assert.ok(Math.abs(d.speed - speed) < 0.5);
  d.shift(1);
  assert.deepEqual(verdicts(seen(d)), ['shift perfect']);
  go(d, 0.3, gas);
  assert.ok(d.rpm < 0.75 * sexton.red, 'and the next gear pulls them down');
});

test('the clock runs from a standing start only', () => {
  const d = running(sexton);
  d.shift(1);
  go(d, 7, gas);
  assert.equal(seen(d).filter((m) => m.type === 'hundred').length, 1);
  while (d.speed > 10) d.step(FRAME, { ...off, brake: 1 });
  go(d, 7, gas);
  assert.equal(
    seen(d).filter((m) => m.type === 'hundred').length,
    0,
    'a flying start does not count',
  );
  go(d, 8, { ...off, brake: 1 });
  go(d, 7, gas);
  assert.equal(seen(d).filter((m) => m.type === 'hundred').length, 1);
});

test('another engine starts by itself when the last one was running, and stands still', () => {
  const d = running(sexton);
  d.shift(1);
  go(d, 3, gas);
  d.swap(engines[0]);
  assert.deepEqual([d.engine.id, d.state, d.speed, d.gear, d.rpm], ['gnat', 'starting', 0, 0, 0]);
  go(d, 4, off);
  assert.ok(Math.abs(d.rpm - engines[0].idle) < 40);
  d.stop();
  d.swap(sexton);
  go(d, 2, off);
  assert.equal(d.rpm, 0);
});

test('spits fire when the gas is let go, and the turbo sneezes', () => {
  for (const e of engines) {
    const d = running(e);
    let bangs = 0;
    for (let i = 0; i < 8; i++) {
      go(d, 0.6, gas);
      seen(d);
      go(d, 1, off);
      const all = seen(d);
      bangs += all.filter((m) => m.type === 'bang').length;
      assert.equal(all.filter((m) => m.type === 'sneeze').length, e.turbo ? 1 : 0, e.id);
    }
    assert.ok(bangs >= 2, `${e.id}: ${bangs} bangs`);
  }
});

test('a save is believed field by field', () => {
  const fresh = { engine: 'gnat', manual: false, sound: false, volume: 0.7 };
  for (const bad of [
    undefined,
    null,
    5,
    'x',
    [],
    {},
    { engine: 'toString', manual: 1, sound: 'yes', volume: 2 },
    { volume: NaN },
    { volume: '1' },
    { volume: -0.1 },
  ])
    assert.deepEqual(readSave(bad), fresh);
  const own = { engine: 'sexton', manual: true, sound: true, volume: 0 };
  assert.deepEqual(readSave({ ...own, more: 1 }), own);
});
