<script lang="ts">
  import { onMount } from 'svelte';
  import { serverInfo } from '$lib/api/host';
  import { leaderboard, type Ranking, type Score } from './leaderboard';
  import { games, scoreText } from './registry';

  interface Props {
    /** the best scores on this device */
    bests: () => Score[];
    /** whether the person is on it, for the page around it */
    on?: boolean;
  }
  let { bests, on = $bindable() }: Props = $props();

  let busy = $state(false);
  let problem = $state('');
  let added = $state(false);
  let shown = $state('snake/normal-walls');
  let ranking = $state.raw<Promise<Ranking>>();

  const [game, board] = $derived(shown.split('/'));
  const chosen = $derived(games.find((g) => g.id === game)!);
  const unit = $derived(chosen.boards[board].unit);

  const load = () => (ranking = leaderboard.ranking(chosen.id, board));

  onMount(async () => {
    const [first] = bests();
    if (first) shown = `${first.game}/${first.board}`;
    try {
      on = await leaderboard.joined(true);
      if (on !== undefined) load();
    } catch (e) {
      console.error(e); // the games go on without it
    }
  });

  async function flip(e: Event & { currentTarget: HTMLInputElement }) {
    const box = e.currentTarget;
    const to = box.checked;
    busy = true;
    problem = '';
    added = false;
    try {
      await (to ? leaderboard.join() : leaderboard.leave());
      on = to;
      load();
    } catch (err) {
      box.checked = !to;
      problem = (err as Error).message;
    } finally {
      busy = false;
    }
  }

  async function add() {
    busy = true;
    problem = '';
    added = false;
    try {
      await leaderboard.add(bests());
      added = true;
      load();
    } catch (err) {
      problem = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

{#if on !== undefined}
  <section class="ranking" aria-labelledby="ranking-title">
    <h2 id="ranking-title">Leaderboard</h2>
    <label class="switch">
      <input type="checkbox" checked={on} disabled={busy} onchange={flip} />
      <span>
        Show my best scores here
        <small>
          Your name and the best of what you score from now on are then shown to everyone who is
          signed in to {$serverInfo.name}. Switched off, nothing is sent, and your scores are
          deleted there.
        </small>
      </span>
    </label>
    {#if on && bests().length}
      <div class="add">
        <button
          type="button"
          class="g-btn"
          disabled={busy}
          aria-describedby="add-what"
          onclick={add}>Add the best scores from this device</button
        >
        <p id="add-what">
          Only if all of them are yours: a score that somebody else reached here would be shown
          under your name.
        </p>
        <p role="status">{added ? 'Your best scores are added.' : ''}</p>
      </div>
    {/if}
    {#if problem}<p class="oops" role="alert">{problem}</p>{/if}
    <label class="pick">
      <span class="sr-only">Which one</span>
      <select bind:value={shown} onchange={load}>
        {#each games as g (g.id)}
          <optgroup label={g.name}>
            {#each Object.entries(g.boards) as [id, { name }] (id)}
              <option value="{g.id}/{id}">{g.name}: {name}</option>
            {/each}
          </optgroup>
        {/each}
      </select>
    </label>
    {#await ranking}
      <p role="status">Loading…</p>
    {:then list}
      {#if list?.top.length}
        <ol>
          {#each list.top as { rank, name, score }, i (i)}
            <li>
              <span class="rank tnum">{rank}</span>
              <span class="who">{name}</span>
              <span class="score tnum">{scoreText(score, unit)}</span>
            </li>
          {/each}
        </ol>
      {:else}
        <p>Nobody is on this one yet.</p>
      {/if}
      {#if list?.me}<p>You are number {list.me.rank} with {scoreText(list.me.score, unit)}.</p>{/if}
    {:catch e}
      <p class="oops" role="alert">
        {e.message} <button type="button" class="btn-link" onclick={load}>Try again</button>
      </p>
    {/await}
    <p>The games run on everyone's own device, so nobody can check these scores.</p>
  </section>
{/if}

<style>
  .ranking {
    display: grid;
    gap: 12px;
    max-width: 560px;
    margin-top: 40px;
    padding-top: 16px;
    border-top: 1px solid var(--g-line);
    font-size: var(--fs-ui);
  }
  h2 {
    margin: 0;
    font-size: var(--fs-h2);
    font-weight: 800;
    line-height: 1.2;
  }
  p {
    margin: 0;
    color: var(--g-muted);
  }
  .oops {
    color: var(--g-bad);
  }
  .add {
    display: grid;
    justify-items: start;
    gap: 6px;
    padding-left: 28px; /* below the text of the switch */
  }
  .switch {
    display: flex;
    align-items: start;
    gap: 10px;
    font-weight: 600;
    cursor: pointer;
  }
  .switch input {
    flex: none;
    width: 18px;
    height: 18px;
    margin: 1px 0 0;
  }
  small {
    display: block;
    color: var(--g-muted);
    font-size: var(--fs-ui);
    font-weight: 400;
  }
  select {
    width: 100%;
    min-height: 44px;
    padding: 0 12px;
    background: var(--g-panel);
    color: var(--g-text);
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
  }
  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: 3ch minmax(0, 1fr) auto;
    gap: 12px;
    padding: 6px 2px;
    border-bottom: 1px solid var(--g-line);
  }
  .rank {
    color: var(--g-muted);
    text-align: right;
  }
  .who {
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .score {
    color: var(--g-gold);
    font-weight: 600;
  }
</style>
