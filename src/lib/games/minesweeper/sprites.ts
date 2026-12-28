import { sprite } from '../pixels';

// The pixel models of the board, drawn by us: a letter is a pixel, a dot is nothing.

const DIGITS = [
  ['..xx..', '.xxx..', '..xx..', '..xx..', '..xx..', '..xx..', '.xxxx.'],
  ['.xxxx.', 'xx..xx', '....xx', '..xxx.', '.xx...', 'xx....', 'xxxxxx'],
  ['xxxxx.', '....xx', '....xx', '.xxxx.', '....xx', '....xx', 'xxxxx.'],
  ['...xxx', '..xxxx', '.xx.xx', 'xx..xx', 'xxxxxx', '....xx', '....xx'],
  ['xxxxxx', 'xx....', 'xxxxx.', '....xx', '....xx', 'xx..xx', '.xxxx.'],
  ['..xxx.', '.xx...', 'xx....', 'xxxxx.', 'xx..xx', 'xx..xx', '.xxxx.'],
  ['xxxxxx', '....xx', '...xx.', '..xx..', '..xx..', '..xx..', '..xx..'],
  ['.xxxx.', 'xx..xx', 'xx..xx', '.xxxx.', 'xx..xx', 'xx..xx', '.xxxx.'],
];
/** 1 to 8, each at least 4.5:1 on the open ground */
const INKS = [
  '#8fb8ff',
  '#86c9a6',
  '#ea929b',
  '#c3a6f2',
  '#e0a878',
  '#7fd0d6',
  '#e2e6ee',
  '#9ca8be',
];

// what sleeps under the field: a small round thing with spines and one eye
const SLEEPER = [
  '.....k.....',
  '.k..kkk..k.',
  '..kbbbbbk..',
  '..bbccbbb..',
  '.kbcbbbbbk.',
  'kkbbbbbbbkk',
  '.kbeeeeebk.',
  '..bbbbbbb..',
  '..kbbbbbk..',
  '.k..kkk..k.',
  '.....k.....',
];
const AWAKE = [
  ...SLEEPER.slice(0, 5),
  'kkbeeeeebkk',
  '.kbewpwebk.',
  '..beeeeeb..',
  ...SLEEPER.slice(8),
];
const BODY = { k: '#5b6a8a', b: '#3d4a68', c: '#7587aa' };

const PENNANT = [
  '..p.......',
  '..prr.....',
  '..prrrr...',
  '..prrrrrr.',
  '..prrrrr..',
  '..prrr....',
  '..p.......',
  '..p.......',
  '.ppp......',
  'ppppp.....',
];
const QUESTION = ['.xxxx.', 'xx..xx', '....xx', '...xx.', '..xx..', '......', '..xx..'];

const art = {
  ...Object.fromEntries(DIGITS.map((rows, i) => [`--n${i + 1}`, sprite(rows, { x: INKS[i] })])),
  '--sleeper': sprite(SLEEPER, { ...BODY, e: '#0b0f18' }),
  '--awake': sprite(AWAKE, { ...BODY, e: '#f4d9dc', w: '#f4d9dc', p: '#8a2f3c' }),
  '--pennant': sprite(PENNANT, { p: '#c9d3e4', r: '#ea929b' }),
  '--question': sprite(QUESTION, { x: '#e2e6ee' }),
};

/** All of them as CSS variables, for an inline style. */
export const artStyle = Object.entries(art)
  .map(([name, url]) => `${name}:${url}`)
  .join(';');
