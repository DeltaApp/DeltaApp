<script lang="ts">
  import { tick } from 'svelte';
  import { COVERED, FLAG, type Game, MINE, OPEN, QUESTION } from './rules';
  import { artStyle } from './sprites';

  interface Props {
    game: Game;
    /** a click or tap puts a flag instead of opening */
    flagging: boolean;
    /** the options are open over it, and the clock stands still */
    inert: boolean;
    /** open, or on an open number what is around it */
    onopen: (i: number) => void;
    onmark: (i: number) => void;
  }
  let { game, flagging, inert, onopen, onmark }: Props = $props();

  const LONG_PRESS = 380;
  /** pixels a finger may move while it presses */
  const SLOP = 10;

  const uid = $props.id();
  let grid: HTMLElement;
  /** the cell the keys act on; shown only while they are used */
  let cursor = $state(0);
  let keyed = $state(true);
  const at = $derived(Math.min(cursor, game.cover.length - 1));
  const over = $derived(game.status === 'won' || game.status === 'lost');

  function look(i: number): string {
    const cover = game.cover[i];
    const under = game.ground?.[i];
    if (cover === OPEN) return under === MINE ? 'open awake' : under ? `open n${under}` : 'open';
    if (cover === FLAG) return over && under !== MINE ? 'flag wrong' : 'flag';
    if (over && under === MINE) return 'open sleeper';
    return cover === QUESTION ? 'question' : 'covered';
  }

  function label(i: number): string {
    const what = look(i);
    const under = game.ground?.[i];
    const say =
      what === 'open' ? 'empty'
      : what === 'open awake' ? 'mine, opened'
      : what === 'open sleeper' ? 'mine'
      : what === 'flag wrong' ? 'flag, but no mine'
      : what === 'question' ? 'question mark'
      : what.startsWith('open') ? String(under)
      : what;
    return `Row ${Math.floor(i / game.width) + 1}, column ${(i % game.width) + 1}: ${say}`;
  }

  /** the cell under an event */
  function cellOf(e: Event): number | undefined {
    const i = (e.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i;
    return i === undefined ? undefined : +i;
  }

  // ---- mouse, pen and finger ------------------------------------------------------------------------------

  let press: { timer: number; x: number; y: number; view: Window } | undefined;
  let byFinger = false;
  /** the long press has put a flag: the click that may follow it does nothing */
  let spent = false;

  function lift() {
    press?.view.clearTimeout(press.timer);
    press = undefined;
  }
  $effect(() => lift);

  function down(e: PointerEvent) {
    keyed = false;
    spent = false;
    lift();
    byFinger = e.pointerType === 'touch';
    const i = cellOf(e);
    if (i === undefined) return;
    if (!e.button) cursor = i;
    if (!byFinger) return;
    const view = grid.ownerDocument.defaultView!;
    const timer = view.setTimeout(() => {
      press = undefined;
      if (over || game.cover[i] === OPEN) return;
      spent = true;
      view.navigator.vibrate?.(15);
      onmark(i);
    }, LONG_PRESS);
    press = { timer, x: e.clientX, y: e.clientY, view };
  }
  function move(e: PointerEvent) {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) lift();
  }
  function click(e: MouseEvent) {
    const i = cellOf(e);
    if (i === undefined || spent) return void (spent = false);
    if (flagging && game.cover[i] !== OPEN) onmark(i);
    // one careless click must not open what has a flag on it
    else if (game.cover[i] !== FLAG) onopen(i);
  }
  function menu(e: MouseEvent) {
    e.preventDefault();
    const i = cellOf(e);
    // a finger that stays down has its own timer
    if (i === undefined || byFinger) return;
    onmark(i);
  }
  function middle(e: MouseEvent) {
    const i = cellOf(e);
    if (e.button !== 1 || i === undefined || game.cover[i] !== OPEN) return;
    e.preventDefault();
    onopen(i);
  }

  // ---- keys -----------------------------------------------------------------------------------------------

  async function key(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const { width, height } = game;
    const [x, y] = [at % width, Math.floor(at / width)];
    const to = {
      ArrowLeft: Math.max(0, x - 1) + y * width,
      ArrowRight: Math.min(width - 1, x + 1) + y * width,
      ArrowUp: x + Math.max(0, y - 1) * width,
      ArrowDown: x + Math.min(height - 1, y + 1) * width,
      Home: y * width,
      End: y * width + width - 1,
      PageUp: x,
      PageDown: x + (height - 1) * width,
    }[e.key];
    if (to !== undefined) cursor = to;
    else if (e.key === 'Enter' || e.key === ' ') {
      if (!e.repeat && game.cover[at] !== FLAG) onopen(at);
    } else if (e.key === 'f' || e.key === 'F') {
      if (!e.repeat) onmark(at);
    } else return;
    e.preventDefault();
    keyed = true;
    await tick();
    grid.ownerDocument.getElementById(`${uid}-${at}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
</script>

<div class="field" {inert} style:--w={game.width} style:--h={game.height}>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    class={['cells', game.status, { keyed }]}
    role="grid"
    aria-label="Minefield, {game.width} by {game.height}. Arrow keys move, Space opens, F puts a flag."
    aria-rowcount={game.height}
    aria-colcount={game.width}
    aria-activedescendant="{uid}-{at}"
    data-keys
    tabindex="0"
    style={artStyle}
    bind:this={grid}
    onkeydown={key}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={lift}
    onpointercancel={lift}
    onclick={click}
    onauxclick={middle}
    oncontextmenu={menu}
  >
    {#each { length: game.height } as _, y (y)}
      <div class="line" role="row">
        {#each { length: game.width } as _, x (x)}
          {const i = $derived(y * game.width + x)}
          <div
            class={['cell', look(i), { here: i === at }]}
            role="gridcell"
            id="{uid}-{i}"
            data-i={i}
            aria-label={label(i)}
          ></div>
        {/each}
      </div>
    {/each}
  </div>
</div>

<style>
  .field {
    display: grid;
    min-width: 0;
    min-height: 0;
    padding: 0 8px;
    overflow: auto;
    overscroll-behavior: contain;
  }
  .cells {
    /* as big as fits, and never too small to hit: then the field scrolls */
    --least: 24px;
    /* what the rest of the game takes: Game.svelte says so where it is not above and below */
    --fit: min((100cqw - var(--beside, 18px)) / var(--w), (100cqh - var(--above, 98px)) / var(--h));
    --cell: clamp(var(--least), var(--fit), 60px);
    display: grid;
    grid-auto-rows: var(--cell);
    margin: auto;
    border: 1px solid var(--g-line);
    outline: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    touch-action: pan-x pan-y;
    cursor: default;
  }
  @supports (width: round(down, 1.5px, 1px)) {
    .cells {
      --cell: round(down, clamp(var(--least), var(--fit), 60px), 1px);
    }
  }
  @media (pointer: coarse) {
    .cells {
      --least: 30px;
    }
  }
  .line {
    display: grid;
    grid-template-columns: repeat(var(--w), var(--cell));
  }
  .cell {
    position: relative;
    outline: none;
    background: #262f43 center / 62% no-repeat;
    /* light from above, in whole pixels like the rest */
    box-shadow:
      inset 0 2px #3c4965,
      inset 2px 0 #333e57,
      inset 0 -2px #171d2b,
      inset -2px 0 #1c2334;
  }
  .running .covered:hover,
  .running .question:hover,
  .new .covered:hover {
    background-color: #313c55;
  }
  .running .covered:active,
  .new .covered:active {
    background-color: #1a2130;
    box-shadow: inset 0 0 0 1px #10151f;
  }
  .open {
    background-color: #0e121c;
    box-shadow: inset -1px -1px #1b2231;
    animation: uncover 0.14s var(--ease-out);
  }
  @keyframes uncover {
    from {
      background-color: #313c55;
    }
  }
  .n1 { background-image: var(--n1); }
  .n2 { background-image: var(--n2); }
  .n3 { background-image: var(--n3); }
  .n4 { background-image: var(--n4); }
  .n5 { background-image: var(--n5); }
  .n6 { background-image: var(--n6); }
  .n7 { background-image: var(--n7); }
  .n8 { background-image: var(--n8); }
  .cell[class*=' n'],
  .question {
    background-size: 46%;
  }
  .flag {
    background-image: var(--pennant);
  }
  .question {
    background-image: var(--question);
  }
  .sleeper {
    background-image: var(--sleeper);
    background-size: 78%;
  }
  .awake {
    background-color: var(--danger-fill);
    background-image: var(--awake);
    background-size: 84%;
    animation: wake 0.35s var(--ease-out);
  }
  @keyframes wake {
    from {
      background-size: 40%;
    }
    60% {
      background-size: 100%;
    }
  }
  /* a flag where no mine was: crossed out */
  .wrong::after {
    position: absolute;
    inset: 12%;
    background:
      linear-gradient(45deg, #0000 45%, var(--g-text) 0 55%, #0000 0),
      linear-gradient(-45deg, #0000 45%, var(--g-text) 0 55%, #0000 0);
    content: '';
  }
  .won .flag {
    background-color: #24433a;
  }
  .cells:focus.keyed .here::before {
    position: absolute;
    inset: 0;
    z-index: 1;
    border: 2px solid var(--g-accent);
    box-shadow: 0 0 0 1px var(--g-bg);
    content: '';
  }
</style>
