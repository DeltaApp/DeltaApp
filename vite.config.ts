import { defineConfig } from 'vite';
import { sveltekit } from '@sveltejs/kit/vite';
import UnoCSS from 'unocss/vite';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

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
  let isBuildClient = false;
  return {
    name: 'delta-twemoji-files',
    configResolved(c) {
      isBuildClient = c.command === 'build' && !c.build.ssr;
      if (!existsSync(dir))
        c.logger.warn(`[twemoji] ${dir} not found: run \`pnpm install\`. Emoji will show as native characters.`);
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
      if (!isBuildClient || !existsSync(dir)) return;
      for (const f of readdirSync(dir))
        if (f.endsWith('.svg'))
          this.emitFile({ type: 'asset', fileName: `emoji/${f}`, source: readFileSync(resolve(dir, f)) });
    },
  };
}

const host = process.env.TAURI_DEV_HOST;
// extra server origins this build may talk to (space separated), also used for the CSP in svelte.config.js
const servers = (process.env.DELTA_SERVERS ?? '').trim();

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [UnoCSS({}), twemojiFiles(), sveltekit()],
  // __DELTA_E2E__ is true only in the browser-test build (tests/e2e/run.mts); it lets the tests supply a fake
  // Signal provider. In every other build the branch that reads it is removed.
  define: { __DELTA_SERVERS__: JSON.stringify(servers), __DELTA_E2E__: JSON.stringify(process.env.DELTA_E2E === '1'),
    // false for a Tauri build made with `--no-default-features` (no libsignal inside): the app then hides direct messages
    __DELTA_E2EE__: JSON.stringify(process.env.DELTA_E2EE !== '0'),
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
  worker: {
    format: 'es',
  },
});
