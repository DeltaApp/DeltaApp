<!-- #desktop -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { listen } from '@tauri-apps/api/event';
  import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
  import { writable } from 'svelte/store';
  import parse from '$lib/components/app/message/parser/index';
  import { goto } from '$app/navigation';
  import { isTauri } from '@tauri-apps/api/core';
  import AstTree from '$lib/components/app/message/ASTTree.svelte';
  import UserAvatar from '$lib/components/app/UserAvatar.svelte';
  import type { IMessage } from '$lib/types/delta';

  const currentWindow = getCurrentWebviewWindow();
  const message = writable<IMessage>();
  let bar: HTMLDivElement;
  let timeout: NodeJS.Timeout;

  onMount(() => {
    if (!isTauri()) return goto('/');

    currentWindow.emitTo('message_overlay', 'ready');

    listen<IMessage>('message', (event) => {
      message.set(event.payload);
      if (!bar) return;
      bar.style.animation = 'none';
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(() => {
        bar.style.animation = '';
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
    currentWindow.hide();
    if (bar) bar.style.animation = 'none';
  }

  function message_content() {
    const content = $message?.content?.trim();
    if (!content) return '';
    return content.substring(0, 37) + (content.length > 37 ? '...' : '');
  }

  let date = new Date($message?.createdAt || Date.now());
  let shortTime = date.toLocaleTimeString(undefined, { timeStyle: 'short' });
</script>

<button class="card" {onclick} aria-label="Open mention from {$message?.author.username ?? 'unknown'}">
  {#if $message}
    <div class="head">
      <UserAvatar author={$message.author} size={24} />
      <span class="name">{$message.author.username}</span>
      <time class="tnum" datetime={date.toISOString()}>{shortTime}</time>
    </div>
    <div class="text">
      {#each parse(message_content()) as chunk, i (i)}
        <AstTree parse={chunk} />
      {/each}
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
  time {
    color: #a1a3ab;
    font-size: var(--fs-label);
  }
  .text {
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
