<script lang="ts">
  import '../app.scss';
  import 'virtual:uno.css';
  import { onMount } from 'svelte';
  import { listen } from '@tauri-apps/api/event';
  import { goto } from '$app/navigation';
  import { appearance, theme } from '$lib/store.svelte';
  import { NSFWClient } from '$lib/api/nsfw/nsfw.client';
  import '@fontsource-variable/public-sans';
  import { isTauri } from '@tauri-apps/api/core';
  import { loadServerInfo } from '$lib/api/server';

  let { children } = $props();
  let mounted = $state(false);

  onMount(async () => {
    mounted = true;
    // what the configured server says about itself (name, GIF search); defaults when it says nothing
    loadServerInfo();
    // load nsfw client
    new NSFWClient();

    theme.set(
      localStorage.getItem('theme') ||
        ((window.matchMedia(`(prefers-color-scheme: dark)`).matches ? 'dark' : 'light') as any),
    );
    theme.subscribe((value) => {
      if (!value) return;
      localStorage.setItem('theme', value);

      // toggle the "dark" class
      document.body.classList.toggle('dark', value === 'dark');
      // toggle the "light" class
      document.body.classList.toggle('light', value === 'light');
    });

    // appearance settings
    const settings: IAppearance = JSON.parse(localStorage.getItem('appearance') || '{}');
    // desktop-width windows open with the channel rail pinned; an explicit unpin is respected
    if (settings.sideMenuPinned === undefined && window.innerWidth >= 760)
      settings.sideMenuPinned = true;
    appearance.set(settings);

    appearance.subscribe((settings) => {
      if (!settings) return;
      const str = JSON.stringify(settings);
      localStorage.setItem('appearance', str);

      // load the custom CSS if it exists
      if (settings.css) {
        Object.entries(settings.css).forEach(([key, value]) => {
          document.documentElement.style.setProperty(key, value);
        });
      }
    });

    if (isTauri()) {
      // handle deep links
      await listen('deep-link://new-url', (event) => {
        const url = event.payload as string;
        handleDeepLink(url);
      });

      // cold start handling
      if (['deltaapp.net', 'tauri.localhost'].includes(window.location.origin)) {
        handleDeepLink(window.location.href);
      }
    }
  });

  function handleDeepLink(url: string) {
    try {
      const { pathname, search } = new URL(url);
      // handle the deep link based on the path and search parameters
      goto(pathname + search);
    } catch (error) {
      console.error('Failed to handle deep link:', error);
    }
  }
</script>

<div
  class="shell"
  style={!mounted || !$appearance?.sideMenuPinned
    ? 'justify-content: center; align-items: center;'
    : ''}
>
  {#if !mounted}
    <div class="boot" role="status" aria-live="polite">
      <span class="boot-ring" aria-hidden="true"></span>
      <span>Loading Delta</span>
    </div>
  {:else}
    {@render children()}
  {/if}
</div>

<style>
  .shell {
    width: 100%;
    display: flex;
    flex-direction: column;
    min-height: 100dvh;
  }
  .boot {
    display: flex;
    align-items: center;
    gap: 12px;
    color: var(--muted);
    font-size: var(--fs-ui);
  }
  .boot-ring {
    width: 18px;
    height: 18px;
    border: 2px solid var(--rule);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.9s linear infinite;
  }
</style>
