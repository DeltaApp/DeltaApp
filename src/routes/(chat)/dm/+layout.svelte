<script lang="ts">
  import { page } from '$app/state';

  let { children } = $props();
</script>

<!-- a new page for every conversation, so nothing of the last one can show up in the next -->
{#key page.params.channelId}
  {@render children()}
{/key}
