<script lang="ts">
  import { onMount } from 'svelte';
  import { listSessions, revokeSession, type SessionInfo } from '$lib/api/sessions';

  let sessions = $state<SessionInfo[]>([]);
  let loading = $state(true);
  let error = $state('');
  let busy = $state('');

  async function refresh() {
    try {
      sessions = await listSessions();
      error = '';
    } catch (e: any) {
      error = e?.message ?? 'Could not load your sessions.';
    }
    loading = false;
  }
  onMount(refresh);

  async function end(s: SessionInfo) {
    const ok = confirm(s.current ? 'Sign out of this device?' : 'End this session? That device is signed out within minutes.');
    if (!ok) return;
    busy = s.id;
    try {
      await revokeSession(s);
      // ending our own session reloads into the sign-in page; for another one, drop the row
      sessions = sessions.filter((x) => x.id !== s.id);
    } catch (e: any) {
      error = e?.message ?? 'Could not end the session.';
    }
    busy = '';
  }

  async function endOthers() {
    if (!confirm('Sign out every other device?')) return;
    busy = '*';
    try {
      for (const s of sessions.filter((x) => !x.current)) await revokeSession(s);
      await refresh();
    } catch (e: any) {
      error = e?.message ?? 'Could not end the sessions.';
    }
    busy = '';
  }

  // "Mozilla/5.0 (…) Chrome/120" is noise: show the first product-looking words only
  const label = (s: SessionInfo) => (s.userAgent ? s.userAgent.replace(/\s*\(.*?\)/g, '').slice(0, 60) : 'Unknown device');
  const when = (s: SessionInfo) => (s.lastUsedAt ? `Last used ${new Date(s.lastUsedAt).toLocaleString()}` : '');
  const others = $derived(sessions.filter((s) => !s.current).length);
</script>

<section class="sessions" aria-labelledby="sessions-title">
  <h2 id="sessions-title">Where you are signed in</h2>
  <p class="hint">Each sign-in is a session. End any you don't recognise.</p>
  {#if loading}
    <p role="status">Loading…</p>
  {:else if error}
    <p class="error" role="alert">{error}</p>
  {:else}
    <ul>
      {#each sessions as s (s.id)}
        <li>
          <span class="what">
            <strong>{label(s)}</strong>
            {#if s.current}<em>this device</em>{/if}
            <small>{when(s)}</small>
          </span>
          <button type="button" disabled={!!busy} onclick={() => end(s)} aria-label={`Sign out ${label(s)}`}>Sign out</button>
        </li>
      {/each}
    </ul>
    {#if others > 0}
      <button type="button" class="others" disabled={!!busy} onclick={endOthers}>Sign out every other device</button>
    {/if}
  {/if}
</section>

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
