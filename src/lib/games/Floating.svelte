<script lang="ts">
  import './games.scss';
  import { goto } from '$app/navigation';
  import { innerHeight, innerWidth } from 'svelte/reactivity/window';
  import { ChevronDown, ChevronUp, Maximize2, Move, PictureInPicture2, X } from '@lucide/svelte';
  import { playing } from './now.svelte';
  import { canPip, close, dock, focusGame, folded, seat, store, toPip } from './player.svelte';
  import { gameOf } from './registry';
  import { BAR, moveBy, placeOf, readPlace, rectOf, sizeBy, type Rect } from './window';

  const name = $derived(gameOf(playing.id)?.name);
  const docked = $derived(dock());
  const shut = $derived(folded());

  // ---- where it sits ----------------------------------------------------------------------------------------

  let place = $state.raw(readPlace(store.get('window')));
  /** where the message box begins; the window stays above it unless the person puts it there */
  let floor = $state(Infinity);
  const room = $derived({
    w: innerWidth.current ?? 0,
    h: innerHeight.current ?? 0,
    floor: Math.min(floor, innerHeight.current ?? 0),
  });
  /** while it is being dragged */
  let held = $state.raw<Rect>();
  const rect = $derived(held ?? rectOf(place, room, shut));

  function put(r: Rect) {
    place = placeOf(r, room, place);
    store.put('window', place);
  }

  $effect(() => {
    let box: Element | null | undefined;
    const measure = () => {
      const at = box?.getBoundingClientRect();
      floor = at?.height ? at.top : Infinity;
    };
    // it grows with what is written, and moves when the keyboard of a phone opens
    const sizes = new ResizeObserver(measure);
    const app = document.querySelector('.shell')!;
    sizes.observe(app);
    const find = () => {
      const found = document.getElementById('composer-input')?.closest('.composer');
      if (found === box) return;
      if (box) sizes.unobserve(box);
      if ((box = found)) sizes.observe(box);
      measure();
    };
    // it comes and goes with the channel
    const changes = new MutationObserver(find);
    changes.observe(app, { childList: true, subtree: true });
    find();
    return () => {
      sizes.disconnect();
      changes.disconnect();
    };
  });

  /** Drags the window, or some of its edges. */
  function drag(e: PointerEvent & { currentTarget: HTMLElement }, edges = '') {
    if (docked || e.button || (!edges && (e.target as Element).closest('button:not(.move)')))
      return;
    e.preventDefault(); // the focus stays where it is
    const grip = e.currentTarget;
    const from = { x: e.clientX, y: e.clientY, rect };
    grip.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      const [dx, dy] = [m.clientX - from.x, m.clientY - from.y];
      held = edges ? sizeBy(from.rect, edges, dx, dy, room) : moveBy(from.rect, dx, dy, room);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener(
      'lostpointercapture',
      () => {
        grip.removeEventListener('pointermove', move);
        if (held) put(held);
        held = undefined;
        focusGame();
      },
      { once: true },
    );
  }

  const STEPS: Record<string, [number, number]> = {
    ArrowLeft: [-16, 0],
    ArrowRight: [16, 0],
    ArrowUp: [0, -16],
    ArrowDown: [0, 16],
  };
  function steer(e: KeyboardEvent) {
    const step = STEPS[e.key];
    if (!step) return;
    e.preventDefault();
    put(e.shiftKey && !shut ? sizeBy(rect, 'se', ...step, room) : moveBy(rect, ...step, room));
  }

  // docked, it takes its room from the page: the chat gets smaller and nothing of it is covered
  $effect(() => {
    if (!docked) return;
    const root = document.documentElement;
    const kind = shut ? 'game-below' : docked === 'side' ? 'game-beside' : 'game-below';
    root.classList.add('game-docked', kind);
    root.classList.toggle('game-shut', shut);
    return () => root.classList.remove('game-docked', kind, 'game-shut');
  });

  // ---- what its buttons do ----------------------------------------------------------------------------------

  function fold() {
    playing.small = !shut;
    if (!playing.small) focusGame();
  }

  /** A swipe on the bar moves the window, it does not open the lists of the chat. */
  function noSwipe(el: HTMLElement) {
    const stop = (e: Event) => e.stopPropagation();
    el.addEventListener('touchstart', stop, { passive: true });
    return () => el.removeEventListener('touchstart', stop);
  }

  let pipFailed = $state(false);

  function shutDown(e: MouseEvent) {
    close();
    // with the keyboard: back to writing. A tap must not open the keyboard of a phone
    if (!e.detail) document.getElementById('composer-input')?.focus();
  }
</script>

<section
  class={['games', 'floating', docked, { shut, held }]}
  aria-label={`${name}, small window`}
  style:left={docked ? undefined : `${rect.x}px`}
  style:top={docked ? undefined : `${rect.y}px`}
  style:width={docked ? undefined : `${rect.w}px`}
  style:height={docked ? undefined : `${rect.h}px`}
  style:--bar={`${BAR}px`}
  {@attach noSwipe}
