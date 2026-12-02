<script lang="ts">
  import { announcement } from '$lib/a11y';
</script>

<!-- polite, atomic: what announce() says is read out without moving focus -->
<div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{$announcement}</div>
