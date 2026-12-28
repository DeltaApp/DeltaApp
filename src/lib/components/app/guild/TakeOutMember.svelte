<script lang="ts">
  import { announce } from '$lib/a11y';
  import { blockDomain, blockUser, removeMember } from '$lib/api/guilds';
  import type { IGuild, IUser } from '$lib/types/delta';
  import Dialog from '../Dialog.svelte';

  /** `member`: the person is in the server now, and not only the author of an old message. */
  let {
    user,
    guild,
    block,
    member,
    onclose,
  }: {
    user: Pick<IUser, 'id' | 'username' | 'domain'>;
    guild: Pick<IGuild, 'id' | 'name'>;
    block: boolean;
    member: boolean;
    onclose: () => void;
  } = $props();

  /** not only this person but everyone from their Delta server */
  let whole = $state(false);
  let busy = $state(false);
  let error = $state('');

  async function confirm(e: SubmitEvent, close: () => void) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = '';
    const result = await (whole && user.domain
      ? blockDomain(guild.id, user.domain)
      : (block ? blockUser : removeMember)(guild.id, user.id));
    busy = false;
    if (!result.ok) return void (error = result.message);
    close();
    announce(`${whole ? user.domain : user.username} ${block ? 'is blocked' : 'was removed'}`);
  }
</script>

<Dialog
  title={block
    ? `Block ${user.username} from ${guild.name}?`
    : `Remove ${user.username} from ${guild.name}?`}
  {onclose}
>
  {#snippet children(close)}
    <form onsubmit={(e) => confirm(e, close)}>
      <p>
        {member ? 'They stop getting its messages at once.' : 'They are not in it any more.'}
        {block
          ? 'They cannot join until you unblock them, under "Blocked people" in the menu behind the server\'s name.'
          : `They can come back with the server ${user.domain ? 'address' : 'ID'}. To prevent that, block them instead.`}
        Their messages stay.
      </p>
      {#if block && user.domain}
        <fieldset>
          <legend class="sr-only">Who to block</legend>
          <label><input type="radio" bind:group={whole} value={false} /> Only {user.username}</label
          >
          <label
            ><input type="radio" bind:group={whole} value={true} /> Everyone from {user.domain}, and
            from addresses that end in .{user.domain}</label
          >
        </fieldset>
      {/if}
      {#if error}<p class="form-error" role="alert">{error}</p>{/if}
      <div class="acts">
        <button type="button" class="plain" onclick={close}>Cancel</button>
        <button type="submit" class="go" aria-disabled={busy}>{block ? 'Block' : 'Remove'}</button>
      </div>
    </form>
  {/snippet}
</Dialog>

<style>
  fieldset {
    margin: 0 0 16px;
    padding: 0;
    border: 0;
  }
  form label {
    display: flex;
    gap: 10px;
    margin: 0;
    padding: 6px 0;
    font-weight: 400;
  }
  form input {
    flex: none;
    width: 18px;
    min-height: 18px;
    height: 18px;
    margin: 1px 0 0;
  }
</style>
