<script lang="ts">
  import { onMount } from 'svelte';
  import DaySeparator from './DaySeparator.svelte';

  /** Stands above the first unread message. `onsight` hears whether it is in view, and if not, whether it is above it. */
  let { onsight }: { onsight: (inView: boolean, isAbove: boolean) => void } = $props();

  let line = $state<HTMLDivElement>();
  onMount(() => {
    const sight = new IntersectionObserver(
      (all) => {
        const { isIntersecting, boundingClientRect, rootBounds } = all.at(-1)!;
        onsight(isIntersecting, boundingClientRect.top < rootBounds!.top);
      },
      { root: line!.closest('.log') },
    );
    sight.observe(line!);
    return () => sight.disconnect();
  });
</script>

<div bind:this={line} id="new-messages"><DaySeparator label="New messages" fresh /></div>
