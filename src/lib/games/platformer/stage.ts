// Shows a world: the ground in pieces, a handful of elements that only change `transform`, a camera, light and small sparks.
// It never changes the world and knows nothing of keys, sound or saves.

import { GLOW, PARTICLES, SPRITES, spriteClass, spriteCss, type SpriteName } from './art';
import { arc } from './engine';
import {
  BACKDROPS,
  CHUNK_H,
  CHUNK_W,
  paintChunk,
  type Layer,
  type Mist,
  type Strip,
} from './paint';
import type { Body, Foe, Happening, World } from './state';
import { T, TILE, type Room } from './world';

const PIECE_W = CHUNK_W * TILE;
const PIECE_H = CHUNK_H * TILE;
/** pixels of the game a view is wide at best, and at least */
const WIDE = 320;
const NARROW = 200;
const LOW = 150;
const HIGH = 300;
const SPARKS = 40;

const CSS = `
.tle{position:absolute;inset:0;overflow:hidden;background:#05070c;contain:strict}
.tle div,.tle i{position:absolute}
.tle i{inset:0}
.tle .tle-room,.tle .tle-strip,.tle .tle-dark,.tle .tle-glow{left:0;top:0;will-change:transform}
.tle .tle-things,.tle .tle-things>*{left:0;top:0}
.tle .tle-light{width:104px;height:104px;background:radial-gradient(closest-side,${GLOW}38,${GLOW}12 50%,${GLOW}00)}
.tle .tle-hit{filter:brightness(2.4)}
.tle .tle-spark{width:1px;height:1px;opacity:0}
.tle .tle-veil{inset:0;background:#020306;opacity:0}
`;

interface Mote {
  el: HTMLElement;
  x: number;
  y: number;
  vx: number;
  vy: number;
  pull: number;
  /** seconds left, and in all */
  t: number;
  of: number;
}

/** An element, and what it shows now, so that nothing is written twice. */
interface Actor {
  el: HTMLElement;
  look: string;
  at: string;
  seen: string;
}

type Far = { el: HTMLElement; y: number; s: Strip | Mist };

const BURSTS: Partial<
  Record<Happening['what'], [of: keyof typeof PARTICLES, count: number, speed: number]>
> = {
  jump: ['dust', 3, 30],
  land: ['dust', 5, 40],
  walljump: ['dust', 4, 45],
  squall: ['salt', 8, 60],
  hit: ['spark', 7, 90],
  clang: ['spark', 4, 70],
  felled: ['salt', 12, 90],
  hurt: ['oil', 9, 90],
  out: ['oil', 18, 70],
  float: ['brine', 9, 60],
  letter: ['brine', 6, 50],
  flask: ['oil', 12, 60],
  hooks: ['spark', 14, 70],
  squallfound: ['salt', 16, 80],
  drop: ['oil', 5, 50],
  moor: ['spark', 9, 50],
  beacon: ['spark', 14, 80],
  gate: ['dust', 10, 60],
  crack: ['salt', 16, 90],
  tear: ['salt', 12, 80],
  rotten: ['dust', 6, 40],
  splash: ['brine', 5, 50],
  pop: ['brine', 6, 60],
  slam: ['dust', 10, 80],
  rumble: ['dust', 12, 80],
  keeper: ['spark', 24, 110],
};
/** What makes the ground shake, and by how many pixels. */
const SHAKES: Partial<Record<Happening['what'], number>> = {
  slam: 3,
  rumble: 4,
  crack: 3,
  gate: 2,
  hurt: 2,
  keeper: 4,
};

export class Stage {
  #root: HTMLElement;
  #box: HTMLElement;
  #far: HTMLElement;
  #room: HTMLElement;
  #back: HTMLElement;
  #things: HTMLElement;
  #front: HTMLElement;
  #mist: HTMLElement;
  #dark: HTMLElement;
  #glow: HTMLElement;
  #veil: HTMLElement;
  /** device pixels per pixel of the game, and CSS pixels */
  #k = 1;
  #s = 1;
  #dpr = 0;
  #w = 0;
  #h = 0;
  #shown?: Room;
  #tiles?: Uint8Array;
  #pieces = new Map<string, HTMLElement[]>();
  #strips: Far[] = [];
  #actors = new Map<object | string, Actor>();
  #tileActors: { i: number; el: HTMLElement }[] = [];
  #glim!: Actor;
  #flare!: Actor;
  #motes: Mote[] = [];
  #next = 0;
  #camX = 0;
  #camY = 0;
  #ahead = 0;
  #shake = 0;
  #time = 0;
  #still = 0;
  #landed = 0;

