<script lang="ts">
  import { PIECES, SIDES } from './notation';
  import Piece from './Piece.svelte';
  import type { Figure } from './pieces';
  import { fileOf, fromOf, nameOf, rankOf, sideOf, squareAt, toOf, typeOf } from './rules';

  let {
    figures,
    flip,
    moves,
    last,
    check,
    covered,
    onmove,
  }: {
    figures: Figure[];
    /** black is at the bottom */
    flip: boolean;
    /** what can be played now; empty when it isn't the person's turn */
    moves: number[];
    /** the last move, to show where it went */
    last: number | undefined;
    /** the square of a king in check, or 0 */
    check: number;
    /** a dialog is over it */
    covered: boolean;
    onmove: (from: number, to: number) => void;
  } = $props();

  /** pixels before a press is a drag */
  const SLOP = 5;

  let grid: HTMLElement;
  /** the square the arrow keys are on, by its place on the screen */
  let active = $state({ row: 6, column: 4 });
  /** the piece that is picked up or was clicked. Any change of the position lets go of it */
  let chosen = $derived.by<number | undefined>(() => void moves);
  let held = $state.raw<{ x: number; y: number; over: number; touch: boolean }>();
  let press: { id: number; square: number; x: number; y: number } | undefined;
  let dragged = false;

  const pieces = $derived(new Map(figures.map(({ square, piece }) => [square, piece])));
  const targets = $derived(new Set(moves.filter((move) => fromOf(move) === chosen).map(toOf)));

  const squareOn = (row: number, column: number) => (flip ? squareAt(7 - column, row) : squareAt(column, 7 - row));
  const columnOf = (square: number) => (flip ? 7 - fileOf(square) : fileOf(square));
  const rowOf = (square: number) => (flip ? rankOf(square) : 7 - rankOf(square));
  const movable = (square: number) => moves.some((move) => fromOf(move) === square);

  function label(square: number) {
    const piece = pieces.get(square);
    const what = piece ? `${SIDES[sideOf(piece)].toLowerCase()} ${PIECES[typeOf(piece)]}` : 'empty';
    return `${nameOf(square)}, ${what}${square === check ? ', in check' : ''}${last && toOf(last) === square ? ', moved last' : ''}${targets.has(square) ? ', possible move' : ''}`;
  }

  function put(square: number) {
    onmove(chosen!, square);
    chosen = undefined;
  }

  function tap(square: number) {
    if (targets.has(square)) put(square);
    else chosen = square !== chosen && movable(square) ? square : undefined;
  }

  function clicked(e: MouseEvent, square: number) {
    // the click that comes after a drag; without `detail` it is from the keyboard or a screen reader
    if (dragged && e.detail) return;
    (e.currentTarget as HTMLElement).focus({ preventScroll: true }); // Safari doesn't by itself
    tap(square);
  }

  function key(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    let { row, column } = active;
    if (e.key === 'ArrowUp') row--;
    else if (e.key === 'ArrowDown') row++;
    else if (e.key === 'ArrowLeft') column--;
    else if (e.key === 'ArrowRight') column++;
    else if (e.key === 'Home') column = 0;
    else if (e.key === 'End') column = 7;
    else if (e.key === 'Escape' && chosen) chosen = undefined;
    else return;
    e.preventDefault();
    row = Math.max(0, Math.min(7, row));
    column = Math.max(0, Math.min(7, column));
    (grid.children[row].children[column] as HTMLElement).focus({ preventScroll: true });
  }

  /** Where a pointer is, in squares from the top left corner. */
  function place(e: PointerEvent) {
    const { left, top, width } = grid.getBoundingClientRect();
    return { x: ((e.clientX - left) / width) * 8, y: ((e.clientY - top) / width) * 8 };
  }

  function down(e: PointerEvent, square: number) {
    if (e.button || !e.isPrimary) return;
    press = held = undefined; // one that never ended, as the game was moved to another window meanwhile
    dragged = false;
    if (!movable(square)) return;
    press = { id: e.pointerId, square, x: e.clientX, y: e.clientY };
    // from here on, or a quick move off the board and back would leave the piece on the pointer
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (e.pointerId !== press?.id) return;
    if (!held) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < SLOP) return;
      dragged = true;
      chosen = press.square;
    }
    const { x, y } = place(e);
    const inside = x >= 0 && x < 8 && y >= 0 && y < 8;
    held = { x, y, over: inside ? squareOn(Math.floor(y), Math.floor(x)) : 0, touch: e.pointerType === 'touch' };
  }
  function up(e: PointerEvent) {
    if (e.pointerId !== press?.id) return;
    press = undefined;
    const to = held?.over;
    held = undefined;
    if (to === undefined) return;
    if (e.type === 'pointerup' && targets.has(to)) put(to);
    else if (to !== chosen) chosen = undefined;
  }
</script>

