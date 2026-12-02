<script lang="ts">
  import { onMount } from 'svelte';
  import { LockKeyhole } from '@lucide/svelte';
  import { unread } from '$lib/api/unread';
  import UserAvatar from '$lib/components/app/UserAvatar.svelte';
  import DmNotice from '$lib/components/app/DmNotice.svelte';
  import { appApi } from '$lib/dm/client';
  import { dmKey, dmState } from '$lib/dm/store';
  import { conversations, loadConversations } from '$lib/dm/peers';

  let loading = $state(true);
  let failed = $state('');

  onMount(async () => {
    try {
      await loadConversations(appApi(() => null));
    } catch (e: any) {
      failed = e?.message ?? 'Could not load your conversations.';
    }
    loading = false;
  });
</script>

<svelte:head>
  <title>Direct messages · Delta</title>
</svelte:head>

<main class="dms">
  <header class="top">
    <a class="back" href="/">← Back</a>
    <h1><LockKeyhole size={18} aria-hidden="true" /> Direct messages</h1>
  </header>
  <p class="lead">End-to-end encrypted. Only you and the other person can read these.</p>

  <DmNotice />

  {#if failed}
    <p class="notice-err" role="alert">{failed}</p>
  {:else if loading}
    <p class="muted" role="status">Loading…</p>
  {:else if !$conversations.length}
    <p class="muted">
      No conversations yet. Right-click (or long-press) someone you share a server with and choose
      <em>Message</em>.
    </p>
  {:else}
    <ul class="list">
      {#each $conversations as c (c.id)}
        <li>
          <a class="row" href={`/dm/${c.id}?with=${encodeURIComponent(c.peer.id)}`}>
            <UserAvatar author={c.peer} size={36} />
            <span class="who">
              <strong>{c.peer.username}</strong>
              {#if c.peer.handle}<small>{c.peer.handle}</small>{/if}
            </span>
            {#if $unread[dmKey(c.id)]}
              <span class="badge" aria-label={`${$unread[dmKey(c.id)].count} unread`}>{Math.max(1, $unread[dmKey(c.id)].count)}</span>
            {/if}
          </a>
        </li>
      {/each}
    </ul>
  {/if}
  {#if $dmState.status === 'ready'}<span class="sr-only">Encrypted messages are ready.</span>{/if}
</main>

<style>
  .dms {
    max-width: 640px;
    margin: 0 auto;
    padding: 16px;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  h1 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: var(--fs-title, 1.25rem);
  }
  .back {
    color: var(--muted);
    text-decoration: none;
  }
  .lead,
  .muted {
    color: var(--muted);
  }
  .notice-err {
    color: var(--danger);
  }
  .list {
    margin: 12px 0 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 8px 12px;
    color: var(--text-color);
    text-decoration: none;
    background: var(--higher-color);
  }
  .row:hover {
    background: var(--background-hover);
  }
  li + li .row {
    border-top: 1px solid var(--rule);
  }
  .who {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }
  .who small {
    color: var(--muted);
  }
  .badge {
    min-width: 20px;
    padding: 0 6px;
    background: var(--accent);
    color: var(--accent-ink);
    border-radius: 10px;
    font-size: 12px;
    font-weight: 700;
    text-align: center;
  }
</style>
