<script lang="ts">
  import { chatBox } from '$lib/store.svelte';
  import { error } from '@sveltejs/kit';
  import AstTree from './ASTTree.svelte';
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

  const date = new Date(createdAt);

  // if same author and there is a time difference of 10 minutes
  const GroupUp = $derived(
    lastMessage?.author.id === author.id &&
      date.getTime() - new Date(lastMessage.createdAt).getTime() < 600000,
  );

  if (!content && (embeds?.length || 0) === 0) error(400, 'Message missing content and embeds');
  const shortTime = date.toLocaleTimeString(undefined, { timeStyle: 'short' });
  const lastMessageDate = (lastMessage && new Date(lastMessage?.createdAt || 0)) || date;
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
  <time class="stamp" datetime={date.toISOString()} title={date.toLocaleString()}>
    {shortTime}
  </time>
  <div class="body">
    {#if !GroupUp}
      <div id={author.id} class="author">
        <button
          class="name"
          onclick={() => {
            // TODO: add a way to open the user profile
            // or mention on click (mobile only?)
            $chatBox?.focus();
          }}
        >
          {author.username}
        </button>
        {#if author.bot}<span class="tag">BOT</span>{/if}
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
    margin: 14px 12px 6px 12px;
    color: var(--muted);
    font-size: 12px;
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
    width: calc(var(--gutter-w) - 12px);
  }

  .entry {
    display: grid;
    grid-template-columns: var(--gutter-w) minmax(0, 1fr);
    column-gap: 0;
    padding: 1px 12px 1px 0;
    transition: background-color 0.1s var(--ease-out);
  }
  .entry.lead {
    padding-top: 8px;
  }
  .entry:hover,
  .entry:focus-within {
    background: var(--background-hover);
  }

  /* the custody gutter: every line carries its time, a rule marks the log edge */
  .stamp {
    padding: 3px 10px 0 12px;
    border-right: 1px solid var(--rule);
    color: var(--muted);
    font-size: 12px;
    line-height: 20px;
    text-align: right;
    white-space: nowrap;
    user-select: none;
  }
  .entry:not(.lead) .stamp {
    color: color-mix(in oklab, var(--muted) 75%, transparent);
    transition: color 0.1s var(--ease-out);
  }
  .entry:not(.lead):hover .stamp,
  .entry:not(.lead):focus-within .stamp {
    color: var(--text-color);
  }

  .body {
    min-width: 0;
    padding-left: 12px;
  }
  .author {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 22px;
  }
  .name {
    padding: 0 6px;
    background: none;
    border: 1px solid var(--rule);
    border-radius: 2px;
    font-weight: 700;
    line-height: 20px;
    color: var(--text-color);
  }
  .name:hover {
    background: var(--background-hover);
    border-color: var(--muted);
  }
  .tag {
    padding: 0 5px;
    border: 1px solid var(--muted);
    border-radius: 2px;
    color: var(--muted);
    font-size: 12px;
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
    border-radius: var(--radius);
    border: 1px solid var(--rule);
    pointer-events: none;
  }
</style>
