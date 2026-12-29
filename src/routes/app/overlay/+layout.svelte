<script lang="ts">
  import type { LayoutProps } from './$types';

  let { children }: LayoutProps = $props();
</script>

<main class="overlay">
  {@render children()}
</main>

<style>
  :global(:root:has(.overlay)) {
    --background-color: transparent;
  }
  .overlay {
    display: flex;
    flex-direction: column;
    justify-content: center;
    width: 100%;
    height: 100dvh;
    overflow: hidden;
    user-select: none;
    background: #14151a;
    color: #ecebe6;
    border: 1px solid #ff6b1a;
    opacity: 0.94;
    transition:
      background-color 0.2s ease,
      opacity 0.2s ease;
  }
  .overlay:hover {
    background: #1c1e24;
    opacity: 1;
  }
</style>
