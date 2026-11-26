<script lang="ts">
  import Tenor from './menus/TenorMenu.svelte';
  import { SendHorizontal } from '@lucide/svelte';
  import { sendMessage } from '$lib/api/message';
  import { chatBox, draft, heights } from '$lib/store.svelte';

  let { guildId, channelId } = $props();

  // send message
  async function OnClickSend() {
    if (!$chatBox) return;
    const message = $draft?.trim();
    if (!message) return;
    draft.set('');

    await sendMessage({
      content: message,
      guildId,
      channelId,
    });

    return;
  }

  // handle GIF tab click
  async function OnClickGifsTab() {
    const tab = document.getElementById('gifs-tab');
    if (!tab) return;

    if (tab.style.display === 'none') {
      tab.style.display = 'block';
      await new Promise((r) => setTimeout(r, 1));
      tab?.querySelector('input')?.focus();
    } else tab.style.display = 'none';
  }
</script>

<div bind:clientHeight={heights[1]} class="composer">
  <button
    type="button"
    title="Search GIFs"
    class="tool"
    aria-label="GIFs"
    onclick={OnClickGifsTab}
  >
    <span class="gif-tag">GIF</span>
  </button>
  <div
    id="gifs-tab"
    class="gifs"
    style="display: none; max-height: calc(100dvh - {heights[1]}px); bottom: {heights[1]}px;"
  >
    <Tenor {guildId} {channelId} />
  </div>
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
    display: flex;
    align-items: flex-end;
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
    font-size: 12px;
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
  .gifs {
    position: absolute;
    left: 12px;
    width: min(32rem, calc(100vw - 24px));
    overflow-y: auto;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.28);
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
