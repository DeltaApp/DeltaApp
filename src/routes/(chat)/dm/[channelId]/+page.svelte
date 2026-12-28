<script module lang="ts">
  // These outlive one open chat. A send keeps going, in order, when you switch conversation, and what you had
  // typed is still there when you come back. Memory only, except that messages on their way are kept in the vault.
  let queue: Promise<void> = Promise.resolve();
  const drafts = new Map<string, string>();
</script>

<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { page } from '$app/state';
  import {
    ArrowDown,
    ChevronLeft,
    LockKeyhole,
    SendHorizontal,
    ShieldAlert,
    ShieldCheck,
    Smile,
  } from '@lucide/svelte';
  import { smoothly } from '$lib/a11y';
  import { shortName } from '$lib/address';
  import { currentUser } from '$lib/store.svelte';
  import { liveFrames, pushing } from '$lib/api/live';
  import { attend, clearUnread, dmKey, reading, seen } from '$lib/api/unread';
  import DmMessage from '$lib/components/app/dm/DmMessage.svelte';
  import DmNotice from '$lib/components/app/dm/DmNotice.svelte';
  import LengthCount from '$lib/components/app/composer/LengthCount.svelte';
  import EmojiPicker from '$lib/components/app/composer/EmojiPicker.svelte';
  import SafetyNumber from '$lib/components/app/dm/SafetyNumber.svelte';
  import DaySeparator from '$lib/components/app/message/DaySeparator.svelte';
  import JumpToNew from '$lib/components/app/message/JumpToNew.svelte';
  import NewLine from '$lib/components/app/message/NewLine.svelte';
  import TopBar from '$lib/components/app/TopBar.svelte';
  import UserAvatar from '$lib/components/app/UserAvatar.svelte';
  import UserName from '$lib/components/app/UserName.svelte';
  import { ApiError } from '$lib/dm/errors';
  import { appApi } from '$lib/dm/client';
  import { getProvider } from '$lib/dm/crypto';
  import { dayLabel, isMessage, sameDay, sameRun } from '$lib/dm/format';
  import {
    arrived,
    dmDeleted,
    dmExpired,
    dmIncoming,
    dmReconnected,
    dmOutbox,
    dmState,
    isTheirs,
    notePreview,
    startDm,
    type Out,
  } from '$lib/dm/store';
  import { conversations, loadConversations, peerOf, type Peer } from '$lib/dm/peers';
  import {
    IdentityChangedError,
    NoPeerDevicesError,
    SafetyChangedError,
    SendUncertainError,
    type Compared,
    type DmService,
    type LocalMessage,
  } from '$lib/dm/service';
  import { navFits } from '$lib/drawers.svelte';
  import { withEmoji } from '$lib/emoji/catalog';
  import { MAX_MESSAGE, messageLength } from '$lib/mentions';
  import { newMessages } from '$lib/newMessages.svelte';
  import { WebSocketOP } from '$lib/types/values';

  /** the layout re-creates this page for every conversation, so the id never changes while it lives */
  const channelId = page.params.channelId!;
  /** false on the web, where the notice says why there is nothing to read or write here */
  const available = getProvider().available;

  let peer = $state<Peer>();
  let svc = $state<DmService>();
  let messages = $state<LocalMessage[]>([]);
  /** messages before `since` are missing; what this device has from before that hole is shown above it */
  let hasMore = $state(false);
  let since = $state<string>();
  let loading = $state(true);
  let loadingMore = $state(false);
  let text = $state(drafts.get(channelId) ?? '');
  const length = $derived(messageLength(text));
  let error = $state('');
  /** why the log is not up to date */
  let behind = $state('');
  /** the address of somebody else's conversation, or of none */
  let stranger = $state(false);
  let pill = $state(false);
  /** `resend`: a message of mine is waiting for this; otherwise a received one is locked behind it */
  let identity = $state<{
    userId: string;
    deviceId: string;
    identityKey: string;
    resend: boolean;
  }>();
  /** set once the reader has compared the safety number with the other person */
  let compared = $state<Compared>();
  let comparing = $state(false);
  /** the account whose device is not part of that number, so a message was not sent */
  let uncovered = $state<string>();
  let log = $state<HTMLElement>();
  let content = $state<HTMLElement>();
  let box = $state<HTMLTextAreaElement>();
  let dialog = $state<HTMLDivElement>();
  let composer = $state<HTMLDivElement>();
  let composerHeight = $state(0);
  let picking = $state(false);

  // their name and avatar can change, and their account can go
  $effect(() => {
    const now = $conversations.find((c) => c.id === channelId)?.peer;
    // the server's list can name somebody else by now: who is here stays the person this device knows
    const had = untrack(() => peer);
    if (now && (!had || now.deleted || now.id === had.id)) peer = now;
  });

  const api = appApi(() => svc?.deviceId);
  const sorted = (l: LocalMessage[]) =>
    [...l].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const merge = (l: LocalMessage[]) =>
    sorted([...new Map([...messages, ...l].map((m) => [m.id, m])).values()]);
  /** what was loaded or can be read now: into the log, and the newest of it all into the conversation list */
  function add(l: LocalMessage[]) {
    messages = merge(l);
    const last = messages.findLast(isMessage);
    if (last) notePreview(last);
  }

  // the composer waits for the service too: the state can turn 'ready' a moment before `svc` is assigned,
  // and an Enter in that gap would silently do nothing
  const ready = $derived($dmState.status === 'ready' && !!svc);
  const name = $derived(peer?.username ?? 'this person');
  const who = $derived(identity?.userId === $currentUser?.id ? 'one of your other devices' : name);
  const them = $derived(peer ?? { username: 'Unknown user', avatar: null });
  const unreadable = $derived(messages.some((m) => m.status === 'identity'));
  const outbox = $derived($dmOutbox[channelId] ?? []);

  // what the log shows: stored messages, then the ones still being sent; each knows if it starts a run or a day
  const rows = $derived.by(() => {
    const me = $currentUser?.id ?? '';
    const all = [
      ...messages.map((m) => ({
        key: m.id,
        text: m.text,
        createdAt: m.createdAt,
        authorId: m.authorId,
        status: m.status,
        state: 'sent' as const,
        m,
      })),
      ...outbox.map((o) => ({
        key: o.key,
        text: o.text,
        createdAt: o.at,
        authorId: me,
        status: 'ok' as const,
        state: o.state,
        m: undefined as LocalMessage | undefined,
      })),
    ];
    return all.map((r, i) => {
      const prev = all[i - 1];
      return {
        ...r,
        mine: r.authorId === me,
        lead: !sameRun(prev, r),
        day: !prev || !sameDay(prev.createdAt, r.createdAt) ? dayLabel(r.createdAt) : undefined,
      };
    });
  });
  /** the row under the hole */
  const hole = $derived(hasMore ? rows.filter((r) => r.createdAt < (since ?? '')).length : 0);

  // ---- scrolling ---------------------------------------------------------------------------------

  /**
   * The reader is at the newest message. Kept from their last scroll: once something has changed it is too late to ask,
   * as a tall new row or a smaller log has moved the end away from them.
   */
  let atEnd = true;
  let top = 0;
  function onscroll() {
    if (!log) return;
    if (log.scrollHeight - log.scrollTop - log.clientHeight < 80) {
      atEnd = true;
      pill = false;
    } else if (log.scrollTop < top) atEnd = false; // only the reader goes up
    top = log.scrollTop;
    look();
  }
  async function toEnd() {
    atEnd = true;
    pill = false;
    await tick();
    log?.scrollTo({ top: log.scrollHeight });
  }
  // Follow the newest message through everything that changes the height of the log or of what is in it: new rows, "Not
  // sent", the box, the dialog and the lines under the log, the window, a soft keyboard. A reader further up stays there.
  onMount(() => {
    const sizes = new ResizeObserver(() => {
      if (atEnd) log?.scrollTo({ top: log.scrollHeight });
    });
    sizes.observe(log!);
    sizes.observe(content!);
    return () => sizes.disconnect();
  });

  // Touch screens would pop the keyboard up over the chat; there the reader taps the box when ready.
  const finePointer = () =>
    typeof matchMedia !== 'undefined' && matchMedia('(pointer: fine)').matches;
  const refocus = () => {
    if (finePointer()) box?.focus();
  };

  // ---- unread messages ---------------------------------------------------------------------------

  const key = dmKey(channelId);
  // what this device never had can't be shown as new here, so its log is all there is
  const fresh = newMessages(
    () => messages.filter(isMessage),
    isTheirs,
    () => true,
  );

  /** Nothing is missing in the log, so its newest message can be read. Over as soon as the server may not push everything. */
  let caughtUp = false;
  onMount(() => pushing.subscribe((on) => (caughtUp &&= on)));
  onMount(() => attend(key, () => caughtUp && atEnd));
  onMount(() => {
    fresh.mark(key);
    // the app started with this chat, or missed something: now it is known how far it was read
    return liveFrames.on(({ op }) => {
      if (op === WebSocketOP.HELLO) fresh.mark(key);
    });
  });
  $effect(() => {
    void messages;
    look();
  });

  /** The conversation is read once its newest message is on screen. */
  function look() {
    if (!reading(key)) return;
    const newest = messages.findLast(isMessage);
    if (newest) seen({ channelId, id: newest.id });
    else clearUnread(key);
  }

  // ---- loading -----------------------------------------------------------------------------------

  onMount(async () => {
    // who this chat is with: the conversation list is the source; `?with=` only helps before it has loaded
    try {
      const list = $conversations.length ? $conversations : await loadConversations(api);
      peer = list.find((c) => c.id === channelId)?.peer;
    } catch {
      /* try the hint below */
    }
    const hint = page.url.searchParams.get('with');
    if (!peer && hint) {
      try {
        peer = await peerOf(api, hint);
      } catch {
        /* the header falls back to a generic name */
      }
    }
    svc = await startDm();
    if (!svc) return void (loading = false);
    // the server's list, or a link, can name someone else: the messages here are from the person this device knows
    const known = await svc.peer(channelId).catch(() => undefined);
    if (known && known !== peer?.id && !peer?.deleted) peer = await peerOf(api, known);
    await lookUp();
    messages = sorted(await svc.local(channelId).catch(() => []));
    loading = false;
    await update();
    refocus();
  });

  const lookUp = async () => void (compared = await svc?.compared(channelId).catch(() => compared));

  /** counts up with every fetch of the newest messages, and when the chat is closed: an older run must not say it is up to date */
  let runs = 0;
  let again: ReturnType<typeof setTimeout> | undefined;
  /** the chat was closed, maybe before the service was ready: nobody is there to end what starts after that */
  let closed = false;
  onDestroy(() => {
    closed = true;
    runs++;
    clearTimeout(again);
  });

  /** Fetch what is missing. `earlier` goes on from the hole that is left when it was too much for one time. */
  async function update(earlier = false) {
    if (closed) return;
    const run = earlier ? runs : ++runs;
    try {
      const r = await svc!.load(channelId, { earlier });
      // what the reader has under the button stays where it is; the messages come in above
      const fromEnd = log ? log.scrollHeight - log.scrollTop : 0;
      add(r.messages);
      hasMore = r.hasMore;
      since = r.since;
      fresh.settle();
      void lookUp();
      stranger = false;
      behind = r.failed
        ? 'Some messages could not be read right now. Open the chat again to try once more.'
        : '';
      if (!earlier) {
        // while the server does not push there is no end to it: the reconnect asks again
        if (run !== runs || !$pushing || r.failed) return;
        caughtUp = true;
        return look();
      }
      await tick();
      if (log) log.scrollTop = log.scrollHeight - fromEnd;
    } catch (e: any) {
      const refused = e instanceof ApiError && (e.status === 401 || e.status === 404);
      stranger = refused && !$conversations.some((c) => c.id === channelId);
      behind = stranger ? '' : (e?.message ?? 'Could not load this conversation.');
      if (refused || earlier || run !== runs || !$pushing) return;
      clearTimeout(again);
      again = setTimeout(update, 5000);
    }
  }

  onDestroy(() => {
    if (text.trim()) drafts.set(channelId, text);
    else drafts.delete(channelId);
  });

  // Messages that arrive while this view is open. These effects write `messages`, so they must not
  // also read it as a dependency (untrack), or they would re-trigger themselves forever.
  onMount(() => {
    const offIncoming = dmIncoming.on((m) => {
      if (m.channelId !== channelId) return;
      messages = merge([m]);
      void lookUp();
      if (!isTheirs(m)) return;
      if (!atEnd) pill = true;
      if (!reading(key)) fresh.mark(key);
    });
    const offDeleted = dmDeleted.on((m) => {
      if (m.channelId === channelId) messages = merge([m]);
    });
    const offExpired = dmExpired.on((e) => {
      if (e.channelId === channelId) messages = sorted(e.messages);
    });
    const offReconnected = dmReconnected.on(() => {
      if (svc) void update();
    });
    return () => {
      offReconnected();
      offIncoming();
      offDeleted();
      offExpired();
    };
  });

  async function earlier() {
    if (!svc || loadingMore) return;
    loadingMore = true;
    await update(true);
    loadingMore = false;
  }

  // ---- sending -----------------------------------------------------------------------------------

  const mine = () => get(dmOutbox)[channelId] ?? [];
  const setOut = (f: (l: Out[]) => Out[]) =>
    dmOutbox.update((all) => ({ ...all, [channelId]: f(all[channelId] ?? []) }));
  const patch = (key: string, state: Out['state'], why?: Out['why']) =>
    setOut((l) => l.map((o) => (o.key === key ? { ...o, state, why } : o)));

  function send() {
    const body = text.trim();
    if (!body || length > MAX_MESSAGE || !svc || !ready) return;
    if (!peer) {
      error = 'Could not tell who this conversation is with. Go back and open it again.';
      return;
    }
    const note = { key: `out-${crypto.randomUUID()}`, text: body, at: new Date().toISOString() };
    const o: Out = { ...note, state: 'sending' };
    setOut((l) => [...l, o]);
    svc.hold({ ...note, channelId }).catch(console.error); // it may have to wait: closing the app must not lose it
    text = '';
    drafts.delete(channelId);
    error = '';
    toEnd();
    box?.focus(); // after Send the reader is typing the next one: the keyboard stays up on a phone
    dispatch(o);
  }

  // one at a time, across every open chat: the encryption ratchet moves on every message, so sends keep their order
  const dispatch = (o: Out) => void (queue = queue.then(() => deliver(o)));

  async function deliver(o: Out) {
    if (!mine().some((x) => x.key === o.key)) return; // discarded while it waited
    if (!svc || !peer || peer.deleted) {
      patch(o.key, 'failed');
      return;
    }
    patch(o.key, 'sending');
    try {
      const m = await svc.send(channelId, peer.id, await withEmoji(o.text), {
        attempt: o.attempt,
        key: o.key,
        at: o.at,
      });
      setOut((l) => l.filter((x) => x.key !== o.key));
      arrived(m); // this chat may have been closed and opened again since
    } catch (e: any) {
      if (e instanceof IdentityChangedError) {
        patch(o.key, 'failed', 'identity');
        // not in place of one that is open: the reader would accept a key they have not been asked about
        identity ??= {
          userId: e.userId,
          deviceId: e.deviceId,
          identityKey: e.identityKey,
          resend: true,
        };
        return;
      }
      if (e instanceof ApiError && e.status === 410) {
        // it was there, and was deleted since: nothing to try again
        setOut((l) => l.filter((x) => x.key !== o.key));
        void svc.release(o.key);
        error = e.message;
        return;
      }
      if (e instanceof SafetyChangedError) {
        patch(o.key, 'failed', 'safety');
        uncovered = e.userId;
        return void lookUp();
      }
      // the server may have stored it: keep what a retry needs to look for it instead of sending twice
      if (e instanceof SendUncertainError)
        setOut((l) => l.map((x) => (x.key === o.key ? { ...x, attempt: e.attempt } : x)));
      patch(o.key, 'failed');
      if (e instanceof NoPeerDevicesError) error = e.message;
      else if (e instanceof ApiError && e.body?.code)
        error = e.message; // about their server, which it names
      else if (e instanceof ApiError && e.status === 404)
        error = 'This person is no longer available. The conversation is read-only.';
      else if (e instanceof ApiError && e.status === 401)
        error = 'You are not part of this conversation.';
      else if (e instanceof ApiError && e.status === 429)
        error = 'Too many messages. Wait a moment and try again.';
      else error = e?.message ?? 'The message was not sent.';
    }
  }

  function retry(key: string) {
    const o = mine().find((x) => x.key === key);
    if (!o || o.state !== 'failed') return; // already on its way
    error = '';
    patch(key, 'sending');
    dispatch(o);
    refocus();
  }
  function discard(key: string) {
    setOut((l) => l.filter((o) => o.key !== key));
    void svc?.release(key);
    refocus();
  }

  // ---- changed safety number ---------------------------------------------------------------------

  // a locked message offers to read it; a failed send offers to send it. Both ask first.
  const review = (m: LocalMessage) => {
    if (m.pending?.identityKey)
      identity = {
        userId: m.authorId,
        deviceId: m.pending.senderDeviceId,
        identityKey: m.pending.identityKey,
        resend: false,
      };
  };

  async function accept() {
    if (!svc || !identity) return;
    const { userId, deviceId, identityKey, resend } = identity;
    identity = undefined;
    try {
      add(await svc.acceptIdentity(userId, deviceId, identityKey, channelId));
      void lookUp();
      // every message that was refused because of this change goes out again, oldest first
      if (resend)
        for (const o of mine()) if (o.state === 'failed' && o.why === 'identity') retry(o.key);
    } catch (e: any) {
      error = e?.message ?? 'Could not accept the new safety number.';
    }
    refocus();
  }
  function cancel() {
    identity = uncovered = undefined;
    // decided: from now on only Retry sends them, not the next time a number is accepted or compared
    setOut((l) => l.map((o) => (o.why ? { ...o, why: undefined } : o)));
    refocus();
  }

  // ---- compared safety number --------------------------------------------------------------------

  /** The number was looked at, compared, or given up: what waited for that goes out, oldest first. */
  async function settle() {
    await lookUp();
    if (compared?.changed) return;
    uncovered = undefined;
    for (const o of mine()) if (o.state === 'failed' && o.why === 'safety') retry(o.key);
  }
  async function sendAnyway() {
    await svc?.compare(channelId, null).catch((e) => (error = e.message));
    await settle();
  }
  // Focus the dialog once, when it opens, and not its Accept button: a stray Enter from a reader typing ahead
  // must not trust a new key, and a second refused message must not pull focus out of the box again.
  let dialogOpen = false;
  $effect(() => {
    const open = !!identity || !!uncovered;
    if (open && !dialogOpen) tick().then(() => dialog?.focus());
    dialogOpen = open;
  });

  // ---- composer ----------------------------------------------------------------------------------

  /** the box grows with what is typed, up to its max-height, then scrolls */
  function grow() {
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight}px`;
  }
  $effect(() => {
    void text;
    void box;
    tick().then(grow);
  });

  // wrapping changes when the window changes width (rotating a phone, resizing the window): measure again
  function onresize() {
    grow();
  }

  function onkeydown(e: KeyboardEvent) {
    // on a phone it starts a new line, as in a channel
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !/Mobi/.test(navigator.userAgent)) {
      e.preventDefault();
      send();
    }
  }

  function insertEmoji(glyph: string) {
    box?.focus();
    // unlike setting `text`, this keeps the caret and the undo history
    document.execCommand('insertText', false, glyph);
  }

  $effect(() => {
    if (!picking) return;
    const away = (e: PointerEvent) => {
      if (!composer?.contains(e.target as Node)) picking = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      picking = false;
      box?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  });
</script>

<svelte:window {onresize} onfocus={look} />
<svelte:document onvisibilitychange={look} />

<svelte:head>
  <title>{peer ? `${shortName(peer)} · ` : ''}Direct message · Delta</title>
</svelte:head>

<TopBar>
  {#if !navFits.current}
    <a class="icon-btn" href="/dm" aria-label="Back to messages"
      ><ChevronLeft size={20} aria-hidden="true" /></a
    >
  {/if}
  {#if peer && !stranger}<UserAvatar author={peer} size={28} />{/if}
  <h1>
    {#if peer && !stranger}<UserName user={peer} />{:else}Direct message{/if}
    {#if peer?.handle && !peer.domain && !stranger}<small>{peer.handle}</small>{/if}
  </h1>
  {#snippet actions()}
    {#if ready && peer && !peer.deleted && !stranger}
      <button
        type="button"
        class={['chip', { same: compared && !compared.changed, changed: compared?.changed }]}
        title="Show the safety number"
        onclick={() => (comparing = true)}
      >
        {#if compared?.changed}
          <ShieldAlert size={14} aria-hidden="true" /> <span class="sr-only">Safety</span> Number changed
        {:else if compared}
          <ShieldCheck size={14} aria-hidden="true" />
          <span class="as"
            >Compared{#if compared.name !== peer.username}&nbsp;as {compared.name}{/if}</span
          >
        {:else}
          <LockKeyhole size={12} aria-hidden="true" /> Encrypted
        {/if}
      </button>
    {:else}
      <span class="chip"><LockKeyhole size={12} aria-hidden="true" /> Encrypted</span>
    {/if}
  {/snippet}
</TopBar>

{#snippet more(label: string)}
  <button type="button" class="quiet earlier" onclick={earlier} disabled={loadingMore}>
    {loadingMore ? 'Loading…' : label}
  </button>
{/snippet}

<main class="log-wrap">
  <!-- a scrollable area must be reachable from the keyboard, or its history cannot be read without a mouse -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <section class="log" bind:this={log} {onscroll} aria-label="Messages" tabindex="0">
    <div bind:this={content}>
      <DmNotice />
      {#if hasMore && !hole}{@render more('Load earlier messages')}{/if}
      {#if stranger}
        <p class="loading" role="alert">This conversation does not exist, or you are not in it.</p>
      {:else if loading}
        <p class="loading" role="status">Loading…</p>
      {:else if !hasMore && available}
        <div class="empty">
          {#if peer}<UserAvatar author={peer} size={56} />{/if}
          <h2>
            {peer
              ? `This is the start of your conversation with ${peer.username}`
              : 'This is the start of the conversation'}
          </h2>
          <p>End-to-end encrypted. Only you and {name} can read it.</p>
          {#if peer?.domain}
            <p>
              Your server and {peer.domain} both see that you write to each other, when and how much.
              To be sure that neither reads along, compare the safety number.
            </p>
          {/if}
          {#if !rows.length && ready}
            <p>
              No messages on this device yet. Messages sent before this device was set up can't be
              read here.
            </p>
          {/if}
        </div>
      {/if}
      <ol>
        {#each rows as r, i (r.key)}
          <li>
            {#if hole && i === hole}{@render more('Load the messages missing here')}{/if}
            {#if r.key === fresh.under}<NewLine onsight={fresh.sight} />{/if}
            {#if r.day}<DaySeparator label={r.day} />{/if}
            <DmMessage
              author={r.mine ? $currentUser : them}
              text={r.text}
              at={r.createdAt}
              mine={r.mine}
              lead={r.lead || r.key === fresh.under}
              status={r.status}
              state={r.state}
              onaccept={r.m?.pending?.identityKey ? () => review(r.m!) : undefined}
              onretry={() => retry(r.key)}
              ondiscard={() => discard(r.key)}
            />
          </li>
        {/each}
      </ol>
      {#if hole && hole === rows.length}{@render more('Load the messages missing here')}{/if}
    </div>
  </section>
  {#if fresh.ahead}
    <JumpToNew
      count={fresh.ahead}
      onjump={() =>
        document
          .getElementById('new-messages')
          ?.scrollIntoView({ behavior: smoothly(), block: 'center' })}
      ondismiss={fresh.dismiss}
    />
  {/if}
  {#if pill}
    <button type="button" class="pill" onclick={toEnd}>
      <ArrowDown size={14} aria-hidden="true" /> New messages
    </button>
  {/if}
</main>

{#if identity}
  <div
    class="identity"
    bind:this={dialog}
    role="alertdialog"
    aria-labelledby="idt"
    aria-describedby="idd"
    tabindex="-1"
    onkeydown={(e) => e.key === 'Escape' && cancel()}
  >
    <strong id="idt">Safety number changed</strong>
    <p id="idd">
      The encryption key of a device {who} already used has changed. This should not happen, not even
      after a reinstall, and can mean someone is intercepting the conversation. Ask them in person or
      in a call before you continue.
    </p>
    <div class="choices">
      <button type="button" class="primary" onclick={accept}>
        {identity.resend ? 'Accept and send' : 'Accept and read'}
      </button>
      <button type="button" class="quiet" onclick={cancel}
        >{identity.resend ? "Don't send" : 'Cancel'}</button
      >
    </div>
  </div>
{/if}
{#if uncovered && !identity}
  <div
    class="identity"
    bind:this={dialog}
    role="alertdialog"
    aria-labelledby="sft"
    aria-describedby="sfd"
    tabindex="-1"
    onkeydown={(e) => e.key === 'Escape' && cancel()}
  >
    <strong id="sft">Safety number changed</strong>
    <p id="sfd">
      {uncovered === $currentUser?.id ? 'Your account has' : `${name} has`} a device that was not there
      when you compared the safety number, so your message was not sent.
      {#if uncovered === $currentUser?.id}
        If you did not add it, remove it in <a href="/settings">Settings</a>.
      {:else}
        Ask {name} about it and compare the number again.
      {/if}
    </p>
    <div class="choices">
      <button type="button" class="primary" onclick={() => (comparing = true)}>Compare again</button
      >
      <button type="button" class="quiet" onclick={sendAnyway}>Send without comparing</button>
      <button type="button" class="quiet" onclick={cancel}>Don't send</button>
    </div>
  </div>
{:else if compared?.changed && !identity}
  <p class="note error" role="alert">
    The safety number changed since you compared it.
    <button type="button" class="btn-link" onclick={() => (comparing = true)}>Compare again</button>
  </p>
{/if}
{#if comparing && svc && peer}
  <SafetyNumber
    {svc}
    {channelId}
    name={peer.username}
    {compared}
    onchange={settle}
    onclose={() => ((comparing = false), refocus())}
  />
{/if}
{#if unreadable && !identity}
  <p class="note" role="status">
    Some messages are waiting for you to accept a changed safety number.
  </p>
{/if}
{#if behind}<p class="note error" role="alert">{behind}</p>{/if}
{#if error}<p class="note error" role="alert">{error}</p>{/if}

{#if peer?.deleted}
  <p class="note" role="status">
    This person deleted their account, so you can't write to them any more. The messages on this
    device stay here.
  </p>
{:else if available && !stranger}
  <div class="composer" bind:this={composer} bind:offsetHeight={composerHeight}>
    <button
      type="button"
      title="Emoji"
      class={['tool', { on: picking }]}
      aria-label="Emoji"
      aria-haspopup="dialog"
      aria-expanded={picking}
      disabled={!ready}
      onclick={() => (picking = !picking)}
    >
      <Smile size={20} aria-hidden="true" />
    </button>
    {#if picking && ready}
      <div
        class="popover"
        role="dialog"
        aria-label="Emoji picker"
        style="max-height: min(440px, calc(var(--app-h, 100dvh) - {composerHeight}px - var(--bar-h) - 16px));"
      >
        <EmojiPicker onpick={insertEmoji} />
      </div>
    {/if}
    <div class={['input', { off: !ready }]}>
      <textarea
        id="composer-input"
        bind:this={box}
        bind:value={text}
        {onkeydown}
        rows="1"
        placeholder="Encrypted message"
        aria-label="Message"
        disabled={!ready}
      ></textarea>
      <LengthCount {length} />
    </div>
    <button
      type="button"
      title="Send"
      class="send"
      aria-label="Send"
      disabled={!ready || length > MAX_MESSAGE}
      onclick={send}
    >
      <SendHorizontal size={20} aria-hidden="true" />
    </button>
  </div>
{/if}

<style>
  h1 {
    overflow: hidden;
    margin: 0;
    font-size: var(--fs-body);
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  small {
    margin-left: 4px;
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 400;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
    margin-right: 8px;
    padding: 0 8px;
    border: 1px solid var(--rule);
    border-radius: var(--radius-sm);
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 600;
    line-height: 20px;
  }
  button.chip {
    min-height: 28px;
    max-width: 45%;
    background: none;
  }
  @media (pointer: coarse) {
    button.chip {
      min-height: 40px;
    }
  }
  .chip :global(svg) {
    flex: none;
  }
  .as {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button.chip:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
  .chip.same,
  .chip.same:hover {
    border-color: currentColor;
    color: var(--ok);
  }
  .chip.changed,
  .chip.changed:hover {
    border-color: currentColor;
    color: var(--danger);
  }

  .log-wrap {
    overflow-wrap: anywhere; /* a name can end with a domain of 200 letters */
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column-reverse;
    min-height: 0;
  }
  .log {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-bottom: 20px;
  }
  .log:focus-visible {
    outline-offset: -2px;
  }
  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .loading {
    margin: 0;
    padding: 12px;
    color: var(--muted);
    font-size: var(--fs-label);
    text-align: center;
  }
  /* lines up with the text of the messages below it */
  .empty {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 32px 16px 16px calc(var(--lane-w) + 16px);
    color: var(--muted);
  }
  .empty h2 {
    margin: 8px 0 0;
    color: var(--text-color);
    font-size: var(--fs-h2);
    font-weight: 800;
    line-height: 1.2;
  }
  .empty p {
    max-width: 75ch;
    margin: 0;
  }
  .pill {
    position: absolute;
    left: 50%;
    bottom: 12px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 0 14px;
    transform: translateX(-50%);
    background: var(--accent);
    border: 0;
    border-radius: var(--radius-lg);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.3);
    color: var(--accent-ink);
    font-size: var(--fs-ui);
    font-weight: 700;
  }
  .pill:hover {
    filter: brightness(1.1);
  }

  .quiet,
  .primary {
    min-height: 40px;
    padding: 0 14px;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    background: none;
  }
  .quiet:hover:not(:disabled) {
    background: var(--background-hover);
  }
  .quiet:disabled {
    opacity: 0.6;
    cursor: progress;
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-ink);
    font-weight: 700;
  }
  .primary:hover {
    filter: brightness(1.1);
  }
  .earlier {
    display: block;
    margin: 12px auto 4px;
  }

  .identity {
    flex: none;
    margin: 0 16px 12px;
    padding: 12px;
    background: var(--higher-color);
    border: 1px solid var(--danger);
    border-radius: var(--radius);
  }
  .identity:focus {
    outline: none;
  }
  .identity p {
    max-width: 75ch;
    margin: 6px 0 10px;
  }
  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .note {
    flex: none;
    margin: 0 16px 8px;
    font-size: var(--fs-ui);
  }
  .error {
    color: var(--danger);
  }

  /* the bar of MessageBox */
  .composer {
    position: relative;
    display: flex;
    flex: none;
    align-items: flex-end;
    gap: 6px;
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
  .tool:hover:not(:disabled),
  .tool.on {
    background: var(--background-hover);
    color: var(--text-color);
  }
  .send {
    background: var(--accent);
    color: var(--accent-ink);
  }
  .send:hover:not(:disabled) {
    filter: brightness(1.1);
  }
  .tool:disabled,
  .send:disabled,
  .input.off {
    opacity: 0.45;
    cursor: default;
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
    animation: enter 0.14s var(--ease-out);
    --tw-enter-opacity: 0;
    --tw-enter-translate-y: 6px;
  }
  .input {
    flex: 1;
    min-width: 0;
    background: var(--background-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    transition: border-color 0.12s var(--ease-out);
  }
  .input:hover:not(.off) {
    border-color: var(--muted);
  }
  .input:focus-within {
    border-color: var(--accent);
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }
  textarea {
    display: block;
    width: 100%;
    min-height: 38px;
    max-height: 298px;
    padding: 9px 12px;
    background: none;
    border: 0;
    outline: none;
    resize: none;
    line-height: inherit;
  }
  /* a long name must not wrap and get cut off in the one-line box */
  textarea::placeholder {
    overflow: hidden;
    color: var(--muted);
    opacity: 1;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
