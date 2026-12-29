<script module lang="ts">
  /** the last address outside of this page: where the small window belongs */
  let outside: string | undefined;
</script>

<script lang="ts">
  import '$lib/games/games.scss';
  import { afterNavigate, goto, onNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import { AppWindow, PictureInPicture2 } from '@lucide/svelte';
  import { hasSession } from '$lib/api/session';
  import Leaderboard from '$lib/games/Leaderboard.svelte';
  import { playing } from '$lib/games/now.svelte';
  import Picture from '$lib/games/Picture.svelte';
  import { allBests, canPip, close, forgetAll, fromPip, isElsewhere, open, refresh, seat, summary, toPip, toWindow } from '$lib/games/player.svelte';
  import { gameOf, games, scoreText } from '$lib/games/registry';

  /** the game of this address; without one the page shows them all */
  const game = $derived(gameOf(page.url.searchParams.get('play')));
  const here = $derived(!!game && playing.id === game.id && playing.where === 'page');

  let fromList = false;
  afterNavigate(({ from, type }) => {
    if (from && from.route.id !== '/games') outside = from.url.pathname + from.url.search;
    fromList = type !== 'popstate' && from?.route.id === '/games' && !from.url.searchParams.has('play');
    problem = '';
    if (game) open(game);
  });
  // leaving the page closes the game, which has saved by then. In one of the windows it goes on
  onNavigate(() => {
    if (playing.where === 'page') close();
  });

  function back() {
    if (game) fromList ? history.back() : goto('/games', { replace: true });
    else if (outside) history.back();
    else goto(hasSession() ? '/app' : '/');
  }

  let problem = $state('');
  async function float() {
    try {
      await toWindow();
    } catch {
      problem = 'The small window could not be loaded. Check your connection and try again.';
      return;
    }
    goto(outside ?? (hasSession() ? '/app' : '/games'), { reset: false });
  }

  /** the person is on the leaderboard */
  let ranked = $state<boolean>();

  let asking = $state<HTMLDialogElement>();
  let told = $state('');
  function remove() {
    try {
      forgetAll();
      told = 'Your game data is deleted.';
    } catch {
      told = 'It could not be deleted: storage is switched off for this page.';
    }
  }
</script>

<svelte:head>
  <title>{game ? `${game.name} · Games` : 'Games'} · Delta</title>
</svelte:head>
<!-- another tab saved something -->
<svelte:window onstorage={refresh} />

<main class={['games', 'games-page', { single: game }]}>
  {#if game}
    <header class="topbar">
      <button type="button" class="back" onclick={back}>← Back</button>
      <h1>{game.name}</h1>
      {#if here}
        {#if canPip}
          <button
            type="button"
            class="g-btn"
            title="Play in a window that stays on top of all others"
            onclick={() => toPip().catch(() => (problem = 'Your browser did not open a picture-in-picture window.'))}
          >
            <PictureInPicture2 size={16} aria-hidden="true" />
            <span>Picture-in-picture</span>
          </button>
        {/if}
        <button type="button" class="g-btn" title="Play in a small window over the chat" onclick={float}>
          <AppWindow size={16} aria-hidden="true" />
          <span>Small window</span>
        </button>
      {/if}
    </header>
    {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
    {#if here}
      <div class="stage" {@attach seat}></div>
    {:else if playing.id === game.id}
      <div class="gone">
        <Picture id={game.id} lit />
        <p>{game.name} is {playing.where === 'pip' ? 'in its picture-in-picture window' : 'in the small window'}.</p>
        <button type="button" class="btn-primary" onclick={() => (playing.where === 'pip' ? fromPip() : open(game))}>
          Play it here
        </button>
      </div>
    {:else if isElsewhere(game.id)}
      <div class="gone">
        <Picture id={game.id} />
        <p role="status">{game.name} was changed in another tab, so it has stopped here.</p>
        <button type="button" class="btn-primary" onclick={() => open(game)}>Play it here</button>
      </div>
    {/if}
  {:else}
    <div class="list">
      <header class="top">
        <button type="button" class="back" onclick={back}>← Back</button>
        <h1>Games</h1>
      </header>
      <ul class="chambers">
        {#each games as g (g.id)}
          {const { running, bests } = $derived(summary(g.id))}
          {const now = $derived(playing.id === g.id)}
          {const act = $derived(now ? 'Playing now' : running ? 'Continue' : 'Play')}
          {const scores = $derived(Object.entries(g.boards).filter(([board]) => board in bests))}
          <li class={['chamber', { waiting: now || running }]}>
            <Picture id={g.id} lit={now || running} />
            <div class="caption">
              <h2><a href="/games?play={g.id}">{g.name}<span class="sr-only">, {act}</span></a></h2>
              <span class="act" aria-hidden="true">{act}</span>
              <p>{g.about}</p>
              {#if scores.length}
                <dl aria-label="Your best">
                  {#each scores as [board, { name, unit }] (board)}
                    <div>
                      <dt>{name}</dt>
                      <dd class="tnum">{scoreText(bests[board], unit)}</dd>
                    </div>
                  {/each}
                </dl>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
      <Leaderboard bests={allBests} bind:on={ranked} />
      <footer class="data">
        <p>
          Your saves and best scores are kept on this device{ranked ? ', and your scores also go to the leaderboard' : ' only'}. They stay
          here when you sign out, until you delete them.
        </p>
        <button type="button" class="g-btn" onclick={() => asking?.showModal()}>Delete my game data</button>
        <p class="told" role="status">{told}</p>
      </footer>
    </div>
    <dialog bind:this={asking} class="ask" aria-labelledby="ask-title">
      <form method="dialog">
        <h2 id="ask-title">Delete all game data?</h2>
        <p>
          Every save and every best score on this device will be gone.
          {#if playing.id}The game that is open is closed.{/if}
          {#if ranked}The leaderboard keeps yours until you switch it off.{/if}
        </p>
        <div class="acts">
          <button class="g-btn">Cancel</button>
          <button class="g-btn danger" onclick={remove}>Delete</button>
        </div>
      </form>
    </dialog>
  {/if}
</main>

<style>
  /* it scrolls by itself, so that its scrollbar has its colours too and nothing of the theme shows around it */
  .games-page {
    height: var(--app-h, 100dvh);
    overflow: auto;
  }
  .single {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .topbar {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--bar-h);
    padding: 0 12px;
    background: var(--g-panel);
    border-bottom: 1px solid var(--g-line);
  }
  h1 {
    margin: 0;
    font-size: var(--fs-h2);
    font-weight: 800;
  }
  .topbar h1 {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: var(--fs-body);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .back {
    flex: none;
    min-height: 36px;
    padding: 0 10px;
    background: none;
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
  }
  @media (pointer: coarse) {
    .back {
      min-height: 44px;
    }
  }
  .back:hover {
    background: var(--g-raised);
  }
  .stage {
    flex: 1;
    min-height: 0;
  }
  .problem {
    flex: none;
    margin: 0;
    padding: 8px 12px;
    border-bottom: 1px solid var(--g-line);
    color: var(--g-bad);
    font-size: var(--fs-ui);
  }
  .gone {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    width: min(320px, 100% - 32px);
    margin: auto;
    text-align: center;
  }
  .gone p {
    margin: 0;
  }

  .list {
    max-width: 1080px;
    margin: 0 auto;
    padding: 16px 16px 48px;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    margin-bottom: 24px;
    border-bottom: 1px solid var(--g-line);
  }
  .chambers {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr));
    gap: 32px 24px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .chamber {
    position: relative;
  }
  .caption {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 2px 12px;
    align-items: baseline;
    padding: 10px 2px 0;
  }
  h2 {
    margin: 0;
    font-size: var(--fs-h3);
    font-weight: 800;
    line-height: 1.3;
  }
  .caption a {
    color: inherit;
    text-decoration: none;
    outline: none;
  }
  /* the whole chamber is the link */
  .caption a::after {
    position: absolute;
    inset: -4px;
    border-radius: var(--radius-lg);
    content: '';
  }
  .caption a:focus-visible::after {
    outline: 2px solid var(--g-accent);
  }
  .act {
    color: var(--g-accent);
    font-size: var(--fs-ui);
    font-weight: 600;
  }
  .caption p,
  .caption dl {
    grid-column: 1 / -1;
    margin: 0;
    color: var(--g-muted);
    font-size: var(--fs-ui);
  }
  dl {
    padding-top: 6px;
  }
  dl div {
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }
  dd {
    margin: 0;
    color: var(--g-gold);
    font-weight: 600;
  }
  .data {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    margin-top: 40px;
    padding-top: 16px;
    border-top: 1px solid var(--g-line);
    color: var(--g-muted);
    font-size: var(--fs-ui);
  }
  .data p {
    margin: 0;
  }
  .told:empty {
    display: none;
  }

  .ask {
    max-width: min(400px, 100vw - 32px);
    padding: 20px;
    background: var(--g-panel);
    color: var(--g-text);
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
    box-shadow: 0 16px 48px rgb(0 0 0 / 0.4);
  }
  .ask::backdrop {
    background: rgb(0 0 0 / 0.6);
  }
  .ask p {
    margin: 6px 0 16px;
    color: var(--g-muted);
    font-size: var(--fs-ui);
  }
  .acts {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .danger {
    background: var(--danger-fill);
    border-color: var(--danger-fill);
    color: #fff;
  }

  /* a phone: rows instead of pictures below each other, so that all games fit on its screen */
  @media (max-width: 560px) {
    .topbar span {
      display: none;
    }
    .chambers {
      gap: 20px;
    }
    .chamber {
      display: grid;
      grid-template-columns: clamp(88px, 34%, 128px) minmax(0, 1fr);
      gap: 12px;
    }
    .caption {
      align-content: start;
      padding-top: 0;
    }
  }
</style>
