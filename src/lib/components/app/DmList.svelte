<script lang="ts">
  import { page } from '$app/state';
  import { unread } from '$lib/api/unread';
  import UserAvatar from './UserAvatar.svelte';
  import { conversations } from '$lib/dm/peers';
  import { dmKey, dmPreviews } from '$lib/dm/store';
  import { shortWhen } from '$lib/dm/format';

  let { loading = false, failed = '' }: { loading?: boolean; failed?: string } = $props();

  const active = $derived(page.params.channelId);
  // newest conversation first; the ones we know nothing about keep the server's order after them
  const ordered = $derived(
    [...$conversations].sort((a, b) =>
      ($dmPreviews[b.id]?.at ?? '').localeCompare($dmPreviews[a.id]?.at ?? ''),
    ),
  );
</script>

{#if failed}
  <p class="state err" role="alert">{failed}</p>
{:else if loading}
  <p class="state" role="status">Loading…</p>
{:else if !ordered.length}
  <p class="state">
    No conversations yet. Right-click (or long-press) someone you share a server with and choose
    <em>Message</em>.
  </p>
{:else}
  <ul class="list" aria-label="Conversations">
    {#each ordered as c (c.id)}
      {@const u = $unread[dmKey(c.id)]}
      {@const p = $dmPreviews[c.id]}
      <li>
        <a
          class="conv"
          class:on={active === c.id}
          class:new={!!u}
          href={`/dm/${c.id}?with=${encodeURIComponent(c.peer.id)}`}
          aria-current={active === c.id ? 'page' : undefined}
        >
          <UserAvatar author={c.peer} size={40} />
          <span class="who">
            <span class="line">
              <strong class="name">{c.peer.username}</strong>
              {#if p}<time class="when" datetime={p.at}>{shortWhen(p.at)}</time>{/if}
            </span>
            <span class="line">
              <span class="snip">{p ? p.text : (c.peer.handle ?? '')}</span>
              {#if u}
                <span class="badge"
                  ><span class="sr-only">{u.count} unread</span><span aria-hidden="true"
                    >{Math.min(99, Math.max(1, u.count))}</span
                  ></span
                >
              {/if}
            </span>
          </span>
        </a>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .state {
    margin: 0;
    padding: 16px;
    color: var(--muted);
    font-size: var(--fs-ui);
    line-height: 1.45;
  }
  .err {
    color: var(--danger);
  }
  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .conv {
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 64px;
    padding: 10px 16px;
    color: var(--text-color);
    text-decoration: none;
    border-bottom: 1px solid var(--rule);
  }
  .conv:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
  .conv.on {
    background: var(--accent-soft);
  }
  .conv.on::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    width: 3px;
    background: var(--accent);
  }
  .conv:focus-visible {
    outline-offset: -2px;
  }
  .who {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1;
  }
  .line {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }
  .when {
    flex: none;
    color: var(--muted);
    font-size: var(--fs-label);
  }
  .snip {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
    font-size: var(--fs-ui);
  }
  .conv.new .snip,
  .conv.new .when {
    color: var(--text-color);
  }
  .conv.new .name {
    font-weight: 700;
  }
  .badge {
    flex: none;
    min-width: 20px;
    padding: 0 6px;
    background: var(--accent);
    color: var(--accent-ink);
    border-radius: 10px;
    font-size: var(--fs-label);
    font-weight: 700;
    line-height: 20px;
    text-align: center;
  }
</style>
