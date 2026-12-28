<script lang="ts">
  import { Crown, X } from '@lucide/svelte';
  import { loadMembers } from '$lib/api/live';
  import { drawers, membersFit, takesFocus } from '$lib/drawers.svelte';
  import { membersmenu } from '$lib/store.svelte';
  import type { IChannel, IUser } from '$lib/types/delta';
  import { ChannelPermissions } from '$lib/types/values';
  import UserAvatar from '../UserAvatar.svelte';
  import UserName from '../UserName.svelte';
  import { openUserMenu } from './ContextMenu.svelte';

  let {
    shown,
    channel,
    members,
    ownerId,
  }: { shown: boolean; channel: IChannel; members: IUser[]; ownerId: string } = $props();

  const visible = $derived(
    members
      .filter(
        (m) => channel.members.includes(m.id) || channel.permissions & ChannelPermissions.PUBLIC,
      )
      .sort((a, b) => a.username.localeCompare(b.username)),
  );
</script>

<aside
  bind:this={$membersmenu}
  {@attach takesFocus(!membersFit.current, shown)}
  id="members"
  class={['members', { slides: !membersFit.current }]}
  data-open={shown}
  inert={!shown}
  aria-label="Members"
>
  <div class="members-head">
    <h2>Members <span class="tnum total">{visible.length}</span></h2>
    {#if !membersFit.current}
      <button
        type="button"
        class="shut"
        title="Close members"
        aria-label="Close members"
        onclick={() => (drawers.members = false)}
      >
        <X size={20} aria-hidden="true" />
      </button>
    {/if}
  </div>
  <ul>
    {#each visible as member (member.id)}
      <li>
        <button
          type="button"
          class="member"
          aria-haspopup="menu"
          onclick={(e) => openUserMenu(e, member)}
          oncontextmenu={(e) => openUserMenu(e, member)}
        >
          <UserAvatar author={member} size={32} />
          <span class="name"><UserName user={member} /></span>
          {#if member.id === ownerId}<Crown size={14} aria-label="Server owner" />{/if}
          {#if member.bot}<span class="tag">BOT</span>{/if}
        </button>
      </li>
    {:else}
      <li class="none">
        The members could not be loaded.
        <button type="button" class="btn-link" onclick={() => loadMembers(channel.guildId)}
          >Try again</button
        >
      </li>
    {/each}
  </ul>
</aside>
{#if !membersFit.current && drawers.members}
  <button
    type="button"
    class="scrim"
    aria-label="Close members"
    onclick={() => (drawers.members = false)}
  ></button>
{/if}

<style>
  .members {
    flex: none;
    display: flex;
    flex-direction: column;
    width: var(--rail-w);
    background: var(--higher-color);
    border-left: 1px solid var(--rule);
    user-select: none;
  }
  .members[data-open='false']:not(.slides) {
    display: none;
  }
  .members.slides {
    position: fixed;
    inset: 0 0 0 auto;
    z-index: 40;
    width: min(300px, calc(100dvw - 48px));
    transition: transform 0.28s var(--ease-out);
  }
  .members.slides[data-open='false'] {
    transform: translateX(100%);
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 39;
    background: rgb(0 0 0 / 0.5);
    border: 0;
    animation: enter 0.18s var(--ease-out);
    --tw-enter-opacity: 0;
  }
  .members-head {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 40px;
    padding: 0 6px 0 16px;
  }
  h2 {
    margin: 0;
    color: var(--muted);
    font-size: var(--fs-ui);
    font-weight: 600;
  }
  .total {
    margin-left: 4px;
    font-weight: 400;
  }
  .shut {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    background: none;
    border: 0;
    border-radius: var(--radius);
  }
  .shut:hover {
    background: var(--background-hover);
  }
  ul {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 0 8px 8px;
    list-style: none;
    overflow-y: auto;
  }
  /* thousands of them can come from other servers: only those in sight are drawn */
  li {
    content-visibility: auto;
    contain-intrinsic-size: auto 44px;
  }
  .member {
    display: flex;
    width: 100%;
    border-radius: var(--radius);
    align-items: center;
    gap: 10px;
    min-height: 44px;
    padding: 0 8px;
    background: none;
    border: 0;
    text-align: left;
    transition: background-color 0.12s var(--ease-out);
  }
  .member:hover {
    background: var(--background-hover);
  }
  .member:focus-visible {
    outline-offset: -2px;
  }
  .member :global(svg) {
    flex: none;
    color: var(--muted);
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tag {
    flex: none;
    padding: 0 5px;
    border: 1px solid var(--muted);
    border-radius: var(--radius-sm);
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 700;
    letter-spacing: 0.06em;
    line-height: 18px;
  }
  .none {
    padding: 8px;
    color: var(--muted);
    font-size: var(--fs-ui);
  }
</style>
