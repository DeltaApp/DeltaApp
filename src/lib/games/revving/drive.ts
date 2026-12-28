import type { Engine } from './engines';

/** Seconds per step. The model only ever moves in whole steps, so it does the same at any frame rate. */
const STEP = 1 / 500;
/** a slow or sleeping page skips time instead of catching up */
const LONGEST = 0.1;
/** rpm to radians per second */
const RAD = Math.PI / 30;
const KMH = 3.6;
const GRAVITY = 9.81;
/** the wheels, as a part of the weight */
const RIMS = 0.025;

export interface Pedals {
  /** 0 to 1 */
  gas: number;
  brake: number;
  /** pressed: the engine turns freely */
  clutch: boolean;
}

export type Verdict = 'early' | 'perfect' | 'late';

export type Moment =
  | { type: 'running' }
  | { type: 'stopped' }
  /** unburnt fuel goes off in the exhaust, `size` 0 to 1 */
  | { type: 'bang'; size: number }
  /** the turbo lets its pressure go */
  | { type: 'sneeze' }
  | { type: 'launch'; verdict: Verdict }
  | { type: 'shift'; verdict: Verdict }
  /** the lower gear would tear the engine apart */
  | { type: 'refused' }
  | { type: 'hundred'; ms: number };

/** How many numbers a point on the tape has: rpm, fire, throttle, boost, bang, starter. */
export const POINT = 6;
export const POINTS_PER_SECOND = 250;

/** 0 to 1, and 0 for what is no number */
export const unit = (x: number) => (x > 0 ? (x < 1 ? x : 1) : 0);

/** Nm with the throttle wide open */
export function torqueAt(e: Engine, rpm: number) {
  const below = rpm < e.peak;
  const off = below ? (e.peak - rpm) / e.peak : (rpm - e.peak) / (e.red - e.peak);
  return e.torque * (1 - (1 - (below ? e.low : e.high)) * Math.min(1, off * off));
}

/** from here to the limiter is the right moment for the next gear */
export const shiftFrom = (e: Engine) => 0.91 * e.red;

/** What the engine loses to itself, as a part of its torque. `x` is its speed as a part of `red`. */
const drag = (x: number, throttle: number) =>
  0.055 + 0.15 * x + 0.09 * (1 - throttle) * Math.min(1, x * 5);

const within = (x: number, most: number) => Math.min(most, Math.max(-most, x));

/** An engine on a cart: what the crank, the clutch, the wheels and the driver do to each other. */
export class Drive {
  state: 'off' | 'starting' | 'on' = 'off';
  rpm = 0;
  /** 0 is neutral. An automatic gearbox moves through the others by itself. */
  gear = 0;
  manual = false;
  /** m/s: the cart, and the rims of its wheels, which are faster while they spin */
  speed = 0;
  rim = 0;
  throttle = 0;
  boost = 0;
  /** how much burns right now, 0 to 1 */
  fire = 0;
  /** seconds the limiter still holds the fuel back */
  cut = 0;
  /** The driver keeps the engine off the wheels: with the clutch, or with the brake when the gearbox is automatic. */
  held = false;
  /** What happened since the last look. Whoever shows it takes it out. */
  moments: Moment[] = [];
  /** points for the sound, written only while there is a tape */
  tape: number[] | undefined;

  private rest = 0;
  private even = false;
  private starter = 0;
  /** 1 when the engine has just caught, then fading: it starts with a few revs too many */
  private flare = 0;
  /** seconds the clutch stays open for a shift, whether that one goes up, and how long ago the last one was */
  private shifting = 0;
  private up = false;
  private settled = 0;
  /** how far the clutch is closed, whether it has stopped slipping, and whether it was let go with too many revs */
  private bite = 0;
  private locked = false;
  private dumped = false;
  /** the revs when the driver opened the clutch, and whether that was at the limiter */
  private opened = { rpm: 0, late: false };
  /** seconds in which the last touch of the limiter still counts */
  private limited = 0;
  /** unburnt fuel in the exhaust, and the bang the tape has not heard yet */
  private rich = 0;
  private bang = 0;
  private sneezed = true;
  /** seconds since the cart stood still, or none while no time is taken */
  private clock: number | undefined;

  constructor(
    public engine: Engine,
    private seed = 1,
  ) {}

  start() {
    if (this.state !== 'off') return;
    this.state = 'starting';
    this.starter = 0.75;
  }

  stop() {
    this.state = 'off';
  }

  /** Another engine on another cart, which starts by itself when this one is running. */
  swap(engine: Engine) {
    const running = this.state !== 'off';
    const { manual, moments, tape, seed } = this;
    Object.assign(this, new Drive(engine, seed), { manual, moments, tape });
    if (running) this.start();
  }

