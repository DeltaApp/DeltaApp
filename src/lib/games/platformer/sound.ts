// Every sound of The Long Ebb, made out of oscillators and noise at the moment it is needed: wood, iron, glass, salt and
// wind. There is no AudioContext before the sound is switched on, and none after close().

type Win = Window & typeof globalThis;
type Kind = OscillatorType | 'noise';

/**
 * One layer of a sound: how loud it is at its loudest, from where to where it glides in Hz (for noise the middle of the band
 * that is let through), and in seconds when it begins, how long it takes to rise and how long to fade.
 */
type Layer = [
  kind: Kind,
  gain: number,
  from: number,
  to: number,
  at: number,
  rise: number,
  fall: number,
  q?: number,
];

const SOUNDS = {
  // iron feet on wood
  step: [
    ['noise', 0.09, 300, 170, 0, 0.002, 0.05],
    ['triangle', 0.012, 620, 500, 0, 0.001, 0.03],
  ],
  jump: [
    ['noise', 0.09, 350, 900, 0, 0.02, 0.12],
    ['sine', 0.05, 150, 240, 0, 0.01, 0.12],
  ],
  land: [
    ['sine', 0.13, 120, 58, 0, 0.002, 0.13],
    ['noise', 0.12, 320, 130, 0, 0.002, 0.09],
  ],
  walljump: [
    ['noise', 0.12, 1300, 700, 0, 0.002, 0.07, 2],
    ['triangle', 0.05, 520, 370, 0, 0.002, 0.07],
    ['sine', 0.05, 170, 260, 0.02, 0.01, 0.12],
  ],
  squall: [
    ['noise', 0.26, 260, 950, 0, 0.07, 0.32, 1.2],
    ['noise', 0.12, 160, 90, 0, 0.03, 0.4],
  ],
  flare: [
    ['noise', 0.2, 850, 240, 0, 0.015, 0.22],
    ['sine', 0.06, 330, 220, 0, 0.01, 0.2],
  ],
  hit: [
    ['noise', 0.22, 900, 260, 0, 0.001, 0.08],
    ['sine', 0.13, 190, 85, 0, 0.001, 0.11],
  ],
  felled: [
    ['noise', 0.2, 700, 150, 0, 0.002, 0.3],
    ['triangle', 0.06, 240, 95, 0.02, 0.005, 0.28],
    ['noise', 0.1, 420, 200, 0.12, 0.01, 0.25, 3],
  ],
  // light on iron
  clang: [
    ['triangle', 0.07, 412, 408, 0, 0.001, 0.4],
    ['sine', 0.05, 673, 670, 0, 0.001, 0.28],
    ['sine', 0.03, 1127, 1120, 0, 0.001, 0.16],
    ['noise', 0.08, 1500, 900, 0, 0.001, 0.03],
  ],
  // the glass shivers
  hurt: [
    ['sine', 0.12, 140, 66, 0, 0.002, 0.22],
    ['sine', 0.05, 640, 590, 0, 0.002, 0.3],
    ['sine', 0.035, 962, 910, 0.02, 0.002, 0.24],
    ['noise', 0.1, 1100, 500, 0, 0.002, 0.07],
  ],
  // a breath, and it is dark
  out: [
    ['noise', 0.2, 620, 110, 0, 0.04, 1],
    ['sine', 0.1, 196, 82, 0, 0.02, 1.3],
    ['sine', 0.04, 294, 123, 0.05, 0.02, 1.1],
  ],
  float: [
    ['sine', 0.06, 587, 587, 0, 0.004, 1],
    ['sine', 0.04, 880, 880, 0.07, 0.004, 1.2],
    ['sine', 0.012, 1613, 1613, 0, 0.002, 0.25],
  ],
  letter: [
    ['sine', 0.09, 300, 560, 0, 0.004, 0.05],
    ['noise', 0.05, 1500, 900, 0.09, 0.02, 0.1],
    ['noise', 0.05, 1700, 1000, 0.24, 0.03, 0.12],
    ['sine', 0.035, 440, 440, 0.1, 0.05, 0.9],
  ],
  flask: [
    ['sine', 0.08, 200, 310, 0, 0.01, 0.08],
    ['sine', 0.08, 215, 335, 0.12, 0.01, 0.08],
    ['sine', 0.08, 235, 370, 0.24, 0.01, 0.09],
    ['sine', 0.05, 220, 220, 0.36, 0.15, 1.5],
    ['sine', 0.04, 330, 330, 0.42, 0.15, 1.5],
  ],
  drop: [
    ['sine', 0.07, 260, 390, 0, 0.008, 0.08],
    ['sine', 0.04, 330, 330, 0.06, 0.03, 0.5],
  ],
  ability: [
    ['sine', 0.06, 147, 147, 0, 0.3, 2.4],
    ['sine', 0.05, 220, 220, 0.18, 0.3, 2.3],
    ['sine', 0.045, 294, 294, 0.36, 0.3, 2.2],
    ['sine', 0.03, 440, 440, 0.62, 0.3, 2],
    ['noise', 0.05, 300, 700, 0, 0.6, 1.4],
  ],
  // rope around iron, then the small light
  moor: [
    ['triangle', 0.06, 104, 122, 0, 0.12, 0.35],
    ['noise', 0.08, 420, 300, 0, 0.1, 0.3, 4],
    ['sine', 0.05, 220, 220, 0.3, 0.1, 1.3],
    ['sine', 0.035, 330, 330, 0.36, 0.1, 1.3],
  ],
  beacon: [
    ['noise', 0.22, 180, 520, 0, 0.06, 0.5],
    ['sine', 0.06, 165, 165, 0.05, 0.12, 1.5],
    ['sine', 0.04, 247, 247, 0.1, 0.12, 1.5],
  ],
  gate: [
    ['noise', 0.22, 95, 80, 0, 0.1, 1.1],
    ['triangle', 0.05, 232, 226, 0.02, 0.002, 0.2],
    ['triangle', 0.05, 251, 246, 0.24, 0.002, 0.2],
    ['triangle', 0.05, 224, 219, 0.46, 0.002, 0.2],
    ['triangle', 0.06, 172, 164, 0.72, 0.002, 0.4],
  ],
  crack: [
    ['noise', 0.3, 520, 130, 0, 0.002, 0.34],
    ['sine', 0.1, 110, 52, 0, 0.002, 0.25],
    ['noise', 0.12, 900, 500, 0.12, 0.002, 0.05, 2],
    ['noise', 0.1, 760, 420, 0.21, 0.002, 0.06, 2],
  ],
  tear: [
    ['noise', 0.18, 1000, 420, 0, 0.01, 0.24, 1.6],
    ['noise', 0.12, 1500, 800, 0.05, 0.002, 0.04, 3],
    ['noise', 0.12, 1300, 700, 0.12, 0.002, 0.04, 3],
  ],
  rotten: [
    ['triangle', 0.09, 150, 88, 0, 0.004, 0.14],
    ['noise', 0.16, 640, 210, 0.03, 0.002, 0.13],
  ],
  splash: [
    ['noise', 0.18, 760, 280, 0, 0.004, 0.2],
    ['sine', 0.03, 480, 820, 0.09, 0.004, 0.05],
    ['sine', 0.025, 610, 940, 0.17, 0.004, 0.05],
  ],
  pop: [
    ['sine', 0.09, 210, 430, 0, 0.003, 0.06],
    ['noise', 0.08, 800, 400, 0.02, 0.002, 0.07],
  ],
  warn: [
    ['triangle', 0.1, 92, 68, 0, 0.05, 0.36],
    ['noise', 0.14, 170, 120, 0, 0.05, 0.32, 2],
  ],
  dive: [
    ['noise', 0.18, 1100, 380, 0, 0.05, 0.3],
    ['sine', 0.05, 380, 170, 0, 0.03, 0.32],
  ],
  spit: [
    ['noise', 0.16, 520, 190, 0, 0.004, 0.11],
    ['sine', 0.08, 270, 120, 0, 0.004, 0.12],
  ],
  slam: [
    ['sine', 0.2, 92, 36, 0, 0.002, 0.42],
    ['noise', 0.3, 230, 75, 0, 0.002, 0.34],
  ],
  wave: [['noise', 0.22, 240, 640, 0, 0.18, 0.45]],
  rumble: [
    ['noise', 0.32, 78, 60, 0, 0.15, 1.2],
    ['sine', 0.1, 46, 38, 0, 0.1, 1.1],
  ],
  stun: [
    ['triangle', 0.06, 330, 150, 0, 0.004, 0.5],
    ['triangle', 0.05, 247, 118, 0.1, 0.004, 0.5],
    ['noise', 0.14, 420, 160, 0, 0.004, 0.2],
  ],
  // the great lamp takes the flame
  keeper: [
    ['noise', 0.24, 120, 480, 0, 0.8, 1.6],
    ['sine', 0.06, 110, 110, 0, 0.8, 4.5],
    ['sine', 0.05, 165, 165, 0.4, 0.9, 4.5],
    ['sine', 0.045, 220, 220, 0.8, 1, 4.5],
    ['sine', 0.035, 330, 330, 1.3, 1, 4.2],
    ['sine', 0.02, 494, 494, 1.9, 1.2, 4],
  ],
  // far away first, then everywhere
  tide: [
    ['noise', 0.34, 90, 420, 0, 4, 5],
    ['noise', 0.16, 500, 900, 2, 3, 4],
    ['sine', 0.06, 55, 55, 0, 3, 6],
  ],
  select: [['sine', 0.05, 392, 370, 0, 0.004, 0.07]],
} satisfies Record<string, Layer[]>;

