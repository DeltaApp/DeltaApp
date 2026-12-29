<script lang="ts">
  import { goto } from '$app/navigation';
  import AddServer from '$lib/components/app/guild/AddServer.svelte';
  import TopBar from '$lib/components/app/TopBar.svelte';
  import { appHome } from '$lib/guilds';
  import { currentUser } from '$lib/store.svelte';

  let busy = $state(false);
  // a server that was made or joined in another tab; the form below opens its own
  const home = $derived(appHome($currentUser.guilds, $currentUser.id));
  $effect(() => {
    if (home && !busy) goto(home, { replace: true });
  });
</script>

<svelte:head>
  <title>Delta</title>
</svelte:head>

<TopBar><h1 class="bar-title">Welcome to Delta</h1></TopBar>
<main class="empty">
  <h2>You are not in a server yet</h2>
  <p>Servers hold the channels you talk in. Start your own, or join one with an invite.</p>
  <AddServer bind:busy />
</main>

<style>
  .bar-title {
    margin: 0;
    font-size: var(--fs-body);
    font-weight: 700;
  }
  .empty {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 24px 16px;
    overflow-y: auto;
  }
  h2 {
    margin: 0 0 6px;
    font-size: var(--fs-h2);
    font-weight: 800;
  }
  p {
    max-width: 48ch;
    margin: 0 0 24px;
    color: var(--muted);
    text-align: center;
    text-wrap: balance;
  }
</style>
