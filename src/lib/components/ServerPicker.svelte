<script lang="ts">
  import { tick } from 'svelte';
  import { invoke, isTauri } from '@tauri-apps/api/core';
  import { forgetAccount, staysSignedIn } from '$lib/api/session';
  import {
    ALLOWED_SERVERS,
    findKnown,
    getServer,
    inviteIn,
    isBuiltIn,
    isInsecure,
    normalizeServer,
    serverInfo,
    serverNames,
    switchServer,
  } from '$lib/api/host';
  import { REFUSED } from '$lib/api/serverRefusals';
  import Dialog from './app/Dialog.svelte';

  const app = isTauri();
  const current = getServer();
  const hostOf = (base: string) => new URL(base).host;
  const host = hostOf(current);

  let section = $state<HTMLElement>();
  let editing = $state(false);
  let names = $state<Record<string, string>>({});
  let value = $state('');
  let error = $state('');
  /** web only: an address this website may not talk to, so the way there is a link */
  let elsewhere = $state('');
  let busy = $state(false);
  /** the one that is about to be removed */
  let removing = $state('');

  async function toggle() {
    editing = !editing;
    names = serverNames();
    value = error = elsewhere = '';
    await tick();
    // into the panel, or back to the button that opened it; not into the field, where a phone would cover the list with its keyboard
    section?.querySelector<HTMLElement>('.pick, input, button')?.focus();
  }
  /** On a small window the panel and its messages open below the edge. */
  const show = (node: HTMLElement) => node.scrollIntoView({ block: 'nearest' });

  function use(base: string, invite = '') {
    if (base === current && !invite) return toggle();
    if (!switchServer(base, invite))
      error =
        'This browser does not let this site store anything, so the choice would be lost. Allow cookies and site data for it, then try again.';
  }

  async function find() {
    error = elsewhere = '';
    const base = normalizeServer(value);
    if (!base) return void (error = REFUSED.invalid(value));
    const known = findKnown(base);
    if (known) return use(known, inviteIn(value));
    if (!app) return void (elsewhere = base);
    busy = true;
    try {
      use(await invoke<string>('server_add', { address: value }), inviteIn(value));
    } catch (e) {
      const why = REFUSED[(e as { kind?: string })?.kind ?? ''];
      error = why ? why(hostOf(base)) : 'The server could not be added. Try again.';
    }
    busy = false;
  }

  async function remove(base: string) {
    error = '';
    forgetAccount(base);
    // Rust opens this page again: only a new page can lose the right to talk to a server
    await invoke('server_remove', { server: base }).catch(
      () => (error = `${hostOf(base)} could not be removed. Try again.`),
    );
  }
</script>