  constructor(
    box: HTMLElement,
    /** less movement: no shaking, no blinking, few sparks */
    public calm = false,
  ) {
    this.#box = box;
    const doc = box.ownerDocument;
    const make = (name: string, into: HTMLElement) => {
      const el = doc.createElement('div');
      el.className = name;
      into.append(el);
      return el;
    };
    this.#root = make('tle', box);
    this.#root.setAttribute('aria-hidden', 'true');
    const style = doc.createElement('style');
    style.textContent = CSS + spriteCss();
    this.#root.append(style);
    this.#far = make('', this.#root);
    this.#far.style.inset = '0';
    this.#room = make('tle-room', this.#root);
    this.#back = make('', this.#room);
    this.#things = make('tle-things', this.#room);
    this.#front = make('', this.#room);
    this.#mist = make('', this.#root);
    this.#mist.style.inset = '0';
    this.#dark = make('tle-dark', this.#root);
    this.#glow = make('tle-glow', this.#root);
    this.#veil = make('tle-veil', this.#root);
  }

  destroy(): void {
    this.#root.remove();
  }

  /** Fits the picture to its box. Everything painted is made anew when the size of a pixel changes. */
  #fit(): boolean {
    const dpr = this.#box.ownerDocument.defaultView?.devicePixelRatio || 1;
    const [cw, ch] = [this.#box.clientWidth, this.#box.clientHeight];
    if (!cw || !ch) return false;
    const [w, h] = [cw * dpr, ch * dpr];
    if (w === this.#w && h === this.#h && dpr === this.#dpr) return true;
    let k = Math.max(1, Math.round(w / WIDE));
    while (h / k > HIGH && w / (k + 1) >= NARROW) k++;
    while (k > 1 && (w / k < NARROW || h / k < LOW)) k--;
    [this.#w, this.#h] = [w, h];
    if (k !== this.#k || dpr !== this.#dpr) this.#shown = undefined;
    [this.#k, this.#dpr, this.#s] = [k, dpr, k / dpr];
    this.#things.style.zoom = String(this.#s);
    if (this.#shown) this.#scenery(this.#shown);
    return true;
  }

  #paint(layers: Layer[], into: HTMLElement): void {
    for (const { colour, path } of layers) {
      const el = into.ownerDocument.createElement('i');
      el.style.background = colour;
      el.style.clipPath = `path('${path}')`;
      into.append(el);
    }
  }

  #size(el: HTMLElement, x: number, y: number, w: number, h: number): void {
    const s = this.#s;
    el.style.cssText = `left:${x * s}px;top:${y * s}px;width:${w * s}px;height:${h * s}px`;
  }

  /** The far places, the darkness and the light, for this size of the view. */
  #scenery(room: Room): void {
    const drop = BACKDROPS[room.area];
    const doc = this.#root.ownerDocument;
    const [vw, vh] = [this.#w / this.#k, this.#h / this.#k];
    this.#far.replaceChildren();
    this.#mist.replaceChildren();
    this.#far.style.background = drop.sky;
    this.#strips = [];
    for (const [all, into] of [
      [drop.strips, this.#far],
      [drop.mist, this.#mist],
    ] as const)
      for (const s of all) {
        const el = doc.createElement('div');
        el.className = 'tle-strip';
        const n = Math.ceil(vw / s.w) + 1;
        const layers = 'layers' in s ? s.layers(this.#s) : [];
        for (let i = 0; i < n; i++) {
          const one = doc.createElement('div');
          this.#size(one, i * s.w, 0, s.w, s.h);
          if ('css' in s) one.style.background = s.css;
          this.#paint(layers, one);
          el.append(one);
        }
        if ('below' in s) {
          const below = doc.createElement('div');
          this.#size(below, 0, s.h, n * s.w, vh);
          below.style.background = s.below;
          el.append(below);
        }
        into.append(el);
        this.#strips.push({ el, y: vh - s.bottom - s.h, s });
      }
    // twice as big as the view, so its middle can be anywhere
    this.#size(this.#dark, 0, 0, vw * 2, vh * 2);
    const deep = Math.round(drop.dark * 255).toString(16);
    this.#dark.style.background = `radial-gradient(circle ${150 * this.#s}px,${drop.darkColour}00 25%,${drop.darkColour}${deep})`;
    this.#size(this.#glow, 0, 0, 150, 150);
    this.#glow.style.background = `radial-gradient(closest-side,${GLOW}38,${GLOW}14 45%,${GLOW}00)`;
  }

  #actor(name: SpriteName, frame: string): Actor {
    const el = this.#root.ownerDocument.createElement('div');
    this.#things.append(el);
    const actor = { el, look: '', at: '', seen: '' };
    this.#look(actor, name, frame);
    return actor;
  }

  #look(a: Actor, name: SpriteName, frame: string, more = ''): void {
    const look = spriteClass(name, frame) + more;
    if (look !== a.look) a.el.className = a.look = look;
  }

  /** Whole device pixels, or the pictures would shimmer. */
  #move(a: Actor, x: number, y: number, more = ''): void {
    const k = this.#k;
    const at = `translate(${Math.round(x * k) / k}px,${Math.round(y * k) / k}px)${more}`;
    if (at !== a.at) a.el.style.transform = a.at = at;
  }

  #opacity(a: Actor, seen: string): void {
    if (seen !== a.seen) a.el.style.opacity = a.seen = seen;
  }

  /** Everything new for a room that was just entered. */
  #enter(w: World): void {
    const { room } = w;
    this.#shown = room;
    this.#tiles = undefined;
    this.#pieces.clear();
    this.#actors.clear();
    this.#back.replaceChildren();
    this.#front.replaceChildren();
    this.#things.replaceChildren();
    this.#motes = [];
    this.#scenery(room);

    this.#tileActors = [];
    const doc = this.#root.ownerDocument;
    room.tiles.forEach((t, i) => {
      const look =
        t === T.CRACK
          ? spriteClass('crack', String(room.area))
          : t === T.NET
            ? spriteClass('net', '0')
            : t === T.GATE
              ? spriteClass('gate', '0')
              : t === T.ROTTEN
                ? spriteClass('rotten', 'whole')
                : '';
      if (!look) return;
      const el = doc.createElement('div');
      el.className = look;
      el.style.transform = `translate(${(i % room.w) * TILE}px,${Math.floor(i / room.w) * TILE}px)`;
      this.#things.append(el);
      this.#tileActors.push({ i, el });
    });
    for (const t of room.things)
      if (t.kind === 'mooring' || t.kind === 'beacon') {
        const el = doc.createElement('div');
        el.className = 'tle-light';
        el.style.transform = `translate(${t.x * TILE + 8 - 52}px,${t.y * TILE - (t.kind === 'beacon' ? 6 : 0) - 52}px)`;
        this.#things.append(el);
        this.#actors.set(`${t.id} light`, { el, look: '', at: '', seen: '' });
      }
    for (const t of room.things)
      this.#actors.set(t.id, this.#actor(t.kind, SPRITES[t.kind].frames[0]));
    this.#glim = this.#actor('glim', 'idle0');
    this.#flare = this.#actor('flare', '0');
    for (let n = 0; n < SPARKS; n++) {
      const el = doc.createElement('div');
      el.className = 'tle-spark';
      this.#things.append(el);
      this.#motes.push({ el, x: 0, y: 0, vx: 0, vy: 0, pull: 0, t: 0, of: 1 });
    }
  }

  /** Paints the pieces of ground in view at once, and those around it one in each frame. */
  #ground(room: Room, vw: number, vh: number): void {
    const [x0, y0] = [Math.floor(this.#camX / PIECE_W), Math.floor(this.#camY / PIECE_H)];
    const [x1, y1] = [
      Math.floor((this.#camX + vw) / PIECE_W),
      Math.floor((this.#camY + vh) / PIECE_H),
    ];
    let spare = 1;
    for (const rim of [0, 1])
      for (let cy = y0 - rim; cy <= y1 + rim; cy++)
        for (let cx = x0 - rim; cx <= x1 + rim; cx++) {
          const key = `${cx} ${cy}`;
          // beyond the border goes what the border shows, as far as a view that is bigger than the room needs it
          const outside = cx * CHUNK_W >= room.w || cy * CHUNK_H >= room.h || cx < 0 || cy < 0;
          if (this.#pieces.has(key) || (rim && (!spare-- || outside))) continue;
          const painted = paintChunk(room, cx, cy, this.#s);
          const both = [this.#back, this.#front].map((into, i) => {
            const el = this.#root.ownerDocument.createElement('div');
            this.#size(el, cx * PIECE_W, cy * PIECE_H, PIECE_W, PIECE_H);
            this.#paint(i ? painted.front : painted.back, el);
            into.append(el);
            return el;
          });
          this.#pieces.set(key, both);
        }
  }

  /** `alpha`: how far it is from the last step to the next, 0 to 1. `dt`: seconds since the last picture. */
  draw(w: World, alpha: number, dt: number): void {
    if (!this.#fit()) return;
    const g = w.glim;
    const { room } = w;
    const fresh = this.#shown !== room;
    if (fresh) this.#enter(w);
    this.#time += dt;
    const beat = (perSecond: number, frames: number) => Math.floor(this.#time * perSecond) % frames;
    const between = (b: { x: number; y: number; px: number; py: number }) => [
      b.px + (b.x - b.px) * alpha,
      b.py + (b.y - b.py) * alpha,
    ];

    if (w.tiles !== this.#tiles) {
      this.#tiles = w.tiles;
      for (const { i, el } of this.#tileActors) el.style.display = w.tiles[i] ? '' : 'none';
    }
    for (const r of w.rotten) {
      const shaking = r.t > 0 && r.t < 28;
      for (const { i, el } of this.#tileActors)
        if (r.tiles.includes(i)) {
          const look = spriteClass('rotten', shaking ? 'shake' : 'whole');
          if (el.className !== look) el.className = look;
        }
    }

    // things
    room.things.forEach((t, n) => {
      const a = this.#actors.get(t.id)!;
      const taken = !!(w.taken & (1 << n));
      const { w: sw, h: sh, frames } = SPRITES[t.kind];
      const lit = t.kind === 'mooring' ? w.progress.mooring === room.id : taken;
      if (t.kind === 'mooring' || t.kind === 'beacon') {
        this.#look(a, t.kind, lit ? 'on' : 'off');
        this.#opacity(
          this.#actors.get(`${t.id} light`)!,
          lit ? (this.calm ? '1' : String(0.88 + beat(6, 3) * 0.06)) : '0',
        );
      } else {
        this.#look(a, t.kind, frames[beat(4, frames.length)]);
        this.#opacity(a, taken ? '0' : '1');
      }
      const still = this.calm || t.kind === 'mooring' || t.kind === 'beacon' || t.kind === 'letter';
      this.#move(
        a,
        t.x * TILE + (TILE - sw) / 2,
        (t.y + 1) * TILE - sh - (still ? 0 : 2 + Math.round(Math.sin(this.#time * 2.4 + n))),
      );
    });

    // what moves by itself; those that are gone lose their element
    const live = new Set<object | string>();
    const get = (key: object | string, name: SpriteName, frame: string) => {
      live.add(key);
      let a = this.#actors.get(key);
      if (!a) this.#actors.set(key, (a = this.#actor(name, frame)));
      return a;
    };
    w.lifts.forEach((l, i) => {
      const [x, y] = between(l);
      this.#move(get(`lift ${i}`, 'lift', '0'), x, y);
    });
    for (const f of w.foes)
      this.#foe(get(f, f.kind, SPRITES[f.kind].frames[0]), f, between(f), w.tick);
    for (const s of w.shots) {
      const a = get(s, s.kind, '0');
      const { w: sw, h: sh, frames } = SPRITES[s.kind];
      this.#look(a, s.kind, frames[beat(9, frames.length)]);
      const [x, y] = between(s);
      const loose = s.kind === 'stone' && !s.pull && !this.calm ? beat(20, 2) : 0;
      this.#move(a, x + (s.w - sw) / 2 + loose, y + s.h - sh, s.vx < 0 ? ' scaleX(-1)' : '');
    }
    for (const [key, a] of this.#actors)
      if ((typeof key === 'object' || key.startsWith('lift')) && !live.has(key)) {
        a.el.remove();
        this.#actors.delete(key);
      }

    const [gx, gy] = between(g);
    this.#lamp(w, gx, gy, beat, dt);
    this.#view(w, gx, gy, dt, fresh);
    this.#sparks(dt);

    const half = w.veilOf / 2;
    const veil = w.veil ? Math.min(1, 1.25 * (1 - Math.abs(w.veil - alpha - half) / half)) : 0;
    this.#veil.style.opacity = veil > 0 ? veil.toFixed(2) : '0';
  }

  /** Glim itself, in the picture that fits what it does. */
  #lamp(
    w: World,
    x: number,
    y: number,
    beat: (perSecond: number, frames: number) => number,
    dt: number,
  ): void {
    const g = w.glim;
    const idle = g.ground && Math.abs(g.vx) < 8;
    this.#still = idle && !g.swing ? this.#still + dt : 0;
    this.#landed = Math.max(0, this.#landed - dt);
    let frame = `idle${beat(5, 4)}`;
    if (w.then === 'moor') frame = 'out';
    else if (g.stun || w.then === 'back') frame = 'hurt';
    else if (g.gust) frame = `squall${beat(16, 2)}`;
    else if (g.swing > 9) frame = g.swing > 14 ? 'flare0' : 'flare1';
    else if (g.sliding) frame = 'slide';
    else if (!g.ground) frame = g.vy < 0 ? 'jump' : 'fall';
    else if (!idle) frame = `run${((Math.floor(x / 8) % 6) + 6) % 6}`;
    else if (this.#landed) frame = 'land';
    else if (this.#still > 12) frame = 'rest';
    this.#look(this.#glim, 'glim', frame);
    const flip = g.face < 0 ? ' scaleX(-1)' : '';
    this.#move(this.#glim, x + (g.w - SPRITES.glim.w) / 2, y + g.h - SPRITES.glim.h, flip);
    this.#opacity(
      this.#glim,
      g.hurt && !g.stun ? (this.calm ? '0.6' : beat(12, 2) ? '0.35' : '1') : '1',
    );

    const box = w.then ? undefined : arc(g);
    this.#opacity(this.#flare, box ? '1' : '0');
    if (box) {
      this.#look(this.#flare, 'flare', g.swing > 14 ? '0' : g.swing > 11 ? '1' : '2');
      this.#move(this.#flare, g.face > 0 ? x + g.w - 4 : x - SPRITES.flare.w + 4, y - 4, flip);
    }
  }

  #foe(a: Actor, f: Foe, [x, y]: number[], tick: number): void {
    const two = (tick >> 3) & 1;
    const s = f.state;
    let frame: string = s;
    let jitter = 0;
    switch (f.kind) {
      case 'potcrab':
        frame = s === 'walk' ? `walk${two}` : s === 'rush' ? `rush${(tick >> 2) & 1}` : s;
        break;
      case 'gull':
        frame = s === 'fly' || s === 'back' ? `fly${(tick >> 3) % 3}` : s;
        break;
      case 'ghostnet':
        if (s === 'shake') jitter = (tick >> 1) & 1;
        frame = s === 'fall' || s === 'heap' ? s : 'hang';
        break;
      case 'lure':
        if (s === 'drift') frame = `drift${(tick >> 4) & 1}`;
        break;
      case 'ironback':
        frame =
          s === 'walk' ? `walk${(tick >> 4) & 1}` : s === 'raise' || s === 'slam' ? s : 'walk0';
        break;
      case 'keeper':
        if (s === 'wake') jitter = (tick >> 1) & 1;
        if (s === 'sleep') frame = 'crouch';
        else if (s === 'wake' || s === 'rest') frame = 'stand0';
        else if (s === 'stand') frame = `stand${(tick >> 4) & 1}`;
        else if (s === 'rush') frame = `rush${(tick >> 2) & 1}`;
    }
    this.#look(a, f.kind, frame, f.flash > 9 ? ' tle-hit' : '');
    const { w: sw, h: sh } = SPRITES[f.kind];
    if (f.turn && f.kind === 'barnacle') {
      const [tx, ty] = [Math.floor((x + f.w / 2) / TILE), Math.floor((y + f.h / 2) / TILE)];
      return this.#move(a, tx * TILE, ty * TILE, ` rotate(${f.turn === 3 ? -90 : f.turn * 90}deg)`);
    }
    const top = f.kind === 'ghostnet' && frame === 'hang';
    this.#move(
      a,
      x + (f.w - sw) / 2 + (this.calm ? 0 : jitter),
      top ? y : y + f.h - sh,
      f.face < 0 ? ' scaleX(-1)' : '',
    );
  }

  #view(w: World, gx: number, gy: number, dt: number, fresh: boolean): void {
    const { room, glim: g } = w;
    const k = this.#k;
    const [vw, vh] = [this.#w / k, this.#h / k];
    const [rw, rh] = [room.w * TILE, room.h * TILE];
    // a little ahead of where Glim looks, and softly; a room that is smaller than the view sits in its middle
    this.#ahead = fresh
      ? g.face * 22
      : this.#ahead + (g.face * 22 - this.#ahead) * Math.min(1, dt * 2.2);
    const fit = (at: number, view: number, whole: number) =>
      whole <= view ? (whole - view) / 2 : Math.max(0, Math.min(whole - view, at));
    const toX = fit(gx + 5 + this.#ahead - vw / 2, vw, rw);
    const toY = fit(gy + 7 - vh * 0.58, vh, rh);
    // it follows a fall as fast as Glim falls, so the ground is always in view
    const far = Math.abs(toY - this.#camY);
    this.#camX = fresh ? toX : this.#camX + (toX - this.#camX) * Math.min(1, dt * 12);
    this.#camY = fresh
      ? toY
      : this.#camY + (toY - this.#camY) * Math.min(1, dt * (far > 24 ? 12 : 6));
    this.#ground(room, vw, vh);

    this.#shake = Math.max(0, this.#shake - dt * 14);
    const shake = this.calm ? 0 : Math.round(Math.sin(this.#time * 70) * this.#shake);
    const px = (v: number) => Math.round(v * k) / this.#dpr;
    const [cx, cy] = [this.#camX, this.#camY - shake];
    this.#room.style.transform = `translate(${px(-cx)}px,${px(-cy)}px)`;
    for (const { el, y, s } of this.#strips) {
      const way = cx * s.far + (this.calm ? 0 : this.#time * s.drift);
      el.style.transform = `translate(${px(-(((way % s.w) + s.w) % s.w))}px,${px(y + Math.max(0, rh - vh - cy) * s.far)}px)`;
    }
    const [lx, ly] = [gx + 5 - cx, gy + 6 - cy];
    this.#dark.style.transform = `translate(${px(lx - vw)}px,${px(ly - vh)}px)`;
    // the fewer flames, the smaller the light
    const size = (0.7 + (0.3 * g.health) / g.max) * (w.then === 'moor' ? w.veil / w.veilOf : 1);
    this.#glow.style.transform = `translate(${px(lx - 75)}px,${px(ly - 75)}px) scale(${size.toFixed(2)})`;
  }

  /** Where Glim is in the box, and how big a pixel of the game is there, in CSS pixels. */
  where(w: World): { x: number; y: number; unit: number } {
    const s = this.#s;
    return {
      x: (w.glim.x + w.glim.w / 2 - this.#camX) * s,
      y: (w.glim.y + w.glim.h / 2 - this.#camY) * s,
      unit: s,
    };
  }

  /** What has happened in a step. Call it before draw(). */
  happen(events: Happening[], glim: Body): void {
    for (const e of events) {
      if (e.what === 'land') this.#landed = 0.09;
      this.#shake = Math.max(this.#shake, SHAKES[e.what] ?? 0);
      const burst = BURSTS[e.what];
      if (!burst || !this.#motes.length) continue;
      const [of, count, speed] = burst;
      const colours = PARTICLES[of];
      for (let n = 0; n < (this.calm ? Math.ceil(count / 3) : count); n++) {
        const m = this.#motes[(this.#next = (this.#next + 1) % SPARKS)];
        const turn = Math.random() * Math.PI * 2;
        const fast = speed * (0.4 + Math.random() * 0.8);
        // dust stays on the ground, everything else flies about
        m.x = e.x + (Math.random() - 0.5) * (of === 'dust' ? glim.w : 4);
        m.y = e.y - (of === 'dust' ? 1 : 0);
        m.vx = Math.cos(turn) * fast;
        m.vy = of === 'dust' ? -Math.random() * fast * 0.5 : Math.sin(turn) * fast - 20;
        m.pull = of === 'dust' ? -10 : 180;
        m.t = m.of = 0.25 + Math.random() * 0.4;
        const size = 1 + Math.floor(Math.random() * 2);
        m.el.style.cssText = `width:${size}px;height:${size}px;background:${colours[n % colours.length]}`;
      }
    }
  }

  #sparks(dt: number): void {
    const k = this.#k;
    for (const m of this.#motes) {
      if (m.t <= 0) continue;
      m.t -= dt;
      m.vy += m.pull * dt;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.el.style.opacity = m.t <= 0 ? '0' : m.t < m.of / 2 ? '0.6' : '1';
      m.el.style.transform = `translate(${Math.round(m.x * k) / k}px,${Math.round(m.y * k) / k}px)`;
    }
  }
}
