<script lang="ts">
  import { openUrl } from '@tauri-apps/plugin-opener';
  import ASTTree from './ASTTree.svelte';
  import Code from './content/Code.svelte';
  import User from './content/User.svelte';
  import { isTauri } from '@tauri-apps/api/core';
  import { goto } from '$app/navigation';
  import { emojiSrc, splitEmoji, useNative } from '$lib/emoji';
  import { linkTarget } from '$lib/links';

  const { parse }: { parse: { type: string } & Record<string, unknown> } = $props();

  const here = () => (typeof location === 'undefined' ? 'http://localhost/' : location.href);

  function open(
    event: MouseEvent & {
      currentTarget: EventTarget & HTMLAnchorElement;
    },
  ) {
    event.preventDefault();
    // TODO: maybe add warnings for external links?
    const link = linkTarget(event.currentTarget.href, here());
    if (!link) return;
    if (isTauri()) {
      openUrl(link.href);
    } else if (link.internal) {
      const url = new URL(link.href);
      goto(url.pathname + url.hash + url.search);
    } else window.open(link.href, '_blank', 'noopener,noreferrer');
  }
</script>

{#if parse.type === 'text'}
  {#each splitEmoji(String(parse.content)) as part}{#if 'glyph' in part}<img
        class="emoji"
        src={emojiSrc(part.file)}
        alt={part.glyph}
        width="22"
        height="22"
        loading="lazy"
        decoding="async"
        draggable="false"
        onerror={useNative}
      />{:else}{part.text}{/if}{/each}
{:else if parse.type === 'blockQuote'}
  <blockquote class="quote">
    {#each parse.content as (typeof parse)[] as p}
      {@const subParse = p as typeof parse}
      <ASTTree parse={subParse} />
    {/each}
  </blockquote>
{:else if parse.type === 'inlineCode'}
  <code class="inline-code">
    {parse.content}
  </code>
{:else if parse.type === 'br'}
  <br />
{:else if parse.type === 'subtext'}
  <span class="sub">
    {#each parse.content as (typeof parse)[] as p}
      {@const subParse = p as typeof parse}
      <ASTTree parse={subParse} />
    {/each}
    <br />
  </span>
{:else if parse.type === 'smoltext'}
  <span class="smol">
    {#each parse.content as (typeof parse)[] as p}
      {@const subParse = p as typeof parse}
      <ASTTree parse={subParse} />
    {/each}
    <br />
  </span>
{:else if parse.type === 'heading'}
  {#if parse.level === 1}
    <h1 class="hd1">
      {#each parse.content as (typeof parse)[] as p}
        {@const subParse = p as typeof parse}
        <ASTTree parse={subParse} />
      {/each}
    </h1>
  {:else if parse.level === 2}
    <h2 class="hd2">
      {#each parse.content as (typeof parse)[] as p}
        {@const subParse = p as typeof parse}
        <ASTTree parse={subParse} />
      {/each}
    </h2>
  {:else if parse.level === 3}
    <h3 class="hd3">
      {#each parse.content as (typeof parse)[] as p}
        {@const subParse = p as typeof parse}
        <ASTTree parse={subParse} />
      {/each}
    </h3>
  {/if}
{:else if parse.type === 'codeBlock'}
  <Code {parse} />
{:else if parse.type === 'strong'}
  <strong>
    {#each parse.content as (typeof parse)[] as p}
      {@const subParse = p as typeof parse}
      <ASTTree parse={subParse} />
    {/each}
  </strong>
{:else if parse.type === 'em'}
  <em>
    {#each parse.content as (typeof parse)[] as p}
      {@const subParse = p as typeof parse}
      <ASTTree parse={subParse} />
    {/each}
  </em>
{:else if parse.type === 'underline'}
  <u>
    {#each parse.content as (typeof parse)[] as p}
      {@const subParse = p as typeof parse}
      <ASTTree parse={subParse} />
    {/each}
  </u>
{:else if parse.type === 'strikethrough'}
  <s>
    {#each parse.content as (typeof parse)[] as p}
      {@const subParse = p as typeof parse}
      <ASTTree parse={subParse} />
    {/each}
  </s>
{:else if parse.type === 'spoiler'}
  <span class="spoiler" role="button" tabindex="0" aria-label="Spoiler, hover or focus to reveal">
    {#each parse.content as (typeof parse)[] as p}
      {@const subParse = p as typeof parse}
      <ASTTree parse={subParse} />
    {/each}
  </span>
{:else if parse.type === 'url' || parse.type === 'autolink'}
  {@const link = linkTarget(String(parse.target), here())}
  {#if link}
    <a
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      onclick={open}
      title={parse.title as string}
    >
      {(parse.content as (typeof parse)[])[0].content}
    </a>
  {:else}
    <span>{(parse.content as (typeof parse)[])[0].content}</span>
  {/if}
{:else if parse.type === 'user'}
  <span class="nowrap"><User name={parse.name as string} /></span>
  <!-- TODO -->
  <!-- {:else if parse.type === 'channel'}
  <span class="whitespace-nowrap inline-block"><Channel id={parse.id as string} /></span>
{:else if parse.type === 'role'}
  <span class="whitespace-nowrap inline-block"><Role id={parse.id as string} /></span> -->
{:else if parse.type === 'everyone'}
  <span class="mention">@everyone</span>
{:else if parse.type === 'here'}
  <span class="mention">@here</span>
{:else}
  <span class="unhandled">Unhandled {parse.type}</span>
{/if}

<style>
  .emoji {
    display: inline-block;
    width: 1.3em;
    height: 1.3em;
    margin: -0.1em 0.05em;
    vertical-align: -0.28em;
    user-select: all;
  }
  .quote {
    margin: 2px 0;
    padding-left: 10px;
    border-left: 2px solid var(--rule);
    color: var(--muted);
  }
  .inline-code {
    padding: 1px 5px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius-sm);
    font-size: 0.9em;
  }
  .sub {
    color: var(--muted);
    font-size: var(--fs-label);
  }
  .smol {
    color: var(--muted);
    /* lonely ass style */
    font-size: 8px;
  }
  .hd1,
  .hd2,
  .hd3 {
    margin: 4px 0 2px;
    line-height: 1.2;
    font-weight: 800;
  }
  .hd1 {
    font-size: var(--fs-h1);
  }
  .hd2 {
    font-size: var(--fs-h2);
  }
  .hd3 {
    font-size: var(--fs-h3);
  }
  .spoiler {
    padding: 0 3px;
    background: var(--rule);
    border-radius: var(--radius-sm);
    filter: blur(5px);
    cursor: pointer;
    transition: filter 0.12s var(--ease-out);
  }
  .spoiler:hover,
  .spoiler:focus-visible {
    filter: none;
    background: transparent;
  }
  .nowrap {
    display: inline-block;
    white-space: nowrap;
  }
  .unhandled {
    color: var(--danger);
  }
</style>
