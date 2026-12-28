<script lang="ts">
  import { onMount } from 'svelte';
  import { isTauri } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { afterNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import ChannelPanel from '$lib/components/app/ChannelPanel.svelte';
  import ConnectionBanner from '$lib/components/app/ConnectionBanner.svelte';
  import DevTools from '$lib/components/app/devtools/DevTools.svelte';
  import DmPanel from '$lib/components/app/dm/DmPanel.svelte';
  import LiveRegion from '$lib/components/app/LiveRegion.svelte';
  import Notice from '$lib/components/app/Notice.svelte';
  import Sidebar from '$lib/components/app/Sidebar.svelte';
  import { announce, plainText } from '$lib/a11y';
  import { shortName } from '$lib/address';
  import { loadHome } from '$lib/api/federation';
  import { leaving, whyGone } from '$lib/api/guilds';
  import {
    applyChange,
    catchUp,
    liveFrames,
    loadMembers,
    pushing,
    reconnected,
    stopCatchingUp,
  } from '$lib/api/live';
  import { inc, setGauge } from '$lib/native/metrics';
  import { sendTauriNotification, showMessageOverlay } from '$lib/native/notification';
  import { connectRealtime, type Realtime, type RealtimeMessage } from '$lib/api/realtime';
  import { wsUrl } from '$lib/api/host';
  import { accessToken, endSession, onSessionEnd, retryToken } from '$lib/api/session';
  import { frame } from '$lib/api/shape';
  import {
    followTotal,
    keepUnread,
    noteDeleted,
    noteHello,
    noteMessage,
    noteRead,
    reading,
  } from '$lib/api/unread';
  import { isChange } from '$lib/changes';
  import { devtools } from '$lib/devtools.svelte';
  import { dmDeviceId, dmReconnected, handleDmFrame, onRemoved, startDm } from '$lib/dm/store';
  import { closeDrawers, followSwipes, navFits } from '$lib/drawers.svelte';
  import { guildNow, readableChannels } from '$lib/guilds';
  import { lockPageScroll } from '$lib/scrollLock';
  import { appearance, connected, currentUser, heights } from '$lib/store.svelte';
  import type { IGuild, IMessage } from '$lib/types/delta';
  import { WebSocketOP } from '$lib/types/values';
  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();

  const inDm = $derived(!!page.route.id?.startsWith('/(chat)/dm'));
  /** the list of conversations with none of them open: on a narrow window it is all there is to show */
  const listOnly = $derived(inDm && !page.params.channelId);

  // SvelteKit loads everything again for a link to the page that is open already. The socket keeps that one up to date, and
  // while the server is out of reach an error page would take the place of the chat. So such a click only ends a switch to
  // another channel that is still loading. An error page is there to be loaded again.
  function stay(e: MouseEvent) {
    const link = e.target instanceof Element && e.target.closest('a');
    if (!link || link.href !== location.href || link.target || document.querySelector('.fault'))
      return;
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    goto(link.href, { replace: true });
  }

  // The chat scrolls inside its own log, so the page itself must not scroll here. Only these routes lock
  // it: Settings, Donate and the other pages keep their normal scrolling.
  onMount(() => lockPageScroll('chat-lock'));
  onMount(() => followSwipes());
  onMount(() => followTotal());
  onMount(() => void loadHome());
  afterNavigate(closeDrawers);

  // ---- the open server --------------------------------------------------------------------------------------

  const guild = $derived(page.data.guild && guildNow($currentUser.guilds, page.data.guild));
  /** what happened to the server that was open */
  let notice = $state('');
  afterNavigate(() => (notice = ''));

  /** the open server as it was last in our list: it can have another name since its page was loaded */
  let last: IGuild | undefined;
  /** the server we are being led away from, so that the next change does not start over */
  let away = '';
  // It was deleted, or we are not in it any more: left in another tab, removed, or found out after a reconnect.
  $effect(() => {
    const loaded: IGuild | undefined = page.data.guild;
    const now = $currentUser.guilds.find((g) => g.id === loaded?.id);
    if (!loaded || now) {
      last = now;
      away = '';
    } else if (away !== loaded.id) {
      away = loaded.id;
      void leadAway(last?.id === loaded.id ? last : loaded, leaving.has(loaded.id));
    }
  });
  async function leadAway(gone: IGuild, known: boolean) {
    const why = known ? undefined : whyGone(gone);
    await goto('/app');
    notice = (await why) ?? '';
    if (notice) announce(notice);
  }

  // #desktop: a click on the message overlay opens the message
  onMount(() => {
    if (!isTauri()) return;
    const listening = listen<Pick<IMessage, 'guildId' | 'channelId'> & { messageId: string }>(
      'open',
      async ({ payload }) => {
        goto(`/channels/${payload.guildId}/${payload.channelId}/${payload.messageId}`);
        const main = getCurrentWindow();
        await main.unminimize(); // Windows does not focus a minimised window
        await main.setFocus();
      },
    );
    return () => void listening.then((stop) => stop());
  });

  // ---- one socket for every server and for direct messages ----------------------------------------------

  let realtime: Realtime | undefined;
  const channelIds = $derived(
    $currentUser.guilds.flatMap((g) => readableChannels(g, $currentUser.id).map((c) => c.id)),
  );
  $effect(() => {
    const ids = channelIds; // read first: while there is no socket yet, `?.` would skip it and nothing would run this again
    realtime?.sync(ids);
    keepUnread(ids);
  });

  onMount(() => {
    let dropped = false;
    realtime = connectRealtime({
      url: wsUrl(),
      token: accessToken,
      renew: retryToken,
      // with a device id the server also sends this device its encrypted direct messages
      deviceId: dmDeviceId,
      channels: () => channelIds,
      // connection health for the optional Prometheus exporter and the reconnect banner
      onState: (state) => {
        if (state === 'revoked') void onRemoved();
        if (state === 'unauthorized') endSession('expired');
        pushing.set(state === 'open');
        if (state === 'joining') return; // still connected
        connected.set(state === 'open');
        setGauge('delta_websocket_connected', state === 'open' ? 1 : 0);
        if (state === 'closed') dropped = true;
        if (state !== 'open') return;
        if (dropped) {
          inc('delta_websocket_reconnects_total');
          void loadHome(); // the server may have been started again with other settings
        }
        dropped = false;
        reconnected.emit();
        dmReconnected.emit();
      },
      onEvent(message) {
        const start = performance.now();
        onEvent(message);
        devtools.note(message, performance.now() - start);
      },
    });
    // "sign out everywhere" ends our own session too: close our socket, the server does not
    const offEnd = onSessionEnd(() => {
      realtime?.close();
      devtools.close(); // the next account must not see what this one got
    });
    // first run registers this device; if that changed the id, connect again so DMs arrive
    startDm().then(() => realtime?.reidentify());

    return () => {
      offEnd();
      stopCatchingUp();
      realtime?.close();
      pushing.set(false); // a socket that was closed on purpose says nothing about it
    };
  });

  function onEvent(pushed: RealtimeMessage) {
    const message = frame(pushed);
    if (!message) return;
    const { op, d } = message;
    if (op === WebSocketOP.HELLO) noteHello(d, channelIds);
    if (op === WebSocketOP.READ) noteRead(d);
    if (handleDmFrame(message)) return;
    if (op === WebSocketOP.HELLO) void catchUp(page.params.guildId);
    if (isChange(message)) {
      applyChange(message);
      // who came and went while we were out of it for a moment was not told to us
      if (op === WebSocketOP.GUILD_CREATE && d.id === page.params.guildId) void loadMembers(d.id);
      return;
    }
    if (op === WebSocketOP.MESSAGE_CREATE || op === WebSocketOP.MENTION)
      noteMessage(d, $currentUser?.id, op === WebSocketOP.MENTION);
    if (op === WebSocketOP.MESSAGE_DELETE) noteDeleted(d.id);
    if (op === WebSocketOP.MENTION) return void onMention(d);
    liveFrames.emit(message);
  }

  async function onMention(message: IMessage) {
    const { author, content, guildId, channelId, unverified } = message;
    const who = `${shortName(author)}${unverified ? ' (not confirmed)' : ''}`;
    announce(`${who} mentioned you`);
    if (reading(channelId)) return; // it is on screen already
    // send a notification if the overlay errored out
    const result = await showMessageOverlay(message);
    if (!result) {
      const largeContent = plainText(content).trim();
      const guild = $currentUser.guilds.find((g) => g.id === guildId);
      await sendTauriNotification({
        title: who,
        body: largeContent.substring(0, 40),
        largeBody: largeContent,
        summary: guild
          ? `${guild.name} (#${guild.channels.find((c) => c.id === channelId)?.name})`
          : who,
        extra: {
          guildId,
          channelId,
          type: 'mention',
        },
      });
    }
  }

  /** Typing anywhere goes on in the message box. */
  function typing(e: KeyboardEvent) {
    // AltGr, which types @ on many keyboards, counts as Ctrl and Alt
    const shortcut = e.altKey || ((e.ctrlKey || e.metaKey) && e.key !== 'v');
    if (shortcut && !e.getModifierState('AltGraph')) return;
    // Tab, Enter, arrows and the like belong to whatever has the focus
    if (e.key.length !== 1 || e.key === ' ') return;
    if (
      (e.target as HTMLElement).closest(
        'input, textarea, select, dialog, [role=dialog], [role=alertdialog], [role=menu]',
      )
    )
      return;
    closeDrawers(); // or it would be written behind the list
    document.getElementById('composer-input')?.focus();
  }
</script>

<svelte:document onkeydown={typing} />

<!-- Escape in a dialog closes the dialog only -->
<svelte:window
  onkeydown={(e) => e.key === 'Escape' && !document.querySelector('dialog[open]') && closeDrawers()}
/>
<svelte:body onclick={stay} />

<a
  class="skip"
  href="#composer-input"
  onclick={(e) => {
    e.preventDefault();
    document.getElementById('composer-input')?.focus();
  }}>Skip to message box</a
>
<LiveRegion />
<div class="shell">
  <Sidebar alone={listOnly}>
    {#if inDm}
      <DmPanel />
    {:else if guild}
      <ChannelPanel
        {guild}
        channels={readableChannels(guild, $currentUser.id)}
        active={page.params.channelId}
      />
    {:else}
      <div class="fill"></div>
    {/if}
  </Sidebar>
  <div class={['screen', { away: listOnly && !navFits.current }]}>
    <!-- over the chat, under its bar -->
    <div class="notices" style="top: {heights[0] + 8}px">
      <ConnectionBanner />
      {#if notice}<Notice text={notice} onclose={() => (notice = '')} />{/if}
    </div>
    {@render children()}
  </div>
  {#if $appearance?.devTools && devtools.open}<DevTools />{/if}
</div>

<style>
  .shell {
    position: relative;
    display: flex;
    width: 100%;
    height: var(--app-h, 100dvh);
    overflow: hidden;
  }
  .screen {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--background-color);
  }
  .screen.away {
    display: none;
  }
  .notices {
    position: absolute;
    inset: auto 16px;
    z-index: 15;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    pointer-events: none;
  }
  .fill {
    flex: 1;
  }
  .fill::before {
    display: block;
    height: var(--bar-h);
    border-bottom: 1px solid var(--rule);
    content: '';
  }
</style>
