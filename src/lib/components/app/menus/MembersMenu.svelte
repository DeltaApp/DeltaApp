<script lang="ts">
  import type { IChannel, IUser } from '$lib/types/delta';
  import { membersmenu } from '$lib/store.svelte';
  import { X } from '@lucide/svelte';
  import UserAvatar from '../UserAvatar.svelte';
  import { ChannelPermissions } from '$lib/types/values';

  const { channel, members }: { channel: IChannel; members: IUser[] } = $props();

  const visible = $derived(
    members.filter(
      (m) => channel.members.includes(m.id) || channel.permissions & ChannelPermissions.PUBLIC,
    ),
  );
</script>

<aside bind:this={$membersmenu} class="drawer" data-open={$membersmenu?.dataset.open || 'false'} aria-label="membersmenu">
  <div class="drawer-head">
    <h2>Members <span class="tnum count">{visible.length}</span></h2>
    <button
      class="close"
      title="Close members"
      onclick={() => {
        if ($membersmenu) $membersmenu.dataset.open = 'false';
      }}
    >
      <X size={20} style="pointer-events: none" />
    </button>
  </div>
  <ul class="list">
    <!-- TODO: open user profile or perform some action on click -->
    {#each visible as member (member.id)}
      <li>
        <button class="member" onclick={() => console.log(`Clicked on member: ${member.username}`)}>
          <UserAvatar author={member} size={32} />
          <span class="name">{member.username}</span>
          {#if member.bot}<span class="tag">BOT</span>{/if}
        </button>
      </li>
    {/each}
  </ul>
</aside>

<style>
  .drawer {
    position: fixed;
    inset: 0 0 0 auto;
    z-index: 999999;
    display: flex;
    flex-direction: column;
    width: var(--rail-w);
    min-width: 200px;
    max-width: 100dvw;
    background: var(--higher-color);
    border-left: 1px solid var(--rule);
    user-select: none;
    transition: transform 0.28s var(--ease-out);
  }
  @media (max-width: 440px) {
    .drawer {
      width: 100%;
    }
  }
  .drawer[data-open='true'] {
    transform: translateX(0);
  }
  .drawer[data-open='false'] {
    transform: translateX(100%);
  }
  .drawer-head {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: var(--bar-h);
    padding: 0 6px 0 12px;
    border-bottom: 1px solid var(--rule);
  }
  .drawer-head h2 {
    margin: 0;
    font-size: var(--fs-body);
    font-weight: 700;
  }
  .count {
    margin-left: 6px;
    color: var(--muted);
    font-weight: 400;
  }
  .close {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    background: none;
    border: 0;
    border-radius: var(--radius);
  }
  .close:hover {
    background: var(--background-hover);
  }
  .list {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 8px 0;
    list-style: none;
    overflow-y: auto;
  }
  .member {
    display: flex;
    width: calc(100% - 8px);
    margin: 0 4px;
    border-radius: var(--radius);
    align-items: center;
    gap: 10px;
    min-height: 40px;
    padding: 0 12px;
    background: none;
    border: 0;
    text-align: left;
    transition: background-color 0.12s var(--ease-out);
  }
  .member:hover {
    background: var(--background-hover);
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
</style>
