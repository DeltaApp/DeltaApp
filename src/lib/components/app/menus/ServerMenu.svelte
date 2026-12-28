<script lang="ts">
  import {
    Ban,
    CheckCheck,
    ChevronDown,
    ClipboardPen,
    Globe,
    Link,
    LogOut,
    Pencil,
    Trash2,
  } from '@lucide/svelte';
  import { addressOf, inviteLink } from '$lib/address';
  import { home } from '$lib/api/federation';
  import { leaveGuild } from '$lib/api/guilds';
  import { webAddress } from '$lib/api/host';
  import { markRead, unread } from '$lib/api/unread';
  import { currentUser } from '$lib/store.svelte';
  import type { IChannel, IGuild } from '$lib/types/delta';
  import BlockedPeople from '../guild/BlockedPeople.svelte';
  import DeleteServer from '../guild/DeleteServer.svelte';
  import EditServer from '../guild/EditServer.svelte';

  let { guild, channels }: { guild: IGuild; channels: Pick<IChannel, 'id'>[] } = $props();

  let root = $state<HTMLDivElement>();
  let trigger = $state<HTMLButtonElement>();
  let dialog = $state<HTMLDialogElement>();
  let open = $state(false);
  let copied = $state<{ what: 'id' | 'link'; text: string }>();
  let notMarked = $state(false);
  let leaving = $state(false);
  let error = $state('');
  /** the dialog of the owner that is open */
  let owner = $state<'edit' | 'blocked' | 'delete'>();

  const items = () => [...(root?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
  $effect(() => {
    if (open) items()[0]?.focus();
  });

  let closing: ReturnType<typeof setTimeout> | undefined;
  function shut() {
    clearTimeout(closing);
    open = false;
    copied = undefined;
    notMarked = false;
  }

  function hide() {
    shut();
    trigger?.focus();
  }

  function ask(what: typeof owner) {
    hide(); // the focus goes back to the button, and there again when the dialog closes
    owner = what;
  }

  function onkeydown(e: KeyboardEvent) {
    if (!open) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      return hide();
    }
    if (e.key === 'Tab') shut(); // the focus goes on from here
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  }

  /** what people on other servers need to join, when they can */
  const address = $derived(
    (guild.domain || guild.federated) && $home?.connected
      ? addressOf(guild, $home.domain)
      : undefined,
  );

  async function copy(what: 'id' | 'link', text: string) {
    try {
      await navigator.clipboard.writeText(text);
      if (!open) return;
      copied = { what, text: 'Copied' };
      clearTimeout(closing);
      closing = setTimeout(hide, 900);
    } catch {
      if (open) copied = { what, text: `Could not copy. It is ${text}` };
    }
  }

  async function read() {
    const marked = await markRead(channels.map(({ id }) => ({ id, guildId: guild.id })));
    if (!open) return; // closed by hand meanwhile, the focus is somewhere else
    if (marked) hide();
    else notMarked = true;
  }

  async function leave(e: SubmitEvent) {
    e.preventDefault();
    if (leaving) return;
    leaving = true;
    error = '';
    const result = await leaveGuild(guild.id);
    leaving = false;
    if (!result.ok) {
      error = result.message;
      return;
    }
    dialog?.close(); // the layout leads away
  }
</script>

<svelte:window
  onpointerdown={(e) => {
    if (open && !root?.contains(e.target as Node)) shut();
  }}
/>

<div bind:this={root} class="panel-head" role="presentation" {onkeydown}>
  <button
    bind:this={trigger}
    type="button"
    class="title"
    aria-haspopup="menu"
    aria-expanded={open}
    onclick={() => (open ? shut() : (open = true))}
  >
    <span class="names">
      <h2>{guild.name}</h2>
      {#if guild.domain}
        <span class="from" title={guild.domain}
          ><Globe size={12} aria-hidden="true" /> <span class="sr-only">On</span>
          <span class="domain"><bdi dir="ltr">{guild.domain}</bdi></span></span
        >
      {/if}
    </span>
    <ChevronDown size={18} aria-hidden="true" />
  </button>
  {#if open}
    <div class="menu" role="menu" aria-label={guild.name}>
      {#if channels.some((c) => $unread[c.id])}
        <button type="button" role="menuitem" class="item" onclick={read}>
          <CheckCheck size={16} aria-hidden="true" />
          <span aria-live="polite">{notMarked ? 'Not all marked. Try again' : 'Mark as read'}</span>
        </button>
      {/if}
      <button
        type="button"
        role="menuitem"
        class="item"
        onclick={() => copy('id', address ?? guild.id)}
      >
        <ClipboardPen size={16} aria-hidden="true" />
        <span aria-live="polite"
          >{copied?.what === 'id'
            ? copied.text
            : address
              ? 'Copy server address'
              : 'Copy server ID'}</span
        >
      </button>
      {#if address}
        <button
          type="button"
          role="menuitem"
          class="item"
          onclick={() => copy('link', inviteLink(webAddress(), address))}
        >
          <Link size={16} aria-hidden="true" />
          <span aria-live="polite"
            >{copied?.what === 'link' ? copied.text : 'Copy invite link'}</span
          >
        </button>
      {/if}
      <!-- the server refuses to let its owner leave -->
      {#if guild.ownerId === $currentUser.id}
        <button type="button" role="menuitem" class="item" onclick={() => ask('edit')}>
          <Pencil size={16} aria-hidden="true" />
          <span>Edit server</span>
        </button>
        <button type="button" role="menuitem" class="item" onclick={() => ask('blocked')}>
          <Ban size={16} aria-hidden="true" />
          <span>Blocked people</span>
        </button>
        <button type="button" role="menuitem" class="item danger" onclick={() => ask('delete')}>
          <Trash2 size={16} aria-hidden="true" />
          <span>Delete server</span>
        </button>
      {:else}
        <button
          type="button"
          role="menuitem"
          class="item danger"
          onclick={() => {
            shut();
            error = '';
            dialog?.showModal();
          }}
        >
          <LogOut size={16} aria-hidden="true" />
          <span>Leave server</span>
        </button>
      {/if}
    </div>
  {/if}
</div>

<dialog bind:this={dialog} aria-labelledby="leave-server">
  <form onsubmit={leave}>
    <h2 id="leave-server">Leave {guild.name}?</h2>
    <p>
      You stop getting its messages. To come back you need its {guild.domain
        ? 'address'
        : 'server ID'}.
    </p>
    {#if error}<p class="form-error" role="alert">{error}</p>{/if}
    <div class="acts">
      <button type="button" class="stay" onclick={() => dialog?.close()}>Stay</button>
      <button type="submit" class="go" aria-disabled={leaving}
        >{leaving ? 'Leaving…' : 'Leave server'}</button
      >
    </div>
  </form>
</dialog>

{#if owner === 'edit'}
  <EditServer {guild} onclose={() => (owner = undefined)} />
{:else if owner === 'blocked'}
  <BlockedPeople {guild} onclose={() => (owner = undefined)} />
{:else if owner === 'delete'}
  <DeleteServer {guild} onclose={() => (owner = undefined)} />
{/if}

<style>
  .panel-head {
    position: relative;
    flex: none;
    height: var(--bar-h);
    border-bottom: 1px solid var(--rule);
  }
  .title {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: 100%;
    padding: 0 12px 0 16px;
    background: none;
    border: 0;
    text-align: left;
  }
  .title:hover,
  .title[aria-expanded='true'] {
    background: var(--background-hover);
  }
  .title:focus-visible {
    outline-offset: -2px;
  }
  .names {
    flex: 1;
    min-width: 0;
  }
  .from {
    display: flex;
    align-items: center;
    gap: 4px;
    color: var(--muted);
    font-size: var(--fs-label);
    line-height: 16px;
  }
  /* cut off at its beginning: its end says who owns it */
  .domain {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    direction: rtl;
  }
  .title h2 {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--fs-body);
    font-weight: 800;
    letter-spacing: 0.01em;
  }
  .title :global(svg) {
    flex: none;
    color: var(--muted);
  }
  .menu {
    position: absolute;
    top: calc(100% + 6px);
    left: 8px;
    right: 8px;
    z-index: 5;
    padding: 4px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.3);
    animation: enter 0.12s var(--ease-out);
    --tw-enter-opacity: 0.6;
    --tw-enter-translate-y: -4px;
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
    font-size: var(--fs-ui);
    text-align: left;
  }
  .item :global(svg) {
    flex: none;
  }
  .item span {
    min-width: 0;
    overflow-wrap: anywhere;
    user-select: text; /* an address that could not be copied is copied by hand */
  }
  .item:hover,
  .item:focus-visible {
    background: var(--background-hover);
  }
  .item.danger {
    color: var(--danger);
  }
  dialog {
    width: min(400px, calc(100vw - 32px));
    padding: 20px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius-lg);
    box-shadow: 0 12px 32px rgb(0 0 0 / 0.32);
    color: var(--text-color);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  dialog h2 {
    margin: 0 0 8px;
    font-size: var(--fs-h2);
    overflow-wrap: anywhere;
  }
  dialog p:not(.form-error) {
    margin: 0 0 16px;
    color: var(--muted);
  }
  .acts {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .acts button {
    min-height: 40px;
    padding: 0 16px;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    background: none;
    font-weight: 600;
  }
  .acts .go {
    background: var(--danger-fill);
    border-color: var(--danger-fill);
    color: white;
  }
  .acts button:hover:not([aria-disabled='true']) {
    filter: brightness(1.1);
  }
  .acts button[aria-disabled='true'] {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
