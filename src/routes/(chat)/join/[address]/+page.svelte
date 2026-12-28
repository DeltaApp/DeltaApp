<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { home, inviteTarget, loadHome, type Target } from '$lib/api/federation';
  import InviteCard from '$lib/components/app/guild/InviteCard.svelte';
  import TopBar from '$lib/components/app/TopBar.svelte';
  import { openGuild } from '$lib/openGuild';
  import { currentUser } from '$lib/store.svelte';
  import { onMount } from 'svelte';

  // which addresses are ours is known once our server has said its domain
  let ready = $state(!!$home);
  onMount(async () => {
    if (!ready) await loadHome();
    ready = true;
  });

  const target = $derived(ready ? inviteTarget(page.params.address!) : undefined);
  /** we are in it already */
  const mine = $derived(target && $currentUser.guilds.find((g) => (target.address ? g.address === target.address : g.id === target.id)));
  let busy = $state(false);
  /** Any website can open this page. Only once somebody asks to see it does another server hear of them, and which server is theirs. */
  let shown = $state.raw<Target>();
  $effect(() => {
    if (mine && !busy) void openGuild(mine.id);
  });
</script>

<svelte:head>
  <title>Invite · Delta</title>
</svelte:head>

<TopBar><h1 class="bar-title">Invite to a server</h1></TopBar>
<main class="empty">
  <h2>{target || !ready ? 'You are invited to a server' : 'This invite does not work'}</h2>
  <!-- also while our server has not said whether it is connected: the card asks it again, and then the other one -->
  {#if target?.address && ($home?.connected ?? true) && !mine && shown !== target}
    {const domain = $derived(target.address.split('@')[1])}
    <p>It is on <strong>{domain}</strong>. If you open it, {domain} learns which Delta server you use.</p>
    <button type="button" class="btn-primary" onclick={() => (shown = target)}>Show the server</button>
  {:else if target && (!mine || busy)}
    <div class="card"><InviteCard {target} bind:busy /></div>
  {:else if ready && !mine}
    <p>The address in it is not complete. It should look like g123@example.org. Ask for the invite again.</p>
  {/if}
  <button type="button" class="btn-link" onclick={() => goto('/app')}>Go to your servers</button>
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
    gap: 16px;
    padding: 24px 16px;
    overflow-y: auto;
  }
  h2 {
    margin: 0;
    font-size: var(--fs-h2);
    font-weight: 800;
    text-align: center;
  }
  p {
    max-width: 48ch;
    margin: 0;
    color: var(--muted);
    text-align: center;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }
  .card {
    width: 100%;
    max-width: 440px;
    text-align: center;
  }
</style>
