<script lang="ts">
  import 'virtual:uno.css';
  import functions from '$lib/api/tauri';
  import { appearance, connected, heights, membersmenu, sidemenu } from '$lib/store.svelte';
  import { onDestroy, onMount } from 'svelte';
  import { Download, Hash, Menu, UsersRound } from '@lucide/svelte';
  import type { IChannel, IGuild } from '$lib/types/delta';

  const {
    channel,
    guild,
  }: {
    channel: Pick<IChannel, 'id' | 'name' | 'type'>;
    guild: Pick<IGuild, 'id' | 'name' | 'members' | 'ownerId' | 'icon'>;
    channels: Pick<IChannel, 'id' | 'name' | 'type'>[];
  } = $props();

  let updateAvailable = $state<boolean>();

  // when the channel rail is pinned it sits over the left edge, so the bar content clears it
  const padLeft = $derived(($appearance?.sideMenuPinned && $sidemenu?.clientWidth) || 0);

  onMount(async () => {
    // mostly a check for development, but who knows if it'll be useful in the future for prod
    registerEvents();

    // TODO: check if update is REQUIRED and if so just download/install it
    if (updateAvailable === undefined) updateAvailable = await functions.checkForUpdate();
  });

  async function updateAndDownload() {
    updateAvailable = false;
    alert('Downloading update...');
    functions.update();
  }

  onDestroy(destroyEvents);

  // events
  function registerEvents() {
    document.addEventListener('click', CloseMenu);
    document.addEventListener('auxclick', CloseMenu);
    // swipers and related logic
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('touchmove', handlePointerMove, { passive: false });
    document.addEventListener('touchend', handlePointerUp);
  }

  function destroyEvents() {
    document.removeEventListener('click', CloseMenu);
    document.removeEventListener('auxclick', CloseMenu);
    document.removeEventListener('touchstart', handlePointerDown);
    document.removeEventListener('touchmove', handlePointerMove);
    document.removeEventListener('touchend', handlePointerUp);
  }

  // function for closing the menu and its logic/exceptions
  function CloseMenu(e: Event) {
    const target = e.target as HTMLElement;
    if (
      !($sidemenu && $membersmenu) ||
      // for sidemenu channels
      ($sidemenu.contains(target) && target.tagName !== 'A') ||
      target.role === 'separator'
    )
      return;
    if (target.ariaLabel !== 'sidemenu-button' && !$appearance?.sideMenuPinned)
      $sidemenu.dataset.open = 'false';
    if (target.ariaLabel !== 'membersmenu-button') $membersmenu.dataset.open = 'false';
  }

  /// Menu Swiping Logic
  /* x, y, timestamp */
  let start = [0, 0, 0];
  let current = [0, 0];
  let firstPos = [0, 0];
  let isSwiping = false;
  let menu: HTMLElement | undefined;

  function handlePointerDown(event: TouchEvent) {
    if (!$sidemenu || !$membersmenu) return;
    start = [event.changedTouches[0].clientX, event.changedTouches[0].clientY, Date.now()];
    firstPos[0] = $sidemenu.getBoundingClientRect().left;
    firstPos[1] = $membersmenu.getBoundingClientRect().left;
    isSwiping = true;
  }

  function handlePointerMove(event: TouchEvent) {
    if (!isSwiping || !$sidemenu || !$membersmenu) return;
    current = [event.changedTouches[0].clientX, event.changedTouches[0].clientY];

    const deltaX = current[0] - start[0];
    const deltaY = current[1] - start[1];

    // If vertical movement is greater, ignore the move
    if (Math.abs(deltaY) > Math.abs(deltaX)) {
      $sidemenu.style.transform = '';
      $membersmenu.style.transform = '';
      return (isSwiping = false);
    } else event.preventDefault();

    [$sidemenu, $membersmenu].map((CurrentMenu, i, arr) => {
      // if the other menu is opened, ignore the swipe
      if (arr[(i + 1) % arr.length].dataset.open === 'true') return;
      if (CurrentMenu.ariaLabel === 'sidemenu' && $appearance?.sideMenuPinned) return;

      let newX = firstPos[i] + deltaX;

      // if swipe is beyond the item width, return to default
      if (
        Math.abs(newX) >= CurrentMenu.clientWidth ||
        (i === 0 && newX >= 0) ||
        (i === 1 && newX <= 0)
      )
        return (CurrentMenu.style.transform = '');

      CurrentMenu.style.transitionDuration = '0ms';

      CurrentMenu.style.transform = 'translateX(' + newX + 'px)';

      menu = CurrentMenu;
    });
  }

  function handlePointerUp(event: TouchEvent) {
    if (!isSwiping || !menu) return;
    isSwiping = false;
    const end = event.changedTouches[0].clientX;
    const timelimit = 300;
    let diff = end - start[0];

    menu.style.transitionDuration = '';
    menu.style.transform = '';

    // check if the menu is the sidemenu & if it is pinned
    if (menu.ariaLabel === 'sidemenu' && $appearance?.sideMenuPinned) return;

    let bounding = Math.abs(
      menu.ariaLabel === 'membersmenu'
        ? menu.getBoundingClientRect().left
        : menu.getBoundingClientRect().right,
    );

    const isOpened = menu.dataset.open === 'true';

    let clientWidth = menu.clientWidth;

    // members menu is on the right side, so we need to invert the diff
    if (menu.ariaLabel === 'membersmenu') {
      diff = -diff;
      clientWidth = -clientWidth;
      bounding = -bounding;
    }

    //? Comments here reference the logic of the sidemenu only
    // not opened & from left to right
    if (!isOpened && diff > 0) {
      // if its dragged beyond the middle of the screen
      if (bounding >= clientWidth / 2 || Date.now() - start[2] <= timelimit) {
        return (menu.dataset.open = 'true');
      } else {
        return (menu.dataset.open = 'false');
      }
    } else if (isOpened && diff < 0) {
      // if its dragged beyond the middle of the screen
      if (bounding <= clientWidth / 2 || Date.now() - start[2] <= timelimit) {
        return (menu.dataset.open = 'false');
      } else {
        return (menu.dataset.open = 'true');
      }
    } else {
      return (menu.dataset.open = isOpened ? 'true' : 'false');
    }
  }
