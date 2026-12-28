import { sprite } from '../pixels';

// The pixel models of the field. A cell is 8 pixels wide; whatever moves looks to the right.

export const head = sprite(
  [
    '..oooooo..',
    '.ommmmmmo.',
    'ommmkkmmmo',
    'ommmkkkmmo',
    'ommmmmmmmo',
    'ommmmmmmmo',
    'ommmkkkmmo',
    'ommmkkmmmo',
    '.ommmmmmo.',
    '..oooooo..',
  ],
  { o: '#8097b8', m: '#eef2f8', k: '#0b0f18' },
);

export const tongue = sprite(['..t', 'tt.', '..t'], { t: '#dc8092' });

export const berry = sprite(
  ['....g...', '...gg...', '..rrrr..', '.rwrrrr.', '.rrrrrs.', '.rrrrrs.', '.rrrrss.', '..ssss..'],
  { r: '#dc8092', s: '#a4485c', w: '#ffdfe2', g: '#86c9a6' },
);

/** two pictures beside each other: its wings open and closed */
export const moth = sprite(
  [
    'y......y........',
    'yy.zz.yy...zz...',
    'yuyzzyuy..yzzy..',
    'yuuzzuuy..uzzu..',
    '.yuzzuy...uzzu..',
    '..yzzy....yzzy..',
    '.yy..yy...y..y..',
    '................',
  ],
  { y: '#dcbf83', u: '#fff1cd', z: '#94763d' },
);

const THORNS = ['tttttttt', 'tttttdtt', '.ttt.tt.', '..t...t.'];
const turned = (rows: string[]) => [...rows[0]].map((_, x) => rows.map((row) => row[x]).join(''));
const mirrored = (rows: string[]) => rows.map((row) => [...row].reverse().join(''));
const inks = { t: '#3a4664', d: '#252e45' };
/** the walls: above, on the left, below, on the right */
export const thorns = [THORNS, turned(THORNS), [...THORNS].reverse(), mirrored(turned(THORNS))].map(
  (rows) => sprite(rows, inks),
);

export const dots = sprite(['....', '.tt.', '.tt.', '....'], inks);
