// Where the window with the game sits. Numbers only, so that every case can be tested; Floating.svelte draws it.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The app's window. `floor` is where the message box begins (the lower edge when there is none). */
export interface Room {
  w: number;
  h: number;
  floor: number;
}

/** Kept as the size and the distance to the nearest edges, so that it sits in the same corner when the room changes. */
export interface Place {
  w: number;
  h: number;
  dx: number;
  dy: number;
  /** `dx` counts from the right edge, `dy` from the bottom one */
  right: boolean;
  bottom: boolean;
  /** the person has put it over the message box; it never goes there by itself */
  over: boolean;
}

/** The height of its bar, which is all that shows while it is minimised. */
export const BAR = 44;
/** 300 x 360 for the game, as types.ts promises, and the bar. */
export const MIN = { w: 300, h: 360 + BAR };
export const START: Place = {
  w: 340,
  h: 480,
  dx: 16,
  dy: 12,
  right: true,
  bottom: true,
  over: false,
};
const FOLDED_W = 280;

/** The lower limit wins when both can't be kept. */
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/** Where it is now. With too little room it gets smaller than MIN and its content scrolls. */
export function rectOf(place: Place, room: Room, folded = false): Rect {
  const end = place.over ? room.h : room.floor;
  const w = Math.min(Math.max(place.w, MIN.w), folded ? FOLDED_W : room.w);
  const h = Math.min(folded ? BAR : Math.max(place.h, MIN.h), end);
  return {
    x: clamp(place.right ? room.w - w - place.dx : place.dx, 0, room.w - w),
    y: clamp(place.bottom ? end - h - place.dy : place.dy, 0, end - h),
    w,
    h,
  };
}

/** The place to remember after it was moved or sized to `r`; `was` still knows the size of a minimised one. */
export function placeOf(r: Rect, room: Room, was: Place): Place {
  const over = r.y + r.h > room.floor;
  const end = over ? room.h : room.floor;
  const right = r.x + r.w / 2 > room.w / 2;
  const bottom = r.y + r.h / 2 > end / 2;
  const { w, h } = r.h > BAR ? r : was;
  return {
    w,
    h,
    dx: right ? room.w - r.x - r.w : r.x,
    dy: bottom ? end - r.y - r.h : r.y,
    right,
    bottom,
    over,
  };
}

export const moveBy = (r: Rect, dx: number, dy: number, room: Room): Rect => ({
  ...r,
  x: clamp(r.x + dx, 0, room.w - r.w),
  y: clamp(r.y + dy, 0, room.h - r.h),
});

/** Pulls at some of its edges (`'n'`, `'se'`...); the others stay where they are. */
export function sizeBy(r: Rect, edges: string, dx: number, dy: number, room: Room): Rect {
  const left = edges.includes('w') ? clamp(r.x + dx, 0, r.x + r.w - MIN.w) : r.x;
  const top = edges.includes('n') ? clamp(r.y + dy, 0, r.y + r.h - MIN.h) : r.y;
  const right = edges.includes('e') ? clamp(r.x + r.w + dx, r.x + MIN.w, room.w) : r.x + r.w;
  const bottom = edges.includes('s') ? clamp(r.y + r.h + dy, r.y + MIN.h, room.h) : r.y + r.h;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** What the storage holds, or the first place when that makes no sense. */
export function readPlace(v: unknown): Place {
  const p = v as Place | undefined;
  const ok =
    [p?.w, p?.h, p?.dx, p?.dy].every(Number.isFinite) &&
    [p?.right, p?.bottom, p?.over].every((x) => typeof x === 'boolean');
  return ok ? p! : START;
}
