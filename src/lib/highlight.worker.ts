/// <reference lib="webworker" />
import hljs from 'highlight.js';
import svelte from 'highlight.svelte';

hljs.registerLanguage('svelte', svelte);

self.onmessage = ({ data: { code, language, slow } }) => {
  const name = hljs.getLanguage(language)?.name;
  postMessage({ name });
  postMessage({
    html: name && !slow.includes(name) ? hljs.highlight(code, { language }).value : undefined,
  });
};
