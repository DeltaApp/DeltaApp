import type { Engine } from './engines';
import { POINT, POINTS_PER_SECOND } from './drive';

// The sound of an engine, worked out sample by sample from the tape of the model: every time a cylinder fires, a pulse goes
// into its exhaust pipe, bounces between its ends and comes out through the muffler. Nothing is recorded or played back.

/** points that wait before the first one is heard: enough for a page that draws 30 times a second */
const AHEAD = 12;
/** more than this is behind the picture: it is skipped */
const MOST = 40;

/** a line that gives back what went in some time ago */
class Delay {
  private line: Float32Array;
  private at = 0;
  constructor(samples: number) {
    this.line = new Float32Array(Math.max(1, Math.round(samples)));
  }
  read() {
    return this.line[this.at];
  }
  write(x: number) {
    this.line[this.at] = x;
    this.at = (this.at + 1) % this.line.length;
  }
}

interface Pipe {
  /** the pulse: a fast rise under a slower fall */
  rise: number;
  fall: number;
  /** what bounces in it, and the bit of it that the bend takes away */
  wave: Delay;
  soft: number;
  /** a bang in it */
  bang: number;
}

export class Synth {
  volume = 0.7;
  /** off fades out within a few milliseconds and then does nothing at all */
  on = false;

  private engine: Engine | undefined;
  private tape: number[] = [];
  private waiting = true;
  /** how far between two points, and the values there */
  private between = 0;
  private from = new Float64Array(POINT);
  private to = new Float64Array(POINT);

  private pipes: Pipe[] = [];
  /** degrees of the cycle */
  private crank = 0;
  /** what each firing is like: no two are the same */
  private uneven: number[] = [];
  private seed = 7;
  private master = 0;
  private mute = 0;
  private low1 = 0;
  private low2 = 0;
  private dc = 0;
  private air = 0;
  private tick = 0;
  private whistle = 0;
  private gears = 0;
  private hiss = 0;
  private caves: { line: Delay; soft: number }[];

  constructor(private rate: number) {
    this.caves = [0.0831, 0.1193, 0.1571].map((s) => ({ line: new Delay(s * rate), soft: 0 }));
  }

  /** Another engine: the last one goes quiet first. */
  use(engine: Engine) {
    this.engine = engine;
    this.tape = [];
    this.waiting = true;
    this.from.fill(0);
    this.to.fill(0);
    this.crank = 0;
    this.mute = 0;
    this.uneven = engine.fires.map(() => 1);
    const count = Math.max(...engine.pipes) + 1;
    // the more cylinders blow into it and the faster it turns, the shorter it is
    const metres = 1.9 - 1.25 * Math.min(1, engine.red / 13000);
    this.pipes = Array.from({ length: count }, (_, i) => ({
      rise: 0,
      fall: 0,
      wave: new Delay(((2 * metres * (1 + 0.09 * i)) / 480) * this.rate),
      soft: 0,
      bang: 0,
    }));
  }

  feed(points: number[]) {
    this.tape.push(...points);
    if (this.tape.length > MOST * POINT) this.tape.splice(0, this.tape.length - AHEAD * POINT);
  }

