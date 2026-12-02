<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { page } from '$app/state';
  import { LockKeyhole, SendHorizontal } from '@lucide/svelte';
  import { currentUser } from '$lib/store.svelte';
  import { markRead } from '$lib/api/unread';
  import Message from '$lib/components/app/message/Message.svelte';
  import DmNotice from '$lib/components/app/DmNotice.svelte';
  import { ApiError } from '$lib/dm/errors';
  import { appApi } from '$lib/dm/client';
  import { dmActive, dmDeleted, dmKey, dmIncoming, dmState, startDm } from '$lib/dm/store';
  import { conversations, loadConversations, peerOf, type Peer } from '$lib/dm/peers';
  import { IdentityChangedError, NoPeerDevicesError, type DmService, type LocalMessage } from '$lib/dm/service';
  import type { IMessage } from '$lib/types/delta';

  const channelId = $derived(page.params.channelId!);
  let peer = $state<Peer>();
  let svc = $state<DmService>();
  let messages = $state<LocalMessage[]>([]);
  let hasMore = $state(false);
  let loading = $state(true);
  let text = $state('');
  let sending = $state(false);
  let error = $state('');
  let identity = $state<{ userId: string; deviceId: string; identityKey: string }>();
  let log = $state<HTMLElement>();
  let box = $state<HTMLTextAreaElement>();

  const api = appApi(() => svc?.deviceId);
  const sorted = (l: LocalMessage[]) => [...l].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const merge = (l: LocalMessage[]) => sorted([...new Map([...messages, ...l].map((m) => [m.id, m])).values()]);

  async function scrollEnd() {
    await tick();
    log?.scrollTo({ top: log.scrollHeight });
  }

  // the messages the shared Message component shows; unreadable ones say so instead of staying blank
  function view(m: LocalMessage): IMessage {
    const mine = m.authorId === $currentUser.id;
    const author = mine ? $currentUser : (peer ?? { id: m.authorId, username: 'Unknown user', avatar: null });
    const content =
      m.status === 'ok'
        ? m.text
        : m.status === 'identity'
          ? '🔒 Waiting for you to accept a new safety number before this can be read.'
          : '🔒 This message could not be decrypted on this device.';
    return { id: m.id, content, embeds: [], author, createdAt: m.createdAt, channelId, ephemeral: false } as unknown as IMessage;
  }

  onMount(async () => {
    dmActive.set(channelId);
    markRead(dmKey(channelId));
    const hint = page.url.searchParams.get('with');
    try {
      if (hint) peer = await peerOf(api, hint);
      else {
        const list = $conversations.length ? $conversations : await loadConversations(api);
        peer = list.find((c) => c.id === channelId)?.peer;
      }
    } catch {
      /* the header falls back to a generic name */
    }
    svc = await startDm();
    if (!svc) return void (loading = false);
    messages = sorted(await svc.local(channelId));
    loading = false;
    await scrollEnd();
    try {
      const r = await svc.load(channelId);
      messages = merge(r.messages);
      hasMore = r.hasMore;
      await scrollEnd();
    } catch (e: any) {
      error = e?.message ?? 'Could not load earlier messages.';
    }
    box?.focus();
  });
  onDestroy(() => dmActive.set(undefined));

  // Messages that arrive while this view is open. These effects write `messages`, so they must not
  // also read it as a dependency (untrack), or they would re-trigger themselves forever.
  $effect(() => {
    const m = $dmIncoming;
    if (m && m.channelId === channelId) {
      untrack(() => {
        messages = merge([m]);
        markRead(dmKey(channelId));
        scrollEnd();
      });
    }
  });
  $effect(() => {
    const d = $dmDeleted;
    if (d && d.channelId === channelId) untrack(() => (messages = messages.filter((m) => m.id !== d.id)));
  });

  async function earlier() {
    if (!svc || !messages.length) return;
    try {
      const r = await svc.load(channelId, { before: messages[0].id });
      messages = merge(r.messages);
      hasMore = r.hasMore;
    } catch (e: any) {
      error = e?.message ?? 'Could not load earlier messages.';
    }
  }

  async function send() {
    const body = text.trim();
    if (!body || sending || !svc || !peer) return;
    sending = true;
    error = '';
    try {
      const m = await svc.send(channelId, peer.id, body);
      messages = merge([m]);
      text = '';
      await scrollEnd();
    } catch (e: any) {
      if (e instanceof IdentityChangedError) identity = { userId: e.userId, deviceId: e.deviceId, identityKey: e.identityKey };
      else if (e instanceof NoPeerDevicesError) error = e.message;
      else if (e instanceof ApiError && e.status === 404) error = 'This person is no longer available. The conversation is read-only.';
      else if (e instanceof ApiError && e.status === 401) error = 'You are not part of this conversation.';
      else if (e instanceof ApiError && e.status === 429) error = 'Too many messages. Wait a moment and try again.';
      else error = e?.message ?? 'The message was not sent.';
    }
    sending = false;
    box?.focus();
  }

  async function accept() {
    if (!svc || !identity) return;
    const { userId, deviceId, identityKey } = identity;
    identity = undefined;
    try {
      const read = await svc.acceptIdentity(userId, deviceId, identityKey, channelId);
      if (read.length) messages = merge(read);
      await send();
    } catch (e: any) {
      error = e?.message ?? 'Could not accept the new safety number.';
    }
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  }
  const unreadable = $derived(messages.some((m) => m.status === 'identity'));
