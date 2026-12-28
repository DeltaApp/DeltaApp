// What stands still in The Long Ebb: the ground of the rooms and the far places behind them.
// Every picture is drawn pixel by pixel into a small array, by rules and a fixed hash of the place in the world, and then
// gathered into one path per colour. A few elements with a clip-path each cost a browser far less than the same
// rectangles as backgrounds.

import { T, TILE, indexOf, type Area, type Room } from './world';

/** Size of a piece of a room, in tiles. */
export const CHUNK_W = 20;
export const CHUNK_H = 12;

/** One colour of a picture, in the order they lie on each other. `colour` is a `background`, `path` is in CSS pixels. */
export interface Layer {
  colour: string;
  path: string;
}

/** A far place that is repeated side by side. */
export interface Strip {
  w: number;
  h: number;
  /** `scale` is CSS pixels per pixel of the game */
  layers(scale: number): Layer[];
  /** 0 stays with the view, 1 moves with the room */
  far: number;
  /** pixels per second it drifts by itself */
  drift: number;
  /** its lower edge in pixels above the lower edge of the view, when the floor of the room is in view */
  bottom: number;
  /** what goes on below it, a `background` */
  below: string;
}

/** Fog over everything. Soft, so it is a plain `background` in `css` and may be stretched. */
export interface Mist {
  w: number;
  h: number;
  css: string;
  far: number;
  drift: number;
  bottom: number;
}

export interface Backdrop {
  /** a `background` */
  sky: string;
  strips: Strip[];
  mist: Mist[];
  /** how dark it is outside the light, 0 to 1 */
  dark: number;
  darkColour: string;
}

