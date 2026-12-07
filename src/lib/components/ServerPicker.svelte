<script lang="ts">
  import { staysSignedIn } from '$lib/api/session';
  import {
    DEFAULT_SERVER,
    getServer,
    ALLOWED_SERVERS,
    isAllowed,
    isInsecure,
    loadServerInfo,
    normalizeServer,
    serverInfo,
    setServer,
  } from '$lib/api/server';

  let editing = $state(false);
  let value = $state('');
  let error = $state('');
  let busy = $state(false);
  let current = $state(getServer());

  const host = $derived(new URL(current).host);
  const preview = $derived(normalizeServer(value));

  function open() {
    value = current;
    error = '';
    editing = true;
  }

  async function apply(next: string) {
    const wanted = normalizeServer(next);
    if (!wanted) {
      error = 'Enter a web address such as https://chat.example.org';
      return;
    }
    if (!isAllowed(wanted)) {
      error = `This build can only connect to: ${ALLOWED_SERVERS.map((s) => new URL(s).host).join(', ')}. A server host can add more when building the app.`;
      return;
    }
    const base = setServer(wanted)!;
    busy = true;
    current = base;
    await loadServerInfo(base);
    busy = false;
    editing = false;
  }
</script>

<section class="server" aria-label="Login server">
  <p class="line">
    <span class="k">Login server</span>
    <span class="v"><strong>{$serverInfo.name}</strong>{#if $serverInfo.name !== host}{' · '}{host}{/if}</span>
    {#if !editing}
      <button type="button" class="btn-link" onclick={open}>Change</button>
    {/if}
  </p>

  {#if isInsecure(current)}
    <p class="warn" role="note">This server uses plain http. Your password and messages can be read on the network.</p>
  {/if}

  {#if !staysSignedIn(current)}
    <p class="note" role="note" data-testid="reload-note">
      On this server you stay signed in only until you reload this page. To stay signed in, use the Delta app or a
      server on this site.
    </p>
  {/if}

  {#if editing}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        apply(value);
      }}
    >
      <div class="field">
        <label for="server-url">Server address</label>
        <input
          id="server-url"
          type="text"
          inputmode="url"
          autocapitalize="off"
          autocomplete="off"
          spellcheck="false"
          placeholder="https://chat.example.org"
          bind:value
          aria-describedby="server-hint"
          aria-invalid={error ? 'true' : undefined}
        />
        <small id="server-hint">
          Accounts and messages live on the server you pick. Switching changes where you sign in; it
          does not move an account.
        </small>
        {#if preview && isInsecure(preview)}
          <small class="warn-text">http:// is not encrypted.</small>
        {/if}
      </div>
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="actions">
        <button class="btn-primary" type="submit" disabled={busy}>Use this server</button>
        <button type="button" class="btn-link" onclick={() => (editing = false)}>Cancel</button>
        {#if current !== DEFAULT_SERVER}
          <button type="button" class="btn-link" onclick={() => apply(DEFAULT_SERVER)}>
            Reset to default
          </button>
        {/if}
      </div>
    </form>
  {/if}
</section>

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
  .warn,
  .warn-text {
    color: var(--danger);
  }
  .warn {
    margin: 8px 0 0;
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
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 16px;
  }
</style>
