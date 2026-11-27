// Tauri doesn't have a Node.js server to do proper SSR
// so we will use adapter-static to prerender the app (SSG)
// See: https://v2.tauri.app/start/frontend/sveltekit/ for more info
import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// Network policy, enforced in the browser by a CSP <meta> tag (web and Tauri alike).
// The only servers the app may reach are the default one plus any origins listed in DELTA_SERVERS,
// for example: DELTA_SERVERS="https://chat.example.org" pnpm build
const DEFAULT_SERVER = 'https://api.deltaapp.net';
const origins = [
  DEFAULT_SERVER,
  ...(process.env.DELTA_SERVERS ?? '').split(/\s+/).filter(Boolean),
].map((o) => new URL(o).origin);
const sockets = origins.map((o) => o.replace(/^http/, 'ws'));
const dev = process.env.NODE_ENV !== 'production';

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess({ style: {} }),
  kit: {
    adapter: adapter({
      pages: 'build',
      assets: 'build',
      fallback: 'index.html',
      precompress: false,
      strict: true,
    }),
    // off in `pnpm dev`: the dev server needs inline scripts and an HMR websocket
    csp: dev
      ? undefined
      : {
          mode: 'hash',
          directives: {
            'default-src': ['self'],
            // wasm-unsafe-eval: the on-device image classifier runs TensorFlow.js WebAssembly
            'script-src': ['self', 'wasm-unsafe-eval'],
            'worker-src': ['self', 'blob:'],
            // inline style attributes are used for dynamic sizes and colours
            'style-src': ['self', 'unsafe-inline'],
            // avatars and shared images can come from any https host
            'img-src': ['self', 'data:', 'blob:', 'https:'],
            'font-src': ['self', 'data:'],
            // ipc: and http://ipc.localhost are the Tauri command channel; harmless on the web
            'connect-src': ['self', 'ipc:', 'http://ipc.localhost', ...origins, ...sockets],
            'object-src': ['none'],
            'base-uri': ['self'],
            'form-action': ['self'],
            'frame-src': ['none'],
          },
        },
    prerender: {
      entries: ['*'],
    },
  },
  onwarn: (warning, handler) => {
    if (warning.code === 'state_referenced_locally') return;
    handler(warning);
  },
};

export default config;
