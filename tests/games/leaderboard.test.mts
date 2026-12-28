// run: npx tsx --test tests/games/leaderboard.test.mts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLeaderboard, type Score } from '../../src/lib/games/leaderboard.ts';

/** A server that knows whether the account is on it, and what was asked. */
function setup({ enabled = false, signedIn = true } = {}) {
  const server = {
    enabled,
    scores: {} as Record<string, number>,
    asked: [] as string[],
    status: 0,
    down: false,
    body: undefined as unknown,
  };
  const json = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status });
  const board = createLeaderboard(
    async (url, init) => {
      const path = new URL(url).pathname.replace('/v1/leaderboards/', '');
      const method = init?.method ?? 'GET';
      server.asked.push(`${method} ${path}`);
      if (server.down) throw new TypeError('fetch failed');
      if (server.status) return json(server.status, { message: 'No.' });
      if (path === '@me') {
        if (method === 'GET') return json(200, { enabled: server.enabled });
        server.enabled = method === 'PUT';
        if (!server.enabled) server.scores = {};
        return json(204);
      }
      if (method === 'GET') return json(200, server.body);
      if (!server.enabled) return json(403, { message: 'Off.' });
      server.scores[path] = JSON.parse(init!.body as string).score;
      return json(200, { rank: 1, score: server.scores[path] });
    },
    () => signedIn,
  );
  return { server, board };
}
const snake = (score: number, board = 'fast-walls'): Score => ({ game: 'snake', board, score });

test('sends no score of somebody who has not switched it on, and asks only once', async () => {
  const { server, board } = setup();
  await board.submit(snake(4));
  await board.submit(snake(5));
  assert.deepEqual(server.asked, ['GET @me']);
});

test('asks nothing at all when signed out', async () => {
  const { server, board } = setup({ signedIn: false });
  await board.submit(snake(4));
  assert.equal(await board.joined(), undefined);
  assert.deepEqual(server.asked, []);
});

test('switched on it sends nothing from before, then every new score, switched off nothing', async () => {
  const { server, board } = setup();
  await board.submit(snake(50));
  assert.equal(await board.joined(), false);
  await board.join();
  await board.submit(snake(4), snake(9, 'slow-open'));
  assert.deepEqual(
    server.scores,
    { 'snake/fast-walls': 4, 'snake/slow-open': 9 },
    "the 50 may be somebody else's",
  );
  await board.submit(snake(6));
  assert.equal(server.scores['snake/fast-walls'], 6);
  await board.leave();
  server.asked.length = 0;
  await board.submit(snake(7));
  assert.deepEqual([server.asked, server.scores, await board.joined()], [[], {}, false]);
});

test('the best scores of the device go only when the person says so, and it says when they did not', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { server, board } = setup();
  await board.join();
  assert.deepEqual(server.scores, {});
  server.status = 429;
  await assert.rejects(board.add([snake(4), snake(9, 'slow-open')]), /Not all of them/);
  server.status = 0;
  await board.add([snake(4), snake(9, 'slow-open')]);
  assert.deepEqual(server.scores, { 'snake/fast-walls': 4, 'snake/slow-open': 9 });
  server.status = 400;
  await assert.rejects(
    board.add([snake(9999)]),
    /did not take all of them/,
    'an impossible score is not added',
  );
  server.status = 0;
  await board.add([snake(6)]);
  server.enabled = false;
  await assert.rejects(board.add([snake(4)]), /switched off on another device/);
});

test('a worse score does not replace a better one that waits', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { server, board } = setup({ enabled: true });
  server.down = true;
  const mine = (score: number): Score => ({
    game: 'minesweeper',
    board: 'expert',
    score,
    better: 'low',
  });
  await board.submit({ ...snake(9), better: 'high' }, mine(60_000));
  await board.submit({ ...snake(3), better: 'high' }, mine(90_000));
  server.down = false;
  await board.submit(mine(70_000));
  assert.deepEqual(server.scores, { 'snake/fast-walls': 9, 'minesweeper/expert': 60_000 });
});

test('asks again for the page: another device may have changed the switch', async () => {
  const { server, board } = setup();
  assert.equal(await board.joined(), false);
  server.enabled = true;
  assert.equal(await board.joined(), false);
  assert.equal(await board.joined(true), true);
  await board.submit(snake(4));
  assert.deepEqual(server.scores, { 'snake/fast-walls': 4 });
});

test('switched off on another device: the refusal is believed', async () => {
  const { server, board } = setup({ enabled: true });
  await board.submit(snake(4));
  server.enabled = false;
  await board.submit(snake(5));
  assert.equal(await board.joined(), false);
  server.asked.length = 0;
  await board.submit(snake(6));
  assert.deepEqual(server.asked, []);
});

test('what could not be sent goes with the next one, only its newest score, and an impossible score is not tried again', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { server, board } = setup({ enabled: true });
  server.down = true;
  await board.submit(snake(4));
  server.down = false;
  server.status = 503;
  await assert.rejects(board.joined(), /No\./);
  server.status = 0;
  await board.submit(snake(5));
  assert.deepEqual(server.scores, { 'snake/fast-walls': 5 });
  server.status = 400;
  await board.submit(snake(9999));
  server.status = 0;
  await board.submit(snake(3, 'slow-walls'));
  assert.deepEqual(server.scores, { 'snake/fast-walls': 5, 'snake/slow-walls': 3 });
});

test('a server without leaderboards has none, and a refusal while switching says why', async () => {
  const { server, board } = setup();
  server.status = 404;
  assert.equal(await board.joined(), undefined);
  server.status = 403;
  await assert.rejects(board.join(), /No\./);
  await assert.rejects(board.leave(), /No\./);
  server.down = true;
  await assert.rejects(board.ranking('snake', 'fast-walls'), /Could not connect/);
});

test('takes only places that make sense from an answer', async () => {
  const { server, board } = setup();
  const user = { username: 'mira' };
  server.body = {
    better: 'high',
    top: [
      { rank: 1, user, score: 5 },
      { rank: '1', user, score: 5 },
      { rank: 2, user: {}, score: 4 },
      null,
      7,
    ],
    me: { rank: 3, score: 2 },
  };
  assert.deepEqual(await board.ranking('snake', 'fast-walls'), {
    top: [{ rank: 1, name: 'mira', score: 5 }],
    me: { rank: 3, score: 2 },
  });
  for (const body of [undefined, null, 5, 'x', [], { top: 'x', me: null }]) {
    server.body = body;
    assert.deepEqual(await board.ranking('snake', 'fast-walls'), { top: [], me: undefined });
  }
});
