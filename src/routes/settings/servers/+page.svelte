<script lang="ts">
  import { goto } from '$app/navigation';
  import { onMount } from 'svelte';
  import { plainName } from '$lib/address';
  import { announce } from '$lib/a11y';
  import {
    loadServers,
    setServer,
    type OtherServer,
    type Overview,
    type ServerStatus,
  } from '$lib/api/federation';
  import Dialog from '$lib/components/app/Dialog.svelte';
  import LiveRegion from '$lib/components/app/LiveRegion.svelte';

  let overview = $state<Overview>();
  let servers = $state<OtherServer[]>([]);
  let error = $state('');
  let busy = $state(false);

  let domain = $state('');
  let note = $state('');
  /** the server that is about to be blocked, which can't be undone */
  let blocking = $state<{ domain: string; note?: string; typed: boolean }>();
  /** why that didn't work, in its dialog */
  let refusal = $state('');

  async function load() {
    error = '';
    const result = await loadServers();
    if (!result.ok) return void (error = result.message);
    overview = result.overview;
    servers = result.servers;
  }
  onMount(load);

  const MODES = {
    off: 'This Delta server is not connected to others.',
    allowlist: 'This Delta server only connects to those that are allowed.',
    open: 'This Delta server connects to every other one that is not blocked.',
  };
  const DONE: Record<ServerStatus, string> = {
    allowed: 'is allowed',
    blocked: 'is blocked',
    default: 'follows the general setting again',
  };
  const when = (at: string) =>
    new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const facts = (s: OtherServer) =>
    [
      s.connected ? 'Connected' : 'Not connected',
      s.users === 1 ? '1 person known here' : s.users ? `${s.users} people known here` : '',
      s.lastSeenAt ? `last contact ${when(s.lastSeenAt)}` : 'no contact yet',
    ]
      .filter(Boolean)
      .join(' · ');

  /** Whether it worked. */
  async function decide(where: string, status: ServerStatus, why?: string): Promise<boolean> {
    if (busy) return false;
    busy = true;
    error = refusal = '';
    const result = await setServer(where, status, why);
    busy = false;
    if (!result.ok) {
      if (blocking) refusal = result.message;
      else error = result.message;
      return false;
    }
    servers = [result.server, ...servers.filter((s) => s.domain !== result.server.domain)];
    announce(`${result.server.domain} ${DONE[status]}`);
    return true;
  }

  const typed = $derived(domain.trim().toLowerCase().replace(/^@/, ''));
  async function allow(e: SubmitEvent) {
    e.preventDefault();
    const [was, why] = [domain, note];
    if (!(await decide(typed, 'allowed', note.trim()))) return;
    if (domain === was && note === why) domain = note = ''; // not the next one, which can be there by now
  }
  function askBlock(where: string, why: string | undefined, fromForm = false) {
    refusal = '';
    blocking = { domain: where, note: why, typed: fromForm };
  }
  async function block(e: SubmitEvent, close: () => void) {
    e.preventDefault();
    if (!blocking || !(await decide(blocking.domain, 'blocked', blocking.note))) return;
    if (blocking.typed) domain = note = '';
    close();
  }
</script>

<svelte:head>
  <title>Other Delta servers · Delta</title>
</svelte:head>

