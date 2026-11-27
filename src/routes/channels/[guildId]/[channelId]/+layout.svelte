<script lang="ts">
  import SideMenu from '$lib/components/app/menus/SideMenu.svelte';
  import ContextMenu from '$lib/components/app/menus/ContextMenu.svelte';
  import { onDestroy, onMount } from 'svelte';
  import { navigating } from '$app/state';
  import AppSkeleton from '$lib/components/AppSkeleton.svelte';
  import { socketUrl } from '$lib/api/server';
  import type { LayoutProps } from './$types';
  import { sendTauriNotification, showMessageOverlay } from '$lib/api/notification';
  import { appearance, connected, currentUser, messages, sidemenu, theme } from '$lib/store.svelte';
  import { io, type Socket } from 'socket.io-client';
  import { writable } from 'svelte/store';
  import TopBar from '$lib/components/app/TopBar.svelte';
  import ConnectionBanner from '$lib/components/app/ConnectionBanner.svelte';
  import MembersMenu from '$lib/components/app/menus/MembersMenu.svelte';
  import { WebSocketOP } from '$lib/types/values';
  import type { IMessage } from '$lib/types/delta';
  import { inc, setGauge } from '$lib/api/metrics';
  import { markRead, noteMention, noteMessage, showTotals, totals } from '$lib/api/unread';

  // registering highlight languages
  import hljs from 'highlight.js';
  import svelte from 'highlight.svelte';

  hljs.registerLanguage('svelte', svelte);
  // end registering

  let { children, data }: LayoutProps = $props();

  // opening a channel (or coming back to its window) reads it
  $effect(() => {
    markRead(data.channel.id);
  });
  onMount(() => {
    const read = () => !document.hidden && markRead(data.channel.id);
    document.addEventListener('visibilitychange', read);
    window.addEventListener('focus', read);
    return () => {
      document.removeEventListener('visibilitychange', read);
      window.removeEventListener('focus', read);
    };
  });
  $effect(() => {
    showTotals($totals);
  });

  // Switching channels waits on the server. After a short grace period (fast switches never flash)
  // the chat area shows the loading skeleton while the rail and top bar stay put.
  const switching = $derived(
    !!navigating.to && navigating.to.params?.channelId !== data.channel?.id,
  );
  let showSkeleton = $state(false);
  $effect(() => {
    if (!switching) {
      showSkeleton = false;
      return;
    }
    const t = setTimeout(() => (showSkeleton = true), 120);
    return () => clearTimeout(t);
  });
  const socket = writable<Socket>();

  theme.subscribe(async (theme) => {
    if (theme === 'light') {
      await import('highlight.js/styles/github.css');
    } else {
      await import('highlight.js/styles/github-dark.css');
    }
  });

  onMount(async () => {
    // connect to the websocket if not connected
    if (!$socket || !$socket.connected)
      socket.set(
        io(socketUrl(), {
          auth: {
            token: data.token,
          },
        }),
      );

    // register events if not registered
    if ($socket && !$socket.hasListeners('message')) {
      // connection health for the optional Prometheus exporter
      $socket.on('connect', () => {
        connected.set(true);
        setGauge('delta_websocket_connected', 1);
      });
      $socket.on('disconnect', () => {
        connected.set(false);
        setGauge('delta_websocket_connected', 0);
      });
      $socket.on('connect_error', () => connected.set(false));
      $socket.io.on('reconnect', () => inc('delta_websocket_reconnects_total'));

      // heartbeat/ping
      $socket.on('ping', (callback) => {
        // ack ping
        if ($socket.disconnected) callback(null);
        else callback($socket.id);
      });

      // on new messages add to the $messages store
      $socket.on('message', (message) => {
        // add message to store
        switch (message.op) {
          case WebSocketOP.HELLO: {
            console.log('[WS] Connected to the server');

            $socket.send({
              op: WebSocketOP.JOIN,
              d: { channels: data.channels.map((c) => c.id) },
            });
            break;
          }
          case WebSocketOP.MESSAGE_CREATE: {
            // other channels (and this one while the window is hidden) count as unread
            noteMessage(message.d, data.channel.id, $currentUser?.id);
            // channel checks ig
            // if channelId is provided and it doesn't match the current channelId, ignore
            if (message.d.channelId && message.d.channelId !== data.channel.id) return;

            const md: IMessage = message.d;
            inc('delta_messages_total', { direction: 'received' });
            // TODO: add a way to make messages show with gray text or so if they're still not sent
            messages.update((oldmsgs) => {
              const dupMsg = oldmsgs?.find((msg) => msg.id === md.id);
              return dupMsg
                ? $messages
                : [...($messages || []), md]?.sort(
                    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
                  );
            });
            break;
          }
          case WebSocketOP.MESSAGE_DELETE: {
            // delete message from store
            const md: Pick<IMessage, 'id'> = message.d;
            messages.update((oldmsgs) => {
              return oldmsgs?.filter((msg) => msg.id !== md.id);
            });
            break;
          }
          case WebSocketOP.MESSAGE_UPDATE: {
            // update the message in the store
            const md: IMessage = message.d;
            messages.update((oldmsgs) => {
              // return new message data if IDs match
              return oldmsgs?.map((msg) => (msg.id === md.id ? md : msg));
            });
            break;
          }
          default:
            console.warn('[WS] Unknown message op:', message.op);
        }
      });

      $socket.on('mention', async (message: IMessage) => {
        const { author, content, guildId, channelId } = message;
        noteMention(channelId, data.channel.id);
        // send a notification if the overlay errored out
        const result = await showMessageOverlay(message);
        if (!result) {
          const largeContent = content.replace(/<@\w+>/g, (match) => match.slice(1, -1)).trim();
          const guild = $currentUser.guilds.find((g) => g.id === guildId);
          await sendTauriNotification({
            title: author.username,
            body: largeContent.substring(0, 40),
            largeBody: largeContent,
            summary: guild
              ? `${guild.name} (#${guild.channels.find((c) => c.id === channelId)?.name})`
              : author.username,
            extra: {
              guildId,
              channelId,
              type: 'mention',
            },
          });
        }
      });
    }
  });

  onDestroy(() => {
    console.log('[WS] Destroying socket');
    $socket?.disconnect();
  });

</script>

<TopBar {...data} />
<ConnectionBanner />
<MembersMenu {...data} />
<SideMenu {...data} />
<div class="view" aria-busy={switching}>
  {@render children()}
  {#if showSkeleton}
    <div class="veil"><AppSkeleton pane /></div>
  {/if}
</div>
<ContextMenu />

<style>
  /* the pinned rail is fixed, so the view just leaves room for it (see SideMenu) */
  .view {
    position: relative;
    margin-left: var(--pin-w, 0px);
    min-width: 0;
  }
  .veil {
    position: absolute;
    inset: 0;
    z-index: 5;
    background: var(--background-color);
  }
</style>