export type SoundName = keyof typeof SOUNDS;

/** More at once than this only makes noise. */
const AT_ONCE = 8;
/** seconds in which the same sound is not started again */
const APART = 0.035;
/** seconds one mood takes to give way to the next */
const FADE = 4;

export class Sound {
  #win?: Win;
  #on = false;
  #hushed = false;
  #area: 0 | 1 | 2 | null = null;
  #ctx?: AudioContext;
  #out?: AudioNode;
  #noise?: AudioBuffer;
  #mood?: { gain: GainNode; nodes: AudioScheduledSourceNode[] };
  #timer = 0;
  /** when the sounds that can be heard now are over */
  #ends: number[] = [];
  #last: Partial<Record<SoundName, number>> = {};

  get on(): boolean {
    return this.#on;
  }
  set on(on: boolean) {
    this.#on = on;
    if (on) this.#open();
    else this.#shut();
  }

  /** The window the game is in now. A context belongs to its window, so there is a new one after a move. */
  attach(win: Win): void {
    if (win === this.#win) return;
    this.#shut();
    this.#win = win;
    this.#open();
  }

  /** `pan`: -1 left, 1 right */
  play(name: SoundName, pan = 0): void {
    const ctx = this.#open();
    if (!ctx || this.#hushed) return;
    const now = ctx.currentTime;
    this.#ends = this.#ends.filter((t) => t > now);
    if (this.#ends.length >= AT_ONCE || now - (this.#last[name] ?? -1) < APART) return;
    this.#last[name] = now;
    const place = ctx.createStereoPanner();
    place.pan.value = Math.max(-0.7, Math.min(pan, 0.7));
    place.connect(this.#out!);
    // never twice quite the same
    const pitch = 0.96 + Math.random() * 0.08;
    this.#ends.push(
      Math.max(...SOUNDS[name].map((layer) => this.#layer(ctx, place, layer as Layer, pitch))),
    );
  }

  /** The air of an area, very quiet; null is silence. */
  mood(area: 0 | 1 | 2 | null): void {
    if (area === this.#area) return;
    this.#area = area;
    if (this.#open()) this.#air();
  }

  hush(paused: boolean): void {
    this.#hushed = paused;
    const win = this.#win;
    if (paused) {
      win?.clearTimeout(this.#timer);
      void this.#ctx?.suspend().catch(() => {});
    } else if (this.#open()) this.#wait();
  }

  close(): void {
    this.#on = false;
    this.#area = null;
    this.#shut();
  }

  /** The context, if there may be one now. Browsers only allow it after a key or a click. */
  #open(): AudioContext | undefined {
    const win = this.#win;
    if (!this.#on || !win) return undefined;
    if (!this.#ctx) {
      if (this.#hushed || win.navigator.userActivation?.hasBeenActive === false) return undefined;
      const ctx = (this.#ctx = new win.AudioContext());
      const soft = new win.BiquadFilterNode(ctx, { type: 'lowpass', frequency: 3200, Q: 0.4 });
      const limit = new win.DynamicsCompressorNode(ctx, {
        threshold: -14,
        ratio: 12,
        attack: 0.002,
        release: 0.2,
      });
      soft.connect(limit).connect(ctx.destination);
      // a little of the room around it: noise that fades in a second and a half
      const echo = new win.ConvolverNode(ctx, { buffer: noise(ctx, 1.5, (t) => (1 - t) ** 4) });
      soft
        .connect(echo)
        .connect(new win.GainNode(ctx, { gain: 0.25 }))
        .connect(limit);
      this.#out = soft;
      this.#noise = noise(ctx, 5, () => 1);
      this.#air();
    }
    if (!this.#hushed && this.#ctx.state !== 'running') void this.#ctx.resume().catch(() => {});
    return this.#ctx;
  }

  #shut(): void {
    this.#win?.clearTimeout(this.#timer);
    void this.#ctx?.close().catch(() => {});
    this.#ctx = this.#out = this.#noise = this.#mood = undefined;
    this.#ends = [];
    this.#last = {};
  }

  /** Starts one layer and says when it is over. */
  #layer(
    ctx: AudioContext,
    to: AudioNode,
    [kind, gain, from, end, at, rise, fall, q = 0.8]: Layer,
    pitch = 1,
  ): number {
    const start = ctx.currentTime + at;
    const stop = start + rise + fall;
    const loud = ctx.createGain();
    loud.gain.setValueAtTime(0, start);
    loud.gain.linearRampToValueAtTime(gain, start + rise);
    loud.gain.exponentialRampToValueAtTime(0.0001, stop);
    loud.connect(to);
    const glide = (hz: AudioParam) => {
      hz.setValueAtTime(from * pitch, start);
      hz.exponentialRampToValueAtTime(end * pitch, stop);
    };
    let source: AudioScheduledSourceNode;
    if (kind === 'noise') {
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.Q.value = q;
      glide(band.frequency);
      const buffer = ctx.createBufferSource();
      buffer.buffer = this.#noise!;
      buffer.loop = true;
      buffer.connect(band).connect(loud);
      buffer.start(start, Math.random() * 4);
      source = buffer;
    } else {
      const tone = ctx.createOscillator();
      tone.type = kind;
      glide(tone.frequency);
      tone.connect(loud);
      tone.start(start);
      source = tone;
    }
    source.stop(stop + 0.02);
    return stop;
  }

  /** The air of the area: noise and low tones that swell in times which never fit together, and now and then something. */
  #air(): void {
    const ctx = this.#ctx!;
    const now = ctx.currentTime;
    const old = this.#mood;
    if (old) {
      old.gain.gain.cancelScheduledValues(now);
      old.gain.gain.setValueAtTime(old.gain.gain.value, now);
      old.gain.gain.linearRampToValueAtTime(0, now + FADE);
      for (const node of old.nodes) node.stop(now + FADE);
      this.#mood = undefined;
    }
    this.#win!.clearTimeout(this.#timer);
    if (this.#area === null) return;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + FADE);
    gain.connect(this.#out!);
    const nodes: AudioScheduledSourceNode[] = [];
    const run = <N extends AudioScheduledSourceNode>(node: N) => (
      node.start(),
      nodes.push(node),
      node
    );
    /** moves a value up and down by `by`, once in `seconds` */
    const sway = (param: AudioParam, by: number, seconds: number) => {
      const slow = ctx.createOscillator();
      slow.frequency.value = 1 / seconds;
      const depth = ctx.createGain();
      depth.gain.value = by;
      slow.connect(depth).connect(param);
      run(slow);
    };
    for (const [kind, loud, hz, q, swell, drift] of AIR[this.#area]) {
      const level = ctx.createGain();
      level.gain.value = loud;
      sway(level.gain, loud * 0.6, swell);
      level.connect(gain);
      if (kind === 'noise') {
        const band = ctx.createBiquadFilter();
        band.type = 'bandpass';
        band.frequency.value = hz;
        band.Q.value = q;
        sway(band.frequency, hz * 0.25, drift);
        const wind = ctx.createBufferSource();
        wind.buffer = this.#noise!;
        wind.loop = true;
        wind.connect(band).connect(level);
        run(wind);
      } else {
        const tone = ctx.createOscillator();
        tone.type = kind;
        tone.frequency.value = hz;
        sway(tone.frequency, hz * 0.004, drift);
        tone.connect(level);
        run(tone);
      }
    }
    this.#mood = { gain, nodes };
    this.#wait();
  }

  /** One of the rare sounds of the area, after a while, and again. */
  #wait(): void {
    const win = this.#win!;
    win.clearTimeout(this.#timer);
    if (this.#area === null || this.#hushed) return;
    this.#timer = win.setTimeout(
      () => {
        const [ctx, mood, area] = [this.#ctx, this.#mood, this.#area];
        if (!ctx || !mood || area === null) return;
        const sounds = RARE[area];
        const place = ctx.createStereoPanner();
        place.pan.value = Math.random() * 1.2 - 0.6;
        place.connect(mood.gain);
        const pitch = 0.85 + Math.random() * 0.3;
        for (const layer of sounds[Math.floor(Math.random() * sounds.length)])
          this.#layer(ctx, place, layer, pitch);
        this.#wait();
      },
      5000 + Math.random() * 11000,
    );
  }
}

/** Noise in a buffer, shaped by `loud` over its length from 0 to 1. */
function noise(ctx: BaseAudioContext, seconds: number, loud: (t: number) => number): AudioBuffer {
  const length = Math.round(seconds * ctx.sampleRate);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * loud(i / length);
  return buffer;
}

/** What is always there: kind, loudness, Hz, how narrow, and the seconds of its swelling and of its drifting. */
const AIR: Record<
  0 | 1 | 2,
  [kind: Kind, gain: number, hz: number, q: number, swell: number, drift: number][]
> = {
  // wind over empty masts, and water that is far away
  0: [
    ['noise', 0.05, 340, 0.8, 17, 29],
    ['noise', 0.03, 610, 14, 23, 19],
    ['noise', 0.06, 110, 0.7, 11, 41],
  ],
  // still air between the stalks
  1: [
    ['noise', 0.05, 130, 0.7, 19, 37],
    ['noise', 0.012, 480, 3, 31, 23],
  ],
  // a hum below everything
  2: [
    ['sine', 0.035, 55, 0, 29, 43],
    ['sine', 0.02, 82.8, 0, 23, 31],
    ['noise', 0.05, 80, 0.8, 37, 47],
  ],
};

/** What is heard now and then. */
const RARE: Record<0 | 1 | 2, Layer[][]> = {
  0: [
    // rigging against a mast
    [
      ['triangle', 0.012, 700, 694, 0, 0.002, 0.3],
      ['triangle', 0.008, 712, 706, 0.34, 0.002, 0.3],
    ],
    // a gust
    [['noise', 0.09, 300, 620, 0, 2.2, 3, 1.4]],
    // wood
    [['triangle', 0.016, 96, 84, 0, 0.3, 0.6]],
  ],
  1: [
    // a stalk leans over
    [
      ['triangle', 0.022, 74, 92, 0, 0.7, 0.9],
      ['noise', 0.04, 260, 340, 0.1, 0.6, 0.8, 6],
    ],
    // drips
    [['sine', 0.022, 520, 780, 0, 0.003, 0.07]],
    [
      ['sine', 0.02, 610, 880, 0, 0.003, 0.06],
      ['sine', 0.012, 590, 850, 0.42, 0.003, 0.06],
    ],
  ],
  2: [
    // one far tone
    [['sine', 0.022, 220, 219, 0, 2, 5]],
    [['sine', 0.02, 262, 261, 0, 2, 5]],
    [
      ['sine', 0.016, 330, 329, 0, 2, 5],
      ['sine', 0.012, 165, 165, 1, 2, 5],
    ],
  ],
};
