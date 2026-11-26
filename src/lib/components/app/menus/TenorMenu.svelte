<script lang="ts">
  import { sendMessage } from '$lib/api/message';
  import functions from '$lib/api/tauri';
  import { onDestroy, onMount } from 'svelte';
  import { writable } from 'svelte/store';

  let { guildId, channelId } = $props();

  let loader = $state<HTMLSpanElement>();
  const query = writable<string | undefined>();
  const next = writable<string | undefined>();
  const gifs = writable<GIF_OBJECT[]>([]);
  const categories = writable<CATEGORY_OBJECT[]>([]);
  const controller = writable<AbortController>();

  async function getTenorGifs(input_next?: string) {
    if ($gifs.length >= 100) return;
    let body = {
      query: $query,
      next: input_next,
    };

    const res = await functions.fetch('https://api.deltaapp.net/tenor', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const data: SearchResponse = await res.json();
    let filteredResults: GIF_OBJECT[] = [];
    if (input_next)
      filteredResults = data.results.filter(
        ({ id: newId }) => !$gifs.find(({ id: oldId }) => oldId === newId),
      );

    gifs.update((old) => (input_next ? [...old, ...filteredResults] : data.results));
    next.set(data.next);
    return;
  }

  async function OnClickSendGifEmbed({
    url,
    width,
    height,
  }: {
    url: string;
    width: number;
    height: number;
  }) {
    const embed: IEmbed = {
      type: 'image',
      image: {
        url,
        width,
        height,
      },
    };

    await sendMessage({
      embeds: [embed],
      guildId,
      channelId,
    });

    return;
  }

  onMount(() => {
    query.subscribe(async (value) => {
      const category = $categories.find(({ name }) => name.replace('#', '') === value);
      if (category) {
        fetch('https://api.deltaapp.net/tenor', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ path: category.path }),
        })
          .then((res) => res.json().then((data: SearchResponse) => gifs.set(data.results)))
          .catch(console.error);
        return;
      }

      if (!value || value.length < 3) return gifs.set([]);
      // timeout for the user to finish typing
      await new Promise((r) => setTimeout(r, 1200));
      // if the value is the same as the current query
      if (value && value === $query) {
        // resets the gifs to show the skeleton
        gifs.set([]);
        await getTenorGifs();
      }
      return;
    });

    fetch('https://api.deltaapp.net/tenor')
      .then((res) => res.json().then((data: CategoryResponse) => categories.set(data.tags)))
      .catch(console.error);

    // abort old controller and reset a new one
    const NewController = new AbortController();
    if ($controller) $controller.abort();
    controller.set(NewController);

    document.addEventListener(
      'click',
      (e) => {
        const tab = document.getElementById('gifs-tab') as HTMLDivElement;
        if (!tab) return;
        const target = e.target as HTMLElement;
        if (target.id === 'gif' && target.tagName === 'IMG') {
          const img = target as HTMLImageElement;
          const gif = $gifs.find(({ media_formats }) => media_formats.tinygif.url === img.src);
          if (!gif) return;
          OnClickSendGifEmbed({
            url: gif.media_formats.gif.url,
            width: gif.media_formats.gif.dims[0] ?? 0,
            height: gif.media_formats.gif.dims[1] ?? 0,
          });
          gifs.set([]);
          query.set(undefined);
          next.set(undefined);
          tab.style.display = 'none';
          return;
        } else if (target.id === 'category') {
          const category = $categories.find(({ name }) => target.textContent === name);
          if (!category) return;
          query.set(category.name.replace('#', ''));
          return;
        }
        // ignore the GIFs button, which is the caller
        if ([target.ariaLabel, document.activeElement?.ariaLabel].includes('GIFs')) return;
        // if the click is within the tab
        if (tab.contains(target)) return;

        if (tab.style.display !== 'none') {
          gifs.set([]);
          query.set(undefined);
          next.set(undefined);
          tab.style.display = 'none';
        }
        return;
      },
      { signal: NewController.signal },
    );
  });

  $effect(() => {
    if (loader)
      new IntersectionObserver(
        async (entries) => {
          if (entries[0].isIntersecting && entries[0].time > 1000) {
            if ($next) await getTenorGifs($next);
          }
          return;
        },
        {
          root: document.querySelector('#gifs-tab'),
          rootMargin: '220px',
        },
      ).observe(loader);
  });

  onDestroy(() => $controller?.abort());
</script>

<div class="tenor">
  <input
    type="search"
    name="search"
    placeholder="Search GIFs"
    aria-label="Search GIFs"
    class="search"
    maxlength="50"
    bind:value={$query}
  />
  <div class="results">
    <div class="gifgrid">
      {#if $query && !$gifs?.length}
        {#each Array.from({ length: 10 }), i (i)}
          <div class="skeleton"></div>
        {/each}
      {:else if !$gifs?.length}
        {#each $categories as category (category.name)}
          <div class="category-tile">
            <img src={category.image} alt="" loading="lazy" />
            <div id="category" class="category-label">
              {category.name}
            </div>
          </div>
        {/each}
      {:else}
        {#each $gifs as gif (gif.id)}
          <img
            id="gif"
            src={gif.media_formats.tinygif.url}
            alt="GIF result"
            class="gif"
          />
        {/each}
        <span bind:this={loader}></span>
      {/if}
    </div>
  </div>
</div>

<style>
  .tenor {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    width: 100%;
    height: 100%;
  }
  .search {
    position: sticky;
    top: 0;
    width: 100%;
    padding: 10px 12px;
    background: var(--background-color);
    border: 0;
    border-bottom: 1px solid var(--rule);
    outline: none;
  }
  .search::placeholder {
    color: var(--muted);
  }
  .search:focus-visible {
    box-shadow: inset 0 0 0 2px var(--accent);
  }
  .results {
    height: 100dvh;
    overflow-y: auto;
  }
  .gifgrid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px;
    padding: 4px;
    user-select: none;
  }
  .skeleton {
    height: 128px;
    background: var(--background-hover);
    border-radius: var(--radius-sm);
    animation: pulse 1.4s ease-in-out infinite;
  }
  @keyframes pulse {
    50% {
      opacity: 0.55;
    }
  }
  .category-tile {
    position: relative;
    height: 128px;
    cursor: pointer;
  }
  .category-tile img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    border-radius: var(--radius-sm);
  }
  .category-label {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgb(10 10 12 / 0.58);
    border-radius: var(--radius-sm);
    color: #fff;
    font-size: 16px;
    font-weight: 700;
  }
  .gif {
    width: 100%;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
</style>
