<script lang="ts">
  import Tenor from './menus/TenorMenu.svelte';
  import EmojiMenu from './menus/EmojiMenu.svelte';
  import { serverInfo } from '$lib/api/server';
  import { SendHorizontal, Smile } from '@lucide/svelte';
  import { queueSend } from '$lib/api/outbox';
  import Outbox from './Outbox.svelte';
  import { chatBox, draft, heights } from '$lib/store.svelte';

  let { guildId, channelId } = $props();

  // send message
  async function OnClickSend() {
    if (!$chatBox) return;
    const message = $draft?.trim();
    if (!message) return;
    draft.set('');

    // tracked in the outbox: a failure shows Retry/Edit instead of losing the message
    queueSend({ content: message, guildId, channelId });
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
      sel && sel.rangeCount && $chatBox?.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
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

<div bind:clientHeight={heights[1]} bind:this={composer} class="composer">
  <button
    type="button"
    title="Emoji"
    class="tool"
    class:on={panel === 'emoji'}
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
    class="tool"
    class:on={panel === 'gif'}
    aria-label="GIFs"
    aria-haspopup="dialog"
    aria-expanded={panel === 'gif'}
    onclick={() => toggle('gif')}
  >
    <span class="gif-tag">GIF</span>
  </button>
  {/if}
  <Outbox {channelId} />
  {#if panel}
    <div
      class="popover"
      role="dialog"
      aria-label={panel === 'gif' ? 'GIF picker' : 'Emoji picker'}
      style="max-height: min(440px, calc(100dvh - {heights[1]}px - var(--bar-h) - 16px));"
    >
      {#if panel === 'gif'}
        <Tenor {guildId} {channelId} onclose={() => close()} />
      {:else}
        <EmojiMenu onpick={insertEmoji} />
      {/if}
    </div>
  {/if}
  <div
    role="textbox"
    aria-multiline="true"
    aria-label="Message"
    contenteditable="plaintext-only"
    tabindex="0"
    bind:this={$chatBox}
    class="input"
    placeholder="Write a message"
    data-empty={!$draft}
    spellcheck="true"
    bind:textContent={$draft}
    oninput={(e) => {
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
    onkeydown={(e) => {
      if (/Mobi/.test(navigator.userAgent)) return;
      if (!e.shiftKey && e.key === 'Enter') {
        e.preventDefault();
        OnClickSend();
      }
      return;
    }}
  ></div>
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
    padding: 8px 12px;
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
  .send:hover {
    filter: brightness(1.1);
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
  @keyframes pop {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  .input {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 40px;
    max-height: 300px;
    padding: 9px 12px;
    overflow-y: auto;
    background: var(--background-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    outline: none;
    transition: border-color 0.12s var(--ease-out);
  }
  .input:hover {
    border-color: var(--muted);
  }
  .input:focus {
    border-color: var(--accent);
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }
  .input[data-empty='true']::before {
    position: absolute;
    content: attr(placeholder);
    color: var(--muted);
    pointer-events: none;
  }
</style>
