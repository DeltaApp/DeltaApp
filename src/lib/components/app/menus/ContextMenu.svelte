<script lang="ts">
  import { onMount } from 'svelte';
  import { writable } from 'svelte/store';
  import { currentUser, messageContainer, messages, theme } from '$lib/store.svelte';
  import { deleteMessage } from '$lib/api/message';
  import { ClipboardPen, Eye, Moon, PencilOff, Sun, Trash2 } from '@lucide/svelte';
  import { Roles } from '$lib/types/values';

  let menu = writable<HTMLElement | undefined>();
  let dialog = writable<HTMLDialogElement | undefined>();
  let opened = writable<boolean>(false);
  let canOpenNative = writable<boolean>(false);

  let ClickedMessage = writable<IMessage | undefined>();
  let ClickedElement = writable<HTMLElement | null>(null);

  onMount(() => {
    // hide menu if its open
    document.addEventListener('click', () => {
      $ClickedElement?.style.removeProperty('background-color');

      if ($dialog && $dialog.open)
        if (!$dialog.dataset.toggle) {
          $dialog.close();
        } else {
          $dialog.dataset.toggle = '';
          colorClickedElement();
        }

      opened.set(false);
    });
    // open the context menu
    $messageContainer.addEventListener('contextmenu', contextMenu);
  });

  function colorClickedElement() {
    if ($ClickedElement)
      $ClickedElement.style.setProperty(
        'background-color',
        'color-mix(in oklab, var(--background-hover) 50%, var(--higher-color) 30%)',
      );
  }

  function contextMenu(e: MouseEvent) {
    if ($canOpenNative || !$menu) {
      opened.set(false);
      canOpenNative.set(false);
      return;
    }

    // check if a message was the target clicked, if not ignore
    const messageParent = document
      .querySelectorAll(`div[id^="m"]`)
      .values()
      .filter((query) => query.contains(e.target as Node))
      .toArray();
    const message = $messages.find((m) => messageParent.find((element) => m.id === element.id));

    if (!messageParent || !message) return;
    // set the clicked message
    ClickedMessage.set(message);

    ClickedElement.update((old) => {
      // remove the old highlight
      if (old) {
        old.style.removeProperty('background-color');
      }
      return document.querySelector(`div[id="${message?.id}"]`);
    });

    colorClickedElement();

    e.preventDefault();

    // Calculate the dimensions of the menu
    //? Displaying it since `display: none` elements return 0
    $menu.style.display = 'block';
    const menuWidth = $menu.clientWidth;
    const menuHeight = $menu.clientHeight;
    $menu.style.display = '';

    // Determine position for the menu
    let posX = e.pageX;
    let posY = e.pageY;

    // Check if the menu goes beyond the right edge of the window
    if (posX + menuWidth >= window.innerWidth) {
      posX = window.innerWidth - menuWidth * 1.1;
    }

    // Check if the menu goes beyond the bottom edge of the window
    if (posY + menuHeight >= window.innerHeight) {
      posY = window.innerHeight - menuHeight;
    }

    // Set the position of the menu
    $menu.style.left = posX + 'px';
    $menu.style.top = posY + 'px';

    // show menu
    opened.set(true);
  }

  const canDeleteMessages = $derived(
    $ClickedMessage?.author.id === $currentUser.id ||
      $currentUser.guilds.find(
        (guild) => guild.id === $ClickedMessage?.guildId && guild.ownerId === $currentUser.id,
      ),
  );
</script>

<dialog
  bind:this={$dialog}
  class="dialog"
  aria-label="Confirmation"
  onclose={() => {
    $ClickedElement?.style.removeProperty('background-color');
    if (!$dialog) return;
    Object.keys($dialog.dataset).map((key) => delete $dialog?.dataset[key]);
  }}