/** Always the same number from 0 to 1 for one place. */
function chance(x: number, y: number, salt: number): number {
  let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(salt + 1, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** The same along a line, in steps of uneven length: about `size` pixels keep one value. */
function steps(u: number, size: number, salt: number): number {
  const i = Math.floor(u / size);
  const cut = chance(i, 1, salt) * size;
  return chance(u - i * size < cut ? i - 1 : i, 2, salt);
}

let table: string[] = [];
let tableOf = 0;
/** Pixel positions as CSS pixels. The same position is always the same text, so edges that touch have no gap. */
function positions(scale: number, up: number): string[] {
  if (scale !== tableOf) table = [];
  tableOf = scale;
  for (let i = table.length; i <= up; i++) table.push(String(Math.round(i * scale * 1e4) / 1e4));
  return table;
}

/** A small picture: 0 is nothing, everything else the number of a colour. */
class Sheet {
  readonly px: Uint8Array;
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.px = new Uint8Array(w * h);
  }

  fill(x: number, y: number, w: number, h: number, c: number): void {
    const to = Math.min(x + w, this.w);
    const from = Math.max(x, 0);
    if (from >= to) return;
    for (let j = Math.max(y, 0); j < Math.min(y + h, this.h); j++)
      this.px.fill(c, j * this.w + from, j * this.w + to);
  }

  dot(x: number, y: number, c: number): void {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = c;
  }

  at(x: number, y: number): number {
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.px[y * this.w + x] : 0;
  }

  /** Text pictures: a dot is nothing, a digit or capital letter (A is 10) the number of a colour. */
  stamp(rows: readonly string[], x: number, y: number, flip = false): void {
    for (let j = 0; j < rows.length; j++)
      for (let i = 0; i < rows[j].length; i++) {
        const c = rows[j][i];
        if (c !== '.') this.dot(flip ? x + rows[j].length - 1 - i : x + i, y + j, parseInt(c, 36));
      }
  }

  /**
   * One path per colour, lowest number first. A colour may go on underneath the ones that are drawn after it, which keeps
   * the number of rectangles low and leaves no gaps.
   */
  layers(colours: readonly string[], scale: number): Layer[] {
    const { w, h, px } = this;
    const pos = positions(scale, Math.max(w, h));
    const paths = colours.map(() => '');
    // runs of the row before that may still grow downwards: from, to, first row
    const open: number[][] = colours.map(() => []);
    const row: number[][] = colours.map(() => []);
    const start = new Int16Array(colours.length).fill(-1);
    const end = new Int16Array(colours.length);
    const write = (c: number, from: number, to: number, top: number, bottom: number) => {
      paths[c] += `M${pos[from]} ${pos[top]}H${pos[to]}V${pos[bottom]}H${pos[from]}Z`;
    };
    for (let y = 0; y <= h; y++) {
      let last = 0;
      for (let x = 0; x <= w; x++) {
        const c = x < w && y < h ? px[y * w + x] : 0;
        if (c === last) {
          if (c) end[c] = x + 1;
          continue;
        }
        // a lower colour, or nothing, ends the runs of the higher ones
        for (let i = c ? c + 1 : 1; i < colours.length; i++)
          if (start[i] >= 0) {
            row[i].push(start[i], end[i]);
            start[i] = -1;
          }
        if (c) {
          if (start[c] < 0) start[c] = x;
          end[c] = x + 1;
        }
        last = c;
      }
      for (let c = 1; c < colours.length; c++) {
        const before = open[c];
        const now: number[] = [];
        let b = 0;
        for (let r = 0; r < row[c].length; r += 2) {
          const from = row[c][r];
          const to = row[c][r + 1];
          while (b < before.length && before[b] < from) {
            write(c, before[b], before[b + 1], before[b + 2], y);
            b += 3;
          }
          if (b < before.length && before[b] === from) {
            if (before[b + 1] === to) now.push(from, to, before[b + 2]);
            else {
              write(c, before[b], before[b + 1], before[b + 2], y);
              now.push(from, to, y);
            }
            b += 3;
          } else now.push(from, to, y);
        }
        for (; b < before.length; b += 3) write(c, before[b], before[b + 1], before[b + 2], y);
        open[c] = now;
        row[c].length = 0;
      }
    }
    return paths.flatMap((path, c) => (path ? [{ colour: colours[c], path }] : []));
  }
}

const text = (rows: string): string[] => rows.trim().split(/\s+/);

// ------------------------------------------------------------------------------------------------------ the ground

/** Colours of the ground, the same number means the same thing in every area. */
const C = {
  /** the inside of the ground */
  MASS: 1,
  SHADE: 2,
  STONE: 3,
  /** things far enough away not to be walked on */
  FAR: 4,
  /** timber or bone of planks */
  WOOD: 5,
  EDGE: 6,
  /** what one stands on: salt, moss, faint light */
  LIT: 7,
  SPINE: 8,
  TIP: 9,
  BRINE: 10,
  FOAM: 11,
} as const;

const INKS: readonly (readonly string[])[] = [
  // The Quay: blue-grey slate, salt
  [
    '',
    '#0c1219',
    '#18222d',
    '#293747',
    '#1d2834',
    '#4b5157',
    '#5c6f80',
    '#c3cfd3',
    '#54478a',
    '#d6cbf5',
    '#3f5a3c',
    '#d3eaa4',
  ],
  // The Standing Kelp: black-green, moss
  [
    '',
    '#070e0c',
    '#10201b',
    '#1d3a30',
    '#143026',
    '#46503f',
    '#41735a',
    '#a3cf96',
    '#54478a',
    '#d6cbf5',
    '#3f5a3c',
    '#d3eaa4',
  ],
  // The Trench: nearly black, violet and cold light
  [
    '',
    '#06050c',
    '#110e1f',
    '#241d3d',
    '#1a1531',
    '#565068',
    '#564a86',
    '#7fd8d0',
    '#6a5ba8',
    '#e4dbff',
    '#3f5a3c',
    '#d3eaa4',
  ],
];
/** in front of everything that moves */
const FRONT_INKS: readonly (readonly string[])[] = [
  ['', '#070b10', '#141d27'],
  ['', '#040908', '#0e1f19'],
  ['', '#030206', '#0f0c1c'],
];

const URCHINS = [
  text(`
......9.........
..9...8...9.....
...8..8..8...9..
9...8.8.8...8...
.88..888..88....
...8811188....9.
9...811118..88..
.888111111188...
...8111111188.9.
.888111111118888
9..8111111118...
..88811111188...
.9..8811118..89.`),
  text(`
.........9......
...9.....8...9..
....8...8...8...
.9...8..8..8....
..88..888.88..9.
....8811188..8..
.9..8111118.88..
..88111111188...
9...8111111188..
.8881111111888.9
...81111111188..
9.8811111118..8.
.8...8811188...9`),
];

const ROPE_COIL = text(`
...2222..
.224444222
2442222442
2422222242
.244444422
..22222222`);
const ANCHOR = text(`
......44....
.....4..4...
......44....
....444444..
......44....
......44....
......44....
4.....44...4
44....44..44
.44...44.44.
..444444444.
....44444...`);
const RIB_CAGE = text(`
.........444444....
......4444...444...
....444........44..
...44...........44.
..44.............44
..44..............4
.44................
.44................
.44................
44.................
44.................
44.................`);
const DEAD_LAMP = text(`
....2.....
....2.....
....2.....
...424....
..44444...
..4...4...
..4.2.4...
..4...4...
..44444...
...444....`);

type Look = (tx: number, ty: number) => number;

/** The ground and what stands in it: behind and in front of the moving things. */
export function paintChunk(
  room: Room,
  cx: number,
  cy: number,
  scale: number,
): { back: Layer[]; front: Layer[] } {
  const back = new Sheet(CHUNK_W * TILE, CHUNK_H * TILE);
  const front = new Sheet(CHUNK_W * TILE, CHUNK_H * TILE);
  const left = cx * CHUNK_W;
  const top = cy * CHUNK_H;
  // tiles and pixels are counted from the corner of the chunk, only the hash knows the world
  const tile: Look = (x, y) => room.tiles[indexOf(room, left + x, top + y)];
  const ground = (x: number, y: number) => {
    const t = tile(x, y);
    return t === T.SOLID || t === T.CRACK;
  };
  const wx = (room.x + left) * TILE;
  const wy = (room.y + top) * TILE;
  const luck = (x: number, y: number, salt: number) =>
    chance(room.x + left + x, room.y + top + y, salt);
  const draw = { back, front, tile, ground, wx, wy, luck, area: room.area };

  for (let y = -10; y < CHUNK_H + 10; y++)
    for (let x = -4; x < CHUNK_W + 4; x++) if (!ground(x, y)) props(draw, x, y);
  for (let y = -1; y <= CHUNK_H; y++)
    for (let x = -1; x <= CHUNK_W; x++) if (ground(x, y)) inside(draw, x, y);
  for (let y = -1; y <= CHUNK_H; y++)
    for (let x = -1; x <= CHUNK_W; x++) {
      if (ground(x, y)) edges(draw, x, y);
      const t = tile(x, y);
      if (t === T.PLANK) plank(draw, x, y);
      else if (t === T.SPINES) urchin(draw, x, y);
      else if (t === T.BRINE) brine(draw, x, y);
    }
  return {
    back: back.layers(INKS[room.area], scale),
    front: front.layers(FRONT_INKS[room.area], scale),
  };
}

interface Draw {
  back: Sheet;
  front: Sheet;
  tile: Look;
  ground(x: number, y: number): boolean;
  wx: number;
  wy: number;
  luck(x: number, y: number, salt: number): number;
  area: Area;
}

/** The dark mass, a little lighter near the air. */
function inside({ back, ground, luck, wx, wy, area }: Draw, x: number, y: number): void {
  const [px, py] = [x * TILE, y * TILE];
  back.fill(px, py, TILE, TILE, C.MASS);
  let near = false;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) near ||= !ground(x + i, y + j);
  if (!near) return;
  if (area === 0) {
    // dressed stone: blocks of two tiles, every other row half a block further
    const odd = (Math.floor(wy / TILE) + y) & 1;
    const first = ((Math.floor(wx / TILE) + x + odd) & 1) === 0;
    const block = luck(x - (first ? 0 : 1), y, 3);
    if (block < 0.25) return;
    back.fill(px + (first ? 1 : 0), py + 1, first ? 15 : 15, 14, C.SHADE);
    if (block > 0.8) back.fill(px + (first ? 2 : 0), py + 2, first ? 14 : 13, 1, C.STONE);
  } else if (area === 1) {
    for (let i = 0; i < TILE; i++) {
      const deep = steps(wx + px + i, 5, 5 + y) * 10;
      if (deep > 3) back.fill(px + i, py + 2, 1, Math.floor(deep), C.SHADE);
    }
  } else {
    for (let i = 0; i < TILE; i++) {
      const column = steps(wx + px + i, 6, 9);
      if (column > 0.45) back.fill(px + i, py, 1, 6 + Math.floor(column * 10), C.SHADE);
    }
  }
}

