import assert from 'node:assert/strict';
import { test } from 'node:test';
import { think } from '../../src/lib/games/pool/bot.ts';
import {
  LENGTH,
  POCKETS,
  R,
  WIDTH,
  newLog,
  onTable,
  play,
  reach,
  step,
  strike,
  type Ball,
  type Point,
  type Shot,
} from '../../src/lib/games/pool/physics.ts';
import {
  HEAD,
  groupOf,
  judge,
  kind,
  lay,
  place,
  rack,
  random,
  targets,
  type Frame,
} from '../../src/lib/games/pool/rules.ts';
import { readSave, type Level } from '../../src/lib/games/pool/save.ts';
import { left, pocketName, pointing, task, tell } from '../../src/lib/games/pool/words.ts';

const ball = (id: number, x: number, y: number): Ball => ({
  id,
  x,
  y,
  vx: 0,
  vy: 0,
  rx: 0,
  ry: 0,
  s: 0,
  pocket: -1,
});
const hit = (dx: number, dy: number, power: number, more: Partial<Shot> = {}): Shot => ({
  dx,
  dy,
  power,
  side: 0,
  top: 0,
  ...more,
});
const energy = (balls: Ball[]) =>
  balls.reduce(
    (sum, b) =>
      b.pocket < 0
        ? sum + (b.vx ** 2 + b.vy ** 2) / 2 + (b.rx ** 2 + b.ry ** 2 + b.s ** 2) / 5
        : sum,
    0,
  );
const MIDDLE = WIDTH / 2;

/** A game in the middle, with these balls on the table. */
function frame(balls: Record<number, Point>, more: Partial<Frame> = {}): Frame {
  const all = Array.from({ length: 16 }, (_, n) => balls[n] ?? null);
  return {
    balls: all,
    turn: 0,
    stage: 'play',
    group: null,
    hand: false,
    call: false,
    winner: null,
    seed: 1,
    ...more,
  };
}
/** Plays a shot and applies the rules to it. */
function shoot(before: Frame, shot: Shot, called = -1) {
  const balls = lay(before);
  return judge(before, balls, play(balls, shot), called);
}

// ---- physics ----------------------------------------------------------------------------------------------

test('the same shot always ends the same way, and leaves what it was given alone', () => {
  const run = () => {
    const balls = lay(rack(5, 0, false));
    const log = play(balls, hit(1, 0.013, 1, { side: 0.3, top: -0.4 }));
    return JSON.stringify([balls, log]);
  };
  const first = run();
  for (let n = 0; n < 5; n++) assert.equal(run(), first);
});

test('stepping a shot for the screen ends where playing it at once does', () => {
  const [a, b] = [lay(rack(9, 0, false)), lay(rack(9, 0, false))];
  const shot = hit(1, -0.02, 0.9);
  const log = play(a, shot);
  const seen = newLog();
  strike(b[0], shot);
  while (step(b, seen));
  assert.deepEqual(seen, log);
  assert.deepEqual(
    b.map((p) => [p.x, p.y, p.pocket]),
    a.map((p) => [p.x, p.y, p.pocket]),
  );
});

test('hard shots on crowded tables: energy only falls, nothing overlaps, leaves the table or rolls for ever', () => {
  const chance = random(7);
  for (let game = 0; game < 120; game++) {
    const balls: Ball[] = [];
    while (balls.length < 2 + (game % 15)) {
      const [x, y] = [R + chance() * (LENGTH - 2 * R), R + chance() * (WIDTH - 2 * R)];
      if (balls.every((b) => Math.hypot(b.x - x, b.y - y) > 2 * R))
        balls.push(ball(balls.length, x, y));
    }
    const a = chance() * 2 * Math.PI;
    strike(
      balls[0],
      hit(Math.cos(a), Math.sin(a), game % 3 ? 1 : chance(), {
        side: chance() * 2 - 1,
        top: chance() * 2 - 1,
      }),
    );
    let before = energy(balls);
    let steps = 0;
    for (const log = newLog(); step(balls, log); steps++) {
      const now = energy(balls);
      assert.ok(now <= before * (1 + 1e-6), `game ${game}: energy grew from ${before} to ${now}`);
      before = now;
      const there = balls.filter((b) => b.pocket < 0);
      for (const b of there) assert.ok(onTable(b.x, b.y), `game ${game}: ball at ${b.x}, ${b.y}`);
      there.forEach((p, i) =>
        there
          .slice(i + 1)
          .forEach((q) =>
            assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 2 * R - 0.01, `game ${game}: overlap`),
          ),
      );
    }
    assert.ok(steps < 240 * 30, `game ${game}: rolled for ${steps / 240} s`);
  }
});

