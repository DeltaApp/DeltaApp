<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { ArrowLeft, LockKeyhole } from '@lucide/svelte';
  import LiveRegion from '$lib/components/app/LiveRegion.svelte';
  import DmList from '$lib/components/app/DmList.svelte';
  import DmNotice from '$lib/components/app/DmNotice.svelte';
  import { wsUrl } from '$lib/api/server';
  import { accessToken, endSession, onSessionEnd, retryToken } from '$lib/api/session';
  import { connectRealtime, type Realtime } from '$lib/api/realtime';
  import { lockPageScroll } from '$lib/scrollLock';
  import { appApi } from '$lib/dm/client';
  import { conversations, loadConversations } from '$lib/dm/peers';
  import { dmDeviceId, handleDmFrame, notePreview, onRemoved, startDm } from '$lib/dm/store';

  let { children } = $props();
  let realtime: Realtime | undefined;
  let loading = $state(true);
  let failed = $state('');

  const channelId = $derived(page.params.channelId);

  // This area has no guild sockets of its own, so it opens one just for direct messages.
  onMount(() => {
    // the page itself must not scroll in here: the list and the chat scroll inside their panes
    const unlock = lockPageScroll('dm-lock');

    realtime = connectRealtime({
      url: wsUrl(),
      token: accessToken,
      renew: retryToken,
      deviceId: dmDeviceId,
      channels: () => [],
      onState: (s) => {
        if (s === 'revoked') void onRemoved();
        if (s === 'unauthorized') endSession('expired');
      },
      onEvent: (m) => void handleDmFrame(m),
    });

    // "sign out everywhere" ends our own session too: close our socket, the server does not
    const offEnd = onSessionEnd(() => realtime?.close());

    const loaded = (async () => {
      try {
        await loadConversations(appApi(() => null));
      } catch (e: any) {
        failed = e?.message ?? 'Could not load your conversations.';
      }
      loading = false;
    })();

    const started = startDm().then((svc) => {
      realtime?.reidentify();
      return svc;
    });

    // the list shows the last message of each chat, read from what this device already decrypted
    Promise.all([loaded, started]).then(async ([, svc]) => {
      if (!svc) return;
      for (const c of $conversations) {
        const last = await svc.last(c.id).catch(() => undefined);
        if (last) notePreview(last);
      }
    });

    return () => {
      offEnd();
      realtime?.close();
      unlock();
    };
  });
</script>

<LiveRegion />

<div class="dms" class:chat-open={!!channelId}>
  <aside class="side" aria-label="Conversations">
    <header class="head">
      <a class="back" href="/" aria-label="Back to the app"
        ><ArrowLeft size={18} aria-hidden="true" /></a
      >
      <h1>Messages</h1>
    </header>
    {#if !channelId}<div class="notices"><DmNotice /></div>{/if}
    <nav class="scroll" aria-label="Direct messages">
      <DmList {loading} {failed} />
    </nav>
  </aside>

  <section class="pane">
    {#key channelId}
      {@render children()}
    {/key}
    {#if !channelId}
      <div class="intro">
        <LockKeyhole size={28} aria-hidden="true" />
        <h2>Your messages are end-to-end encrypted</h2>
        <p>Only you and the other person can read them. Pick a conversation to start.</p>
      </div>
    {/if}
  </section>
</div>

<style>
  .dms {
    display: grid;
    grid-template-columns: minmax(260px, 320px) 1fr;
    flex: 1 1 auto;
    height: var(--app-h, 100dvh);
    min-height: 0;
    overflow: hidden;
  }
  .side {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--higher-color);
    border-right: 1px solid var(--rule);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--bar-h);
    padding: 0 12px;
    border-bottom: 1px solid var(--rule);
  }
  .head h1 {
    margin: 0;
    font-size: var(--fs-body);
    font-weight: 700;
  }
  .back {
    display: inline-grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: var(--radius);
    color: var(--muted);
  }
  .back:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
  .notices {
    padding: 12px 12px 0;
  }
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .pane {
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--background-color);
  }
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
  .intro h2 {
    margin: 0;
    color: var(--text-color);
    font-size: var(--fs-body);
  }
  .intro p {
    margin: 0;
    max-width: 34ch;
    font-size: var(--fs-ui);
  }

  /* narrow windows show one pane at a time: the list at /dm, the chat at /dm/<id> */
  @media (max-width: 800px) {
    .dms {
      grid-template-columns: 1fr;
    }
    .dms.chat-open .side,
    .dms:not(.chat-open) .pane {
      display: none;
    }
    .side {
      border-right: 0;
    }
  }
</style>
