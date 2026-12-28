<script lang="ts">
  import { onMount } from 'svelte';
  import { home, inviteTarget, loadHome, type Target } from '$lib/api/federation';
  import { createGuild, joinGuild, type GuildResult } from '$lib/api/guilds';
  import { openGuild } from '$lib/openGuild';
  import InviteCard from './InviteCard.svelte';

  /** Without `onclose` the forms stand on the page itself, for someone who is in no server yet. */
  let { onclose, busy = $bindable(false) }: { onclose?: () => void; busy?: boolean } = $props();

  let dialog = $state<HTMLDialogElement>();
  let name = $state('');
  let id = $state('');
  /** it can be anywhere, so it is shown before it is joined */
  let found = $state<Target>();
  let error = $state<{ form: 'create' | 'join'; text: string }>();

  onMount(() => dialog?.showModal());

  async function run(form: 'create' | 'join', work: () => Promise<GuildResult>) {
    if (busy) return;
    busy = true;
    error = undefined;
    const result = await work();
    if (!result.ok) {
      busy = false;
      error = { form, text: result.message };
      return;
    }
    const opened = await openGuild(result.id);
    busy = false;
    if (opened) return onclose?.();
    error = {
      form,
      text:
        form === 'create'
          ? 'The server was created, but it could not be opened. Reload the page to see it.'
          : 'You joined the server, but it could not be opened. Try again.',
    };
  }

  async function join() {
    if (!$home) await loadHome(); // before that a link to another server would lead to one of ours
    const target = inviteTarget(id);
    if (target && $home?.connected) return void (found = target);
    run('join', async () =>
      target
        ? joinGuild(target)
        : {
            ok: false,
            message: $home?.connected
              ? 'That is not the address of a server. It looks like g123@example.org.'
              : 'That is not a server ID. It starts with a g, followed by numbers.',
          },
    );
  }
</script>

{#snippet forms()}
  <form
    onsubmit={(e) => {
      e.preventDefault();
      run('create', () => createGuild(name));
    }}
  >
    <label for="server-name">Create a server</label>
    <div class="line">
      <input
        id="server-name"
        type="text"
        bind:value={name}
        required
        maxlength="40"
        autocomplete="off"
        placeholder="Name"
      />
      <button type="submit" class="btn-primary" disabled={busy || !name.trim()}>Create</button>
    </div>
    {#if error?.form === 'create'}<p class="form-error" role="alert">{error.text}</p>{/if}
  </form>
  <form
    onsubmit={(e) => {
      e.preventDefault();
      join();
    }}
  >
    <label for="server-id">Join a server</label>
    <div class="line">
      <input
        id="server-id"
        type="text"
        bind:value={id}
        oninput={() => (found = undefined)}
        required
        autocomplete="off"
        spellcheck="false"
        placeholder={$home?.connected ? 'g123@example.org' : 'g123'}
      />
      <button type="submit" class="btn-primary" disabled={busy || !id.trim()}
        >{$home?.connected ? 'Find' : 'Join'}</button
      >
    </div>
    <small>
      Someone in the server can copy its {$home?.connected ? 'address or invite link' : 'ID'} from the
      menu behind the server's name.
      {#if $home?.connected}It can be on any Delta server that yours is connected to.{/if}
    </small>
    {#if found}<InviteCard target={found} bind:busy onjoined={onclose} />{/if}
    {#if error?.form === 'join'}<p class="form-error" role="alert">{error.text}</p>{/if}
  </form>
{/snippet}

{#if onclose}
  <dialog bind:this={dialog} {onclose} aria-labelledby="add-server">
    <h2 id="add-server">Add a server</h2>
    {@render forms()}
    <button type="button" class="btn-link" onclick={() => dialog?.close()}>Cancel</button>
  </dialog>
{:else}
  <div class="forms">{@render forms()}</div>
{/if}

<style>
  dialog {
    width: min(440px, calc(100vw - 32px));
    padding: 20px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius-lg);
    box-shadow: 0 12px 32px rgb(0 0 0 / 0.32);
    color: var(--text-color);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  h2 {
    margin: 0 0 16px;
    font-size: var(--fs-h2);
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 20px;
  }
  label {
    font-size: var(--fs-ui);
    font-weight: 600;
  }
  .line {
    display: flex;
    gap: 8px;
  }
  input {
    flex: 1;
    min-width: 0;
    min-height: 44px;
    padding: 10px 12px;
    background: var(--background-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  input::placeholder {
    color: var(--muted);
  }
  input:hover {
    border-color: var(--muted);
  }
  input:focus-visible {
    border-color: var(--accent);
    outline-offset: 0;
  }
  small {
    color: var(--muted);
    font-size: var(--fs-ui);
  }
  .forms {
    width: 100%;
    max-width: 440px;
  }
</style>
