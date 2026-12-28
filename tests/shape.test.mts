// what a server sends is brought into a shape that can be drawn: nothing it can leave out, mix up or repeat breaks a page
import assert from 'node:assert/strict';
import {
  entry,
  frame,
  gif,
  gifCategories,
  limited,
  list,
  message,
  messagePage,
  sealed,
  self,
  user,
} from '../src/lib/api/shape.ts';

/** what no field is meant to hold */
const junk = [undefined, null, true, 7, NaN, '', 'x', [], [null], {}, { id: 5 }, () => 1];

const author = { id: 'u2', username: 'mira', handle: 'mira', avatar: null, roles: 0 };
const good = {
  id: 'm1',
  channelId: 'c1',
  guildId: 'g1',
  content: 'hi',
  author,
  embeds: [],
  mentions: {},
  createdAt: '2026-12-25T10:00:00Z',
  later: 1,
};
const guild = {
  id: 'g1',
  name: 'HQ',
  icon: null,
  ownerId: 'u1',
  members: ['u1'],
  channels: [{ id: 'c1', name: 'general', members: ['u1'], permissions: 1 }],
};

/** What the pages do with a message. */
function draw(m: NonNullable<ReturnType<typeof message>>) {
  new Date(m.createdAt).toISOString();
  m.author.username.localeCompare('x');
  m.content.replace(/x/, '').trim();
  Object.keys(m.mentions);
  for (const e of m.embeds) if (e.image) assert.equal(typeof e.image.url, 'string');
}

assert.deepEqual(
  { ...message(good) },
  good,
  'an honest message stays as it is, with the fields of newer servers',
);
for (const field of Object.keys(good)) {
  for (const bad of junk) {
    const m = message({ ...good, [field]: bad });
    if (m) draw(m);
    else assert.ok(['id', 'channelId', 'createdAt'].includes(field), `${field} ${String(bad)}`);
  }
}
for (const bad of junk) {
  const e = message({
    ...good,
    embeds: [bad, { type: 'image', image: bad }, { type: 'image', image: { url: bad } }],
  })!;
  draw(e);
  for (const shape of [message, sealed, user, self, entry, gif])
    assert.equal(shape(bad), undefined);
  assert.deepEqual([list(bad, entry), gifCategories(bad)], [[], []]);
  assert.equal(messagePage(bad), undefined);
}
assert.equal(message({ ...good, author: null })!.author.username, 'Unknown user');
assert.equal(message({ ...good, content: 'x'.repeat(1e6) })!.content.length, 40_000);
assert.equal(
  Object.keys(
    message({
      ...good,
      mentions: Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`u${i}`, 'mira'])),
    })!.mentions,
  ).length,
  50,
);
// an id is part of an address
for (const id of ['../../auth/logout', 'a/b', 'a b', '..', 'x'.repeat(129), 'm1?x'])
  assert.equal(message({ ...good, id }), undefined, id);
assert.equal(
  message({ ...good, guildId: '../../auth/logout' })!.guildId,
  null,
  'a click on the overlay goes there',
);
for (const id of ['g123', 'g123@b.example', '5c1d-_9', '-Ab_9'])
  assert.equal(entry({ id })?.id, id);

// a page of the log: one broken message does not take the others along, and none is there twice
{
  const page = messagePage({
    currentPage: 1,
    pages: 'x',
    messages: [good, null, { ...good, id: 'm2', createdAt: 'never' }, good, { ...good, id: 'm3' }],
  })!;
  assert.deepEqual(
    page.messages.map((m) => m.id),
    ['m1', 'm3'],
  );
  assert.equal(page.pages, 0);
  const many = messagePage({
    messages: Array.from({ length: 5000 }, (_, i) => ({ ...good, id: `m${i}` })),
  })!;
  assert.deepEqual([many.messages.length, many.messages.at(-1)!.id], [200, 'm4999']);
}

// who is signed in, and where they are
{
  assert.deepEqual(self({ ...author, guilds: [guild] })!.guilds, [guild]);
  for (const bad of junk) {
    const me = self({
      ...author,
      username: bad,
      guilds: [
        bad,
        guild,
        guild,
        { ...guild, id: 'g2', name: bad, icon: bad, channels: bad },
        { ...guild, id: 'g3', channels: [bad, { id: 'c1', name: bad, members: bad }] },
      ],
    })!;
    assert.deepEqual(
      me.guilds.map((g) => g.id),
      ['g1', 'g2', 'g3'],
    );
    for (const g of me.guilds) {
      g.name.trim();
      for (const c of g.channels) c.members.includes('u1');
    }
    me.username.localeCompare('x');
    assert.deepEqual(self({ ...author, guilds: bad })!.guilds, []);
  }
}

