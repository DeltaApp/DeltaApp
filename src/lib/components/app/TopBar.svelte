<script module lang="ts">
  // every chat has its own bar: ask for an update once, not at every one that opens
  let updateAvailable = $state<boolean>();
  let updating = $state(false);
  let updateFailed = $state(false);
</script>

<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { Download, Menu, PanelLeft, Wrench } from '@lucide/svelte';
  import { devtools } from '$lib/devtools.svelte';
  import { drawers, navFits, toggleNav } from '$lib/drawers.svelte';
  import { checkForUpdate, update } from '$lib/native/update';
  import { appearance, connected, heights } from '$lib/store.svelte';
  import Dialog from './Dialog.svelte';

  /** The bar above every chat. `children`: what is open. `actions`: buttons at the right end. */
  let { children, actions }: { children?: Snippet; actions?: Snippet } = $props();

  const navShown = $derived(navFits.current ? !!$appearance?.sideMenuPinned : drawers.nav);

  onMount(async () => {
    // TODO: check if update is REQUIRED and if so just download/install it
    if (updateAvailable === undefined) updateAvailable = await checkForUpdate();
  });

  async function updateAndDownload() {
    if (updating) return;
    updating = true;
    await update().catch(() => (updateFailed = true));
    updating = false;
  }
</script>

<header bind:offsetHeight={heights[0]} class="topbar">
  <button
    type="button"
    class="icon-btn"
    title={navShown ? 'Hide channels' : 'Show channels'}
    aria-label={navShown ? 'Hide channels' : 'Show channels'}
    aria-controls="nav"
    aria-expanded={navShown}
    onclick={toggleNav}
  >
    {#if navFits.current}<PanelLeft size={20} aria-hidden="true" />{:else}<Menu
        size={20}
        aria-hidden="true"
      />{/if}
  </button>
  <div class="open">{@render children?.()}</div>
  {#if $connected === false}
    <!-- ConnectionBanner reads it out -->
    <span class="offline">Offline</span>
  {/if}
  {#if updateAvailable}
    <button
      type="button"
      class="update"
      title="Download and install the update"
      aria-disabled={updating}
      onclick={updateAndDownload}
    >
      <Download size={16} aria-hidden="true" />
      <span aria-live="polite">{updating ? 'Updating…' : 'Update'}</span>
    </button>
  {/if}
  {@render actions?.()}
  {#if $appearance?.devTools}
    <button
      type="button"
      class="icon-btn"
      title="Developer tools"
      aria-label="Developer tools"
      aria-pressed={devtools.open}
      onclick={() => (devtools.open ? devtools.close() : (devtools.open = true))}
    >
      <Wrench size={20} aria-hidden="true" />
    </button>
  {/if}
</header>
{#if updateFailed}
  <Dialog title="The update could not be installed" onclose={() => (updateFailed = false)}>
    {#snippet children(close)}
      <p>Try again later.</p>
      <div class="acts"><button type="button" class="plain" onclick={close}>Close</button></div>
    {/snippet}
  </Dialog>
{/if}

<style>
  .topbar {
    position: relative;
    z-index: 1;
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: var(--bar-h);
    padding: 0 8px;
    background: var(--higher-color);
    border-bottom: 1px solid var(--rule);
  }
  .open {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .topbar :global(.icon-btn) {
    flex: none;
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    background: none;
    border: 0;
    border-radius: var(--radius);
    color: var(--muted);
    transition:
      background-color 0.12s var(--ease-out),
      color 0.12s var(--ease-out);
  }
  .topbar :global(.icon-btn:hover),
  .topbar :global(.icon-btn[aria-pressed='true']) {
    background: var(--background-hover);
    color: var(--text-color);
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
  .update[aria-disabled='true'] {
    opacity: 0.6;
    cursor: progress;
  }
</style>
