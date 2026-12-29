<script lang="ts">
  import { currentUser } from '$lib/store.svelte';
  import { signOut } from '$lib/api/session';
  import UserAvatar from '../UserAvatar.svelte';
  import { goto } from '$app/navigation';
  import { ChevronUp, Gamepad2, Heart, LogOut, ScanEye, Settings } from '@lucide/svelte';
  import { tick } from 'svelte';

  let root = $state<HTMLDivElement>();
  let trigger = $state<HTMLButtonElement>();
  let open = $state(false);
  let leaving = $state(false);

  async function show() {
    open = true;
    await tick();
    root?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
  }

  function hide(refocus = true) {
    open = false;
    if (refocus) trigger?.focus();
  }

  function go(path: string) {
    hide(false);
    goto(path);
  }

  function onkeydown(e: KeyboardEvent) {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      return hide();
    }
    if (e.key === 'Tab') return hide(false); // the focus goes on from here
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = [...(root?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }
  }

  $effect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root?.contains(e.target as Node)) hide(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  });
</script>

<div bind:this={root} class="account-menu" {onkeydown} role="presentation">
  <button
    bind:this={trigger}
    type="button"
    class="who"
    aria-haspopup="menu"
    aria-expanded={open}
    onclick={() => (open ? hide(false) : show())}
  >
    <UserAvatar author={$currentUser} size={28} />
    <span class="name">{$currentUser.username}</span>
    <ChevronUp size={16} class="chev" aria-hidden="true" />
  </button>

  {#if open}
    <div class="menu" role="menu" aria-label="Account">
      <p class="head">
        <strong>{$currentUser.username}</strong>
        <span>{$currentUser.handle}</span>
      </p>
      <button type="button" role="menuitem" class="item" onclick={() => go('/settings')}>
        <Settings size={16} />
        <span>Settings</span>
      </button>
      <button type="button" role="menuitem" class="item" onclick={() => go('/imgscan')}>
        <ScanEye size={16} />
        <span>Image scanner</span>
      </button>
      <button type="button" role="menuitem" class="item" onclick={() => go('/games')}>
        <Gamepad2 size={16} />
        <span>Games</span>
      </button>
      <button type="button" role="menuitem" class="item" onclick={() => go('/donate')}>
        <Heart size={16} />
        <span>Support Delta</span>
      </button>
      <hr class="sep" />
      <button
        type="button"
        role="menuitem"
        class="item danger"
        disabled={leaving}
        onclick={() => {
          leaving = true;
          // tells the server and wipes the tokens; the end of the session loads the sign-in page (+layout.svelte)
          signOut();
        }}
      >
        <LogOut size={16} />
        <span>{leaving ? 'Signing out…' : 'Sign out'}</span>
      </button>
    </div>
  {/if}
</div>

<style>
  .account-menu {
    position: relative;
    flex: 1;
    min-width: 0;
  }
  .who {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 40px;
    padding: 0 6px 0 4px;
    background: none;
    border: 0;
    border-radius: var(--radius);
    color: var(--text-color);
    text-align: left;
  }
  .who:hover,
  .who[aria-expanded='true'] {
    background: var(--background-hover);
  }
  .name {
    flex: 1;
    min-width: 0;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .who :global(.chev) {
    flex: none;
    color: var(--muted);
    transition: transform 0.14s var(--ease-out);
  }
  .who[aria-expanded='true'] :global(.chev) {
    transform: rotate(180deg);
  }
  .menu {
    position: absolute;
    left: 0;
    right: 0;
    bottom: calc(100% + 8px);
    z-index: 5;
    padding: 4px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.3);
    animation: enter 0.12s var(--ease-out);
    --tw-enter-opacity: 0.6;
    --tw-enter-translate-y: 4px;
  }
  .head {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 6px 10px 8px;
    border-bottom: 1px solid var(--rule);
    margin-bottom: 4px;
    min-width: 0;
  }
  .head strong,
  .head span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .head span {
    color: var(--muted);
    font-size: var(--fs-label);
  }
  .item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 36px;
    padding: 0 10px;
    background: none;
    border: 0;
    border-radius: var(--radius-sm);
    color: var(--text-color);
    font-size: var(--fs-ui);
    text-align: left;
  }
  .item:hover,
  .item:focus-visible {
    background: var(--background-hover);
  }
  .sep {
    height: 1px;
    margin: 4px 0;
    background: var(--rule);
    border: 0;
  }
  .item.danger {
    color: var(--danger);
  }
  .item:disabled {
    opacity: 0.6;
  }
  .item.danger:hover,
  .item.danger:focus-visible {
    background: color-mix(in oklab, var(--danger) 16%, var(--higher-color));
  }
</style>
