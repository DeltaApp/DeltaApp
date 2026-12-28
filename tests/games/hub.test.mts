// run: npx tsx --test tests/games/hub.test.mts
// What the games page and the window do without a browser: storage, where the window sits, and the list of games.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createStore, LIMIT, type Trouble } from '../../src/lib/games/storage.ts';
import {
  BAR,
  MIN,
  moveBy,
  placeOf,
  readPlace,
  rectOf,
  sizeBy,
  START,
  type Place,
  type Room,
} from '../../src/lib/games/window.ts';
import { games, gameOf, scoreText } from '../../src/lib/games/registry.ts';
import { LEVELS } from '../../src/lib/games/chess/levels.ts';
import { SIZES } from '../../src/lib/games/minesweeper/rules.ts';
import { RIVALS } from '../../src/lib/games/pool/save.ts';
import { engines } from '../../src/lib/games/revving/engines.ts';
import { EDGES, SPEEDS } from '../../src/lib/games/snake/rules.ts';

/** localStorage, with a size limit a test can set */
class Disk {
  map = new Map<string, string>();
  room = Infinity;
  blocked = false;
  writes = 0;
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    if (this.blocked) throw new DOMException('no', 'SecurityError');
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.blocked) throw new DOMException('no', 'SecurityError');
    if (v.length > this.room) throw new DOMException('full', 'QuotaExceededError');
    this.writes++;
    this.map.set(k, v);
  }
  removeItem(k: string) {
    if (this.blocked) throw new DOMException('no', 'SecurityError');
    this.map.delete(k);
  }
}
const setup = () => {
  const disk = new Disk();
  const seen: (Trouble | undefined)[] = [];
  return {
    disk,
    seen,
    store: createStore(
      () => disk,
      (t) => seen.push(t),
    ),
  };
};
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe('storage', () => {
  it('gives a save back, also to the next visit', () => {
    const { disk, store } = setup();
    store.save('snake', { body: [1, 2] }, true);
    assert.deepEqual(
      store.saved('snake'),
      { data: { body: [1, 2] }, running: true, lost: false },
      'before it is written',
    );
    store.flush();
    assert.deepEqual(
      createStore(
        () => disk,
        () => {},
      ).saved('snake'),
      { data: { body: [1, 2] }, running: true, lost: false },
    );
    assert.deepEqual(
      store.saved('chess'),
      { data: undefined, running: false, lost: false },
      'the games do not see each other',
    );
    store.save('snake', { level: 2 }, false);
    assert.equal(store.saved('snake').running, false);
    store.save('snake', undefined, true);
    assert.deepEqual(
      store.saved('snake'),
      { data: undefined, running: false, lost: false },
      'undefined deletes it',
    );
    store.flush();
    assert.equal(disk.map.size, 0);
  });

  it('keeps what a value was when it was saved, not what became of it', () => {
    const { store } = setup();
    const board = [0, 0];
    store.save('minesweeper', { board }, true);
    board[0] = 9;
    assert.deepEqual(store.saved('minesweeper').data, { board: [0, 0] });
  });

  it('writes at most once a second, and the last value always gets there', async () => {
    const { disk, store } = setup();
    for (let i = 0; i < 500; i++) store.save('snake', i, true);
    assert.equal(disk.writes, 0);
    await wait(1100);
    assert.equal(disk.writes, 1);
    assert.equal(
      createStore(
        () => disk,
        () => {},
      ).saved('snake').data,
      499,
    );
  });

  it('checks what it reads: people and older or newer versions of the app write there too', () => {
    for (const bad of [
      '',
      '{',
      'null',
      '7',
      '"x"',
      '[]',
      '{}',
      '{"v":1}',
      '{"v":2,"data":{"x":1}}',
      '{"v":"1","data":1}',
    ]) {
      const { disk, store } = setup();
      disk.map.set('games:pool', bad);
      assert.deepEqual(store.saved('pool'), { data: undefined, running: false, lost: true }, bad);
      store.save('pool', 'new', true);
      store.flush();
      assert.equal(store.saved('pool').data, 'new');
      assert.equal(
        disk.map.get('games:pool:unreadable'),
        bad,
        'the old text is put aside, not overwritten',
      );
    }
  });

  it('says when nothing can be stored, keeps the values for this visit and catches up later', () => {
    const { disk, seen, store } = setup();
    disk.room = 10;
    store.save('platformer', { room: 'the well' }, true);
    assert.equal(store.record('platformer', 'any', 5000, 'low'), true);
    assert.equal(seen.at(-1), 'full');
    assert.deepEqual(store.saved('platformer').data, { room: 'the well' });
    assert.deepEqual(store.bests('platformer'), { any: 5000 });
    disk.room = Infinity;
    store.flush();
    assert.equal(seen.at(-1), undefined, 'the trouble is over');
    assert.equal(disk.map.size, 2);

    disk.blocked = true;
    store.save('platformer', { room: 'the gate' }, true);
    store.flush();
    assert.equal(seen.at(-1), 'blocked');
    assert.deepEqual(store.saved('platformer').data, { room: 'the gate' });
    assert.deepEqual(store.bests('snake'), {});
  });

  it('leaves alone what another tab has written in the meantime', () => {
    const { disk, store } = setup();
    store.save('snake', 'mine', true);
    const other = createStore(
      () => disk,
      () => {},
    );
    other.save('snake', 'newer', true);
    other.flush();
    store.drop('snake');
    store.flush();
    assert.equal(store.saved('snake').data, 'newer');
  });

  it('never lets a game take the room of the app: an entry has a limit', () => {
    const { disk, seen, store } = setup();
    store.save('chess', 'fits', true);
    store.flush();
    store.save('chess', 'x'.repeat(LIMIT), true);
    store.flush();
    assert.equal(seen.at(-1), 'full');
    assert.match(disk.map.get('games:chess')!, /fits/, 'the last one that fits stays');
    // a browser gives an address 5 million characters
    assert.ok(games.length * 2 * LIMIT < 2_500_000);
  });

  it('keeps the best score of each board, whichever way is better', () => {
    const { disk, store } = setup();
    assert.equal(
      store.record('minesweeper', 'expert', 90_000, 'low'),
      true,
      'the first one is a best',
    );
    assert.equal(
      store.record('minesweeper', 'expert', 90_000, 'low'),
      false,
      'the same again is not',
    );
    assert.equal(store.record('minesweeper', 'expert', 99_000, 'low'), false);
    assert.equal(store.record('minesweeper', 'expert', 70_000, 'low'), true);
    assert.equal(store.record('snake', 'fast-walls', 10, 'high'), true);
    assert.equal(store.record('snake', 'fast-walls', 9, 'high'), false);
    assert.equal(store.record('snake', 'slow-walls', 3, 'high'), true, 'boards do not mix');
    for (const none of [NaN, Infinity, '12' as any, undefined as any])
      assert.equal(store.record('snake', 'x', none, 'high'), false);
    assert.deepEqual(store.bests('snake'), { 'fast-walls': 10, 'slow-walls': 3 });
    // another tab was better in the meantime
    disk.map.set('games:snake:best', '{"v":1,"data":{"fast-walls":50}}');
    assert.equal(store.record('snake', 'fast-walls', 20, 'high'), false);
    disk.map.set(
      'games:snake:best',
      '{"v":1,"data":{"fast-walls":"50","slow-walls":4,"__proto__":{"x":1}}}',
    );
    assert.deepEqual(store.bests('snake'), { 'slow-walls': 4 }, 'only numbers count');
    assert.equal(
      store.record('snake', 'constructor', 1, 'high'),
      true,
      'a board may have any name',
    );
  });

  it('deletes everything of the games and nothing of the app', () => {
    const { disk, store } = setup();
    for (const [k, v] of [
      ['theme', 'dark'],
      ['appearance', '{}'],
      ['games', 'not ours'],
    ])
      disk.map.set(k, v);
    for (const g of games) {
      store.save(g.id, 1, true);
      store.record(g.id, 'a', 1, 'high');
    }
    store.put('window', { x: 1 });
    store.flush();
    store.save('snake', 2, true); // still waiting to be written
    disk.map.set('games:a-game-of-later', 'x');
    store.clear();
    store.flush();
    assert.deepEqual([...disk.map.keys()], ['theme', 'appearance', 'games']);
    assert.equal(store.saved('snake').data, undefined);
  });
});

