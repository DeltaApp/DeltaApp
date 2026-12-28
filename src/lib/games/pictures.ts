import { sprite } from './pixels';
import type { GameId } from './types';

// The pictures of the overview: 64 x 36 pixels each, painted by us with a few boxes and small models.

const W = 64;
const H = 36;
const INKS: Record<string, string> = {
  a: '#0c0f17',
  b: '#131824',
  c: '#1d2434',
  d: '#2a3348',
  e: '#3d4a68',
  f: '#5b6a8a',
  g: '#7587aa',
  h: '#a9cbe0',
  i: '#e2e6ee',
  r: '#ea929b',
  s: '#a4485c',
  t: '#8a2f3c',
  y: '#dcbf83',
  z: '#94763d',
  n: '#86c9a6',
  m: '#1c3a36',
  o: '#25504a',
  p: '#e0a878',
  q: '#6b4a3a',
  u: '#fff1cd',
};

function canvas(ground: string) {
  const rows = Array.from({ length: H }, () => new Array<string>(W).fill(ground));
  const box = (x: number, y: number, w: number, h: number, ink: string) => {
    for (let j = Math.max(0, y); j < Math.min(H, y + h); j++)
      for (let i = Math.max(0, x); i < Math.min(W, x + w); i++) rows[j][i] = ink;
  };
  const disc = (cx: number, cy: number, r: number, ink: string) => {
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++)
        if ((i + 0.5 - cx) ** 2 + (j + 0.5 - cy) ** 2 <= r * r) rows[j][i] = ink;
  };
  const model = (x: number, y: number, art: string[], inks: Record<string, string> = {}) =>
    art.forEach((row, j) =>
      [...row].forEach((c, i) => c !== '.' && box(x + i, y + j, 1, 1, inks[c] ?? c)),
    );
  return {
    box,
    disc,
    model,
    picture: () =>
      sprite(
        rows.map((row) => row.join('')),
        INKS,
      ),
  };
}

function minesweeper() {
  const { box, model, picture } = canvas('a');
  const one = ['.x.', 'xx.', '.x.', '.x.', 'xxx'];
  const two = ['xx.', '..x', '.x.', 'x..', 'xxx'];
  const three = ['xx.', '..x', '.x.', '..x', 'xx.'];
  const flag = ['.rr.', '.rrr', '.r..', '.i..', 'iii.'];
  const eye = ['f.f.f', '.ddd.', 'fdidf', '.ddd.', 'f.f.f'];
  // what lies under the tiles of 8 pixels: . open, # covered
  const field = ['##......', '##1..12#', 'F#21.1F#', '###*31##', '########'];
  field.forEach((row, y) =>
    [...row].forEach((c, x) => {
      const [px, py] = [x * 8, y * 8 - 2];
      const covered = c === '#' || c === 'F';
      box(px, py, 8, 8, covered ? 'e' : 'b');
      if (covered) (box(px + 1, py + 1, 7, 7, 'c'), box(px + 1, py + 1, 6, 6, 'd'));
      else (box(px + 7, py, 1, 8, 'c'), box(px, py + 7, 8, 1, 'c'));
      if (c === '1') model(px + 2, py + 1, one, { x: 'h' });
      if (c === '2') model(px + 2, py + 1, two, { x: 'n' });
      if (c === '3') model(px + 2, py + 1, three, { x: 'r' });
      if (c === 'F') model(px + 2, py + 1, flag);
      if (c === '*') (box(px, py, 7, 7, 't'), model(px + 1, py + 1, eye));
    }),
  );
  return picture();
}

function snake() {
  const { box, disc, model, picture } = canvas('a');
  for (let y = 0; y < 9; y++)
    for (let x = 0; x < 16; x++) if ((x + y) % 2) box(x * 4, y * 4, 4, 4, 'b');
  const way = [
    [2, 7],
    [3, 7],
    [4, 7],
    [5, 7],
    [5, 6],
    [5, 5],
    [6, 5],
    [7, 5],
    [8, 5],
    [8, 4],
    [8, 3],
    [8, 2],
    [9, 2],
    [10, 2],
  ];
  way.forEach(([x, y], i) => {
    const [px, py] = [x * 4, y * 4];
    const [bx, by] = way[i + 1] ?? [x, y];
    box(
      px + Math.min(0, (bx - x) * 4),
      py + Math.min(0, (by - y) * 4),
      4 + Math.abs(bx - x) * 4,
      4 + Math.abs(by - y) * 4,
      i < 2 ? 'f' : 'g',
    );
    box(px + 1, py + 1, 2, 2, 'h');
  });
  model(43, 7, ['.iiiii.', 'iiiiiii', 'iiiaaii', 'iiiiiii', 'iiiaaii', '.iiiii.'], {});
  disc(55, 10, 5, 'c');
  model(53, 8, ['.rr.', 'rurr', 'rrrs', '.ss.']);
  return picture();
}

