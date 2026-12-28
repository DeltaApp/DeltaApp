<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { isTauri } from '@tauri-apps/api/core';
  import ServerPicker from '$lib/components/ServerPicker.svelte';
  import { ALLOWED_SERVERS } from '$lib/api/host';
  import { hasSession, signOut } from '$lib/api/session';
  import { messages } from '$lib/store.svelte';

  // the channel that comes after this would show those of the last one as its own
  onMount(() => messages.set([]));

  /** `leave`: there is no account menu around this page, so it has a way to sign out */
  let { leave = false }: { leave?: boolean } = $props();
  let busy = $state(false);
  // not a page reload: a sign-in that is kept in memory only would be gone after it
  async function again() {
    if (busy) return;
    busy = true;
    // a navigation also draws a page anew that failed while it was drawn; it refuses an address that is no page
    await goto(page.url.href, { refreshAll: true, replace: true, reset: false }).catch(() => {});
    busy = false;
  }

  const wrong = $derived(page.status >= 500 || page.status === 429);
  const text = $derived(
    page.error?.code // about another server, which the message names
      ? page.error.message
      : page.status === 429
        ? 'Too many requests. Wait a moment and try again.'
        : page.error?.message === 'Internal Error' // SvelteKit's words for an error in the app, or a part of it that did not load
          ? 'This page could not be shown. Check your connection and try again.'
          : page.status >= 500
            ? 'Could not connect. Check your connection and try again.'
            : page.error?.message || 'This page does not exist.',
  );
</script>

<svelte:head>
  <title>Delta</title>
</svelte:head>

<main class="fault">
  <div role="alert">
    <h1>{wrong ? 'Something went wrong' : 'Nothing to show here'}</h1>
    <p>{text}</p>
  </div>
  <div class="acts">
    <button type="button" class="btn-primary" aria-disabled={busy} onclick={again}>Try again</button
    >
    <!-- the list we have may still hold the server that is gone, and would lead back here: ask for it again, and
      do not preload with the old one -->
    <a
      class="home"
      href="/app"
      data-sveltekit-preload-data="false"
      onclick={(e) => {
        e.preventDefault();
        goto('/app', { invalidate: ['delta:me'] });
      }}>Go to your servers</a
    >
    {#if leave && hasSession()}
      <button
        type="button"
        class="btn-link"
        disabled={busy}
        onclick={() => {
          busy = true;
          signOut();
        }}>Sign out</button
      >
    {/if}
  </div>
  {#if (isTauri() || ALLOWED_SERVERS.length > 1) && page.status >= 500}
    <!-- the server may be gone for good, and every other page would lead back here -->
    <div class="servers"><ServerPicker /></div>
  {/if}
</main>

<style>
  .fault {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: 60dvh;
    padding: 24px 16px;
    text-align: center;
  }
  h1 {
    margin: 0 0 6px;
    font-size: var(--fs-h2);
    font-weight: 800;
  }
  p {
    max-width: 48ch;
    margin: 0 0 20px;
    color: var(--muted);
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 16px;
  }
  .servers {
    width: 100%;
    margin-top: 32px;
    text-align: left;
  }
</style>
