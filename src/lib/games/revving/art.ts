import { sprite } from '../pixels';
import type { Engine } from './engines';

// The pixel models of the scene. The engines are built from what they are: as many cylinders, pipes and turbos as they have.

/** the paint of each engine: light, mid, dark */
const PAINT: Record<string, [string, string, string]> = {
  gnat: ['#b9c98a', '#8a9a5f', '#5b683f'],
  drudge: ['#d0a878', '#9d7a52', '#694f35'],
  bellows: ['#8fc4c9', '#5f9097', '#3d6168'],
  cinder: ['#ea9f92', '#b56a62', '#7a4243'],
  sexton: ['#a9b4d8', '#7480a8', '#4c5676'],
  carillon: ['#d8c795', '#a6945f', '#6f623e'],
};

/** How wide and high the engine is, in pixels: the scene needs it to give every pixel the same size. */
export const ENGINE = { w: 40, h: 20 };

export function engineArt(e: Engine): string {
  const { w, h } = ENGINE;
  const rows = Array.from({ length: h }, () => new Array<string>(w).fill('.'));
  const box = (x: number, y: number, bw: number, bh: number, ink: string) => {
    for (let j = y; j < y + bh; j++)
      for (let i = x; i < x + bw; i++) if (rows[j]?.[i] !== undefined) rows[j][i] = ink;
  };
  // two rows of cylinders stand behind each other from six on, so half of them show
  const seen = e.fires.length > 4 ? e.fires.length / 2 : e.fires.length;
  const wide = seen === 1 ? 8 : seen === 2 ? 7 : 4;
  const long = seen * (wide + 1) + 3;
  const left = Math.floor((w - long) / 2);
  // block and sump
  box(left, 11, long, 6, 'm');
  box(left, 11, long, 1, 'l');
  box(left + 2, 17, long - 4, 2, 'd');
  box(left, 16, long, 1, 'd');
  // flywheel
  box(left + long, 10, 2, 8, 's');
  box(left + long + 2, 11, 1, 6, 'k');
  const tall = seen < 3 ? 9 : 7;
  for (let c = 0; c < seen; c++) {
    const x = left + 2 + c * (wide + 1);
    // fins
    for (let y = 0; y < tall; y++) box(x, 11 - tall + y, wide, 1, y % 2 ? 'd' : 'l');
    box(x + 1, 11 - tall - 1, wide - 2, 1, 's');
    // the window behind which it burns
    box(x + Math.floor(wide / 2) - 1, 12, 2, 2, 'k');
  }
  // manifold: along the cylinders and out at the back
  box(0, 14, left + 2, 2, 's');
  box(0, 15, left + 2, 1, 'k');
  box(0, 13, 2, 3, 's');
  if (e.pipes.includes(1)) box(1, 10, left, 1, 's');
  if (e.turbo) {
    box(left - 6, 7, 5, 5, 's');
    box(left - 5, 8, 3, 3, 'k');
    box(left - 4, 9, 1, 1, 's');
    box(left - 2, 6, 4, 2, 's');
  }
  const [l, m, d] = PAINT[e.id];
  return sprite(
    rows.map((row) => row.join('')),
    { l, m, d, s: '#9ca8be', k: '#2a3348' },
  );
}

export const cart = sprite(
  [
    'wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww',
    'wvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvw',
    '.wvkvvvvvvvvkvvvvvvvvvvvvvvvvvvvvvkvvvvvvvvkvvw.',
    '.wvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvw.',
    '..wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww..',
    '......kkkkkk........................kkkkkk......',
  ],
  { w: '#4f5f80', v: '#333e57', k: '#1d2434' },
);

export const wheel = sprite(
  ['..kkkk..', '.kssssk.', 'ksskssdk', 'ksssskdk', 'kskssssk', 'kdsskssk', '.kssssk.', '..kkkk..'],
  { k: '#5b6a8a', s: '#2a3348', d: '#9ca8be' },
);

export const flame = sprite(
  ['.....oooo.', '..oooyyyoo', 'ooyyywwwyo', '..oooyyyoo', '.....oooo.'],
  { o: '#e0784a', y: '#f2b45f', w: '#fff1cd' },
);

/** a strip of rock that goes on where it began; heights in pixels */
function rock(
  heights: number[],
  from: 'top' | 'bottom',
  ink: string,
  edge: string,
  rows = 24,
): string {
  const lines = Array.from({ length: rows }, (_, y) =>
    heights
      .map((h) =>
        from === 'top'
          ? y < h - 1
            ? 'r'
            : y < h
              ? 'e'
              : '.'
          : rows - 1 - y < h - 1
            ? 'r'
            : rows - 1 - y < h
              ? 'e'
              : '.',
      )
      .join(''),
  );
  return sprite(lines, { r: ink, e: edge });
}
export const roof = rock(
  [
    6, 6, 7, 9, 13, 17, 13, 9, 7, 6, 5, 5, 6, 7, 8, 11, 8, 6, 5, 4, 4, 5, 6, 6, 7, 9, 12, 15, 20,
    23, 19, 14, 10, 8, 7, 6, 6, 5, 5, 4, 5, 6, 7, 9, 10, 8, 7, 6,
  ],
  'top',
  '#10151f',
  '#1d2434',
);
export const wall = rock(
  [
    8, 9, 11, 12, 12, 10, 8, 7, 6, 6, 7, 9, 12, 16, 19, 20, 18, 13, 10, 8, 7, 7, 8, 9, 10, 9, 8, 6,
    5, 5, 6, 8, 11, 14, 15, 13, 10, 9, 8, 8, 7, 6, 6, 7, 7, 8, 8, 8,
  ],
  'bottom',
  '#141b2a',
  '#212b40',
);
export const rails = sprite(['ssssssssssss', 'kkkkkkkkkkkk', '..wwwwww....', '..vvvvvv....'], {
  s: '#7587aa',
  k: '#3d4a68',
  w: '#4a3f3a',
  v: '#2f2a2b',
});