function edges(
  { back, front, ground, tile, luck, wx, wy, area }: Draw,
  x: number,
  y: number,
): void {
  const [px, py] = [x * TILE, y * TILE];
  const up = !ground(x, y - 1);
  const down = !ground(x, y + 1);
  const west = !ground(x - 1, y);
  const east = !ground(x + 1, y);
  for (const [bare, side] of [
    [west, 0],
    [east, 1],
  ] as const) {
    if (!bare) continue;
    for (let j = 0; j < TILE; j++) {
      const v = steps(wy + py + j, 6, 20 + side);
      const at = side ? px + TILE - 1 : px;
      back.dot(at, py + j, v > 0.72 ? 0 : v > 0.3 ? C.EDGE : C.STONE);
      back.fill(side ? at - 2 : at + 1, py + j, 2, 1, v > 0.72 ? C.EDGE : C.STONE);
    }
  }
  if (down)
    for (let i = 0; i < TILE; i++) {
      const v = steps(wx + px + i, 5, 30);
      back.fill(px + i, py + TILE - 2, 1, 2, v > 0.6 ? C.STONE : C.SHADE);
      if (v > 0.86)
        back.fill(px + i, py + TILE, 1, Math.floor(v * 40) % 5, area === 1 ? C.EDGE : C.STONE);
    }
  if (up) {
    for (let i = 0; i < TILE; i++) {
      const u = wx + px + i;
      const v = steps(u, 8, 40);
      const thick = 1 + Math.floor(steps(u, 3, 41) * (area === 1 ? 5 : 3));
      back.fill(px + i, py + 1, 1, 4, C.STONE);
      back.fill(px + i, py, 1, 2, C.EDGE);
      back.dot(px + i, py, C.LIT);
      if (v > 0.4) back.fill(px + i, py, 1, thick, C.LIT);
      if (v > 0.65) back.dot(px + i, py - 1, C.LIT);
    }
    // low growth in front of the feet
    if (tile(x, y - 1) === T.AIR && luck(x, y, 50) > 0.6) {
      const at = px + Math.floor(luck(x, y, 51) * 11);
      for (let i = 0; i < 5; i++)
        front.fill(at + i, py - Math.floor(luck(x, y, 52 + i) * 4), 1, 4, 1);
    }
  }
  if (up && west) back.dot(px, py, 0);
  if (up && east) back.dot(px + TILE - 1, py, 0);
  if (down && west) back.fill(px, py + TILE - 1, 2, 1, 0);
  if (down && east) back.fill(px + TILE - 2, py + TILE - 1, 2, 1, 0);
}

