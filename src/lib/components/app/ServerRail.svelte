<script lang="ts">
  import { page } from '$app/state';
  import { Globe, MessageCircle, Plus } from '@lucide/svelte';
  import { currentUser } from '$lib/store.svelte';
  import { badge, spoken, unread } from '$lib/api/unread';
  import { getProvider } from '$lib/dm/crypto';
  import { dmUnreadTotal } from '$lib/dm/store';
  import { guildHome, readableChannels } from '$lib/guilds';
  import type { IGuild } from '$lib/types/delta';
  import AddServer from './guild/AddServer.svelte';
  import ServerIcon from './ServerIcon.svelte';

  const dmAvailable = getProvider().available;
  const inDm = $derived(!!page.route.id?.startsWith('/(chat)/dm'));
  const servers = $derived(
    ($currentUser?.guilds ?? []).map((guild) => ({ guild, ...news(guild) })),
  );

  let adding = $state(false);

  function news(guild: IGuild) {
    let count = 0;
    let mentions = 0;
    for (const { id } of readableChannels(guild, $currentUser.id)) {
      count += $unread[id]?.count ?? 0;
      mentions += $unread[id]?.mentions ?? 0;
    }
    return { count, mentions };
  }
  const titled = (o: { name: string; domain?: string }) =>
    o.domain ? `${o.name}, on ${o.domain}` : o.name;
  const label = (name: string, marks: { count: number; mentions: number }) =>
    marks.count ? `${name}, ${spoken(marks)}` : name;
</script>

{#snippet spot(o: {
  href: string;
  name: string;
  here: boolean;
  count: number;
  mentions: number;
  badge?: number;
  icon?: string | null;
  id?: string;
  domain?: string;
})}
  <li class={['spot', { here: o.here, fresh: o.count > 0 }]}>
    <a
      class="tile"
      href={o.href}
      title={titled(o)}
      aria-label={label(titled(o), o)}
      aria-current={o.here ? 'true' : undefined}
    >
      {#if !o.id}
        <MessageCircle size={20} aria-hidden="true" />
      {:else}
        <ServerIcon name={o.name} icon={o.icon ?? null} />
      {/if}
    </a>
    {#if o.domain}<span class="from"><Globe size={12} aria-hidden="true" /></span>{/if}
    {#if o.badge}<b class="count tnum" aria-hidden="true">{badge(o.badge)}</b>{/if}
  </li>
{/snippet}

<nav class="servers" aria-label="Servers">
  <ul>
    {#if dmAvailable}
      {@render spot({
        href: '/dm',
        name: 'Direct messages',
        here: inDm,
        count: $dmUnreadTotal,
        mentions: 0,
        badge: $dmUnreadTotal,
      })}
      <li class="line" role="separator"></li>
    {/if}
    {#each servers as { guild, count, mentions } (guild.id)}
      {@render spot({
        count,
        mentions,
        id: guild.id,
        icon: guild.icon,
        name: guild.name,
        domain: guild.domain,
        href: guildHome(guild, $currentUser.id) ?? `/channels/${guild.id}`,
        here: page.params.guildId === guild.id,
        badge: mentions,
      })}
    {/each}
    <li class="spot">
      <button
        type="button"
        class="tile add"
        title="Add a server"
        aria-label="Add a server"
        onclick={() => (adding = true)}
      >
        <Plus size={20} aria-hidden="true" />
      </button>
    </li>
  </ul>
</nav>
{#if adding}<AddServer onclose={() => (adding = false)} />{/if}

<style>
  .servers {
    flex: none;
    width: var(--servers-w);
    background: var(
      --servers-ground,
      color-mix(in oklab, var(--background-color) var(--servers-shade), black)
    );
    overflow-y: auto;
    scrollbar-width: none;
    user-select: none;
  }
  .servers::-webkit-scrollbar {
    display: none;
  }
  ul {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
    padding: 10px 0;
    list-style: none;
  }
  .spot {
    position: relative;
    display: flex;
    justify-content: center;
  }
  /* the mark at the edge of the rail: a dot for something new, taller on hover, full height for where you are */
  .spot::before {
    position: absolute;
    top: 50%;
    left: 0;
    width: 4px;
    height: 0;
    border-radius: 0 4px 4px 0;
    background: var(--text-color);
    content: '';
    transform: translateY(-50%);
    transition: height 0.15s var(--ease-out);
  }
  .spot.fresh::before {
    height: 8px;
  }
  .spot:not(.here):has(a:hover)::before,
  .spot:not(.here):has(a:focus-visible)::before {
    height: 20px;
  }
  .spot.here::before {
    height: 36px;
    background: var(--accent);
  }
  .tile {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    overflow: hidden;
    background: var(--higher-color);
    border: 0;
    border-radius: var(--radius-lg);
    color: var(--text-color);
    font-size: var(--fs-ui);
    font-weight: 700;
    text-decoration: none;
    transition:
      background-color 0.12s var(--ease-out),
      color 0.12s var(--ease-out);
  }
  .tile:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
  .here .tile {
    background: var(--accent-soft);
    color: var(--accent-text);
  }
  .add {
    background: none;
    border: 1px dashed color-mix(in oklab, var(--muted) 60%, transparent);
    color: var(--muted);
  }
  .count {
    position: absolute;
    right: 8px;
    bottom: -4px;
    min-width: 20px;
    padding: 0 5px;
    background: var(--accent);
    border: 2px solid
      var(
        --servers-ground,
        color-mix(in oklab, var(--background-color) var(--servers-shade), black)
      );
    border-radius: 11px;
    color: var(--accent-ink);
    font-size: var(--fs-label);
    line-height: 18px;
    text-align: center;
    pointer-events: none;
  }
  /* it lives on another server */
  .from {
    position: absolute;
    top: -4px;
    right: 8px;
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    background: var(--higher-color);
    border: 2px solid
      var(
        --servers-ground,
        color-mix(in oklab, var(--background-color) var(--servers-shade), black)
      );
    border-radius: var(--radius);
    color: var(--muted);
    pointer-events: none;
  }
  .line {
    width: 32px;
    height: 1px;
    margin: 0 auto;
    background: var(--rule);
  }
</style>