  /** Up or down by one. An automatic gearbox only knows neutral and drive. */
  shift(by: 1 | -1) {
    const { engine: e, gear } = this;
    if (!this.manual) {
      if (by > 0 === gear > 0) return;
      let to = by > 0 ? 1 : 0;
      while (to && to < e.gears.length && this.inGear(to) > 0.6 * e.red) to++;
      return this.engage(to, 0.12);
    }
    const to = gear + by;
    if (to < 0 || to > e.gears.length) return;
    if (this.inGear(to) > 1.02 * e.red) return void this.moments.push({ type: 'refused' });
    if (by > 0 && gear && this.throttle > 0.6 && this.state === 'on') {
      const { rpm, late } = this.held ? this.opened : { rpm: this.rpm, late: this.limited > 0 };
      const verdict = late ? 'late' : rpm < shiftFrom(e) ? 'early' : 'perfect';
      this.moments.push({ type: 'shift', verdict });
    }
    this.engage(to, 0.16);
  }

  /** Lets time go by, the same way whatever the frame rate is. */
  step(seconds: number, pedals: Pedals) {
    this.rest += seconds > 0 ? Math.min(seconds, LONGEST) : 0;
    for (; this.rest >= STEP; this.rest -= STEP) this.tick(pedals);
  }

  /** the engine speed that goes with the speed of the wheels in this gear */
  private inGear(gear: number) {
    return gear ? (this.rim / this.engine.gears[gear - 1]) * KMH * this.engine.red : 0;
  }

  /** `seconds` is how long the clutch stays open for it. Nothing has to be opened in neutral, or when the driver holds it. */
  private engage(to: number, seconds: number) {
    this.up = to > this.gear;
    this.shifting = this.gear && !this.held ? seconds : 0;
    this.gear = to;
    this.settled = 0;
    this.bite = 0;
    this.locked = false;
  }

  private tick(pedals: Pedals) {
    const e = this.engine;
    const on = this.state === 'on';
    const x = this.rpm / e.red;
    const brake = unit(pedals.brake);
    const standing = this.speed < 0.2;

    const wasHeld = this.held;
    this.held = this.manual ? pedals.clutch : standing && brake > 0.5 && this.gear > 0;
    if (this.held && !wasHeld) this.opened = { rpm: this.rpm, late: this.limited > 0 };
    const letGo = wasHeld && !this.held && standing && this.gear > 0;

    if (this.state === 'starting' && (this.starter -= STEP) <= 0) {
      this.state = 'on';
      this.flare = 1;
      this.moments.push({ type: 'running' });
    }
    if (on && !this.manual) this.choose(brake);
    this.settled += STEP;
    this.shifting = Math.max(0, this.shifting - STEP);

    // The gas is gone while it shifts up, and a short burst matches the revs while it shifts down. Held at the start the
    // revs climb slower, or nobody could let go at the right moment.
    let gas = unit(pedals.gas);
    if (this.shifting) gas = !this.up && this.rpm < this.inGear(this.gear) ? 1 : 0;
    else if (this.held && standing) gas *= 0.36;
    this.throttle += (gas - this.throttle) * (STEP / 0.03);

    this.limit(on);
    this.blow(gas, x);

    // what the fire gives and what friction and the closed throttle take. Below its idle speed the engine helps itself.
    const fuel = on && this.cut <= 0;
    const fill = Math.min(1, (1.35 * this.throttle ** 1.7) / Math.max(x, 0.1));
    const idle = e.idle * (1 + 0.6 * this.flare);
    this.flare *= 1 - STEP / 0.3;
    const keep = Math.min(
      0.6,
      Math.max(0, drag(e.idle / e.red, 0) * (1 + (8 * (idle - this.rpm)) / idle)),
    );
    this.fire = fuel ? Math.max(fill, keep) : 0;
    const breath = e.turbo ? 0.72 + 0.28 * unit(this.boost) : 1;
    const push = fuel ? Math.max(fill * breath * torqueAt(e, this.rpm), keep * e.torque) : 0;
    let crank = this.rpm * RAD + (push * STEP) / e.flywheel;
    crank = Math.max(0, crank - (drag(x, this.throttle) * e.torque * STEP) / e.flywheel);
    if (this.state === 'starting') crank += (240 * RAD - crank) * (STEP / 0.05);

    // rolling, the air and the brakes slow the cart down
    const slow = 0.12 + (0.0004 + 0.05 / e.weight) * this.speed ** 2 + 13 * brake;
    const speed = Math.max(0, this.speed - slow * STEP);
    const rim = Math.max(0, this.rim - slow * STEP);

    // The clutch is open while it shifts or the driver holds it. Below idle speed it slips, or the engine would die: the
    // faster the engine turns the harder it grabs, up to what the rails can take. Let go with too many revs it grabs harder
    // than that, and the wheels spin.
    const open = !this.gear || this.held || this.shifting > 0 || !on;
    const low = 1.2 * e.idle;
    const wheels = this.inGear(this.gear);
    if (open || wheels < low) this.locked = false;
    else if (Math.abs(this.rpm - wheels) < 0.02 * e.red) this.locked = true;
    if (letGo) this.dumped = this.rpm > e.launch[1];
    else if (open || this.locked) this.dumped = false;
    this.bite = open ? 0 : Math.min(1, this.bite + STEP * 12);
    const revs = Math.max(this.rpm, wheels);
    const grab = this.dumped
      ? 1.6
      : 0.97 * unit((revs ** 2 - low ** 2) / (e.launch[1] ** 2 - low ** 2));

    // Engine to wheels through the clutch, wheels to rails through grip: `p` and `q` are the pushes that bring each pair to
    // the same speed, as far as the clutch and the rails can take it.
    const k = this.gear ? (e.red * RAD * KMH) / e.gears[this.gear - 1] : 0;
    const clutch = this.locked ? Infinity : (grab * GRAVITY * e.weight) / k;
    const most = k && this.bite * STEP * Math.min(clutch, 2.2 * e.torque);
    const grip = (0.5 + 0.5 * Math.exp(-Math.abs(rim - speed) / 1.5)) * e.weight * GRAVITY * STEP;
    const rims = RIMS * e.weight;
    const a = 1 / e.flywheel + (k * k) / rims;
    const b = k / rims;
    const c = 1 / rims + 1 / e.weight;
    const d1 = crank - k * rim;
    const d2 = rim - speed;
    let p = 0;
    let q = within((d2 * a + d1 * b) / (a * c - b * b), grip);
    for (let i = 0; i < 4; i++) {
      p = within((d1 + b * q) / a, most);
      q = within((d2 + b * p) / c, grip);
    }
    this.rpm = Math.max(0, (crank - p / e.flywheel) / RAD);
    this.rim = Math.max(0, rim + (k * p - q) / rims);
    this.speed = Math.max(0, speed + q / e.weight);

    if (this.state === 'off' && this.rpm > 0 && this.rpm < 90) {
      this.rpm = 0;
      this.moments.push({ type: 'stopped' });
    }
    this.crackle(on, x);
    if (letGo && on && this.gear === 1 && pedals.gas > 0.4) {
      const verdict = this.dumped ? 'late' : this.rpm < e.launch[0] ? 'early' : 'perfect';
      this.moments.push({ type: 'launch', verdict });
    }
    this.time();
    this.even = !this.even;
    if (this.even && this.tape) {
      const { rpm, fire, throttle, boost, bang, state } = this;
      this.tape.push(rpm, fire, throttle, boost, bang, state === 'starting' ? 1 : 0);
      this.bang = 0;
    }
  }

