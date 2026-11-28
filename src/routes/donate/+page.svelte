<script lang="ts">
  import { goto } from '$app/navigation';
  import { ExternalLink, Heart } from '@lucide/svelte';
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import { DELTA_DONATE, hostDonate, loadHostDonate, openDonate } from '$lib/donate';
  import { DEFAULT_SERVER, getServer } from '$lib/api/server';

  const apiHost = new URL(getServer()).host;
  // the "hosting your own?" tip is only for people who picked their own server at sign-in
  const customServer = getServer() !== DEFAULT_SERVER;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160;

  // the host's link is fetched only when this page opens, and fades in whenever it arrives:
  // the rest of the page never waits on it (a link fetched earlier is reused straight away)
  onMount(() => {
    loadHostDonate();
  });
  function back() {
    if (history.length > 1) history.back();
    else goto('/');
  }
</script>

<svelte:head>
  <title>Support Delta · Delta</title>
</svelte:head>

<main class="donate">
  <header class="top">
    <button type="button" class="back" onclick={back}>← Back</button>
    <h1>Support Delta</h1>
  </header>

  <p class="lead">
    Delta is free to use and always will be. If it's useful to you, a donation helps keep it
    built and hosted. It's entirely optional, and nothing in the app changes either way.
  </p>

  {#if $hostDonate}
    <section aria-labelledby="d-host" in:fade={{ duration: motion }}>
      <h2 id="d-host">Server host</h2>
      <a
        class="card"
        href={$hostDonate.url}
        target="_blank"
        rel="noopener noreferrer"
        onclick={(e) => openDonate(e, $hostDonate!.url)}
      >
        <Heart size={18} aria-hidden="true" />
        <span>
          <strong>Support {$hostDonate.name}</strong>
          <small>Goes to whoever runs {apiHost} · {new URL($hostDonate.url).host}</small>
        </span>
        <ExternalLink size={16} aria-hidden="true" />
      </a>
    </section>
  {/if}

  <section aria-labelledby="d-delta">
    <h2 id="d-delta">The Delta project</h2>
    {#if customServer}
      <p class="note">
        <strong>Hosting your own?</strong> Serve <code>GET /donate</code> from your API and your
        link appears here too.
      </p>
    {/if}
    <a
      class="card"
      href={DELTA_DONATE.url}
      target="_blank"
      rel="noopener noreferrer"
      onclick={(e) => openDonate(e, DELTA_DONATE.url)}
    >
      <Heart size={18} aria-hidden="true" />
      <span>
        <strong>Support {DELTA_DONATE.name}</strong>
        <small>Funds development of the app · deltaapp.net/donate</small>
      </span>
      <ExternalLink size={16} aria-hidden="true" />
    </a>
  </section>

  <p class="fine">
    Links open in your browser. Delta doesn't process payments and never learns who donates.
  </p>
</main>

<style>
  .donate {
    width: 100%;
    max-width: 640px;
    margin: 0 auto;
    padding: 16px 16px 48px;
    align-self: flex-start;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    margin-bottom: 8px;
    border-bottom: 1px solid var(--rule);
  }
  h1 {
    margin: 0;
    font-size: var(--fs-h2);
    font-weight: 800;
  }
  h2 {
    margin: 24px 0 8px;
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .back {
    min-height: 36px;
    padding: 0 10px;
    background: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  .back:hover {
    background: var(--background-hover);
  }
  .lead {
    margin: 16px 0 0;
    max-width: 60ch;
    font-size: var(--fs-body);
    line-height: 1.5;
  }
  .note {
    margin: 0 0 8px;
    padding: 8px 12px;
    border-left: 3px solid var(--accent);
    background: var(--higher-color);
    border-radius: 0 var(--radius) var(--radius) 0;
    font-size: var(--fs-ui);
  }
  .note code {
    padding: 1px 5px;
    background: var(--background-hover);
    border-radius: var(--radius-sm);
    font-size: 0.92em;
  }
  .card {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 8px 14px;
    color: inherit;
    text-decoration: none;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  .card:hover {
    border-color: var(--muted);
  }
  .card:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .card span {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .card small {
    color: var(--muted);
    font-size: var(--fs-ui);
    overflow-wrap: anywhere;
  }
  .card :global(svg) {
    flex: none;
    color: var(--muted);
  }
  .card :global(svg:first-child) {
    color: var(--accent);
  }
  .fine {
    margin: 24px 0 0;
    color: var(--muted);
    font-size: var(--fs-ui);
  }
</style>
