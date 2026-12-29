// Where the snake is at any moment of a step, as lines to draw. One unit is one cell.
import { type Game, SIZE } from './rules';

export type Point = readonly [x: number, y: number];

/** `start`: how far along the snake the line begins, counted from the end of the tail */
export interface Line {
  d: string;
  start: number;
}

export interface Shape {
  /** One, and one more for each open edge it goes through: there it leaves the field and comes in on the other side. */
  lines: Line[];
  length: number;
  /** two while the head goes through an open edge */
  heads: Point[];
}

const round = (v: number) => +v.toFixed(3);

/** Points along the grid as one line with square corners. */
function path(points: Point[]) {
  let length = 0;
  points.forEach(([x, y], i) => {
    if (i) length += Math.abs(x - points[i - 1][0]) + Math.abs(y - points[i - 1][1]);
  });
  return { d: `M${points.map(([x, y]) => `${round(x)},${round(y)}`).join('L')}`, length };
}

/** The snake `t` (0 to 1) of the way through its last step, in which its tail left the cell `gone` (none when it grew). */
export function trace(g: Game, gone: number | undefined, t: number): Shape {
  const cells = [...g.snake].reverse();
  if (gone !== undefined) cells.unshift(gone);
  const at = cells.map((c): Point => [(c % SIZE) + 0.5, Math.floor(c / SIZE) + 0.5]);

  const lines: Line[] = [];
  const heads: Point[] = [];
  let points: Point[] = [];
  let start = 0;
  let length = 0;
  for (let i = 1; i < at.length; i++) {
    const [ax, ay] = at[i - 1];
    const [bx, by] = at[i];
    const crosses = Math.abs(bx - ax) + Math.abs(by - ay) > 1;
    const vx = Math.sign(bx - ax) * (crosses ? -1 : 1);
    const vy = Math.sign(by - ay) * (crosses ? -1 : 1);
    // the part of this way that is covered: the tail is still on the first one, the head not yet through the last one
    const from = i === 1 && gone !== undefined ? t : 0;
    const to = i === at.length - 1 ? t : 1;
    if (i === 1) points = [[ax + vx * from, ay + vy * from]];
    points.push([ax + vx * to, ay + vy * to]);
    if (crosses) {
      const line = path(points);
      lines.push({ d: line.d, start });
      if (i === at.length - 1) heads.push(points.at(-1)!);
      start += line.length - (to - from);
      points = [
        [bx - vx * (1 - from), by - vy * (1 - from)],
        [bx - vx * (1 - to), by - vy * (1 - to)],
      ];
    }
  }
  const line = path(points);
  lines.push({ d: line.d, start });
  heads.unshift(points.at(-1)!);
  length = start + line.length;
  return { lines, length, heads };
}