<div class="board">
  <!-- svelte-ignore a11y_interactive_supports_focus one of its squares has the focus -->
  <div
    class="grid"
    role="grid"
    aria-label="Chess board. Arrow keys move, Enter picks a piece up and puts it down."
    bind:this={grid}
    onkeydown={key}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onlostpointercapture={up}
  >
    {#each { length: 8 } as _, row (row)}
      <div role="row">
        {#each { length: 8 } as _, column (column)}
          {const square = $derived(squareOn(row, column))}
          {const here = $derived(active.row === row && active.column === column)}
          <button
            type="button"
            role="gridcell"
            class={{
              light: (row + column) % 2 === 0,
              last: !!last && (fromOf(last) === square || toOf(last) === square),
              check: square === check,
              chosen: square === chosen,
              target: targets.has(square),
              taking: targets.has(square) && pieces.has(square),
              over: held?.over === square && targets.has(square),
              movable: movable(square),
            }}
            aria-label={label(square)}
            aria-selected={square === chosen}
            tabindex={here ? 0 : -1}
            data-keys={here && !covered ? '' : undefined}
            onfocus={() => (active = { row, column })}
            onclick={(e) => clicked(e, square)}
            onpointerdown={(e) => down(e, square)}
          >
            {#if !column}<small class="rank" aria-hidden="true">{nameOf(square)[1]}</small>{/if}
            {#if row === 7}<small class="file" aria-hidden="true">{nameOf(square)[0]}</small>{/if}
          </button>
        {/each}
      </div>
    {/each}
  </div>

  <div class="pieces" aria-hidden="true">
    {#each figures as { id, piece, square } (id)}
      {const lifted = $derived(square === chosen ? held : undefined)}
      <div
        class={{ lifted, touch: lifted?.touch }}
        style:translate="{(lifted ? lifted.x - 0.5 : columnOf(square)) * 100}% {(lifted ? lifted.y - 0.5 : rowOf(square)) * 100}%"
      >
        <Piece {piece} />
      </div>
    {/each}
  </div>
</div>

<style>
  .board {
    position: relative;
    width: var(--side);
    height: var(--side);
    outline: 1px solid var(--g-line);
    box-shadow: 0 0 calc(var(--side) / 8) rgb(169 203 224 / 0.07);
    user-select: none;
    -webkit-user-select: none;
  }
  .grid,
  .pieces {
    position: absolute;
    inset: 0;
  }
  .grid {
    display: grid;
    grid-template-rows: repeat(8, 1fr);
    touch-action: none;
  }
  .grid > div {
    display: grid;
    grid-template-columns: repeat(8, 1fr);
  }

  button {
    --square: #2f3a53;
    position: relative;
    min-width: 0;
    padding: 0;
    background: var(--square);
    border: 0;
    border-radius: 0;
    color: #b9c5da;
    cursor: default;
  }
  .light {
    --square: #536280;
    color: #e2e6ee;
  }
  .last {
    background: color-mix(in srgb, var(--square), var(--g-gold) 32%);
  }
  .movable,
  .target {
    cursor: pointer;
  }
  .chosen {
    background: color-mix(in srgb, var(--square), var(--g-accent) 50%);
  }
  .check {
    background: radial-gradient(#d4505f, #8a2f3c 60%, var(--square));
    box-shadow: inset 0 0 0 2px var(--g-bad);
  }
  /* where the chosen piece can go: a dot, and corners around what it can take */
  .target::before {
    content: '';
    position: absolute;
    inset: 36%;
    background: var(--g-accent);
    box-shadow: 0 0 0 1px #0d111b;
  }
  .taking::before {
    inset: 0;
    background:
      linear-gradient(var(--g-accent) 0 0) 0 0,
      linear-gradient(var(--g-accent) 0 0) 0 0,
      linear-gradient(var(--g-accent) 0 0) 100% 0,
      linear-gradient(var(--g-accent) 0 0) 100% 0,
      linear-gradient(var(--g-accent) 0 0) 0 100%,
      linear-gradient(var(--g-accent) 0 0) 0 100%,
      linear-gradient(var(--g-accent) 0 0) 100% 100%,
      linear-gradient(var(--g-accent) 0 0) 100% 100%;
    background-repeat: no-repeat;
    background-size:
      30% 10%,
      10% 30%;
    box-shadow: none;
  }
  .target:hover,
  .over {
    background: color-mix(in srgb, var(--square), var(--g-accent) 38%);
  }
  button:focus-visible {
    outline: 3px solid var(--g-accent);
    outline-offset: -3px;
    box-shadow: inset 0 0 0 4px #0d111b;
  }

  small {
    position: absolute;
    font-size: clamp(9px, var(--side) / 52, 13px);
    font-weight: 600;
    line-height: 1;
    pointer-events: none;
  }
  .rank {
    top: 2px;
    left: 2px;
  }
  .file {
    right: 2px;
    bottom: 2px;
  }

  .pieces {
    pointer-events: none;
  }
  .pieces > div {
    position: absolute;
    width: 12.5%;
    height: 12.5%;
    display: grid;
    place-items: center;
    transition: translate 0.18s var(--ease-out);
  }
  .pieces :global(svg) {
    --pixel: round(down, var(--side) / 128, 1px);
    width: calc(var(--pixel) * 16);
    height: calc(var(--pixel) * 16);
  }
  .pieces > .lifted {
    z-index: 1;
    scale: 1.15;
    filter: drop-shadow(0 4px 4px rgb(0 0 0 / 0.5));
    transition: none;
  }
  /* above the finger, or nobody sees it */
  .pieces > .touch {
    scale: 1.5;
    transform: translateY(-45%);
  }
  @media (prefers-reduced-motion: reduce) {
    .pieces > div {
      transition: none;
    }
  }
</style>