test('a straight shot pots the ball, for every pocket', () => {
  POCKETS.forEach(({ x, y }, pocket) => {
    // from the middle of the table, but not exactly on it: the way to the middle pockets is straight up and down
    const d = Math.hypot(x - LENGTH / 2, y - MIDDLE);
    const [ux, uy] = [(x - LENGTH / 2) / d, (y - MIDDLE) / d];
    const balls = [
      ball(0, LENGTH / 2 - 150 * ux, MIDDLE - 150 * uy),
      ball(1, LENGTH / 2 + 50 * ux, MIDDLE + 50 * uy),
    ];
    assert.deepEqual(
      play(balls, hit(ux, uy, 0.35, { top: -0.4 })).potted,
      [{ id: 1, pocket }],
      `pocket ${pocket}`,
    );
  });
});

test('hitting the cue ball low brings it back, in the middle stops it, high sends it after', () => {
  const after = (top: number) => {
    const balls = [ball(0, 600, MIDDLE), ball(1, 700, MIDDLE)];
    play(balls, hit(1, 0, 0.35, { top }));
    return balls[0].x;
  };
  const spot = 700 - 2 * R;
  assert.ok(after(-1) < spot - 80, `low: ${after(-1)}`);
  assert.ok(Math.abs(after(-0.05) - spot) < 60, `middle: ${after(-0.05)}`);
  assert.ok(after(1) > spot + 80, `high: ${after(1)}`);
});

test('side spin changes the way off a cushion, to the side it was put on', () => {
  const after = (side: number) => {
    const balls = [ball(0, 500, 600)];
    play(balls, hit(0, -1, 0.3, { side }));
    return balls[0].x - 500;
  };
  assert.ok(Math.abs(after(0)) < 1e-6);
  assert.ok(after(1) > 40, `right: ${after(1)}`);
  assert.ok(Math.abs(after(1) + after(-1)) < 1e-6, 'left is the mirror of right');
});

test('more power rolls further, and the least still moves the ball', () => {
  let last = 0;
  for (const power of [0.05, 0.1, 0.2, 0.3]) {
    const balls = [ball(0, 100, MIDDLE)];
    strike(balls[0], hit(1, 0, power));
    let way = 0;
    let x = balls[0].x;
    for (const log = newLog(); step(balls, log); x = balls[0].x) way += Math.abs(balls[0].x - x);
    assert.ok(way > last + 10, `${power}: ${way} after ${last}`);
    last = way;
  }
});

test('the guide line shows where the ball really gets to', () => {
  const balls = [ball(0, 300, 300), ball(1, 900, 420), ball(2, 1200, 300)];
  const [dx, dy] = [600, 130];
  const seen = reach(balls, balls[0], dx, dy);
  assert.equal(seen.ball, 1);
  assert.ok(Math.abs(Math.hypot(seen.x - 900, seen.y - 420) - 2 * R) < 1e-6);
  assert.equal(play(balls, hit(dx, dy, 0.5)).first, 1);
  const alone = [ball(0, 300, 300)];
  assert.equal(reach(alone, alone[0], POCKETS[0].x - 300, POCKETS[0].y - 300).pocket, 0);
  assert.equal(reach(alone, alone[0], 1, 0).pocket, -1);
});

test('a hard break opens the rack', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const { fouls, spread, fell } = shoot(rack(seed, 0, false), hit(1, 0, 1));
    assert.ok(
      !fouls.includes('break') && (fell.length || spread >= 4),
      `seed ${seed}: ${spread} at a cushion`,
    );
  }
});

