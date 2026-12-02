<script lang="ts">
  import { onMount } from 'svelte';
  import { writable } from 'svelte/store';
  import { currentUser, messageContainer, messages, theme } from '$lib/store.svelte';
  import { deleteMessage } from '$lib/api/message';
  import { deleteUser } from '$lib/api/user';
  import { AtSign, ClipboardPen, Eye, LockKeyhole, Moon, PencilOff, Sun, Trash2, UserX } from '@lucide/svelte';
  import { goto } from '$app/navigation';
  import { appApi } from '$lib/dm/client';
  import { getProvider } from '$lib/dm/crypto';
  import { openWith } from '$lib/dm/peers';
  import { Roles } from '$lib/types/values';
  import type { IMessage, IUser } from '$lib/types/delta';

  let menu = writable<HTMLElement | undefined>();
  let dialog = writable<HTMLDialogElement | undefined>();
  let opened = writable<boolean>(false);
  let canOpenNative = writable<boolean>(false);

  // which menu is showing: the message menu, or the user menu (right-click on a name or avatar)
  let kind = $state<'message' | 'user'>('message');
  let ClickedMessage = writable<IMessage | undefined>();
  let ClickedUser = $state<Pick<IUser, 'id' | 'username' | 'handle' | 'roles' | 'bot' | 'system'> | undefined>();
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

    const userId = (e.target as Element | null)?.closest('[data-user-target]')?.getAttribute('data-user-target');
    kind = userId ? 'user' : 'message';
    ClickedUser = userId ? $messages.find((m) => m.author.id === userId)?.author : undefined;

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

  // ---- encrypted direct messages: only where the keys can be kept (the app), never with yourself or a bot ----
  const canMessage = $derived(
    getProvider().available && !!ClickedUser && ClickedUser.id !== $currentUser.id && !ClickedUser.bot && !ClickedUser.system,
  );
  async function messageUser() {
    if (!ClickedUser) return;
    const { id } = ClickedUser;
    try {
      const channel = await openWith(appApi(() => null), id);
      goto(`/dm/${channel}?with=${encodeURIComponent(id)}`);
    } catch (e: any) {
      // 403: no server in common, which is the rule for starting a DM
      alert(e?.status === 403 ? 'You can only message people you share a server with.' : (e?.message ?? 'Could not open the conversation.'));
    }
  }

  // ---- user deletion: staff only, confirmed by typing the username ----
  let userDialog = $state<HTMLDialogElement>();
  let typed = $state('');
  let deleting = $state(false);
  let deleteError = $state('');
  let target = $state<Pick<IUser, 'id' | 'username'> | undefined>();
  const isStaff = $derived(!!($currentUser.roles & Roles.STAFF));
  // other staff accounts are not offered for deletion, only regular users
  const canDeleteUser = $derived(
    isStaff && !!ClickedUser && ClickedUser.id !== $currentUser.id && !(ClickedUser.roles & Roles.STAFF),
  );
  const matches = $derived(!!target && typed === target.username);

  function askDeleteUser() {
    if (!ClickedUser) return;
    target = { id: ClickedUser.id, username: ClickedUser.username };
    typed = '';
    deleteError = '';
    userDialog?.showModal();
  }

  async function confirmDeleteUser(e: SubmitEvent) {
    e.preventDefault();
    if (!target || !matches || deleting) return;
    deleting = true;
    deleteError = '';
    const result = await deleteUser(target.id);
    deleting = false;
    if (!result.ok) {
      deleteError = result.message;
      return;
    }
    const gone = target.id;
    messages.update((all) => all.filter((m) => m.author.id !== gone));
    userDialog?.close();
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

<dialog bind:this={userDialog} class="dialog" aria-labelledby="delete-user-title">
  <form onsubmit={confirmDeleteUser} class="user-form">
    <p class="dialog-text">
      <span id="delete-user-title" class="dialog-message">Delete user “{target?.username}”?</span>
      <span class="dialog-note">
        This removes the account on the server and cannot be undone. Their messages are removed
        from this view.
      </span>
    </p>
    <label class="type-label" for="delete-user-confirm">
      Type <strong>{target?.username}</strong> to confirm
    </label>
    <input
      id="delete-user-confirm"
      class="type-input"
      type="text"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      bind:value={typed}
    />
    {#if deleteError}<p class="type-error" role="alert">{deleteError}</p>{/if}
    <div class="dialog-actions">
      <button type="button" class="cancel" onclick={() => userDialog?.close()}>Cancel</button>
      <button type="submit" class="confirm" disabled={!matches || deleting}>
        {deleting ? 'Deleting…' : 'Delete user'}
      </button>
    </div>
  </form>
</dialog>

<div
  bind:this={$menu}
  data-open={$opened}
  role="menu"
  class="context-menu animation"
>
  {#if kind === 'user' && ClickedUser}
    <p class="menu-title">{ClickedUser.username}</p>
    <button
      role="menuitem"
      class="item"
      onclick={() => navigator.clipboard.writeText(ClickedUser?.handle ?? '')}
    >
      <AtSign size={16} />
      <span>Copy handle</span>
    </button>
    {#if canMessage}
      <button role="menuitem" class="item" onclick={messageUser}>
        <LockKeyhole size={16} />
        <span>Message (encrypted)</span>
      </button>
    {/if}
    {#if isStaff}
      <button
        role="menuitem"
        class="item"
        onclick={() => navigator.clipboard.writeText(ClickedUser?.id ?? '')}
      >
        <ClipboardPen size={16} />
        <span>Copy user ID (staff)</span>
      </button>
    {/if}
    {#if canDeleteUser}
      <button role="menuitem" class="item danger" onclick={askDeleteUser}>
        <UserX size={16} />
        <span>Delete user (staff)…</span>
      </button>
    {/if}
  {:else}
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
  {/if}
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

  .menu-title {
    margin: 0;
    padding: 6px 10px 4px;
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 700;
    letter-spacing: 0.04em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .user-form .dialog-text {
    white-space: normal;
  }
  .user-form {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .type-label {
    font-size: var(--fs-ui);
  }
  .type-input {
    min-height: 40px;
    padding: 0 10px;
    background: var(--background-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  .type-input:focus-visible {
    border-color: var(--danger);
    outline: 2px solid var(--danger);
    outline-offset: 0;
  }
  .type-error {
    margin: 0;
    color: var(--danger);
    font-size: var(--fs-ui);
  }
  .confirm:disabled {
    opacity: 0.45;
    cursor: not-allowed;
    filter: none;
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
