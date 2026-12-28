<script lang="ts">
  import { Flag, Handshake, Plus, Undo2 } from '@lucide/svelte';
  import { onDestroy, tick, untrack } from 'svelte';
  import type { GameApi } from '../types';
  import Board from './Board.svelte';
  import { Bot } from './bot';
  import { JUDGE, LEVELS } from './levels';
  import { Match, read, SIDES, takesDraw, write, type Result } from './match';
  import { pgn, PIECES, spoken } from './notation';
  import Piece from './Piece.svelte';
  import { follow, type Figure } from './pieces';
  import { fromOf, pieceOf, promotionOf, toOf, type Side } from './rules';

  let { api }: { api: GameApi } = $props();

  /** A bot that answers at once feels like a wall: it takes at least this long, in milliseconds. */
  const PAUSE = 450;
  const SIDE_NAMES = { white: 'White', black: 'Black', random: 'Random' };
  const HOW: Record<Result['how'], string> = {
    checkmate: 'Checkmate.',
    stalemate: 'Stalemate: no move is left, but the king is not in check.',
    repetition: 'The same position came up three times.',
    fifty: 'Fifty moves in a row without a capture or a pawn move.',
    material: 'Neither side has enough pieces left to win.',
    resigned: 'You resigned.',
    agreed: 'The bot took your offer.',
  };

  const kept = untrack(() => read(api.load()));
  let level = $state(kept.level);
  let side = $state(kept.side);
  let match = $state.raw(kept.match ?? new Match(kept.level, 0));
  /** goes up with every change of the match, which Svelte can't see by itself */
  let version = $state(0);
  /** false before the first game */
  let begun = $state(!!kept.match);
  let dialog = $state<'new' | 'resign' | 'end' | undefined>(
    kept.match && !kept.match.result ? undefined : 'new',
  );
  /** the four moves to choose from when a pawn has come to the last rank */
  let promoting = $state.raw<number[]>();
  let figures = $state.raw<Figure[]>(untrack(() => follow([], match.position)));
  let offering = $state(false);
  let refused = $state(false); // until the next move
  let fresh = $state(false); // the last win was a new best
  let copied = $state('');
  let late = $state(false); // the end shows a moment after the last move, but at once when it is asked for
  let said = $state('');
  let root: HTMLElement;

  const bot = new Bot();
  onDestroy(() => bot.close());

  const botLevel = $derived(LEVELS.find(({ id }) => id === match.level)!);
  const covered = $derived(!!dialog || !!promoting);
  const table = $derived.by(() => {
    void version;
    const { position, moves, names, yours, result, canTakeBack, count, you } = match;
    return {
      moves: yours ? position.legal() : [],
      check: position.check() ? position.kings[position.turn] : 0,
      last: moves.at(-1),
      rows: names.flatMap((name, i) => (i % 2 ? [] : [[name, names[i + 1]]])),
      yours,
      result,
      canTakeBack,
      count,
      you,
    };
  });
  const status = $derived.by(() => {
    const { result, yours, check, you } = table;
    if (!begun) return '';
    if (result)
      return result.winner === undefined ? 'Draw' : result.winner === you ? 'You won' : 'You lost';
    if (offering) return `${botLevel.name} thinks about a draw…`;
    if (!yours) return `${botLevel.name} is thinking…`;
    if (refused) return 'No draw. Your turn';
    return check ? 'Check! Your turn' : 'Your turn';
  });
  const best = $derived(api.best(level));

  function changed() {
    figures = follow(figures, match.position);
    offering = refused = false;
    promoting = undefined;
    version++;
    keep();
  }

  function keep() {
    api.save(write({ level, side, match: begun ? match : undefined }), begun && !match.result);
  }

  function play(move: number) {
    const who = match.yours ? 'You' : botLevel.name;
    const words = spoken(match.position, move);
    if (!match.play(move)) return;
    said = `${who}: ${words}`;
    changed();
    if (match.result) finish();
  }

  function finish() {
    const { result, you, helped, count } = match;
    fresh = result!.winner === you && !helped && api.record(match.level, count, 'low');
    said = [said, status, HOW[result!.how]].filter(Boolean).join('. ');
    copied = '';
    late = true;
    dialog = 'end';
  }

  /** Gives up, or shows again how it ended. */
  function giveUp() {
    late = false;
    dialog = match.result ? 'end' : 'resign';
  }

  function start(e: SubmitEvent) {
    e.preventDefault();
    const you: Side = side === 'white' ? 0 : side === 'black' ? 1 : Math.random() < 0.5 ? 0 : 1;
    match = new Match(level, you);
    begun = true;
    changed();
    said = `New game against ${botLevel.name}. You play ${you ? 'black' : 'white'}`;
    shut();
  }

  function take(from: number, to: number) {
    const moves = table.moves.filter((move) => fromOf(move) === from && toOf(move) === to);
    if (moves.length > 1) promoting = moves;
    else play(moves[0]);
  }

  function takeBack() {
    match.takeBack();
    changed();
    said = `Taken back to move ${match.count + 1}. ${status}`;
    if (dialog || !match.canTakeBack) shut(); // a button that is switched off loses the focus
  }

  function offer() {
    offering = true;
    shut();
  }

  function resign() {
    match.give('resigned');
    said = '';
    changed();
    finish();
  }

  function judge(score: number) {
    if (takesDraw(score, match.position.full)) {
      match.give('agreed');
      said = '';
      changed();
      finish();
    } else {
      offering = false;
      refused = true;
      said = `${botLevel.name} plays on. Your turn`;
    }
  }

  /** Closes what is open and gives the keys back to the board. */
  async function shut() {
    dialog = promoting = undefined;
    await tick();
    root.querySelector<HTMLElement>('[data-keys]')?.focus({ preventScroll: true });
  }

  async function copy() {
    const names = ['You', `Delta bot (${botLevel.name})`];
    const [white, black] = table.you ? names.reverse() : names;
    const { winner } = match.result!;
    const result = winner === undefined ? '1/2-1/2' : winner ? '0-1' : '1-0';
    try {
      await root.ownerDocument.defaultView!.navigator.clipboard.writeText(
        pgn(match.names, { white, black, started: match.started, result }),
      );
      copied = 'Copied';
    } catch {
      copied = 'Copying is not allowed here';
    }
  }

  // the bot moves, or thinks about a draw. Whatever changes meanwhile, a pause too, drops the thought
  $effect(() => {
    void version;
    if (api.paused || !begun || match.result || (match.yours && !offering)) return;
    const view = root.ownerDocument.defaultView!;
    const offered = match.yours;
    const since = performance.now();
    let timer: number | undefined;
    bot.ask(
      { moves: match.moves.slice(), level: offered ? JUDGE : botLevel },
      ({ move, score }) => {
        timer = view.setTimeout(
          () => (offered ? judge(score) : play(move)),
          PAUSE - (performance.now() - since),
        );
      },
    );
    return () => {
      bot.cancel();
      view.clearTimeout(timer);
    };
  });

  /** A dialog takes the focus, but not from something outside of the game. */
  function opened(el: HTMLElement) {
    const doc = el.ownerDocument;
    if (doc.activeElement === doc.body || root.contains(doc.activeElement))
      el.focus({ preventScroll: true });
  }
  function key(e: KeyboardEvent) {
    if (e.key !== 'Escape' || (dialog === 'new' && !begun)) return;
    e.preventDefault();
    shut();
  }
  function toEnd(el: HTMLElement) {
    void table.rows;
    el.scrollTop = el.scrollHeight;
  }