describe('the window', () => {
  /** the message box takes the last 52 px */
  const room: Room = { w: 1280, h: 800, floor: 748 };
  const inside = (r: { x: number; y: number; w: number; h: number }, w: number, h: number) =>
    r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h;

  it('starts at the bottom right, above the message box and below the bar', () => {
    for (const [w, h] of [
      [1280, 800],
      [800, 600],
      [701, 520],
      [2560, 1440],
    ]) {
      const r = rectOf(START, { w, h, floor: h - 52 });
      assert.ok(inside(r, w, h - 52), `${w}x${h}`);
      assert.ok(r.x + r.w / 2 > w / 2);
      assert.ok(r.w >= MIN.w && r.h >= MIN.h);
    }
  });

  it('stays on the screen, and comes back to its place when there is room again', () => {
    const place = placeOf({ x: 900, y: 300, w: 340, h: 420 }, room, START);
    const small = rectOf(place, { w: 760, h: 560, floor: 508 });
    assert.ok(inside(small, 760, 508));
    assert.deepEqual(rectOf(place, room), { x: 900, y: 300, w: 340, h: 420 });
  });

  it('makes room for a message box that grows, unless the person put it over the box', () => {
    const grown: Room = { ...room, floor: 500 };
    const above = placeOf({ x: 900, y: 300, w: 340, h: 420 }, room, START);
    assert.ok(rectOf(above, grown).y + rectOf(above, grown).h <= 500);
    const over = placeOf({ x: 900, y: 370, w: 340, h: 420 }, room, START);
    assert.deepEqual(rectOf(over, grown), { x: 900, y: 370, w: 340, h: 420 });
    // very little room: it shrinks below its smallest size rather than cover the box
    const tiny = rectOf(above, { ...room, floor: 250 });
    assert.ok(tiny.y >= 0 && tiny.y + tiny.h <= 250);
  });

  it('folds to its bar at the edge it is nearest to, and opens from there', () => {
    const low = placeOf({ x: 900, y: 300, w: 340, h: 420 }, room, START);
    const bar = rectOf(low, room, true);
    assert.equal(bar.h, BAR);
    assert.equal(bar.y + bar.h, 720, 'its lower edge stays');
    const high = placeOf({ x: 20, y: 60, w: 340, h: 420 }, room, START);
    assert.equal(rectOf(high, room, true).y, 60, 'its upper edge stays');
    // moved while folded: the size is still known
    const moved = placeOf(moveBy(bar, -400, -600, room), room, low);
    assert.equal(rectOf(moved, room).h, 420);
    assert.ok(inside(rectOf(moved, room), 1280, 748));
  });

  it('is moved and sized within the screen, never below its smallest size', () => {
    const r = { x: 900, y: 300, w: 340, h: 420 };
    assert.deepEqual(moveBy(r, 5000, -5000, room), { ...r, x: 940, y: 0 });
    for (const edges of ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw'])
      for (const [dx, dy] of [
        [9999, 9999],
        [-9999, -9999],
        [7, -7],
        [-7, 7],
      ]) {
        const s = sizeBy(r, edges, dx, dy, room);
        assert.ok(
          inside(s, room.w, room.h) && s.w >= MIN.w && s.h >= MIN.h,
          `${edges} ${dx} ${dy}`,
        );
        // the edges that are not held stay where they are
        if (!edges.includes('e')) assert.equal(s.x + s.w, r.x + r.w);
        if (!edges.includes('w')) assert.equal(s.x, r.x);
        if (!edges.includes('s')) assert.equal(s.y + s.h, r.y + r.h);
        if (!edges.includes('n')) assert.equal(s.y, r.y);
      }
  });

  it('takes only a place that makes sense from the storage', () => {
    const good: Place = { w: 340, h: 420, dx: 12, dy: 20, right: true, bottom: false, over: false };
    assert.deepEqual(readPlace(good), good);
    for (const bad of [
      undefined,
      null,
      7,
      'x',
      [],
      {},
      { ...good, w: '340' },
      { ...good, dx: NaN },
      { ...good, right: 1 },
      { ...good, h: null },
    ])
      assert.deepEqual(readPlace(bad), START, JSON.stringify(bad));
    // numbers from nowhere still end up on the screen
    assert.ok(
      inside(
        rectOf(readPlace({ ...good, w: 1e9, h: -5, dx: -1e9, dy: 1e9 }), room),
        room.w,
        room.floor,
      ),
    );
  });
});

describe('the list of games', () => {
  it('has every game once, and each one is there', () => {
    assert.equal(new Set(games.map((g) => g.id)).size, games.length);
    for (const g of games) {
      assert.ok(existsSync(`src/lib/games/${g.id}/Game.svelte`), g.id);
      assert.equal(gameOf(g.id), g);
    }
    for (const no of [null, undefined, '', 'nope', '__proto__', 'constructor'])
      assert.equal(gameOf(no), undefined);
  });

  it('knows the name of every board a game writes down', () => {
    for (const g of games)
      for (const f of readdirSync(`src/lib/games/${g.id}`, {
        recursive: true,
        encoding: 'utf8',
      }).filter((x) => /\.(svelte|ts)$/.test(x)))
        for (const [, board] of readFileSync(`src/lib/games/${g.id}/${f}`, 'utf8').matchAll(
          /api\.record\(\s*'([^']+)'/g,
        ))
          assert.ok(g.boards[board], `${g.id} records "${board}", which registry.ts does not know`);
    // the ones that are not written out there
    for (const [id, boards] of [
      ['minesweeper', Object.keys(SIZES)],
      ['snake', EDGES.flatMap((edges) => SPEEDS.map((speed) => `${speed}-${edges}`))],
      ['chess', LEVELS.map((level) => level.id)],
      ['pool', RIVALS.filter((rival) => rival !== 'friend')],
      ['revving', [...engines.map((engine) => engine.id), 'shifts']],
    ] as const)
      assert.deepEqual(Object.keys(gameOf(id)!.boards), boards, id);
  });

  it('writes scores for people', () => {
    assert.equal(scoreText(31_250, 'time'), '0:31.2');
    assert.equal(scoreText(605_000, 'time'), '10:05.0');
    assert.equal(scoreText(3_725_000, 'time'), '1:02:05');
    assert.equal(scoreText(1234, 'points'), (1234).toLocaleString());
    assert.equal(scoreText(3, 'wins'), '3 wins');
    assert.equal(scoreText(1, 'wins'), '1 win');
    assert.equal(scoreText(62, '%'), '62 %');
  });
});
