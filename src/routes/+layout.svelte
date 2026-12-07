<script lang="ts">
  import '../app.scss';
  import { hideBoot, needsSkeleton } from '$lib/boot';
  import { onMount } from 'svelte';
  import { listen } from '@tauri-apps/api/event';
  import { goto } from '$app/navigation';
  import { appearance, theme } from '$lib/store.svelte';
  import { NSFWClient } from '$lib/api/nsfw/nsfw.client';
  import '@fontsource-variable/public-sans';
  import { isTauri } from '@tauri-apps/api/core';
  import { navigating, page } from '$app/state';
  import AppSkeleton from '$lib/components/AppSkeleton.svelte';
  import { loadServerInfo } from '$lib/api/server';
  import { applyAppearance } from '$lib/appearance';
  import { get } from 'svelte/store';
  import { onSessionEnd } from '$lib/api/session';

  let { children } = $props();
  let mounted = $state(false);
  // first entry into the chat (sign-in or reload) waits on several requests; channel switches do not
  const entering = $derived(
    !!navigating.to?.url.pathname.startsWith('/channels') &&
      !page.url.pathname.startsWith('/channels'),
  );
  // pages that load nothing (settings, donate, terms...) render straight away, with no skeleton
  const skeleton = $derived((!mounted && needsSkeleton(page.url.pathname)) || entering);

  onMount(async () => {
    mounted = true;
    // The session ended (signed out here, refused by the server, or ended from the sessions list). The tokens are
    // already gone; a full load of the sign-in page also drops the socket and every per-user store in memory.
    onSessionEnd(() => location.assign('/'));
    // the in-place skeleton above is showing the same thing, so the early one can go
    hideBoot();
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
      // each theme has its own custom colours
      applyAppearance(get(appearance), value);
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

      const t = get(theme);
      if (t) applyAppearance(settings, t);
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

<div class="shell">
  {#if skeleton}
    <AppSkeleton />
  {:else}
    {@render children()}
  {/if}
</div>

<style>
  .shell {
    width: 100%;
    display: flex;
    flex-direction: column;
    min-height: var(--app-h, 100dvh);
  }
</style>
