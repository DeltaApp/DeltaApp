<script lang="ts">
  import { Globe } from '@lucide/svelte';
  import { onDestroy } from 'svelte';
  import { previewGuild, type Preview, type Target } from '$lib/api/federation';
  import { joinGuild } from '$lib/api/guilds';
  import { openGuild } from '$lib/openGuild';
  import ServerIcon from '../ServerIcon.svelte';

  /** What an invite leads to, and the button that joins it: nobody joins by opening a link. */
  let {
    target,
    busy = $bindable(false),
    onjoined,
  }: { target: Target; busy?: boolean; onjoined?: () => void } = $props();

  let guild = $state<Preview>();
  let error = $state('');
  /** they went on to something else: an answer that comes late must not take them away from there */
  let gone = false;
  onDestroy(() => (gone = true));

  async function look() {
    guild = undefined;
    error = '';
    const asked = target;
    const result = await previewGuild(asked);
    if (asked !== target) return;
    if (result.ok) guild = result.guild;
    else error = result.message;
  }
  $effect(() => {
    void target;
    void look();
  });

  async function join() {
    if (busy) return;
    busy = true;
    error = '';
    const asked = target;
    const result = await joinGuild(asked);
    const still = !gone && asked === target;
    const opened = still && result.ok && (await openGuild(result.id));
    busy = false;
    if (opened) onjoined?.();
    else if (still)
      error = result.ok
        ? 'You joined the server, but it could not be opened. Try again.'
        : result.message;
  }

  const looking = $derived(`Looking on ${target.address?.split('@')[1] ?? 'your Delta server'}…`);
  const members = $derived(guild?.memberCount === 1 ? '1 member' : `${guild?.memberCount} members`);
</script>

<!-- there before its text changes, or that would not be read out -->
<p class="sr-only" role="status">
  {guild ? `Found ${guild.name}, ${members}` : error ? '' : looking}
</p>
{#if guild}
  <div class="invite">
    <div class="tile"><ServerIcon name={guild.name} icon={guild.icon} /></div>
    <div class="about">
      <strong>{guild.name}</strong>
      <span>{members}</span>
      {#if guild.domain}<span class="from"
          ><Globe size={14} aria-hidden="true" /> <span>On {guild.domain}</span></span
        >{/if}
    </div>
    <button type="button" class="btn-primary" disabled={busy} onclick={join}
      >{busy ? 'Joining…' : 'Join'}</button
    >
  </div>
  {#if guild.domain}
    <small>{guild.domain} gets your name and picture, and stores what you write there.</small>
  {/if}
{:else if !error}
  <p class="asking" aria-hidden="true">{looking}</p>
{/if}
{#if error}
  <p class="form-error" role="alert">{error}</p>
  {#if !guild}<button type="button" class="btn-link" onclick={look}>Try again</button>{/if}
{/if}

<style>
  .invite {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px;
    background: var(--background-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    text-align: left;
  }
  /* as it stands on the rail */
  .tile {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    overflow: hidden;
    background: var(--background-hover);
    border-radius: var(--radius-lg);
    font-size: var(--fs-ui);
    font-weight: 700;
  }
  .about {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .about > span,
  small,
  .asking {
    color: var(--muted);
    font-size: var(--fs-ui);
  }
  .from {
    display: flex;
    gap: 6px;
  }
  .from :global(svg) {
    flex: none;
    margin-top: 3px;
  }
  small {
    display: block;
    margin-top: 6px;
    overflow-wrap: anywhere;
    text-align: left;
  }
  .asking,
  .form-error {
    margin: 0;
  }
  .form-error {
    margin-top: 8px;
  }
  .btn-link {
    margin-top: 8px;
  }
</style>
