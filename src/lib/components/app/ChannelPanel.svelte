<script lang="ts">
  import { Hash, TriangleAlert } from '@lucide/svelte';
  import { badge, spoken, unread } from '$lib/api/unread';
  import { outbox } from '$lib/store.svelte';
  import type { IChannel, IGuild } from '$lib/types/delta';
  import { askChannelMenu } from './menus/ContextMenu.svelte';
  import ServerMenu from './menus/ServerMenu.svelte';

  let {
    guild,
    channels,
    active,
  }: { guild: IGuild; channels: Pick<IChannel, 'id' | 'name'>[]; active?: string } = $props();

  const rows = $derived(channels.map((c) => ({ ...c, news: $unread[c.id] })));
</script>

<!-- a new one for every server: a question about the last one must not be answered for this one -->
{#key guild.id}<ServerMenu {guild} {channels} />{/key}
<nav class="channels" aria-label="Channels">
  {#each rows as { id, name, news } (id)}
    <a
      href={`/channels/${guild.id}/${id}`}
      class={['channel', { active: id === active, unread: !!news }]}
      aria-current={id === active ? 'page' : undefined}
      oncontextmenu={(event) =>
        news && askChannelMenu.emit({ channel: { id, name, guildId: guild.id }, event })}
    >
      <Hash size={16} aria-hidden="true" />
      <span>{name}</span>
      {#if $outbox.some((m) => m.channelId === id && m.status === 'failed')}
        <TriangleAlert size={16} class="unsent" role="img" aria-label="A message was not sent" />
      {/if}
      {#if news}
        <b class={['badge', { mention: news.mentions > 0 }]}>
          <span class="sr-only">{spoken(news)}</span>
          <span aria-hidden="true"
            >{news.mentions ? `@${badge(news.mentions)}` : badge(news.count)}</span
          >
        </b>
      {/if}
    </a>
  {:else}
    <p class="none">This server has no channel you can read.</p>
  {/each}
</nav>

<style>
  .channels {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 8px;
  }
  .none {
    margin: 0;
    padding: 8px;
    color: var(--muted);
    font-size: var(--fs-ui);
  }
  .channel {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 36px;
    margin-bottom: 2px;
    padding: 0 8px;
    border-radius: var(--radius);
    color: var(--muted);
    text-decoration: none;
    transition: background-color 0.12s var(--ease-out);
  }
  .channel :global(svg) {
    flex: none;
  }
  .channel span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .channel.unread {
    color: var(--text-color);
    font-weight: 700;
  }
  .badge {
    flex: none;
    margin-left: auto;
    min-width: 20px;
    padding: 0 6px;
    border-radius: 10px;
    background: var(--background-hover);
    color: var(--text-color);
    font-size: var(--fs-label);
    font-weight: 700;
    line-height: 20px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .badge.mention {
    background: var(--accent);
    color: var(--accent-ink);
  }
  .channel:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
  .channel.active {
    background: var(--accent-soft);
    color: var(--text-color);
    font-weight: 700;
  }
  .channel.active :global(svg) {
    color: var(--accent-text);
  }
  .channel :global(svg.unsent) {
    color: var(--danger);
  }
  .channel:focus-visible {
    outline-offset: -2px;
  }
  @media (pointer: coarse) {
    .channel {
      min-height: 44px;
    }
  }
</style>
