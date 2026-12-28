<script module lang="ts">
  // what was being written in each channel, so switching neither loses it nor carries it along. Memory only.
  const drafts = new Map<string, string>();
</script>

<script lang="ts">
  import GifPicker from './GifPicker.svelte';
  import EmojiPicker from './EmojiPicker.svelte';
  import { serverInfo } from '$lib/api/host';
  import { SendHorizontal, Smile } from '@lucide/svelte';
  import { queueSend } from '$lib/api/outbox';
  import { onDestroy } from 'svelte';
  import { get } from 'svelte/store';
  import LengthCount from './LengthCount.svelte';
  import Outbox from './Outbox.svelte';
  import { emojiSrc } from '$lib/emoji';
  import { loadCatalog, suggestEmoji, type Catalog, type EmojiEntry } from '$lib/emoji/catalog';
  import { MAX_MESSAGE, messageLength } from '$lib/mentions';
  import { chatBox, draft, heights } from '$lib/store.svelte';

  let { guildId, channelId }: { guildId: string; channelId: string } = $props();

  let writingIn = '';
  $effect.pre(() => {
    if (channelId === writingIn) return;
    if (writingIn) drafts.set(writingIn, get(draft) ?? '');
    writingIn = channelId;
    draft.set(drafts.get(channelId) ?? '');
  });
  onDestroy(() => drafts.set(writingIn, get(draft) ?? ''));

  const length = $derived(messageLength($draft ?? ''));

  // send message
  function OnClickSend() {
    const message = $draft?.trim();
    if (!message || length > MAX_MESSAGE) return;
    draft.set('');
    sug = undefined;
    // tracked in the outbox: a failure shows Retry/Edit instead of losing the message
    queueSend({ content: message, guildId, channelId });
  }

  // ---- :shortcode suggestions (type ":jo" and pick an emoji) ----
  type Suggest = { items: EmojiEntry[]; index: number; node: Text; start: number; end: number };
  let sug = $state<Suggest>();
  let catalog: Catalog | undefined;
  let dismissed = '';

  async function updateSuggest() {
    const sel = window.getSelection();
    const node = sel?.anchorNode;
    if (
      !sel ||
      !sel.isCollapsed ||
      !node ||
      node.nodeType !== Node.TEXT_NODE ||
      !$chatBox?.contains(node)
    ) {
      sug = undefined;
      return;
    }
    const upto = (node as Text).data.slice(0, sel.anchorOffset);
    const m = /(^|\s):([a-z0-9_+-]{2,})$/i.exec(upto);
    if (!m || m[2] === dismissed) {
      sug = undefined;
      return;
    }
    catalog ??= await loadCatalog().catch(() => undefined);
    if (!catalog) return;
    const items = suggestEmoji(catalog, m[2]);
    const start = upto.length - m[2].length - 1;
    sug = items.length
      ? {
          items,
          index: Math.min(sug?.index ?? 0, items.length - 1),
          node: node as Text,
          start,
          end: upto.length,
        }
      : undefined;
  }

  function acceptSuggest(entry: EmojiEntry) {
    if (!sug) return;
    const range = document.createRange();
    range.setStart(sug.node, sug.start);
    range.setEnd(sug.node, sug.end);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    if (!document.execCommand('insertText', false, entry[0] + ' '))
      draft.set(($draft ?? '').replace(/:[a-z0-9_+-]{2,}$/i, entry[0] + ' '));
    sug = undefined;
  }

  // one popover at a time above the composer
  let panel = $state<'gif' | 'emoji' | null>(null);
  let composer = $state<HTMLDivElement>();
  let saved: Range | null = null;

  function toggle(which: 'gif' | 'emoji') {
    if (panel === which) return close();
    // remember the caret: opening the picker moves focus away from the input
    const sel = window.getSelection();
    saved =
      sel && sel.rangeCount && $chatBox?.contains(sel.anchorNode)
        ? sel.getRangeAt(0).cloneRange()
        : null;
    panel = which;
  }

  // the server can switch GIF search off while a picker is open
  $effect(() => {
    if (!$serverInfo.gif.enabled && panel === 'gif') panel = null;
  });

  function close(refocus = true) {
    panel = null;
    if (refocus) $chatBox?.focus();
  }

  function insertEmoji(glyph: string) {
    const box = $chatBox;
    if (!box) return;
    box.focus();
    const sel = window.getSelection();
    if (saved && sel) {
      sel.removeAllRanges();
      sel.addRange(saved);
    }
    // execCommand keeps the caret, undo history and the bound draft in sync
    if (!document.execCommand('insertText', false, glyph)) draft.set(($draft ?? '') + glyph);
    const cur = window.getSelection();
    saved = cur && cur.rangeCount ? cur.getRangeAt(0).cloneRange() : null;
  }

  $effect(() => {
    if (!panel) return;
    const away = (e: PointerEvent) => {
      if (!composer?.contains(e.target as Node)) close(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  });
</script>

<div bind:offsetHeight={heights[1]} bind:this={composer} class="composer">
  <button
    type="button"
    title="Emoji"
    class={['tool', { on: panel === 'emoji' }]}
    aria-label="Emoji"
    aria-haspopup="dialog"
    aria-expanded={panel === 'emoji'}
    onclick={() => toggle('emoji')}
  >
    <Smile size={20} style="pointer-events: none" />
  </button>
  {#if $serverInfo.gif.enabled}
    <button
      type="button"
      title="Search GIFs"
      class={['tool', { on: panel === 'gif' }]}
      aria-label="GIFs"
      aria-haspopup="dialog"
      aria-expanded={panel === 'gif'}
      onclick={() => toggle('gif')}
    >
      <span class="gif-tag">GIF</span>
    </button>
  {/if}
  <Outbox {channelId} />
  {#if sug}
    <ul class="suggest" role="listbox" aria-label="Emoji suggestions">
      {#each sug.items as entry, i (entry[1])}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li
          role="option"
          aria-selected={i === sug.index}
          class={{ on: i === sug.index }}
          onpointerdown={(e) => {
            e.preventDefault();
            acceptSuggest(entry);
          }}
          onpointerenter={() => sug && (sug.index = i)}
        >
          <img src={emojiSrc(entry[1])} alt="" width="22" height="22" draggable="false" />
          <span class="code">:{entry[2].replace(/[^a-z0-9]+/gi, '_').toLowerCase()}:</span>
        </li>
      {/each}
    </ul>
  {/if}
  {#if panel}
    <div
      class="popover"
      role="dialog"
      aria-label={panel === 'gif' ? 'GIF picker' : 'Emoji picker'}
      style="max-height: min(440px, calc(var(--app-h, 100dvh) - {heights[1]}px - var(--bar-h) - 16px));"
    >
      {#if panel === 'gif'}
        <GifPicker {guildId} {channelId} onclose={() => close()} />
      {:else}
        <EmojiPicker onpick={insertEmoji} />
      {/if}
    </div>
  {/if}
  <div class="input">
    <div
      id="composer-input"
      role="textbox"
      aria-multiline="true"
      aria-label="Message"
      contenteditable="plaintext-only"
      tabindex="0"
      bind:this={$chatBox}
      class="box"
      placeholder="Write a message"
      data-empty={!$draft}
      spellcheck="true"
      bind:textContent={$draft}
      oninput={(e) => {
        dismissed = '';
        updateSuggest();
        // TODO : Show a select menu above the chatbox for mentions
        // e.currentTarget.innerHTML = highlight($draft);
        // const sel = window.getSelection();
        // if (sel) {
        //   const range = document.createRange();
        //   range.selectNodeContents(e.currentTarget);
        //   range.collapse(false);
        //   sel.removeAllRanges();
        //   sel.addRange(range);
        // }
      }}
      onblur={() => setTimeout(() => (sug = undefined), 120)}
      onkeydown={(e) => {
        if (e.isComposing) return;
        if (sug) {
          const n = sug.items.length;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            sug.index = (sug.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
            return;
          }
          if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            acceptSuggest(sug.items[sug.index]);
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            dismissed = /:([a-z0-9_+-]{2,})$/i.exec(sug.node.data.slice(0, sug.end))?.[1] ?? '';
            sug = undefined;
            return;
          }
        }
        if (/Mobi/.test(navigator.userAgent)) return;
        if (!e.shiftKey && e.key === 'Enter') {
          e.preventDefault();
          OnClickSend();
        }
        return;
      }}
    ></div>
    <LengthCount {length} />
  </div>
  <button
    type="button"
    title="Send"
    onclick={(e) => {
      e.preventDefault();
      OnClickSend();
      $chatBox?.focus();
    }}
    class="send"
    aria-label="Send"
    disabled={length > MAX_MESSAGE}
  >
    <SendHorizontal size={20} style="pointer-events: none" />
  </button>
</div>

<style>
  .composer {
    position: relative;
    display: flex;
    align-items: flex-end;
    flex-wrap: wrap;
    gap: 6px;
    width: 100%;
    padding: 6px 12px;
    background: var(--higher-color);
    border-top: 1px solid var(--rule);
  }
  .tool,
  .send {
    flex: none;
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border: 1px solid transparent;
    border-radius: var(--radius);
    background: none;
    transition:
      background-color 0.12s var(--ease-out),
      color 0.12s var(--ease-out);
  }
  .tool {
    color: var(--muted);
  }
  .tool:hover:not(:disabled) {
    background: var(--background-hover);
    color: var(--text-color);
  }
  .gif-tag {
    padding: 0 5px;
    border: 1px solid currentColor;
    border-radius: var(--radius-sm);
    font-size: var(--fs-label);
    font-weight: 800;
    letter-spacing: 0.06em;
    line-height: 20px;
    pointer-events: none;
  }
  .send {
    background: var(--accent);
    color: var(--accent-ink);
  }
  .send:hover:not(:disabled) {
    filter: brightness(1.1);
  }
  .send:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .tool.on {
    background: var(--background-hover);
    color: var(--text-color);
  }
  .popover {
    position: absolute;
    left: 12px;
    bottom: calc(100% + 8px);
    z-index: 20;
    display: flex;
    flex-direction: column;
    width: min(26rem, calc(100vw - 24px));
    height: 440px;
    overflow: hidden;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius-lg);
    box-shadow: 0 12px 32px rgb(0 0 0 / 0.32);
    animation: pop 0.14s var(--ease-out);
  }
  .suggest {
    position: absolute;
    left: 12px;
    bottom: calc(100% + 8px);
    z-index: 21;
    min-width: min(18rem, calc(100vw - 24px));
    max-width: calc(100vw - 24px);
    margin: 0;
    padding: 4px;
    list-style: none;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius-lg);
    box-shadow: 0 12px 32px rgb(0 0 0 / 0.32);
  }
  .suggest li {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 36px;
    padding: 0 10px;
    border-radius: var(--radius);
    cursor: pointer;
  }
  .suggest li.on {
    background: var(--background-hover);
  }
  .suggest .code {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--fs-ui);
  }
  @keyframes pop {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  .input {
    flex: 1;
    min-width: 0;
    background: var(--background-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    transition: border-color 0.12s var(--ease-out);
  }
  .input:hover {
    border-color: var(--muted);
  }
  .input:focus-within {
    border-color: var(--accent);
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }
  .box {
    position: relative;
    min-height: 38px;
    max-height: 298px;
    padding: 9px 12px;
    overflow-y: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    outline: none;
  }
  .box[data-empty='true']::before {
    position: absolute;
    content: attr(placeholder);
    color: var(--muted);
    pointer-events: none;
  }
</style>