/** Timber, held by a rope from above or a brace at the wall. */
function plank({ back, tile, ground, wx, area }: Draw, x: number, y: number): void {
  const [px, py] = [x * TILE, y * TILE];
  const first = tile(x - 1, y) !== T.PLANK;
  const last = tile(x + 1, y) !== T.PLANK;
  for (const [end, side] of [
    [first, -1],
    [last, 1],
  ] as const) {
    if (!end) continue;
    if (ground(x + side, y)) {
      for (let i = 0; i < 8; i++)
        back.fill(side < 0 ? px + i : px + TILE - 2 - i, py + 12 - i, 2, 2, C.STONE);
    } else {
      let up = 1;
      while (up < 14 && !ground(x, y - up)) up++;
      const at = side < 0 ? px + 3 : px + TILE - 4;
      if (up < 14) for (let j = py - (up - 1) * TILE; j < py; j += 4) back.fill(at, j, 1, 3, C.FAR);
    }
  }
  back.fill(px, py, TILE, 6, C.WOOD);
  back.fill(px, py + 4, TILE, 2, C.STONE);
  back.fill(px, py, TILE, 1, C.LIT);
  for (let i = 0; i < TILE; i++)
    if ((wx + px + i) % 11 === 0) back.fill(px + i, py + 1, 1, 5, C.SHADE);
  if (area === 1 && first) back.fill(px + 2, py + 6, 1, 5, C.EDGE);
  if (first) back.dot(px, py + 5, 0);
  if (last) back.dot(px + TILE - 1, py + 5, 0);
}

