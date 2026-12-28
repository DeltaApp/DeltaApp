<script lang="ts">
  import { announce } from '$lib/a11y';
  import { MAX_MESSAGE } from '$lib/mentions';

  /** Under a message that is being written, once it gets near the longest one there can be. */
  let { length }: { length: number } = $props();

  const over = $derived(length - MAX_MESSAGE);
  const tooLong = $derived(over > 0);
  // said once, not with every letter
  let said = false;
  $effect(() => {
    if (tooLong !== said) announce(tooLong ? 'The message is too long' : 'The message fits again');
    said = tooLong;
  });
</script>

{#if tooLong}
  <span class="count over tnum">{over} {over === 1 ? 'character' : 'characters'} too many</span>
{:else if length >= MAX_MESSAGE * 0.9}
  <span class="count tnum" aria-label={`${length} of ${MAX_MESSAGE} characters`}
    >{length}/{MAX_MESSAGE}</span
  >
{/if}

<style>
  .count {
    display: block;
    padding: 0 12px 4px;
    color: var(--muted);
    font-size: var(--fs-label);
    text-align: right;
  }
  .over {
    color: var(--danger);
    font-weight: 700;
  }
</style>
