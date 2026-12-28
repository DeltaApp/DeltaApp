<script lang="ts">
  import { plainName, splitName } from '$lib/address';

  /** What somebody is called. Behind the name of people from other servers stands their server, which stays in sight however long the name is. */
  let { user }: { user: { username: string; domain?: string } } = $props();

  const who = $derived(splitName(user));
  const name = $derived(plainName(who.name));
</script>

{#if who.domain}
  <span class="sr-only">{name}@{who.domain}</span><span
    class="remote"
    aria-hidden="true"
    title={`${name}@${who.domain}`}
    ><span class="part">{name}</span><span class="home">@</span><span class="home domain"
      ><bdi dir="ltr">{who.domain}</bdi></span
    ></span
  >
{:else}{user.username}{/if}

<style>
  .remote {
    display: inline-flex;
    max-width: 100%;
    vertical-align: bottom;
    white-space: nowrap;
  }
  .part {
    flex: 0 1000 auto;
    min-width: 2.5ch;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .home {
    flex: none;
    color: var(--muted);
    font-weight: 400;
  }
  /* cut off at its beginning: its end says who owns it */
  .domain {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    direction: rtl;
  }
</style>
