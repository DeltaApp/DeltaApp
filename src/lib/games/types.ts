import type { Component } from 'svelte';

export type GameId = 'minesweeper' | 'snake' | 'chess' | 'pool' | 'platformer' | 'revving';

/**
 * What a game gets from the app, as its only prop: `let { api }: { api: GameApi } = $props();`
 *
 * **Where it runs.** One instance lives on while the person moves it between the /games page, the window over the chat and
 * picture-in-picture: the same elements are put somewhere else, also into another document. So read `el.ownerDocument` and
 * its `defaultView` each time you need them, never the global `document`, `window` or `requestAnimationFrame`.
 *
 * **Room.** The game fills an area that is a size container named `game`: `@container game (min-width: 600px)`, `cqw`, `cqh`
 * and `cqmin` work, the viewport says nothing. It is never smaller than 300 x 360, or 560 x 280
 * on a phone that lies on its side.
 *
 * **Keys.** Put `data-keys` (and `tabindex="0"`) on the element that takes them: the app focuses it when the game opens,
 * when it comes back from being minimised and after it was moved. Listen on that element, not on the window, and call
 * `preventDefault()` for the keys you use only. In a menu, `data-first` on a button inside of it says where the focus goes instead.
 *
 * **Look.** Colours are the `--g-…` variables of games.scss. The app's own classes `.btn-primary`, `.btn-link` and `.sr-only`
 * work in here and take the colours of the games; `.g-btn`, `.g-veil` and `.g-card` are there for the rest.
 */
export interface GameApi {
  /** What this game saved last. Untrusted: people edit it, and an older version may have written it. Check every field. */
  load<T>(): T | undefined;
  /**
   * Keeps a value JSON can hold, on this device only; `undefined` deletes it. Call it as often as you like: it is written at
   * most once a second, and always when the game is closed or the tab goes away.
   * `running`: false when there is nothing to go on with (the game is over, or only settings are in it). The overview then
   * says "Play" and not "Continue".
   */
  save(value: unknown, running?: boolean): void;
  /**
   * Reactive. True while the game is minimised, its tab is hidden or a dialog is open, and for a moment while it is moved. For
   * games with `live` in registry.ts (snake, platformer) also while the person clicks or writes elsewhere.
   * Stop timers, loops and sound, and `save()` what should survive: the game may be closed at any time after this.
   * When it turns false the element can be in another window, so ask `el.ownerDocument.defaultView` again.
   */
  readonly paused: boolean;
  /**
   * A finished score. `board` is a stable id like `'expert'` (its name for people and the unit are in registry.ts), `score` a
   * whole number, times in milliseconds. True: a new best on this device, which the app has kept. Every score also goes
   * to the leaderboard, if the person switched that on: the server keeps their best one, and it knows each board and its limits
   * (model.Boards), so tell it of a new one.
   */
  record(board: string, score: number, better: 'high' | 'low'): boolean;
  best(board: string): number | undefined;
}

/** How a score is written on the overview. */
export interface Board {
  name: string;
  /** `time`: milliseconds */
  unit: 'points' | 'time' | (string & {});
}

export interface Game {
  id: GameId;
  name: string;
  /** one short line for the overview */
  about: string;
  /** in the order they are shown */
  boards: Record<string, Board>;
  /** it runs in real time, so it is paused as well while the person is busy elsewhere, for example with a message */
  live?: boolean;
  load(): Promise<{ default: Component<{ api: GameApi }> }>;
}
