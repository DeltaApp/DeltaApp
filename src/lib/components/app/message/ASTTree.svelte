<script lang="ts">
  import { openUrl } from '@tauri-apps/plugin-opener';
  import ASTTree from './ASTTree.svelte';
  import Code from './content/Code.svelte';
  import User from './content/User.svelte';
  import { isTauri } from '@tauri-apps/api/core';
  import { goto } from '$app/navigation';
  import { emojiSrc, splitEmoji, useNative } from '$lib/emoji';
  import { getServer, OFFICIAL_SERVER } from '$lib/api/host';
  import { DELTA_SITES, linkTarget, linkText } from '$lib/links';

  const { parse }: { parse: { type: string } & Record<string, unknown> } = $props();

  const here = () => (typeof location === 'undefined' ? 'http://localhost/' : location.href);
  const target = (raw: string) =>
    linkTarget(raw, here(), getServer() === OFFICIAL_SERVER ? DELTA_SITES : []);
  const link = $derived(
    parse.type === 'url' || parse.type === 'autolink' ? target(String(parse.target)) : undefined,
  );

  function open(
    event: MouseEvent & {
      currentTarget: EventTarget & HTMLAnchorElement;
    },
  ) {
    event.preventDefault();
    // TODO: maybe add warnings for external links?
    const link = target(event.currentTarget.href);
    if (!link) return;
    // What is no page of the app, such as a file next to it, opens beside the chat like any other site.
    if (link.path)
      goto(link.path).catch(() => window.open(link.href, '_blank', 'noopener,noreferrer'));
    else if (isTauri()) openUrl(link.href);
    else window.open(link.href, '_blank', 'noopener,noreferrer');
  }

  /** somebody asked to see the spoiler. An edit draws the whole message anew (`what` in MessageRow), so another one in its place is hidden */
  let shown = $state(false);
  function reveal(event: MouseEvent | KeyboardEvent) {
    if ('key' in event && event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    shown = true;
  }
</script>

{#snippet inner()}
  {#each parse.content as (typeof parse)[] as p}
    <ASTTree parse={p as typeof parse} />
  {/each}
{/snippet}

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
    {@render inner()}
  </blockquote>
{:else if parse.type === 'inlineCode'}
  <code class="inline-code">{parse.content}</code>
{:else if parse.type === 'subtext'}
  <span class="sub">
    {@render inner()}
    <br />
  </span>
{:else if parse.type === 'smoltext'}
  <span class="smol">
    {@render inner()}
    <br />
  </span>
{:else if parse.type === 'heading'}
  {#if parse.level === 1}
    <h1 class="hd1">
      {@render inner()}
    </h1>
  {:else if parse.level === 2}
    <h2 class="hd2">
      {@render inner()}
    </h2>
  {:else if parse.level === 3}
    <h3 class="hd3">
      {@render inner()}
    </h3>
  {/if}
{:else if parse.type === 'codeBlock'}
  <Code {parse} />
{:else if parse.type === 'strong'}
  <strong>
    {@render inner()}
  </strong>
{:else if parse.type === 'em'}
  <em>
    {@render inner()}
  </em>
{:else if parse.type === 'underline'}
  <u>
    {@render inner()}
  </u>
{:else if parse.type === 'strikethrough'}
  <s>
    {@render inner()}
  </s>
{:else if parse.type === 'spoiler'}
  {#if shown}
    <span class="spoiler shown">
      {@render inner()}
    </span>
  {:else}
    <span
      class="spoiler"
      role="button"
      tabindex="0"
      aria-label="Spoiler, press to reveal"
      onclick={reveal}
      onkeydown={reveal}
    >
      <!-- a tap that is meant to show it must not open a link in it, nor may the keyboard or a screen reader get there before -->
      <span inert>{@render inner()}</span>
    </span>
  {/if}
{:else if parse.type === 'url' || parse.type === 'autolink'}
  {#if link}
    <a
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      onclick={open}
      dir="ltr"
      title={link.href}
    >
      {linkText(String(parse.target), link.href)}
    </a>
  {:else}
    <span>{linkText(String(parse.target))}</span>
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
    background: var(--code-ground, var(--higher-color));
    border: 1px solid var(--rule);
    border-radius: var(--radius-sm);
    font-size: 0.9em;
    white-space: pre-wrap;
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
    background: var(--spoiler-ground, var(--rule));
    border-radius: var(--radius-sm);
    filter: blur(5px);
    cursor: pointer;
    transition: filter 0.12s var(--ease-out);
  }
  .spoiler:hover,
  .spoiler:focus-visible,
  .spoiler.shown {
    filter: none;
    background: transparent;
  }
  .spoiler.shown {
    cursor: auto;
  }
  .nowrap {
    display: inline-block;
    white-space: nowrap;
  }
  .unhandled {
    color: var(--danger);
  }
</style>
