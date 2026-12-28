<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { home } from '$lib/api/federation';
  import {
    blockDomain,
    blockedUsers,
    unblockDomain,
    unblockUser,
    type GuildResult,
  } from '$lib/api/guilds';
  import type { IGuild, IUser } from '$lib/types/delta';
  import Dialog from '../Dialog.svelte';
  import UserAvatar from '../UserAvatar.svelte';
  import UserName from '../UserName.svelte';

  let { guild, onclose }: { guild: Pick<IGuild, 'id'>; onclose: () => void } = $props();

  let users = $state<IUser[]>();
  /** whole servers */
  let domains = $state<string[]>([]);
  let domain = $state('');
  /** the domain that is about to be blocked: that takes out everyone from there at once */
  let asking = $state('');
  let busy = $state('');
  let error = $state('');
  /** read out from here, as nothing outside an open dialog is */
  let said = $state('');
  let closing = $state<HTMLButtonElement>();

  onMount(async () => {
    const result = await blockedUsers(guild.id);
    if (!result.ok) return void (error = result.message);
    users = result.users.sort((a, b) => a.username.localeCompare(b.username));
    domains = result.domains.sort();
  });

  /** One at a time. Whether it worked. */
  async function run(what: string, work: () => Promise<GuildResult>): Promise<boolean> {
    if (busy) return false;
    busy = what;
    error = '';
    const result = await work();
    busy = '';
    if (!result.ok) error = result.message;
    return result.ok;
  }

  /** The row went with the button that had the focus: on to the one that is in its place now. */
  async function goOn(at: number) {
    await tick();
    const buttons = closing?.closest('dialog')?.querySelectorAll<HTMLElement>('li button') ?? [];
    (buttons[Math.min(at, buttons.length - 1)] ?? closing)?.focus();
  }

  async function unblock({ id, username }: IUser, at: number) {
    if (!(await run(id, () => unblockUser(guild.id, id)))) return;
    users = users?.filter((u) => u.id !== id);
    said = `${username} can join again`;
    await goOn(at);
  }

  async function unblockServer(gone: string, at: number) {
    if (!(await run(gone, () => unblockDomain(guild.id, gone)))) return;
    domains = domains.filter((d) => d !== gone);
    said = `People from ${gone} can join again`;
    await goOn((users?.length ?? 0) + at);
  }

  async function blockServer(added: string) {
    const typed = domain;
    if (!(await run(added, () => blockDomain(guild.id, added)))) return;
    domains = [...domains.filter((d) => d !== added), added].sort();
    if (domain === typed) domain = ''; // not the next one, which can be there by now
    said = `${added} is blocked`;
  }
</script>

<Dialog title="Blocked people" {onclose}>
  {#snippet children(close)}
    {#if users?.length}
      <p>
        They cannot join this server until you unblock them. Unblocking does not bring them back.
      </p>
      <ul>
        {#each users as user, i (user.id)}
          <li>
            <UserAvatar author={user} size={32} />
            <span class="who"><UserName {user} /></span>
            <button
              type="button"
              class="plain"
              disabled={!!busy}
              onclick={() => unblock(user, i)}
              aria-label={`Unblock ${user.username}`}>Unblock</button
            >
          </li>
        {/each}
      </ul>
    {:else if users}
      <p>Nobody is blocked. To block someone, pick them in the list of members.</p>
    {:else if !error}
      <p role="status">Loading…</p>
    {/if}
    {#if users && ($home?.connected || domains.length)}
      <h3>Blocked Delta servers</h3>
      <p>
        {domains.length
          ? 'Nobody with an account there can join, nor anyone from an address that ends in one of these.'
          : 'None. You can keep out everyone from a Delta server.'}
      </p>
      {#if domains.length}
        <ul>
          {#each domains as d, i (d)}
            <li>
              <span class="who domain" title={d}><bdi dir="ltr">{d}</bdi></span>
              <button
                type="button"
                class="plain"
                disabled={!!busy}
                onclick={() => unblockServer(d, i)}
                aria-label={`Unblock ${d}`}>Unblock</button
              >
            </li>
          {/each}
        </ul>
      {/if}
      <form
        onsubmit={(e) => {
          e.preventDefault();
          // people type it like the end of a name
          asking = domain.trim().toLowerCase().replace(/^@/, '');
        }}
      >
        <label for="block-server">Domain of the Delta server</label>
        <div class="line">
          <input
            id="block-server"
            type="text"
            bind:value={domain}
            required
            maxlength="222"
            placeholder="example.org"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
          />
          <button type="submit" class="go" disabled={!!busy || !domain.trim()}>Block…</button>
        </div>
      </form>
    {/if}
    {#if error}<p class="form-error" role="alert">{error}</p>{/if}
    <p class="sr-only" role="status">{said}</p>
    <div class="acts">
      <button bind:this={closing} type="button" class="plain" onclick={close}>Close</button>
    </div>
  {/snippet}
</Dialog>

{#if asking}
  <Dialog title={`Block everyone from ${asking}?`} onclose={() => (asking = '')}>
    {#snippet children(close)}
      <p>
        Everyone from {asking}, and from addresses that end in .{asking}, is removed from this
        server and cannot join until you unblock them. Unblocking does not bring them back. Their
        messages stay.
      </p>
      <div class="acts">
        <button type="button" class="plain" onclick={close}>Cancel</button>
        <button
          type="button"
          class="go"
          onclick={() => {
            void blockServer(asking);
            close();
          }}>Block {asking}</button
        >
      </div>
    {/snippet}
  </Dialog>
{/if}

<style>
  h3 {
    margin: 0 0 4px;
    font-size: var(--fs-body);
    font-weight: 700;
  }
  .line {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin-bottom: 16px;
  }
  .line input[id] {
    margin-bottom: 0;
  }
  .line .go {
    flex: none;
    min-height: 44px;
  }
  /* cut off at its beginning: its end says who owns it */
  .domain {
    direction: rtl;
    text-align: left;
  }
  ul {
    max-height: min(240px, 30dvh);
    margin: 0 0 16px;
    padding: 0;
    overflow-y: auto;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 8px 8px 12px;
  }
  li + li {
    border-top: 1px solid var(--rule);
  }
  .who {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
