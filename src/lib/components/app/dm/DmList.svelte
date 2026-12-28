<script lang="ts">
  import { page } from '$app/state';
  import { TriangleAlert } from '@lucide/svelte';
  import { badge, dmKey, unread } from '$lib/api/unread';
  import UserAvatar from '../UserAvatar.svelte';
  import UserName from '../UserName.svelte';
  import { getProvider } from '$lib/dm/crypto';
  import { conversations } from '$lib/dm/peers';
  import { dmOutbox, dmPreviews } from '$lib/dm/store';
  import { shortWhen } from '$lib/dm/format';

  let { loading, failed }: { loading: boolean; failed: string } = $props();

  const active = $derived(page.params.channelId);
  // newest conversation first; the ones we know nothing about keep the server's order after them
  const rows = $derived(
    $conversations
      .map((c) => ({ ...c, news: $unread[dmKey(c.id)], last: $dmPreviews[c.id] }))
      .sort((a, b) => (b.last?.at ?? '').localeCompare(a.last?.at ?? '')),
  );
</script>

{#if failed}<p class="none err" role="alert">{failed}</p>{/if}
{#if rows.length}
  <ul aria-label="Conversations">
    {#each rows as { id, peer, news, last } (id)}
      <li>
        <a
          class={['conv', { active: id === active, unread: !!news }]}
          href={`/dm/${id}?with=${encodeURIComponent(peer.id)}`}
          aria-current={id === active ? 'page' : undefined}
        >
          <UserAvatar author={peer} size={32} />
          <span class="about">
            <span class="line">
              <span class="name"><UserName user={peer} /></span>
              {#if last}<time datetime={last.at}>{shortWhen(last.at)}</time>{/if}
            </span>
            <span class="line">
              <span class="snip">{last ? last.text : peer.domain ? '' : (peer.handle ?? '')}</span>
              {#if $dmOutbox[id]?.some((o) => o.state === 'failed')}
                <TriangleAlert
                  size={16}
                  class="unsent"
                  role="img"
                  aria-label="A message was not sent"
                />
              {/if}
              {#if news}
                <b class="badge">
                  <span class="sr-only">{news.count} unread</span>
                  <span aria-hidden="true">{badge(news.count)}</span>
                </b>
              {/if}
            </span>
          </span>
        </a>
      </li>
    {/each}
  </ul>
{:else if loading}
  <p class="none" role="status">Loading…</p>
{:else if !failed}
  <p class="none">
    No conversations yet.
    {#if getProvider().available}
      In a server, click the name over someone's message and choose <em>Message (encrypted)</em>.
    {/if}
  </p>
{/if}

<style>
  .none {
    margin: 0;
    padding: 8px;
    color: var(--muted);
    font-size: var(--fs-ui);
  }
  .err {
    color: var(--danger);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .conv {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 48px;
    margin-bottom: 2px;
    padding: 4px 8px;
    border-radius: var(--radius);
    color: var(--muted);
    text-decoration: none;
    transition: background-color 0.12s var(--ease-out);
  }
  .conv:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
  .conv.active {
    background: var(--accent-soft);
    color: var(--text-color);
  }
  .conv:focus-visible {
    outline-offset: -2px;
  }
  .about {
    flex: 1;
    min-width: 0;
  }
  .line {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .name,
  .snip {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .snip,
  time {
    color: var(--muted);
    font-size: var(--fs-label);
  }
  time {
    flex: none;
  }
  .conv :global(svg.unsent) {
    flex: none;
    align-self: center;
    margin-left: auto;
    color: var(--danger);
  }
  .conv.unread .name,
  .conv.unread .snip {
    color: var(--text-color);
  }
  .conv.unread .name,
  .conv.active .name {
    font-weight: 700;
  }
  .badge {
    flex: none;
    min-width: 20px;
    padding: 0 6px;
    border-radius: 10px;
    background: var(--accent);
    color: var(--accent-ink);
    font-size: var(--fs-label);
    font-weight: 700;
    line-height: 18px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
</style>
