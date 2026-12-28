// what the server pushes about servers and people, applied to what the app has. run: npx tsx tests/changes.test.mts
import assert from 'node:assert/strict';
import {
  changeMembers,
  changeSelf,
  isChange,
  takeOver,
  withChanges,
  type Change,
} from '../src/lib/changes.ts';
import { emitter } from '../src/lib/events.ts';
import { WebSocketOP as OP } from '../src/lib/types/values.ts';

const person = (id: string, username = id): any => ({
  id,
  username,
  avatar: '',
  roles: 0,
  disabled: false,
  deleted: false,
  bot: false,
  system: false,
});
const guild = (id: string, members: string[], secret: string[] = []): any => ({
  id,
  name: id,
  icon: null,
  memberCount: members.length,
  members,
  ownerId: 'u1',
  deleted: false,
  channels: [
    { id: 'c' + id, members: [], permissions: 1 },
    { id: 'p' + id, members: secret, permissions: 0 },
  ],
});
const me = {
  ...person('u1'),
  handle: 'u1@a.example',
  guilds: [guild('g1', ['u1', 'u2'], ['u1', 'u2']), guild('g3', ['u1'])],
};
const ids = (u: any) => u.guilds.map((g: any) => g.id);
const frozen = JSON.stringify(me);

for (const op of [9, 10, 11, 12, 13, 14]) assert.ok(isChange({ op }), `op ${op}`);
for (const op of [0, 1, 3, 4, 5, 6, 8, 15]) assert.ok(!isChange({ op }), `op ${op}`);

// joining: once, also when it is said twice
const joined = { op: OP.MEMBER_JOIN, d: { guildId: 'g1', user: person('u9'), memberCount: 3 } };
let now: any = changeSelf(changeSelf(me, joined), joined);
assert.deepEqual(now.guilds[0].members, ['u1', 'u2', 'u9']);
assert.equal(now.guilds[0].memberCount, 3);
assert.equal(now.guilds[1], me.guilds[1], 'the other server is left alone');
assert.deepEqual(
  changeMembers([person('u2')], 'g1', joined).map((u) => u.id),
  ['u2', 'u9'],
);
assert.deepEqual(
  changeMembers([person('u2')], 'g3', joined).map((u) => u.id),
  ['u2'],
  'another server',
);
assert.equal(
  changeMembers([person('u9', 'old')], 'g1', joined)[0].username,
  'u9',
  'the newest name',
);

// leaving: also out of the private channels, or coming back would look like being in them
const left = { op: OP.MEMBER_LEAVE, d: { guildId: 'g1', userId: 'u2', memberCount: 1 } };
now = changeSelf(me, left);
assert.deepEqual(now.guilds[0].members, ['u1']);
assert.equal(now.guilds[0].memberCount, 1);
assert.deepEqual(now.guilds[0].channels[1].members, ['u1']);
const byUs = { op: OP.MEMBER_LEAVE, d: { guildId: 'g1', userId: 'u2' } };
assert.equal(
  changeSelf(changeSelf(me, byUs), byUs).guilds[0].memberCount,
  1,
  'removed by this tab',
);
assert.deepEqual(
  changeMembers([person('u1'), person('u2')], 'g1', left).map((u) => u.id),
  ['u1'],
);
assert.deepEqual(
  changeMembers([person('u1'), person('u2')], 'g3', left).map((u) => u.id),
  ['u1', 'u2'],
);

// a server that is gone, twice
const gone = { op: OP.GUILD_DELETE, d: { guildId: 'g1' } };
assert.deepEqual(ids(changeSelf(changeSelf(me, gone), gone)), ['g3']);

// a new one stands where the server lists it, and takes the place of the one we have
const made = { op: OP.GUILD_CREATE, d: guild('g2', ['u1']) };
assert.deepEqual(ids(changeSelf(changeSelf(me, made), made)), ['g1', 'g2', 'g3']);
assert.equal(
  changeSelf(me, { op: OP.GUILD_CREATE, d: { ...guild('g1', []), name: 'new' } }).guilds[0].name,
  'new',
);
// the push leaves out who is in it, as they can be too many. Who we know stays, and the count is right either way
const { members: _, ...pushed } = { ...guild('g2', ['u1']), memberCount: 500 };
now = changeSelf(me, { op: OP.GUILD_CREATE, d: pushed });
assert.deepEqual(now.guilds[1].members, []);
now = changeSelf(now, { op: OP.MEMBER_LEAVE, d: { guildId: 'g2', userId: 'u7' } });
assert.equal(
  now.guilds[1].memberCount,
  500,
  'removed by this tab, of whom we only know that there are many',
);
now = changeSelf(now, {
  op: OP.MEMBER_JOIN,
  d: { guildId: 'g2', user: person('u1'), memberCount: 500 },
});
assert.deepEqual(now.guilds[1].members, ['u1']);
now = changeSelf(me, { op: OP.GUILD_CREATE, d: { ...pushed, id: 'g1' } });
assert.deepEqual([now.guilds[0].members, now.guilds[0].memberCount], [['u1', 'u2'], 500]);