>
  <p class="dialog-text">
    <span class="dialog-message">{$dialog?.dataset.message || 'Are you sure?'}</span>
    {#if $dialog?.dataset.note}
      <span class="dialog-note">{$dialog?.dataset.note}</span>
    {/if}
  </p>
  {#if $dialog?.dataset.buttons !== 'false'}
    <form method="dialog" class="dialog-actions">
      <button type="reset" class="cancel">Cancel</button>
      <!-- svelte-ignore a11y_autofocus -->
      <button
        type="submit"
        class="confirm"
        autofocus
        onclick={() => {
          if (!$dialog) return;
          // actions switch
          switch ($dialog.dataset.action) {
            case 'delete':
              if ($ClickedMessage) deleteMessage($ClickedMessage);
              break;
            default:
              break;
          }
        }}
      >
        Confirm
      </button>
    </form>
  {/if}
</dialog>

<div
  bind:this={$menu}
  data-open={$opened}
  role="menu"
  class="context-menu animation"
>
  <!-- TODO: Move this into settings -->
  <button role="menuitem" onclick={() => theme.set($theme === 'dark' ? 'light' : 'dark')} class="item">
    {#if $theme == 'light'}
      <Moon size={16} />
      <span>Dark mode</span>
    {:else}
      <Sun size={16} />
      <span>Light mode</span>
    {/if}
  </button>
  <button
    role="menuitem"
    class="item"
    onclick={() => {
      if ($dialog) {
        $dialog.dataset.toggle = 'clipboard';
        $dialog.dataset.message = 'Message link copied to the clipboard.';
        $dialog.dataset.buttons = 'false';
        $dialog.showModal();
        setTimeout(() => $dialog?.close(), 1000);
      }

      navigator.clipboard.writeText(
        `https://deltaapp.net/channels/${$ClickedMessage!.guildId || '@me'}/${$ClickedMessage!.channelId}/${$ClickedMessage!.id}`,
      );
    }}
  >
    <ClipboardPen size={16} />
    <span>Copy message link</span>
  </button>
  {#if canDeleteMessages || $currentUser.roles & Roles.STAFF}
    <button
      role="menuitem"
      class="item danger"
      data-dialog
      onclick={(e) => {
        if (e.shiftKey) return deleteMessage($ClickedMessage!);
        if (!$dialog) return;
        $dialog.dataset.toggle = 'delete';
        $dialog.dataset.message = 'Delete this message?';
        $dialog.dataset.note = 'Hold Shift while clicking Delete to skip this prompt.';
        $dialog.dataset.action = 'delete';
        $dialog.showModal();
      }}
    >
      <Trash2 size={16} />
      <span>
        Delete message {!canDeleteMessages && $currentUser.roles & Roles.STAFF ? '(staff)' : ''}
      </span>
    </button>
  {/if}
  {#if $currentUser.roles & Roles.STAFF}
    <button
      role="menuitem"
      class="item"
      onclick={() => {
        if (!$dialog) return;
        $dialog.dataset.toggle = 'view';
        $dialog.dataset.message = $ClickedMessage?.content || 'No Content';
        $dialog.dataset.buttons = 'false';
        $dialog.showModal();
      }}
    >
      <Eye size={16} />
      <span>See raw content</span>
    </button>
  {/if}
  <button
    role="menuitem"
    class="item"
    onclick={() => {
      canOpenNative.set(true);
    }}
  >
    <PencilOff size={16} />
    <span>Use native menu</span>
  </button>
</div>

<style>
  .animation[data-open='false'] {
    animation-name: exit;
    animation-duration: 0.12s;
    --tw-exit-opacity: 0;
    --tw-exit-scale: 0.97;
  }
  .animation[data-open='true'] {
    animation-name: enter;
    animation-duration: 0.12s;
    --tw-enter-opacity: 0.6;
    --tw-enter-scale: 0.97;
  }
  .context-menu {
    position: absolute;
    z-index: 1000000;
    min-width: 200px;
    padding: 4px;
    background: var(--higher-color);
    color: var(--text-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.3);
  }
  .context-menu[data-open='false'] {
    display: none;
  }
  .context-menu[data-open='true'] {
    display: block;
  }
  .item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 34px;
    padding: 0 10px;
    background: none;
    border: 0;
    border-radius: var(--radius-sm);
    font-size: var(--fs-ui);
    text-align: left;
    user-select: none;
  }
  .item:hover,
  .item:focus-visible {
    background: var(--background-hover);
  }
  .item.danger {
    color: var(--danger);
  }
  .item.danger:hover {
    background: color-mix(in oklab, var(--danger) 16%, var(--higher-color));
  }

  .dialog {
    min-width: 280px;
    max-width: min(420px, calc(100vw - 32px));
    padding: 20px;
    background: var(--higher-color);
    color: var(--text-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    box-shadow: 0 16px 48px rgb(0 0 0 / 0.4);
  }
  .dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  .dialog-text {
    margin: 0 0 16px;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  .dialog-message {
    display: block;
    font-weight: 700;
  }
  .dialog-note {
    display: block;
    margin-top: 4px;
    color: var(--muted);
    font-size: var(--fs-label);
  }
  .dialog-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .cancel,
  .confirm {
    min-height: 36px;
    padding: 0 16px;
    border-radius: var(--radius);
    font-weight: 700;
  }
  .cancel {
    background: none;
    border: 1px solid var(--rule);
  }
  .cancel:hover {
    background: var(--background-hover);
  }
  .confirm {
    background: var(--danger-fill);
    color: #fff;
    border: 1px solid var(--danger-fill);
  }
  .confirm:hover {
    filter: brightness(1.12);
  }
</style>
