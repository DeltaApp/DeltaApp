<script lang="ts">
  import { LockKeyhole } from '@lucide/svelte';
  import type { LocalMessage } from '$lib/dm/service';
  import type { IUser } from '$lib/types/delta';
  import AstTree from '../message/ASTTree.svelte';
  import MessageRow from '../message/MessageRow.svelte';
  import parse from '../message/parser/index';

  let {
    author,
    text,
    at,
    mine,
    lead,
    status,
    state,
    onaccept,
    onretry,
    ondiscard,
  }: {
    author: Pick<IUser, 'username' | 'avatar' | 'domain'>;
    text: string;
    at: string;
    mine: boolean;
    /** starts a run of messages by the same person */
    lead: boolean;
    status: LocalMessage['status'];
    state: 'sent' | 'sending' | 'failed';
    /** only given when the new key is known, so there is something to accept */
    onaccept?: () => void;
    onretry: () => void;
    ondiscard: () => void;
  } = $props();

  /** names the message in the Retry and Discard buttons, so several failed ones can be told apart */
  const label = $derived(text.replace(/\s+/g, ' ').trim().slice(0, 40));
</script>

{#if status === 'device'}
  <p class="device">
    {#if mine}
      <strong>A new device was added to your account.</strong>
      If that was not you, remove it and sign out every other device in
      <a href="/settings">Settings</a>.
    {:else}
      <strong>{author.username} started using a new device.</strong>
      If they did not add one, ask them in person or in a call.
    {/if}
  </p>
{:else if status === 'expired'}
  <p class="device">
    <strong>Messages that were here have disappeared.</strong>
    The server said that their time was up.
  </p>
{:else}
  <MessageRow {author} {at} {lead} what={status + text} data-state={state}>
    {#if status === 'deleted'}
      <div class="sealed">This message was deleted.</div>
    {:else if status === 'ok'}
      <div class={['said', { wait: state === 'sending' }]}>
        {#each parse(text) as chunk, i (i)}
          <AstTree parse={chunk} />
        {/each}
      </div>
      {#if state === 'sending'}
        <span class="sending" role="status">Sending…</span>
      {:else if state === 'failed'}
        <div class="failed">
          <span>Not sent</span>
          <button type="button" aria-label={`Retry sending: ${label}`} onclick={onretry}
            >Retry</button
          >
          <button type="button" aria-label={`Discard: ${label}`} onclick={ondiscard}>Discard</button
          >
        </div>
      {/if}
    {:else}
      <div class="sealed" role="group" aria-label="Locked message">
        <LockKeyhole size={14} aria-hidden="true" />
        {#if status === 'identity'}
          <strong>Safety number changed.</strong> This message can be read once you accept their new
          safety number.
          {#if onaccept}<div>
              <button type="button" onclick={onaccept}>Review and accept</button>
            </div>{/if}
        {:else}
          <strong>Can't be read here.</strong> This message could not be decrypted on this device.
        {/if}
      </div>
    {/if}
  </MessageRow>
{/if}

<style>
  .device {
    margin: 12px 16px 4px;
    color: var(--muted);
    font-size: var(--fs-ui);
    text-align: center;
    text-wrap: balance;
  }
  .device strong {
    font-weight: 600;
  }

  /* inline, so "Sending…" follows the last word and the log does not jump when it goes away */
  .said {
    display: inline;
  }
  .said.wait {
    opacity: 0.65;
  }
  .sending {
    margin-left: 4px;
    color: var(--muted);
    font-size: var(--fs-label);
  }

  .failed {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 0 4px;
    color: var(--danger);
    font-size: var(--fs-ui);
    font-weight: 600;
  }
  .sealed {
    color: var(--muted);
    font-size: var(--fs-ui);
    line-height: 22px;
    white-space: normal;
  }
  .sealed :global(svg) {
    margin-right: 2px;
    vertical-align: -2px;
  }
  .sealed strong {
    color: var(--text-color);
  }
  .sealed div {
    padding: 4px 0;
  }
  button {
    min-height: 28px;
    padding: 0 10px;
    background: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius-sm);
    color: var(--text-color);
    font-weight: 600;
  }
  .failed button {
    border-color: currentColor;
    color: inherit;
  }
  button:hover {
    background: var(--background-hover);
  }
  @media (pointer: coarse) {
    button {
      min-height: 40px;
    }
  }
</style>