</script>

{#snippet choice(
  name: string,
  label: string,
  options: [string, string][],
  value: string,
  set: (value: string) => void,
)}
  <fieldset>
    <legend>{label}</legend>
    {#each options as [option, text] (option)}
      <label class={{ picked: value === option }}>
        <input
          type="radio"
          {name}
          value={option}
          checked={value === option}
          onchange={() => (set(option), keep())}
        />
        {text}
      </label>
    {/each}
  </fieldset>
{/snippet}

<div class="chess" bind:this={root}>
  <div class="table" inert={covered}>
    <p class="status">
      <b class={{ thinking: begun && !table.result && (offering || !table.yours) }}>{status}</b>
      {#if begun}<small>{botLevel.name}</small>{/if}
    </p>

    <Board
      {figures}
      flip={table.you === 1}
      moves={begun ? table.moves : []}
      last={table.last}
      check={table.check}
      {covered}
      onmove={take}
    />

    <ol class="moves" aria-label="Moves" {@attach toEnd}>
      {#each table.rows as [white, black], i (i)}
        <li><span>{i + 1}.</span><b>{white}</b><b>{black}</b></li>
      {/each}
    </ol>

    <div class="actions">
      <button type="button" class="g-btn" disabled={!table.canTakeBack} onclick={takeBack}>
        <Undo2 size={16} aria-hidden="true" />Take back
      </button>
      <button
        type="button"
        class="g-btn"
        disabled={!table.yours || !table.last || offering || refused}
        onclick={offer}
      >
        <Handshake size={16} aria-hidden="true" />Offer draw
      </button>
      <button type="button" class="g-btn" disabled={!begun} onclick={giveUp}>
        <Flag size={16} aria-hidden="true" />{table.result ? 'Result' : 'Resign'}
      </button>
      <button type="button" class="g-btn" onclick={() => (dialog = 'new')}>
        <Plus size={16} aria-hidden="true" />New game
      </button>
    </div>
  </div>

  {#if promoting}
    <div class="g-veil">
      <div
        class="g-card"
        role="dialog"
        aria-modal="true"
        aria-label="Your pawn becomes"
        tabindex="-1"
        data-keys
        onkeydown={key}
        {@attach opened}
      >
        <h2>Your pawn becomes a…</h2>
        <div class="crowns">
          {#each promoting as move (move)}
            <button type="button" class="g-btn" onclick={() => (play(move), dialog || shut())}>
              <i><Piece piece={pieceOf(match.you, promotionOf(move))} /></i>
              {PIECES[promotionOf(move)]}
            </button>
          {/each}
        </div>
        <button type="button" class="btn-link" onclick={shut}>Back to the board</button>
      </div>
    </div>
  {:else if dialog}
    <div class={['g-veil', { after: dialog === 'end' && late }]}>
      {#key dialog}
        <div
          class="g-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="chess-title"
          tabindex="-1"
          data-keys
          onkeydown={key}
          {@attach opened}
        >
          {#if dialog === 'new'}
            <h2 id="chess-title">{begun ? 'New game' : 'Chess'}</h2>
            <form onsubmit={start}>
              {@render choice(
                'level',
                'The bot',
                LEVELS.map(({ id, name }) => [id, name]),
                level,
                (id) => (level = id),
              )}
              <p>
                {LEVELS.find(({ id }) => id === level)!.about}{best
                  ? ` Your fastest win: ${best} moves.`
                  : ''}
              </p>
              {@render choice(
                'side',
                'You play',
                SIDES.map((each) => [each, SIDE_NAMES[each]]),
                side,
                (each) => (side = each as typeof side),
              )}
              {#if begun && !table.result}<p>This ends the game you are in.</p>{/if}
              <div class="two">
                <button class="btn-primary">Play</button>
                {#if begun}<button type="button" class="g-btn" onclick={shut}>Back</button>{/if}
              </div>
            </form>
          {:else if dialog === 'resign'}
            <h2 id="chess-title">Give up this game?</h2>
            <div class="two">
              <button type="button" class="btn-primary" onclick={resign}>Resign</button>
              <button type="button" class="g-btn" onclick={shut}>Play on</button>
            </div>
          {:else}
            <h2 id="chess-title">{status}</h2>
            <p>
              {HOW[table.result!.how]} You made {table.count}
              {table.count === 1 ? 'move' : 'moves'}.
            </p>
            {#if fresh}<p class="gold">Your fastest win against {botLevel.name}.</p>{/if}
            <button type="button" class="btn-primary" onclick={() => (dialog = 'new')}
              >New game</button
            >
            <div class="two">
              <button type="button" class="g-btn" onclick={shut}>See the board</button>
              <button type="button" class="g-btn" disabled={!table.canTakeBack} onclick={takeBack}
                >Take back</button
              >
            </div>
            <button type="button" class="btn-link" onclick={copy}
              ><span aria-live="polite">{copied || 'Copy the moves (PGN)'}</span></button
            >
          {/if}
        </div>
      {/key}
    </div>
  {/if}

  <p class="sr-only" role="status">{said}</p>
</div>

<style>
  /* registered, so that it is worked out once, on the game itself: browsers forget to update container units inside of a var() */
  @property --side {
    syntax: '<length>';
    inherits: true;
    initial-value: 0px;
  }

  .chess {
    --row: 44px; /* a button */
    /* each square a whole, even number of pixels: then so are the pixels of the pieces */
    --side: round(down, min(100cqw - 16px, 100cqh - var(--row) - 44px), 16px);
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: radial-gradient(120% 90% at 50% 0, #151b29, var(--g-bg));
  }
  .table {
    display: grid;
    grid-template: 'status' 20px 'board' auto 'actions' auto / var(--side);
    align-content: center;
    justify-content: center;
    gap: 6px;
    height: 100%;
    padding: 6px 8px;
  }
  .table > :global(.board) {
    grid-area: board;
  }

  .status {
    grid-area: status;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    margin: 0;
    line-height: 20px;
    white-space: nowrap;
  }
  .status small {
    color: var(--g-muted);
    font-size: var(--fs-label);
    font-weight: 600;
  }
  .thinking {
    animation: breathe 1.2s ease-in-out infinite alternate;
  }
  @keyframes breathe {
    to {
      opacity: 0.6;
    }
  }

  .actions {
    grid-area: actions;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
  }
  .actions .g-btn {
    flex-direction: column;
    gap: 2px;
    min-height: var(--row);
    padding: 0;
    font-size: var(--fs-label);
    line-height: 1.2;
    white-space: nowrap;
  }

  .moves {
    display: none;
    grid-area: moves;
    min-height: 0;
    margin: 0;
    padding: 6px 12px;
    overflow: auto;
    list-style: none;
    background: var(--g-panel);
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
    font-size: var(--fs-ui);
    font-variant-numeric: tabular-nums;
  }
  .moves li {
    display: grid;
    grid-template-columns: 36px 1fr 1fr;
    line-height: 24px;
  }
  .moves span {
    color: var(--g-muted);
  }
  .moves b {
    font-weight: 600;
  }

  /* room below the board: the moves go there */
  @container game (max-aspect-ratio: 2/3) {
    .table {
      grid-template: 'status' 20px 'board' auto 'moves' minmax(0, 220px) 'actions' auto / var(
          --side
        );
    }
    .moves {
      display: block;
    }
  }
  /* room beside it */
  @container game (min-width: 560px) and (min-aspect-ratio: 5/4) {
    .chess {
      --side: round(down, min(100cqw - 284px, 100cqh - 24px), 16px);
    }
    .table {
      grid-template:
        'board status' 24px
        'board moves' calc(var(--side) - 52px - var(--row) * 2)
        'board actions' auto / var(--side) minmax(0, 260px);
      gap: 12px 16px;
      padding: 12px;
    }
    .moves {
      display: block;
    }
    .actions {
      grid-template-columns: 1fr 1fr;
    }
    .actions .g-btn {
      flex-direction: row;
      gap: 8px;
      font-size: var(--fs-ui);
    }
  }

  .after {
    animation: appear 0.3s 0.7s both;
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
  .g-card {
    outline: none;
  }
  form {
    display: grid;
    gap: 10px;
  }
  form p,
  .g-card p {
    margin: 0;
    color: var(--g-muted);
    font-size: var(--fs-ui);
  }
  .g-card .gold {
    color: var(--g-gold);
    font-weight: 700;
  }
  .g-card .btn-link {
    padding: 0;
  }
  .two {
    display: flex;
    gap: 8px;
  }
  .two > * {
    flex: 1;
    min-height: 44px;
  }

  fieldset {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    padding: 0 0 6px;
    color: var(--g-muted);
    font-size: var(--fs-label);
    font-weight: 600;
  }
  label {
    position: relative;
    display: grid;
    place-items: center;
    min-height: var(--row);
    background: var(--g-raised);
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
    font-size: var(--fs-ui);
    cursor: pointer;
  }
  label:hover {
    border-color: var(--g-muted);
  }
  .picked {
    background: var(--accent-soft);
    border-color: var(--g-accent);
    font-weight: 700;
  }
  label:has(input:focus-visible) {
    outline: 2px solid var(--g-accent);
    outline-offset: 2px;
  }
  input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }

  .crowns {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
  }
  .crowns .g-btn {
    flex-direction: column;
    gap: 4px;
    padding: 8px 0;
    font-size: var(--fs-label);
  }
  .crowns i {
    width: 48px;
    height: 48px;
  }

  @media (prefers-reduced-motion: reduce) {
    .thinking,
    .after {
      animation: none;
    }
  }
</style>