<section bind:this={section} class="server" aria-label="Delta server">
  <p class="line">
    <span class="k">Delta server</span>
    <span class="v"
      ><strong><bdi>{$serverInfo.name}</bdi></strong
      >{#if $serverInfo.name !== host}{' · '}{host}{/if}</span
    >
    {#if !editing}
      <button type="button" class="btn-link" onclick={toggle}>Change</button>
    {/if}
  </p>

  {#if $serverInfo.trouble === 'unreachable'}
    <p class="warn" role="status">
      {host} doesn't answer right now. Check your connection, or try again later.
    </p>
  {:else if $serverInfo.trouble === 'too_new'}
    <p class="warn" role="status">{REFUSED.too_new(host)}</p>
  {/if}

  {#if isInsecure(current)}
    <p class="warn" role="note">
      The connection to this Delta server is not encrypted. Your password and messages can be read
      on the network.
    </p>
  {/if}

  {#if !staysSignedIn(current)}
    <p class="note" role="note" data-testid="reload-note">
      On this Delta server you stay signed in only until you reload this page. To stay signed in,
      use the Delta app or a Delta server on this site.
    </p>
  {/if}

  {#if editing}
    <form
      {@attach show}
      onsubmit={(e) => {
        e.preventDefault();
        if (!busy) find();
      }}
    >
      {#if ALLOWED_SERVERS.length > 1}
        <ul class="known" aria-label="Your Delta servers">
          {#each ALLOWED_SERVERS as base (base)}
            <li>
              <button
                type="button"
                class="pick"
                aria-current={base === current ? 'true' : undefined}
                onclick={() => use(base)}
              >
                <strong>{names[base] ?? hostOf(base)}</strong>
                {#if names[base] || base === current}
                  <small
                    >{[names[base] && hostOf(base), base === current && 'in use']
                      .filter(Boolean)
                      .join(' · ')}</small
                  >
                {/if}
              </button>
              {#if app && base !== current && !isBuiltIn(base)}
                <button
                  type="button"
                  class="btn-link drop"
                  aria-label={`Remove ${hostOf(base)}`}
                  onclick={() => (removing = base)}>Remove</button
                >
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      <div class="field">
        <label for="server-url">Server address</label>
        <input
          id="server-url"
          type="text"
          inputmode="url"
          autocapitalize="off"
          autocomplete="off"
          spellcheck="false"
          placeholder="chat.example.org"
          bind:value
          aria-describedby="server-hint"
          aria-invalid={error ? 'true' : undefined}
        />
        <small id="server-hint">
          A domain or an invite link. Accounts and messages live on the server you pick; switching
          does not move them.
        </small>
      </div>
      {#if error}<p class="form-error" role="alert" {@attach show}>{error}</p>{/if}
      {#if elsewhere}
        <p class="form-error" role="alert" {@attach show}>
          This website only signs in to {ALLOWED_SERVERS.map(hostOf).join(', ')}. For {hostOf(
            elsewhere,
          )}, use the Delta app or <a href={elsewhere}>its own website</a>.
        </p>
      {/if}
      <div class="actions">
        <button class="btn-primary" type="submit" aria-disabled={busy}
          >{busy ? 'Looking for it…' : 'Use this server'}</button
        >
        <button type="button" class="btn-link" onclick={toggle}>Cancel</button>
      </div>
    </form>
  {/if}
</section>

{#if removing}
  <Dialog title={`Remove ${hostOf(removing)}?`} onclose={() => (removing = '')}>
    {#snippet children(close)}
      <p>
        You are signed out there. Encrypted messages from it stay on this device and are back when
        you add it again.
      </p>
      <div class="acts">
        <button type="button" class="plain" onclick={close}>Cancel</button>
        <button
          type="button"
          class="go"
          onclick={() => {
            void remove(removing);
            close();
          }}>Remove</button
        >
      </div>
    {/snippet}
  </Dialog>
{/if}

<style>
  .server {
    width: 100%;
    max-width: 400px;
    margin: 0 auto;
    font-size: var(--fs-ui);
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 10px;
    margin: 0;
    color: var(--muted);
  }
  .k {
    font-size: var(--fs-label);
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .v {
    color: var(--text-color);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .warn {
    margin: 8px 0 0;
    color: var(--danger);
  }
  .note {
    margin: 8px 0 0;
    color: var(--muted, inherit);
    font-size: 0.875em;
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-top: 12px;
    padding: 16px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  .known {
    margin: 0;
    padding: 0;
    overflow: hidden;
    list-style: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  .known li {
    display: flex;
    align-items: center;
  }
  .known li + li {
    border-top: 1px solid var(--rule);
  }
  .pick {
    display: flex;
    flex: 1;
    flex-direction: column;
    justify-content: center;
    min-width: 0;
    min-height: 44px;
    padding: 6px 12px;
    background: none;
    border: 0;
    color: var(--text-color);
    text-align: left;
    overflow-wrap: anywhere;
  }
  .pick:hover {
    background: var(--background-hover);
  }
  .pick:focus-visible {
    outline-offset: -2px;
  }
  .drop {
    margin: 0 12px;
  }
  .pick[aria-current] {
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .pick small {
    color: var(--muted);
  }
  .form-error {
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 16px;
  }
</style>
