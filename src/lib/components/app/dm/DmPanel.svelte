<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { appApi } from '$lib/dm/client';
  import { conversations, keepPeers, loadConversations } from '$lib/dm/peers';
  import { dmIncoming, dmReconnected, dmService, notePreview, startDm } from '$lib/dm/store';
  import { navFits } from '$lib/drawers.svelte';
  import DmList from './DmList.svelte';
  import DmNotice from './DmNotice.svelte';

  let loading = $state(true);
  let failed = $state('');

  /** counts up with every try and every list that came: an older try that fails after that has nothing to say */
  let runs = 0;

  async function load() {
    const api = appApi(() => null);
    await loadConversations(api);
    runs++;
    loading = false;
    failed = '';
    const svc = dmService();
    if (svc) await keepPeers(api, svc.peer);
  }

  async function show() {
    const run = ++runs;
    try {
      await load();
    } catch (e: any) {
      if (run === runs) {
        loading = false;
        failed = e?.message ?? 'Could not load your conversations.';
      }
    }

    // the list shows the last message of each chat, read from what this device already decrypted
    const svc = await startDm();
    if (!svc) return;
    await keepPeers(
      appApi(() => null),
      svc.peer,
    );
    for (const c of $conversations) {
      const last = await svc.last(c.id).catch(() => undefined);
      if (last) notePreview(last);
    }
  }

  onMount(() => {
    // the first messages of a new conversation: the list does not have it yet. They can come many at once
    let asking = false;
    const offIncoming = dmIncoming.on((m) => {
      if (asking || $conversations.some((c) => c.id === m.channelId)) return;
      asking = true;
      load()
        .catch(console.error)
        .finally(() => (asking = false));
    });

    void show();
    // what still waits may be lost with the connection it was asked on
    const offReconnected = dmReconnected.on(() => {
      if (failed || loading) void show();
    });

    return () => {
      offReconnected();
      offIncoming();
    };
  });
</script>

<header class="panel-head"><h2>Direct messages</h2></header>
<!-- on a narrow window there is only this list at /dm; otherwise the page beside it says so -->
{#if !page.params.channelId && !navFits.current}<DmNotice />{/if}
<nav class="chats" aria-label="Direct messages">
  <DmList {loading} {failed} />
</nav>

<style>
  .panel-head {
    flex: none;
    display: flex;
    align-items: center;
    height: var(--bar-h);
    padding: 0 16px;
    border-bottom: 1px solid var(--rule);
  }
  .panel-head h2 {
    margin: 0;
    font-size: var(--fs-body);
    font-weight: 800;
    letter-spacing: 0.01em;
  }
  .chats {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 8px;
  }
</style>
