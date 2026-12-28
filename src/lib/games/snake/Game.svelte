<script lang="ts">
  import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Pause } from '@lucide/svelte';
  import { untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { GameApi } from '../types';
  import { berry, dots, head, moth, thorns, tongue } from './art';
  import {
    BONUS_POINTS,
    BONUS_STEPS,
    type Dir,
    DOWN,
    EDGES,
    LEFT,
    newGame,
    next,
    readSave,
    RIGHT,
    score,
    SIZE,
    SPEEDS,
    step,
    stepMs,
    turn,
    UP,
  } from './rules';
  import { trace } from './shape';

  let { api }: { api: GameApi } = $props();

  const SPEED_NAMES = { slow: 'Slow', normal: 'Normal', fast: 'Fast' };
  const EDGE_NAMES = { walls: 'Walls', open: 'Open' };
  const KEYS: Record<string, Dir> = {
    ArrowUp: UP,
    ArrowRight: RIGHT,
    ArrowDown: DOWN,
    ArrowLeft: LEFT,
    KeyW: UP,
    KeyD: RIGHT,
    KeyS: DOWN,
    KeyA: LEFT,
  };
  const COUNT_MS = 600;
  /** pixels a finger moves before it is a turn */
  const SWIPE = 18;
  /** pixels of a model in a cell: everything moves and is drawn in whole ones */
  const PX = 8;
  /** The tail gets thinner towards its end: lines on top of each other, each from this far along the snake, this many pixels wide. */
  const TAIL = [
    { from: 0, width: 2, dash: '0.6 999' },
    { from: 0.5, width: 4, dash: '0.9 999' },
    { from: 1.25, width: 6, dash: '999' },
  ];

  const saved = readSave(untrack(() => api.load()));
  let speed = $state(saved.speed);
  let edges = $state(saved.edges);
  let game = $state.raw(saved.game ?? newGame(saved.speed, saved.edges, 0));

  /**
   * menu: before the first game. count: 3, 2, 1. rest: paused by the person. away: paused because the game is out of sight
   * or has lost the focus, goes on when it is back. The snake only moves in `run`, and only with the focus, as no key would reach it.
   */
  let phase = $state<'menu' | 'count' | 'run' | 'rest' | 'away' | 'over'>(
    saved.game ? 'rest' : 'menu',
  );
  let count = $state(3);
  let fresh = $state(false); // the last game was a new best
  let said = $state('');

  // where the last step is: `t` from 0 to 1, `gone` is the cell the tail left in it
  let t = $state(1);
  let gone = $state.raw<number>();
  let since = 0; // ms since that step
  /** the cells it ate in, a bulge until the tail has passed them */
  let meals = $state.raw<number[]>([]);
  let burst = $state.raw<{ cell: number; bonus: boolean }>();

  let root: HTMLElement;
  let field: HTMLElement;

  const shape = $derived(trace(game, gone, prefersReducedMotion.current ? 1 : t));
  const points = $derived(score(game));
  /** the board of the settings on the card, and the one of the game on the field */
  const chosen = $derived(`${speed}-${edges}`);
  const board = $derived(phase === 'menu' ? chosen : `${game.speed}-${game.edges}`);
  const best = $derived(api.best(board) ?? 0);
  const live = $derived(phase === 'run' || phase === 'count');
  /** the head looks to the next turn as soon as that is asked for */
  const looks = $derived(game.turns[0] ?? game.dir);

  const x = (cell: number) => cell % SIZE;
  const y = (cell: number) => Math.floor(cell / SIZE);

  function keep() {
    const running = phase !== 'menu' && phase !== 'over';
    api.save({ speed, edges, game: running ? game : undefined }, running);
  }

  function start() {
    game = newGame(speed, edges, crypto.getRandomValues(new Int32Array(1))[0]);
    gone = undefined;
    since = stepMs(game);
    meals = [];
    burst = undefined;
    phase = 'run';
    said = 'Go';
    root.focus({ preventScroll: true });
  }

  function pause() {
    phase = 'rest';
    said = `Paused. Score ${points}`;
    root.focus({ preventScroll: true });
    keep();
  }

  function goOn() {
    phase = 'count';
    root.focus({ preventScroll: true });
  }

  function finish() {
    phase = 'over';
    fresh = points > 0 && api.record(board, points, 'high');
    said = `${game.state === 'won' ? 'You won' : 'Game over'}. Score ${points}${fresh ? ', a new best' : ''}. Press Enter to play again`;
    root.focus({ preventScroll: true });
    keep();
  }

  function advance() {
    const before = game;
    game = step(before);
    const grew = game.snake.length > before.snake.length;
    const stands = game.snake === before.snake;
    gone = grew || stands ? undefined : before.snake.at(-1);
    meals = [...meals.filter((m) => game.snake.includes(m)), ...(grew ? [game.snake[0]] : [])];
    if (score(game) > score(before)) {
      burst = { cell: game.snake[0], bonus: game.caught > before.caught };
      said = `Score ${score(game)}`;
    }
    if (game.state === 'lost' || game.state === 'won') finish();
    else keep();
  }

  function steer(dir: Dir) {
    game = turn(game, dir);
    // out of the last moment in front of a wall at once
    if (phase === 'run' && game.state === 'held' && step(game).state === 'playing')
      since = stepMs(game);
  }

  $effect(() => {
    if (phase !== 'run' || api.paused) return;
    const view = root.ownerDocument.defaultView!;
    let last: number | undefined;
    let id = view.requestAnimationFrame(function frame(now) {
      id = view.requestAnimationFrame(frame);
      // after a hang it goes on from where it was, and never takes several steps at once
      since += Math.min(now - (last ?? now), 100);
      last = now;
      const ms = stepMs(game);
      if (since >= ms) {
        since = Math.min(since - ms, ms);
        advance();
      }
      t = game.state === 'held' ? 1 : Math.floor((since / ms) * PX) / PX;
    });
    return () => view.cancelAnimationFrame(id);
  });

  $effect(() => {
    if (phase !== 'count' || api.paused) return;
    count = 3;
    const view = root.ownerDocument.defaultView!;
    const id = view.setInterval(() => {
      count--;
      if (!count) phase = 'run';
    }, COUNT_MS);
    return () => view.clearInterval(id);
  });

  const PAD: { dir: Dir; name: string; Icon: typeof ArrowUp }[] = [
    { dir: UP, name: 'Up', Icon: ArrowUp },
    { dir: LEFT, name: 'Left', Icon: ArrowLeft },
    { dir: RIGHT, name: 'Right', Icon: ArrowRight },
    { dir: DOWN, name: 'Down', Icon: ArrowDown },
  ];

  const inside = () => root.contains(root.ownerDocument.activeElement);
  $effect(() => {
    if (api.paused && live) phase = 'away';
    else if (!api.paused && phase === 'away' && inside()) phase = 'count';
  });
  function blurred(e: FocusEvent) {
    if (live && !root.contains(e.relatedTarget as Node | null)) phase = 'away';
  }
  function focused(e: FocusEvent) {
    // the buttons of the card say themselves how it goes on
    if (phase === 'away' && !api.paused && !(e.target as Element).closest('.g-veil'))
      phase = 'count';
  }

  function key(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const dir = KEYS[e.key] ?? KEYS[e.code];
    // on a button these keys press that button
    const enter = e.target === root && (e.code === 'Space' || e.code === 'Enter');
    if (dir !== undefined && live) {
      if (!e.repeat) steer(dir);
    } else if (dir !== undefined && phase === 'menu' && e.target === root) {
      start();
      steer(dir);
    } else if (live && (e.code === 'KeyP' || (enter && e.code === 'Space'))) pause();
    else if ((phase === 'rest' || phase === 'away') && (e.code === 'KeyP' || enter)) goOn();
    else if ((phase === 'menu' || phase === 'over') && enter && !e.repeat) start();
    else return;
    e.preventDefault();
  }

  // the finger or button that steers: where it was when it last made a turn
  let from: { id: number; x: number; y: number; turned: boolean } | undefined;
  let thumb = $state<Dir>();

  /** The way from a point, unless it is hardly one. */
  function way(dx: number, dy: number, least: number): Dir | undefined {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < least) return;
    return Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? LEFT : RIGHT) : dy < 0 ? UP : DOWN;
  }
  function onPad(e: PointerEvent, pad: Element) {
    const r = pad.getBoundingClientRect();
    const dir = way(
      e.clientX - r.left - r.width / 2,
      e.clientY - r.top - r.height / 2,
      r.width / 12,
    );
    if (dir === undefined || dir === thumb) return;
    thumb = dir;
    steer(dir);
  }
  /** Towards the point somebody clicked or tapped, seen from the head: only ever to its left or right. */
  function towards(e: PointerEvent) {
    const r = field.getBoundingClientRect();
    const head = game.snake[0];
    const dx = ((e.clientX - r.left) / r.width) * SIZE - x(head) - 0.5;
    const dy = ((e.clientY - r.top) / r.height) * SIZE - y(head) - 0.5;
    const dir = (game.turns.at(-1) ?? game.dir) % 2 ? way(0, dy, 0.5) : way(dx, 0, 0.5);
    if (dir !== undefined) steer(dir);
  }
  function down(e: PointerEvent) {
    const el = e.target as Element;
    const pad = el.closest('.pad');
    if (!live || e.button || (!pad && el.closest('button'))) return;
    from = { id: e.pointerId, x: e.clientX, y: e.clientY, turned: false };
    thumb = undefined;
    if (pad) onPad(e, pad);
    else if (e.pointerType === 'mouse') towards(e);
  }
  function move(e: PointerEvent) {
    if (!live || e.pointerId !== from?.id) return;
    const pad = (e.target as Element).closest('.pad');
    if (pad) return onPad(e, pad);
    const dir =
      e.pointerType === 'mouse' ? undefined : way(e.clientX - from.x, e.clientY - from.y, SWIPE);
    if (dir === undefined) return;
    from = { id: e.pointerId, x: e.clientX, y: e.clientY, turned: true };
    steer(dir);
  }
  function up(e: PointerEvent) {
    if (e.pointerId !== from?.id) return;
    const tap =
      e.type === 'pointerup' && e.pointerType !== 'mouse' && !from.turned && thumb === undefined;
    from = undefined;
    thumb = undefined;
    if (tap && live) towards(e);
  }