function urchin({ back, ground, luck }: Draw, x: number, y: number): void {
  const picture = URCHINS[luck(x, y, 60) > 0.5 ? 1 : 0];
  const flip = luck(x, y, 61) > 0.5;
  const [px, py] = [x * TILE, y * TILE];
  if (ground(x, y + 1) || !ground(x, y - 1)) back.stamp(picture, px, py + 4, flip);
  else back.stamp([...picture].reverse(), px, py - 1, flip);
}

function brine({ back, tile, luck, wx }: Draw, x: number, y: number): void {
  const [px, py] = [x * TILE, y * TILE];
  const open = tile(x, y - 1) !== T.BRINE;
  back.fill(px, py + (open ? 4 : 0), TILE, open ? 12 : 16, C.BRINE);
  if (!open) return;
  for (let i = 0; i < TILE; i++) {
    const wave = steps(wx + px + i, 6, 70) > 0.5 ? 1 : 0;
    back.dot(px + i, py + 3 + wave, C.FOAM);
    if (steps(wx + px + i, 4, 71) > 0.7) back.dot(px + i, py + 6 + wave, C.FOAM);
  }
  const at = px + Math.floor(luck(x, y, 72) * 12);
  back.stamp(['.BB.', 'B..B', 'B..B', '.BB.'], at, py - 4 - Math.floor(luck(x, y, 73) * 5));
}

/** Things that stand or hang about, all of them dark and behind everything. */
function props({ back, tile, ground, luck, area }: Draw, x: number, y: number): void {
  const [px, py] = [x * TILE, y * TILE];
  const v = luck(x, y, 80);
  if (ground(x, y + 1) && tile(x, y) === T.AIR) {
    const flip = luck(x, y, 81) > 0.5;
    if (area === 0 && v < 0.05) back.stamp(ROPE_COIL, px + 3, py + 10, flip);
    else if (area === 0 && v < 0.09) back.stamp(ANCHOR, px + 2, py + 4, flip);
    else if (area === 2 && v < 0.08) back.stamp(RIB_CAGE, px, py + 4, flip);
    else if (area === 1 && v < 0.22)
      stalk(back, px + 6, py + TILE, 3 + Math.floor(v * 60), x + y * 31);
  }
  if (ground(x, y - 1) && tile(x, y) === T.AIR) {
    if (area === 0 && v > 0.95) back.stamp(DEAD_LAMP, px + 3, py);
    else if (area < 2 && v > 0.87) {
      const long = 12 + Math.floor((v - 0.87) * 400);
      for (let j = 0; j < long; j += 4) back.stamp(['44', '4.', '44'], px + 6, py + j);
    } else if (area === 2 && v > 0.85)
      back.fill(px + 7, py, 1, 8 + Math.floor((v - 0.85) * 160), C.FAR);
  }
}

