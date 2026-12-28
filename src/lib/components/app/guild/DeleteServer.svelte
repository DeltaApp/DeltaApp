<script lang="ts">
  import { deleteGuild } from '$lib/api/guilds';
  import type { IGuild } from '$lib/types/delta';
  import Dialog from '../Dialog.svelte';

  let { guild, onclose }: { guild: Pick<IGuild, 'id' | 'name'>; onclose: () => void } = $props();

  let typed = $state('');
  let deleting = $state(false);
  let error = $state('');
  // several spaces in a row look like one
  const plain = (s: string) => s.trim().replace(/\s+/g, ' ');
  const matches = $derived(plain(typed) === plain(guild.name));

  async function confirm(e: SubmitEvent, close: () => void) {
    e.preventDefault();
    if (!matches || deleting) return;
    deleting = true;
    error = '';
    const result = await deleteGuild(guild.id);
    deleting = false;
    if (result.ok) close();
    else error = result.message;
  }
</script>

<Dialog title={`Delete ${guild.name}?`} {onclose}>
  {#snippet children(close)}
    <form onsubmit={(e) => confirm(e, close)}>
      <p>
        The server disappears for everyone in it, with all its channels and messages. This cannot be
        undone. Its data is deleted for good after 90 days. Messages that were reported stay with
        staff until the report is closed.
      </p>
      <label for="delete-server-confirm">Type <strong>{guild.name}</strong> to confirm</label>
      <input
        id="delete-server-confirm"
        type="text"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        bind:value={typed}
      />
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="acts">
        <button type="button" class="plain" onclick={close}>Cancel</button>
        <button type="submit" class="go" disabled={!matches} aria-disabled={deleting}
          >{deleting ? 'Deleting…' : 'Delete server'}</button
        >
      </div>
    </form>
  {/snippet}
</Dialog>

<style>
  /* the attributes make these count more than the rules of Dialog.svelte, whichever comes first in the bundle */
  form label[for] {
    font-weight: 400;
  }
  form input[id]:focus-visible {
    border-color: var(--danger);
    outline-color: var(--danger);
  }
</style>