</script>

{#snippet choice(
  name: string,
  label: string,
  options: readonly string[],
  names: Record<string, string>,
  value: string,
  set: (v: string) => void,
)}
  <fieldset class="choice">
    <legend>{label}</legend>
    {#each options as option (option)}
      <label class={{ chosen: value === option }}>
        <input
          type="radio"
          {name}
          value={option}
          checked={value === option}
          onchange={() => (set(option), keep())}
        />
        {names[option]}
      </label>
    {/each}
  </fieldset>
{/snippet}

{#snippet lines(cls: string, less: number)}
  {#each TAIL as { from, width, dash } (from)}
    {#each shape.lines as line, i (i)}
      <path
        class={cls}
        d={line.d}
        stroke-width={(width - less) / PX}
        stroke-dasharray={dash}
        stroke-dashoffset={line.start - from}
      />
    {/each}
  {/each}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="snake"
  role="application"
  aria-label="Snake. Arrow keys turn, Space pauses."
  data-keys
  tabindex="0"
  bind:this={root}
  onkeydown={key}
  onfocusin={focused}
  onfocusout={blurred}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
>
  <div class="hud">
    <p><small>Score</small><b class="tnum">{points}</b></p>
    <p class={{ gold: points > best }}>
      <small>Best</small><b class="tnum">{Math.max(best, points)}</b>
    </p>
    <button type="button" class="g-btn" aria-label="Pause" disabled={!live} onclick={pause}
      ><Pause size={16} aria-hidden="true" /></button
    >
  </div>

  <div
    class={['board', game.edges, game.state]}
    style:--border={game.edges === 'open' ? dots : thorns.join()}
    aria-hidden="true"
  >
    <div class="field" bind:this={field}>
      <div
        class="light"
        style:left="{((x(game.snake[0]) + 0.5) / SIZE) * 100}%"
        style:top="{((y(game.snake[0]) + 0.5) / SIZE) * 100}%"
      ></div>

      {#if game.food >= 0}
        {#key game.food}
          <div
            class="berry"
            style:left="{(x(game.food) / SIZE) * 100}%"
            style:top="{(y(game.food) / SIZE) * 100}%"
          >
            <i style:background-image={berry}></i>
          </div>
        {/key}
      {/if}
      {#if game.bonus}
        <div
          class={['moth', { leaving: game.bonus.left < BONUS_STEPS / 4 }]}
          style:left="{(x(game.bonus.cell) / SIZE) * 100}%"
          style:top="{(y(game.bonus.cell) / SIZE) * 100}%"
          style:--left="{(game.bonus.left / BONUS_STEPS) * 100}%"
        >
          <i style:background-image={moth}></i><b></b>
        </div>
      {/if}

      <svg class="body" viewBox="0 0 {SIZE} {SIZE}" shape-rendering="crispEdges">
        {@render lines('scales', 0)}
        {#each meals.filter((m) => game.snake.indexOf(m) > 0 && game.snake.indexOf(m) < game.snake.length - 2) as m (m)}
          <rect class="full" x={x(m)} y={y(m)} width="1" height="1" />
        {/each}
        {@render lines('shine', 2)}
        {#each shape.lines as line, i (i)}
          <path class="marks" d={line.d} stroke-dashoffset={line.start - shape.length} />
        {/each}
      </svg>
      {#each shape.heads as [hx, hy], i (i)}
        <div
          class="head"
          style:background-image={head}
          style:translate="calc(var(--cell) * {hx}) calc(var(--cell) * {hy})"
          style:rotate="{90 * (looks - 1)}deg"
        >
          <i style:background-image={tongue}></i>
        </div>
      {/each}

      {#if burst && !prefersReducedMotion.current}
        {#key burst}
          <div
            class={['burst', { gold: burst.bonus }]}
            style:left="{((x(burst.cell) + 0.5) / SIZE) * 100}%"
            style:top="{((y(burst.cell) + 0.5) / SIZE) * 100}%"
          >
            {#each { length: 8 } as _, i (i)}<i style:rotate="{i * 45}deg"></i>{/each}
            {#if burst.bonus}<b>+{BONUS_POINTS}</b>{/if}
          </div>
        {/key}
      {/if}
      {#if phase === 'count'}
        {#key count}<p class="count">{count}</p>{/key}
      {/if}
    </div>
  </div>

  <div class="pad">
    {#each PAD as { dir, name, Icon } (dir)}
      <!-- a click without a pointer comes from the keyboard or a screen reader -->
      <button
        type="button"
        class={['g-btn', name.toLowerCase(), { pressed: thumb === dir }]}
        aria-label={name}
        onclick={(e) => live && !e.detail && steer(dir)}
      >
        <Icon size={22} aria-hidden="true" />
      </button>
    {/each}
  </div>

  {#if phase === 'rest' || phase === 'away'}
    <div class="g-veil">
      <section class="g-card" aria-label="Paused">
        <h2>Paused</h2>
        <button type="button" class="btn-primary" onclick={goOn}>Go on</button>
        <button type="button" class="g-btn" onclick={finish}>End this game</button>
      </section>
    </div>
  {:else if phase === 'menu' || phase === 'over'}
    <div class="g-veil">
      <form class="g-card" onsubmit={(e) => (e.preventDefault(), start())}>
        {#if phase === 'menu'}
          <h2>Snake</h2>
        {:else}
          <h2>{game.state === 'won' ? 'You filled the whole field' : 'Game over'}</h2>
          <p>
            {#if game.state === 'lost'}{next(game.snake[0], game.turns[0] ?? game.dir, game.edges) <
              0
                ? 'You ran into the thorns.'
                : 'You bit yourself.'}{/if}
            <strong class={{ gold: fresh }}
              >{points} {points === 1 ? 'point' : 'points'}{fresh ? ', a new best' : ''}</strong
            >
          </p>
        {/if}
        {@render choice(
          'speed',
          'Speed',
          SPEEDS,
          SPEED_NAMES,
          speed,
          (v) => (speed = v as typeof speed),
        )}
        {@render choice(
          'edges',
          'Edges',
          EDGES,
          EDGE_NAMES,
          edges,
          (v) => (edges = v as typeof edges),
        )}
        <button class="btn-primary">{phase === 'menu' ? 'Play' : 'Play again'}</button>
        <p>Best here: {api.best(chosen) ?? 0}</p>
      </form>
    </div>
  {/if}

  <p class="sr-only" role="status">{said}</p>
</div>

<style>
  /* registered, so that they are worked out once, on the game itself: browsers forget to update container units inside of a var() */
  @property --room {
    syntax: '<length>';
    inherits: true;
    initial-value: 0px;
  }
  @property --cell {
    syntax: '<length>';
    inherits: true;
    initial-value: 0px;
  }

  .snake {
    --ground: #10141f;
    --ground-2: #131927;
    --scales: #7587aa;
    --shine: #a9bcd8;
    --marks: #64799b;

    --hud: 36px;
    --room: min(100cqw - 16px, 100cqh - 24px - var(--hud));
    --cell: calc(var(--room) / 17);
    --side: calc(var(--cell) * 17);

    position: relative;
    display: grid;
    align-content: center;
    justify-items: center;
    gap: 8px;
    width: 100%;
    height: 100%;
    padding: 8px;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    outline: none;
  }

  /* half a pixel of the models is a whole one of the screen */
  @supports (width: round(down, 5px, 4px)) {
    .snake {
      --cell: round(down, var(--room) / 17, 4px);
    }
  }

  .hud {
    display: flex;
    align-items: center;
    gap: 16px;
    width: var(--side);
    height: var(--hud);
  }
  .hud p {
    display: flex;
    align-items: baseline;
    gap: 6px;
    margin: 0;
  }
  .hud small {
    color: var(--g-muted);
    font-size: var(--fs-label);
    font-weight: 600;
  }
  .hud b {
    font-size: var(--fs-h2);
    font-weight: 800;
    line-height: 1.2;
  }
  .hud .g-btn {
    width: var(--hud);
    min-height: var(--hud);
    margin-left: auto;
    padding: 0;
  }
  .gold {
    color: var(--g-gold);
  }

  .board {
    position: relative;
    width: var(--side);
    height: var(--side);
    padding: calc(var(--cell) / 2);
    background-color: var(--g-panel);
    border-radius: var(--radius);
    outline: 1px solid var(--g-line);
    outline-offset: -1px;
  }
  .snake:focus-visible .board {
    outline: 2px solid var(--g-accent);
  }
  /* above, on the left, below, on the right */
  .walls {
    background-image: var(--border);
    background-position:
      top left,
      top left,
      bottom left,
      top right;
    background-repeat: repeat-x, repeat-y;
    background-size:
      var(--cell) calc(var(--cell) / 2),
      calc(var(--cell) / 2) var(--cell);
  }
  .open {
    background-image: var(--border);
    background-size: calc(var(--cell) / 2) calc(var(--cell) / 2);
  }

  .field {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: repeating-conic-gradient(var(--ground) 0 25%, var(--ground-2) 0 50%) 0 0 / 12.5%
      12.5%;
  }

  .light {
    position: absolute;
    width: calc(var(--cell) * 11);
    height: calc(var(--cell) * 11);
    margin: calc(var(--cell) * -5.5);
    background: radial-gradient(
      closest-side,
      rgb(169 203 224 / 0.17),
      rgb(169 203 224 / 0.06) 55%,
      transparent
    );
  }

  .body {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    fill: none;
  }
  .lost .body,
  .lost .head {
    filter: grayscale(1) brightness(0.62);
  }
  .scales {
    stroke: var(--scales);
  }
  .full {
    fill: var(--scales);
  }
  .shine {
    stroke: var(--shine);
  }
  .marks {
    stroke: var(--marks);
    stroke-width: 0.25;
    stroke-dasharray: 0.25 0.75;
  }
  .head {
    position: absolute;
    top: 0;
    left: 0;
    width: calc(var(--cell) * 1.25);
    height: calc(var(--cell) * 1.25);
    margin: calc(var(--cell) * -0.625);
  }
  .head,
  .field i {
    background-size: 100% 100%;
  }
  .head i {
    position: absolute;
    top: 35%;
    left: 100%;
    width: 30%;
    height: 30%;
    opacity: 0;
    animation: flick 2.4s step-end infinite;
  }
  @keyframes flick {
    82%,
    92% {
      opacity: 1;
    }
    87%,
    97% {
      opacity: 0;
    }
  }

  .berry,
  .moth {
    position: absolute;
    width: 6.25%;
    height: 6.25%;
  }
  .berry::before {
    content: '';
    position: absolute;
    inset: -90%;
    background: radial-gradient(closest-side, rgb(220 128 146 / 0.38), transparent);
    animation: glow 1.8s ease-in-out infinite alternate;
  }
  .berry i,
  .moth i {
    position: absolute;
    inset: 0;
  }
  .berry i {
    animation: ripen 0.25s steps(4);
  }
  @keyframes glow {
    from {
      opacity: 0.55;
    }
  }
  @keyframes ripen {
    from {
      transform: scale(0);
    }
  }

  .field .moth i {
    background-size: 200% 100%;
    animation: flap 0.36s steps(2) infinite;
  }
  /* how long it stays */
  .moth b {
    position: absolute;
    inset: 87.5% 0 0;
    background: linear-gradient(to right, var(--g-gold) var(--left), rgb(220 191 131 / 0.25) 0);
  }
  .leaving {
    animation: fade 0.3s infinite alternate;
  }
  @keyframes flap {
    to {
      background-position: 200% 0;
    }
  }
  @keyframes fade {
    to {
      opacity: 0.45;
    }
  }

  .burst {
    position: absolute;
    color: #f3b3be;
  }
  .burst i {
    position: absolute;
  }
  .burst i::before {
    content: '';
    position: absolute;
    width: calc(var(--cell) / 4);
    height: calc(var(--cell) / 4);
    margin: calc(var(--cell) / -8);
    background: currentColor;
    animation: spark 0.45s var(--ease-out) both;
  }
  .burst b {
    position: absolute;
    translate: -50% -50%;
    font-size: max(14px, var(--cell) * 0.8);
    font-weight: 800;
    animation: rise 0.9s var(--ease-out) both;
  }
  .burst.gold {
    color: var(--g-gold);
  }
  @keyframes spark {
    from {
      transform: translateX(calc(var(--cell) * 0.4));
    }
    to {
      transform: translateX(calc(var(--cell) * 1.5)) scale(0);
    }
  }
  @keyframes rise {
    to {
      transform: translateY(calc(var(--cell) * -1.6));
      opacity: 0;
    }
  }

  .count {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    margin: 0;
    font-size: calc(var(--cell) * 5);
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    animation: tick 0.6s var(--ease-out) both;
  }
  @keyframes tick {
    from {
      transform: scale(1.3);
      opacity: 0;
    }
    30% {
      opacity: 0.85;
    }
    to {
      opacity: 0.35;
    }
  }

  .pad {
    display: none;
    grid-template: repeat(3, 1fr) / repeat(3, 1fr);
    width: 148px;
    height: 148px;
  }
  .pad .g-btn {
    min-height: 0;
    padding: 0;
  }
  .pad .pressed {
    background: var(--accent-soft);
    border-color: var(--g-accent);
  }
  .up {
    grid-area: 1 / 2;
  }
  .left {
    grid-area: 2 / 1;
  }
  .right {
    grid-area: 2 / 3;
  }
  .down {
    grid-area: 3 / 2;
  }

  /* under a thumb: below the field, and beside it when it is lying down; without the room for it, swiping is enough */
  @media (pointer: coarse) {
    .snake {
      --hud: 44px;
    }
    @container game (min-height: 450px) and (max-aspect-ratio: 1) {
      .snake {
        --room: min(100cqw - 16px, 100cqh - 180px - var(--hud));
      }
      .pad {
        display: grid;
      }
    }
  }
  @container game (min-width: 600px) and (min-aspect-ratio: 5/4) {
    .snake {
      --room: min(100cqw - 208px, 100cqh - 16px);
      grid-template: 1fr auto / auto 168px;
      gap: 0 24px;
      justify-content: center;
    }
    .board {
      grid-area: 1 / 1 / 3 / 2;
    }
    .hud {
      flex-direction: column;
      align-items: start;
      justify-content: center;
      width: 100%;
      height: auto;
    }
    .hud p {
      flex-direction: column;
      gap: 0;
    }
    .hud b {
      font-size: var(--fs-display);
    }
    .hud .g-btn {
      margin: 0;
    }
  }
  @media (pointer: coarse) {
    @container game (min-width: 600px) and (min-aspect-ratio: 5/4) {
      .pad {
        display: grid;
        grid-area: 2 / 2;
      }
    }
  }

  .choice {
    display: flex;
    gap: 6px;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .choice legend {
    margin-bottom: 4px;
    padding: 0;
    font-size: var(--fs-ui);
    font-weight: 600;
  }
  .choice label {
    flex: 1;
    display: grid;
    place-items: center;
    min-height: 36px;
    background: var(--g-raised);
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
    font-size: var(--fs-ui);
    cursor: pointer;
  }
  .choice label:hover {
    border-color: var(--g-muted);
  }
  .choice .chosen {
    background: var(--accent-soft);
    border-color: var(--g-accent);
    font-weight: 700;
  }
  .choice label:has(input:focus-visible) {
    outline: 2px solid var(--g-accent);
    outline-offset: 2px;
  }
  .choice input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }

  @media (pointer: coarse) {
    .choice label {
      min-height: 44px;
    }
  }

  .g-card p {
    margin: 0;
  }
  .g-card strong {
    display: block;
    color: var(--g-text);
    font-size: var(--fs-h3);
  }
  .g-card strong.gold {
    color: var(--g-gold);
  }
  .g-veil {
    touch-action: auto;
  }
</style>
