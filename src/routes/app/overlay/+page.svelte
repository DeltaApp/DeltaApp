<!-- #desktop -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { listen } from '@tauri-apps/api/event';
  import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
  import { writable } from 'svelte/store';
  import { describeMessage } from '$lib/a11y';
  import parse from '$lib/components/app/message/parser/index';
  import AstTree from '$lib/components/app/message/ASTTree.svelte';
  import UserAvatar from '$lib/components/app/UserAvatar.svelte';
  import UserName from '$lib/components/app/UserName.svelte';
  import type { IMessage } from '$lib/types/delta';

  const currentWindow = getCurrentWebviewWindow();
  const message = writable<IMessage | undefined>();
  let bar = $state<HTMLDivElement>();
  let timeout: NodeJS.Timeout;
  let hiding: NodeJS.Timeout;

  onMount(() => {
    currentWindow.emitTo('message_overlay', 'ready');

    listen<IMessage>('message', (event) => {
      message.set(event.payload);
      // here and not in the window that sent it: that one is loaded again when someone signs out, and forgets its timers
      clearTimeout(hiding);
      hiding = setTimeout(() => message.set(undefined), 15 * 1000);
      if (!bar) return;
      bar.style.animation = 'none';
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(() => {
        if (bar) bar.style.animation = '';
      }, 10);
    });

    listen('tauri://close-requested', () => currentWindow.close());
  });

  message.subscribe(async (value) => {
    if (!value) currentWindow.hide();
  });

  async function onclick() {
    if ($message)
      currentWindow.emitTo('main', 'open', {
        messageId: $message.id,
        channelId: $message.channelId,
        guildId: $message.guildId,
      });
    message.set(undefined);
    if (bar) bar.style.animation = 'none';
  }

  const date = $derived(new Date($message?.createdAt || Date.now()));
  const shortTime = $derived(
    date.toLocaleTimeString(undefined, { timeStyle: 'short', hourCycle: 'h23' }),
  );
</script>

<!-- its label is all a screen reader says, so that has the text as well -->
<button
  class="card"
  {onclick}
  aria-label={$message && `${describeMessage($message)}, open mention`}
>
  {#if $message}
    <div class="head">
      <UserAvatar author={$message.author} size={24} />
      <span class="name"><UserName user={$message.author} /></span>
      <!-- beside the name, as a long one would push it out of sight -->
      {#if $message.unverified}<span class="unproven">not confirmed</span>{/if}
      <time class="tnum" datetime={Number.isNaN(date.getTime()) ? undefined : date.toISOString()}
        >{shortTime}</time
      >
    </div>
    <!-- a click anywhere opens the message: a link in it must not lead this window to another page, where nothing waits for mentions -->
    <div class="text" inert>
      <!-- one that cannot be drawn must not leave an error page in this window, over all mentions after it -->
      {#key $message}
        <svelte:boundary>
          <!-- all of it: cut in the middle, a spoiler has no end and stands there as text -->
          {#each parse($message.content?.trim() ?? '', $message.mentions) as chunk, i (i)}
            <AstTree parse={chunk} />
          {/each}
          {#snippet failed()}{/snippet}
        </svelte:boundary>
      {/key}
    </div>
  {/if}
</button>
<div bind:this={bar} class="progress-bar" style="animation: none;"></div>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
    height: 100%;
    padding: 10px 12px;
    background: none;
    border: 0;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 700;
  }
  .unproven,
  time {
    flex: none;
    color: #a1a3ab;
    font-size: var(--fs-label);
  }
  .text {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    font-size: var(--fs-ui);
    overflow-wrap: anywhere;
  }
  @keyframes fillProgress {
    to {
      width: 100%;
    }
  }
  .progress-bar {
    height: 2px;
    width: 0%;
    background: #ff6b1a;
    animation: fillProgress 15s linear forwards;
  }
</style>
