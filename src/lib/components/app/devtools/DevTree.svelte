<script lang="ts">
  import { untrack } from 'svelte';
  import DevTree from './DevTree.svelte';

  /** A value as a tree that folds. What is in a closed part is not drawn. */
  let { name, value, depth = 0 }: { name: string; value: unknown; depth?: number } = $props();

  let open = $state(untrack(() => depth < 2));
  const entries = $derived(value && typeof value === 'object' ? Object.entries(value) : undefined);
  const size = $derived(
    entries &&
      `${entries.length} ${Array.isArray(value) ? 'item' : 'key'}${entries.length === 1 ? '' : 's'}`,
  );
</script>

{#if entries}
  <details bind:open>
    <summary
      ><span class="key">{name}</span>: {Array.isArray(value) ? '[]' : '{}'}
      <small>{size}</small></summary
    >
    {#if open}
      <div class="inside">
        {#each entries as [key, inner] (key)}<DevTree
            name={key}
            value={inner}
            depth={depth + 1}
          />{/each}
      </div>
    {/if}
  </details>
{:else}
  <div class="leaf">
    <span class="key">{name}</span>:
    <span class={value === null ? 'null' : typeof value}
      >{JSON.stringify(value) ?? 'undefined'}</span
    >
  </div>
{/if}

<style>
  summary,
  .leaf {
    padding: 1px 0;
    overflow-wrap: anywhere;
  }
  summary {
    cursor: pointer;
  }
  .leaf {
    padding-left: 14px;
  }
  .inside {
    padding-left: 14px;
  }
  .key {
    color: var(--accent-text);
  }
  .number,
  .boolean {
    color: var(--link-color);
  }
  .null,
  .undefined,
  small {
    color: var(--muted);
  }
  small {
    font-size: inherit;
  }
</style>
