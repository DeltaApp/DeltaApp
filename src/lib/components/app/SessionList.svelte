<script lang="ts">
  import { onMount } from 'svelte';
  import { listSessions, revokeSession, type SessionInfo } from '$lib/api/sessions';
  import Dialog from './Dialog.svelte';

  /** nothing until the server said so */
  let sessions = $state<SessionInfo[]>();
  let error = $state('');
  let busy = $state('');
  /** what is about to be signed out */
  let ending = $state<SessionInfo | 'others'>();

  async function refresh() {
    error = '';
    try {
      sessions = await listSessions();
    } catch (e: any) {
      error = e?.message ?? 'Could not load where you are signed in. Try again.';
    }
  }
  onMount(refresh);

  async function end(s: SessionInfo) {
    busy = s.id;
    error = '';
    try {
      await revokeSession(s);
      // ending our own session reloads into the sign-in page; for another one, drop the row
      sessions = sessions?.filter((x) => x.id !== s.id);
    } catch (e: any) {
      error = e?.message ?? 'Could not sign out that device. Try again.';
    }
    busy = '';
  }

  async function endOthers() {
    busy = '*';
    try {
      for (const s of others) await revokeSession(s);
      await refresh();
    } catch (e: any) {
      await refresh(); // some may have ended
      error = e?.message ?? 'Could not sign out every other device. Try again.';
    }
    busy = '';
  }

  // "Mozilla/5.0 (…) Chrome/120 Safari/537.36" names every browser there ever was: the first of these that is in it is the real one
  const BROWSERS = {
    Edg: 'Edge',
    OPR: 'Opera',
    Firefox: 'Firefox',
    Chrome: 'Chrome',
    Safari: 'Safari',
  };
  const SYSTEMS = {
    Android: 'Android',
    iPhone: 'iPhone',
    iPad: 'iPad',
    Windows: 'Windows',
    'Mac OS': 'macOS',
    Linux: 'Linux',
  };
  const pick = (names: Record<string, string>, ua: string) =>
    Object.entries(names).find(([key]) => ua.includes(key))?.[1];
  function label({ userAgent: ua }: SessionInfo) {
    if (!ua) return 'Unknown device';
    const browser = pick(BROWSERS, ua);
    const system = pick(SYSTEMS, ua);
    return browser ? browser + (system ? ` on ${system}` : '') : ua.slice(0, 60);
  }
  const when = (s: SessionInfo) =>
    s.lastUsedAt ? `Last used ${new Date(s.lastUsedAt).toLocaleString()}` : '';
  const others = $derived(sessions?.filter((s) => !s.current) ?? []);
</script>

<section class="sessions" aria-labelledby="sessions-title">
  <h2 id="sessions-title">Where you are signed in</h2>
  <p class="hint">Sign out any you don't recognise.</p>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if sessions}
    <ul>
      {#each sessions as s (s.id)}
        <li>
          <span class="what">
            <strong>{label(s)}</strong>
            {#if s.current}<em>this device</em>{/if}
            <small>{when(s)}</small>
          </span>
          <button
            type="button"
            disabled={!!busy}
            onclick={() => (ending = s)}
            aria-label={`Sign out ${label(s)}`}>Sign out</button
          >
        </li>
      {/each}
    </ul>
    {#if others.length}
      <button type="button" class="others" disabled={!!busy} onclick={() => (ending = 'others')}
        >Sign out every other device</button
      >
    {/if}
  {:else if error}
    <button type="button" onclick={refresh}>Try again</button>
  {:else}
    <p role="status">Loading…</p>
  {/if}
</section>

{#if ending}
  <Dialog
    title={ending === 'others'
      ? 'Sign out every other device?'
      : ending.current
        ? 'Sign out of this device?'
        : `Sign out ${label(ending)}?`}
    onclose={() => (ending = undefined)}
  >
    {#snippet children(close)}
      {#if ending === 'others'}
        <p>They are signed out within minutes. This device stays signed in.</p>
      {:else if !ending?.current}
        <p>It is signed out within minutes.</p>
      {/if}
      <div class="acts">
        <button type="button" class="plain" onclick={close}>Cancel</button>
        <button
          type="button"
          class="go"
          onclick={() => {
            void (ending === 'others' ? endOthers() : end(ending!));
            close();
          }}>Sign out</button
        >
      </div>
    {/snippet}
  </Dialog>
{/if}

<style>
  .sessions {
    margin: 16px 0;
  }
  h2 {
    margin: 0 0 4px;
    font-size: var(--fs-ui);
  }
  .hint {
    margin: 0 0 8px;
    color: var(--muted);
    font-size: var(--fs-ui);
  }
  .error {
    color: var(--danger);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    background: var(--higher-color);
  }
  li + li {
    border-top: 1px solid var(--rule);
  }
  .what {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  em {
    color: var(--accent-text);
    font-style: normal;
    font-size: 12px;
  }
  small {
    color: var(--muted);
  }
  button {
    min-height: 40px;
    padding: 0 12px;
    background: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    color: var(--text-color);
  }
  .others {
    margin-top: 8px;
  }
</style>