// ---- rules ------------------------------------------------------------------------------------------------

test('a rack: 15 balls, the 8 in the middle, both kinds in the back corners, nothing overlaps', () => {
  for (let seed = 0; seed < 50; seed++) {
    const { balls } = rack(seed, 0, false);
    const at = balls as Point[];
    assert.equal(at.length, 16);
    assert.ok(Math.abs(at[8][1] - MIDDLE) < 0.1);
    const back = [...at.keys()]
      .slice(1)
      .filter((n) => at[n][0] > at[8][0] + 3 * R)
      .sort((a, b) => at[a][1] - at[b][1]);
    assert.equal(back.length, 5);
    assert.notEqual(kind(back[0]), kind(back[4]));
    at.forEach((a, i) =>
      at.slice(i + 1).forEach((b) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) > 2 * R)),
    );
  }
  assert.notDeepEqual(rack(1, 0, false).balls, rack(2, 0, false).balls);
});

test('the first ball that goes down on the open table decides who plays what', () => {
  const { got, frame: next } = shoot(
    frame({ 0: [840, 600], 11: [840, 200], 1: [300, 300], 8: [1400, 400] }),
    hit(0, -1, 0.35, { top: -0.4 }),
  );
  assert.equal(got, 'stripes');
  assert.equal(next.turn, 0, 'and goes on');
  assert.deepEqual([groupOf(next, 0), groupOf(next, 1)], ['stripes', 'solids']);

  const second = shoot(
    frame({ 0: [840, 600], 11: [840, 200], 1: [300, 300], 8: [1400, 400] }, { turn: 1 }),
    hit(0, -1, 0.35, { top: -0.4 }),
  );
  assert.deepEqual(
    [groupOf(second.frame, 0), groupOf(second.frame, 1), second.frame.turn],
    ['solids', 'stripes', 1],
  );
});

const STRAIGHT = hit(0, -1, 0.35, { top: -0.4 }); // pots a ball at (840, 200) from (840, 600) in the top middle pocket
const HERE: Point = [840, 600];
const THERE: Point = [840, 200];

test('fouls: nothing hit, a wrong ball first, the 8 first, only the 8 left, no cushion, the cue ball down', () => {
  const rest = { 1: [300, 300], 9: [1300, 300], 8: [1400, 500] } as Record<number, Point>;
  const none = shoot(frame({ 0: HERE, ...rest }), hit(0, -1, 0.1));
  assert.deepEqual(none.fouls, ['nothing']);
  assert.deepEqual([none.frame.turn, none.frame.hand], [1, true]);

  const wrong = shoot(frame({ 0: HERE, ...rest, 9: THERE }, { group: 'solids' }), STRAIGHT);
  assert.deepEqual([wrong.fouls, wrong.frame.turn, wrong.frame.balls[9]], [['wrong'], 1, null]);

  const early = shoot(frame({ 0: [500, 600], ...rest, 8: [500, 300] }), hit(0, -1, 0.2));
  assert.ok(early.fouls.includes('early') && !early.end);

  const only = shoot(
    frame({ 0: [500, 600], 9: [500, 300], 8: [1400, 500] }, { group: 'solids' }),
    hit(0, -1, 0.2),
  );
  assert.ok(only.fouls.includes('only-eight'));

  const soft = shoot(frame({ 0: HERE, ...rest, 1: [840, 500] }), hit(0, -1, 0.1));
  assert.deepEqual([soft.first, soft.fouls], [1, ['cushion']]);

  const scratch = shoot(frame({ 0: [840, 300], ...rest }), hit(0, -1, 0.3));
  assert.ok(
    scratch.fouls.includes('scratch') && scratch.frame.hand && scratch.frame.balls[0],
    'the cue ball is back',
  );
});

