<script lang="ts">
  import hljs from 'highlight.js';

  const { parse }: { parse: Record<string, unknown> } = $props();

  const language = $derived(parse.lang || 'plaintext') as string;
  const code = $derived(parse.content || '') as string;

  const result = $derived(
    hljs.autoDetection(language)
      ? hljs.highlight(code, {
          language,
        })
      : hljs.highlightAuto(code),
  );
</script>

<pre><code>{@html result.value.trim()}</code></pre>

<style>
  pre {
    margin: 4px 0;
    padding: 8px 12px;
    background: var(--higher-color);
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
