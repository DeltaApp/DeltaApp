// @ts-nocheck the types of the CSP only know fixed addresses
// Tauri doesn't have a Node.js server to do proper SSR
// so we will use adapter-static to prerender the app (SSG)
// See: https://v2.tauri.app/start/frontend/sveltekit/ for more info
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// Network policy, enforced in the browser by a CSP <meta> tag (web and Tauri alike).
// The only servers a page may reach are Delta's own plus any origins listed in DELTA_SERVERS, for example:
// DELTA_SERVERS="https://chat.example.org" pnpm build
// DELTA_SERVERS=self builds a web app for the server it is served next to, on any domain: nothing but 'self' is allowed.
// In the Tauri app this is only the start: Rust puts its own list into every page (src-tauri/src/servers.rs).
const listed = (process.env.DELTA_SERVERS ?? '').split(/\s+/).filter(Boolean);
const origins = listed.includes('self')
  ? []
  : [...new Set([...listed, 'https://api.deltaapp.net'].map((o) => new URL(o).origin))];
const sockets = origins.map((o) => o.replace(/^http/, 'ws'));
const dev = process.env.NODE_ENV !== 'production';

/** SvelteKit with its options, for vite.config.ts. SvelteKit 3 refuses to start with a file named svelte.config.js. */
export default () =>
  sveltekit({
    preprocess: vitePreprocess({ style: {} }),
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
            // in the Tauri app Rust writes this one, with the channel to its commands
            'connect-src': ['self', ...origins, ...sockets],
            'object-src': ['none'],
            'base-uri': ['self'],
            'form-action': ['self'],
            'frame-src': ['none'],
          },
        },
    prerender: {
      entries: ['*'],
    },
    onwarn: (warning, handler) => {
      if (warning.code === 'state_referenced_locally') return;
      handler(warning);
    },
  });
