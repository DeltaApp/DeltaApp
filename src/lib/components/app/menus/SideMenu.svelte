<script lang="ts">
  import type { IChannel, IGuild } from '$lib/types/delta';
  import { appearance, currentUser, sidemenu, theme } from '$lib/store.svelte';
  import AccountMenu from './AccountMenu.svelte';
  import { writable } from 'svelte/store';
  import { unread } from '$lib/api/unread';
  import { Hash, Moon, Pin, PinOff, Sun, X } from '@lucide/svelte';

  const {
    channel,
    guild,
    channels,
  }: {
    channel: Pick<IChannel, 'id' | 'name' | 'type'>;
    guild: Pick<IGuild, 'id' | 'name' | 'members' | 'ownerId' | 'icon'>;
    channels: Pick<IChannel, 'id' | 'name' | 'type'>[];
  } = $props();

  const resizer = writable<HTMLDivElement>();

  // The pin button is hidden on phones, so a pinned flag saved on a desktop window is ignored there.
  let wide = $state(typeof window === 'undefined' || window.innerWidth > 500);
  const pinned = $derived(!!$appearance?.sideMenuPinned && wide);

  // Publish the pinned rail's width as --pin-w. The top bar and the chat view read it, so they
  // follow every change (pin, unpin, drag-resize, window resize) with no stale measurements.
  $effect(() => {
    const el = $sidemenu;
    const root = document.documentElement;
    if (!el || !pinned) {
      root.style.setProperty('--pin-w', '0px');
      return;
    }
    const sync = () => root.style.setProperty('--pin-w', el.offsetWidth + 'px');
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.setProperty('--pin-w', '0px');
    };
  });

  /// Menu Resizing Logic
  let firstLeft = 0;
  let mousex = 0;

  const handleMouseDown = function (e: MouseEvent) {
    // get current mouse position
    mousex = e.clientX;
    firstLeft = $sidemenu?.getBoundingClientRect().width || 0;

    // attach helping listeners
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  const handleMouseMove = function (e: MouseEvent) {
    if (!$sidemenu) return;

    const deltaX = e.clientX - mousex;
    // set new width, if sidemenu elm exists ig
    $sidemenu.style.width = firstLeft + deltaX + 'px';

    // keep the cursor consistent when moving
    // TODO: make it show the cursor resizer/column on the side closest to the bar
    document.body.style.cursor = 'ew-resize';
    // disables the annoying select
    document.body.style.userSelect = 'none';
  };

  const handleMouseUp = function () {
    // reset styles
    document.body.style.cursor = '';
    document.body.style.userSelect = '';

    // remove handlers
    document.removeEventListener('mousemove', handleMouseMove);
    document.removeEventListener('mouseup', handleMouseUp);
  };
</script>

<svelte:window onresize={() => (wide = window.innerWidth > 500)} />

<aside
  bind:this={$sidemenu}
  data-open={pinned ? 'true' : $sidemenu?.dataset.open || 'false'}
  class="rail"
  aria-label="sidemenu"
>
  <div class="rail-head">
    {#if !pinned}
      <button
        title="Close channels"
        class="rail-btn"
        onclick={() => {
          if ($sidemenu) $sidemenu.dataset.open = 'false';
        }}
      >
        <X size={20} />
      </button>
    {/if}
    <h2>{guild.name}</h2>
    {#if wide}
      {#if pinned}
        <button
          title="Unpin channels"
          class="rail-btn"
          onclick={() => appearance.update((a) => ({ ...a, sideMenuPinned: false }))}
        >
          <PinOff size={18} />
        </button>
      {:else}
        <button
          title="Pin channels"
          class="rail-btn"
          onclick={() => appearance.update((a) => ({ ...a, sideMenuPinned: true }))}
        >
          <Pin size={18} />
        </button>
      {/if}
    {/if}
  </div>

  <nav class="channels" aria-label="Channels">
    {#if channels}
      {#each channels as { id, name } (id)}
        <a
          href={`/channels/${guild.id}/${id}`}
          class="channel {id === channel.id ? 'active' : ''}"
          class:unread={!!$unread[id] && id !== channel.id}
          aria-current={id === channel.id ? 'page' : undefined}
        >
          <Hash size={16} aria-hidden="true" />
          <span>{name}</span>
          {#if $unread[id] && id !== channel.id}
            <b class="badge" class:mention={$unread[id].mention}>
              {$unread[id].mention ? '@' : ''}{$unread[id].count > 99
                ? '99+'
                : Math.max(1, $unread[id].count)}
              <span class="sr-only"
                >{$unread[id].mention ? 'unread, you were mentioned' : 'unread messages'}</span
              >
            </b>
          {/if}
        </a>
      {/each}
    {/if}
  </nav>

  <div id="user-settings" class="account">
    <AccountMenu />
    <button
      class="rail-btn"
      title={$theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
      onclick={() => theme.set($theme === 'dark' ? 'light' : 'dark')}
    >
      {#if $theme === 'light'}
        <Moon size={18} />
      {:else}
        <Sun size={18} />
      {/if}
    </button>
  </div>
</aside>
{#if pinned}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={$resizer}
    role="separator"
    aria-orientation="vertical"
    class="grip"
    style="transform: translateX(calc(var(--pin-w, 0px) - 5.5px))"
    onmousedown={handleMouseDown}
  ></div>
{/if}

<style>
  .rail {
    position: fixed;
    inset: 0 auto 0 0;
    z-index: 999999;
    display: flex;
    flex-direction: column;
    width: var(--rail-w);
    min-width: 200px;
    max-width: 100dvw;
    background: var(--higher-color);
    border-left: 4px solid var(--accent);
    border-right: 1px solid var(--rule);
    user-select: none;
    transition: transform 0.28s var(--ease-out);
  }
  @media (max-width: 440px) {
    .rail {
      width: 100%;
    }
  }
  .rail[data-open='true'] {
    transform: translateX(0);
  }
  .rail[data-open='false'] {
    transform: translateX(-100%);
  }
  .rail-head {
    flex: none;
    display: flex;
    align-items: center;
    gap: 4px;
    height: var(--bar-h);
    padding: 0 6px 0 12px;
    border-bottom: 1px solid var(--rule);
  }
  .rail-head h2 {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: var(--fs-body);
    font-weight: 800;
    letter-spacing: 0.01em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rail-btn {
    flex: none;
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    background: none;
    border: 0;
    border-radius: var(--radius);
    color: inherit;
  }
  .rail-head .rail-btn:hover {
    background: var(--background-hover);
  }
  .channels {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 8px 0;
  }
  .channel {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 36px;
    padding: 0 12px;
    color: var(--muted);
    text-decoration: none;
    transition: background-color 0.12s var(--ease-out);
  }
  .channel :global(svg) {
    flex: none;
  }
  .channel span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .channel.unread {
    color: var(--text-color);
    font-weight: 700;
  }
  .badge {
    flex: none;
    margin-left: auto;
    min-width: 20px;
    padding: 0 6px;
    border-radius: 10px;
    background: var(--background-hover);
    color: var(--text-color);
    font-size: var(--fs-label);
    font-weight: 700;
    line-height: 20px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .badge.mention {
    background: var(--accent);
    color: var(--accent-ink);
  }
  .channel:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
  .channel.active {
    background: var(--accent-soft);
    color: var(--text-color);
    font-weight: 700;
    pointer-events: none;
  }
  .channel.active :global(svg) {
    color: var(--accent-text);
  }
  @media (pointer: coarse) {
    .channel {
      min-height: 44px;
    }
  }
  .account {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    height: 52px;
    padding: 0 6px 0 8px;
    background: var(--background-color);
    border-top: 1px solid var(--rule);
  }
  .account .rail-btn {
    color: var(--muted);
  }
  .account .rail-btn:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
  .grip {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 999999;
    width: 10px;
    height: 100dvh;
    cursor: ew-resize;
    transition: background-color 0.12s var(--ease-out);
  }
  .grip:hover {
    background: color-mix(in oklab, var(--accent) 45%, transparent);
  }
</style>
