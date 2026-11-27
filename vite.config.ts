import { defineConfig } from 'vite';
import { sveltekit } from '@sveltejs/kit/vite';
import UnoCSS from 'unocss/vite';

const host = process.env.TAURI_DEV_HOST;
// extra server origins this build may talk to (space separated), also used for the CSP in svelte.config.js
const servers = (process.env.DELTA_SERVERS ?? '').trim();

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [UnoCSS({}), sveltekit()],
  define: { __DELTA_SERVERS__: JSON.stringify(servers) },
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
