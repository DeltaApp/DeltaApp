<script lang="ts">
  import '../app.scss';
  import { hideBoot, needsSkeleton } from '$lib/boot';
  import { onMount } from 'svelte';
  import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link';
  import { goto } from '$app/navigation';
  import { appearance, theme } from '$lib/store.svelte';
  import '@fontsource-variable/public-sans';
  import { isTauri } from '@tauri-apps/api/core';
  import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
  import { navigating, page } from '$app/state';
  import AppSkeleton from '$lib/components/AppSkeleton.svelte';
  import ForeignLink from '$lib/components/ForeignLink.svelte';
  import { findKnown, getServer, loadServerInfo } from '$lib/api/host';
  import { showBadge } from '$lib/api/unread';
  import { deepLinkPath, deepLinkServer } from '$lib/links';
  import { applyAppearance, type IAppearance } from '$lib/appearance';
  import { get } from 'svelte/store';
  import { hasSession, onSessionEnd } from '$lib/api/session';
  import { playing } from '$lib/games/now.svelte';

  let { children } = $props();
  let mounted = $state(false);
  // first entry into the chat (sign-in or reload) waits on several requests; switches inside it do not
  const entering = $derived(
    !!navigating.to &&
      needsSkeleton(navigating.to.url.pathname) &&
      !needsSkeleton(page.url.pathname),
  );
  // pages that load nothing (settings, donate, terms...) render straight away, with no skeleton
  const skeleton = $derived((!mounted && needsSkeleton(page.url.pathname)) || entering);

  // the number on the app's icon outlives the page, and the page before may have been about another server. Here and not in
  // onMount, as the chat sets its own right after
  void showBadge(0);

  onMount(async () => {
    mounted = true;
    // The session ended (signed out here, refused by the server, or ended from the sessions list). The tokens are
    // already gone; a full load of the sign-in page also drops the socket and every per-user store in memory.
    onSessionEnd(() => location.assign('/'));
    // the in-place skeleton above is showing the same thing, so the early one can go
    hideBoot();
    // what the configured server says about itself (name, GIF search); defaults when it says nothing
    loadServerInfo();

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

    // the message overlay is a window of its own and must stay on its page
    if (isTauri() && !page.url.pathname.startsWith('/app/overlay')) {
      // a message it still shows is from the page before this one, maybe of another account or server
      WebviewWindow.getByLabel('message_overlay')
        .then((overlay) => overlay?.hide())
        .catch(() => {});
      await onOpenUrl(openDeepLink);
      // the link that started the app: only once, not again after every full load of the page
      if (!sessionStorage.getItem('started')) {
        sessionStorage.setItem('started', '1');
        openDeepLink((await getCurrent()) ?? []);
      }
    }
  });

  /** a link that is about another server */
  let foreign = $state<{ path: string; server: string }>();

  /** deltaapp://open/channels/... Any website can open these, so they only show things. */
  function openDeepLink([url]: string[]) {
    const path = url && deepLinkPath(url);
    const server = url && deepLinkServer(url);
    foreign = undefined;
    if (path && server && (findKnown(server) ?? server) !== getServer())
      return void (foreign = { path, server });
    // it refuses what is no page of the app: then the one that is open stays
    if (path) goto(path).catch(() => {});
  }
</script>

<!-- Back can bring a page back as it was: not one somebody has signed out of -->
<svelte:window onpageshow={(e) => e.persisted && !hasSession() && location.reload()} />

<div class="shell">
  {#if skeleton}
    <AppSkeleton />
  {:else}
    {@render children()}
  {/if}
</div>
{#if foreign}
  {#key foreign}<ForeignLink {...foreign} onclose={() => (foreign = undefined)} />{/key}
{/if}
{#if playing.id && playing.where === 'window'}
  {#await import('$lib/games/Floating.svelte') then { default: Floating }}
    <Floating />
  {/await}
{/if}

<style>
  .shell {
    width: 100%;
    display: flex;
    flex-direction: column;
    min-height: var(--app-h, 100dvh);
  }
</style>
