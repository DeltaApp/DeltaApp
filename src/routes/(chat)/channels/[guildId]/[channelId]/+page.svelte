<script lang="ts">
  import JumpToNew from '$lib/components/app/message/JumpToNew.svelte';
  import Message from '$lib/components/app/message/Message.svelte';
  import NewLine from '$lib/components/app/message/NewLine.svelte';
  import { onDestroy, onMount, tick } from 'svelte';
  import type { PageProps } from './$types';
  import MessageBox from '$lib/components/app/composer/MessageBox.svelte';
  import { announce, describeMessage, smoothly } from '$lib/a11y';
  import { isDeleted, liveFrames, pushing, reconnected, sent } from '$lib/api/live';
  import { inc } from '$lib/native/metrics';
  import type { RealtimeMessage } from '$lib/api/realtime';
  import { after as since, attend, clearUnread, looking, reading, seen } from '$lib/api/unread';
  import { newMessages } from '$lib/newMessages.svelte';
  import type { IMessage } from '$lib/types/delta';
  import { WebSocketOP } from '$lib/types/values';
  import { afterNavigate } from '$app/navigation';
  import { navigating } from '$app/state';
  import { getMessages, messagesAfter } from '$lib/api/message';
  import { logEnd, lookAgain } from '$lib/logEnd';
  import {
    currentUser,
    heights,
    messageContainer,
    messageLinking,
    messageLinkingIn,
    messages,
  } from '$lib/store.svelte';
  import { ChevronsDown, Hash } from '@lucide/svelte';

  let { data }: PageProps = $props();

  let loading = $state<boolean>(false);
  let MessageMaxPages = $state<boolean>(false);
  /** earlier messages could not be loaded: the next try is up to the reader, or every scroll would be one */
  let stuck = $state(false);
  /** what the server said about it, when it is up to another one */
  let stuckWhy = $state('');

  let showScrollButton = $state<boolean>(false);
  /** the end of the log is in sight, so it stays there when the log grows */
  let atEnd = true;
  /** why a linked message, or the newest ones, could not be shown */
  let linkFailed = $state('');
  /** showing the messages around a linked one: the newest are not loaded, so live ones have no place here */
  let tempAround = $state<boolean>(false);

  /** the server sends pages of this size, or shorter ones when the messages are very long */
  const PAGE = 100;

  const newest = $derived($messages.findLast((m) => !m.ephemeral)?.id);

  onMount(async () => {
    // const hash = page.url.hash?.replace('#', '');
    // messageLinking.set(hash);
    // load messages
    if (
      !$messages.length &&
      data.messages &&
      !($messageLinking && $messageLinkingIn === data.channel.id)
    )
      showNewest(data.messages);

    // The end stays in view when the log grows or gets less room (a message of any height, a loaded picture, a longer
    // draft, a failed send, the keyboard), unless the reader has scrolled away from it.
    const observer = new ResizeObserver(() => {
      if (atEnd && !following) toEnd();
    });
    observer.observe($messageContainer);
    observer.observe($messageContainer.firstElementChild!);
    // stop observing when leaving the channel (settings, scanner, logout)
    stopObservers = () => observer.disconnect();
  });

  // on page url change or so
  afterNavigate((nav) => {
    // a link to a message whose channel was still loading when this one was opened instead
    if ($messageLinkingIn !== data.channel.id) messageLinking.set('');
    // a link to a message of this channel ends up here
    if (nav.to?.url?.pathname === nav.from?.url?.pathname) return void followLink($messageLinking);
    loading = false;
    stuck = false;
    linkFailed = '';
    showScrollButton = false;
    atEnd = true;
    stopFollowing();
    void tick().then(toEnd); // before it is painted, or the line would be seen in passing
    // if we're just entering the page, we don't need to do anything
    if (nav.type === 'enter') return;
    fresh.reset();
    showNewest(data.messages);
    followLink($messageLinking);
  });

  // ---- unread messages -------------------------------------------------------------------------------

  const theirs = (m: IMessage) => m.author?.id !== $currentUser?.id;
  const fresh = newMessages(
    () => $messages,
    theirs,
    () => MessageMaxPages,
  );
  /** the channel `$messages` is the log of: that changes a moment after `data` */
  let shown = '';

  /** what comes in is in sight. Not while the skeleton of the next channel is over this one, nor on the way to a linked message */
  const inSight = () => atEnd && !navigating.to && !$messageLinking && !following;
  $effect(() => attend(data.channel.id, () => end.caughtUp && inSight()));
  $effect(() => {
    void $messages;
    void $messageLinking;
    void navigating.to;
    look();
  });

  /** The channel is read once its newest message is on screen. */
  function look() {
    const { guild, channel } = data;
    if (shown !== channel.id || !reading(channel.id)) return;
    const newest = $messages.at(-1);
    if (newest) seen({ guildId: guild.id, channelId: channel.id, id: newest.id });
    else clearUnread(channel.id);
  }

  /** the message `toFirstNew` leads to. What loads before it can push the line out of sight as soon as they are there */
  let firstUnread = '';
  /** To the first unread message, also when it is further up than what is loaded. */
  async function toFirstNew() {
    if (fresh.under) return messageLinking.set(fresh.under);
    const { guild, channel } = data;
    const left = () => closed || channel.id !== data.channel.id;
    try {
      // a whole page can be our own
      for await (const next of messagesAfter({
        guildId: guild.id,
        channelId: channel.id,
        after: fresh.before,
      })) {
        if (left()) return;
        const first = next.messages.find(theirs);
        if (first) return messageLinking.set((firstUnread = first.id));
      }
      if (!left()) fresh.dismiss(); // deleted meanwhile
    } catch (e) {
      console.error(e);
      if (!left()) linkFailed = 'Could not load the new messages. Try again.';
    }
  }

  // ---- live messages ---------------------------------------------------------------------------------

  onMount(() => {
    const offFrames = liveFrames.on(onFrame);
    const offReconnected = reconnected.on(catchUp);
    let was = false;
    const offPushing = pushing.subscribe((on) => {
      if (was && !on) missed = true;
      was = on;
      end.setPushing(on);
    });
    const offSent = sent.on(async (md) => {
      if (md.channelId !== data.channel.id) return;
      place(md);
      await tick();
      if (!tempAround) toEnd(); // what we just wrote is what we want to see
    });
    return () => {
      runs++;
      offFrames();
      offReconnected();
      offPushing();
      offSent();
    };
  });

  /** A new message, `pushed` by the server or just sent by us (often both). */
  function place(md: IMessage, pushed = false) {
    if (md.channelId !== data.channel.id) return;
    // among old messages it would look like the next one: only our own is worth leaving them for
    if (tempAround) return md.author?.id === $currentUser?.id ? void toPresent() : undefined;
    // TODO: add a way to make messages show with gray text or so if they're still not sent
    addMessages([md]);
    if (pushed) end.pushed(md.id);
    if (!atEnd) showScrollButton = true;
  }

  function addMessages(added: IMessage[]) {
    messages.update((old = []) => {
      const known = new Set(old.map((m) => m.id));
      return [...old, ...added.filter((m) => !known.has(m.id) && !isDeleted(m))].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
    });
  }

  function onFrame(message: RealtimeMessage) {
    switch (message.op) {
      case WebSocketOP.MESSAGE_CREATE: {
        const md: IMessage = message.d;
        if (md.channelId !== data.channel.id) return;
        inc('delta_messages_total', { direction: 'received' });
        if (theirs(md)) announce(describeMessage(md));
        const watched = inSight() && looking();
        if (watched) fresh.watch();
        place(md, true);
        if (theirs(md) && !watched) fresh.mark(md.channelId);
        return;
      }
      case WebSocketOP.HELLO:
        // the first one says what was unread when the app started with this channel, later ones what was missed meanwhile
        return fresh.mark(data.channel.id);
      case WebSocketOP.MESSAGE_DELETE: {
        const md: Pick<IMessage, 'id'> = message.d;
        return messages.update((old) => old?.filter((m) => m.id !== md.id));
      }
      case WebSocketOP.MESSAGE_UPDATE: {
        const md: IMessage = message.d;
        return messages.update((old) => old?.map((m) => (m.id === md.id ? md : m)));
      }
      // anything else: newer servers may add opcodes
    }
  }

  const end = logEnd();
  /** what was missed could not be loaded. It is asked for again */
  let behind = $state(false);
  /** messages that are shown can have been edited or deleted without a push */
  let missed = false;
  /** counts up whenever the log is replaced or fetched again: an older run must not write any more */
  let runs = 0;

  // The server pushes nothing that was sent before it joined our channel, nor while the socket was down, nor while
  // this channel was still loading. All of that is fetched here.
  async function catchUp() {
    stuck = false;
    if (tempAround) return void review(); // `loadLater` gets to the rest
    const run = ++runs;
    end.caughtUp = false;
    // until the server pushes there is no end to it: `reconnected` asks again
    if (!$pushing) return;
    const { guild, channel } = data;
    try {
      const first = !end.upTo;
      const all = await end.fill(
        { guildId: guild.id, channelId: channel.id },
        (page) => {
          addMessages(page.messages);
          if (first) MessageMaxPages = page.pages <= page.currentPage;
        },
        () => run !== runs || !$pushing,
      );
      if (all === undefined) return;
      if (all) {
        behind = false;
        fresh.settle();
        void review();
        return look();
      }
      // more than ten pages behind. Who reads further up goes on from there
      if (!atEnd) {
        // not past the gap: what was pushed meanwhile comes again with the rest
        const late = since($messages, end.upTo!);
        messages.update((old) => old.filter((m) => !late.includes(m)));
        tempAround = showScrollButton = true;
        behind = false;
        return void review();
      }
      // the others start from the newest, the rest loads by scrolling up
      await toPresent();
      if (run !== runs) return;
      linkFailed = ''; // `behind` says it, and that it is tried again
      throw new Error('The newest messages did not load.');
    } catch (e) {
      if (run !== runs || !$pushing) return;
      console.error(e);
      behind = true;
      setTimeout(() => run === runs && catchUp(), 5000);
    }
  }

  /** `catchUp` only fetches what is new. This is about the messages that were here already. */
  async function review() {
    if (!missed || !$pushing) return;
    const run = runs;
    const { guild, channel } = data;
    // a log that ends further up can only be asked for by its last message, which is not part of the answer
    const before = tempAround ? $messages.at(-1)?.id : undefined;
    try {
      const becomes = await lookAgain(
        { guildId: guild.id, channelId: channel.id },
        before ? $messages.slice(0, -1) : $messages,
        before,
      );
      if (run !== runs || !$pushing) return;
      missed = false;
      messages.update((old) => old.flatMap(becomes));
    } catch (e) {
      if (run !== runs) return;
      console.error(e);
      setTimeout(() => run === runs && review(), 5000);
    }
  }

  /** Show the newest messages, and what was sent since they were read. */
  function showNewest(newest: typeof data.messages) {
    tempAround = behind = false;
    shown = data.channel.id;
    fresh.mark(shown);
    messages.set(newest.messages.filter((m) => !isDeleted(m)));
    MessageMaxPages = newest.pages <= newest.currentPage;
    end.reset(newest.messages.at(-1)?.id);
    void catchUp();
  }

  /** From a linked old message back to the newest ones. */
  async function toPresent() {
    const { guild, channel } = data;
    linkFailed = '';
    const result = await getMessages({ guildId: guild.id, channelId: channel.id }).catch(
      console.error,
    );
    if (closed || channel.id !== data.channel.id) return;
    if (!result) return void (linkFailed = 'Could not load the newest messages. Try again.');
    messageLinking.set('');
    showScrollButton = false;
    showNewest(result);
    await tick();
    toEnd();
  }

  // remove the message linking on page change
  let stopObservers = () => {};
  /** the page is gone, and with it `data` stands still: `$messages` can be the log of another channel by now */
  let closed = false;
  onDestroy(() => {
    closed = true;
    stopLinking();
    stopFollowing();
    stopObservers();
    messageLinking.set('');
  });

  // a link to another channel is set while that channel still loads: afterNavigate follows it then
  const stopLinking = messageLinking.subscribe((id) => {
    if (!navigating.to) followLink(id);
  });

  async function followLink(messageId: string) {
    if (!messageId) return;
    linkFailed = '';
    // get around a message if its not in the store
    const msg = $messages.find(({ id }) => messageId === id);
    if (!msg) {
      // load around a message
      const { guild, channel } = data;
      let gone = true;
      const fetched = await getMessages({
        guildId: guild.id,
        channelId: channel.id,
        around: messageId,
      }).catch((e) => {
        console.error(e);
        gone = e?.status === 400 || e?.status === 404; // not a message ID at all
      });
      if (messageId !== $messageLinking || channel.id !== data.channel.id) return;
      if (!fetched?.messages.some((m) => messageId === m.id && !isDeleted(m))) {
        messageLinking.set('');
        linkFailed = gone
          ? 'That message was deleted, or it was never here.'
          : 'Could not load that message. Try the link again.';
        if (!$messages.length) showNewest(data.messages);
        return;
      }

      stuck = false;
      // when it ends with the last message we know, we reached the bottom anyway
      if (fetched.messages.at(-1)?.id === data.messages.messages.at(-1)?.id) {
        showNewest(fetched);
      } else {
        runs++;
        shown = channel.id;
        messages.set(fetched.messages.filter((m) => !isDeleted(m)));
        tempAround = true;
        atEnd = end.caughtUp = behind = false;
        showScrollButton = true;
      }
      // what comes before it is asked for on the way up
      MessageMaxPages = false;
    }

    await tick();
    const element = document.getElementById(messageId);
    following = !!element;
    messageLinking.set('');
    if (!element) return;
    setTimeout(() => {
      if (!element.isConnected) return stopFollowing();
      element.scrollIntoView({
        behavior: msg ? smoothly() : 'instant',
        block: 'center',
        inline: 'center',
      });
      element.style.animation = 'color-pulse 2s linear';
      if (messageId === firstUnread) fresh.dismiss();
      arrive();
    }, 100);
  }

  /** on the way to a linked message: the end can still be in sight, but it is not what they came for */
  let following = false;
  let arriving: ReturnType<typeof setTimeout> | undefined;
  /** They are there once the log has stood still for a moment. */
  function arrive() {
    clearTimeout(arriving);
    arriving = setTimeout(() => {
      stopFollowing();
      noteScroll();
    }, 200);
  }
  function stopFollowing() {
    clearTimeout(arriving);
    arriving = undefined;
    following = false;
  }

  function toEnd() {
    $messageContainer?.scrollTo({ top: $messageContainer.scrollHeight, behavior: 'instant' });
  }

  function noteScroll() {
    const { scrollHeight, scrollTop, clientHeight } = $messageContainer;
    atEnd = !tempAround && scrollHeight - clientHeight - scrollTop < 100;
    // offered once the end is far away, or something new is there, until the reader is back
    showScrollButton =
      !atEnd &&
      (showScrollButton || tempAround || scrollHeight - 2 * window.innerHeight > scrollTop);
    look();
  }

  /** Reading on from an old message: the next ones come in below, until the newest are reached. */
  let fetching = false;
  async function loadLater() {
    if (fetching) return;
    fetching = true;
    const run = runs;
    const { guild, channel } = data;
    const after = $messages.at(-1)?.id;
    const result = await getMessages({ guildId: guild.id, channelId: channel.id, after }).catch(
      console.error,
    );
    fetching = false;
    if (!result || run !== runs) return; // the log was replaced meanwhile
    addMessages(result.messages);
    if (result.messages.length === PAGE) return;
    // mostly the end. If the messages were only too long for one page, `catchUp` goes on from here
    end.reset($messages.at(-1)?.id); // what was pushed since the jump away from the end was dropped
    await tick(); // or the end would be measured without them, and the view would jump over them
    if (run !== runs) return;
    tempAround = false;
    noteScroll();
    void catchUp();
  }

  // Hidden messages (`ephemeral`) take no room, so a bot can fill a whole page with them. There is nothing to scroll then, and
  // no way back to what others wrote, unless the next page loads by itself.
  $effect(() => {
    void $messages;
    let over = false;
    let again: ReturnType<typeof setTimeout> | undefined;
    const fill = async () => {
      const box = $messageContainer;
      // without a height it is not shown right now
      if (over || MessageMaxPages || !box?.clientHeight || box.scrollHeight > box.clientHeight)
        return;
      stuck = false; // nothing to scroll here, so no scroll asks again
      await onContainerScroll();
      if (!over) again = setTimeout(fill, 5000); // it failed, or this would have started over with what came
    };
    tick().then(fill);
    return () => {
      over = true;
      clearTimeout(again);
    };
  });

  async function onContainerScroll() {
    if (arriving) arrive();
    noteScroll();
    const { scrollHeight, scrollTop, clientHeight } = $messageContainer;
    if (tempAround && scrollHeight - clientHeight - scrollTop <= clientHeight) void loadLater();

    if (
      $messageContainer.scrollTop <= $messageContainer.clientHeight &&
      !loading &&
      !stuck &&
      $messages.length &&
      !MessageMaxPages
    ) {
      loading = true;
      const before = $messages[0].id;
      // get next page
      const { guild, channel } = data;
      let why = '';
      const result = await getMessages({
        guildId: guild.id,
        channelId: channel.id,
        before,
      }).catch((e) => {
        console.error(e);
        why = e?.body?.code ? e.body.message : '';
      });
      if (channel.id !== data.channel.id || !$messageContainer) return; // another channel, or no channel at all
      stuck = !result;
      stuckWhy = why;
      // the log can have been replaced meanwhile: this page does not belong before the new one
      if (result && $messages[0]?.id === before) {
        // keep what the reader was looking at where it was
        const fromEnd = $messageContainer.scrollHeight - $messageContainer.scrollTop;
        messages.update((old) => [...result.messages.filter((m) => !isDeleted(m)), ...old]);
        MessageMaxPages = !result.messages.length;
        await tick();
        $messageContainer.scrollTop = $messageContainer.scrollHeight - fromEnd;
        noteScroll();
      }
      loading = false;
    }
  }
