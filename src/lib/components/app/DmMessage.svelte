<script lang="ts">
  import { LockKeyhole } from '@lucide/svelte';
  import AstTree from './message/ASTTree.svelte';
  import parse from './message/parser/index';

  let {
    text = '',
    at,
    mine = false,
    first = true,
    status = 'ok',
    state = 'sent',
    onaccept,
    onretry,
    ondiscard,
  }: {
    text?: string;
    at: string;
    mine?: boolean;
    /** the first message of a run shows its time under it; later ones show it beside the bubble on hover (always on touch) */
    first?: boolean;
    status?: 'ok' | 'undecryptable' | 'identity';
    state?: 'sent' | 'sending' | 'failed';
    /** only given when the new key is known, so there is something to accept */
    onaccept?: () => void;
    onretry?: () => void;
    ondiscard?: () => void;
  } = $props();

  const date = $derived(new Date(at));
  const clock = $derived(
    date.toLocaleTimeString(undefined, { timeStyle: 'short', hourCycle: 'h23' }),
  );
  // later messages of a run keep their time out of the way: beside the bubble, shown on hover
  const aside = $derived(!first && state === 'sent');
  /** names the message in the Retry and Discard buttons, so several failed ones can be told apart */
  const label = $derived(text.replace(/\s+/g, ' ').trim().slice(0, 40));
</script>

<div class="msg" class:mine class:first data-state={state}>
  <div class="line">
    {#if status === 'ok'}
      <div class="bubble" class:wait={state === 'sending'} class:bad={state === 'failed'}>
        {#each parse(text) as chunk, i (i)}
          <AstTree parse={chunk} />
        {/each}
      </div>
    {:else if status === 'identity'}
      <div class="bubble locked" role="group" aria-label="Locked message">
        <strong><LockKeyhole size={14} aria-hidden="true" /> Safety number changed</strong>
        <p>This message can be read once you accept their new safety number.</p>
        {#if onaccept}<button type="button" class="act" onclick={onaccept}>Review and accept</button
          >{/if}
      </div>
    {:else}
      <div class="bubble locked" role="group" aria-label="Locked message">
        <strong><LockKeyhole size={14} aria-hidden="true" /> Can't be read here</strong>
        <p>This message could not be decrypted on this device.</p>
      </div>
    {/if}
    {#if aside}
      <time class="side" datetime={date.toISOString()} title={date.toLocaleString()}>{clock}</time>
    {/if}
  </div>

  {#if !aside}
    <div class="meta">
      {#if state === 'sending'}
        <span role="status">Sending…</span>
      {:else if state === 'failed'}
        <span class="fail">Not sent</span>
        <span aria-hidden="true">·</span>
        <button type="button" class="link" aria-label={`Retry sending: ${label}`} onclick={onretry}>
          Retry
        </button>
        <span aria-hidden="true">·</span>
        <button type="button" class="link" aria-label={`Discard: ${label}`} onclick={ondiscard}>
          Discard
        </button>
      {:else}
        <time datetime={date.toISOString()} title={date.toLocaleString()}>{clock}</time>
      {/if}
    </div>
  {/if}
</div>

<style>
  .msg {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    max-width: min(78%, 620px);
    min-width: 0;
  }
  .msg.mine {
    align-items: flex-end;
    margin-left: auto;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: 100%;
    min-width: 0;
  }
  .mine .line {
    flex-direction: row-reverse;
  }
  .bubble {
    min-width: 0;
    max-width: 100%;
    padding: 8px 12px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius-lg);
    border-top-left-radius: var(--radius-sm);
    line-height: 1.45;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  .mine .bubble {
    background: var(--accent-soft);
    border-color: color-mix(in oklab, var(--accent) 38%, var(--rule));
    border-top-left-radius: var(--radius-lg);
    border-top-right-radius: var(--radius-sm);
  }
  .msg:not(.first) .bubble {
    border-top-left-radius: var(--radius-lg);
    border-top-right-radius: var(--radius-lg);
  }
  .bubble.wait {
    opacity: 0.65;
  }
  .bubble.bad {
    border-color: var(--danger);
  }
  .locked {
    display: flex;
    flex-direction: column;
    gap: 4px;
    background: transparent;
    border-style: dashed;
    color: var(--muted);
    white-space: normal;
  }
  .locked strong {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text-color);
    font-size: var(--fs-ui);
  }
  .locked p {
    margin: 0;
    font-size: var(--fs-ui);
  }
  .act {
    align-self: flex-start;
    min-height: 32px;
    margin-top: 4px;
    padding: 0 12px;
    background: none;
    border: 1px solid var(--accent);
    border-radius: var(--radius);
    color: var(--accent-text);
    font-weight: 600;
  }
  .act:hover {
    background: var(--accent-soft);
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 16px;
    padding: 0 4px;
    color: var(--muted);
    font-size: var(--fs-label);
  }
  .side {
    flex: none;
    color: var(--muted);
    font-size: var(--fs-label);
    opacity: 0;
    transition: opacity 0.15s var(--ease-out);
  }
  .msg:hover .side,
  .msg:focus-within .side {
    opacity: 1;
  }
  .fail {
    color: var(--danger);
    font-weight: 600;
  }
  .link {
    padding: 0;
    background: none;
    border: 0;
    color: var(--accent-text);
    font-size: inherit;
    text-decoration: underline;
    text-underline-offset: 0.18em;
  }
  @media (pointer: coarse) {
    .link {
      min-height: 32px;
      padding: 0 6px;
    }
  }
  @media (max-width: 800px) {
    .msg {
      max-width: 88%;
    }
  }
  @media (hover: none) {
    /* touch has no hover: keep every time visible rather than hidden behind a gesture */
    .side {
      opacity: 1;
    }
  }
</style>
