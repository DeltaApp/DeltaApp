// The world of The Long Ebb as data: what the text grids in rooms.ts mean and how the rooms hang together.
// Only stage.ts and sound.ts of this folder know a browser; everything else runs in Node as well.

import { SOURCES } from './rooms';

/** Side of a tile in the game's own pixels. */
export const TILE = 16;

export const T = {
  AIR: 0,
  SOLID: 1,
  /** stand on it, jump up through it, hold down to drop */
  PLANK: 2,
  /** urchins, they hurt */
  SPINES: 3,
  /** what the sea left behind, it hurts as well */
  BRINE: 4,
  /** a plank that falls soon after a step on it, and comes back */
  ROTTEN: 5,
  /** a cracked wall, a flare breaks it for good */
  CRACK: 6,
  /** a wall of old nets, only a squall tears it */
  NET: 7,
  /** opens for good when every beacon of the room is lit */
  GATE: 8,
} as const;

export type Area = 0 | 1 | 2;
export const AREAS = ['The Quay', 'The Standing Kelp', 'The Trench'] as const;

export type ThingKind = 'mooring' | 'beacon' | 'float' | 'letter' | 'flask' | 'hooks' | 'squall';
export type FoeKind = 'potcrab' | 'gull' | 'barnacle' | 'ghostnet' | 'lure' | 'ironback' | 'keeper';

/** Something that stands in a room, x and y in tiles. The id never changes, saved games keep it. */
export interface Thing {
  kind: ThingKind;
  id: string;
  x: number;
  y: number;
}

/** A moving plank: `w` tiles wide, goes from x, y to x + dx, y + dy and back, `time` steps each way with a stop at both ends. */
export interface Lift {
  x: number;
  y: number;
  w: number;
  dx: number;
  dy: number;
  time: number;
}

/** Cracked walls and nets go as a whole, a gate too. `tiles` are indexes into the tiles of the room. */
export interface Barrier {
  id: string;
  tile: number;
  tiles: number[];
}

export interface Room {
  id: string;
  name: string;
  area: Area;
  /** where the room lies in the world, in tiles */
  x: number;
  y: number;
  w: number;
  h: number;
  tiles: Uint8Array;
  things: Thing[];
  foes: { kind: FoeKind; x: number; y: number }[];
  lifts: Lift[];
  barriers: Barrier[];
}

/** What a run has found and opened. The rules never change it in place, so copies of a world can share it. */
export interface Progress {
  /** id of the room whose mooring was used last */
  mooring: string;
  hooks: boolean;
  squall: boolean;
  /** the light on the Keeper's back burns again: the game is won */
  keeper: boolean;
  /** ids of things */
  flasks: string[];
  floats: string[];
  letters: string[];
  /** ids of barriers that are open and beacons that burn */
  opened: string[];
  /** ids of rooms */
  rooms: string[];
}

const TILES: Record<string, number> = {
  '#': T.SOLID,
  '=': T.PLANK,
  '^': T.SPINES,
  '~': T.BRINE,
  '-': T.ROTTEN,
  '%': T.CRACK,
  '&': T.NET,
  '|': T.GATE,
};
const THINGS: Record<string, ThingKind> = {
  M: 'mooring',
  L: 'beacon',
  o: 'float',
  b: 'letter',
  F: 'flask',
  H: 'hooks',
  S: 'squall',
};
const FOES: Record<string, FoeKind> = {
  c: 'potcrab',
  g: 'gull',
  s: 'barnacle',
  n: 'ghostnet',
  l: 'lure',
  i: 'ironback',
  K: 'keeper',
};
const BARRIERS: Record<number, string> = { [T.CRACK]: 'crack', [T.NET]: 'net', [T.GATE]: 'gate' };

export interface RoomSource {
  id: string;
  name: string;
  area: Area;
  at: [x: number, y: number];
  lifts?: Lift[];
  grid: string;
}

