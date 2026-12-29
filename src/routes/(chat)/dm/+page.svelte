<script lang="ts">
  import { LockKeyhole } from '@lucide/svelte';
  import DmNotice from '$lib/components/app/dm/DmNotice.svelte';
  import TopBar from '$lib/components/app/TopBar.svelte';
  import { getProvider } from '$lib/dm/crypto';
</script>

<svelte:head>
  <title>Direct messages · Delta</title>
</svelte:head>

<TopBar />
<main class="intro">
  <DmNotice />
  {#if getProvider().available}
    <LockKeyhole size={28} aria-hidden="true" />
    <h2>Your messages are end-to-end encrypted</h2>
    <p>Only you and the other person can read them. Pick a conversation to start.</p>
  {/if}
</main>

<style>
  .intro {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 24px;
    color: var(--muted);
    text-align: center;
  }
  h2 {
    margin: 0;
    color: var(--text-color);
    font-size: var(--fs-h2);
    font-weight: 800;
  }
  p {
    max-width: 48ch;
    margin: 0;
  }
</style>