const PIECES = {
  king: [
    '....x....',
    '...xxx...',
    '....x....',
    '.xxx.xxx.',
    'xxxxxxxxx',
    'xxxxxxxxx',
    '.xxxxxxx.',
    '..xxxxx..',
    '..xxxxx..',
    '.xxxxxxx.',
    'xxxxxxxxx',
    'xxxxxxxxx',
  ],
  knight: [
    '...x.x...',
    '..xxxxx..',
    '.xxaxxxx.',
    'xxxxxxxx.',
    'xxxxxxxxx',
    '.x..xxxxx',
    '...xxxxxx',
    '..xxxxxx.',
    '..xxxxx..',
    '.xxxxxxx.',
    'xxxxxxxxx',
    'xxxxxxxxx',
  ],
  pawn: [
    '.........',
    '.........',
    '.........',
    '...xxx...',
    '..xxxxx..',
    '..xxxxx..',
    '...xxx...',
    '..xxxxx..',
    '...xxx...',
    '..xxxxx..',
    '.xxxxxxx.',
    '.xxxxxxx.',
  ],
};
function chess() {
  const { box, model, picture } = canvas('a');
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < 5; x++) box(x * 13, y * 13 - 2, 13, 13, (x + y) % 2 ? 'b' : 'e');
  const put = (x: number, y: number, piece: keyof typeof PIECES, light: boolean) => {
    model(x * 13 + 2, y * 13 - 1, PIECES[piece], { x: light ? 'f' : 'a' });
    model(x * 13 + 1, y * 13 - 1, PIECES[piece], { x: light ? 'i' : 'g' });
  };
  put(3, 0, 'king', false);
  put(4, 0, 'pawn', false);
  put(2, 1, 'pawn', false);
  put(1, 1, 'knight', true);
  put(0, 2, 'pawn', true);
  put(3, 2, 'king', true);
  return picture();
}

function pool() {
  const { box, disc, model, picture } = canvas('q');
  box(0, 0, W, 1, 'p');
  box(4, 4, W - 8, H - 8, 'm');
  box(5, 5, W - 10, H - 10, 'o');
  for (const x of [5, 32, 59]) for (const y of [5, 31]) disc(x, y, 3.2, 'a');
  const ball = (x: number, y: number, ink: string) => (
    disc(x + 0.6, y + 0.9, 2.6, 'm'),
    disc(x, y, 2.5, ink),
    box(x - 1, y - 2, 1, 1, 'i')
  );
  for (const [x, y, ink] of [
    [41, 18, 'y'],
    [46, 15, 'r'],
    [46, 21, 'h'],
    [51, 12, 'n'],
    [51, 18, 'a'],
    [51, 24, 'p'],
  ] as const)
    ball(x, y, ink);
  for (let x = 24; x < 38; x += 3) box(x, 18, 1, 1, 'n');
  ball(20, 18, 'i');
  box(0, 18, 15, 1, 'p');
  model(14, 18, ['ih']);
  return picture();
}

function platformer() {
  const { box, disc, model, picture } = canvas('a');
  disc(25, 20, 17, 'b');
  disc(25, 20, 11, 'c');
  disc(25, 20, 6, 'd');
  // stone above and below, and steps that lead down
  [9, 7, 6, 4, 3, 3, 4, 6, 9, 12, 8, 5, 4, 3, 5, 7].forEach((h, i) => box(i * 4, 0, 4, h, 'e'));
  [9, 7, 6, 4, 3, 3, 4, 6, 9, 12, 8, 5, 4, 3, 5, 7].forEach((h, i) => box(i * 4, 0, 4, h - 1, 'b'));
  for (const [x, y, w] of [
    [0, 26, 34],
    [40, 30, 12],
    [54, 22, 10],
  ])
    (box(x, y, w, H, 'b'), box(x, y, w, 1, 'g'), box(x, y + 1, w, 1, 'e'));
  // somebody small with a lamp
  model(21, 17, [
    '..eee..',
    '.eeeee.',
    '.eiaia.',
    '.eeeee.',
    '.feeef.',
    '.fefff.',
    '.fffff.',
    '..f.f..',
    '..f.f..',
  ]);
  model(28, 20, ['.y.', 'yuy', '.y.']);
  for (const [x, y] of [
    [46, 14],
    [51, 9],
    [12, 14],
    [57, 16],
  ])
    box(x, y, 1, 1, 'y');
  return picture();
}

function revving() {
  const { box, disc, picture } = canvas('a');
  // the rev counter
  disc(32, 32, 27, 'c');
  disc(32, 32, 25, 'b');
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * (1 - i / 10);
    for (let r = 20; r < 24; r++)
      disc(32 + Math.cos(a) * r, 32 - Math.sin(a) * r, 0.9, i > 7 ? 'r' : 'g');
  }
  for (let r = 0; r < 19; r += 0.5)
    disc(32 + Math.cos(0.92) * r, 32 - Math.sin(0.92) * r, r < 10 ? 1.4 : 0.9, 'i');
  disc(32, 32, 4, 'e');
  disc(32, 32, 2, 'g');
  // and the walls it echoes from
  [4, 9, 6, 13, 8].forEach(
    (w, i) => (box(0, 6 + i * 6, w, 6, 'c'), box(W - w, 9 + i * 6, w, 6, 'c')),
  );
  return picture();
}

export const pictures: Record<GameId, string> = {
  minesweeper: minesweeper(),
  snake: snake(),
  chess: chess(),
  pool: pool(),
  platformer: platformer(),
  revving: revving(),
};