test('a ball that goes down with a foul does not decide the groups', () => {
  const before = frame({ 0: HERE, 11: THERE, 1: [300, 300], 8: [1400, 400] });
  const balls = lay(before);
  const log = play(balls, STRAIGHT);
  log.potted.push({ id: 0, pocket: 1 });
  balls[0].pocket = 1;
  const { got, frame: next } = judge(before, balls, log, -1);
  assert.deepEqual([got, next.group, next.turn, next.hand], [null, null, 1, true]);
});

test("potting only the other one's ball ends the turn, without a foul", () => {
  const before = frame({ 0: HERE, 1: [300, 300], 9: THERE, 8: [1400, 400] }, { group: 'solids' });
  const balls = lay(before);
  const log = { ...play(balls, STRAIGHT), first: 1 };
  const { fouls, frame: next } = judge(before, balls, log, -1);
  assert.deepEqual([fouls, next.turn, next.hand], [[], 1, false]);
});

test('the 8 wins at the end, and loses too early, with a foul and in a pocket that was not called', () => {
  const last = { 0: HERE, 8: THERE, 9: [300, 300] } as Record<number, Point>;
  const won = shoot(frame(last, { group: 'solids' }), STRAIGHT);
  assert.deepEqual([won.end, won.frame.winner, won.frame.stage], ['won', 0, 'over']);
  const early = shoot(frame({ ...last, 1: [1300, 300] }, { group: 'solids' }), STRAIGHT);
  assert.deepEqual([early.end, early.frame.winner], ['early', 1]);
  const called = frame(last, { group: 'solids', call: true });
  assert.equal(shoot(called, STRAIGHT, 1).end, 'won');
  const other = shoot(called, STRAIGHT, 4);
  assert.deepEqual([other.end, other.frame.winner], ['pocket', 1]);
  const balls = lay(called);
  const log = play(balls, STRAIGHT);
  log.potted.push({ id: 0, pocket: 1 });
  assert.deepEqual(
    [judge(called, balls, log, 1).end, judge(called, balls, log, 1).frame.winner],
    ['foul', 1],
  );
});

test('the break: too soft means a new rack for the other one, the 8 comes back', () => {
  const start = rack(3, 0, false);
  const soft = shoot(start, hit(1, 0, 0.12));
  assert.deepEqual(soft.fouls, ['break']);
  assert.deepEqual(
    [soft.frame.stage, soft.frame.turn, soft.frame.balls.filter(Boolean).length],
    ['break', 1, 16],
  );

  const balls = lay(start);
  const log = play(balls, hit(1, 0, 1));
  balls[8].pocket = 2;
  log.potted = [{ id: 8, pocket: 2 }];
  const eight = judge(start, balls, log, -1);
  assert.deepEqual([eight.end, eight.frame.turn], [null, 0]);
  assert.ok(eight.frame.balls[8]);
  assert.match(tell(eight, start, false), /The 8 comes back to the table/);
});