</script>

<svelte:head>
  <title>{peer ? `${peer.username} · ` : ''}Direct message · Delta</title>
</svelte:head>

<div class="chat">
  <header class="top">
    <a class="back" href="/dm">← Messages</a>
    <h1>{peer?.username ?? 'Direct message'}</h1>
    <span class="lock"><LockKeyhole size={14} aria-hidden="true" /> End-to-end encrypted</span>
  </header>

  <div class="notices"><DmNotice /></div>

  <section class="log" bind:this={log} aria-label="Messages" tabindex="-1">
    {#if hasMore}
      <button type="button" class="earlier" onclick={earlier}>Load earlier messages</button>
    {/if}
    {#if loading}
      <p class="muted" role="status">Loading…</p>
    {:else if !messages.length && $dmState.status === 'ready'}
      <p class="muted empty">
        No messages on this device yet. Messages sent before this device was set up can't be read
        here.
      </p>
    {/if}
    <ul>
      {#each messages as m, i (m.id)}
        <li><Message {...view(m)} lastMessage={i ? view(messages[i - 1]) : undefined} /></li>
      {/each}
    </ul>
  </section>

  {#if identity}
    <div class="identity" role="alertdialog" aria-labelledby="idt" aria-describedby="idd">
      <strong id="idt">Safety number changed</strong>
      <p id="idd">
        The encryption keys of {peer?.username ?? 'this person'} changed. This can happen when they
        reinstall the app, but it can also mean someone is intercepting the conversation. Compare a
        safety number with them in person or on another channel before you continue.
      </p>
      <div class="actions">
        <button type="button" class="primary" onclick={accept}>Accept and send</button>
        <button type="button" onclick={() => (identity = undefined)}>Don't send</button>
      </div>
    </div>
  {/if}
  {#if unreadable && !identity}
    <p class="note" role="status">Some messages are waiting for you to accept a changed safety number.</p>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <form class="composer" onsubmit={(e) => { e.preventDefault(); send(); }}>
    <textarea
      bind:this={box}
      bind:value={text}
      {onkeydown}
      rows="1"
      maxlength="4000"
      placeholder={peer ? `Message ${peer.username}` : 'Message'}
      aria-label="Message"
      disabled={$dmState.status !== 'ready' || sending}
    ></textarea>
    <button type="submit" class="send" aria-label="Send" disabled={!text.trim() || sending || $dmState.status !== 'ready'}>
      <SendHorizontal size={18} />
    </button>
  </form>
</div>

<style>
  .chat {
    display: flex;
    flex-direction: column;
    height: 100dvh;
    max-width: 860px;
    margin: 0 auto;
  }
  .top {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 12px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--rule);
  }
  h1 {
    margin: 0;
    font-size: var(--fs-title, 1.1rem);
  }
  .back {
    color: var(--muted);
    text-decoration: none;
  }
  .lock {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
    color: var(--muted);
    font-size: var(--fs-small, 0.8rem);
  }
  .notices {
    padding: 0 16px;
  }
  .notices:not(:empty) {
    padding-top: 12px;
  }
  .log {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  ul {
    margin: 0;
    padding: 0 0 12px;
    list-style: none;
  }
  .muted {
    padding: 12px 16px;
    color: var(--muted);
  }
  .earlier {
    display: block;
    margin: 8px auto;
    padding: 6px 12px;
    background: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    color: var(--text-color);
  }
  .identity {
    margin: 0 16px 8px;
    padding: 12px;
    background: var(--higher-color);
    border: 1px solid var(--danger);
    border-radius: var(--radius);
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
    margin: 0 16px 8px;
    font-size: var(--fs-ui);
  }
  .error {
    color: var(--danger);
  }
  .composer {
    display: flex;
    gap: 8px;
    padding: 8px 16px calc(12px + env(safe-area-inset-bottom));
  }
  textarea {
    flex: 1;
    min-height: 44px;
    max-height: 160px;
    padding: 10px 12px;
    resize: none;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    color: var(--text-color);
    font: inherit;
  }
  .send {
    width: 44px;
    min-height: 44px;
    background: var(--accent);
    border: 0;
    border-radius: var(--radius);
    color: var(--accent-ink);
  }
  .send:disabled {
    opacity: 0.5;
  }
</style>
