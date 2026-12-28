import { defineConfig } from 'vite';
import sveltekit from './sveltekit.config.js';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';
import { reference } from './src/routes/docs/reference.ts';

// Twemoji graphics (@twemoji/svg, CC-BY 4.0) are served as plain static files at /emoji/<codepoints>.svg.
// They are NOT imported into the module graph: bundling ~3700 SVGs made dev start with ~3900 requests and
// slowed every production page load. Now the browser fetches (and HTTP-caches) only the emoji actually shown.
function twemojiFiles(): Plugin {
  // find the package wherever the package manager put it, independent of the current directory
  let dir = resolve('node_modules/@twemoji/svg');
  try {
    dir = dirname(createRequire(import.meta.url).resolve('@twemoji/svg/package.json'));
  } catch {
    /* fall back to ./node_modules */
  }
  return {
    name: 'delta-twemoji-files',
    applyToEnvironment: ({ name }) => name === 'client', // not into the server build as well
    configResolved(c) {
      if (!existsSync(dir))
        c.logger.warn(
          `[twemoji] ${dir} not found: run \`pnpm install\`. Emoji will show as native characters.`,
        );
    },
    configureServer(server) {
      server.middlewares.use('/emoji', (req, res, next) => {
        const name = decodeURIComponent((req.url ?? '').split('?')[0]).replace(/^\//, '');
        if (!/^[0-9a-f-]+\.svg$/.test(name) || !existsSync(resolve(dir, name))) return next();
        res.setHeader('Content-Type', 'image/svg+xml');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.end(readFileSync(resolve(dir, name)));
      });
    },
    generateBundle() {
      if (!existsSync(dir)) return;
      for (const f of readdirSync(dir))
        if (f.endsWith('.svg'))
          this.emitFile({
            type: 'asset',
            fileName: `emoji/${f}`,
            source: readFileSync(resolve(dir, f)),
          });
    },
  };
}

// docs/openapi.yaml, already turned into what the /docs page shows
function apiReference(): Plugin {
  const name = 'virtual:api-reference';
  const file = resolve('docs/openapi.yaml');
  return {
    name: 'delta-api-reference',
    resolveId: (id) => (id === name ? `\0${name}` : undefined),
    load(id) {
      if (id !== `\0${name}`) return;
      this.addWatchFile(file);
      return `export default ${JSON.stringify(reference(readFileSync(file, 'utf8')))}`;
    },
  };
}

// sveltekit.config.js leaves the security policy out unless NODE_ENV is `production`, which `vite build` sets when nothing else did.
// A build without the policy would look like any other. Not in `config`: svelte-kit sync and svelte-check read that as well.
function productionOnly(): Plugin {
  return {
    name: 'delta-production-only',
    apply: 'build',
    buildStart() {
      if (process.env.NODE_ENV !== 'production')
        throw new Error(
          `NODE_ENV is ${process.env.NODE_ENV}: the pages would have no security policy. Leave it unset for a build.`,
        );
    },
  };
}

const host = process.env.TAURI_DEV_HOST;
// the servers this build may talk to (space separated, or `self`), also used for the CSP in sveltekit.config.js
const servers = (process.env.DELTA_SERVERS ?? '').trim();

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [productionOnly(), twemojiFiles(), apiReference(), sveltekit()],
  // __DELTA_E2E__ is true only in the browser-test build (tests/e2e/run.mts); it lets the tests supply a fake
  // Signal provider. In every other build the branch that reads it is removed.
  define: {
    __DELTA_SERVERS__: JSON.stringify(servers),
    __DELTA_E2E__: JSON.stringify(process.env.DELTA_E2E === '1'),
  },
  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell vite to ignore watching `src-tauri`
      ignored: ['**/src-tauri/**'],
    },
  },
  // SvelteKit 3 no longer makes this alias; tsconfig.json has it too, for the type check and the unit tests
  resolve: { alias: { $lib: resolve('src/lib') } },
  worker: {
    format: 'es',
    // like in every other chunk: Vite 8 leaves 0.9 MB of TensorFlow's licence headers in the worker
    rolldownOptions: { output: { comments: false } },
  },
});
