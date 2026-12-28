// Saved games of The Long Ebb: three slots on this device, and files to take along. People edit both, so nothing that is
// read here is trusted, and no text out of a file ever gets into a message.

import { BARRIER_IDS, FINDS, newProgress, ROOMS, roomById, START, T, type Progress } from './world';

export const SPEEDS = [1, 0.85, 0.7, 0.5] as const;

export interface Settings {
  sound: boolean;
  /** help: a slower game */
  speed: (typeof SPEEDS)[number];
  /** help: nothing puts the light out */
  unhurt: boolean;
  /** help: more time to jump after a ledge */
  grace: boolean;
}

export interface Run extends Progress {
  /** milliseconds */
  played: number;
  /** how often the light went out */
  falls: number;
  /** milliseconds it took to the end, 0 before that */
  finished: number;
  /** some help was on at any time */
  helped: boolean;
}

/** A slot this version can't read. It stays in the store as it was, until somebody deletes it or a version can read it. */
export interface Unread {
  /** of the game that saved it */
  version: number;
  kept: Record<string, unknown>;
}

export type Slot = Run | Unread | null;

export interface Store {
  version: 1;
  /** three slots */
  runs: Slot[];
  settings: Settings;
}

/** The message is a sentence for people: what is wrong, and what to do. */
export class SaveError extends Error {}

const GAME = 'the-long-ebb';
export const VERSION = 1;
/** ten thousand hours */
const MAX_TIME = 36_000_000_000;
const MAX_FALLS = 1_000_000;

export function newRun(): Run {
  return { ...newProgress(), played: 0, falls: 0, finished: 0, helped: false };
}

export const isRun = (slot: Slot): slot is Run => !!slot && !('kept' in slot);

const FIELDS = Object.keys(newRun()) as (keyof Run)[];

export const fileName = (slot: number) => `${GAME}-${slot + 1}.json`;

