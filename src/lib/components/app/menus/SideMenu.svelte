<script lang="ts">
  import { appearance, currentUser, sidemenu, theme } from '$lib/store.svelte';
  import UserAvatar from '../UserAvatar.svelte';
  import { writable } from 'svelte/store';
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

<aside
  bind:this={$sidemenu}
  data-open={$appearance?.sideMenuPinned ? 'true' : $sidemenu?.dataset.open || 'false'}
  class="rail"
  aria-label="sidemenu"
>
  <div class="rail-head">
    {#if !$appearance?.sideMenuPinned}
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
    {#if window.innerWidth > 500}
      {#if $appearance?.sideMenuPinned}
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
          aria-current={id === channel.id ? 'page' : undefined}
        >
          <Hash size={16} aria-hidden="true" />
          <span>{name}</span>
        </a>
      {/each}
    {/if}
  </nav>

  <div id="user-settings" class="account">
    <UserAvatar author={$currentUser} size={28} />
    <span class="account-name">{$currentUser.username}</span>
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
{#if $appearance?.sideMenuPinned}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={$resizer}
    role="separator"
    aria-orientation="vertical"
    class="grip"
    style="transform: translateX({$sidemenu?.getBoundingClientRect().right - 5.5 || 0}px)"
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
    padding: 0 6px 0 12px;
    background: var(--background-color);
    border-top: 1px solid var(--rule);
  }
  .account-name {
    flex: 1;
    min-width: 0;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
