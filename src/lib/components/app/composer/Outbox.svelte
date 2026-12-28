<script lang="ts">
  import { discardSend, editSend, retrySend } from '$lib/api/outbox';
  import { chatBox, outbox } from '$lib/store.svelte';
  import { LoaderCircle, TriangleAlert } from '@lucide/svelte';

  let { channelId }: { channelId: string } = $props();

  const items = $derived($outbox.filter((m) => m.channelId === channelId));
  /** pressed by keyboard, the button is gone now: go on in the message box */
  const refocus = (e: MouseEvent) => void (e.detail || $chatBox?.focus());
  const label = (m: (typeof items)[number]) =>
    m.content || (m.embeds?.length ? 'GIF or image' : '');
</script>

{#if items.length}
  <ul class="outbox" aria-label="Messages being sent">
    {#each items as item (item.id)}
      <li
        class={['item', { failed: item.status === 'failed' }]}
        role={item.status === 'failed' ? 'alert' : undefined}
      >
        {#if item.status === 'sending'}
          <LoaderCircle size={16} class="spin" aria-hidden="true" />
        {:else}
          <TriangleAlert size={16} aria-hidden="true" />
        {/if}
        <span class="text">{label(item)}</span>
        {#if item.status === 'sending'}
          <span class="state">Sending…</span>
        {:else}
          <span class="state">{item.error}</span>
          <span class="actions">
            {#if !item.gone}<button type="button" onclick={(e) => (retrySend(item.id), refocus(e))}
                >Retry</button
              >{/if}
            {#if item.content}<button
                type="button"
                onclick={() => (editSend(item.id), $chatBox?.focus())}>Edit</button
              >{/if}
            <button type="button" onclick={(e) => (discardSend(item.id), refocus(e))}
              >Discard</button
            >
          </span>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  .outbox {
    flex: 0 0 100%;
    min-width: 0;
    max-width: 100%;
    order: -1;
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 0 0 4px;
    padding: 0;
    list-style: none;
  }
  .item {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    min-width: 0;
    padding: 0 8px;
    color: var(--muted);
    font-size: var(--fs-ui);
    border-radius: var(--radius);
  }
  .item.failed {
    color: var(--danger);
    background: color-mix(in oklab, var(--danger) 12%, var(--higher-color));
    flex-wrap: wrap;
    padding-block: 4px;
  }
  .text {
    flex: 1 1 8rem;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-color);
  }
  .state {
    flex: 0 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    gap: 8px;
    flex: none;
    margin-left: auto;
  }
  button {
    min-height: 28px;
    padding: 0 10px;
    background: none;
    border: 1px solid currentColor;
    border-radius: var(--radius-sm);
    color: inherit;
    font-weight: 600;
  }
  button:hover {
    background: var(--background-hover);
  }
  .item :global(.spin) {
    animation: spin 1s linear infinite;
  }
</style>