<LiveRegion />
<main class="settings">
  <header class="top">
    <button type="button" class="back" onclick={() => goto('/settings')}>← Back</button>
    <h1>Other Delta servers</h1>
  </header>

  {#if error}<p class="form-error" role="alert">{error}</p>{/if}
  {#if overview}
    <section aria-labelledby="f-this">
      <h2 id="f-this">This Delta server</h2>
      <div class="box">
        <strong>{overview.domain}</strong>
        <p>{MODES[overview.mode] ?? ''}</p>
        {#if overview.check?.ok}
          <p class="fine">Other Delta servers can find it.</p>
        {:else if overview.check}
          <p class="wrong" role="status">
            Other Delta servers can't reach it. {overview.check.message}
          </p>
        {/if}
      </div>
    </section>

    {#if overview.mode !== 'off'}
      {#if overview.queues?.length}
        <section aria-labelledby="f-queues">
          <h2 id="f-queues">Waiting to be sent</h2>
          <p class="hint">Changes that did not arrive yet. They are sent again on their own.</p>
          <ul>
            {#each overview.queues as q (q.domain)}
              <li>
                <span class="what">
                  <strong>{q.domain}</strong>
                  <small
                    >{q.waiting === 1 ? '1 change' : `${q.waiting} changes`}{q.since
                      ? ` since ${when(q.since)}`
                      : ''}</small
                  >
                  {#if q.lastError}<small>{plainName(q.lastError, 300)}</small>{/if}
                </span>
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      <section aria-labelledby="f-decide">
        <h2 id="f-decide">Allow or block a Delta server</h2>
        <form class="box" onsubmit={allow}>
          <label for="f-domain">Domain</label>
          <input
            id="f-domain"
            type="text"
            bind:value={domain}
            required
            maxlength="222"
            placeholder="example.org"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
          />
          <label for="f-note">Note for other staff</label>
          <input
            id="f-note"
            type="text"
            bind:value={note}
            maxlength="500"
            placeholder="Optional"
            autocomplete="off"
          />
          <div class="acts">
            <button
              type="button"
              class="danger"
              disabled={busy || !typed}
              onclick={() => askBlock(typed, note.trim(), true)}>Block…</button
            >
            <button type="submit" disabled={busy || !typed}>Allow</button>
          </div>
        </form>
      </section>

      <section aria-labelledby="f-known">
        <h2 id="f-known">Known Delta servers</h2>
        {#if servers.length}
          <ul>
            {#each servers as s (s.domain)}
              <li>
                <span class="what">
                  <strong>{s.domain}</strong>
                  {#if s.status !== 'default'}<em class={{ no: s.status === 'blocked' }}
                      >{s.status === 'blocked' ? 'Blocked' : 'Allowed'}</em
                    >{/if}
                  {#if s.name && s.name !== s.domain}<small
                      >Calls itself “{plainName(s.name)}”</small
                    >{/if}
                  <small>{facts(s)}</small>
                  {#if s.note}<small>Note: {s.note}</small>{/if}
                </span>
                <span class="acts">
                  {#if s.status !== 'default'}
                    <button
                      type="button"
                      disabled={busy}
                      onclick={() => decide(s.domain, 'default')}
                      aria-label={`Undo the decision about ${s.domain}`}>Undo</button
                    >
                  {/if}
                  {#if s.status !== 'allowed'}
                    <button
                      type="button"
                      disabled={busy}
                      onclick={() => decide(s.domain, 'allowed', s.note)}
                      aria-label={`Allow ${s.domain}`}>Allow</button
                    >
                  {/if}
                  {#if s.status !== 'blocked'}
                    <button
                      type="button"
                      class="danger"
                      disabled={busy}
                      onclick={() => askBlock(s.domain, s.note)}
                      aria-label={`Block ${s.domain}`}>Block…</button
                    >
                  {/if}
                </span>
              </li>
            {/each}
          </ul>
          <p class="hint">Without a decision here, the setting of your Delta server counts.</p>
        {:else}
          <p class="hint">None yet. A Delta server appears here once somebody has to do with it.</p>
        {/if}
      </section>
    {/if}
  {:else if error}
    <button type="button" class="back" onclick={load}>Try again</button>
  {:else}
    <p role="status">Loading…</p>
  {/if}
</main>

{#if blocking}
  <Dialog title={`Block ${blocking.domain}?`} onclose={() => (blocking = undefined)}>
    {#snippet children(close)}
      <form onsubmit={(e) => block(e, close)}>
        <p>
          Everyone from {blocking?.domain} is removed from the servers here, and your people from the
          servers there. The same goes for addresses that end in .{blocking?.domain}. Allowing it
          later does not bring anyone back.
        </p>
        {#if refusal}<p class="form-error" role="alert">{refusal}</p>{/if}
        <div class="acts">
          <button type="button" class="plain" onclick={close}>Cancel</button>
          <button type="submit" class="go" aria-disabled={busy}>Block {blocking?.domain}</button>
        </div>
      </form>
    {/snippet}
  </Dialog>
{/if}

<style>
  .settings {
    width: 100%;
    max-width: 640px;
    margin: 0 auto;
    padding: 16px 16px 48px;
    align-self: flex-start;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    margin-bottom: 8px;
    border-bottom: 1px solid var(--rule);
  }
  h1 {
    margin: 0;
    font-size: var(--fs-h2);
    font-weight: 800;
  }
  h2 {
    margin: 24px 0 8px;
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .box,
  ul {
    margin: 0;
    padding: 12px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    overflow-wrap: anywhere;
  }
  .box p {
    margin: 4px 0 0;
    font-size: var(--fs-ui);
  }
  .box .wrong {
    color: var(--danger);
  }
  .box .fine,
  .hint,
  small {
    color: var(--muted);
    font-size: var(--fs-ui);
  }
  .hint {
    margin: 8px 0;
  }
  ul {
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    padding: 10px 12px;
  }
  li + li {
    border-top: 1px solid var(--rule);
  }
  .what {
    flex: 1 1 260px;
    min-width: 0;
  }
  small {
    display: block;
  }
  em {
    margin-left: 6px;
    padding: 0 5px;
    border: 1px solid var(--muted);
    border-radius: var(--radius-sm);
    color: var(--muted);
    font-size: var(--fs-label);
    font-style: normal;
    font-weight: 700;
  }
  em.no {
    border-color: var(--danger);
    color: var(--danger);
  }
  label {
    display: block;
    margin-bottom: 6px;
    font-size: var(--fs-ui);
    font-weight: 600;
  }
  .box input {
    width: 100%;
    min-height: 44px;
    margin-bottom: 12px;
    padding: 10px 12px;
    background: var(--background-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  .box input::placeholder {
    color: var(--muted);
  }
  .box input:hover {
    border-color: var(--muted);
  }
  .box input:focus-visible {
    border-color: var(--accent);
    outline-offset: 0;
  }
  .settings .acts {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .settings button {
    min-height: 40px;
    padding: 0 12px;
    background: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  .settings .back {
    min-height: 36px;
    padding: 0 10px;
  }
  .settings button:hover:not(:disabled) {
    background: var(--background-hover);
  }
  .settings button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .settings .danger {
    color: var(--danger);
  }
</style>