</script>

<svelte:window onfocus={look} />
<svelte:document onvisibilitychange={look} />

<main class="log-wrap">
  <section
    bind:this={$messageContainer}
    onscroll={onContainerScroll}
    class="log"
    aria-label="Messages"
    tabindex="-1"
  >
    <ul>
      {#if (MessageMaxPages || !$messages.length) && !loading}
        <li class="empty">
          <Hash size={28} aria-hidden="true" />
          <p class="empty-title">This is the start of #{data.channel.name}</p>
          {#if !$messages.length}<p class="empty-note">
              No messages yet. Write the first one below.
            </p>{/if}
        </li>
      {/if}
      {#each $messages as { id, content, embeds, author, createdAt, ephemeral, mentions, unverified }, i (id)}
        <li class={i === $messages.length - 1 ? 'last' : ''}>
          {#if id === fresh.under}<NewLine onsight={fresh.sight} />{/if}
          <Message
            {id}
            {content}
            {embeds}
            {author}
            {createdAt}
            {ephemeral}
            {mentions}
            {unverified}
            newest={id === newest}
            lastMessage={$messages[i - 1]}
            fresh={id === fresh.under}
          />
        </li>
      {/each}
    </ul>
  </section>

  <!-- over the log, not in it: there it would push down what someone is reading -->
  {#if fresh.ahead}
    <JumpToNew count={fresh.ahead} onjump={toFirstNew} ondismiss={fresh.dismiss} />
  {/if}
  {#if loading}
    <p class="status" role="status">
      <span class="spinner" aria-hidden="true"></span>
      Loading earlier messages
    </p>
  {:else if stuck}
    <p class="notice" role="alert">
      Could not load earlier messages. {stuckWhy}
      <button type="button" onclick={() => ((stuck = false), onContainerScroll())}>Try again</button
      >
    </p>
  {/if}
  {#if linkFailed}
    <p class="notice" role="status">
      {linkFailed}
      <button type="button" onclick={() => (linkFailed = '')}>Dismiss</button>
    </p>
  {/if}
  <!-- button to scroll to bottom -->
  {#if showScrollButton}
    <button
      class="jump"
      onclick={() => {
        if (tempAround) return toPresent();
        $messageContainer.scrollTo({
          top: $messageContainer.scrollHeight,
          behavior: smoothly(),
        });
      }}
    >
      <span class="jump-note">{tempAround ? 'You are reading older messages' : ''}</span>
      <span class="jump-act">
        {tempAround ? 'Jump to the newest' : 'Jump to bottom'}
        <ChevronsDown size={18} aria-hidden="true" />
      </span>
    </button>
  {/if}
</main>
{#if behind}<p class="behind" role="status">
    Some messages could not be loaded yet. Trying again…
  </p>{/if}
<MessageBox guildId={data.guild.id} channelId={data.channel.id} />

<style>
  .log-wrap {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column-reverse;
    width: 100%;
    min-height: 0;
  }
  .log {
    width: 100%;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .log:focus-visible {
    outline-offset: -2px;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li.last {
    padding-bottom: 20px;
  }
  .status {
    position: absolute;
    inset: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    margin: 0;
    padding: 8px 12px;
    background: var(--background-color);
    color: var(--muted);
    font-size: var(--fs-label);
  }
  .spinner {
    width: 14px;
    height: 14px;
    border: 2px solid var(--rule);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.9s linear infinite;
  }
  .empty {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 32px 12px 16px calc(var(--lane-w) + 16px); /* in line with the text of the messages */
    color: var(--muted);
  }
  .empty :global(svg) {
    color: var(--accent-text);
  }
  .empty-title {
    margin: 8px 0 0;
    color: var(--text-color);
    font-size: var(--fs-h2);
    font-weight: 800;
  }
  .empty-note {
    margin: 0;
  }
  .jump {
    position: absolute;
    inset: auto 0 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 40px;
    padding: 0 16px;
    background: var(--higher-color);
    border: 0;
    border-top: 1px solid var(--accent);
    color: var(--text-color);
    font-size: var(--fs-ui);
    animation: enter 0.18s var(--ease-out);
    --tw-enter-translate-y: 8px;
    --tw-enter-opacity: 0;
  }
  .jump:hover {
    background: var(--background-hover);
  }
  .notice {
    position: absolute;
    inset: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 40px;
    margin: 0;
    padding: 0 16px;
    background: var(--higher-color);
    border-bottom: 1px solid var(--rule);
    font-size: var(--fs-ui);
  }
  .notice button {
    min-height: 40px;
    padding: 0;
    background: none;
    border: 0;
    color: var(--accent-text);
    font-weight: 700;
  }
  .behind {
    flex: none;
    margin: 0;
    padding: 8px 16px;
    color: var(--danger);
    font-size: var(--fs-ui);
  }
  .jump-note {
    color: var(--muted);
    text-align: left;
  }
  .jump-act {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
    color: var(--accent-text);
    font-weight: 700;
  }
</style>