  /** the automatic gearbox: the more gas, the later it goes up */
  private choose(brake: number) {
    const { engine: e, gear, rpm, throttle } = this;
    if (gear > 1 && this.speed < 0.2) return this.engage(1, 0);
    if (!gear || this.shifting || this.held || this.settled < 0.4) return;
    const up = (0.5 + 0.46 * throttle) * e.red;
    const down = (0.2 + 0.32 * throttle ** 2 + 0.15 * brake) * e.red;
    // not while the clutch slips or the wheels spin: those revs say nothing about the speed
    const steady = this.locked && this.rim < this.speed + 2;
    if (rpm > up && throttle > 0.05 && gear < e.gears.length && steady) this.engage(gear + 1, 0.3);
    else if (rpm < down && gear > 1 && this.inGear(gear - 1) < 0.88 * e.red)
      this.engage(gear - 1, 0.22);
  }

  private limit(on: boolean) {
    if (this.cut > 0 && (this.cut -= STEP) <= 0 && on) this.spit(0.3 + 0.7 * this.random());
    if (on && this.cut <= 0 && this.rpm >= this.engine.red) this.cut = this.engine.cut;
    this.limited = this.cut > 0 ? 0.25 : Math.max(0, this.limited - STEP);
  }

  /** the turbo: slow to come, quick to go */
  private blow(gas: number, x: number) {
    if (!this.engine.turbo) return;
    const wanted = x * (0.3 + 0.7 * this.throttle) * this.throttle;
    this.boost += (wanted - this.boost) * (STEP / (wanted > this.boost ? 0.45 : 0.18));
    if (this.throttle > 0.5) this.sneezed = false;
    else if (!this.sneezed && gas < 0.1 && this.boost > 0.3) {
      this.sneezed = true;
      this.moments.push({ type: 'sneeze' });
    }
  }

  /** what is left of the fuel goes off in the hot exhaust once the gas is let go */
  private crackle(on: boolean, x: number) {
    const burnt = this.fire * x;
    this.rich += (burnt - this.rich) * (STEP / (burnt > this.rich ? 0.15 : 0.7));
    if (!on || this.throttle > 0.12 || x < 0.3) return;
    if (this.random() < this.rich * this.engine.crackle * 40 * STEP)
      this.spit(0.2 + 0.8 * this.random() ** 2);
  }

  private spit(size: number) {
    this.bang = Math.max(this.bang, size);
    this.moments.push({ type: 'bang', size });
  }

  private time() {
    if (this.speed < 0.2) this.clock = 0;
    else if (this.clock !== undefined) {
      this.clock += STEP;
      if (this.speed * KMH < 100) return;
      this.moments.push({ type: 'hundred', ms: Math.round(this.clock * 1000) });
      this.clock = undefined;
    }
  }

  private random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 2 ** 32;
  }
}
