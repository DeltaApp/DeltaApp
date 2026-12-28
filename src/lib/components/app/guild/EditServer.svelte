<script lang="ts">
  import { untrack } from 'svelte';
  import { home } from '$lib/api/federation';
  import { updateGuild } from '$lib/api/guilds';
  import type { IGuild } from '$lib/types/delta';
  import Dialog from '../Dialog.svelte';
  import ServerIcon from '../ServerIcon.svelte';

  let {
    guild,
    onclose,
  }: { guild: Pick<IGuild, 'id' | 'name' | 'icon' | 'federated'>; onclose: () => void } = $props();

  // only what is changed here is sent, or this would undo what another tab changed meanwhile
  const was = untrack(() => ({
    name: guild.name,
    icon: guild.icon ?? '',
    federated: !!guild.federated,
  }));
  let name = $state(was.name);
  let icon = $state(was.icon);
  let federated = $state(was.federated);
  /** loaded when the address is complete, not with every letter of it */
  let picture = $state(was.icon);
  let saving = $state(false);
  let error = $state('');

  async function save(e: SubmitEvent, close: () => void) {
    e.preventDefault();
    if (saving) return;
    const change = {
      ...(name.trim() !== was.name && { name: name.trim() }),
      ...(icon.trim() !== was.icon && { icon: icon.trim() || null }),
      ...(federated !== was.federated && { federated }),
    };
    if (!Object.keys(change).length) return close();
    saving = true;
    error = '';
    const result = await updateGuild(guild.id, change);
    saving = false;
    if (result.ok) close();
    else error = result.message;
  }
</script>

<Dialog title="Edit server" {onclose}>
  {#snippet children(close)}
    <form onsubmit={(e) => save(e, close)}>
      <label for="edit-server-name">Name</label>
      <input
        id="edit-server-name"
        type="text"
        bind:value={name}
        required
        maxlength="40"
        pattern=".*\S.*"
        title="At least one letter"
        autocomplete="off"
      />
      <label for="edit-server-icon">Picture</label>
      <div class="picture">
        <div class="tile"><ServerIcon {name} icon={picture || null} /></div>
        <input
          id="edit-server-icon"
          type="url"
          bind:value={icon}
          onchange={() => (picture = icon.trim())}
          maxlength="512"
          pattern="https://.+"
          title="An address that starts with https://"
          placeholder="https://"
          autocomplete="off"
          spellcheck="false"
          aria-describedby="edit-server-hint"
        />
      </div>
      <p id="edit-server-hint">
        The web address of a picture. Everyone in the server loads it from there. Leave it empty to
        show the first letters of the name.
      </p>
      {#if $home?.connected}
        <label class="open">
          <input type="checkbox" bind:checked={federated} aria-describedby="edit-server-open" />
          Let people from other Delta servers join
        </label>
        <p id="edit-server-open">
          {federated
            ? 'They join with the address of this server. What is written here is then also stored on their Delta servers.'
            : was.federated
              ? 'Nobody new from other Delta servers can join. People who are in it already stay until you remove or block them.'
              : `Only people with an account on ${$home.domain} can join.`}
        </p>
      {/if}
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="acts">
        <button type="button" class="plain" onclick={close}>Cancel</button>
        <button type="submit" class="btn-primary" aria-disabled={saving}
          >{saving ? 'Saving…' : 'Save'}</button
        >
      </div>
    </form>
  {/snippet}
</Dialog>

<style>
  form {
    margin-top: 16px;
  }
  .picture {
    display: flex;
    gap: 12px;
  }
  /* as it stands on the rail */
  .tile {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    overflow: hidden;
    background: var(--background-hover);
    border-radius: var(--radius-lg);
    font-size: var(--fs-ui);
    font-weight: 700;
  }
  .picture input {
    flex: 1;
    min-width: 0;
    margin-bottom: 6px;
  }
  #edit-server-hint,
  #edit-server-open {
    font-size: var(--fs-ui);
  }
  form .open {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 40px;
    margin-bottom: 0;
  }
  form .open input {
    flex: none;
    width: 18px;
    min-height: 18px;
    height: 18px;
    margin: 0;
  }
  .btn-primary {
    min-height: 40px;
  }
</style>
