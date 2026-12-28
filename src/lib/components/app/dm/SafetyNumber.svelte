<script lang="ts">
  import { onMount } from 'svelte';
  import type { Compared, DmService, Safety } from '$lib/dm/service';

  /** The safety number of a conversation, for the two people to compare. `onchange`: they did, or it turned out to have changed. */
  let {
    svc,
    channelId,
    name,
    compared,
    onchange,
    onclose,
  }: {
    svc: DmService;
    channelId: string;
    /** what the other person is called now */
    name: string;
    compared: Compared | undefined;
    onchange: () => void;
    onclose: () => void;
  } = $props();

  let dialog = $state<HTMLDialogElement>();
  let safety = $state<Safety>();
  let error = $state('');

  onMount(async () => {
    dialog?.showModal();
    try {
      safety = await svc.safety(channelId);
      onchange();
    } catch (e: any) {
      error = e?.message ?? 'Could not work out the safety number.';
    }
  });

  async function mark(s: Safety | null) {
    try {
      await svc.compare(channelId, s, name);
      onchange();
      dialog?.close();
    } catch (e: any) {
      error = e?.message ?? 'This could not be saved.';
    }
  }

  const devices = (n: number) => (n === 1 ? '1 device' : `${n} devices`);
  const day = (at: number) => new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' });
</script>

<dialog bind:this={dialog} {onclose} aria-labelledby="safety-title">
  <h2 id="safety-title">Safety number with {name}</h2>
  {#if compared?.changed}
    <p class="changed" role="alert">
      <strong>It changed since you compared it on {day(compared.at)}.</strong>
      One of you uses a device that was not there then. Ask {name} about it when you compare the number
      again.
    </p>
  {:else if compared}
    <p class="same">
      You compared it on {day(compared.at)}{#if compared.name !== name}. This person was called <strong
          >{compared.name}</strong
        > then{/if}.
    </p>
  {/if}
  {#if safety}
    <p class="number">
      {#each safety.number.match(/.{5}/g) ?? [] as group, i (i)}<span>{group}</span>{' '}{/each}
    </p>
    <p>
      Compare it with the number {name} sees in the same place, in person or in a call. If yours is different,
      someone may be reading along.
    </p>
    <p>
      It stands for <strong>{devices(safety.mine.length)} of yours</strong> and
      <strong>{devices(safety.theirs.length)} of {name}</strong>. Check that too: a device that
      neither of you knows can read this chat as well. Yours are listed in
      <a href="/settings">Settings</a>.
    </p>
    {#if safety.gone}
      <p class="small">
        {devices(safety.gone)} that could read this chat before {safety.gone === 1 ? 'is' : 'are'} not
        on the server's list any more, so the number says nothing about {safety.gone === 1
          ? 'it'
          : 'them'}. If neither of you removed a device, someone may have been reading along.
      </p>
    {/if}
  {:else if !error}
    <p role="status">Working out the number…</p>
  {/if}
  {#if error}<p class="form-error" role="alert">{error}</p>{/if}
  <div class="acts">
    {#if safety && (!compared || compared.changed)}
      <button type="button" class="btn-primary" onclick={() => mark(safety!)}
        >The numbers are the same</button
      >
    {/if}
    <button type="button" class="btn-link" onclick={() => dialog?.close()}>Close</button>
    {#if compared && !compared.changed}
      <button type="button" class="btn-link" onclick={() => mark(null)}>Mark as not compared</button
      >
    {/if}
  </div>
</dialog>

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
    margin: 0 0 12px;
    font-size: var(--fs-h2);
    overflow-wrap: anywhere;
  }
  p {
    margin: 0 0 12px;
    font-size: var(--fs-ui);
  }
  .changed {
    padding: 10px 12px;
    border: 1px solid var(--danger);
    border-radius: var(--radius);
  }
  .changed strong {
    display: block;
    color: var(--danger);
  }
  .same {
    color: var(--ok);
  }
  @media (max-width: 359px) {
    .number {
      font-size: var(--fs-body);
    }
  }
  .number {
    display: grid;
    grid-template-columns: repeat(4, auto);
    justify-content: space-between;
    gap: 8px;
    padding: 14px 16px;
    background: var(--background-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    font-family: var(--font-mono);
    font-size: var(--fs-h2);
    font-weight: 600;
    user-select: all;
  }
  .small {
    color: var(--muted);
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    margin-top: 16px;
  }
</style>
