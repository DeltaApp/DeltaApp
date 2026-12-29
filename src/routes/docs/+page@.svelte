<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { openDonate } from '$lib/donate';
  import data from 'virtual:api-reference';
  import type { Field } from './reference';

  let listed = $state(false); // the contents, on a narrow window
  let copied = $state('');

  function back() {
    if (history.length > 1) history.back();
    else goto('/');
  }
  async function copy(id: string, text: string) {
    await navigator.clipboard.writeText(text);
    copied = id;
  }
  /** The desktop app opens other sites in the browser. */
  function leave(e: MouseEvent) {
    const link = (e.target as Element).closest<HTMLAnchorElement>('a[target]');
    if (link) openDonate(e, link.href);
  }
</script>

<svelte:head>
  <title>{data.title} · Delta</title>
</svelte:head>
<svelte:document onclick={leave} onkeydown={(e) => e.key === 'Escape' && (listed = false)} />

{#snippet to(id: string, title: string, method = '')}
  <a
    href="#{id}"
    aria-current={page.url.hash === `#${id}` || undefined}
    onclick={() => (listed = false)}
  >
    {#if method}<span class="stamp">{method}</span>{/if}
    {title}
  </a>
{/snippet}

{#snippet list(fields: Field[])}
  <dl>
    {#each fields as f (f.name + f.place)}
      <dt>
        <code>{f.name}</code>
        <span
          >{@html f.type}{f.place ? `, in the ${f.place}` : ''}{f.required
            ? ', required'
            : ''}</span
        >
      </dt>
      <dd>
        {@html f.html}
        {#if f.fields.length}{@render list(f.fields)}{/if}
      </dd>
    {/each}
  </dl>
{/snippet}

{#snippet code(id: string, title: string, text: string)}
  <figure>
    <figcaption>
      {title}
      {#if navigator.clipboard}
        <button type="button" onclick={() => copy(id, text)}
          >{copied === id ? 'Copied' : 'Copy'}</button
        >
      {/if}
    </figcaption>
    <pre><code>{text}</code></pre>
  </figure>
{/snippet}

<a class="skip" href="#{data.chapters[0].id}">Skip to the text</a>
<div class="apiref">
  <header>
    <button type="button" onclick={back}>← Back</button>
    <h1>{data.title}</h1>
    <button
      type="button"
      class="lister"
      aria-expanded={listed}
      aria-controls="toc"
      onclick={() => (listed = !listed)}
    >
      Contents
    </button>
  </header>

  <nav id="toc" class={{ listed }} aria-label="Contents">
    <ul>
      {#each data.chapters as c (c.id)}<li>{@render to(c.id, c.title)}</li>{/each}
    </ul>
    {#each data.tags as t (t.id)}
      <strong>{@render to(t.id, t.title)}</strong>
      <ul>
        {#each t.operations as o (o.id)}<li>{@render to(o.id, o.title, o.method)}</li>{/each}
      </ul>
    {/each}
    <strong>{@render to('schemas', 'Schemas')}</strong>
    <ul>
      {#each data.schemas as s (s.id)}<li>{@render to(s.id, s.id)}</li>{/each}
    </ul>
  </nav>

  <main>
    <div class="words">{@html data.html}</div>
    {#each data.chapters as c (c.id)}
      <section class="words">
        <h2 id={c.id}>{c.title}</h2>
        {@html c.html}
      </section>
    {/each}

    {#each data.tags as t (t.id)}
      <section>
        <h2 id={t.id}>{t.title}</h2>
        <div class="words">{@html t.html}</div>
        {#each t.operations as o (o.id)}
          <article id={o.id}>
            <span class="stamp">{o.method}</span>
            <div class="cell">
              <h3>{o.title}</h3>
              <p class="path"><code>{o.path}</code> <span>{o.access}</span></p>
              {@html o.html}
              {#if o.parameters.length}
                <h4>Parameters</h4>
                {@render list(o.parameters)}
              {/if}
              {#if o.body}
                <h4>Request body</h4>
                <p>{@html o.body.type}</p>
                {@html o.body.html}
                {@render list(o.body.fields)}
              {/if}
              <h4>Answers</h4>
            </div>
            {#each o.answers as a (a.status)}
              <span class="stamp">{a.status}</span>
              <div class="cell said">
                {@html a.html}
                {#if a.type}<p>{@html a.type}</p>{/if}
                {#if a.fields.length}{@render list(a.fields)}{/if}
              </div>
            {/each}
            {#if o.request || o.answer}
              <div class="samples">
                {#if o.request}{@render code(`${o.id}-request`, 'Request', o.request)}{/if}
                {#if o.answer}{@render code(`${o.id}-answer`, 'Answer', o.answer)}{/if}
              </div>
            {/if}
          </article>
        {/each}
      </section>
    {/each}

    <section>
      <h2 id="schemas">Schemas</h2>
      {#each data.schemas as s (s.id)}
        <article id={s.id}>
          <div class="cell">
            <h3>{s.id}</h3>
            {#if s.type}<p>{@html s.type}</p>{/if}
            {@html s.html}
            {#if s.fields.length}{@render list(s.fields)}{/if}
          </div>
          {#if s.sample}<div class="samples">{@render code(s.id, 'Example', s.sample)}</div>{/if}
        </article>
      {/each}
    </section>
  </main>
</div>

<style>
  .apiref {
    --lane: 64px;
    display: grid;
    grid-template: var(--bar-h) 1fr / 272px minmax(0, 1fr);
    width: 100%;
    line-height: 1.5;
  }
  header {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 12px;
    background: var(--higher-color);
    border: solid var(--rule);
    border-width: 0 1px 1px 0;
  }
  header button,
  figcaption button {
    min-height: 32px;
    padding: 0 10px;
    background: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    font-size: var(--fs-ui);
  }
  header button:hover,
  figcaption button:hover {
    background: var(--background-hover);
  }
  .lister {
    display: none;
    margin-left: auto;
  }
  h1 {
    margin: 0;
    font-size: var(--fs-body);
    font-weight: 800;
    letter-spacing: 0.01em;
  }

  nav {
    position: sticky;
    top: var(--bar-h);
    grid-row: 2;
    height: calc(100dvh - var(--bar-h));
    padding: 8px 8px 32px;
    overflow-y: auto;
    background: var(--higher-color);
    border-right: 1px solid var(--rule);
    font-size: var(--fs-ui);
  }
  nav ul {
    margin: 0 0 12px;
    padding: 0;
    list-style: none;
  }
  nav a {
    display: flex;
    align-items: baseline;
    padding: 5px 8px;
    border-radius: var(--radius);
    color: var(--muted);
    text-decoration: none;
  }
  nav strong a {
    color: var(--text-color);
  }
  nav a:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
  nav a[aria-current] {
    background: var(--accent-soft);
    color: var(--text-color);
  }
  nav .stamp {
    flex: none;
    width: 52px;
  }

  main {
    grid-area: 1 / 2 / 3;
    padding: 24px 24px 96px;
  }
  main > :global(*) {
    max-width: 1080px;
    margin-inline: auto;
  }
  /* words and entries begin at the same line, the lane is to the left of it */
  .words,
  h2 {
    padding-left: calc(var(--lane) + 13px);
  }
  .words > :global(*) {
    max-width: 75ch;
  }
  .words > h2 {
    margin-left: 0;
    padding-left: 0;
  }
  h2,
  article,
  main :global(h3) {
    scroll-margin-top: 16px;
  }
  h2 {
    margin: 48px 0 8px;
    font-size: var(--fs-h1);
    font-weight: 800;
    line-height: 1.2;
  }
  main :global(h3) {
    margin: 0 0 4px;
    font-size: var(--fs-h3);
    font-weight: 800;
    line-height: 1.4;
  }
  .words > :global(h3) {
    margin-top: 24px;
  }
  h4 {
    margin: 20px 0 4px;
    font-size: var(--fs-ui);
    font-weight: 700;
  }
  main :global(:is(p, .paragraph, ul, ol)) {
    margin: 0 0 12px;
  }
  main :global(:is(ul, ol)) {
    padding-left: 20px;
  }
  main :global(li) {
    margin-bottom: 4px;
  }
  main :global(code) {
    font-size: 0.9em;
    overflow-wrap: anywhere;
  }
  main :global(:not(pre) > code) {
    padding: 1px 4px;
    background: var(--higher-color);
    border-radius: var(--radius-sm);
  }
  .words :global(.wide) {
    margin-bottom: 12px;
    overflow-x: auto;
  }
  .words :global(table) {
    border-collapse: collapse;
    font-size: var(--fs-ui);
  }
  .words :global(:is(th, td)) {
    padding: 8px 12px 8px 0;
    border-bottom: 1px solid var(--rule);
    text-align: left;
    vertical-align: top;
  }
  .words :global(:is(th, td):first-child) {
    white-space: nowrap;
  }

  .stamp {
    color: var(--muted);
    font: 600 var(--fs-label) / 22px var(--font-mono);
  }
  article {
    display: grid;
    grid-template-columns: var(--lane) minmax(0, 1fr) minmax(0, 420px);
    margin-top: 24px;
    padding-top: 24px;
    border-top: 1px solid var(--rule);
  }
  article > .stamp {
    grid-column: 1;
    padding-right: 12px;
    text-align: right;
  }
  .cell {
    grid-column: 2;
    padding: 0 24px 0 12px;
    border-left: 1px solid var(--rule);
  }
  .cell > :global(*) {
    max-width: 65ch;
  }
  /* what an answer means and what is in it, on one line */
  .said > :global(:is(.paragraph, p)) {
    display: inline;
    margin-right: 4px;
  }
  .said {
    padding-bottom: 12px;
  }
  .path span {
    margin-left: 8px;
    color: var(--muted);
    font-size: var(--fs-ui);
    white-space: nowrap;
  }
  .samples {
    grid-column: 3;
    grid-row: 1 / span 20;
  }
  dl {
    margin: 0 0 12px;
    font-size: var(--fs-ui);
  }
  dt {
    padding-top: 8px;
    border-top: 1px solid var(--rule);
  }
  dt span {
    margin-left: 4px;
    color: var(--muted);
  }
  dd {
    margin: 0;
    padding-bottom: 8px;
  }
  dd > :global(.paragraph) {
    margin: 0;
  }
  dd dl {
    margin: 8px 0 0 12px;
  }

  figure {
    margin: 0 0 16px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  figcaption {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 40px;
    padding: 3px 3px 3px 12px;
    border-bottom: 1px solid var(--rule);
    font-size: var(--fs-ui);
    font-weight: 600;
  }
  main :global(pre) {
    margin: 0 0 12px;
    padding: 12px;
    background: var(--higher-color);
    border-radius: var(--radius);
    font-size: var(--fs-ui);
    white-space: pre-wrap;
  }
  figure pre {
    margin: 0;
  }

  @media (max-width: 1100px) {
    article {
      grid-template-columns: var(--lane) minmax(0, 1fr);
    }
    .samples {
      grid-column: 2;
      grid-row: auto;
      padding: 0 0 0 12px;
      border-left: 1px solid var(--rule);
    }
  }
  @media (max-width: 760px) {
    .apiref {
      --lane: 52px;
      grid-template: var(--bar-h) 1fr / minmax(0, 1fr);
    }
    header {
      border-right: 0;
    }
    .lister {
      display: block;
    }
    nav {
      display: none;
      position: fixed;
      inset: var(--bar-h) 0 0;
      z-index: 1;
      height: auto;
      border: 0;
      overscroll-behavior: contain;
    }
    nav.listed {
      display: block;
    }
    main {
      grid-area: 2 / 1;
      padding: 16px 16px 64px;
    }
    .words,
    h2 {
      padding-left: 0;
    }
    h2,
    article,
    main :global(h3) {
      scroll-margin-top: calc(var(--bar-h) + 16px);
    }
    /* a row becomes a short line with the longest text below it */
    .words :global(:is(table, tbody, tr, td:last-child)) {
      display: block;
    }
    .words :global(thead) {
      display: none;
    }
    .words :global(tr) {
      padding: 8px 0;
      border-bottom: 1px solid var(--rule);
    }
    .words :global(td) {
      display: inline;
      padding: 0 4px 0 0;
      border: 0;
    }
    .words :global(td:first-child) {
      font-weight: 700;
    }
    article > .stamp {
      padding-right: 8px;
      text-align: left;
    }
    .cell {
      padding-right: 0;
    }
    .samples {
      grid-column: 1 / -1;
      padding: 12px 0 0;
      border: 0;
    }
  }
  @media (pointer: coarse) {
    nav a {
      padding-block: 10px;
    }
    header button,
    figcaption button {
      min-height: 40px;
    }
  }
</style>
