<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onDestroy } from 'svelte';
  import { findKnown, getServer, switchServer } from '$lib/api/host';
  import { REFUSED } from '$lib/api/serverRefusals';
  import Dialog from './app/Dialog.svelte';

  /** A link that opened the app and is about another server than the one in use: there the same address would be something else. */
  let { path, server, onclose }: { path: string; server: string; onclose: () => void } = $props();

  const host = $derived(new URL(server).host);
  const here = new URL(getServer()).host;
  let busy = $state(false);
  let error = $state('');
  /** "Stay here" also counts while the server is looked for */
  let gone = false;
  onDestroy(() => (gone = true));

  async function go() {
    if (busy) return;
    busy = true;
    error = '';
    try {
      // a server the app does not know yet: Rust looks for it and asks with a question of its own
      const base = findKnown(server) ?? (await invoke<string>('server_add', { address: server }));
      if (gone) return;
      if (!switchServer(base, '', path))
        error = 'The app could not store which server to use. Try again.';
    } catch (e) {
      const why = REFUSED[(e as { kind?: string })?.kind ?? ''];
      error = why ? why(host) : 'The server could not be added. Try again.';
    }
    busy = false;
  }
</script>

<Dialog title="This link is for {host}" {onclose}>
  {#snippet children(close)}
    <p>
      You are using {here}, where the link would lead to something else. On {host} you need an account
      of its own.
    </p>
    {#if error}<p class="form-error" role="alert">{error}</p>{/if}
    <div class="acts">
      <button type="button" class="plain" onclick={close}>Stay here</button>
      <button type="button" class="btn-primary" disabled={busy} onclick={go}
        >{busy ? 'Looking for it…' : 'Go there'}</button
      >
    </div>
  {/snippet}
</Dialog>
