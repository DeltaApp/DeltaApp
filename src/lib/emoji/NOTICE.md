# Emoji notices

Emoji graphics are Twemoji, copyright Twitter, Inc and other contributors, community fork
https://github.com/jdecked/twemoji, licensed CC-BY 4.0 (https://creativecommons.org/licenses/by/4.0/).
They come from the `@twemoji/svg` npm package and are bundled with the app at build time; nothing is
fetched from a CDN. The `@twemoji/api` package (MIT) finds emoji in text. Attribution is required
wherever the artwork is distributed.

`data.json` (names, search tags, categories) is derived from emojibase-data (MIT).

## How the graphics are served

The SVGs are not bundled. `vite.config.ts` (plugin `delta-twemoji-files`) serves them from
`node_modules/@twemoji/svg` in dev and copies them to `/emoji/<codepoints>.svg` in the build, so the
browser fetches only the emoji on screen. Hosted deployments should send
`Cache-Control: public, max-age=31536000, immutable` for `/emoji/*` (the Tauri app serves them locally).