test('odd cases, by what went down: at the break, on the open table, and with the 8', () => {
  /** What the rules make of a shot that is only told: the ball hit first, what went down, whether a cushion was reached. */
  const ruled = (before: Frame, first: number, down: number[], cushions = 2) => {
    const after = lay(before);
    for (const id of down) after[id].pocket = 1;
    const potted = down.map((id) => ({ id, pocket: 1 }));
    return judge(before, after, { first, cushions, potted }, 1);
  };
  const start = rack(3, 0, false);
  const scratched = ruled(start, 1, [3, 0]);
  assert.deepEqual(
    [scratched.fouls, scratched.frame.group, scratched.frame.turn, scratched.frame.hand],
    [['scratch'], null, 1, true],
    'the cue ball down at the break: a foul, and the 3 stays down',
  );
  assert.equal(scratched.frame.balls[3], null);
  const both = ruled(start, 1, [8, 0]);
  assert.deepEqual([both.end, both.frame.turn, both.frame.hand], [null, 1, true]);
  const [white, eight] = [both.frame.balls[0]!, both.frame.balls[8]!];
  assert.ok(Math.hypot(white[0] - eight[0], white[1] - eight[1]) >= 2 * R, 'both come back');
  const lucky = ruled(start, 1, [3, 12]);
  assert.deepEqual([lucky.got, lucky.frame.group, lucky.frame.turn], [null, null, 0]);

  const open = frame({
    0: HERE,
    2: [300, 300],
    3: THERE,
    8: [1400, 400],
    9: [300, 600],
    10: [900, 700],
  });
  assert.equal(ruled(open, 3, [9, 3]).got, 'stripes', 'the first of both kinds decides');
  assert.deepEqual(
    ruled(open, 8, [3]).fouls,
    ['early'],
    'the 8 first is a foul, also when it is open',
  );
  assert.equal(ruled(open, 3, [3, 8]).end, 'early');

  const one = frame({ 0: HERE, 3: THERE, 8: [1400, 400], 9: [300, 600] }, { group: 'solids' });
  assert.deepEqual([ruled(one, 3, [3, 8]).end, ruled(one, 3, [3, 8]).frame.winner], ['early', 1]);
  assert.deepEqual([ruled(one, 3, [3]).frame.turn, targets(ruled(one, 3, [3]).frame)], [0, [8]]);
  assert.deepEqual(
    ruled(one, 9, [3]).frame.turn,
    1,
    'its own ball after a wrong first hit does not count',
  );

  const last = frame({ 0: HERE, 8: THERE, 9: [300, 600] }, { group: 'solids' });
  const missed = ruled(last, 8, [0]);
  assert.deepEqual(
    [missed.end, missed.fouls],
    [null, ['scratch']],
    'only the 8 itself ends the game',
  );
  assert.equal(ruled(last, 9, [8]).end, 'foul');
  assert.deepEqual([ruled(last, 8, [9]).frame.turn, ruled(last, 8, [9]).fouls], [1, []]);
  // all stripes went down with fouls before anybody had a group
  const gone = frame({ 0: HERE, 3: THERE, 8: [1400, 400] });
  const got = ruled(gone, 3, [3]);
  assert.deepEqual([got.got, targets(got.frame), targets(got.frame, 1)], ['solids', [8], [8]]);
});

test('the cue ball in hand finds free room, at the break behind the line', () => {
  const start = rack(3, 0, false);
  assert.deepEqual(place(start, 5000, -50), [HEAD, R]);
  const open = frame({ 0: HERE, 1: THERE, 8: [1400, 400] });
  const [x, y] = place(open, 845, 205)!;
  assert.ok(Math.hypot(x - 840, y - 200) >= 2 * R && Math.hypot(x - 845, y - 205) < 2 * R + 10);
});

// ---- texts ------------------------------------------------------------------------------------------------

test('what happened, in words', () => {
  const open = frame({ 0: HERE, 11: THERE, 1: [300, 300], 8: [1400, 400] });
  const potted = shoot(open, STRAIGHT);
  assert.equal(
    tell(potted, open, false),
    'You potted the 11. You play stripes (9 to 15) from now on. You go on.',
  );
  assert.equal(
    tell(potted, open, true),
    'Player 1 potted the 11. Player 1 plays stripes (9 to 15) from now on. Player 1 goes on.',
  );
  const miss = shoot(open, hit(0, 1, 0.05));
  assert.equal(
    tell(miss, open, false),
    'Foul: the cue ball hit no other ball. The bot may put the cue ball anywhere.',
  );
  const last = frame({ 0: HERE, 8: THERE, 9: [300, 300] }, { group: 'stripes', turn: 1 });
  assert.equal(tell(shoot(last, STRAIGHT), last, false), 'The bot potted the 8. The bot wins.');
  assert.equal(task(last), 'Only the 8 is left');
  assert.equal(task(open), 'Hit any ball but the 8 first');
  assert.equal(new Set([0, 1, 2, 3, 4, 5].map((p) => pocketName(p, true))).size, 6);
});

test('a break that is no good and takes the cue ball down does not say that nothing went down', () => {
  const start = rack(3, 0, false);
  const after = lay(start);
  after[0].pocket = 0;
  const verdict = judge(
    start,
    after,
    { first: 1, cushions: 0, potted: [{ id: 0, pocket: 0 }] },
    -1,
  );
  assert.equal(
    tell(verdict, start, false),
    'No numbered ball went down and fewer than 4 reached a cushion, so the balls are set up again. Foul: the cue ball went down. The bot breaks now.',
  );
});