/** Kelp from the floor upwards. */
function stalk(sheet: Sheet, x: number, y: number, tall: number, salt: number): void {
  for (let j = 0; j < tall * TILE; j++) {
    const at = x + Math.round(Math.sin((j + salt * 7) / 19) * 2);
    sheet.fill(at, y - j - 1, 2, 1, C.FAR);
    if (j % 9 === 4) {
      const side = (j / 9) & 1;
      for (let i = 1; i < 7; i++)
        sheet.fill(side ? at + 1 + i : at - i, y - j - 1 - (i >> 1), 1, i < 5 ? 2 : 1, C.FAR);
    }
  }
}

// ------------------------------------------------------------------------------------------------------ far places

/** Draws a strip when it is first asked for and keeps it. */
function strip(
  rest: Omit<Strip, 'layers'>,
  colours: string[],
  draw: (sheet: Sheet) => void,
): Strip {
  let sheet: Sheet | undefined;
  return {
    ...rest,
    layers(scale) {
      if (!sheet) {
        sheet = new Sheet(rest.w, rest.h);
        draw(sheet);
      }
      return sheet.layers(['', ...colours], scale);
    },
  };
}

const fade = (colour: string, to: string) => `linear-gradient(${colour} 45%,${to})`;

function mast(s: Sheet, x: number, tall: number, lean: number, c: number): void {
  for (let j = 0; j < tall; j++) s.fill(x + Math.round((j * lean) / 16), s.h - j, 2, 1, c);
  for (const [at, wide] of [
    [0.62, 22],
    [0.82, 14],
  ] as const) {
    const y = Math.round(tall * at);
    const mid = x + Math.round((y * lean) / 16);
    for (let i = -wide; i <= wide; i++) s.dot(mid + i, s.h - y - Math.round((i * lean) / 14), c);
  }
}

function crane(s: Sheet, x: number, c: number): void {
  s.fill(x, s.h - 96, 3, 96, c);
  s.fill(x + 12, s.h - 96, 3, 96, c);
  for (let j = 0; j < 90; j++) s.dot(x + 2 + (j % 20 < 10 ? j % 10 : 9 - (j % 10)), s.h - j, c);
  s.fill(x - 4, s.h - 106, 24, 12, c);
  for (let i = 0; i < 64; i++) s.fill(x + 16 + i, s.h - 104 - Math.round(i / 2), 1, 3, c);
  s.fill(x + 76, s.h - 134, 1, 40, c);
  s.fill(x + 74, s.h - 94, 5, 4, c);
}

function shed(s: Sheet, x: number, w: number, tall: number, c: number): void {
  s.fill(x, s.h - tall, w, tall, c);
  for (let i = 0; i < w / 2 + 3; i++)
    s.fill(x - 3 + i, s.h - tall - Math.round(i / 2.4), w + 6 - i * 2, 1, c);
}

/** The lighthouse of the Point. Somebody has taken its lamp room. */
function tower(s: Sheet, x: number, c: number): void {
  for (let j = 0; j < 118; j++) {
    const half = 11 - Math.round(j / 22);
    s.fill(x - half, s.h - j, half * 2, 1, c);
  }
  s.fill(x - 10, s.h - 120, 20, 3, c);
  s.fill(x - 8, s.h - 124, 2, 5, c);
  s.fill(x + 1, s.h - 122, 1, 3, c);
  s.fill(x + 6, s.h - 127, 1, 8, c);
}

function needle(s: Sheet, x: number, w: number, tall: number, c: number, salt: number): void {
  for (let j = 0; j < tall; j++) {
    const part = 1 - j / tall;
    const half = Math.max(1, Math.round((w / 2) * part + steps(j, 7, salt) * 4 - 2));
    s.fill(x - half + Math.round(steps(j, 11, salt + 1) * 3), s.h - j, half * 2, 1, c);
  }
}

