# Delta App

silly version @ https://s.ily.cat

The web, desktop and Android app of Delta, a chat with servers, text channels and end-to-end encrypted direct messages (those only in
the desktop app). It is a [SvelteKit](https://svelte.dev/docs/kit) site in a [Tauri](https://tauri.app) shell. The server is a project of its own,
[DeltaGO](https://github.com/DeltaApp/DeltaGO), and anyone can host one.

## ⚠️ AI notice ⚠️

> [!CAUTION]
> **This app was written by people and changed with AI.**
>
> It didn't start as AI slop: people wrote the code it stands on. AI then changed a good part of it: features, fixes, tests and
> documentation. Not every line has been read by a person.
>
> So don't trust it blindly. If something looks wrong, please open an issue. How AI has to work here is in [AGENTS.md](AGENTS.md).

## Run it

You need Node.js 22.17 or newer and pnpm.

```sh
pnpm install
pnpm dev            # the web app at http://localhost:1420
pnpm tauri dev      # the desktop app, needs Rust and protoc as well: docs/BUILDING.md
```

Without more settings it talks to Delta's own server. With one on your own computer:

```sh
DELTA_SERVERS="http://localhost:7831" pnpm dev
```

Open `http://localhost:1420` (not `127.0.0.1`), and run the server with `AUTH_ALLOWED_ORIGINS=http://localhost:1420 API_ORIGIN=localhost:7831`.

## Test it

```sh
pnpm check          # types and Svelte
pnpm test:unit      # every tests/*.test.mts and tests/games/*.test.mts (tsx, no browser)
pnpm test:e2e       # browser tests against a mocked server (Playwright; first run: npx playwright install chromium;
                    # another Chromium: PLAYWRIGHT_BROWSERS_PATH with any chromium-* build)
```

The e2e tests build the app, serve it with `vite preview` and answer every API and WebSocket call from
mocks, so no server is needed. They leave a test build in `build/`: run `pnpm build` again before you use that folder.

Two pipelines run on every push and pull request: `.github/workflows/ci-web.yml` checks, builds and tests the web app with no Rust at
all, and `.github/workflows/ci-app.yml` compiles and tests the Tauri shell and the Signal plugin, and lets a hostile script loose in the
real app (`tests/escape/test.py`, on Linux; the file says how to run it).

## Build it

```sh
pnpm build          # the web app, static files in build/
pnpm tauri build    # the desktop app
```

[docs/BUILDING.md](docs/BUILDING.md) has what the apps need, Android, and how to build one with your own name on it.

## Where things are

| Folder                  | What is in it                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/routes/`           | the pages                                                                                                                                               |
| `src/lib/`              | everything the pages use: `api/` (requests, session, socket), `dm/` (encrypted messages), `components/`, `games/`, `native/` (what only the app can do) |
| `src-tauri/`            | the Rust side of the app                                                                                                                                |
| `plugins/delta-signal/` | encryption with libsignal, and the encrypted store                                                                                                      |
| `static/`               | files that are served as they are                                                                                                                       |
| `tests/`                | unit tests, `e2e/` in a browser, `games/`, `escape/` in the real app                                                                                    |
| `docs/`                 | see below                                                                                                                                               |

## Read more

|                                                                                      |                                                                                                        |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md)                                         | sessions, unread messages, sending, servers and members, the API reference                             |
| [docs/DIRECT_MESSAGES.md](docs/DIRECT_MESSAGES.md)                                   | how direct messages are encrypted, stored and tested                                                   |
| [docs/SERVERS.md](docs/SERVERS.md)                                                   | choosing servers, hosting the web app, what a server can tell the app, servers that talk to each other |
| [docs/BUILDING.md](docs/BUILDING.md)                                                 | building the apps, also as your own                                                                    |
| [docs/RELEASING.md](docs/RELEASING.md)                                               | releases, updates and the keys for them                                                                |
| [docs/GAMES.md](docs/GAMES.md)                                                       | the games                                                                                              |
| [docs/METRICS.md](docs/METRICS.md)                                                   | Prometheus metrics of the app, off by default                                                          |
| [docs/AUTH_CLIENTS.md](docs/AUTH_CLIENTS.md), [docs/openapi.yaml](docs/openapi.yaml) | the server's contract, copied from DeltaGO                                                             |
| [SECURITY.md](SECURITY.md)                                                           | what is protected, how, and what isn't                                                                 |
| [PRODUCT.md](PRODUCT.md), [DESIGN.md](DESIGN.md)                                     | who it is for, and how it looks                                                                        |
| [AGENTS.md](AGENTS.md)                                                               | the handbook for coding agents                                                                         |

## Licence

Delta's own code is MIT ([LICENSE](LICENSE)). An app built with encrypted messages contains libsignal and is AGPL-3.0:
[docs/LICENSING.md](docs/LICENSING.md).