export function readRoom(source: RoomSource): Room {
  const rows = source.grid.replace(/^\n|\n\s*$/g, '').split('\n');
  const w = rows[0].length;
  const h = rows.length;
  const tiles = new Uint8Array(w * h);
  const room: Room = {
    id: source.id,
    name: source.name,
    area: source.area,
    x: source.at[0],
    y: source.at[1],
    w,
    h,
    tiles,
    things: [],
    foes: [],
    lifts: source.lifts ?? [],
    barriers: [],
  };
  const count: Record<string, number> = {};
  const next = (kind: string) => `${room.id}/${kind}${(count[kind] = (count[kind] ?? 0) + 1)}`;
  rows.forEach((row, y) => {
    if (row.length !== w) throw new Error(`${room.id}: row ${y} has ${row.length} tiles, not ${w}`);
    [...row].forEach((c, x) => {
      if (c === '.' || c === ' ') return;
      if (TILES[c]) tiles[y * w + x] = TILES[c];
      else if (THINGS[c]) room.things.push({ kind: THINGS[c], id: next(THINGS[c]), x, y });
      else if (FOES[c]) room.foes.push({ kind: FOES[c], x, y });
      else throw new Error(`${room.id}: nobody knows '${c}' at ${x}, ${y}`);
    });
  });
  // tiles of one kind that touch are one barrier; all gates of a room open together
  const seen = new Set<number>();
  tiles.forEach((tile, i) => {
    const kind = BARRIERS[tile];
    if (!kind || seen.has(i)) return;
    const barrier: Barrier = { id: next(kind), tile, tiles: [] };
    const open = [i];
    if (tile === T.GATE) tiles.forEach((t, j) => t === tile && open.push(j));
    while (open.length) {
      const j = open.pop()!;
      if (tiles[j] !== tile || seen.has(j)) continue;
      seen.add(j);
      barrier.tiles.push(j);
      open.push(j - w, j + w);
      if (j % w) open.push(j - 1);
      if (j % w < w - 1) open.push(j + 1);
    }
    room.barriers.push(barrier);
  });
  return room;
}

export const ROOMS: Room[] = SOURCES.map(readRoom);
export const START = 'berth';

export function roomById(id: string): Room {
  const room = ROOMS.find((r) => r.id === id);
  if (!room) throw new Error(`no room ${id}`);
  return room;
}

/** The room at a place in the world, in tiles. */
export function roomAt(x: number, y: number): Room | undefined {
  return ROOMS.find((r) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h);
}

/** Index of a tile. Outside a room its border goes on, so an opening stays open and a wall stays a wall. */
export function indexOf(room: Room, x: number, y: number): number {
  const tx = x < 0 ? 0 : x >= room.w ? room.w - 1 : x;
  const ty = y < 0 ? 0 : y >= room.h ? room.h - 1 : y;
  return ty * room.w + tx;
}

const all = (kind: ThingKind) =>
  ROOMS.flatMap((r) => r.things.filter((t) => t.kind === kind).map((t) => t.id));
/** Everything there is to find, for the counts on the chart, the completion and the check of a saved game. */
export const FINDS = {
  flask: all('flask'),
  float: all('float'),
  letter: all('letter'),
  mooring: all('mooring').map((id) => id.split('/')[0]),
};
/** What `opened` may hold: gates, cracked walls and nets that are gone, and beacons that burn. */
export const BARRIER_IDS = [...ROOMS.flatMap((r) => r.barriers.map((b) => b.id)), ...all('beacon')];

export function newProgress(): Progress {
  return {
    mooring: START,
    hooks: false,
    squall: false,
    keeper: false,
    flasks: [],
    floats: [],
    letters: [],
    opened: [],
    rooms: [],
  };
}

/** How much of everything has been found, 0 to 100. 100 only when nothing is left. */
export function completion(p: Progress): number {
  const got =
    p.rooms.length +
    p.flasks.length +
    p.floats.length +
    p.letters.length +
    Number(p.hooks) +
    Number(p.squall) +
    Number(p.keeper);
  const total = ROOMS.length + FINDS.flask.length + FINDS.float.length + FINDS.letter.length + 3;
  return Math.floor((got / total) * 100);
}