</script>

<header bind:clientHeight={heights[0]} class="topbar" style="padding-left: calc({padLeft}px + 8px)">
  <button
    aria-label="sidemenu-button"
    title="Toggle channels"
    class="icon-btn grid"
    class:hidden={$sidemenu?.dataset.open === 'true'}
    onclick={() => {
      if ($sidemenu) $sidemenu.dataset.open = $sidemenu.dataset.open === 'true' ? 'false' : 'true';
    }}
  >
    <Menu size={20} style="pointer-events: none" />
  </button>
  <h1 class="crumb {$sidemenu?.dataset.open === 'true' ? 'pl-2' : ''}">
    <Hash size={16} aria-hidden="true" />
    <span class="channel">{channel.name}</span>
    <span class="guild">{guild.name}</span>
  </h1>
  {#if $connected === false}
    <span class="offline" role="status">Offline</span>
  {/if}
  {#if updateAvailable}
    <button class="update" title="Download and install the update" onclick={updateAndDownload}>
      <Download size={16} aria-hidden="true" />
      <span>Update</span>
    </button>
  {/if}
  <button
    aria-label="membersmenu-button"
    title="Show members"
    class="icon-btn"
    onclick={() => {
      if ($membersmenu)
        $membersmenu.dataset.open = $membersmenu.dataset.open === 'true' ? 'false' : 'true';
    }}
  >
    <UsersRound size={20} style="pointer-events: none" />
  </button>
</header>

<style>
  .topbar {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: var(--bar-h);
    padding-right: 8px;
    background: var(--higher-color);
    border-bottom: 1px solid var(--rule);
  }
  .crumb {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: var(--fs-body);
    font-weight: 400;
    color: var(--muted);
    white-space: nowrap;
  }
  .crumb :global(svg) {
    flex: none;
    color: var(--accent-text);
  }
  .channel {
    color: var(--text-color);
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .guild {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .guild::before {
    content: '/';
    margin-right: 6px;
    color: var(--rule);
  }
  .icon-btn {
    flex: none;
    place-items: center;
    width: 40px;
    height: 40px;
    background: none;
    border: 1px solid transparent;
    border-radius: var(--radius);
    color: var(--text-color);
    transition: background-color 0.12s var(--ease-out);
  }
  .icon-btn:hover {
    background: var(--background-hover);
  }
  .offline {
    flex: none;
    padding: 0 6px;
    border: 1px solid var(--danger);
    border-radius: var(--radius-sm);
    color: var(--danger);
    font-size: var(--fs-label);
    font-weight: 700;
    letter-spacing: 0.06em;
    line-height: 20px;
    text-transform: uppercase;
  }
  .update {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 10px;
    background: var(--accent);
    color: var(--accent-ink);
    border: 0;
    border-radius: var(--radius);
    font-size: var(--fs-label);
    font-weight: 700;
  }
  @media (max-width: 440px) {
    .guild {
      display: none;
    }
  }
</style>
