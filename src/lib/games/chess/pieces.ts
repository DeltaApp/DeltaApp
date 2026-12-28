// The pieces as pixel models of our own, and which piece on the screen is which after a move.
import { PAWN, typeOf, type Position } from './rules';

/** 16 x 16 each, by type: `#` the outline, `o` the body, `x` something dark in it. The light comes from the left, see below. */
export const SPRITES: string[][] = [
  [],
  [
    '................',
    '................',
    '................',
    '......####......',
    '.....#oooo#.....',
    '....#oooooo#....',
    '....#oxooxo#....',
    '....#oxooxo#....',
    '.....#oooo#.....',
    '....########....',
    '.....#oooo#.....',
    '.....#oooo#.....',
    '....#oooooo#....',
    '...#oooooooo#...',
    '...#oooooooo#...',
    '...##########...',
  ],
  [
    '........##.##...',
    '.......#oo#oo#..',
    '......#oooooo#..',
    '.....#ooooooo##.',
    '....#oxxoooooo#.',
    '...#ooxxoooooo#.',
    '..#oooooooooo##.',
    '.#oooooooooooo#.',
    '.#oxoooo#ooooo#.',
    '.#ooooo##oooo#..',
    '..#####.#oooo#..',
    '.......#ooooo#..',
    '......#oooooo#..',
    '....#oooooooo#..',
    '...#oooooooooo#.',
    '...############.',
  ],
  [
    '.......##.......',
    '......#oo#......',
    '.......##.......',
    '......#oo#......',
    '.....#ooxo#.....',
    '....#ooxxoo#....',
    '....#oxxooo#....',
    '....#oooooo#....',
    '....#oooooo#....',
    '.....#oooo#.....',
    '....########....',
    '.....#oooo#.....',
    '....#oooooo#....',
    '...#oooooooo#...',
    '...#oooooooo#...',
    '...##########...',
  ],
  [
    '................',
    '..####.##.####..',
    '..#oo#.##.#oo#..',
    '..#oo######oo#..',
    '..#oooooooooo#..',
    '..#oooooooooo#..',
    '...##########...',
    '....#oooooo#....',
    '....#ooxxoo#....',
    '....#ooxxoo#....',
    '....#ooxxoo#....',
    '....#oooooo#....',
    '...##########...',
    '..#oooooooooo#..',
    '..#oooooooooo#..',
    '..############..',
  ],
  [
    '.......##.......',
    '.##...#oo#...##.',
    '#oo#...##...#oo#',
    '.##....##....##.',
    '.#o#..#oo#..#o#.',
    '.#oo#.#oo#.#oo#.',
    '.#ooo##oo##ooo#.',
    '.#oooooooooooo#.',
    '..#oooooooooo#..',
    '..#oxoxxxxoxo#..',
    '..#oooooooooo#..',
    '...##########...',
    '....#oooooo#....',
    '...#oooooooo#...',
    '..#oooooooooo#..',
    '..############..',
  ],
  [
    '......####......',
    '......#oo#......',
    '....###oo###....',
    '....#oooooo#....',
    '....###oo###....',
    '..####.##.####..',
    '.#oooo####oooo#.',
    '#oooooo##oooooo#',
    '#oooooo##oooooo#',
    '#oxxooo##oooxxo#',
    '.#oxxoooooooxo#.',
    '..#oooooooooo#..',
    '...##########...',
    '..#oooooooooo#..',
    '..#oooooooooo#..',
    '..############..',
  ],
];

/** The outline, the body, its lit and its shaded edge, and what is dark in it. */
export type Shade = 'line' | 'body' | 'light' | 'shade' | 'dark';

function shadeAt(sprite: string[], x: number, y: number): Shade | undefined {
  const pixel = sprite[y][x];
  if (pixel === '.') return;
  if (pixel === '#') return 'line';
  if (pixel === 'x') return 'dark';
  if (sprite[y][x + 1] === '#' || (sprite[y + 1]?.[x] === '#' && x > 7)) return 'shade';
  return sprite[y][x - 1] === '#' ? 'light' : 'body';
}

const drawn: { shade: Shade; d: string }[][] = [];

/** A piece as one SVG path for each shade. */
export function spritePaths(type: number) {
  return (drawn[type] ??= (['line', 'body', 'light', 'shade', 'dark'] as const).map((shade) => {
    const sprite = SPRITES[type];
    let d = '';
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const from = x;
        while (x < 16 && shadeAt(sprite, x, y) === shade) x++;
        if (x > from) d += `M${from} ${y}h${x - from}v1h-${x - from}z`;
      }
    }
    return { shade, d };
  }));
}

export interface Figure {
  id: number;
  piece: number;
  square: number;
}

/** The figures on the screen after a change of the position. Each keeps its id, so it is seen to move there. */
export function follow(before: Figure[], { board, squares, counts }: Position): Figure[] {
  const left = before.filter(({ piece, square }) => board[square] !== piece);
  const gone = new Set(left);
  const stay = before.filter((figure) => !gone.has(figure));
  const taken = new Set(stay.map(({ square }) => square));
  let next = Math.max(0, ...before.map(({ id }) => id)) + 1;

  const moved = new Map<number, Figure>();
  /** Gives a square the first figure that fits. True when there is none. */
  const lacks = (fits: (figure: Figure, piece: number) => boolean) => (square: number) => {
    const piece = board[square];
    const old = left.find((figure) => gone.has(figure) && fits(figure, piece));
    if (!old) return true;
    gone.delete(old);
    moved.set(old.id, { id: old.id, piece, square });
    return false;
  };
  const fresh = [0, 16]
    .flatMap((start) => [...squares.subarray(start, start + counts[start >> 4])])
    .filter((square) => !taken.has(square))
    .filter(lacks((figure, piece) => figure.piece === piece))
    // a pawn that became something else, or is a pawn again
    .filter(
      lacks(
        (figure, piece) =>
          figure.piece >> 4 === piece >> 4 &&
          (typeOf(piece) === PAWN || typeOf(figure.piece) === PAWN),
      ),
    )
    .map((square) => ({ id: next++, piece: board[square], square }));
  // in the same order as before: an element that is moved in the document would jump instead of glide
  return [
    ...before.flatMap((figure) => moved.get(figure.id) ?? (gone.has(figure) ? [] : [figure])),
    ...fresh,
  ];
}