test('where the cue points and what is left, for a screen reader', () => {
  assert.equal(
    pointing(3, 0, false),
    'The cue points at the 3, which would go to the top left pocket.',
  );
  assert.equal(pointing(3, -1, false), 'The cue points at the 3.');
  assert.equal(pointing(0, 0, true), 'The cue points at the top right pocket.');
  assert.equal(pointing(0, -1, true), 'The cue points at a cushion.');
  assert.equal(left('solids', 2), 'solids (1 to 7), 2 left');
  assert.equal(left('stripes', 0), 'only the 8 left');
  assert.equal(left(null, 0), 'no group yet');
});

// ---- save -------------------------------------------------------------------------------------------------

test('a save comes back as it was', () => {
  const { frame: played } = shoot(rack(4, 0, true), hit(1, 0.01, 1));
  const save = {
    rival: 'hard' as const,
    call: true,
    row: { easy: 3, medium: 0, hard: 1 },
    game: { rival: 'medium' as const, frame: played },
  };
  assert.deepEqual(readSave(JSON.parse(JSON.stringify(save))), save);
  const start = rack(4, 1, false);
  assert.deepEqual(readSave({ game: { rival: 'friend', frame: start } }).game?.frame, start);
});

test('a save that makes no sense is left out, field by field', () => {
  const fresh = {
    rival: 'easy',
    call: false,
    row: { easy: 0, medium: 0, hard: 0 },
    game: undefined,
  };
  for (const bad of [
    undefined,
    null,
    5,
    'x',
    [],
    {},
    { rival: 'god', call: 1, row: { easy: -1, medium: 1.5, hard: '9' }, game: 7 },
  ])
    assert.deepEqual(readSave(bad), fresh);
  assert.equal(readSave({ row: { hard: 1e300 } }).row.hard, 9999);

  const good = frame({ 0: HERE, 8: THERE, 9: [300, 300] });
  const read = (more: object) =>
    readSave({ game: { rival: 'easy', frame: { ...good, ...more } } }).game;
  assert.ok(read({}));
  const balls = (more: Record<number, unknown>) => ({
    balls: good.balls.map((b, n) => (n in more ? more[n] : b)),
  });
  for (const [name, more] of Object.entries({
    'no cue ball': balls({ 0: null }),
    'no 8': balls({ 8: null }),
    'two balls in one place': balls({ 9: HERE }),
    'a ball in the rubber': balls({ 9: [5, 300] }),
    'a ball far away': balls({ 9: [1e9, 300] }),
    'not a number': balls({ 9: [NaN, 300] }),
    'text for a number': balls({ 9: ['300', 300] }),
    'three numbers': balls({ 9: [300, 300, 1] }),
    'too few balls': { balls: good.balls.slice(1) },
    'too many balls': { balls: [...good.balls, null] },
    'no balls': { balls: undefined },
    'a third player': { turn: 2 },
    'an unknown stage': { stage: 'late' },
    'a game that is over': { stage: 'over' },
    'an unknown group': { group: 'all' },
    'no group': { group: undefined },
    hand: { hand: 'yes' },
    call: { call: 1 },
    'a seed with a comma': { seed: 1.5 },
    'a large seed': { seed: 2 ** 32 },
    'a seed below zero': { seed: -1 },
  }))
    assert.equal(read(more), undefined, name);
  assert.equal(readSave({ game: { rival: 'nobody', frame: good } }).game, undefined);
});

// ---- bot --------------------------------------------------------------------------------------------------

function decide(before: Frame, level: Level) {
  const thoughts = think(before, level);
  let next = thoughts.next();
  while (!next.done) next = thoughts.next();
  return next.value;
}

