<script module lang="ts">
  import { emitter } from '$lib/events';

  type MenuUser = Pick<IUser, 'id' | 'username' | 'roles' | 'bot' | 'system' | 'domain'>;
  const askUserMenu = emitter<{ user: MenuUser; x: number; y: number }>();

  /** Show the menu of a user where the mouse is, or at the button that was pressed. */
  export function openUserMenu(e: MouseEvent, user: MenuUser) {
    e.preventDefault();
    e.stopPropagation(); // the click that opens the menu must not close it again
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    // the keyboard gives no pointer position
    askUserMenu.emit({ user, x: e.clientX || box.left, y: e.clientY || box.bottom });
  }

  type MenuChannel = Pick<IChannel, 'id' | 'name' | 'guildId'>;
  /** Show the menu of a channel with unread messages. While nobody listens here, the event opens the menu of the browser. */
  export const askChannelMenu = emitter<{ channel: MenuChannel; event: MouseEvent }>();
</script>

<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { writable } from 'svelte/store';
  import { chatBox, currentUser, messageContainer, messages, theme } from '$lib/store.svelte';
  import { markDeleted, members } from '$lib/api/live';
  import { deleteMessage } from '$lib/api/message';
  import { webAddress } from '$lib/api/host';
  import { markRead } from '$lib/api/unread';
  import { deleteUser } from '$lib/api/user';
  import {
    AtSign,
    Ban,
    CheckCheck,
    ClipboardPen,
    Eye,
    LockKeyhole,
    Moon,
    PencilOff,
    Sun,
    Trash2,
    UserMinus,
    UserX,
  } from '@lucide/svelte';
  import { goto } from '$app/navigation';
  import { appApi } from '$lib/dm/client';
  import { getProvider } from '$lib/dm/crypto';
  import { openWith } from '$lib/dm/peers';
  import { Roles } from '$lib/types/values';
  import type { IChannel, IGuild, IMessage, IUser } from '$lib/types/delta';
  import TakeOutMember from '../guild/TakeOutMember.svelte';
  import UserName from '../UserName.svelte';

  /** the server that is open */
  let { guild }: { guild: IGuild } = $props();

  let menu = writable<HTMLElement | undefined>();
  let dialog = writable<HTMLDialogElement | undefined>();
  let opened = writable<boolean>(false);
  let canOpenNative = writable<boolean>(false);

  // which menu is showing: the message menu, the user menu (right-click on a name or avatar), or the one of a channel in the list
  let kind = $state<'message' | 'user' | 'channel'>('message');
  let ClickedMessage = writable<IMessage | undefined>();
  let ClickedUser = $state<MenuUser | undefined>();
  let ClickedChannel = $state<MenuChannel | undefined>();
  let ClickedElement = writable<HTMLElement | null>(null);

  onMount(() => {
    // hide menu if its open
    const hide = () => {
      $ClickedElement?.style.removeProperty('background-color');

      if ($dialog && $dialog.open)
        if (!$dialog.dataset.toggle) {
          $dialog.close();
        } else {
          $dialog.dataset.toggle = '';
          colorClickedElement();
        }

      close();
    };
    document.addEventListener('click', hide);
    // open the context menu
    const container = $messageContainer;
    container.addEventListener('contextmenu', contextMenu);
    const offAsk = askUserMenu.on(({ user, x, y }) => {
      kind = 'user';
      ClickedUser = user;
      show(x, y);
    });
    const offAskChannel = askChannelMenu.on(({ channel, event }) => {
      event.preventDefault();
      kind = 'channel';
      ClickedChannel = channel;
      show(event.clientX, event.clientY);
    });
    return () => {
      document.removeEventListener('click', hide);
      container.removeEventListener('contextmenu', contextMenu);
      offAsk();
      offAskChannel();
    };
  });

  /** where the focus was when the menu opened */
  let before: HTMLElement | null = null;

  function close() {
    opened.set(false);
    if ($menu?.contains(document.activeElement)) before?.focus({ preventScroll: true });
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.stopPropagation();
      $ClickedElement?.style.removeProperty('background-color');
      return close();
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...($menu?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  }

  function colorClickedElement() {
    if ($ClickedElement)
      $ClickedElement.style.setProperty(
        'background-color',
        'color-mix(in oklab, var(--background-hover) 50%, var(--higher-color) 30%)',
      );
  }

  function contextMenu(e: MouseEvent) {
    // the button of a message has no native menu to give way to
    if (($canOpenNative && e.isTrusted) || !$menu) {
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

    const userId = (e.target as Element | null)
      ?.closest('[data-user-target]')
      ?.getAttribute('data-user-target');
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
    show(e.clientX, e.clientY);
  }

  async function show(posX: number, posY: number) {
    if (!$menu) return;
    await tick(); // the items depend on who or what was clicked, and so does the size

    // Calculate the dimensions of the menu
    //? Displaying it since `display: none` elements return 0
    $menu.style.display = 'block';
    const { offsetWidth, offsetHeight } = $menu;
    $menu.style.display = '';

    // all of it stays inside the window
    posX = Math.min(posX, window.innerWidth - offsetWidth - 8);
    posY = Math.min(posY, window.innerHeight - offsetHeight - 8);

    // Set the position of the menu
    $menu.style.left = posX + 'px';
    $menu.style.top = posY + 'px';

    // show menu
    if (!$menu.contains(document.activeElement))
      before = document.activeElement as HTMLElement | null;
    opened.set(true);
    await tick();
    $menu.querySelector<HTMLElement>('[role=menuitem]')?.focus({ preventScroll: true });
  }

  /** Opens within the click, as `hide` gets that click too. The right buttons are there a moment later. */
  async function openDialog() {
    $dialog?.showModal();
    await tick();
    $dialog?.querySelector<HTMLElement>('[type=submit]')?.focus();
  }

  /** Say something in a dialog that the next click closes. Not at once: the click that led here can still be on its way to `hide`. */
  function tell(text: string) {
    setTimeout(() => {
      if (!$dialog || $dialog.open) return;
      $dialog.dataset.message = text;
      $dialog.dataset.buttons = 'false';
      openDialog();
    });
  }

  async function copy(text: string, done?: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return tell(`Could not copy this: ${text}`);
    }
    if (!done) return;
    tell(done);
    setTimeout(() => $dialog?.close(), 1000);
  }

  async function remove(message: IMessage) {
    // opened from the button of the message, which goes away with it: go on with the next one
    const buttons = [...$messageContainer.querySelectorAll<HTMLElement>('.entry > .more')];
    const at = buttons.indexOf(before!);
    const next = at < 0 ? undefined : (buttons[at + 1] ?? buttons[at - 1] ?? $chatBox);
    try {
      await deleteMessage(message);
    } catch (e: any) {
      // 404: someone else was faster
      if (e?.status !== 404)
        return tell(
          e?.body?.code
            ? `The message was not deleted. ${e.body.message}`
            : e?.status === 403 || e?.status === 401
              ? 'You are not allowed to delete this message.'
              : e?.status === 429
                ? 'Too many tries. Wait a moment, then delete the message again.'
                : 'The message was not deleted. Check your connection and try again.',
        );
    }
    markDeleted(message.id);
    messages.update((all) => all.filter((m) => m.id !== message.id));
    await tick();
    if (document.activeElement === document.body) next?.focus();
  }

  async function read(channel: MenuChannel) {
    if (!(await markRead([channel])))
      tell('Could not mark it as read. Check your connection and try again.');
  }

  // ---- encrypted direct messages: only where the keys can be kept (the app), never with yourself or a bot ----
  const canMessage = $derived(
    getProvider().available &&
      !!ClickedUser &&
      ClickedUser.id !== $currentUser.id &&
      !ClickedUser.bot &&
      !ClickedUser.system,
  );
  async function messageUser() {
    if (!ClickedUser) return;
    const { id, domain } = ClickedUser;
    try {
      const channel = await openWith(
        appApi(() => null),
        id,
      );
      goto(`/dm/${channel}?with=${encodeURIComponent(id)}`);
    } catch (e: any) {
      // 403: no server in common, which is the rule for starting a DM
      const together = domain
        ? `You can only message people from ${domain} you share a server with. A server that everyone on ${domain} is in does not count.`
        : 'You can only message people you share a server with.';
      tell(
        e?.status === 403
          ? together
          : (e?.message ?? 'Could not open the conversation. Try again.'),
      );
    }
  }

  // ---- for the owner of the server: remove someone, or keep them out. Also the author of an old message, who may have left ----
  let takingOut = $state<{ user: MenuUser; guild: IGuild; block: boolean; member: boolean }>();
  const isMember = $derived(
    !!ClickedUser &&
      ($members[guild.id]?.map((u) => u.id) ?? guild.members).includes(ClickedUser.id),
  );
  const canTakeOut = $derived(
    guild.ownerId === $currentUser.id &&
      !!ClickedUser &&
      ClickedUser.id !== $currentUser.id &&
      !ClickedUser.system,
  );

  function askTakeOut(block: boolean) {
    if (!ClickedUser) return;
    // before the dialog opens, so that the focus goes back there when it closes
    close();
    takingOut = { user: ClickedUser, guild, block, member: isMember };
  }

  // ---- user deletion: staff only, confirmed by typing the username ----
  let userDialog = $state<HTMLDialogElement>();
  let typed = $state('');
  let deleting = $state(false);
  let deleteError = $state('');
  let target = $state<Pick<IUser, 'id' | 'username'> | undefined>();
  const isStaff = $derived(!!($currentUser.roles & Roles.STAFF));
  // other staff accounts are not offered for deletion, only regular users. An account on another server is not ours to delete
  const canDeleteUser = $derived(
    isStaff &&
      !!ClickedUser &&
      !ClickedUser.domain &&
      ClickedUser.id !== $currentUser.id &&
      !(ClickedUser.roles & Roles.STAFF),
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
    messages.update((all) =>
      all.map((m) => (m.author.id === gone ? { ...m, author: { ...m.author, deleted: true } } : m)),
    );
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
  aria-labelledby="context-dialog-text"
  onclose={() => {
    $ClickedElement?.style.removeProperty('background-color');
    if (!$dialog) return;
    Object.keys($dialog.dataset).map((key) => delete $dialog?.dataset[key]);
    before?.focus({ preventScroll: true }); // the menu it was opened from is closed
  }}
>
  <p class="dialog-text">
    <span id="context-dialog-text" class="dialog-message"
      >{$dialog?.dataset.message || 'Are you sure?'}</span
    >
    {#if $dialog?.dataset.note}
      <span class="dialog-note">{$dialog?.dataset.note}</span>
    {/if}
  </p>
  <form method="dialog" class="dialog-actions">
    {#if $dialog?.dataset.buttons === 'false'}
      <button type="submit" class="cancel">Close</button>
    {:else}
      <button type="reset" class="cancel">Cancel</button>
      <button
        type="submit"
        class="confirm"
        onclick={() => {
          if (!$dialog) return;
          // actions switch
          switch ($dialog.dataset.action) {
            case 'delete':
              if ($ClickedMessage) remove($ClickedMessage);
              break;
            default:
              break;
          }
        }}
      >
        Delete message
      </button>
    {/if}
  </form>
</dialog>

<dialog
  bind:this={userDialog}
  class="dialog"
  aria-labelledby="delete-user-title"
  onclose={() => before?.focus({ preventScroll: true })}
>
  <form onsubmit={confirmDeleteUser} class="user-form">
    <p class="dialog-text">
      <span id="delete-user-title" class="dialog-message">Delete user "{target?.username}"?</span>
      <span class="dialog-note">
        This removes the account on this Delta server and cannot be undone. Their messages stay,
        without their name. Their name and picture are deleted for good after 90 days.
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

{#if takingOut && takingOut.guild.id === guild.id}
  <TakeOutMember {...takingOut} onclose={() => (takingOut = undefined)} />
{/if}

<div
  bind:this={$menu}
  data-open={$opened}
  role="menu"
  tabindex="-1"
  class="context-menu animation"
  {onkeydown}
>
  {#if kind === 'user' && ClickedUser}
    <p class="menu-title"><UserName user={ClickedUser} /></p>
    {#if ClickedUser.domain}<p class="menu-note">From the Delta server {ClickedUser.domain}</p>{/if}
    <button role="menuitem" class="item" onclick={() => copy(ClickedUser?.username ?? '')}>
      <AtSign size={16} />
      <span>Copy username</span>
    </button>
    {#if canMessage}
      <button role="menuitem" class="item" onclick={messageUser}>
        <LockKeyhole size={16} />
        <span>Message (encrypted)</span>
      </button>
    {/if}
    {#if isStaff}
      <button role="menuitem" class="item" onclick={() => copy(ClickedUser?.id ?? '')}>
        <ClipboardPen size={16} />
        <span>Copy user ID (staff)</span>
      </button>
    {/if}
    {#if canTakeOut}
      {#if isMember}
        <button role="menuitem" class="item danger" onclick={() => askTakeOut(false)}>
          <UserMinus size={16} />
          <span>Remove from server</span>
        </button>
      {/if}
      <button role="menuitem" class="item danger" onclick={() => askTakeOut(true)}>
        <Ban size={16} />
        <span>Block from server</span>
      </button>
    {/if}
    {#if canDeleteUser}
      <button role="menuitem" class="item danger" onclick={askDeleteUser}>
        <UserX size={16} />
        <span>Delete user (staff)</span>
      </button>
    {/if}
  {:else if kind === 'channel' && ClickedChannel}
    <p class="menu-title">#{ClickedChannel.name}</p>
    <button role="menuitem" class="item" onclick={() => read(ClickedChannel!)}>
      <CheckCheck size={16} />
      <span>Mark as read</span>
    </button>
  {:else}
    <!-- TODO: Move this into settings -->
    <button
      role="menuitem"
      onclick={() => theme.set($theme === 'dark' ? 'light' : 'dark')}
      class="item"
    >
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
      onclick={() =>
        copy(
          `${webAddress()}/channels/${$ClickedMessage!.guildId || '@me'}/${$ClickedMessage!.channelId}/${$ClickedMessage!.id}`,
          'Message link copied to the clipboard.',
        )}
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
          if (e.shiftKey) return remove($ClickedMessage!);
          if (!$dialog) return;
          $dialog.dataset.toggle = 'delete';
          $dialog.dataset.message = 'Delete this message?';
          // staff only take it off their own Delta server when it was written on another one
          $dialog.dataset.note =
            canDeleteMessages || !guild.domain
              ? 'It disappears for everyone. This cannot be undone.'
              : `It disappears for everyone on this Delta server, but not on ${guild.domain}. This cannot be undone.`;
          if (matchMedia('(hover: hover)').matches)
            $dialog.dataset.note += '\nHold Shift and choose Delete message to skip this question.';
          $dialog.dataset.action = 'delete';
          openDialog();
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
          $dialog.dataset.message = $ClickedMessage?.content || 'This message has no text.';
          $dialog.dataset.buttons = 'false';
          openDialog();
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
      <span>Use the menu of the browser</span>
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
    position: fixed;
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
    max-width: 280px;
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
  .menu-note {
    max-width: 280px;
    margin: 0;
    padding: 0 10px 6px;
    color: var(--muted);
    font-size: var(--fs-label);
    overflow-wrap: anywhere;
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
