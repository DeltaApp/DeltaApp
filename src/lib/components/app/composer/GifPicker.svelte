<script lang="ts">
  import { queueSend } from '$lib/api/outbox';
  import { apiUrl, serverInfo } from '$lib/api/host';
  import { gif as usable, gifCategories, limited, list, text } from '$lib/api/shape';
  import type {
    CATEGORY_OBJECT,
    CategoryResponse,
    GIF_OBJECT,
    SearchResponse,
  } from '$lib/types/gif';
  import { Search, X } from '@lucide/svelte';
  import { onMount } from 'svelte';

  let { guildId, channelId, onclose }: { guildId: string; channelId: string; onclose: () => void } =
    $props();

  const MAX_RESULTS = 100;
  const MIN_QUERY = 2;
  const DEBOUNCE_MS = 400;

  let input = $state<HTMLInputElement>();
  let results = $state<HTMLDivElement>();
  let sentinel = $state<HTMLDivElement>();

  let query = $state('');
  let gifs = $state<GIF_OBJECT[]>([]);
  let categories = $state<CATEGORY_OBJECT[]>([]);
  let next = $state<string | undefined>();
  let status = $state<'idle' | 'loading' | 'error'>('idle');
  /** why there are no GIFs */
  let why = $state('');
  // what the current result set was fetched for; avoids re-running identical searches
  let active = $state<{ term: string; path?: string } | undefined>();

  let controller: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const trimmed = $derived(query.trim());
  const searching = $derived(trimmed.length >= MIN_QUERY);
  const tooShort = $derived(trimmed.length > 0 && trimmed.length < MIN_QUERY);

  async function request(body: Record<string, unknown>, signal: AbortSignal) {
    const res = await fetch(apiUrl($serverInfo.gif.endpoint), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) throw new Error(`tenor ${res.status}`);
    const { results, next } = (await limited(res).json()) as Partial<SearchResponse>;
    // a page without anything new is the last one, or this would ask for ever
    return { results: list(results, usable), next: results?.length ? text(next, 1000) : '' };
  }

  function failed(e: unknown) {
    console.error(e);
    why =
      (e as Error).message === 'tenor 429'
        ? 'Too many searches. Wait a minute and try again.'
        : `Could not reach ${$serverInfo.gif.provider ?? 'GIF'} search.`;
    status = 'error';
  }

  /** Run a search from scratch (reset) or fetch the next page of the current one. */
  async function load(target: { term: string; path?: string }, page?: string) {
    controller?.abort();
    const mine = (controller = new AbortController());
    status = 'loading';
    if (!page) {
      gifs = [];
      next = undefined;
      active = target;
    }
    try {
      const body = target.path
        ? { path: target.path, next: page }
        : { query: target.term, next: page };
      const data = await request(body, mine.signal);
      const seen = new Set(gifs.map((g) => g.id));
      gifs = page ? [...gifs, ...data.results.filter((g) => !seen.has(g.id))] : data.results;
      next = data.next || undefined;
      status = 'idle';
    } catch (e) {
      if (!mine.signal.aborted) failed(e);
    }
  }

  function reset() {
    controller?.abort();
    clearTimeout(timer);
    gifs = [];
    next = undefined;
    active = undefined;
    status = 'idle';
  }

  function onInput() {
    clearTimeout(timer);
    if (!searching) return reset();
    timer = setTimeout(() => searchNow(), DEBOUNCE_MS);
  }

  function searchNow() {
    clearTimeout(timer);
    if (!searching) return;
    if (active && !active.path && active.term === trimmed && status !== 'error') return;
    load({ term: trimmed });
  }

  function pickCategory(category: CATEGORY_OBJECT) {
    query = category.name.replace('#', '');
    clearTimeout(timer);
    load({ term: query, path: category.path });
    input?.focus();
  }

  function clear() {
    query = '';
    reset();
    input?.focus();
  }

  async function send(gif: GIF_OBJECT) {
    const full = gif.media_formats.gif;
    onclose();
    queueSend({
      embeds: [
        {
          type: 'image',
          image: { url: full.url, width: full.dims[0] ?? 0, height: full.dims[1] ?? 0 },
        },
      ],
      guildId,
      channelId,
    });
  }

  function retry() {
    if (active) load(active, undefined);
    else if (!categories.length) loadCategories();
  }

  async function loadCategories() {
    const mine = (controller = new AbortController());
    status = 'loading';
    try {
      const res = await fetch(apiUrl($serverInfo.gif.endpoint), {
        signal: mine.signal,
      });
      if (!res.ok) throw new Error(`tenor ${res.status}`);
      categories = gifCategories(((await limited(res).json()) as CategoryResponse).tags);
      status = 'idle';
    } catch (e) {
      if (!mine.signal.aborted) failed(e);
    }
  }

  onMount(() => {
    loadCategories();
    input?.focus();
    return () => {
      controller?.abort();
      clearTimeout(timer);
    };
  });

  // infinite scroll: watch the sentinel inside the scrolling results box
  $effect(() => {
    if (!sentinel || !results || !next || gifs.length >= MAX_RESULTS) return;
    const target = active;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && next && target && status === 'idle') load(target, next);
      },
      { root: results, rootMargin: '200px' },
    );
    io.observe(sentinel);
    return () => io.disconnect();
  });

  const ratio = (gif: GIF_OBJECT) => {
    const [w, h] = gif.media_formats.tinygif.dims;
    return w && h ? `${w} / ${h}` : '4 / 3';
  };
