<script lang="ts">
  import { pictures } from './pictures';
  import type { GameId } from './types';

  let { id, lit = false }: { id: GameId; lit?: boolean } = $props();
</script>

<div class={['picture', { lit }]} style:background-image={pictures[id]}></div>

<style>
  .picture {
    aspect-ratio: 16 / 9;
    background: var(--g-panel) center / cover no-repeat;
    border: 1px solid var(--g-line);
    border-radius: var(--radius);
  }
  .lit {
    border-color: var(--g-accent);
  }
</style>
