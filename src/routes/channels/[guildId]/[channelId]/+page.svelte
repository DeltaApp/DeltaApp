<script lang="ts">
  import Message from '$lib/components/app/message/Message.svelte';
  import { onDestroy, onMount } from 'svelte';
  import type { PageProps } from './$types';
  import MessageBox from '$lib/components/app/MessageBox.svelte';
  import { afterNavigate, replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import { getMessages } from '$lib/api/message';
  import { chatBox, heights, messageContainer, messageLinking, messages } from '$lib/store.svelte';
  import { listen } from '@tauri-apps/api/event';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { isTauri } from '@tauri-apps/api/core';
  import { ChevronsDown, Hash } from '@lucide/svelte';

  let { data }: PageProps = $props();

  let loading = $state<boolean>(false);
  let MessageMaxPages = $state<boolean>(false);

  let showScrollButton = $state<boolean>(false);
  let tempAround = $state<boolean>(false);

  onMount(async () => {
    // const hash = page.url.hash?.replace('#', '');
    // messageLinking.set(hash);
    // load messages
    if (!$messages.length && data.messages && !$messageLinking) {
      messages.set(data.messages.messages);
      MessageMaxPages = data.messages.pages === data.messages.currentPage;
    }

    if (isTauri()) {
      // tauri notification click handling
      // #desktop
      listen('open', async (event) => {
        // TODO: do message shiz
        const { messageId, channelId, guildId } = event.payload as any;
        if (location.pathname !== `/channels/${guildId}/${channelId}`)
          location.assign(`/channels/${guildId}/${channelId}/${messageId}`);
        else messageLinking.set(messageId);

        await getCurrentWindow().setFocus();
      });
    }

    // observe chatbox for resizing
    const chatObserver = new ResizeObserver(ChatLength);
    chatObserver.observe($chatBox!);
    // body resize observer
    const bodyObserver = new ResizeObserver(() => {
      if (
        $messageContainer && // if user scrolled up 2x their viewport or more, don't scroll down
        $messageContainer.scrollHeight - 3 * window.innerHeight <= $messageContainer.scrollTop
      ) {
        $messageContainer.scrollTo({
          top: $messageContainer.scrollHeight,
          behavior: 'instant',
        });
      }
    });
    bodyObserver.observe(document.body);
    // stop observing when leaving the channel (settings, scanner, logout)
    stopObservers = () => {
      chatObserver.disconnect();
      bodyObserver.disconnect();
    };

    // on keydown focus chatbox
    document.onkeydown = (e) => {
      if ((e.ctrlKey && e.key !== 'v') || e.altKey) return;
      const target = e.target as HTMLElement;
      if ('value' in target) return;
      $chatBox?.focus();
    };
  });

  // on page url change or so
  afterNavigate((nav) => {
    if (nav.to?.url?.pathname === nav.from?.url?.pathname) return;
    loading = false;
    setTimeout(() => {
      $messageContainer.scrollTo({
        top: $messageContainer.scrollHeight,
        behavior: 'instant',
      });
    }, 0);
    // if we're just entering the page, we don't need to do anything
    if (nav.type === 'enter') return;
    messages.set(data.messages?.messages || []);
    MessageMaxPages = data.messages?.pages === data.messages?.currentPage || false;
    // TODO: create room joining for the new channel
    // and leaving the old one (missing in backend)
    // for now it's not a big deal as we just join the whole guild's room
  });

  // remove the message linking on page change
  let stopObservers = () => {};
  onDestroy(() => {
    stopObservers();
    messageLinking.set('');
  });

  messageLinking.subscribe(async (messageId) => {
    if (!messageId) return;
    // get around a message if its not in the store
    const msg = $messages.find(({ id }) => messageId === id);
    if (!msg || tempAround) {
      // load around a message
      const fetchedMessages = await getMessages({
        guildId: data.guild.id,
        channelId: data.channel.id,
        around: messageId,
      });
      if (!fetchedMessages || fetchedMessages.messages.length <= 0) return;
      else messages.set(fetchedMessages.messages);

      // checks if the fetched message is the last, and if its not then it sets those values to true, as we reached the bottom anyway
      if (
        $messages[$messages.length - 1].id !==
        data.messages.messages[data.messages.messages.length - 1].id
      ) {
        MessageMaxPages = true;
        tempAround = true;
        showScrollButton = true;
      }
    }

    // get element
    const element = document.getElementById(messageId);
    // if element doesnt exist yet or so create an observer
    if (!element) {
      const observer = new MutationObserver(() => {
        const element = document.getElementById(messageId);
        if (element) {
          observer.disconnect();
          setTimeout(() => {
            element.scrollIntoView({
              behavior: msg ? 'smooth' : 'instant',
              block: 'center',
              inline: 'center',
            });
            element.style.animation = 'color-pulse 2s linear';
            // remove fragments
            replaceState(location.pathname, page.state);
          }, 100);
        }
      });

      observer.observe(document.body, {
        childList: true,
        subtree: true,
      });
    } // else just scroll to it
    else {
      messageLinking.set('');
      setTimeout(() => {
        element.scrollIntoView({
          behavior: msg ? 'smooth' : 'instant',
          block: 'center',
          inline: 'center',
        });
        element.style.animation = 'color-pulse 2s linear';
        // remove fragments
        replaceState(location.pathname, page.state);
      }, 100);
    }
  });

  // Auto-scroll on new messages
  $effect(() => {
    $messages && $messageContainer;
    if ($messages && $messageContainer) {
      if (tempAround && !$messageLinking) {
        // container > ul > last element, scroll to it
        $messageContainer.firstElementChild?.lastElementChild?.scrollIntoView({
          inline: 'end',
          block: 'end',
          behavior: 'instant',
        });
        MessageMaxPages = false;
        tempAround = false;
        showScrollButton = false;
        return;
      } else if (
        $messageContainer.scrollHeight - 2 * window.innerHeight <=
        $messageContainer.scrollTop
      ) {
        // if user scrolled up 2x their viewport or more, don't scroll down
        $messageContainer.scrollTo({
          top: $messageContainer.scrollHeight,
          behavior: 'instant',
        });
      }
    }
  });

  function ChatLength() {
    if (!$messageContainer?.parentElement) return;

    $messageContainer.parentElement.style.height = `calc(var(--app-h, 100dvh) - ${heights[0]}px - ${heights[1]}px)`;

    if ($messageContainer) {
      $messageContainer.scrollTo({
        top: $messageContainer.scrollHeight,
        behavior: 'instant',
      });
    }
    return;
  }

  async function onContainerScroll() {
    // if user scrolled up 2x their viewport or more
    if ($messageContainer.scrollHeight - 2 * window.innerHeight > $messageContainer.scrollTop) {
      showScrollButton = true;
    } else if (!tempAround) {
      showScrollButton = false;
    }

    if (
      $messageContainer.scrollTop <= $messageContainer.clientHeight &&
      !loading &&
      $messages.length < data.channel.messages &&
      !MessageMaxPages
    ) {
      loading = true;
      const before = $messages[0].id;
      // get next page
      const result = await getMessages({
        guildId: data.guild.id,
        channelId: data.channel.id,
        before,
      });
      if (result?.messages?.length) {
        messages.update((old) => [...result.messages, ...old]);
        MessageMaxPages = result.pages === result.currentPage;
        // remove loader if no more pages
        if (MessageMaxPages) {
          $messageContainer.onscroll = null;
        } else {
          $messageContainer.scrollBy({
            top: 75,
          });
        }
      }
      loading = false;
    }
  }
</script>

<main class="log-wrap" style="height: calc(var(--app-h, 100dvh) - {heights[0]}px - {heights[1]}px)">
  <section bind:this={$messageContainer} onscroll={onContainerScroll} class="log">
    <ul>
      {#if loading}
        <li class="status" role="status">
          <span class="spinner" aria-hidden="true"></span>
          Loading earlier messages
        </li>
      {/if}
      {#if !$messages.length && !loading}
        <li class="empty">
          <Hash size={28} aria-hidden="true" />
          <p class="empty-title">This is the start of #{data.channel.name}</p>
          <p class="empty-note">No messages yet. Write the first one below.</p>
        </li>
      {/if}
      {#each $messages as { id, content, embeds, author, createdAt, ephemeral }, i (id)}
        <li class={i === $messages.length - 1 ? 'last' : ''}>
          <Message
            {id}
            {content}
            {embeds}
            {author}
            {createdAt}
            {ephemeral}
            lastMessage={$messages[i - 1]}
          />
        </li>
      {/each}
    </ul>
  </section>

  <!-- button to scroll to bottom -->
  {#if showScrollButton}
    <button
      class="jump"
      style="bottom: {heights[1]}px"
      onclick={async () => {
        if (!tempAround) {
          $messageContainer.scrollTo({
            top: $messageContainer.scrollHeight,
            behavior: 'smooth',
          });
        } else {
          showScrollButton = false;
          const result = await getMessages({ guildId: data.guild.id, channelId: data.channel.id });
          if (!result) return location.reload();
          messages.set(result.messages);
          MessageMaxPages = result.pages === result.currentPage;
        }
      }}
    >
      <span class="jump-note">{tempAround ? 'You are viewing an old conversation' : ''}</span>
      <span class="jump-act">
        {tempAround ? 'Jump to present' : 'Jump to bottom'}
        <ChevronsDown size={18} aria-hidden="true" />
      </span>
    </button>
  {/if}
</main>
<MessageBox guildId={data.guild.id} channelId={data.channel.id} />

<style>
  .log-wrap {
    display: flex;
    flex-direction: column-reverse;
    width: 100%;
  }
  .log {
    width: 100%;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li.last {
    padding-bottom: 20px;
  }
  .status {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 12px;
    color: var(--muted);
    font-size: var(--fs-label);
  }
  .spinner {
    width: 14px;
    height: 14px;
    border: 2px solid var(--rule);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.9s linear infinite;
  }
  .empty {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 32px 12px 16px calc(var(--lane-w) + 24px);
    color: var(--muted);
  }
  .empty :global(svg) {
    color: var(--accent-text);
  }
  .empty-title {
    margin: 8px 0 0;
    color: var(--text-color);
    font-size: var(--fs-h2);
    font-weight: 800;
  }
  .empty-note {
    margin: 0;
  }
  .jump {
    position: fixed;
    left: 0;
    right: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 40px;
    padding: 0 16px;
    background: var(--higher-color);
    border: 0;
    border-top: 1px solid var(--accent);
    color: var(--text-color);
    font-size: var(--fs-ui);
    animation: enter 0.18s var(--ease-out);
    --tw-enter-translate-y: 8px;
    --tw-enter-opacity: 0;
  }
  .jump:hover {
    background: var(--background-hover);
  }
  .jump-note {
    color: var(--muted);
  }
  .jump-act {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
    color: var(--accent-text);
    font-weight: 700;
  }
</style>
