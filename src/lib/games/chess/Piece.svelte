<script lang="ts">
  import { spritePaths } from './pieces';
  import { sideOf, typeOf } from './rules';

  let { piece }: { piece: number } = $props();
</script>

<svg
  class={sideOf(piece) ? 'black' : 'white'}
  viewBox="0 0 16 16"
  shape-rendering="crispEdges"
  aria-hidden="true"
>
  {#each spritePaths(typeOf(piece)) as { shade, d } (shade)}
    <path class={shade} {d} />
  {/each}
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
  }
  .white {
    --line: #0d111b;
    --body: #ccd5e5;
    --light: #f6f8fc;
    --shade: #97a5bf;
    --dark: #2b3550;
  }
  /* its rim is what stands out from the board, and its eyes glow */
  .black {
    --line: #a3b4d1;
    --body: #1c2233;
    --light: #36415c;
    --shade: #10141f;
    --dark: #a9cbe0;
  }
  .line {
    fill: var(--line);
  }
  .body {
    fill: var(--body);
  }
  .light {
    fill: var(--light);
  }
  .shade {
    fill: var(--shade);
  }
  .dark {
    fill: var(--dark);
  }
</style>
