<script lang="ts">
  import { connected } from '$lib/store.svelte';
  import { onMount } from 'svelte';

  let online = $state(true);
  let late = $state(false); // wait a moment so a quick reconnect does not flash a banner
  let timer: ReturnType<typeof setTimeout> | undefined;

  onMount(() => {
    online = navigator.onLine;
    const up = () => (online = true);
    const down = () => (online = false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      clearTimeout(timer);
    };
  });

  const down = $derived(!online || $connected === false);

  $effect(() => {
    clearTimeout(timer);
    if (down) timer = setTimeout(() => (late = true), 2500);
    else late = false;
  });
</script>

{#if down && late}
  <div class="banner" role="status">
    {online ? 'Connection lost. Reconnecting…' : "You're offline. Waiting for a connection…"}
  </div>
{/if}

<style>
  .banner {
    text-align: center;
    padding: 6px 14px;
    background: var(--higher-color);
    border: 1px solid var(--danger);
    border-radius: var(--radius-lg);
    color: var(--text-color);
    font-size: var(--fs-ui);
    box-shadow: 0 6px 18px rgb(0 0 0 / 0.25);
    animation: enter 0.18s var(--ease-out);
    --tw-enter-translate-y: -6px;
  }
</style>