// the socket
{
  const wire = {
    id: 'm1',
    channelId: 'd1',
    author,
    createdAt: good.createdAt,
    encrypted: true,
    ciphertext: { deviceId: 'a', type: 1, body: 'x' },
  };
  assert.deepEqual(frame({ op: 3, d: good })!.d, good);
  assert.deepEqual(frame({ op: 3, d: wire })!.d.ciphertext, wire.ciphertext);
  assert.equal(frame({ op: 3, d: { ...wire, createdAt: 'never' } }), undefined);
  assert.equal(frame({ op: 3, d: { ...wire, author: null } }), undefined);
  assert.equal(frame({ op: 3, d: { ...wire, ciphertext: { body: 5 } } })!.d.ciphertext, null);
  for (const bad of junk)
    for (const op of [3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14])
      assert.equal(frame({ op, d: bad }), undefined, `${op} ${String(bad)}`);
  assert.deepEqual(
    frame({ op: 99, d: null }),
    { op: 99, d: null },
    'newer servers have more of them',
  );
}

// what changes about servers and people, and what is unread
{
  const { members, ...pushed } = guild;
  assert.deepEqual(
    frame({ op: 14, d: pushed })!.d,
    pushed,
    'without `members`, or the ones we know would be lost',
  );
  assert.deepEqual(frame({ op: 9, d: { guildId: 'g1', user: author, memberCount: 2 } })!.d, {
    guildId: 'g1',
    user: author,
    memberCount: 2,
  });
  assert.deepEqual(frame({ op: 10, d: { guildId: 'g1', userId: 'u2', memberCount: 1 } })!.d, {
    guildId: 'g1',
    userId: 'u2',
    memberCount: 1,
  });
  assert.deepEqual(
    frame({ op: 13, d: { id: 'g1', name: 'New' } })!.d,
    { id: 'g1', name: 'New' },
    'what is not said stays as it is',
  );
  assert.deepEqual(frame({ op: 12, d: { ...author, deleted: true, domain: 'b.example' } })!.d, {
    ...author,
    deleted: true,
    domain: 'b.example',
  });
  assert.deepEqual(
    frame({ op: 12, d: { id: 'u1', username: 'new', avatar: null, roles: 0 } })!.d,
    { id: 'u1', username: 'new', avatar: null, roles: 0 },
    'without a handle, or ours would be gone',
  );
  const hello = {
    unreadMessages: { c1: 3 },
    unreadMentions: { c1: 1 },
    readPositions: { c1: 'm9' },
  };
  assert.deepEqual(frame({ op: 0, d: hello })!.d, hello);
  assert.deepEqual(
    frame({ op: 0, d: { unreadMessages: 0 } })!.d,
    { unreadMessages: {} },
    'a server that keeps no positions still says so',
  );
  assert.deepEqual(
    frame({
      op: 0,
      d: {
        readPositions: { c1: null, c2: 'm1' },
        unreadMentions: null,
        unreadMessages: { c1: 'x' },
      },
    })!.d,
    { unreadMessages: { c1: 0 }, readPositions: { c2: 'm1' } },
  );
  for (const [op, d] of [
    [8, { channelId: 'c1', guildId: null, messageId: 'm9', unread: 2, mentions: 0 }],
    [11, { guildId: 'g1' }],
  ] as const)
    assert.deepEqual(frame({ op, d }), { op, d });
  const more = {
    ...good,
    nonce: 'n',
    unverified: true,
    ephemeral: false,
    author: { ...author, domain: 'b.example', deleted: false },
  };
  for (const op of [3, 4, 6])
    assert.deepEqual(
      frame({ op, d: more })!.d,
      more,
      'what the author sent it with, and where they are from',
    );
  const far = {
    ...guild,
    address: 'g1@b.example',
    domain: 'b.example',
    federated: true,
    memberCount: 4,
  };
  assert.deepEqual(self({ ...author, guilds: [far] })!.guilds, [far]);
  for (const bad of junk) assert.ok(frame({ op: 0, d: bad }));
  assert.deepEqual(
    message({ ...good, mentions: { u1: 'noro@b.example', u2: 5 }, nonce: 'n', unverified: true })!
      .mentions,
    { u1: 'noro@b.example' },
  );
}

// GIFs
{
  const media = { url: 'https://x.test/a.gif', dims: [1, 2] };
  const one = { id: '1', media_formats: { gif: media, tinygif: media } };
  assert.equal(gif(one), one);
  for (const bad of junk)
    assert.equal(gif({ ...one, media_formats: { gif: media, tinygif: bad } }), undefined);
  assert.equal(
    gifCategories([null, { name: 'cats', image: 'https://x.test/c.gif' }, { name: 5 }]).length,
    1,
  );
}

// an answer without an end
{
  const endless = () =>
    new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(65536).fill(32)) }), {
      status: 200,
    });
  await assert.rejects(limited(endless(), 1e6).json(), /too long/);
  const res = limited(new Response('{"a":1}', { status: 201, headers: { 'x-a': 'b' } }));
  assert.deepEqual(
    [res.status, res.ok, res.headers.get('x-a'), await res.json()],
    [201, true, 'b', { a: 1 }],
  );
  assert.equal(limited(new Response(null, { status: 204 })).status, 204);
  // Chromium has a stream for an answer without a body too, and none like it can be made
  for (const status of [204, 205, 304]) {
    const empty = Object.defineProperty(new Response(null, { status }), 'body', {
      value: new Response('').body,
    });
    const res = limited(empty);
    assert.deepEqual([res.status, res.body], [status, null]);
  }
}
console.log('shape ok');