</script>

<div class="gifmenu">
  <form
    class="searchbar"
    role="search"
    onsubmit={(e) => {
      e.preventDefault();
      searchNow();
    }}
  >
    <Search size={16} aria-hidden="true" />
    <input
      bind:this={input}
      bind:value={query}
      oninput={onInput}
      type="search"
      name="search"
      placeholder="Search {$serverInfo.gif.provider ?? 'GIFs'}"
      aria-label="Search {$serverInfo.gif.provider ?? 'GIFs'}"
      maxlength="50"
      autocomplete="off"
      enterkeyhint="search"
    />
    {#if query}
      <button type="button" class="clear" title="Clear search" onclick={clear}>
        <X size={16} style="pointer-events: none" />
      </button>
    {/if}
  </form>

  <div bind:this={results} class="results">
    {#if status === 'error'}
      <div class="note" role="alert">
        <p>{why}</p>
        <button type="button" class="retry" onclick={retry}>Try again</button>
      </div>
    {:else if gifs.length}
      <div class="tiles">
        {#each gifs as gif (gif.id)}
          <button
            type="button"
            class="gif"
            title={gif.content_description || 'GIF'}
            onclick={() => send(gif)}
          >
            <img
              src={gif.media_formats.tinygif.url}
              alt={gif.content_description || 'GIF result'}
              style="aspect-ratio: {ratio(gif)}"
              loading="lazy"
              draggable="false"
            />
          </button>
        {/each}
      </div>
      <div bind:this={sentinel} class="sentinel" aria-hidden="true"></div>
      {#if status === 'loading'}<p class="hint">Loading…</p>{/if}
    {:else if status === 'loading' && active}
      <div class="tiles">
        {#each Array.from({ length: 8 }) as _, i (i)}
          <div class="skeleton" style="height: {96 + ((i * 37) % 5) * 14}px"></div>
        {/each}
      </div>
    {:else if active}
      <div class="note"><p>No GIFs for “{active.term}”.</p></div>
    {:else if tooShort}
      <p class="hint">Type at least {MIN_QUERY} characters.</p>
    {:else if categories.length}
      <div class="tiles">
        {#each categories as category, i (`${i}:${category.name}`)}
          <button type="button" class="category" onclick={() => pickCategory(category)}>
            <img src={category.image} alt="" loading="lazy" draggable="false" />
            <span>{category.name.replace('#', '')}</span>
          </button>
        {/each}
      </div>
    {:else if status === 'loading'}
      <p class="hint">Loading…</p>
    {:else}
      <p class="hint">Type to search {$serverInfo.gif.provider ?? 'GIFs'}.</p>
    {/if}
  </div>

  <p class="foot">
    {#if $serverInfo.gif.provider}GIFs by {$serverInfo.gif.provider}{' · '}{/if}Searches go to {$serverInfo.name}
  </p>
</div>

<style>
  .gifmenu {
    display: flex;
    flex-direction: column;
    min-height: 0;
    flex: 1;
  }
  .searchbar {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 8px;
    padding: 0 4px 0 10px;
    background: var(--background-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    color: var(--muted);
  }
  .searchbar:hover {
    border-color: var(--muted);
  }
  .searchbar:focus-within {
    border-color: var(--accent);
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }
  .searchbar input {
    flex: 1;
    min-width: 0;
    min-height: 38px;
    padding: 0;
    background: none;
    border: 0;
    outline: none;
    color: var(--text-color);
    appearance: none;
  }
  .searchbar input::placeholder {
    color: var(--muted);
  }
  .searchbar input::-webkit-search-cancel-button {
    display: none;
  }
  .clear {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    background: none;
    border: 0;
    border-radius: var(--radius-sm);
    color: var(--muted);
  }
  .clear:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }

  .results {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 8px 8px;
    overscroll-behavior: contain;
  }
  .tiles {
    column-count: 2;
    column-gap: 6px;
    user-select: none;
  }
  .gif,
  .category,
  .skeleton {
    display: block;
    width: 100%;
    margin: 0 0 6px;
    padding: 0;
    break-inside: avoid;
    border: 0;
    border-radius: var(--radius);
    overflow: hidden;
  }
  .gif {
    background: var(--background-hover);
  }
  .gif img {
    display: block;
    width: 100%;
    height: auto;
  }
  .gif:hover img,
  .category:hover img {
    filter: brightness(1.08);
  }
  .skeleton {
    background: var(--background-hover);
    animation: pulse 1.4s ease-in-out infinite;
  }
  @keyframes pulse {
    50% {
      opacity: 0.55;
    }
  }
  .category {
    position: relative;
    height: 84px;
    background: var(--background-hover);
  }
  .category img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .category span {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: rgb(10 10 12 / 0.58);
    color: #fff;
    font-weight: 700;
    text-transform: capitalize;
  }
  .sentinel {
    height: 1px;
  }
  .hint,
  .note {
    margin: 0;
    padding: 20px 8px;
    color: var(--muted);
    text-align: center;
  }
  .note p {
    margin: 0 0 10px;
  }
  .retry {
    min-height: 36px;
    padding: 0 14px;
    background: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    font-weight: 600;
  }
  .retry:hover {
    border-color: var(--muted);
    background: var(--background-hover);
  }
  .foot {
    flex: none;
    margin: 0;
    padding: 6px 12px;
    border-top: 1px solid var(--rule);
    color: var(--muted);
    font-size: var(--fs-label);
  }
</style>