/** 754000 is 12:34, and with hours 1:02:34 */
export function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const two = (n: number) => String(n % 60).padStart(2, '0');
  return s < 3600
    ? `${Math.floor(s / 60)}:${two(s)}`
    : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60))}:${two(s)}`;
}

export function exportRun(run: Run): string {
  const file: Record<string, unknown> = { game: GAME, version: VERSION };
  for (const name of FIELDS) {
    const value = run[name];
    file[name] = typeof value === 'number' ? Math.round(value) : value;
  }
  return JSON.stringify(file, null, 2) + '\n';
}

/** The text of a slot, also of one that can't be read: that one as it is in the store. */
export const exportSlot = (slot: Run | Unread) =>
  isRun(slot) ? exportRun(slot) : JSON.stringify(slot.kept, null, 2) + '\n';

/** Letters, and so bytes, of the biggest honest file. A quarter more is for other line ends and wider spaces. */
export const MAX_SIZE = Math.ceil(
  1.25 *
    exportRun({
      ...newRun(),
      flasks: FINDS.flask,
      floats: FINDS.float,
      letters: FINDS.letter,
      opened: BARRIER_IDS,
      rooms: ROOMS.map((r) => r.id),
      played: MAX_TIME,
      falls: MAX_FALLS,
      finished: MAX_TIME,
    }).length,
);

const TOO_BIG =
  'This is much bigger than a saved game. Choose a file you exported from The Long Ebb.';
const FOREIGN = 'This is not a saved game of The Long Ebb. Choose a file you exported from it.';
const AGAIN = 'Export the game again and use the new file.';

function fail(why: string): never {
  throw new SaveError(why);
}

/** The text of a file somebody chose or dropped. A big one is not even opened. */
export async function textOf(file: Blob): Promise<string> {
  if (file.size > MAX_SIZE) fail(TOO_BIG);
  return file
    .text()
    .catch(() => fail('This file cannot be opened. Choose it again, or paste its text.'));
}

/** Reads the text of an exported file. Throws a SaveError if anything in it is not as the game writes it. */
export function importRun(text: string): Run {
  if (text.length > MAX_SIZE) fail(TOO_BIG);
  // this takes a byte order mark away as well
  const json = text.trim();
  if (!json)
    fail(
      'There is nothing in it. Choose a file you exported from The Long Ebb, or paste its whole text.',
    );
  let file: unknown;
  try {
    file = JSON.parse(json);
  } catch {
    fail(`This is damaged, or a part of it is missing. ${AGAIN}`);
  }
  if (!isObject(file) || file.game !== GAME) fail(FOREIGN);
  const { version } = file;
  if (typeof version === 'number' && Number.isInteger(version) && version > VERSION) {
    fail('This comes from a newer version of the game. Update the app, then try again.');
  }
  if (version !== VERSION) fail(`The version in this file is not possible. ${AGAIN}`);
  return exactly(file, ['game', 'version', ...FIELDS]);
}

/** The same check for a run that is no text. */
export function readRun(value: unknown): Run {
  if (!isObject(value)) fail(FOREIGN);
  return exactly(value, FIELDS);
}

/** What the app kept, or nothing. Never throws: a broken slot is kept as it is, a broken setting is as in the beginning. */
export function readStore(value: unknown): Store {
  const store = isObject(value) ? value : {};
  const runs = Array.isArray(store.runs) ? store.runs : [];
  const settings = isObject(store.settings) ? store.settings : {};
  return {
    version: VERSION,
    runs: [0, 1, 2].map((slot) => readSlot(runs[slot], store.version)),
    settings: {
      sound: settings.sound === true,
      speed: SPEEDS.find((s) => s === settings.speed) ?? 1,
      unhurt: settings.unhurt === true,
      grace: settings.grace === true,
    },
  };
}

function readSlot(value: unknown, version: unknown): Slot {
  if (isObject(value) && 'kept' in value) ({ kept: value, version } = value);
  if (!isObject(value)) return null;
  if (typeof version === 'number' && version > VERSION) return { version, kept: value };
  try {
    return build(value, false);
  } catch {
    return { version: VERSION, kept: value };
  }
}

type Fields = Record<string, unknown>;

function isObject(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** These fields and no others, everything in its range, and a state the game can really get to. */
function exactly(source: Fields, fields: string[]): Run {
  if (Object.keys(source).some((name) => !fields.includes(name))) {
    fail(`There is something in this file that does not belong there. ${AGAIN}`);
  }
  if (fields.some((name) => !Object.hasOwn(source, name)))
    fail(`Something is missing in this file. ${AGAIN}`);
  const run = build(source, true);
  const { rooms, opened } = run;

  // rooms are kept in the order they were entered: first the berth, then always one beside a room that was known already
  const beside = (a: string, b: string) => {
    const [p, q] = [roomById(a), roomById(b)];
    return p.x <= q.x + q.w && q.x <= p.x + p.w && p.y <= q.y + q.h && q.y <= p.y + p.h;
  };
  if (
    !rooms.every((id, i) =>
      i ? rooms.slice(0, i).some((known) => beside(known, id)) : id === START,
    )
  ) {
    fail(`The rooms in this file do not hang together. ${AGAIN}`);
  }
  // a new run has not entered anything yet, but its light hangs in the first room
  const seen = (id: string) => id === START || rooms.includes(id);
  if (!seen(run.mooring)) fail(`The light rests at a mooring it never saw. ${AGAIN}`);
  const holds = (kind: string) =>
    ROOMS.some((r) => seen(r.id) && [...r.things, ...r.foes].some((t) => t.kind === kind));
  if (
    [...run.flasks, ...run.floats, ...run.letters, ...opened].some(
      (id) => !seen(id.split('/')[0]),
    ) ||
    (run.hooks && !holds('hooks')) ||
    (run.squall && !holds('squall')) ||
    (run.keeper && !holds('keeper'))
  ) {
    fail(`Something in this file happened in a room the light never saw. ${AGAIN}`);
  }
  for (const { things, barriers } of ROOMS) {
    const beacons = things.filter((t) => t.kind === 'beacon');
    const lit = beacons.length > 0 && beacons.every((t) => opened.includes(t.id));
    for (const { id, tile } of barriers) {
      if (tile === T.GATE && opened.includes(id) !== lit)
        fail(`A gate in this file does not fit its beacons. ${AGAIN}`);
      if (tile === T.NET && opened.includes(id) && !run.squall)
        fail(`A net in this file is torn, but nothing could tear it. ${AGAIN}`);
    }
  }
  if (run.finished && (!run.keeper || run.finished > run.played))
    fail(`This game cannot have finished like that. ${AGAIN}`);
  return run;
}

/**
 * A new object, field by field, with every value of the right kind and in its range. Not `exact`, in the app's own store, a
 * name the world does not have is left out: an update may have taken a thing away, and the rest of the run is still good.
 */
function build(source: Fields, exact: boolean): Run {
  const missing = () =>
    fail(
      'This file names something this version does not have. Update the app, or export the game again.',
    );
  const flag = (value: unknown) => {
    if (typeof value !== 'boolean')
      fail(`Something in this file should be on or off, and is neither. ${AGAIN}`);
    return value;
  };
  const whole = (value: unknown, max: number, what: string) => {
    if (
      typeof value !== 'number' ||
      !(value >= 0 && value <= max) ||
      (exact && !Number.isInteger(value))
    ) {
      fail(`The ${what} in this file is not possible. ${AGAIN}`);
    }
    // never -0
    return Math.round(value) || 0;
  };
  const ids = (value: unknown, known: string[]) => {
    if (!Array.isArray(value))
      fail(`Something in this file should be a list, and is none. ${AGAIN}`);
    const list: string[] = [];
    for (const id of value) {
      if (known.includes(id) && !list.includes(id)) list.push(id);
      else if (exact)
        known.includes(id) ? fail(`Something is in this file twice. ${AGAIN}`) : missing();
    }
    return list;
  };
  const mooringOf = (id: unknown) => {
    if (typeof id === 'string' && FINDS.mooring.includes(id)) return id;
    if (exact || typeof id !== 'string')
      fail(
        'This version does not know the mooring where the light rests. Update the app, or export the game again.',
      );
    return START;
  };
  return {
    mooring: mooringOf(source.mooring),
    hooks: flag(source.hooks),
    squall: flag(source.squall),
    keeper: flag(source.keeper),
    flasks: ids(source.flasks, FINDS.flask),
    floats: ids(source.floats, FINDS.float),
    letters: ids(source.letters, FINDS.letter),
    opened: ids(source.opened, BARRIER_IDS),
    rooms: ids(
      source.rooms,
      ROOMS.map((r) => r.id),
    ),
    played: whole(source.played, MAX_TIME, 'time'),
    falls: whole(source.falls, MAX_FALLS, 'number of falls'),
    finished: whole(source.finished, MAX_TIME, 'time'),
    helped: flag(source.helped),
  };
}
