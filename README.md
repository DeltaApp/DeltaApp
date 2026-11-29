# Delta App
silly version @ https://s.ily.cat

# Requirements

- Install Android Studio and the NDK
- Setup an android upload keystore and add it to /src-tauri/gen/android/
- Create an update key pair, change the key in /src-tauri/config/ with your own and create environment variables in your system for the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if set

then compile and run the app!

# Session storage

The sign-in token is stored differently in the two builds (`src/lib/api/session.ts`):

- **Tauri app:** the operating system keyring (Keychain, Credential Manager or Secret Service). A token left in `localStorage` by an older version is moved there on first launch. If the keyring is not available (for example Linux without a Secret Service), the app falls back to `localStorage` so sign-in still works.
- **Web build:** `localStorage`. A static page has no secure store. A safer web setup needs the backend to issue an HttpOnly cookie.

Run the storage tests with `npx tsx tests/session.test.mts`.

# Content security policy and allowed servers

Production builds ship a Content-Security-Policy `<meta>` tag, defined in `svelte.config.js`. It applies to the web build and the Tauri app alike, so one policy covers both. In short:

- Scripts only from the app itself (`'self'` plus WebAssembly for the on-device image classifier). No inline or remote scripts, no `eval`.
- Requests only to the app itself, the Tauri command channel and the allowed servers (below).
- Images from any `https:` host (avatars and shared images), nothing else cross-origin.
- No plugins, frames or `<base>` changes.
- It is off in `pnpm dev`, which needs inline scripts and a hot-reload socket.

By default the only allowed server is `https://api.deltaapp.net`. To build for another server, list its origin when building. This extends both the CSP and the sign-in screen's "Login server" choice:

```sh
DELTA_SERVERS="https://chat.example.org https://chat2.example.org" pnpm build
```

If you build the Tauri app for a custom server, also add the same origin to the HTTP permission list in `src-tauri/capabilities/default.json` (see "Network permissions" above). Typing an address that is not in the list shows an error that names the allowed hosts.

# Network permissions (Tauri)

The desktop and Android shell only lets the webview use the Tauri HTTP plugin for hosts listed in `src-tauri/capabilities/default.json`. Keep that list to the hosts the app really talks to:

```json
"identifier": "http:default",
"allow": [
  { "url": "https://api.deltaapp.net/*" }
]
```

What goes where:

- **REST, GIF search and `/info`** use the HTTP plugin and are covered by this scope.
- **The realtime socket** is opened by the webview, not the plugin, so it is not covered by this scope.
- **Login and register** are sent from Rust (`src-tauri/src/commands.rs`), which is outside the plugin scope.
- **Images and avatars** load as plain `<img>` tags.
- **Opening links** is limited separately by `opener:allow-open-url`, which only allows `deltaapp://open/*`.

Using a different server (self-hosting): the sign-in screen has a "Login server" option. In the Tauri app, also add that server's exact origin to the list above, for example `{ "url": "https://chat.example.org/*" }`, and rebuild. Do not use wildcard hosts such as `https://*/*`: they let any page the webview loads send requests anywhere.

# Prometheus metrics (optional)

The native shell (desktop and Android) can expose client-side metrics for Prometheus. It is **off by default**.

```sh
DELTA_METRICS_ADDR=127.0.0.1:9464 pnpm tauri dev
curl http://127.0.0.1:9464/metrics
```

```yaml
# prometheus.yml
scrape_configs:
  - job_name: delta-client
    static_configs:
      - targets: ['127.0.0.1:9464']
```

| Metric | Type | Labels |
| --- | --- | --- |
| `delta_app_info` | gauge | `version` |
| `delta_messages_total` | counter | `direction` = `sent` \| `received` |
| `delta_websocket_connected` | gauge | |
| `delta_websocket_reconnects_total` | counter | |
| `delta_auth_requests_total` | counter | `kind` = `login` \| `register`, `outcome` = `ok` \| `error` |
| `delta_image_scans_total` | counter | `result` = `clear` \| `flagged` \| `error` |
| `delta_image_scan_duration_seconds` | summary (`_sum`, `_count`) | |

Full metric reference, semantics and example queries: [METRICS.md](METRICS.md).

Guard rails (see `src-tauri/src/metrics.rs`):

- Only these metric names exist; label values are short `[A-Za-z0-9_.-]` strings and each metric keeps at most 50 series.
- Nothing about users, channels, guilds, message text or tokens is recorded.
- Only loopback addresses are accepted. To scrape from another machine, also set `DELTA_METRICS_ALLOW_REMOTE=1` and put the port behind your own network controls.
- This repo has no API server. Server-side metrics (request rates, latency, socket counts) belong in the Delta backend; this exporter covers what only the client can see.
## Server info (`GET /info`)

A server can tell the app how to present it. The route is optional and public (no token), requested once
after start-up and again when the server changes, with a 4 s timeout:

```json
{ "name": "Chat Co", "gif": { "enabled": true, "provider": "Tenor", "endpoint": "/tenor" } }
```

| Field          | Required | Notes |
| -------------- | -------- | ----- |
| `name`         | no       | Display name in Settings and the sign-in screen (max 40 characters). Defaults to the host name. |
| `gif.enabled`  | no       | `false` hides the GIF button. Anything else counts as available. |
| `gif.provider` | no       | Shown as "GIFs by …" only when stated (max 40 characters). |
| `gif.endpoint` | no       | Path of the GIF search route on this server. Relative paths only (`/tenor`); other values are ignored. Default `/tenor`. |

If the route is missing, errors, times out or returns another shape, the defaults above are used and
nothing else changes. Send the same CORS headers as the other routes.

## API reference

[`docs/openapi.yaml`](docs/openapi.yaml) (OpenAPI 3.1) documents every route and WebSocket event the client uses,
which ones are optional (`/info`, `/donate`, the GIF endpoint) and which are only proposed. It is written
from the client code, so servers are free to add fields. `npx tsx tests/openapi.test.mts` fails when the
client starts calling a route the file doesn't describe, so keep both in step.

## Donations

The app has a quiet **Support Delta** page (`/donate`, reachable from the account menu and Settings).
There are no pop-ups or banners. The official link is a fixed, frozen constant in `src/lib/donate.ts`
(`https://deltaapp.net/donate`); it is not read from env, settings or the server.

An API host can show its **own** link above it by serving `GET /donate` on the API origin:

```json
{ "name": "Chat Co", "url": "https://ko-fi.com/chatco" }
```

| Field  | Required | Notes |
| ------ | -------- | ----- |
| `url`  | yes      | Must be `https://`, no username or password. Anything else is ignored. |
| `name` | no       | Shown as "Support {name}" (max 60 characters). Defaults to the link's host. |

The link is requested only when the Support page opens (never at app start) and fades in when it arrives; the page doesn't wait for it. The short "Hosting your own?" tip is shown only when the person signed in to a server of their own (the sign-in "Login server" picker).

If the route is missing, errors, times out (4 s) or returns another shape, no host link is shown and
nothing else changes. The route should send the same CORS headers as `/info`. It is the API server's
link, not a per-guild one; a per-guild link is not supported yet.

## Tests and CI

```sh
pnpm test:unit      # session, donate, realtime and OpenAPI tests (tsx, no browser)
pnpm test:e2e       # browser tests against a mocked server (Playwright; first run: npx playwright install chromium)
```

The e2e tests build the app, serve it with `vite preview` and answer every API and WebSocket call from
mocks, so no server is needed. `.github/workflows/ci.yml` runs `pnpm check`, `pnpm build`, the unit tests
and the browser tests on every push and pull request.
