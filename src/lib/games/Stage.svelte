<script lang="ts">
  import { untrack } from 'svelte';
  import type { Trouble } from './storage';
  import type { Game, GameApi } from './types';

  let {
    game,
    api,
    trouble,
    lost,
    forget,
    onready,
  }: {
    game: Game;
    api: GameApi;
    /** why nothing is being stored */
    trouble?: Trouble;
    /** there is a save that can't be read */
    lost: boolean;
    /** deletes the save of this game */
    forget: () => void;
    onready: () => void;
  } = $props();

  // every game gets a stage of its own, so these never change
  let code = $state.raw(untrack(() => game.load()));
  let read = $state(untrack(() => !lost));

  const TROUBLE = {
    full: 'Your progress is not being saved: there is no storage left on this device. Free some space and it goes on by itself.',
    blocked:
      'Your progress is not being saved: storage is switched off for this page. Allow it in the settings of your browser.',
  };
</script>

{#if trouble}
  <p class="game-note" role="alert">{TROUBLE[trouble]}</p>
{:else if !read}
  <p class="game-note" role="status">
    Your saved game can't be read, so this is a new one.
    <button type="button" class="btn-link" onclick={() => (read = true)}>OK</button>
  </p>
{/if}
{#await code}
  <p class="game-wait" role="status">Loading {game.name}…</p>
{:then { default: Playable }}
  <svelte:boundary onerror={console.error}>
    <div class="game-area" {@attach onready}>
      <Playable {api} />
    </div>
    {#snippet failed(_, reset)}
      <div class="game-fault" role="alert">
        <h2>{game.name} has stopped</h2>
        <p>Something in the game went wrong. What it saved before is still there.</p>
        <button type="button" class="btn-primary" onclick={reset}>Try again</button>
        <button
          type="button"
          class="g-btn"
          onclick={() => {
            forget();
            reset();
          }}>Delete this save and start over</button
        >
      </div>
    {/snippet}
  </svelte:boundary>
{:catch}
  <div class="game-fault" role="alert">
    <h2>{game.name} could not be loaded</h2>
    <p>Check your connection and try again.</p>
    <button type="button" class="btn-primary" onclick={() => (code = game.load())}>Try again</button
    >
  </div>
{/await}

<style>
  /* the room every game can count on: @container game (…), cqw, cqh. Never below 300 x 360, or 560 x 280 lying down: then it scrolls */
  .game-area {
    flex: 1;
    display: grid;
    min-width: 300px;
    min-height: 360px;
    container: game / size;
  }
  @container stage (min-width: 560px) {
    .game-area {
      min-height: 280px;
    }
  }
  .game-area > :global(*) {
    min-width: 0;
    min-height: 0;
  }
  .game-note {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin: 0;
    padding: 6px 12px;
    background: var(--g-panel);
    border-bottom: 1px solid var(--g-line);
    font-size: var(--fs-ui);
  }
  .game-note .btn-link {
    padding: 0;
  }
  @media (pointer: coarse) {
    .game-note .btn-link {
      min-width: 44px;
      min-height: 44px;
    }
  }
  .game-wait {
    margin: auto;
    color: var(--g-muted);
    animation: enter 0.2s 0.4s both;
    --tw-enter-opacity: 0;
  }
  .game-fault {
    display: flex;
    flex-direction: column;
    gap: 12px;
    max-width: 320px;
    margin: auto;
    padding: 16px;
    text-align: center;
  }
  .game-fault h2 {
    margin: 0;
    font-size: var(--fs-h2);
    line-height: 1.2;
  }
  .game-fault p {
    margin: 0;
    color: var(--g-muted);
  }
</style>
