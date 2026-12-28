<script lang="ts">
  import { highlight } from '$lib/highlight';
  import './code.scss';

  const { parse }: { parse: Record<string, unknown> } = $props();

  const language = $derived(String(parse.lang ?? ''));
  const code = $derived(String(parse.content ?? ''));

  /** the code in colour, once that is worked out */
  let html = $state<string>();
  let box = $state<HTMLElement>();
  /** it was on the screen. The colours are elements too, and a channel can hold far more code than anyone looks at */
  let seen = $state(false);
  $effect(() => {
    const io = new IntersectionObserver((entries) => {
      if (!entries.at(-1)!.isIntersecting) return;
      seen = true;
      io.disconnect();
    });
    io.observe(box!);
    return () => io.disconnect();
  });
  $effect(() => {
    let current = true;
    html = undefined;
    if (seen && language) highlight(code, language).then((h) => current && (html = h));
    return () => (current = false);
  });
</script>

<pre bind:this={box}><code
    >{#if html}{@html html}{:else}{code}{/if}</code
  ></pre>

<style>
  pre {
    margin: 4px 0;
    padding: 8px 12px;
    background: var(--code-ground, var(--higher-color));
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    overflow-x: auto;
    font-size: 0.9em;
    line-height: 1.5;
  }
  code {
    white-space: pre;
    font-family: var(--font-mono);
    background: transparent !important;
  }
</style>
