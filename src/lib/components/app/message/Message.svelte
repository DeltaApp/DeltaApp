<script lang="ts">
  import { ShieldQuestion } from '@lucide/svelte';
  import { describeMessage } from '$lib/a11y';
  import { dayLabel, sameDay, sameRun } from '$lib/dm/format';
  import { openUserMenu } from '../menus/ContextMenu.svelte';
  import AstTree from './ASTTree.svelte';
  import DaySeparator from './DaySeparator.svelte';
  import MessageImage from './MessageImage.svelte';
  import MessageRow from './MessageRow.svelte';
  import parse from './parser/index';
  import type { IMessage } from '$lib/types/delta';

  let {
    id,
    content,
    embeds,
    author,
    createdAt,
    ephemeral,
    mentions,
    unverified,
    lastMessage,
    fresh = false,
    newest,
  }: Pick<IMessage, 'id' | 'author' | 'createdAt'> &
    Partial<Pick<IMessage, 'content' | 'embeds' | 'ephemeral' | 'mentions' | 'unverified'>> & {
      lastMessage?: IMessage;
      /** the line "New messages" is above it, so it starts a run */
      fresh?: boolean;
      /** the last one of the log */
      newest?: boolean;
    } = $props();

  // if same author and there is a time difference of 10 minutes
  const GroupUp = $derived(
    sameRun(lastMessage && { authorId: lastMessage.author.id, createdAt: lastMessage.createdAt }, {
      authorId: author.id,
      createdAt,
    }),
  );
  /** without an id for an account that is gone: there is nothing to do with it */
  const who = $derived(author.deleted ? { username: 'Deleted user', avatar: null } : author);
</script>

{#if !lastMessage || !sameDay(lastMessage.createdAt, createdAt)}
  <DaySeparator label={dayLabel(createdAt)} />
{/if}

<!-- TODO: finish ephemeral shiz -->
<!-- TODO: add a way to open the user profile when a mention is clicked (mobile only?) -->
<MessageRow
  {id}
  author={who}
  at={createdAt}
  lead={!GroupUp || fresh}
  onname={author.deleted ? undefined : (e) => openUserMenu(e, author)}
  menu={describeMessage({ content, embeds, unverified, author: who }).slice(0, 80)}
  {newest}
  what={JSON.stringify([content, embeds, mentions])}
  style={ephemeral ? 'display: none;' : ''}
>
  {#if content}
    {#each parse(content, mentions) as chunk, i (i)}
      <AstTree parse={chunk} />
    {/each}
  {/if}

  {#if embeds && embeds.length > 0}
    <div class="embeds">
      {#each embeds as embed}
        {#if embed.type === 'image' && embed.image}
          <!-- an edit can bring another picture: what was said about the one before does not count for it -->
          {#key embed.image.url}
            <MessageImage
              src={embed.image.url}
              alt="Image shared by {who.username}"
              width={embed.image.width || undefined}
              height={embed.image.height || undefined}
            />
          {/key}
        {/if}
      {/each}
    </div>
  {/if}

  {#if unverified}
    <p class="unproven">
      <ShieldQuestion size={14} aria-hidden="true" />
      <span
        >Not confirmed: {author.domain ?? 'their server'} has not proven yet that this is from {who.username}.</span
      >
    </p>
  {/if}
</MessageRow>

<style>
  .unproven {
    display: flex;
    gap: 6px;
    margin: 2px 0 4px;
    color: var(--muted);
    font-size: var(--fs-label);
  }
  .unproven :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .embeds {
    padding: 4px 0 6px;
  }
</style>