// a new name and icon, and whatever else a newer server says about it
const renamed = {
  op: OP.GUILD_UPDATE,
  d: { id: 'g1', name: 'New', icon: 'https://a.example/i.png', later: 1 },
};
now = changeSelf(me, renamed).guilds[0];
assert.deepEqual(
  [now.name, now.icon, now.later, now.members],
  ['New', 'https://a.example/i.png', 1, ['u1', 'u2']],
);

// a person: us, or someone in the list
const update = (id: string) => ({
  op: OP.USER_UPDATE,
  d: { ...person(id, 'new-name'), avatar: 'https://a.example/a.png' },
});
now = changeSelf(me, update('u1'));
assert.deepEqual(
  [now.username, now.avatar, now.handle, ids(now)],
  ['new-name', 'https://a.example/a.png', 'u1@a.example', ['g1', 'g3']],
);
assert.equal(changeSelf(me, update('u2')), me, 'someone else');
assert.equal(
  changeMembers([person('u1'), person('u2')], 'g1', update('u2'))[1].username,
  'new-name',
);
const list = [person('u1')];
assert.equal(changeMembers(list, 'g1', update('u5')), list, 'nobody we show');

// about a server we do not have (told before it was shown to us, or after it was gone), or an opcode of a newer server
for (const c of [joined, left, renamed]
  .map(({ op, d }: any) => ({ op, d: { ...d, id: 'g9', guildId: 'g9' } }))
  .concat({ op: 77, d: null } as any))
  assert.equal(changeSelf(me, c), me);
assert.equal(changeMembers(list, 'g1', { op: 77, d: null }), list);
assert.equal(JSON.stringify(me), frozen, 'nothing is changed in place');

// an answer can be older than what was pushed while it was on its way
{
  const pushed = emitter<Change>();
  let answer = (_: any) => {};
  const asked = withChanges(pushed, () => new Promise<any>((r) => (answer = r)), changeSelf);
  pushed.emit(gone);
  pushed.emit(joined);
  answer(me);
  assert.deepEqual(ids(await asked), ['g3']);
  pushed.emit(made); // nobody listens any more
  assert.deepEqual(
    ids(await withChanges(pushed, async () => me, changeSelf)),
    ['g1', 'g3'],
    'and what came before it is in it',
  );
  await assert.rejects(
    withChanges(
      pushed,
      async () => {
        throw new Error('offline');
      },
      changeSelf,
    ),
    /offline/,
  );

  // connected again while it was on its way: what happened in between was not pushed, so ask once more
  let times = 0;
  const again = await withChanges(
    pushed,
    async () => {
      if (++times === 1) for (const c of [made, { op: OP.HELLO, d: {} }]) pushed.emit(c);
      else pushed.emit(gone);
      return times === 1 ? me : { ...me, username: 'newer' };
    },
    changeSelf,
  );
  assert.deepEqual([times, again.username, ids(again)], [2, 'newer', ['g3']]);
}

// what this tab did itself: its push can be missing, or come first and be followed by something newer
{
  const pushed = emitter<Change>();
  const done: Change[] = [];
  const own = { op: OP.MEMBER_LEAVE, d: { guildId: 'g1', userId: 'u2' } };
  const send = async (o: { status: number; push?: Change[] }, also?: number) => {
    done.length = 0;
    const res = await takeOver(
      pushed,
      (c) => void done.push(c),
      own,
      Promise.resolve().then(
        () => (o.push?.forEach(pushed.emit), { ok: o.status < 300, status: o.status }),
      ),
      also,
    );
    return res?.status;
  };
  assert.equal(await send({ status: 204 }), 204);
  assert.deepEqual(done, [own], 'nobody told us');
  await send({ status: 204, push: [left] });
  assert.deepEqual(done, [], 'the push has it, and maybe that they are back');
  await send({
    status: 204,
    push: [
      { op: OP.MEMBER_LEAVE, d: { guildId: 'g1', userId: 'u3' } },
      { op: OP.MEMBER_JOIN, d: { guildId: 'g1', user: person('u2') } },
    ],
  });
  assert.deepEqual(done, [own], 'about someone else');
  await send({ status: 403 });
  await send({ status: 404 });
  assert.deepEqual(done, [], 'refused');
  await send({ status: 404 }, 404);
  assert.deepEqual(done, [own], 'already so');
}
console.log('changes test passed');
