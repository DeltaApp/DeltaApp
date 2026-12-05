<script lang="ts">
  import { onMount } from 'svelte';

  let container: HTMLElement;

  onMount(() => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/@scalar/api-reference';
    script.onload = () => {
      (window as any).Scalar.createApiReference(container, {
        url: 'https://raw.githubusercontent.com/DeltaApp/DeltaGO/refs/heads/feat/claude-test-rewrite/openapi.yaml',
        theme: 'mars',
        telemetry: false,
        showToolbar: 'never',
      });
    };
    document.head.appendChild(script);

    return () => script.remove();
  });
</script>

<div bind:this={container}></div>