  private noise() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 2 ** 31 - 1;
  }

  /** The next point of the tape. When it has run out the last one goes on, and everything fades. */
  private advance() {
    if (this.waiting && this.tape.length >= AHEAD * POINT) this.waiting = false;
    this.from.set(this.to);
    this.from[4] = 0; // a bang is heard once
    if (this.waiting || this.tape.length < POINT) {
      this.waiting = true;
      this.to[4] = 0;
      return;
    }
    const point = this.tape.splice(0, POINT);
    this.to.set(point.map((x) => (Number.isFinite(x) ? x : 0)));
    if (this.to[4] > 0)
      this.pipes[Math.floor(((this.noise() + 1) / 2) * this.pipes.length)].bang = this.to[4];
  }

  /** Fills `out`. False when it was silent and will stay so until it is switched on. */
  render(out: Float32Array): boolean {
    const { engine: e, rate, pipes } = this;
    if (!e || (!this.on && this.master < 1e-4)) {
      this.master = 0;
      this.tape.length = 0;
      out.fill(0);
      return false;
    }
    const cycle = e.strokes * 180;
    const riseOff = Math.exp(-1 / (0.00025 * rate));
    const bangOff = Math.exp(-1 / (0.045 * rate));
    const fade = 1 - Math.exp(-1 / (0.006 * rate));
    const wake = 1 - Math.exp(-1 / (0.05 * rate));
    const dcOff = 1 - Math.exp((-2 * Math.PI * 28) / rate);

    for (let s = 0; s < out.length; s++) {
      this.between += POINTS_PER_SECOND / rate;
      if (this.between >= 1) {
        this.between -= 1;
        this.advance();
      }
      const at = (i: number) => this.from[i] + (this.to[i] - this.from[i]) * this.between;
      const rpm = Math.max(0, at(0));
      const [fire, throttle, boost, starter] = [at(1), at(2), at(3), at(5)];
      const x = Math.min(1.1, rpm / e.red);

      // the crank turns, and a cylinder that comes past its angle fires
      const last = this.crank;
      this.crank += (rpm * 6) / rate;
      const turned = this.crank >= cycle;
      for (let c = 0; c < e.fires.length; c++) {
        const angle = e.fires[c];
        if (!(angle >= last && angle < this.crank) && !(turned && angle < this.crank - cycle))
          continue;
        this.uneven[c] = 1 + 0.16 * this.noise() * (1.3 - x);
        const blow = (0.16 + 0.84 * fire) * this.uneven[c];
        const pipe = pipes[e.pipes[c]];
        pipe.rise += blow;
        pipe.fall += blow;
      }
      if (turned) this.crank %= cycle;

      // a slow engine pushes long and soft, a fast one short
      const fallOff = Math.exp(-1 / ((0.0009 + 0.0042 * (1 - Math.min(1, rpm / 7000))) * rate));
      let exhaust = 0;
      const hiss = this.noise();
      for (const pipe of pipes) {
        pipe.rise *= riseOff;
        pipe.fall *= fallOff;
        pipe.bang *= bangOff;
        const pulse = pipe.fall - pipe.rise;
        const crack = pipe.bang * pipe.bang * hiss;
        const back = pipe.wave.read();
        pipe.soft += (back - pipe.soft) * 0.42;
        const wave = pulse * (1 + 0.35 * hiss * throttle) + 1.5 * crack - 0.62 * pipe.soft;
        pipe.wave.write(wave);
        exhaust += wave + 0.45 * back;
      }

      // the muffler lets more through with the gas open
      const open =
        1 - Math.exp((-2 * Math.PI * (650 + 5200 * throttle * throttle + 1500 * x)) / rate);
      this.low1 += (exhaust - this.low1) * open;
      this.low2 += (this.low1 - this.low2) * Math.min(1, open * 1.6);
      let mix = 0.8 * this.low2 + 0.2 * this.low1;

      // air through the open throttle, in gulps; valves and chains; the turbo and what it lets go; the starter
      this.air += (hiss - this.air) * (0.05 + 0.12 * x);
      const gulp = 0.6 + 0.4 * Math.sin((this.crank / cycle) * 2 * Math.PI * e.fires.length);
      mix += this.air * throttle * x * gulp * 0.9;
      this.tick += (hiss - this.tick) * 0.5;
      mix += (hiss - this.tick) * 0.05 * x * gulp;
      if (e.turbo) {
        this.whistle = (this.whistle + (1400 + 7200 * boost) / rate) % 1;
        mix += Math.sin(2 * Math.PI * this.whistle) * boost * boost * 0.09;
        const gone = Math.max(0, boost - throttle);
        this.hiss += ((gone > 0.15 ? gone : 0) - this.hiss) * 0.002;
        mix += (hiss - 0.6 * this.air) * this.hiss * 0.5;
      }
      if (starter > 0) {
        this.gears = (this.gears + (rpm * 1.55) / rate) % 1;
        mix +=
          (this.gears - 0.5) *
          starter *
          0.35 *
          (0.75 + 0.25 * Math.sin((this.crank / 180) * 2 * Math.PI));
      }

      this.dc += (mix - this.dc) * dcOff;
      let sound = (mix - this.dc) * (0.55 + 0.45 * Math.min(1, fire + 0.4 * x));

      // the walls give a little of it back
      let echo = 0;
      for (const cave of this.caves) {
        const back = cave.line.read();
        cave.soft += (back - cave.soft) * 0.25;
        cave.line.write(sound + 0.5 * cave.soft);
        echo += cave.soft;
      }
      sound += 0.13 * echo;

      // an empty tape is a page that hangs: rather silence than one tone that never ends
      this.mute += ((this.waiting ? 0 : 1) - this.mute) * wake;
      this.master += ((this.on ? this.volume : 0) - this.master) * fade;
      out[s] = 0.95 * Math.tanh(sound * this.mute * 1.4) * this.master;
    }
    return true;
  }
}
