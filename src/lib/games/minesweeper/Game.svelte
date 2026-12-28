<script lang="ts">
  import { Flag, Pickaxe, RotateCcw, SlidersHorizontal } from '@lucide/svelte';
  import { tick, untrack } from 'svelte';
  import { scoreText } from '../registry';
  import type { GameApi } from '../types';
  import Board from './Board.svelte';
  import Options from './Options.svelte';
  import { begin, chord, type Game, mark, minesLeft, newGame, open, OPEN, scatter } from './rules';
  import { boardOf, readSave, type Settings, sizeOf, writeSave } from './save';
  import { withoutGuessing } from './solver';

  let { api }: { api: GameApi } = $props();

  const saved = readSave(untrack(() => api.load()));
  let settings = $state.raw<Settings>({
    size: saved.size,
    own: saved.own,
    questions: saved.questions,
    noGuess: saved.noGuess,
  });
  let game = $state.raw<Game>(saved.game ?? newGame(sizeOf(saved)));
  let choosing = $state(false);
  let flagging = $state(false);
  /** this board was wanted without guessing, but none was found in time */
  let lucky = $state(saved.lucky);
  let said = $state('');
  let fresh = $state(false); // the last game was a new best

  /** played before the clock was started the last time, and what it shows */
  let before = saved.ms;
  let since: number | undefined;
  let shown = $state(saved.ms);

  let root: HTMLElement;

  const ticking = $derived(game.status === 'running' && !api.paused && !choosing);
  const over = $derived(game.status === 'won' || game.status === 'lost');
  const board = $derived(boardOf(game));
  const best = $derived(board && api.best(board));
  const left = $derived(minesLeft(game));

  const elapsed = () => before + (since === undefined ? 0 : performance.now() - since);
  const keep = () =>
    api.save(writeSave(settings, elapsed(), game, lucky), game.status === 'running');

  $effect(() => {
    if (!ticking) return;
    since = performance.now();
    const view = root.ownerDocument.defaultView!;
    const id = view.setInterval(() => (shown = elapsed()), 200);
    return () => {
      view.clearInterval(id);
      before = shown = elapsed();
      since = undefined;
    };
  });
  // Not in the clean-up above: that one still sees the game from before the last move, and would bring it back.
  $effect(() => {
    if (!ticking) untrack(() => game.status === 'running' && keep());
  });

  /** `i`: the cell the move was made on */
  function next(to: Game, i: number) {
    if (to === game) return;
    const was = game;
    const opened =
      to.cover.filter((c) => c === OPEN).length - was.cover.filter((c) => c === OPEN).length;
    game = to;
    if (to.status === 'won' || to.status === 'lost') {
      before = shown = Math.round(elapsed());
      since = undefined;
      fresh = to.status === 'won' && !!board && api.record(board, before, 'low');
      said = '';
    } else {
      // with its place: a screen reader stays silent when a text is the same as the last one
      said = opened
        ? `Row ${Math.floor(i / to.width) + 1}, column ${(i % to.width) + 1}: ${to.ground![i] || 'empty'}. ${opened} opened`
        : `${minesLeft(to)} mines left`;
    }
    keep();
  }

  function dig(i: number) {
    if (game.status === 'new') {
      const mines = settings.noGuess ? withoutGuessing(game, i) : undefined;
      lucky = settings.noGuess && !mines;
      next(open(begin(game, mines ?? scatter(game, i)), i), i);
    } else next(game.cover[i] === OPEN ? chord(game, i) : open(game, i), i);
  }

  function restart() {
    before = shown = 0;
    since = undefined;
    game = newGame(sizeOf(settings));
    fresh = lucky = false;
    said = 'New game';
    keep();
    focus();
  }

  async function focus() {
    await tick(); // behind the options nothing can take it
    root.querySelector<HTMLElement>('[data-keys]')?.focus({ preventScroll: true });
  }

  function close() {
    choosing = false;
    focus();
  }

  const clock = (ms: number) => {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
</script>

<div class="minesweeper" bind:this={root}>
  <div class="tools" inert={choosing}>
    <p class="tnum" title="Mines without a flag">
      <Flag size={16} aria-hidden="true" /><span class="sr-only">Mines left:</span>{left}
    </p>
    <button
      type="button"
      class="g-btn"
      aria-pressed={flagging}
      aria-label="Flag mode"
      title="Flag mode: a click or tap puts a flag. Without it: right-click, press longer, or the key F."
      onclick={() => (flagging = !flagging)}
    >
      {#if flagging}<Flag size={16} aria-hidden="true" />{:else}<Pickaxe
          size={16}
          aria-hidden="true"
        />{/if}
      <span class="word" aria-hidden="true">{flagging ? 'Flags' : 'Dig'}</span>
    </button>
    <button type="button" class="g-btn" aria-label="New game" title="New game" onclick={restart}>
      <RotateCcw size={16} aria-hidden="true" /><span class="word" aria-hidden="true">New</span>
    </button>
    <button
      type="button"
      class="g-btn"
      aria-label="Options"
      title="Options"
      onclick={() => (choosing = true)}
    >
      <SlidersHorizontal size={16} aria-hidden="true" /><span class="word" aria-hidden="true"
        >Options</span
      >
    </button>
    <p class="clock tnum"><span class="sr-only">Time:</span>{clock(shown)}</p>
  </div>

  <Board
    {game}
    {flagging}
    inert={choosing}
    onopen={dig}
    onmark={(i) => next(mark(game, i, settings.questions), i)}
  />

  <p class={['end', game.status]} role="status">
    {#if game.status === 'won'}
      <b>Cleared{board ? ` in ${scoreText(shown, 'time')}` : ''}.</b>
      {#if fresh}<span class="gold">A new best.</span>{:else if best !== undefined}Best: {scoreText(
          best,
          'time',
        )}{/if}
    {:else if game.status === 'lost'}
      <b>You woke one.</b>
    {:else if lucky}
      This board may need a guess.
    {:else if flagging}
      A click or tap puts a flag.
    {:else if best !== undefined}
      Best: {scoreText(best, 'time')}
    {/if}
    {#if over}<button type="button" class="btn-link" onclick={restart}>Play again</button>{/if}
  </p>
  <p class="sr-only" role="status">{said}</p>

  {#if choosing}
    <Options
      {settings}
      running={game.status === 'running'}
      best={api.best}
      onchange={(part) => {
        settings = { ...settings, ...part };
        keep();
      }}
      onplay={(part) => {
        settings = { ...settings, ...part };
        choosing = false;
        restart();
      }}
      onclose={close}
    />
  {/if}
</div>

<style>
  .minesweeper {
    position: relative;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }
  .tools {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 8px;
  }
  .tools p {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 62px;
    margin: 0;
    font-size: var(--fs-h3);
    font-weight: 700;
  }
  .tools .clock {
    justify-content: flex-end;
  }
  .tools .g-btn {
    min-width: 36px;
    padding: 0 9px;
  }
  .word {
    display: none;
  }
  @container game (min-width: 480px) {
    .tools {
      gap: 8px;
    }
    .word {
      display: inline;
    }
  }
  @media (pointer: coarse) {
    .minesweeper {
      --above: 106px;
    }
    .tools .g-btn {
      min-width: 44px;
    }
    .end,
    .end .btn-link {
      min-height: 44px;
    }
  }
  /* lying down: everything else goes beside the field */
  @container game (min-width: 560px) and (max-height: 420px) {
    .minesweeper {
      --above: 18px;
      --beside: 178px;
      grid-template: 1fr auto / minmax(0, 1fr) 160px;
    }
    .minesweeper > :global(.field) {
      grid-row: 1 / span 2;
      padding: 8px;
    }
    .tools {
      grid-column: 2;
      grid-row: 1;
      flex-direction: column;
      align-items: stretch;
    }
    .tools p,
    .tools .clock {
      justify-content: center;
    }
    .minesweeper > .end {
      grid-column: 2;
      grid-row: 2;
      flex-wrap: wrap;
      padding: 8px;
      text-align: center;
    }
    .end .btn-link {
      min-height: 36px;
    }
  }
  .end {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 36px;
    margin: 0;
    padding: 0 8px;
    color: var(--g-muted);
    font-size: var(--fs-ui);
  }
  .end b {
    color: var(--g-text);
  }
  .end .btn-link {
    padding: 6px 0;
  }
  .won b {
    color: var(--g-good);
  }
  .lost b {
    color: var(--g-bad);
  }
  .gold {
    color: var(--g-gold);
    font-weight: 700;
  }
</style>
