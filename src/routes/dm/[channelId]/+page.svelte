<script module lang="ts">
  // These outlive one open chat. A send keeps going, in order, when you switch conversation, and what you had
  // typed is still there when you come back. Memory only: nothing is written to disk.
  let queue: Promise<void> = Promise.resolve();
  let seq = 0;
  const drafts = new Map<string, string>();
</script>

<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { page } from '$app/state';
  import { ArrowDown, ChevronLeft, LockKeyhole, SendHorizontal } from '@lucide/svelte';
  import { currentUser } from '$lib/store.svelte';
  import { markRead } from '$lib/api/unread';
  import DmMessage from '$lib/components/app/DmMessage.svelte';
  import DmNotice from '$lib/components/app/DmNotice.svelte';
  import UserAvatar from '$lib/components/app/UserAvatar.svelte';
  import { ApiError } from '$lib/dm/errors';
  import { appApi } from '$lib/dm/client';
  import { dayLabel, sameDay, sameRun } from '$lib/dm/format';
  import {
    dmActive,
    dmDeleted,
    dmKey,
    dmIncoming,
    dmOutbox,
    dmState,
    notePreview,
    startDm,
    type Out,
  } from '$lib/dm/store';
  import { conversations, loadConversations, peerOf, type Peer } from '$lib/dm/peers';
  import {
    IdentityChangedError,
    NoPeerDevicesError,
    SendUncertainError,
    type DmService,
    type LocalMessage,
  } from '$lib/dm/service';

  const LIMIT = 4000;
  /** the layout re-creates this page for every conversation, so the id never changes while it lives */
  const channelId = page.params.channelId!;

  let peer = $state<Peer>();
  let svc = $state<DmService>();
  let messages = $state<LocalMessage[]>([]);
  let hasMore = $state(false);
  /** where "Load earlier messages" continues from: the oldest message the server sent, readable here or not */
  let cursor = $state<string>();
  let loading = $state(true);
  let loadingMore = $state(false);
  let text = $state(drafts.get(channelId) ?? '');
  let error = $state('');
  let pill = $state(false);
  /** `resend`: a message of mine is waiting for this; otherwise a received one is locked behind it */
  let identity = $state<{
    userId: string;
    deviceId: string;
    identityKey: string;
    resend: boolean;
  }>();
  let log = $state<HTMLElement>();
  let box = $state<HTMLTextAreaElement>();
  let dialog = $state<HTMLDivElement>();

  const api = appApi(() => svc?.deviceId);
  const sorted = (l: LocalMessage[]) =>
    [...l].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const merge = (l: LocalMessage[]) =>
    sorted([...new Map([...messages, ...l].map((m) => [m.id, m])).values()]);

  // the composer waits for the service too: the state can turn 'ready' a moment before `svc` is assigned,
  // and an Enter in that gap would silently do nothing
  const ready = $derived($dmState.status === 'ready' && !!svc);
  const name = $derived(peer?.username ?? 'this person');
  const who = $derived(identity?.userId === $currentUser?.id ? 'one of your other devices' : name);
  const unreadable = $derived(messages.some((m) => m.status === 'identity'));
  const outbox = $derived($dmOutbox[channelId] ?? []);

  // what the log shows: stored messages, then the ones still being sent; each knows if it starts a run or a day
  const rows = $derived.by(() => {
    const me = $currentUser?.id ?? '';
    const all = [
      ...messages.map((m) => ({
        key: m.id,
        text: m.text,
        at: m.createdAt,
        authorId: m.authorId,
        status: m.status,
        state: 'sent' as const,
        m,
      })),
      ...outbox.map((o) => ({
        key: o.key,
        text: o.text,
        at: o.at,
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
        first: !sameRun(prev && { authorId: prev.authorId, createdAt: prev.at }, {
          authorId: r.authorId,
          createdAt: r.at,
        }),
        day: !prev || !sameDay(prev.at, r.at) ? dayLabel(r.at) : undefined,
      };
    });
  });

  // ---- scrolling ---------------------------------------------------------------------------------

  const nearEnd = () => !log || log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  function onscroll() {
    if (nearEnd()) pill = false;
  }
  /**
   * Go to the newest message. Callers decide `stick` BEFORE the log changes (was the reader at the bottom?),
   * because by the time the new row is drawn the reader may already have scrolled away.
   */
  async function scrollEnd(stick = true) {
    await tick();
    if (!log || !stick) return;
    log.scrollTo({ top: log.scrollHeight });
    pill = false;
  }

  // The dialog, the note and the error line sit under the log and shrink it. If the reader was at the bottom,
  // keep them there, or the last message (with its Retry) would slide under the dialog.
  let wasNear = true;
  $effect.pre(() => {
    void identity;
    void error;
    void unreadable;
    wasNear = untrack(nearEnd);
  });
  $effect(() => {
    void identity;
    void error;
    void unreadable;
    if (wasNear) untrack(() => scrollEnd(true));
  });

  // Touch screens would pop the keyboard up over the chat; there the reader taps the box when ready.
  const finePointer = () =>
    typeof matchMedia !== 'undefined' && matchMedia('(pointer: fine)').matches;
  const refocus = () => {
    if (finePointer()) box?.focus();
  };

  // ---- loading -----------------------------------------------------------------------------------

  onMount(async () => {
    dmActive.set(channelId);
    markRead(dmKey(channelId));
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
    messages = sorted(await svc.local(channelId));
    loading = false;
    await scrollEnd(true);
    try {
      const r = await svc.load(channelId);
      const stick = nearEnd();
      messages = merge(r.messages);
      hasMore = r.hasMore;
      cursor = r.cursor;
      await scrollEnd(stick);
    } catch (e: any) {
      error = e?.message ?? 'Could not load this conversation.';
    }
    refocus();
  });

  // what the window did while it was hidden is read when it comes back
  onMount(() => {
    const seen = () => {
      if (!document.hidden) markRead(dmKey(channelId));
    };
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('focus', seen);
    return () => {
      document.removeEventListener('visibilitychange', seen);
      window.removeEventListener('focus', seen);
    };
  });

  onDestroy(() => {
    if (get(dmActive) === channelId) dmActive.set(undefined);
    if (text.trim()) drafts.set(channelId, text);
    else drafts.delete(channelId);
  });

  // Messages that arrive while this view is open. These effects write `messages`, so they must not
  // also read it as a dependency (untrack), or they would re-trigger themselves forever.
  onMount(() => {
    const offIncoming = dmIncoming.on((m) => {
      if (m.channelId !== channelId) return;
      const stick = nearEnd();
      messages = merge([m]);
      markRead(dmKey(channelId));
      if (stick) scrollEnd();
      else if (!m.outgoing) pill = true;
    });
    const offDeleted = dmDeleted.on((d) => {
      if (d.channelId === channelId) messages = messages.filter((m) => m.id !== d.id);
    });
    return () => {
      offIncoming();
      offDeleted();
    };
  });

  async function earlier() {
    if (!svc || !cursor || loadingMore) return;
    loadingMore = true;
    const height = log?.scrollHeight ?? 0;
    const top = log?.scrollTop ?? 0;
    try {
      const r = await svc.load(channelId, { before: cursor });
      messages = merge(r.messages);
      hasMore = r.hasMore;
      cursor = r.cursor;
      await tick();
      // keep what the reader was looking at where it was
      if (log) log.scrollTop = top + (log.scrollHeight - height);
    } catch (e: any) {
      error = e?.message ?? 'Could not load earlier messages.';
    }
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
    if (!body || !svc || !ready) return;
    if (!peer) {
      error = 'Could not tell who this conversation is with. Go back and open it again.';
      return;
    }
    const o: Out = {
      key: `out-${++seq}`,
      text: body,
      at: new Date().toISOString(),
      state: 'sending',
    };
    setOut((l) => [...l, o]);
    text = '';
    drafts.delete(channelId);
    error = '';
    scrollEnd(true);
    box?.focus(); // after Send the reader is typing the next one: the keyboard stays up on a phone
    dispatch(o);
  }

  // one at a time, across every open chat: the encryption ratchet moves on every message, so sends keep their order
  const dispatch = (o: Out) => void (queue = queue.then(() => deliver(o)));

  async function deliver(o: Out) {
    if (!mine().some((x) => x.key === o.key)) return; // discarded while it waited
    if (!svc || !peer) {
      patch(o.key, 'failed');
      return;
    }
    patch(o.key, 'sending');
    try {
      const m = await svc.send(channelId, peer.id, o.text, { attempt: o.attempt });
      setOut((l) => l.filter((x) => x.key !== o.key));
      messages = merge([m]);
      notePreview(m);
      await scrollEnd(true);
    } catch (e: any) {
      if (e instanceof IdentityChangedError) {
        patch(o.key, 'failed', 'identity');
        identity = {
          userId: e.userId,
          deviceId: e.deviceId,
          identityKey: e.identityKey,
          resend: true,
        };
        return;
      }
      // the server may have stored it: keep what a retry needs to look for it instead of sending twice
      if (e instanceof SendUncertainError)
        setOut((l) => l.map((x) => (x.key === o.key ? { ...x, attempt: e.attempt } : x)));
      patch(o.key, 'failed');
      if (e instanceof NoPeerDevicesError) error = e.message;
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
      const read = await svc.acceptIdentity(userId, deviceId, identityKey, channelId);
      if (read.length) {
        messages = merge(read);
        notePreview(read[read.length - 1]);
      }
      // every message that was refused because of this change goes out again, oldest first
      if (resend)
        for (const o of mine()) if (o.state === 'failed' && o.why === 'identity') retry(o.key);
    } catch (e: any) {
      error = e?.message ?? 'Could not accept the new safety number.';
    }
    refocus();
  }
  function cancel() {
    identity = undefined;
    refocus();
  }
  // Focus the dialog once, when it opens, and not its Accept button: a stray Enter from a reader typing ahead
  // must not trust a new key, and a second refused message must not pull focus out of the box again.
  let dialogOpen = false;
  $effect(() => {
    const open = !!identity;
    if (open && !dialogOpen) tick().then(() => dialog?.focus());
    dialogOpen = open;
  });

  // ---- composer ----------------------------------------------------------------------------------

  /** the box grows with what is typed, up to about six lines, then scrolls */
  function grow() {
    if (!box) return;
    const stick = nearEnd();
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight, 160)}px`;
    scrollEnd(stick);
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
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  }
</script>

<svelte:window {onresize} />

<svelte:head>
  <title>{peer ? `${peer.username} · ` : ''}Direct message · Delta</title>
</svelte:head>

<div class="chat">
  <header class="bar">
    <a class="back" href="/dm" aria-label="Back to messages"
      ><ChevronLeft size={20} aria-hidden="true" /></a
    >
    {#if peer}<UserAvatar author={peer} size={36} />{/if}
    <div class="id">
      <h2>{peer?.username ?? 'Direct message'}</h2>
      {#if peer?.handle}<small>{peer.handle}</small>{/if}
    </div>
    <span class="chip"><LockKeyhole size={12} aria-hidden="true" /> Encrypted</span>
  </header>

  <div class="logwrap">
    <!-- a scrollable area must be reachable from the keyboard, or its history cannot be read without a mouse -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <section class="log" bind:this={log} {onscroll} aria-label="Messages" tabindex="0">
      <div class="measure">
        <DmNotice />
        {#if hasMore}
          <button type="button" class="earlier" onclick={earlier} disabled={loadingMore}>
            {loadingMore ? 'Loading…' : 'Load earlier messages'}
          </button>
        {/if}
        {#if loading}
          <p class="muted" role="status">Loading…</p>
        {:else if !hasMore}
          <div class="start">
            {#if peer}<UserAvatar author={peer} size={56} />{/if}
            <h3>
              {peer
                ? `This is the start of your conversation with ${peer.username}`
                : 'This is the start of the conversation'}
            </h3>
            <p>
              <LockKeyhole size={13} aria-hidden="true" /> End-to-end encrypted. Only you and {name} can
              read it.
            </p>
            {#if !rows.length && ready}
              <p class="hint">
                No messages on this device yet. Messages sent before this device was set up can't be
                read here.
              </p>
            {/if}
          </div>
        {/if}
        <ol class="msgs">
          {#each rows as r (r.key)}
            {#if r.day}
              <li class="sep"><span>{r.day}</span></li>
            {/if}
            <li class="item" class:first={r.first} class:mine={r.mine}>
              <DmMessage
                text={r.text}
                at={r.at}
                mine={r.mine}
                first={r.first}
                status={r.status}
                state={r.state}
                onaccept={r.m?.status === 'identity' && r.m.pending?.identityKey
                  ? () => review(r.m!)
                  : undefined}
                onretry={() => retry(r.key)}
                ondiscard={() => discard(r.key)}
              />
            </li>
          {/each}
        </ol>
      </div>
    </section>
    {#if pill}
      <button type="button" class="pill" onclick={() => scrollEnd(true)}
        ><ArrowDown size={14} aria-hidden="true" /> New messages</button
      >
    {/if}
  </div>

  {#if identity}
    <div
      class="identity measure"
      bind:this={dialog}
      role="alertdialog"
      aria-labelledby="idt"
      aria-describedby="idd"
      tabindex="-1"
      onkeydown={(e) => e.key === 'Escape' && cancel()}
    >
      <strong id="idt">Safety number changed</strong>
      <p id="idd">
        The encryption keys of {who} changed. This usually happens after a reinstall or a new device,
        but it can also mean someone is intercepting the conversation. Make sure the change is expected,
        for example by asking them in person or on another channel, before you continue.
      </p>
      <div class="actions">
        <button type="button" class="primary" onclick={accept}>
          {identity.resend ? 'Accept and send' : 'Accept and read'}
        </button>
        <button type="button" onclick={cancel}>{identity.resend ? "Don't send" : 'Cancel'}</button>
      </div>
    </div>
  {/if}
  {#if unreadable && !identity}
    <p class="note measure" role="status">
      Some messages are waiting for you to accept a changed safety number.
    </p>
  {/if}
  {#if error}<p class="error measure" role="alert">{error}</p>{/if}

  <form
    class="composer measure"
    onsubmit={(e) => {
      e.preventDefault();
      send();
    }}
  >
    <div class="field">
      <textarea
        bind:this={box}
        bind:value={text}
        {onkeydown}
        rows="1"
        maxlength={LIMIT}
        placeholder={peer ? `Encrypted message to ${peer.username}` : 'Encrypted message'}
        aria-label="Message"
        disabled={!ready}
      ></textarea>
      {#if text.length >= LIMIT * 0.9}
        <span
          class="count tnum"
          class:full={text.length >= LIMIT}
          aria-label={`${text.length} of ${LIMIT} characters`}>{text.length}/{LIMIT}</span
        >
      {/if}
    </div>
    <button type="submit" class="send" aria-label="Send" disabled={!text.trim() || !ready}>
      <SendHorizontal size={18} aria-hidden="true" />
    </button>
  </form>
</div>

<style>
  .chat {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    height: 100%;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: var(--bar-h);
    padding: 6px 16px;
    background: var(--higher-color);
    border-bottom: 1px solid var(--rule);
  }
  .back {
    display: none;
    place-items: center;
    width: 32px;
    height: 32px;
    margin-left: -8px;
    border-radius: var(--radius);
    color: var(--muted);
  }
  .back:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
  .id {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: 1.25;
  }
  .id h2 {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--fs-body);
  }
  .id small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
    font-size: var(--fs-label);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
    margin-left: auto;
    padding: 2px 8px;
    border: 1px solid var(--rule);
    border-radius: 999px;
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 600;
  }
  .measure {
    width: 100%;
    max-width: 880px;
    margin-inline: auto;
  }
  .logwrap {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  .log {
    position: absolute;
    inset: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 12px 16px 8px;
  }
  .log:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .muted {
    margin: 0;
    padding: 12px 0;
    color: var(--muted);
  }
  .earlier {
    display: block;
    margin: 4px auto 12px;
    padding: 6px 12px;
    background: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    color: var(--text-color);
  }
  .earlier:hover:not(:disabled) {
    background: var(--background-hover);
  }
  .start {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 24px 12px 20px;
    color: var(--muted);
    text-align: center;
  }
  .start h3 {
    margin: 8px 0 0;
    color: var(--text-color);
    font-size: var(--fs-body);
  }
  .start p {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: var(--fs-ui);
  }
  .start .hint {
    display: block;
    max-width: 42ch;
    margin-top: 6px;
  }
  .msgs {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .item {
    display: flex;
    margin-top: 2px;
  }
  .item.first {
    margin-top: 12px;
  }
  .sep {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 18px 0 6px;
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 600;
    user-select: none;
  }
  .sep::before,
  .sep::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--rule);
  }
  .sep + .item {
    margin-top: 6px;
  }
  .pill {
    position: absolute;
    left: 50%;
    bottom: 12px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    transform: translateX(-50%);
    padding: 6px 14px;
    background: var(--accent);
    border: 0;
    border-radius: 999px;
    box-shadow: 0 2px 10px rgb(0 0 0 / 0.35);
    color: var(--accent-ink);
    font-size: var(--fs-ui);
    font-weight: 700;
  }
  .identity {
    margin-bottom: 8px;
    padding: 12px;
    background: var(--higher-color);
    border: 1px solid var(--danger);
    border-radius: var(--radius);
  }
  .identity:focus {
    outline: none;
  }
  .identity p {
    margin: 6px 0 10px;
    line-height: 1.45;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .actions button {
    min-height: 40px;
    padding: 0 14px;
    background: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    color: var(--text-color);
  }
  .actions .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-ink);
    font-weight: 700;
  }
  .note,
  .error {
    margin-top: 0;
    margin-bottom: 8px;
    padding-inline: 16px;
    font-size: var(--fs-ui);
  }
  .error {
    color: var(--danger);
  }
  .composer {
    display: flex;
    align-items: flex-end;
    gap: 8px;
    padding: 8px 16px calc(12px + env(safe-area-inset-bottom));
  }
  .field {
    position: relative;
    flex: 1;
    min-width: 0;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius-lg);
    transition:
      border-color 0.15s var(--ease-out),
      box-shadow 0.15s var(--ease-out);
  }
  .field:focus-within {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  textarea {
    display: block;
    width: 100%;
    min-height: 44px;
    max-height: 160px;
    padding: 11px 14px;
    resize: none;
    background: none;
    border: 0;
    color: var(--text-color);
    font: inherit;
    line-height: 1.4;
  }
  textarea:focus-visible {
    outline: none; /* the field around it shows the focus */
  }
  textarea:disabled {
    opacity: 0.6;
  }
  .count {
    position: absolute;
    right: 12px;
    bottom: 4px;
    color: var(--muted);
    font-size: var(--fs-label);
    pointer-events: none;
  }
  .count.full {
    color: var(--danger);
    font-weight: 700;
  }
  .send {
    flex: none;
    width: 44px;
    height: 44px;
    background: var(--accent);
    border: 0;
    border-radius: var(--radius-lg);
    color: var(--accent-ink);
  }
  .send:disabled {
    opacity: 0.4;
    cursor: default;
  }

  @media (max-width: 800px) {
    .back {
      display: inline-grid;
    }
    .bar {
      padding-inline: 12px;
    }
    .log {
      padding-inline: 12px;
    }
    .composer {
      padding-inline: 12px;
    }
  }
</style>
