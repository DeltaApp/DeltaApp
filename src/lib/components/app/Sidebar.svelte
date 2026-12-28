<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Moon, Sun } from '@lucide/svelte';
  import { drawers, navFits, takesFocus } from '$lib/drawers.svelte';
  import { appearance, sidemenu, theme } from '$lib/store.svelte';
  import AccountMenu from './menus/AccountMenu.svelte';
  import ServerRail from './ServerRail.svelte';

  /** `alone`: nothing is open to show beside it, so a narrow window gives it the whole screen. */
  let { alone = false, children }: { alone?: boolean; children: Snippet } = $props();

  const pinned = $derived(!!$appearance?.sideMenuPinned);
  const shown = $derived(navFits.current || alone || drawers.nav);

  // dragging the edge changes the width of the channel list
  let panel = $state<HTMLDivElement>();
  let width = $state<number>();

  function resize(e: PointerEvent) {
    const grip = e.currentTarget as HTMLElement;
    const from = { x: e.clientX, width: panel?.offsetWidth ?? 0 };
    grip.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) =>
      (width = Math.min(Math.max(from.width + m.clientX - from.x, 180), 420));
    grip.addEventListener('pointermove', move);
    grip.addEventListener(
      'lostpointercapture',
      () => grip.removeEventListener('pointermove', move),
      { once: true },
    );
  }
</script>

<!-- whoever opens something from here by keyboard stays here -->
<aside
  bind:this={$sidemenu}
  {@attach takesFocus(!navFits.current && !alone, shown)}
  id="nav"
  data-sveltekit-reset="false"
  class={['nav', { slides: !navFits.current && !alone, alone: !navFits.current && alone }]}
  data-open={shown}
  inert={!shown}
  aria-label="Servers and channels"
>
  <ServerRail />
  {#if pinned || !navFits.current}
    <div
      bind:this={panel}
      class="panel"
      style:width={navFits.current && width ? `${width}px` : undefined}
    >
      {@render children()}
      <div class="account">
        <AccountMenu />
        <button
          type="button"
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
    </div>
    {#if navFits.current}
      <div role="separator" aria-orientation="vertical" class="grip" onpointerdown={resize}></div>
    {/if}
  {/if}
</aside>
{#if !navFits.current && !alone && drawers.nav}
  <button
    type="button"
    class="scrim"
    aria-label="Close servers and channels"
    onclick={() => (drawers.nav = false)}
  ></button>
{/if}

<style>
  .nav {
    position: relative;
    z-index: 40;
    flex: none;
    display: flex;
    height: 100%;
    user-select: none;
  }
  .panel {
    display: flex;
    flex: none;
    flex-direction: column;
    width: var(--rail-w);
    min-width: 0;
    background: var(--higher-color);
    border-right: 1px solid var(--rule);
  }
  .nav.slides {
    position: fixed;
    inset: 0 auto 0 0;
    height: var(--app-h, 100dvh);
    width: min(340px, calc(100dvw - 48px));
    transition:
      transform 0.28s var(--ease-out),
      visibility 0.28s;
  }
  .nav.slides[data-open='false'] {
    transform: translateX(-100%);
  }
  .nav.alone {
    width: 100%;
  }
  .nav.slides .panel,
  .nav.alone .panel {
    flex: 1;
    width: auto;
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 39;
    background: rgb(0 0 0 / 0.5);
    border: 0;
    animation: enter 0.18s var(--ease-out);
    --tw-enter-opacity: 0;
  }
  .grip {
    position: absolute;
    inset: 0 -4px 0 auto;
    width: 8px;
    cursor: ew-resize;
    touch-action: none;
    transition: background-color 0.12s var(--ease-out);
  }
  .grip:hover,
  .grip:active {
    background: color-mix(in oklab, var(--accent) 45%, transparent);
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
  .rail-btn {
    flex: none;
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    background: none;
    border: 0;
    border-radius: var(--radius);
    color: var(--muted);
  }
  .rail-btn:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
</style>