export const BACKDROPS: Backdrop[] = [
  {
    sky: 'linear-gradient(#0a0f18,#121b28 45%,#1f2c3a 80%,#263543)',
    strips: [
      strip(
        { w: 640, h: 170, far: 0.08, drift: 0, bottom: 20, below: '#1f2c3a' },
        [fade('#172230', '#1f2c3a')],
        (s) => {
          tower(s, 470, 1);
          mast(s, 60, 120, 2, 1);
          mast(s, 108, 96, -3, 1);
          crane(s, 200, 1);
          mast(s, 330, 140, 1, 1);
          shed(s, 380, 46, 40, 1);
          mast(s, 560, 110, -2, 1);
        },
      ),
      strip(
        { w: 560, h: 110, far: 0.22, drift: 0, bottom: 0, below: '#101822' },
        [fade('#0f1721', '#101822')],
        (s) => {
          shed(s, 20, 90, 46, 1);
          shed(s, 130, 50, 62, 1);
          crane(s, 260, 1);
          shed(s, 400, 110, 38, 1);
          mast(s, 370, 100, 4, 1);
        },
      ),
    ],
    mist: [
      {
        w: 640,
        h: 90,
        css: 'radial-gradient(closest-side at 30% 60%,#8fa6b81c,#8fa6b800),radial-gradient(closest-side at 75% 50%,#8fa6b816,#8fa6b800)',
        far: 0.6,
        drift: 3,
        bottom: 0,
      },
    ],
    dark: 0.6,
    darkColour: '#05080d',
  },
  {
    sky: 'linear-gradient(#17352b,#0f241e 40%,#081310)',
    strips: [
      strip(
        { w: 560, h: 240, far: 0.1, drift: 0, bottom: 0, below: '#0a1714' },
        ['#10271f'],
        (s) => {
          for (let i = 0; i < 9; i++) far(s, 30 + i * 62 + Math.round(chance(i, 0, 5) * 20), 1, i);
        },
      ),
      strip(
        { w: 640, h: 240, far: 0.28, drift: 0, bottom: 0, below: '#071110' },
        ['#0a1a15'],
        (s) => {
          for (let i = 0; i < 5; i++)
            far(s, 60 + i * 128 + Math.round(chance(i, 1, 6) * 40), 2, i + 20);
        },
      ),
    ],
    mist: [
      {
        w: 560,
        h: 110,
        css: 'radial-gradient(closest-side at 40% 60%,#7fb89a16,#7fb89a00)',
        far: 0.6,
        drift: 2,
        bottom: 0,
      },
    ],
    dark: 0.72,
    darkColour: '#030807',
  },
  {
    sky: 'linear-gradient(#040309,#080615 55%,#120d26)',
    strips: [
      strip(
        { w: 600, h: 200, far: 0.1, drift: 0, bottom: 0, below: '#120d26' },
        [fade('#0f0b20', '#120d26')],
        (s) => {
          for (let i = 0; i < 8; i++)
            needle(s, 40 + i * 74, 30, 80 + Math.round(chance(i, 2, 7) * 100), 1, i * 3);
        },
      ),
      strip(
        { w: 640, h: 200, far: 0.25, drift: 0, bottom: 0, below: '#080612' },
        ['#090714'],
        (s) => {
          for (let i = 0; i < 5; i++)
            needle(s, 60 + i * 130, 54, 70 + Math.round(chance(i, 3, 8) * 110), 1, 40 + i * 3);
        },
      ),
    ],
    mist: [
      {
        w: 560,
        h: 90,
        css: 'radial-gradient(closest-side at 50% 70%,#6a5bb014,#6a5bb000)',
        far: 0.6,
        drift: 2,
        bottom: 0,
      },
    ],
    dark: 0.76,
    darkColour: '#020105',
  },
];

/** A stalk of the far forest, from top to bottom. */
function far(s: Sheet, x: number, size: number, salt: number): void {
  for (let j = 0; j < s.h; j++) {
    const at = x + Math.round(Math.sin((j + salt * 40) / 30) * 3 * size);
    s.fill(at, s.h - 1 - j, size * 2, 1, 1);
    if (j % (12 * size) === 3)
      for (let i = 1; i < 8 * size; i++) {
        const side = (j / (12 * size)) & 1;
        s.fill(
          side ? at + size * 2 + i : at - i,
          s.h - 1 - j - (i >> 1),
          1,
          Math.max(1, size * 3 - (i >> 1)),
          1,
        );
      }
  }
}
