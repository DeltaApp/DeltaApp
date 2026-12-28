<script lang="ts">
  import { ChevronsUp, X } from '@lucide/svelte';
  import { badge } from '$lib/api/unread';

  /** Over the top of a log: how many messages are new, and the way up to the first of them. */
  let { count, onjump, ondismiss }: { count: number; onjump: () => void; ondismiss: () => void } =
    $props();

  let bar = $state<HTMLDivElement>();
  /** The bar goes with the button that has the focus, which would send the keyboard back to the top of the page. */
  const intoLog = (act: () => void) => () => {
    bar?.parentElement?.querySelector<HTMLElement>('.log')?.focus({ preventScroll: true });
    act();
  };
</script>

<div class="news" bind:this={bar}>
  <button type="button" class="go" onclick={intoLog(onjump)}>
    <span>{badge(count)} new {count === 1 ? 'message' : 'messages'}</span>
    <span class="act">
      Jump to the first
      <ChevronsUp size={18} aria-hidden="true" />
    </span>
  </button>
  <button
    type="button"
    class="shut"
    title="Dismiss"
    aria-label="Dismiss"
    onclick={intoLog(ondismiss)}
  >
    <X size={18} aria-hidden="true" />
  </button>
</div>

<style>
  /* the bar that leads down, at the other end */
  .news {
    position: absolute;
    inset: 0 0 auto;
    display: flex;
    background: var(--higher-color);
    border-bottom: 1px solid var(--accent);
    font-size: var(--fs-ui);
    animation: enter 0.18s var(--ease-out);
    --tw-enter-translate-y: -8px;
    --tw-enter-opacity: 0;
  }
  button {
    min-height: 40px;
    background: none;
    border: 0;
  }
  button:hover {
    background: var(--background-hover);
  }
  button:focus-visible {
    outline-offset: -2px;
  }
  .go {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-width: 0;
    padding: 0 12px 0 16px;
  }
  .act {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--accent-text);
    font-weight: 700;
  }
  .shut {
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    padding: 0;
    color: var(--muted);
  }
  .shut:hover {
    color: var(--text-color);
  }
</style>
