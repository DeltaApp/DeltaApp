<script lang="ts">
  import { Hash, UsersRound } from '@lucide/svelte';
  import { navigating } from '$app/state';
  import { members } from '$lib/api/live';
  import AppSkeleton from '$lib/components/AppSkeleton.svelte';
  import ContextMenu from '$lib/components/app/menus/ContextMenu.svelte';
  import MembersMenu from '$lib/components/app/menus/MembersMenu.svelte';
  import TopBar from '$lib/components/app/TopBar.svelte';
  import { drawers, membersFit, toggleMembers } from '$lib/drawers.svelte';
  import { guildNow } from '$lib/guilds';
  import { appearance, currentUser } from '$lib/store.svelte';
  import type { LayoutProps } from './$types';

  let { children, data }: LayoutProps = $props();

  const guild = $derived(guildNow($currentUser.guilds, data.guild));
  /** with the people who are in it now, when it is a private one */
  const channel = $derived(guild.channels.find((c) => c.id === data.channel.id) ?? data.channel);

  // Switching channels waits on the server. After a short grace period (fast switches never flash)
  // the chat area shows the loading skeleton while the servers, channels and top bar stay put.
  const switching = $derived(
    !!navigating.to && navigating.to.params?.channelId !== data.channel?.id,
  );
  let showSkeleton = $state(false);
  $effect(() => {
    if (!switching) {
      showSkeleton = false;
      return;
    }
    const t = setTimeout(() => (showSkeleton = true), 120);
    return () => clearTimeout(t);
  });

  const membersShown = $derived(membersFit.current ? !$appearance?.membersHidden : drawers.members);
</script>

<svelte:head>
  <title>#{data.channel.name} · {guild.name} · Delta</title>
</svelte:head>

<TopBar>
  <h1 class="crumb">
    <Hash size={18} aria-hidden="true" />
    <span class="channel">{data.channel.name}</span>
  </h1>
  {#snippet actions()}
    <button
      type="button"
      class="icon-btn"
      title={membersShown ? 'Hide members' : 'Show members'}
      aria-label={membersShown ? 'Hide members' : 'Show members'}
      aria-controls="members"
      aria-pressed={membersShown}
      onclick={toggleMembers}
    >
      <UsersRound size={20} aria-hidden="true" />
    </button>
  {/snippet}
</TopBar>
<div class="side-by-side">
  <div class="view" aria-busy={switching}>
    {@render children()}
    {#if showSkeleton}
      <div class="veil"><AppSkeleton pane /></div>
    {/if}
  </div>
  <MembersMenu
    shown={membersShown}
    {channel}
    members={$members[guild.id] ?? []}
    ownerId={guild.ownerId}
  />
</div>
<ContextMenu {guild} />

<style>
  .crumb {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    margin: 0;
    font-size: var(--fs-body);
    font-weight: 700;
    white-space: nowrap;
  }
  .crumb :global(svg) {
    flex: none;
    color: var(--muted);
  }
  .channel {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .side-by-side {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  .view {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .veil {
    position: absolute;
    inset: 0;
    z-index: 5;
    background: var(--background-color);
  }
</style>