>
  <!-- svelte-ignore a11y_no_static_element_interactions the same can be done with the keys on its first button -->
  <header class="bar" onpointerdown={drag}>
    {#if !docked}
      <button
        type="button"
        class="tool move"
        title="Drag to move. Or use the arrow keys: they move the window, with Shift they change its size."
        aria-label="Move the window with the arrow keys, with Shift change its size"
        onkeydown={steer}
      >
        <Move size={16} aria-hidden="true" />
      </button>
    {/if}
    <h2>{name}</h2>
    {#if pipFailed}<span class="oops" role="alert">Not possible here</span>{/if}
    {#if canPip && !pipFailed}
      <button
        type="button"
        class="tool"
        title="Picture-in-picture"
        aria-label="Picture-in-picture"
        onclick={() => toPip().catch(() => (pipFailed = true))}
      >
        <PictureInPicture2 size={18} aria-hidden="true" />
      </button>
    {/if}
    <button
      type="button"
      class="tool"
      title="Open on the games page"
      aria-label="Open on the games page"
      onclick={() => goto(`/games?play=${playing.id}`)}
    >
      <Maximize2 size={16} aria-hidden="true" />
    </button>
    <button
      type="button"
      class="tool"
      title={shut ? 'Show the game' : 'Minimise'}
      aria-label={shut ? 'Show the game' : 'Minimise'}
      aria-expanded={!shut}
      onclick={fold}
    >
      {#if shut}<ChevronUp size={18} aria-hidden="true" />{:else}<ChevronDown
          size={18}
          aria-hidden="true"
        />{/if}
    </button>
    <button
      type="button"
      class="tool"
      title="Close the game"
      aria-label="Close the game"
      onclick={shutDown}
    >
      <X size={18} aria-hidden="true" />
    </button>
  </header>
  <div class="inner" {@attach seat}></div>
  {#if !docked && !shut}
    {#each ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw'] as edges (edges)}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="edge {edges}" onpointerdown={(e) => drag(e, edges)}></div>
    {/each}
  {/if}
</section>

<style>
  .floating {
    position: fixed;
    /* below the pickers of the message box (20) and the lists that slide in (39 and 40) */
    z-index: 18;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.45);
    animation: enter 0.14s var(--ease-out);
    --tw-enter-opacity: 0;
    --tw-enter-translate-y: 8px;
  }
  .bar {
    flex: none;
    display: flex;
    align-items: center;
    gap: 2px;
    height: calc(var(--bar) - 2px); /* the borders belong to it */
    padding: 0 4px 0 12px;
    background: var(--g-panel);
    border-radius: var(--radius) var(--radius) 0 0;
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  .bar:has(.move) {
    padding-left: 4px;
  }
  .floating.held .bar {
    cursor: grabbing;
  }
  .floating.shut .bar {
    border-radius: var(--radius);
  }
  h2 {
    flex: 1;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    font-size: var(--fs-ui);
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .oops {
    color: var(--g-bad);
    font-size: var(--fs-label);
  }
  .tool {
    flex: none;
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    padding: 0;
    background: none;
    border: 0;
    border-radius: var(--radius);
    color: var(--g-muted);
    transition:
      background-color 0.12s var(--ease-out),
      color 0.12s var(--ease-out);
  }
  .tool:hover {
    background: var(--g-raised);
    color: var(--g-text);
  }
  .tool:focus-visible {
    outline-offset: -2px;
  }
  .move {
    cursor: inherit;
  }
  @media (pointer: coarse) {
    .tool {
      width: 42px;
      height: 42px;
    }
  }
  .inner {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    border-top: 1px solid var(--g-line);
    border-radius: 0 0 var(--radius) var(--radius);
  }
  .shut .inner {
    display: none;
  }

  .edge {
    position: absolute;
    touch-action: none;
  }
  .n,
  .s {
    left: 0;
    right: 0;
    height: 8px;
    cursor: ns-resize;
  }
  .e,
  .w {
    top: 0;
    bottom: 0;
    width: 8px;
    cursor: ew-resize;
  }
  .n,
  .ne,
  .nw {
    top: -5px;
  }
  .s,
  .se,
  .sw {
    bottom: -5px;
  }
  .e,
  .ne,
  .se {
    right: -5px;
  }
  .w,
  .nw,
  .sw {
    left: -5px;
  }
  .ne,
  .nw,
  .se,
  .sw {
    width: 14px;
    height: 14px;
  }
  .ne,
  .sw {
    cursor: nesw-resize;
  }
  .nw,
  .se {
    cursor: nwse-resize;
  }

  /* ---- docked: --dock is how much of the screen it takes ---- */
  :global(html.game-docked) {
    --dock: calc(44px + max(360px, min(100vw + 24px, 50dvh)));
  }
  :global(html.game-beside) {
    --dock: 320px;
  }
  :global(html.game-shut) {
    --dock: 44px;
  }
  :global(html.game-below body) {
    --seen-h: var(--app-h, 100dvh);
    padding-bottom: var(--dock);
  }
  /* the whole app below the root layout */
  :global(html.game-below body > div > .shell) {
    --app-h: calc(var(--seen-h) - var(--dock));
  }
  :global(html.game-beside body) {
    padding-right: var(--dock);
  }
  .floating.bottom,
  .floating.side {
    border-width: 1px 0 0;
    border-radius: 0;
    box-shadow: none;
  }
  .floating.bottom,
  .floating.side.shut {
    left: 0;
    right: 0;
    top: calc(var(--app-h, 100dvh) - var(--dock));
    height: var(--dock);
  }
  .floating.side:not(.shut) {
    top: 0;
    right: 0;
    width: var(--dock);
    height: var(--app-h, 100dvh);
    border-width: 0 0 0 1px;
  }
  .floating.bottom .bar,
  .floating.side .bar {
    border-radius: 0;
    cursor: default;
    touch-action: auto;
  }
  .floating.bottom .inner,
  .floating.side .inner {
    border-radius: 0;
  }
</style>
