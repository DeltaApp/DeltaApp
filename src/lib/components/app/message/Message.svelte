<script lang="ts">
  import { chatBox } from '$lib/store.svelte';
  import { error } from '@sveltejs/kit';
  import AstTree from './ASTTree.svelte';
  import UserAvatar from '../UserAvatar.svelte';
  import parse from './parser/index';
  import type { IMessage } from '$lib/types/delta';

  let {
    id,
    content,
    embeds,
    author,
    createdAt,
    ephemeral,
    lastMessage,
  }: Pick<IMessage, 'id' | 'author' | 'createdAt'> &
    Partial<Pick<IMessage, 'content' | 'embeds' | 'ephemeral'>> & {
      lastMessage?: IMessage;
    } = $props();

  // svelte-ignore state_referenced_locally
  if (!content && (embeds?.length || 0) === 0) error(400, 'Message missing content and embeds');

  const date = $derived(new Date(createdAt));

  // if same author and there is a time difference of 10 minutes
  const GroupUp = $derived(
    lastMessage?.author.id === author.id &&
      date.getTime() - new Date(lastMessage.createdAt).getTime() < 600000,
  );

  const shortTime = $derived(
    date.toLocaleTimeString(undefined, { timeStyle: 'short', hour12: false }),
  );
  const lastMessageDate = $derived((lastMessage && new Date(lastMessage?.createdAt || 0)) || date);
  const isSameDay = $derived(
    lastMessageDate.getDate() === date.getDate() &&
      lastMessageDate.getMonth() === date.getMonth() &&
      lastMessageDate.getFullYear() === date.getFullYear(),
  );
</script>

{#if !isSameDay}
  <div class="day" role="separator" aria-label={date.toDateString()}>
    <span class="tnum">
      {date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
    </span>
  </div>
{/if}

<!-- TODO: finish ephemeral shiz -->
<div {id} class="entry" class:lead={!GroupUp} style={ephemeral ? 'display: none;' : ''}>
  <div class="lane">
    {#if !GroupUp}
      <span class="avatar-target" data-user-target={author.id}><UserAvatar {author} size={36} /></span>
    {:else}
      <time class="stamp" datetime={date.toISOString()} title={date.toLocaleString()}>
        {shortTime}
      </time>
    {/if}
  </div>
  <div class="body">
    {#if !GroupUp}
      <div id={author.id} class="author">
        <button
          class="name"
          data-user-target={author.id}
          onclick={() => {
            // TODO: add a way to open the user profile
            // or mention on click (mobile only?)
            $chatBox?.focus();
          }}
        >
          {author.username}
        </button>
        {#if author.bot}<span class="tag">BOT</span>{/if}
        <time class="when" datetime={date.toISOString()} title={date.toLocaleString()}>
          {shortTime}
        </time>
      </div>
    {/if}

    <div class="content">
      {#if content}
        {#each parse(content) as chunk, i (i)}
          <AstTree parse={chunk} />
        {/each}
      {/if}

      {#if embeds && embeds.length > 0}
        <div class="embeds">
          {#each embeds as embed}
            {#if embed.type === 'image'}
              <img
                src={embed.image!.url}
                alt="Image shared by {author.username}"
                width={embed.image!.width}
                height={embed.image!.height}
                loading="lazy"
              />
            {/if}
          {/each}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .day {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 14px 16px 6px 16px;
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 600;
    pointer-events: none;
    user-select: none;
  }
  .day::before,
  .day::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--rule);
  }
  .day::before {
    flex: none;
    width: calc(var(--lane-w) - 12px);
  }

  .entry {
    display: grid;
    grid-template-columns: var(--lane-w) minmax(0, 1fr);
    padding: 1px 12px 1px 12px;
    margin: 0 4px;
    border-radius: var(--radius);
    transition: background-color 0.1s var(--ease-out);
  }
  .entry.lead {
    margin-top: 8px;
    padding-top: 4px;
  }
  .entry:hover,
  .entry:focus-within {
    background: color-mix(in oklab, var(--background-hover) 70%, transparent);
  }

  /* avatar lane: the avatar leads a run, a continuation shows its time on hover */
  .lane {
    padding-top: 2px;
  }
  .avatar-target {
    display: block;
    width: 36px;
    height: 36px;
  }
  /* flex-end so a wide "10:05 PM" overflows to the left, away from the message text */
  .stamp {
    display: flex;
    justify-content: flex-end;
    padding-right: 14px;
    color: transparent;
    font-size: var(--fs-label);
    line-height: 22px;
    text-align: center;
    white-space: nowrap;
    user-select: none;
    transition: color 0.1s var(--ease-out);
  }
  .entry:hover .stamp,
  .entry:focus-within .stamp {
    color: var(--muted);
  }

  .body {
    min-width: 0;
  }
  .author {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-height: 22px;
  }
  .name {
    padding: 0;
    background: none;
    border: 0;
    font-weight: 700;
    line-height: 22px;
    color: var(--text-color);
  }
  .name:hover {
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 0.2em;
  }
  .when {
    color: var(--muted);
    font-size: var(--fs-label);
  }
  .tag {
    padding: 0 5px;
    border: 1px solid var(--muted);
    border-radius: var(--radius-sm);
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 700;
    letter-spacing: 0.06em;
    line-height: 18px;
  }

  .content {
    overflow-wrap: anywhere;
    white-space: pre-line;
    max-width: 75ch;
  }
  .embeds {
    padding: 4px 0 6px;
  }
  .embeds img {
    display: block;
    max-width: min(100%, 420px);
    height: auto;
    border-radius: var(--radius-lg);
    border: 1px solid var(--rule);
    pointer-events: none;
  }
</style>
