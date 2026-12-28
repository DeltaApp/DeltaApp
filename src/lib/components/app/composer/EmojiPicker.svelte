<script lang="ts">
  import { emojiSrc } from '$lib/emoji';
  import { loadCatalog, searchEmoji, type Catalog, type EmojiEntry } from '$lib/emoji/catalog';
  import { Search, X } from '@lucide/svelte';
  import { onMount } from 'svelte';

  let { onpick }: { onpick: (glyph: string) => void } = $props();

  const RECENT_KEY = 'delta:recent-emoji';
  const RECENT_MAX = 16;

  let input = $state<HTMLInputElement>();
  let scroller = $state<HTMLDivElement>();
  let query = $state('');
  let recent = $state<string[]>([]);
  let hovered = $state<EmojiEntry | undefined>();

  // the catalogue loads on first open (a separate chunk), then stays in memory
  let catalog = $state<Catalog>();
  let failed = $state(false);
  const emojiGroups = $derived(catalog?.groups ?? []);
  const found = $derived(catalog && query.trim() ? searchEmoji(catalog.list, query) : undefined);
  const recentEntries = $derived(
    catalog ? recent.map((g) => catalog!.byGlyph.get(g)).filter((e): e is EmojiEntry => !!e) : [],
  );
  const sections = $derived(
    catalog
      ? catalog.groups.map((name, i) => ({ name, items: catalog!.list.filter((e) => e[3] === i) }))
      : [],
  );

  // Only the sections near the viewport render their <img>s, so opening the picker asks for a few
  // dozen graphics instead of ~1900. Sections stay rendered once seen.
  let seen = $state<Record<number, boolean>>({ 0: true });
  const lazySection = (i: number) => (node: HTMLElement) => {
    if (typeof IntersectionObserver === 'undefined') {
      seen[i] = true;
      return;
    }
    const io = new IntersectionObserver(
      (hits) => {
        if (hits.some((h) => h.isIntersecting)) {
          seen[i] = true;
          io.disconnect();
        }
      },
      { root: scroller, rootMargin: '300px 0px' },
    );
    io.observe(node);
    return () => io.disconnect();
  };

  onMount(() => {
    try {
      recent = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    } catch {
      recent = [];
    }
    input?.focus();
    void load();
  });

  async function load() {
    failed = false;
    try {
      catalog = await loadCatalog();
    } catch {
      failed = true;
    }
  }

  function pick(entry: EmojiEntry) {
    recent = [entry[0], ...recent.filter((g) => g !== entry[0])].slice(0, RECENT_MAX);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    } catch {
      /* storage unavailable: recents just won't persist */
    }
    onpick(entry[0]);
  }

  function jump(i: number) {
    seen[i] = true;
    scroller?.querySelector(`[data-group="${i}"]`)?.scrollIntoView({ block: 'start' });
  }
</script>

{#snippet cell(entry: EmojiEntry)}
  <button
    type="button"
    class="cell"
    title={entry[2]}
    aria-label={entry[2]}
    onclick={() => pick(entry)}
    onpointerenter={() => (hovered = entry)}
    onfocus={() => (hovered = entry)}
  >
    <img
      src={emojiSrc(entry[1])}
      alt=""
      width="26"
      height="26"
      loading="lazy"
      decoding="async"
      draggable="false"
    />
  </button>
{/snippet}

<div class="emoji">
  <div class="searchbar">
    <Search size={16} aria-hidden="true" />
    <input
      bind:this={input}
      bind:value={query}
      type="search"
      placeholder="Search emoji"
      aria-label="Search emoji"
      maxlength="40"
      autocomplete="off"
    />
    {#if query}
      <button
        type="button"
        class="clear"
        title="Clear search"
        onclick={() => {
          query = '';
          input?.focus();
        }}
      >
        <X size={16} style="pointer-events: none" />
      </button>
    {/if}
  </div>

  {#if !found && catalog}
    <nav class="tabs" aria-label="Emoji categories">
      {#each emojiGroups as name, i (name)}
        <button type="button" class="tab" onclick={() => jump(i)}>{name.split(' ')[0]}</button>
      {/each}
    </nav>
  {/if}

  <div bind:this={scroller} class="scroller">
    {#if failed}
      <div class="hint" role="alert">
        <p>Could not load the emoji.</p>
        <button type="button" class="retry" onclick={load}>Try again</button>
      </div>
    {:else if !catalog}
      <p class="hint">Loading emoji…</p>
    {:else if found}
      {#if found.length}
        <div class="tiles">
          {#each found as entry (entry[1])}{@render cell(entry)}{/each}
        </div>
      {:else}
        <p class="hint">No emoji for “{query.trim()}”.</p>
      {/if}
    {:else}
      {#if recentEntries.length}
        <h3 class="label">Recent</h3>
        <div class="tiles">
          {#each recentEntries as entry (entry[1])}{@render cell(entry)}{/each}
        </div>
      {/if}
      {#each sections as section, i (section.name)}
        <h3 class="label" data-group={i}>{section.name}</h3>
        <div
          class="tiles"
          {@attach lazySection(i)}
          style:min-height={seen[i] ? undefined : '320px'}
        >
          {#if seen[i]}{#each section.items as entry (entry[1])}{@render cell(entry)}{/each}{/if}
        </div>
      {/each}
    {/if}
  </div>

  <p class="foot" aria-live="polite">
    {#if hovered}{hovered[0]} {hovered[2]}{:else}Twemoji, CC-BY 4.0{/if}
  </p>
</div>

<style>
  .emoji {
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
  .tabs {
    flex: none;
    display: flex;
    gap: 2px;
    padding: 0 8px 6px;
    overflow-x: auto;
    border-bottom: 1px solid var(--rule);
  }
  .tab {
    flex: none;
    min-height: 32px;
    padding: 0 10px;
    background: none;
    border: 0;
    border-radius: var(--radius-sm);
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 600;
    text-transform: capitalize;
  }
  .tab:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
  .scroller {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 8px 8px;
    overscroll-behavior: contain;
    scroll-padding-top: 4px;
  }
  .label {
    margin: 12px 4px 4px;
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(40px, 1fr));
    gap: 2px;
  }
  .cell {
    display: grid;
    place-items: center;
    aspect-ratio: 1;
    min-height: 40px;
    padding: 0;
    background: none;
    border: 0;
    border-radius: var(--radius);
    content-visibility: auto;
    contain-intrinsic-size: 40px;
  }
  .cell:hover {
    background: var(--background-hover);
  }
  .cell img {
    width: 26px;
    height: 26px;
    pointer-events: none;
  }
  .hint {
    margin: 0;
    padding: 20px 8px;
    color: var(--muted);
    text-align: center;
  }
  .hint p {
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
    min-height: 32px;
    border-top: 1px solid var(--rule);
    color: var(--muted);
    font-size: var(--fs-label);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