test('the bot finds the same shot again, and always a possible one', () => {
  for (const level of ['easy', 'medium', 'hard'] as const) {
    let now = rack(11, 1, true);
    for (let n = 0; n < 6 && now.stage !== 'over'; n++) {
      const plan = decide(now, level);
      if (n < 2) assert.deepEqual(decide(now, level), plan);
      assert.ok(
        plan.shot.power > 0 && plan.shot.power <= 1 && Math.hypot(plan.shot.dx, plan.shot.dy) > 0,
      );
      if (!now.hand) assert.deepEqual(plan.at, now.balls[0]);
      now = { ...now, balls: [plan.at, ...now.balls.slice(1)] };
      assert.ok(
        now.balls.every(
          (b, i) => !i || !b || Math.hypot(b[0] - plan.at[0], b[1] - plan.at[1]) >= 2 * R - 0.01,
        ),
      );
      now = shoot(now, plan.shot, plan.pocket).frame;
    }
  }
});

test('the bot pots an easy 8 in the pocket it calls', () => {
  const last = frame(
    { 0: HERE, 8: THERE, 9: [300, 300] },
    { group: 'stripes', turn: 1, call: true },
  );
  const plan = decide(last, 'hard');
  assert.equal(shoot(last, plan.shot, plan.pocket).end, 'won');
});

test('the bot also calls the pocket when the 8 can only go in over a cushion', () => {
  const last = (call: boolean) =>
    frame(
      { 0: [819, 176], 8: [1250, 406], 9: [1015, 231], 10: [1035, 291], 11: [1055, 351] },
      { group: 'stripes', turn: 1, seed: 1, call },
    );
  for (const call of [false, true]) {
    const plan = decide(last(call), 'hard');
    assert.equal(shoot(last(call), plan.shot, plan.pocket).end, 'won', `call: ${call}`);
  }
});

test('the bot still plays when no ball can be potted', () => {
  // its ball is behind a wall of others
  const wall = Object.fromEntries(
    [9, 10, 11, 12, 13, 14, 15].map((n, i) => [n, [700, 230 + i * 60] as Point]),
  );
  const plan = decide(
    frame({ 0: [200, MIDDLE], 1: [800, MIDDLE], 8: [1500, 700], ...wall }, { group: 'solids' }),
    'medium',
  );
  assert.ok(plan.shot.power > 0);
  assert.deepEqual(targets(frame({ 0: [200, 420], 8: [1500, 700] }, { group: 'solids' })), [8]);
});

test('whole games between bots come to an end, and every state in between can be saved', () => {
  for (const seed of [21, 22]) {
    let now = rack(seed, 0, seed % 2 === 1);
    for (let n = 0; now.stage !== 'over'; n++) {
      assert.ok(n < 200, 'it never ends');
      assert.deepEqual(
        readSave(JSON.parse(JSON.stringify({ game: { rival: 'easy', frame: now } }))).game?.frame,
        now,
      );
      const { at, shot, pocket } = decide(now, now.turn ? 'medium' : 'easy');
      now = shoot({ ...now, balls: [at, ...now.balls.slice(1)] }, shot, pocket).frame;
    }
    assert.ok(now.winner !== null);
  }
});

test('any table that a changed save can hold is played on without a fault', () => {
  const chance = random(99);
  const pick = <T,>(all: T[]) => all[Math.floor(chance() * all.length)];
  let played = 0;
  for (let n = 0; n < 150; n++) {
    const balls = Array.from({ length: 16 }, (_, i): Point | null =>
      i && i !== 8 && chance() < 0.6 ? null : [chance() * LENGTH, chance() * WIDTH],
    );
    const { game } = readSave({
      game: {
        rival: 'easy',
        frame: frame(balls as never, {
          group: pick([null, 'solids', 'stripes']),
          hand: chance() < 0.5,
          call: chance() < 0.5,
          turn: pick([0, 1]),
        }),
      },
    });
    if (!game) continue;
    played++;
    const { at, shot, pocket } = decide(game.frame, pick(['easy', 'medium']));
    const result = shoot(
      { ...game.frame, balls: [at, ...game.frame.balls.slice(1)] },
      shot,
      pocket,
    );
    assert.ok(tell(result, game.frame, false) && task(game.frame));
  }
  assert.ok(played > 20, `only ${played} tables were possible`);
});
