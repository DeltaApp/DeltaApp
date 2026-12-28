<script lang="ts">
  import { Copy, Pause, Play, Trash2, X } from '@lucide/svelte';
  import { announce } from '$lib/a11y';
  import { devtools, type DevEvent } from '$lib/devtools.svelte';
  import DevTree from './DevTree.svelte';

  let query = $state('');
  let picked = $state.raw<DevEvent>();
  let copied = $state('');

  const shown = $derived.by(() => {
    const name = query.trim().toUpperCase().replaceAll(' ', '_');
    return devtools.events.filter((e) => e.name.includes(name));
  });

  const time = new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
    hour12: false,
  });
  const took = (ms: number) => `${ms.toFixed(1)} ms`;

  function pick(event: DevEvent) {
    picked = event;
    copied = '';
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(picked!.data, null, 2));
      copied = 'Copied';
    } catch {
      copied = 'Could not copy';
    }
    announce(copied);
  }
  function clear() {
    devtools.clear();
    picked = undefined;
  }
</script>

<aside id="devtools" aria-label="Developer tools">
  <header>
    <h2>Developer tools</h2>
    <button
      type="button"
      class="tool"
      title="Close"
      aria-label="Close developer tools"
      onclick={() => devtools.close()}><X size={18} aria-hidden="true" /></button
    >
  </header>
  <div class="bar">
    <button
      type="button"
      class="tool"
      title={devtools.paused ? 'Go on' : 'Pause'}
      aria-label={devtools.paused ? 'Go on listing events' : 'Pause the list of events'}
      onclick={() => (devtools.paused = !devtools.paused)}
    >
      {#if devtools.paused}<Play size={18} aria-hidden="true" />{:else}<Pause
          size={18}
          aria-hidden="true"
        />{/if}
    </button>
    <button
      type="button"
      class="tool"
      title="Clear"
      aria-label="Clear the list of events"
      onclick={clear}><Trash2 size={18} aria-hidden="true" /></button
    >
    <input
      type="search"
      placeholder="Search by event name"
      aria-label="Search by event name"
      autocomplete="off"
      spellcheck="false"
      bind:value={query}
    />
  </div>
  <div class="row head" aria-hidden="true">
    <span>Event</span><span>Took</span><span>Time</span>
  </div>
  <ul>
    {#each shown as event (event.id)}
      <li>
        <button
          type="button"
          class="row"
          aria-current={picked?.id === event.id}
          onclick={() => pick(event)}
        >
          <span class="name">{event.name}</span><span>{took(event.ms)}</span><span
            >{time.format(event.at)}</span
          >
        </button>
      </li>
    {:else}
      <li class="none">
        {#if devtools.events.length}No event has this name.{:else if devtools.paused}Paused.{:else}What
          the server sends appears here.{/if}
      </li>
    {/each}
  </ul>
  {#if picked}
    <section aria-label="Event {picked.name}">
      <div class="title">
        <h3>{picked.name}</h3>
        <span class="copied">{copied}</span>
        <button
          type="button"
          class="tool"
          title="Copy as JSON"
          aria-label="Copy the event as JSON"
          onclick={copy}><Copy size={18} aria-hidden="true" /></button
        >
      </div>
      <p>{time.format(picked.at)} · {took(picked.ms)}</p>
      {#key picked.id}<div class="tree"><DevTree name="d" value={picked.data} /></div>{/key}
    </section>
  {/if}
</aside>

<style>
  aside {
    display: flex;
    flex: none;
    flex-direction: column;
    width: 380px;
    min-height: 0;
    background: var(--higher-color);
    border-left: 1px solid var(--rule);
    font-size: var(--fs-ui);
  }
  header,
  .bar,
  .title {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
  }
  header {
    height: var(--bar-h);
    padding: 0 8px 0 16px;
    border-bottom: 1px solid var(--rule);
  }
  .bar {
    padding: 8px;
  }
  h2,
  h3 {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: var(--fs-h3);
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .tool {
    display: grid;
    flex: none;
    place-items: center;
    width: 36px;
    height: 36px;
    padding: 0;
    background: none;
    border: 0;
    border-radius: var(--radius);
    color: var(--muted);
  }
  .tool:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
  input {
    flex: 1;
    min-width: 0;
    height: 36px;
    padding: 0 10px;
    background: var(--background-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    color: var(--text-color);
    font: inherit;
  }
  .row {
    display: grid;
    grid-template-columns: 1fr 72px 96px;
    gap: 8px;
    align-items: center;
    width: 100%;
    min-height: 36px;
    padding: 0 16px;
    background: none;
    border: 0;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    text-align: left;
  }
  .head {
    flex: none;
    border-bottom: 1px solid var(--rule);
    font-size: var(--fs-label);
    font-weight: 700;
  }
  .name {
    overflow: hidden;
    color: var(--text-color);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  li .row:hover,
  li .row[aria-current='true'] {
    background: var(--background-hover);
  }
  ul {
    flex: 1 1 0;
    min-height: 120px;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }
  .none {
    padding: 16px;
    color: var(--muted);
  }
  section {
    flex: 1.4 1 0;
    min-height: 0;
    padding: 8px 8px 16px 16px;
    overflow-y: auto;
    border-top: 1px solid var(--rule);
  }
  .copied,
  p {
    color: var(--muted);
  }
  p {
    margin: 0 0 8px;
  }
  .tree {
    font-family: var(--font-mono);
    font-size: var(--fs-label);
    line-height: 1.5;
  }
  @media (max-width: 1000px) {
    /* no room beside the chat: over it */
    aside {
      position: absolute;
      inset: 0 0 0 auto;
      z-index: 20;
      width: min(100%, 380px);
    }
  }
</style>
