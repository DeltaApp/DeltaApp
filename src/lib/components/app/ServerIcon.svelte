<script lang="ts">
  import { initials } from '$lib/guilds';

  /** The picture of a server, or the first letters of its name. */
  let { name, icon }: { name: string; icon: string | null } = $props();

  /** the picture that did not load: another one gets its own chance */
  let broken = $state<string | null>(null);
</script>

{#if icon && icon !== broken}
  <img src={icon} alt="" width="44" height="44" draggable="false" onerror={() => (broken = icon)} />
{:else}
  <span aria-hidden="true">{initials(name)}</span>
{/if}

<style>
  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
</style>
